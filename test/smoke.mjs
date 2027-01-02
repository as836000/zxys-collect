// 本地冒烟测试（虚构数据）：先起假上游和本地 Worker，应用迁移，.dev.vars 设 ADMIN_TOKEN + ALLOW_LOCAL_UPSTREAM=1。
// 运行：node test/smoke.mjs   环境变量：SMOKE_BASE（默认 http://127.0.0.1:8787）、SMOKE_TOKEN（必填，与本地 .dev.vars 的 ADMIN_TOKEN 一致；无硬编码默认口令）
import { readFileSync } from "node:fs";

const BASE = process.env.SMOKE_BASE || "http://127.0.0.1:8787";
const TOKEN = process.env.SMOKE_TOKEN || "";
if (!TOKEN) { console.error("缺少 SMOKE_TOKEN：请设为与本地 .dev.vars 的 ADMIN_TOKEN 一致的值后再跑。"); process.exit(2); }
let passed = 0, failed = 0;
function check(name, cond, extra = "") {
  if (cond) { passed++; console.log("PASS " + name); }
  else { failed++; console.log("FAIL " + name + (extra ? " :: " + extra : "")); }
}
async function req(method, path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.auth === "bearer") headers["Authorization"] = "Bearer " + (opts.token || TOKEN);
  if (opts.cookie) headers["Cookie"] = opts.cookie;
  const res = await fetch(BASE + path, { method, headers, body: opts.body, redirect: "manual" });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  return { status: res.status, data, text, headers: res.headers };
}
let TK = "";
function cmsPath(p) { return p + (p.includes("?") ? "&" : "?") + "tk=" + encodeURIComponent(TK); }

// 健康检查（公开，只回状态）
const health = await req("GET", "/health");
check("health ok + db", health.status === 200 && health.data.ok === true && health.data.db === true, JSON.stringify(health.data));

// 全站锁：未登录看不到前台
const locked = await req("GET", "/");
check("front without login -> 302 /login", locked.status === 302 && (locked.headers.get("location") || "").startsWith("/login"), "got " + locked.status + " " + locked.headers.get("location"));
const loginPage = await req("GET", "/login");
check("login page markers", loginPage.status === 200 && loginPage.text.includes('id="token"') && loginPage.text.includes("noindex"), "got " + loginPage.status);

// 登录：错口令 401，对口令发 HttpOnly Cookie
const badLogin = await req("POST", "/api/auth/login", { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: "wrong-token" }) });
check("login wrong -> 401", badLogin.status === 401, "got " + badLogin.status);
const goodLogin = await req("POST", "/api/auth/login", { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: TOKEN }) });
const setCookies = typeof goodLogin.headers.getSetCookie === "function" ? goodLogin.headers.getSetCookie() : [goodLogin.headers.get("set-cookie") || ""];
let sessionCookie = (setCookies.find((c) => c.startsWith("zxys_session=")) || "").split(";")[0];
check("login ok -> HttpOnly session cookie", goodLogin.status === 200 && sessionCookie.startsWith("zxys_session=") && setCookies.join(" ").includes("HttpOnly"), "got " + goodLogin.status);

// 管理鉴权：无凭据 401，Bearer 与 Cookie 均可
const noTok = await req("GET", "/api/admin/stats");
check("admin without auth -> 401", noTok.status === 401, "got " + noTok.status);
const bearerStatsPre = await req("GET", "/api/admin/stats", { auth: "bearer" });
check("admin Bearer ok", bearerStatsPre.status === 200, "got " + bearerStatsPre.status);
const cookieStatsPre = await req("GET", "/api/admin/stats", { cookie: sessionCookie });
check("admin Cookie ok", cookieStatsPre.status === 200, "got " + cookieStatsPre.status);

// CSV 导入（虚构 fixture）：清洗/去重/跳过/分类 + 权利确认留痕
const csvText = readFileSync(new URL("./fixtures/sample-sources.csv", import.meta.url), "utf8");
const imp = await req("POST", "/api/admin/import-csv", { auth: "bearer", body: csvText, headers: { "Content-Type": "text/plain; charset=utf-8" } });
check("csv import imported=3", imp.data.imported === 3, JSON.stringify(imp.data));
check("csv import duplicates=1", imp.data.duplicates === 1, JSON.stringify(imp.data));
check("csv import skipped=1 seq4", imp.data.skipped_count === 1 && imp.data.skipped[0].seq === "4", JSON.stringify(imp.data.skipped));
check("csv by_kind 各1", imp.data.by_kind && imp.data.by_kind.maccms === 1 && imp.data.by_kind["maccms-variant"] === 1 && imp.data.by_kind.unsupported === 1, JSON.stringify(imp.data.by_kind));
check("csv rights留痕", !!imp.data.rights_confirmed_at, JSON.stringify(imp.data.rights_confirmed_at));
const imp2 = await req("POST", "/api/admin/import-csv", { auth: "bearer", body: csvText, headers: { "Content-Type": "text/plain; charset=utf-8" } });
check("csv re-import imported=0 duplicates=4", imp2.data.imported === 0 && imp2.data.duplicates === 4, JSON.stringify(imp2.data));

const sourcesRes = await req("GET", "/api/admin/sources", { auth: "bearer" });
const sources = sourcesRes.data.sources || [];
const std = sources.find((s) => s.kind === "maccms");
const variant = sources.find((s) => s.kind === "maccms-variant");
const unsupported = sources.find((s) => s.kind === "unsupported");
check("sources created (3 kinds)", !!(std && variant && unsupported), JSON.stringify(sources.map((s) => s.kind)));
check("cleaned urls no bracket tail", sources.every((s) => !s.api_url.includes("(") && !s.api_url.includes("（")), sources.map((s) => s.api_url).join(" "));
check("sources rights_confirmed_at present", sources.every((s) => !!s.rights_confirmed_at), JSON.stringify(sources.map((s) => s.rights_confirmed_at)));

