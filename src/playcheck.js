import { HAS_SPEED_COL } from "./catalog/model.js";
import { invalidateListCaches } from "./catalog/queries.js";
import { validateUpstreamUrl } from "./upstream.js";
import { clampInt, str } from "./util.js";

// ---------- 播放源检测：Cron 分批抽查 m3u8 线路（无 m3u8 才查首线），明确失效连续2次标 dead ----------
// 节奏（2027-01-02 改）：一天 20 轮（slot%4==2 每 2 小时 + slot%4==0 非采集槽），每轮选 30 条（嫌疑优先 10 + 最久没查），
// 按子请求预算实查约 12–20 条，日约 300 条真查；D1 写约 2 千行/天（每条更新连带 check_* 索引约 7 写）。
// 原来一轮 60 条并发最多 180 个请求，免费档 50 个之后的 fetch 全抛错被记 unknown 还刷了 checked_at（假装查过）。
// 嫌疑线下一轮优先复查、连续 2 次确认标 dead。check_ms 存估算起播用时、speed_kbps 存吞吐，供列表/详情排序。误杀防护：超时/403/405/5xx
// 一律不算死（防盗链认 UA/Referer），只有 404/410/域名解析失败记失败，连续2次才 dead。
export const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
// 测速（2027-01-02 Lin：「通和快的片排前面」）：列表通了再下首个分片，check_ms 改存「估算起播用时」
// = 列表响应 + 解 master 子列表 + 首个分片下完（≤512KB/3 秒，没下完按 Content-Length 外推，最多按 4MB 算），
// speed_kbps 存分片实测吞吐。分片拿不到只记速度未知（speed_kbps=NULL、check_ms=列表延迟），不影响通/死判定。
// 子请求预算：免费档每次调用最多 50 个外部请求（含每一跳重定向；D1 另算，不占这 50），
// 每次检测调用最多用 PLAY_FETCH_BUDGET 个，用完后剩下的条目本轮不查、不写库（checked_at 不动，下轮优先）。
export const PLAY_FETCH_BUDGET = 40;
export const SLOW_KBPS = 300; // 低于它算「很慢」，排在有测速的快线之后（与 model.js 排序一致）
const SEG_CAP_BYTES = 512 * 1024, SEG_BODY_MS = 3000, SEG_MIN_BYTES = 16 * 1024, SEG_EXTRAPOLATE_MAX = 4 * 1024 * 1024, MS_CAP = 60000;
export function firstPlayUrl(playUrl) {
  const m = str(playUrl).match(/https?:\/\/[^\s$#]+/i);
  return m ? m[0] : "";
}
// 每条线路取第一集地址；优先 m3u8 直链线（量子第一线是 share 分享页，查它通不代表能播，
// 2026-12-18 藏海传 lzm3u8 已404而分享页还活着，检测一直没标 dead 就是这个漏）
export function playLineUrls(playUrl) {
  const m3u8 = [], other = [];
  for (const line of str(playUrl).split("$$$")) {
    const firstEp = line.split("#")[0] || "";
    const i = firstEp.indexOf("$");
    const u = (i >= 0 ? firstEp.slice(i + 1) : firstEp).trim();
    if (!/^https?:\/\//i.test(u)) continue;
    (/\.m3u8(\?|$)/i.test(u) ? m3u8 : other).push(u);
  }
  return { m3u8, other };
}
export async function probeItemPlay(env, playUrl, budget) {
  const bud = budget || newFetchBudget(PLAY_FETCH_BUDGET);
  const { m3u8, other } = playLineUrls(playUrl);
  const targets = m3u8.length ? m3u8.slice(0, 3) : other.slice(0, 1);
  if (!targets.length) return { verdict: "unknown", ms: null, kbps: null };
  // 逐条查、第一条通就停（判定与原来并发查全部一样：任一通=ok，全明确失败=dead，其余 unknown），
  // 健康条目只花 1 次请求查列表，省下的子请求留给测速。
  let anyUnknown = false;
  for (let i = 0; i < targets.length; i++) {
    const r = await probePlayUrl(targets[i], env, bud).catch(() => ({ verdict: "unknown", ms: null }));
    if (r.verdict === "skip") return { verdict: "skip", ms: null, kbps: null }; // 预算用完、没查完不下结论
    if (r.verdict === "ok") {
      // 测速：列表通了再拉首个分片（master 先解到子列表）。分片失败只算「速度未知」，绝不影响判定。
      let sp = null;
      if (r.text) { try { sp = await measureFirstSegment(env, r.url, r.text, bud); } catch { sp = null; } }
      if (sp) return { verdict: "ok", ms: Math.min(MS_CAP, r.ms + sp.ms), kbps: sp.kbps };
      return { verdict: "ok", ms: Math.min(MS_CAP, r.ms), kbps: null };
    }
    if (r.verdict === "unknown") anyUnknown = true;
  }
  return { verdict: anyUnknown ? "unknown" : "dead", ms: null, kbps: null };
}
export function newFetchBudget(n) { return { left: n, used: 0 }; }
function spend(budget) {
  if (!budget || budget.left <= 0) return false;
  budget.left--; budget.used++;
  return true;
}
function cancelBody(res) { try { if (res && res.body) res.body.cancel(); } catch {} }
// 带预算的手动重定向：每跳都算 1 次子请求、都过 SSRF 校验。返回 { res, url } 或 { skip } / { error }
async function fetchHops(env, url, budget, headersFor, signal) {
  let current = url;
  for (let hop = 0; hop <= 3; hop++) {
    if (validateUpstreamUrl(current, env)) return { error: "ssrf" };
    if (!spend(budget)) return { skip: true };
    const res = await fetch(current, { method: "GET", redirect: "manual", signal, headers: headersFor(current) });
    if (res.status >= 300 && res.status < 400) {
      cancelBody(res);
      const loc = res.headers.get("Location");
      if (!loc) return { error: "noloc" };
      try { current = new URL(loc, current).toString(); } catch { return { error: "badloc" }; }
      continue;
    }
    return { res, url: current };
  }
  return { error: "hops" };
}
const uaHeaders = (extra) => (u) => ({ "User-Agent": BROWSER_UA, "Referer": new URL(u).origin + "/", ...(extra || {}) });
// 从媒体列表取第一个分片地址；是 master（#EXT-X-STREAM-INF）则返回第一个子列表地址
export function firstHlsRef(text, baseUrl) {
  const lines = str(text).split(/\r?\n/).map((x) => x.trim());
  const isMaster = lines.some((l) => l.startsWith("#EXT-X-STREAM-INF"));
  let wantVariant = false;
  for (const l of lines) {
    if (!l) continue;
    if (l.startsWith("#")) { if (l.startsWith("#EXT-X-STREAM-INF")) wantVariant = true; continue; }
    if (isMaster && !wantVariant) continue;
    try { return { kind: isMaster ? "variant" : "segment", url: new URL(l, baseUrl).toString() }; } catch { return null; }
  }
  return null;
}
// 下首个分片（≤512KB 或 3 秒，到了就断）：ms = 解子列表 + 分片首包 + 下载用时（没下完按 Content-Length 外推到整片），
// kbps = 已下字节×8 / 从发请求到停的总用时（含首包，偏保守）。拿不到就回 null（速度未知）。
export async function measureFirstSegment(env, playlistUrl, text, budget) {
  const t0 = Date.now();
  let ref = firstHlsRef(text, playlistUrl);
  if (ref && ref.kind === "variant") {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    try {
      const h = await fetchHops(env, ref.url, budget, uaHeaders(), ctrl.signal);
      if (!h.res) return null;
      if (h.res.status < 200 || h.res.status >= 300) { cancelBody(h.res); return null; }
      const sub = await h.res.text();
      if (!sub.includes("#EXTM3U")) return null;
      ref = firstHlsRef(sub, h.url);
      if (ref && ref.kind !== "segment") return null;
    } catch { return null; } finally { clearTimeout(timer); }
  }
  if (!ref || /\.m3u8(\?|$)/i.test(ref.url)) return null;
  const ctrl = new AbortController();
  const headerTimer = setTimeout(() => ctrl.abort(), 4000);
  const tSeg = Date.now();
  let h;
  try { h = await fetchHops(env, ref.url, budget, uaHeaders({ "Range": "bytes=0-" + (SEG_CAP_BYTES - 1) }), ctrl.signal); }
  catch { clearTimeout(headerTimer); return null; }
  clearTimeout(headerTimer);
  if (!h.res) return null;
  const res = h.res;
  if ((res.status !== 200 && res.status !== 206) || !res.body) { cancelBody(res); return null; }
  const ttfb = Date.now() - tSeg;
  let total = 0;
  const cr = res.headers.get("Content-Range"), cl = res.headers.get("Content-Length");
  if (cr && /\/(\d+)\s*$/.test(cr)) total = parseInt(cr.match(/\/(\d+)\s*$/)[1], 10);
  else if (res.status === 200 && cl) total = parseInt(cl, 10) || 0;
  let bytes = 0, truncated = false;
  const reader = res.body.getReader();
  const bodyTimer = setTimeout(() => { truncated = true; try { reader.cancel(); } catch {} try { ctrl.abort(); } catch {} }, SEG_BODY_MS);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value ? value.byteLength : 0;
      if (bytes >= SEG_CAP_BYTES) { truncated = true; break; }
    }
  } catch { truncated = true; }
  clearTimeout(bodyTimer);
  try { reader.cancel(); } catch {}
  const segMs = Date.now() - tSeg;
  if (bytes < SEG_MIN_BYTES) return null; // 太少测不准（或被掐断），算未知
  const kbps = Math.max(1, Math.round((bytes * 8) / Math.max(1, segMs)));
  let segFullMs = segMs;
  if (truncated && total > bytes) segFullMs = ttfb + Math.round((segMs - ttfb) * Math.min(total, SEG_EXTRAPOLATE_MAX) / bytes);
  return { ms: (tSeg - t0) + segFullMs, kbps };
}
export async function probePlayUrl(url, env, budget) {
  if (validateUpstreamUrl(url, env)) return { verdict: "unknown", ms: null };
  const bud = budget || newFetchBudget(PLAY_FETCH_BUDGET);
  const isM3u8 = /\.m3u8(\?|$)/i.test(url);
  const t0 = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  let h;
  try {
    // m3u8 要整份内容（判假活 + 找首个分片），不带 Range（个别 CDN 认 Range 只回 1 字节会被误判假活）；分享页仍只要 1 字节
    h = await fetchHops(env, url, bud, uaHeaders(isM3u8 ? null : { "Range": "bytes=0-0" }), ctrl.signal);
  } catch (e) {
    clearTimeout(timer);
    const msg = String(e && e.message || e);
    if (/too many subrequests/i.test(msg)) return { verdict: "skip", ms: null };
    return { verdict: /dns|resolve|enotfound|getaddrinfo|name_not_resolved/i.test(msg) ? "dead" : "unknown", ms: null };
  }
  if (h.skip) { clearTimeout(timer); return { verdict: "skip", ms: null }; }
  if (!h.res) { clearTimeout(timer); return { verdict: "unknown", ms: null }; }
  const res = h.res;
  if (res.status === 404 || res.status === 410) { clearTimeout(timer); cancelBody(res); return { verdict: "dead", ms: null }; }
  if (res.status >= 200 && res.status < 300) {
    // m3u8 线回 200 但内容不是播放列表（跳 expired.html）= 假活，算死
    if (isM3u8) {
      let text = "";
      try { text = (await res.text()).slice(0, 65536); } catch {}
      clearTimeout(timer);
      const ms = Date.now() - t0;
      if (text && !text.includes("#EXTM3U")) return { verdict: "dead", ms: null };
      return { verdict: "ok", ms, url: h.url, text };
    }
    clearTimeout(timer); cancelBody(res);
    return { verdict: "ok", ms: Date.now() - t0 };
  }
  clearTimeout(timer);
  cancelBody(res);
  return { verdict: "unknown", ms: null }; // 403/405/429/5xx 等不算死
}
export async function runPlayChecks(env, limit) {
  const cap = clampInt(limit, 30, 1, 120);
  const suspectCap = Math.min(10, cap);
  const budget = newFetchBudget(clampInt(env && env.PLAY_CHECK_FETCH_BUDGET, PLAY_FETCH_BUDGET, 5, 5000)); // 升付费档可调大
  const cols = "id,play_url,check_status,check_fails";
  const suspect = await env.DB.prepare(
    "SELECT " + cols + " FROM items WHERE check_fails>0 ORDER BY checked_at ASC LIMIT ?"
  ).bind(suspectCap).all();
  const seen = new Set((suspect.results || []).map((r) => r.id));
  const rest = await env.DB.prepare(
    "SELECT " + cols + " FROM items WHERE play_url<>'' ORDER BY checked_at ASC LIMIT ?" // 走 checked_at 索引，禁 play_from LIKE 全表扫
  ).bind(cap).all();
  const rows = [...(suspect.results || []), ...(rest.results || []).filter((r) => !seen.has(r.id))].slice(0, cap);
  let ok = 0, dead = 0, unknown = 0, newlyDead = 0, probed = 0, skipped = 0, timed = 0;
  let next = 0;
  // 6 路并发（同时等响应头的连接上限就是 6）；预算剩不到 3 个就不再开新条目
  const worker = async () => {
    while (next < rows.length) {
      if (budget.left < 3) { skipped += rows.length - next; next = rows.length; break; }
      const row = rows[next++];
      const { verdict, ms, kbps } = await probeItemPlay(env, row.play_url, budget);
      if (verdict === "skip") { skipped++; continue; } // 预算中途用完：不下结论、不写库
      probed++;
      let fails = Number(row.check_fails) || 0;
      let status = row.check_status || "";
      if (verdict === "ok") { ok++; fails = 0; status = ""; if (kbps) timed++; }
      else if (verdict === "dead") { dead++; fails += 1; if (fails >= 2 && status !== "dead") { status = "dead"; newlyDead++; } }
      else unknown++;
      const isOk = verdict === "ok" ? 1 : 0;
      try {
        // 仍是每条一句 UPDATE：测速结果并进同一句（speed_kbps 无索引，不多算写）；不通的保留旧测速
        if (HAS_SPEED_COL) await env.DB.prepare("UPDATE items SET check_status=?, check_fails=?, checked_at=datetime('now'), check_ms=CASE WHEN ?=1 THEN ? ELSE check_ms END, speed_kbps=CASE WHEN ?=1 THEN ? ELSE speed_kbps END WHERE id=?")
          .bind(status, fails, isOk, isOk ? ms : null, isOk, isOk ? kbps : null, row.id).run();
        else await env.DB.prepare("UPDATE items SET check_status=?, check_fails=?, checked_at=datetime('now'), check_ms=CASE WHEN ?=1 THEN ? ELSE check_ms END WHERE id=?")
          .bind(status, fails, isOk, isOk ? ms : null, row.id).run();
      } catch {}
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, rows.length) }, worker));
  if (newlyDead || ok) invalidateListCaches();
  return { checked: probed, selected: rows.length, skipped, ok, speed_measured: timed, dead, unknown, newly_dead: newlyDead, subrequests: budget.used };
}
