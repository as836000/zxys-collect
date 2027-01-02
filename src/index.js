// zxys-collect —— Cloudflare Worker + D1 个人影视目录采集站
// 只采集管理员自行配置且有权使用的接口返回的元数据与地址字段，不下载、不托管视频文件，不绕过登录/付费/DRM。
// 全站个人自用：网页登录（ADMIN_TOKEN secret -> HttpOnly 会话 Cookie）+ 壳接口个人订阅令牌（哈希存 D1），不公开收录。
// 输出与 zxys-multiplatform 播放壳的 MacCMS provide 契约对齐（见 README「格式对齐」）。
//
// 路由：
//   GET  /login                     登录页（所有人的第一屏）
//   POST /api/auth/login            口令登录（限流），成功发 HttpOnly 会话 Cookie
//   POST /api/auth/logout           退出登录
//   GET  /                          前台目录（登录后，手机优先）
//   GET  /admin                     后台（登录后）：概览/源管理/CSV导入/同步/我的订阅/直播/音乐音源/设置
//   GET  /health                    健康检查（只回状态，不含数据）
//   GET  /robots.txt                Disallow: /（配合 noindex 头）
//   GET  /api.php/provide/vod/?ac=  壳输出（订阅令牌 tk 或网页登录会话二选一）
//   /api/vod、/api/catalog、任何带 ac 参数的路径走同一套输出
//   /api/admin/*                    管理 API（会话 Cookie 或 Bearer ADMIN_TOKEN）

// ---- 站点常量（交付默认项，改名只改这里）----
const SITE_NAME = "个人影视目录";
// 主题：默认灰暗，自动/浅色/灰暗三档，localStorage 记住（登录/前台/后台共用）
const THEME_SNIPPET = `<script>
(function(){
  var mode='dark';
  try{ mode=localStorage.getItem('zxys-theme')||'dark'; }catch(e){}
  if(['auto','light','dark'].indexOf(mode)<0) mode='dark';
  function resolved(m){ return m==='auto' ? (window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light') : m; }
  window.__zxysThemeMode=mode;
  document.documentElement.dataset.theme=resolved(mode);
  document.addEventListener('DOMContentLoaded',function(){
    var bar=document.createElement('div'); bar.className='themebar'; bar.setAttribute('role','group'); bar.setAttribute('aria-label','主题');
    [['auto','自动'],['light','浅色'],['dark','灰暗']].forEach(function(pair){
      var b=document.createElement('button'); b.type='button'; b.textContent=pair[1]; b.dataset.mode=pair[0];
      if(pair[0]===mode) b.className='on';
      b.onclick=function(){
        mode=pair[0]; window.__zxysThemeMode=mode;
        try{ localStorage.setItem('zxys-theme',mode); }catch(e){}
        document.documentElement.dataset.theme=resolved(mode);
        var bs=bar.querySelectorAll('button'); for(var i=0;i<bs.length;i++) bs[i].className=(bs[i].dataset.mode===mode?'on':'');
      };
      bar.appendChild(b);
    });
    document.body.appendChild(bar);
    if(window.matchMedia){ var mq=matchMedia('(prefers-color-scheme: dark)');
      var onCh=function(){ if(window.__zxysThemeMode==='auto') document.documentElement.dataset.theme=resolved('auto'); };
      if(mq.addEventListener) mq.addEventListener('change',onCh); }
  });
})();
</script><style>
.themebar{position:fixed;right:12px;bottom:12px;z-index:998;display:flex;gap:2px;padding:3px;border-radius:999px;background:rgba(255,255,255,.85);border:1px solid rgba(0,0,0,.08);box-shadow:0 6px 20px rgba(0,0,0,.18)}
.themebar button{border:0;background:transparent;color:#5d6785;font-size:13px;padding:7px 12px;border-radius:999px;cursor:pointer}
.themebar button.on{background:linear-gradient(90deg,#5f7cff,#a65cff);color:#fff;font-weight:700}
html[data-theme="dark"] body{background:linear-gradient(160deg,#22252c,#2a2d35 48%,#242833);color:#e8eaf0}
html[data-theme="dark"] .blob{opacity:.22}
html[data-theme="dark"] .themebar{background:rgba(44,48,58,.92);border-color:rgba(255,255,255,.12)}
html[data-theme="dark"] .themebar button{color:#a7adbb}
html[data-theme="dark"] .themebar button.on{color:#fff}
html[data-theme="dark"] .card,html[data-theme="dark"] .glass,html[data-theme="dark"] .stat,html[data-theme="dark"] .src,html[data-theme="dark"] details.adv>summary{background:rgba(52,56,66,.88);border-color:rgba(255,255,255,.09);box-shadow:0 10px 26px rgba(0,0,0,.35);color:#e8eaf0}
html[data-theme="dark"] .card.grad{background:linear-gradient(140deg,rgba(95,124,255,.22),rgba(166,92,255,.18)),rgba(52,56,66,.9)}
html[data-theme="dark"] input,html[data-theme="dark"] select,html[data-theme="dark"] textarea,html[data-theme="dark"] .inp{background:#333743;color:#e8eaf0;border-color:#454b5a}
html[data-theme="dark"] input::placeholder,html[data-theme="dark"] textarea::placeholder{color:#8b93a5}
html[data-theme="dark"] .btn{background:#3a3f4c;color:#dbe0ec;border-color:#4a5062}
html[data-theme="dark"] .btn.pri{background:linear-gradient(90deg,#5f7cff,#a65cff);color:#fff;border-color:transparent}
html[data-theme="dark"] .btn.del{background:#4a2b33;color:#ff9db0;border-color:#6b3a45}
html[data-theme="dark"] .linkbtn{color:#a7adbb}
html[data-theme="dark"] .sub,html[data-theme="dark"] .notes,html[data-theme="dark"] label,html[data-theme="dark"] .card p,html[data-theme="dark"] .stat .k,html[data-theme="dark"] .stat .s,html[data-theme="dark"] .src .url,html[data-theme="dark"] .src .meta,html[data-theme="dark"] .note,html[data-theme="dark"] .foot,html[data-theme="dark"] .meta .s,html[data-theme="dark"] .info .k,html[data-theme="dark"] .sheet .sub2{color:#a7adbb}
html[data-theme="dark"] .notes b,html[data-theme="dark"] .statebox b{color:#e8eaf0}
html[data-theme="dark"] .lock,html[data-theme="dark"] .lockpill,html[data-theme="dark"] .kind,html[data-theme="dark"] .mchip{background:#39415c;color:#b9c6ff}
html[data-theme="dark"] .kind.var{background:#453a63;color:#cdbcf5}
html[data-theme="dark"] .kind.uns{background:#57471f;color:#f2d492}
html[data-theme="dark"] .kind.live{background:#3a3f4c;color:#a7adbb}
html[data-theme="dark"] .chip,html[data-theme="dark"] .filters .sel,html[data-theme="dark"] .headbtn,html[data-theme="dark"] #more,html[data-theme="dark"] .line,html[data-theme="dark"] .ep,html[data-theme="dark"] .closebtn{background:rgba(58,63,76,.9);color:#dbe0ec;border-color:#4a5062}
html[data-theme="dark"] .chip.on,html[data-theme="dark"] .line.on{background:linear-gradient(90deg,#5f7cff,#a65cff);color:#fff;border-color:transparent}
html[data-theme="dark"] .search input{background:transparent;color:#e8eaf0}
html[data-theme="dark"] pre{background:#2c303a;border-color:#454b5a;color:#c9cfdd}
html[data-theme="dark"] label.chk,html[data-theme="dark"] .warn{background:#4a4028;border-color:#6b5c33;color:#ecd9a8}
html[data-theme="dark"] .addr,html[data-theme="dark"] .policy{background:#2e3852;border-color:#42507a;color:#c3cffb}
html[data-theme="dark"] .pill{background:#1f4634;color:#7fe0ae}
html[data-theme="dark"] .pill.off{background:#4a2b33;color:#ff9db0}
html[data-theme="dark"] .err{color:#ff9db0}
html[data-theme="dark"] .srcerr{background:#4a2b33;color:#ff9db0}
html[data-theme="dark"] .sheet{background:rgba(44,48,58,.97);border-top-color:#454b5a;color:#e8eaf0}
html[data-theme="dark"] .sheet p.desc{color:#c9cfdd}
html[data-theme="dark"] .nopic{background:linear-gradient(160deg,#3a3f4c,#2c303a);color:#a7adbb}
html[data-theme="dark"] .card img{background:#3a3f4c}
html[data-theme="dark"] .skel{background:linear-gradient(100deg,#343945 40%,#3f4554 50%,#343945 60%);background-size:200% 100%}
html[data-theme="dark"] .statebox{color:#a7adbb}
</style>`;

