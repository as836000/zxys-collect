import { CHAOJU_CLASSICS, coreTitle, isChunwanWd, sanitizeYear, titlesMatch } from "../catalog/model.js";
import { invalidateListCaches } from "../catalog/queries.js";
import { findMatchedItem } from "../catalog/web-merge.js";
import { d1BudgetExceeded, runD1Job } from "../d1guard.js";
import { searchUpstream } from "../sync.js";
import { ADULT_BLOCK_RE, sleep, str } from "../util.js";
import { decodeHtml, fetchPublicHtml, isAdultWebMeta, parseWebMetadata } from "./html.js";
import { collectTelegramSearch, collectWpzsouSearch } from "./pan-search.js";
import { PLATFORM_DEFS, collectPlatformSearch } from "./platforms.js";

export async function saveWebItem(env, sourceId, url, meta) {
  await env.DB.prepare(`INSERT INTO web_items (source_id,canonical_url,title,description,image_url,site_name,media_type,year,director,actors,duration,rating,raw_json,collected_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,datetime('now'),datetime('now')) ON CONFLICT(source_id,canonical_url) DO UPDATE SET title=excluded.title,description=excluded.description,image_url=excluded.image_url,site_name=excluded.site_name,media_type=excluded.media_type,year=excluded.year,director=excluded.director,actors=excluded.actors,duration=excluded.duration,rating=excluded.rating,raw_json=excluded.raw_json,matched_source_id=NULL,matched_vod_id='',matched_at=NULL,collected_at=datetime('now'),updated_at=datetime('now') WHERE web_items.title IS NOT excluded.title OR web_items.description IS NOT excluded.description OR web_items.image_url IS NOT excluded.image_url OR web_items.year IS NOT excluded.year OR web_items.director IS NOT excluded.director OR web_items.actors IS NOT excluded.actors OR web_items.rating IS NOT excluded.rating`)
    .bind(sourceId, url, meta.title, meta.description, meta.image_url, meta.site_name, meta.media_type, sanitizeYear(meta.year), meta.director, meta.actors, String(meta.duration || '').slice(0, 80), String(meta.rating || '').slice(0, 40), JSON.stringify(meta.raw || {}).slice(0, 12000)).run();
}
export async function collectOneWebUrl(env, source, url, taskId, keyword) {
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
export function zhReason(msg) {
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
export async function runWebTask(env, taskId) {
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
export async function queueWebTask(env, ctx, sourceId, type, payload) {
  const r = await env.DB.prepare("INSERT INTO collection_tasks (source_id,task_type,payload) VALUES (?,?,?)").bind(sourceId, type, JSON.stringify(payload)).run();
  const id = r.meta.last_row_id; if (ctx && ctx.waitUntil) ctx.waitUntil(runWebTask(env, id));
  return { task_id: id, status: 'queued' };
}
// 播放器搜索自动采网页资料（2026-12-18 Lin 追加）：带 wd 搜索时后台异步对已启用网页源
// 按关键词各采一遍，不拖慢搜索返回；同词同源 24 小时内只采一次（查任务表去重，守 D1/CF 额度）；
// 成人词不采。采到的资料下次搜索/详情自动合并大海报（runWebTask 成功后清列表缓存）。
export const autoCollectCache = new Map();
export async function autoCollectWebOnSearch(env, ctx, keyword, opts) {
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
export const missBackfillCache = new Map();
export let missBudget = { hour: 0, hourCount: 0, day: 0, dayCount: 0 }; // 全局限量：每小时4词、每天20词（单isolate近似，任务表6h去重兜底）
export function maybeBackfillMiss(env, ctx, wd, page, q) {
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
export async function growChaojuBatch(env) {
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
export async function runWebMaintenance(env) {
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