// 订阅令牌：未确认重置被拒；确认后明文只回一次；无/错 tk 均 401，对 tk 可读
const rotNo = await req("POST", "/api/admin/subscription/rotate", { auth: "bearer", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) });
check("rotate without confirm -> 400", rotNo.status === 400, "got " + rotNo.status);
const rot = await req("POST", "/api/admin/subscription/rotate", { auth: "bearer", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: true }) });
TK = rot.data.token_once || "";
check("rotate ok returns token_once once", rot.status === 200 && TK.length >= 32 && (rot.data.import_url || "").includes("tk=" + TK), JSON.stringify(rot.data).slice(0, 160));
const subStatus = await req("GET", "/api/admin/subscription", { auth: "bearer" });
check("subscription status configured, import_url shown for owner", subStatus.data.configured === true && (subStatus.data.import_url || "").includes("tk=" + TK), JSON.stringify(subStatus.data).slice(0, 160));
const cmsNoTk = await req("GET", "/api.php/provide/vod/?ac=videolist");
check("cms without tk -> 401", cmsNoTk.status === 401, "got " + cmsNoTk.status);
const cmsBadTk = await req("GET", "/api.php/provide/vod/?ac=videolist&tk=deadbeef");
check("cms wrong tk -> 401", cmsBadTk.status === 401, "got " + cmsBadTk.status);

// 同步：标准 + 变体各 2 页
const syncAll = await req("POST", "/api/admin/sync-all?wait=1&pages=2", { auth: "bearer" });
check("sync-all ok 2 sources", syncAll.data.results && syncAll.data.results.length === 2 && syncAll.data.results.every((r) => r.status === "ok"), JSON.stringify(syncAll.data));
let stats = (await req("GET", "/api/admin/stats", { auth: "bearer" })).data;
check("stats items=6 after sync-all", stats.items === 6, JSON.stringify(stats));

const syncStd = await req("POST", "/api/admin/sources/" + std.id + "/sync?wait=1&pages=3", { auth: "bearer" });
check("std sync pg3 fetched=3 wraps to 1", syncStd.data.result.fetched === 3 && syncStd.data.result.next_page === 1, JSON.stringify(syncStd.data.result));
stats = (await req("GET", "/api/admin/stats", { auth: "bearer" })).data;
check("stats items=9 after pg3", stats.items === 9, JSON.stringify(stats));

await req("POST", "/api/admin/sources/" + std.id + "/sync?wait=1&pages=2", { auth: "bearer" });
stats = (await req("GET", "/api/admin/stats", { auth: "bearer" })).data;
check("re-sync dedupe items still 9", stats.items === 9, JSON.stringify(stats));
const detail101 = await req("GET", cmsPath("/api.php/provide/vod/?ac=detail&ids=" + encodeURIComponent(std.id + ":101")));
const d0 = (detail101.data.list || [])[0] || {};
check("detail 101 updated remarks", d0.vod_remarks === "更新HD", JSON.stringify(d0.vod_remarks));
check("detail play fields ($/#)", (d0.vod_play_from || "").startsWith("测试线路") && (d0.vod_play_url || "").includes("第1集$") && (d0.vod_play_url || "").includes("#第2集$"), JSON.stringify(d0.vod_play_url));
check("detail actor/director/content", !!d0.vod_actor && !!d0.vod_director && !!d0.vod_content, JSON.stringify(Object.keys(d0)));
const detailCookie = await req("GET", "/api.php/provide/vod/?ac=videolist&limit=1", { cookie: sessionCookie });
check("cms via web cookie also ok", detailCookie.status === 200 && detailCookie.data.code === 1, "got " + detailCookie.status);

const beforeItems = stats.items;
const syncBad = await req("POST", "/api/admin/sources/" + unsupported.id + "/sync?wait=1&pages=1", { auth: "bearer" });
check("unsupported sync error fetched=0", syncBad.data.result.status === "error" && syncBad.data.result.fetched === 0, JSON.stringify(syncBad.data.result));
stats = (await req("GET", "/api/admin/stats", { auth: "bearer" })).data;
check("unsupported added no items", stats.items === beforeItems, JSON.stringify(stats));

// 输出接口（带 tk）
const list1 = await req("GET", cmsPath("/api.php/provide/vod/?ac=videolist&pg=1&limit=2"));
check("videolist shape total=9 pagecount=5", list1.data.code === 1 && list1.data.list.length === 2 && list1.data.total === 9 && list1.data.pagecount === 5, JSON.stringify(list1.data).slice(0, 200));
check("videolist numeric vod_id (old player Int parse)", list1.data.list.every((x) => /^\d+$/.test(x.vod_id) && x.vod_name && "vod_pic" in x), JSON.stringify(list1.data.list[0]));
const search = await req("GET", cmsPath("/api.php/provide/vod/?ac=videolist&wd=" + encodeURIComponent("测试片目104")));
// 搜索透传：变体源本地没采到 104，上游问到后入库，std+variant 共 2 条
check("search upstream passthrough total=2", search.data.total === 2, JSON.stringify(search.data.total));
const byType = await req("GET", cmsPath("/api.php/provide/vod/?ac=videolist&t=1"));
check("filter t=1 total=5", byType.data.total === 5, JSON.stringify(byType.data.total));
const byYear = await req("GET", cmsPath("/api.php/provide/vod/?ac=videolist&year=2026"));
check("filter year=2026 total=10 (含搜索透传的 variant:104)", byYear.data.total === 10, JSON.stringify(byYear.data.total));
const cls = await req("GET", cmsPath("/api.php/provide/vod/?ac=list"));
check("ac=list class+list type_pid=0 电影>电视剧>潮剧 无纪录片", Array.isArray(cls.data.class) && cls.data.class.length >= 3 && cls.data.class.every((c) => c.type_pid === 0) && Array.isArray(cls.data.list) && cls.data.class[0].type_name === "电影" && cls.data.class[1].type_name === "电视剧" && cls.data.class.some((c) => c.type_id === 11 && c.type_name === "潮剧") && !cls.data.class.some((c) => c.type_name === "纪录片"), JSON.stringify((cls.data.class || []).map((c) => c.type_id + ":" + c.type_name)));
// 年份上限（2027-01-01 Lin 报 2028）：分类行/filters 不出未来年，未来年筛选为空
const curYearBj = new Date(Date.now() + 8 * 3600 * 1000).getUTCFullYear();
check("class no future year", !(cls.data.class || []).some((c) => /^20\d\d$/.test(c.type_name) && parseInt(c.type_name, 10) > curYearBj), JSON.stringify((cls.data.class || []).map((c) => c.type_name)));
const futureYear = await req("GET", cmsPath("/api.php/provide/vod/?ac=videolist&t=" + (10000 + curYearBj + 1)));
check("future year class empty", futureYear.data.total === 0 && (futureYear.data.list || []).length === 0, JSON.stringify(futureYear.data).slice(0, 200));
const notFound = await req("GET", cmsPath("/api.php/provide/vod/?ac=detail&ids=999999"));
check("detail not found code=0", notFound.data.code === 0 && Array.isArray(notFound.data.list) && notFound.data.list.length === 0, JSON.stringify(notFound.data));

