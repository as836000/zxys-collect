import { SESSION_TTL_SECONDS, clampInt, hmacHex, parseCookies, sha256hex, timingSafeEqual } from "./util.js";

// ---------- 会话（HttpOnly Cookie，HMAC 签名，口令本身不进浏览器）----------
// 签名密钥 = ADMIN_TOKEN + ":" + 当前管理口令哈希（2027-01 安全修）：改口令后旧会话签名对不上即失效。
// 口令哈希 isolate 缓存 60 秒（本 isolate 改口令立即生效，其它 isolate 最多 60 秒）；只有带会话 Cookie 的请求才会读，1 行/分钟/isolate。
export let pwHashCache = { at: 0, value: null };
export async function currentPasswordHash(env) {
  if (pwHashCache.value !== null && Date.now() - pwHashCache.at < 60000) return pwHashCache.value;
  const rec = await getAdminPasswordRecord(env);
  const v = rec && rec.value ? String(rec.value) : "";
  pwHashCache = { at: Date.now(), value: v };
  return v;
}
export async function sessionKey(env) {
  return String(env.ADMIN_TOKEN) + ":" + (await currentPasswordHash(env));
}
export async function makeSessionCookie(env) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const sig = await hmacHex(await sessionKey(env), String(exp));
  return "zxys_session=" + exp + "." + sig + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + SESSION_TTL_SECONDS + "; Secure";
}
export async function hasValidSession(env, req) {
  if (!env || !env.ADMIN_TOKEN) return false;
  const raw = parseCookies(req)["zxys_session"] || "";
  const dot = raw.indexOf(".");
  if (dot <= 0) return false;
  const exp = raw.slice(0, dot), sig = raw.slice(dot + 1);
  if (!/^\d+$/.test(exp) || parseInt(exp, 10) < Math.floor(Date.now() / 1000)) return false;
  const expect = await hmacHex(await sessionKey(env), exp);
  return timingSafeEqual(sig, expect);
}
export function bearerOk(env, req) {
  const expected = env && env.ADMIN_TOKEN ? String(env.ADMIN_TOKEN) : "";
  if (!expected) return false;
  let token = "";
  const auth = req.headers.get("Authorization") || "";
  if (/^Bearer\s+/i.test(auth)) token = auth.replace(/^Bearer\s+/i, "").trim();
  if (!token) token = (req.headers.get("x-admin-token") || "").trim();
  return !!token && timingSafeEqual(token, expected);
}
export async function adminAuth(env, req) {
  const expected = env && env.ADMIN_TOKEN ? String(env.ADMIN_TOKEN) : "";
  if (!expected) return { ok: false, status: 503, msg: "ADMIN_TOKEN 未配置：请先在 Cloudflare Worker 设置里加 secret（见 README）" };
  if (bearerOk(env, req)) return { ok: true, via: "bearer" };
  if (await hasValidSession(env, req)) return { ok: true, via: "cookie" };
  return { ok: false, status: 401, msg: "未登录或口令不对" };
}
// 登录限流：D1 记录失败时间，5 分钟内失败 >=5 次拒绝（叠加 CF 侧规则更稳，见 README）
export async function loginRateLimited(env, ip) {
  try {
    const since = Math.floor(Date.now() / 1000) - 300;
    const row = await env.DB.prepare("SELECT COUNT(*) AS c FROM login_attempts WHERE ip=? AND ts>?").bind(ip, since).first();
    return row && row.c >= 5;
  } catch { return false; }
}
export async function loginRecordFail(env, ip) {
  const now = Math.floor(Date.now() / 1000);
  try { await env.DB.prepare("INSERT INTO login_attempts (ip, ts) VALUES (?, ?)").bind(ip, now).run(); } catch {}
  // 顺手清 1 天前的失败记录，表不无限长（只在登录失败时跑，表很小，代价可忽略）
  try { await env.DB.prepare("DELETE FROM login_attempts WHERE ts < ?").bind(now - 86400).run(); } catch {}
}
export async function loginClearFails(env, ip) {
  try { await env.DB.prepare("DELETE FROM login_attempts WHERE ip=?").bind(ip).run(); } catch {}
}
// ---------- 个人订阅令牌（壳接口用）：校验用 SHA-256 哈希；明文另存 settings 供本人登录后台查看/复制（2026-12-20 Lin 要链接露出来） ----------
export async function getSubRecord(env) {
  try {
    const row = await env.DB.prepare("SELECT value, updated_at FROM settings WHERE key='sub_token_hash'").first();
    return row || null;
  } catch { return null; }
}
export async function setSubHash(env, hash) {
  subHashCache = { at: Date.now(), value: hash };
  await env.DB.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES ('sub_token_hash', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')"
  ).bind(hash).run();
}
// 明文令牌加密落库（2027-01 安全修）：AES-GCM，密钥由 ADMIN_TOKEN 派生，D1 里只见 enc1:… 密文。
// 旧版明文行读到时透明改存密文；ADMIN_TOKEN 换了解不开就当没存（订阅照常能用，只是后台不回显，重置一次即可）。
export function bytesToB64(bytes) { let bin = ""; for (const b of bytes) bin += String.fromCharCode(b); return btoa(bin); }
export function b64ToBytes(b64) { const bin = atob(b64); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; }
export async function subPlainKey(env) {
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("zxys-sub-plain-v1:" + String(env.ADMIN_TOKEN || "")));
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}
export async function encryptSubPlain(env, plain) {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await subPlainKey(env), new TextEncoder().encode(String(plain)));
  return "enc1:" + bytesToB64(iv) + ":" + bytesToB64(new Uint8Array(ct));
}
export async function decryptSubPlain(env, stored) {
  const parts = String(stored).split(":");
  if (parts.length !== 3 || parts[0] !== "enc1") return "";
  try {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64ToBytes(parts[1]) }, await subPlainKey(env), b64ToBytes(parts[2]));
    return new TextDecoder().decode(pt);
  } catch { return ""; }
}
export async function getSubPlain(env) {
  let stored = "";
  try {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key='sub_token_plain'").first();
    stored = row && row.value ? String(row.value) : "";
  } catch { return ""; }
  if (!stored) return "";
  if (stored.startsWith("enc1:")) return decryptSubPlain(env, stored);
  // 旧明文行：读出后改存密文（令牌值不变，播放器里的订阅链接照常可用）
  try { await setSubPlain(env, stored); } catch {}
  return stored;
}
export async function setSubPlain(env, plain) {
  const enc = await encryptSubPlain(env, plain);
  await env.DB.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES ('sub_token_plain', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')"
  ).bind(enc).run();
}
// ---------- 管理口令：后台可改成好记的，D1 存 PBKDF2-SHA256 加盐哈希（pbkdf2$迭代$盐$哈希）；没改过认 ADMIN_TOKEN secret ----------
// 2027-01 安全修：旧版无盐 SHA-256 照认，登录成功后自动升级成 PBKDF2。
// Workers 的 PBKDF2 迭代上限就是 100000；若免费档登录报 CPU 超限（1102），可设变量 PASSWORD_PBKDF2_ITER 调小（新哈希生效，旧哈希按自带迭代数校验）。
export const PBKDF2_DEFAULT_ITER = 50000; // 免费档 CPU 10ms：10 万轮约 15ms 会 1102，默认 5 万
export async function pbkdf2Hex(password, saltBytes, iter) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(String(password)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: saltBytes, iterations: iter }, key, 256);
  return Array.from(new Uint8Array(bits)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
export async function hashAdminPassword(env, password) {
  const iter = clampInt(env && env.PASSWORD_PBKDF2_ITER, PBKDF2_DEFAULT_ITER, 10000, PBKDF2_DEFAULT_ITER);
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  return "pbkdf2$" + iter + "$" + bytesToB64(salt) + "$" + (await pbkdf2Hex(password, salt, iter));
}
export async function verifyAdminPasswordHash(password, stored) {
  const v = String(stored || "");
  if (v.startsWith("pbkdf2$")) {
    const parts = v.split("$");
    if (parts.length !== 4) return { ok: false };
    const iter = parseInt(parts[1], 10);
    if (!Number.isFinite(iter) || iter < 1 || iter > 100000) return { ok: false };
    let salt;
    try { salt = b64ToBytes(parts[2]); } catch { return { ok: false }; }
    return { ok: timingSafeEqual(await pbkdf2Hex(password, salt, iter), parts[3]) };
  }
  return { ok: timingSafeEqual(await sha256hex(password), v), legacy: true };
}
export async function getAdminPasswordRecord(env) {
  try {
    const row = await env.DB.prepare("SELECT value, updated_at FROM settings WHERE key='admin_password_hash'").first();
    return row || null;
  } catch { return null; }
}
export async function setAdminPasswordHash(env, hash) {
  pwHashCache = { at: Date.now(), value: String(hash || "") };
  await env.DB.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES ('admin_password_hash', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')"
  ).bind(hash).run();
}
export async function verifyLoginPassword(env, token) {
  const rec = await getAdminPasswordRecord(env);
  if (rec && rec.value) {
    const r = await verifyAdminPasswordHash(token, rec.value);
    if (r.ok && r.legacy) { try { await setAdminPasswordHash(env, await hashAdminPassword(env, token)); } catch {} }
    return r.ok;
  }
  return timingSafeEqual(token, String(env.ADMIN_TOKEN));
}
export let subHashCache = { at: 0, value: null };
export async function cmsAuth(env, req, url) {
  if (await hasValidSession(env, req)) return { ok: true, via: "cookie" };
  const tk = (url.searchParams.get("tk") || url.searchParams.get("token") || "").trim();
  if (!tk) return { ok: false, status: 401, msg: "未授权：请在导入地址后带个人订阅令牌 ?tk=…（后台「我的订阅」里生成）" };
  // D1 省读：订阅令牌哈希 isolate 缓存 60 秒（2026-12-18 D1 当日读额度被打满的教训）。
  // 重置令牌：本 isolate 立即生效，其它 isolate 最多 60 秒内生效；代价约 1 行读/分钟/活跃 isolate（一天最多 ~1440 行/isolate，远小于 500 万）。
  let rec = null;
  if (subHashCache.value && Date.now() - subHashCache.at < 60000) rec = { value: subHashCache.value };
  else {
    rec = await getSubRecord(env);
    if (rec && rec.value) subHashCache = { at: Date.now(), value: rec.value };
  }
  if (!rec || !rec.value) return { ok: false, status: 401, msg: "未授权：本站尚未生成订阅令牌，请先登录后台生成" };
  const h = await sha256hex(tk);
  if (!timingSafeEqual(h, rec.value)) return { ok: false, status: 401, msg: "未授权：订阅令牌不对（可能已被重置，去后台「我的订阅」复制新地址）" };
  return { ok: true, via: "token" };
}
