import { invalidateListCaches } from "./catalog/queries.js";
import { validateUpstreamUrl } from "./upstream.js";
import { clampInt, str } from "./util.js";

// ---------- 播放源检测：Cron 分批抽查 m3u8 线路（无 m3u8 才查首线），明确失效连续2次标 dead ----------
// 节奏（2026-12-27 收紧）：每 2 小时一轮 60 条（嫌疑优先复查 20 + 最久没查 40），日 720 条、
// D1 写约 5 千行/天（每条更新连带 check_* 索引约 7 写，2027-01 实测；写额度约 5%）、读走 checked_at 索引约 2 千行/天，7733 条库约 11 天轮一遍、
// 嫌疑线 2 小时内复查、连续 2 次确认当天标 dead。探活延迟存 check_ms 供详情排序。误杀防护：超时/403/405/5xx
// 一律不算死（防盗链认 UA/Referer），只有 404/410/域名解析失败记失败，连续2次才 dead。
export const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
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
export async function probeItemPlay(env, playUrl) {
  const { m3u8, other } = playLineUrls(playUrl);
  const targets = m3u8.length ? m3u8.slice(0, 3) : other.slice(0, 1);
  if (!targets.length) return { verdict: "unknown", ms: null };
  const rs = await Promise.all(targets.map((u) => probePlayUrl(u, env).catch(() => ({ verdict: "unknown", ms: null }))));
  const oks = rs.filter((r) => r.verdict === "ok");
  if (oks.length) return { verdict: "ok", ms: Math.min(...oks.map((r) => r.ms || 99999)) };
  return { verdict: rs.some((r) => r.verdict === "unknown") ? "unknown" : "dead", ms: null };
}
export async function probePlayUrl(url, env) {
  if (validateUpstreamUrl(url, env)) return { verdict: "unknown", ms: null };
  const t0 = Date.now();
  let current = url;
  for (let hop = 0; hop <= 3; hop++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    let res;
    try {
      res = await fetch(current, {
        method: "GET", redirect: "manual", signal: ctrl.signal,
        headers: { "User-Agent": BROWSER_UA, "Range": "bytes=0-0", "Referer": new URL(current).origin + "/" },
      });
    } catch (e) {
      clearTimeout(timer);
      const msg = String(e && e.message || e);
      return { verdict: /dns|resolve|enotfound|getaddrinfo|name_not_resolved/i.test(msg) ? "dead" : "unknown", ms: null };
    }
    if (res.status >= 300 && res.status < 400) {
      clearTimeout(timer);
      try { if (res.body) await res.body.cancel(); } catch {}
      const loc = res.headers.get("Location");
      if (!loc) return { verdict: "unknown", ms: null };
      try { current = new URL(loc, current).toString(); } catch { return { verdict: "unknown", ms: null }; }
      if (validateUpstreamUrl(current, env)) return { verdict: "unknown", ms: null };
      continue;
    }
    if (res.status === 404 || res.status === 410) { clearTimeout(timer); try { if (res.body) await res.body.cancel(); } catch {} return { verdict: "dead", ms: null }; }
    if (res.status >= 200 && res.status < 300) {
      // m3u8 线回 200 但内容不是播放列表（跳 expired.html）= 假活，算死
      if (/\.m3u8(\?|$)/i.test(url)) {
        let text = "";
        try { text = (await res.text()).slice(0, 4096); } catch {}
        clearTimeout(timer);
        if (text && !text.includes("#EXTM3U")) return { verdict: "dead", ms: null };
      } else { clearTimeout(timer); try { if (res.body) await res.body.cancel(); } catch {} }
      return { verdict: "ok", ms: Date.now() - t0 };
    }
    clearTimeout(timer);
    try { if (res.body) await res.body.cancel(); } catch {}
    return { verdict: "unknown", ms: null }; // 403/405/429/5xx 等不算死
  }
  return { verdict: "unknown", ms: null };
}
export async function runPlayChecks(env, limit) {
  const cap = clampInt(limit, 60, 1, 120);
  const suspectCap = Math.min(20, cap);
  const cols = "id,play_url,check_status,check_fails";
  const suspect = await env.DB.prepare(
    "SELECT " + cols + " FROM items WHERE check_fails>0 ORDER BY checked_at ASC LIMIT ?"
  ).bind(suspectCap).all();
  const seen = new Set((suspect.results || []).map((r) => r.id));
  const rest = await env.DB.prepare(
    "SELECT " + cols + " FROM items WHERE play_url<>'' ORDER BY checked_at ASC LIMIT ?" // 走 checked_at 索引，禁 play_from LIKE 全表扫
  ).bind(cap).all();
  const rows = [...(suspect.results || []), ...(rest.results || []).filter((r) => !seen.has(r.id))].slice(0, cap);
  let ok = 0, dead = 0, unknown = 0, newlyDead = 0;
  for (let i = 0; i < rows.length; i += 10) {
    await Promise.all(rows.slice(i, i + 10).map(async (row) => {
      const { verdict, ms } = await probeItemPlay(env, row.play_url);
      let fails = Number(row.check_fails) || 0;
      let status = row.check_status || "";
      if (verdict === "ok") { ok++; fails = 0; status = ""; }
      else if (verdict === "dead") { dead++; fails += 1; if (fails >= 2 && status !== "dead") { status = "dead"; newlyDead++; } }
      else unknown++;
      try {
        await env.DB.prepare("UPDATE items SET check_status=?, check_fails=?, checked_at=datetime('now'), check_ms=COALESCE(?, check_ms) WHERE id=?")
          .bind(status, fails, verdict === "ok" ? ms : null, row.id).run();
      } catch {}
    }));
  }
  if (newlyDead || ok) invalidateListCaches();
  return { checked: rows.length, ok, dead, unknown, newly_dead: newlyDead };
}
