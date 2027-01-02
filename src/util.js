// ---- 站点常量（交付默认项，改名只改这里）----
export const SITE_NAME = "个人影视目录";
// 权利方投诉/下架联系邮箱：部署前填真实邮箱（留空时页面显示占位提示，不编造地址）
export const COMPLAINT_EMAIL = "";
export const SESSION_TTL_SECONDS = 7 * 24 * 3600;
export const UPSTREAM_UA = "zxys-collect/0.1 (metadata-only catalog sync)";
export const MAX_UPSTREAM_BYTES = 2 * 1024 * 1024;
export const CRON_BATCH_SOURCES = 10;
// 成人内容硬排除（站长规矩：小孩会看）：分类/标题/标签命中一律不入库，输出侧再兜底过滤
export const ADULT_BLOCK_RE = /(成人|伦理|三级|色情|情色|擦边)/;
export function isAdultItem(it) {
  if (!it) return true;
  const hay = [it.type_name, it.title, it.sub_title].join(" ");
  return ADULT_BLOCK_RE.test(hay);
}
export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" },
  });
}
export function html(body, status = 200) {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store" },
  });
}
export function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
export function clampInt(v, dflt, min, max) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, n));
}
export function str(v) { return v === null || v === undefined ? "" : String(v); }
export async function readJsonBody(req) {
  try { const t = await req.text(); return t ? JSON.parse(t) : {}; } catch { return {}; }
}
export function requireDb(env) {
  if (!env || !env.DB) throw new Error("D1 未绑定：请按 README 给 Worker 绑定数据库 DB");
}
export function timingSafeEqual(a, b) {
  const sa = String(a || ""), sb = String(b || "");
  if (sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  return diff === 0;
}
export async function sha256hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text)));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
export async function hmacHex(keyText, msg) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(String(keyText)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(String(msg)));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
export function randomToken() {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
}
export function clientIp(req) {
  const cf = req.headers.get("CF-Connecting-IP");
  if (cf) return cf.trim();
  const xff = req.headers.get("X-Forwarded-For") || "";
  return (xff.split(",")[0] || "unknown").trim() || "unknown";
}
export function parseCookies(req) {
  const out = {};
  const h = req.headers.get("Cookie") || "";
  for (const part of h.split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}
