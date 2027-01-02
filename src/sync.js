import { ITEM_DETAIL_COLS, categoryOf, currentYear, extractYear, hasUsableLine, isChunwanWd, searchAliasTerms, titlesMatch } from "./catalog/model.js";
import { countsDeltaAdd, invalidateListCaches } from "./catalog/queries.js";
import { buildUpstreamUrl, buildUpstreamYearUrl, extractList, extractPagecount, extractTotal, fetchUpstreamJson, normalizeItem, validateUpstreamUrl } from "./upstream.js";
import { ADULT_BLOCK_RE, CRON_BATCH_SOURCES, isAdultItem, sleep } from "./util.js";

export const UPSERT_SQL =
  "INSERT INTO items (source_id, source_vod_id, title, sub_title, type_id, type_name, category, year, area, lang, pic, remarks, content, actor, director, play_from, play_url, down_from, down_url, source_time, raw_json) " +
  "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
  "ON CONFLICT(source_id, source_vod_id) DO UPDATE SET " +
  "title=excluded.title, sub_title=excluded.sub_title, type_id=excluded.type_id, type_name=excluded.type_name, category=excluded.category, " +
  "year=excluded.year, area=excluded.area, lang=excluded.lang, pic=excluded.pic, remarks=excluded.remarks, " +
  "content=excluded.content, actor=excluded.actor, director=excluded.director, play_from=excluded.play_from, " +
  "play_url=excluded.play_url, down_from=excluded.down_from, down_url=excluded.down_url, " +
  "source_time=excluded.source_time, raw_json=excluded.raw_json, updated_at=datetime('now') " +
  // D1 省写：字段全没变就不写（Cron/现搜重复入库不烧写额度、不 churn updated_at）
  "WHERE items.title IS NOT excluded.title OR items.sub_title IS NOT excluded.sub_title OR items.type_id IS NOT excluded.type_id OR items.type_name IS NOT excluded.type_name OR items.category IS NOT excluded.category OR items.year IS NOT excluded.year OR items.area IS NOT excluded.area OR items.lang IS NOT excluded.lang OR items.pic IS NOT excluded.pic OR items.remarks IS NOT excluded.remarks OR items.content IS NOT excluded.content OR items.actor IS NOT excluded.actor OR items.director IS NOT excluded.director OR items.play_from IS NOT excluded.play_from OR items.play_url IS NOT excluded.play_url OR items.down_from IS NOT excluded.down_from OR items.down_url IS NOT excluded.down_url OR items.source_time IS NOT excluded.source_time";