// 权利确认闸门 + SSRF 闸门（建源阶段拦截）
const noRights = await req("POST", "/api/admin/sources", { auth: "bearer", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "未确认源", api_url: "http://127.0.0.1:8788/generic-list.json", kind: "generic" }) });
check("create without rights_confirmed -> 400", noRights.status === 400, "got " + noRights.status);
for (const badUrl of ["http://10.0.0.1/api.php/provide/vod/", "http://192.168.1.1/x", "http://169.254.169.254/latest/", "ftp://example.com/x"]) {
  const r = await req("POST", "/api/admin/sources", { auth: "bearer", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "坏源", api_url: badUrl, kind: "generic", rights_confirmed: true }) });
  check("SSRF block create " + badUrl + " -> 400", r.status === 400, "got " + r.status);
}
const badSrc = await req("POST", "/api/admin/sources", { auth: "bearer", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "x", api_url: "not-a-url", rights_confirmed: true }) });
check("invalid api_url -> 400", badSrc.status === 400, "got " + badSrc.status);

// 重定向到内网：建源允许（环回测试址），同步时每跳重验必须拦截且零入库
const redir = await req("POST", "/api/admin/sources", { auth: "bearer", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "重定向坏源", api_url: "http://127.0.0.1:8788/redir-private", kind: "generic", rights_confirmed: true }) });
const redirId = redir.data.source && redir.data.source.id;
check("redirect source created (local test)", redir.status === 201 && !!redirId, JSON.stringify(redir.data));
if (redirId) {
  const rs = await req("POST", "/api/admin/sources/" + redirId + "/sync?wait=1&pages=1", { auth: "bearer" });
  check("redirect-to-private blocked on sync", rs.data.result && rs.data.result.status === "error" && rs.data.result.fetched === 0 && (rs.data.result.error || "").includes("SSRF"), JSON.stringify(rs.data.result));
  await req("DELETE", "/api/admin/sources/" + redirId, { auth: "bearer" });
}

// 通用 JSON 源：建源（带权利确认）-> 同步 -> 删除
const created = await req("POST", "/api/admin/sources", { auth: "bearer", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "示例通用源", api_url: "http://127.0.0.1:8788/generic-list.json", kind: "generic", rights_confirmed: true }) });
const gid = created.data.source && created.data.source.id;
check("generic source created with rights", created.status === 201 && !!gid && !!created.data.source.rights_confirmed_at, JSON.stringify(created.data));
if (gid) {
  await req("POST", "/api/admin/sources/" + gid + "/sync?wait=1&pages=1", { auth: "bearer" });
  stats = (await req("GET", "/api/admin/stats", { auth: "bearer" })).data;
  check("generic sync items=12", stats.items === 12, JSON.stringify(stats));
  await req("DELETE", "/api/admin/sources/" + gid, { auth: "bearer" });
  stats = (await req("GET", "/api/admin/stats", { auth: "bearer" })).data;
  check("delete removes items (10)", stats.items === 10, JSON.stringify(stats));
}


// 搜索透传上游独有剧：本地没有，问上游入库后两源各一条；成人版被硬排除
const searchUp = await req("GET", cmsPath("/api.php/provide/vod/?ac=videolist&wd=" + encodeURIComponent("上游独有剧")));
check("search upstream-only total=2 (成人版已过滤)", searchUp.data.total === 2 && searchUp.data.list.every((x) => x.vod_name === "上游独有剧"), JSON.stringify(searchUp.data).slice(0, 240));
const detailUp = await req("GET", cmsPath("/api.php/provide/vod/?ac=detail&ids=" + encodeURIComponent(std.id + ":201")));
check("detail upstream-only has play_url", !!((detailUp.data.list || [])[0] || {}).vod_play_url, JSON.stringify(detailUp.data).slice(0, 200));
// 详情兜底：本地没有 std:203，去上游拉完整字段
const detailFallback = await req("GET", cmsPath("/api.php/provide/vod/?ac=detail&ids=" + encodeURIComponent(std.id + ":203")));
const df0 = (detailFallback.data.list || [])[0] || {};
check("detail fallback from upstream", df0.vod_name === "详情兜底剧" && !!df0.vod_play_url, JSON.stringify(detailFallback.data).slice(0, 200));
// 成人词搜索：不问上游、无成人结果
const searchAdult = await req("GET", cmsPath("/api.php/provide/vod/?ac=videolist&wd=" + encodeURIComponent("成人")));
check("adult keyword search empty", searchAdult.data.total === 0 && (searchAdult.data.list || []).length === 0, JSON.stringify(searchAdult.data).slice(0, 200));
// 长标题 wd 回归（2026-12-24 线上 LIKE pattern too complex 500）：整条标题+特殊字符当 wd 必须 200 不 500
const searchLongTitle = await req("GET", cmsPath("/api.php/provide/vod/?ac=videolist&wd=" + encodeURIComponent("爆米花潮剧《龙井渡头》-广东粤东潮剧院100%_")));
check("long-title wd search not 500", searchLongTitle.status === 200 && searchLongTitle.data.code === 1, searchLongTitle.status + " " + JSON.stringify(searchLongTitle.data).slice(0, 200));

