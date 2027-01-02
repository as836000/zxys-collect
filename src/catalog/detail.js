import { ITEM_DETAIL_COLS, RANK_ORDER_SQL, WEB_COLS, WEB_ID_OFFSET, coreTitle, isSuspectLine, mergeWebIntoRow, playRank, playVerified, speedTier, titlesMatch, toVod, toWebVod, yearsCompatible } from "./model.js";
import { enrichRowWithWeb, findMatchedItem, persistWebMatch, queryWebForRows } from "./web-merge.js";
import { raceTimeout } from "../playback.js";
import { buildUpstreamDetailUrl, listSearchableSources, searchUpstream, upsertItemsMerged } from "../sync.js";
import { isYoukuLine } from "../tvbox-config.js";
import { extractList, fetchUpstreamJson, normalizeItem } from "../upstream.js";
import { isAdultItem, requireDb, str } from "../util.js";
import { isAdultWebMeta } from "../web/html.js";
import { isYoutubeWebItem } from "../web/pan-search.js";
import { appendWebPlayLines } from "../web/play-lines.js";

// 详情兜底：本地没有或无播放地址时去对应源上游拉完整字段入库；纯数字 id 无源信息时并行问全部可搜源
export async function fetchUpstreamDetail(env, source, sourceVodId) {
  const data = await fetchUpstreamJson(buildUpstreamDetailUrl(source, sourceVodId), env, { timeoutMs: 10000, attempts: 1 });
  const items = extractList(data)
    .map(normalizeItem)
    .filter((x) => x && x.source_vod_id !== "" && !isAdultItem(x));
  const hit = items.find((x) => String(x.source_vod_id) === String(sourceVodId)) || items[0];
  if (!hit) return null;
  await upsertItemsMerged(env, source.id, [hit]);
  return env.DB.prepare("SELECT " + ITEM_DETAIL_COLS + " FROM items WHERE source_id = ? AND source_vod_id = ?").bind(source.id, hit.source_vod_id).first();
}
// 网页资料详情：先认已记下的匹配；没有就现去上游按片名搜索找可播条目，找到记下匹配下次直接出；
// 找不到返回资料本身 + 空线路 + remarks「暂无播放源」，不报错、不让 App 崩。
export async function resolveWebDetail(env, webId, ctx, origin) {
  let w = null;
  try { w = await env.DB.prepare("SELECT " + WEB_COLS + " FROM web_items WHERE id=?").bind(webId).first(); } catch { return null; }
  if (!w || !w.title || isAdultWebMeta(w) || isYoutubeWebItem(w)) return null;
  let matched = await findMatchedItem(env, w);
  if (!matched || !matched.play_url) {
    try { const p = searchUpstream(env, coreTitle(w.title)); if (ctx && ctx.waitUntil) ctx.waitUntil(p.catch(() => {})); await raceTimeout(p, 5000, null); } catch {}
    const again = await findMatchedItem(env, w);
    if (again) matched = again;
  }
  if (matched && !matched.play_url) {
    try {
      const sources = await listSearchableSources(env);
      const src = sources.find((x) => x.id === matched.source_id);
      if (src) {
        const hit = await fetchUpstreamDetail(env, src, matched.source_vod_id);
        if (hit && titlesMatch(hit.title, w.title)) matched = hit;
      }
    } catch {}
  }
  if (matched && !isAdultItem(matched)) {
    await persistWebMatch(env, w, matched);
    const vod = toVod(mergeWebIntoRow(matched, w), true);
    await mergeSameTitleLines(env, matched, vod);
    const cands2 = await queryWebForRows(env, [matched]);
    await appendWebPlayLines(env, vod, [w, ...(cands2 || []).filter((x) => x.id !== w.id && titlesMatch(matched.title, x.title) && yearsCompatible(matched.year, x.year))], ctx, origin);
    if (!vod.vod_play_url && !str(vod.vod_remarks).includes("暂无")) vod.vod_remarks = (vod.vod_remarks ? vod.vod_remarks + " · " : "") + "暂无播放源";
    return vod;
  }
  const webVod = toWebVod(w, true);
  const cands = await queryWebForRows(env, [{ title: w.title }]);
  const lineCands = [w, ...(cands || []).filter((x) => x.id !== w.id && titlesMatch(w.title, x.title) && yearsCompatible(w.year, x.year))];
  if (/中央(广播电视总台|电视台)春节联欢晚会/.test(w.title || "")) {
    try {
      const hj = await env.DB.prepare("SELECT " + WEB_COLS + " FROM web_items WHERE title LIKE '%历年春晚合集%' AND play_url <> '' ORDER BY updated_at DESC LIMIT 2").all();
      for (const x of (hj.results || [])) if (!lineCands.some((y) => y.id === x.id)) lineCands.push(x);
    } catch {}
  }
  await appendWebPlayLines(env, webVod, lineCands, ctx, origin);
  return webVod;
}
// 详情合并同片其他源的线路：播放器点开一条就能在详情里换到能播的线，不用退回搜索换条目。
// 顺序：能播条目的线在前；m3u8 直链线优先于分享页线（分享页靠嗅探、常失败）；再按测速档（快→未知→很慢）、估算起播用时。
// 只读库里已有的检测结果，打开详情不现场测速（保持详情快）。
export async function mergeSameTitleLines(env, row, vod) {
  try {
    const res = await env.DB.prepare(
      "SELECT " + ITEM_DETAIL_COLS + " FROM items WHERE title = ? AND id <> ? AND play_url <> '' " +
      "ORDER BY " + RANK_ORDER_SQL + ", updated_at DESC LIMIT 5"
    ).bind(row.title, row.id).all();
    const others = (res.results || []).filter((r) => !isAdultItem(r) && titlesMatch(r.title, row.title) && yearsCompatible(r.year, row.year));
    const entries = [];
    const collect = (r) => {
      const froms = str(r.play_from).split("$$$"), urls = str(r.play_url).split("$$$");
      urls.forEach((u, i) => {
        if (!u.trim()) return;
        const from = (froms[i] || ("线路" + (i + 1))).trim();
        if (isYoukuLine(from, u)) return;
        if (isSuspectLine(from) && !playVerified(r)) return; // 量子死线不输出，探活通过才放出
        const verified = playVerified(r);
        entries.push({ from, url: u, rank: playRank(r), m3u8: /\.m3u8(\?|$)/i.test(u) ? 0 : 1, sp: verified ? speedTier(r) : 3, ms: verified && Number(r.check_ms) > 0 ? Number(r.check_ms) : 99999 });
      });
    };
    collect(row); others.forEach(collect);
    // 死线（连续2次确认失效）有能播替代就直接不输出，播放器不用逐条等看门狗；全死才保留兜底
    const usable = entries.filter((e) => e.rank < 3);
    const ordered = (usable.length ? usable : entries).sort((a, b) => a.rank - b.rank || a.m3u8 - b.m3u8 || a.sp - b.sp || a.ms - b.ms);
    const seenFrom = new Set(), fromOut = [], urlOut = [];
    for (const e of ordered) {
      if (seenFrom.has(e.from) || fromOut.length >= 6) continue;
      seenFrom.add(e.from); fromOut.push(e.from); urlOut.push(e.url);
    }
    if (fromOut.length) { vod.vod_play_from = fromOut.join("$$$"); vod.vod_play_url = urlOut.join("$$$"); }
    else {
      vod.vod_play_from = ""; vod.vod_play_url = "";
      if (!str(vod.vod_remarks).includes("暂无可用线路")) vod.vod_remarks = (vod.vod_remarks ? vod.vod_remarks + " · " : "") + "暂无可用线路";
    }
  } catch {}
  return vod;
}
export async function resolveDetail(env, idsParam, ctx, origin) {
  requireDb(env);
  const ids = str(idsParam).split(",").map((s) => s.trim()).filter(Boolean);
  const found = [];
  let webCands = null;
  for (const id of ids) {
    if (/^web:\d+$/.test(id) || (/^\d+$/.test(id) && Number(id) >= WEB_ID_OFFSET)) {
      const webId = id.startsWith("web:") ? parseInt(id.slice(4), 10) : Number(id) - WEB_ID_OFFSET;
      const vod = await resolveWebDetail(env, webId, ctx, origin);
      if (vod) found.push(vod);
      continue;
    }
    let row = null, sourceId = 0, sourceVodId = id;
    const idx = id.indexOf(":");
    const head = idx > 0 ? id.slice(0, idx) : "";
    if (idx > 0 && /^\d+$/.test(head)) {
      sourceId = parseInt(head, 10);
      sourceVodId = id.slice(idx + 1);
      row = await env.DB.prepare("SELECT " + ITEM_DETAIL_COLS + " FROM items WHERE source_id = ? AND source_vod_id = ?").bind(sourceId, sourceVodId).first();
    }
    if (!row && !sourceId && /^\d+$/.test(id)) {
      // 纯数字先按 items 主键查（现行 vod_id），查不到再按源内 ID 兜底（旧用法）
      row = await env.DB.prepare("SELECT " + ITEM_DETAIL_COLS + " FROM items WHERE id = ?").bind(Number(id)).first();
      if (row) { sourceId = row.source_id; sourceVodId = row.source_vod_id; }
    }
    if (!row && !sourceId) {
      row = await env.DB.prepare("SELECT " + ITEM_DETAIL_COLS + " FROM items WHERE source_vod_id = ? ORDER BY updated_at DESC LIMIT 1").bind(id).first();
      if (row) { sourceId = row.source_id; sourceVodId = row.source_vod_id; }
    }
    if (!row || !row.play_url) {
      // 本地没有或没播放地址：问上游兜底，失败则退回本地行（没有就跳过）
      try {
        const sources = await listSearchableSources(env);
        const targets = sourceId ? sources.filter((s) => s.id === sourceId) : sources;
        const settled = await raceTimeout(Promise.allSettled(targets.map((s) => fetchUpstreamDetail(env, s, sourceVodId))), 6000, []);
        const hit = settled.map((r) => (r.status === "fulfilled" ? r.value : null)).find((r) => r && r.play_url)
          || settled.map((r) => (r.status === "fulfilled" ? r.value : null)).find(Boolean);
        if (hit) row = hit;
      } catch {}
    }
    if (row && !isAdultItem(row)) {
      if (!webCands) webCands = await queryWebForRows(env, [row]);
      const vod = toVod(enrichRowWithWeb(row, webCands), true);
      await mergeSameTitleLines(env, row, vod);
      const lineCands = (webCands || []).filter((w) => titlesMatch(row.title, w.title) && yearsCompatible(row.year, w.year));
      if (/中央(广播电视总台|电视台)春节联欢晚会/.test(row.title || "")) {
        try {
          const hj = await env.DB.prepare("SELECT " + WEB_COLS + " FROM web_items WHERE title LIKE '%历年春晚合集%' AND play_url <> '' ORDER BY updated_at DESC LIMIT 2").all();
          for (const w of (hj.results || [])) if (!lineCands.some((x) => x.id === w.id)) lineCands.push(w);
        } catch {}
      }
      await appendWebPlayLines(env, vod, lineCands, ctx, origin);
      if (!vod.vod_play_url) {
        // 只有量子死线：现搜上游补如意条目再合并线路
        try { const p = searchUpstream(env, coreTitle(row.title)); if (ctx && ctx.waitUntil) ctx.waitUntil(p.catch(() => {})); await raceTimeout(p, 5000, null); await mergeSameTitleLines(env, row, vod); } catch {}
      }
      found.push(vod);
    }
  }
  return found;
}
