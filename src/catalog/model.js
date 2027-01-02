import { str } from "../util.js";

// ---------- 输出：与壳的 MacCMS 契约对齐（核对对象 VodClient.kt @9aedcfe，见 README 对照表）----------
// vod_id 输出纯数字（items 主键）：老播放器把 vod_id 当 Int 解析，复合 "源:源内ID" 会被读成 0、
// 详情 ids=0 拿不到播放地址（2026-12-20 iOS 老版一键测试实证）。详情仍认旧复合值和 web:<id>，
// 新壳把 vod_id 当不透明字符串、历史记录里的旧 id 照样能查回。网页卡用 9 亿偏移段区分。
export const WEB_ID_OFFSET = 900000000;
export function compositeId(row) { return row.id ? String(row.id) : row.source_id + ":" + row.source_vod_id; }
// 分类归一：30+ 种 type_name -> 大类（按 2026-12-18 线上实际分布定），子类型保留在 vod_sub
// 2026-12-24 Lin 定分类：电影第一、电视剧第二，纪录片去掉（不展示，数据不删），新增潮剧。
export const CATEGORY_ORDER = ["电影", "电视剧", "动漫", "综艺", "短剧", "AI漫剧", "电影解说", "体育", "潮剧", "其他"];
export const HIDDEN_CATEGORY = "纪录片"; // 输出层隐藏：分类列表/首页/搜索都不出，已入库数据保留
// type_id 输出数字（严格壳按 Int 解析分类 id，中文串会被读成 0）；id 沿用旧编号不随顺序变
// （电视剧=1、电影=2…其他=10，潮剧新编 11，纪录片旧 9 停用），壳缓存的旧 id 不串类。t 参数数字/中文都认
export const CATEGORY_IDS = { "电视剧": 1, "电影": 2, "动漫": 3, "综艺": 4, "短剧": 5, "AI漫剧": 6, "电影解说": 7, "体育": 8, "潮剧": 11, "其他": 10 };
export function categoryId(name) { return CATEGORY_IDS[str(name)] || CATEGORY_IDS["其他"]; }
export function categoryById(id) {
  const n = parseInt(id, 10);
  if (n === 9) return HIDDEN_CATEGORY; // 旧纪录片 id：认得出但输出层隐藏，不回落成上游 type_id 匹配
  return Object.keys(CATEGORY_IDS).find((k) => CATEGORY_IDS[k] === n) || "";
}
export const CHAOJU_RE = /潮剧|潮汕戏|潮州戏/;
// 2026-12-24 Lin 定潮剧分类填满：平台上有货（优酷搜潮剧 409 条、爱奇艺有苏六娘等），
// 但分类页只出 items、平台网页卡不进分类，且经典剧名标题不含「潮剧」字样认不出类。
export const CHAOJU_CLASSICS = ["陈三五娘", "苏六娘", "龙井渡头", "五子挂帅", "玉堂春", "杜王斩子", "潇湘秋雨", "白兔记", "罗衫记", "三篙恨", "王莽篡位", "十仙庆寿", "一门三进士", "四郎探母", "辞郎洲", "荔镜记", "柴房会", "五女拜寿", "金花女", "审皇帝",
"刘明珠", "井边会", "春草闯堂", "闹钗", "刺梁冀", "赵少卿", "告亲夫", "李子长", "袁文正", "张古董", "王茂生", "刘璋", "林大钦", "包公铡侄", "红鬃烈马", "三娘教子", "秦香莲", "杨门女将", "穆桂英挂帅", "梁山伯与祝英台", "白蛇传", "西厢记", "牡丹亭", "桃花扇", "长生殿", "窦娥冤", "赵氏孤儿", "琵琶记", "荆钗记", "拜月亭", "杀狗记", "连环计", "凤仪亭", "三气周瑜", "空城计", "定军山", "打渔杀家", "苏武牧羊", "文姬归汉", "昭君出塞", "木兰从军", "岳母刺字", "满江红", "风波亭", "大宋宫词", "狸猫换太子", "七侠五义", "三侠五义", "施公案", "彭公案", "济公传", "八仙过海", "哪吒闹海", "西游记", "封神榜", "聊斋", "画皮", "倩女幽魂", "孟姜女", "牛郎织女", "天仙配", "女驸马", "孔雀东南飞", "杜十娘", "卖油郎", "珍珠塔", "碧玉簪", "玉蜻蜓", "落金扇", "双珠凤", "何文秀", "孟丽君", "再生缘", "蝴蝶杯", "血手印", "秦雪梅", "王宝钏", "薛平贵", "樊梨花", "薛仁贵", "罗通扫北", "樊江关", "白门楼", "辕门斩子", "失街亭", "斩马谡", "借东风", "草船借箭", "华容道", "单刀会", "群英会", "甘露寺", "回荆州", "祭江", "哭灵牌", "二进宫", "打金枝", "探皇陵", "铡美案", "赤桑镇", "乌盆记", "钓金龟", "打龙袍", "宇宙锋", "贺后骂殿", "探阴山", "断桥", "盗仙草", "金山寺", "雷峰塔", "游湖", "拾玉镯", "小放牛", "柜中缘", "朝阳沟", "李双双", "刘巧儿", "小二黑结婚", "白毛女", "洪湖赤卫队", "江姐", "沙家浜", "智取威虎山", "红灯记", "杜鹃山", "海港", "奇袭白虎团"];
// 2026-12-27 Lin: 潮剧太少多扫点。爱奇艺潮剧多为 UGC 长视频(全剧分场/整场演出)，
// 原只放行演唱会 UGC 所以分类只有个位数。现潮剧种子词放行 UGC 长视频：
// 标题须有潮剧证据、时长>=10分钟、排唱段/伴奏/后台等碎片，成人硬排除不变。
export const CHAOJU_UGC_JUNK_RE = /(唱段|选段|伴奏|卡拉OK|曲谱|简谱|动态谱|后台|花絮|搞笑|片段|合辑|精选唱|独唱|清唱|PDF|曲剧|豫剧|越剧|黄梅戏|歌仔戏|梨园戏)/i;
export function isChaojuUgcTitle(title) {
  const t = str(title);
  if (/暗潮|潮汕剧情/.test(t) || CHAOJU_UGC_JUNK_RE.test(t)) return false;
  if (CHAOJU_RE.test(t)) return true;
  return CHAOJU_CLASSICS.some((c) => t.includes(c)) && /(潮剧院|潮剧团)/.test(t);
}
export function isChaojuSeedWd(kw) { const k = str(kw).trim(); return CHAOJU_RE.test(k) || CHAOJU_CLASSICS.some((c) => k.includes(c)); }
export function isChaojuTitle(title) { const t = str(title); return CHAOJU_RE.test(t) || CHAOJU_CLASSICS.some((c) => t.includes(c)); }
// 2026-12-24 Lin 问潮剧演唱会搜不进来：演唱会是平台 UGC 单视频（优酷 componentMap 1005、
// 爱奇艺 mesh 模板108 短视频），不是专辑，采集只认专辑模板所以全漏。只对演唱会种子词放行 UGC，
// 标题须潮剧/潮曲 + 演唱会/演唱汇/票友双证据，防普通 UGC 垃圾进库。
export function isChaojuConcertWd(kw) { return /演唱会|演唱汇/.test(str(kw)) && isChaojuSeedWd(kw); }
export function isChaojuConcertTitle(title) { const t = str(title); return !/暗潮/.test(t) && /(潮剧|潮汕戏|潮州戏|潮曲|潮乐)/.test(t) && /(演唱会|演唱汇|票友)/.test(t); }
export function isChaojuWebItem(w) {
  if (!w || /暗潮/.test(str(w.title))) return false; // 「职场暗潮剧」子串误认，排除
  if (CHAOJU_RE.test(str(w.media_type)) || isChaojuTitle(w.title)) return true;
  return CHAOJU_RE.test(str(w.description)) && /^(爱奇艺|腾讯视频|芒果TV|B站|AcFun)$/.test(str(w.play_from));
}
export function categoryOf(typeName, title) {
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
export function effectiveCategory(row) {
  if (CHAOJU_RE.test(str(row && row.type_name)) || isChaojuTitle(row && row.title)) return "潮剧";
  return (row && row.category) || categoryOf(row && row.type_name, row && row.title);
}
export function isHiddenCategoryRow(row) { return effectiveCategory(row) === HIDDEN_CATEGORY; }
// 海报格式归一（2026-12-28 Lin 报潮剧海报拉不到）：爱奇艺图多为 .avif，老盒子/部分播放器解不了显空白；
// 同地址换 .jpg 源站实测 200 出 jpeg。输出层统一换，不动库、零 D1。
export function normalizePic(u) {
  const s = str(u).trim();
  if (/iqiyipic\.com/i.test(s)) return s.replace(/\.(avif|webp)(?=\?|$)/i, ".jpg");
  return s;
}
// 年份上限（2027-01-01 Lin 报影视页出 2028）：上游会把已完结旧剧误标未来年
// （电影天堂 4 条 vod_year=2028、更新时间却在 2025/2026）。年份只认到当前年（北京），
// 未来年按更新时间年份归类、没有可用更新时间就留空；条目本身保留能播，不删。
export function currentYear() { return new Date(Date.now() + 8 * 3600 * 1000).getUTCFullYear(); }
export function sanitizeYear(year, fallbackTime) {
  const y = extractYear(year), cur = currentYear();
  if (y && parseInt(y, 10) <= cur) return y;
  const f = extractYear(fallbackTime);
  return f && parseInt(f, 10) <= cur ? f : "";
}
export function toVod(row, detail) {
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
export const CMS_MAX_LIMIT = 30;
export const ITEM_LIST_COLS = "id,source_id,source_vod_id,title,sub_title,type_id,type_name,category,year,area,lang,pic,remarks,actor,director,source_time,play_from,(play_url<>'') AS has_play,check_status,check_fails,checked_at";
const ITEM_DETAIL_COLS_BASE = "id,source_id,source_vod_id,title,sub_title,type_id,type_name,category,year,area,lang,pic,remarks,content,actor,director,play_from,play_url,down_from,down_url,source_time,check_status,check_fails,checked_at,check_ms";
export let ITEM_DETAIL_COLS = ITEM_DETAIL_COLS_BASE + ",speed_kbps";
export const WEB_COLS = "id,source_id,canonical_url,title,description,image_url,site_name,media_type,year,director,actors,duration,rating,collected_at,updated_at,matched_source_id,matched_vod_id,matched_at,play_from,play_url,play_fetched_at";
// ---------- 网页资料合并进 App 输出 ----------
// 匹配：规范化片名（去空格/标点）相等 + 季数兼容（一方没写季数可配，第一季≠第二季）+ 年份兼容（都有则须相等）。
// 匹配上：网页资料补全/升级海报、简介、演员导演、评分，不冲播放地址；未匹配：以 web:<id> 进搜索/首页，详情现搜补播放。
export function extractYear(v) {
  const m = str(v).match(/(19|20)\d{2}/);
  return m ? m[0] : "";
}
// 网盘帖标题清洗（2026-12-20：三盘帖标题对不上片名、合并不到详情）：
// 去方括号内容、画质/字幕/更新进度等后缀词、斜杠后的别名，只留片名+季数
export function cleanPanTitle(title) {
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
export function panTitleKey(title) {
  const p = titleParts(cleanPanTitle(title));
  return p.base ? p.base + "|" + p.season : "";
}
export function titleParts(title) {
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
export function titlesMatch(a, b) {
  const pa = titleParts(a), pb = titleParts(b);
  return !!pa.base && pa.base === pb.base && (!pa.season || !pb.season || pa.season === pb.season);
}
export function yearsCompatible(a, b) {
  const ya = extractYear(a), yb = extractYear(b);
  return !ya || !yb || ya === yb;
}
export function coreTitle(title) {
  const t = str(title).normalize("NFKC")
    .replace(/第\s*([0-9]+|[一二三四五六七八九十]+)\s*[季部]/g, " ")
    .replace(/season\s*\d+/gi, " ")
    .replace(/[（(]\s*(?:19|20)\d{2}\s*[）)]/g, " ")
    .replace(/\s+/g, " ").trim();
  return t || str(title).trim();
}
// D1 省读：匹配改 title 索引点查（IN 变体），禁 LIKE '%..%' 全表扫（2026-12-19 cf3 读额度 75% 警告）
export function titleVariants(title) {
  const t = str(title).trim();
  const noSuffix = t.split(/\s+-\s+/)[0].trim();
  return [...new Set([t, noSuffix, coreTitle(t), coreTitle(noSuffix), cleanPanTitle(t), coreTitle(cleanPanTitle(t))].filter((x) => x && x.length >= 2))];
}
export function imageScore(u) {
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
export const SUSPECT_LINE_RE = /^(liangzi|lzm3u8)$/i;
export function isSuspectLine(from) { return SUSPECT_LINE_RE.test(str(from).trim()); }
export function playVerified(r) {
  if (!r || !r.checked_at || Number(r.check_fails) > 0 || r.check_status === "dead") return false;
  const t = Date.parse(str(r.checked_at).replace(" ", "T") + "Z");
  return Number.isFinite(t) && Date.now() - t < 7 * 24 * 3600 * 1000;
}
export function rowLineNames(r) { return str(r && r.play_from).split("$$$").map((x) => x.trim()).filter(Boolean); }
export function hasUsableLine(r) {
  if (!r || !(r.has_play || r.play_url)) return false;
  const names = rowLineNames(r);
  if (!names.length) return true;
  return names.some((n) => !isSuspectLine(n)) || playVerified(r);
}
// SQL 版「只有量子死线」判定（play_from 恰为量子两线且未探活通过）
export const UNUSABLE_SQL = "(play_from IN ('liangzi$$$lzm3u8','lzm3u8','liangzi') AND NOT (checked_at IS NOT NULL AND COALESCE(check_fails,0)=0 AND COALESCE(check_status,'')<>'dead' AND checked_at > datetime('now','-7 days')))";
// 测速档（2027-01-02）：能用的里面 0=有测速且不慢（≥300kbps）→ 1=通但速度未知（旧数据/分片没拿到）→ 2=很慢（<300kbps）→ 3=没测过；
// 同档按 check_ms（估算起播用时，越小越快）。死线/量子死线/嫌疑/无地址仍整体排最后，规则不变。SQL 与 JS（speedTier）两份须一致。
export const SLOW_SPEED_KBPS = 300;
const SPEED_TIER_SQL_FULL = "(CASE WHEN check_ms IS NULL THEN 3 WHEN speed_kbps IS NULL THEN 1 WHEN speed_kbps < " + SLOW_SPEED_KBPS + " THEN 2 ELSE 0 END)";
const SPEED_TIER_SQL_NOCOL = "(CASE WHEN check_ms IS NULL THEN 3 ELSE 1 END)";
export let SPEED_TIER_SQL = SPEED_TIER_SQL_FULL;
export function speedTier(r) {
  if (!r || r.check_ms === null || r.check_ms === undefined || r.check_ms === "") return 3;
  if (r.speed_kbps === null || r.speed_kbps === undefined || r.speed_kbps === "") return 1;
  return Number(r.speed_kbps) < SLOW_SPEED_KBPS ? 2 : 0;
}
function rankOrderSql(tier) { return "(COALESCE(check_status,'')='dead' OR " + UNUSABLE_SQL + ") ASC, (COALESCE(check_fails,0)>0) ASC, (play_url='') ASC, " + tier + " ASC, check_ms ASC"; }
export let RANK_ORDER_SQL = rankOrderSql(SPEED_TIER_SQL_FULL);
// 合并防挂（2027-01-02）：远程库若还没跑迁移 0018（没有 speed_kbps 列），每个 isolate 首次请求探一次，
// 缺列就退回不带测速的列/排序，测速写入也跳过；跑完迁移后新 isolate 自动用上测速。
export let HAS_SPEED_COL = true;
let speedColChecked = false;
export function setSpeedColumn(present) {
  HAS_SPEED_COL = !!present;
  ITEM_DETAIL_COLS = present ? ITEM_DETAIL_COLS_BASE + ",speed_kbps" : ITEM_DETAIL_COLS_BASE;
  SPEED_TIER_SQL = present ? SPEED_TIER_SQL_FULL : SPEED_TIER_SQL_NOCOL;
  RANK_ORDER_SQL = rankOrderSql(SPEED_TIER_SQL);
}
export async function ensureSpeedColumn(env) {
  if (speedColChecked || !env || !env.DB) return;
  speedColChecked = true;
  try { await env.DB.prepare("SELECT speed_kbps FROM items LIMIT 0").all(); setSpeedColumn(true); }
  catch (e) { if (/no such column/i.test(String(e && e.message || e))) setSpeedColumn(false); else speedColChecked = false; }
}
// 年份数值化：year 是文本（可能带后缀/为空），只认 19xx/20xx 开头，其余记 0 排最后。
// 表达式须与迁移 0014 的部分索引逐字一致，首页排序才走索引不扫全表（D1 省读）。
export const YEAR_SQL = "(CASE WHEN substr(trim(year),1,2) IN ('19','20') AND substr(trim(year),3,2) GLOB '[0-9][0-9]' THEN CAST(substr(trim(year),1,4) AS INTEGER) ELSE 0 END)";
// 年份筛选选项（壳认的 filters 格式：class[].filters + 顶层 filters[type_id]，选中后 type1 壳以 f={"year":"2025"} 回传）
export function yearFilter() {
  const maxY = currentYear();
  const value = [{ n: "全部", v: "" }];
  for (let y = maxY; y >= 2010; y--) value.push({ n: String(y), v: String(y) });
  return { key: "year", name: "年份", init: "", value };
}
export function classFilters(cls) {
  const out = {};
  for (const c of cls || []) if (!yearFromClassId(c.type_id)) out[String(c.type_id)] = [yearFilter()];
  return out;
}
// 年份也作为分类项输出（2026-12-22 Lin 截图：播放器不渲染 filters，分类行里没有年份）。
// type_id = 10000 + 年份（如 12026），与 10 大类数字 id（1~10）不冲突；壳点年份分类以 t=12026 回传。
export const YEAR_CLASS_BASE = 10000;
export function yearFromClassId(t) {
  const n = parseInt(t, 10);
  if (!/^\d+$/.test(String(t).trim()) || n < YEAR_CLASS_BASE + 1900 || n > YEAR_CLASS_BASE + 2099) return 0;
  return n - YEAR_CLASS_BASE;
}
// 年份参数三路：year=2025 直填 / f={"year":"2025"}（OK影视 type1 筛选回传）/ extend 同款 JSON
export function yearParam(sp) {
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
export function playRank(r) {
  if (!r) return 9;
  if (r.check_status === "dead") return 3;
  if ((r.has_play || r.play_url) && !hasUsableLine(r)) return 3;
  if (Number(r.check_fails) > 0) return 2;
  if (!(r.has_play || r.play_url)) return 1;
  return 0;
}
export function sortPlayableFirst(rows) {
  return rows.sort((a, b) => playRank(a) - playRank(b));
}
// 搜索同片多源只出一条（能播的已排前，保留第一条；年份不同不合并）
// 春晚别名：搜「春晚/2025春晚」要能出「2025年中央广播电视总台春节联欢晚会」
export function searchAliasTerms(wd) {
  const terms = [wd];
  if (wd && wd.includes("春晚") && !wd.includes("春节联欢晚会")) {
    terms.push(wd.replace(/春晚/g, "春节联欢晚会"));
    const m = wd.match(/^(19|20)(\d{2})年?春晚$/);
    if (m) terms.push("春节联欢晚会"); // 年份靠 year 列再过滤，见 buildWhere
  }
  return [...new Set(terms.filter(Boolean))];
}
export function isChunwanWd(wd) { return !!wd && (wd.includes("春晚") || wd.includes("春节联欢晚会")); }
// 搜索排序：同名正剧第一、能播的在前、未匹配网页卡和死线条目靠后（网页自动采集会带进一堆同词卡）
export function sortSearchVods(list, wd) {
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
export function dedupeSearchVods(list) {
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
export function mergeWebIntoRow(row, w) {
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
export function toWebVod(w, detail) {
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
