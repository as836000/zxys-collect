import { resolveDetail } from "./catalog/detail.js";
import { classFilters } from "./catalog/model.js";
import { classesCache, queryClasses, queryMergedList } from "./catalog/queries.js";
import { rewriteVodPlayUrls } from "./playback.js";
import { searchUpstream } from "./sync.js";
import { clampInt, json, str } from "./util.js";
import { autoCollectWebOnSearch, maybeBackfillMiss } from "./web/tasks.js";

export function xmlEsc(v) { return str(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
export function cdata(v) { return "<![CDATA[" + str(v).replace(/\]\]>/g, "]]]]><![CDATA[>") + "]]>"; }
// MacCMS provide XML（type 0 壳认这个）：at/xml 路径或 format=xml
export function cmsXml(data) {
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
export function cmsRespond(url, data) {
  const wantXml = /\/at\/xml\/?$/.test(url.pathname) || (url.searchParams.get("format") || "").toLowerCase() === "xml";
  if (wantXml) return new Response(cmsXml(data), { status: 200, headers: { "Content-Type": "text/xml; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Access-Control-Allow-Origin": "*" } });
  return json(data);
}
export async function handleCms(env, url, ctx) {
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
