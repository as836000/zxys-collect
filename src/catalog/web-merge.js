import { CHAOJU_CLASSICS, CHAOJU_UGC_JUNK_RE, HIDDEN_CATEGORY, ITEM_DETAIL_COLS, ITEM_LIST_COLS, WEB_COLS, categoryOf, imageScore, isChaojuWebItem, isHiddenCategoryRow, mergeWebIntoRow, playRank, searchAliasTerms, sortPlayableFirst, titleParts, titleVariants, titlesMatch, yearsCompatible } from "./model.js";
import { isYoukuWebItem } from "../tvbox-config.js";
import { ADULT_BLOCK_RE, isAdultItem, str } from "../util.js";
import { isAdultWebMeta } from "../web/html.js";
import { isYoutubeWebItem } from "../web/pan-search.js";

// 2026-12-24 Lin Windows 搜索 500 根因：播放器聚合搜把整条长标题当 wd（如「爆米花潮剧《龙井渡头》-广东粤东潮剧院」），
// 进 LIKE '%wd%' 触发 D1 SQLITE_ERROR "LIKE or GLOB pattern too complex"。用户词一律改 instr 子串匹配
// （lower 只折 ASCII、与 LIKE 的 ASCII 不敏感等价；%/_ 也自动变字面量），固定短词 LIKE 不动。
export function containsSql(col) { return "instr(lower(COALESCE(" + col + ",'')), lower(?)) > 0"; }
export const WEB_ADULT_SQL = "title NOT LIKE '%成人%' AND title NOT LIKE '%伦理%' AND title NOT LIKE '%三级%' AND title NOT LIKE '%色情%' AND title NOT LIKE '%情色%' AND description NOT LIKE '%成人%' AND description NOT LIKE '%伦理%' AND description NOT LIKE '%三级%' AND description NOT LIKE '%色情%' AND description NOT LIKE '%情色%' AND site_name NOT LIKE '%成人%' AND site_name NOT LIKE '%伦理%' AND site_name NOT LIKE '%三级%' AND site_name NOT LIKE '%色情%' AND site_name NOT LIKE '%情色%'";
export async function queryWebCandidates(env, wd, limit) {
  try {
    let res;
    if (wd) {
      if (ADULT_BLOCK_RE.test(wd)) return [];
      const extra = searchAliasTerms(wd).slice(1);
      res = await env.DB.prepare(
        "SELECT " + WEB_COLS + " FROM web_items WHERE (" + containsSql("title") + " OR " + containsSql("description") + " OR " + containsSql("actors") + " OR " + containsSql("director") + extra.map(() => " OR " + containsSql("title")).join("") + ") ORDER BY updated_at DESC, id DESC LIMIT ?"
      ).bind(wd, wd, wd, wd, ...extra, limit).all();
    } else {
      res = await env.DB.prepare(
        "SELECT " + WEB_COLS + " FROM web_items ORDER BY updated_at DESC, id DESC LIMIT ?"
      ).bind(limit).all();
    }
    return (res.results || []).filter((w) => w.title && !isAdultWebMeta(w) && !isYoutubeWebItem(w) && !isYoukuWebItem(w) && categoryOf(w.media_type || "") !== HIDDEN_CATEGORY);
  } catch { return []; }
}
export async function persistWebMatch(env, w, item) {
  if (!w || !item) return;
  if (Number(w.matched_source_id) === Number(item.source_id) && str(w.matched_vod_id) === str(item.source_vod_id)) return;
  try {
    await env.DB.prepare("UPDATE web_items SET matched_source_id=?, matched_vod_id=?, matched_at=datetime('now') WHERE id=?")
      .bind(item.source_id, str(item.source_vod_id), w.id).run();
    w.matched_source_id = item.source_id;
    w.matched_vod_id = str(item.source_vod_id);
  } catch {}
}
// 给一条网页资料找可播的 MacCMS 条目：先认已记下的匹配，再按片名核心词查 items 并在 JS 里严格比对
export async function findMatchedItem(env, w, cache) {
  if (cache && cache.has(w.id)) return cache.get(w.id);
  let found = null;
  try {
    if (w.matched_source_id && w.matched_vod_id) {
      found = await env.DB.prepare("SELECT " + ITEM_DETAIL_COLS + " FROM items WHERE source_id=? AND source_vod_id=?")
        .bind(w.matched_source_id, w.matched_vod_id).first();
      if (found && (isAdultItem(found) || !titlesMatch(found.title, w.title) || playRank(found) >= 2)) found = null;
    }
    if (!found) {
      const variants = titleVariants(w.title);
      const candidates = [];
      if (variants.length) {
        const res = await env.DB.prepare(
          "SELECT " + ITEM_DETAIL_COLS + " FROM items WHERE title IN (" + variants.map(() => "?").join(",") + ") ORDER BY updated_at DESC, id DESC LIMIT 50"
        ).bind(...variants).all();
        candidates.push(...(res.results || []));
      }
      const hits = candidates.filter((r) => !isAdultItem(r) && titlesMatch(r.title, w.title) && yearsCompatible(r.year, w.year));
      sortPlayableFirst(hits);
      found = hits[0] || null;
    }
  } catch { found = null; }
  if (found) await persistWebMatch(env, w, found);
  if (cache) cache.set(w.id, found);
  return found;
}
// 批量匹配：整页网页卡一次查完（已记匹配走唯一键、未记的一条 OR LIKE 窄列扫描），不再逐条全表扫
export async function batchMatchWebItems(env, cands) {
  const out = new Map();
  const list = (cands || []).filter((w) => w && w.title);
  if (!list.length) return out;
  const stored = list.filter((w) => w.matched_source_id && w.matched_vod_id);
  if (stored.length) {
    const cond = stored.map(() => "(source_id=? AND source_vod_id=?)").join(" OR ");
    const binds = [];
    for (const w of stored) binds.push(w.matched_source_id, str(w.matched_vod_id));
    const res = await env.DB.prepare("SELECT " + ITEM_LIST_COLS + " FROM items WHERE " + cond).bind(...binds).all();
    const byKey = new Map((res.results || []).map((r) => [r.source_id + ":" + r.source_vod_id, r]));
    for (const w of stored) {
      const hit = byKey.get(w.matched_source_id + ":" + str(w.matched_vod_id));
      if (hit && !isAdultItem(hit) && titlesMatch(hit.title, w.title) && playRank(hit) < 2) out.set(w.id, hit);
    }
  }
  const rest = list.filter((w) => !out.has(w.id));
  if (rest.length) {
    const frags = [...new Set(rest.flatMap((w) => titleVariants(w.title)))];
    if (frags.length) {
      const res = await env.DB.prepare(
        "SELECT " + ITEM_LIST_COLS + " FROM items WHERE title IN (" + frags.map(() => "?").join(",") + ") ORDER BY updated_at DESC, id DESC LIMIT 200"
      ).bind(...frags).all();
      const rows = (res.results || []).filter((r) => !isAdultItem(r) && !isHiddenCategoryRow(r));
      const toPersist = [];
      for (const w of rest) {
        const hits = rows.filter((r) => titlesMatch(r.title, w.title) && yearsCompatible(r.year, w.year));
        sortPlayableFirst(hits);
        if (hits[0]) { out.set(w.id, hits[0]); toPersist.push([w, hits[0]]); }
      }
      if (toPersist.length) {
        try {
          await env.DB.batch(toPersist.map(([w, it]) =>
            env.DB.prepare("UPDATE web_items SET matched_source_id=?, matched_vod_id=?, matched_at=datetime('now') WHERE id=?")
              .bind(it.source_id, str(it.source_vod_id), w.id)));
        } catch {}
      }
    }
  }
  return out;
}
// 只给本页条目找可补全的网页资料：一条 OR LIKE 窄列查询，不拉 300 条全表
export async function queryWebForRows(env, rows) {
  const frags = [...new Set((rows || []).flatMap((r) => titleVariants(r.title)))];
  if (!frags.length) return [];
  try {
    // D1 降读（2026-12-28）：去掉 instr 前缀 OR（每页列表/详情全扫 web_items），只走 title 索引点查
    const res = await env.DB.prepare(
      "SELECT " + WEB_COLS + " FROM web_items WHERE title IN (" + frags.map(() => "?").join(",") + ")" +
      " ORDER BY updated_at DESC, id DESC LIMIT 100"
    ).bind(...frags).all();
    return (res.results || []).filter((w) => w.title && !isAdultWebMeta(w) && !isYoutubeWebItem(w) && categoryOf(w.media_type || "") !== HIDDEN_CATEGORY);
  } catch { return []; }
}
export function enrichRowWithWeb(row, webCandidates) {
  const hits = (webCandidates || []).filter((w) => titlesMatch(row.title, w.title) && yearsCompatible(row.year, w.year));
  if (!hits.length) return row;
  hits.sort((a, b) => imageScore(b.image_url) - imageScore(a.image_url));
  return mergeWebIntoRow(row, hits[0]);
}
// 潮剧分类页带平台网页卡：只出有播放线、未匹配到 items 的卡（匹配上的由 items 卡出、详情合并平台线，不重复）；
// 同名多平台去重留最新。查询带 LIKE 扫 web_items（表小）且结果随列表缓存，D1 读克制。
// 2026-12-27 Lin: 潮剧给老人看不会搜索，目录得能点全：同剧分场挨在一起按场次排，
export function chaojuGroup(title) {
  const t = str(title);
  const classic = CHAOJU_CLASSICS.find((c) => t.includes(c));
  if (classic) return classic;
  const m = t.match(/《([^》]{2,20})》/);
  if (m) return m[1];
  if (/演唱会|演唱汇/.test(t)) return "潮剧演唱会";
  return t.replace(/^(广东|广东省)?(百花)?潮剧(院|团)?(一团|二团)?(演出)?/, "").slice(0, 12) || t;
}
export function chaojuPart(title) {
  const t = str(title);
  const cn = { "一":1,"二":2,"三":3,"四":4,"五":5,"六":6,"七":7,"八":8,"九":9,"十":10,"十一":11,"十二":12,"十三":13,"十四":14,"十五":15,"十六":16,"十七":17,"十八":18,"十九":19,"二十":20 };
  let base = 0;
  if (/下集|下部/.test(t)) base = 100; else if (/中集|中部/.test(t)) base = 50;
  const m = t.match(/第\s*([0-9]+|十一|十二|十三|十四|十五|十六|十七|十八|十九|二十|[一二三四五六七八九十])\s*[场集回幕]/);
  if (m) return base + (/^[0-9]+$/.test(m[1]) ? parseInt(m[1],10) : (cn[m[1]] || 0));
  const n = t.match(/(?:全剧|之|\s)([0-9]{1,2})(?:\s|$|《)/);
  if (n) return base + parseInt(n[1],10);
  if (/全剧终|剧终/.test(t)) return base + 90;
  return base;
}
export function sortChaojuVods(vods) {
  const picByGroup = new Map();
  for (const v of vods) { const g = chaojuGroup(v.vod_name); if (v.vod_pic && !picByGroup.has(g)) picByGroup.set(g, v.vod_pic); }
  for (const v of vods) { const g = chaojuGroup(v.vod_name); if (!v.vod_pic && picByGroup.has(g)) v.vod_pic = picByGroup.get(g); if (!v.vod_sub) v.vod_sub = g; }
  return vods.map((v,i)=>[v,i]).sort((a,b)=>{
    const ga=chaojuGroup(a[0].vod_name), gb=chaojuGroup(b[0].vod_name);
    const ia=CHAOJU_CLASSICS.indexOf(ga), ib=CHAOJU_CLASSICS.indexOf(gb);
    const ra=ia>=0?ia:100, rb=ib>=0?ib:100;
    if (ra!==rb) return ra-rb;
    const gcmp = ga.localeCompare(gb, "zh");
    if (gcmp) return gcmp;
    const pcmp = chaojuPart(a[0].vod_name)-chaojuPart(b[0].vod_name);
    if (pcmp) return pcmp;
    return a[1]-b[1];
  }).map(x=>x[0]);
}
export async function queryChaojuWebCards(env, limit) {
  try {
    const classicCond = CHAOJU_CLASSICS.slice(0, 20).map(() => "title LIKE ?").join(" OR "); // D1 绑定上限100，经典名只绑前20，其余靠 media_type=潮剧 入目录
    const res = await env.DB.prepare(
      "SELECT " + WEB_COLS + " FROM web_items WHERE play_url <> '' AND COALESCE(matched_vod_id,'') = '' AND title NOT LIKE '%暗潮%' AND (" +
      "media_type LIKE '%潮剧%' OR media_type LIKE '%潮汕戏%' OR title LIKE '%潮剧%' OR title LIKE '%潮汕戏%' OR title LIKE '%潮州戏%' OR " + classicCond +
      " OR (description LIKE '%潮剧%' AND play_from IN ('爱奇艺','腾讯视频','芒果TV','B站','AcFun')))" +
      " ORDER BY updated_at DESC, id DESC LIMIT ?"
    ).bind(...CHAOJU_CLASSICS.slice(0, 20).map((c) => "%" + c + "%"), limit).all();
    const seen = new Set(), out = [];
    for (const w of res.results || []) {
      if (!w.title || isAdultWebMeta(w) || isYoutubeWebItem(w) || isYoukuWebItem(w) || !isChaojuWebItem(w) || CHAOJU_UGC_JUNK_RE.test(w.title)) continue;
      const p = titleParts(w.title);
      const key = (p.base || w.title) + "|" + p.season;
      if (seen.has(key)) continue;
      seen.add(key); out.push(w);
    }
    return out;
  } catch { return []; }
}