// 订阅重置：旧 tk 立即失效
const rot2 = await req("POST", "/api/admin/subscription/rotate", { auth: "bearer", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: true }) });
const oldTk = TK;
TK = rot2.data.token_once || "";
const oldCheck = await req("GET", "/api.php/provide/vod/?ac=videolist&tk=" + encodeURIComponent(oldTk));
check("old tk invalid after rotate -> 401", oldCheck.status === 401, "got " + oldCheck.status);
const newCheck = await req("GET", cmsPath("/api.php/provide/vod/?ac=videolist&limit=1"));
check("new tk ok after rotate", newCheck.status === 200 && newCheck.data.code === 1, "got " + newCheck.status);

// 页面（带 Cookie）
const front = await req("GET", "/", { cookie: sessionCookie });
check("front page markers (亮色版)", front.status === 200 && front.text.includes('id="grid"') && front.text.includes('id="kw"') && front.text.includes("noindex"), "got " + front.status);
const adminPage = await req("GET", "/admin", { cookie: sessionCookie });
check("admin page markers (订阅+CSV+改口令)", adminPage.status === 200 && adminPage.text.includes('id="importCsv"') && adminPage.text.includes('id="csvText"') && adminPage.text.includes('id="subRotate"') && adminPage.text.includes('id="rightsConfirm"') && adminPage.text.includes('id="newPw"') && adminPage.text.includes('id="savePw"'), "got " + adminPage.status);
const clsNames = (cls.data.class || []).map((c) => c.type_name);
check("class categories: 电影在电视剧前/无纪录片/有潮剧", !clsNames.includes("纪录片") && clsNames.includes("潮剧") && (clsNames.indexOf("电影") < 0 || clsNames.indexOf("电视剧") < 0 || clsNames.indexOf("电影") < clsNames.indexOf("电视剧")), JSON.stringify(cls.data.class));
const byCat = await req("GET", cmsPath("/api.php/provide/vod/?ac=videolist&t=" + encodeURIComponent("电视剧")));
check("t=电视剧 filters big category", byCat.data.total > 0 && (byCat.data.list || []).every((x) => x.type_name === "电视剧"), JSON.stringify(byCat.data).slice(0, 300));
const robots = await req("GET", "/robots.txt");
check("robots disallow", robots.status === 200 && robots.text.includes("Disallow: /"), robots.text.slice(0, 60));

// 改管理口令：太短/不一致被拒；改后旧口令登不了、新口令能登；Bearer 仍认 ADMIN_TOKEN；当前会话不踢
const pwShort = await req("POST", "/api/admin/password", { cookie: sessionCookie, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ new_password: "12345", confirm_password: "12345" }) });
check("password too short -> 400", pwShort.status === 400, "got " + pwShort.status);
const pwMismatch = await req("POST", "/api/admin/password", { cookie: sessionCookie, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ new_password: "new-pass-123", confirm_password: "new-pass-456" }) });
check("password mismatch -> 400", pwMismatch.status === 400, "got " + pwMismatch.status);
const pwChange = await req("POST", "/api/admin/password", { cookie: sessionCookie, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ new_password: "new-pass-123", confirm_password: "new-pass-123" }) });
check("password change ok", pwChange.status === 200 && pwChange.data.ok === true, JSON.stringify(pwChange.data));
// 2027-01 安全修：改口令后旧会话失效；改口令的这个浏览器拿到新会话 Cookie，本人不用重登
const pwChangeCookies = typeof pwChange.headers.getSetCookie === "function" ? pwChange.headers.getSetCookie() : [pwChange.headers.get("set-cookie") || ""];
const renewedCookie = (pwChangeCookies.find((c) => c.startsWith("zxys_session=")) || "").split(";")[0];
const oldSessionAfterPw = await req("GET", "/api/admin/stats", { cookie: sessionCookie });
check("old session invalid after password change", oldSessionAfterPw.status === 401, "got " + oldSessionAfterPw.status);
const statsAfterPw = await req("GET", "/api/admin/stats", { cookie: renewedCookie });
check("session kept after password change (renewed cookie)", renewedCookie.startsWith("zxys_session=") && statsAfterPw.status === 200, "got " + statsAfterPw.status);
const bearerAfterPw = await req("GET", "/api/admin/stats", { auth: "bearer" });
check("Bearer ADMIN_TOKEN still ok after password change", bearerAfterPw.status === 200, "got " + bearerAfterPw.status);
const oldPwLogin = await req("POST", "/api/auth/login", { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: TOKEN }) });
check("old password login -> 401 after change", oldPwLogin.status === 401, "got " + oldPwLogin.status);
const newPwLogin = await req("POST", "/api/auth/login", { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: "new-pass-123" }) });
check("new password login ok", newPwLogin.status === 200, "got " + newPwLogin.status);
// 恢复成初始口令，保证冒烟可重复跑
const pwRestore = await req("POST", "/api/admin/password", { auth: "bearer", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ new_password: TOKEN, confirm_password: TOKEN }) });
check("password restore ok", pwRestore.status === 200, "got " + pwRestore.status);
// 恢复口令后会话又轮换一次：重新登录拿新 Cookie 给后面的页面检查用
const reLogin = await req("POST", "/api/auth/login", { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: TOKEN }) });
const reCookies = typeof reLogin.headers.getSetCookie === "function" ? reLogin.headers.getSetCookie() : [reLogin.headers.get("set-cookie") || ""];
sessionCookie = (reCookies.find((c) => c.startsWith("zxys_session=")) || "").split(";")[0];
check("re-login after password restore ok", reLogin.status === 200 && sessionCookie.startsWith("zxys_session="), "got " + reLogin.status);

