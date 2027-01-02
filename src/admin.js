import { adminAuth, getSubPlain, getSubRecord, hashAdminPassword, makeSessionCookie, setAdminPasswordHash, setSubHash, setSubPlain } from "./auth.js";
import { invalidateListCaches } from "./catalog/queries.js";
import { D1_GUARD_RATIO, d1Limits, flushD1Usage, getD1Usage, rawEnvOf, resetD1UsageCache, userD1Meter } from "./d1guard.js";
import { DEFAULT_LIVE_NAME, getLiveConfig, setLiveConfig } from "./live.js";
import { runPlayChecks } from "./playcheck.js";
import { listSyncableSources, syncAll, syncSource } from "./sync.js";
import { getMusicSources, normalizeMusicSources, setMusicSources } from "./tvbox-config.js";
import { fetchUpstreamJson, validateUpstreamUrl } from "./upstream.js";
import { ADULT_BLOCK_RE, clampInt, hmacHex, json, randomToken, readJsonBody, requireDb, sha256hex, str } from "./util.js";
import { validateSearchTemplate } from "./web/html.js";
import { queueWebTask } from "./web/tasks.js";

// ---------- 管理 API ----------
export function validSourceInput(body, partial, env) {
  const out = {};
  if (!partial || body.name !== undefined) {
    const name = str(body.name).trim();
    if (!name) return { error: "name（来源名称）必填" };
    out.name = name.slice(0, 200);
  }
  if (!partial || body.api_url !== undefined) {
    const apiUrl = str(body.api_url).trim();
    const bad = validateUpstreamUrl(apiUrl, env);
    if (bad) return { error: "api_url 不可用：" + bad };
    out.api_url = apiUrl.slice(0, 2000);
  }
  if (body.kind !== undefined) {
    const k = str(body.kind).trim().toLowerCase();
    if (!["maccms", "maccms-variant", "generic", "unsupported", "live"].includes(k)) return { error: "kind 只能是 maccms / maccms-variant / generic / unsupported / live" };
    out.kind = k;
  }
  if (body.enabled !== undefined) out.enabled = body.enabled ? 1 : 0;
  if (body.page_size !== undefined) out.page_size = clampInt(body.page_size, 20, 1, 200);
  // 权利确认：新增必填、改地址必填（勾选留痕到 rights_confirmed_at）
  const confirmed = body.rights_confirmed === true || body.rights_confirmed === 1 || body.rightsConfirmed === true;
  const needConfirm = !partial || body.api_url !== undefined;
  if (needConfirm && !confirmed) return { error: "请先确认：你有权使用该接口（勾选权利确认后才能保存）" };
  if (confirmed) out.rights_confirmed_at = new Date().toISOString();
  return { value: out };
}
export async function handleAdmin(env, req, url, ctx) {
  const auth = await adminAuth(env, req);
  if (!auth.ok) return json({ error: auth.msg }, auth.status);
  requireDb(env);
  const path = url.pathname;
  const method = req.method.toUpperCase();


  if (path === "/api/admin/d1-usage" && method === "GET") {
    // 先把本 isolate 攒的账落盘，再回当天累计（UTC 日）
    await flushD1Usage(env, userD1Meter, "user", false);
    resetD1UsageCache();
    const u = await getD1Usage(env);
    const lim = d1Limits(rawEnvOf(env));
    return json({ ...u, limits: lim, guard_ratio: D1_GUARD_RATIO, guard_active: u.reads >= lim.reads * D1_GUARD_RATIO || u.writes >= lim.writes * D1_GUARD_RATIO,
      note: "近似值：用户请求按 isolate 攒账、最多晚 10 分钟入账；以 Cloudflare 后台 D1 指标为准" });
  }
  if (path === "/api/admin/check-plays" && method === "POST") {
    const b = await readJsonBody(req);
    return json(await runPlayChecks(env, b.limit));
  }
  if (path === "/api/admin/web-sources" && method === "GET") {
    const r = await env.DB.prepare('SELECT * FROM web_sources ORDER BY id DESC').all(); return json({ sources: r.results || [] });
  }
  if (path === "/api/admin/web-sources" && method === "POST") {
    const b = await readJsonBody(req); const name = str(b.name).trim(); const base = str(b.base_url).trim();
    if (!name || !base) return json({ error: '来源名称和网站主页必填' }, 400);
    const bad = validateUpstreamUrl(base, env); if (bad) return json({ error: bad }, 400);
    if (!(b.rights_confirmed === true || b.rights_confirmed === 1)) return json({ error: '请确认你有权采集该网站公开资料' }, 400);
    let normalized; let siteKey = str(b.site_key || 'generic'); let tpl = str(b.search_url_template);
    try { const u = new URL(base);
      const tgM = u.hostname === 't.me' ? u.pathname.match(/^\/s\/([A-Za-z0-9_]+)/) : null;
      if (tgM) { normalized = 'https://t.me/s/' + tgM[1]; siteKey = 'telegram'; if (!tpl) tpl = normalized + '?q={keyword}'; }
      else if (u.hostname === 'wpzsou.com') { normalized = 'https://wpzsou.com'; siteKey = 'wpzsou'; if (!tpl) tpl = 'https://wpzsou.com/search?q={keyword}'; }
      else if (/(^|\.)youtube\.com$/i.test(u.hostname)) { return json({ error: 'YouTube 源已移除，不再添加' }, 400); }
      else if (/(^|\.)douyin\.com$/i.test(u.hostname)) { return json({ error: '抖音接不了：机房出口被风控、短视频成人过滤保证不了，进不了搜索线路' }, 400); }
      else if (/(^|\.)iqiyi\.com$/i.test(u.hostname)) { normalized = 'https://iqiyi.com'; siteKey = 'iqiyi'; if (!tpl) tpl = 'https://so.iqiyi.com/so/q_{keyword}'; }
      else if (/(^|\.)qq\.com$/i.test(u.hostname)) { normalized = 'https://qq.com'; siteKey = 'qq'; if (!tpl) tpl = 'https://v.qq.com/x/search/?q={keyword}'; }
      else if (/(^|\.)youku\.com$/i.test(u.hostname)) { normalized = 'https://youku.com'; siteKey = 'youku'; if (!tpl) tpl = 'https://search.youku.com/api/search?keyword={keyword}'; }
      else if (/(^|\.)mgtv\.com$/i.test(u.hostname)) { normalized = 'https://mgtv.com'; siteKey = 'mgtv'; if (!tpl) tpl = 'https://so.mgtv.com/so/k-{keyword}'; }
      else if (/(^|\.)bilibili\.com$/i.test(u.hostname)) { normalized = 'https://bilibili.com'; siteKey = 'bilibili'; if (!tpl) tpl = 'https://search.bilibili.com/all?keyword={keyword}'; }
      else if (/(^|\.)acfun\.cn$/i.test(u.hostname)) { normalized = 'https://acfun.cn'; siteKey = 'acfun'; if (!tpl) tpl = 'https://www.acfun.cn/search?keyword={keyword}'; }
      else normalized = u.origin;
    } catch { return json({ error: '网站主页 URL 无效' }, 400); }
    const badTpl = validateSearchTemplate(tpl, normalized, env); if (badTpl) return json({ error: badTpl }, 400);
    // 通用站先探 MacCMS provide 接口：认出来直接当播放源入库，搜索现搜+详情线路自动跟上
    // （2026-12-24 电影天堂 dyttzy.tv 被猜成 vodsearch 模板 404、加了没进线路的教训）
    // 只在模板是前端猜的 vodsearch 式（或没填）时才探：用户明确填了搜索模板就是要当网页源采，
    // 同站就算有 provide 接口也不能劫持（小宝式网页线路、假网页源 smoke 13 项连锁挂的根因，2026-12-29）
    const guessedTpl = !tpl || /\/vodsearch\/-+\.html\?wd=\{keyword\}$/.test(tpl);
    if (siteKey === 'generic' && guessedTpl) {
      try {
        const apiUrl = normalized + '/api.php/provide/vod/';
        const probe = await fetchUpstreamJson(apiUrl + '?ac=list&at=json', env, { timeoutMs: 8000, attempts: 1 });
        if (probe && Number(probe.code) === 1 && Array.isArray(probe.list) && probe.list.length
          && Array.isArray(probe.class) && probe.class.length
          && probe.list.some((x) => x && (x.vod_id !== undefined) && str(x.vod_name).trim())) {
          const exist = await env.DB.prepare('SELECT * FROM sources WHERE api_url=?').bind(apiUrl).first();
          if (exist) {
            if (!exist.enabled) await env.DB.prepare("UPDATE sources SET enabled=1,updated_at=datetime('now') WHERE id=?").bind(exist.id).run();
            return json({ source: { ...exist, enabled: 1 }, note: '认出来是 MacCMS 播放源，已启用，进搜索和线路了' }, 201);
          }
          const r = await env.DB.prepare('INSERT INTO sources (name,api_url,kind,enabled,page_size,rights_confirmed_at) VALUES (?,?,?,?,20,?)')
            .bind(name.slice(0, 160), apiUrl, 'maccms', b.enabled === false ? 0 : 1, new Date().toISOString()).run();
          return json({ source: await env.DB.prepare('SELECT * FROM sources WHERE id=?').bind(r.meta.last_row_id).first(), note: '认出来是 MacCMS 播放源，已加进搜索和线路' }, 201);
        }
      } catch {}
    }
    try { const r = await env.DB.prepare('INSERT INTO web_sources (name,site_key,base_url,search_url_template,enabled,interval_minutes,rights_confirmed_at) VALUES (?,?,?,?,?,?,datetime(\'now\'))').bind(name.slice(0,160), siteKey.slice(0,40), normalized, tpl.slice(0,2000), b.enabled === false ? 0 : 1, clampInt(b.interval_minutes,1440,60,10080)).run(); return json({ source: await env.DB.prepare('SELECT * FROM web_sources WHERE id=?').bind(r.meta.last_row_id).first() },201); } catch (e) { return json({ error: '来源保存失败（可能已存在）：' + e.message },400); }
  }
  const webSourceMatch = path.match(/^\/api\/admin\/web-sources\/(\d+)$/);
  if (webSourceMatch) {
    const sid = Number(webSourceMatch[1]);
    const existing = await env.DB.prepare('SELECT * FROM web_sources WHERE id=?').bind(sid).first();
    if (!existing) return json({ error: '网页采集源不存在' },404);
    if (method === 'PATCH' || method === 'PUT') {
      const b = await readJsonBody(req); const sets=[]; const vals=[];
      if (b.name !== undefined) { if (!str(b.name).trim()) return json({error:'来源名称不能为空'},400); sets.push('name=?'); vals.push(str(b.name).trim().slice(0,160)); }
      if (b.search_url_template !== undefined) { const badTpl = validateSearchTemplate(b.search_url_template, existing.base_url, env); if (badTpl) return json({error:badTpl},400); sets.push('search_url_template=?'); vals.push(str(b.search_url_template).slice(0,2000)); }
      if (b.enabled !== undefined) { sets.push('enabled=?'); vals.push(b.enabled ? 1 : 0); }
      if (b.interval_minutes !== undefined) { sets.push('interval_minutes=?'); vals.push(clampInt(b.interval_minutes,1440,60,10080)); }
      if (sets.length) { vals.push(sid); await env.DB.prepare('UPDATE web_sources SET '+sets.join(',')+",updated_at=datetime('now') WHERE id=?").bind(...vals).run(); }
      return json({source:await env.DB.prepare('SELECT * FROM web_sources WHERE id=?').bind(sid).first()});
    }
    if (method === 'DELETE') { await env.DB.batch([env.DB.prepare('DELETE FROM web_items WHERE source_id=?').bind(sid), env.DB.prepare('DELETE FROM collection_tasks WHERE source_id=?').bind(sid), env.DB.prepare('DELETE FROM web_sources WHERE id=?').bind(sid)]); return json({deleted:sid}); }
  }
  if (path === "/api/admin/web-import" && method === "POST") {
    const b = await readJsonBody(req); const sourceId = clampInt(b.source_id,0,1,2147483647); const urls = Array.isArray(b.urls) ? [...new Set(b.urls.map(x=>str(x).trim()).filter(Boolean))].slice(0,100) : [];
    if (!sourceId || !urls.length) return json({ error: '请提供 source_id 和 urls（最多 100 条）' },400);
    const source = await env.DB.prepare('SELECT * FROM web_sources WHERE id=? AND enabled=1').bind(sourceId).first(); if (!source) return json({ error: '采集源不存在或已停用' },404);
    for (const u of urls) { const bad=validateUpstreamUrl(u,env); if (bad) return json({error:'网址不安全：'+bad},400); }
    return json(await queueWebTask(env,ctx,sourceId,'import',{urls}),202);
  }
  if (path === "/api/admin/web-search" && method === "POST") {
    const b=await readJsonBody(req); const sourceId=clampInt(b.source_id,0,1,2147483647); const keyword=str(b.keyword).trim().slice(0,100); if(!sourceId||!keyword) return json({error:'请提供来源和搜索关键词'},400); if(ADULT_BLOCK_RE.test(keyword)) return json({error:'成人/伦理/三级/色情/情色关键词不采集'},400);
    const source=await env.DB.prepare('SELECT * FROM web_sources WHERE id=? AND enabled=1').bind(sourceId).first(); if(!source) return json({error:'采集源不存在或已停用'},404); if(!source.search_url_template) return json({error:'该来源尚未配置搜索 URL 模板'},400);
    return json(await queueWebTask(env,ctx,sourceId,'search',{keyword}),202);
  }
  if (path === "/api/admin/web-items" && method === "GET") {
    const q=str(url.searchParams.get('q')).trim().slice(0,100); const limit=clampInt(url.searchParams.get('limit'),20,1,50); const page=clampInt(url.searchParams.get('page'),1,1,10000); const off=(page-1)*limit; const noAdult="w.title NOT LIKE '%成人%' AND w.title NOT LIKE '%伦理%' AND w.title NOT LIKE '%三级%' AND w.title NOT LIKE '%色情%' AND w.title NOT LIKE '%情色%' AND w.description NOT LIKE '%成人%' AND w.description NOT LIKE '%伦理%' AND w.description NOT LIKE '%三级%' AND w.description NOT LIKE '%色情%' AND w.description NOT LIKE '%情色%'"; const cols='w.id,w.source_id,w.canonical_url,w.title,w.description,w.image_url,w.year,w.updated_at,s.name AS source_name'; const r=q ? await env.DB.prepare('SELECT '+cols+' FROM web_items w JOIN web_sources s ON s.id=w.source_id WHERE ('+noAdult+') AND (instr(lower(COALESCE(w.title,"")),lower(?))>0 OR instr(lower(COALESCE(w.description,"")),lower(?))>0) ORDER BY w.updated_at DESC,w.id DESC LIMIT ? OFFSET ?').bind(q,q,limit+1,off).all() : await env.DB.prepare('SELECT '+cols+' FROM web_items w JOIN web_sources s ON s.id=w.source_id WHERE '+noAdult+' ORDER BY w.updated_at DESC,w.id DESC LIMIT ? OFFSET ?').bind(limit+1,off).all(); const rows=r.results||[]; return json({items:rows.slice(0,limit),page,has_more:rows.length>limit});
  }
  if (path === "/api/admin/web-tasks" && method === "GET") {
    const q=str(url.searchParams.get('q')).trim().slice(0,100); const limit=clampInt(url.searchParams.get('limit'),20,1,50); const page=clampInt(url.searchParams.get('page'),1,1,10000); const off=(page-1)*limit; const base='SELECT t.id,t.source_id,t.task_type,t.payload,t.status,t.attempts,t.error,t.created_at,t.finished_at,COALESCE(s.name,\'未知站\') AS source_name FROM collection_tasks t LEFT JOIN web_sources s ON s.id=t.source_id'; const r=q ? await env.DB.prepare(base+' WHERE instr(lower(COALESCE(t.payload,"")),lower(?))>0 OR instr(lower(COALESCE(t.error,"")),lower(?))>0 OR instr(lower(COALESCE(s.name,"")),lower(?))>0 ORDER BY t.id DESC LIMIT ? OFFSET ?').bind(q,q,q,limit+1,off).all() : await env.DB.prepare(base+' ORDER BY t.id DESC LIMIT ? OFFSET ?').bind(limit+1,off).all(); const rows=r.results||[]; return json({tasks:rows.slice(0,limit),page,has_more:rows.length>limit});
  }
  if (path === "/api/admin/web-logs" && method === "GET") {
    const q=str(url.searchParams.get('q')).trim().slice(0,100); const limit=clampInt(url.searchParams.get('limit'),20,1,50); const page=clampInt(url.searchParams.get('page'),1,1,10000); const off=(page-1)*limit; const base='SELECT l.id,l.task_id,l.source_id,l.url,l.status,l.title,l.message,l.created_at,COALESCE(s.name,\'未知站\') AS source_name FROM collection_logs l LEFT JOIN web_sources s ON s.id=l.source_id'; const r=q ? await env.DB.prepare(base+' WHERE instr(lower(COALESCE(l.title,"")),lower(?))>0 OR instr(lower(COALESCE(l.message,"")),lower(?))>0 OR instr(lower(COALESCE(s.name,"")),lower(?))>0 ORDER BY l.id DESC LIMIT ? OFFSET ?').bind(q,q,q,limit+1,off).all() : await env.DB.prepare(base+' ORDER BY l.id DESC LIMIT ? OFFSET ?').bind(limit+1,off).all(); const rows=r.results||[]; return json({logs:rows.slice(0,limit),page,has_more:rows.length>limit});
  }
  if (path === "/api/admin/music-sources" && method === "GET") {
    return json({ sources: await getMusicSources(env) });
  }
  if (path === "/api/admin/music-sources" && (method === "PUT" || method === "POST")) {
    const b = await readJsonBody(req);
    const input = Array.isArray(b) ? b : (b.sources !== undefined ? b.sources : b.music);
    const v = normalizeMusicSources(input, env);
    if (v.error) return json({ error: v.error }, 400);
    await setMusicSources(env, v.sources);
    return json({ ok: true, sources: v.sources });
  }
  if (path === "/api/admin/live" && method === "GET") {
    const cfg = await getLiveConfig(env);
    return json({ upstream: cfg.upstream, name: cfg.name, note: "只输出凤凰+中央+广东地方频道（iptv-org/范明明米古已合并），成人硬排除；列表缓存6小时。" });
  }
  if (path === "/api/admin/live" && (method === "PUT" || method === "POST")) {
    const b = await readJsonBody(req);
    const upstream = str(b.upstream).trim();
    const name = str(b.name).trim().slice(0, 30) || DEFAULT_LIVE_NAME;
    if (!upstream) return json({ error: "直播列表地址必填" }, 400);
    const bad = validateUpstreamUrl(upstream, env); if (bad) return json({ error: bad }, 400);
    await setLiveConfig(env, upstream, name);
    return json({ ok: true, upstream, name });
  }

  if (path === "/api/admin/stats" && method === "GET") {
    const itemsRow = await env.DB.prepare("SELECT COUNT(*) AS c FROM items").first();
    const srcRow = await env.DB.prepare("SELECT COUNT(*) AS c, SUM(CASE WHEN enabled=1 THEN 1 ELSE 0 END) AS en FROM sources").first();
    const typeRow = await env.DB.prepare("SELECT COUNT(DISTINCT type_name) AS c FROM items WHERE type_name <> ''").first();
    const sub = await getSubRecord(env);
    const webRow = await env.DB.prepare("SELECT COUNT(*) AS c, SUM(CASE WHEN enabled=1 THEN 1 ELSE 0 END) AS en FROM web_sources").first().catch(() => null);
    return json({
      items: itemsRow ? itemsRow.c : 0,
      web_sources: webRow ? webRow.c : 0,
      enabled_web_sources: webRow && webRow.en ? webRow.en : 0,
      sources: srcRow ? srcRow.c : 0,
      enabled_sources: srcRow && srcRow.en ? srcRow.en : 0,
      types: typeRow ? typeRow.c : 0,
      subscription_configured: !!(sub && sub.value),
      subscription_created_at: sub ? sub.updated_at : null,
    });
  }

  if (path === "/api/admin/subscription" && method === "GET") {
    const rec = await getSubRecord(env);
    const plain = rec && rec.value ? await getSubPlain(env) : "";
    let panAdminUrl = "";
    if (env.PAN_BASE_URL && env.PAN_SIGN_KEY) {
      const exp = Math.floor(Date.now() / 1000) + 3600;
      const sig = (await hmacHex(env.PAN_SIGN_KEY, "panadmin." + exp)).slice(0, 32);
      panAdminUrl = env.PAN_BASE_URL + "/admin?t=" + exp + "." + sig;
    }
    return json({ configured: !!(rec && rec.value), created_at: rec ? rec.updated_at : null, import_url: plain ? url.origin + "/config.json?tk=" + plain : "", vod_url: plain ? url.origin + "/api.php/provide/vod/?tk=" + plain : "", vod_xml_url: plain ? url.origin + "/api.php/provide/vod/at/xml/?tk=" + plain : "", live_url: plain ? url.origin + "/live.txt?tk=" + plain : "", live_m3u_url: plain ? url.origin + "/live.m3u?tk=" + plain : "", pan_admin_url: panAdminUrl, note: plain ? "完整订阅链接在下面，可全选手动复制。" : "旧令牌明文未保存，无法回显；重新生成后链接会一直显示。" });
  }
  if (path === "/api/admin/subscription/rotate" && method === "POST") {
    const body = await readJsonBody(req);
    if (!(body.confirm === true || body.confirm === 1)) return json({ error: "重置需二次确认：请带 confirm=true（旧令牌约 1 分钟内失效，壳要改填新地址）" }, 400);
    const plain = randomToken();
    await setSubHash(env, await sha256hex(plain));
    await setSubPlain(env, plain);
    const origin = url.origin;
    const importUrl = origin + "/config.json?tk=" + plain;
    return json({ ok: true, token_once: plain, import_url: importUrl, vod_url: origin + "/api.php/provide/vod/?tk=" + plain, vod_xml_url: origin + "/api.php/provide/vod/at/xml/?tk=" + plain, live_url: origin + "/live.txt?tk=" + plain, live_m3u_url: origin + "/live.m3u?tk=" + plain, note: "新订阅链接已生成，后台会一直显示，可随时回来复制。" });
  }

  if (path === "/api/admin/password" && method === "POST") {
    const body = await readJsonBody(req);
    const pw = str(body.new_password || body.password || "").trim();
    const pw2 = str(body.confirm_password || body.confirm || "").trim();
    if (pw.length < 6) return json({ error: "新口令至少 6 位" }, 400);
    if (pw !== pw2) return json({ error: "两次输入的新口令不一致" }, 400);
    await setAdminPasswordHash(env, await hashAdminPassword(env, pw));
    // 改口令后旧会话全部失效（签名密钥含口令哈希）；给当前这个浏览器发一张新会话，本人不用重登
    return new Response(JSON.stringify({ ok: true, note: "口令已改好，下次登录用新口令；其它设备上的登录已失效，当前页面不受影响。" }), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8", "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store", "Set-Cookie": await makeSessionCookie(env) },
    });
  }

  if (path === "/api/admin/sources" && method === "GET") {
    const res = await env.DB.prepare("SELECT * FROM sources ORDER BY id").all();
    return json({ sources: res.results || [] });
  }
  if (path === "/api/admin/sources" && method === "POST") {
    const body = await readJsonBody(req);
    const v = validSourceInput(body, false, env);
    if (v.error) return json({ error: v.error }, 400);
    const val = v.value;
    const info = await env.DB.prepare(
      "INSERT INTO sources (name, api_url, kind, enabled, page_size, rights_confirmed_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(val.name, val.api_url, val.kind || "maccms", val.enabled === undefined ? 1 : val.enabled, val.page_size || 20, val.rights_confirmed_at || null).run();
    const row = await env.DB.prepare("SELECT * FROM sources WHERE id=?").bind(info.meta.last_row_id).first();
    return json({ source: row }, 201);
  }

  const m = path.match(/^\/api\/admin\/sources\/(\d+)(\/sync)?$/);
  if (m) {
    const id = parseInt(m[1], 10);
    const existing = await env.DB.prepare("SELECT * FROM sources WHERE id=?").bind(id).first();
    if (!existing) return json({ error: "来源不存在" }, 404);
    if (m[2] === "/sync" && method === "POST") {
      const body = await readJsonBody(req).catch(() => ({}));
      const pages = clampInt(url.searchParams.get("pages") || body.pages, 2, 1, 20);
      const wait = url.searchParams.get("wait") === "1" || body.wait === true || body.wait === 1;
      const syncOpts = (url.searchParams.get("fresh") === "1" || body.fresh === true || body.fresh === 1) ? { freshYears: true } : undefined;
      if (wait) return json({ queued: false, result: await syncSource(env, existing, pages, syncOpts) });
      if (ctx && ctx.waitUntil) ctx.waitUntil(syncSource(env, existing, pages, syncOpts));
      return json({ queued: true, source_id: id, pages });
    }
    if (method === "GET") return json({ source: existing });
    if (method === "PUT" || method === "PATCH") {
      const body = await readJsonBody(req);
      const v = validSourceInput(body, true, env);
      if (v.error) return json({ error: v.error }, 400);
      const sets = [], binds = [];
      for (const k of ["name", "api_url", "kind", "enabled", "page_size", "rights_confirmed_at"]) {
        if (v.value[k] !== undefined) { sets.push(k + "=?"); binds.push(v.value[k]); }
      }
      if (sets.length) {
        binds.push(id);
        await env.DB.prepare("UPDATE sources SET " + sets.join(", ") + ", updated_at=datetime('now') WHERE id=?").bind(...binds).run();
      }
      const row = await env.DB.prepare("SELECT * FROM sources WHERE id=?").bind(id).first();
      return json({ source: row });
    }
    if (method === "DELETE") {
      await env.DB.batch([
        env.DB.prepare("DELETE FROM items WHERE source_id=?").bind(id),
        env.DB.prepare("DELETE FROM sources WHERE id=?").bind(id),
      ]);
      invalidateListCaches(true);
      return json({ deleted: id });
    }
    return json({ error: "不支持的方法" }, 405);
  }

  if (path === "/api/admin/sync-all" && method === "POST") {
    const body = await readJsonBody(req).catch(() => ({}));
    const pages = clampInt(url.searchParams.get("pages") || body.pages, 2, 1, 20);
    const wait = url.searchParams.get("wait") === "1" || body.wait === true || body.wait === 1;
    if (wait) return json({ queued: false, results: await syncAll(env, pages) });
    if (ctx && ctx.waitUntil) ctx.waitUntil(syncAll(env, pages));
    const rows = await listSyncableSources(env);
    return json({ queued: true, sources: rows.length, pages });
  }

  if (path === "/api/admin/sync-logs" && method === "GET") {
    const limit = clampInt(url.searchParams.get("limit"), 20, 1, 50);
    const page = clampInt(url.searchParams.get("page"), 1, 1, 10000);
    const sid = clampInt(url.searchParams.get("source_id"), 0, 0, 2147483647);
    const base = "SELECT l.*,COALESCE(s.name,'未知源') AS source_name FROM sync_logs l LEFT JOIN sources s ON s.id=l.source_id";
    let res;
    if (sid > 0) res = await env.DB.prepare(base + " WHERE l.source_id=? ORDER BY l.id DESC LIMIT ? OFFSET ?").bind(sid, limit + 1, (page - 1) * limit).all();
    else res = await env.DB.prepare(base + " ORDER BY l.id DESC LIMIT ? OFFSET ?").bind(limit + 1, (page - 1) * limit).all();
    const rows = res.results || [];
    return json({ logs: rows.slice(0, limit), page, has_more: rows.length > limit });
  }
  return json({ error: "未知管理接口" }, 404);
}
// ---------- CSV 导入（中文表头，括号尾缀清洗，跳过回显，按地址去重，导入即留痕权利确认时间）----------
export function cleanCsvAddress(cell) {
  const m = String(cell || "").match(/https?:\/\/[^\s"',，；]+/i);
  if (!m) return "";
  let u = m[0];
  const cut = u.search(/[（(]/);
  if (cut > 0) u = u.slice(0, cut);
  u = u.replace(/[)\]}>，。；;、）】》"]+$/, "");
  return u;
}
export function classifyApiUrl(urlStr) {
  let u = null;
  try { u = new URL(urlStr); } catch { return "generic"; }
  const p = u.pathname.toLowerCase();
  if (p.includes("/api.php/provide/vod")) return "maccms";
  if (p.includes("xinlangapi.php/provide/vod") || p.includes("api_mac10.php")) return "maccms-variant";
  if (p.includes("/api/json")) return "unsupported";
  return "generic";
}
export function parseCsvText(text) {
  const rows = [];
  let row = [], field = "", inQ = false;
  const s = String(text || "").replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQ) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else inQ = false;
      } else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field); field = ""; rows.push(row); row = [];
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ""));
}
export async function handleCsvImport(env, req) {
  const auth = await adminAuth(env, req);
  if (!auth.ok) return json({ error: auth.msg }, auth.status);
  requireDb(env);
  const text = await req.text();
  let csvText = text;
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) {
    try { const obj = JSON.parse(trimmed); if (obj && typeof obj.csv === "string") csvText = obj.csv; } catch {}
  }
  const rows = parseCsvText(csvText);
  if (!rows.length) return json({ error: "CSV 为空" }, 400);
  const header = rows[0].map((h) => String(h).trim());
  const idx = {};
  header.forEach((h, i) => { idx[h] = i; });
  const addrIdx = idx["地址"] !== undefined ? idx["地址"] : -1;
  if (addrIdx < 0) return json({ error: "缺少「地址」列，表头应为：序号,资源名称,类型,地址,状态" }, 400);
  const nameIdx = idx["资源名称"] !== undefined ? idx["资源名称"] : (idx["名称"] !== undefined ? idx["名称"] : -1);
  const seqIdx = idx["序号"] !== undefined ? idx["序号"] : -1;
  const statusIdx = idx["状态"] !== undefined ? idx["状态"] : -1;
  const existing = await env.DB.prepare("SELECT api_url FROM sources").all();
  const existingUrls = new Set((existing.results || []).map((r) => r.api_url));
  const seen = new Set(), skipped = [], toInsert = [], byKind = {};
  let duplicates = 0;
  const nowIso = new Date().toISOString();
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    const seq = seqIdx >= 0 ? str(cells[seqIdx]).trim() : String(r);
    const name = (nameIdx >= 0 ? str(cells[nameIdx]).trim() : "") || ("来源" + seq);
    const cleaned = cleanCsvAddress(addrIdx >= 0 ? str(cells[addrIdx]) : "");
    if (!cleaned) { skipped.push({ seq, name, reason: "无可用 http(s) 地址（占位/缺失），已跳过，未编造补全" }); continue; }
    const bad = validateUpstreamUrl(cleaned, env);
    if (bad) { skipped.push({ seq, name, reason: "地址被拦截：" + bad }); continue; }
    if (seen.has(cleaned) || existingUrls.has(cleaned)) { duplicates++; continue; }
    seen.add(cleaned);
    const kind = classifyApiUrl(cleaned);
    byKind[kind] = (byKind[kind] || 0) + 1;
    const statusCell = statusIdx >= 0 ? str(cells[statusIdx]).trim() : "";
    const enabled = statusCell === "" ? 1 : (statusCell.includes("开") ? 1 : 0);
    toInsert.push({ name: name.slice(0, 200), api_url: cleaned.slice(0, 2000), kind, enabled, rights: nowIso });
  }
  for (let i = 0; i < toInsert.length; i += 40) {
    const chunk = toInsert.slice(i, i + 40);
    await env.DB.batch(chunk.map((s) =>
      env.DB.prepare("INSERT INTO sources (name, api_url, kind, enabled, page_size, rights_confirmed_at) VALUES (?, ?, ?, ?, 20, ?)").bind(s.name, s.api_url, s.kind, s.enabled, s.rights)
    ));
  }
  return json({ total_rows: rows.length - 1, imported: toInsert.length, duplicates, skipped_count: skipped.length, skipped, by_kind: byKind, rights_confirmed_at: nowIso, note: "本次导入即视为管理员确认对这些接口有权使用，确认时间已留痕；无权或违规源请停用下架。" });
}