// 权利方投诉/下架联系邮箱：部署前填真实邮箱（留空时页面显示占位提示，不编造地址）
const COMPLAINT_EMAIL = "";
const SESSION_TTL_SECONDS = 7 * 24 * 3600;
const UPSTREAM_UA = "zxys-collect/0.1 (metadata-only catalog sync)";
const MAX_UPSTREAM_BYTES = 2 * 1024 * 1024;
const CRON_BATCH_SOURCES = 10;
// 成人内容硬排除（站长规矩：小孩会看）：分类/标题/标签命中一律不入库，输出侧再兜底过滤
const ADULT_BLOCK_RE = /(成人|伦理|三级|色情|情色|擦边)/;
function isAdultItem(it) {
  if (!it) return true;
  const hay = [it.type_name, it.title, it.sub_title].join(" ");
  return ADULT_BLOCK_RE.test(hay);
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" },
  });
}
function html(body, status = 200) {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store" },
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function clampInt(v, dflt, min, max) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, n));
}
function str(v) { return v === null || v === undefined ? "" : String(v); }
async function readJsonBody(req) {
  try { const t = await req.text(); return t ? JSON.parse(t) : {}; } catch { return {}; }
}
function requireDb(env) {
  if (!env || !env.DB) throw new Error("D1 未绑定：请按 README 给 Worker 绑定数据库 DB");
}
function timingSafeEqual(a, b) {
  const sa = String(a || ""), sb = String(b || "");
  if (sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  return diff === 0;
}
async function sha256hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text)));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function hmacHex(keyText, msg) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(String(keyText)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(String(msg)));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function randomToken() {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
}
function clientIp(req) {
  const cf = req.headers.get("CF-Connecting-IP");
  if (cf) return cf.trim();
  const xff = req.headers.get("X-Forwarded-For") || "";
  return (xff.split(",")[0] || "unknown").trim() || "unknown";
}
function parseCookies(req) {
  const out = {};
  const h = req.headers.get("Cookie") || "";
  for (const part of h.split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

// ---------- 会话（HttpOnly Cookie，HMAC 签名，口令本身不进浏览器）----------
// 签名密钥 = ADMIN_TOKEN + ":" + 当前管理口令哈希（2027-01 安全修）：改口令后旧会话签名对不上即失效。
// 口令哈希 isolate 缓存 60 秒（本 isolate 改口令立即生效，其它 isolate 最多 60 秒）；只有带会话 Cookie 的请求才会读，1 行/分钟/isolate。
let pwHashCache = { at: 0, value: null };
async function currentPasswordHash(env) {
  if (pwHashCache.value !== null && Date.now() - pwHashCache.at < 60000) return pwHashCache.value;
  const rec = await getAdminPasswordRecord(env);
  const v = rec && rec.value ? String(rec.value) : "";
  pwHashCache = { at: Date.now(), value: v };
  return v;
}
async function sessionKey(env) {
  return String(env.ADMIN_TOKEN) + ":" + (await currentPasswordHash(env));
}
async function makeSessionCookie(env) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const sig = await hmacHex(await sessionKey(env), String(exp));
  return "zxys_session=" + exp + "." + sig + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + SESSION_TTL_SECONDS + "; Secure";
}
async function hasValidSession(env, req) {
  if (!env || !env.ADMIN_TOKEN) return false;
  const raw = parseCookies(req)["zxys_session"] || "";
  const dot = raw.indexOf(".");
  if (dot <= 0) return false;
  const exp = raw.slice(0, dot), sig = raw.slice(dot + 1);
  if (!/^\d+$/.test(exp) || parseInt(exp, 10) < Math.floor(Date.now() / 1000)) return false;
  const expect = await hmacHex(await sessionKey(env), exp);
  return timingSafeEqual(sig, expect);
}
function bearerOk(env, req) {
  const expected = env && env.ADMIN_TOKEN ? String(env.ADMIN_TOKEN) : "";
  if (!expected) return false;
  let token = "";
  const auth = req.headers.get("Authorization") || "";
  if (/^Bearer\s+/i.test(auth)) token = auth.replace(/^Bearer\s+/i, "").trim();
  if (!token) token = (req.headers.get("x-admin-token") || "").trim();
  return !!token && timingSafeEqual(token, expected);
}
async function adminAuth(env, req) {
  const expected = env && env.ADMIN_TOKEN ? String(env.ADMIN_TOKEN) : "";
  if (!expected) return { ok: false, status: 503, msg: "ADMIN_TOKEN 未配置：请先在 Cloudflare Worker 设置里加 secret（见 README）" };
  if (bearerOk(env, req)) return { ok: true, via: "bearer" };
  if (await hasValidSession(env, req)) return { ok: true, via: "cookie" };
  return { ok: false, status: 401, msg: "未登录或口令不对" };
}

// 登录限流：D1 记录失败时间，5 分钟内失败 >=5 次拒绝（叠加 CF 侧规则更稳，见 README）
async function loginRateLimited(env, ip) {
  try {
    const since = Math.floor(Date.now() / 1000) - 300;
    const row = await env.DB.prepare("SELECT COUNT(*) AS c FROM login_attempts WHERE ip=? AND ts>?").bind(ip, since).first();
    return row && row.c >= 5;
  } catch { return false; }
}
async function loginRecordFail(env, ip) {
  const now = Math.floor(Date.now() / 1000);
  try { await env.DB.prepare("INSERT INTO login_attempts (ip, ts) VALUES (?, ?)").bind(ip, now).run(); } catch {}
  // 顺手清 1 天前的失败记录，表不无限长（只在登录失败时跑，表很小，代价可忽略）
  try { await env.DB.prepare("DELETE FROM login_attempts WHERE ts < ?").bind(now - 86400).run(); } catch {}
}
async function loginClearFails(env, ip) {
  try { await env.DB.prepare("DELETE FROM login_attempts WHERE ip=?").bind(ip).run(); } catch {}
}

// ---------- 个人订阅令牌（壳接口用）：校验用 SHA-256 哈希；明文另存 settings 供本人登录后台查看/复制（2026-12-20 Lin 要链接露出来） ----------
async function getSubRecord(env) {
  try {
    const row = await env.DB.prepare("SELECT value, updated_at FROM settings WHERE key='sub_token_hash'").first();
    return row || null;
  } catch { return null; }
}
async function setSubHash(env, hash) {
  subHashCache = { at: Date.now(), value: hash };
  await env.DB.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES ('sub_token_hash', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')"
  ).bind(hash).run();
}
// 明文令牌加密落库（2027-01 安全修）：AES-GCM，密钥由 ADMIN_TOKEN 派生，D1 里只见 enc1:… 密文。
// 旧版明文行读到时透明改存密文；ADMIN_TOKEN 换了解不开就当没存（订阅照常能用，只是后台不回显，重置一次即可）。
function bytesToB64(bytes) { let bin = ""; for (const b of bytes) bin += String.fromCharCode(b); return btoa(bin); }
function b64ToBytes(b64) { const bin = atob(b64); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; }
async function subPlainKey(env) {
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("zxys-sub-plain-v1:" + String(env.ADMIN_TOKEN || "")));
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}
async function encryptSubPlain(env, plain) {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await subPlainKey(env), new TextEncoder().encode(String(plain)));
  return "enc1:" + bytesToB64(iv) + ":" + bytesToB64(new Uint8Array(ct));
}
async function decryptSubPlain(env, stored) {
  const parts = String(stored).split(":");
  if (parts.length !== 3 || parts[0] !== "enc1") return "";
  try {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64ToBytes(parts[1]) }, await subPlainKey(env), b64ToBytes(parts[2]));
    return new TextDecoder().decode(pt);
  } catch { return ""; }
}
async function getSubPlain(env) {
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
async function setSubPlain(env, plain) {
  const enc = await encryptSubPlain(env, plain);
  await env.DB.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES ('sub_token_plain', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')"
  ).bind(enc).run();
}
// ---------- 管理口令：后台可改成好记的，D1 存 PBKDF2-SHA256 加盐哈希（pbkdf2$迭代$盐$哈希）；没改过认 ADMIN_TOKEN secret ----------
// 2027-01 安全修：旧版无盐 SHA-256 照认，登录成功后自动升级成 PBKDF2。
// Workers 的 PBKDF2 迭代上限就是 100000；若免费档登录报 CPU 超限（1102），可设变量 PASSWORD_PBKDF2_ITER 调小（新哈希生效，旧哈希按自带迭代数校验）。
const PBKDF2_DEFAULT_ITER = 100000;
async function pbkdf2Hex(password, saltBytes, iter) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(String(password)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: saltBytes, iterations: iter }, key, 256);
  return Array.from(new Uint8Array(bits)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function hashAdminPassword(env, password) {
  const iter = clampInt(env && env.PASSWORD_PBKDF2_ITER, PBKDF2_DEFAULT_ITER, 10000, PBKDF2_DEFAULT_ITER);
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  return "pbkdf2$" + iter + "$" + bytesToB64(salt) + "$" + (await pbkdf2Hex(password, salt, iter));
}
async function verifyAdminPasswordHash(password, stored) {
  const v = String(stored || "");
  if (v.startsWith("pbkdf2$")) {
    const parts = v.split("$");
    if (parts.length !== 4) return { ok: false };
    const iter = parseInt(parts[1], 10);
    if (!Number.isFinite(iter) || iter < 1 || iter > PBKDF2_DEFAULT_ITER) return { ok: false };
    let salt;
    try { salt = b64ToBytes(parts[2]); } catch { return { ok: false }; }
    return { ok: timingSafeEqual(await pbkdf2Hex(password, salt, iter), parts[3]) };
  }
  return { ok: timingSafeEqual(await sha256hex(password), v), legacy: true };
}
async function getAdminPasswordRecord(env) {
  try {
    const row = await env.DB.prepare("SELECT value, updated_at FROM settings WHERE key='admin_password_hash'").first();
    return row || null;
  } catch { return null; }
}
async function setAdminPasswordHash(env, hash) {
  pwHashCache = { at: Date.now(), value: String(hash || "") };
  await env.DB.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES ('admin_password_hash', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')"
  ).bind(hash).run();
}
async function verifyLoginPassword(env, token) {
  const rec = await getAdminPasswordRecord(env);
  if (rec && rec.value) {
    const r = await verifyAdminPasswordHash(token, rec.value);
    if (r.ok && r.legacy) { try { await setAdminPasswordHash(env, await hashAdminPassword(env, token)); } catch {} }
    return r.ok;
  }
  return timingSafeEqual(token, String(env.ADMIN_TOKEN));
}
let subHashCache = { at: 0, value: null };
async function cmsAuth(env, req, url) {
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


// ---------- D1 用量计量 + 每日护栏（2027-01 加；Lin：「D1 每天得确保够用」）----------
// 免费档：读 500 万行/天、写 10 万行/天，UTC 0 点重置（developers.cloudflare.com/d1/platform/pricing）。
// 计量：每条语句 D1 都回 meta.rows_read/rows_written，包一层 env.DB 累加，不多发查询。
// 落盘：settings.d1_usage_v1 一行，每个 Cron 任务结束写一次；用户请求的用量先攒在本 isolate，
// 满 2 万读/500 写或 10 分钟才顺手写一次（isolate 被回收会丢最多 10 分钟的账，是近似值、偏低不偏高）。
// 护栏：当天累计达到读或写上限的 70% 时，可选后台活（搜不到补采、搜索自动采网页、二字组回填、
// 播放检测、网页维护/潮剧扩充）跳过；用户的列表/搜索/详情/订阅永不拦。变量 D1_DAILY_READ_LIMIT /
// D1_DAILY_WRITE_LIMIT 可改上限（升级付费档时用）。
const D1_FREE_DAILY_READS = 5000000;
const D1_FREE_DAILY_WRITES = 100000;
const D1_GUARD_RATIO = 0.7;
function d1Limits(env) {
  return {
    reads: clampInt(env && env.D1_DAILY_READ_LIMIT, D1_FREE_DAILY_READS, 1000, 1e12),
    writes: clampInt(env && env.D1_DAILY_WRITE_LIMIT, D1_FREE_DAILY_WRITES, 100, 1e12),
  };
}
function utcDay() { return new Date().toISOString().slice(0, 10); }
function createD1Meter() { return { reads: 0, writes: 0, queries: 0 }; }
function meterAdd(meter, meta) {
  meter.queries++;
  if (!meta) return;
  meter.reads += Number(meta.rows_read) || 0;
  meter.writes += Number(meta.rows_written) || 0;
}
// 语句包装：bind/all/run/first/raw 与原生同语义；first 改走 all 拿 meta（D1 的 first 本就不改 SQL、扫的行一样）
function meterStmt(stmt, meter) {
  return {
    __raw: stmt,
    bind(...args) { return meterStmt(stmt.bind(...args), meter); },
    async all() { const r = await stmt.all(); meterAdd(meter, r && r.meta); return r; },
    async run() { const r = await stmt.run(); meterAdd(meter, r && r.meta); return r; },
    async first(col) {
      const r = await stmt.all();
      meterAdd(meter, r && r.meta);
      const row = r && r.results && r.results.length ? r.results[0] : null;
      if (!row) return null;
      if (col === undefined) return row;
      if (!(col in row)) throw new Error("D1_COLUMN_NOTFOUND: Column not found (" + col + ")");
      return row[col];
    },
    raw(opts) { return stmt.raw(opts); },
  };
}
function meterDb(db, meter) {
  return {
    __rawDb: db,
    prepare(sql) { return meterStmt(db.prepare(sql), meter); },
    async batch(stmts) {
      const res = await db.batch(stmts.map((x) => (x && x.__raw) ? x.__raw : x));
      for (const r of res || []) meterAdd(meter, r && r.meta);
      return res;
    },
    exec(q) { return db.exec(q); },
  };
}
function rawEnvOf(env) { return (env && env.__rawEnv) || env; }
function meteredEnv(env, meter) {
  const raw = rawEnvOf(env);
  if (!raw || !raw.DB) return raw;
  const e = Object.create(raw);
  Object.defineProperty(e, "DB", { value: meterDb(raw.DB, meter), enumerable: true });
  Object.defineProperty(e, "__rawEnv", { value: raw });
  return e;
}
let d1UsageCache = { at: 0, value: null };
async function getD1Usage(env) {
  if (d1UsageCache.value && Date.now() - d1UsageCache.at < 60000) return d1UsageCache.value;
  const raw = rawEnvOf(env);
  let v = null;
  try {
    const row = await raw.DB.prepare("SELECT value FROM settings WHERE key='d1_usage_v1'").first();
    v = row && row.value ? JSON.parse(row.value) : null;
  } catch { v = null; }
  if (!v || v.day !== utcDay()) v = { day: utcDay(), reads: 0, writes: 0, bg_reads: 0, bg_writes: 0 };
  d1UsageCache = { at: Date.now(), value: v };
  return v;
}
// 一条 UPSERT…RETURNING 完成累加并拿回最新累计（1 读 1 写）；跨天自动从 0 起
async function flushD1Usage(env, meter, job, background) {
  if (!meter || (!meter.reads && !meter.writes)) return null;
  const raw = rawEnvOf(env);
  if (!raw || !raw.DB) return null;
  const r = meter.reads, w = meter.writes;
  meter.reads = 0; meter.writes = 0; meter.queries = 0;
  const day = utcDay();
  const br = background ? r : 0, bw = background ? w : 0;
  const jobKey = String(job || "other").replace(/[^a-z0-9_]/gi, "_");
  const fresh = JSON.stringify({ day, reads: r, writes: w, bg_reads: br, bg_writes: bw, ["r_" + jobKey]: r, ["w_" + jobKey]: w });
  try {
    const row = await raw.DB.prepare(
      "INSERT INTO settings (key, value, updated_at) VALUES ('d1_usage_v1', ?1, datetime('now')) " +
      "ON CONFLICT(key) DO UPDATE SET updated_at=datetime('now'), value = CASE WHEN json_valid(settings.value) AND json_extract(settings.value,'$.day') = ?2 THEN json_set(settings.value, " +
      "'$.reads', COALESCE(json_extract(settings.value,'$.reads'),0) + ?3, " +
      "'$.writes', COALESCE(json_extract(settings.value,'$.writes'),0) + ?4, " +
      "'$.bg_reads', COALESCE(json_extract(settings.value,'$.bg_reads'),0) + ?5, " +
      "'$.bg_writes', COALESCE(json_extract(settings.value,'$.bg_writes'),0) + ?6, " +
      "?7, COALESCE(json_extract(settings.value, ?7),0) + ?3, " +
      "?8, COALESCE(json_extract(settings.value, ?8),0) + ?4) ELSE ?1 END RETURNING value"
    ).bind(fresh, day, r, w, br, bw, "$.r_" + jobKey, "$.w_" + jobKey).first();
    const v = row && row.value ? JSON.parse(row.value) : null;
    if (v) d1UsageCache = { at: Date.now(), value: v };
    return v;
  } catch (e) {
    console.error("zxys-collect d1 usage flush failed", e && e.message ? e.message : e);
    return null;
  }
}
async function d1BudgetExceeded(env) {
  try {
    const u = await getD1Usage(env);
    const lim = d1Limits(rawEnvOf(env));
    return u.day === utcDay() && (u.reads >= lim.reads * D1_GUARD_RATIO || u.writes >= lim.writes * D1_GUARD_RATIO);
  } catch { return true; }
}
// 后台任务统一入口：guarded=true 的是可选活，超 70% 跳过；都计量，结束时写一次总账
async function runD1Job(env, name, guarded, fn) {
  const raw = rawEnvOf(env);
  if (guarded && await d1BudgetExceeded(raw)) {
    console.log("zxys-collect d1 guard: skip " + name + " (今日 D1 用量已过 " + Math.round(D1_GUARD_RATIO * 100) + "%)");
    return { skipped: true, reason: "d1_budget" };
  }
  const meter = createD1Meter();
  try { return await fn(meteredEnv(raw, meter)); }
  finally { await flushD1Usage(raw, meter, name, true); }
}
// 用户请求（含管理操作）的用量：isolate 级攒账，门槛到了顺手落盘
const userD1Meter = createD1Meter();
let userD1FlushAt = Date.now();
function maybeFlushUserD1(env, ctx) {
  const m = userD1Meter;
  if (!m.reads && !m.writes) return;
  if (m.reads < 20000 && m.writes < 500 && Date.now() - userD1FlushAt < 600000) return;
  userD1FlushAt = Date.now();
  const p = flushD1Usage(env, m, "user", false).catch(() => {});
  if (ctx && ctx.waitUntil) ctx.waitUntil(p);
}


// ---------- 直播输出（2026-12-19 Lin 定：订阅里带直播，只要中央和凤凰）----------
// 上游直播列表地址存 settings.live_upstream_url，后台可改；默认 CCSH（1788 多仓配置里抽出、
// 实测凤凰中文/资讯与 CCTV-1 流可达）。2026-12-19 Lin 家实测列表能出、点播转圈：
// 各线最终都跳同一后端（cdn6.cc.cd 等），他家直连不通。改本站代理直播列表+分片，
// 播放器只连采集站域名；签名校验不查 D1。分片 10 秒一个，1 小时约 720 次 Worker 请求，
// 免费档 10 万/天够个人看；D1 零增加。直连线保留作备用排在代理线后。
// 过滤：凤凰 + CCTV/央视/CGTN + 广东地方台（2026-12-27 Lin 加：iptv-org 中国列表 +
// 范明明/米古两源合并，地方台只要广东这边），成人硬排除，凤凰排最前、中央次之、广东最后。
const DEFAULT_LIVE_UPSTREAM = "https://cdn.jsdmirror.com/gh/CCSH/IPTV@main/live.txt";
const EXTRA_LIVE_UPSTREAMS = [
  // 2026-12-28 Lin 给 fty.json：其 lives 里 Supprise 列表含咪咕(miguvideo)线，
  // 曾定首线咪咕；2026-12-29 实测咪咕签名绑生成者 IP、Lin 家也 403，咪咕线已全过滤
  // 不输出，首线改本站代理探活最快线；凤凰组序最前不变。
  "https://raw.githubusercontent.com/Supprise0901/TVBox_live/main/live.txt",
  "https://iptv-org.github.io/iptv/countries/cn.m3u",
  "https://live.fanmingming.com/tv/m3u/ipv6.m3u",
  "https://live.fanmingming.com/tv/m3u/index.m3u",
];
const DEFAULT_LIVE_NAME = "采集站直播";
let liveCfgCache = { at: 0, value: null };
async function getLiveConfig(env) {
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
async function setLiveConfig(env, upstream, name) {
  await env.DB.batch([
    env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('live_upstream_url', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')").bind(upstream),
    env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('live_name', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')").bind(name),
  ]);
  liveCfgCache = { at: Date.now(), value: { upstream, name } };
}
function parseLiveChannels(text) {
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
const GD_LIVE_RE = /^(广东卫视|广东珠江|珠江台|南方卫视|深圳卫视|广州|佛山|东莞|中山|汕头|湛江|惠州|江门|肇庆|茂名|梅州|汕尾|河源|阳江|清远|潮州|揭阳|云浮|韶关)/;
function normalizeLiveName(raw) {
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
function filterLiveChannels(chans) {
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
function isMiguLine(u) { return /miguvideo\.com/i.test(String(u || '')); }
function liveLineRank(u) {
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
function parseMasterVariants(text, finalUrl) {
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
function pickLiveVariant(variants) {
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
function liveMediaSegmentUrls(text, finalUrl) {
  const out = [];
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    try { out.push(new URL(line, finalUrl).toString()); } catch {}
  }
  return out;
}
async function probeLiveLine(env, rawUrl) {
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
const LIVE_PROBE_BUDGET = 12;
async function loadLiveProbe(env) {
  try {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key='live_probe_v1'").first();
    if (row && row.value) return JSON.parse(row.value) || {};
  } catch {}
  return {};
}
async function orderLiveByProbe(env, chans, budget) {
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
async function signedLiveUrl(env, origin, rawUrl, path, ttlSec) {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const u = b64urlEncode(rawUrl);
  const sig = (await hmacHex(env.ADMIN_TOKEN, "live." + u + "." + exp)).slice(0, 32);
  return origin + path + "?u=" + u + "&exp=" + exp + "&sig=" + sig;
}
async function verifyLiveSig(env, url) {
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
const liveVariantCache = new Map();
async function rewriteLivePlaylist(env, origin, text, finalUrl, isMaster) {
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
async function handleLivePlay(env, req, url, ctx) {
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
async function handleLiveSeg(env, req, url, ctx) {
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
function liveGroup(name) { return name.includes('凤凰') ? '凤凰' : GD_LIVE_RE.test(name) ? '广东地方' : '中央'; }
function buildLiveTxt(chans) {
  let out = '';
  for (const g of ['凤凰', '中央', '广东地方']) {
    const list = chans.filter(c => liveGroup(c.name) === g);
    if (list.length) out += g + ',#genre#\n' + list.map(c => c.name + ',' + c.url).join('\n') + '\n';
  }
  return out;
}
function buildLiveM3u(chans) {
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
async function buildLiveBodies(env, origin, skipProbe) {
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
async function refreshLiveCache(env, origin) {
  const bodies = await buildLiveBodies(env, origin);
  await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('live_cache_v9', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')")
    .bind(JSON.stringify(bodies)).run();
  return bodies;
}
async function handleLive(env, req, url, ctx) {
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
// 六个平台的 flag 名（英文/中文都认，壳按 flag 匹配解析线路）
// 2026-12-27 Lin 定：优酷全都播不了，删优酷线——采集不再采、输出不再出、搜索不再露，死线别出来。其他平台保留。
function isYoukuLine(from, url) {
  if (/^(优酷|youku)$/i.test(str(from).trim())) return true;
  return /(^|[/$.])youku\.com([/?#]|$)/i.test(str(url));
}
function isYoukuWebItem(w) {
  return !!w && (isYoukuLine(w.play_from, w.canonical_url) || isYoukuLine("", w.play_url));
}
function stripYoukuLines(vod) {
  if (!vod || !vod.vod_play_url) return vod;
  const froms = str(vod.vod_play_from).split("$$$"), urls = str(vod.vod_play_url).split("$$$");
  const fo = [], uo = [];
  urls.forEach((u, i) => { if (u.trim() && !isYoukuLine(froms[i], u)) { fo.push((froms[i] || ("线路" + (i + 1))).trim()); uo.push(u); } });
  vod.vod_play_from = fo.join("$$$"); vod.vod_play_url = uo.join("$$$");
  return vod;
}
const PLATFORM_PARSE_FLAGS = ['qiyi', 'iqiyi', '爱奇艺', 'qq', '腾讯', 'mgtv', '芒果', 'acfun', 'bilibili', '哔哩'];

// ---------- 音乐音源订阅（2026-12-31 Lin 定）：只存 LX/MF 脚本链接，不存脚本本体 ----------
// 列表存 D1 settings 一行 JSON（music_sources），config 只输出 enabled 的，
// 每条 {name,kind:"lx"|"mf",url,enabled:true}；播放器导入订阅时弹窗确认再下载安装。
function normalizeMusicSources(input, env) {
  if (!Array.isArray(input)) return { error: "音乐音源列表格式不对" };
  if (input.length > 50) return { error: "音乐音源最多 50 条" };
  const out = [], seen = new Set();
  for (const item of input) {
    if (!item || typeof item !== "object") return { error: "音乐音源条目格式不对" };
    const name = str(item.name).trim().slice(0, 80);
    const kind = str(item.kind).trim().toLowerCase();
    const url = str(item.url).trim().slice(0, 2000);
    if (!name) return { error: "音乐音源名称必填" };
    if (kind !== "lx" && kind !== "mf") return { error: "音乐音源类型只能是 lx（洛雪）或 mf（MusicFree）：" + name };
    if (!url) return { error: "音乐音源链接必填：" + name };
    const bad = validateUpstreamUrl(url, env);
    if (bad) return { error: "音乐音源链接不合法（" + name + "）：" + bad };
    const key = kind + "\n" + url;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name, kind, url, enabled: !(item.enabled === false || item.enabled === 0 || item.enabled === "0") });
  }
  return { sources: out };
}
async function getMusicSources(env) {
  try {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key='music_sources'").first();
    if (!row || !row.value) return [];
    const parsed = JSON.parse(row.value);
    const v = normalizeMusicSources(Array.isArray(parsed) ? parsed : (parsed.sources || []), env);
    return v.sources || [];
  } catch { return []; }
}
async function setMusicSources(env, sources) {
  await env.DB.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES ('music_sources', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')"
  ).bind(JSON.stringify(sources)).run();
}
async function handleConfig(env, req, url) {
  const cfg = await getLiveConfig(env);
  const music = (await getMusicSources(env)).filter((x) => x.enabled).map((x) => ({ name: x.name, kind: x.kind, url: x.url, enabled: true }));
  const tk = (url.searchParams.get('tk') || url.searchParams.get('token') || '').trim();
  const q = tk ? '?tk=' + encodeURIComponent(tk) : '';
  return json({
    sites: [{ key: 'zxys-collect', name: SITE_NAME, type: 1, api: url.origin + '/api.php/provide/vod/' + q, searchable: 1, quickSearch: 1, filterable: 1, changeable: 1 }],
    lives: [{ name: cfg.name || DEFAULT_LIVE_NAME, type: 0, url: url.origin + '/live.txt' + q, playerType: 1 }],
    // 解析线路放服务端维护（2026-12-23 Lin 定，学 OK：线路在配置里，换线不用发版），
    // 专门解析六个平台网站（爱奇艺/腾讯/优酷/芒果/AcFun/B站）的网页播放链接。
    // 原默认五条 sharpnav 线路实测大半已死：jx.xmflv.com、jx.hls.one 已关站，
    // jx.xmflv.cc 连不上，已删；jx.nnxv.cn 我方出口 403 未验证，不放。
    // 目前只有 789jiexi 活着（爱奇艺/优酷真实集链接都回播放器页）。以后换线只改这里。
    parses: [{ name: '解析 789jiexi', type: 0, url: 'https://jx.789jiexi.com/?url=', ext: { flag: PLATFORM_PARSE_FLAGS } }],
    flags: PLATFORM_PARSE_FLAGS, rules: [], doh: [], ads: [],
    music,
  });
}

// ---------- 输出：与壳的 MacCMS 契约对齐（核对对象 VodClient.kt @9aedcfe，见 README 对照表）----------
// vod_id 输出纯数字（items 主键）：老播放器把 vod_id 当 Int 解析，复合 "源:源内ID" 会被读成 0、
// 详情 ids=0 拿不到播放地址（2026-12-20 iOS 老版一键测试实证）。详情仍认旧复合值和 web:<id>，
// 新壳把 vod_id 当不透明字符串、历史记录里的旧 id 照样能查回。网页卡用 9 亿偏移段区分。
const WEB_ID_OFFSET = 900000000;
function compositeId(row) { return row.id ? String(row.id) : row.source_id + ":" + row.source_vod_id; }
// 分类归一：30+ 种 type_name -> 大类（按 2026-12-18 线上实际分布定），子类型保留在 vod_sub
// 2026-12-24 Lin 定分类：电影第一、电视剧第二，纪录片去掉（不展示，数据不删），新增潮剧。
const CATEGORY_ORDER = ["电影", "电视剧", "动漫", "综艺", "短剧", "AI漫剧", "电影解说", "体育", "潮剧", "其他"];
const HIDDEN_CATEGORY = "纪录片"; // 输出层隐藏：分类列表/首页/搜索都不出，已入库数据保留
// type_id 输出数字（严格壳按 Int 解析分类 id，中文串会被读成 0）；id 沿用旧编号不随顺序变
// （电视剧=1、电影=2…其他=10，潮剧新编 11，纪录片旧 9 停用），壳缓存的旧 id 不串类。t 参数数字/中文都认
const CATEGORY_IDS = { "电视剧": 1, "电影": 2, "动漫": 3, "综艺": 4, "短剧": 5, "AI漫剧": 6, "电影解说": 7, "体育": 8, "潮剧": 11, "其他": 10 };
function categoryId(name) { return CATEGORY_IDS[str(name)] || CATEGORY_IDS["其他"]; }
function categoryById(id) {
  const n = parseInt(id, 10);
  if (n === 9) return HIDDEN_CATEGORY; // 旧纪录片 id：认得出但输出层隐藏，不回落成上游 type_id 匹配
  return Object.keys(CATEGORY_IDS).find((k) => CATEGORY_IDS[k] === n) || "";
}
const CHAOJU_RE = /潮剧|潮汕戏|潮州戏/;
// 2026-12-24 Lin 定潮剧分类填满：平台上有货（优酷搜潮剧 409 条、爱奇艺有苏六娘等），
// 但分类页只出 items、平台网页卡不进分类，且经典剧名标题不含「潮剧」字样认不出类。
const CHAOJU_CLASSICS = ["陈三五娘", "苏六娘", "龙井渡头", "五子挂帅", "玉堂春", "杜王斩子", "潇湘秋雨", "白兔记", "罗衫记", "三篙恨", "王莽篡位", "十仙庆寿", "一门三进士", "四郎探母", "辞郎洲", "荔镜记", "柴房会", "五女拜寿", "金花女", "审皇帝",
"刘明珠", "井边会", "春草闯堂", "闹钗", "刺梁冀", "赵少卿", "告亲夫", "李子长", "袁文正", "张古董", "王茂生", "刘璋", "林大钦", "包公铡侄", "红鬃烈马", "三娘教子", "秦香莲", "杨门女将", "穆桂英挂帅", "梁山伯与祝英台", "白蛇传", "西厢记", "牡丹亭", "桃花扇", "长生殿", "窦娥冤", "赵氏孤儿", "琵琶记", "荆钗记", "拜月亭", "杀狗记", "连环计", "凤仪亭", "三气周瑜", "空城计", "定军山", "打渔杀家", "苏武牧羊", "文姬归汉", "昭君出塞", "木兰从军", "岳母刺字", "满江红", "风波亭", "大宋宫词", "狸猫换太子", "七侠五义", "三侠五义", "施公案", "彭公案", "济公传", "八仙过海", "哪吒闹海", "西游记", "封神榜", "聊斋", "画皮", "倩女幽魂", "孟姜女", "牛郎织女", "天仙配", "女驸马", "孔雀东南飞", "杜十娘", "卖油郎", "珍珠塔", "碧玉簪", "玉蜻蜓", "落金扇", "双珠凤", "何文秀", "孟丽君", "再生缘", "蝴蝶杯", "血手印", "秦雪梅", "王宝钏", "薛平贵", "樊梨花", "薛仁贵", "罗通扫北", "樊江关", "白门楼", "辕门斩子", "失街亭", "斩马谡", "借东风", "草船借箭", "华容道", "单刀会", "群英会", "甘露寺", "回荆州", "祭江", "哭灵牌", "二进宫", "打金枝", "探皇陵", "铡美案", "赤桑镇", "乌盆记", "钓金龟", "打龙袍", "宇宙锋", "贺后骂殿", "探阴山", "断桥", "盗仙草", "金山寺", "雷峰塔", "游湖", "拾玉镯", "小放牛", "柜中缘", "朝阳沟", "李双双", "刘巧儿", "小二黑结婚", "白毛女", "洪湖赤卫队", "江姐", "沙家浜", "智取威虎山", "红灯记", "杜鹃山", "海港", "奇袭白虎团"];
// 2026-12-27 Lin: 潮剧太少多扫点。爱奇艺潮剧多为 UGC 长视频(全剧分场/整场演出)，
// 原只放行演唱会 UGC 所以分类只有个位数。现潮剧种子词放行 UGC 长视频：
// 标题须有潮剧证据、时长>=10分钟、排唱段/伴奏/后台等碎片，成人硬排除不变。
const CHAOJU_UGC_JUNK_RE = /(唱段|选段|伴奏|卡拉OK|曲谱|简谱|动态谱|后台|花絮|搞笑|片段|合辑|精选唱|独唱|清唱|PDF|曲剧|豫剧|越剧|黄梅戏|歌仔戏|梨园戏)/i;
function isChaojuUgcTitle(title) {
  const t = str(title);
  if (/暗潮|潮汕剧情/.test(t) || CHAOJU_UGC_JUNK_RE.test(t)) return false;
  if (CHAOJU_RE.test(t)) return true;
  return CHAOJU_CLASSICS.some((c) => t.includes(c)) && /(潮剧院|潮剧团)/.test(t);
}
function isChaojuSeedWd(kw) { const k = str(kw).trim(); return CHAOJU_RE.test(k) || CHAOJU_CLASSICS.some((c) => k.includes(c)); }
function isChaojuTitle(title) { const t = str(title); return CHAOJU_RE.test(t) || CHAOJU_CLASSICS.some((c) => t.includes(c)); }
// 2026-12-24 Lin 问潮剧演唱会搜不进来：演唱会是平台 UGC 单视频（优酷 componentMap 1005、
// 爱奇艺 mesh 模板108 短视频），不是专辑，采集只认专辑模板所以全漏。只对演唱会种子词放行 UGC，
// 标题须潮剧/潮曲 + 演唱会/演唱汇/票友双证据，防普通 UGC 垃圾进库。
function isChaojuConcertWd(kw) { return /演唱会|演唱汇/.test(str(kw)) && isChaojuSeedWd(kw); }
function isChaojuConcertTitle(title) { const t = str(title); return !/暗潮/.test(t) && /(潮剧|潮汕戏|潮州戏|潮曲|潮乐)/.test(t) && /(演唱会|演唱汇|票友)/.test(t); }
function isChaojuWebItem(w) {
  if (!w || /暗潮/.test(str(w.title))) return false; // 「职场暗潮剧」子串误认，排除
  if (CHAOJU_RE.test(str(w.media_type)) || isChaojuTitle(w.title)) return true;
  return CHAOJU_RE.test(str(w.description)) && /^(爱奇艺|腾讯视频|芒果TV|B站|AcFun)$/.test(str(w.play_from));
}
function categoryOf(typeName, title) {
  const t = str(typeName);
  if (/成人|伦理|三级|色情|情色/.test(t)) return "其他"; // 硬排除在入库层，这里绝不映射进大类展示
  if (CHAOJU_RE.test(t) || CHAOJU_RE.test(str(title))) return "潮剧"; // 须在 /剧/ 判电视剧之前
  if (/AI漫剧/i.test(t)) return "AI漫剧";
  if (/短剧/.test(t)) return "短剧";
  if (/解说/.test(t)) return "电影解说";
  if (["足球", "篮球", "网球"].includes(t) || /体育/.test(t)) return "体育";
  if (/综艺/.test(t)) return "综艺";
  if (/动漫|动画/.test(t)) return "动漫";
  if (/记录|纪录/.test(t)) return HIDDEN_CATEGORY;
  if (/预告/.test(t)) return "其他";
  if (/片$|电影/.test(t)) return "电影";
  if (/剧/.test(t)) return "电视剧";
  return "其他";
}
// 存量行 category 是旧映射（潮剧曾落电视剧）：输出时按 type_name/标题再认一次
function effectiveCategory(row) {
  if (CHAOJU_RE.test(str(row && row.type_name)) || isChaojuTitle(row && row.title)) return "潮剧";
  return (row && row.category) || categoryOf(row && row.type_name, row && row.title);
}
function isHiddenCategoryRow(row) { return effectiveCategory(row) === HIDDEN_CATEGORY; }
// 海报格式归一（2026-12-28 Lin 报潮剧海报拉不到）：爱奇艺图多为 .avif，老盒子/部分播放器解不了显空白；
// 同地址换 .jpg 源站实测 200 出 jpeg。输出层统一换，不动库、零 D1。
function normalizePic(u) {
  const s = str(u).trim();
  if (/iqiyipic\.com/i.test(s)) return s.replace(/\.(avif|webp)(?=\?|$)/i, ".jpg");
  return s;
}
// 年份上限（2027-01-01 Lin 报影视页出 2028）：上游会把已完结旧剧误标未来年
// （电影天堂 4 条 vod_year=2028、更新时间却在 2025/2026）。年份只认到当前年（北京），
// 未来年按更新时间年份归类、没有可用更新时间就留空；条目本身保留能播，不删。
function currentYear() { return new Date(Date.now() + 8 * 3600 * 1000).getUTCFullYear(); }
function sanitizeYear(year, fallbackTime) {
  const y = extractYear(year), cur = currentYear();
  if (y && parseInt(y, 10) <= cur) return y;
  const f = extractYear(fallbackTime);
  return f && parseInt(f, 10) <= cur ? f : "";
}
function toVod(row, detail) {
  const out = {
    vod_id: compositeId(row),
    vod_name: row.title || "",
    vod_sub: [row.sub_title, row.type_name && row.type_name !== effectiveCategory(row) ? row.type_name : ""].filter(Boolean).join(" · "),
    type_id: categoryId(effectiveCategory(row)),
    type_name: effectiveCategory(row),
    vod_pic: normalizePic(row.pic),
    vod_remarks: row.remarks || "",
    vod_year: sanitizeYear(row.year, row.source_time),
    vod_area: row.area || "",
    vod_lang: row.lang || "",
    vod_time: row.source_time || "",
    vod_actor: row.actor || "",
    vod_director: row.director || "",
    vod_blurb: "",
    vod_score: "",
    vod_total: 0,
    vod_isend: 0,
  };
  if ((row.has_play || row.play_url) && !hasUsableLine(row)) out.vod_remarks = (out.vod_remarks ? out.vod_remarks + " · " : "") + "暂无可用线路";
  else if (row.check_status === "dead") out.vod_remarks = (out.vod_remarks ? out.vod_remarks + " · " : "") + "可能失效";
  if (detail) {
    out.vod_actor = row.actor || "";
    out.vod_director = row.director || "";
    out.vod_content = row.content || "";
    out.vod_play_from = row.play_from || "";
    out.vod_play_url = row.play_url || "";
    out.vod_down_from = row.down_from || "";
    out.vod_down_url = row.down_url || "";
  }
  return out;
}
// 性能：列表/合并只查窄列，绝不 SELECT * 拉 raw_json/content/play_url 大字段（2026-12-18 线上 D1 过载 500 根因）
const CMS_MAX_LIMIT = 30;
const ITEM_LIST_COLS = "id,source_id,source_vod_id,title,sub_title,type_id,type_name,category,year,area,lang,pic,remarks,actor,director,source_time,play_from,(play_url<>'') AS has_play,check_status,check_fails,checked_at";
const ITEM_DETAIL_COLS = "id,source_id,source_vod_id,title,sub_title,type_id,type_name,category,year,area,lang,pic,remarks,content,actor,director,play_from,play_url,down_from,down_url,source_time,check_status,check_fails,checked_at,check_ms";
const WEB_COLS = "id,source_id,canonical_url,title,description,image_url,site_name,media_type,year,director,actors,duration,rating,collected_at,updated_at,matched_source_id,matched_vod_id,matched_at,play_from,play_url,play_fetched_at";
// ---------- 网页资料合并进 App 输出 ----------
// 匹配：规范化片名（去空格/标点）相等 + 季数兼容（一方没写季数可配，第一季≠第二季）+ 年份兼容（都有则须相等）。
// 匹配上：网页资料补全/升级海报、简介、演员导演、评分，不冲播放地址；未匹配：以 web:<id> 进搜索/首页，详情现搜补播放。
function extractYear(v) {
  const m = str(v).match(/(19|20)\d{2}/);
  return m ? m[0] : "";
}
// 网盘帖标题清洗（2026-12-20：三盘帖标题对不上片名、合并不到详情）：
// 去方括号内容、画质/字幕/更新进度等后缀词、斜杠后的别名，只留片名+季数
function cleanPanTitle(title) {
  let t = str(title).normalize("NFKC");
  t = t.replace(/\[[^\]]*\]/g, " ").replace(/【[^】]*】/g, " ");
  t = t.split(/\s*\/\s*/)[0];
  t = t.replace(/[(（]\s*(?:19|20)\d{2}\s*[）)]/g, " ");
  t = t.replace(/(4K|8K|1080p|2160p|720p|60\s*(?:FPS|帧)|高码率?|高码|码率|帧率|蓝光|原盘|REMUX|HDR\s*Vivid|DV&HDR|HDR|杜比[^\s]*|内封[^\s]*|中英双字幕?|中字|臻彩\s*MAX|年番\d*|更新至?\s*\d+\s*集|更新\d+\s*集|全\d+\s*集|完结|国漫)/gi, " ");
  t = t.replace(/(^|\s)率(?=\s|$)/g, " ");
  t = t.replace(/\bS\d{1,2}E\d{1,3}(?:-\d{1,3})?\b/gi, " ").replace(/\|/g, " ");
  t = t.replace(/\s+(?:电影|电视剧|高清|超清|蓝光版)$/g, "");
  return t.replace(/\s+/g, " ").trim();
}
function panTitleKey(title) {
  const p = titleParts(cleanPanTitle(title));
  return p.base ? p.base + "|" + p.season : "";
}
function titleParts(title) {
  let t = cleanPanTitle(title);
  let season = 0;
  const cn = { "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9, "十": 10 };
  const sm = t.match(/第\s*([0-9]+|[一二三四五六七八九十]+)\s*[季部]/) || t.match(/season\s*(\d+)/i);
  if (sm) season = /^[0-9]+$/.test(sm[1]) ? parseInt(sm[1], 10) : (cn[sm[1]] || 0);
  t = t.replace(/第\s*([0-9]+|[一二三四五六七八九十]+)\s*[季部]/g, " ").replace(/season\s*\d+/gi, " ");
  t = t.replace(/[（(]\s*(?:19|20)\d{2}\s*[）)]/g, " ");
  let base = t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  base = base.replace(/(全集|完整版|完结版|高清版|未删减版)$/, "");
  return { base, season };
}
function titlesMatch(a, b) {
  const pa = titleParts(a), pb = titleParts(b);
  return !!pa.base && pa.base === pb.base && (!pa.season || !pb.season || pa.season === pb.season);
}
function yearsCompatible(a, b) {
  const ya = extractYear(a), yb = extractYear(b);
  return !ya || !yb || ya === yb;
}
function coreTitle(title) {
  const t = str(title).normalize("NFKC")
    .replace(/第\s*([0-9]+|[一二三四五六七八九十]+)\s*[季部]/g, " ")
    .replace(/season\s*\d+/gi, " ")
    .replace(/[（(]\s*(?:19|20)\d{2}\s*[）)]/g, " ")
    .replace(/\s+/g, " ").trim();
  return t || str(title).trim();
}
// D1 省读：匹配改 title 索引点查（IN 变体），禁 LIKE '%..%' 全表扫（2026-12-19 cf3 读额度 75% 警告）
function titleVariants(title) {
  const t = str(title).trim();
  const noSuffix = t.split(/\s+-\s+/)[0].trim();
  return [...new Set([t, noSuffix, coreTitle(t), coreTitle(noSuffix), cleanPanTitle(t), coreTitle(cleanPanTitle(t))].filter((x) => x && x.length >= 2))];
}
function imageScore(u) {
  const s = str(u);
  if (!s) return -1;
  let score = 0;
  const dim = s.match(/(\d{2,4})[x×](\d{2,4})/i);
  if (dim) score += Math.max(parseInt(dim[1], 10), parseInt(dim[2], 10));
  const wp = s.match(/[?&](?:w|width)=(\d{2,4})/i);
  if (wp) score += parseInt(wp[1], 10);
  if (/original|large|big/i.test(s)) score += 600;
  if (/270|small|thumb|mini/i.test(s)) score -= 200;
  return score;
}
// 量子线路整体失效（2026-12-18 抽样 12 条跨 9 个 CDN 域名 11 条 404）：
// liangzi/lzm3u8 线未被检测探活通过前，输出层整体屏蔽（详情不输出、搜索/列表排最后、首页不出）；
// 采集入库保留，检测 Cron 继续探，探活通过（7 天内 checked_at 且无失败）自动放出。
const SUSPECT_LINE_RE = /^(liangzi|lzm3u8)$/i;
function isSuspectLine(from) { return SUSPECT_LINE_RE.test(str(from).trim()); }
function playVerified(r) {
  if (!r || !r.checked_at || Number(r.check_fails) > 0 || r.check_status === "dead") return false;
  const t = Date.parse(str(r.checked_at).replace(" ", "T") + "Z");
  return Number.isFinite(t) && Date.now() - t < 7 * 24 * 3600 * 1000;
}
function rowLineNames(r) { return str(r && r.play_from).split("$$$").map((x) => x.trim()).filter(Boolean); }
function hasUsableLine(r) {
  if (!r || !(r.has_play || r.play_url)) return false;
  const names = rowLineNames(r);
  if (!names.length) return true;
  return names.some((n) => !isSuspectLine(n)) || playVerified(r);
}
// SQL 版「只有量子死线」判定（play_from 恰为量子两线且未探活通过）
const UNUSABLE_SQL = "(play_from IN ('liangzi$$$lzm3u8','lzm3u8','liangzi') AND NOT (checked_at IS NOT NULL AND COALESCE(check_fails,0)=0 AND COALESCE(check_status,'')<>'dead' AND checked_at > datetime('now','-7 days')))";
const RANK_ORDER_SQL = "(COALESCE(check_status,'')='dead' OR " + UNUSABLE_SQL + ") ASC, (COALESCE(check_fails,0)>0) ASC, (play_url='') ASC, (check_ms IS NULL) ASC, check_ms ASC";
// 年份数值化：year 是文本（可能带后缀/为空），只认 19xx/20xx 开头，其余记 0 排最后。
// 表达式须与迁移 0014 的部分索引逐字一致，首页排序才走索引不扫全表（D1 省读）。
const YEAR_SQL = "(CASE WHEN substr(trim(year),1,2) IN ('19','20') AND substr(trim(year),3,2) GLOB '[0-9][0-9]' THEN CAST(substr(trim(year),1,4) AS INTEGER) ELSE 0 END)";
// 年份筛选选项（壳认的 filters 格式：class[].filters + 顶层 filters[type_id]，选中后 type1 壳以 f={"year":"2025"} 回传）
function yearFilter() {
  const maxY = currentYear();
  const value = [{ n: "全部", v: "" }];
  for (let y = maxY; y >= 2010; y--) value.push({ n: String(y), v: String(y) });
  return { key: "year", name: "年份", init: "", value };
}
function classFilters(cls) {
  const out = {};
  for (const c of cls || []) if (!yearFromClassId(c.type_id)) out[String(c.type_id)] = [yearFilter()];
  return out;
}
// 年份也作为分类项输出（2026-12-22 Lin 截图：播放器不渲染 filters，分类行里没有年份）。
// type_id = 10000 + 年份（如 12026），与 10 大类数字 id（1~10）不冲突；壳点年份分类以 t=12026 回传。
const YEAR_CLASS_BASE = 10000;
function yearFromClassId(t) {
  const n = parseInt(t, 10);
  if (!/^\d+$/.test(String(t).trim()) || n < YEAR_CLASS_BASE + 1900 || n > YEAR_CLASS_BASE + 2099) return 0;
  return n - YEAR_CLASS_BASE;
}
// 年份参数三路：year=2025 直填 / f={"year":"2025"}（OK影视 type1 筛选回传）/ extend 同款 JSON
function yearParam(sp) {
  const direct = extractYear(sp.get("year") || "");
  if (direct) return direct;
  for (const k of ["f", "extend"]) {
    const raw = (sp.get(k) || "").trim();
    if (!raw || raw[0] !== "{") continue;
    try { const y = extractYear(JSON.parse(raw).year || ""); if (y) return y; } catch {}
  }
  return "";
}
// 能播优先：dead/量子死线最后、嫌疑(check_fails>0)次之、无播放地址再后
function playRank(r) {
  if (!r) return 9;
  if (r.check_status === "dead") return 3;
  if ((r.has_play || r.play_url) && !hasUsableLine(r)) return 3;
  if (Number(r.check_fails) > 0) return 2;
  if (!(r.has_play || r.play_url)) return 1;
  return 0;
}
function sortPlayableFirst(rows) {
  return rows.sort((a, b) => playRank(a) - playRank(b));
}
// 搜索同片多源只出一条（能播的已排前，保留第一条；年份不同不合并）
// 春晚别名：搜「春晚/2025春晚」要能出「2025年中央广播电视总台春节联欢晚会」
function searchAliasTerms(wd) {
  const terms = [wd];
  if (wd && wd.includes("春晚") && !wd.includes("春节联欢晚会")) {
    terms.push(wd.replace(/春晚/g, "春节联欢晚会"));
    const m = wd.match(/^(19|20)(\d{2})年?春晚$/);
    if (m) terms.push("春节联欢晚会"); // 年份靠 year 列再过滤，见 buildWhere
  }
  return [...new Set(terms.filter(Boolean))];
}
function isChunwanWd(wd) { return !!wd && (wd.includes("春晚") || wd.includes("春节联欢晚会")); }
// 搜索排序：同名正剧第一、能播的在前、未匹配网页卡和死线条目靠后（网页自动采集会带进一堆同词卡）
function sortSearchVods(list, wd) {
  const rank = (v) => {
    const exact = titlesMatch(v.vod_name || "", wd) ? 0 : 1;
    let play = 0;
    if (Number(v.vod_id) >= WEB_ID_OFFSET) play = 2;
    else if (str(v.vod_remarks).includes("暂无可用线路") || str(v.vod_remarks).includes("可能失效")) play = 3;
    // 搜春晚时央视历年排最前（地方春晚靠后），能播的央视在死线前面
    const cctv = isChunwanWd(wd) && /中央(广播电视总台|电视台)春节联欢晚会/.test(v.vod_name || "") ? 0 : 1;
    return isChunwanWd(wd) ? cctv * 100 + exact * 10 + play : exact * 100 + play;
  };
  return (list || []).map((v, i) => [rank(v), i, v]).sort((a, b) => a[0] - b[0] || (isChunwanWd(wd) ? (parseInt(b[2].vod_year, 10) || 0) - (parseInt(a[2].vod_year, 10) || 0) : 0) || a[1] - b[1]).map((x) => x[2]);
}
function dedupeSearchVods(list) {
  const seen = new Map(), out = [];
  for (const v of list || []) {
    const p = titleParts(v.vod_name || "");
    const key = p.base ? p.base + "|" + p.season + "|" + extractYear(v.vod_year) : "id:" + v.vod_id;
    const kept = seen.get(key);
    if (kept) { if (!kept.vod_pic && v.vod_pic) kept.vod_pic = v.vod_pic; continue; } // 海报兜底：留下的没图就借同名那条的
    seen.set(key, v); out.push(v);
  }
  return out;
}
function mergeWebIntoRow(row, w) {
  const out = { ...row };
  if (w.image_url && imageScore(w.image_url) >= imageScore(out.pic)) out.pic = w.image_url;
  if (w.description && str(w.description).length > str(out.content).length) out.content = w.description;
  if (w.actors && str(w.actors).length > str(out.actor).length) out.actor = w.actors;
  if (w.director && str(w.director).length > str(out.director).length) out.director = w.director;
  if (!sanitizeYear(out.year, out.source_time) && sanitizeYear(w.year)) out.year = sanitizeYear(w.year);
  const rating = str(w.rating).trim();
  if (rating && !str(out.remarks).includes("评分")) {
    out.remarks = out.remarks ? out.remarks + " · 评分" + rating : "评分" + rating;
  }
  return out;
}
function toWebVod(w, detail) {
  const rating = str(w.rating).trim();
  const out = {
    vod_id: String(WEB_ID_OFFSET + Number(w.id)),
    vod_name: w.title || "",
    vod_sub: "",
    type_id: categoryId(isChaojuWebItem(w) ? "潮剧" : categoryOf(w.media_type || "", w.title)),
    type_name: isChaojuWebItem(w) ? "潮剧" : (w.media_type || "网页资料"),
    vod_pic: normalizePic(w.image_url),
    vod_remarks: rating ? "评分" + rating : "",
    vod_year: sanitizeYear(w.year),
    vod_area: "",
    vod_lang: "",
    vod_time: w.collected_at || w.updated_at || "",
  };
  if (detail) {
    out.vod_actor = w.actors || "";
    out.vod_director = w.director || "";
    out.vod_content = w.description || "";
    out.vod_play_from = "";
    out.vod_play_url = "";
    out.vod_down_from = "";
    out.vod_down_url = "";
    out.vod_remarks = (out.vod_remarks ? out.vod_remarks + " · " : "") + "暂无播放源";
  }
  return out;
}
// 2026-12-24 Lin Windows 搜索 500 根因：播放器聚合搜把整条长标题当 wd（如「爆米花潮剧《龙井渡头》-广东粤东潮剧院」），
// 进 LIKE '%wd%' 触发 D1 SQLITE_ERROR "LIKE or GLOB pattern too complex"。用户词一律改 instr 子串匹配
// （lower 只折 ASCII、与 LIKE 的 ASCII 不敏感等价；%/_ 也自动变字面量），固定短词 LIKE 不动。
function containsSql(col) { return "instr(lower(COALESCE(" + col + ",'')), lower(?)) > 0"; }
const WEB_ADULT_SQL = "title NOT LIKE '%成人%' AND title NOT LIKE '%伦理%' AND title NOT LIKE '%三级%' AND title NOT LIKE '%色情%' AND title NOT LIKE '%情色%' AND description NOT LIKE '%成人%' AND description NOT LIKE '%伦理%' AND description NOT LIKE '%三级%' AND description NOT LIKE '%色情%' AND description NOT LIKE '%情色%' AND site_name NOT LIKE '%成人%' AND site_name NOT LIKE '%伦理%' AND site_name NOT LIKE '%三级%' AND site_name NOT LIKE '%色情%' AND site_name NOT LIKE '%情色%'";
async function queryWebCandidates(env, wd, limit) {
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
async function persistWebMatch(env, w, item) {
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
async function findMatchedItem(env, w, cache) {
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
async function batchMatchWebItems(env, cands) {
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
async function queryWebForRows(env, rows) {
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
function enrichRowWithWeb(row, webCandidates) {
  const hits = (webCandidates || []).filter((w) => titlesMatch(row.title, w.title) && yearsCompatible(row.year, w.year));
  if (!hits.length) return row;
  hits.sort((a, b) => imageScore(b.image_url) - imageScore(a.image_url));
  return mergeWebIntoRow(row, hits[0]);
}
// 潮剧分类页带平台网页卡：只出有播放线、未匹配到 items 的卡（匹配上的由 items 卡出、详情合并平台线，不重复）；
// 同名多平台去重留最新。查询带 LIKE 扫 web_items（表小）且结果随列表缓存，D1 读克制。
// 2026-12-27 Lin: 潮剧给老人看不会搜索，目录得能点全：同剧分场挨在一起按场次排，
function chaojuGroup(title) {
  const t = str(title);
  const classic = CHAOJU_CLASSICS.find((c) => t.includes(c));
  if (classic) return classic;
  const m = t.match(/《([^》]{2,20})》/);
  if (m) return m[1];
  if (/演唱会|演唱汇/.test(t)) return "潮剧演唱会";
  return t.replace(/^(广东|广东省)?(百花)?潮剧(院|团)?(一团|二团)?(演出)?/, "").slice(0, 12) || t;
}
function chaojuPart(title) {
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
function sortChaojuVods(vods) {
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
async function queryChaojuWebCards(env, limit) {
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
// D1 降读（2026-12-28 Lin 批准加索引少扫表，昨日读 140% 干满）：
// 搜索走二字组倒排索引 item_grams（迁移 0016，标题+副标题），先按首个二字组拿候选再 instr 核对，
// 不再 instr 全表扫 items。存量回填完成（settings.item_grams_ready=1）前自动退回旧扫表路径。
let gramsReadyCache = { at: 0, ready: false };
async function gramsReady(env) {
  if (Date.now() - gramsReadyCache.at < 600000) return gramsReadyCache.ready;
  let ready = false;
  try {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key='item_grams_ready'").first();
    ready = !!(row && row.value === "1");
  } catch {}
  gramsReadyCache = { at: Date.now(), ready };
  return ready;
}
function firstGram(term) {
  const t = String(term || "").toLowerCase();
  for (let i = 0; i + 1 < t.length; i++) {
    if (t[i] !== " " && t[i + 1] !== " ") return t.slice(i, i + 2);
  }
  return "";
}
async function backfillItemGrams(env, chunkItems) {
  try {
    const rows = await env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('item_grams_ready','item_grams_cursor')").all();
    const kv = {};
    for (const r of rows.results || []) kv[r.key] = r.value;
    if (kv.item_grams_ready === "1") return;
    const cursor = parseInt(kv.item_grams_cursor || "0", 10) || 0;
    const ids = await env.DB.prepare("SELECT id FROM items WHERE id > ? ORDER BY id LIMIT ?").bind(cursor, chunkItems).all();
    const list = ids.results || [];
    if (!list.length) {
      await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('item_grams_ready','1',datetime('now')) ON CONFLICT(key) DO UPDATE SET value='1', updated_at=datetime('now')").run();
      gramsReadyCache = { at: 0, ready: false };
      return;
    }
    const maxId = list[list.length - 1].id;
    await env.DB.prepare(
      "INSERT OR IGNORE INTO item_grams(gram,item_id) " +
      "WITH RECURSIVE src(id,t) AS (SELECT id, lower(coalesce(title,'')||' '||coalesce(sub_title,'')) FROM items WHERE id>? AND id<=?), " +
      "s(id,t,i) AS (SELECT id,t,1 FROM src UNION ALL SELECT id,t,i+1 FROM s WHERE i<length(t)-1) " +
      "SELECT substr(t,i,2),id FROM s WHERE substr(t,i,1)<>' ' AND substr(t,i+1,1)<>' '"
    ).bind(cursor, maxId).run();
    await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('item_grams_cursor',?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')").bind(String(maxId)).run();
    if (list.length < chunkItems) {
      await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('item_grams_ready','1',datetime('now')) ON CONFLICT(key) DO UPDATE SET value='1', updated_at=datetime('now')").run();
      gramsReadyCache = { at: 0, ready: false };
    }
  } catch (e) { console.error("zxys-collect grams backfill failed", e && e.message ? e.message : e); }
}
// 分类/年份/首页计数预计算存 settings 一行（采集轮刷新），列表与分类不再每次 GROUP BY/COUNT 扫表
let listCountsCache = { at: 0, map: null };
let listCountsDirty = false;
// 计数刷新频率是既定省 D1 设计（采集轮 6 小时刷一次，Lin 定），不改频率。
// 只修口径：新入库/分类年份变化的增量先记 pending，下次读计数时叠加到预计算 map 上，
// total 立刻含新片，不触发 GROUP BY 扫表（2026-12-29 smoke t/year total 各少 1 的根因）
let pendingCountsDelta = null;
function countsDeltaAdd(catName, yearText, title, typeName, sign) {
  if (!pendingCountsDelta) pendingCountsDelta = { cat: {}, year: {}, catYear: {}, home: 0, chaoItems: 0 };
  const d = pendingCountsDelta, yRaw = extractYear(yearText) ? parseInt(extractYear(yearText), 10) : 0, y = yRaw > currentYear() ? 0 : yRaw;
  if (catName && catName !== HIDDEN_CATEGORY) { d.cat[catName] = (d.cat[catName] || 0) + sign; d.home += sign; }
  if (y > 0 && catName !== HIDDEN_CATEGORY) d.year[y] = (d.year[y] || 0) + sign;
  if (catName) d.catYear[catName + "|" + y] = (d.catYear[catName + "|" + y] || 0) + sign;
  if (catName === "潮剧" || /潮剧|潮汕戏/.test(str(typeName) + str(title))) d.chaoItems += sign;
}
function applyPendingCountsDelta(map) {
  if (!map || !pendingCountsDelta) return map;
  const d = pendingCountsDelta; pendingCountsDelta = null;
  for (const k in d.cat) map.cat[k] = Math.max(0, (map.cat[k] || 0) + d.cat[k]);
  for (const k in d.year) map.year[k] = Math.max(0, (map.year[k] || 0) + d.year[k]);
  for (const k in d.catYear) map.catYear[k] = Math.max(0, (map.catYear[k] || 0) + d.catYear[k]);
  map.home = Math.max(0, (map.home || 0) + d.home);
  map.chaoItems = Math.max(0, (map.chaoItems || 0) + d.chaoItems);
  return map;
}
// 删源等无法增量算的才标脏，下次读时全量刷一次（低频管理操作）；普通入库走增量不标脏
function invalidateListCaches(full) {
  if (full) listCountsDirty = true;
  try { countCache.clear(); } catch {}
  try { mergedListCache.clear(); } catch {}
  try { classesCache = { at: 0, cls: null }; } catch {}
}
async function refreshListCounts(env) {
  const playable = "play_url <> '' AND COALESCE(check_status,'') <> 'dead' AND COALESCE(check_fails,0)=0 AND NOT " + UNUSABLE_SQL;
  const res = await env.DB.prepare(
    "SELECT category, " + YEAR_SQL + " AS y, COUNT(*) AS c FROM items WHERE " + playable + " GROUP BY category, y"
  ).all();
  const cat = {}, year = {}, catYear = {};
  let home = 0;
  for (const r of res.results || []) {
    const cname = r.category || "", y = Number(r.y) || 0, c = Number(r.c) || 0;
    if (cname && cname !== HIDDEN_CATEGORY) { cat[cname] = (cat[cname] || 0) + c; home += c; }
    if (y > 0 && cname !== HIDDEN_CATEGORY) year[y] = (year[y] || 0) + c;
    if (cname) catYear[cname + "|" + y] = c;
  }
  let chaoItems = 0, chaoCards = 0;
  try {
    const chao = await env.DB.prepare(
      "SELECT COUNT(*) AS c FROM items WHERE " + playable +
      " AND (category = '潮剧' OR type_name LIKE '%潮剧%' OR title LIKE '%潮剧%' OR type_name LIKE '%潮汕戏%' OR title LIKE '%潮汕戏%')"
    ).first();
    chaoItems = chao && chao.c ? chao.c : 0;
  } catch {}
  try { chaoCards = (await queryChaojuWebCards(env, 300)).length; } catch {}
  const map = { at: Date.now(), cat, year, catYear, home, chaoItems, chaoCards };
  await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('list_counts_v1',?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')")
    .bind(JSON.stringify(map)).run();
  listCountsCache = { at: Date.now(), map };
  listCountsDirty = false;
  pendingCountsDelta = null; // 全量重算已含增量
  return map;
}
async function listCounts(env) {
  if (listCountsCache.map && Date.now() - listCountsCache.at < 600000 && !listCountsDirty) return applyPendingCountsDelta(listCountsCache.map);
  try {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key='list_counts_v1'").first();
    const map = row && row.value ? JSON.parse(row.value) : null;
    if (map && Date.now() - (map.at || 0) < 43200000 && !listCountsDirty) {
      const hadDelta = !!pendingCountsDelta;
      applyPendingCountsDelta(map);
      listCountsCache = { at: Date.now(), map };
      if (hadDelta) { // 增量落盘一行，下次冷 isolate 读到的 total 也含新片（不改 6 小时全量刷新频率）
        try { await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('list_counts_v1',?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')").bind(JSON.stringify(map)).run(); } catch {}
      }
      return map;
    }
    return await refreshListCounts(env);
  } catch { return listCountsCache.map ? applyPendingCountsDelta(listCountsCache.map) : null; }
}
function buildWhere(sp, excludeIds, playableOnly, useGrams) {
  const conds = [], binds = []; // 成人硬排除在入库侧，输出侧 JS 过滤；SQL 里 10 条 NOT LIKE 会逼全表扫、烧 D1 读额度
  const wd = (sp.get("wd") || sp.get("q") || sp.get("keyword") || "").trim();
  if (wd) {
    const terms = searchAliasTerms(wd);
    const ym = wd.match(/^(19|20)(\d{2})年?春晚$/);
    if (ym) {
      conds.push("((" + containsSql("title") + " OR " + containsSql("sub_title") + " OR " + containsSql("actor") + " OR " + containsSql("director") + ") OR (title LIKE '%春节联欢晚会%' AND " + YEAR_SQL + " = ?))");
      binds.push(wd, wd, wd, wd, parseInt(ym[1] + ym[2], 10));
    } else if (useGrams && terms.every((t) => firstGram(t))) {
      // 二字组候选 + instr 核对标题/副标题（演员/导演不再进搜索条件，换取不扫全表）
      conds.push("(" + terms.map(() => "(id IN (SELECT item_id FROM item_grams WHERE gram=?) AND (" + containsSql("title") + " OR " + containsSql("sub_title") + "))").join(" OR ") + ")");
      for (const t of terms) binds.push(firstGram(t), t, t);
    } else {
      conds.push("(" + terms.map(() => "(" + containsSql("title") + " OR " + containsSql("sub_title") + " OR " + containsSql("actor") + " OR " + containsSql("director") + ")").join(" OR ") + ")");
      for (const t of terms) binds.push(t, t, t, t);
    }
  }
  const t = (sp.get("t") || sp.get("type") || "").trim();
  // 年份是附加筛选、不是绑全站（2026-12-24 Lin 报）：分类与年份可叠加——
  // t=分类 + year=/f={"year":..}，或 t=年份分类(12025) + cat=分类id/中文，两路都认。
  const catParam = (sp.get("cat") || sp.get("category") || "").trim();
  const pushCategory = (name) => {
    if (name === HIDDEN_CATEGORY) { conds.push("1 = 0"); return; } // 纪录片已去掉，旧 id/中文都查不到
    if (name === "潮剧") { // 存量行 category 还是旧映射，按 type_name/标题一并认
      conds.push("(category = '潮剧' OR type_name LIKE '%潮剧%' OR title LIKE '%潮剧%' OR type_name LIKE '%潮汕戏%' OR title LIKE '%潮汕戏%')");
      return;
    }
    conds.push("category = ?"); binds.push(name);
  };
  if (t) {
    const classYear = yearFromClassId(t) || (/^(19|20)\d{2}年?$/.test(t) ? parseInt(t, 10) : 0);
    if (classYear) { if (classYear > currentYear()) conds.push("1 = 0"); else { conds.push(YEAR_SQL + " = ?"); binds.push(classYear); } }
    else if (CATEGORY_ORDER.includes(t) || t === HIDDEN_CATEGORY) pushCategory(t);
    else if (categoryById(t) && /^\d+$/.test(t)) pushCategory(categoryById(t));
    else { conds.push("(type_id = ? OR type_name = ?)"); binds.push(t, t); }
  }
  if (catParam) {
    if (CATEGORY_ORDER.includes(catParam) || catParam === HIDDEN_CATEGORY) pushCategory(catParam);
    else if (categoryById(catParam) && /^\d+$/.test(catParam)) pushCategory(categoryById(catParam));
  }
  const year = yearParam(sp);
  if (year) { if (parseInt(year, 10) > currentYear()) conds.push("1 = 0"); else { conds.push(YEAR_SQL + " = ?"); binds.push(parseInt(year, 10)); } }
  const area = (sp.get("area") || "").trim();
  if (area) { conds.push("area = ?"); binds.push(area); }
  const lang = (sp.get("lang") || "").trim();
  if (lang) { conds.push("lang = ?"); binds.push(lang); }
  const sid = clampInt(sp.get("source_id") || sp.get("source"), 0, 0, 2147483647);
  if (sid > 0) { conds.push("source_id = ?"); binds.push(sid); }
  // 首页/浏览只出能播的：有播放地址、未标 dead、也无失效嫌疑（搜索保留全部，dead 排最后并标注）
  if (playableOnly) conds.push("play_url <> '' AND COALESCE(check_status,'') <> 'dead' AND COALESCE(check_fails,0) = 0 AND NOT " + UNUSABLE_SQL);
  if (excludeIds && excludeIds.length) {
    conds.push("id NOT IN (" + excludeIds.map(() => "?").join(",") + ")");
    binds.push(...excludeIds);
  }
  return { where: conds.length ? " WHERE " + conds.join(" AND ") : "", binds };
}
const countCache = new Map();
async function queryList(env, sp, opts = {}) {
  requireDb(env);
  const limit = clampInt(sp.get("limit"), 20, 1, CMS_MAX_LIMIT);
  const page = clampInt(sp.get("pg") || sp.get("page"), 1, 1, 100000);
  const wdEarly = (sp.get("wd") || sp.get("q") || sp.get("keyword") || "").trim();
  const { where, binds } = buildWhere(sp, opts.excludeIds, opts.playableOnly, wdEarly ? await gramsReady(env) : false);
  const qLimit = opts.limit !== undefined ? opts.limit : limit;
  const qOffset = opts.offset !== undefined ? opts.offset : (page - 1) * limit;
  const wdQ = (sp.get("wd") || sp.get("q") || sp.get("keyword") || "").trim();
  const rowsRes = await env.DB.prepare(
    "SELECT " + ITEM_LIST_COLS + " FROM items" + where +
    " ORDER BY " + (wdQ ? "(title = ?) DESC, (instr(lower(title), lower(?)) = 1) DESC, " + (isChunwanWd(wdQ) ? "(title LIKE '%中央%春节联欢晚会%') DESC, " + YEAR_SQL + " DESC, " : "") + RANK_ORDER_SQL + ", " : (opts.yearOrder ? YEAR_SQL + " DESC, " : (opts.playableOnly ? "" : RANK_ORDER_SQL + ", "))) + "updated_at DESC, id DESC LIMIT ? OFFSET ?"
  ).bind(...binds, ...(wdQ ? [wdQ, wdQ] : []), qLimit, qOffset).all();
  const rows = (rowsRes.results || []).filter((r) => !isAdultItem(r) && !isHiddenCategoryRow(r));
  let total;
  const countKey = where + "|" + binds.join(",");
  const cachedCount = countCache.get(countKey);
  try {
    if (wdQ) {
      // 搜索不做 COUNT（原来与搜索各扫一遍全表）：total 近似，分页够用
      total = qOffset + rows.length + (rows.length >= qLimit && qLimit > 0 ? limit : 0);
    } else if (opts.playableOnly && !opts.excludeIds && !(sp.get("area") || sp.get("lang") || sp.get("source_id") || sp.get("source"))) {
      const map = await listCounts(env);
      const tP = (sp.get("t") || sp.get("type") || "").trim();
      const catP = (sp.get("cat") || sp.get("category") || "").trim();
      let catName = "", yearN = yearParam(sp) ? parseInt(yearParam(sp), 10) : 0;
      const classYear = tP ? (yearFromClassId(tP) || (/^(19|20)\d{2}年?$/.test(tP) ? parseInt(tP, 10) : 0)) : 0;
      if (classYear) yearN = classYear;
      else if (tP && CATEGORY_ORDER.includes(tP)) catName = tP;
      else if (tP && categoryById(tP) && /^\d+$/.test(tP)) catName = categoryById(tP);
      if (catP && CATEGORY_ORDER.includes(catP)) catName = catP;
      else if (catP && categoryById(catP) && /^\d+$/.test(catP)) catName = categoryById(catP);
      if (yearN > currentYear()) total = 0;
      else if (map && catName === "潮剧" && !yearN) total = (map.chaoItems || 0) + (map.chaoCards || 0);
      else if (map && catName && yearN) total = map.catYear[catName + "|" + yearN] || 0;
      else if (map && catName) total = map.cat[catName] || 0;
      else if (map && yearN) total = map.year[yearN] || 0;
      else if (map && !tP && !catP) total = map.home || 0;
      else if (cachedCount && Date.now() - cachedCount.at < 21600000) total = cachedCount.total;
      else {
        const totalRow = await env.DB.prepare("SELECT COUNT(*) AS c FROM items" + where).bind(...binds).first();
        total = totalRow && totalRow.c ? totalRow.c : 0;
        if (countCache.size > 50) countCache.clear();
        countCache.set(countKey, { at: Date.now(), total });
      }
    } else if (qOffset === 0 && opts.limit === undefined && rows.length < qLimit) {
      total = rows.length; // 第一页没装满，不用 COUNT 全表扫
    } else if (cachedCount && Date.now() - cachedCount.at < 21600000) {
      total = cachedCount.total;
    } else {
      const totalRow = await env.DB.prepare("SELECT COUNT(*) AS c FROM items" + where).bind(...binds).first();
      total = totalRow && totalRow.c ? totalRow.c : 0;
      if (countCache.size > 50) countCache.clear();
      countCache.set(countKey, { at: Date.now(), total });
    }
  } catch {
    // D1 过载降级：total 近似（本页之前 + 本页 + 是否可能还有下一页），列表照常返回不 500
    total = qOffset + rows.length + (rows.length >= qLimit && qLimit > 0 ? limit : 0);
  }
  const pagecount = limit ? Math.ceil(total / limit) : 0;
  return { page, pagecount, limit, total, rows };
}
// 合并列表：第 1 页前面带最新/命中的网页资料（匹配上的出补全后的条目卡，未匹配出 web:<id> 卡），
// 同片去重（网页卡之间按片名去重、匹配条目从 items 列表里排除）；分页 offset 按前面占的格子顺延，不丢条目。
// 带分类/地区/语言/源筛选时不插网页卡（网页资料没这些字段），只做海报等补全。
const mergedListCache = new Map();
async function queryMergedList(env, sp) {
  // D1 省读：同一列表 45 秒内直接回 isolate 缓存（App 首页反复打开不重复扫库）
  const cacheKey = [...sp.entries()].filter(([k]) => k !== "tk" && k !== "token").sort().map(([k, v]) => k + "=" + v).join("&");
  const hitCache = mergedListCache.get(cacheKey);
  if (hitCache && Date.now() - hitCache.at < 3600000) return hitCache.value;
  const value = await queryMergedListFresh(env, sp);
  // 搜不到/少结果不进 1 小时缓存：后台补采完下次搜立刻能看到（2026-12-31 Lin 选加自动补采）
  const wdMiss = (sp.get("wd") || sp.get("q") || sp.get("keyword") || "").trim();
  if (wdMiss && ((value.total || 0) < 3 || !(value.list || []).some((v) => titlesMatch(v.vod_name || "", wdMiss)))) return value;
  if (mergedListCache.size > 60) mergedListCache.clear();
  mergedListCache.set(cacheKey, { at: Date.now(), value });
  return value;
}
async function queryMergedListFresh(env, sp) {
  const limit = clampInt(sp.get("limit"), 20, 1, CMS_MAX_LIMIT);
  const page = clampInt(sp.get("pg") || sp.get("page"), 1, 1, 100000);
  const wd = (sp.get("wd") || sp.get("q") || sp.get("keyword") || "").trim();
  const hasFilter = !!((sp.get("t") || sp.get("type") || "").trim() || (sp.get("area") || "").trim() || (sp.get("lang") || "").trim() || clampInt(sp.get("source_id") || sp.get("source"), 0, 0, 2147483647) > 0);
  const yearFilter = yearParam(sp);
  try {
    // 首页（无搜索无分类筛选，可带年份筛选）：严格按年份倒序分页，年份缺失排最后，
    // 同年能播优先+更新时间；网页资料只做海报等补全，不再插队打乱年份顺序。
    // 分类页（hasFilter）与搜索（wd）保持原排序，不被年份打乱。
    if (!wd && !hasFilter) {
      // 多拉 20 条再同名去重截回一页，首页不再同名重复占格（total 为库内符合条数、含同名多源）
      const q = await queryList(env, sp, { playableOnly: true, yearOrder: true, limit: limit + 20, offset: (page - 1) * limit });
      const cands = await queryWebForRows(env, q.rows);
      const vods = dedupeSearchVods(q.rows.map((r) => toVod(enrichRowWithWeb(r, cands), false))).slice(0, limit);
      return { page, pagecount: q.pagecount, limit, total: q.total, list: vods };
    }
    if (hasFilter) {
      // 潮剧分类：items 之外带上平台网页卡（爱奇艺/优酷等采进来的，点开走 789 解析线）
      const tParam = (sp.get("t") || sp.get("type") || sp.get("cat") || sp.get("category") || "").trim();
      const isChaojuCat = !wd && (tParam === "潮剧" || tParam === String(CATEGORY_IDS["潮剧"]));
      let cards = isChaojuCat ? await queryChaojuWebCards(env, 600) : [];
      if (cards.length && yearFilter) cards = cards.filter((w) => sanitizeYear(w.year) === yearFilter);
      const q = await queryList(env, sp, {
        playableOnly: !wd,
        ...(isChaojuCat ? { limit: 600, offset: 0 } : {}),
      });
      const cands = await queryWebForRows(env, q.rows);
      const vods = q.rows.map((r) => toVod(enrichRowWithWeb(r, cands), false));
      if (isChaojuCat) {
        // 目录合并翻页（2026-12-27 修：旧逻辑网页卡只出第一页、第2页起为空，57条只露出20条）
        const itemKeys = new Set(vods.map((v) => { const p = titleParts(v.vod_name); return (p.base || v.vod_name) + "|" + p.season; }));
        const cardVods = cards.filter((w) => { const p = titleParts(w.title); return !itemKeys.has((p.base || w.title) + "|" + p.season); })
          .map((w) => { const v = toWebVod(w, false); if (w.play_from && !v.vod_remarks) v.vod_remarks = w.play_from; return v; });
        const all = sortChaojuVods([...cardVods, ...vods]);
        const total2 = all.length;
        return { page, pagecount: limit ? Math.ceil(total2 / limit) : 0, limit, total: total2, list: all.slice((page - 1) * limit, page * limit) };
      }
      const total2 = q.total;
      return { page, pagecount: limit ? Math.ceil(total2 / limit) : q.pagecount, limit, total: total2, list: wd ? sortSearchVods(dedupeSearchVods(vods), wd) : dedupeSearchVods(vods) };
    }
    let cands = await queryWebCandidates(env, wd, limit + 10);
    if (yearFilter) cands = cands.filter((w) => sanitizeYear(w.year) === yearFilter);
    const chunwanYear = (wd.match(/^(19|20)(\d{2})年?春晚$/) || [])[0] ? wd.slice(0, 4) : "";
    if (chunwanYear) {
      cands = cands.filter((w) => extractYear(w.year) === chunwanYear || str(w.title).includes(chunwanYear) || /历年春晚合集/.test(str(w.title)));
      // 2018/1989/1987 上游无锚点条目：搜年份春晚也出历年合集卡（合集含1983-2023整场）
      if (!cands.some((w) => /历年春晚合集/.test(str(w.title)))) {
        try {
          const hj = await env.DB.prepare("SELECT " + WEB_COLS + " FROM web_items WHERE title LIKE '%历年春晚合集%' AND play_url <> '' ORDER BY updated_at DESC LIMIT 1").all();
          cands = [...(hj.results || []), ...cands];
        } catch {}
      }
    }
    const matchMap = await batchMatchWebItems(env, cands);
    const front = [], frontItemIds = [], seenWeb = new Set(), seenItem = new Set();
    for (const w of cands) {
      if (front.length >= limit) break;
      const p = titleParts(w.title);
      const key = p.base + "|" + p.season;
      if (!p.base || seenWeb.has(key)) continue;
      const matched = matchMap.get(w.id) || null;
      // 首页（无关键词）网页卡必须已匹配到能播条目；未匹配/暂无播放源只在搜索里出
      if (!wd && (!matched || !matched.has_play || matched.check_status === "dead")) { seenWeb.add(key); continue; }
      if (wd && matched && playRank(matched) >= 2) { seenWeb.add(key); continue; }
      // 搜春晚：网页卡只留央视历年+历年春晚合集（缺年靠合集网盘线补），地方春晚不插队占第一页
      if (isChunwanWd(wd) && !/历年春晚合集/.test(str(w.title)) && !/中央(广播电视总台|电视台)春节联欢晚会/.test(str(w.title)) && !(matched && /中央(广播电视总台|电视台)春节联欢晚会/.test(str(matched.title)))) { seenWeb.add(key); continue; }
      if (matched) {
        if (seenItem.has(matched.id)) { seenWeb.add(key); continue; }
        seenItem.add(matched.id);
        frontItemIds.push(matched.id);
        front.push(toVod(mergeWebIntoRow(matched, w), false));
      } else {
        front.push(toWebVod(w, false));
      }
      seenWeb.add(key);
    }
    const f = front.length;
    const q = await queryList(env, sp, {
      playableOnly: !wd,
      excludeIds: frontItemIds,
      limit: page === 1 ? Math.max(0, limit - f) : limit,
      offset: page === 1 ? 0 : (limit - f) + (page - 2) * limit,
    });
    const itemVods = q.rows.map((r) => toVod(enrichRowWithWeb(r, cands), false));
    const total = q.total + f;
    return {
      page, limit, total,
      pagecount: limit ? Math.ceil(total / limit) : 0,
      list: wd ? sortSearchVods(dedupeSearchVods(page === 1 ? [...front, ...itemVods] : itemVods), wd) : (page === 1 ? [...front, ...itemVods] : itemVods),
    };
  } catch (e) {
    // 合并补全失败（D1 过载等）降级为纯 items 列表；降级再失败回空列表，绝不整请求 500（2026-12-24 长标题 wd LIKE 500 教训）
    try {
      const q = await queryList(env, sp, { playableOnly: !wd, yearOrder: !wd && !hasFilter });
      return { page, pagecount: q.pagecount, limit, total: q.total, list: q.rows.map((r) => toVod(r, false)) };
    } catch (e2) {
      console.error("zxys-collect list fallback failed", (e2 && e2.message) || String(e2));
      return { page, pagecount: 0, limit, total: 0, list: [] };
    }
  }
}
let classesCache = { at: 0, cls: null };
async function queryClasses(env) {
  requireDb(env);
  if (classesCache.cls && Date.now() - classesCache.at < 21600000) return classesCache.cls;
  // D1 降读（2026-12-28）：计数读预计算 settings 一行，不再每次冷 isolate 三条 GROUP BY/COUNT 扫表
  const map = await listCounts(env);
  if (!map) return classesCache.cls || [];
  const counts = new Map(Object.entries(map.cat || {}));
  counts.delete(HIDDEN_CATEGORY);
  const chaoCount = map.chaoItems || 0;
  if (chaoCount > 0) {
    const already = counts.get("潮剧") || 0;
    counts.set("潮剧", chaoCount);
    if (counts.get("电视剧")) counts.set("电视剧", Math.max(0, counts.get("电视剧") - (chaoCount - already)));
  }
  if (map.chaoCards) counts.set("潮剧", (counts.get("潮剧") || 0) + map.chaoCards);
  const cls = CATEGORY_ORDER.filter((c) => counts.get(c) > 0 || c === "潮剧")
    .map((c) => ({ type_id: categoryId(c), type_name: c, type_pid: 0, type_count: counts.get(c) || 0, filters: [yearFilter()] }));
  const maxY = currentYear();
  for (let y = maxY; y >= maxY - 9; y--) {
    if ((map.year || {})[y] > 0) cls.push({ type_id: YEAR_CLASS_BASE + y, type_name: String(y), type_pid: 0, type_count: map.year[y], filters: [] });
  }
  classesCache = { at: Date.now(), cls };
  return cls;
}

// ---------- 服务端 m3u8 广告段过滤（2026-12-18 Lin 选服务端过滤）----------
// 实查如意/量子播放列表：正片段同域名同目录；广告 spliced 段以 EXT-X-DISCONTINUITY 分隔、
// 多为少数派域名/目录的短组，或 URL 带明确广告命名。规则保守：只删证据明确的组，
// 拿不准保留；拉取/解析失败 302 回原地址（fail-open，绝不播不了）。
// 只过列表文本、不代理分片；签名 URL 校验不查 D1（省读额度、防滥用）。
const M3U8_SIGN_TTL = 12 * 3600;
function b64urlEncode(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlDecode(s) {
  const b64 = String(s).replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (String(s).length % 4)) % 4);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
async function signedM3u8Url(env, origin, rawUrl) {
  const exp = Math.floor(Date.now() / 1000) + M3U8_SIGN_TTL;
  const u = b64urlEncode(rawUrl);
  const sig = (await hmacHex(env.ADMIN_TOKEN, "m3u8." + u + "." + exp)).slice(0, 32);
  return origin + "/m3u8/play.m3u8?u=" + u + "&exp=" + exp + "&sig=" + sig;
}
// ---------- 网盘解析（阿里/夸克分享线改走自建解析 zxys-pan，签名端点出流）----------
// 百度线暂保留原样。展开集数走 pan /api/list（Cache API 6 小时，不查 D1）；
// 展开失败（未扫码绑定等）退回单条签名播放地址，绑定后即可播。
const PAN_SHARE_RE = /^https:\/\/(?:www\.alipan\.com|www\.aliyundrive\.com|pan\.quark\.cn)\/s\//i;
async function signedPanPlayUrl(env, shareUrl, f, ft, mode) {
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const u = b64urlEncode(shareUrl);
  const sig = (await hmacHex(env.PAN_SIGN_KEY, `pan.play.${u}.${f || ""}.${ft || ""}.${exp}.${mode || ""}`)).slice(0, 32);
  return env.PAN_BASE_URL + (mode === "tc" ? "/play.m3u8" : "/play.mkv") + "?u=" + u + "&f=" + encodeURIComponent(f || "") + "&ft=" + encodeURIComponent(ft || "") + (mode ? "&m=" + mode : "") + "&exp=" + exp + "&sig=" + sig;
}
const panListMem = new Map();
async function panListFiles(env, shareUrl, opts) {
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
const BAIDU_SHARE_RE = /^https:\/\/pan\.baidu\.com\/s\//i;
const baiduMem = new Map();
// 百度分享死活：活=提取码页(errno 0)，死=链接不存在(errno -7)；查不到算未知，一律藏线不点开黑屏
async function baiduAlive(shareUrl, opts) {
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
function raceTimeout(promise, ms, fallback) {
  return Promise.race([promise, new Promise((r) => setTimeout(() => r(fallback), ms))]);
}
async function rewriteVodPlayUrls(env, origin, vod, ctx) {
  stripYoukuLines(vod);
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
const AD_URL_RE = /(^|[\/_.\-])(ads?|guanggao|advert|adserver|admedia)([\/_.\-]|$)/i;
function segHostDir(absUrl) {
  try {
    const u = new URL(absUrl);
    return u.hostname.toLowerCase() + "|" + u.pathname.split("/").slice(0, -1).join("/");
  } catch { return ""; }
}
// 清洗 media playlist；返回 {text, removed, kept}，解析不了返回 null（调用方 fail-open）
function cleanMediaPlaylist(text, baseUrl) {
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
async function fetchPlaylistText(env, rawUrl, timeoutMs) {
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

async function handleM3u8(env, req, url, ctx) {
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


function xmlEsc(v) { return str(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
function cdata(v) { return "<![CDATA[" + str(v).replace(/\]\]>/g, "]]]]><![CDATA[>") + "]]>"; }
// MacCMS provide XML（type 0 壳认这个）：at/xml 路径或 format=xml
function cmsXml(data) {
  const list = data.list || [];
  let out = '<?xml version="1.0" encoding="utf-8"?>\n<rss version="5.0"><list page="' + (data.page || 1) + '" pagecount="' + (data.pagecount || 1) + '" pagesize="' + (data.limit || list.length) + '" recordcount="' + (data.total ?? list.length) + '">';
  for (const v of list) {
    out += "<video><id>" + xmlEsc(v.vod_id) + "</id><tid>" + xmlEsc(v.type_id) + "</tid><name>" + cdata(v.vod_name) + "</name><type>" + cdata(v.type_name) + "</type>"
      + "<pic>" + cdata(v.vod_pic) + "</pic><lang>" + cdata(v.vod_lang) + "</lang><area>" + cdata(v.vod_area) + "</area><year>" + xmlEsc(v.vod_year) + "</year>"
      + "<state>" + cdata(v.vod_remarks) + "</state><note>" + cdata(v.vod_remarks) + "</note><actor>" + cdata(v.vod_actor) + "</actor><director>" + cdata(v.vod_director) + "</director>"
      + "<des>" + cdata(v.vod_content || v.vod_blurb) + "</des><last>" + xmlEsc(v.vod_time) + "</last>";
    const froms = str(v.vod_play_from).split("$$$"), urls = str(v.vod_play_url).split("$$$");
    if (v.vod_play_url) {
      out += "<dl>";
      urls.forEach((u, i) => { out += '<dd flag="' + xmlEsc(froms[i] || ("线路" + (i + 1))) + '">' + cdata(u) + "</dd>"; });
      out += "</dl>";
    }
    out += "</video>";
  }
  out += "</list>";
  if (data.class && data.class.length) {
    out += "<class>" + data.class.map((c) => '<ty id="' + xmlEsc(c.type_id) + '">' + xmlEsc(c.type_name) + "</ty>").join("") + "</class>";
  }
  return out + "</rss>";
}
function cmsRespond(url, data) {
  const wantXml = /\/at\/xml\/?$/.test(url.pathname) || (url.searchParams.get("format") || "").toLowerCase() === "xml";
  if (wantXml) return new Response(cmsXml(data), { status: 200, headers: { "Content-Type": "text/xml; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Access-Control-Allow-Origin": "*" } });
  return json(data);
}
async function handleCms(env, url, ctx) {
  const sp = url.searchParams;
  const ac = (sp.get("ac") || "videolist").toLowerCase();
  // 部分壳（猫影视等）详情走 ac=videolist&ids=，带 ids 一律按详情出播放地址
  if (ac === "detail" || sp.get("ids") || sp.get("id")) {
    const vods = await resolveDetail(env, sp.get("ids") || sp.get("id") || "", ctx, url.origin);
    for (const vod of vods) await rewriteVodPlayUrls(env, url.origin, vod, ctx);
    if (!vods.length) return cmsRespond(url, { code: 0, msg: "未找到", list: [] });
    const degraded = vods.some((v) => v._degraded);
    for (const vod of vods) delete vod._degraded;
    const res = cmsRespond(url, { code: 1, msg: "", page: 1, pagecount: 1, limit: vods.length, total: vods.length, list: vods });
    if (degraded) res.headers.set("X-Zxys-Degraded", "1");
    return res;
  }
  // 带 wd 搜索（第 1 页）：先并行问上游入库，再查本地——本地+上游自然合并去重，分页/total 语义不变。
  // 第 2 页起只查本地（上游结果已在第 1 页入库），避免重复打上游和排序漂移。无 wd 浏览只查本地。
  const wd = (sp.get("wd") || sp.get("q") || sp.get("keyword") || "").trim();
  const page = clampInt(sp.get("pg") || sp.get("page"), 1, 1, 100000);
  if (wd && page === 1) {
    try { await searchUpstream(env, wd); } catch {}
    // 网页资料自动采集走 waitUntil 后台跑，不拖慢本次搜索返回
    if (ctx && ctx.waitUntil) ctx.waitUntil(autoCollectWebOnSearch(env, ctx, wd).catch(() => {}));
  }
  if (ac === "list") {
    let cls = [];
    try { cls = await queryClasses(env); } catch { cls = classesCache.cls || []; }
    const q = await queryMergedList(env, sp);
    maybeBackfillMiss(env, ctx, wd, page, q);
    return cmsRespond(url, { code: 1, msg: "", page: q.page, pagecount: q.pagecount, limit: q.limit, total: q.total, class: cls, filters: classFilters(cls), list: q.list });
  }
  const q = await queryMergedList(env, sp);
  maybeBackfillMiss(env, ctx, wd, page, q);
  let cls2 = [];
  try { cls2 = await queryClasses(env); } catch { cls2 = classesCache.cls || []; }
  return cmsRespond(url, { code: 1, msg: "", page: q.page, pagecount: q.pagecount, limit: q.limit, total: q.total, class: cls2, filters: classFilters(cls2), list: q.list });
}

// ---------- 采集 SSRF/allowlist 防护：只拉管理员在后台配置过的源，访客无任何输入口 ----------
// 规则：仅 http/https、无账号密码、主机名不得为环回/内网/链路本地/保留地址字面量、.local/localhost 拦截；
// 重定向手动跟随且每跳重验；响应体大小上限。DNS 名无法在本层解析核验（Worker 无预解析 API），
// 残余 DNS 重绑风险靠「仅管理员可配置」收口，README 写明。本地测试可用 ALLOW_LOCAL_UPSTREAM=1 放行环回（生产禁止设置）。
function isLoopbackHost(host) {
  const h = String(host || "").toLowerCase();
  return h === "localhost" || h === "::1" || h === "[::1]" || /^127\./.test(h);
}
function isPrivateIpLiteral(host) {
  const h = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "::1" || h === "::" || h.startsWith("fe80:") || /^f[cd][0-9a-f]{2}:/i.test(h) || h.startsWith("ff") || h.startsWith("2001:db8:")) return true;
  // IPv4-mapped IPv6 must not bypass the IPv4 private-range checks.
  const mapped = h.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i);
  if (mapped) return isPrivateIpLiteral(mapped[1]);
  const mappedHex = h.match(/^::ffff:([\da-f]{1,4}):([\da-f]{1,4})$/i);
  if (mappedHex) { const a=parseInt(mappedHex[1],16), b=parseInt(mappedHex[2],16); return isPrivateIpLiteral([a>>8,a&255,b>>8,b&255].join('.')); }
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const a = +m[1], b = +m[2];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 192 && b === 0) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}
function validateUpstreamUrl(urlStr, env) {
  let u = null;
  try { u = new URL(String(urlStr || "")); } catch { return "地址不是合法 URL"; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return "只支持 http/https 地址";
  if (u.username || u.password) return "地址不能带账号密码";
  const host = u.hostname.toLowerCase();
  if (!host) return "地址缺少主机名";
  const allowLocal = env && env.ALLOW_LOCAL_UPSTREAM === "1";
  if (host === "localhost" || host.endsWith(".local")) {
    if (!(allowLocal && isLoopbackHost(host))) return "已拦截本地主机名（仅管理员配置的公网源可采集）";
    return null;
  }
  if (isPrivateIpLiteral(host)) {
    if (!(allowLocal && isLoopbackHost(host))) return "已拦截内网/环回/保留地址（SSRF 防护）";
  }
  return null;
}
// 手动跟随重定向（最多 3 跳），每跳都过 validateUpstreamUrl（2027-01 安全修：直播分片原来 redirect:'follow' 不复核中间跳）。
// 返回最终非 3xx 响应（body 不读，调用方照旧流式转发）；init.signal 由调用方控制超时。
async function fetchFollowValidated(env, urlStr, init) {
  let current = String(urlStr);
  for (let hop = 0; hop <= 3; hop++) {
    const bad = validateUpstreamUrl(current, env);
    if (bad) throw new Error("SSRF 防护拦截：" + bad);
    const res = await fetch(current, { ...init, redirect: "manual" });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("Location");
      try { if (res.body) await res.body.cancel(); } catch {}
      if (!loc) throw new Error("redirect without location");
      current = new URL(loc, current).toString();
      continue;
    }
    return res;
  }
  throw new Error("too many redirects");
}
async function fetchUpstreamJson(urlStr, env, opts) {
  const timeoutMs = (opts && opts.timeoutMs) || 12000;
  const attempts = (opts && opts.attempts) || 2;
  let lastErr = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    let current = String(urlStr);
    try {
      for (let hop = 0; hop <= 3; hop++) {
        const bad = validateUpstreamUrl(current, env);
        if (bad) throw new Error("SSRF 防护拦截：" + bad + "（" + current.slice(0, 120) + "）");
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
          const res = await fetch(current, { method: "GET", redirect: "manual", signal: ctrl.signal, headers: { "User-Agent": UPSTREAM_UA, "Accept": "application/json" } });
          if (res.status >= 300 && res.status < 400) {
            const loc = res.headers.get("Location");
            if (!loc) throw new Error("上游 HTTP " + res.status + "（无重定向目标）");
            current = new URL(loc, current).toString();
            continue;
          }
          if (!res.ok) throw new Error("上游 HTTP " + res.status);
          const clen = parseInt(res.headers.get("Content-Length") || "", 10);
          if (Number.isFinite(clen) && clen > MAX_UPSTREAM_BYTES) throw new Error("上游响应过大，已拦截（>" + MAX_UPSTREAM_BYTES + " 字节）");
          if (!res.body) return JSON.parse(await res.text());
          const reader = res.body.getReader(); const chunks = []; let total = 0;
          for (;;) {
            const part = await reader.read(); if (part.done) break;
            total += part.value.length;
            if (total > MAX_UPSTREAM_BYTES) { try { await reader.cancel(); } catch {} throw new Error("上游响应过大，已拦截（>" + MAX_UPSTREAM_BYTES + " 字节）"); }
            chunks.push(part.value);
          }
          const buf = new Uint8Array(total); let off = 0;
          for (const c of chunks) { buf.set(c, off); off += c.length; }
          return JSON.parse(new TextDecoder().decode(buf));
        } finally { clearTimeout(timer); }
      }
      throw new Error("重定向次数过多");
    } catch (e) { lastErr = e; if (attempt < attempts) await sleep(600); }
  }
  throw lastErr || new Error("上游请求失败");
}

// ---------- 采集同步：标准 MacCMS 默认适配 + 变体兼容 + 通用兜底；unsupported/live 不请求 ----------
function pick(obj, keys) {
  for (const k of keys) if (obj[k] !== null && obj[k] !== undefined && obj[k] !== "") return obj[k];
  return "";
}
function normalizeItem(raw) {
  if (!raw || typeof raw !== "object") return null;
  const sid = pick(raw, ["vod_id", "id", "vid"]);
  if (sid === "") return null;
  const typeName = str(pick(raw, ["type_name", "typeName", "category", "class_name"]));
  const typeIdRaw = pick(raw, ["type_id", "typeId", "tid", "class_id"]);
  const typeId = typeIdRaw === "" ? typeName : str(typeIdRaw);
  const pic = str(pick(raw, ["vod_pic", "vod_pic_thumb", "vod_pic_original", "vod_pic_slide", "pic", "poster", "cover", "image"]));
  const sourceTime = str(pick(raw, ["vod_time", "update_time", "time", "updated_at"]));
  return {
    source_vod_id: String(sid),
    title: str(pick(raw, ["vod_name", "name", "title"])),
    sub_title: str(pick(raw, ["vod_sub", "sub", "subtitle"])),
    type_id: typeId,
    type_name: typeName || typeId,
    category: categoryOf(typeName || typeId, str(pick(raw, ["vod_name", "name", "title"]))),
    year: sanitizeYear(pick(raw, ["vod_year", "year"]), sourceTime),
    area: str(pick(raw, ["vod_area", "area"])),
    lang: str(pick(raw, ["vod_lang", "lang", "language"])),
    pic,
    remarks: str(pick(raw, ["vod_remarks", "remarks", "note"])),
    content: str(pick(raw, ["vod_content", "content", "desc", "description"])).slice(0, 5000),
    actor: str(pick(raw, ["vod_actor", "actor"])),
    director: str(pick(raw, ["vod_director", "director"])),
    play_from: str(pick(raw, ["vod_play_from", "play_from"])),
    play_url: str(pick(raw, ["vod_play_url", "play_url"])),
    down_from: str(pick(raw, ["vod_down_from", "down_from"])),
    down_url: str(pick(raw, ["vod_down_url", "down_url"])),
    source_time: sourceTime,
    raw_json: JSON.stringify(raw).slice(0, 4000),
  };
}
function extractList(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.list)) return data.list;
  if (data && Array.isArray(data.data)) return data.data;
  if (data && Array.isArray(data.items)) return data.items;
  return [];
}
function extractPagecount(data) {
  if (!data || typeof data !== "object") return 0;
  const n = parseInt(data.pagecount ?? data.pageCount ?? data.pages ?? data.total_page ?? data.totalPages, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}
function buildUpstreamUrl(source, page) {
  const u = new URL(source.api_url);
  if (source.kind === "generic") {
    u.searchParams.set("page", String(page));
    u.searchParams.set("pg", String(page));
  } else {
    if (!u.searchParams.get("ac")) u.searchParams.set("ac", "videolist");
    if (!u.searchParams.get("at")) u.searchParams.set("at", "json");
    u.searchParams.set("pg", String(page));
  }
  return u.toString();
}
// 按年份拉最新一页：认 year 参数的源（量子/电影天堂实测）直接 year=YYYY；
// 不认的源（如意实测 year 被忽略）由调用方探测后改 wd=YYYY 兜底，入库前再按年过滤。
function buildUpstreamYearUrl(source, year, useWd) {
  const u = new URL(buildUpstreamUrl(source, 1));
  if (useWd) u.searchParams.set("wd", String(year));
  else u.searchParams.set("year", String(year));
  return u.toString();
}
function extractTotal(data) {
  if (!data || typeof data !== "object") return 0;
  const n = parseInt(data.total ?? data.totalCount ?? data.recordcount, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}
const UPSERT_SQL =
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
async function upsertItems(env, sourceId, items) {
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
const ITEM_FIELDS = ["title", "sub_title", "type_id", "type_name", "year", "area", "lang", "pic", "remarks", "content", "actor", "director", "play_from", "play_url", "down_from", "down_url", "source_time"];
async function upsertItemsMerged(env, sourceId, items) {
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
async function listSearchableSources(env) {
  const res = await env.DB.prepare("SELECT * FROM sources WHERE enabled=1 AND kind IN ('maccms', 'maccms-variant') ORDER BY id").all();
  return res.results || [];
}
function buildUpstreamSearchUrl(source, wd, pg) {
  const u = new URL(source.api_url);
  u.searchParams.set("ac", "videolist");
  u.searchParams.set("at", "json");
  u.searchParams.set("wd", wd);
  u.searchParams.set("pg", String(pg || 1));
  u.searchParams.delete("ids");
  u.searchParams.delete("t");
  return u.toString();
}
function buildUpstreamDetailUrl(source, sourceVodId) {
  const u = new URL(source.api_url);
  u.searchParams.set("ac", "detail");
  u.searchParams.set("at", "json");
  u.searchParams.set("ids", String(sourceVodId));
  u.searchParams.delete("wd");
  u.searchParams.delete("pg");
  u.searchParams.delete("t");
  return u.toString();
}
function matchesKeyword(it, wd) {
  const hay = [it.title, it.sub_title, it.actor, it.director].join(" ").toLowerCase();
  if (searchAliasTerms(wd).some((t) => hay.includes(t.toLowerCase()))) return true;
  const ym = wd.match(/^(19|20)(\d{2})年?春晚$/);
  return !!(ym && hay.includes("春节联欢晚会") && extractYear(it.year) === ym[1] + ym[2]);
}
const upstreamSearchCache = new Map();
async function searchUpstream(env, wd, opts) {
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
// 详情兜底：本地没有或无播放地址时去对应源上游拉完整字段入库；纯数字 id 无源信息时并行问全部可搜源
async function fetchUpstreamDetail(env, source, sourceVodId) {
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
async function resolveWebDetail(env, webId, ctx, origin) {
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
// 顺序：能播条目的线在前；同条目内 m3u8 直链线优先于分享页线（分享页靠嗅探、常失败）。
async function mergeSameTitleLines(env, row, vod) {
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
        entries.push({ from, url: u, rank: playRank(r), m3u8: /\.m3u8(\?|$)/i.test(u) ? 0 : 1, ms: playVerified(r) && Number(r.check_ms) > 0 ? Number(r.check_ms) : 99999 });
      });
    };
    collect(row); others.forEach(collect);
    // 死线（连续2次确认失效）有能播替代就直接不输出，播放器不用逐条等看门狗；全死才保留兜底
    const usable = entries.filter((e) => e.rank < 3);
    const ordered = (usable.length ? usable : entries).sort((a, b) => a.rank - b.rank || a.m3u8 - b.m3u8 || a.ms - b.ms);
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
async function resolveDetail(env, idsParam, ctx, origin) {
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
async function syncSource(env, source, pagesWanted, opts) {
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
async function listSyncableSources(env) {
  const res = await env.DB.prepare("SELECT * FROM sources WHERE enabled=1 AND kind NOT IN ('live', 'unsupported') ORDER BY id").all();
  return res.results || [];
}
async function syncAll(env, pagesWanted) {
  const rows = await listSyncableSources(env);
  const results = [];
  for (let i = 0; i < rows.length; i++) {
    if (i > 0) await sleep(350);
    results.push(await syncSource(env, rows[i], pagesWanted));
  }
  return results;
}
// Cron 分片轮转：每轮只跑 CRON_BATCH_SOURCES 个源，源间错峰不齐射。现 3 源 x(1+10年+1老页)=36 次上游请求/轮。
async function syncCronBatch(env) {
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


// ---------- 播放源检测：Cron 分批抽查 m3u8 线路（无 m3u8 才查首线），明确失效连续2次标 dead ----------
// 节奏（2026-12-27 收紧）：每 2 小时一轮 60 条（嫌疑优先复查 20 + 最久没查 40），日 720 条、
// D1 写约 5 千行/天（每条更新连带 check_* 索引约 7 写，2027-01 实测；写额度约 5%）、读走 checked_at 索引约 2 千行/天，7733 条库约 11 天轮一遍、
// 嫌疑线 2 小时内复查、连续 2 次确认当天标 dead。探活延迟存 check_ms 供详情排序。误杀防护：超时/403/405/5xx
// 一律不算死（防盗链认 UA/Referer），只有 404/410/域名解析失败记失败，连续2次才 dead。
const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
function firstPlayUrl(playUrl) {
  const m = str(playUrl).match(/https?:\/\/[^\s$#]+/i);
  return m ? m[0] : "";
}
// 每条线路取第一集地址；优先 m3u8 直链线（量子第一线是 share 分享页，查它通不代表能播，
// 2026-12-18 藏海传 lzm3u8 已404而分享页还活着，检测一直没标 dead 就是这个漏）
function playLineUrls(playUrl) {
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
async function probeItemPlay(env, playUrl) {
  const { m3u8, other } = playLineUrls(playUrl);
  const targets = m3u8.length ? m3u8.slice(0, 3) : other.slice(0, 1);
  if (!targets.length) return { verdict: "unknown", ms: null };
  const rs = await Promise.all(targets.map((u) => probePlayUrl(u, env).catch(() => ({ verdict: "unknown", ms: null }))));
  const oks = rs.filter((r) => r.verdict === "ok");
  if (oks.length) return { verdict: "ok", ms: Math.min(...oks.map((r) => r.ms || 99999)) };
  return { verdict: rs.some((r) => r.verdict === "unknown") ? "unknown" : "dead", ms: null };
}
async function probePlayUrl(url, env) {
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
async function runPlayChecks(env, limit) {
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

// ---------- 管理 API ----------
function validSourceInput(body, partial, env) {
  const out = {};
  if (!partial || body.name !== undefined) {
    const name = str(body.name).trim();
    if (!name) return { error: "name（来源名称）必填" };
    out.name = name.slice(0, 200);
  }
  if (!partial || body.api_url !== undefined) {
    const apiUrl = str(body.api_url).trim();
    const bad = validateUpstreamUrl(apiUrl, env);
    if (bad) return { error: "api_url 不可用：" + bad };
    out.api_url = apiUrl.slice(0, 2000);
  }
  if (body.kind !== undefined) {
    const k = str(body.kind).trim().toLowerCase();
    if (!["maccms", "maccms-variant", "generic", "unsupported", "live"].includes(k)) return { error: "kind 只能是 maccms / maccms-variant / generic / unsupported / live" };
    out.kind = k;
  }
  if (body.enabled !== undefined) out.enabled = body.enabled ? 1 : 0;
  if (body.page_size !== undefined) out.page_size = clampInt(body.page_size, 20, 1, 200);
  // 权利确认：新增必填、改地址必填（勾选留痕到 rights_confirmed_at）
  const confirmed = body.rights_confirmed === true || body.rights_confirmed === 1 || body.rightsConfirmed === true;
  const needConfirm = !partial || body.api_url !== undefined;
  if (needConfirm && !confirmed) return { error: "请先确认：你有权使用该接口（勾选权利确认后才能保存）" };
  if (confirmed) out.rights_confirmed_at = new Date().toISOString();
  return { value: out };
}

// ---------- 2.0 网页资料采集：只解析公开可访问的 HTML 元数据，不解析/下载视频流 ----------
function decodeHtml(s) {
  const cp = (n) => (Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '');
  return String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => cp(Number(n))).replace(/&#x([\da-f]+);/gi, (_, n) => cp(parseInt(n, 16)));
}
function isAdultWebMeta(meta) {
  return ADULT_BLOCK_RE.test([meta && meta.title, meta && meta.description, meta && meta.site_name, meta && meta.media_type].join(' '));
}
function validateSearchTemplate(template, baseUrl, env) {
  const t = str(template).trim();
  if (!t) return null;
  if (!t.includes('{keyword}')) return '搜索 URL 模板必须包含 {keyword} 占位符';
  let u;
  try { u = new URL(t.replace(/\{keyword\}/g, 'test').replace(/\{page\}/g, '1')); } catch { return '搜索 URL 模板不是合法 URL'; }
  const bad = validateUpstreamUrl(u.toString(), env);
  if (bad) return bad;
  const baseHost = new URL(baseUrl).hostname;
  if (u.hostname !== baseHost && !u.hostname.endsWith('.' + baseHost)) return '搜索 URL 必须属于采集源域名';
  return null;
}
function stripTags(s) { return decodeHtml(String(s || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()); }
function htmlMeta(html, key) {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const attrs = {};
    for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
    if ((attrs.property || attrs.name || '').toLowerCase() === key.toLowerCase() && attrs.content) return decodeHtml(attrs.content);
  }
  return '';
}
function parseWebMetadata(html, pageUrl) {
  const out = { title: htmlMeta(html, 'og:title') || htmlMeta(html, 'twitter:title'), description: htmlMeta(html, 'og:description') || htmlMeta(html, 'description') || htmlMeta(html, 'twitter:description'), image_url: htmlMeta(html, 'og:image') || htmlMeta(html, 'twitter:image'), site_name: htmlMeta(html, 'og:site_name'), media_type: '', year: '', director: '', actors: '', duration: '', rating: '', raw: {} };
  const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i); if (!out.title && titleTag) out.title = stripTags(titleTag[1]);
  const blocks = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].slice(0, 8);
  for (const b of blocks) { try { const x = JSON.parse(b[1]); const arr = Array.isArray(x) ? x : (x['@graph'] || [x]); for (const v of arr) { if (!v || typeof v !== 'object') continue; out.raw = v; out.title = out.title || v.name || ''; out.description = out.description || v.description || ''; out.image_url = out.image_url || (typeof v.image === 'string' ? v.image : v.image && (v.image.url || v.image[0])); out.media_type = v['@type'] || ''; out.year = v.datePublished || v.dateCreated || ''; out.director = typeof v.director === 'string' ? v.director : v.director && v.director.name || ''; out.actors = Array.isArray(v.actor) ? v.actor.map(a => typeof a === 'string' ? a : a.name).join('、') : ''; out.duration = v.duration || ''; out.rating = v.aggregateRating && v.aggregateRating.ratingValue || ''; } } catch {} }
  if (out.image_url) { try { out.image_url = new URL(out.image_url, pageUrl).toString(); } catch { out.image_url = ''; } }
  out.title = stripTags(out.title).slice(0, 500); out.description = stripTags(out.description).slice(0, 5000);
  return out;
}
async function fetchPublicHtml(url, env) {
  let current = url;
  for (let hop = 0; hop <= 3; hop++) {
    const bad = validateUpstreamUrl(current, env); if (bad) throw new Error('网页地址被安全规则拦截：' + bad);
    const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), 12000);
    let res, body;
    try {
      res = await fetch(current, { redirect: 'manual', signal: ctrl.signal, headers: { 'User-Agent': UPSTREAM_UA, 'Accept': 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' } });
      if (res.status >= 300 && res.status < 400) { const loc = res.headers.get('Location'); if (!loc) throw new Error('网页重定向缺少地址'); current = new URL(loc, current).toString(); continue; }
      if (!res.ok) throw new Error('网页 HTTP ' + res.status);
      const ct = res.headers.get('Content-Type') || ''; if (ct && !/text\/html|application\/xhtml\+xml/i.test(ct)) throw new Error('目标不是 HTML 网页');
      const len = Number(res.headers.get('Content-Length') || 0); if (len > MAX_UPSTREAM_BYTES) throw new Error('网页超过 2MB 限制');
      if (!res.body) { body = await res.text(); if (new TextEncoder().encode(body).length > MAX_UPSTREAM_BYTES) throw new Error('网页超过 2MB 限制'); }
      else {
        const reader = res.body.getReader(); const chunks = []; let total = 0;
        for (;;) { const part = await reader.read(); if (part.done) break; total += part.value.length; if (total > MAX_UPSTREAM_BYTES) { try { await reader.cancel(); } catch {} throw new Error('网页超过 2MB 限制'); } chunks.push(part.value); }
        const buf = new Uint8Array(total); let off = 0; for (const c of chunks) { buf.set(c, off); off += c.length; }
        body = new TextDecoder().decode(buf);
      }
      return { html: body, finalUrl: current };
    } finally { clearTimeout(timer); }
  }
  throw new Error('网页重定向次数过多');
}

// ---------- 网页源播放线路（MacCMS 类站，如小宝：详情页 sid 分组/nid 集数，播放页 player_aaaa 藏 m3u8）----------
// 按需抓：详情时才抓，抓到存 web_items 缓存复用（有线 7 天、无线 1 天负缓存），同片不重复抓；失败不影响现有线路。
function isMaccmsWebItem(w) {
  try { return /\/(?:vod\/detail\/id\/\d+|voddetail\/\d+\.html)/i.test(new URL(w.canonical_url).pathname); } catch { return false; }
}
// TG 公开频道网盘源（如 Aliyun_4K_Movies）：消息块解析，采资料+网盘分享链接。
// 老播放器云盘区只认 WebDAV/SMB/FTP，分享链接对不上；链接存详情线路（阿里云盘/夸克网盘/百度网盘）供复制去试。
function isTelegramWebItem(w) {
  try { return new URL(w.canonical_url).hostname === 't.me'; } catch { return false; }
}
// 网盘线网页条目：TG 频道帖 / 云盘智搜（wpzsou）搜索条目，play_url 存阿里/夸克/百度分享线
function isPanWebItem(w) {
  try { const h = new URL(w.canonical_url).hostname; return h === 't.me' || h === 'wpzsou.com'; } catch { return false; }
}
function isWpzsouWebItem(w) {
  try { return new URL(w.canonical_url).hostname === 'wpzsou.com'; } catch { return false; }
}
function parseTelegramMessages(html) {
  const out = [];
  const blocks = String(html || '').split('tgme_widget_message_wrap').slice(1);
  for (const b of blocks) {
    const post = (b.match(/data-post="([^"]+)"/) || [])[1] || '';
    const tm = b.match(/js-message_text"[^>]*>([\s\S]*?)<\/div>/);
    if (!post || !tm) continue;
    const text = stripTags(tm[1].replace(/<br\s*\/?>/gi, ' '));
    const nameM = text.match(/名称：\s*(.+?)\s+描述：/);
    if (!nameM) continue;
    let rawTitle = nameM[1].trim();
    const year = (rawTitle.match(/[(（](\d{4})[)）]/) || [])[1] || '';
    const quality = (rawTitle.match(/\b(4K|1080p|2160p|高码|60帧|全\d+集|更新至\d+集)[^ ]*/gi) || []).join(' ');
    const title = cleanPanTitle(rawTitle);
    if (!title) continue;
    const desc = ((text.match(/描述：\s*([\s\S]*?)(?:阿里：|夸克：|百度：|📁|大小：)/) || [])[1] || '').trim();
    const size = (text.match(/大小：\s*([\d.]+\s*[GM]B)/i) || [])[1] || '';
    const links = [];
    const seen = new Set();
    for (const m of text.matchAll(/https:\/\/(?:www\.alipan\.com|www\.aliyundrive\.com|pan\.quark\.cn|pan\.baidu\.com)\/s\/[A-Za-z0-9_-]+(?:\?pwd=[A-Za-z0-9]+)?/g)) {
      const u = m[0]; if (seen.has(u)) continue; seen.add(u);
      const from = u.includes('quark') ? '夸克网盘' : u.includes('baidu') ? '百度网盘' : '阿里云盘';
      links.push({ from, url: u });
    }
    if (!links.length) continue;
    const img = (b.match(/background-image:url\('([^']+)'\)/) || [])[1] || '';
    out.push({ post, postId: Number((post.match(/(\d+)$/) || [])[1] || 0), title, year, quality, size, description: desc, image_url: img.startsWith('http') ? img : '', links });
  }
  return out;
}

// 云盘智搜 wpzsou.com 网盘源（2026-12-20 Lin 给的站）：公开搜索 API 免登录免验证码，
// /api/search?q= 出阿里/夸克/百度/迅雷索引（带 linkStatus 有效/失效检测），
// 分享链接经 /api/transfers 转链取（POST 建任务+轮询，实测约1秒出直达分享地址）。
// 只取阿里/夸克/百度（迅雷播放器播不了）；失效条目不取、转链失败换下一份，死线不入库。
async function wpzsouFetchJson(url, opts) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), (opts && opts.timeoutMs) || 15000);
  try {
    const r = await fetch(url, { method: (opts && opts.method) || 'GET', signal: ctrl.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Accept': 'application/json', 'Content-Type': 'application/json', 'Referer': 'https://wpzsou.com/search' },
      body: opts && opts.body ? JSON.stringify(opts.body) : undefined });
    const d = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, data: d };
  } finally { clearTimeout(timer); }
}
async function wpzsouTransfer(item, keyword) {
  const want = { aliyun: /^https:\/\/(?:www\.alipan\.com|www\.aliyundrive\.com)\/s\//i, quark: /^https:\/\/pan\.quark\.cn\/s\//i, baidu: /^https:\/\/pan\.baidu\.com\/s\//i }[item.provider];
  if (!want) return '';
  try {
    let r = await wpzsouFetchJson('https://wpzsou.com/api/transfers', { method: 'POST', timeoutMs: 12000,
      body: { resourceId: item.id, provider: item.provider, query: keyword, resourceTitle: item.title } });
    let d = r.data;
    for (let i = 0; i < 8 && d && d.jobId && d.status !== 'succeeded' && d.status !== 'failed'; i++) {
      await sleep(900);
      r = await wpzsouFetchJson('https://wpzsou.com/api/transfers/' + encodeURIComponent(d.jobId), { timeoutMs: 8000 });
      d = r.data;
    }
    const u = d && d.status === 'succeeded' && d.result ? str(d.result.url) : '';
    return want.test(u) ? u : '';
  } catch { return ''; }
}

// YouTube 源已于 2026-12-21 整体移除（Lin 定：拉来也没用）；此守卫只用于
// 把历史遗留的 youtube.com 网页条目挡在搜索/详情合并之外，防止残影再出线。
function isYoutubeWebItem(w) {
  try { return /(^|\.)youtube\.com$/i.test(new URL(w.canonical_url).hostname); } catch { return false; }
}
async function collectWpzsouSearch(env, source, keyword, taskId) {
  const norm = (t) => String(t || '').replace(/[\s\-—_·:：,，.。!！?？《》「」『』()（）\[\]]/g, '').toLowerCase();
  const r = await wpzsouFetchJson('https://wpzsou.com/api/search?q=' + encodeURIComponent(keyword) + '&page=1', { timeoutMs: 20000 });
  const items = r.data && Array.isArray(r.data.items) ? r.data.items : [];
  if (!items.length) throw new Error('云盘智搜没有搜到相关网盘资料');
  const score = (it) => {
    let sc = it.linkStatus === 'available' ? 30 : it.linkStatus === 'uncertain' ? 10 : 0;
    const upd = Date.parse(it.updatedAt || it.createdAt || '') || 0;
    sc += Math.max(0, 20 - (Date.now() - upd) / 86400e3 / 30); // 越新越靠前
    if (/全集|完结|全\d+集/.test(it.title)) sc += 8;
    const em = it.title.match(/更新至?\s*(\d+)\s*集/); if (em) sc += Math.min(8, Number(em[1]) / 5);
    if (/【第\d+集】|第\d+集$/.test(it.title)) sc -= 15; // 单集分享靠后
    if (/4K|2160p/i.test(it.title)) sc += 3;
    return sc;
  };
  const groups = new Map();
  for (const it of items) {
    if (!['aliyun', 'quark', 'baidu'].includes(it.provider)) continue;
    if (it.linkStatus === 'invalid') continue;
    if (ADULT_BLOCK_RE.test(str(it.title) + ' ' + str(it.description))) continue;
    const title = cleanPanTitle(it.title);
    if (!title || !norm(title).includes(norm(keyword))) continue;
    const key = panTitleKey(it.title) || title;
    if (!groups.has(key)) groups.set(key, { title, year: sanitizeYear(extractYear(it.title)), byProvider: { aliyun: [], quark: [], baidu: [] }, best: 0 });
    const g = groups.get(key);
    g.byProvider[it.provider].push(it);
    g.best = Math.max(g.best, score(it));
    if (!g.year) g.year = sanitizeYear(extractYear(it.title));
  }
  const ordered = [...groups.values()].sort((a, b) => b.best - a.best).slice(0, 4);
  const results = [];
  for (const g of ordered) {
    const links = [];
    for (const prov of ['aliyun', 'quark', 'baidu']) {
      const cands = g.byProvider[prov].sort((a, b) => score(b) - score(a)).slice(0, 4);
      for (const cand of cands) {
        const u = await wpzsouTransfer(cand, keyword);
        if (!u) continue;
        // 入库前验活：智搜标 available 的分享也可能已取消，展开不出文件就换下一份，死线不入库
        if (prov === 'baidu') { if (await baiduAlive(u, { timeoutMs: 6000 }) !== true) continue; }
        else if (env.PAN_BASE_URL && env.PAN_SIGN_KEY) {
          const files = await panListFiles(env, u, { timeoutMs: 9000 });
          if (!files || !files.length) continue;
        }
        links.push({ from: prov === 'quark' ? '夸克网盘' : prov === 'baidu' ? '百度网盘' : '阿里云盘', url: u }); break;
      }
    }
    if (!links.length) continue;
    const canonical = 'https://wpzsou.com/search?q=' + encodeURIComponent(g.title);
    const linkText = links.map((l) => l.from + '：' + l.url).join(' ');
    const meta = { title: g.title, description: linkText.slice(0, 5000), image_url: '', site_name: source.name,
      media_type: '', year: g.year, director: '', actors: '', duration: '', rating: '', raw: { links } };
    await saveWebItem(env, source.id, canonical, meta);
    await env.DB.prepare("UPDATE web_items SET play_from=?, play_url=?, play_fetched_at=datetime('now') WHERE source_id=? AND canonical_url=?")
      .bind(links.map((l) => l.from).join('$$$'), links.map((l) => l.from + '$' + l.url).join('$$$'), source.id, canonical).run();
    try {
      const w = await env.DB.prepare("SELECT * FROM web_items WHERE source_id=? AND canonical_url=?").bind(source.id, canonical).first();
      if (w) await findMatchedItem(env, w);
    } catch {}
    await env.DB.prepare("INSERT INTO collection_logs (task_id,source_id,url,status,title,message) VALUES (?,?,?,'success',?,'云盘智搜网盘资料已更新')").bind(taskId, source.id, canonical, g.title).run();
    results.push({ url: canonical, title: g.title });
  }
  return results;
}
async function collectTelegramSearch(env, source, html, keyword, taskId) {
  const norm = (t) => String(t || '').replace(/[\s\-—_·:：,，.。!！?？《》「」『』()（）\[\]]/g, '');
  const byTitle = new Map();
  for (const it of parseTelegramMessages(html)) {
    if (ADULT_BLOCK_RE.test(it.title + ' ' + it.description)) continue;
    if (keyword && !norm(it.title).includes(norm(keyword))) continue;
    const key = panTitleKey(it.title) || it.title;
    const prev = byTitle.get(key);
    if (!prev || it.postId > prev.postId || (it.postId === prev.postId && it.links.length > prev.links.length)) byTitle.set(key, it);
  }
  const items = [...byTitle.values()].slice(0, 10);
  const results = [];
  for (const it of items) {
    const canonical = 'https://t.me/' + it.post;
    const linkText = it.links.map((l) => l.from + '：' + l.url).join(' ');
    const meta = { title: it.title, description: [it.quality, it.size, it.description, linkText].filter(Boolean).join(' ').slice(0, 5000),
      image_url: it.image_url, site_name: source.name, media_type: '', year: it.year, director: '', actors: '', duration: '', rating: '',
      raw: { quality: it.quality, size: it.size, links: it.links } };
    await saveWebItem(env, source.id, canonical, meta);
    const playFrom = it.links.map((l) => l.from).join('$$$');
    const playUrl = it.links.map((l) => l.from + '$' + l.url).join('$$$');
    await env.DB.prepare("UPDATE web_items SET play_from=?, play_url=?, play_fetched_at=datetime('now') WHERE source_id=? AND canonical_url=?")
      .bind(playFrom, playUrl, source.id, canonical).run();
    try {
      const w = await env.DB.prepare("SELECT * FROM web_items WHERE source_id=? AND canonical_url=?").bind(source.id, canonical).first();
      if (w) await findMatchedItem(env, w);
      // 新分享替换旧分享：同源同片的旧帖删掉（夸克分享死得快，旧链接留着只会点出失效）
      const olds = await env.DB.prepare("SELECT id,title,canonical_url FROM web_items WHERE source_id=? AND canonical_url LIKE 'https://t.me/%' AND canonical_url<>? ORDER BY id DESC LIMIT 80").bind(source.id, canonical).all();
      const key = panTitleKey(it.title);
      for (const o of (olds.results || [])) {
        const oid = Number((str(o.canonical_url).match(/(\d+)$/) || [])[1] || 0);
        if (key && panTitleKey(o.title) === key && oid < it.postId) {
          await env.DB.prepare("DELETE FROM web_items WHERE id=?").bind(o.id).run();
        }
      }
    } catch {}
    await env.DB.prepare("INSERT INTO collection_logs (task_id,source_id,url,status,title,message) VALUES (?,?,?,'success',?,'TG网盘资料已更新')").bind(taskId, source.id, canonical, it.title).run();
    results.push({ url: canonical, title: it.title });
  }
  return results;
}
// ---------- 六大平台搜索源（2026-12-22 Lin 定：爱奇艺/腾讯/优酷/芒果/B站/AcFun 加进搜索）----------
// 实查（2026-12-22 本机出口）：爱奇艺 mesh 公开搜索接口带专辑+集数，且聚合腾讯/优酷/芒果
// 专辑（siteId 区分、videos[] 每集 pageUrl）；优酷 search.youku.com/api/search 直连有专辑
// （集数只预览 6 集，全集靠 mesh 补）；腾讯/芒果自家搜索页脚本渲染抓不到，靠 mesh 聚合专辑；
// B站 PGC 番剧/影视搜索本出口恒空、UGC 视频搜索可用；AcFun 视频搜索可用、专辑无集数接口。
// B站/AcFun 只收标题含片名、时长够长、非解说/预告的 UGC 长视频聚合一条线。
// 播放线是平台网页链接，靠播放器现有 parses 解析线路（flag 中文名/域名都认）或嗅探；
// 只在播放器搜索时后台异步采（同词 24h 一次），详情合并只读已入库线路，不拖慢详情。
const PLATFORM_DEFS = {
iqiyi: { name: "爱奇艺", siteIds: ["iqiyi"]},
qq: { name: "腾讯视频", siteIds: ["qq"]},
youku: { name: "优酷", siteIds: ["youku"]},
mgtv: { name: "芒果TV", siteIds: ["imgo", "mgtv"]},
bilibili: { name: "B站", siteIds: []},
acfun: { name: "AcFun", siteIds: []},
};
const PLATFORM_HOSTS = ["iqiyi.com", "qq.com", "youku.com", "mgtv.com", "bilibili.com", "acfun.cn"];
function isPlatformWebItem(w) {
if (!w ||!w.play_url) return false;
try {
const h = new URL(w.canonical_url).hostname.toLowerCase();
return PLATFORM_HOSTS.some((d) => h === d || h.endsWith("." + d));
} catch { return false;}
}
async function platformFetchJson(url, opts) {
const ctrl = new AbortController();
const timer = setTimeout(() => ctrl.abort(), (opts && opts.timeoutMs) || 12000);
try {
const headers = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36", "Accept": "application/json,*/*", "Accept-Language": "zh-CN"};
if (opts && opts.referer) headers.Referer = opts.referer;
if (opts && opts.cookie) headers.Cookie = opts.cookie;
const r = await fetch(url, { signal: ctrl.signal, headers});
if (!r.ok) return null;
return await r.json().catch(() => null);
} catch { return null;} finally { clearTimeout(timer);}
}
function unwrapIqiyiRedirect(u) {
try {
const url = new URL(u);
if (url.hostname.endsWith("iqiyi.com") && url.pathname.includes("/common/redirect")) {
const inner = url.searchParams.get("url");
if (inner) return inner;
}
} catch {}
return str(u);
}
function cleanEpName(name, fallback) {
const n = stripTags(name).replace(/[$#]/g, "").trim().slice(0, 60);
return n || fallback;
}
async function savePlatformItem(env, source, item, taskId) {
if (source && source.site_key === "youku") return null;
if (!item ||!item.title ||!item.canonical ||!item.eps ||!item.eps.length) return null;
if (ADULT_BLOCK_RE.test([item.title, item.description, item.media_type].join(" "))) return null;
const eps = item.eps.filter((e) => e && /^https:\/\//i.test(e.url)).slice(0, 300);
if (!eps.length) return null;
const meta = { title: item.title.slice(0, 200), description: str(item.description).slice(0, 5000),
image_url: str(item.image_url).replace(/^http:/i, "https:"), site_name: source.name,
media_type: str(item.media_type), year: sanitizeYear(item.year), director: str(item.director).slice(0, 300),
actors: str(item.actors).slice(0, 500), duration: "", rating: str(item.rating).slice(0, 20), raw: { platform: source.site_key}};
await saveWebItem(env, source.id, item.canonical, meta);
const from = PLATFORM_DEFS[source.site_key]? PLATFORM_DEFS[source.site_key].name: source.name;
const playUrl = eps.map((e, i) => cleanEpName(e.name, "第" + (i + 1) + "集") + "$" + e.url).join("#");
await env.DB.prepare("UPDATE web_items SET play_from=?, play_url=?, play_fetched_at=datetime('now') WHERE source_id=? AND canonical_url=?")
.bind(from, playUrl.slice(0, 60000), source.id, item.canonical).run();
try {
const w = await env.DB.prepare("SELECT * FROM web_items WHERE source_id=? AND canonical_url=?").bind(source.id, item.canonical).first();
if (w) await findMatchedItem(env, w);
} catch {}
await env.DB.prepare("INSERT INTO collection_logs (task_id,source_id,url,status,title,message) VALUES (?,?,?,'success',?,?)")
.bind(taskId, source.id, item.canonical, meta.title, from + "平台资料已更新").run();
return { url: item.canonical, title: meta.title};
}
// 爱奇艺 mesh 搜索同词多平台共用一份结果：isolate 缓存 10 分钟，六源同搜只打一次上游
const meshCache = new Map();
async function iqiyiMeshSearch(keyword) {
const hit = meshCache.get(keyword);
if (hit && Date.now() - hit.at < 600000) return hit.data;
const pages = isChaojuSeedWd(keyword) ? [1, 2, 3] : [1]; // 潮剧多翻2页扫全，普通词只1页守额度
let data = null;
for (const pg of pages) {
const d = await platformFetchJson(
"https://mesh.if.iqiyi.com/portal/lw/search/homePageV3?key=" + encodeURIComponent(keyword) + "&current_page=" + pg + "&pageNum=" + pg,
{ referer: "https://so.iqiyi.com/", timeoutMs: 15000});
const tpls = d && d.data && Array.isArray(d.data.templates) ? d.data.templates : [];
if (!data) data = d;
else if (data.data && Array.isArray(data.data.templates)) data.data.templates.push(...tpls);
if (tpls.length < 10) break;
}
if (meshCache.size > 50) meshCache.clear();
meshCache.set(keyword, { at: Date.now(), data});
return data;
}
function meshAlbums(data, siteIds, keyword) {
const out = [];
const tpls = data && data.data && Array.isArray(data.data.templates)? data.data.templates: [];
for (const t of tpls) {
const isUgcTpl = Number(t.template) === 108;
if (![101, 102, 103].includes(Number(t.template)) && !(isUgcTpl && isChaojuSeedWd(keyword))) continue;
const a = t.albumInfo || {};
const title = stripTags(a.title || "").trim();
if (!title ||!siteIds.includes(str(a.siteId))) continue;
const chaoSeed = isChaojuSeedWd(keyword);
const chaoEvidence = !/暗潮/.test(title) && CHAOJU_RE.test(title + " " + str(a.introduction) + " " + str(a.channel));
if (isUgcTpl) { // UGC 收潮剧长视频：演唱会双证据>=20分钟；全剧/整场标题证据>=10分钟
const dur = str(a.subscriptContent).split(":").reduce((acc, x) => acc * 60 + (parseInt(x, 10) || 0), 0);
if (isChaojuConcertWd(keyword)) { if (!isChaojuConcertTitle(title) || dur < 1200) continue; }
else if (!isChaojuUgcTitle(title) || dur < 600) continue;
} else if (!titlesMatch(title, keyword) &&!title.includes(keyword) &&!(chaoSeed && chaoEvidence)) continue;
if (ADULT_BLOCK_RE.test(title + " " + str(a.introduction))) continue;
const eps = [];
for (const v of (Array.isArray(a.videos)? a.videos: [])) {
const u = unwrapIqiyiRedirect(v.pageUrl || "");
if (!/^https:\/\//i.test(u)) continue;
const num = str(v.number).trim();
eps.push({ name: num? "第" + num + "集": cleanEpName(v.title, "正片"), url: u.split("?")[0]});
}
const pageUrl = unwrapIqiyiRedirect(a.pageUrl || "");
if (!eps.length && /^https:\/\//i.test(pageUrl)) eps.push({ name: "正片", url: pageUrl.split("?")[0]});
const people = (x) => x && Array.isArray(x.value)? x.value.map((p) => p && p.title).filter(Boolean).join("、"): "";
out.push({ title, eps, canonical: eps.length? eps[0].url: "",
image_url: str(a.img || a.imgH), description: str(a.introduction || a.brief),
media_type: chaoSeed && chaoEvidence ? "潮剧" : str(a.channel).split(",")[0], year: (a.year && a.year.value) || a.releaseTime || "",
director: people(a.directors), actors: people(a.actors), rating: a.score || "",
playQipuId: a.playQipuId || a.qipuId || ""});
if (out.length >= (chaoSeed ? 30 : 3)) break;
}
return out;
}
async function collectMeshPlatform(env, source, keyword, taskId) {
const def = PLATFORM_DEFS[source.site_key];
const data = await iqiyiMeshSearch(keyword);
const albums = meshAlbums(data, def.siteIds, keyword);
const results = [];
for (const alb of albums) {
// 爱奇艺自家电影（模板103）没 pageUrl：用 pcw 接口按 tvid 换播放页链接
if (!alb.eps.length && source.site_key === "iqiyi" && alb.playQipuId) {
const info = await platformFetchJson(
"https://pcw-api.iqiyi.com/video/video/playervideoinfo?tvid=" + encodeURIComponent(alb.playQipuId),
{ referer: "https://www.iqiyi.com/", timeoutMs: 10000});
const vu = info && info.data && str(info.data.vu);
if (/^https?:\/\/www\.iqiyi\.com\/v_/i.test(vu)) {
alb.eps = [{ name: "正片", url: vu.replace(/^http:/i, "https:")}];
alb.canonical = alb.eps[0].url;
}
}
const r = await savePlatformItem(env, source, alb, taskId);
if (r) results.push(r);
}
return results;
}
async function collectYoukuSearch(env, source, keyword, taskId) {
// 先直连优酷搜索 API 拿专辑，再用 mesh 补全集数（直连只预览 6 集）
const data = await platformFetchJson(
"https://search.youku.com/api/search?keyword=" + encodeURIComponent(keyword),
{ referer: "https://search.youku.com/", timeoutMs: 15000});
const mesh = meshAlbums(await iqiyiMeshSearch(keyword), ["youku"], keyword);
const results = [];
if (isChaojuConcertWd(keyword)) { // 优酷演唱会全在 UGC 组件 1005 里，专辑组件没有
let ugcSaved = 0;
for (const c of (Array.isArray(data.pageComponentList) ? data.pageComponentList : [])) {
const items = (c.componentMap && c.componentMap["1005"] && c.componentMap["1005"].data) || [];
for (const it of items) {
const title = stripTags((it.titleDTO && it.titleDTO.displayName) || "").trim();
if (!title || !it.videoId || !isChaojuConcertTitle(title) || ADULT_BLOCK_RE.test(title)) continue;
const url = "https://v.youku.com/v_show/id_" + it.videoId + ".html";
const r = await savePlatformItem(env, source, { title, eps: [{ name: "正片", url }], canonical: url,
image_url: str(it.sourceImg), description: "", media_type: "潮剧", year: "", director: "",
actors: str(it.userName), rating: "" }, taskId);
if (r) { results.push(r); ugcSaved++; }
if (ugcSaved >= 6) break;
}
if (ugcSaved >= 6) break;
}
if (results.length) return results;
}
const comps = data && Array.isArray(data.pageComponentList)? data.pageComponentList: [];
let saved = 0;
for (const c of comps) {
const cd = c.commonData || {};
const title = stripTags((cd.titleDTO && cd.titleDTO.displayName) || "").trim();
if (!title || Number(cd.hasYouku)!== 1) continue;
const chaoSeed = isChaojuSeedWd(keyword);
const chaoEvidence = !/暗潮/.test(title) && (CHAOJU_RE.test(title + " " + str(cd.feature) + " " + str(cd.notice)) || isChaojuTitle(title));
if (!titlesMatch(title, keyword) &&!title.includes(keyword) &&!(chaoSeed && chaoEvidence)) continue;
if (ADULT_BLOCK_RE.test(title)) continue;
const epData = (c.componentMap && c.componentMap["1035"] && c.componentMap["1035"].data) || [];
let eps = epData.filter((e) => e && e.videoId).map((e) => ({
name: e.displayName? "第" + e.displayName + "集": cleanEpName(e.title, "正片"),
url: "https://v.youku.com/v_show/id_" + e.videoId + ".html"}));
const total = Number(cd.episodeTotal) || 0;
const meshHit = mesh.find((m) => titlesMatch(m.title, title));
if (meshHit && meshHit.eps.length > eps.length) eps = meshHit.eps;
if (!eps.length) {
const first = cd.leftButtonDTO && cd.leftButtonDTO.action && str(cd.leftButtonDTO.action.value);
if (/^https:\/\/v\.youku\.com\//i.test(first)) eps = [{ name: total > 1? "第1集": "正片", url: first.split("?")[0]}];
}
if (!eps.length) continue;
const r = await savePlatformItem(env, source, { title, eps, canonical: eps[0].url,
image_url: str(cd.sourceImg), description: meshHit? meshHit.description: "",
media_type: chaoSeed && chaoEvidence ? "潮剧" : (str(cd.feature).split("·")[1]? str(cd.feature).split("·")[1].trim(): ""),
year: sanitizeYear(cd.feature), director: str(cd.director).replace(/^导演：/, "").trim(),
actors: str(cd.notice).replace(/^演员：/, "").trim(),
rating: cd.posterDTO && cd.posterDTO.reputation? cd.posterDTO.reputation: ""}, taskId);
if (r) { results.push(r); saved++;}
if (saved >= (chaoSeed ? 6 : 2)) break;
}
if (!results.length) return collectMeshPlatform(env, source, keyword, taskId);
return results;
}
function parseDurationSec(s) {
const parts = str(s).split(":").map((x) => parseInt(x, 10));
if (!parts.length || parts.some((x) =>!Number.isFinite(x))) return 0;
return parts.reduce((acc, x) => acc * 60 + x, 0);
}
const UGC_JUNK_RE = /(解说|一口气|预告|剪辑|混剪|盘点|吐槽|reaction|花絮|片花|reaction)/i;
let biliCookieCache = { at: 0, cookie: ""};
async function collectBilibiliSearch(env, source, keyword, taskId) {
if (!biliCookieCache.cookie || Date.now() - biliCookieCache.at > 3600000) {
const spi = await platformFetchJson("https://api.bilibili.com/x/frontend/finger/spi", { referer: "https://www.bilibili.com/", timeoutMs: 8000});
if (spi && spi.data && spi.data.b_3) biliCookieCache = { at: Date.now(), cookie: "buvid3=" + spi.data.b_3 + "; buvid4=" + (spi.data.b_4 || "")};
}
let data = await platformFetchJson(
"https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=" + encodeURIComponent(keyword) + "&page=1",
{ referer: "https://search.bilibili.com/", cookie: biliCookieCache.cookie, timeoutMs: 15000});
let list = data && data.data && Array.isArray(data.data.result)? data.data.result: [];
if (!list.length) {
data = await platformFetchJson(
"https://api.bilibili.com/x/web-interface/search/all/v2?keyword=" + encodeURIComponent(keyword) + "&page=1",
{ referer: "https://search.bilibili.com/", cookie: biliCookieCache.cookie, timeoutMs: 15000});
const groups = data && data.data && Array.isArray(data.data.result)? data.data.result: [];
const vg = groups.find((g) => g && g.result_type === "video");
list = vg && Array.isArray(vg.data)? vg.data: [];
}
const eps = [];
const chaoSeedB = isChaojuSeedWd(keyword);
for (const v of list) {
const title = stripTags(v.title || "").trim();
if (!title ||!v.bvid || UGC_JUNK_RE.test(title) || ADULT_BLOCK_RE.test(title + " " + str(v.description))) continue;
if (chaoSeedB && !isChaojuUgcTitle(title) && !isChaojuConcertTitle(title)) continue;
const cwY = (keyword.match(/^(19|20)(\d{2})年?春晚$/) || [])[0] ? keyword.slice(0, 4) : "";
const cwHit = cwY && title.includes(cwY) && /(春晚|春节联欢晚会)/.test(title);
// 官方账号短剧（2026-12-30《呱呱历险记》）：单集标题不含片名、只有 1-3 分钟，
// 作者是「片名+官方账号」才认；合集标题含片名且 >=5 分钟也认。成人/解说过滤照旧。
const officialAuthor = str(v.author).includes(keyword) && /官方/.test(str(v.author));
if (!title.includes(keyword) &&!titlesMatch(title, keyword) &&!cwHit &&!chaoSeedB &&!officialAuthor) continue;
const dur = parseDurationSec(v.duration);
if (cwHit ? dur < 1800 : chaoSeedB ? dur < 600 : (dur < 1200 &&!(titlesMatch(title, keyword) && dur >= 600) &&!(officialAuthor && dur >= 60) &&!(title.includes(keyword) && title.includes("合集") && dur >= 300))) continue;
eps.push({ name: (chaoSeedB || officialAuthor) ? title : cleanEpName(title.replace(keyword, "").replace(/[《》\[\]]/g, " ").trim(), "正片"),
url: "https://www.bilibili.com/video/" + v.bvid, dur, pic: str(v.pic)});
if (eps.length >= (chaoSeedB ? 20 : 8)) break;
}
if (!eps.length) return [];
if (chaoSeedB) { // B站潮剧每条独立成卡进分类，不合并成一张
const outB = [];
for (const e of eps) {
const rB = await savePlatformItem(env, source, { title: e.name, eps: [{ name: "正片", url: e.url }],
canonical: e.url, image_url: e.pic ? "https:" + e.pic.replace(/^https?:/, "") : "",
description: "B站潮剧长视频", media_type: "潮剧", year: "", director: "", actors: "", rating: "" }, taskId);
if (rB) outB.push(rB);
}
return outB;
}
const cwY2 = (keyword.match(/^(19|20)(\d{2})年?春晚$/) || [])[0] ? keyword.slice(0, 4) : "";
const r = await savePlatformItem(env, source, { title: cwY2 ? cwY2 + "年中央电视台春节联欢晚会" : keyword, eps,
canonical: "https://search.bilibili.com/all?keyword=" + encodeURIComponent(keyword),
image_url: eps[0].pic ? "https:" + eps[0].pic.replace(/^https?:/, "") : "",
description: "B站长视频（UGC 上传，标题含片名且时长较长）", media_type: "", year: cwY2, director: "", actors: "", rating: "" }, taskId);
return r? [r]: [];
}
async function collectAcfunSearch(env, source, keyword, taskId) {
const data = await platformFetchJson(
"https://www.acfun.cn/rest/pc-direct/search/video?keyword=" + encodeURIComponent(keyword) + "&cursor=0&count=20",
{ referer: "https://www.acfun.cn/", timeoutMs: 15000});
const list = data && Array.isArray(data.videoList)? data.videoList: [];
const eps = [];
for (const v of list) {
const title = stripTags(v.title || "").trim();
const id = v.id || v.contentId;
if (!title ||!id || UGC_JUNK_RE.test(title) || ADULT_BLOCK_RE.test(title + " " + str(v.decr))) continue;
const cwY = (keyword.match(/^(19|20)(\d{2})年?春晚$/) || [])[0] ? keyword.slice(0, 4) : "";
const cwHit = cwY && title.includes(cwY) && /(春晚|春节联欢晚会)/.test(title);
if (!title.includes(keyword) &&!titlesMatch(title, keyword) &&!cwHit) continue;
const dur = parseDurationSec(v.playDuration);
if (cwHit ? dur < 1800 : (dur < 600 &&!(titlesMatch(title, keyword) && dur >= 300))) continue;
eps.push({ name: cleanEpName(title.replace(keyword, "").replace(/[《》\[\]]/g, " ").trim(), "正片"),
url: "https://www.acfun.cn/v/ac" + id, pic: str(v.coverUrl)});
if (eps.length >= 8) break;
}
if (!eps.length) return [];
const cwY2 = (keyword.match(/^(19|20)(\d{2})年?春晚$/) || [])[0] ? keyword.slice(0, 4) : "";
const r = await savePlatformItem(env, source, { title: cwY2 ? cwY2 + "年中央电视台春节联欢晚会" : keyword, eps,
canonical: "https://www.acfun.cn/search?keyword=" + encodeURIComponent(keyword),
image_url: eps[0].pic, description: "AcFun 长视频（UGC 上传，标题含片名且时长较长）",
media_type: "", year: cwY2, director: "", actors: "", rating: "" }, taskId);
return r? [r]: [];
}
async function collectPlatformSearch(env, source, keyword, taskId) {
if (source.site_key === "youku") return []; // 2026-12-27 Lin 定删优酷：不再采
if (source.site_key === "bilibili") return collectBilibiliSearch(env, source, keyword, taskId);
if (source.site_key === "acfun") return collectAcfunSearch(env, source, keyword, taskId);
return collectMeshPlatform(env, source, keyword, taskId);
}
function decodePlayerUrl(u, encrypt) {
  let out = str(u).trim();
  try {
    if (encrypt === 1) out = decodeURIComponent(out);
    else if (encrypt === 2) out = decodeURIComponent(atob(out));
  } catch {}
  return out;
}
function parsePlayerAaaa(html) {
  const m = String(html || "").match(/player_aaaa\s*=\s*(\{[\s\S]*?\})\s*(?:<\/script>|;|\n)/);
  if (!m) return null;
  try {
    const d = JSON.parse(m[1]);
    const enc = Number(d.encrypt) || 0;
    return { from: str(d.from), url: decodePlayerUrl(d.url, enc), url_next: decodePlayerUrl(d.url_next, enc) };
  } catch { return null; }
}
async function fetchWebPlayLines(env, w) {
  if (!w || !isMaccmsWebItem(w) || isAdultWebMeta(w)) return null;
  const fetchedAt = w.play_fetched_at ? Date.parse(String(w.play_fetched_at).replace(" ", "T") + "Z") : 0;
  const ttl = w.play_url ? 7 * 86400e3 : 86400e3;
  if (fetchedAt && Date.now() - fetchedAt < ttl) {
    return w.play_url ? { from: w.play_from, url: w.play_url } : null;
  }
  try {
    const src = await env.DB.prepare("SELECT id,name,base_url,enabled FROM web_sources WHERE id=?").bind(w.source_id).first();
    if (!src || !src.enabled) return w.play_url ? { from: w.play_from, url: w.play_url } : null;
    const baseHost = new URL(src.base_url).hostname;
    const detailHost = new URL(w.canonical_url).hostname;
    if (detailHost !== baseHost && !detailHost.endsWith("." + baseHost)) return null;
    const page = await fetchPublicHtml(w.canonical_url, env);
    if (isAdultWebMeta(parseWebMetadata(page.html, page.finalUrl))) return null;
    // 详情页集数：/vod/play/id/<id>/sid/<组>/nid/<集>，同 sid+nid 去重（「立即播放」与第1集重复）
    const groups = new Map();
    for (const m of page.html.matchAll(/href=["']([^"']*(?:\/vod\/play\/id\/\d+\/sid\/(\d+)\/nid\/(\d+)(?:\.html)?|\/vodplay\/\d+-(\d+)-(\d+)\.html)[^"']*)["'][^>]*>([\s\S]{0,120}?)<\/a>/gi)) {
      const sid = m[2] || m[4], nid = Number(m[3] || m[5]);
      const name = stripTags(m[6]).replace(/[$#]/g, "").slice(0, 40);
      if (!groups.has(sid)) groups.set(sid, new Map());
      const eps = groups.get(sid);
      if (!eps.has(nid) || (name && !/立即播放|播放/.test(name))) eps.set(nid, { nid, name: name && !/立即播放/.test(name) ? name : "第" + nid + "集", href: decodeHtml(m[1]) });
    }
    const fromOut = [], urlOut = [];
    const sids = [...groups.keys()].sort((a, b) => Number(a) - Number(b)).slice(0, 3);
    for (const sid of sids) {
      const eps = [...groups.get(sid).values()].sort((a, b) => a.nid - b.nid).slice(0, 80);
      const got = new Map();
      // 奇数集播放页的 url_next 就是下一集，抓一半页面；4 路并行、批间稍停，放慢不打站
      const todo = eps.filter((e, i) => i % 2 === 0);
      for (let i = 0; i < todo.length; i += 4) {
        const batch = todo.slice(i, i + 4);
        const settled = await Promise.allSettled(batch.map(async (e) => {
          const playUrl = new URL(e.href, page.finalUrl).toString();
          if (new URL(playUrl).hostname !== detailHost) return;
          const pp = await fetchPublicHtml(playUrl, env);
          const pa = parsePlayerAaaa(pp.html);
          if (!pa) return;
          if (/^https?:\/\//i.test(pa.url) && /\.(?:m3u8|mp4)(?:[?#]|$)/i.test(pa.url)) got.set(e.nid, pa.url);
          const next = eps.find((x) => x.nid === e.nid + 1);
          if (next && /^https?:\/\//i.test(pa.url_next) && /\.(?:m3u8|mp4)(?:[?#]|$)/i.test(pa.url_next)) got.set(next.nid, pa.url_next);
        }));
        void settled;
        if (i + 4 < todo.length) await sleep(150);
      }
      const line = eps.filter((e) => got.has(e.nid)).map((e) => e.name + "$" + got.get(e.nid));
      if (line.length) {
        fromOut.push(sids.length > 1 ? src.name + sid : src.name);
        urlOut.push(line.join("#"));
      }
    }
    const playFrom = fromOut.join("$$$"), playUrl = urlOut.join("$$$");
    try {
      await env.DB.prepare("UPDATE web_items SET play_from=?, play_url=?, play_fetched_at=datetime('now') WHERE id=?")
        .bind(playFrom, playUrl.slice(0, 60000), w.id).run();
    } catch {}
    w.play_from = playFrom; w.play_url = playUrl;
    return playUrl ? { from: playFrom, url: playUrl } : null;
  } catch {
    return w.play_url ? { from: w.play_from, url: w.play_url } : null;
  }
}
// 白名单种子线（2026-12-30 Lin 报《呱呱历险记》只有 TMDB 资料卡、暂无可播放集）：
// 这类抖音 AI 短剧上游 MacCMS 源没有，B站官方账号有合集+单集，但单集 1-3 分钟、
// 合集 8 分 54 秒，都被 B站采集的时长门槛挡掉，且 CF 机房出口搜 B站被风控回空，
// 服务端采不到。按片名白名单补 B站官方线，播放器设备端直连取流（家里网络，已实证能播）；
// 只认精确片名、成人硬排除照旧，不裸搜「青蛙」防成人向恶搞混入。
const CURATED_BILI_LINES = {
  "呱呱历险记": [
    ["精彩合集", "BV1JjxQ6CEeS"],
    ["呱呱救援小队出击", "BV1CDxM6hErh"],
    ["鬣狗哄睡天团", "BV19tWj6hEiF"],
    ["鬣狗也获得了一支神笔", "BV1NskvzwENn"],
    ["神笔耗尽智取鬣狗", "BV13dkZzuE7p"],
    ["呱呱开拖拉机", "BV1YhCkzPEgr"],
    ["鬣狗特种部队团灭", "BV1NmCkzWEM1"],
  ],
};
function curatedBiliLine(vod) {
  const name = str(vod && vod.vod_name).trim();
  const eps = CURATED_BILI_LINES[name];
  if (!eps || ADULT_BLOCK_RE.test(name)) return null;
  return { from: "B站", url: eps.map(([n, bv]) => n + "$https://www.bilibili.com/video/" + bv).join("#") };
}
// 把网页源线路合并进详情（已有线路在前，网页线追加；同名线不重复，总数封顶 6）
async function appendWebPlayLines(env, vod, candidates, ctx, origin) {
  try {
    const seen = new Set(str(vod.vod_play_from).split("$$$").map((x) => x.trim()).filter(Boolean));
    const froms = [...seen], urls = vod.vod_play_url ? str(vod.vod_play_url).split("$$$") : [];
    let added = 0;
    const curated = curatedBiliLine(vod);
    if (curated && !seen.has(curated.from)) {
      seen.add(curated.from); froms.push(curated.from);
      urls.push(curated.url.split("#").map((c) => c + "?zxys=.mp4").join("#"));
      added++;
    }
    const usable = (candidates || []).filter((x) => !isYoutubeWebItem(x) && !isYoukuWebItem(x) && (isMaccmsWebItem(x) || (isPanWebItem(x) && x.play_url) || isPlatformWebItem(x)));
    const tgByKey = new Map();
    for (const w of usable.filter(isPanWebItem)) {
      const key = panTitleKey(w.title) || w.canonical_url;
      // 同片网盘条目只留一份：云盘智搜（带有效检测）优先于 TG 旧帖
      const pid = (isWpzsouWebItem(w) ? 1e15 : 0) + Number((str(w.canonical_url).match(/(\d+)$/) || [])[1] || 0);
      const prev = tgByKey.get(key);
      if (!prev || pid > prev.pid) tgByKey.set(key, { w, pid });
    }
    const ordered = [...[...tgByKey.values()].sort((a, b) => b.pid - a.pid).map((x) => x.w),
                     ...usable.filter((x) => isPlatformWebItem(x)),
                     ...usable.filter((x) => !isPanWebItem(x) && !isPlatformWebItem(x))].slice(0, 10);
    // 网页线并行抓+单源限4.5秒：慢源跳过先出详情，后台抓完存缓存下次直接出
    const fetched = await Promise.all(ordered.map(async (w) => {
      if (isPanWebItem(w) || isPlatformWebItem(w)) return isAdultWebMeta(w) ? null : { from: w.play_from, url: w.play_url };
      const p = fetchWebPlayLines(env, w);
      if (ctx && ctx.waitUntil) ctx.waitUntil(p.catch(() => {}));
      const r = await raceTimeout(p, 1200, "__timeout__");
      if (r === "__timeout__") { vod._degraded = 1; return w.play_url ? { from: w.play_from, url: w.play_url } : null; }
      return r;
    }));
    for (let oi = 0; oi < ordered.length; oi++) {
      const lines = fetched[oi];
      if (!lines) continue;
      const lf = lines.from.split("$$$"), lu = lines.url.split("$$$");
      lu.forEach((u, i) => {
        const from = (lf[i] || "网页线").trim();
        const isPanFrom = /^(阿里云盘|夸克网盘|百度网盘)$/.test(from);
        if (!u.trim() || isYoukuLine(from, u) || (seen.has(from) && !isPanFrom) || froms.length >= 12) return;
        // iOS 老版 parsePlayUrl 只保留含 .m3u8/.mp4 的线路（有直链线时 watch/分享线全被过滤，
        // 给这类集数地址加 zxys=.mp4 查询参数绕过过滤
        // （# 是集数分隔符不能用片段），watch/分享站忽略未知参数，链接本身不变。
        const outU = (/^(阿里云盘|夸克网盘|夸克转码|百度网盘|爱奇艺|腾讯视频|优酷|芒果TV|B站|AcFun)$/.test(from))
          ? u.split("#").map((chunk) => {
              const d = chunk.indexOf("$"); if (d < 0) return chunk;
              const epUrl = chunk.slice(d + 1);
              return /\.(?:m3u8|mp4)/i.test(epUrl) ? chunk : chunk + (epUrl.includes("?") ? "&" : "?") + "zxys=.mp4";
            }).join("#")
          : u;
        seen.add(from); froms.push(from); urls.push(outU); added++;
      });
    }
    if (added) {
      vod.vod_play_from = froms.join("$$$");
      vod.vod_play_url = urls.join("$$$");
      vod.vod_remarks = str(vod.vod_remarks).replace(/\s*·?\s*暂无(播放源|可用线路)/g, "").trim();
    }
  } catch {}
  return vod;
}

async function saveWebItem(env, sourceId, url, meta) {
  await env.DB.prepare(`INSERT INTO web_items (source_id,canonical_url,title,description,image_url,site_name,media_type,year,director,actors,duration,rating,raw_json,collected_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,datetime('now'),datetime('now')) ON CONFLICT(source_id,canonical_url) DO UPDATE SET title=excluded.title,description=excluded.description,image_url=excluded.image_url,site_name=excluded.site_name,media_type=excluded.media_type,year=excluded.year,director=excluded.director,actors=excluded.actors,duration=excluded.duration,rating=excluded.rating,raw_json=excluded.raw_json,matched_source_id=NULL,matched_vod_id='',matched_at=NULL,collected_at=datetime('now'),updated_at=datetime('now') WHERE web_items.title IS NOT excluded.title OR web_items.description IS NOT excluded.description OR web_items.image_url IS NOT excluded.image_url OR web_items.year IS NOT excluded.year OR web_items.director IS NOT excluded.director OR web_items.actors IS NOT excluded.actors OR web_items.rating IS NOT excluded.rating`)
    .bind(sourceId, url, meta.title, meta.description, meta.image_url, meta.site_name, meta.media_type, sanitizeYear(meta.year), meta.director, meta.actors, String(meta.duration || '').slice(0, 80), String(meta.rating || '').slice(0, 40), JSON.stringify(meta.raw || {}).slice(0, 12000)).run();
}
async function collectOneWebUrl(env, source, url, taskId, keyword) {
  const u = new URL(url); const base = new URL(source.base_url);
  if (u.hostname !== base.hostname && !u.hostname.endsWith('.' + base.hostname)) throw new Error('导入网址必须属于该采集源域名');
  const page = await fetchPublicHtml(url, env); const finalHost = new URL(page.finalUrl).hostname;
  if (finalHost !== base.hostname && !finalHost.endsWith('.' + base.hostname)) throw new Error('网页重定向到了采集源域名之外，已拒绝');
  const meta = parseWebMetadata(page.html, page.finalUrl);
  if (!meta.title) throw new Error('页面未发现可识别的标题元数据');
  meta.title = meta.title.replace(/详情介绍[\s\S]*$/, '').trim() || meta.title;
  if (meta.site_name) meta.title = meta.title.replace(new RegExp("\\s*[-—|]\\s*" + meta.site_name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*$"), "").trim() || meta.title;
  if (isAdultWebMeta(meta)) throw new Error('命中成人/伦理/三级/色情/情色硬排除，未入库');
  // 关键词搜索相关性：标题不含关键词的（搜索页侧栏推荐等）不入库
  if (keyword) { const norm = (t) => String(t || '').replace(/[\s\-—_·:：,，.。!！?？《》「」『』()（）\[\]]/g, ''); if (!norm(meta.title).includes(norm(keyword))) throw new Error('与关键词不相关，未入库：' + meta.title); }
  await saveWebItem(env, source.id, page.finalUrl, meta);
  // 采完顺手匹配一次可播条目并记下，App 首页/详情直接出合并卡
  try {
    const w = await env.DB.prepare("SELECT * FROM web_items WHERE source_id=? AND canonical_url=?").bind(source.id, page.finalUrl).first();
    if (w) await findMatchedItem(env, w);
  } catch {}
  await env.DB.prepare("INSERT INTO collection_logs (task_id,source_id,url,status,title,message) VALUES (?,?,?,'success',?,'网页资料已更新')").bind(taskId, source.id, page.finalUrl, meta.title).run();
  return { url: page.finalUrl, title: meta.title };
}
// 任务/日志原因中文化：英文原始错误翻成人话，原文保留在括号里方便排查
function zhReason(msg) {
  let m = str(msg).trim();
  const rules = [
    [/the operation was aborted|aborterror|aborted/i, '请求超时被中断（下轮自动重试）'],
    [/timeout|timed out/i, '请求超时（下轮自动重试）'],
    [/fetch failed|network|econnreset|socket/i, '网络连接失败（下轮自动重试）'],
    [/http\s*403|status\s*403/i, '对方站拒绝访问（403，可能被风控）'],
    [/http\s*404|status\s*404/i, '对方站页面不存在（404）'],
    [/http\s*5\d\d|status\s*5\d\d/i, '对方站服务器错误（5xx，下轮自动重试）'],
    [/search failed/i, '搜索采集失败'],
  ];
  for (const [re, zh] of rules) if (re.test(m)) return zh + '（原文：' + m.slice(0, 200) + '）';
  return m;
}
async function runWebTask(env, taskId) {
  const task = await env.DB.prepare("SELECT * FROM collection_tasks WHERE id=?").bind(taskId).first(); if (!task || task.status === 'success') return;
  await env.DB.prepare("UPDATE collection_tasks SET status='running',started_at=datetime('now'),attempts=attempts+1 WHERE id=?").bind(taskId).run();
  try {
    const payload = JSON.parse(task.payload || '{}'); const source = await env.DB.prepare('SELECT * FROM web_sources WHERE id=?').bind(task.source_id).first(); if (!source || !source.enabled) throw new Error('采集源不存在或已停用');
    let urls = payload.urls || [];
    if (task.task_type === 'search') {
      if (!source.search_url_template || !payload.keyword) throw new Error('该来源未配置关键词搜索 URL 模板');
      if (ADULT_BLOCK_RE.test(payload.keyword)) throw new Error('成人/伦理/三级/色情/情色关键词不采集');
      const searchUrl = source.search_url_template.replace(/\{keyword\}/g, encodeURIComponent(payload.keyword)).replace(/\{page\}/g, '1');
      const searchHost = new URL(searchUrl).hostname; const sourceHost = new URL(source.base_url).hostname;
      if (searchHost !== sourceHost && !searchHost.endsWith('.' + sourceHost)) throw new Error('搜索 URL 必须属于采集源域名');
      if (PLATFORM_DEFS[source.site_key]) {
        const pfResults = await collectPlatformSearch(env, source, payload.keyword, taskId);
        if (!pfResults.length) throw new Error('该平台没有采到相关专辑/长视频');
        await env.DB.prepare("UPDATE web_sources SET last_collect_at=datetime('now'),last_error='',updated_at=datetime('now') WHERE id=?").bind(source.id).run();
        await env.DB.prepare("UPDATE collection_tasks SET status='success',finished_at=datetime('now'),error='' WHERE id=?").bind(taskId).run();
        invalidateListCaches();
        return;
      }
      if (source.site_key === 'wpzsou' || sourceHost === 'wpzsou.com') {
        const wpzResults = await collectWpzsouSearch(env, source, payload.keyword, taskId);
        if (!wpzResults.length) throw new Error('云盘智搜没有采到可用的网盘分享');
        await env.DB.prepare("UPDATE web_sources SET last_collect_at=datetime('now'),last_error='',updated_at=datetime('now') WHERE id=?").bind(source.id).run();
        await env.DB.prepare("UPDATE collection_tasks SET status='success',finished_at=datetime('now'),error='' WHERE id=?").bind(taskId).run();
        invalidateListCaches();
        return;
      }
      const page = await fetchPublicHtml(searchUrl, env); const finalSearchHost = new URL(page.finalUrl).hostname;
      if (finalSearchHost !== sourceHost && !finalSearchHost.endsWith('.' + sourceHost)) throw new Error('搜索页重定向到了采集源域名之外');
      if (source.site_key === 'telegram' || new URL(source.base_url).hostname === 't.me') {
        const tgResults = await collectTelegramSearch(env, source, page.html, payload.keyword, taskId);
        if (!tgResults.length) throw new Error('TG频道没有采到相关网盘资料');
        await env.DB.prepare("UPDATE web_sources SET last_collect_at=datetime('now'),last_error='',updated_at=datetime('now') WHERE id=?").bind(source.id).run();
        await env.DB.prepare("UPDATE collection_tasks SET status='success',finished_at=datetime('now'),error='' WHERE id=?").bind(taskId).run();
        invalidateListCaches();
        return;
      }
      const links = [...page.html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
      // 详情链接识别：原有 .html/.shtml、/v_、/x/cover/、/v/，另认 TMDB 式 /(tv|movie)/<纯数字>(-slug)?(?query|#hash|结尾)（/person/<数字>、/tv/<数字>/season/1 子页不认）；同域名限制保留。先保序去重再截 30，避免海报+标题重复链接占名额。
      // 排除导航/分类/留言/播放页（MacCMS 站搜索页满是这类 .html 链接，采进来全是垃圾卡）
      urls = [...new Set(links.map(m => { try { return new URL(decodeHtml(m[1]), page.finalUrl).toString(); } catch { return ''; } }).filter(x => x && new URL(x).hostname === new URL(source.base_url).hostname && !/(?:\/gbook(?:[/?#]|$)|\/label\/|\/map\/|\/vod\/type\/|\/vod\/search|\/vod\/play\/|\/vodtype\/|\/vodsearch\/|\/vodplay\/|\/search(?:[/?#]|$))/i.test(x) && /(?:\.(?:html?|shtml)(?:[?#]|$)|\/v_|\/x\/cover\/|\/v\/|\/(?:tv|movie)\/\d+(?:-[^/?#]+)?(?:[?#]|$))/i.test(x)))].slice(0, 30);
      if (!urls.length) throw new Error('搜索页没有识别到详情页链接；可改用批量网址导入');
    }
    // 单次执行最多采 20 个网址（Worker 子请求预算），剩余自动排成新任务由 Cron 继续，避免 100 条一口气打爆。
    const allUrls = [...new Set(urls.map((x) => str(x).trim()).filter(Boolean))].slice(0, 100);
    const batch = allUrls.slice(0, 20); const rest = allUrls.slice(20);
    if (rest.length) await env.DB.prepare("INSERT INTO collection_tasks (source_id,task_type,payload) VALUES (?,'import',?)").bind(source.id, JSON.stringify({ urls: rest, keyword: payload.keyword || '' })).run();
    const results = []; for (const u of batch) { try { results.push(await collectOneWebUrl(env, source, u, taskId, payload.keyword || '')); } catch (e) { await env.DB.prepare("INSERT INTO collection_logs (task_id,source_id,url,status,message) VALUES (?,?,?,'failed',?)").bind(taskId, source.id, String(u).slice(0, 2000), zhReason(e.message || e).slice(0, 1000)).run(); } await sleep(250); }
    if (!results.length && !rest.length) throw new Error('本任务没有成功采集到影视资料');
    await env.DB.prepare("UPDATE web_sources SET last_collect_at=datetime('now'),last_error='',updated_at=datetime('now') WHERE id=?").bind(source.id).run();
    await env.DB.prepare("UPDATE collection_tasks SET status='success',finished_at=datetime('now'),error='' WHERE id=?").bind(taskId).run();
    invalidateListCaches();
  } catch (e) {
    const msg = String(e.message || e).slice(0, 1000);
    // 确定性无结果（该词该源就是没采到/没链接/被硬排除）重试也不会变，直接 failed 不回队列；
    // 只有网络超时/5xx 等暂时性失败才按 attempts 重试。旧逻辑把无结果也回队列，
    // 2026-12-27 实查 cf3 积压 queued 1084 条、备用 525 条，维护每轮只跑 2 条永远清不完，
    // 还堵住新导入任务。成人硬排除不变。
    const terminal = /没有采到|没有识别到详情页链接|没有成功采集到|不采集|未配置|域名之外|不存在或已停用|未入库/.test(msg);
    const zh = zhReason(msg);
    const nextStatusSql = terminal ? "'failed'" : "CASE WHEN attempts<max_attempts THEN 'queued' ELSE 'failed' END";
    await env.DB.prepare("UPDATE collection_tasks SET status=" + nextStatusSql + ",error=?,finished_at=datetime('now') WHERE id=?").bind(zh, taskId).run();
    if (task.source_id) await env.DB.prepare('UPDATE web_sources SET last_error=? WHERE id=?').bind(zh, task.source_id).run();
    // 失败也写一条日志：带站名靠 source_id 关联、剧名/关键词进 title，后台一眼看出哪个站搜什么失败
    try {
      const pl = JSON.parse(task.payload || '{}');
      const kwTitle = str(pl.keyword || (Array.isArray(pl.urls) ? pl.urls[0] : '') || '').slice(0, 200);
      await env.DB.prepare("INSERT INTO collection_logs (task_id,source_id,url,status,title,message) VALUES (?,?,?,'failed',?,?)")
        .bind(taskId, task.source_id || 0, '', kwTitle, zh.slice(0, 1000)).run();
    } catch {}
  }
}
async function queueWebTask(env, ctx, sourceId, type, payload) {
  const r = await env.DB.prepare("INSERT INTO collection_tasks (source_id,task_type,payload) VALUES (?,?,?)").bind(sourceId, type, JSON.stringify(payload)).run();
  const id = r.meta.last_row_id; if (ctx && ctx.waitUntil) ctx.waitUntil(runWebTask(env, id));
  return { task_id: id, status: 'queued' };
}

// 播放器搜索自动采网页资料（2026-12-18 Lin 追加）：带 wd 搜索时后台异步对已启用网页源
// 按关键词各采一遍，不拖慢搜索返回；同词同源 24 小时内只采一次（查任务表去重，守 D1/CF 额度）；
// 成人词不采。采到的资料下次搜索/详情自动合并大海报（runWebTask 成功后清列表缓存）。
const autoCollectCache = new Map();
async function autoCollectWebOnSearch(env, ctx, keyword, opts) {
  const kw = str(keyword).trim().slice(0, 100);
  if (kw.length < 2 || ADULT_BLOCK_RE.test(kw)) return;
  const miss = !!(opts && opts.miss);
  if (!miss && Date.now() - (autoCollectCache.get(kw) || 0) < 86400000) return; // 同词 24h 内不重复查库/排任务
  autoCollectCache.set(kw, Date.now());
  if (autoCollectCache.size > 200) autoCollectCache.clear();
  if (await d1BudgetExceeded(env)) return; // D1 护栏：当天用量过 70% 不排可选采集任务（搜索本身照常）
  let sources = [];
  try {
    const res = await env.DB.prepare(
      "SELECT id,site_key FROM web_sources WHERE enabled=1 AND search_url_template <> '' ORDER BY CASE WHEN site_key IN ('iqiyi','qq','mgtv','acfun','bilibili','wpzsou','telegram') THEN 0 ELSE 1 END, id LIMIT " + (miss ? 8 : 16)
    ).all();
    sources = res.results || [];
  } catch { return; }
  for (const src of sources) {
    // 搜春晚时网盘源额外采「历年春晚合集」（1983-2023 整场合集，补上游缺的年份）
    const kws = (isChunwanWd(kw) && (src.site_key === 'telegram' || src.site_key === 'wpzsou') && kw !== '历年春晚合集')
      ? [kw, '历年春晚合集']
      : (kw === '潮剧' && (src.site_key === 'iqiyi' || src.site_key === 'bilibili'))
        ? [kw, '潮剧全剧', '潮剧演唱会', '广东潮剧院', ...CHAOJU_CLASSICS] : [kw]; // 搜潮剧顺带批量采剧名种子，只扩爱奇艺+B站守 D1
    for (const k of kws) {
      try {
        // 网盘分享死得快：TG/智搜同词 12 小时重采换新分享（2026-12-23 D1降读由6小时放宽），其余源仍 24 小时守额度
        const win = miss ? '-6 hours' : ((src.site_key === 'telegram' || src.site_key === 'wpzsou') ? '-12 hours' : '-24 hours'); // 搜不到补采：6h内同源同词不重复排，任务表去重守D1
        const payload = JSON.stringify({ keyword: k });
        const recent = await env.DB.prepare(
          "SELECT id FROM collection_tasks WHERE source_id=? AND task_type='search' AND payload=? AND created_at > datetime('now',?) LIMIT 1"
        ).bind(src.id, payload, win).first();
        if (recent) continue;
        await queueWebTask(env, ctx, src.id, "search", { keyword: k });
      } catch {}
    }
  }
}

// 搜不到/少结果自动补采（2026-12-31 Lin 选）：结果<3 或无同名正剧时后台深补——
// MacCMS 各源翻深页 + 去季/年份变体词再搜 + 网页/平台/网盘源按6h窗口重排；不拖慢本次返回。
// 限频：同词6h一次（内存+任务表双去重）；成人词不采，入库仍走各源硬排除。
const missBackfillCache = new Map();
let missBudget = { hour: 0, hourCount: 0, day: 0, dayCount: 0 }; // 全局限量：每小时4词、每天20词（单isolate近似，任务表6h去重兜底）
function maybeBackfillMiss(env, ctx, wd, page, q) {
  const kw = str(wd).trim().slice(0, 100);
  if (!kw || page !== 1 || kw.length < 2 || ADULT_BLOCK_RE.test(kw)) return;
  const list = (q && q.list) || [];
  if ((q && q.total || 0) >= 3 && list.some((v) => titlesMatch(v.vod_name || "", kw))) return;
  if (Date.now() - (missBackfillCache.get(kw) || 0) < 21600000) return;
  const nowH = Math.floor(Date.now() / 3600000), nowD = Math.floor(Date.now() / 86400000);
  if (missBudget.hour !== nowH) missBudget = { ...missBudget, hour: nowH, hourCount: 0 };
  if (missBudget.day !== nowD) missBudget = { ...missBudget, day: nowD, dayCount: 0 };
  if (missBudget.hourCount >= 4 || missBudget.dayCount >= 20) return; // 超预算本轮不补，普通搜索照常
  missBudget.hourCount++; missBudget.dayCount++;
  missBackfillCache.set(kw, Date.now());
  if (missBackfillCache.size > 200) missBackfillCache.clear();
  // D1 护栏：当天用量过 70% 不做深补采（runD1Job 里判断），用量单独记 auto_miss
  const run = runD1Job(env, "auto_miss", true, async (e) => {
    try { await searchUpstream(e, kw, { deep: true }); } catch {}
    const variant = coreTitle(kw);
    if (variant && variant !== kw && variant.length >= 2 && !ADULT_BLOCK_RE.test(variant)) {
      try { await searchUpstream(e, variant, { deep: true }); } catch {}
    }
    try { await autoCollectWebOnSearch(e, ctx, kw, { miss: true }); } catch {}
    invalidateListCaches();
  });
  if (ctx && ctx.waitUntil) ctx.waitUntil(run.catch(() => {}));
}

// 2026-12-28 Lin 定潮剧慢慢加到 500：每 3 天一批 8 个剧名种子轮转采（爱奇艺+B站），
// 潮剧卡数到 500 停；游标/上次时间存 settings，D1 只多几行写，成人过滤走原路不变。
async function growChaojuBatch(env) {
  try {
    const rows = await env.DB.prepare("SELECT key, value, updated_at FROM settings WHERE key IN ('chaoju_grow_cursor','chaoju_grow_at')").all();
    const m = {}; for (const r of rows.results || []) m[r.key] = r;
    const last = m.chaoju_grow_at ? Date.parse(String(m.chaoju_grow_at.value).replace(' ', 'T') + 'Z') : 0;
    if (last && Date.now() - last < 3 * 86400000) return;
    const cnt = await env.DB.prepare("SELECT COUNT(*) AS n FROM web_items WHERE media_type='潮剧' AND play_url<>''").first();
    if (cnt && Number(cnt.n) >= 500) return;
    const srcs = await env.DB.prepare("SELECT id FROM web_sources WHERE enabled=1 AND site_key IN ('iqiyi','bilibili') ORDER BY id").all();
    if (!(srcs.results || []).length) return;
    let cursor = parseInt(m.chaoju_grow_cursor && m.chaoju_grow_cursor.value, 10) || 0;
    const seeds = ['潮剧全剧', '广东潮剧院', '潮剧演唱会', ...CHAOJU_CLASSICS];
    for (let i = 0; i < 8; i++) {
      const kw = seeds[(cursor + i) % seeds.length];
      for (const src of srcs.results) {
        const payload = JSON.stringify({ keyword: kw });
        const recent = await env.DB.prepare("SELECT id FROM collection_tasks WHERE source_id=? AND task_type='search' AND payload=? AND created_at > datetime('now','-3 days') LIMIT 1").bind(src.id, payload).first();
        if (!recent) await env.DB.prepare("INSERT INTO collection_tasks (source_id,task_type,payload) VALUES (?,'search',?)").bind(src.id, payload).run();
      }
    }
    cursor = (cursor + 8) % seeds.length;
    await env.DB.batch([
      env.DB.prepare("INSERT INTO settings (key,value,updated_at) VALUES ('chaoju_grow_cursor',?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')").bind(String(cursor)),
      env.DB.prepare("INSERT INTO settings (key,value,updated_at) VALUES ('chaoju_grow_at',datetime('now'),datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')"),
    ]);
  } catch {}
}
async function runWebMaintenance(env) {
  // 日志清理：每天只跑一次（DELETE 全表扫日志表，每 30 分钟跑太烧 D1 读）
  if (Math.floor(Date.now() / (30 * 60 * 1000)) % 48 === 0) try { await env.DB.batch([
    env.DB.prepare("DELETE FROM sync_logs WHERE started_at < datetime('now','-30 days')"),
    env.DB.prepare("DELETE FROM collection_logs WHERE created_at < datetime('now','-30 days')"),
    env.DB.prepare("DELETE FROM collection_tasks WHERE status IN ('success','failed') AND created_at < datetime('now','-30 days')"),
  ]); } catch {}
  // 卡死的 running 任务（Worker 中途被杀）超过 30 分钟放回队列，避免永远堵住。
  try { await env.DB.prepare("UPDATE collection_tasks SET status='queued' WHERE status='running' AND started_at IS NOT NULL AND datetime(started_at, '+30 minutes') <= datetime('now')").run(); } catch {}
  // 每轮最多处理 2 个待办任务（每任务最多 20 网址），避免单次 Cron 占满 Worker 子请求预算。
  await growChaojuBatch(env); // 潮剧渐进扩充排任务（3天一批，内部自限频）
  const pending = await env.DB.prepare("SELECT id FROM collection_tasks WHERE status='queued' ORDER BY attempts ASC, id ASC LIMIT 2").all();
  for (const row of (pending.results || [])) await runWebTask(env, row.id);
  // 到期来源按已入库详情页 URL 做轻量复查；每轮最多新建 2 个来源任务。
  const due = await env.DB.prepare("SELECT s.id FROM web_sources s WHERE s.enabled=1 AND COALESCE(s.site_key,'generic') NOT IN ('iqiyi','qq','youku','mgtv','bilibili','acfun','wpzsou','telegram') AND (s.last_collect_at IS NULL OR datetime(s.last_collect_at, '+' || s.interval_minutes || ' minutes') <= datetime('now')) AND EXISTS (SELECT 1 FROM web_items w WHERE w.source_id=s.id) AND NOT EXISTS (SELECT 1 FROM collection_tasks t WHERE t.source_id=s.id AND t.status IN ('queued','running')) ORDER BY COALESCE(s.last_collect_at,'1970-01-01') LIMIT 2").all();
  for (const row of (due.results || [])) {
    const urls = await env.DB.prepare('SELECT canonical_url FROM web_items WHERE source_id=? ORDER BY updated_at ASC LIMIT 5').bind(row.id).all();
    const list = (urls.results || []).map(x => x.canonical_url);
    if (list.length) { const r = await env.DB.prepare("INSERT INTO collection_tasks (source_id,task_type,payload) VALUES (?,'import',?)").bind(row.id, JSON.stringify({urls:list})).run(); await runWebTask(env,r.meta.last_row_id); }
  }
}

async function handleAdmin(env, req, url, ctx) {
  const auth = await adminAuth(env, req);
  if (!auth.ok) return json({ error: auth.msg }, auth.status);
  requireDb(env);
  const path = url.pathname;
  const method = req.method.toUpperCase();


  if (path === "/api/admin/d1-usage" && method === "GET") {
    // 先把本 isolate 攒的账落盘，再回当天累计（UTC 日）
    await flushD1Usage(env, userD1Meter, "user", false);
    d1UsageCache = { at: 0, value: null };
    const u = await getD1Usage(env);
    const lim = d1Limits(rawEnvOf(env));
    return json({ ...u, limits: lim, guard_ratio: D1_GUARD_RATIO, guard_active: u.reads >= lim.reads * D1_GUARD_RATIO || u.writes >= lim.writes * D1_GUARD_RATIO,
      note: "近似值：用户请求按 isolate 攒账、最多晚 10 分钟入账；以 Cloudflare 后台 D1 指标为准" });
  }
  if (path === "/api/admin/check-plays" && method === "POST") {
    const b = await readJsonBody(req);
    return json(await runPlayChecks(env, b.limit));
  }
  if (path === "/api/admin/web-sources" && method === "GET") {
    const r = await env.DB.prepare('SELECT * FROM web_sources ORDER BY id DESC').all(); return json({ sources: r.results || [] });
  }
  if (path === "/api/admin/web-sources" && method === "POST") {
    const b = await readJsonBody(req); const name = str(b.name).trim(); const base = str(b.base_url).trim();
    if (!name || !base) return json({ error: '来源名称和网站主页必填' }, 400);
    const bad = validateUpstreamUrl(base, env); if (bad) return json({ error: bad }, 400);
    if (!(b.rights_confirmed === true || b.rights_confirmed === 1)) return json({ error: '请确认你有权采集该网站公开资料' }, 400);
    let normalized; let siteKey = str(b.site_key || 'generic'); let tpl = str(b.search_url_template);
    try { const u = new URL(base);
      const tgM = u.hostname === 't.me' ? u.pathname.match(/^\/s\/([A-Za-z0-9_]+)/) : null;
      if (tgM) { normalized = 'https://t.me/s/' + tgM[1]; siteKey = 'telegram'; if (!tpl) tpl = normalized + '?q={keyword}'; }
      else if (u.hostname === 'wpzsou.com') { normalized = 'https://wpzsou.com'; siteKey = 'wpzsou'; if (!tpl) tpl = 'https://wpzsou.com/search?q={keyword}'; }
      else if (/(^|\.)youtube\.com$/i.test(u.hostname)) { return json({ error: 'YouTube 源已移除，不再添加' }, 400); }
      else if (/(^|\.)douyin\.com$/i.test(u.hostname)) { return json({ error: '抖音接不了：机房出口被风控、短视频成人过滤保证不了，进不了搜索线路' }, 400); }
      else if (/(^|\.)iqiyi\.com$/i.test(u.hostname)) { normalized = 'https://iqiyi.com'; siteKey = 'iqiyi'; if (!tpl) tpl = 'https://so.iqiyi.com/so/q_{keyword}'; }
      else if (/(^|\.)qq\.com$/i.test(u.hostname)) { normalized = 'https://qq.com'; siteKey = 'qq'; if (!tpl) tpl = 'https://v.qq.com/x/search/?q={keyword}'; }
      else if (/(^|\.)youku\.com$/i.test(u.hostname)) { normalized = 'https://youku.com'; siteKey = 'youku'; if (!tpl) tpl = 'https://search.youku.com/api/search?keyword={keyword}'; }
      else if (/(^|\.)mgtv\.com$/i.test(u.hostname)) { normalized = 'https://mgtv.com'; siteKey = 'mgtv'; if (!tpl) tpl = 'https://so.mgtv.com/so/k-{keyword}'; }
      else if (/(^|\.)bilibili\.com$/i.test(u.hostname)) { normalized = 'https://bilibili.com'; siteKey = 'bilibili'; if (!tpl) tpl = 'https://search.bilibili.com/all?keyword={keyword}'; }
      else if (/(^|\.)acfun\.cn$/i.test(u.hostname)) { normalized = 'https://acfun.cn'; siteKey = 'acfun'; if (!tpl) tpl = 'https://www.acfun.cn/search?keyword={keyword}'; }
      else normalized = u.origin;
    } catch { return json({ error: '网站主页 URL 无效' }, 400); }
    const badTpl = validateSearchTemplate(tpl, normalized, env); if (badTpl) return json({ error: badTpl }, 400);
    // 通用站先探 MacCMS provide 接口：认出来直接当播放源入库，搜索现搜+详情线路自动跟上
    // （2026-12-24 电影天堂 dyttzy.tv 被猜成 vodsearch 模板 404、加了没进线路的教训）
    // 只在模板是前端猜的 vodsearch 式（或没填）时才探：用户明确填了搜索模板就是要当网页源采，
    // 同站就算有 provide 接口也不能劫持（小宝式网页线路、假网页源 smoke 13 项连锁挂的根因，2026-12-29）
    const guessedTpl = !tpl || /\/vodsearch\/-+\.html\?wd=\{keyword\}$/.test(tpl);
    if (siteKey === 'generic' && guessedTpl) {
      try {
        const apiUrl = normalized + '/api.php/provide/vod/';
        const probe = await fetchUpstreamJson(apiUrl + '?ac=list&at=json', env, { timeoutMs: 8000, attempts: 1 });
        if (probe && Number(probe.code) === 1 && Array.isArray(probe.list) && probe.list.length
          && Array.isArray(probe.class) && probe.class.length
          && probe.list.some((x) => x && (x.vod_id !== undefined) && str(x.vod_name).trim())) {
          const exist = await env.DB.prepare('SELECT * FROM sources WHERE api_url=?').bind(apiUrl).first();
          if (exist) {
            if (!exist.enabled) await env.DB.prepare("UPDATE sources SET enabled=1,updated_at=datetime('now') WHERE id=?").bind(exist.id).run();
            return json({ source: { ...exist, enabled: 1 }, note: '认出来是 MacCMS 播放源，已启用，进搜索和线路了' }, 201);
          }
          const r = await env.DB.prepare('INSERT INTO sources (name,api_url,kind,enabled,page_size,rights_confirmed_at) VALUES (?,?,?,?,20,?)')
            .bind(name.slice(0, 160), apiUrl, 'maccms', b.enabled === false ? 0 : 1, new Date().toISOString()).run();
          return json({ source: await env.DB.prepare('SELECT * FROM sources WHERE id=?').bind(r.meta.last_row_id).first(), note: '认出来是 MacCMS 播放源，已加进搜索和线路' }, 201);
        }
      } catch {}
    }
    try { const r = await env.DB.prepare('INSERT INTO web_sources (name,site_key,base_url,search_url_template,enabled,interval_minutes,rights_confirmed_at) VALUES (?,?,?,?,?,?,datetime(\'now\'))').bind(name.slice(0,160), siteKey.slice(0,40), normalized, tpl.slice(0,2000), b.enabled === false ? 0 : 1, clampInt(b.interval_minutes,1440,60,10080)).run(); return json({ source: await env.DB.prepare('SELECT * FROM web_sources WHERE id=?').bind(r.meta.last_row_id).first() },201); } catch (e) { return json({ error: '来源保存失败（可能已存在）：' + e.message },400); }
  }
  const webSourceMatch = path.match(/^\/api\/admin\/web-sources\/(\d+)$/);
  if (webSourceMatch) {
    const sid = Number(webSourceMatch[1]);
    const existing = await env.DB.prepare('SELECT * FROM web_sources WHERE id=?').bind(sid).first();
    if (!existing) return json({ error: '网页采集源不存在' },404);
    if (method === 'PATCH' || method === 'PUT') {
      const b = await readJsonBody(req); const sets=[]; const vals=[];
      if (b.name !== undefined) { if (!str(b.name).trim()) return json({error:'来源名称不能为空'},400); sets.push('name=?'); vals.push(str(b.name).trim().slice(0,160)); }
      if (b.search_url_template !== undefined) { const badTpl = validateSearchTemplate(b.search_url_template, existing.base_url, env); if (badTpl) return json({error:badTpl},400); sets.push('search_url_template=?'); vals.push(str(b.search_url_template).slice(0,2000)); }
      if (b.enabled !== undefined) { sets.push('enabled=?'); vals.push(b.enabled ? 1 : 0); }
      if (b.interval_minutes !== undefined) { sets.push('interval_minutes=?'); vals.push(clampInt(b.interval_minutes,1440,60,10080)); }
      if (sets.length) { vals.push(sid); await env.DB.prepare('UPDATE web_sources SET '+sets.join(',')+",updated_at=datetime('now') WHERE id=?").bind(...vals).run(); }
      return json({source:await env.DB.prepare('SELECT * FROM web_sources WHERE id=?').bind(sid).first()});
    }
    if (method === 'DELETE') { await env.DB.batch([env.DB.prepare('DELETE FROM web_items WHERE source_id=?').bind(sid), env.DB.prepare('DELETE FROM collection_tasks WHERE source_id=?').bind(sid), env.DB.prepare('DELETE FROM web_sources WHERE id=?').bind(sid)]); return json({deleted:sid}); }
  }
  if (path === "/api/admin/web-import" && method === "POST") {
    const b = await readJsonBody(req); const sourceId = clampInt(b.source_id,0,1,2147483647); const urls = Array.isArray(b.urls) ? [...new Set(b.urls.map(x=>str(x).trim()).filter(Boolean))].slice(0,100) : [];
    if (!sourceId || !urls.length) return json({ error: '请提供 source_id 和 urls（最多 100 条）' },400);
    const source = await env.DB.prepare('SELECT * FROM web_sources WHERE id=? AND enabled=1').bind(sourceId).first(); if (!source) return json({ error: '采集源不存在或已停用' },404);
    for (const u of urls) { const bad=validateUpstreamUrl(u,env); if (bad) return json({error:'网址不安全：'+bad},400); }
    return json(await queueWebTask(env,ctx,sourceId,'import',{urls}),202);
  }
  if (path === "/api/admin/web-search" && method === "POST") {
    const b=await readJsonBody(req); const sourceId=clampInt(b.source_id,0,1,2147483647); const keyword=str(b.keyword).trim().slice(0,100); if(!sourceId||!keyword) return json({error:'请提供来源和搜索关键词'},400); if(ADULT_BLOCK_RE.test(keyword)) return json({error:'成人/伦理/三级/色情/情色关键词不采集'},400);
    const source=await env.DB.prepare('SELECT * FROM web_sources WHERE id=? AND enabled=1').bind(sourceId).first(); if(!source) return json({error:'采集源不存在或已停用'},404); if(!source.search_url_template) return json({error:'该来源尚未配置搜索 URL 模板'},400);
    return json(await queueWebTask(env,ctx,sourceId,'search',{keyword}),202);
  }
  if (path === "/api/admin/web-items" && method === "GET") {
    const q=str(url.searchParams.get('q')).trim().slice(0,100); const limit=clampInt(url.searchParams.get('limit'),20,1,50); const page=clampInt(url.searchParams.get('page'),1,1,10000); const off=(page-1)*limit; const noAdult="w.title NOT LIKE '%成人%' AND w.title NOT LIKE '%伦理%' AND w.title NOT LIKE '%三级%' AND w.title NOT LIKE '%色情%' AND w.title NOT LIKE '%情色%' AND w.description NOT LIKE '%成人%' AND w.description NOT LIKE '%伦理%' AND w.description NOT LIKE '%三级%' AND w.description NOT LIKE '%色情%' AND w.description NOT LIKE '%情色%'"; const cols='w.id,w.source_id,w.canonical_url,w.title,w.description,w.image_url,w.year,w.updated_at,s.name AS source_name'; const r=q ? await env.DB.prepare('SELECT '+cols+' FROM web_items w JOIN web_sources s ON s.id=w.source_id WHERE ('+noAdult+') AND (instr(lower(COALESCE(w.title,"")),lower(?))>0 OR instr(lower(COALESCE(w.description,"")),lower(?))>0) ORDER BY w.updated_at DESC,w.id DESC LIMIT ? OFFSET ?').bind(q,q,limit+1,off).all() : await env.DB.prepare('SELECT '+cols+' FROM web_items w JOIN web_sources s ON s.id=w.source_id WHERE '+noAdult+' ORDER BY w.updated_at DESC,w.id DESC LIMIT ? OFFSET ?').bind(limit+1,off).all(); const rows=r.results||[]; return json({items:rows.slice(0,limit),page,has_more:rows.length>limit});
  }
  if (path === "/api/admin/web-tasks" && method === "GET") {
    const q=str(url.searchParams.get('q')).trim().slice(0,100); const limit=clampInt(url.searchParams.get('limit'),20,1,50); const page=clampInt(url.searchParams.get('page'),1,1,10000); const off=(page-1)*limit; const base='SELECT t.id,t.source_id,t.task_type,t.payload,t.status,t.attempts,t.error,t.created_at,t.finished_at,COALESCE(s.name,\'未知站\') AS source_name FROM collection_tasks t LEFT JOIN web_sources s ON s.id=t.source_id'; const r=q ? await env.DB.prepare(base+' WHERE instr(lower(COALESCE(t.payload,"")),lower(?))>0 OR instr(lower(COALESCE(t.error,"")),lower(?))>0 OR instr(lower(COALESCE(s.name,"")),lower(?))>0 ORDER BY t.id DESC LIMIT ? OFFSET ?').bind(q,q,q,limit+1,off).all() : await env.DB.prepare(base+' ORDER BY t.id DESC LIMIT ? OFFSET ?').bind(limit+1,off).all(); const rows=r.results||[]; return json({tasks:rows.slice(0,limit),page,has_more:rows.length>limit});
  }
  if (path === "/api/admin/web-logs" && method === "GET") {
    const q=str(url.searchParams.get('q')).trim().slice(0,100); const limit=clampInt(url.searchParams.get('limit'),20,1,50); const page=clampInt(url.searchParams.get('page'),1,1,10000); const off=(page-1)*limit; const base='SELECT l.id,l.task_id,l.source_id,l.url,l.status,l.title,l.message,l.created_at,COALESCE(s.name,\'未知站\') AS source_name FROM collection_logs l LEFT JOIN web_sources s ON s.id=l.source_id'; const r=q ? await env.DB.prepare(base+' WHERE instr(lower(COALESCE(l.title,"")),lower(?))>0 OR instr(lower(COALESCE(l.message,"")),lower(?))>0 OR instr(lower(COALESCE(s.name,"")),lower(?))>0 ORDER BY l.id DESC LIMIT ? OFFSET ?').bind(q,q,q,limit+1,off).all() : await env.DB.prepare(base+' ORDER BY l.id DESC LIMIT ? OFFSET ?').bind(limit+1,off).all(); const rows=r.results||[]; return json({logs:rows.slice(0,limit),page,has_more:rows.length>limit});
  }
  if (path === "/api/admin/music-sources" && method === "GET") {
    return json({ sources: await getMusicSources(env) });
  }
  if (path === "/api/admin/music-sources" && (method === "PUT" || method === "POST")) {
    const b = await readJsonBody(req);
    const input = Array.isArray(b) ? b : (b.sources !== undefined ? b.sources : b.music);
    const v = normalizeMusicSources(input, env);
    if (v.error) return json({ error: v.error }, 400);
    await setMusicSources(env, v.sources);
    return json({ ok: true, sources: v.sources });
  }
  if (path === "/api/admin/live" && method === "GET") {
    const cfg = await getLiveConfig(env);
    return json({ upstream: cfg.upstream, name: cfg.name, note: "只输出凤凰+中央+广东地方频道（iptv-org/范明明米古已合并），成人硬排除；列表缓存6小时。" });
  }
  if (path === "/api/admin/live" && (method === "PUT" || method === "POST")) {
    const b = await readJsonBody(req);
    const upstream = str(b.upstream).trim();
    const name = str(b.name).trim().slice(0, 30) || DEFAULT_LIVE_NAME;
    if (!upstream) return json({ error: "直播列表地址必填" }, 400);
    const bad = validateUpstreamUrl(upstream, env); if (bad) return json({ error: bad }, 400);
    await setLiveConfig(env, upstream, name);
    return json({ ok: true, upstream, name });
  }

  if (path === "/api/admin/stats" && method === "GET") {
    const itemsRow = await env.DB.prepare("SELECT COUNT(*) AS c FROM items").first();
    const srcRow = await env.DB.prepare("SELECT COUNT(*) AS c, SUM(CASE WHEN enabled=1 THEN 1 ELSE 0 END) AS en FROM sources").first();
    const typeRow = await env.DB.prepare("SELECT COUNT(DISTINCT type_name) AS c FROM items WHERE type_name <> ''").first();
    const sub = await getSubRecord(env);
    const webRow = await env.DB.prepare("SELECT COUNT(*) AS c, SUM(CASE WHEN enabled=1 THEN 1 ELSE 0 END) AS en FROM web_sources").first().catch(() => null);
    return json({
      items: itemsRow ? itemsRow.c : 0,
      web_sources: webRow ? webRow.c : 0,
      enabled_web_sources: webRow && webRow.en ? webRow.en : 0,
      sources: srcRow ? srcRow.c : 0,
      enabled_sources: srcRow && srcRow.en ? srcRow.en : 0,
      types: typeRow ? typeRow.c : 0,
      subscription_configured: !!(sub && sub.value),
      subscription_created_at: sub ? sub.updated_at : null,
    });
  }

  if (path === "/api/admin/subscription" && method === "GET") {
    const rec = await getSubRecord(env);
    const plain = rec && rec.value ? await getSubPlain(env) : "";
    let panAdminUrl = "";
    if (env.PAN_BASE_URL && env.PAN_SIGN_KEY) {
      const exp = Math.floor(Date.now() / 1000) + 3600;
      const sig = (await hmacHex(env.PAN_SIGN_KEY, "panadmin." + exp)).slice(0, 32);
      panAdminUrl = env.PAN_BASE_URL + "/admin?t=" + exp + "." + sig;
    }
    return json({ configured: !!(rec && rec.value), created_at: rec ? rec.updated_at : null, import_url: plain ? url.origin + "/config.json?tk=" + plain : "", vod_url: plain ? url.origin + "/api.php/provide/vod/?tk=" + plain : "", vod_xml_url: plain ? url.origin + "/api.php/provide/vod/at/xml/?tk=" + plain : "", live_url: plain ? url.origin + "/live.txt?tk=" + plain : "", live_m3u_url: plain ? url.origin + "/live.m3u?tk=" + plain : "", pan_admin_url: panAdminUrl, note: plain ? "完整订阅链接在下面，可全选手动复制。" : "旧令牌明文未保存，无法回显；重新生成后链接会一直显示。" });
  }
  if (path === "/api/admin/subscription/rotate" && method === "POST") {
    const body = await readJsonBody(req);
    if (!(body.confirm === true || body.confirm === 1)) return json({ error: "重置需二次确认：请带 confirm=true（旧令牌约 1 分钟内失效，壳要改填新地址）" }, 400);
    const plain = randomToken();
    await setSubHash(env, await sha256hex(plain));
    await setSubPlain(env, plain);
    const origin = url.origin;
    const importUrl = origin + "/config.json?tk=" + plain;
    return json({ ok: true, token_once: plain, import_url: importUrl, vod_url: origin + "/api.php/provide/vod/?tk=" + plain, vod_xml_url: origin + "/api.php/provide/vod/at/xml/?tk=" + plain, live_url: origin + "/live.txt?tk=" + plain, live_m3u_url: origin + "/live.m3u?tk=" + plain, note: "新订阅链接已生成，后台会一直显示，可随时回来复制。" });
  }

  if (path === "/api/admin/password" && method === "POST") {
    const body = await readJsonBody(req);
    const pw = str(body.new_password || body.password || "").trim();
    const pw2 = str(body.confirm_password || body.confirm || "").trim();
    if (pw.length < 6) return json({ error: "新口令至少 6 位" }, 400);
    if (pw !== pw2) return json({ error: "两次输入的新口令不一致" }, 400);
    await setAdminPasswordHash(env, await hashAdminPassword(env, pw));
    // 改口令后旧会话全部失效（签名密钥含口令哈希）；给当前这个浏览器发一张新会话，本人不用重登
    return new Response(JSON.stringify({ ok: true, note: "口令已改好，下次登录用新口令；其它设备上的登录已失效，当前页面不受影响。" }), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8", "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store", "Set-Cookie": await makeSessionCookie(env) },
    });
  }

  if (path === "/api/admin/sources" && method === "GET") {
    const res = await env.DB.prepare("SELECT * FROM sources ORDER BY id").all();
    return json({ sources: res.results || [] });
  }
  if (path === "/api/admin/sources" && method === "POST") {
    const body = await readJsonBody(req);
    const v = validSourceInput(body, false, env);
    if (v.error) return json({ error: v.error }, 400);
    const val = v.value;
    const info = await env.DB.prepare(
      "INSERT INTO sources (name, api_url, kind, enabled, page_size, rights_confirmed_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(val.name, val.api_url, val.kind || "maccms", val.enabled === undefined ? 1 : val.enabled, val.page_size || 20, val.rights_confirmed_at || null).run();
    const row = await env.DB.prepare("SELECT * FROM sources WHERE id=?").bind(info.meta.last_row_id).first();
    return json({ source: row }, 201);
  }

  const m = path.match(/^\/api\/admin\/sources\/(\d+)(\/sync)?$/);
  if (m) {
    const id = parseInt(m[1], 10);
    const existing = await env.DB.prepare("SELECT * FROM sources WHERE id=?").bind(id).first();
    if (!existing) return json({ error: "来源不存在" }, 404);
    if (m[2] === "/sync" && method === "POST") {
      const body = await readJsonBody(req).catch(() => ({}));
      const pages = clampInt(url.searchParams.get("pages") || body.pages, 2, 1, 20);
      const wait = url.searchParams.get("wait") === "1" || body.wait === true || body.wait === 1;
      const syncOpts = (url.searchParams.get("fresh") === "1" || body.fresh === true || body.fresh === 1) ? { freshYears: true } : undefined;
      if (wait) return json({ queued: false, result: await syncSource(env, existing, pages, syncOpts) });
      if (ctx && ctx.waitUntil) ctx.waitUntil(syncSource(env, existing, pages, syncOpts));
      return json({ queued: true, source_id: id, pages });
    }
    if (method === "GET") return json({ source: existing });
    if (method === "PUT" || method === "PATCH") {
      const body = await readJsonBody(req);
      const v = validSourceInput(body, true, env);
      if (v.error) return json({ error: v.error }, 400);
      const sets = [], binds = [];
      for (const k of ["name", "api_url", "kind", "enabled", "page_size", "rights_confirmed_at"]) {
        if (v.value[k] !== undefined) { sets.push(k + "=?"); binds.push(v.value[k]); }
      }
      if (sets.length) {
        binds.push(id);
        await env.DB.prepare("UPDATE sources SET " + sets.join(", ") + ", updated_at=datetime('now') WHERE id=?").bind(...binds).run();
      }
      const row = await env.DB.prepare("SELECT * FROM sources WHERE id=?").bind(id).first();
      return json({ source: row });
    }
    if (method === "DELETE") {
      await env.DB.batch([
        env.DB.prepare("DELETE FROM items WHERE source_id=?").bind(id),
        env.DB.prepare("DELETE FROM sources WHERE id=?").bind(id),
      ]);
      invalidateListCaches(true);
      return json({ deleted: id });
    }
    return json({ error: "不支持的方法" }, 405);
  }

  if (path === "/api/admin/sync-all" && method === "POST") {
    const body = await readJsonBody(req).catch(() => ({}));
    const pages = clampInt(url.searchParams.get("pages") || body.pages, 2, 1, 20);
    const wait = url.searchParams.get("wait") === "1" || body.wait === true || body.wait === 1;
    if (wait) return json({ queued: false, results: await syncAll(env, pages) });
    if (ctx && ctx.waitUntil) ctx.waitUntil(syncAll(env, pages));
    const rows = await listSyncableSources(env);
    return json({ queued: true, sources: rows.length, pages });
  }

  if (path === "/api/admin/sync-logs" && method === "GET") {
    const limit = clampInt(url.searchParams.get("limit"), 20, 1, 50);
    const page = clampInt(url.searchParams.get("page"), 1, 1, 10000);
    const sid = clampInt(url.searchParams.get("source_id"), 0, 0, 2147483647);
    const base = "SELECT l.*,COALESCE(s.name,'未知源') AS source_name FROM sync_logs l LEFT JOIN sources s ON s.id=l.source_id";
    let res;
    if (sid > 0) res = await env.DB.prepare(base + " WHERE l.source_id=? ORDER BY l.id DESC LIMIT ? OFFSET ?").bind(sid, limit + 1, (page - 1) * limit).all();
    else res = await env.DB.prepare(base + " ORDER BY l.id DESC LIMIT ? OFFSET ?").bind(limit + 1, (page - 1) * limit).all();
    const rows = res.results || [];
    return json({ logs: rows.slice(0, limit), page, has_more: rows.length > limit });
  }
  return json({ error: "未知管理接口" }, 404);
}

// ---------- CSV 导入（中文表头，括号尾缀清洗，跳过回显，按地址去重，导入即留痕权利确认时间）----------
function cleanCsvAddress(cell) {
  const m = String(cell || "").match(/https?:\/\/[^\s"',，；]+/i);
  if (!m) return "";
  let u = m[0];
  const cut = u.search(/[（(]/);
  if (cut > 0) u = u.slice(0, cut);
  u = u.replace(/[)\]}>，。；;、）】》"]+$/, "");
  return u;
}
function classifyApiUrl(urlStr) {
  let u = null;
  try { u = new URL(urlStr); } catch { return "generic"; }
  const p = u.pathname.toLowerCase();
  if (p.includes("/api.php/provide/vod")) return "maccms";
  if (p.includes("xinlangapi.php/provide/vod") || p.includes("api_mac10.php")) return "maccms-variant";
  if (p.includes("/api/json")) return "unsupported";
  return "generic";
}
function parseCsvText(text) {
  const rows = [];
  let row = [], field = "", inQ = false;
  const s = String(text || "").replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQ) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else inQ = false;
      } else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field); field = ""; rows.push(row); row = [];
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ""));
}
async function handleCsvImport(env, req) {
  const auth = await adminAuth(env, req);
  if (!auth.ok) return json({ error: auth.msg }, auth.status);
  requireDb(env);
  const text = await req.text();
  let csvText = text;
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) {
    try { const obj = JSON.parse(trimmed); if (obj && typeof obj.csv === "string") csvText = obj.csv; } catch {}
  }
  const rows = parseCsvText(csvText);
  if (!rows.length) return json({ error: "CSV 为空" }, 400);
  const header = rows[0].map((h) => String(h).trim());
  const idx = {};
  header.forEach((h, i) => { idx[h] = i; });
  const addrIdx = idx["地址"] !== undefined ? idx["地址"] : -1;
  if (addrIdx < 0) return json({ error: "缺少「地址」列，表头应为：序号,资源名称,类型,地址,状态" }, 400);
  const nameIdx = idx["资源名称"] !== undefined ? idx["资源名称"] : (idx["名称"] !== undefined ? idx["名称"] : -1);
  const seqIdx = idx["序号"] !== undefined ? idx["序号"] : -1;
  const statusIdx = idx["状态"] !== undefined ? idx["状态"] : -1;
  const existing = await env.DB.prepare("SELECT api_url FROM sources").all();
  const existingUrls = new Set((existing.results || []).map((r) => r.api_url));
  const seen = new Set(), skipped = [], toInsert = [], byKind = {};
  let duplicates = 0;
  const nowIso = new Date().toISOString();
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    const seq = seqIdx >= 0 ? str(cells[seqIdx]).trim() : String(r);
    const name = (nameIdx >= 0 ? str(cells[nameIdx]).trim() : "") || ("来源" + seq);
    const cleaned = cleanCsvAddress(addrIdx >= 0 ? str(cells[addrIdx]) : "");
    if (!cleaned) { skipped.push({ seq, name, reason: "无可用 http(s) 地址（占位/缺失），已跳过，未编造补全" }); continue; }
    const bad = validateUpstreamUrl(cleaned, env);
    if (bad) { skipped.push({ seq, name, reason: "地址被拦截：" + bad }); continue; }
    if (seen.has(cleaned) || existingUrls.has(cleaned)) { duplicates++; continue; }
    seen.add(cleaned);
    const kind = classifyApiUrl(cleaned);
    byKind[kind] = (byKind[kind] || 0) + 1;
    const statusCell = statusIdx >= 0 ? str(cells[statusIdx]).trim() : "";
    const enabled = statusCell === "" ? 1 : (statusCell.includes("开") ? 1 : 0);
    toInsert.push({ name: name.slice(0, 200), api_url: cleaned.slice(0, 2000), kind, enabled, rights: nowIso });
  }
  for (let i = 0; i < toInsert.length; i += 40) {
    const chunk = toInsert.slice(i, i + 40);
    await env.DB.batch(chunk.map((s) =>
      env.DB.prepare("INSERT INTO sources (name, api_url, kind, enabled, page_size, rights_confirmed_at) VALUES (?, ?, ?, ?, 20, ?)").bind(s.name, s.api_url, s.kind, s.enabled, s.rights)
    ));
  }
  return json({ total_rows: rows.length - 1, imported: toInsert.length, duplicates, skipped_count: skipped.length, skipped, by_kind: byKind, rights_confirmed_at: nowIso, note: "本次导入即视为管理员确认对这些接口有权使用，确认时间已留痕；无权或违规源请停用下架。" });
}

// ---------- 页面（亮色液态玻璃，手机优先；设置常量注入站名/投诉邮箱）----------
function complaintLine() {
  return COMPLAINT_EMAIL ? COMPLAINT_EMAIL : "（部署时填写真实联系邮箱）";
}
function loginPage() {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
${THEME_SNIPPET}
<title>登录 · ${SITE_NAME}</title><style>
*{box-sizing:border-box}body{margin:0;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#1d2440;background:linear-gradient(160deg,#e7efff,#f2edff 48%,#e3f6ff);min-height:100vh}
.blob{position:fixed;border-radius:50%;filter:blur(50px);opacity:.55}.b1{width:260px;height:260px;background:#9db4ff;top:-80px;right:-60px}.b2{width:220px;height:220px;background:#d3a6ff;bottom:60px;left:-90px}
.wrap{position:relative;max-width:440px;margin:0 auto;padding:56px 16px 24px}
.card{background:rgba(255,255,255,.68);border:1px solid rgba(255,255,255,.95);box-shadow:0 16px 40px rgba(84,102,190,.16);backdrop-filter:blur(14px);border-radius:24px;padding:26px 22px 22px;text-align:center}
.brand{font-size:26px;font-weight:800}.brand span{background:linear-gradient(90deg,#5f7cff,#a65cff);-webkit-background-clip:text;background-clip:text;color:transparent}
.sub{color:#5d6785;font-size:14px;margin-top:8px;line-height:1.65}
.lock{display:inline-block;margin-top:14px;padding:6px 14px;border-radius:999px;background:#e6ecff;color:#3d4b8f;font-size:12px;font-weight:700}
label{display:block;text-align:left;font-size:13px;color:#5d6785;font-weight:600;margin:22px 2px 8px}
.inp{width:100%;height:52px;border-radius:16px;border:1px solid rgba(255,255,255,.95);background:rgba(255,255,255,.85);padding:0 16px;font-size:16px;color:#1d2440;outline:none}
.btn{margin-top:16px;width:100%;height:52px;border:0;border-radius:16px;background:linear-gradient(90deg,#5f7cff,#a65cff);color:#fff;font-size:16px;font-weight:700;box-shadow:0 10px 24px rgba(122,108,255,.35);cursor:pointer}
.err{display:none;margin-top:12px;border-radius:14px;background:#fff0f3;border:1px solid #ffd3dd;color:#b02a3f;font-size:13px;line-height:1.6;padding:10px 12px;text-align:left}
.notes{margin-top:16px;text-align:left;font-size:13px;color:#5d6785;line-height:1.75}.notes b{color:#1d2440}
.foot{margin-top:18px;text-align:center;font-size:12px;color:#5d6785;line-height:1.7}
</style></head><body>
<div class="blob b1"></div><div class="blob b2"></div>
<div class="wrap"><div class="card">
<div class="brand"><span>${SITE_NAME}</span></div>
<div class="sub">个人自用采集目录<br>登录后才能看目录与管理源，没有注册和访客浏览。</div>
<span class="lock">仅个人使用 · 不公开收录</span>
<form id="loginForm">
<label for="token">管理口令</label>
<input class="inp" id="token" type="password" placeholder="输入你的管理口令" autocomplete="current-password">
<button class="btn" type="submit">登录</button>
</form>
<div class="err" id="err"></div>
<div class="notes"><b>登录后去哪：</b>目录海报墙和后台管理共用同一个登录会话。<br><b>会话：</b>登录成功发 HttpOnly Cookie，7 天过期；过期自动回登录页。<br><b>口令来源：</b>初始口令在 Worker secret 里；后台改过口令后认新口令（只存哈希），聊天和仓库里都没有明文。</div>
</div>
<p class="foot">本站仅保存目录元数据，不保存、不转发视频文件。<br>权利方投诉与下架联系：${complaintLine()}</p>
</div>
<script>
var next=new URLSearchParams(location.search).get('next')||'/';
if(next.charAt(0)!=='/'||next.charAt(1)==='/') next='/';
document.getElementById('loginForm').addEventListener('submit',function(ev){
  ev.preventDefault();
  var v=document.getElementById('token').value;
  var errEl=document.getElementById('err');
  fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:v})}).then(function(r){
    return r.json().then(function(d){ if(!r.ok) throw new Error(d.error||'登录失败'); return d; });
  }).then(function(){ location.href=next; }).catch(function(e){ errEl.style.display='block'; errEl.textContent=e.message; });
});
</script></body></html>`;
}
function frontPage() {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
${THEME_SNIPPET}
<title>${SITE_NAME}</title><style>
*{box-sizing:border-box}body{margin:0;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#1d2440;background:linear-gradient(160deg,#e7efff,#f2edff 48%,#e3f6ff);min-height:100vh}
.blob{position:fixed;border-radius:50%;filter:blur(50px);opacity:.55;z-index:0}.b1{width:260px;height:260px;background:#9db4ff;top:-80px;right:-60px}.b2{width:220px;height:220px;background:#d3a6ff;bottom:60px;left:-90px}
.wrap{position:relative;z-index:1;max-width:520px;margin:0 auto;padding:14px 16px 20px}
.glass{background:rgba(255,255,255,.62);border:1px solid rgba(255,255,255,.9);box-shadow:0 10px 30px rgba(84,102,190,.14);backdrop-filter:blur(14px)}
header{display:flex;align-items:center;gap:8px;padding:10px 14px;border-radius:20px}
.brand{font-size:19px;font-weight:700;flex:1}.brand span{background:linear-gradient(90deg,#5f7cff,#a65cff);-webkit-background-clip:text;background-clip:text;color:transparent}
.lockpill{padding:6px 12px;border-radius:999px;background:#e6ecff;color:#3d4b8f;font-size:12px;font-weight:700;white-space:nowrap}
.headbtn{width:44px;height:44px;border-radius:14px;border:1px solid rgba(255,255,255,.9);background:rgba(255,255,255,.75);font-size:18px;color:#46518c;text-decoration:none;display:flex;align-items:center;justify-content:center}
.search{display:flex;align-items:center;gap:8px;margin-top:12px;border-radius:18px;padding:0 8px 0 16px;height:52px}
.search input{flex:1;border:0;outline:0;background:transparent;font-size:16px;color:#1d2440;min-width:0}
.search button{height:40px;padding:0 18px;border:0;border-radius:13px;color:#fff;font-size:15px;background:linear-gradient(90deg,#5f7cff,#a65cff)}
.cats{display:flex;gap:8px;overflow-x:auto;padding:12px 2px 4px;scrollbar-width:none}.cats::-webkit-scrollbar{display:none}
.chip{flex:0 0 auto;min-height:38px;padding:0 16px;border-radius:999px;border:1px solid rgba(255,255,255,.9);background:rgba(255,255,255,.55);color:#3d4769;font-size:14px}
.chip.on{background:linear-gradient(90deg,#5f7cff,#a65cff);color:#fff;border-color:transparent;font-weight:600}
.filters{display:flex;gap:8px;margin-top:8px}.filters .sel{flex:1;height:40px;border-radius:13px;border:1px solid rgba(255,255,255,.9);background:rgba(255,255,255,.62);color:#3d4769;font-size:14px;padding:0 10px;min-width:0}
.note{font-size:12px;color:#5d6785;margin:10px 2px 0;min-height:16px}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:12px 10px;margin-top:10px}
.card{border-radius:18px;overflow:hidden;background:rgba(255,255,255,.72);border:1px solid rgba(255,255,255,.95);box-shadow:0 8px 22px rgba(84,102,190,.13);cursor:pointer}
.card img{width:100%;aspect-ratio:3/4;object-fit:cover;display:block;background:#dfe6fb}
.nopic{aspect-ratio:3/4;display:flex;align-items:center;justify-content:center;background:linear-gradient(160deg,#dfe6fb,#eef1ff);color:#5d6785;font-size:13px;font-weight:600}
.meta{padding:7px 9px 9px}.meta .t{font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.meta .s{font-size:11px;color:#5d6785;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.skel{aspect-ratio:3/4;background:linear-gradient(100deg,#e3e9fa 40%,#f4f6ff 50%,#e3e9fa 60%);background-size:200% 100%;animation:sh 1.4s infinite}
@keyframes sh{to{background-position:-200% 0}}
.statebox{display:none;margin-top:14px;border-radius:16px;padding:16px 12px;font-size:13px;color:#5d6785;text-align:center}
.statebox b{display:block;color:#1d2440;font-size:14px;margin-bottom:4px}
.statebox button{margin-top:8px;height:40px;padding:0 18px;border-radius:12px;border:0;background:linear-gradient(90deg,#5f7cff,#a65cff);color:#fff;font-size:14px}
#moreWrap{text-align:center;margin-top:14px}#more{height:48px;padding:0 30px;border-radius:14px;border:1px solid rgba(255,255,255,.9);background:rgba(255,255,255,.7);color:#33407c;font-size:15px;font-weight:600}
#more:disabled{opacity:.45}
.foot{margin-top:16px;text-align:center;font-size:12px;color:#5d6785;line-height:1.7}
.sheetwrap{display:none;position:fixed;inset:0;z-index:5;background:rgba(40,48,90,.28);backdrop-filter:blur(3px)}
.sheet{position:absolute;left:0;right:0;bottom:0;max-height:88vh;overflow:auto;background:rgba(255,255,255,.92);border-radius:24px 24px 0 0;padding:18px 18px 26px;border-top:1px solid #fff}
.sheet h2{margin:0 0 4px;font-size:22px}.sheet .sub2{color:#5d6785;font-size:13px}
.chips{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.mchip{padding:7px 13px;border-radius:999px;background:#eef1ff;color:#3d4b8f;font-size:13px;font-weight:600}
.info{display:grid;grid-template-columns:1fr 1fr;gap:10px 14px;margin-top:14px}.info .k{font-size:12px;color:#5d6785}.info .v{font-size:15px;font-weight:600;margin-top:2px}
.sheet p.desc{font-size:14px;line-height:1.7;color:#3d4769}
.lines{display:flex;gap:8px;flex-wrap:wrap}.line{height:42px;padding:0 16px;border-radius:12px;border:1px solid #dfe5fb;background:#f4f6ff;color:#3d4769;font-size:14px}
.line.on{background:linear-gradient(90deg,#5f7cff,#a65cff);color:#fff;border-color:transparent;font-weight:600}
.eps{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.ep{min-width:52px;height:44px;padding:0 12px;border-radius:13px;border:1px solid #dfe5fb;background:#f4f6ff;color:#33407c;font-size:14px}
.policy{margin-top:14px;border-radius:16px;padding:12px 14px;background:#eef3ff;border:1px solid #dbe4ff;color:#46518c;font-size:13px;line-height:1.65}
.closebtn{float:right;width:42px;height:42px;border-radius:13px;border:1px solid #dfe5fb;background:#fff;color:#46518c;font-size:16px}
@media(min-width:760px){.wrap{max-width:1080px}.grid{grid-template-columns:repeat(6,1fr)}.sheet{left:50%;right:auto;width:680px;transform:translateX(-50%);border-radius:24px;bottom:24px}}
</style></head><body>
<div class="blob b1"></div><div class="blob b2"></div>
<div class="wrap">
<header class="glass"><div class="brand"><span>${SITE_NAME}</span></div><span class="lockpill">仅个人使用</span><a class="headbtn" href="/admin" aria-label="管理">⚙</a></header>
<div class="search glass"><input id="kw" type="search" placeholder="搜索片名、演员…"><button id="go" type="button">搜索</button></div>
<div class="cats" id="cats"></div>
<div class="filters">
<select class="sel" id="typeSel"><option value="">分类：全部</option></select>
<input class="sel" id="year" type="text" inputmode="numeric" placeholder="年份">
<select class="sel" id="sortSel"><option value="">排序：最新</option><option value="name">片名</option></select>
</div>
<p class="note" id="status">加载中…</p>
<div id="grid" class="grid"></div>
<div class="statebox glass" id="emptyBox"><b>没有找到匹配的目录</b>换个关键词再试试</div>
<div class="statebox glass" id="failBox"><b>网络出了点问题</b><br><button id="retryBtn" type="button">重新加载</button></div>
<div id="moreWrap"><button id="more" type="button">加载更多</button></div>
<p class="foot">本站仅保存目录元数据，不保存、不转发视频文件。权利方投诉与下架联系：${complaintLine()}<br>全部接口由站长自行确认有权使用，违规源可一键停用下架。本站为个人自用目录，不公开收录。</p>
</div>
<div class="sheetwrap" id="sheetWrap"><div class="sheet" id="sheet"></div></div>
<script>
var page=1, ended=false, busy=false, curType='', sortMode='';
var grid=document.getElementById('grid'), statusEl=document.getElementById('status');
var kwEl=document.getElementById('kw'), typeEl=document.getElementById('typeSel'), yearEl=document.getElementById('year'), sortEl=document.getElementById('sortSel'), catsEl=document.getElementById('cats');
var moreBtn=document.getElementById('more'), emptyBox=document.getElementById('emptyBox'), failBox=document.getElementById('failBox');
function apiUrl(params){ return '/api.php/provide/vod/?' + params.toString(); }
function el(tag, cls, text){ var d=document.createElement(tag); if(cls) d.className=cls; if(text!=null) d.textContent=text; return d; }
function loadTypes(){
  fetch(apiUrl(new URLSearchParams({ac:'list'}))).then(function(r){ if(r.status===401){ location.href='/login?next=/'; throw new Error('login'); } return r.json(); }).then(function(d){
    var all=document.createElement('button'); all.className='chip on'; all.type='button'; all.textContent='全部';
    all.onclick=function(){ setType('', all); }; catsEl.appendChild(all);
    (d.class||[]).forEach(function(c){
      var o=document.createElement('option'); o.value=c.type_id; o.textContent=c.type_name; typeEl.appendChild(o);
      var b=document.createElement('button'); b.className='chip'; b.type='button'; b.textContent=c.type_name;
      b.onclick=function(){ setType(c.type_id, b); }; catsEl.appendChild(b);
    });
  }).catch(function(){});
}
function setType(t, btn){
  curType=t; typeEl.value=t;
  var chips=catsEl.querySelectorAll('.chip'); for(var i=0;i<chips.length;i++) chips[i].classList.remove('on');
  if(btn) btn.classList.add('on');
  ended=false; load(true);
}
function showSkel(){
  grid.textContent='';
  for(var i=0;i<6;i++){ var c=el('div','card'); var s=el('div','skel'); c.appendChild(s); var mt=el('div','meta'); mt.appendChild(el('div','t','加载中')); mt.appendChild(el('div','s','·')); c.appendChild(mt); grid.appendChild(c); }
}
function card(it){
  var d=el('div','card');
  var picFallback=function(){ var n=el('div','nopic',(it.vod_name||'暂无海报').slice(0,12)); n.style.padding='10px'; n.style.textAlign='center'; n.style.wordBreak='break-all'; return n; };
  if(it.vod_pic){ var img=document.createElement('img'); img.src=it.vod_pic; img.alt=it.vod_name||''; img.loading='lazy'; img.onerror=function(){ img.parentNode.replaceChild(picFallback(),img); }; d.appendChild(img); }
  else d.appendChild(picFallback());
  var mt=el('div','meta'); mt.appendChild(el('div','t',it.vod_name||'')); 
  var parts=[]; if(it.vod_year) parts.push(it.vod_year); if(it.type_name) parts.push(it.type_name); if(it.vod_remarks) parts.push(it.vod_remarks);
  mt.appendChild(el('div','s',parts.join(' · '))); d.appendChild(mt);
  d.onclick=function(){ openDetail(it.vod_id); };
  return d;
}
function load(reset){
  if(busy||ended) return;
  if(reset){ page=1; ended=false; }
  busy=true; failBox.style.display='none';
  if(reset) showSkel();
  statusEl.textContent='加载中…';
  var p=new URLSearchParams({ac:'videolist', pg:String(page), limit:'24'});
  var wd=kwEl.value.trim(); if(wd) p.set('wd',wd);
  var t=curType||typeEl.value; if(t) p.set('t',t);
  var y=yearEl.value.trim(); if(y) p.set('year',y);
  fetch(apiUrl(p)).then(function(r){ if(r.status===401){ location.href='/login?next=/'; throw new Error('login'); } return r.json(); }).then(function(d){
    busy=false;
    if(reset) grid.textContent='';
    var list=d.list||[];
    if(sortMode==='name') list=list.slice().sort(function(a,b){ return (a.vod_name||'').localeCompare(b.vod_name||'','zh'); });
    list.forEach(function(it){ grid.appendChild(card(it)); });
    if(!list.length || (d.pagecount && page>=d.pagecount)) ended=true;
    emptyBox.style.display=(reset&&!list.length)?'block':'none';
    var scope=(wd||t||y)?'筛选后共 ':'能播共 ';
    statusEl.textContent=scope+(d.total||0)+' 条（同名多源已合并显示；库里全部条目数在后台）· 本页 '+list.length+' 条';
    moreBtn.disabled=ended; moreBtn.textContent=ended?'已经到底了':'加载更多';
    page+=1;
  }).catch(function(e){ busy=false; if(e.message!=='login'){ failBox.style.display='block'; statusEl.textContent='加载失败'; } });
}
function openDetail(id){
  var wrap=document.getElementById('sheetWrap'), sheet=document.getElementById('sheet');
  sheet.textContent='加载中…'; wrap.style.display='block';
  fetch(apiUrl(new URLSearchParams({ac:'detail', ids:id}))).then(function(r){ return r.json(); }).then(function(d){
    var it=(d.list||[])[0]; if(!it){ sheet.textContent='没有找到这条目录'; return; }
    sheet.textContent='';
    var close=el('button','closebtn','✕'); close.type='button'; close.onclick=function(){ wrap.style.display='none'; }; sheet.appendChild(close);
    sheet.appendChild(el('h2','',it.vod_name||''));
    sheet.appendChild(el('div','sub2',it.vod_sub||''));
    var chips=el('div','chips');
    [it.type_name,it.vod_year,it.vod_area,it.vod_lang].forEach(function(x){ if(x) chips.appendChild(el('span','mchip',x)); });
    sheet.appendChild(chips);
    var info=el('div','info');
    [['状态备注',it.vod_remarks],['更新时间',it.vod_time],['主演',it.vod_actor],['导演',it.vod_director]].forEach(function(pair){
      if(pair[1]){ var cell=el('div',''); cell.appendChild(el('div','k',pair[0])); cell.appendChild(el('div','v',pair[1])); info.appendChild(cell); }
    });
    sheet.appendChild(info);
    if(it.vod_content){ sheet.appendChild(el('p','desc',it.vod_content)); }
    var froms=String(it.vod_play_from||'').split('$$$');
    var urls=String(it.vod_play_url||'').split('$$$');
    if(froms.length&&froms[0]){
      var h=el('h3','','线路与选集'); sheet.appendChild(h);
      var lines=el('div','lines'); var eps=el('div','eps');
      froms.forEach(function(f,i){
        var b=el('button','line'+(i===0?' on':''),f||('线路'+(i+1))); b.type='button';
        b.onclick=function(){
          var bs=lines.querySelectorAll('.line'); for(var j=0;j<bs.length;j++) bs[j].classList.remove('on'); b.classList.add('on');
          renderEps(eps, urls[i]||'');
        }; lines.appendChild(b);
        if(i===0) renderEps(eps, urls[i]||'');
      });
      sheet.appendChild(lines); sheet.appendChild(eps);
    } else if(urls[0]){
      var h2=el('h3','','选集'); sheet.appendChild(h2);
      var eps2=el('div','eps'); renderEps(eps2, urls[0]); sheet.appendChild(eps2);
    }
    var pol=el('div','policy','播放口径：本站只保存目录信息和接口返回的线路 / 集数地址字段，不下载、不托管视频文件。地址由你的播放器壳按该地址播放；地址失效时回目录刷新即可。');
    sheet.appendChild(pol);
  }).catch(function(){ sheet.textContent='详情加载失败，关掉重试一次。'; });
}
function renderEps(box, str){
  box.textContent='';
  String(str||'').split('#').filter(Boolean).forEach(function(ep){
    var name=String(ep).split('$')[0]||'选集';
    box.appendChild(el('button','ep',name));
  });
}
document.getElementById('go').addEventListener('click',function(){ ended=false; load(true); });
document.getElementById('retryBtn').addEventListener('click',function(){ ended=false; load(true); });
kwEl.addEventListener('keydown',function(e){ if(e.key==='Enter'){ ended=false; load(true); } });
typeEl.addEventListener('change',function(){ curType=typeEl.value; var chips=catsEl.querySelectorAll('.chip'); for(var i=0;i<chips.length;i++) chips[i].classList.remove('on'); if(chips[0]) chips[0].classList.add('on'); ended=false; load(true); });
sortEl.addEventListener('change',function(){ sortMode=sortEl.value; ended=false; load(true); });
moreBtn.addEventListener('click',function(){ load(false); });
document.getElementById('sheetWrap').addEventListener('click',function(e){ if(e.target.id==='sheetWrap') e.target.style.display='none'; });
loadTypes(); load(true);
</script></body></html>`;
}
function adminPage() {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
${THEME_SNIPPET}
<title>管理 · ${SITE_NAME}</title><style>
*{box-sizing:border-box}body{margin:0;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#1d2440;background:linear-gradient(165deg,#e7efff,#f2edff 55%,#e3f6ff);min-height:100vh}
.blob{position:fixed;border-radius:50%;filter:blur(48px);opacity:.5}.b1{width:220px;height:220px;background:#9db4ff;top:-70px;right:-50px}.b2{width:190px;height:190px;background:#d3a6ff;bottom:30px;left:-70px}
.wrap{position:relative;max-width:980px;margin:0 auto;padding:14px 16px 28px}
.top{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.top h1{font-size:22px;margin:0;flex:1}.top h1 span{background:linear-gradient(90deg,#5f7cff,#a65cff);-webkit-background-clip:text;background-clip:text;color:transparent}
.btn{min-height:44px;padding:0 18px;border-radius:14px;border:1px solid #dfe5fb;background:#f4f6ff;color:#33407c;font-size:14px;font-weight:600;cursor:pointer}
.btn.pri{background:linear-gradient(90deg,#5f7cff,#a65cff);color:#fff;border-color:transparent;box-shadow:0 8px 18px rgba(122,108,255,.3)}
.btn.del{background:#fff0f3;color:#b02a3f;border-color:#ffd3dd}
.btn:disabled{opacity:.5}
.card{margin-top:12px;border-radius:20px;padding:16px;background:rgba(255,255,255,.72);border:1px solid rgba(255,255,255,.95);box-shadow:0 10px 26px rgba(84,102,190,.13)}
.card.grad{background:linear-gradient(140deg,rgba(95,124,255,.14),rgba(166,92,255,.12)),rgba(255,255,255,.72)}
.card h2{margin:0 0 8px;font-size:16px}.card p{font-size:13px;line-height:1.65;color:#5d6785;margin:6px 0}
.stats{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:12px}
.stat{border-radius:18px;padding:14px;background:rgba(255,255,255,.68);border:1px solid rgba(255,255,255,.95)}
.stat .k{font-size:12px;color:#5d6785}.stat .v{font-size:24px;font-weight:800;margin-top:4px}.stat .s{font-size:12px;color:#5d6785;margin-top:2px}
input,select,textarea{background:rgba(255,255,255,.85);color:#1d2440;border:1px solid #dfe5fb;border-radius:12px;padding:10px 12px;font-size:14px;min-height:44px}
textarea{width:100%}
.row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0}
.err{color:#b02a3f;font-size:13px;min-height:18px}.ok{color:#137a4a;font-size:13px}
#toast{position:fixed;left:50%;bottom:calc(28px + env(safe-area-inset-bottom));width:max-content;transform:translateX(-50%);z-index:999;max-width:min(92vw,560px);padding:12px 18px;border-radius:14px;background:#b02a3f;color:#fff;font-size:16px;font-weight:700;line-height:1.5;box-shadow:0 10px 30px rgba(0,0,0,.28);display:none;text-align:center}
#toast.ok{background:#137a4a}
.card.big h2{font-size:20px}.card.big input,.card.big select{font-size:17px;min-height:56px;border-radius:14px}
.btn.big{width:100%;min-height:56px;font-size:17px;border-radius:14px}
.linkbtn{background:none;border:0;color:#5d6785;font-size:13px;text-decoration:underline;cursor:pointer;padding:8px 4px}
details.adv{margin-top:14px}details.adv>summary{cursor:pointer;font-size:16px;font-weight:700;color:#33407c;padding:16px;border-radius:20px;background:rgba(255,255,255,.72);border:1px solid rgba(255,255,255,.95);list-style:none}
details.adv>summary::-webkit-details-marker{display:none}
.src{margin-top:10px;border-radius:18px;padding:14px 16px;background:rgba(255,255,255,.78);border:1px solid rgba(255,255,255,.95);box-shadow:0 8px 22px rgba(84,102,190,.11)}
.src .nm{font-size:16px;font-weight:700}
.kind{padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;background:#e6ecff;color:#3d4b8f;margin-left:8px}
.kind.var{background:#ece4ff;color:#6a3fc9}.kind.uns{background:#ffeec2;color:#8a6400}.kind.live{background:#eef1f7;color:#5d6785}
.src .url{font-size:12px;color:#5d6785;margin-top:7px;word-break:break-all;line-height:1.55}
.src .meta{font-size:12px;color:#5d6785;margin-top:5px}
.srcerr{margin-top:8px;font-size:13px;color:#b02a3f;background:#fff0f3;border-radius:12px;padding:9px 11px;line-height:1.55}
pre{background:#fff;border:1px solid #e6ebfa;border-radius:14px;padding:12px;overflow:auto;font-size:12px;white-space:pre-wrap;color:#3d4769;max-height:320px}
label.chk{display:flex;gap:8px;align-items:flex-start;font-size:13px;color:#3d4769;line-height:1.6;background:#fff7e0;border:1px solid #ffe2a3;border-radius:14px;padding:10px 12px}
label.chk input{min-height:0;width:18px;height:18px;margin-top:2px}
.addr{margin-top:10px;border-radius:14px;background:#eef1ff;border:1px solid #dbe4ff;padding:12px;font-size:13px;line-height:1.6;word-break:break-all;color:#33407c;font-weight:600}
.warn{margin-top:10px;font-size:13px;line-height:1.65;color:#7a5a00;background:#fff3d9;border:1px solid #ffe2a3;border-radius:14px;padding:11px 13px}
.pill{display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;background:#dcf7e8;color:#137a4a}
.pill.off{background:#ffe3e8;color:#b02a3f}
.foot{margin-top:14px;text-align:center;font-size:12px;color:#5d6785;line-height:1.7}
@media(min-width:860px){.stats{grid-template-columns:repeat(4,1fr)}}
</style></head><body>
<div class="blob b1"></div><div class="blob b2"></div>
<div class="wrap">
<div class="top"><h1><span>${SITE_NAME}</span> · 管理</h1><a class="btn" href="/" style="text-decoration:none;display:inline-flex;align-items:center">看目录</a><button class="btn" id="logoutBtn" type="button">退出登录</button></div>
<p class="err" id="globalErr"></p>
<div id="toast" role="status"></div>
<div class="stats">
<div class="stat"><div class="k">目录条目（全部）</div><div class="v" id="stItems">—</div><div class="s">含同名多源；首页只出能播的并合并同名</div></div>
<div class="stat"><div class="k">播放源（MacCMS）</div><div class="v" id="stSources">—</div><div class="s" id="stEnabled">—</div></div>
<div class="stat"><div class="k">分类数量</div><div class="v" id="stTypes">—</div><div class="s">由条目自动归类</div></div>
<div class="stat"><div class="k">登录会话</div><div class="v" style="font-size:16px;padding-top:6px">已登录</div><div class="s">HttpOnly Cookie · 7 天过期</div></div>
</div>

<div class="card grad big">
<h2>输剧名采集</h2>
<p>选个网站，输剧名，点采集。采好的资料自动进播放器，能搜能播。</p>
<div class="row"><select id="webSourceSelect" style="flex:1;min-width:160px"><option value="">先添加网站</option></select></div>
<div class="row"><input id="webKeyword" placeholder="输剧名，如：藏海传" style="flex:1;min-width:160px"></div>
<button class="btn pri big" id="startWebSearch" type="button">开始采集</button>
<p class="ok" id="webResult" style="font-size:15px;margin-top:10px"></p>
</div>

<div class="card big">
<h2>加网站</h2>
<p>填网站名和网址就行，类型和搜索方式自动认。</p>
<div class="row"><input id="webName" placeholder="网站名称，如：小宝" style="flex:1;min-width:140px"></div>
<div class="row"><input id="webBase" placeholder="网站网址，如 https://ibaotv.com" style="flex:1;min-width:200px"></div>
<label class="chk"><input id="webRights" type="checkbox"><span>我确认只采公开资料，不绕登录/付费。</span></label>
<div style="height:8px"></div>
<button class="btn pri big" id="addWebSource" type="button">添加网站</button>
<p class="ok" id="addWebMsg" style="font-size:16px;font-weight:700;margin-top:10px"></p>
<h3 id="mySitesTitle" style="margin:18px 0 4px;font-size:17px">已加的站</h3>
<div id="mySites"><p>读取中…</p></div>
</div>

<div class="card big">
<h2>订阅链接</h2>
<p>五条链接别填错地方：<b>订阅地址</b>只填播放器的「批量导入/导入链接」；手动添加单个点播源填<b>点播源地址</b>；直播订阅填<b>直播地址</b>。把订阅地址当单个源添加，打开只会看到一堆 JSON 原文。</p>
<div id="subState">读取中…</div>
<div style="height:8px"></div>
<div class="row" style="margin-bottom:2px"><label style="font-weight:700;flex:1">订阅地址（批量导入用，带点播+直播）</label><button class="btn" type="button" data-copy="subUrl">复制这条</button></div>
<input id="subUrl" readonly placeholder="订阅链接读取中…" style="width:100%;font-size:15px;padding:12px" onclick="this.select()">
<div style="height:8px"></div>
<div class="row" style="margin-bottom:2px"><label style="font-weight:700;flex:1">点播源地址（手动添加单个源用）</label><button class="btn" type="button" data-copy="vodUrl">复制这条</button></div>
<input id="vodUrl" readonly placeholder="点播源链接读取中…" style="width:100%;font-size:15px;padding:12px" onclick="this.select()">
<div style="height:8px"></div>
<div class="row" style="margin-bottom:2px"><label style="font-weight:700;flex:1">直播地址（直播订阅用，txt 格式）</label><button class="btn" type="button" data-copy="liveUrl">复制这条</button></div>
<input id="liveUrl" readonly placeholder="直播链接读取中…" style="width:100%;font-size:15px;padding:12px" onclick="this.select()">
<div style="height:8px"></div>
<div class="row" style="margin-bottom:2px"><label style="font-weight:700;flex:1">点播源地址 XML 版（老壳 type 0 用，上面 JSON 版能用就别用这个）</label><button class="btn" type="button" data-copy="vodXmlUrl">复制这条</button></div>
<input id="vodXmlUrl" readonly placeholder="XML 链接读取中…" style="width:100%;font-size:15px;padding:12px" onclick="this.select()">
<div style="height:8px"></div>
<div class="row" style="margin-bottom:2px"><label style="font-weight:700;flex:1">直播地址 m3u 版（只认 m3u 的播放器用）</label><button class="btn" type="button" data-copy="liveM3uUrl">复制这条</button></div>
<input id="liveM3uUrl" readonly placeholder="m3u 链接读取中…" style="width:100%;font-size:15px;padding:12px" onclick="this.select()">
<p>适配：OK影视/影视仓等 TVBox 壳、猫影视填订阅地址；老播放器手动加源填点播源地址；只认 XML 的老壳填 XML 版；直播 txt/m3u 二选一。</p>
<p class="ok" id="subMsg" style="font-size:16px;font-weight:700;margin-top:8px"></p>
<div style="height:8px"></div>
<button class="btn pri big" id="subCopy" type="button" disabled>复制导入地址</button>
<div style="margin-top:26px;border-top:1px dashed #d3daf2;padding-top:14px">
<p style="color:#b02a3f;font-weight:700">危险操作：重新生成后旧链接约 1 分钟内失效，播放器要改填新地址。没泄露别点。</p>
<button class="btn del" id="subRotate" type="button">重新生成链接（旧链接会失效）</button></div>
<h3 style="margin:18px 0 4px;font-size:17px">网盘解析</h3>
<p>阿里/夸克网盘线点开能播，要先扫码绑定自己的账号。凭证只存在你自己的解析站里。</p>
<a class="btn big" id="panAdmin" href="#" target="_blank" rel="noopener" style="display:block;text-align:center;text-decoration:none">网盘解析（扫码绑定阿里/夸克）</a>
<h3 style="margin:18px 0 4px;font-size:17px">直播源</h3>
<p>订阅里带直播，只出凤凰、中央和广东地方频道（另合并 iptv-org 与范明明/米古）。下面是主上游直播列表地址，可改。</p>
<div class="row"><input id="liveName" placeholder="直播名称" style="flex:1;min-width:120px"></div>
<div class="row"><input id="liveUpstream" placeholder="直播列表地址（m3u/txt）" style="flex:1;min-width:220px"></div>
<button class="btn big" id="liveSave" type="button">保存直播源</button>
<p class="ok" id="liveMsg" style="font-size:16px;font-weight:700;margin-top:10px"></p>
</div>


<details class="adv" id="musicBox">
<summary>音乐音源（洛雪 / MusicFree 脚本链接）</summary>
<div class="card big">
<h2>音乐音源</h2>
<p>这里只存脚本<b>链接</b>，不存脚本本体。启用的会进订阅地址的 music 段，播放器导入订阅时弹窗确认后自动下载安装；停用的不下发。链接泄露等于脚本链接泄露，订阅地址别外发。</p>
<div id="musicList"><p>读取中…</p></div>
<h3 style="margin:18px 0 4px;font-size:17px" id="musicFormTitle">添加音源</h3>
<div class="row"><input id="musicName" placeholder="名称，如：洛雪音源1" style="flex:1;min-width:160px"></div>
<div class="row"><select id="musicKind" style="flex:1;min-width:160px"><option value="lx">洛雪 LX</option><option value="mf">MusicFree MF</option></select></div>
<div class="row"><input id="musicUrl" placeholder="脚本链接，如 https://example.com/source.js" style="flex:1;min-width:220px"></div>
<label class="chk"><input id="musicEnabled" type="checkbox" checked><span>启用（进订阅，播放器导入时弹窗确认安装）</span></label>
<div style="height:8px"></div>
<button class="btn pri big" id="musicAdd" type="button">添加并保存</button>
<button class="btn big" id="musicCancelEdit" type="button" style="display:none;margin-top:8px">取消编辑</button>
<p class="ok" id="musicMsg" style="font-size:16px;font-weight:700;margin-top:10px"></p>
</div>
</details>

<details class="adv" id="advancedBox">
<summary>高级设置（源管理 / 批量导入 / 日志 / 改口令）</summary>

<div class="card">
<h2>网页采集源管理</h2>
<p>选一个已加的站，改它的搜索模板（<b>{keyword}</b> 代表关键词），点保存才生效。加网站时没认出的，在这里补填。</p>
<div class="row"><select id="tplSource" style="flex:1;min-width:150px"><option value="">先选站</option></select><select id="webKey" style="display:none"><option value="generic">通用网页</option><option value="iqiyi">爱奇艺页面</option><option value="tencent">腾讯视频页面</option><option value="youku">优酷页面</option></select></div>
<div class="row"><input id="webSearchTemplate" placeholder="搜索 URL 模板（可留空）如 https://example.com/search?key={keyword}" style="flex:1;min-width:260px"></div>
<div class="row"><button class="btn pri" id="saveTpl" type="button">保存搜索模板</button><button class="btn" id="reloadWeb" type="button">刷新网页库</button></div>
<p class="ok" id="tplMsg"></p>
<h2 style="margin-top:18px">批量导入影视详情页网址</h2>
<p>每行一个详情页 URL，最多 100 条；网址需属于上面「输剧名采集」里选定的网站。</p>
<textarea id="webUrls" rows="5" placeholder="https://www.example.com/movie/123.html
https://www.example.com/movie/456.html"></textarea>
<div class="row"><button class="btn pri" id="startWebImport" type="button">开始批量采集</button></div>
<h2 style="margin-top:18px">网页采集任务 / 日志</h2>
<div class="row"><input id="taskQ" placeholder="搜站名 / 剧名 / 原因" style="flex:1;min-width:160px"><button class="btn" id="taskSearch" type="button">搜索</button></div>
<pre id="webTasks">—</pre>
<div class="row"><button class="btn" id="taskPrev" type="button">上一页</button><span id="taskPageInfo"></span><button class="btn" id="taskNext" type="button">下一页</button></div>
<h2 style="margin-top:18px">已采集网页资料</h2>
<div class="row"><input id="itemQ" placeholder="搜剧名" style="flex:1;min-width:160px"><button class="btn" id="itemSearch" type="button">搜索</button></div>
<div id="webItems"></div>
<div class="row"><button class="btn" id="itemPrev" type="button">上一页</button><span id="itemPageInfo"></span><button class="btn" id="itemNext" type="button">下一页</button></div>
</div>

<div class="card">
<h2>来源与同步</h2>
<div class="row"><button class="btn pri" id="syncAll" type="button">同步全部启用源（等完成）</button><button class="btn" id="reload" type="button">刷新</button></div>
<div id="sources"></div>
<p class="ok" id="syncMsg"></p>
</div>

<div class="card">
<h2>新增 / 编辑来源</h2>
<input type="hidden" id="editId">
<div class="row"><input id="name" placeholder="来源名称" style="flex:1;min-width:150px">
<input id="api_url" placeholder="接口地址，如 https://example.com/api.php/provide/vod/" style="flex:2;min-width:220px"></div>
<div class="row"><select id="kind">
<option value="maccms">标准 MacCMS provide</option>
<option value="maccms-variant">MacCMS 变体（xinlang / api_mac10）</option>
<option value="generic">通用 JSON 列表</option>
<option value="unsupported">非标准接口（未支持）</option>
<option value="live">直播（预留，v1 不点播同步）</option>
</select>
<label style="font-size:14px"><input id="enabled" type="checkbox" checked style="min-height:0"> 启用</label></div>
<label class="chk"><input id="rightsConfirm" type="checkbox"><span>我确认对这个接口有权使用（只采有权使用的接口元数据，不绕过登录/付费/DRM）。勾选会留痕确认时间；没勾选保存不了。</span></label>
<div class="row"><button class="btn pri" id="saveSrc" type="button">保存来源</button><button class="btn" id="cancelEdit" type="button" style="display:none">取消编辑</button></div>
</div>

<div class="card">
<h2>CSV 批量导入（点播源收藏表）</h2>
<p>表头应为：序号,资源名称,类型,地址,状态。地址尾部的重复括号网址会自动截掉；没有可用地址的行会跳过并回显，不会编造补全；按清洗后地址去重。导入即视为确认对这些接口有权使用并留痕。整份收藏只在后台导入，不要进公开仓库。</p>
<textarea id="csvText" rows="6" placeholder="在这里粘贴 CSV 全文，或用下方按钮选择 .csv 文件"></textarea>
<div class="row"><label class="btn" style="display:inline-flex;align-items:center;cursor:pointer">选择 CSV 文件<input id="csvFile" type="file" accept=".csv,text/csv" style="display:none"></label><span id="csvFileName"></span><button class="btn pri" id="importCsv" type="button">导入 CSV</button></div>
<pre id="csvResult">导入结果会显示在这里</pre>
</div>

<div class="card">
<h2>同步日志</h2>
<pre id="logs">—</pre>
<div class="row"><button class="btn" id="logPrev" type="button">上一页</button><span id="logPageInfo"></span><button class="btn" id="logNext" type="button">下一页</button></div>
<h2 style="margin-top:18px">设置说明</h2>
<p>定时采集：每 6 小时一轮（北京时间 2/8/14/20 点），每源先拉最新页+历年各一页+老库一页；播放检测每 2 小时跑一轮（死线当天确认、按延迟排线路）。初始口令存于 Worker secret ADMIN_TOKEN，后台改过的口令只存哈希，页面不回显明文。权利方投诉下架联系：${complaintLine()}（部署时填真实邮箱，违规源在上面停用即可下架。）</p>
</div>
<div class="card">
<h2>修改管理口令</h2>
<p>改成你好记的口令，下次登录（前台和后台同一个）就用新口令；改完当前页面保持登录，其它设备上的登录会失效，旧口令立即失效。至少 6 位，只存哈希不存明文。</p>
<div class="row"><input id="newPw" type="password" placeholder="新口令（至少6位）" autocomplete="new-password" style="flex:1;min-width:160px">
<input id="confirmPw" type="password" placeholder="再输一遍新口令" autocomplete="new-password" style="flex:1;min-width:160px">
<button class="btn pri" id="savePw" type="button">保存新口令</button></div>
<p class="ok" id="pwMsg"></p>
</div>

</details>
<p class="foot">仅个人使用 · 页面不公开收录（noindex/no-follow）<br>本站只存目录元数据，不存、不转发视频文件。</p>
</div>
<script>
var toastTimer=null;
function showToast(m, ok){
  var t=document.getElementById('toast'); if(!t) return;
  if(!m){ t.style.display='none'; return; }
  t.textContent=m; t.className=ok?'ok':''; t.style.display='block';
  if(toastTimer) clearTimeout(toastTimer);
  toastTimer=setTimeout(function(){ t.style.display='none'; }, ok?5000:9000);
}
function showErr(m){ document.getElementById('globalErr').textContent=m||''; showToast(m||'', false); }
function showOk(m){ document.getElementById('globalErr').textContent=''; showToast(m||'', true); }
function fmtBJ(v){ if(!v) return '—'; var t=String(v).trim(); var d;
  if(/Z$|[+-]\d\d:?\d\d$/.test(t)) d=new Date(t);
  else d=new Date(t.replace(' ','T')+'Z'); // 库里存的是 UTC，显示转北京时间
  if(isNaN(d.getTime())) return t;
  var bj=new Date(d.getTime()+8*3600000);
  function z(n){ return (n<10?'0':'')+n; }
  return (bj.getUTCMonth()+1)+'月'+bj.getUTCDate()+'日 '+z(bj.getUTCHours())+':'+z(bj.getUTCMinutes())+'（北京时间）'; }
function zhErr(m){ m=String(m||'');
  if(/aborted|aborterror/i.test(m)) return '请求超时被中断（下轮自动重试）';
  if(/timeout|timed out/i.test(m)) return '请求超时（下轮自动重试）';
  if(/fetch failed|network/i.test(m)) return '网络连接失败（下轮自动重试）';
  if(/search failed/i.test(m)) return m.replace(/search failed/i,'搜索采集失败');
  return m; }
function statusZh(st){ return {success:'成功',failed:'失败',queued:'排队中',running:'采集中',error:'出错',ok:'成功'}[st]||st||'—'; }
function api(path, opts){
  opts=opts||{}; opts.headers=opts.headers||{};
  if(window.AbortController&&!opts.signal){ var ctrl=new AbortController(); opts.signal=ctrl.signal; setTimeout(function(){ ctrl.abort(); },20000); }
  var isJson=opts.body&&opts.headers['Content-Type']==='application/json';
  return fetch(path,opts).catch(function(e){ throw new Error(e&&e.name==='AbortError'?'请求超时，刷新页面重试':'网络请求失败：'+(e&&e.message||e)); }).then(function(r){
    return r.json().catch(function(){ return {}; }).then(function(d){
      if(r.status===401){ location.href='/login?next=/admin'; throw new Error('请重新登录'); }
      if(!r.ok) throw new Error(d.error||('HTTP '+r.status));
      return d;
    });
  });
}
function kindLabel(k){
  if(k==='maccms') return ['标准 MacCMS',''];
  if(k==='maccms-variant') return ['MacCMS 变体',' var'];
  if(k==='generic') return ['通用 JSON',''];
  if(k==='unsupported') return ['非标准 · 未支持',' uns'];
  if(k==='live') return ['直播（预留）',' live'];
  return [k,''];
}
var lastImportUrl='';
function setSubUrl(u,vod,live,vodXml,liveM3u){
  lastImportUrl=u||'';
  var inp=document.getElementById('subUrl');
  inp.value=lastImportUrl;
  inp.placeholder=lastImportUrl?'':'暂无可显示的订阅链接';
  document.getElementById('vodUrl').value=vod||'';
  document.getElementById('liveUrl').value=live||'';
  document.getElementById('vodXmlUrl').value=vodXml||'';
  document.getElementById('liveM3uUrl').value=liveM3u||'';
  document.getElementById('subCopy').disabled=!lastImportUrl;
}
function loadSub(){
  api('/api/admin/subscription').then(function(d){
    if(d.pan_admin_url) document.getElementById('panAdmin').href=d.pan_admin_url;
    var box=document.getElementById('subState');
    if(d.configured){
      box.innerHTML=''; var p=document.createElement('span'); p.className='pill'; p.textContent='令牌有效中'; box.appendChild(p);
      box.appendChild(document.createTextNode(' 上次生成：'+fmtBJ(d.created_at)+' · 完整链接在下面，点一下全选可手动复制'));
      setSubUrl(d.import_url||'',d.vod_url||'',d.live_url||'',d.vod_xml_url||'',d.live_m3u_url||'');
      if(!d.import_url) document.getElementById('subMsg').textContent='旧令牌明文未保存，显示不出来；重新生成后会一直显示。';
    } else {
      box.innerHTML=''; var p2=document.createElement('span'); p2.className='pill off'; p2.textContent='尚未生成'; box.appendChild(p2);
      box.appendChild(document.createTextNode(' 点「重新生成链接」生成后，把带令牌的地址填进播放器。'));
      setSubUrl('');
    }
  }).catch(function(e){ document.getElementById('subState').textContent='订阅链接读取失败：'+e.message+'（刷新页面重试）'; showErr(e.message); });
}
document.getElementById('subRotate').addEventListener('click',function(){
  if(!confirm('确定重新生成订阅令牌？旧令牌约 1 分钟内失效，播放器要改填新地址。')) return;
  if(!confirm('再确认一次：真的重新生成？旧链接马上不能用。')) return;
  api('/api/admin/subscription/rotate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirm:true})}).then(function(d){
    setSubUrl(d.import_url,d.vod_url,d.live_url,d.vod_xml_url,d.live_m3u_url);
    document.getElementById('subMsg').textContent='新订阅链接已生成，在上面框里，可复制。';
    showOk('新订阅链接已生成，记得复制到播放器。'); loadSub();
  }).catch(function(e){ showErr(e.message); });
});
document.getElementById('subCopy').addEventListener('click',function(){
  var inp=document.getElementById('subUrl'); var msg=document.getElementById('subMsg');
  if(!lastImportUrl){ msg.textContent='暂无链接可复制，先重新生成。'; showErr('暂无链接可复制'); return; }
  function manual(){
    inp.focus(); inp.select(); inp.setSelectionRange(0,inp.value.length);
    var ok=false; try{ ok=document.execCommand('copy'); }catch(e){}
    if(ok){ msg.textContent='已复制导入地址，去播放器里粘贴。'; showOk('已复制导入地址，去播放器里粘贴。'); }
    else { msg.textContent='自动复制失败，链接已全选，按 Ctrl+C 手动复制。'; showErr('自动复制失败，链接已全选，按 Ctrl+C 手动复制'); }
  }
  if(navigator.clipboard&&navigator.clipboard.writeText){
    navigator.clipboard.writeText(lastImportUrl).then(function(){
      msg.textContent='已复制导入地址，去播放器里粘贴。'; showOk('已复制导入地址，去播放器里粘贴。');
    }).catch(manual);
  } else manual();
});
document.querySelectorAll('[data-copy]').forEach(function(b){ b.addEventListener('click',function(){
  var inp=document.getElementById(b.getAttribute('data-copy')); if(!inp||!inp.value){ showErr('这条链接还没生成'); return; }
  function manual(){ inp.focus(); inp.select(); var ok=false; try{ ok=document.execCommand('copy'); }catch(e){}
    if(ok) showOk('已复制这条链接'); else showErr('自动复制失败，链接已全选，手动复制'); }
  if(navigator.clipboard&&navigator.clipboard.writeText) navigator.clipboard.writeText(inp.value).then(function(){ showOk('已复制这条链接'); }).catch(manual);
  else manual();
}); });
function loadLive(){
  api('/api/admin/live').then(function(d){
    document.getElementById('liveName').value=d.name||'';
    document.getElementById('liveUpstream').value=d.upstream||'';
  }).catch(function(e){ document.getElementById('liveMsg').textContent='直播源读取失败：'+e.message; });
}
document.getElementById('liveSave').addEventListener('click',function(){
  var name=document.getElementById('liveName').value.trim();
  var upstream=document.getElementById('liveUpstream').value.trim();
  var msg=document.getElementById('liveMsg');
  if(!upstream){ msg.textContent='先填直播列表地址'; return; }
  msg.textContent='保存中…';
  api('/api/admin/live',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:name,upstream:upstream})}).then(function(){
    msg.textContent='已保存，播放器重新导入订阅后直播更新。'; showOk('直播源已保存');
  }).catch(function(e){ msg.textContent='保存失败：'+e.message; showErr(e.message); });
});
document.getElementById('logoutBtn').addEventListener('click',function(){
  fetch('/api/auth/logout',{method:'POST'}).then(function(){ location.href='/login'; });
});
document.getElementById('savePw').addEventListener('click',function(){
  var pw=document.getElementById('newPw').value.trim();
  var pw2=document.getElementById('confirmPw').value.trim();
  var msg=document.getElementById('pwMsg');
  if(pw.length<6){ msg.textContent='新口令至少 6 位'; return; }
  if(pw!==pw2){ msg.textContent='两次输入的新口令不一致'; return; }
  api('/api/admin/password',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({new_password:pw,confirm_password:pw2})}).then(function(d){
    document.getElementById('newPw').value=''; document.getElementById('confirmPw').value='';
    msg.textContent=d.note||'口令已改好，下次登录用新口令。'; showErr('');
  }).catch(function(e){ msg.textContent=e.message; });
});
function sourceCard(s){
  var d=document.createElement('div'); d.className='src';
  var head=document.createElement('div');
  var nm=document.createElement('span'); nm.className='nm'; nm.textContent='#'+s.id+' '+s.name; head.appendChild(nm);
  var kl=kindLabel(s.kind); var kb=document.createElement('span'); kb.className='kind'+kl[1]; kb.textContent=kl[0]; head.appendChild(kb);
  head.appendChild(document.createTextNode(s.enabled?' · 已启用':' · 已停用'));
  d.appendChild(head);
  var url=document.createElement('div'); url.className='url'; url.textContent=s.api_url; d.appendChild(url);
  var meta=document.createElement('div'); meta.className='meta';
  meta.textContent='上次同步 '+fmtBJ(s.last_sync_at)+' · 状态 '+statusZh(s.last_status)+' · 下次拉取第 '+(s.next_page||1)+' 页'+(s.rights_confirmed_at?' · 权利确认 '+fmtBJ(s.rights_confirmed_at):' · 未留痕确认');
  d.appendChild(meta);
  if(s.last_error){ var er=document.createElement('div'); er.className='srcerr'; er.textContent=zhErr(s.last_error); d.appendChild(er); }
  var row=document.createElement('div'); row.className='row';
  function mk(label, cls, fn){ var b=document.createElement('button'); b.type='button'; b.className='btn '+cls; b.textContent=label; b.onclick=fn; return b; }
  row.appendChild(mk('同步','pri',function(){ document.getElementById('syncMsg').textContent='同步「'+s.name+'」中…'; api('/api/admin/sources/'+s.id+'/sync?wait=1&pages=2',{method:'POST'}).then(function(){ document.getElementById('syncMsg').textContent='同步完成'; loadAll(); }).catch(function(e){ showErr(e.message); }); }));
  row.appendChild(mk(s.enabled?'停用':'启用','',function(){ api('/api/admin/sources/'+s.id,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled:s.enabled?0:1})}).then(loadAll).catch(function(e){ showErr(e.message); }); }));
  row.appendChild(mk('编辑','',function(){
    document.getElementById('editId').value=s.id;
    document.getElementById('name').value=s.name;
    document.getElementById('api_url').value=s.api_url;
    document.getElementById('kind').value=s.kind;
    document.getElementById('enabled').checked=!!s.enabled;
    document.getElementById('rightsConfirm').checked=false;
    document.getElementById('cancelEdit').style.display='';
    window.scrollTo(0,0);
  }));
  row.appendChild(mk('删除','del',function(){
    if(!confirm('确定删除「'+s.name+'」及其全部目录条目？删后可重新导入。此确认不可批量误点。')) return;
    if(!confirm('再次确认：真的删除「'+s.name+'」？')) return;
    api('/api/admin/sources/'+s.id,{method:'DELETE'}).then(loadAll).catch(function(e){ showErr(e.message); });
  }));
  d.appendChild(row);
  return d;
}
function loadAll(){
  showErr('');
  api('/api/admin/stats').then(function(d){
    document.getElementById('stItems').textContent=d.items;
    document.getElementById('stSources').textContent=d.sources;
    document.getElementById('stEnabled').textContent='启用 '+d.enabled_sources+' 个 · 网页站 '+(d.web_sources||0)+' 个（启用 '+(d.enabled_web_sources||0)+'）';
    document.getElementById('stTypes').textContent=d.types;
  }).catch(function(){});
  api('/api/admin/sources').then(function(d){
    var box=document.getElementById('sources'); box.textContent='';
    (d.sources||[]).forEach(function(s){ box.appendChild(sourceCard(s)); });
    if(!(d.sources||[]).length) box.textContent='暂无来源，请先新增或导入 CSV。';
  }).catch(function(){});
  loadSyncLogs();
  loadSub(); loadLive();
}
var logPage=1, logHasMore=false;
function loadSyncLogs(){
  api('/api/admin/sync-logs?limit=15&page='+logPage).then(function(d){
    logHasMore=!!d.has_more;
    var lines=(d.logs||[]).map(function(l){ return fmtBJ(l.finished_at||l.started_at)+' · '+(l.source_name||('来源'+l.source_id))+' · '+statusZh(l.status)+' · 拉取'+l.fetched+' 入库'+l.upserted+' 页数'+l.pages+(l.error?' · 原因：'+zhErr(l.error):''); });
    document.getElementById('logs').textContent=lines.length?lines.join(String.fromCharCode(10)):'暂无日志';
    document.getElementById('logPageInfo').textContent='第 '+logPage+' 页';
    document.getElementById('logPrev').disabled=logPage<=1;
    document.getElementById('logNext').disabled=!logHasMore;
  }).catch(function(){});
}
document.getElementById('logPrev').addEventListener('click',function(){ if(logPage>1){ logPage--; loadSyncLogs(); } });
document.getElementById('logNext').addEventListener('click',function(){ if(logHasMore){ logPage++; loadSyncLogs(); } });
document.getElementById('reload').addEventListener('click',loadAll);
document.getElementById('syncAll').addEventListener('click',function(){
  document.getElementById('syncMsg').textContent='同步全部启用源中，请稍等…';
  api('/api/admin/sync-all?wait=1&pages=2',{method:'POST'}).then(function(){ document.getElementById('syncMsg').textContent='同步全部完成'; loadAll(); }).catch(function(e){ showErr(e.message); });
});
document.getElementById('cancelEdit').addEventListener('click',function(){
  document.getElementById('editId').value=''; document.getElementById('name').value=''; document.getElementById('api_url').value='';
  document.getElementById('rightsConfirm').checked=false;
  document.getElementById('cancelEdit').style.display='none';
});
document.getElementById('saveSrc').addEventListener('click',function(){
  var id=document.getElementById('editId').value;
  var body={name:document.getElementById('name').value.trim(), api_url:document.getElementById('api_url').value.trim(), kind:document.getElementById('kind').value, enabled:document.getElementById('enabled').checked?1:0, rights_confirmed:document.getElementById('rightsConfirm').checked};
  var p=id?api('/api/admin/sources/'+id,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}):api('/api/admin/sources',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  p.then(function(){ document.getElementById('cancelEdit').click(); loadAll(); }).catch(function(e){ showErr(e.message); });
});
document.getElementById('csvFile').addEventListener('change',function(ev){
  var f=ev.target.files&&ev.target.files[0]; if(!f) return; document.getElementById('csvFileName').textContent=f.name;
  var rd=new FileReader();
  rd.onload=function(){ document.getElementById('csvText').value=String(rd.result||''); refreshFormStates(); };
  rd.readAsText(f,'UTF-8');
});
document.getElementById('importCsv').addEventListener('click',function(){
  var txt=document.getElementById('csvText').value;
  if(!txt.trim()){ showErr('请先粘贴 CSV 或选择 .csv 文件'); return; }
  api('/api/admin/import-csv',{method:'POST',headers:{'Content-Type':'text/plain; charset=utf-8'},body:txt}).then(function(d){
    document.getElementById('csvResult').textContent=JSON.stringify(d,null,2);
    loadAll();
  }).catch(function(e){ showErr(e.message); });
});
function webApi(path, opts){ return api(path,opts); }
function loadWebSources(){
  webApi('/api/admin/web-sources').then(function(d){
    var list=d.sources||[];
    var sel=document.getElementById('webSourceSelect'); var prevSel=sel.value; sel.textContent='';
    var tplSel=document.getElementById('tplSource'); var prevTpl=tplSel.value; tplSel.textContent=''; window._webSrcTpl={};
    list.forEach(function(src){ var o2=document.createElement('option'); o2.value=src.id; o2.textContent=src.name; tplSel.appendChild(o2); window._webSrcTpl[src.id]=src.search_url_template||''; });
    if(prevTpl&&window._webSrcTpl[prevTpl]!==undefined) tplSel.value=prevTpl;
    document.getElementById('webSearchTemplate').value=tplSel.value?(window._webSrcTpl[tplSel.value]||''):'';
    var box=document.getElementById('mySites'); box.textContent='';
    document.getElementById('mySitesTitle').textContent='已加的站（共 '+list.length+' 个）';
    list.forEach(function(src){ var o=document.createElement('option'); o.value=src.id; o.textContent=src.name; sel.appendChild(o);
      var row=document.createElement('div'); row.className='src';
      var h=document.createElement('div'); h.className='nm'; h.textContent=src.name+' · '+(src.enabled?'启用中':'已停用'); row.appendChild(h);
      var u=document.createElement('div'); u.className='url'; u.textContent=src.base_url; row.appendChild(u);
      var btns=document.createElement('div'); btns.className='row';
      var b=document.createElement('button'); b.className='btn'; b.type='button'; b.textContent=src.enabled?'停用':'启用';
      b.onclick=function(){ webApi('/api/admin/web-sources/'+src.id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled:!src.enabled})}).then(function(){ showOk(src.name+(src.enabled?' 已停用':' 已启用')); loadWebSources(); }).catch(function(e){showErr(e.message);}); };
      btns.appendChild(b);
      var del=document.createElement('button'); del.className='btn del'; del.type='button'; del.textContent='删除';
      del.onclick=function(){ if(!confirm('删除「'+src.name+'」这个站？它采的资料也会一起删。')) return; if(!confirm('再确认一次：真的删除「'+src.name+'」？')) return;
        del.disabled=true; del.textContent='删除中…';
        webApi('/api/admin/web-sources/'+src.id,{method:'DELETE'}).then(function(){ showOk('已删除：'+src.name); loadWebSources(); loadWebItems(); }).catch(function(e){ del.disabled=false; del.textContent='删除'; showErr('删除失败：'+e.message); }); };
      btns.appendChild(del); row.appendChild(btns); box.appendChild(row);
    });
    if(!list.length){ box.innerHTML='<p>还没加站，在上面填名字和网址添加。</p>'; sel.innerHTML='<option value="">先添加网站</option>'; }
    else { var pick=null; for(var i=0;i<sel.options.length;i++){ if(sel.options[i].value===prevSel) pick=prevSel; }
      if(!pick){ for(var j=0;j<sel.options.length;j++){ if(/TMDB/i.test(sel.options[j].textContent)) { pick=sel.options[j].value; break; } } }
      if(pick) sel.value=pick; } refreshFormStates();
  }).catch(function(e){ document.getElementById('mySites').innerHTML='<p>站点列表读取失败：'+e.message+'</p>'; showErr(e.message); });
}
var itemPage=1, itemHasMore=false;
function loadWebItems(){
  var q=document.getElementById('itemQ').value.trim();
  webApi('/api/admin/web-items?limit=20&page='+itemPage+(q?'&q='+encodeURIComponent(q):'')).then(function(d){
    itemHasMore=!!d.has_more;
    var box=document.getElementById('webItems'); box.textContent='';
    (d.items||[]).forEach(function(it){ var row=document.createElement('div'); row.className='src'; var t=document.createElement('div'); t.className='nm'; t.textContent=it.title||'未命名页面'; row.appendChild(t); var p=document.createElement('div'); p.className='url'; p.textContent=(it.year||'')+' · '+(it.source_name||'')+' · '+fmtBJ(it.updated_at)+' · '+it.canonical_url; row.appendChild(p); if(it.description){var desc=document.createElement('div');desc.className='meta';desc.textContent=it.description.slice(0,220);row.appendChild(desc);} box.appendChild(row); });
    if(!(d.items||[]).length) box.textContent=q?'没搜到，换个词试试':'暂无采集资料';
    document.getElementById('itemPageInfo').textContent='第 '+itemPage+' 页';
    document.getElementById('itemPrev').disabled=itemPage<=1;
    document.getElementById('itemNext').disabled=!itemHasMore;
  }).catch(function(e){showErr(e.message);});
}
document.getElementById('addWebSource').addEventListener('click',function(){
  var btn=this, msgEl=document.getElementById('addWebMsg');
  function fail(m, focusId){ msgEl.style.color='#b02a3f'; msgEl.textContent=m; showErr(m);
    if(focusId){ var el=document.getElementById(focusId); if(el){ el.scrollIntoView({block:'center'}); if(el.focus) el.focus(); } } }
  var baseRaw=document.getElementById('webBase').value.trim();
  if(!baseRaw){ fail('先填网站网址，再点添加。','webBase'); return; }
  var lowBase=baseRaw.toLowerCase(); if(lowBase.indexOf('http://')!==0&&lowBase.indexOf('https://')!==0) baseRaw='https://'+baseRaw;
  var host=''; try{ host=new URL(baseRaw).hostname.toLowerCase(); }catch(e){}
  if(!host){ fail('网址不对，检查一下再添加。','webBase'); return; }
  if(!document.getElementById('webRights').checked){
    var chk=document.getElementById('webRights'); chk.parentNode.style.outline='3px solid #b02a3f';
    fail('先勾上上面那句确认，才能添加。','webRights'); return;
  }
  document.getElementById('webRights').parentNode.style.outline='';
  var nameVal=document.getElementById('webName').value.trim()||host;
  var keyVal=document.getElementById('webKey').value, tplVal='', inferred=true; // 搜索模板改在高级设置里按站保存，加站自动认
  if(!tplVal){
    if((host==='themoviedb.org'||host.slice(-15)==='.themoviedb.org')){ keyVal='generic'; tplVal='https://www.themoviedb.org/search?query={keyword}&language=zh-CN'; }
    else if((host==='iqiyi.com'||host.slice(-10)==='.iqiyi.com')){ keyVal='iqiyi'; tplVal='https://so.iqiyi.com/so/q_{keyword}'; }
    else if((host==='v.qq.com'||host.slice(-9)==='.v.qq.com')){ keyVal='tencent'; tplVal='https://v.qq.com/x/search/?q={keyword}'; }
    else if((host==='youku.com'||host.slice(-10)==='.youku.com')){ keyVal='youku'; tplVal='https://so.youku.com/search_video/q_{keyword}'; }
    else { keyVal='generic'; tplVal='https://'+host+'/vodsearch/-------------.html?wd={keyword}'; }
  }
  var body={name:nameVal,base_url:baseRaw,site_key:keyVal,search_url_template:tplVal,rights_confirmed:true};
  btn.disabled=true; btn.textContent='添加中…'; msgEl.style.color=''; msgEl.textContent='正在添加「'+nameVal+'」…';
  webApi('/api/admin/web-sources',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  .then(function(d){ var nm=(d.source&&d.source.name)||body.name;
    var msg='已添加：'+nm+'。'+(d.note?d.note+'。':'在下面「已加的站」里能看到。');
    msgEl.style.color='#137a4a'; msgEl.textContent=msg; showOk(msg);
    document.getElementById('webName').value=''; document.getElementById('webBase').value='';
    document.getElementById('webRights').checked=false;
    loadWebSources(); })
  .catch(function(e){ fail('添加失败：'+e.message); })
  .then(function(){ btn.disabled=false; btn.textContent='添加网站'; });
});
document.getElementById('startWebImport').addEventListener('click',function(){ var urls=document.getElementById('webUrls').value.split(String.fromCharCode(10)).map(function(x){return x.trim();}).filter(Boolean); var sid=Number(document.getElementById('webSourceSelect').value); if(!sid||!urls.length){showErr('先选择网页采集源，并粘贴详情页网址');return;} webApi('/api/admin/web-import',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({source_id:sid,urls:urls})}).then(function(d){document.getElementById('webResult').textContent='任务已创建：#'+d.task_id+'。采集完成后点击刷新网页库。';showOk('批量采集任务已创建：#'+d.task_id);}).catch(function(e){showErr(e.message);}); });
document.getElementById('startWebSearch').addEventListener('click',function(){ var sid=Number(document.getElementById('webSourceSelect').value), keyword=document.getElementById('webKeyword').value.trim(); if(!sid||!keyword){showErr('先选择来源并输入关键词');return;} webApi('/api/admin/web-search',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({source_id:sid,keyword:keyword})}).then(function(d){document.getElementById('webResult').textContent='搜索采集任务已创建：#'+d.task_id+'。完成后刷新网页库。';showOk('搜索采集任务已创建：#'+d.task_id);}).catch(function(e){showErr(e.message);}); });
var taskPage=1, taskHasMore=false;
function loadWebTasks(){
  var q=document.getElementById('taskQ').value.trim(); var qs=q?'&q='+encodeURIComponent(q):'';
  Promise.all([webApi('/api/admin/web-tasks?limit=15&page='+taskPage+qs),webApi('/api/admin/web-logs?limit=15&page='+taskPage+qs)]).then(function(a){
    taskHasMore=!!(a[0].has_more||a[1].has_more);
    var lines=(a[0].tasks||[]).map(function(t){ var kw=''; try{ var pl=JSON.parse(t.payload||'{}'); kw=pl.keyword||(pl.urls&&pl.urls[0])||''; }catch(e){}
      return fmtBJ(t.finished_at||t.created_at)+' · '+(t.source_name||'未知站')+' · '+(kw?'《'+kw+'》':'')+' · '+(t.task_type==='search'?'搜索采集':'批量导入')+' · '+statusZh(t.status)+(t.error?' · 原因：'+zhErr(t.error):''); });
    var logs=(a[1].logs||[]).map(function(l){ return fmtBJ(l.created_at)+' · '+(l.source_name||'未知站')+' · '+(l.title?'《'+l.title+'》':'')+' · '+statusZh(l.status)+(l.message?' · '+zhErr(l.message):''); });
    document.getElementById('webTasks').textContent=(lines.concat(logs).join(String.fromCharCode(10))||(q?'没搜到，换个词试试':'暂无任务'));
    document.getElementById('taskPageInfo').textContent='第 '+taskPage+' 页';
    document.getElementById('taskPrev').disabled=taskPage<=1;
    document.getElementById('taskNext').disabled=!taskHasMore;
  }).catch(function(e){showErr(e.message);});
}
document.getElementById('taskSearch').addEventListener('click',function(){ taskPage=1; loadWebTasks(); });
document.getElementById('taskQ').addEventListener('keydown',function(e){ if(e.key==='Enter'){ taskPage=1; loadWebTasks(); } });
document.getElementById('taskPrev').addEventListener('click',function(){ if(taskPage>1){ taskPage--; loadWebTasks(); } });
document.getElementById('taskNext').addEventListener('click',function(){ if(taskHasMore){ taskPage++; loadWebTasks(); } });
document.getElementById('itemSearch').addEventListener('click',function(){ itemPage=1; loadWebItems(); });
document.getElementById('itemQ').addEventListener('keydown',function(e){ if(e.key==='Enter'){ itemPage=1; loadWebItems(); } });
document.getElementById('itemPrev').addEventListener('click',function(){ if(itemPage>1){ itemPage--; loadWebItems(); } });
document.getElementById('itemNext').addEventListener('click',function(){ if(itemHasMore){ itemPage++; loadWebItems(); } });
document.getElementById('tplSource').addEventListener('change',function(){ document.getElementById('webSearchTemplate').value=(window._webSrcTpl||{})[this.value]||''; });
document.getElementById('saveTpl').addEventListener('click',function(){
  var sid=document.getElementById('tplSource').value; var tpl=document.getElementById('webSearchTemplate').value.trim();
  if(!sid){ showErr('先选一个站'); return; }
  webApi('/api/admin/web-sources/'+sid,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({search_url_template:tpl})})
  .then(function(){ document.getElementById('tplMsg').textContent='搜索模板已保存'; showOk('搜索模板已保存'); loadWebSources(); })
  .catch(function(e){ showErr('保存失败：'+e.message); });
});
document.getElementById('reloadWeb').addEventListener('click',function(){loadWebSources();loadWebItems();loadWebTasks();});

var musicSources=[]; var musicEditIdx=-1;
function musicMsg(t,ok){ var el=document.getElementById('musicMsg'); el.textContent=t||''; el.style.color=ok?'':'#b02a3f'; if(t) showToast(t,!!ok); }
function renderMusicSources(){
  var box=document.getElementById('musicList'); box.innerHTML='';
  if(!musicSources.length){ var p=document.createElement('p'); p.textContent='还没有音乐音源，在下面添加。'; box.appendChild(p); return; }
  musicSources.forEach(function(src,idx){
    var card=document.createElement('div'); card.className='src';
    var head=document.createElement('div');
    var nm=document.createElement('span'); nm.className='nm'; nm.textContent=src.name; head.appendChild(nm);
    var kd=document.createElement('span'); kd.className='kind'; kd.textContent=src.kind==='mf'?'MusicFree':'洛雪 LX'; head.appendChild(kd);
    var pill=document.createElement('span'); pill.className='pill'+(src.enabled?'':' off'); pill.style.marginLeft='8px'; pill.textContent=src.enabled?'启用中':'已停用'; head.appendChild(pill);
    card.appendChild(head);
    var u=document.createElement('div'); u.className='url'; u.textContent=src.url; card.appendChild(u);
    var row=document.createElement('div'); row.className='row';
    function mkBtn(label,cls,fn){ var b=document.createElement('button'); b.type='button'; b.className='btn '+cls; b.textContent=label; b.onclick=function(){ fn(b); }; row.appendChild(b); return b; }
    mkBtn(src.enabled?'停用':'启用','',function(b){ var next=musicSources.map(function(x,i){ return i===idx?{name:x.name,kind:x.kind,url:x.url,enabled:!x.enabled}:x; }); saveMusicSources(next,src.name+(src.enabled?' 已停用':' 已启用'),b); });
    mkBtn('编辑','',function(){ musicEditIdx=idx; document.getElementById('musicName').value=src.name; document.getElementById('musicKind').value=src.kind; document.getElementById('musicUrl').value=src.url; document.getElementById('musicEnabled').checked=!!src.enabled; document.getElementById('musicFormTitle').textContent='编辑音源：'+src.name; document.getElementById('musicAdd').textContent='保存修改'; document.getElementById('musicCancelEdit').style.display=''; refreshFormStates(); document.getElementById('musicName').focus(); });
    mkBtn('删除','del',function(b){ if(!confirm('确定删除音乐音源「'+src.name+'」？')) return; var next=musicSources.filter(function(x,i){ return i!==idx; }); if(musicEditIdx===idx) resetMusicForm(); saveMusicSources(next,'已删除：'+src.name,b); });
    card.appendChild(row); box.appendChild(card);
  });
}
function resetMusicForm(){ musicEditIdx=-1; document.getElementById('musicName').value=''; document.getElementById('musicKind').value='lx'; document.getElementById('musicUrl').value=''; document.getElementById('musicEnabled').checked=true; document.getElementById('musicFormTitle').textContent='添加音源'; document.getElementById('musicAdd').textContent='添加并保存'; document.getElementById('musicCancelEdit').style.display='none'; refreshFormStates(); }
function saveMusicSources(next,okText,btn){
  if(btn) btn.disabled=true;
  return api('/api/admin/music-sources',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({sources:next})}).then(function(d){
    musicSources=d.sources||[]; renderMusicSources(); musicMsg(okText||'已保存',true); return true;
  }).catch(function(e){ musicMsg('保存失败：'+e.message,false); loadMusicSources(); return false; }).then(function(ok){ if(btn) btn.disabled=false; return ok; });
}
function loadMusicSources(){
  return api('/api/admin/music-sources').then(function(d){ musicSources=d.sources||[]; renderMusicSources(); })
  .catch(function(e){ document.getElementById('musicList').innerHTML=''; var p=document.createElement('p'); p.textContent='音乐音源读取失败：'+e.message+'（刷新页面重试）'; document.getElementById('musicList').appendChild(p); });
}
document.getElementById('musicAdd').addEventListener('click',function(){
  var item={name:document.getElementById('musicName').value.trim(),kind:document.getElementById('musicKind').value,url:document.getElementById('musicUrl').value.trim(),enabled:document.getElementById('musicEnabled').checked};
  if(!item.name||!item.url){ musicMsg('名称和脚本链接都要填',false); return; }
  var next=musicSources.slice();
  if(musicEditIdx>=0) next[musicEditIdx]=item; else next.push(item);
  var wasEdit=musicEditIdx>=0;
  saveMusicSources(next,(wasEdit?'已保存修改：':'已添加：')+item.name,this).then(function(ok){ if(ok) resetMusicForm(); });
});
document.getElementById('musicCancelEdit').addEventListener('click',resetMusicForm);
loadMusicSources();

function refreshFormStates(){
  function v(id){ var e=document.getElementById(id); return e?e.value.trim():''; }
  function dis(id,off){ var e=document.getElementById(id); if(e) e.disabled=!!off; }
  dis('startWebSearch', !(v('webSourceSelect')&&v('webKeyword')));
  dis('addWebSource', !(v('webBase')&&document.getElementById('webRights').checked));
  dis('startWebImport', !(v('webSourceSelect')&&v('webUrls')));
  dis('savePw', !(v('newPw').length>=6&&v('confirmPw').length>=6));
  dis('importCsv', !v('csvText'));
  dis('liveSave', !v('liveUpstream'));
  dis('saveSrc', !(v('name')&&v('api_url')&&document.getElementById('rightsConfirm').checked));
  dis('saveTpl', !v('tplSource'));
  dis('musicAdd', !(v('musicName')&&v('musicUrl')));
}
document.addEventListener('input',refreshFormStates);
document.addEventListener('change',refreshFormStates);
loadWebSources(); loadWebItems(); loadWebTasks(); refreshFormStates();
loadAll();
</script></body></html>`;
}

// ---------- 路由（页面先鉴权；壳接口只认订阅令牌或网页会话，无访客模式）----------
async function reqLogin(req, url) {
  const nextRaw = url.searchParams.get("next") || "/";
  const next = (nextRaw.startsWith("/") && !nextRaw.startsWith("//")) ? nextRaw : "/";
  return new Response(null, { status: 302, headers: { Location: "/login?next=" + encodeURIComponent(next), "X-Robots-Tag": "noindex, nofollow" } });
}
async function handleLogin(req, env) {
  if (!env || !env.ADMIN_TOKEN) return json({ error: "ADMIN_TOKEN 未配置：请先在 Cloudflare Worker 设置里加 secret（见 README）" }, 503);
  requireDb(env);
  const body = await readJsonBody(req);
  const token = str(body.token || body.password || "").trim();
  const ip = clientIp(req);
  if (await loginRateLimited(env, ip)) return json({ error: "输错太多次了，请等几分钟再试" }, 429);
  if (!token || !(await verifyLoginPassword(env, token))) {
    await loginRecordFail(env, ip);
    return json({ error: "口令不对" }, 401);
  }
  await loginClearFails(env, ip);
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store", "Set-Cookie": await makeSessionCookie(env) },
  });
}
async function handleRequest(req, env, ctx) {
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method.toUpperCase();

  if (path === "/health") {
    return json({ ok: true, service: "zxys-collect", site: SITE_NAME, time: new Date().toISOString(), db: !!(env && env.DB) });
  }
  if (path === "/robots.txt" && method === "GET") {
    return new Response("User-agent: *\nDisallow: /\n", { headers: { "Content-Type": "text/plain; charset=utf-8", "X-Robots-Tag": "noindex, nofollow" } });
  }
  if (path === "/login" && method === "GET") {
    if (await hasValidSession(env, req)) return new Response(null, { status: 302, headers: { Location: "/", "X-Robots-Tag": "noindex, nofollow" } });
    return html(loginPage());
  }
  if (path === "/api/auth/login" && method === "POST") {
    try { return await handleLogin(req, env); } catch (e) { return json({ error: (e && e.message) || String(e) }, 500); }
  }
  if (path === "/api/auth/logout" && method === "POST") {
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8", "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store", "Set-Cookie": "zxys_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure" },
    });
  }

  if (path === "/api/admin/import-csv" && method === "POST") {
    try { return await handleCsvImport(env, req); } catch (e) { return json({ error: (e && e.message) || String(e) }, 500); }
  }
  if (path.startsWith("/api/admin/")) {
    try { return await handleAdmin(env, req, url, ctx); } catch (e) { return json({ error: (e && e.message) || String(e) }, 500); }
  }

  if (path === "/" || path === "/index.html") {
    if (!(await hasValidSession(env, req))) return reqLogin(req, url);
    return html(frontPage());
  }
  if (path === "/admin" || path === "/admin/") {
    if (!(await hasValidSession(env, req))) return reqLogin(req, url);
    return html(adminPage());
  }

  if ((["/config.json","/config","/tvbox.json","/live.txt","/live.m3u","/live.m3u8"].includes(path)) && (method === "GET" || method === "HEAD")) {
    const auth = await cmsAuth(env, req, url);
    if (!auth.ok) return json({ code: 0, msg: auth.msg, list: [] }, auth.status);
    try {
      if (!path.startsWith("/live")) return await handleConfig(env, req, url);
      return await handleLive(env, req, url, ctx);
    } catch (e) { return json({ error: (e && e.message) || String(e) }, 500); }
  }
  if ((path === "/live/play.m3u8" || path === "/live/seg.ts") && (method === "GET" || method === "HEAD")) {
    try {
      return path === "/live/play.m3u8" ? await handleLivePlay(env, req, url, ctx) : await handleLiveSeg(env, req, url, ctx);
    } catch { return json({ error: "live proxy failed" }, 500); }
  }
  if ((path === "/m3u8" || path === "/m3u8/play.m3u8") && (method === "GET" || method === "HEAD")) {
    try { return await handleM3u8(env, req, url, ctx); } catch { return json({ error: "m3u8 failed" }, 500); }
  }
  const isCmsPath =
    path.startsWith("/api.php/provide/vod") || path.startsWith("/provide/vod") ||
    path.startsWith("/xinlangapi.php/provide/vod") || path.startsWith("/api_mac10.php") ||
    path === "/api/vod" || path === "/api/catalog" ||
    url.searchParams.has("ac");
  if (isCmsPath && (method === "GET" || method === "HEAD")) {
    const auth = await cmsAuth(env, req, url);
    if (!auth.ok) return json({ code: 0, msg: auth.msg, list: [] }, auth.status);
    // D1 省读：CMS 响应走 Cache API（列表5分钟/详情10分钟/搜索2分钟），跨 isolate 共享；
    // 2026-12-18 D1 当日读额度被 LIKE 全表扫打满，缓存是硬需求不是优化。
    const cmsParams = [...url.searchParams.entries()].filter(([k]) => k !== "tk" && k !== "token").sort();
    const cmsCacheKey = new Request(url.origin + "/cms-cache-v49" + path + "?" + cmsParams.map(([k, v]) => k + "=" + encodeURIComponent(v)).join("&"));
    const cmsCacheable = true; // D1 止血：搜索也走 Cache API 30 分钟，列表 6 小时、详情 2 小时
    try {
      const hit = cmsCacheable ? await caches.default.match(cmsCacheKey) : null;
      if (hit) {
        // 搜索命中缓存也要触发网页自动采集（首搜时源还没加/采集失败，30分钟内重搜不能被缓存挡住不采）
        const wdHit = (url.searchParams.get("wd") || "").trim();
        if (wdHit && ctx && ctx.waitUntil) ctx.waitUntil(autoCollectWebOnSearch(env, ctx, wdHit).catch(() => {}));
        // 内部缓存照用省 D1，但不让客户端/边缘缓存响应：iOS URLSession 曾把改 id 前的
        // 旧列表缓存 6 小时，复测还拿旧复合 id 查详情（2026-12-20 实证，电脑无此缓存所以正常）
        const hitOut = new Response(hit.body, hit);
        hitOut.headers.set("Cache-Control", "no-store");
        return hitOut;
      }
    } catch {}
    try {
      const res = await handleCms(env, url, ctx);
      if (res.status === 200) {
        const ac = (url.searchParams.get("ac") || "").toLowerCase();
        const isDetailReq = ac === "detail" || url.searchParams.get("ids") || url.searchParams.get("id");
        let ttl = url.searchParams.get("wd") ? 7200 : (isDetailReq ? 1200 : 10800); // 2026-12-28 D1 降读：昨日读 140% 干满，缓存拉长（搜索 30min→2h、详情 10→20min、列表 1→3h）；新词搜索仍现搜上游、重复搜走缓存
        const body = await res.text();
        let cacheable = false;
        const ctype = res.headers.get("Content-Type") || "application/json; charset=utf-8";
        try { const parsed = ctype.includes("xml") ? null : JSON.parse(body); cacheable = cmsCacheable && !res.headers.get("X-Zxys-Degraded") && (ctype.includes("xml") ? body.includes("<rss") : parsed.code === 1); const wdTtl = (url.searchParams.get("wd") || "").trim(); if (cacheable && parsed && wdTtl && ((parsed.list || []).length < 3 || !(parsed.list || []).some((v) => titlesMatch(v.vod_name || "", wdTtl)))) ttl = 60; } catch {} // 搜不到/少结果只缓存60秒，补采完下次搜能看到 // 空结果只缓存 60 秒：上游一时超时别把空搜索钉住半小时
        const cacheOut = new Response(body, { status: 200, headers: { "Content-Type": ctype, "Cache-Control": "public, max-age=" + ttl, "X-Robots-Tag": "noindex, nofollow", "Access-Control-Allow-Origin": "*" } });
        const out = new Response(body, { status: 200, headers: { "Content-Type": ctype, "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Access-Control-Allow-Origin": "*" } });
        if (cacheable) {
          try {
            const put = caches.default.put(cmsCacheKey, cacheOut);
            if (ctx && ctx.waitUntil) ctx.waitUntil(put); else await put;
          } catch {}
        }
        return out;
      }
      return res;
    } catch (e) { return json({ code: 0, msg: (e && e.message) || String(e), list: [] }, 500); }
  }
  return json({ error: "not found: " + path }, 404);
}

export default {
  async fetch(req, env, ctx) {
    // D1 计量：本请求（含它排的 waitUntil 后台活）的行读写记到 isolate 账上，门槛到了落盘一次
    const menv = meteredEnv(env, userD1Meter);
    try { return await handleRequest(req, menv, ctx); }
    finally { try { maybeFlushUserD1(env, ctx); } catch {} }
  },
  async scheduled(event, env, ctx) {
    const run = (async () => {
      try {
        requireDb(env);
        // D1 止血（2026-12-19 Lin：没看一集就要打满）：闲时接近零读。
        // 采集+网页维护 6 小时一轮（2026-12-22 Lin 定：D1 日读约25%，加密到约50%），播放检测仍一天一次；其余轮次直接返回不查库。
        const slot = Math.floor((event && event.scheduledTime ? event.scheduledTime : Date.now()) / (30 * 60 * 1000));
        // D1 护栏（2027-01）：每个任务计量并写一次当天总账；可选活（维护/回填/检测）当天用量过 70% 跳过，采集同步与计数刷新照跑。
        if (slot % 12 === 0) {
          await runD1Job(env, "cron_sync", false, (e) => syncCronBatch(e));
          await runD1Job(env, "cron_web", true, (e) => runWebMaintenance(e));
          try { await runD1Job(env, "cron_counts", false, (e) => refreshListCounts(e)); } catch {}
        }
        if (slot % 4 === 0) await runD1Job(env, "cron_grams", true, (e) => backfillItemGrams(e, 150)); // 二字组存量回填：每 2 小时 150 条，写额度内慢慢补完自动切换
        if (slot % 4 === 2) await runD1Job(env, "cron_play", true, (e) => runPlayChecks(e, 60)); // 每 2 小时查 60 条（与 6 小时采集轮错开），日 720 条
        // 直播表预热+探活轮转（2026-12-29 首线慢）：奇数槽是空档，每小时刷一次，
        // 每轮探最旧 12 条线，死线不排首线。origin 从现表代理地址取（主/备用各用各的）。
        if (slot % 2 === 1) {
          try {
            await runD1Job(env, "cron_live", false, async (e) => {
              const row = await e.DB.prepare("SELECT value FROM settings WHERE key='live_cache_v9'").first();
              const txt = row && row.value ? (JSON.parse(row.value).txt || '') : '';
              const m = txt.match(/,(https:\/\/[^/,\s]+)\/live\/play\.m3u8/);
              if (m) await refreshLiveCache(e, m[1]);
            });
          } catch {}
        }
      } catch (e) {
        console.error("zxys-collect scheduled sync failed", e && e.message ? e.message : e);
      }
    })();
    if (ctx && ctx.waitUntil) ctx.waitUntil(run);
    else await run;
  },
};
