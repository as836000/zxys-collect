import { validateUpstreamUrl } from "../upstream.js";
import { ADULT_BLOCK_RE, MAX_UPSTREAM_BYTES, UPSTREAM_UA, html, str } from "../util.js";

// ---------- 2.0 网页资料采集：只解析公开可访问的 HTML 元数据，不解析/下载视频流 ----------
export function decodeHtml(s) {
  const cp = (n) => (Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '');
  return String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => cp(Number(n))).replace(/&#x([\da-f]+);/gi, (_, n) => cp(parseInt(n, 16)));
}
export function isAdultWebMeta(meta) {
  return ADULT_BLOCK_RE.test([meta && meta.title, meta && meta.description, meta && meta.site_name, meta && meta.media_type].join(' '));
}
export function validateSearchTemplate(template, baseUrl, env) {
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
export function stripTags(s) { return decodeHtml(String(s || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()); }
export function htmlMeta(html, key) {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const attrs = {};
    for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
    if ((attrs.property || attrs.name || '').toLowerCase() === key.toLowerCase() && attrs.content) return decodeHtml(attrs.content);
  }
  return '';
}
export function parseWebMetadata(html, pageUrl) {
  const out = { title: htmlMeta(html, 'og:title') || htmlMeta(html, 'twitter:title'), description: htmlMeta(html, 'og:description') || htmlMeta(html, 'description') || htmlMeta(html, 'twitter:description'), image_url: htmlMeta(html, 'og:image') || htmlMeta(html, 'twitter:image'), site_name: htmlMeta(html, 'og:site_name'), media_type: '', year: '', director: '', actors: '', duration: '', rating: '', raw: {} };
  const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i); if (!out.title && titleTag) out.title = stripTags(titleTag[1]);
  const blocks = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].slice(0, 8);
  for (const b of blocks) { try { const x = JSON.parse(b[1]); const arr = Array.isArray(x) ? x : (x['@graph'] || [x]); for (const v of arr) { if (!v || typeof v !== 'object') continue; out.raw = v; out.title = out.title || v.name || ''; out.description = out.description || v.description || ''; out.image_url = out.image_url || (typeof v.image === 'string' ? v.image : v.image && (v.image.url || v.image[0])); out.media_type = v['@type'] || ''; out.year = v.datePublished || v.dateCreated || ''; out.director = typeof v.director === 'string' ? v.director : v.director && v.director.name || ''; out.actors = Array.isArray(v.actor) ? v.actor.map(a => typeof a === 'string' ? a : a.name).join('、') : ''; out.duration = v.duration || ''; out.rating = v.aggregateRating && v.aggregateRating.ratingValue || ''; } } catch {} }
  if (out.image_url) { try { out.image_url = new URL(out.image_url, pageUrl).toString(); } catch { out.image_url = ''; } }
  out.title = stripTags(out.title).slice(0, 500); out.description = stripTags(out.description).slice(0, 5000);
  return out;
}
export async function fetchPublicHtml(url, env) {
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
