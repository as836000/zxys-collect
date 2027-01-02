import { categoryOf, sanitizeYear } from "./catalog/model.js";
import { MAX_UPSTREAM_BYTES, UPSTREAM_UA, sleep, str } from "./util.js";

// ---------- 采集 SSRF/allowlist 防护：只拉管理员在后台配置过的源，访客无任何输入口 ----------
// 规则：仅 http/https、无账号密码、主机名不得为环回/内网/链路本地/保留地址字面量、.local/localhost 拦截；
// 重定向手动跟随且每跳重验；响应体大小上限。DNS 名无法在本层解析核验（Worker 无预解析 API），
// 残余 DNS 重绑风险靠「仅管理员可配置」收口，README 写明。本地测试可用 ALLOW_LOCAL_UPSTREAM=1 放行环回（生产禁止设置）。
export function isLoopbackHost(host) {
  const h = String(host || "").toLowerCase();
  return h === "localhost" || h === "::1" || h === "[::1]" || /^127\./.test(h);
}
export function isPrivateIpLiteral(host) {
  const h = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "::1" || h === "::" || h.startsWith("fe80:") || /^f[cd][0-9a-f]{2}:/i.test(h) || h.startsWith("ff") || h.startsWith("2001:db8:")) return true;
  // IPv4-mapped IPv6 must not bypass the IPv4 private-range checks.
  const mapped = h.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i);
  if (mapped) return isPrivateIpLiteral(mapped[1]);
  const mappedHex = h.match(/^::ffff:([\da-f]{1,4}):([\da-f]{1,4})$/i);
  if (mappedHex) { const a=parseInt(mappedHex[1],16), b=parseInt(mappedHex[2],16); return isPrivateIpLiteral([a>>8,a&255,b>>8,b&255].join('.')); }
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const a = +m[1], b = +m[2];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 192 && b === 0) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}
export function validateUpstreamUrl(urlStr, env) {
  let u = null;
  try { u = new URL(String(urlStr || "")); } catch { return "地址不是合法 URL"; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return "只支持 http/https 地址";
  if (u.username || u.password) return "地址不能带账号密码";
  const host = u.hostname.toLowerCase();
  if (!host) return "地址缺少主机名";
  const allowLocal = env && env.ALLOW_LOCAL_UPSTREAM === "1";
  if (host === "localhost" || host.endsWith(".local")) {
    if (!(allowLocal && isLoopbackHost(host))) return "已拦截本地主机名（仅管理员配置的公网源可采集）";
    return null;
  }
  if (isPrivateIpLiteral(host)) {
    if (!(allowLocal && isLoopbackHost(host))) return "已拦截内网/环回/保留地址（SSRF 防护）";
  }
  return null;
}
// 手动跟随重定向（最多 3 跳），每跳都过 validateUpstreamUrl（2027-01 安全修：直播分片原来 redirect:'follow' 不复核中间跳）。
// 返回最终非 3xx 响应（body 不读，调用方照旧流式转发）；init.signal 由调用方控制超时。
export async function fetchFollowValidated(env, urlStr, init) {
  let current = String(urlStr);
  for (let hop = 0; hop <= 3; hop++) {
    const bad = validateUpstreamUrl(current, env);
    if (bad) throw new Error("SSRF 防护拦截：" + bad);
    const res = await fetch(current, { ...init, redirect: "manual" });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("Location");
      try { if (res.body) await res.body.cancel(); } catch {}
      if (!loc) throw new Error("redirect without location");
      current = new URL(loc, current).toString();
      continue;
    }
    return res;
  }
  throw new Error("too many redirects");
}
export async function fetchUpstreamJson(urlStr, env, opts) {
  const timeoutMs = (opts && opts.timeoutMs) || 12000;
  const attempts = (opts && opts.attempts) || 2;
  let lastErr = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    let current = String(urlStr);
    try {
      for (let hop = 0; hop <= 3; hop++) {
        const bad = validateUpstreamUrl(current, env);
        if (bad) throw new Error("SSRF 防护拦截：" + bad + "（" + current.slice(0, 120) + "）");
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
          const res = await fetch(current, { method: "GET", redirect: "manual", signal: ctrl.signal, headers: { "User-Agent": UPSTREAM_UA, "Accept": "application/json" } });
          if (res.status >= 300 && res.status < 400) {
            const loc = res.headers.get("Location");
            if (!loc) throw new Error("上游 HTTP " + res.status + "（无重定向目标）");
            current = new URL(loc, current).toString();
            continue;
          }
          if (!res.ok) throw new Error("上游 HTTP " + res.status);
          const clen = parseInt(res.headers.get("Content-Length") || "", 10);
          if (Number.isFinite(clen) && clen > MAX_UPSTREAM_BYTES) throw new Error("上游响应过大，已拦截（>" + MAX_UPSTREAM_BYTES + " 字节）");
          if (!res.body) return JSON.parse(await res.text());
          const reader = res.body.getReader(); const chunks = []; let total = 0;
          for (;;) {
            const part = await reader.read(); if (part.done) break;
            total += part.value.length;
            if (total > MAX_UPSTREAM_BYTES) { try { await reader.cancel(); } catch {} throw new Error("上游响应过大，已拦截（>" + MAX_UPSTREAM_BYTES + " 字节）"); }
            chunks.push(part.value);
          }
          const buf = new Uint8Array(total); let off = 0;
          for (const c of chunks) { buf.set(c, off); off += c.length; }
          return JSON.parse(new TextDecoder().decode(buf));
        } finally { clearTimeout(timer); }
      }
      throw new Error("重定向次数过多");
    } catch (e) { lastErr = e; if (attempt < attempts) await sleep(600); }
  }
  throw lastErr || new Error("上游请求失败");
}
// ---------- 采集同步：标准 MacCMS 默认适配 + 变体兼容 + 通用兜底；unsupported/live 不请求 ----------
export function pick(obj, keys) {
  for (const k of keys) if (obj[k] !== null && obj[k] !== undefined && obj[k] !== "") return obj[k];
  return "";
}
export function normalizeItem(raw) {
  if (!raw || typeof raw !== "object") return null;
  const sid = pick(raw, ["vod_id", "id", "vid"]);
  if (sid === "") return null;
  const typeName = str(pick(raw, ["type_name", "typeName", "category", "class_name"]));
  const typeIdRaw = pick(raw, ["type_id", "typeId", "tid", "class_id"]);
  const typeId = typeIdRaw === "" ? typeName : str(typeIdRaw);
  const pic = str(pick(raw, ["vod_pic", "vod_pic_thumb", "vod_pic_original", "vod_pic_slide", "pic", "poster", "cover", "image"]));
  const sourceTime = str(pick(raw, ["vod_time", "update_time", "time", "updated_at"]));
  return {
    source_vod_id: String(sid),
    title: str(pick(raw, ["vod_name", "name", "title"])),
    sub_title: str(pick(raw, ["vod_sub", "sub", "subtitle"])),
    type_id: typeId,
    type_name: typeName || typeId,
    category: categoryOf(typeName || typeId, str(pick(raw, ["vod_name", "name", "title"]))),
    year: sanitizeYear(pick(raw, ["vod_year", "year"]), sourceTime),
    area: str(pick(raw, ["vod_area", "area"])),
    lang: str(pick(raw, ["vod_lang", "lang", "language"])),
    pic,
    remarks: str(pick(raw, ["vod_remarks", "remarks", "note"])),
    content: str(pick(raw, ["vod_content", "content", "desc", "description"])).slice(0, 5000),
    actor: str(pick(raw, ["vod_actor", "actor"])),
    director: str(pick(raw, ["vod_director", "director"])),
    play_from: str(pick(raw, ["vod_play_from", "play_from"])),
    play_url: str(pick(raw, ["vod_play_url", "play_url"])),
    down_from: str(pick(raw, ["vod_down_from", "down_from"])),
    down_url: str(pick(raw, ["vod_down_url", "down_url"])),
    source_time: sourceTime,
    raw_json: JSON.stringify(raw).slice(0, 4000),
  };
}
export function extractList(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.list)) return data.list;
  if (data && Array.isArray(data.data)) return data.data;
  if (data && Array.isArray(data.items)) return data.items;
  return [];
}
export function extractPagecount(data) {
  if (!data || typeof data !== "object") return 0;
  const n = parseInt(data.pagecount ?? data.pageCount ?? data.pages ?? data.total_page ?? data.totalPages, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}
export function buildUpstreamUrl(source, page) {
  const u = new URL(source.api_url);
  if (source.kind === "generic") {
    u.searchParams.set("page", String(page));
    u.searchParams.set("pg", String(page));
  } else {
    if (!u.searchParams.get("ac")) u.searchParams.set("ac", "videolist");
    if (!u.searchParams.get("at")) u.searchParams.set("at", "json");
    u.searchParams.set("pg", String(page));
  }
  return u.toString();
}
// 按年份拉最新一页：认 year 参数的源（量子/电影天堂实测）直接 year=YYYY；
// 不认的源（如意实测 year 被忽略）由调用方探测后改 wd=YYYY 兜底，入库前再按年过滤。
export function buildUpstreamYearUrl(source, year, useWd) {
  const u = new URL(buildUpstreamUrl(source, 1));
  if (useWd) u.searchParams.set("wd", String(year));
  else u.searchParams.set("year", String(year));
  return u.toString();
}
export function extractTotal(data) {
  if (!data || typeof data !== "object") return 0;
  const n = parseInt(data.total ?? data.totalCount ?? data.recordcount, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}
