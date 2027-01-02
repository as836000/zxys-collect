import { panTitleKey } from "../catalog/model.js";
import { raceTimeout } from "../playback.js";
import { isQuarkLine, isYoukuLine, isYoukuWebItem } from "../tvbox-config.js";
import { ADULT_BLOCK_RE, html, sleep, str } from "../util.js";
import { decodeHtml, fetchPublicHtml, isAdultWebMeta, parseWebMetadata, stripTags } from "./html.js";
import { isMaccmsWebItem, isPanWebItem, isWpzsouWebItem, isYoutubeWebItem } from "./pan-search.js";
import { isPlatformWebItem } from "./platforms.js";

export function decodePlayerUrl(u, encrypt) {
  let out = str(u).trim();
  try {
    if (encrypt === 1) out = decodeURIComponent(out);
    else if (encrypt === 2) out = decodeURIComponent(atob(out));
  } catch {}
  return out;
}
export function parsePlayerAaaa(html) {
  const m = String(html || "").match(/player_aaaa\s*=\s*(\{[\s\S]*?\})\s*(?:<\/script>|;|\n)/);
  if (!m) return null;
  try {
    const d = JSON.parse(m[1]);
    const enc = Number(d.encrypt) || 0;
    return { from: str(d.from), url: decodePlayerUrl(d.url, enc), url_next: decodePlayerUrl(d.url_next, enc) };
  } catch { return null; }
}
export async function fetchWebPlayLines(env, w) {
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
export const CURATED_BILI_LINES = {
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
export function curatedBiliLine(vod) {
  const name = str(vod && vod.vod_name).trim();
  const eps = CURATED_BILI_LINES[name];
  if (!eps || ADULT_BLOCK_RE.test(name)) return null;
  return { from: "B站", url: eps.map(([n, bv]) => n + "$https://www.bilibili.com/video/" + bv).join("#") };
}
// 把网页源线路合并进详情（已有线路在前，网页线追加；同名线不重复，总数封顶 6）
export async function appendWebPlayLines(env, vod, candidates, ctx, origin) {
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
        if (!u.trim() || isYoukuLine(from, u) || isQuarkLine(from, u) || (seen.has(from) && !isPanFrom) || froms.length >= 12) return;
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