// 2.0 网页采集：建源/模板校验/批量导入/成人页过滤/关键词搜索/删除清理
const webBadTpl = await req("POST", "/api/admin/web-sources", { auth: "bearer", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "x", base_url: "http://127.0.0.1:8788", search_url_template: "http://127.0.0.1:8788/web/search", rights_confirmed: true }) });
check("web template without {keyword} -> 400", webBadTpl.status === 400, "got " + webBadTpl.status);
const webSrc = await req("POST", "/api/admin/web-sources", { auth: "bearer", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "假网页源", base_url: "http://127.0.0.1:8788", search_url_template: "http://127.0.0.1:8788/web/search?q={keyword}", rights_confirmed: true }) });
const webSid = webSrc.data.source && webSrc.data.source.id;
check("web source created", webSrc.status === 201 && !!webSid, JSON.stringify(webSrc.data).slice(0, 160));
const webAdultKw = await req("POST", "/api/admin/web-search", { auth: "bearer", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source_id: webSid, keyword: "成人" }) });
check("web adult keyword -> 400", webAdultKw.status === 400, "got " + webAdultKw.status);
await req("POST", "/api/admin/web-import", { auth: "bearer", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source_id: webSid, urls: ["http://127.0.0.1:8788/web/detail.html", "http://127.0.0.1:8788/web/adult.html", "http://127.0.0.1:8788/web/match.html", "http://127.0.0.1:8788/web/unmatched.html", "http://127.0.0.1:8788/web/nosource.html", "http://127.0.0.1:8788/index.php/vod/detail/id/9001.html"] }) });
let webItems = [];
for (let i = 0; i < 30 && webItems.length < 5; i++) { await new Promise((r) => setTimeout(r, 500)); webItems = (await req("GET", "/api/admin/web-items", { auth: "bearer" })).data.items || []; }
check("web import collected 5, adult page filtered", webItems.length === 5 && webItems.some((x) => x.title === "网页测试片"), JSON.stringify(webItems.map((x) => x.title)));
await req("POST", "/api/admin/web-search", { auth: "bearer", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source_id: webSid, keyword: "测试" }) });
for (let i = 0; i < 30 && webItems.length < 8; i++) { await new Promise((r) => setTimeout(r, 500)); webItems = (await req("GET", "/api/admin/web-items", { auth: "bearer" })).data.items || []; }
// 多等一会再复查：person/season 若被误认也已采完，计数断言才作准（不是采到一半的 7）
await new Promise((r) => setTimeout(r, 2000));
webItems = (await req("GET", "/api/admin/web-items", { auth: "bearer" })).data.items || [];
check("web search collected detail2 + TMDB tv/movie only (8)", webItems.length === 8 && webItems.some((x) => (x.canonical_url || "").includes("/web/detail2.html")), JSON.stringify(webItems.map((x) => x.canonical_url)));
check("web search TMDB tv/movie titles collected",
  webItems.some((x) => x.title === "TMDB测试剧" && (x.canonical_url || "").includes("/tv/225008"))
  && webItems.some((x) => x.title === "TMDB测试电影" && (x.canonical_url || "").includes("/movie/12345-test-movie")),
  JSON.stringify(webItems.map((x) => x.title + " " + x.canonical_url)));
check("web search person/season not collected",
  !webItems.some((x) => (x.canonical_url || "").includes("/person/") || (x.canonical_url || "").includes("/season/"))
  && !webItems.some((x) => x.title === "TMDB人物不应采" || x.title === "TMDB季页不应采"),
  JSON.stringify(webItems.map((x) => x.canonical_url)));
const webLogs = (await req("GET", "/api/admin/web-logs?limit=100", { auth: "bearer" })).data.logs || [];
check("web search duplicate tv link collected once (deduped)",
  webLogs.filter((l) => l.status === "success" && (l.url || "").includes("/tv/225008") && !(l.url || "").includes("/season/")).length === 1
  && webItems.filter((x) => (x.canonical_url || "").includes("/tv/225008")).length === 1,
  JSON.stringify(webLogs.filter((l) => (l.url || "").includes("/tv/")).map((l) => l.status + " " + l.url)));

// 网页资料合并进 App：匹配补大海报且不重复出卡 / 未匹配搜索可见 / 首页带网页卡 / 详情现搜补播放 / 找不到不崩 / 成人不进
const webOnly = webItems.find((x) => x.title === "网页独有剧") || {};
const webNoSrc = webItems.find((x) => x.title === "找不到的剧XYZ") || {};
const searchMatch = await req("GET", cmsPath("/api.php/provide/vod/?ac=videolist&wd=" + encodeURIComponent("测试片目101")));
check("web matched: big poster enriched, no web: dup card",
  (searchMatch.data.list || []).some((x) => x.vod_name === "测试片目101" && (x.vod_pic || "").includes("big-poster-1200x1800") && (x.vod_remarks || "").includes("评分8.8"))
  && !(searchMatch.data.list || []).some((x) => Number(x.vod_id) >= 900000000 && x.vod_name === "测试片目101"),
  JSON.stringify(searchMatch.data.list).slice(0, 300));
const searchWebOnly = await req("GET", cmsPath("/api.php/provide/vod/?ac=videolist&wd=" + encodeURIComponent("独有关键词")));
check("web unmatched visible in search as offset numeric id",
  (searchWebOnly.data.list || []).some((x) => x.vod_id === String(900000000 + webOnly.id) && x.vod_name === "网页独有剧"),
  JSON.stringify(searchWebOnly.data).slice(0, 300));
const homeList = await req("GET", cmsPath("/api.php/provide/vod/?ac=list&pg=1&limit=50"));
check("home list only playable (unmatched web card excluded, matched enriched deduped)",
  !(homeList.data.list || []).some((x) => x.vod_id === String(900000000 + webOnly.id))
  && (homeList.data.list || []).filter((x) => x.vod_name === "网页测试片").length === 0
  && !(homeList.data.list || []).some((x) => Number(x.vod_id) >= 900000000 && x.vod_name === "测试片目101"),
  JSON.stringify((homeList.data.list || []).map((x) => x.vod_id + ":" + x.vod_name)).slice(0, 400));
