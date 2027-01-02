import { cleanPanTitle, extractYear, panTitleKey, sanitizeYear } from "../catalog/model.js";
import { findMatchedItem } from "../catalog/web-merge.js";
import { baiduAlive, panListFiles } from "../pan-client.js";
import { ADULT_BLOCK_RE, html, sleep, str } from "../util.js";
import { stripTags } from "./html.js";
import { saveWebItem } from "./tasks.js";

// ---------- 网页源播放线路（MacCMS 类站，如小宝：详情页 sid 分组/nid 集数，播放页 player_aaaa 藏 m3u8）----------
// 按需抓：详情时才抓，抓到存 web_items 缓存复用（有线 7 天、无线 1 天负缓存），同片不重复抓；失败不影响现有线路。
export function isMaccmsWebItem(w) {
  try { return /\/(?:vod\/detail\/id\/\d+|voddetail\/\d+\.html)/i.test(new URL(w.canonical_url).pathname); } catch { return false; }
}
// TG 公开频道网盘源（如 Aliyun_4K_Movies）：消息块解析，采资料+网盘分享链接。
// 老播放器云盘区只认 WebDAV/SMB/FTP，分享链接对不上；链接存详情线路（阿里云盘/夸克网盘/百度网盘）供复制去试。
export function isTelegramWebItem(w) {
  try { return new URL(w.canonical_url).hostname === 't.me'; } catch { return false; }
}
// 网盘线网页条目：TG 频道帖 / 云盘智搜（wpzsou）搜索条目，play_url 存阿里/夸克/百度分享线
export function isPanWebItem(w) {
  try { const h = new URL(w.canonical_url).hostname; return h === 't.me' || h === 'wpzsou.com'; } catch { return false; }
}
export function isWpzsouWebItem(w) {
  try { return new URL(w.canonical_url).hostname === 'wpzsou.com'; } catch { return false; }
}
export function parseTelegramMessages(html) {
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
export async function wpzsouFetchJson(url, opts) {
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
export async function wpzsouTransfer(item, keyword) {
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
export function isYoutubeWebItem(w) {
  try { return /(^|\.)youtube\.com$/i.test(new URL(w.canonical_url).hostname); } catch { return false; }
}
export async function collectWpzsouSearch(env, source, keyword, taskId) {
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
export async function collectTelegramSearch(env, source, html, keyword, taskId) {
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
