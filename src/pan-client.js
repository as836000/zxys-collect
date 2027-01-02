import { b64urlEncode } from "./playback.js";
import { hmacHex } from "./util.js";

// ---------- 网盘解析（阿里/夸克分享线改走自建解析 zxys-pan，签名端点出流）----------
// 百度线暂保留原样。展开集数走 pan /api/list（Cache API 6 小时，不查 D1）；
// 展开失败（未扫码绑定等）退回单条签名播放地址，绑定后即可播。
export const PAN_SHARE_RE = /^https:\/\/(?:www\.alipan\.com|www\.aliyundrive\.com|pan\.quark\.cn)\/s\//i;
export async function signedPanPlayUrl(env, shareUrl, f, ft, mode) {
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const u = b64urlEncode(shareUrl);
  const sig = (await hmacHex(env.PAN_SIGN_KEY, `pan.play.${u}.${f || ""}.${ft || ""}.${exp}.${mode || ""}`)).slice(0, 32);
  return env.PAN_BASE_URL + (mode === "tc" ? "/play.m3u8" : "/play.mkv") + "?u=" + u + "&f=" + encodeURIComponent(f || "") + "&ft=" + encodeURIComponent(ft || "") + (mode ? "&m=" + mode : "") + "&exp=" + exp + "&sig=" + sig;
}
export const panListMem = new Map();
export async function panListFiles(env, shareUrl, opts) {
  const timeoutMs = (opts && opts.timeoutMs) || 7000;
  const force = !!(opts && opts.force);
  const memHit = panListMem.get(shareUrl);
  if (!force && memHit && Date.now() < memHit.exp) return memHit.files;
  const cacheKey = new Request("https://pan-list-cache.invalid/v4?u=" + b64urlEncode(shareUrl));
  if (!force) {
    try {
      const hit = await caches.default.match(cacheKey);
      if (hit) { const files = await hit.json(); panListMem.set(shareUrl, { files, exp: Date.now() + 600000 }); return files; }
    } catch {}
  }
  const exp = Math.floor(Date.now() / 1000) + 600;
  const u = b64urlEncode(shareUrl);
  const sig = (await hmacHex(env.PAN_SIGN_KEY, `pan.list.${u}.${exp}`)).slice(0, 32);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let files = null, dead = false;
  try {
    const r = await fetch(env.PAN_BASE_URL + "/api/list?u=" + u + "&exp=" + exp + "&sig=" + sig, { signal: ctrl.signal });
    const d = await r.json().catch(() => null);
    if (r.ok && d && Array.isArray(d.files)) files = d.files.slice(0, 100);
    else if (d && d.dead) { files = []; dead = true; }
  } catch { files = null; } finally { clearTimeout(timer); }
  // 成功缓存6小时；死分享/空目录缓存1小时（新帖是新链接，自动恢复）；临时失败3分钟后台预热
  const ttl = files && files.length ? 21600 : (dead || (Array.isArray(files) && !files.length) ? 3600 : 180);
  panListMem.set(shareUrl, { files, exp: Date.now() + Math.min(ttl, 600) * 1000 });
  if (panListMem.size > 200) panListMem.clear();
  try {
    await caches.default.put(cacheKey, new Response(JSON.stringify(files), {
      headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=" + ttl },
    }));
  } catch {}
  return files;
}
export const BAIDU_SHARE_RE = /^https:\/\/pan\.baidu\.com\/s\//i;
export const baiduMem = new Map();
// 百度分享死活：活=提取码页(errno 0)，死=链接不存在(errno -7)；查不到算未知，一律藏线不点开黑屏
export async function baiduAlive(shareUrl, opts) {
  const force = !!(opts && opts.force);
  const hit = baiduMem.get(shareUrl);
  if (!force && hit && Date.now() < hit.exp) return hit.alive;
  const cacheKey = new Request("https://baidu-check-cache.invalid/v1?u=" + b64urlEncode(shareUrl));
  if (!force) {
    try { const c = await caches.default.match(cacheKey); if (c) { const alive = (await c.text()) === "1"; baiduMem.set(shareUrl, { alive, exp: Date.now() + 600000 }); return alive; } } catch {}
  }
  let alive = null;
  try {
    const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), (opts && opts.timeoutMs) || 5000);
    const r = await fetch(shareUrl, { signal: ctrl.signal, headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" } }).finally(() => clearTimeout(timer));
    const text = (await r.text()).slice(0, 60000);
    if (/链接不存在|分享已失效|链接已失效|errno"?:-7/.test(text)) alive = false;
    else if (/请输入提取码|errno"?:0/.test(text)) alive = true;
  } catch { alive = null; }
  const ttl = alive === null ? 180 : alive ? 21600 : 3600;
  baiduMem.set(shareUrl, { alive, exp: Date.now() + Math.min(ttl, 600) * 1000 });
  if (baiduMem.size > 200) baiduMem.clear();
  try { await caches.default.put(cacheKey, new Response(alive ? "1" : "0", { headers: { "Cache-Control": "public, max-age=" + ttl } })); } catch {}
  return alive;
}
