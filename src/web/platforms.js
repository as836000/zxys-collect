import { CHAOJU_RE, isChaojuConcertTitle, isChaojuConcertWd, isChaojuSeedWd, isChaojuTitle, isChaojuUgcTitle, sanitizeYear, titlesMatch } from "../catalog/model.js";
import { findMatchedItem } from "../catalog/web-merge.js";
import { ADULT_BLOCK_RE, str } from "../util.js";
import { stripTags } from "./html.js";
import { saveWebItem } from "./tasks.js";

// ---------- 六大平台搜索源（2026-12-22 Lin 定：爱奇艺/腾讯/优酷/芒果/B站/AcFun 加进搜索）----------
// 实查（2026-12-22 本机出口）：爱奇艺 mesh 公开搜索接口带专辑+集数，且聚合腾讯/优酷/芒果
// 专辑（siteId 区分、videos[] 每集 pageUrl）；优酷 search.youku.com/api/search 直连有专辑
// （集数只预览 6 集，全集靠 mesh 补）；腾讯/芒果自家搜索页脚本渲染抓不到，靠 mesh 聚合专辑；
// B站 PGC 番剧/影视搜索本出口恒空、UGC 视频搜索可用；AcFun 视频搜索可用、专辑无集数接口。
// B站/AcFun 只收标题含片名、时长够长、非解说/预告的 UGC 长视频聚合一条线。
// 播放线是平台网页链接，靠播放器现有 parses 解析线路（flag 中文名/域名都认）或嗅探；
// 只在播放器搜索时后台异步采（同词 24h 一次），详情合并只读已入库线路，不拖慢详情。
export const PLATFORM_DEFS = {
iqiyi: { name: "爱奇艺", siteIds: ["iqiyi"]},
qq: { name: "腾讯视频", siteIds: ["qq"]},
youku: { name: "优酷", siteIds: ["youku"]},
mgtv: { name: "芒果TV", siteIds: ["imgo", "mgtv"]},
bilibili: { name: "B站", siteIds: []},
acfun: { name: "AcFun", siteIds: []},
};
export const PLATFORM_HOSTS = ["iqiyi.com", "qq.com", "youku.com", "mgtv.com", "bilibili.com", "acfun.cn"];
export function isPlatformWebItem(w) {
if (!w ||!w.play_url) return false;
try {
const h = new URL(w.canonical_url).hostname.toLowerCase();
return PLATFORM_HOSTS.some((d) => h === d || h.endsWith("." + d));
} catch { return false;}
}
export async function platformFetchJson(url, opts) {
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
export function unwrapIqiyiRedirect(u) {
try {
const url = new URL(u);
if (url.hostname.endsWith("iqiyi.com") && url.pathname.includes("/common/redirect")) {
const inner = url.searchParams.get("url");
if (inner) return inner;
}
} catch {}
return str(u);
}
export function cleanEpName(name, fallback) {
const n = stripTags(name).replace(/[$#]/g, "").trim().slice(0, 60);
return n || fallback;
}
export async function savePlatformItem(env, source, item, taskId) {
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
export const meshCache = new Map();
export async function iqiyiMeshSearch(keyword) {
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
export function meshAlbums(data, siteIds, keyword) {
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
export async function collectMeshPlatform(env, source, keyword, taskId) {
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
export async function collectYoukuSearch(env, source, keyword, taskId) {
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
export function parseDurationSec(s) {
const parts = str(s).split(":").map((x) => parseInt(x, 10));
if (!parts.length || parts.some((x) =>!Number.isFinite(x))) return 0;
return parts.reduce((acc, x) => acc * 60 + x, 0);
}
export const UGC_JUNK_RE = /(解说|一口气|预告|剪辑|混剪|盘点|吐槽|reaction|花絮|片花|reaction)/i;
export let biliCookieCache = { at: 0, cookie: ""};
export async function collectBilibiliSearch(env, source, keyword, taskId) {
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
export async function collectAcfunSearch(env, source, keyword, taskId) {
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
export async function collectPlatformSearch(env, source, keyword, taskId) {
if (source.site_key === "youku") return []; // 2026-12-27 Lin 定删优酷：不再采
if (source.site_key === "bilibili") return collectBilibiliSearch(env, source, keyword, taskId);
if (source.site_key === "acfun") return collectAcfunSearch(env, source, keyword, taskId);
return collectMeshPlatform(env, source, keyword, taskId);
}