export async function upsertItems(env, sourceId, items) {
  let n = 0, changed = 0;
  for (let i = 0; i < items.length; i += 40) {
    const chunk = items.slice(i, i + 40);
    // 入库前按唯一键查旧行（走索引、每批最多 40 行），算计数增量：新片/分类年份/能播变化才记
    let oldMap = new Map();
    try {
      const ph = chunk.map(() => "?").join(",");
      const old = await env.DB.prepare("SELECT source_vod_id, category, year, title, type_name, play_from, play_url, check_status, check_fails, checked_at FROM items WHERE source_id=? AND source_vod_id IN (" + ph + ")")
        .bind(sourceId, ...chunk.map((it) => it.source_vod_id)).all();
      oldMap = new Map((old.results || []).map((r) => [String(r.source_vod_id), r]));
    } catch {}
    const res = await env.DB.batch(chunk.map((it) =>
      env.DB.prepare(UPSERT_SQL).bind(sourceId, it.source_vod_id, it.title, it.sub_title, it.type_id, it.type_name, it.category || categoryOf(it.type_name, it.title), it.year, it.area, it.lang, it.pic, it.remarks, it.content, it.actor, it.director, it.play_from, it.play_url, it.down_from, it.down_url, it.source_time, it.raw_json)
    ));
    chunk.forEach((it, idx) => {
      const ch = (res && res[idx] && res[idx].meta && res[idx].meta.changes) || 0;
      changed += ch;
      if (!ch) return; // 字段全没变，计数不变
      const old = oldMap.get(String(it.source_vod_id));
      const newCat = it.category || categoryOf(it.type_name, it.title);
      const newPlayable = !!it.play_url && hasUsableLine({ play_url: it.play_url, play_from: it.play_from, checked_at: old && old.checked_at, check_fails: old && old.check_fails, check_status: old && old.check_status })
        && !(old && (old.check_status === "dead" || Number(old.check_fails) > 0));
      const oldPlayable = !!old && !!old.play_url && old.check_status !== "dead" && !(Number(old.check_fails) > 0) && hasUsableLine(old);
      if (oldPlayable) countsDeltaAdd(old.category, old.year, old.title, old.type_name, -1);
      if (newPlayable) countsDeltaAdd(newCat, it.year, it.title, it.type_name, 1);
    });
    n += chunk.length;
  }
  if (changed > 0) invalidateListCaches();
  return n;
}
// 搜索/详情透传入库：上游列表项字段常不全（无播放地址等），空字段保留本地已有值，避免冲掉已采数据
export const ITEM_FIELDS = ["title", "sub_title", "type_id", "type_name", "year", "area", "lang", "pic", "remarks", "content", "actor", "director", "play_from", "play_url", "down_from", "down_url", "source_time"];
export async function upsertItemsMerged(env, sourceId, items) {
  if (!items.length) return 0;
  const ids = items.map((it) => it.source_vod_id);
  const ph = ids.map(() => "?").join(",");
  const res = await env.DB.prepare("SELECT " + ITEM_DETAIL_COLS + " FROM items WHERE source_id = ? AND source_vod_id IN (" + ph + ")").bind(sourceId, ...ids).all();
  const existing = new Map((res.results || []).map((r) => [String(r.source_vod_id), r]));
  const merged = items.map((it) => {
    const old = existing.get(String(it.source_vod_id));
    if (!old) return it;
    const out = { ...it };
    for (const f of ITEM_FIELDS) if (!out[f] && old[f]) out[f] = old[f];
    return out;
  });
  return upsertItems(env, sourceId, merged);
}
// ---------- 搜索/详情上游透传：本地没采到的剧，带 wd 搜索时并行问上游并入库 ----------
// 只问 enabled 的 maccms/maccms-variant 源；单源失败/超时不拖垮整体；成人词不问上游，结果再过硬排除。
export async function listSearchableSources(env) {
  const res = await env.DB.prepare("SELECT * FROM sources WHERE enabled=1 AND kind IN ('maccms', 'maccms-variant') ORDER BY id").all();
  return res.results || [];
}
export function buildUpstreamSearchUrl(source, wd, pg) {
  const u = new URL(source.api_url);
  u.searchParams.set("ac", "videolist");
  u.searchParams.set("at", "json");
  u.searchParams.set("wd", wd);
  u.searchParams.set("pg", String(pg || 1));
  u.searchParams.delete("ids");
  u.searchParams.delete("t");
  return u.toString();
}
export function buildUpstreamDetailUrl(source, sourceVodId) {
  const u = new URL(source.api_url);
  u.searchParams.set("ac", "detail");
  u.searchParams.set("at", "json");
  u.searchParams.set("ids", String(sourceVodId));
  u.searchParams.delete("wd");
  u.searchParams.delete("pg");
  u.searchParams.delete("t");
  return u.toString();
}
export function matchesKeyword(it, wd) {
  const hay = [it.title, it.sub_title, it.actor, it.director].join(" ").toLowerCase();
  if (searchAliasTerms(wd).some((t) => hay.includes(t.toLowerCase()))) return true;
  const ym = wd.match(/^(19|20)(\d{2})年?春晚$/);
  return !!(ym && hay.includes("春节联欢晚会") && extractYear(it.year) === ym[1] + ym[2]);
}
export const upstreamSearchCache = new Map();
export async function searchUpstream(env, wd, opts) {
  if (!wd || ADULT_BLOCK_RE.test(wd)) return;
  // 同词 5 分钟内不重复问上游/重复入库（省 D1 写与上游请求）
  const deep = !!(opts && opts.deep);
  const cacheKey = deep ? wd + "#deep" : wd;
  const lastAt = upstreamSearchCache.get(cacheKey) || 0;
  if (Date.now() - lastAt < (deep ? 21600000 : 7200000)) return; // 普通2h；搜不到深补采6h一次，省D1/上游
  upstreamSearchCache.set(cacheKey, Date.now());
  const alias = isChunwanWd(wd) && wd !== "春节联欢晚会" ? "春节联欢晚会" : "";
  if (alias && Date.now() - (upstreamSearchCache.get(alias) || 0) >= 7200000) {
    upstreamSearchCache.set(alias, Date.now());
    try { await searchUpstream(env, alias); } catch {}
  }
  if (upstreamSearchCache.size > 100) upstreamSearchCache.clear();
  let sources = [];
  try { sources = await listSearchableSources(env); } catch { return; }
  for (let i = 0; i < sources.length; i += 4) {
    const batch = sources.slice(i, i + 4);
    await Promise.allSettled(batch.map(async (source) => {
      // 正剧常不在上游搜索第 1 页（如意搜《狂飙》正剧在第 2 页）：没搜到同名正剧就翻页，最多 3 页；
      // 春晚例外翻 6 页不早停：如意 1983/1984/1985/1990/1994/2008 央视春晚在第 4 页（2026-12-23 实查）
      const maxPg = isChunwanWd(wd) ? 6 : (deep ? 4 : 3); // 深补采只翻到第4页，限量守D1
      for (let pg = 1; pg <= maxPg; pg++) {
        const data = await fetchUpstreamJson(buildUpstreamSearchUrl(source, wd, pg), env, { timeoutMs: 10000, attempts: 1 });
        const items = extractList(data).map(normalizeItem).filter((x) => x && x.source_vod_id !== "" && x.title && !isAdultItem(x) && matchesKeyword(x, wd)).slice(0, deep ? 20 : 50);
        if (items.length) await upsertItemsMerged(env, source.id, items);
        if (!deep && !isChunwanWd(wd) && items.some((x) => titlesMatch(x.title, wd))) break;
        if (pg >= extractPagecount(data)) break;
      }
    }));
  }
}
export async function syncSource(env, source, pagesWanted, opts) {
  const started = new Date().toISOString();
  let fetched = 0, upserted = 0, pagesDone = 0;
  let lastPage = (source.next_page && source.next_page > 0) ? source.next_page : 1;
  let nextPage = lastPage, status = "ok", errorMsg = "";
  if (source.kind === "unsupported" || source.kind === "live") {
    status = source.kind === "live" ? "skipped" : "error";
    errorMsg = source.kind === "live"
      ? "直播源为预留类型，不走点播同步；待提供直播订阅样例（m3u/txt）并对齐壳的直播导入格式后再启用"
      : "非标准接口，未支持：需要该接口的真实响应样例 JSON 才能写适配器；未按 MacCMS 解析、未入库";
    const finished0 = new Date().toISOString();
    try {
      await env.DB.prepare("UPDATE sources SET last_sync_at=?, last_status=?, last_error=?, updated_at=datetime('now') WHERE id=?").bind(finished0, status, errorMsg, source.id).run();
      await env.DB.prepare("INSERT INTO sync_logs (source_id, started_at, finished_at, pages, fetched, upserted, status, error) VALUES (?, ?, ?, 0, 0, 0, ?, ?)").bind(source.id, started, finished0, status, errorMsg).run();
    } catch {}
    return { source_id: source.id, name: source.name, pages: 0, fetched: 0, upserted: 0, status, error: errorMsg, next_page: nextPage, started_at: started, finished_at: finished0 };
  }
  // 同源本轮所有页先内存去重再一次入库（D1 省：少 batch 调用；未变行 upsert 的 WHERE 本就不写）
  // collected 放 try 外：后面某一页超时，已拉到的页照样入库，不整轮丢弃
  //（2026-12-27 实证：量子拉了 10 页 194 条、游标页超时，整轮入库 0）
  const collected = new Map();
  try {
    const bad0 = validateUpstreamUrl(source.api_url, env);
    if (bad0) throw new Error("SSRF 防护拦截：" + bad0);
    const ingest = (rawList, onlyYear) => {
      fetched += rawList.length;
      for (const x of rawList.map(normalizeItem)) {
        if (!x || x.source_vod_id === "" || isAdultItem(x)) continue;
        if (onlyYear && extractYear(x.year) !== String(onlyYear)) continue;
        collected.set(x.source_vod_id, x);
      }
    };
    if (opts && opts.freshYears) {
      // 每轮先拉第 1 页最新（上游按更新时间排），再按年份历年各拉最新一页补齐（2026-12-26 Lin 定，别漏年），
      // 最后才翻游标老库页（下方循环）。年份范围与分类行一致：当前年往前 10 年（未来年不采）。
      let plainTotal = 0;
      try {
        const first = await fetchUpstreamJson(buildUpstreamUrl(source, 1), env);
        plainTotal = extractTotal(first);
        ingest(extractList(first), 0);
        pagesDone += 1;
      } catch (e) {
        if (!errorMsg) errorMsg = ("第1页最新拉取失败：" + (e && e.message ? e.message : String(e))).slice(0, 500);
      }
      let yearIgnored = false; // 探测到 year 参数被忽略后，本轮剩余年份改 wd 兜底
      const maxY = currentYear();
      for (let y = maxY; y >= maxY - 9; y--) {
        await sleep(200);
        try {
          if (!yearIgnored) {
            const data = await fetchUpstreamJson(buildUpstreamYearUrl(source, y, false), env);
            const rawList = extractList(data);
            // total 与无筛选一致且一页里没一条该年份 = year 参数被忽略（如意实测），切 wd 重拉本年
            if (plainTotal > 0 && extractTotal(data) === plainTotal && !rawList.some((r) => extractYear(r && (r.vod_year ?? r.year)) === String(y))) {
              yearIgnored = true;
            } else {
              ingest(rawList, y);
              pagesDone += 1;
              continue;
            }
          }
          const data = await fetchUpstreamJson(buildUpstreamYearUrl(source, y, true), env);
          ingest(extractList(data), y);
          pagesDone += 1;
        } catch (e) {
          if (!errorMsg) errorMsg = ("年份 " + y + " 拉取失败：" + (e && e.message ? e.message : String(e))).slice(0, 500);
        }
      }
    }
    for (let p = 0; p < pagesWanted; p++) {
      if (p > 0 || (opts && opts.freshYears)) await sleep(350);
      let data;
      try {
        data = await fetchUpstreamJson(buildUpstreamUrl(source, lastPage), env);
      } catch (e) {
        // 游标页失败不推进 next_page，下轮重试这一页；已拉到的页下面照常入库
        if (!errorMsg) errorMsg = ("游标页 " + lastPage + " 拉取失败：" + (e && e.message ? e.message : String(e))).slice(0, 500);
        break;
      }
      const rawList = extractList(data);
      const pagecount = extractPagecount(data);
      ingest(rawList, 0);
      pagesDone += 1;
      const thisPage = lastPage;
      lastPage += 1;
      if (pagecount > 0 && thisPage >= pagecount) { nextPage = 1; break; }
      nextPage = lastPage;
      if (!rawList.length) { nextPage = thisPage + 1; break; }
    }
  } catch (e) {
    if (!errorMsg) errorMsg = (e && e.message ? e.message : String(e)).slice(0, 500);
  }
  if (collected.size) {
    try { upserted += await upsertItems(env, source.id, [...collected.values()]); }
    catch (e) { if (!errorMsg) errorMsg = ("入库失败：" + (e && e.message ? e.message : String(e))).slice(0, 500); }
  }
  if (!pagesDone) status = "error"; // 一页都没拉到才算整轮失败；部分失败 status 仍 ok、error 字段留痕
  const finished = new Date().toISOString();
  try {
    await env.DB.prepare("UPDATE sources SET next_page=?, last_sync_at=?, last_status=?, last_error=?, updated_at=datetime('now') WHERE id=?").bind(nextPage, finished, status, errorMsg, source.id).run();
    await env.DB.prepare("INSERT INTO sync_logs (source_id, started_at, finished_at, pages, fetched, upserted, status, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(source.id, started, finished, pagesDone, fetched, upserted, status, errorMsg).run();
  } catch (e) {
    if (!errorMsg) errorMsg = (e && e.message ? e.message : String(e)).slice(0, 500);
  }
  return { source_id: source.id, name: source.name, pages: pagesDone, fetched, upserted, status, error: errorMsg, next_page: nextPage, started_at: started, finished_at: finished };
}
export async function listSyncableSources(env) {
  const res = await env.DB.prepare("SELECT * FROM sources WHERE enabled=1 AND kind NOT IN ('live', 'unsupported') ORDER BY id").all();
  return res.results || [];
}
export async function syncAll(env, pagesWanted) {
  const rows = await listSyncableSources(env);
  const results = [];
  for (let i = 0; i < rows.length; i++) {
    if (i > 0) await sleep(350);
    results.push(await syncSource(env, rows[i], pagesWanted));
  }
  return results;
}
// Cron 分片轮转：每轮只跑 CRON_BATCH_SOURCES 个源，源间错峰不齐射。现 3 源 x(1+10年+1老页)=36 次上游请求/轮。
export async function syncCronBatch(env) {
  const rows = await listSyncableSources(env);
  if (!rows.length) return [];
  const slot = Math.floor(Date.now() / (30 * 60 * 1000));
  const start = (slot * CRON_BATCH_SOURCES) % rows.length;
  const batch = [];
  for (let i = 0; i < Math.min(CRON_BATCH_SOURCES, rows.length); i++) batch.push(rows[(start + i) % rows.length]);
  const results = [];
  for (let i = 0; i < batch.length; i++) {
    if (i > 0) await sleep(350);
    results.push(await syncSource(env, batch[i], 1, { freshYears: true })); // 每轮每源：第1页最新+历年各1页+游标老库1页
  }
  return results;
}