const detailWeb = await req("GET", cmsPath("/api.php/provide/vod/?ac=detail&ids=" + encodeURIComponent("web:" + webOnly.id)));
const dw0 = (detailWeb.data.list || [])[0] || {};
check("web detail resolves play_url via upstream search", detailWeb.data.code === 1 && !!dw0.vod_play_url && (dw0.vod_pic || "").includes("web-only-800x1200"), JSON.stringify(detailWeb.data).slice(0, 300));
const xbItem = webItems.find((x) => x.title === "小宝测试剧") || {};
const detailXb = await req("GET", cmsPath("/api.php/provide/vod/?ac=detail&ids=" + encodeURIComponent("web:" + xbItem.id)));
const xb0 = (detailXb.data.list || [])[0] || {};
check("maccms web detail has web play lines (2 groups, eps via url_next)",
  detailXb.data.code === 1 && (xb0.vod_play_from || "").includes("假网页源") && (xb0.vod_play_url || "").includes("第03集") && (xb0.vod_play_url || "").includes("/m3u8/play.m3u8"),
  JSON.stringify(xb0).slice(0, 400));
const detailXb2 = await req("GET", cmsPath("/api.php/provide/vod/?ac=detail&ids=" + encodeURIComponent("web:" + xbItem.id)));
check("maccms web play lines cached second detail", ((detailXb2.data.list || [])[0] || {}).vod_play_url === xb0.vod_play_url, "");
const detailWeb2 = await req("GET", cmsPath("/api.php/provide/vod/?ac=detail&ids=" + encodeURIComponent("web:" + webOnly.id)));
check("web detail again (match remembered) has play_url", !!(((detailWeb2.data.list || [])[0] || {}).vod_play_url), JSON.stringify(detailWeb2.data).slice(0, 200));
const detailNoSrc = await req("GET", cmsPath("/api.php/provide/vod/?ac=detail&ids=" + encodeURIComponent("web:" + webNoSrc.id)));
const dn0 = (detailNoSrc.data.list || [])[0] || {};
check("web detail no source -> 暂无播放源, no crash", detailNoSrc.data.code === 1 && dn0.vod_name === "找不到的剧XYZ" && !dn0.vod_play_url && (dn0.vod_remarks || "").includes("暂无播放源"), JSON.stringify(detailNoSrc.data).slice(0, 300));
const searchAdultWeb = await req("GET", cmsPath("/api.php/provide/vod/?ac=videolist&wd=" + encodeURIComponent("成人测试页")));
check("adult web page never enters app", searchAdultWeb.data.total === 0 && (searchAdultWeb.data.list || []).length === 0, JSON.stringify(searchAdultWeb.data).slice(0, 200));
// 搜索自动采网页资料：播放器带 wd 搜索后台异步采，同词 24 小时去重只建一个任务
await req("GET", cmsPath("/api.php/provide/vod/?ac=videolist&wd=" + encodeURIComponent("网页测试片")));
await new Promise((r) => setTimeout(r, 3000));
await req("GET", cmsPath("/api.php/provide/vod/?ac=videolist&wd=" + encodeURIComponent("网页测试片")));
await new Promise((r) => setTimeout(r, 1000));
const autoTasks = ((await req("GET", "/api/admin/web-tasks?limit=100", { auth: "bearer" })).data.tasks || [])
  .filter((t) => t.task_type === "search" && (t.payload || "").includes("网页测试片"));
