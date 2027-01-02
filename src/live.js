import { b64urlDecode, b64urlEncode, fetchPlaylistText } from "./playback.js";
import { fetchFollowValidated, validateUpstreamUrl } from "./upstream.js";
import { ADULT_BLOCK_RE, MAX_UPSTREAM_BYTES, hmacHex, json, timingSafeEqual } from "./util.js";

// ---------- 直播输出（2026-12-19 Lin 定：订阅里带直播，只要中央和凤凰）----------
// 上游直播列表地址存 settings.live_upstream_url，后台可改；默认 CCSH（1788 多仓配置里抽出、
// 实测凤凰中文/资讯与 CCTV-1 流可达）。2026-12-19 Lin 家实测列表能出、点播转圈：
// 各线最终都跳同一后端（cdn6.cc.cd 等），他家直连不通。改本站代理直播列表+分片，
// 播放器只连采集站域名；签名校验不查 D1。分片 10 秒一个，1 小时约 720 次 Worker 请求，
// 免费档 10 万/天够个人看；D1 零增加。直连线保留作备用排在代理线后。
// 过滤：凤凰 + CCTV/央视/CGTN + 广东地方台（2026-12-27 Lin 加：iptv-org 中国列表 +
// 范明明/米古两源合并，地方台只要广东这边），成人硬排除，凤凰排最前、中央次之、广东最后。
export const DEFAULT_LIVE_UPSTREAM = "https://cdn.jsdmirror.com/gh/CCSH/IPTV@main/live.txt";
export const EXTRA_LIVE_UPSTREAMS = [
  // 2026-12-28 Lin 给 fty.json：其 lives 里 Supprise 列表含咪咕(miguvideo)线，
  // 曾定首线咪咕；2026-12-29 实测咪咕签名绑生成者 IP、Lin 家也 403，咪咕线已全过滤
  // 不输出，首线改本站代理探活最快线；凤凰组序最前不变。
  "https://raw.githubusercontent.com/Supprise0901/TVBox_live/main/live.txt",
  "https://iptv-org.github.io/iptv/countries/cn.m3u",
  "https://live.fanmingming.com/tv/m3u/ipv6.m3u",
  "https://live.fanmingming.com/tv/m3u/index.m3u",
];
export const DEFAULT_LIVE_NAME = "采集站直播";
export let liveCfgCache = { at: 0, value: null };
export async function getLiveConfig(env) {
  if (liveCfgCache.value && Date.now() - liveCfgCache.at < 600000) return liveCfgCache.value;
  let upstream = DEFAULT_LIVE_UPSTREAM, name = DEFAULT_LIVE_NAME;
  try {
    const r = await env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('live_upstream_url','live_name')").all();
    for (const row of (r.results || [])) {
      if (row.key === 'live_upstream_url' && row.value) upstream = row.value;
      if (row.key === 'live_name' && row.value) name = row.value;
    }
  } catch {}
  liveCfgCache = { at: Date.now(), value: { upstream, name } };
  return liveCfgCache.value;
}
export async function setLiveConfig(env, upstream, name) {
  await env.DB.batch([
    env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('live_upstream_url', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')").bind(upstream),
    env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('live_name', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')").bind(name),
  ]);
  liveCfgCache = { at: Date.now(), value: { upstream, name } };
}
export function parseLiveChannels(text) {
  const out = [];
  if (text.includes('#EXTM3U') || text.includes('#EXTINF')) {
    let name = '';
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (line.startsWith('#EXTINF')) name = line.slice(line.lastIndexOf(',') + 1).trim();
      else if (/^https?:\/\//i.test(line) && name) { out.push({ name, url: line }); name = ''; }
    }
  } else {
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      const i = line.indexOf(',');
      if (i <= 0) continue;
      const name = line.slice(0, i).trim();
      const rest = line.slice(i + 1).trim();
      if (!name || rest === '#genre#') continue;
      for (const u of rest.split('#')) {
        const url = u.trim();
        if (/^https?:\/\//i.test(url)) out.push({ name, url });
      }
    }
  }
  return out;
}
export const GD_LIVE_RE = /^(广东卫视|广东珠江|珠江台|南方卫视|深圳卫视|广州|佛山|东莞|中山|汕头|湛江|惠州|江门|肇庆|茂名|梅州|汕尾|河源|阳江|清远|潮州|揭阳|云浮|韶关)/;
export function normalizeLiveName(raw) {
  let name = String(raw || '').replace(/\s+/g, '').replace(/\([^)]*\)/g, '').replace(/\[[^\]]*\]/g, '');
  if (/^GuangdongSatelliteTV$/i.test(name)) return '广东卫视';
  if (name === '广东珠江频道') return '广东珠江';
  if (/^ShenzhenSatelliteTV$/i.test(name)) return '深圳卫视';
  if (/^GuangzhouTV$/i.test(name)) return '广州综合';
  name = name.replace(/(HD|SD|4K|超高清|高清)$/i, (m) => /^CCTV-?(4K|8K)$/i.test(name) ? m : '');
  const m = name.match(/^CCTV-?(4K|8K|\d+\+?)/i);
  if (m) return 'CCTV-' + m[1].toUpperCase();
  if (/^央视/.test(name)) { const n = name.match(/(\d+\+?)/); if (n) return 'CCTV-' + n[1]; }
  return name;
}
export function filterLiveChannels(chans) {
  const perName = new Map(); const seen = new Set(); const kept = [];
  for (const c of chans) {
    const name = normalizeLiveName(c.name);
    if (!name || ADULT_BLOCK_RE.test(name)) continue;
    if (/miguvideo\.com/i.test(c.url)) continue; // 咪咕签名绑生成者IP，别处403死线不输出(2026-12-29实测)
    if (!/凤凰/.test(name) && !/^CCTV-\d/i.test(name) && !/^CCTV-(4K|8K)$/i.test(name) && !/^CGTN/i.test(name) && !GD_LIVE_RE.test(name)) continue;
    const key = name + '|' + c.url;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push({ name, url: c.url });
  }
  const rank = (name) => {
    if (name.includes('凤凰中文')) return [0, 0];
    if (name.includes('凤凰资讯')) return [0, 1];
    if (name.includes('凤凰')) return [0, 2];
    const m = name.match(/CCTV-?(\d+)/i);
    if (m) return [1, parseInt(m[1], 10)];
    if (/^CCTV-(4K|8K)$/i.test(name)) return [1, 90];
    if (/^CGTN/i.test(name)) return [2, 0];
    const gd = ['广东卫视','广东珠江','珠江台','南方卫视','深圳卫视','广州'];
    const gi = gd.findIndex(g => name.startsWith(g));
    return [3, gi >= 0 ? gi : 10];
  };
  kept.sort((a, b) => { const ra = rank(a.name), rb = rank(b.name); return ra[0] - rb[0] || ra[1] - rb[1] || a.name.localeCompare(b.name) || liveLineRank(a.url) - liveLineRank(b.url); });
  const capped = [];
  for (const c of kept) {
    const n = perName.get(c.name) || 0;
    if (n >= 6) continue;
    perName.set(c.name, n + 1);
    capped.push(c);
  }
  return capped;
}
// 线路排序：https 直链优先，跳转域名/运营商 PLTV 靠后（实测 PLTV 超时、
// cdn.163189.xyz/live/*/stream.m3u8 跳 expired.html 已死）
export function isMiguLine(u) { return /miguvideo\.com/i.test(String(u || '')); }
export function liveLineRank(u) {
  if (isMiguLine(u)) return 120; // 2026-12-29 实测咪咕签名绑生成者IP(client_ip)，Lin家403拉不到，降为末位备用，代理活线打头
  let r = 0;
  try {
    const x = new URL(u);
    if (x.protocol !== 'https:') r += 10;
    if (/\.m3u8$/i.test(x.pathname)) r -= 5;
    if (/chinamobile\.com$/i.test(x.hostname)) r += 100;
    if (x.hostname === 'cdn.163189.xyz' && x.pathname.startsWith('/live/')) r += 90;
    if (/jdshipin\.com$/i.test(x.hostname)) r += 50;
    if (/163189\.xyz$/i.test(x.hostname) || x.hostname === 'cdn6.cc.cd') r -= 20; // 实测后端通
    if (/^\d+\.\d+\.\d+\.\d+$/.test(x.hostname)) r += 30; // 裸 IP 线多地域限制
    if (x.hostname === 'cdn.qd.je') r += 40;
    if (/PLTV/i.test(x.pathname) || x.hostname.includes(':')) r += 80; // 米古/移动 PLTV、IPv6 线靠后作备用
    if (/\.mp4$/i.test(x.pathname)) r += 200; // 假直播 mp4
  } catch { r += 200; }
  return r;
}
// 建表时实测每台候选线延迟（2026-12-27 Lin 提速换台）：代理线走本站出口，
// 在 Worker 里探的延迟就是代理播放的真实延迟。最快活线放第一（代理），
// 死线（404/410/非播放列表）有替代就剔除，播放器不用等看门狗逐条试死线。
// 只在列表缓存重建时探（2 小时一次、每台最多 4 线、24 并发、整线 4 秒封顶），D1 零增。
// 排名分 = 到首分片响应头的总耗时（master 跟进 variant、再探末分片 Range 首字节，
// 与播放器起播路径一致）；只探列表会把「列表快、分片慢/假活」的线排到第一。
export function parseMasterVariants(text, finalUrl) {
  const out = [];
  let pending = null;
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXT-X-STREAM-INF')) {
      const attr = (k) => { const m = line.match(new RegExp(k + '=("[^"]+"|[^,]+)')); return m ? m[1].replace(/^"|"$/g, '') : ''; };
      const res = attr('RESOLUTION').match(/(\d+)x(\d+)/i);
      pending = {
        bandwidth: parseInt(attr('BANDWIDTH'), 10) || 0,
        avgBandwidth: parseInt(attr('AVERAGE-BANDWIDTH'), 10) || 0,
        width: res ? parseInt(res[1], 10) : 0,
        height: res ? parseInt(res[2], 10) : 0,
        codecs: attr('CODECS'),
        audio: attr('AUDIO'),
      };
    } else if (!line.startsWith('#') && pending) {
      let abs = line;
      try { abs = new URL(line, finalUrl).toString(); } catch {}
      out.push({ ...pending, url: abs });
      pending = null;
    }
  }
  return out;
}
// 挑档：起播优先——非 HEVC 优先（老盒子/转译机兼容），码率封顶约 3.2Mbps 内挑最高
// （2026-12-29 Lin 报首线转 10 秒：分片 8–10 秒一个、4MB 多，首帧等整片下载，
// 封顶降一档分片小约三分之一）；全超封顶挑最低码率；无码率信息挑 1080 内最高分辨率。
export function pickLiveVariant(variants) {
  if (!variants || !variants.length) return null;
  let pool = variants.filter((v) => !/hvc1|hev1/i.test(v.codecs || ''));
  if (!pool.length) pool = variants;
  const bw = (v) => v.avgBandwidth || v.bandwidth || 0;
  const withBw = pool.filter((v) => bw(v) > 0);
  if (withBw.length) {
    const under = withBw.filter((v) => bw(v) <= 3200000 && (!v.height || v.height <= 1080));
    if (under.length) return under.sort((a, b) => bw(b) - bw(a))[0];
    return withBw.sort((a, b) => bw(a) - bw(b))[0];
  }
  const byRes = [...pool].sort((a, b) => (b.height || 0) - (a.height || 0));
  return byRes.find((v) => v.height && v.height <= 1080) || byRes[0];
}
export function liveMediaSegmentUrls(text, finalUrl) {
  const out = [];
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    try { out.push(new URL(line, finalUrl).toString()); } catch {}
  }
  return out;
}
export async function probeLiveLine(env, rawUrl) {
  const t0 = Date.now();
  const remain = () => 4000 - (Date.now() - t0);
  let text, finalUrl;
  try {
    ({ text, finalUrl } = await fetchPlaylistText(env, rawUrl, 2000));
  } catch (e) {
    const msg = String(e && e.message || e);
    // 首线走本站代理，探活就是代理路径：403 在代理上就是播不了，判死别排首线
    if ((e && (e.dead || e.status === 403 || e.status === 404 || e.status === 410)) || /dns|resolve|enotfound|getaddrinfo|name_not_resolved/i.test(msg)) return { verdict: 'dead', ms: 99999 };
    return { verdict: 'unknown', ms: 99999 };
  }
  if (!text.includes('#EXTM3U')) return { verdict: 'dead', ms: 99999 }; // 跳 expired.html 之类假活
  // master 跟进所选 variant（与 handleLivePlay 同一挑档），探到 media 列表为止
  for (let depth = 0; depth < 2 && /#EXT-X-STREAM-INF/.test(text); depth++) {
    const v = pickLiveVariant(parseMasterVariants(text, finalUrl));
    if (!v || remain() <= 300) return { verdict: 'unknown', ms: 99999 };
    try {
      const r = await fetchPlaylistText(env, v.url, Math.min(1500, remain()));
      if (!r.text.includes('#EXTM3U')) return { verdict: 'unknown', ms: 99999 };
      text = r.text; finalUrl = r.finalUrl;
    } catch { return { verdict: 'unknown', ms: 99999 }; }
  }
  if (/#EXT-X-STREAM-INF/.test(text)) return { verdict: 'unknown', ms: 99999 };
  const segs = liveMediaSegmentUrls(text, finalUrl);
  if (!segs.length) return { verdict: 'unknown', ms: 99999 };
  // 探末分片（播放器起播位置）首字节：Range 只取 64KB，拿到响应头即断，不下整片
  const segUrl = segs[segs.length - 1];
  if (validateUpstreamUrl(segUrl, env) || remain() <= 200) return { verdict: 'unknown', ms: 99999 };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.min(2500, remain()));
  let res;
  try {
    res = await fetchFollowValidated(env, segUrl, { signal: ctrl.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36', 'Accept': '*/*', 'Range': 'bytes=0-65535' } });
  } catch {
    clearTimeout(timer);
    return { verdict: 'unknown', ms: 9000 + (Date.now() - t0) }; // 分片探不到：排活线后，不剔除
  }
  clearTimeout(timer);
  const ttfb = Date.now() - t0;
  // 排名分改首帧估时（2026-12-29）：只看列表/分片响应头会把 10 秒大分片线排第一，
  // 播放器要等整片下完才出画。分片大小从 Content-Range 总长取（无则按时长估），
  // 按 1.5MB/s 折算下载耗时加进分数，小分片/低码率线自然靠前。
  let segBytes = 0;
  const cr = res.headers.get('Content-Range') || '';
  const crm = cr.match(/\/(\d+)\s*$/);
  if (crm) segBytes = parseInt(crm[1], 10) || 0;
  if (!segBytes) segBytes = parseInt(res.headers.get('Content-Length') || '0', 10) || 0;
  if (!segBytes) {
    const durs = [...text.matchAll(/#EXTINF:([\d.]+)/g)].map((m) => parseFloat(m[1]));
    segBytes = Math.round((durs.length ? durs[durs.length - 1] : 6) * 450000);
  }
  try { if (res.body) await res.body.cancel(); } catch {}
  if (res.ok || res.status === 206) return { verdict: 'ok', ms: ttfb + Math.round(segBytes / 1500) };
  return { verdict: 'unknown', ms: 9000 + ttfb };
}
// 探活结果存 D1 一行轮转更新（2026-12-29 Lin 报首线转 10 秒才出）：
// 原来一次重建探全部 ~150 条线、每条 2–3 个子请求，远超免费档单次调用
// 50 个子请求上限，后半频道根本没探到，死线排首线等播放器超时换线。
// 现每轮只探最旧的 12 条（≤36 子请求+5 上游），结果存 settings.live_probe_v1，
// 排序用存量结果；cron 每小时 + 拉列表刷新时各轮转一批，几小时全覆盖，
// 之后最旧优先保持新鲜。D1 每轮读 1 行写 1 行。
export const LIVE_PROBE_BUDGET = 12;
export async function loadLiveProbe(env) {
  try {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key='live_probe_v1'").first();
    if (row && row.value) return JSON.parse(row.value) || {};
  } catch {}
  return {};
}
export async function orderLiveByProbe(env, chans, budget) {
  const stored = await loadLiveProbe(env);
  const byName = new Map();
  for (const c of chans) { if (!byName.has(c.name)) byName.set(c.name, []); byName.get(c.name).push(c); }
  const now = Date.now();
  const candidates = [];
  let chanIdx = 0;
  for (const list of byName.values()) {
    list.slice(0, 4).forEach((c, i) => {
      const s = stored[c.url];
      if (s) { c._v = s.v; c._ms = s.ms; }
      candidates.push({ c, at: s ? (s.at || 0) : 0, chanIdx, i });
    });
    chanIdx++;
  }
  const jobs = candidates
    .filter((j) => now - j.at > 30 * 60 * 1000)
    .sort((a, b) => a.at - b.at || a.i - b.i || a.chanIdx - b.chanIdx)
    .slice(0, budget == null ? LIVE_PROBE_BUDGET : budget)
    .map((j) => j.c);
  if (jobs.length) {
    await Promise.all(jobs.map(async (c) => {
      const r = await probeLiveLine(env, c.url).catch(() => ({ verdict: 'unknown', ms: 99999 }));
      c._v = r.verdict; c._ms = r.ms;
      stored[c.url] = { v: r.verdict, ms: r.ms, at: now };
    }));
    // 修剪：48 小时前的扔掉，总量封顶 400 条留最新
    const entries = Object.entries(stored).filter(([, s]) => now - (s.at || 0) < 48 * 3600 * 1000)
      .sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).slice(0, 400);
    try {
      await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('live_probe_v1', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')")
        .bind(JSON.stringify(Object.fromEntries(entries))).run();
    } catch {}
  }
  const out = [];
  for (const list of byName.values()) {
    const probed = list.filter((c) => c._v), rest = list.filter((c) => !c._v);
    const rankV = (c) => c._v === 'ok' ? 0 : c._v === 'dead' ? 2 : 1;
    probed.sort((a, b) => rankV(a) - rankV(b) || (a._ms || 99999) - (b._ms || 99999) || liveLineRank(a.url) - liveLineRank(b.url));
    // 排序：探活活线 → 未探候选 → 探失败(unknown) → 死线。探失败的线别挡在
    // 未探线前面当首线等超时（2026-12-29 CCTV-5 首线探不到还排第一）。
    const okLines = probed.filter((c) => c._v === 'ok');
    const unknownLines = probed.filter((c) => c._v === 'unknown');
    const deadLines = probed.filter((c) => c._v === 'dead');
    const others = [...okLines, ...rest, ...unknownLines];
    out.push(...others, ...(others.length ? [] : deadLines));
  }
  return out;
}
export async function signedLiveUrl(env, origin, rawUrl, path, ttlSec) {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const u = b64urlEncode(rawUrl);
  const sig = (await hmacHex(env.ADMIN_TOKEN, "live." + u + "." + exp)).slice(0, 32);
  return origin + path + "?u=" + u + "&exp=" + exp + "&sig=" + sig;
}
export async function verifyLiveSig(env, url) {
  const u = url.searchParams.get("u") || "";
  const exp = parseInt(url.searchParams.get("exp") || "0", 10);
  const sig = url.searchParams.get("sig") || "";
  if (!u || !env.ADMIN_TOKEN || exp < Math.floor(Date.now() / 1000)) return null;
  const expect = (await hmacHex(env.ADMIN_TOKEN, "live." + u + "." + exp)).slice(0, 32);
  if (!timingSafeEqual(sig, expect)) return null;
  let raw = "";
  try { raw = b64urlDecode(u); } catch { return null; }
  if (!/^https?:\/\//i.test(raw) || validateUpstreamUrl(raw, env)) return null;
  return raw;
}
// 直播列表代理：master 服务端跟进所选 variant 直接回 media 列表（2026-12-27 Lin：
// 别人直播快、我们站总转好几秒——原 master→variant→分片三段串行 Worker 跳，
// 播放器要多等一整轮往返；跟进后只剩列表→分片两跳）。带独立音轨/字幕轨 URI 的
// master 不能压平（会丢音轨），保持原样改写。跟进失败回退原 master，绝不播不了。
// variant 地址 isolate 缓存 45 秒：播放中刷新列表免再拉 master；失效自动重拉。
export const liveVariantCache = new Map();
export async function rewriteLivePlaylist(env, origin, text, finalUrl, isMaster) {
  // 超长 media 列表（个别线回几万行）裁到末 20 段：签名/解析都快，直播只看尾部
  let bodyText = text;
  if (!isMaster) {
    const rawLines = text.split(/\r?\n/);
    const segIdx = [];
    rawLines.forEach((l, i) => { const t = l.trim(); if (t && !t.startsWith('#')) segIdx.push(i); });
    if (segIdx.length > 40) {
      const keepFromSeg = segIdx.length - 20;
      // 保留段的起始行：段 URL 往前带上它的 EXTINF 等标签行（到上一段 URL 为止）
      let start = segIdx[keepFromSeg];
      while (start > 0) {
        const prev = rawLines[start - 1].trim();
        if (!prev || (prev.startsWith('#') && !/^#EXT-X-(VERSION|TARGETDURATION|MEDIA-SEQUENCE|PLAYLIST-TYPE|DISCONTINUITY-SEQUENCE|ENDLIST)/.test(prev))) start--;
        else break;
      }
      const header = rawLines.slice(0, segIdx[0]).filter((l) => {
        const t = l.trim();
        return t && !t.startsWith('#EXTINF') && !t.startsWith('#EXT-X-PROGRAM-DATE-TIME') && !t.startsWith('#EXT-X-DISCONTINUITY');
      }).map((l) => {
        const m = l.trim().match(/^#EXT-X-MEDIA-SEQUENCE:(\d+)/);
        return m ? '#EXT-X-MEDIA-SEQUENCE:' + (parseInt(m[1], 10) + keepFromSeg) : l.trim();
      });
      bodyText = [...header, ...rawLines.slice(start).map((l) => l.trim()).filter(Boolean)].join('\n');
    }
  }
  const jobs = [];
  for (const rawLine of bodyText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#') && /URI="/.test(line)) {
      const m = line.match(/URI="([^"]+)"/);
      let abs = m[1];
      try { abs = new URL(m[1], finalUrl).toString(); } catch {}
      const path = isMaster ? '/live/play.m3u8' : '/live/seg.ts';
      jobs.push(signedLiveUrl(env, origin, abs, path, 3600).then((p) => line.replace(/URI="[^"]+"/, 'URI="' + p + '"')));
    } else if (!line.startsWith('#')) {
      let abs = line;
      try { abs = new URL(line, finalUrl).toString(); } catch {}
      jobs.push(signedLiveUrl(env, origin, abs, isMaster ? '/live/play.m3u8' : '/live/seg.ts', 3600));
    } else jobs.push(Promise.resolve(line));
  }
  const lines = await Promise.all(jobs); // 并行签名，段多时不串行等 HMAC
  return lines.join('\n') + '\n';
}
export async function handleLivePlay(env, req, url, ctx) {
  const rawUrl = await verifyLiveSig(env, url);
  if (!rawUrl) return json({ error: "unauthorized" }, 401);
  try {
    let text = null, finalUrl = null;
    // 刷新快路：缓存的 variant 还新鲜就直拉 variant，省一次 master 上游往返
    const cachedVar = liveVariantCache.get(rawUrl);
    if (cachedVar && Date.now() - cachedVar.at < 45000) {
      try {
        const r = await fetchPlaylistText(env, cachedVar.url, 2000);
        if (r.text.includes('#EXTM3U') && !/#EXT-X-STREAM-INF/.test(r.text)) { text = r.text; finalUrl = r.finalUrl; }
      } catch {}
      if (!text) liveVariantCache.delete(rawUrl);
    }
    if (!text) {
      ({ text, finalUrl } = await fetchPlaylistText(env, rawUrl, 1800)); // 1.8 秒拿不到列表判慢线，快速 fail-open 让播放器换线（2026-12-29 首线转 10 秒）
      if (!text.includes('#EXTM3U')) throw new Error('not a playlist');
      // master 跟进：最多两层嵌套；独立音轨/字幕轨（EXT-X-MEDIA 带 URI）不压平
      for (let depth = 0; depth < 2 && /#EXT-X-STREAM-INF/.test(text); depth++) {
        if (/#EXT-X-MEDIA:[^\n]*URI="/.test(text)) break;
        const v = pickLiveVariant(parseMasterVariants(text, finalUrl));
        if (!v) break;
        let r;
        try { r = await fetchPlaylistText(env, v.url, 1500); } catch { break; }
        if (!r.text.includes('#EXTM3U')) break;
        if (liveVariantCache.size > 200) liveVariantCache.clear();
        liveVariantCache.set(rawUrl, { url: v.url, at: Date.now() });
        text = r.text; finalUrl = r.finalUrl;
      }
    }
    const isMaster = /#EXT-X-STREAM-INF/.test(text);
    const out = await rewriteLivePlaylist(env, url.origin, text, finalUrl, isMaster);
    // 预热尾部分片到本机房边缘缓存（2026-12-29 起播慢）：播放器拿到列表后
    // 紧接着拉分片，预热与它并行跑，后续分片命中缓存不用再等上游。
    if (!isMaster && ctx && ctx.waitUntil) {
      const segUrls = liveMediaSegmentUrls(text, finalUrl).slice(-3);
      ctx.waitUntil(Promise.all(segUrls.map(async (segUrl) => {
        if (validateUpstreamUrl(segUrl, env)) return;
        const cacheKey = new Request(url.origin + '/live-seg-cache?u=' + encodeURIComponent(segUrl));
        try { if (await caches.default.match(cacheKey)) return; } catch {}
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 8000);
        try {
          const r = await fetchFollowValidated(env, segUrl, { signal: ctrl.signal,
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36', 'Accept': '*/*' } });
          if (r.ok && r.body) {
            const h = { 'Content-Type': r.headers.get('Content-Type') || 'video/mp2t', 'Cache-Control': 'public, max-age=3600', 'Access-Control-Allow-Origin': '*' };
            const cl = r.headers.get('Content-Length');
            if (cl && !r.headers.get('Content-Encoding')) h['Content-Length'] = cl;
            await caches.default.put(cacheKey, new Response(r.body, { status: 200, headers: h }));
          } else if (r.body) await r.body.cancel();
        } catch {} finally { clearTimeout(timer); }
      })).catch(() => {}));
    }
    return new Response(out, {
      status: 200,
      headers: { "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8", "Cache-Control": "public, max-age=2", "Access-Control-Allow-Origin": "*" },
    });
  } catch {
    return new Response(null, { status: 302, headers: { Location: rawUrl, "Cache-Control": "no-store" } });
  }
}
// 直播分片代理：流式转发（拿到响应头立即回，不等整片下载），边缘缓存 1 小时（分片不可变）。
// 透传 Content-Length/Content-Range/Accept-Ranges/ETag：播放器靠 CL 估缓冲、
// 靠 Range 探片；缺头时会多等/整片下完才出画。Range 请求透传上游且不进缓存。
export async function handleLiveSeg(env, req, url, ctx) {
  const rawUrl = await verifyLiveSig(env, url);
  if (!rawUrl) return json({ error: "unauthorized" }, 401);
  const range = req.headers.get('Range') || '';
  const cacheKey = new Request(url.origin + '/live-seg-cache?u=' + encodeURIComponent(rawUrl));
  if (!range && req.method === 'GET') {
    try { const hit = await caches.default.match(cacheKey); if (hit) return hit; } catch {}
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  const upHeaders = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36", "Accept": "*/*" };
  if (range) upHeaders['Range'] = range;
  let res;
  try {
    res = await fetchFollowValidated(env, rawUrl, { method: req.method === 'HEAD' ? 'HEAD' : 'GET', signal: ctrl.signal, headers: upHeaders });
  } catch { clearTimeout(timer); return json({ error: "segment fetch failed" }, 502); }
  clearTimeout(timer); // 只限响应头等待；body 流式转发不设总时限，慢网不截断
  if ((!res.ok && res.status !== 206) || (req.method !== 'HEAD' && !res.body)) {
    try { if (res.body) await res.body.cancel(); } catch {}
    return json({ error: "segment HTTP " + res.status }, 502);
  }
  const headers = {
    "Content-Type": res.headers.get("Content-Type") || "video/mp2t",
    "Cache-Control": "public, max-age=3600",
    "Access-Control-Allow-Origin": "*",
  };
  // 上游若带 Content-Encoding，Worker 已解码，CL/ETag 与解码后 body 对不上，不透传
  const encoded = !!res.headers.get('Content-Encoding');
  for (const h of ['Content-Length', 'Content-Range', 'Accept-Ranges', 'ETag', 'Last-Modified']) {
    if (encoded && (h === 'Content-Length' || h === 'ETag')) continue;
    const v = res.headers.get(h);
    if (v) headers[h] = v;
  }
  if (!headers['Accept-Ranges'] && res.status === 206) headers['Accept-Ranges'] = 'bytes';
  const out = new Response(req.method === 'HEAD' ? null : res.body, { status: res.status, headers });
  if (!range && req.method === 'GET' && res.status === 200) {
    try { const put = caches.default.put(cacheKey, out.clone()); if (ctx && ctx.waitUntil) ctx.waitUntil(put); } catch {}
  }
  return out;
}
export function liveGroup(name) { return name.includes('凤凰') ? '凤凰' : GD_LIVE_RE.test(name) ? '广东地方' : '中央'; }
export function buildLiveTxt(chans) {
  let out = '';
  for (const g of ['凤凰', '中央', '广东地方']) {
    const list = chans.filter(c => liveGroup(c.name) === g);
    if (list.length) out += g + ',#genre#\n' + list.map(c => c.name + ',' + c.url).join('\n') + '\n';
  }
  return out;
}
export function buildLiveM3u(chans) {
  let out = '#EXTM3U\n';
  for (const c of chans) {
    const group = liveGroup(c.name);
    out += '#EXTINF:-1 tvg-name="' + c.name + '" group-title="' + group + '",' + c.name + '\n' + c.url + '\n';
  }
  return out;
}
// 直播列表存 D1 一行（settings.live_cache_v9，txt+m3u 一起）：边缘缓存按机房存、
// 命中不稳，探活重建要数秒不能让播放器等。读列表只读 1 行；超 2 小时先回旧表、
// 后台重建（探活排序），下次拉就是新表。D1 写 1 行/2 小时，可忽略。
export async function buildLiveBodies(env, origin, skipProbe) {
  const cfg = await getLiveConfig(env);
  if (validateUpstreamUrl(cfg.upstream, env)) throw new Error('直播上游地址不合法');
  const fetchOne = async (u) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    try {
      const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: ctrl.signal, redirect: 'follow' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const t = await r.text();
      if (t.length > MAX_UPSTREAM_BYTES) throw new Error('too large');
      return t;
    } finally { clearTimeout(timer); }
  };
  const texts = await Promise.all([cfg.upstream, ...EXTRA_LIVE_UPSTREAMS].map(u => fetchOne(u).catch(() => '')));
  if (!texts.some(t => t)) throw new Error('直播列表拉取失败：全部上游不可达');
  const filtered = filterLiveChannels(texts.flatMap(t => t ? parseLiveChannels(t) : []));
  const chans = await orderLiveByProbe(env, filtered, skipProbe ? 0 : undefined);
  if (!chans.length) throw new Error('直播上游里没找到凤凰/中央/广东频道');
  const outChans = [];
  const perName = new Map();
  for (const c of chans) {
    const n = perName.get(c.name) || 0;
    if (n >= 3) continue;
    perName.set(c.name, n + 1);
    // 每台第一条（探活首帧最快）走本站代理，其余直连备用
    const wantProxy = env.ADMIN_TOKEN && !isMiguLine(c.url) && !outChans.some((o) => o.name === c.name && o.url.includes('/live/play.m3u8'));
    if (wantProxy) {
      outChans.push({ name: c.name, url: await signedLiveUrl(env, origin, c.url, '/live/play.m3u8', 7 * 24 * 3600) });
    } else outChans.push({ name: c.name, url: c.url });
  }
  return { at: Date.now(), txt: buildLiveTxt(outChans), m3u: buildLiveM3u(outChans) };
}
export async function refreshLiveCache(env, origin) {
  const bodies = await buildLiveBodies(env, origin);
  await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('live_cache_v9', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')")
    .bind(JSON.stringify(bodies)).run();
  return bodies;
}
export async function handleLive(env, req, url, ctx) {
  const wantM3u = /\.m3u8?$/.test(url.pathname) || url.searchParams.get('format') === 'm3u';
  const respond = (bodies) => new Response(wantM3u ? bodies.m3u : bodies.txt, {
    status: 200,
    headers: { 'Content-Type': wantM3u ? 'application/vnd.apple.mpegurl; charset=utf-8' : 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'X-Robots-Tag': 'noindex, nofollow', 'Access-Control-Allow-Origin': '*' },
  });
  let cached = null;
  try {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key='live_cache_v9'").first();
    if (row && row.value) cached = JSON.parse(row.value);
  } catch {}
  if (cached && cached.txt) {
    if (Date.now() - (cached.at || 0) > 3 * 60 * 1000 && ctx && ctx.waitUntil) {
      ctx.waitUntil(refreshLiveCache(env, url.origin).catch(() => {}));
    }
    return respond(cached);
  }
  // 2026-12-29 冷启动不许同步探活重建（换缓存键后首拉挂几十秒）：先回旧版缓存，
  // 没有旧表就快速建表(不探活)先回，探活版后台刷新覆盖。
  try {
    const old = await env.DB.prepare("SELECT value FROM settings WHERE key IN ('live_cache_v8','live_cache_v7','live_cache_v6') ORDER BY key DESC LIMIT 1").first();
    if (old && old.value) {
      const bodies = JSON.parse(old.value);
      if (bodies && bodies.txt) {
        if (ctx && ctx.waitUntil) ctx.waitUntil(refreshLiveCache(env, url.origin).catch(() => {}));
        return respond(bodies);
      }
    }
  } catch {}
  try {
    const quick = await buildLiveBodies(env, url.origin, true);
    if (ctx && ctx.waitUntil) ctx.waitUntil(refreshLiveCache(env, url.origin).catch(() => {}));
    return respond(quick);
  } catch (e) {
    return json({ error: String(e && e.message || e) }, 502);
  }
}
