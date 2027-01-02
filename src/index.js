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
//
// 模块（2027-01 从单文件拆出，纯搬家不改逻辑；wrangler 自动打包 ES import）：
//   index.js            路由入口（fetch/scheduled）、登录
//   util.js             站点常量（SITE_NAME）、json/html、小工具
//   auth.js             会话 Cookie、管理口令、登录限流、订阅令牌校验
//   d1guard.js          D1 行读写计量与每日护栏
//   scheduled.js        Cron 槽位分派
//   live.js             直播列表/代理/探活      tvbox-config.js  /config.json 与音乐音源
//   catalog/model.js    分类/片名/排序/输出字段  catalog/queries.js 列表/搜索/计数/二字组
//   catalog/web-merge.js 网页资料合并与匹配     catalog/detail.js  详情解析与同名合线
//   cms.js              MacCMS JSON/XML 输出    upstream.js       SSRF 校验与上游拉取
//   sync.js             入库/上游搜索透传/定时同步  playcheck.js   播放源检测
//   playback.js         m3u8 签名/广告过滤/播放地址改写  pan-client.js 网盘解析 Worker 客户端
//   web/*.js            网页/平台/网盘搜索采集、网页播放线、采集任务
//   admin.js            管理 API 与 CSV 导入     ui/pages.js       登录/前台/后台页面 HTML
// 模块级可变缓存（let）只在声明它的模块里赋值，别的模块要清用它导出的函数（如 resetD1UsageCache）。

import { handleAdmin, handleCsvImport } from "./admin.js";
import { cmsAuth, hasValidSession, loginClearFails, loginRateLimited, loginRecordFail, makeSessionCookie, verifyLoginPassword } from "./auth.js";
import { ensureSpeedColumn, titlesMatch } from "./catalog/model.js";
import { handleCms } from "./cms.js";
import { maybeFlushUserD1, meteredEnv, userD1Meter } from "./d1guard.js";
import { handleLive, handleLivePlay, handleLiveSeg } from "./live.js";
import { handleM3u8 } from "./playback.js";
import { handleConfig } from "./tvbox-config.js";
import { adminPage, frontPage, loginPage } from "./ui/pages.js";
import { handleScheduled } from "./scheduled.js";
import { SITE_NAME, clientIp, html, json, readJsonBody, requireDb, str } from "./util.js";
import { autoCollectWebOnSearch } from "./web/tasks.js";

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
    try { await ensureSpeedColumn(menv); } catch {}
    try { return await handleRequest(req, menv, ctx); }
    finally { try { maybeFlushUserD1(env, ctx); } catch {} }
  },
  async scheduled(event, env, ctx) {
    try { await ensureSpeedColumn(env); } catch {}
    return handleScheduled(event, env, ctx);
  },
};
