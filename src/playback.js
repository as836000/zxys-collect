import { hasValidSession } from "./auth.js";
import { BAIDU_SHARE_RE, PAN_SHARE_RE, baiduAlive, panListFiles, signedPanPlayUrl } from "./pan-client.js";
import { stripQuarkLines, stripYoukuLines } from "./tvbox-config.js";
import { validateUpstreamUrl } from "./upstream.js";
import { MAX_UPSTREAM_BYTES, hmacHex, json, timingSafeEqual } from "./util.js";

// ---------- 服务端 m3u8 广告段过滤（2026-12-18 Lin 选服务端过滤）----------
// 实查如意/量子播放列表：正片段同域名同目录；广告 spliced 段以 EXT-X-DISCONTINUITY 分隔、
// 多为少数派域名/目录的短组，或 URL 带明确广告命名。规则保守：只删证据明确的组，
// 拿不准保留；拉取/解析失败 302 回原地址（fail-open，绝不播不了）。
// 只过列表文本、不代理分片；签名 URL 校验不查 D1（省读额度、防滥用）。
export const M3U8_SIGN_TTL = 12 * 3600;
export function b64urlEncode(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function b64urlDecode(s) {
  const b64 = String(s).replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (String(s).length % 4)) % 4);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
export async function signedM3u8Url(env, origin, rawUrl) {
  const exp = Math.floor(Date.now() / 1000) + M3U8_SIGN_TTL;
  const u = b64urlEncode(rawUrl);
  const sig = (await hmacHex(env.ADMIN_TOKEN, "m3u8." + u + "." + exp)).slice(0, 32);
  return origin + "/m3u8/play.m3u8?u=" + u + "&exp=" + exp + "&sig=" + sig;
}
export function raceTimeout(promise, ms, fallback) {
  return Promise.race([promise, new Promise((r) => setTimeout(() => r(fallback), ms))]);
}
export async function rewriteVodPlayUrls(env, origin, vod, ctx) {
  stripYoukuLines(vod);
  stripQuarkLines(vod);
  if (!vod || !vod.vod_play_url || !env.ADMIN_TOKEN) return vod;
  const lines = String(vod.vod_play_url).split("$$$");
  // 网盘分享并行展开（原串行：阿里+夸克各等一遍，冷详情13秒超播放器超时）
  const panFiles = new Map();
  if (env.PAN_BASE_URL && env.PAN_SIGN_KEY) {
    const shares = [...new Set(lines.flatMap((line) => line.split("#").map((ep) => {
      const i = ep.indexOf("$"); return i < 0 ? "" : ep.slice(i + 1).trim();
    })).filter((raw) => PAN_SHARE_RE.test(raw)))];
    await Promise.all(shares.map(async (raw) => {
      const files = await raceTimeout(panListFiles(env, raw), 3500, null);
      panFiles.set(raw, files);
      if (!files || !files.length) vod._degraded = 1;
      // 只对临时失败后台预热；死分享/空目录不再反复打（新帖新链接自动恢复）
      if (!files && ctx && ctx.waitUntil) {
        ctx.waitUntil(panListFiles(env, raw, { timeoutMs: 15000, force: true }).catch(() => {}));
      }
    }));
  }
  const baiduState = new Map();
  {
    const bShares = [...new Set(lines.flatMap((line) => line.split("#").map((ep) => {
      const i = ep.indexOf("$"); return i < 0 ? "" : ep.slice(i + 1).trim();
    })).filter((raw) => BAIDU_SHARE_RE.test(raw)))];
    await Promise.all(bShares.map(async (raw) => {
      const alive = await raceTimeout(baiduAlive(raw), 1200, null);
      baiduState.set(raw, alive);
      if (alive !== true) vod._degraded = 1;
      if (alive === null && ctx && ctx.waitUntil) ctx.waitUntil(baiduAlive(raw, { timeoutMs: 12000, force: true }).catch(() => {}));
    }));
  }
  const outLines = [];
  const fromNames = String(vod.vod_play_from || "").split("$$$");
  const outFrom = [];
  const seenPanFrom = new Set();
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const eps = line.split("#");
    const outEps = [];
    for (const ep of eps) {
      const i = ep.indexOf("$");
      if (i < 0) { outEps.push(ep); continue; }
      const name = ep.slice(0, i), raw = ep.slice(i + 1).trim();
      if (PAN_SHARE_RE.test(raw)) {
        // 全局规则（Lin 2026-12-20）：网盘死线别出来。展开成功有文件才显示；
        // 空目录/分享失效/取消/展开失败一律藏线，不点开黑屏；新帖新链接采到自动恢复。
        const files = panFiles.get(raw);
        if (env.PAN_BASE_URL && env.PAN_SIGN_KEY && files && files.length) {
          for (const file of files) {
            const epName = String(file.name || name).replace(/\.[a-z0-9]+$/i, "").replace(/[$#]/g, "").slice(0, 60) || name;
            outEps.push(epName + "$" + await signedPanPlayUrl(env, raw, file.f, file.ft));
          }
        }
        continue;
      }
      if (BAIDU_SHARE_RE.test(raw)) {
        if (baiduState.get(raw) === true) outEps.push(name + "$" + raw);
        continue;
      }
      let rewritten = raw;
      try {
        const u = new URL(raw);
        if (/\.m3u8$/i.test(u.pathname) && !validateUpstreamUrl(raw, env)) {
          rewritten = await signedM3u8Url(env, origin, raw);
        }
      } catch {}
      outEps.push(name + "$" + rewritten);
    }
    const lineFrom = (fromNames[li] || ("线路" + (li + 1))).trim();
    if (outEps.length && /^(阿里云盘|夸克网盘|百度网盘)$/.test(lineFrom)) {
      if (seenPanFrom.has(lineFrom)) { /* 同名网盘已有活线，这份重复的不出 */ }
      else { seenPanFrom.add(lineFrom); outLines.push(outEps.join("#")); outFrom.push(lineFrom); }
    } else if (outEps.length) { outLines.push(outEps.join("#")); outFrom.push(fromNames[li] || ("线路" + (li + 1))); }
    // 夸克原画 4K HEVC 码率太高/限速黑屏：并排一条转码线（H264 高清 m3u8）兜底
    const raw0 = (() => { const ep0 = eps.find((e) => PAN_SHARE_RE.test((e.split("$")[1] || "").trim())); return ep0 ? ep0.split("$")[1].trim() : ""; })();
    if (env.PAN_BASE_URL && env.PAN_SIGN_KEY && /pan\.quark\.cn/i.test(raw0) && !seenPanFrom.has("夸克转码")) {
      const files = panFiles.get(raw0);
      const tcEps = [];
      if (files && files.length) {
        for (const file of files) {
          const epName = String(file.name || "夸克转码").replace(/\.[a-z0-9]+$/i, "").replace(/[$#]/g, "").slice(0, 60) || "夸克转码";
          tcEps.push(epName + "$" + await signedPanPlayUrl(env, raw0, file.f, file.ft, "tc"));
        }
      }
      if (tcEps.length) { seenPanFrom.add("夸克转码"); outLines.push(tcEps.join("#")); outFrom.push("夸克转码"); }
    }
  }
  vod.vod_play_url = outLines.join("$$$");
  if (vod.vod_play_from) vod.vod_play_from = outFrom.join("$$$");
  return vod;
}
export const AD_URL_RE = /(^|[\/_.\-])(ads?|guanggao|advert|adserver|admedia)([\/_.\-]|$)/i;
export function segHostDir(absUrl) {
  try {
    const u = new URL(absUrl);
    return u.hostname.toLowerCase() + "|" + u.pathname.split("/").slice(0, -1).join("/");
  } catch { return ""; }
}
// 清洗 media playlist；返回 {text, removed, kept}，解析不了返回 null（调用方 fail-open）
export function cleanMediaPlaylist(text, baseUrl) {
  const rawLines = String(text).split(/\r?\n/);
  if (!rawLines.some((l) => l.trim() === "#EXTM3U")) return null;
  const header = [], groups = [];
  let cur = { tags: [], segs: [] }, seenSeg = false;
  for (const rawLine of rawLines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line === "#EXT-X-DISCONTINUITY") {
      if (cur.segs.length) { groups.push(cur); cur = { tags: [], segs: [] }; }
      continue;
    }
    if (line === "#EXT-X-ENDLIST") continue;
    if (!line.startsWith("#")) {
      seenSeg = true;
      let abs;
      try { abs = new URL(line, baseUrl).toString(); } catch { return null; }
      cur.segs.push({ url: abs, tags: cur.tags, dur: cur.dur || 0 });
      cur.tags = []; cur.dur = 0;
      continue;
    }
    if (line.startsWith("#EXTINF:")) {
      const d = parseFloat(line.slice(8).split(",")[0]);
      cur.dur = Number.isFinite(d) ? d : 0;
      cur.tags.push(line);
      continue;
    }
    if (line.startsWith("#EXT-X-KEY") || line.startsWith("#EXT-X-MAP")) {
      cur.tags.push(line.replace(/URI="([^"]+)"/, (m, uri) => {
        try { return 'URI="' + new URL(uri, baseUrl).toString() + '"'; } catch { return m; }
      }));
      continue;
    }
    if (!seenSeg && !cur.segs.length && !cur.tags.length) { header.push(line); continue; }
    if (!cur.segs.length && groups.length === 0 && !seenSeg) { header.push(line); continue; }
    cur.tags.push(line);
  }
  if (cur.segs.length) groups.push(cur);
  const allSegs = groups.flatMap((g) => g.segs);
  if (!allSegs.length) return null;
  const totalDur = allSegs.reduce((a, x) => a + x.dur, 0);
  // 正片组 = 按时长计的多数派 host+dir
  const byKey = new Map();
  for (const seg of allSegs) {
    const k = segHostDir(seg.url);
    byKey.set(k, (byKey.get(k) || 0) + Math.max(seg.dur, 0.1));
  }
  let mainKey = "", mainDur = -1;
  for (const [k, v] of byKey) if (v > mainDur) { mainDur = v; mainKey = k; }
  let removed = 0, removedDur = 0;
  const keptGroups = [];
  for (const g of groups) {
    const gDur = g.segs.reduce((a, x) => a + x.dur, 0);
    const minority = g.segs.every((seg) => segHostDir(seg.url) !== mainKey);
    const adNamed = g.segs.every((seg) => AD_URL_RE.test(new URL(seg.url).pathname));
    const shortGroup = g.segs.length <= 15 && gDur <= 60;
    const drop = groups.length > 1 && shortGroup && (minority || adNamed) &&
      (removedDur + gDur) <= totalDur * 0.2;
    if (drop) { removed += g.segs.length; removedDur += gDur; continue; }
    // 组内个别明确广告命名段（无不连续分隔时也删，证据明确）
    const keptSegs = g.segs.filter((seg) => {
      if (AD_URL_RE.test(new URL(seg.url).pathname) && segHostDir(seg.url) !== mainKey) {
        removed++; removedDur += seg.dur; return false;
      }
      return true;
    });
    if (keptSegs.length) keptGroups.push(keptSegs);
  }
  if (!keptGroups.length) return null;
  const out = [...header];
  keptGroups.forEach((segs, gi) => {
    if (gi > 0) out.push("#EXT-X-DISCONTINUITY");
    for (const seg of segs) { out.push(...seg.tags, seg.url); }
  });
  out.push("#EXT-X-ENDLIST");
  return { text: out.join("\n") + "\n", removed, kept: allSegs.length - removed };
}
export async function fetchPlaylistText(env, rawUrl, timeoutMs) {
  let current = rawUrl;
  for (let hop = 0; hop <= 3; hop++) {
    const bad = validateUpstreamUrl(current, env);
    if (bad) throw new Error(bad);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs || 10000);
    try {
      const res = await fetch(current, {
        redirect: "manual", signal: ctrl.signal,
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36", "Accept": "application/vnd.apple.mpegurl,application/x-mpegURL,*/*" },
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("Location");
        try { if (res.body) await res.body.cancel(); } catch {}
        if (!loc) throw new Error("redirect without location");
        current = new URL(loc, current).toString();
        continue;
      }
      if (!res.ok) { const e = new Error("upstream HTTP " + res.status); e.status = res.status; throw e; }
      const ctype = (res.headers.get("Content-Type") || "").toLowerCase();
      if (/^(video|audio|image)\//.test(ctype)) {
        // 死线常跳 tokenerror.mp4 之类：立即判死，不下载整片拖慢换线
        try { if (res.body) await res.body.cancel(); } catch {}
        const e = new Error("not a playlist: " + ctype); e.dead = true; throw e;
      }
      let text = "";
      if (res.body && res.body.getReader) {
        const reader = res.body.getReader(); const dec = new TextDecoder(); let total = 0;
        for (;;) {
          const part = await reader.read(); if (part.done) break;
          total += part.value.length;
          if (total > MAX_UPSTREAM_BYTES) { try { await reader.cancel(); } catch {} throw new Error("playlist too large"); }
          text += dec.decode(part.value, { stream: true });
        }
        text += dec.decode();
      } else {
        text = await res.text();
        if (text.length > MAX_UPSTREAM_BYTES) throw new Error("playlist too large");
      }
      return { text, finalUrl: current };
    } finally { clearTimeout(timer); }
  }
  throw new Error("too many redirects");
}
export async function handleM3u8(env, req, url, ctx) {
  const u = url.searchParams.get("u") || "";
  const exp = parseInt(url.searchParams.get("exp") || "0", 10);
  const sig = url.searchParams.get("sig") || "";
  let rawUrl = "";
  try { rawUrl = b64urlDecode(u); } catch {}
  const failOpen = () => rawUrl && !validateUpstreamUrl(rawUrl, env)
    ? new Response(null, { status: 302, headers: { Location: rawUrl, "Cache-Control": "no-store" } })
    : json({ error: "bad m3u8 url" }, 400);
  if (!rawUrl || !env.ADMIN_TOKEN) return failOpen();
  const expect = (await hmacHex(env.ADMIN_TOKEN, "m3u8." + u + "." + exp)).slice(0, 32);
  if (!timingSafeEqual(sig, expect) || exp < Math.floor(Date.now() / 1000)) {
    if (!(await hasValidSession(env, req))) return json({ error: "unauthorized" }, 401);
  }
  if (validateUpstreamUrl(rawUrl, env)) return json({ error: "blocked url" }, 400);
  // 清洗结果缓存只作上游临时故障兜底：每次先回源验证，原列表 404/410 说明线路已死，
  // 删缓存并 fail-open 回原地址让播放器快速换线，绝不拿旧缓存装活（2026-12-18 量子线已死还回缓存列表）
  const cacheKey = new Request(url.origin + "/m3u8-cache?u=" + u);
  try {
    const { text, finalUrl } = await fetchPlaylistText(env, rawUrl, 6000);
    let outText = null, removed = 0;
    if (/#EXT-X-STREAM-INF/.test(text)) {
      // master：variant 与 EXT-X-MEDIA 的 URI 都改走清洗端点
      const lines = [];
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        if (line.startsWith("#EXT-X-MEDIA") && /URI="/.test(line)) {
          const m = line.match(/URI="([^"]+)"/);
          let abs = m[1];
          try { abs = new URL(m[1], finalUrl).toString(); } catch {}
          lines.push(line.replace(/URI="[^"]+"/, 'URI="' + (await signedM3u8Url(env, url.origin, abs)) + '"'));
        } else if (!line.startsWith("#")) {
          let abs = line;
          try { abs = new URL(line, finalUrl).toString(); } catch {}
          lines.push(await signedM3u8Url(env, url.origin, abs));
        } else lines.push(line);
      }
      outText = lines.join("\n") + "\n";
    } else {
      const cleaned = cleanMediaPlaylist(text, finalUrl);
      if (!cleaned) return failOpen();
      outText = cleaned.text; removed = cleaned.removed;
    }
    const res = new Response(outText, {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
        "Cache-Control": "public, max-age=600",
        "X-Ad-Segments-Removed": String(removed),
        "Access-Control-Allow-Origin": "*",
      },
    });
    try {
      const put = caches.default.put(cacheKey, res.clone());
      if (ctx && ctx.waitUntil) ctx.waitUntil(put); else await put;
    } catch {}
    return res;
  } catch (e) {
    if (e && (e.status === 404 || e.status === 410)) {
      try { await caches.default.delete(cacheKey); } catch {}
      return failOpen();
    }
    try {
      const hit = await caches.default.match(cacheKey);
      if (hit) return hit;
    } catch {}
    return failOpen();
  }
}
