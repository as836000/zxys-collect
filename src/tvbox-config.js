import { DEFAULT_LIVE_NAME, getLiveConfig } from "./live.js";
import { validateUpstreamUrl } from "./upstream.js";
import { SITE_NAME, json, str } from "./util.js";

// 六个平台的 flag 名（英文/中文都认，壳按 flag 匹配解析线路）
// 2026-12-27 Lin 定：优酷全都播不了，删优酷线——采集不再采、输出不再出、搜索不再露，死线别出来。其他平台保留。
export function isYoukuLine(from, url) {
  if (/^(优酷|youku)$/i.test(str(from).trim())) return true;
  return /(^|[/$.])youku\.com([/?#]|$)/i.test(str(url));
}
export function isYoukuWebItem(w) {
  return !!w && (isYoukuLine(w.play_from, w.canonical_url) || isYoukuLine("", w.play_url));
}
export function stripYoukuLines(vod) {
  if (!vod || !vod.vod_play_url) return vod;
  const froms = str(vod.vod_play_from).split("$$$"), urls = str(vod.vod_play_url).split("$$$");
  const fo = [], uo = [];
  urls.forEach((u, i) => { if (u.trim() && !isYoukuLine(froms[i], u)) { fo.push((froms[i] || ("线路" + (i + 1))).trim()); uo.push(u); } });
  vod.vod_play_from = fo.join("$$$"); vod.vod_play_url = uo.join("$$$");
  return vod;
}
// 2027-01-02 Lin 定：夸克空间太小大文件转存不进去，删夸克线——输出不再出夸克网盘/转码，阿里(100G够用)/百度保留。
export function isQuarkLine(from, url) {
  if (/^(夸克网盘|夸克转码|夸克|quark)$/i.test(str(from).trim())) return true;
  return /pan\.quark\.cn/i.test(str(url));
}
export function stripQuarkLines(vod) {
  if (!vod || !vod.vod_play_url) return vod;
  const froms = str(vod.vod_play_from).split("$$$"), urls = str(vod.vod_play_url).split("$$$");
  const fo = [], uo = [];
  urls.forEach((u, i) => { if (u.trim() && !isQuarkLine(froms[i], u)) { fo.push((froms[i] || ("线路" + (i + 1))).trim()); uo.push(u); } });
  vod.vod_play_from = fo.join("$$$"); vod.vod_play_url = uo.join("$$$");
  return vod;
}
export const PLATFORM_PARSE_FLAGS = ['qiyi', 'iqiyi', '爱奇艺', 'qq', '腾讯', 'mgtv', '芒果', 'acfun', 'bilibili', '哔哩'];
// ---------- 音乐音源订阅（2026-12-31 Lin 定）：只存 LX/MF 脚本链接，不存脚本本体 ----------
// 列表存 D1 settings 一行 JSON（music_sources），config 只输出 enabled 的，
// 每条 {name,kind:"lx"|"mf",url,enabled:true}；播放器导入订阅时弹窗确认再下载安装。
export function normalizeMusicSources(input, env) {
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
export async function getMusicSources(env) {
  try {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key='music_sources'").first();
    if (!row || !row.value) return [];
    const parsed = JSON.parse(row.value);
    const v = normalizeMusicSources(Array.isArray(parsed) ? parsed : (parsed.sources || []), env);
    return v.sources || [];
  } catch { return []; }
}
export async function setMusicSources(env, sources) {
  await env.DB.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES ('music_sources', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')"
  ).bind(JSON.stringify(sources)).run();
}
export async function handleConfig(env, req, url) {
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
