import { CATEGORY_IDS, CATEGORY_ORDER, CMS_MAX_LIMIT, HIDDEN_CATEGORY, ITEM_LIST_COLS, RANK_ORDER_SQL, UNUSABLE_SQL, WEB_COLS, YEAR_CLASS_BASE, YEAR_SQL, categoryById, categoryId, currentYear, dedupeSearchVods, extractYear, isChunwanWd, isHiddenCategoryRow, mergeWebIntoRow, playRank, sanitizeYear, searchAliasTerms, sortSearchVods, titleParts, titlesMatch, toVod, toWebVod, yearFilter, yearFromClassId, yearParam } from "./model.js";
import { batchMatchWebItems, containsSql, enrichRowWithWeb, queryChaojuWebCards, queryWebCandidates, queryWebForRows, sortChaojuVods } from "./web-merge.js";
import { clampInt, isAdultItem, requireDb, str } from "../util.js";

// D1 降读（2026-12-28 Lin 批准加索引少扫表，昨日读 140% 干满）：
// 搜索走二字组倒排索引 item_grams（迁移 0016，标题+副标题），先按首个二字组拿候选再 instr 核对，
// 不再 instr 全表扫 items。存量回填完成（settings.item_grams_ready=1）前自动退回旧扫表路径。
export let gramsReadyCache = { at: 0, ready: false };
export async function gramsReady(env) {
  if (Date.now() - gramsReadyCache.at < 600000) return gramsReadyCache.ready;
  let ready = false;
  try {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key='item_grams_ready'").first();
    ready = !!(row && row.value === "1");
  } catch {}
  gramsReadyCache = { at: Date.now(), ready };
  return ready;
}
export function firstGram(term) {
  const t = String(term || "").toLowerCase();
  for (let i = 0; i + 1 < t.length; i++) {
    if (t[i] !== " " && t[i + 1] !== " ") return t.slice(i, i + 2);
  }
  return "";
}
export async function backfillItemGrams(env, chunkItems) {
  try {
    const rows = await env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('item_grams_ready','item_grams_cursor')").all();
    const kv = {};
    for (const r of rows.results || []) kv[r.key] = r.value;
    if (kv.item_grams_ready === "1") return;
    const cursor = parseInt(kv.item_grams_cursor || "0", 10) || 0;
    const ids = await env.DB.prepare("SELECT id FROM items WHERE id > ? ORDER BY id LIMIT ?").bind(cursor, chunkItems).all();
    const list = ids.results || [];
    if (!list.length) {
      await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('item_grams_ready','1',datetime('now')) ON CONFLICT(key) DO UPDATE SET value='1', updated_at=datetime('now')").run();
      gramsReadyCache = { at: 0, ready: false };
      return;
    }
    const maxId = list[list.length - 1].id;
    await env.DB.prepare(
      "INSERT OR IGNORE INTO item_grams(gram,item_id) " +
      "WITH RECURSIVE src(id,t) AS (SELECT id, lower(coalesce(title,'')||' '||coalesce(sub_title,'')) FROM items WHERE id>? AND id<=?), " +
      "s(id,t,i) AS (SELECT id,t,1 FROM src UNION ALL SELECT id,t,i+1 FROM s WHERE i<length(t)-1) " +
      "SELECT substr(t,i,2),id FROM s WHERE substr(t,i,1)<>' ' AND substr(t,i+1,1)<>' '"
    ).bind(cursor, maxId).run();
    await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('item_grams_cursor',?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')").bind(String(maxId)).run();
    if (list.length < chunkItems) {
      await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('item_grams_ready','1',datetime('now')) ON CONFLICT(key) DO UPDATE SET value='1', updated_at=datetime('now')").run();
      gramsReadyCache = { at: 0, ready: false };
    }
  } catch (e) { console.error("zxys-collect grams backfill failed", e && e.message ? e.message : e); }
}
// 分类/年份/首页计数预计算存 settings 一行（采集轮刷新），列表与分类不再每次 GROUP BY/COUNT 扫表
export let listCountsCache = { at: 0, map: null };
export let listCountsDirty = false;
// 计数刷新频率是既定省 D1 设计（采集轮 6 小时刷一次，Lin 定），不改频率。
// 只修口径：新入库/分类年份变化的增量先记 pending，下次读计数时叠加到预计算 map 上，
// total 立刻含新片，不触发 GROUP BY 扫表（2026-12-29 smoke t/year total 各少 1 的根因）
export let pendingCountsDelta = null;
export function countsDeltaAdd(catName, yearText, title, typeName, sign) {
  if (!pendingCountsDelta) pendingCountsDelta = { cat: {}, year: {}, catYear: {}, home: 0, chaoItems: 0 };
  const d = pendingCountsDelta, yRaw = extractYear(yearText) ? parseInt(extractYear(yearText), 10) : 0, y = yRaw > currentYear() ? 0 : yRaw;
  if (catName && catName !== HIDDEN_CATEGORY) { d.cat[catName] = (d.cat[catName] || 0) + sign; d.home += sign; }
  if (y > 0 && catName !== HIDDEN_CATEGORY) d.year[y] = (d.year[y] || 0) + sign;
  if (catName) d.catYear[catName + "|" + y] = (d.catYear[catName + "|" + y] || 0) + sign;
  if (catName === "潮剧" || /潮剧|潮汕戏/.test(str(typeName) + str(title))) d.chaoItems += sign;
}
export function applyPendingCountsDelta(map) {
  if (!map || !pendingCountsDelta) return map;
  const d = pendingCountsDelta; pendingCountsDelta = null;
  for (const k in d.cat) map.cat[k] = Math.max(0, (map.cat[k] || 0) + d.cat[k]);
  for (const k in d.year) map.year[k] = Math.max(0, (map.year[k] || 0) + d.year[k]);
  for (const k in d.catYear) map.catYear[k] = Math.max(0, (map.catYear[k] || 0) + d.catYear[k]);
  map.home = Math.max(0, (map.home || 0) + d.home);
  map.chaoItems = Math.max(0, (map.chaoItems || 0) + d.chaoItems);
  return map;
}
// 删源等无法增量算的才标脏，下次读时全量刷一次（低频管理操作）；普通入库走增量不标脏
export function invalidateListCaches(full) {
  if (full) listCountsDirty = true;
  try { countCache.clear(); } catch {}
  try { mergedListCache.clear(); } catch {}
  try { classesCache = { at: 0, cls: null }; } catch {}
}
export async function refreshListCounts(env) {
  const playable = "play_url <> '' AND COALESCE(check_status,'') <> 'dead' AND COALESCE(check_fails,0)=0 AND NOT " + UNUSABLE_SQL;
  const res = await env.DB.prepare(
    "SELECT category, " + YEAR_SQL + " AS y, COUNT(*) AS c FROM items WHERE " + playable + " GROUP BY category, y"
  ).all();
  const cat = {}, year = {}, catYear = {};
  let home = 0;
  for (const r of res.results || []) {
    const cname = r.category || "", y = Number(r.y) || 0, c = Number(r.c) || 0;
    if (cname && cname !== HIDDEN_CATEGORY) { cat[cname] = (cat[cname] || 0) + c; home += c; }
    if (y > 0 && cname !== HIDDEN_CATEGORY) year[y] = (year[y] || 0) + c;
    if (cname) catYear[cname + "|" + y] = c;
  }
  let chaoItems = 0, chaoCards = 0;
  try {
    const chao = await env.DB.prepare(
      "SELECT COUNT(*) AS c FROM items WHERE " + playable +
      " AND (category = '潮剧' OR type_name LIKE '%潮剧%' OR title LIKE '%潮剧%' OR type_name LIKE '%潮汕戏%' OR title LIKE '%潮汕戏%')"
    ).first();
    chaoItems = chao && chao.c ? chao.c : 0;
  } catch {}
  try { chaoCards = (await queryChaojuWebCards(env, 300)).length; } catch {}
  const map = { at: Date.now(), cat, year, catYear, home, chaoItems, chaoCards };
  await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('list_counts_v1',?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')")
    .bind(JSON.stringify(map)).run();
  listCountsCache = { at: Date.now(), map };
  listCountsDirty = false;
  pendingCountsDelta = null; // 全量重算已含增量
  return map;
}
export async function listCounts(env) {
  if (listCountsCache.map && Date.now() - listCountsCache.at < 600000 && !listCountsDirty) return applyPendingCountsDelta(listCountsCache.map);
  try {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key='list_counts_v1'").first();
    const map = row && row.value ? JSON.parse(row.value) : null;
    if (map && Date.now() - (map.at || 0) < 43200000 && !listCountsDirty) {
      const hadDelta = !!pendingCountsDelta;
      applyPendingCountsDelta(map);
      listCountsCache = { at: Date.now(), map };
      if (hadDelta) { // 增量落盘一行，下次冷 isolate 读到的 total 也含新片（不改 6 小时全量刷新频率）
        try { await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('list_counts_v1',?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')").bind(JSON.stringify(map)).run(); } catch {}
      }
      return map;
    }
    return await refreshListCounts(env);
  } catch { return listCountsCache.map ? applyPendingCountsDelta(listCountsCache.map) : null; }
}
export function buildWhere(sp, excludeIds, playableOnly, useGrams) {
  const conds = [], binds = []; // 成人硬排除在入库侧，输出侧 JS 过滤；SQL 里 10 条 NOT LIKE 会逼全表扫、烧 D1 读额度
  const wd = (sp.get("wd") || sp.get("q") || sp.get("keyword") || "").trim();
  if (wd) {
    const terms = searchAliasTerms(wd);
    const ym = wd.match(/^(19|20)(\d{2})年?春晚$/);
    if (ym) {
      conds.push("((" + containsSql("title") + " OR " + containsSql("sub_title") + " OR " + containsSql("actor") + " OR " + containsSql("director") + ") OR (title LIKE '%春节联欢晚会%' AND " + YEAR_SQL + " = ?))");
      binds.push(wd, wd, wd, wd, parseInt(ym[1] + ym[2], 10));
    } else if (useGrams && terms.every((t) => firstGram(t))) {
      // 二字组候选 + instr 核对标题/副标题（演员/导演不再进搜索条件，换取不扫全表）
      conds.push("(" + terms.map(() => "(id IN (SELECT item_id FROM item_grams WHERE gram=?) AND (" + containsSql("title") + " OR " + containsSql("sub_title") + "))").join(" OR ") + ")");
      for (const t of terms) binds.push(firstGram(t), t, t);
    } else {
      conds.push("(" + terms.map(() => "(" + containsSql("title") + " OR " + containsSql("sub_title") + " OR " + containsSql("actor") + " OR " + containsSql("director") + ")").join(" OR ") + ")");
      for (const t of terms) binds.push(t, t, t, t);
    }
  }
  const t = (sp.get("t") || sp.get("type") || "").trim();
  // 年份是附加筛选、不是绑全站（2026-12-24 Lin 报）：分类与年份可叠加——
  // t=分类 + year=/f={"year":..}，或 t=年份分类(12025) + cat=分类id/中文，两路都认。
  const catParam = (sp.get("cat") || sp.get("category") || "").trim();
  const pushCategory = (name) => {
    if (name === HIDDEN_CATEGORY) { conds.push("1 = 0"); return; } // 纪录片已去掉，旧 id/中文都查不到
    if (name === "潮剧") { // 存量行 category 还是旧映射，按 type_name/标题一并认
      conds.push("(category = '潮剧' OR type_name LIKE '%潮剧%' OR title LIKE '%潮剧%' OR type_name LIKE '%潮汕戏%' OR title LIKE '%潮汕戏%')");
      return;
    }
    conds.push("category = ?"); binds.push(name);
  };
  if (t) {
    const classYear = yearFromClassId(t) || (/^(19|20)\d{2}年?$/.test(t) ? parseInt(t, 10) : 0);
    if (classYear) { if (classYear > currentYear()) conds.push("1 = 0"); else { conds.push(YEAR_SQL + " = ?"); binds.push(classYear); } }
    else if (CATEGORY_ORDER.includes(t) || t === HIDDEN_CATEGORY) pushCategory(t);
    else if (categoryById(t) && /^\d+$/.test(t)) pushCategory(categoryById(t));
    else { conds.push("(type_id = ? OR type_name = ?)"); binds.push(t, t); }
  }
  if (catParam) {
    if (CATEGORY_ORDER.includes(catParam) || catParam === HIDDEN_CATEGORY) pushCategory(catParam);
    else if (categoryById(catParam) && /^\d+$/.test(catParam)) pushCategory(categoryById(catParam));
  }
  const year = yearParam(sp);
  if (year) { if (parseInt(year, 10) > currentYear()) conds.push("1 = 0"); else { conds.push(YEAR_SQL + " = ?"); binds.push(parseInt(year, 10)); } }
  const area = (sp.get("area") || "").trim();
  if (area) { conds.push("area = ?"); binds.push(area); }
  const lang = (sp.get("lang") || "").trim();
  if (lang) { conds.push("lang = ?"); binds.push(lang); }
  const sid = clampInt(sp.get("source_id") || sp.get("source"), 0, 0, 2147483647);
  if (sid > 0) { conds.push("source_id = ?"); binds.push(sid); }
  // 首页/浏览只出能播的：有播放地址、未标 dead、也无失效嫌疑（搜索保留全部，dead 排最后并标注）
  if (playableOnly) conds.push("play_url <> '' AND COALESCE(check_status,'') <> 'dead' AND COALESCE(check_fails,0) = 0 AND NOT " + UNUSABLE_SQL);
  if (excludeIds && excludeIds.length) {
    conds.push("id NOT IN (" + excludeIds.map(() => "?").join(",") + ")");
    binds.push(...excludeIds);
  }
  return { where: conds.length ? " WHERE " + conds.join(" AND ") : "", binds };
}
export const countCache = new Map();
export async function queryList(env, sp, opts = {}) {
  requireDb(env);
  const limit = clampInt(sp.get("limit"), 20, 1, CMS_MAX_LIMIT);
  const page = clampInt(sp.get("pg") || sp.get("page"), 1, 1, 100000);
  const wdEarly = (sp.get("wd") || sp.get("q") || sp.get("keyword") || "").trim();
  const { where, binds } = buildWhere(sp, opts.excludeIds, opts.playableOnly, wdEarly ? await gramsReady(env) : false);
  const qLimit = opts.limit !== undefined ? opts.limit : limit;
  const qOffset = opts.offset !== undefined ? opts.offset : (page - 1) * limit;
  const wdQ = (sp.get("wd") || sp.get("q") || sp.get("keyword") || "").trim();
  const rowsRes = await env.DB.prepare(
    "SELECT " + ITEM_LIST_COLS + " FROM items" + where +
    " ORDER BY " + (wdQ ? "(title = ?) DESC, (instr(lower(title), lower(?)) = 1) DESC, " + (isChunwanWd(wdQ) ? "(title LIKE '%中央%春节联欢晚会%') DESC, " + YEAR_SQL + " DESC, " : "") + RANK_ORDER_SQL + ", " : (opts.yearOrder ? YEAR_SQL + " DESC, " : (opts.playableOnly ? "" : RANK_ORDER_SQL + ", "))) + "updated_at DESC, id DESC LIMIT ? OFFSET ?"
  ).bind(...binds, ...(wdQ ? [wdQ, wdQ] : []), qLimit, qOffset).all();
  const rows = (rowsRes.results || []).filter((r) => !isAdultItem(r) && !isHiddenCategoryRow(r));
  let total;
  const countKey = where + "|" + binds.join(",");
  const cachedCount = countCache.get(countKey);
  try {
    if (wdQ) {
      // 搜索不做 COUNT（原来与搜索各扫一遍全表）：total 近似，分页够用
      total = qOffset + rows.length + (rows.length >= qLimit && qLimit > 0 ? limit : 0);
    } else if (opts.playableOnly && !opts.excludeIds && !(sp.get("area") || sp.get("lang") || sp.get("source_id") || sp.get("source"))) {
      const map = await listCounts(env);
      const tP = (sp.get("t") || sp.get("type") || "").trim();
      const catP = (sp.get("cat") || sp.get("category") || "").trim();
      let catName = "", yearN = yearParam(sp) ? parseInt(yearParam(sp), 10) : 0;
      const classYear = tP ? (yearFromClassId(tP) || (/^(19|20)\d{2}年?$/.test(tP) ? parseInt(tP, 10) : 0)) : 0;
      if (classYear) yearN = classYear;
      else if (tP && CATEGORY_ORDER.includes(tP)) catName = tP;
      else if (tP && categoryById(tP) && /^\d+$/.test(tP)) catName = categoryById(tP);
      if (catP && CATEGORY_ORDER.includes(catP)) catName = catP;
      else if (catP && categoryById(catP) && /^\d+$/.test(catP)) catName = categoryById(catP);
      if (yearN > currentYear()) total = 0;
      else if (map && catName === "潮剧" && !yearN) total = (map.chaoItems || 0) + (map.chaoCards || 0);
      else if (map && catName && yearN) total = map.catYear[catName + "|" + yearN] || 0;
      else if (map && catName) total = map.cat[catName] || 0;
      else if (map && yearN) total = map.year[yearN] || 0;
      else if (map && !tP && !catP) total = map.home || 0;
      else if (cachedCount && Date.now() - cachedCount.at < 21600000) total = cachedCount.total;
      else {
        const totalRow = await env.DB.prepare("SELECT COUNT(*) AS c FROM items" + where).bind(...binds).first();
        total = totalRow && totalRow.c ? totalRow.c : 0;
        if (countCache.size > 50) countCache.clear();
        countCache.set(countKey, { at: Date.now(), total });
      }
    } else if (qOffset === 0 && opts.limit === undefined && rows.length < qLimit) {
      total = rows.length; // 第一页没装满，不用 COUNT 全表扫
    } else if (cachedCount && Date.now() - cachedCount.at < 21600000) {
      total = cachedCount.total;
    } else {
      const totalRow = await env.DB.prepare("SELECT COUNT(*) AS c FROM items" + where).bind(...binds).first();
      total = totalRow && totalRow.c ? totalRow.c : 0;
      if (countCache.size > 50) countCache.clear();
      countCache.set(countKey, { at: Date.now(), total });
    }
  } catch {
    // D1 过载降级：total 近似（本页之前 + 本页 + 是否可能还有下一页），列表照常返回不 500
    total = qOffset + rows.length + (rows.length >= qLimit && qLimit > 0 ? limit : 0);
  }
  const pagecount = limit ? Math.ceil(total / limit) : 0;
  return { page, pagecount, limit, total, rows };
}
// 合并列表：第 1 页前面带最新/命中的网页资料（匹配上的出补全后的条目卡，未匹配出 web:<id> 卡），
// 同片去重（网页卡之间按片名去重、匹配条目从 items 列表里排除）；分页 offset 按前面占的格子顺延，不丢条目。
// 带分类/地区/语言/源筛选时不插网页卡（网页资料没这些字段），只做海报等补全。
export const mergedListCache = new Map();
export async function queryMergedList(env, sp) {
  // D1 省读：同一列表 45 秒内直接回 isolate 缓存（App 首页反复打开不重复扫库）
  const cacheKey = [...sp.entries()].filter(([k]) => k !== "tk" && k !== "token").sort().map(([k, v]) => k + "=" + v).join("&");
  const hitCache = mergedListCache.get(cacheKey);
  if (hitCache && Date.now() - hitCache.at < 3600000) return hitCache.value;
  const value = await queryMergedListFresh(env, sp);
  // 搜不到/少结果不进 1 小时缓存：后台补采完下次搜立刻能看到（2026-12-31 Lin 选加自动补采）
  const wdMiss = (sp.get("wd") || sp.get("q") || sp.get("keyword") || "").trim();
  if (wdMiss && ((value.total || 0) < 3 || !(value.list || []).some((v) => titlesMatch(v.vod_name || "", wdMiss)))) return value;
  if (mergedListCache.size > 60) mergedListCache.clear();
  mergedListCache.set(cacheKey, { at: Date.now(), value });
  return value;
}
export async function queryMergedListFresh(env, sp) {
  const limit = clampInt(sp.get("limit"), 20, 1, CMS_MAX_LIMIT);
  const page = clampInt(sp.get("pg") || sp.get("page"), 1, 1, 100000);
  const wd = (sp.get("wd") || sp.get("q") || sp.get("keyword") || "").trim();
  const hasFilter = !!((sp.get("t") || sp.get("type") || "").trim() || (sp.get("area") || "").trim() || (sp.get("lang") || "").trim() || clampInt(sp.get("source_id") || sp.get("source"), 0, 0, 2147483647) > 0);
  const yearFilter = yearParam(sp);
  try {
    // 首页（无搜索无分类筛选，可带年份筛选）：严格按年份倒序分页，年份缺失排最后，
    // 同年能播优先+更新时间；网页资料只做海报等补全，不再插队打乱年份顺序。
    // 分类页（hasFilter）与搜索（wd）保持原排序，不被年份打乱。
    if (!wd && !hasFilter) {
      // 多拉 20 条再同名去重截回一页，首页不再同名重复占格（total 为库内符合条数、含同名多源）
      const q = await queryList(env, sp, { playableOnly: true, yearOrder: true, limit: limit + 20, offset: (page - 1) * limit });
      const cands = await queryWebForRows(env, q.rows);
      const vods = dedupeSearchVods(q.rows.map((r) => toVod(enrichRowWithWeb(r, cands), false))).slice(0, limit);
      return { page, pagecount: q.pagecount, limit, total: q.total, list: vods };
    }
    if (hasFilter) {
      // 潮剧分类：items 之外带上平台网页卡（爱奇艺/优酷等采进来的，点开走 789 解析线）
      const tParam = (sp.get("t") || sp.get("type") || sp.get("cat") || sp.get("category") || "").trim();
      const isChaojuCat = !wd && (tParam === "潮剧" || tParam === String(CATEGORY_IDS["潮剧"]));
      let cards = isChaojuCat ? await queryChaojuWebCards(env, 600) : [];
      if (cards.length && yearFilter) cards = cards.filter((w) => sanitizeYear(w.year) === yearFilter);
      const q = await queryList(env, sp, {
        playableOnly: !wd,
        ...(isChaojuCat ? { limit: 600, offset: 0 } : {}),
      });
      const cands = await queryWebForRows(env, q.rows);
      const vods = q.rows.map((r) => toVod(enrichRowWithWeb(r, cands), false));
      if (isChaojuCat) {
        // 目录合并翻页（2026-12-27 修：旧逻辑网页卡只出第一页、第2页起为空，57条只露出20条）
        const itemKeys = new Set(vods.map((v) => { const p = titleParts(v.vod_name); return (p.base || v.vod_name) + "|" + p.season; }));
        const cardVods = cards.filter((w) => { const p = titleParts(w.title); return !itemKeys.has((p.base || w.title) + "|" + p.season); })
          .map((w) => { const v = toWebVod(w, false); if (w.play_from && !v.vod_remarks) v.vod_remarks = w.play_from; return v; });
        const all = sortChaojuVods([...cardVods, ...vods]);
        const total2 = all.length;
        return { page, pagecount: limit ? Math.ceil(total2 / limit) : 0, limit, total: total2, list: all.slice((page - 1) * limit, page * limit) };
      }
      const total2 = q.total;
      return { page, pagecount: limit ? Math.ceil(total2 / limit) : q.pagecount, limit, total: total2, list: wd ? sortSearchVods(dedupeSearchVods(vods), wd) : dedupeSearchVods(vods) };
    }
    let cands = await queryWebCandidates(env, wd, limit + 10);
    if (yearFilter) cands = cands.filter((w) => sanitizeYear(w.year) === yearFilter);
    const chunwanYear = (wd.match(/^(19|20)(\d{2})年?春晚$/) || [])[0] ? wd.slice(0, 4) : "";
    if (chunwanYear) {
      cands = cands.filter((w) => extractYear(w.year) === chunwanYear || str(w.title).includes(chunwanYear) || /历年春晚合集/.test(str(w.title)));
      // 2018/1989/1987 上游无锚点条目：搜年份春晚也出历年合集卡（合集含1983-2023整场）
      if (!cands.some((w) => /历年春晚合集/.test(str(w.title)))) {
        try {
          const hj = await env.DB.prepare("SELECT " + WEB_COLS + " FROM web_items WHERE title LIKE '%历年春晚合集%' AND play_url <> '' ORDER BY updated_at DESC LIMIT 1").all();
          cands = [...(hj.results || []), ...cands];
        } catch {}
      }
    }
    const matchMap = await batchMatchWebItems(env, cands);
    const front = [], frontItemIds = [], seenWeb = new Set(), seenItem = new Set();
    for (const w of cands) {
      if (front.length >= limit) break;
      const p = titleParts(w.title);
      const key = p.base + "|" + p.season;
      if (!p.base || seenWeb.has(key)) continue;
      const matched = matchMap.get(w.id) || null;
      // 首页（无关键词）网页卡必须已匹配到能播条目；未匹配/暂无播放源只在搜索里出
      if (!wd && (!matched || !matched.has_play || matched.check_status === "dead")) { seenWeb.add(key); continue; }
      if (wd && matched && playRank(matched) >= 2) { seenWeb.add(key); continue; }
      // 搜春晚：网页卡只留央视历年+历年春晚合集（缺年靠合集网盘线补），地方春晚不插队占第一页
      if (isChunwanWd(wd) && !/历年春晚合集/.test(str(w.title)) && !/中央(广播电视总台|电视台)春节联欢晚会/.test(str(w.title)) && !(matched && /中央(广播电视总台|电视台)春节联欢晚会/.test(str(matched.title)))) { seenWeb.add(key); continue; }
      if (matched) {
        if (seenItem.has(matched.id)) { seenWeb.add(key); continue; }
        seenItem.add(matched.id);
        frontItemIds.push(matched.id);
        front.push(toVod(mergeWebIntoRow(matched, w), false));
      } else {
        front.push(toWebVod(w, false));
      }
      seenWeb.add(key);
    }
    const f = front.length;
    const q = await queryList(env, sp, {
      playableOnly: !wd,
      excludeIds: frontItemIds,
      limit: page === 1 ? Math.max(0, limit - f) : limit,
      offset: page === 1 ? 0 : (limit - f) + (page - 2) * limit,
    });
    const itemVods = q.rows.map((r) => toVod(enrichRowWithWeb(r, cands), false));
    const total = q.total + f;
    return {
      page, limit, total,
      pagecount: limit ? Math.ceil(total / limit) : 0,
      list: wd ? sortSearchVods(dedupeSearchVods(page === 1 ? [...front, ...itemVods] : itemVods), wd) : (page === 1 ? [...front, ...itemVods] : itemVods),
    };
  } catch (e) {
    // 合并补全失败（D1 过载等）降级为纯 items 列表；降级再失败回空列表，绝不整请求 500（2026-12-24 长标题 wd LIKE 500 教训）
    try {
      const q = await queryList(env, sp, { playableOnly: !wd, yearOrder: !wd && !hasFilter });
      return { page, pagecount: q.pagecount, limit, total: q.total, list: q.rows.map((r) => toVod(r, false)) };
    } catch (e2) {
      console.error("zxys-collect list fallback failed", (e2 && e2.message) || String(e2));
      return { page, pagecount: 0, limit, total: 0, list: [] };
    }
  }
}
export let classesCache = { at: 0, cls: null };
export async function queryClasses(env) {
  requireDb(env);
  if (classesCache.cls && Date.now() - classesCache.at < 21600000) return classesCache.cls;
  // D1 降读（2026-12-28）：计数读预计算 settings 一行，不再每次冷 isolate 三条 GROUP BY/COUNT 扫表
  const map = await listCounts(env);
  if (!map) return classesCache.cls || [];
  const counts = new Map(Object.entries(map.cat || {}));
  counts.delete(HIDDEN_CATEGORY);
  const chaoCount = map.chaoItems || 0;
  if (chaoCount > 0) {
    const already = counts.get("潮剧") || 0;
    counts.set("潮剧", chaoCount);
    if (counts.get("电视剧")) counts.set("电视剧", Math.max(0, counts.get("电视剧") - (chaoCount - already)));
  }
  if (map.chaoCards) counts.set("潮剧", (counts.get("潮剧") || 0) + map.chaoCards);
  const cls = CATEGORY_ORDER.filter((c) => counts.get(c) > 0 || c === "潮剧")
    .map((c) => ({ type_id: categoryId(c), type_name: c, type_pid: 0, type_count: counts.get(c) || 0, filters: [yearFilter()] }));
  const maxY = currentYear();
  for (let y = maxY; y >= maxY - 9; y--) {
    if ((map.year || {})[y] > 0) cls.push({ type_id: YEAR_CLASS_BASE + y, type_name: String(y), type_pid: 0, type_count: map.year[y], filters: [] });
  }
  classesCache = { at: Date.now(), cls };
  return cls;
}