check("search auto-collects web sources once per keyword/24h", autoTasks.length === 1, JSON.stringify(autoTasks.map((t) => t.id + ":" + t.status)));
const autoItems = (await req("GET", "/api/admin/web-items?q=" + encodeURIComponent("网页测试片"), { auth: "bearer" })).data.items || [];
check("auto-collected web item in library", autoItems.some((x) => x.title === "网页测试片"), JSON.stringify(autoItems.map((x) => x.title)));
// 性能回归（2026-12-18 线上 D1 过载 500）：limit=50 收紧不爆、连续请求全 200
const perfLimit = await req("GET", cmsPath("/api.php/provide/vod/?ac=videolist&pg=1&limit=50"));
check("perf limit=50 capped <=30 and 200", perfLimit.status === 200 && perfLimit.data.limit <= 30 && (perfLimit.data.list || []).length <= 30, perfLimit.status + " limit=" + perfLimit.data.limit);
let perfOk = 0;
for (let i = 0; i < 20; i++) {
  const paths = ["/api.php/provide/vod/?ac=list&pg=1", "/api.php/provide/vod/?ac=videolist&pg=1&limit=50", "/api.php/provide/vod/?ac=videolist&pg=2", "/api.php/provide/vod/?ac=videolist&wd=" + encodeURIComponent("测试片目")];
  const r = await req("GET", cmsPath(paths[i % paths.length]));
  if (r.status === 200 && r.data.code === 1) perfOk++;
}
check("perf 20 consecutive cms requests all 200", perfOk === 20, "ok=" + perfOk + "/20");
// 服务端测速（2027-01-02）：先把同名快慢两条搜进库，检测后快的排前面
const spdBefore = await req("GET", cmsPath("/api.php/provide/vod/?ac=videolist&wd=" + encodeURIComponent("测速剧")));
check("speed test items searched into library", (spdBefore.data.list || []).some((x) => x.vod_name === "测速剧"), JSON.stringify(spdBefore.data.list));
// 播放源检测：404 连续2次标 dead，首页过滤、搜索保留并标注可能失效；可达条目不受影响
const chk1 = await req("POST", "/api/admin/check-plays", { auth: "bearer", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ limit: 30 }) });
check("play check round1 checked>0 dead>=1", chk1.status === 200 && chk1.data.checked > 0 && chk1.data.dead >= 1, JSON.stringify(chk1.data));
const chk2 = await req("POST", "/api/admin/check-plays", { auth: "bearer", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ limit: 30 }) });
check("play check round2 newly_dead>=1", chk2.status === 200 && chk2.data.newly_dead >= 1, JSON.stringify(chk2.data));
check("play check stays within subrequest budget (<=40/调用)", chk1.data.subrequests > 0 && chk1.data.subrequests <= 40 && chk2.data.subrequests <= 40, JSON.stringify([chk1.data, chk2.data]));
// 第三轮把预算没轮到的补完（线上就是下一个槽位接着查）
const chk3 = await req("POST", "/api/admin/check-plays", { auth: "bearer", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ limit: 30 }) });
check("play check measured segment speed", (chk1.data.speed_measured + chk2.data.speed_measured + chk3.data.speed_measured) >= 2, JSON.stringify([chk1.data, chk2.data, chk3.data]));
const spdSearch = await req("GET", cmsPath("/api.php/provide/vod/?ac=videolist&wd=" + encodeURIComponent("测速")));
const spdHits = (spdSearch.data.list || []).filter((x) => x.vod_name === "测速剧");
check("search ranks fast line first (慢片 <300kbps 排后)", spdHits.length >= 1 && (spdHits[0].vod_remarks || "").includes("快片"), JSON.stringify(spdSearch.data.list));
const spdSlowHit = (spdBefore.data.list || []).find((x) => x.vod_name === "测速剧");
const spdDetail = await req("GET", cmsPath("/api.php/provide/vod/?ac=detail&ids=" + encodeURIComponent(spdSlowHit ? spdSlowHit.vod_id : "0")));
const spdD0 = (spdDetail.data.list || [])[0] || {};
check("detail orders lines fast then slow", (spdD0.vod_play_from || "").split("$$$")[0] === "快线" && (spdD0.vod_play_from || "").includes("慢线"), JSON.stringify(spdD0.vod_play_from));
const homeAfterDead = await req("GET", cmsPath("/api.php/provide/vod/?ac=list&pg=1&limit=21"));
check("home excludes dead item 105", !(homeAfterDead.data.list || []).some((x) => x.vod_name === "测试片目105"), JSON.stringify((homeAfterDead.data.list || []).map((x) => x.vod_name)));
const searchDead = await req("GET", cmsPath("/api.php/provide/vod/?ac=videolist&wd=" + encodeURIComponent("测试片目105")));
const deadHit = (searchDead.data.list || []).find((x) => x.vod_name === "测试片目105");
check("search keeps dead item annotated", !!deadHit && (deadHit.vod_remarks || "").includes("可能失效"), JSON.stringify(searchDead.data.list));
// 同名多源：106 分享线活但 m3u8 线 404，检测查 m3u8 标 dead；搜索同片只出能播的一条
const searchSame = await req("GET", cmsPath("/api.php/provide/vod/?ac=videolist&wd=" + encodeURIComponent("测试片目101")));
const sameList = (searchSame.data.list || []).filter((x) => x.vod_name === "测试片目101");
check("search same-title dedupe playable first", sameList.length === 1 && sameList[0].vod_id !== "106", JSON.stringify(searchSame.data.list));
const detailMerged = await req("GET", cmsPath("/api.php/provide/vod/?ac=detail&ids=" + encodeURIComponent(std.id + ":106")));
const dm0 = (detailMerged.data.list || [])[0] || {};
// 死线新逻辑（2026-12-27）：106 已标 dead 且有能播替代（101 测试线路），死线整组不输出，不再逐条等看门狗
check("detail merges same-title lines playable first, dead lines dropped", (dm0.vod_play_from || "").startsWith("测试线路") && !(dm0.vod_play_from || "").includes("m3u8线") && !(dm0.vod_play_url || "").includes("dead106"), JSON.stringify(dm0.vod_play_from));
// 量子死线屏蔽：只有量子条目的片搜索标注暂无可用线路、详情不输出 liangzi/lzm3u8
const searchLz = await req("GET", cmsPath("/api.php/provide/vod/?ac=videolist&wd=" + encodeURIComponent("量子独有剧")));
const lzHit = (searchLz.data.list || []).find((x) => x.vod_name === "量子独有剧");
check("quantum-only search annotated 暂无可用线路", !!lzHit && (lzHit.vod_remarks || "").includes("暂无可用线路"), JSON.stringify(searchLz.data.list));
const detailLz = await req("GET", cmsPath("/api.php/provide/vod/?ac=detail&ids=" + encodeURIComponent(lzHit ? lzHit.vod_id : "0")));
const dlz0 = (detailLz.data.list || [])[0] || {};
check("quantum-only detail hides dead lines", !dlz0.vod_play_url && !(dlz0.vod_play_from || "").includes("lzm3u8") && (dlz0.vod_remarks || "").includes("暂无可用线路"), JSON.stringify(dlz0).slice(0, 300));
const homeLz = await req("GET", cmsPath("/api.php/provide/vod/?ac=list&pg=1&limit=30"));
check("home excludes quantum-only item", !(homeLz.data.list || []).some((x) => x.vod_name === "量子独有剧"), JSON.stringify((homeLz.data.list || []).map((x) => x.vod_name)));
// 上游搜索翻页补正剧：第 1 页只有外传，正剧在第 2 页，搜索第一条应是正剧且能播
const searchPg = await req("GET", cmsPath("/api.php/provide/vod/?ac=videolist&wd=" + encodeURIComponent("分页正剧")));
check("upstream search page2 exact title first", (searchPg.data.list || [])[0] && searchPg.data.list[0].vod_name === "分页正剧", JSON.stringify((searchPg.data.list || []).map((x) => x.vod_name)));
const webDel = await req("DELETE", "/api/admin/web-sources/" + webSid, { auth: "bearer" });
const webAfterDel = await req("GET", "/api/admin/web-items", { auth: "bearer" });
check("web delete cleans items", webDel.status === 200 && (webAfterDel.data.items || []).length === 0, JSON.stringify(webAfterDel.data).slice(0, 120));

// 服务端 m3u8 广告过滤：详情改写签名地址、清洗删广告组保正片、master 改写、无签名 401、失败 fail-open
const detailAd = await req("GET", cmsPath("/api.php/provide/vod/?ac=detail&ids=" + encodeURIComponent(std.id + ":101")));
const adVod = (detailAd.data.list || [])[0] || {};
const epUrls = String(adVod.vod_play_url || "").split("#").map((e) => e.split("$")[1] || "");
check("detail play_url rewritten to signed /m3u8", epUrls.length >= 2 && epUrls.every((u) => u.includes("/m3u8/play.m3u8?u=") && u.includes("&sig=")), JSON.stringify(epUrls));
const cleaned = await req("GET", epUrls[0].replace(BASE, ""));
check("m3u8 ad group removed, main kept", cleaned.status === 200 && !cleaned.text.includes("/ads/") && cleaned.text.includes("seg0.ts") && cleaned.text.includes("seg19.ts") && cleaned.headers.get("x-ad-segments-removed") === "2", cleaned.status + " removed=" + cleaned.headers.get("x-ad-segments-removed"));
const master = await req("GET", epUrls[1].replace(BASE, ""));
check("m3u8 master variant rewritten to signed endpoint", master.status === 200 && master.text.includes("/m3u8/play.m3u8?u=") && !master.text.includes("2000k/hls/index.m3u8\n"), master.text.slice(0, 200));
const unsigned = await req("GET", "/m3u8?u=" + Buffer.from("http://127.0.0.1:8788/video101-1.m3u8").toString("base64url") + "&exp=9999999999&sig=deadbeef");
check("m3u8 unsigned -> 401", unsigned.status === 401, "got " + unsigned.status);
const detailDead = await req("GET", cmsPath("/api.php/provide/vod/?ac=detail&ids=" + encodeURIComponent(std.id + ":105")));
const deadEp = String(((detailDead.data.list || [])[0] || {}).vod_play_url || "").split("$")[1] || "";
const failOpen = await req("GET", deadEp.replace(BASE, ""));
check("m3u8 upstream fail -> 302 original (fail-open)", failOpen.status === 302 && (failOpen.headers.get("location") || "").includes("dead105.m3u8"), failOpen.status + " " + failOpen.headers.get("location"));


// YouTube 源已整体移除（2026-12-21）：后台入口、/yt/* 端点、后台卡片都不应再存在
const ytGone = await req("GET", "/api/admin/youtube-items", { auth: "bearer" });
check("yt admin endpoint removed -> 404", ytGone.status === 404, "got " + ytGone.status);
const ytRouteGone = await req("GET", "/yt/master.m3u8?v=abc123XYZ_-");
check("yt master route removed -> 404", ytRouteGone.status === 404, "got " + ytRouteGone.status);
const ytAdminPage = await req("GET", "/admin", { cookie: sessionCookie });
check("admin page no yt card", ytAdminPage.status === 200 && !ytAdminPage.text.includes('id="ytInput"') && !ytAdminPage.text.includes("加 YouTube 链接"), "got " + ytAdminPage.status);


// 音乐音源订阅（2026-12-31）：后台维护链接列表，config 只下发 enabled，字段形状定死
const musicNoAuth = await req("GET", "/api/admin/music-sources");
check("music-sources without auth -> 401", musicNoAuth.status === 401, "got " + musicNoAuth.status);
const musicBad = await req("PUT", "/api/admin/music-sources", { auth: "bearer", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sources: [{ name: "坏类型", kind: "xx", url: "https://example.com/a.js", enabled: true }] }) });
check("music-sources bad kind -> 400", musicBad.status === 400, "got " + musicBad.status);
const musicPut = await req("PUT", "/api/admin/music-sources", { auth: "bearer", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sources: [
  { name: "测试洛雪", kind: "lx", url: "https://example.com/lx.js", enabled: true },
  { name: "测试MF停用", kind: "mf", url: "https://example.com/mf.json", enabled: false },
] }) });
check("music-sources put ok 2条", musicPut.status === 200 && (musicPut.data.sources || []).length === 2, JSON.stringify(musicPut.data));
const musicGet = await req("GET", "/api/admin/music-sources", { auth: "bearer" });
check("music-sources get real state incl disabled", (musicGet.data.sources || []).length === 2 && musicGet.data.sources[1].enabled === false, JSON.stringify(musicGet.data));
const cfgMusic = await req("GET", cmsPath("/config.json"));
check("config music only enabled + shape", Array.isArray(cfgMusic.data.music) && cfgMusic.data.music.length === 1
  && cfgMusic.data.music[0].name === "测试洛雪" && cfgMusic.data.music[0].kind === "lx"
  && cfgMusic.data.music[0].url === "https://example.com/lx.js" && cfgMusic.data.music[0].enabled === true
  && Object.keys(cfgMusic.data.music[0]).sort().join(",") === "enabled,kind,name,url", JSON.stringify(cfgMusic.data.music));
const cfgNoTk = await req("GET", "/config.json");
check("config without tk still 401", cfgNoTk.status === 401, "got " + cfgNoTk.status);
const musicAdminPage = await req("GET", "/admin", { cookie: sessionCookie });
check("admin page music block", musicAdminPage.status === 200 && musicAdminPage.text.includes('id="musicBox"') && musicAdminPage.text.includes("音乐音源"), "got " + musicAdminPage.status);
const musicClear = await req("PUT", "/api/admin/music-sources", { auth: "bearer", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sources: [] }) });
const cfgMusicEmpty = await req("GET", cmsPath("/config.json"));
check("config music empty array after clear", musicClear.status === 200 && Array.isArray(cfgMusicEmpty.data.music) && cfgMusicEmpty.data.music.length === 0, JSON.stringify(cfgMusicEmpty.data.music));

// D1 用量账（2027-01）：管理接口回当天累计 + 上限 + 护栏状态；未登录 401
const d1NoAuth = await req("GET", "/api/admin/d1-usage");
check("d1-usage without auth -> 401", d1NoAuth.status === 401, "got " + d1NoAuth.status);
const d1u = await req("GET", "/api/admin/d1-usage", { auth: "bearer" });
check("d1-usage counts today's rows", d1u.status === 200 && /^\d{4}-\d{2}-\d{2}$/.test(d1u.data.day || "") && d1u.data.reads > 0 && d1u.data.writes > 0
  && d1u.data.limits && d1u.data.limits.reads === 5000000 && d1u.data.limits.writes === 100000 && d1u.data.guard_active === false, JSON.stringify(d1u.data).slice(0, 300));

console.log("SMOKE_RESULT passed=" + passed + " failed=" + failed);
process.exit(failed ? 1 : 0);
