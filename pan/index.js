// zxys-pan —— 自建网盘解析（阿里/夸克）：扫码绑定自己凭证，签名端点出流给播放器。
// 凭证只存本 Worker 的 KV，不回浏览器；播放端点 HMAC 签名防滥用。
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const ALI_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36';
const QUARK_DL_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) quark-cloud-drive/3.20.0 Chrome/112.0.5615.165 Electron/24.1.3.8 Safari/537.36 Channel/pckk_other_ch';
const VIDEO_RE = /\.(mkv|mp4|avi|mov|wmv|flv|ts|m4v|webm|rmvb|iso)$/i;

function json(o, s = 200) {
  return new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}
async function hmacHex(key, msg) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(key)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(String(msg)));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function timingSafeEqual(a, b) {
  a = String(a || ''); b = String(b || '');
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function b64urlDecode(s) {
  const b64 = String(s).replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (String(s).length % 4)) % 4);
  const bin = atob(b64); const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
async function fetchT(url, opts = {}, ms = 25000) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try { return await fetch(url, { ...opts, signal: c.signal }); } finally { clearTimeout(t); }
}
async function reqJson(url, opts = {}, ms) {
  const r = await fetchT(url, opts, ms);
  const text = await r.text().catch(() => '');
  let data = null; try { data = JSON.parse(text); } catch {}
  // 收集 Set-Cookie 供夸克轮换
  let setCookies = [];
  try { setCookies = r.headers.getSetCookie ? r.headers.getSetCookie() : []; } catch {}
  if (!setCookies.length && r.headers.get('set-cookie')) setCookies = [r.headers.get('set-cookie')];
  return { status: r.status, data, text, setCookies };
}
function parseCookiesFrom(list) {
  const out = {};
  for (const line of list || []) {
    const seg = String(line).split(';')[0]; const i = seg.indexOf('=');
    if (i > 0) out[seg.slice(0, i).trim()] = seg.slice(i + 1).trim();
  }
  return out;
}
const cookieStr = o => Object.entries(o).map(([k, v]) => `${k}=${v}`).join('; ');
function mergeCookie(a, bObj) {
  const m = {};
  for (const part of String(a || '').split('; ')) { const i = part.indexOf('='); if (i > 0) m[part.slice(0, i)] = part.slice(i + 1); }
  Object.assign(m, bObj || {});
  return cookieStr(m);
}

// ---------- 凭证（KV） ----------
const credCache = new Map();
async function getCred(env, drive) {
  const hit = credCache.get(drive);
  if (hit && Date.now() - hit.at < 60000) return hit.v;
  let v = null;
  try { v = JSON.parse((await env.PAN_KV.get('cred:' + drive)) || 'null'); } catch {}
  credCache.set(drive, { at: Date.now(), v });
  return v;
}
async function setCred(env, drive, v) {
  await env.PAN_KV.put('cred:' + drive, JSON.stringify(v));
  credCache.set(drive, { at: Date.now(), v });
}

// ---------- 阿里 ----------
async function aliAuth(env, fast) {
  const cred = await getCred(env, 'ali');
  if (!cred || (!cred.auth && !cred.refresh)) throw new Error('阿里还没扫码绑定：去采集站后台点「网盘解析」扫码');
  if (cred.auth && cred.exp && Date.now() < cred.exp - 120000) return cred.auth;
  if (cred.refresh) {
    // 扫码拿到的是网页版 refresh_token，刷新走 auth 端点（开放平台 oauth 不认，会回 invalid）
    const tj = await reqJson('https://auth.aliyundrive.com/v2/account/token', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Referer: 'https://www.aliyundrive.com/' },
      body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: cred.refresh }),
    }, fast ? 5000 : undefined);
    if (tj.data && tj.data.access_token) {
      const nv = { auth: tj.data.access_token, refresh: tj.data.refresh_token || cred.refresh, exp: Date.now() + (Number(tj.data.expires_in) || 7200) * 1000 };
      if (nv.refresh !== cred.refresh || nv.auth !== cred.auth) await setCred(env, 'ali', nv).catch(() => {});
      return nv.auth;
    }
  }
  return cred.auth;
}
function aliHeaders(auth, token) {
  const h = { 'Content-Type': 'application/json', Referer: 'https://www.aliyundrive.com/', Origin: 'https://www.aliyundrive.com' };
  if (token) h['x-share-token'] = token;
  if (auth) h.Authorization = auth.startsWith('Bearer') ? auth : 'Bearer ' + auth;
  return h;
}
async function aliShare(shareUrl) {
  const m = shareUrl.match(/(?:aliyundrive|alipan)\.com\/s\/([A-Za-z0-9]+)/);
  if (!m) throw new Error('没认出阿里分享链接');
  const pwd = (shareUrl.match(/[?&]pwd=([A-Za-z0-9]+)/) || [])[1] || '';
  return { shareId: m[1], pwd };
}
async function aliList(env, shareUrl, fast) {
  const { shareId, pwd } = await aliShare(shareUrl);
  let auth = '';
  try { auth = await aliAuth(env, fast); } catch { /* 列目录可匿名 */ }
  const t = await reqJson('https://api.aliyundrive.com/v2/share_link/get_share_token', {
    method: 'POST', headers: aliHeaders(auth), body: JSON.stringify({ share_id: shareId, share_pwd: pwd }),
  }, fast ? 5000 : undefined);
  if (!t.data || !t.data.share_token) throw new Error('阿里获取分享令牌失败（提取码不对或分享已取消）');
  const token = t.data.share_token;
  const files = [];
  async function walk(parent, depth) {
    if (depth > 3 || files.length >= 200) return;
    const r = await reqJson('https://api.aliyundrive.com/adrive/v2/file/list_by_share', {
      method: 'POST', headers: aliHeaders(auth, token),
      body: JSON.stringify({ share_id: shareId, parent_file_id: parent, limit: 100, order_by: 'name', order_direction: 'ASC' }),
    }, fast ? 5000 : undefined);
    for (const f of (r.data && r.data.items) || []) {
      if (f.type === 'folder') await walk(f.file_id, depth + 1);
      else if (VIDEO_RE.test(f.name || '')) files.push({ name: f.name, size: f.size || 0, f: f.file_id, ft: '' });
    }
  }
  await walk('root', 0);
  files.sort((a, b) => a.name.localeCompare(b.name, 'zh', { numeric: true }));
  return { files, ctx: { shareId, token } };
}
async function aliDirect(env, shareUrl, fileId) {
  try { await maybeCleanup(env, await quarkCookie(env)); } catch {}
  const auth = await aliAuth(env);
  const { files, ctx } = await aliList(env, shareUrl);
  const file = fileId ? files.find(x => x.f === fileId) : files[0];
  if (!file) throw new Error('阿里分享里没找到这个文件');
  const hdrs = { Referer: 'https://www.aliyundrive.com/', 'User-Agent': UA };
  // 转码预览兜底（原画直链被阿里限制时）：分享预览 m3u8
  async function preview(own) {
    async function ask(tid, cat) {
      const category = cat || 'live_transcoding';
      if (own) return reqJson('https://api.aliyundrive.com/v2/file/get_video_preview_play_info', {
        method: 'POST', headers: aliHeaders(auth),
        body: JSON.stringify({ drive_id: own.driveId, file_id: own.fileId, template_id: tid, category, url_expire_sec: 14400 }),
      });
      return reqJson('https://api.aliyundrive.com/v2/file/get_share_link_video_preview_play_info', {
        method: 'POST', headers: { ...aliHeaders(auth, ctx.token), 'X-Canary': 'client=web,app=share,version=v2.3.1' },
        body: JSON.stringify({ file_id: file.f, share_id: ctx.shareId, template_id: tid, category, url_expire_sec: 14400 }),
      });
    }
    const rank = t => /FHD|1080/i.test(t) ? 5 : /QHD|2K|1440/i.test(t) ? 4 : /HD|720/i.test(t) ? 3 : /SD|480/i.test(t) ? 2 : 1;
    const tasksOf = pv => { const v = (pv.data && pv.data.video_preview_play_info) || {}; return v.live_transcoding_task_list || v.quick_video_task_list || []; };
    let tasks = tasksOf(await ask(''));
    // 直接请求最高档：列表里最高档没 url（旧逻辑只在全没 url 时才请求，会停在 HD 720），
    // 或列表根本没列 FHD，都显式 ask('FHD')；非会员给不了就逐档退。
    const want = [...new Set(['FHD', ...tasks.map(t => t.template_id)].filter(Boolean))]
      .sort((a, b) => rank(b) - rank(a));
    const dbg = [];
    // 实测（2026-12-20《心诉》）：SD/HD 给 url，FHD/QHD finished 却不给 url——非会员最高 HD(720)，
    // quick_video 类别为空。仍逐档请求最高档，他开会员后自动拿到 FHD。
    for (const tid of want) {
      const have = tasks.find(t => t.template_id === tid && t.url);
      if (have) return { url: have.url, headers: hdrs, name: file.name, m3u8: true, dbg: dbg.join(';') };
      // 最高档可能刚触发转码、url 还没出，等几秒重试
      for (let i = 0; i < (tid === want[0] ? 4 : 1); i++) {
        const pv = await ask(tid);
        const got = tasksOf(pv);
        if (got.length) tasks = got;
        dbg.push(tid + ':' + (pv.status || '') + ':' + tasks.map(t => t.template_id + '=' + (t.url ? 'url' : (t.status || 'nourl'))).join(','));
        const hit = tasks.find(t => t.template_id === tid && t.url)
          || [...tasks].filter(t => t.url && rank(t.template_id) >= rank(tid)).sort((a, b) => rank(b.template_id) - rank(a.template_id))[0];
        if (hit) return { url: hit.url, headers: hdrs, name: file.name, m3u8: true, dbg: dbg.join(';') };
        if (!tasks.some(t => t.template_id === tid && t.status !== 'finished')) break;
        await new Promise(r => setTimeout(r, 3000));
      }
    }
    const best = [...tasks].filter(t => t.url).sort((a, b) => rank(b.template_id) - rank(a.template_id))[0];
    if (best) return { url: best.url, headers: hdrs, name: file.name, m3u8: true, dbg: dbg.join(';') };
    return null;
  }
  // 先直接取分享直链（令牌刷新修好后应可用）
  const r = await reqJson('https://api.aliyundrive.com/v2/file/get_share_link_download_url', {
    method: 'POST', headers: aliHeaders(auth, ctx.token),
    body: JSON.stringify({ share_id: ctx.shareId, file_id: file.f, expire_sec: 14400 }),
  });
  if (r.data && r.data.download_url) return { url: r.data.download_url, headers: hdrs, name: file.name };
  // 兜底：转存到自己盘 -> 网页版取直链 -> 删转存副本
  const ui = await reqJson('https://user.aliyundrive.com/v2/user/get', { method: 'POST', headers: aliHeaders(auth), body: '{}' });
  const driveId = ui.data && (ui.data.default_drive_id || ui.data.resource_drive_id);
  if (!driveId) throw new Error('阿里取直链失败：' + ((r.data && (r.data.code || r.data.message)) || r.status) + '；取 drive_id 也失败');
  const cp = await reqJson('https://api.aliyundrive.com/adrive/v2/batch', {
    method: 'POST', headers: aliHeaders(auth, ctx.token),
    body: JSON.stringify({ requests: [{ body: { file_id: file.f, share_id: ctx.shareId, auto_rename: true, to_parent_file_id: 'root', to_drive_id: driveId }, headers: { 'Content-Type': 'application/json' }, id: '0', method: 'POST', url: '/file/copy' }], resource: 'file' }),
  });
  const resp0 = cp.data && cp.data.responses && cp.data.responses[0];
  const newId = resp0 && resp0.body && resp0.body.file_id;
  if (!newId) throw new Error('阿里转存失败：' + ((resp0 && resp0.body && (resp0.body.code || resp0.body.message)) || cp.status));
  const dl = await reqJson('https://api.aliyundrive.com/v2/file/get_download_url', {
    method: 'POST', headers: aliHeaders(auth),
    body: JSON.stringify({ drive_id: driveId, file_id: newId, expire_sec: 14400 }),
  });
  const durl = dl.data && (dl.data.download_url || dl.data.url);
  const delCopy = async () => {
    await reqJson('https://api.aliyundrive.com/adrive/v2/batch', {
      method: 'POST', headers: aliHeaders(auth),
      body: JSON.stringify({ requests: [{ body: { drive_id: driveId, file_id: newId }, headers: { 'Content-Type': 'application/json' }, id: '0', method: 'POST', url: '/file/delete' }], resource: 'file' }),
    }).catch(() => {});
    // 若上面只是进回收站（占空间），再彻底删；已彻底删会报错，忽略
    await reqJson('https://api.aliyundrive.com/v2/file/delete', {
      method: 'POST', headers: aliHeaders(auth), body: JSON.stringify({ drive_id: driveId, file_id: newId }),
    }).catch(() => {});
  };
  if (!durl) { const p = await preview() || await preview({ driveId, fileId: newId }); delCopy(); if (p) return p; throw new Error('阿里取直链失败：原画链接为空，转码预览也无'); }
  delCopy(); return { url: durl, headers: hdrs, name: file.name };
}

// ---------- 夸克 ----------
const qNow = () => `pr=ucpro&fr=pc&uc_param_str=&__dt=${600 + Math.floor(Math.random() * 9000)}&__t=${Date.now()}`;
const QBASE = 'https://drive-pc.quark.cn/1/clouddrive';
async function quarkCookie(env) {
  const cred = await getCred(env, 'quark');
  if (!cred || !cred.cookie) throw new Error('夸克还没扫码绑定：去采集站后台点「网盘解析」扫码');
  return cred.cookie;
}
async function quarkSaveCookie(env, cookie) {
  const cred = await getCred(env, 'quark');
  if (cred && cred.cookie !== cookie) await setCred(env, 'quark', { cookie }).catch(() => {});
}
function quarkShare(shareUrl) {
  const m = shareUrl.match(/pan\.quark\.cn\/s\/([A-Za-z0-9]+)/);
  if (!m) throw new Error('没认出夸克分享链接');
  return { pwdId: m[1], pwd: (shareUrl.match(/[?&]pwd=([A-Za-z0-9]+)/) || [])[1] || '' };
}
async function quarkList(env, shareUrl, forceCookie, fast) {
  const { pwdId, pwd } = quarkShare(shareUrl);
  // 夸克分享令牌/列表匿名就能拿（2026-12-20 实测）；带上可能已失效的 Cookie 反而整批失败，
  // 所以匿名优先，匿名拿不到再带绑定 Cookie 重试。分享被取消要明说，别误导重新扫码。
  let cookie = '';
  let t = null, stoken = '';
  for (const useCookie of (forceCookie ? [true] : [false, true])) {
    if (useCookie) { try { cookie = await quarkCookie(env); } catch { break; } }
    t = await reqJson(`${QBASE}/share/sharepage/token?${qNow()}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Referer: 'https://drive-pc.quark.cn/', ...(cookie ? { Cookie: cookie } : {}), 'User-Agent': UA },
      body: JSON.stringify({ pwd_id: pwdId, passcode: pwd }),
    }, fast ? 5000 : undefined);
    if (cookie) cookie = mergeCookie(cookie, parseCookiesFrom(t.setCookies));
    stoken = t.data && t.data.data && t.data.data.stoken;
    if (stoken) break;
    const msg = (t.data && t.data.message) || '';
    if (/取消|不存在|过期|失效/.test(msg)) throw new Error('夸克分享已失效：' + msg + '（等采集到新分享再试）');
  }
  if (!stoken) throw new Error('夸克获取分享令牌失败：' + ((t && t.data && (t.data.message || t.data.status)) || (t && t.status)) + '（凭证可能过期，重新扫码）');
  const files = [];
  async function walk(pdir, depth) {
    if (depth > 3 || files.length >= 200) return;
    const u = `${QBASE}/share/sharepage/detail?${qNow()}&pwd_id=${pwdId}&stoken=${encodeURIComponent(stoken)}&pdir_fid=${pdir}&force=0&_page=1&_size=100&_sort=file_type:asc,file_name:asc`;
    const r = await reqJson(u, { headers: { Referer: 'https://drive-pc.quark.cn/', ...(cookie ? { Cookie: cookie } : {}), 'User-Agent': UA } }, fast ? 5000 : undefined);
    if (cookie) cookie = mergeCookie(cookie, parseCookiesFrom(r.setCookies));
    for (const f of ((r.data && r.data.data && r.data.data.list) || [])) {
      if (f.dir) await walk(f.fid, depth + 1);
      else if (VIDEO_RE.test(f.file_name || '')) files.push({ name: f.file_name, size: f.size || 0, f: f.fid, ft: f.share_fid_token || '', pdir: f.pdir_fid || pdir });
    }
  }
  await walk('0', 0);
  files.sort((a, b) => a.name.localeCompare(b.name, 'zh', { numeric: true }));
  if (cookie) await quarkSaveCookie(env, cookie);
  return { files, ctx: { pwdId, stoken, cookie } };
}
async function quarkDl(cookie, body) {
  const r = await reqJson(`${QBASE}/file/download?${qNow()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Referer: 'https://drive-pc.quark.cn/', 'User-Agent': QUARK_DL_UA, ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });
  const url = r.data && r.data.data && r.data.data[0] && r.data.data[0].download_url;
  const newCookie = cookie ? mergeCookie(cookie, parseCookiesFrom(r.setCookies)) : cookie;
  if (url) return { url, cookie: newCookie };
  throw Object.assign(new Error('夸克取直链失败：' + ((r.data && (r.data.message || r.data.status)) || r.status)), { cookie: newCookie });
}
async function quarkOwnFind(cookie, name, size) {
  // 转存过的文件在自己盘根目录：按名+大小找回复用，别每次播放重复转存（重复转存会把空间占满、任务报错）
  for (let page = 1; page <= 3; page++) {
    const u = `${QBASE}/file/sort?${qNow()}&pdir_fid=0&_page=${page}&_size=100&_fetch_total=1&_fetch_sub_dirs=0&_sort=file_type:asc,updated_at:desc`;
    const r = await reqJson(u, { headers: { Referer: 'https://drive-pc.quark.cn/', Cookie: cookie, 'User-Agent': UA } });
    const list = (r.data && r.data.data && r.data.data.list) || [];
    const hit = list.find(f => !f.dir && f.file_name === name && (!size || Number(f.size) === Number(size)));
    if (hit) return hit.fid;
    if (list.length < 100) break;
  }
  return '';
}
async function quarkEnsureSaved(env, shareUrl, file, ft, cookie, ctx) {
  const kvKey = 'qsave:' + ctx.pwdId + ':' + file.f;
  try {
    const cached = JSON.parse((await env.PAN_KV.get(kvKey)) || 'null');
    if (cached && cached.fid) {
      if (Date.now() - (cached.at || 0) > 3600000) { cached.at = Date.now(); try { await env.PAN_KV.put(kvKey, JSON.stringify(cached)); } catch {} }
      return { fid: cached.fid, cookie };
    }
  } catch {}
  const own = await quarkOwnFind(cookie, file.name, file.size).catch(() => '');
  if (own) {
    try { await env.PAN_KV.put(kvKey, JSON.stringify({ fid: own, name: file.name, size: file.size || 0, at: Date.now(), own: 1 })); } catch {}
    return { fid: own, cookie };
  }
  // 转存前先清掉旧转存腾空间（他夸克总共约11GB，一集4K 7.8GB，不清转存任务直接报错）
  try { await quarkCleanup(env, cookie, { keep: 0, max_age_h: 0, max_gb: 0 }); } catch {}
  // 转存到自己盘再取链（pdir_fid 必须是文件所在目录，写 '0' 会 token 校验异常，2026-12-20 实测）
  let save = await reqJson(`${QBASE}/share/sharepage/save?${qNow()}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Referer: 'https://drive-pc.quark.cn/', Cookie: cookie, 'User-Agent': UA },
    body: JSON.stringify({ fid_list: [file.f], fid_token_list: ft ? [ft] : [], to_pdir_fid: '0', pwd_id: ctx.pwdId, stoken: ctx.stoken, pdir_fid: file.pdir || '0', scene: 'link' }),
  });
  if (!(save.data && save.data.data && save.data.data.task_id) && /token/.test((save.data && save.data.message) || '')) {
    const again = await quarkList(env, shareUrl, true);
    const f2 = again.files.find(x => x.f === file.f) || again.files[0];
    if (f2) {
      cookie = again.ctx.cookie || cookie;
      save = await reqJson(`${QBASE}/share/sharepage/save?${qNow()}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Referer: 'https://drive-pc.quark.cn/', Cookie: cookie, 'User-Agent': UA },
        body: JSON.stringify({ fid_list: [f2.f], fid_token_list: f2.ft ? [f2.ft] : [], to_pdir_fid: '0', pwd_id: again.ctx.pwdId, stoken: again.ctx.stoken, pdir_fid: f2.pdir || '0', scene: 'link' }),
      });
    }
  }
  cookie = mergeCookie(cookie, parseCookiesFrom(save.setCookies));
  const taskId = save.data && save.data.data && save.data.data.task_id;
  if (!taskId) throw new Error('夸克转存失败：' + ((save.data && (save.data.message || save.data.status)) || save.status) + '（空间不足或凭证过期）');
  let savedFid = '';
  for (let i = 0; i < 20 && !savedFid; i++) {
    await new Promise(r => setTimeout(r, 1000));
    const t = await reqJson(`${QBASE}/task?${qNow()}&task_id=${taskId}&retry_index=${i}`, { headers: { Referer: 'https://drive-pc.quark.cn/', Cookie: cookie, 'User-Agent': UA } });
    cookie = mergeCookie(cookie, parseCookiesFrom(t.setCookies));
    const td = t.data && t.data.data;
    if (!td) continue;
    if (td.status === 3) throw new Error('夸克转存失败（上游任务报错，空间不足或文件违规）');
    if (td.status === 2 && td.save_as && td.save_as.save_as_top_fids && td.save_as.save_as_top_fids[0]) savedFid = td.save_as.save_as_top_fids[0];
  }
  if (!savedFid) throw new Error('夸克转存超时，稍后再点一次');
  try { await env.PAN_KV.put(kvKey, JSON.stringify({ fid: savedFid, name: file.name, size: file.size || 0, at: Date.now() })); } catch {}
  return { fid: savedFid, cookie };
}

// ---------- 转存清理（别把他网盘占满） ----------
// 夸克转存文件留在根目录复用，靠这里定期删：只删 KV 里记的、我们转存的（own=他原有文件不删）。
// 规则：只保留最新 1 个（他夸克总共才约11GB，一集4K就7.8GB）；其余超48小时删；总量超8GB从最旧删。每天凌晨定时清，超24小时没播的连最新也删。
let lastCleanupAt = 0;
async function quarkDelete(cookie, fids) {
  if (!fids.length) return { ok: false };
  // 正确形态 action_type:2+filelist；绝不能带 current_dir_fid（会被当清空目录，2026-12-20 查实）
  const r = await reqJson(`${QBASE}/file/delete?${qNow()}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Referer: 'https://drive-pc.quark.cn/', Cookie: cookie, 'User-Agent': UA },
    body: JSON.stringify({ action_type: 2, filelist: fids, exclude_fids: [] }),
  });
  return { ok: !!(r.data && (r.data.code === 0 || r.data.status === 200)), status: r.status, msg: (r.data && r.data.message) || '' };
}
async function listQsave(env) {
  const out = [];
  let cursor;
  do {
    const page = await env.PAN_KV.list({ prefix: 'qsave:', cursor });
    for (const k of page.keys) {
      try { const v = JSON.parse((await env.PAN_KV.get(k.name)) || 'null'); if (v && v.fid) out.push({ key: k.name, ...v }); } catch {}
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  out.sort((a, b) => (b.at || 0) - (a.at || 0));
  return out;
}
async function quarkCleanup(env, cookie, opts = {}) {
  const keep = opts.keep ?? 1, maxBytes = (opts.max_gb ?? 8) * 1e9, maxAge = (opts.max_age_h ?? 48) * 3600000;
  const entries = await listQsave(env);
  const mine = entries.filter(e => !e.own);
  let total = mine.reduce((a, e) => a + (Number(e.size) || 0), 0);
  const del = [];
  mine.forEach((e, i) => { if (i >= (keep === 0 ? 0 : 1) && Date.now() - (e.at || 0) > maxAge) del.push(e); });
  total -= del.reduce((a, e) => a + (Number(e.size) || 0), 0);
  for (let i = mine.length - 1; i >= keep && total > maxBytes; i--) {
    if (!del.includes(mine[i])) { del.push(mine[i]); total -= Number(mine[i].size) || 0; }
  }
  const uniq = [...new Map(del.map(e => [e.fid, e])).values()];
  let result = { ok: true };
  if (uniq.length) result = await quarkDelete(cookie, uniq.map(e => e.fid));
  if (result.ok) for (const e of del) { try { await env.PAN_KV.delete(e.key); } catch {} }
  return { entries: entries.length, kept: entries.length - (result.ok ? del.length : 0), deleted: result.ok ? uniq.map(e => ({ name: e.name, size: e.size })) : [], delete_ok: result.ok, delete_msg: result.msg || '' };
}
async function maybeCleanup(env, cookie) {
  if (Date.now() - lastCleanupAt < 3600000) return;
  lastCleanupAt = Date.now();
  await quarkCleanup(env, cookie).catch(() => {});
}
async function panUsage(env) {
  const out = {};
  try {
    const auth = await aliAuth(env);
    const ui = await reqJson('https://user.aliyundrive.com/v2/user/get', { method: 'POST', headers: aliHeaders(auth), body: '{}' });
    const d = ui.data || {};
    out.ali = {};
    for (const k of Object.keys(d)) if (/size|capacity|drive_id/.test(k) && typeof d[k] !== 'object') out.ali[k] = d[k];
    const driveId = d.default_drive_id || d.resource_drive_id;
    if (driveId) {
      const rb = await reqJson('https://api.aliyundrive.com/adrive/v2/recyclebin/list', {
        method: 'POST', headers: aliHeaders(auth), body: JSON.stringify({ drive_id: driveId, limit: 100 }),
      });
      const items = (rb.data && rb.data.items) || [];
      out.ali.recycle_count = items.length;
      out.ali.recycle_bytes = items.reduce((a, f) => a + (Number(f.size) || 0), 0);
      out.ali.recycle_names = items.slice(0, 10).map(f => f.name);
    }
  } catch (e) { out.ali = { error: String(e.message || e) }; }
  try {
    const cookie = await quarkCookie(env);
    out.quark = {};
    for (const ep of ['member', 'capacity']) {
      const r = await reqJson(`${QBASE}/${ep}?${qNow()}`, { headers: { Referer: 'https://drive-pc.quark.cn/', Cookie: cookie, 'User-Agent': UA } });
      const d = (r.data && r.data.data) || {};
      for (const k of ['total_capacity', 'use_capacity', 'member_type', 'capacity', 'used']) if (d[k] !== undefined) out.quark[ep + '.' + k] = d[k];
      if (d.member_info) for (const k of ['total_capacity', 'use_capacity']) if (d.member_info[k] !== undefined) out.quark['member_info.' + k] = d.member_info[k];
    }
    const entries = await listQsave(env);
    out.quark.qsave = entries.map(e => ({ name: e.name, size: e.size, at: e.at, own: !!e.own }));
    out.quark.qsave_bytes = entries.filter(e => !e.own).reduce((a, e) => a + (Number(e.size) || 0), 0);
  } catch (e) { out.quark = { error: String(e.message || e) }; }
  return out;
}
async function quarkTranscode(cookie, savedFid, name) {
  // 夸克转码预览（file/v2/play）：原画 4K HEVC 码率太高/限速黑屏时走这条，H264 高清 m3u8
  const r = await reqJson(`${QBASE}/file/v2/play?${qNow()}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Referer: 'https://drive-pc.quark.cn/', Cookie: cookie, 'User-Agent': UA },
    body: JSON.stringify({ fid: savedFid, resolutions: 'normal,low,high,super,2k,4k', supports: 'fmp4' }),
  });
  const list = (r.data && r.data.data && r.data.data.video_list) || [];
  if (!list.length) throw new Error('夸克转码预览无可用清晰度：' + ((r.data && (r.data.message || r.data.status)) || r.status));
  const pref = ['super', 'high', '2k', 'normal', '4k', 'low'];
  let best = null;
  for (const res of pref) { best = list.find(v => v.resolution === res && v.video_info && v.video_info.url); if (best) break; }
  if (!best) best = list.find(v => v.video_info && v.video_info.url);
  if (!best) throw new Error('夸克转码预览链接为空');
  return { url: best.video_info.url, headers: { 'User-Agent': UA, Cookie: cookie, Referer: 'https://drive-pc.quark.cn/' }, name, m3u8: /\.m3u8(\?|$)/i.test(best.video_info.url) };
}
async function quarkDirect(env, shareUrl, fileId, fileToken, mode) {
  const { files, ctx } = await quarkList(env, shareUrl);
  const file = fileId ? files.find(x => x.f === fileId) : files[0];
  if (!file) throw new Error('夸克分享里没找到这个文件');
  const ft = fileToken || file.ft;
  let cookie = ctx.cookie || await quarkCookie(env);
  if (mode !== 'tc') {
    // 游客路线（小文件）
    try {
      const g = await quarkDl(null, { fids: [file.f], fids_token: ft ? [ft] : [], pwd_id: ctx.pwdId, stoken: ctx.stoken });
      return { url: g.url, headers: { 'User-Agent': QUARK_DL_UA }, name: file.name };
    } catch {}
    // 登录直取
    try {
      const d = await quarkDl(cookie, { fids: [file.f], fids_token: ft ? [ft] : [], pwd_id: ctx.pwdId, stoken: ctx.stoken });
      cookie = d.cookie; await quarkSaveCookie(env, cookie);
      return { url: d.url, headers: { 'User-Agent': QUARK_DL_UA, Cookie: cookie }, name: file.name };
    } catch (e) { if (e.cookie) cookie = e.cookie; }
  }
  const saved = await quarkEnsureSaved(env, shareUrl, file, ft, cookie, ctx);
  cookie = saved.cookie;
  await maybeCleanup(env, cookie);
  if (mode === 'tc') {
    const tc = await quarkTranscode(cookie, saved.fid, file.name);
    await quarkSaveCookie(env, cookie);
    return tc;
  }
  try {
    const d = await quarkDl(cookie, { fids: [saved.fid] });
    cookie = d.cookie; await quarkSaveCookie(env, cookie);
    return { url: d.url, headers: { 'User-Agent': QUARK_DL_UA, Cookie: cookie }, name: file.name };
  } catch (e) {
    // KV 里存的转存 fid 可能已被删：清掉重转一次
    try { await env.PAN_KV.delete('qsave:' + ctx.pwdId + ':' + file.f); } catch {}
    const retry = await quarkEnsureSaved(env, shareUrl, file, ft, cookie, ctx);
    const d = await quarkDl(retry.cookie, { fids: [retry.fid] });
    await quarkSaveCookie(env, d.cookie);
    return { url: d.url, headers: { 'User-Agent': QUARK_DL_UA, Cookie: d.cookie }, name: file.name };
  }
}

// ---------- 扫码 ----------
const qrDrives = {
  async quarkStart() {
    const requestId = crypto.randomUUID();
    const r = await reqJson(`https://uop.quark.cn/cas/ajax/getTokenForQrcodeLogin?client_id=532&v=1.2&request_id=${encodeURIComponent(requestId)}`, {
      method: 'POST', headers: { 'User-Agent': UA, Referer: 'https://pan.quark.cn/' },
    });
    const token = r.data && r.data.data && ((r.data.data.members && r.data.data.members.token) || r.data.data.token);
    if (!token) throw new Error('夸克二维码令牌获取失败');
    const biz = 'S%3Acustom%7COPT%3ASAREA%400%7COPT%3AIMMERSIVE%401%7COPT%3ABACK_BTN_STYLE%400';
    return { qr: `https://su.quark.cn/4_eMHBJ?token=${encodeURIComponent(token)}&client_id=532&ssb=weblogin&uc_param_str=&uc_biz_str=${biz}`, params: { token, requestId } };
  },
  async quarkPoll(p) {
    const r = await reqJson(`https://uop.quark.cn/cas/ajax/getServiceTicketByQrcodeToken?client_id=532&v=1.2&token=${encodeURIComponent(p.token)}&request_id=${encodeURIComponent(p.requestId || '')}`, {
      headers: { 'User-Agent': UA, Referer: 'https://pan.quark.cn/' },
    });
    const text = JSON.stringify(r.data || {});
    const ticketM = text.match(/"service_ticket"\s*:\s*"([^"]+)"/);
    if (!ticketM) {
      const scanned = /"status"\s*:\s*(20000|50000|50004003)/.test(text) || /scan/i.test(text);
      return { state: scanned ? 'scanned' : 'waiting' };
    }
    let jar = {};
    const a = await fetchT(`https://pan.quark.cn/account/info?st=${encodeURIComponent(ticketM[1])}`, { headers: { 'User-Agent': UA } }).catch(() => null);
    if (a) { Object.assign(jar, parseCookiesFrom(a.headers.getSetCookie ? a.headers.getSetCookie() : [])); await a.text().catch(() => {}); }
    const b = await fetchT('https://pan.quark.cn/', { headers: { 'User-Agent': UA, Cookie: cookieStr(jar) } }).catch(() => null);
    if (b) { Object.assign(jar, parseCookiesFrom(b.headers.getSetCookie ? b.headers.getSetCookie() : [])); await b.text().catch(() => {}); }
    const cookie = cookieStr(jar);
    if (!/__puus=/.test(cookie) && !/__pus=/.test(cookie)) throw new Error('已扫码但没换到有效 Cookie，请重试');
    const cfg = await reqJson('https://drive-pc.quark.cn/1/clouddrive/config?pr=ucpro&fr=pc', { headers: { 'User-Agent': UA, Cookie: cookie, Referer: 'https://pan.quark.cn/' } });
    if (!cfg.data || cfg.data.status !== 200) throw new Error('夸克 Cookie 验证未通过，请重试');
    return { state: 'done', cred: { cookie } };
  },
  async aliStart() {
    const umidToken = 'c' + Date.now() + Math.floor(1000 + Math.random() * 9000);
    const initParams = new URLSearchParams({ lang: 'zh_cn', appName: 'aliyun_drive', appEntrance: 'web_default', styleType: 'auto', bizParams: '', notLoadSsoView: 'false', notKeepLogin: 'false', isMobile: 'false', rnd: String(Math.random()) });
    const html = await (await fetchT(`https://passport.alipan.com/mini_login.htm?${initParams}`, { headers: { 'User-Agent': ALI_UA, Referer: 'https://auth.alipan.com/', Accept: 'text/html,application/xhtml+xml' } })).text();
    const csrf = (html.match(/name="_csrf_token"\s+value="(.+?)"/) || html.match(/"_csrf_token":"(.+?)"/) || [])[1] || (crypto.randomUUID() + crypto.randomUUID());
    const genParams = new URLSearchParams({ appName: 'aliyun_drive', fromSite: '52', appEntrance: 'web_default', _csrf_token: csrf, umidToken, hsiz: '', bizParams: 'taobaoBizLoginFrom=web_default&renderRefer=https%3A%2F%2Fauth.alipan.com%2F', mainPage: 'false', isMobile: 'false', lang: 'zh_CN', returnUrl: '', umidTag: 'SERVER' });
    const r = await reqJson(`https://passport.alipan.com/newlogin/qrcode/generate.do?${genParams}`, { headers: { 'User-Agent': ALI_UA, Referer: 'https://auth.alipan.com/', Accept: 'application/json, text/plain, */*' } });
    const d = r.data && r.data.content && r.data.content.data;
    if (!d || !d.codeContent) throw new Error('阿里二维码获取失败');
    return { qr: d.codeContent, params: { t: d.t, ck: d.ck, csrf, umid: umidToken } };
  },
  async aliPoll(p) {
    const body = new URLSearchParams({ t: p.t, ck: p.ck, appName: 'aliyun_drive', fromSite: '52', _csrf_token: p.csrf, umidToken: p.umid || '', navUserAgent: ALI_UA, deviceId: 'zxys_pan_qr_001' });
    const r = await reqJson('https://passport.alipan.com/newlogin/qrcode/query.do', {
      method: 'POST', headers: { 'User-Agent': ALI_UA, Referer: 'https://auth.alipan.com/', 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json, text/plain, */*' }, body: body.toString(),
    });
    const d = r.data && r.data.content && r.data.content.data;
    if (!d) return { state: 'waiting' };
    const st = d.qrCodeStatus;
    if (st === 'NEW') return { state: 'waiting' };
    if (st === 'SCANED') return { state: 'scanned' };
    if (st === 'EXPIRED' || st === 'CANCEL') return { state: 'expired' };
    if (st !== 'CONFIRMED') return { state: 'waiting' };
    let rt = '', at = '';
    try {
      let b64 = String(d.bizExt || '').replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      const biz = JSON.parse(atob(b64));
      const pds = biz.pds_login_result || {};
      rt = pds.refreshToken || pds.refresh_token || '';
      at = pds.accessToken || pds.access_token || '';
      if (!at || !at.startsWith('eyJ')) for (const k of Object.keys(pds)) { const v = pds[k]; if (typeof v === 'string' && v.startsWith('eyJ') && v.length > 200 && k !== 'refreshToken') { at = v; break; } }
    } catch {}
    if (rt) {
      const tj = await reqJson('https://auth.aliyundrive.com/v2/account/token', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': ALI_UA, Referer: 'https://www.aliyundrive.com/' },
        body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: rt }),
      });
      if (tj.data && tj.data.access_token) { at = tj.data.access_token; if (tj.data.refresh_token) rt = tj.data.refresh_token; }
    }
    if (!at && !rt) throw new Error('阿里已确认但没换到令牌，请重试');
    return { state: 'done', cred: { auth: at, refresh: rt } };
  },
};

// qrcode-generator (MIT, Kazuhiko Arase) —— 服务端出码
const qrcodeLib = (() => {
//---------------------------------------------------------------------
//
// QR Code Generator for JavaScript
//
// Copyright (c) 2009 Kazuhiko Arase
//
// URL: http://www.d-project.com/
//
// Licensed under the MIT license:
//  http://www.opensource.org/licenses/mit-license.php
//
// The word 'QR Code' is registered trademark of
// DENSO WAVE INCORPORATED
//  http://www.denso-wave.com/qrcode/faqpatent-e.html
//
//---------------------------------------------------------------------

var qrcode = function() {

  //---------------------------------------------------------------------
  // qrcode
  //---------------------------------------------------------------------

  /**
   * qrcode
   * @param typeNumber 1 to 40
   * @param errorCorrectionLevel 'L','M','Q','H'
   */
  var qrcode = function(typeNumber, errorCorrectionLevel) {

    var PAD0 = 0xEC;
    var PAD1 = 0x11;

    var _typeNumber = typeNumber;
    var _errorCorrectionLevel = QRErrorCorrectionLevel[errorCorrectionLevel];
    var _modules = null;
    var _moduleCount = 0;
    var _dataCache = null;
    var _dataList = [];

    var _this = {};

    var makeImpl = function(test, maskPattern) {

      _moduleCount = _typeNumber * 4 + 17;
      _modules = function(moduleCount) {
        var modules = new Array(moduleCount);
        for (var row = 0; row < moduleCount; row += 1) {
          modules[row] = new Array(moduleCount);
          for (var col = 0; col < moduleCount; col += 1) {
            modules[row][col] = null;
          }
        }
        return modules;
      }(_moduleCount);

      setupPositionProbePattern(0, 0);
      setupPositionProbePattern(_moduleCount - 7, 0);
      setupPositionProbePattern(0, _moduleCount - 7);
      setupPositionAdjustPattern();
      setupTimingPattern();
      setupTypeInfo(test, maskPattern);

      if (_typeNumber >= 7) {
        setupTypeNumber(test);
      }

      if (_dataCache == null) {
        _dataCache = createData(_typeNumber, _errorCorrectionLevel, _dataList);
      }

      mapData(_dataCache, maskPattern);
    };

    var setupPositionProbePattern = function(row, col) {

      for (var r = -1; r <= 7; r += 1) {

        if (row + r <= -1 || _moduleCount <= row + r) continue;

        for (var c = -1; c <= 7; c += 1) {

          if (col + c <= -1 || _moduleCount <= col + c) continue;

          if ( (0 <= r && r <= 6 && (c == 0 || c == 6) )
              || (0 <= c && c <= 6 && (r == 0 || r == 6) )
              || (2 <= r && r <= 4 && 2 <= c && c <= 4) ) {
            _modules[row + r][col + c] = true;
          } else {
            _modules[row + r][col + c] = false;
          }
        }
      }
    };

    var getBestMaskPattern = function() {

      var minLostPoint = 0;
      var pattern = 0;

      for (var i = 0; i < 8; i += 1) {

        makeImpl(true, i);

        var lostPoint = QRUtil.getLostPoint(_this);

        if (i == 0 || minLostPoint > lostPoint) {
          minLostPoint = lostPoint;
          pattern = i;
        }
      }

      return pattern;
    };

    var setupTimingPattern = function() {

      for (var r = 8; r < _moduleCount - 8; r += 1) {
        if (_modules[r][6] != null) {
          continue;
        }
        _modules[r][6] = (r % 2 == 0);
      }

      for (var c = 8; c < _moduleCount - 8; c += 1) {
        if (_modules[6][c] != null) {
          continue;
        }
        _modules[6][c] = (c % 2 == 0);
      }
    };

    var setupPositionAdjustPattern = function() {

      var pos = QRUtil.getPatternPosition(_typeNumber);

      for (var i = 0; i < pos.length; i += 1) {

        for (var j = 0; j < pos.length; j += 1) {

          var row = pos[i];
          var col = pos[j];

          if (_modules[row][col] != null) {
            continue;
          }

          for (var r = -2; r <= 2; r += 1) {

            for (var c = -2; c <= 2; c += 1) {

              if (r == -2 || r == 2 || c == -2 || c == 2
                  || (r == 0 && c == 0) ) {
                _modules[row + r][col + c] = true;
              } else {
                _modules[row + r][col + c] = false;
              }
            }
          }
        }
      }
    };

    var setupTypeNumber = function(test) {

      var bits = QRUtil.getBCHTypeNumber(_typeNumber);

      for (var i = 0; i < 18; i += 1) {
        var mod = (!test && ( (bits >> i) & 1) == 1);
        _modules[Math.floor(i / 3)][i % 3 + _moduleCount - 8 - 3] = mod;
      }

      for (var i = 0; i < 18; i += 1) {
        var mod = (!test && ( (bits >> i) & 1) == 1);
        _modules[i % 3 + _moduleCount - 8 - 3][Math.floor(i / 3)] = mod;
      }
    };

    var setupTypeInfo = function(test, maskPattern) {

      var data = (_errorCorrectionLevel << 3) | maskPattern;
      var bits = QRUtil.getBCHTypeInfo(data);

      // vertical
      for (var i = 0; i < 15; i += 1) {

        var mod = (!test && ( (bits >> i) & 1) == 1);

        if (i < 6) {
          _modules[i][8] = mod;
        } else if (i < 8) {
          _modules[i + 1][8] = mod;
        } else {
          _modules[_moduleCount - 15 + i][8] = mod;
        }
      }

      // horizontal
      for (var i = 0; i < 15; i += 1) {

        var mod = (!test && ( (bits >> i) & 1) == 1);

        if (i < 8) {
          _modules[8][_moduleCount - i - 1] = mod;
        } else if (i < 9) {
          _modules[8][15 - i - 1 + 1] = mod;
        } else {
          _modules[8][15 - i - 1] = mod;
        }
      }

      // fixed module
      _modules[_moduleCount - 8][8] = (!test);
    };

    var mapData = function(data, maskPattern) {

      var inc = -1;
      var row = _moduleCount - 1;
      var bitIndex = 7;
      var byteIndex = 0;
      var maskFunc = QRUtil.getMaskFunction(maskPattern);

      for (var col = _moduleCount - 1; col > 0; col -= 2) {

        if (col == 6) col -= 1;

        while (true) {

          for (var c = 0; c < 2; c += 1) {

            if (_modules[row][col - c] == null) {

              var dark = false;

              if (byteIndex < data.length) {
                dark = ( ( (data[byteIndex] >>> bitIndex) & 1) == 1);
              }

              var mask = maskFunc(row, col - c);

              if (mask) {
                dark = !dark;
              }

              _modules[row][col - c] = dark;
              bitIndex -= 1;

              if (bitIndex == -1) {
                byteIndex += 1;
                bitIndex = 7;
              }
            }
          }

          row += inc;

          if (row < 0 || _moduleCount <= row) {
            row -= inc;
            inc = -inc;
            break;
          }
        }
      }
    };

    var createBytes = function(buffer, rsBlocks) {

      var offset = 0;

      var maxDcCount = 0;
      var maxEcCount = 0;

      var dcdata = new Array(rsBlocks.length);
      var ecdata = new Array(rsBlocks.length);

      for (var r = 0; r < rsBlocks.length; r += 1) {

        var dcCount = rsBlocks[r].dataCount;
        var ecCount = rsBlocks[r].totalCount - dcCount;

        maxDcCount = Math.max(maxDcCount, dcCount);
        maxEcCount = Math.max(maxEcCount, ecCount);

        dcdata[r] = new Array(dcCount);

        for (var i = 0; i < dcdata[r].length; i += 1) {
          dcdata[r][i] = 0xff & buffer.getBuffer()[i + offset];
        }
        offset += dcCount;

        var rsPoly = QRUtil.getErrorCorrectPolynomial(ecCount);
        var rawPoly = qrPolynomial(dcdata[r], rsPoly.getLength() - 1);

        var modPoly = rawPoly.mod(rsPoly);
        ecdata[r] = new Array(rsPoly.getLength() - 1);
        for (var i = 0; i < ecdata[r].length; i += 1) {
          var modIndex = i + modPoly.getLength() - ecdata[r].length;
          ecdata[r][i] = (modIndex >= 0)? modPoly.getAt(modIndex) : 0;
        }
      }

      var totalCodeCount = 0;
      for (var i = 0; i < rsBlocks.length; i += 1) {
        totalCodeCount += rsBlocks[i].totalCount;
      }

      var data = new Array(totalCodeCount);
      var index = 0;

      for (var i = 0; i < maxDcCount; i += 1) {
        for (var r = 0; r < rsBlocks.length; r += 1) {
          if (i < dcdata[r].length) {
            data[index] = dcdata[r][i];
            index += 1;
          }
        }
      }

      for (var i = 0; i < maxEcCount; i += 1) {
        for (var r = 0; r < rsBlocks.length; r += 1) {
          if (i < ecdata[r].length) {
            data[index] = ecdata[r][i];
            index += 1;
          }
        }
      }

      return data;
    };

    var createData = function(typeNumber, errorCorrectionLevel, dataList) {

      var rsBlocks = QRRSBlock.getRSBlocks(typeNumber, errorCorrectionLevel);

      var buffer = qrBitBuffer();

      for (var i = 0; i < dataList.length; i += 1) {
        var data = dataList[i];
        buffer.put(data.getMode(), 4);
        buffer.put(data.getLength(), QRUtil.getLengthInBits(data.getMode(), typeNumber) );
        data.write(buffer);
      }

      // calc num max data.
      var totalDataCount = 0;
      for (var i = 0; i < rsBlocks.length; i += 1) {
        totalDataCount += rsBlocks[i].dataCount;
      }

      if (buffer.getLengthInBits() > totalDataCount * 8) {
        throw 'code length overflow. ('
          + buffer.getLengthInBits()
          + '>'
          + totalDataCount * 8
          + ')';
      }

      // end code
      if (buffer.getLengthInBits() + 4 <= totalDataCount * 8) {
        buffer.put(0, 4);
      }

      // padding
      while (buffer.getLengthInBits() % 8 != 0) {
        buffer.putBit(false);
      }

      // padding
      while (true) {

        if (buffer.getLengthInBits() >= totalDataCount * 8) {
          break;
        }
        buffer.put(PAD0, 8);

        if (buffer.getLengthInBits() >= totalDataCount * 8) {
          break;
        }
        buffer.put(PAD1, 8);
      }

      return createBytes(buffer, rsBlocks);
    };

    _this.addData = function(data, mode) {

      mode = mode || 'Byte';

      var newData = null;

      switch(mode) {
      case 'Numeric' :
        newData = qrNumber(data);
        break;
      case 'Alphanumeric' :
        newData = qrAlphaNum(data);
        break;
      case 'Byte' :
        newData = qr8BitByte(data);
        break;
      case 'Kanji' :
        newData = qrKanji(data);
        break;
      default :
        throw 'mode:' + mode;
      }

      _dataList.push(newData);
      _dataCache = null;
    };

    _this.isDark = function(row, col) {
      if (row < 0 || _moduleCount <= row || col < 0 || _moduleCount <= col) {
        throw row + ',' + col;
      }
      return _modules[row][col];
    };

    _this.getModuleCount = function() {
      return _moduleCount;
    };

    _this.make = function() {
      if (_typeNumber < 1) {
        var typeNumber = 1;

        for (; typeNumber < 40; typeNumber++) {
          var rsBlocks = QRRSBlock.getRSBlocks(typeNumber, _errorCorrectionLevel);
          var buffer = qrBitBuffer();

          for (var i = 0; i < _dataList.length; i++) {
            var data = _dataList[i];
            buffer.put(data.getMode(), 4);
            buffer.put(data.getLength(), QRUtil.getLengthInBits(data.getMode(), typeNumber) );
            data.write(buffer);
          }

          var totalDataCount = 0;
          for (var i = 0; i < rsBlocks.length; i++) {
            totalDataCount += rsBlocks[i].dataCount;
          }

          if (buffer.getLengthInBits() <= totalDataCount * 8) {
            break;
          }
        }

        _typeNumber = typeNumber;
      }

      makeImpl(false, getBestMaskPattern() );
    };

    _this.createTableTag = function(cellSize, margin) {

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      var qrHtml = '';

      qrHtml += '<table style="';
      qrHtml += ' border-width: 0px; border-style: none;';
      qrHtml += ' border-collapse: collapse;';
      qrHtml += ' padding: 0px; margin: ' + margin + 'px;';
      qrHtml += '">';
      qrHtml += '<tbody>';

      for (var r = 0; r < _this.getModuleCount(); r += 1) {

        qrHtml += '<tr>';

        for (var c = 0; c < _this.getModuleCount(); c += 1) {
          qrHtml += '<td style="';
          qrHtml += ' border-width: 0px; border-style: none;';
          qrHtml += ' border-collapse: collapse;';
          qrHtml += ' padding: 0px; margin: 0px;';
          qrHtml += ' width: ' + cellSize + 'px;';
          qrHtml += ' height: ' + cellSize + 'px;';
          qrHtml += ' background-color: ';
          qrHtml += _this.isDark(r, c)? '#000000' : '#ffffff';
          qrHtml += ';';
          qrHtml += '"/>';
        }

        qrHtml += '</tr>';
      }

      qrHtml += '</tbody>';
      qrHtml += '</table>';

      return qrHtml;
    };

    _this.createSvgTag = function(cellSize, margin, alt, title) {

      var opts = {};
      if (typeof arguments[0] == 'object') {
        // Called by options.
        opts = arguments[0];
        // overwrite cellSize and margin.
        cellSize = opts.cellSize;
        margin = opts.margin;
        alt = opts.alt;
        title = opts.title;
      }

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      // Compose alt property surrogate
      alt = (typeof alt === 'string') ? {text: alt} : alt || {};
      alt.text = alt.text || null;
      alt.id = (alt.text) ? alt.id || 'qrcode-description' : null;

      // Compose title property surrogate
      title = (typeof title === 'string') ? {text: title} : title || {};
      title.text = title.text || null;
      title.id = (title.text) ? title.id || 'qrcode-title' : null;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var c, mc, r, mr, qrSvg='', rect;

      rect = 'l' + cellSize + ',0 0,' + cellSize +
        ' -' + cellSize + ',0 0,-' + cellSize + 'z ';

      qrSvg += '<svg version="1.1" xmlns="http://www.w3.org/2000/svg"';
      qrSvg += !opts.scalable ? ' width="' + size + 'px" height="' + size + 'px"' : '';
      qrSvg += ' viewBox="0 0 ' + size + ' ' + size + '" ';
      qrSvg += ' preserveAspectRatio="xMinYMin meet"';
      qrSvg += (title.text || alt.text) ? ' role="img" aria-labelledby="' +
          escapeXml([title.id, alt.id].join(' ').trim() ) + '"' : '';
      qrSvg += '>';
      qrSvg += (title.text) ? '<title id="' + escapeXml(title.id) + '">' +
          escapeXml(title.text) + '</title>' : '';
      qrSvg += (alt.text) ? '<description id="' + escapeXml(alt.id) + '">' +
          escapeXml(alt.text) + '</description>' : '';
      qrSvg += '<rect width="100%" height="100%" fill="white" cx="0" cy="0"/>';
      qrSvg += '<path d="';

      for (r = 0; r < _this.getModuleCount(); r += 1) {
        mr = r * cellSize + margin;
        for (c = 0; c < _this.getModuleCount(); c += 1) {
          if (_this.isDark(r, c) ) {
            mc = c*cellSize+margin;
            qrSvg += 'M' + mc + ',' + mr + rect;
          }
        }
      }

      qrSvg += '" stroke="transparent" fill="black"/>';
      qrSvg += '</svg>';

      return qrSvg;
    };

    _this.createDataURL = function(cellSize, margin) {

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var min = margin;
      var max = size - margin;

      return createDataURL(size, size, function(x, y) {
        if (min <= x && x < max && min <= y && y < max) {
          var c = Math.floor( (x - min) / cellSize);
          var r = Math.floor( (y - min) / cellSize);
          return _this.isDark(r, c)? 0 : 1;
        } else {
          return 1;
        }
      } );
    };

    _this.createImgTag = function(cellSize, margin, alt) {

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;

      var img = '';
      img += '<img';
      img += '\u0020src="';
      img += _this.createDataURL(cellSize, margin);
      img += '"';
      img += '\u0020width="';
      img += size;
      img += '"';
      img += '\u0020height="';
      img += size;
      img += '"';
      if (alt) {
        img += '\u0020alt="';
        img += escapeXml(alt);
        img += '"';
      }
      img += '/>';

      return img;
    };

    var escapeXml = function(s) {
      var escaped = '';
      for (var i = 0; i < s.length; i += 1) {
        var c = s.charAt(i);
        switch(c) {
        case '<': escaped += '&lt;'; break;
        case '>': escaped += '&gt;'; break;
        case '&': escaped += '&amp;'; break;
        case '"': escaped += '&quot;'; break;
        default : escaped += c; break;
        }
      }
      return escaped;
    };

    var _createHalfASCII = function(margin) {
      var cellSize = 1;
      margin = (typeof margin == 'undefined')? cellSize * 2 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var min = margin;
      var max = size - margin;

      var y, x, r1, r2, p;

      var blocks = {
        '██': '█',
        '█ ': '▀',
        ' █': '▄',
        '  ': ' '
      };

      var blocksLastLineNoMargin = {
        '██': '▀',
        '█ ': '▀',
        ' █': ' ',
        '  ': ' '
      };

      var ascii = '';
      for (y = 0; y < size; y += 2) {
        r1 = Math.floor((y - min) / cellSize);
        r2 = Math.floor((y + 1 - min) / cellSize);
        for (x = 0; x < size; x += 1) {
          p = '█';

          if (min <= x && x < max && min <= y && y < max && _this.isDark(r1, Math.floor((x - min) / cellSize))) {
            p = ' ';
          }

          if (min <= x && x < max && min <= y+1 && y+1 < max && _this.isDark(r2, Math.floor((x - min) / cellSize))) {
            p += ' ';
          }
          else {
            p += '█';
          }

          // Output 2 characters per pixel, to create full square. 1 character per pixels gives only half width of square.
          ascii += (margin < 1 && y+1 >= max) ? blocksLastLineNoMargin[p] : blocks[p];
        }

        ascii += '\n';
      }

      if (size % 2 && margin > 0) {
        return ascii.substring(0, ascii.length - size - 1) + Array(size+1).join('▀');
      }

      return ascii.substring(0, ascii.length-1);
    };

    _this.createASCII = function(cellSize, margin) {
      cellSize = cellSize || 1;

      if (cellSize < 2) {
        return _createHalfASCII(margin);
      }

      cellSize -= 1;
      margin = (typeof margin == 'undefined')? cellSize * 2 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var min = margin;
      var max = size - margin;

      var y, x, r, p;

      var white = Array(cellSize+1).join('██');
      var black = Array(cellSize+1).join('  ');

      var ascii = '';
      var line = '';
      for (y = 0; y < size; y += 1) {
        r = Math.floor( (y - min) / cellSize);
        line = '';
        for (x = 0; x < size; x += 1) {
          p = 1;

          if (min <= x && x < max && min <= y && y < max && _this.isDark(r, Math.floor((x - min) / cellSize))) {
            p = 0;
          }

          // Output 2 characters per pixel, to create full square. 1 character per pixels gives only half width of square.
          line += p ? white : black;
        }

        for (r = 0; r < cellSize; r += 1) {
          ascii += line + '\n';
        }
      }

      return ascii.substring(0, ascii.length-1);
    };

    _this.renderTo2dContext = function(context, cellSize) {
      cellSize = cellSize || 2;
      var length = _this.getModuleCount();
      for (var row = 0; row < length; row++) {
        for (var col = 0; col < length; col++) {
          context.fillStyle = _this.isDark(row, col) ? 'black' : 'white';
          context.fillRect(col * cellSize, row * cellSize, cellSize, cellSize);
        }
      }
    }

    return _this;
  };

  //---------------------------------------------------------------------
  // qrcode.stringToBytes
  //---------------------------------------------------------------------

  qrcode.stringToBytesFuncs = {
    'default' : function(s) {
      var bytes = [];
      for (var i = 0; i < s.length; i += 1) {
        var c = s.charCodeAt(i);
        bytes.push(c & 0xff);
      }
      return bytes;
    }
  };

  qrcode.stringToBytes = qrcode.stringToBytesFuncs['default'];

  //---------------------------------------------------------------------
  // qrcode.createStringToBytes
  //---------------------------------------------------------------------

  /**
   * @param unicodeData base64 string of byte array.
   * [16bit Unicode],[16bit Bytes], ...
   * @param numChars
   */
  qrcode.createStringToBytes = function(unicodeData, numChars) {

    // create conversion map.

    var unicodeMap = function() {

      var bin = base64DecodeInputStream(unicodeData);
      var read = function() {
        var b = bin.read();
        if (b == -1) throw 'eof';
        return b;
      };

      var count = 0;
      var unicodeMap = {};
      while (true) {
        var b0 = bin.read();
        if (b0 == -1) break;
        var b1 = read();
        var b2 = read();
        var b3 = read();
        var k = String.fromCharCode( (b0 << 8) | b1);
        var v = (b2 << 8) | b3;
        unicodeMap[k] = v;
        count += 1;
      }
      if (count != numChars) {
        throw count + ' != ' + numChars;
      }

      return unicodeMap;
    }();

    var unknownChar = '?'.charCodeAt(0);

    return function(s) {
      var bytes = [];
      for (var i = 0; i < s.length; i += 1) {
        var c = s.charCodeAt(i);
        if (c < 128) {
          bytes.push(c);
        } else {
          var b = unicodeMap[s.charAt(i)];
          if (typeof b == 'number') {
            if ( (b & 0xff) == b) {
              // 1byte
              bytes.push(b);
            } else {
              // 2bytes
              bytes.push(b >>> 8);
              bytes.push(b & 0xff);
            }
          } else {
            bytes.push(unknownChar);
          }
        }
      }
      return bytes;
    };
  };

  //---------------------------------------------------------------------
  // QRMode
  //---------------------------------------------------------------------

  var QRMode = {
    MODE_NUMBER :    1 << 0,
    MODE_ALPHA_NUM : 1 << 1,
    MODE_8BIT_BYTE : 1 << 2,
    MODE_KANJI :     1 << 3
  };

  //---------------------------------------------------------------------
  // QRErrorCorrectionLevel
  //---------------------------------------------------------------------

  var QRErrorCorrectionLevel = {
    L : 1,
    M : 0,
    Q : 3,
    H : 2
  };

  //---------------------------------------------------------------------
  // QRMaskPattern
  //---------------------------------------------------------------------

  var QRMaskPattern = {
    PATTERN000 : 0,
    PATTERN001 : 1,
    PATTERN010 : 2,
    PATTERN011 : 3,
    PATTERN100 : 4,
    PATTERN101 : 5,
    PATTERN110 : 6,
    PATTERN111 : 7
  };

  //---------------------------------------------------------------------
  // QRUtil
  //---------------------------------------------------------------------

  var QRUtil = function() {

    var PATTERN_POSITION_TABLE = [
      [],
      [6, 18],
      [6, 22],
      [6, 26],
      [6, 30],
      [6, 34],
      [6, 22, 38],
      [6, 24, 42],
      [6, 26, 46],
      [6, 28, 50],
      [6, 30, 54],
      [6, 32, 58],
      [6, 34, 62],
      [6, 26, 46, 66],
      [6, 26, 48, 70],
      [6, 26, 50, 74],
      [6, 30, 54, 78],
      [6, 30, 56, 82],
      [6, 30, 58, 86],
      [6, 34, 62, 90],
      [6, 28, 50, 72, 94],
      [6, 26, 50, 74, 98],
      [6, 30, 54, 78, 102],
      [6, 28, 54, 80, 106],
      [6, 32, 58, 84, 110],
      [6, 30, 58, 86, 114],
      [6, 34, 62, 90, 118],
      [6, 26, 50, 74, 98, 122],
      [6, 30, 54, 78, 102, 126],
      [6, 26, 52, 78, 104, 130],
      [6, 30, 56, 82, 108, 134],
      [6, 34, 60, 86, 112, 138],
      [6, 30, 58, 86, 114, 142],
      [6, 34, 62, 90, 118, 146],
      [6, 30, 54, 78, 102, 126, 150],
      [6, 24, 50, 76, 102, 128, 154],
      [6, 28, 54, 80, 106, 132, 158],
      [6, 32, 58, 84, 110, 136, 162],
      [6, 26, 54, 82, 110, 138, 166],
      [6, 30, 58, 86, 114, 142, 170]
    ];
    var G15 = (1 << 10) | (1 << 8) | (1 << 5) | (1 << 4) | (1 << 2) | (1 << 1) | (1 << 0);
    var G18 = (1 << 12) | (1 << 11) | (1 << 10) | (1 << 9) | (1 << 8) | (1 << 5) | (1 << 2) | (1 << 0);
    var G15_MASK = (1 << 14) | (1 << 12) | (1 << 10) | (1 << 4) | (1 << 1);

    var _this = {};

    var getBCHDigit = function(data) {
      var digit = 0;
      while (data != 0) {
        digit += 1;
        data >>>= 1;
      }
      return digit;
    };

    _this.getBCHTypeInfo = function(data) {
      var d = data << 10;
      while (getBCHDigit(d) - getBCHDigit(G15) >= 0) {
        d ^= (G15 << (getBCHDigit(d) - getBCHDigit(G15) ) );
      }
      return ( (data << 10) | d) ^ G15_MASK;
    };

    _this.getBCHTypeNumber = function(data) {
      var d = data << 12;
      while (getBCHDigit(d) - getBCHDigit(G18) >= 0) {
        d ^= (G18 << (getBCHDigit(d) - getBCHDigit(G18) ) );
      }
      return (data << 12) | d;
    };

    _this.getPatternPosition = function(typeNumber) {
      return PATTERN_POSITION_TABLE[typeNumber - 1];
    };

    _this.getMaskFunction = function(maskPattern) {

      switch (maskPattern) {

      case QRMaskPattern.PATTERN000 :
        return function(i, j) { return (i + j) % 2 == 0; };
      case QRMaskPattern.PATTERN001 :
        return function(i, j) { return i % 2 == 0; };
      case QRMaskPattern.PATTERN010 :
        return function(i, j) { return j % 3 == 0; };
      case QRMaskPattern.PATTERN011 :
        return function(i, j) { return (i + j) % 3 == 0; };
      case QRMaskPattern.PATTERN100 :
        return function(i, j) { return (Math.floor(i / 2) + Math.floor(j / 3) ) % 2 == 0; };
      case QRMaskPattern.PATTERN101 :
        return function(i, j) { return (i * j) % 2 + (i * j) % 3 == 0; };
      case QRMaskPattern.PATTERN110 :
        return function(i, j) { return ( (i * j) % 2 + (i * j) % 3) % 2 == 0; };
      case QRMaskPattern.PATTERN111 :
        return function(i, j) { return ( (i * j) % 3 + (i + j) % 2) % 2 == 0; };

      default :
        throw 'bad maskPattern:' + maskPattern;
      }
    };

    _this.getErrorCorrectPolynomial = function(errorCorrectLength) {
      var a = qrPolynomial([1], 0);
      for (var i = 0; i < errorCorrectLength; i += 1) {
        a = a.multiply(qrPolynomial([1, QRMath.gexp(i)], 0) );
      }
      return a;
    };

    _this.getLengthInBits = function(mode, type) {

      if (1 <= type && type < 10) {

        // 1 - 9

        switch(mode) {
        case QRMode.MODE_NUMBER    : return 10;
        case QRMode.MODE_ALPHA_NUM : return 9;
        case QRMode.MODE_8BIT_BYTE : return 8;
        case QRMode.MODE_KANJI     : return 8;
        default :
          throw 'mode:' + mode;
        }

      } else if (type < 27) {

        // 10 - 26

        switch(mode) {
        case QRMode.MODE_NUMBER    : return 12;
        case QRMode.MODE_ALPHA_NUM : return 11;
        case QRMode.MODE_8BIT_BYTE : return 16;
        case QRMode.MODE_KANJI     : return 10;
        default :
          throw 'mode:' + mode;
        }

      } else if (type < 41) {

        // 27 - 40

        switch(mode) {
        case QRMode.MODE_NUMBER    : return 14;
        case QRMode.MODE_ALPHA_NUM : return 13;
        case QRMode.MODE_8BIT_BYTE : return 16;
        case QRMode.MODE_KANJI     : return 12;
        default :
          throw 'mode:' + mode;
        }

      } else {
        throw 'type:' + type;
      }
    };

    _this.getLostPoint = function(qrcode) {

      var moduleCount = qrcode.getModuleCount();

      var lostPoint = 0;

      // LEVEL1

      for (var row = 0; row < moduleCount; row += 1) {
        for (var col = 0; col < moduleCount; col += 1) {

          var sameCount = 0;
          var dark = qrcode.isDark(row, col);

          for (var r = -1; r <= 1; r += 1) {

            if (row + r < 0 || moduleCount <= row + r) {
              continue;
            }

            for (var c = -1; c <= 1; c += 1) {

              if (col + c < 0 || moduleCount <= col + c) {
                continue;
              }

              if (r == 0 && c == 0) {
                continue;
              }

              if (dark == qrcode.isDark(row + r, col + c) ) {
                sameCount += 1;
              }
            }
          }

          if (sameCount > 5) {
            lostPoint += (3 + sameCount - 5);
          }
        }
      };

      // LEVEL2

      for (var row = 0; row < moduleCount - 1; row += 1) {
        for (var col = 0; col < moduleCount - 1; col += 1) {
          var count = 0;
          if (qrcode.isDark(row, col) ) count += 1;
          if (qrcode.isDark(row + 1, col) ) count += 1;
          if (qrcode.isDark(row, col + 1) ) count += 1;
          if (qrcode.isDark(row + 1, col + 1) ) count += 1;
          if (count == 0 || count == 4) {
            lostPoint += 3;
          }
        }
      }

      // LEVEL3

      for (var row = 0; row < moduleCount; row += 1) {
        for (var col = 0; col < moduleCount - 6; col += 1) {
          if (qrcode.isDark(row, col)
              && !qrcode.isDark(row, col + 1)
              &&  qrcode.isDark(row, col + 2)
              &&  qrcode.isDark(row, col + 3)
              &&  qrcode.isDark(row, col + 4)
              && !qrcode.isDark(row, col + 5)
              &&  qrcode.isDark(row, col + 6) ) {
            lostPoint += 40;
          }
        }
      }

      for (var col = 0; col < moduleCount; col += 1) {
        for (var row = 0; row < moduleCount - 6; row += 1) {
          if (qrcode.isDark(row, col)
              && !qrcode.isDark(row + 1, col)
              &&  qrcode.isDark(row + 2, col)
              &&  qrcode.isDark(row + 3, col)
              &&  qrcode.isDark(row + 4, col)
              && !qrcode.isDark(row + 5, col)
              &&  qrcode.isDark(row + 6, col) ) {
            lostPoint += 40;
          }
        }
      }

      // LEVEL4

      var darkCount = 0;

      for (var col = 0; col < moduleCount; col += 1) {
        for (var row = 0; row < moduleCount; row += 1) {
          if (qrcode.isDark(row, col) ) {
            darkCount += 1;
          }
        }
      }

      var ratio = Math.abs(100 * darkCount / moduleCount / moduleCount - 50) / 5;
      lostPoint += ratio * 10;

      return lostPoint;
    };

    return _this;
  }();

  //---------------------------------------------------------------------
  // QRMath
  //---------------------------------------------------------------------

  var QRMath = function() {

    var EXP_TABLE = new Array(256);
    var LOG_TABLE = new Array(256);

    // initialize tables
    for (var i = 0; i < 8; i += 1) {
      EXP_TABLE[i] = 1 << i;
    }
    for (var i = 8; i < 256; i += 1) {
      EXP_TABLE[i] = EXP_TABLE[i - 4]
        ^ EXP_TABLE[i - 5]
        ^ EXP_TABLE[i - 6]
        ^ EXP_TABLE[i - 8];
    }
    for (var i = 0; i < 255; i += 1) {
      LOG_TABLE[EXP_TABLE[i] ] = i;
    }

    var _this = {};

    _this.glog = function(n) {

      if (n < 1) {
        throw 'glog(' + n + ')';
      }

      return LOG_TABLE[n];
    };

    _this.gexp = function(n) {

      while (n < 0) {
        n += 255;
      }

      while (n >= 256) {
        n -= 255;
      }

      return EXP_TABLE[n];
    };

    return _this;
  }();

  //---------------------------------------------------------------------
  // qrPolynomial
  //---------------------------------------------------------------------

  function qrPolynomial(num, shift) {

    if (typeof num.length == 'undefined') {
      throw num.length + '/' + shift;
    }

    var _num = function() {
      var offset = 0;
      while (offset < num.length && num[offset] == 0) {
        offset += 1;
      }
      var _num = new Array(num.length - offset + shift);
      for (var i = 0; i < num.length - offset; i += 1) {
        _num[i] = num[i + offset];
      }
      return _num;
    }();

    var _this = {};

    _this.getAt = function(index) {
      return _num[index];
    };

    _this.getLength = function() {
      return _num.length;
    };

    _this.multiply = function(e) {

      var num = new Array(_this.getLength() + e.getLength() - 1);

      for (var i = 0; i < _this.getLength(); i += 1) {
        for (var j = 0; j < e.getLength(); j += 1) {
          num[i + j] ^= QRMath.gexp(QRMath.glog(_this.getAt(i) ) + QRMath.glog(e.getAt(j) ) );
        }
      }

      return qrPolynomial(num, 0);
    };

    _this.mod = function(e) {

      if (_this.getLength() - e.getLength() < 0) {
        return _this;
      }

      var ratio = QRMath.glog(_this.getAt(0) ) - QRMath.glog(e.getAt(0) );

      var num = new Array(_this.getLength() );
      for (var i = 0; i < _this.getLength(); i += 1) {
        num[i] = _this.getAt(i);
      }

      for (var i = 0; i < e.getLength(); i += 1) {
        num[i] ^= QRMath.gexp(QRMath.glog(e.getAt(i) ) + ratio);
      }

      // recursive call
      return qrPolynomial(num, 0).mod(e);
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // QRRSBlock
  //---------------------------------------------------------------------

  var QRRSBlock = function() {

    var RS_BLOCK_TABLE = [

      // L
      // M
      // Q
      // H

      // 1
      [1, 26, 19],
      [1, 26, 16],
      [1, 26, 13],
      [1, 26, 9],

      // 2
      [1, 44, 34],
      [1, 44, 28],
      [1, 44, 22],
      [1, 44, 16],

      // 3
      [1, 70, 55],
      [1, 70, 44],
      [2, 35, 17],
      [2, 35, 13],

      // 4
      [1, 100, 80],
      [2, 50, 32],
      [2, 50, 24],
      [4, 25, 9],

      // 5
      [1, 134, 108],
      [2, 67, 43],
      [2, 33, 15, 2, 34, 16],
      [2, 33, 11, 2, 34, 12],

      // 6
      [2, 86, 68],
      [4, 43, 27],
      [4, 43, 19],
      [4, 43, 15],

      // 7
      [2, 98, 78],
      [4, 49, 31],
      [2, 32, 14, 4, 33, 15],
      [4, 39, 13, 1, 40, 14],

      // 8
      [2, 121, 97],
      [2, 60, 38, 2, 61, 39],
      [4, 40, 18, 2, 41, 19],
      [4, 40, 14, 2, 41, 15],

      // 9
      [2, 146, 116],
      [3, 58, 36, 2, 59, 37],
      [4, 36, 16, 4, 37, 17],
      [4, 36, 12, 4, 37, 13],

      // 10
      [2, 86, 68, 2, 87, 69],
      [4, 69, 43, 1, 70, 44],
      [6, 43, 19, 2, 44, 20],
      [6, 43, 15, 2, 44, 16],

      // 11
      [4, 101, 81],
      [1, 80, 50, 4, 81, 51],
      [4, 50, 22, 4, 51, 23],
      [3, 36, 12, 8, 37, 13],

      // 12
      [2, 116, 92, 2, 117, 93],
      [6, 58, 36, 2, 59, 37],
      [4, 46, 20, 6, 47, 21],
      [7, 42, 14, 4, 43, 15],

      // 13
      [4, 133, 107],
      [8, 59, 37, 1, 60, 38],
      [8, 44, 20, 4, 45, 21],
      [12, 33, 11, 4, 34, 12],

      // 14
      [3, 145, 115, 1, 146, 116],
      [4, 64, 40, 5, 65, 41],
      [11, 36, 16, 5, 37, 17],
      [11, 36, 12, 5, 37, 13],

      // 15
      [5, 109, 87, 1, 110, 88],
      [5, 65, 41, 5, 66, 42],
      [5, 54, 24, 7, 55, 25],
      [11, 36, 12, 7, 37, 13],

      // 16
      [5, 122, 98, 1, 123, 99],
      [7, 73, 45, 3, 74, 46],
      [15, 43, 19, 2, 44, 20],
      [3, 45, 15, 13, 46, 16],

      // 17
      [1, 135, 107, 5, 136, 108],
      [10, 74, 46, 1, 75, 47],
      [1, 50, 22, 15, 51, 23],
      [2, 42, 14, 17, 43, 15],

      // 18
      [5, 150, 120, 1, 151, 121],
      [9, 69, 43, 4, 70, 44],
      [17, 50, 22, 1, 51, 23],
      [2, 42, 14, 19, 43, 15],

      // 19
      [3, 141, 113, 4, 142, 114],
      [3, 70, 44, 11, 71, 45],
      [17, 47, 21, 4, 48, 22],
      [9, 39, 13, 16, 40, 14],

      // 20
      [3, 135, 107, 5, 136, 108],
      [3, 67, 41, 13, 68, 42],
      [15, 54, 24, 5, 55, 25],
      [15, 43, 15, 10, 44, 16],

      // 21
      [4, 144, 116, 4, 145, 117],
      [17, 68, 42],
      [17, 50, 22, 6, 51, 23],
      [19, 46, 16, 6, 47, 17],

      // 22
      [2, 139, 111, 7, 140, 112],
      [17, 74, 46],
      [7, 54, 24, 16, 55, 25],
      [34, 37, 13],

      // 23
      [4, 151, 121, 5, 152, 122],
      [4, 75, 47, 14, 76, 48],
      [11, 54, 24, 14, 55, 25],
      [16, 45, 15, 14, 46, 16],

      // 24
      [6, 147, 117, 4, 148, 118],
      [6, 73, 45, 14, 74, 46],
      [11, 54, 24, 16, 55, 25],
      [30, 46, 16, 2, 47, 17],

      // 25
      [8, 132, 106, 4, 133, 107],
      [8, 75, 47, 13, 76, 48],
      [7, 54, 24, 22, 55, 25],
      [22, 45, 15, 13, 46, 16],

      // 26
      [10, 142, 114, 2, 143, 115],
      [19, 74, 46, 4, 75, 47],
      [28, 50, 22, 6, 51, 23],
      [33, 46, 16, 4, 47, 17],

      // 27
      [8, 152, 122, 4, 153, 123],
      [22, 73, 45, 3, 74, 46],
      [8, 53, 23, 26, 54, 24],
      [12, 45, 15, 28, 46, 16],

      // 28
      [3, 147, 117, 10, 148, 118],
      [3, 73, 45, 23, 74, 46],
      [4, 54, 24, 31, 55, 25],
      [11, 45, 15, 31, 46, 16],

      // 29
      [7, 146, 116, 7, 147, 117],
      [21, 73, 45, 7, 74, 46],
      [1, 53, 23, 37, 54, 24],
      [19, 45, 15, 26, 46, 16],

      // 30
      [5, 145, 115, 10, 146, 116],
      [19, 75, 47, 10, 76, 48],
      [15, 54, 24, 25, 55, 25],
      [23, 45, 15, 25, 46, 16],

      // 31
      [13, 145, 115, 3, 146, 116],
      [2, 74, 46, 29, 75, 47],
      [42, 54, 24, 1, 55, 25],
      [23, 45, 15, 28, 46, 16],

      // 32
      [17, 145, 115],
      [10, 74, 46, 23, 75, 47],
      [10, 54, 24, 35, 55, 25],
      [19, 45, 15, 35, 46, 16],

      // 33
      [17, 145, 115, 1, 146, 116],
      [14, 74, 46, 21, 75, 47],
      [29, 54, 24, 19, 55, 25],
      [11, 45, 15, 46, 46, 16],

      // 34
      [13, 145, 115, 6, 146, 116],
      [14, 74, 46, 23, 75, 47],
      [44, 54, 24, 7, 55, 25],
      [59, 46, 16, 1, 47, 17],

      // 35
      [12, 151, 121, 7, 152, 122],
      [12, 75, 47, 26, 76, 48],
      [39, 54, 24, 14, 55, 25],
      [22, 45, 15, 41, 46, 16],

      // 36
      [6, 151, 121, 14, 152, 122],
      [6, 75, 47, 34, 76, 48],
      [46, 54, 24, 10, 55, 25],
      [2, 45, 15, 64, 46, 16],

      // 37
      [17, 152, 122, 4, 153, 123],
      [29, 74, 46, 14, 75, 47],
      [49, 54, 24, 10, 55, 25],
      [24, 45, 15, 46, 46, 16],

      // 38
      [4, 152, 122, 18, 153, 123],
      [13, 74, 46, 32, 75, 47],
      [48, 54, 24, 14, 55, 25],
      [42, 45, 15, 32, 46, 16],

      // 39
      [20, 147, 117, 4, 148, 118],
      [40, 75, 47, 7, 76, 48],
      [43, 54, 24, 22, 55, 25],
      [10, 45, 15, 67, 46, 16],

      // 40
      [19, 148, 118, 6, 149, 119],
      [18, 75, 47, 31, 76, 48],
      [34, 54, 24, 34, 55, 25],
      [20, 45, 15, 61, 46, 16]
    ];

    var qrRSBlock = function(totalCount, dataCount) {
      var _this = {};
      _this.totalCount = totalCount;
      _this.dataCount = dataCount;
      return _this;
    };

    var _this = {};

    var getRsBlockTable = function(typeNumber, errorCorrectionLevel) {

      switch(errorCorrectionLevel) {
      case QRErrorCorrectionLevel.L :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 0];
      case QRErrorCorrectionLevel.M :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 1];
      case QRErrorCorrectionLevel.Q :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 2];
      case QRErrorCorrectionLevel.H :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 3];
      default :
        return undefined;
      }
    };

    _this.getRSBlocks = function(typeNumber, errorCorrectionLevel) {

      var rsBlock = getRsBlockTable(typeNumber, errorCorrectionLevel);

      if (typeof rsBlock == 'undefined') {
        throw 'bad rs block @ typeNumber:' + typeNumber +
            '/errorCorrectionLevel:' + errorCorrectionLevel;
      }

      var length = rsBlock.length / 3;

      var list = [];

      for (var i = 0; i < length; i += 1) {

        var count = rsBlock[i * 3 + 0];
        var totalCount = rsBlock[i * 3 + 1];
        var dataCount = rsBlock[i * 3 + 2];

        for (var j = 0; j < count; j += 1) {
          list.push(qrRSBlock(totalCount, dataCount) );
        }
      }

      return list;
    };

    return _this;
  }();

  //---------------------------------------------------------------------
  // qrBitBuffer
  //---------------------------------------------------------------------

  var qrBitBuffer = function() {

    var _buffer = [];
    var _length = 0;

    var _this = {};

    _this.getBuffer = function() {
      return _buffer;
    };

    _this.getAt = function(index) {
      var bufIndex = Math.floor(index / 8);
      return ( (_buffer[bufIndex] >>> (7 - index % 8) ) & 1) == 1;
    };

    _this.put = function(num, length) {
      for (var i = 0; i < length; i += 1) {
        _this.putBit( ( (num >>> (length - i - 1) ) & 1) == 1);
      }
    };

    _this.getLengthInBits = function() {
      return _length;
    };

    _this.putBit = function(bit) {

      var bufIndex = Math.floor(_length / 8);
      if (_buffer.length <= bufIndex) {
        _buffer.push(0);
      }

      if (bit) {
        _buffer[bufIndex] |= (0x80 >>> (_length % 8) );
      }

      _length += 1;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qrNumber
  //---------------------------------------------------------------------

  var qrNumber = function(data) {

    var _mode = QRMode.MODE_NUMBER;
    var _data = data;

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return _data.length;
    };

    _this.write = function(buffer) {

      var data = _data;

      var i = 0;

      while (i + 2 < data.length) {
        buffer.put(strToNum(data.substring(i, i + 3) ), 10);
        i += 3;
      }

      if (i < data.length) {
        if (data.length - i == 1) {
          buffer.put(strToNum(data.substring(i, i + 1) ), 4);
        } else if (data.length - i == 2) {
          buffer.put(strToNum(data.substring(i, i + 2) ), 7);
        }
      }
    };

    var strToNum = function(s) {
      var num = 0;
      for (var i = 0; i < s.length; i += 1) {
        num = num * 10 + chatToNum(s.charAt(i) );
      }
      return num;
    };

    var chatToNum = function(c) {
      if ('0' <= c && c <= '9') {
        return c.charCodeAt(0) - '0'.charCodeAt(0);
      }
      throw 'illegal char :' + c;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qrAlphaNum
  //---------------------------------------------------------------------

  var qrAlphaNum = function(data) {

    var _mode = QRMode.MODE_ALPHA_NUM;
    var _data = data;

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return _data.length;
    };

    _this.write = function(buffer) {

      var s = _data;

      var i = 0;

      while (i + 1 < s.length) {
        buffer.put(
          getCode(s.charAt(i) ) * 45 +
          getCode(s.charAt(i + 1) ), 11);
        i += 2;
      }

      if (i < s.length) {
        buffer.put(getCode(s.charAt(i) ), 6);
      }
    };

    var getCode = function(c) {

      if ('0' <= c && c <= '9') {
        return c.charCodeAt(0) - '0'.charCodeAt(0);
      } else if ('A' <= c && c <= 'Z') {
        return c.charCodeAt(0) - 'A'.charCodeAt(0) + 10;
      } else {
        switch (c) {
        case ' ' : return 36;
        case '$' : return 37;
        case '%' : return 38;
        case '*' : return 39;
        case '+' : return 40;
        case '-' : return 41;
        case '.' : return 42;
        case '/' : return 43;
        case ':' : return 44;
        default :
          throw 'illegal char :' + c;
        }
      }
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qr8BitByte
  //---------------------------------------------------------------------

  var qr8BitByte = function(data) {

    var _mode = QRMode.MODE_8BIT_BYTE;
    var _data = data;
    var _bytes = qrcode.stringToBytes(data);

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return _bytes.length;
    };

    _this.write = function(buffer) {
      for (var i = 0; i < _bytes.length; i += 1) {
        buffer.put(_bytes[i], 8);
      }
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qrKanji
  //---------------------------------------------------------------------

  var qrKanji = function(data) {

    var _mode = QRMode.MODE_KANJI;
    var _data = data;

    var stringToBytes = qrcode.stringToBytesFuncs['SJIS'];
    if (!stringToBytes) {
      throw 'sjis not supported.';
    }
    !function(c, code) {
      // self test for sjis support.
      var test = stringToBytes(c);
      if (test.length != 2 || ( (test[0] << 8) | test[1]) != code) {
        throw 'sjis not supported.';
      }
    }('\u53cb', 0x9746);

    var _bytes = stringToBytes(data);

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return ~~(_bytes.length / 2);
    };

    _this.write = function(buffer) {

      var data = _bytes;

      var i = 0;

      while (i + 1 < data.length) {

        var c = ( (0xff & data[i]) << 8) | (0xff & data[i + 1]);

        if (0x8140 <= c && c <= 0x9FFC) {
          c -= 0x8140;
        } else if (0xE040 <= c && c <= 0xEBBF) {
          c -= 0xC140;
        } else {
          throw 'illegal char at ' + (i + 1) + '/' + c;
        }

        c = ( (c >>> 8) & 0xff) * 0xC0 + (c & 0xff);

        buffer.put(c, 13);

        i += 2;
      }

      if (i < data.length) {
        throw 'illegal char at ' + (i + 1);
      }
    };

    return _this;
  };

  //=====================================================================
  // GIF Support etc.
  //

  //---------------------------------------------------------------------
  // byteArrayOutputStream
  //---------------------------------------------------------------------

  var byteArrayOutputStream = function() {

    var _bytes = [];

    var _this = {};

    _this.writeByte = function(b) {
      _bytes.push(b & 0xff);
    };

    _this.writeShort = function(i) {
      _this.writeByte(i);
      _this.writeByte(i >>> 8);
    };

    _this.writeBytes = function(b, off, len) {
      off = off || 0;
      len = len || b.length;
      for (var i = 0; i < len; i += 1) {
        _this.writeByte(b[i + off]);
      }
    };

    _this.writeString = function(s) {
      for (var i = 0; i < s.length; i += 1) {
        _this.writeByte(s.charCodeAt(i) );
      }
    };

    _this.toByteArray = function() {
      return _bytes;
    };

    _this.toString = function() {
      var s = '';
      s += '[';
      for (var i = 0; i < _bytes.length; i += 1) {
        if (i > 0) {
          s += ',';
        }
        s += _bytes[i];
      }
      s += ']';
      return s;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // base64EncodeOutputStream
  //---------------------------------------------------------------------

  var base64EncodeOutputStream = function() {

    var _buffer = 0;
    var _buflen = 0;
    var _length = 0;
    var _base64 = '';

    var _this = {};

    var writeEncoded = function(b) {
      _base64 += String.fromCharCode(encode(b & 0x3f) );
    };

    var encode = function(n) {
      if (n < 0) {
        // error.
      } else if (n < 26) {
        return 0x41 + n;
      } else if (n < 52) {
        return 0x61 + (n - 26);
      } else if (n < 62) {
        return 0x30 + (n - 52);
      } else if (n == 62) {
        return 0x2b;
      } else if (n == 63) {
        return 0x2f;
      }
      throw 'n:' + n;
    };

    _this.writeByte = function(n) {

      _buffer = (_buffer << 8) | (n & 0xff);
      _buflen += 8;
      _length += 1;

      while (_buflen >= 6) {
        writeEncoded(_buffer >>> (_buflen - 6) );
        _buflen -= 6;
      }
    };

    _this.flush = function() {

      if (_buflen > 0) {
        writeEncoded(_buffer << (6 - _buflen) );
        _buffer = 0;
        _buflen = 0;
      }

      if (_length % 3 != 0) {
        // padding
        var padlen = 3 - _length % 3;
        for (var i = 0; i < padlen; i += 1) {
          _base64 += '=';
        }
      }
    };

    _this.toString = function() {
      return _base64;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // base64DecodeInputStream
  //---------------------------------------------------------------------

  var base64DecodeInputStream = function(str) {

    var _str = str;
    var _pos = 0;
    var _buffer = 0;
    var _buflen = 0;

    var _this = {};

    _this.read = function() {

      while (_buflen < 8) {

        if (_pos >= _str.length) {
          if (_buflen == 0) {
            return -1;
          }
          throw 'unexpected end of file./' + _buflen;
        }

        var c = _str.charAt(_pos);
        _pos += 1;

        if (c == '=') {
          _buflen = 0;
          return -1;
        } else if (c.match(/^\s$/) ) {
          // ignore if whitespace.
          continue;
        }

        _buffer = (_buffer << 6) | decode(c.charCodeAt(0) );
        _buflen += 6;
      }

      var n = (_buffer >>> (_buflen - 8) ) & 0xff;
      _buflen -= 8;
      return n;
    };

    var decode = function(c) {
      if (0x41 <= c && c <= 0x5a) {
        return c - 0x41;
      } else if (0x61 <= c && c <= 0x7a) {
        return c - 0x61 + 26;
      } else if (0x30 <= c && c <= 0x39) {
        return c - 0x30 + 52;
      } else if (c == 0x2b) {
        return 62;
      } else if (c == 0x2f) {
        return 63;
      } else {
        throw 'c:' + c;
      }
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // gifImage (B/W)
  //---------------------------------------------------------------------

  var gifImage = function(width, height) {

    var _width = width;
    var _height = height;
    var _data = new Array(width * height);

    var _this = {};

    _this.setPixel = function(x, y, pixel) {
      _data[y * _width + x] = pixel;
    };

    _this.write = function(out) {

      //---------------------------------
      // GIF Signature

      out.writeString('GIF87a');

      //---------------------------------
      // Screen Descriptor

      out.writeShort(_width);
      out.writeShort(_height);

      out.writeByte(0x80); // 2bit
      out.writeByte(0);
      out.writeByte(0);

      //---------------------------------
      // Global Color Map

      // black
      out.writeByte(0x00);
      out.writeByte(0x00);
      out.writeByte(0x00);

      // white
      out.writeByte(0xff);
      out.writeByte(0xff);
      out.writeByte(0xff);

      //---------------------------------
      // Image Descriptor

      out.writeString(',');
      out.writeShort(0);
      out.writeShort(0);
      out.writeShort(_width);
      out.writeShort(_height);
      out.writeByte(0);

      //---------------------------------
      // Local Color Map

      //---------------------------------
      // Raster Data

      var lzwMinCodeSize = 2;
      var raster = getLZWRaster(lzwMinCodeSize);

      out.writeByte(lzwMinCodeSize);

      var offset = 0;

      while (raster.length - offset > 255) {
        out.writeByte(255);
        out.writeBytes(raster, offset, 255);
        offset += 255;
      }

      out.writeByte(raster.length - offset);
      out.writeBytes(raster, offset, raster.length - offset);
      out.writeByte(0x00);

      //---------------------------------
      // GIF Terminator
      out.writeString(';');
    };

    var bitOutputStream = function(out) {

      var _out = out;
      var _bitLength = 0;
      var _bitBuffer = 0;

      var _this = {};

      _this.write = function(data, length) {

        if ( (data >>> length) != 0) {
          throw 'length over';
        }

        while (_bitLength + length >= 8) {
          _out.writeByte(0xff & ( (data << _bitLength) | _bitBuffer) );
          length -= (8 - _bitLength);
          data >>>= (8 - _bitLength);
          _bitBuffer = 0;
          _bitLength = 0;
        }

        _bitBuffer = (data << _bitLength) | _bitBuffer;
        _bitLength = _bitLength + length;
      };

      _this.flush = function() {
        if (_bitLength > 0) {
          _out.writeByte(_bitBuffer);
        }
      };

      return _this;
    };

    var getLZWRaster = function(lzwMinCodeSize) {

      var clearCode = 1 << lzwMinCodeSize;
      var endCode = (1 << lzwMinCodeSize) + 1;
      var bitLength = lzwMinCodeSize + 1;

      // Setup LZWTable
      var table = lzwTable();

      for (var i = 0; i < clearCode; i += 1) {
        table.add(String.fromCharCode(i) );
      }
      table.add(String.fromCharCode(clearCode) );
      table.add(String.fromCharCode(endCode) );

      var byteOut = byteArrayOutputStream();
      var bitOut = bitOutputStream(byteOut);

      // clear code
      bitOut.write(clearCode, bitLength);

      var dataIndex = 0;

      var s = String.fromCharCode(_data[dataIndex]);
      dataIndex += 1;

      while (dataIndex < _data.length) {

        var c = String.fromCharCode(_data[dataIndex]);
        dataIndex += 1;

        if (table.contains(s + c) ) {

          s = s + c;

        } else {

          bitOut.write(table.indexOf(s), bitLength);

          if (table.size() < 0xfff) {

            if (table.size() == (1 << bitLength) ) {
              bitLength += 1;
            }

            table.add(s + c);
          }

          s = c;
        }
      }

      bitOut.write(table.indexOf(s), bitLength);

      // end code
      bitOut.write(endCode, bitLength);

      bitOut.flush();

      return byteOut.toByteArray();
    };

    var lzwTable = function() {

      var _map = {};
      var _size = 0;

      var _this = {};

      _this.add = function(key) {
        if (_this.contains(key) ) {
          throw 'dup key:' + key;
        }
        _map[key] = _size;
        _size += 1;
      };

      _this.size = function() {
        return _size;
      };

      _this.indexOf = function(key) {
        return _map[key];
      };

      _this.contains = function(key) {
        return typeof _map[key] != 'undefined';
      };

      return _this;
    };

    return _this;
  };

  var createDataURL = function(width, height, getPixel) {
    var gif = gifImage(width, height);
    for (var y = 0; y < height; y += 1) {
      for (var x = 0; x < width; x += 1) {
        gif.setPixel(x, y, getPixel(x, y) );
      }
    }

    var b = byteArrayOutputStream();
    gif.write(b);

    var base64 = base64EncodeOutputStream();
    var bytes = b.toByteArray();
    for (var i = 0; i < bytes.length; i += 1) {
      base64.writeByte(bytes[i]);
    }
    base64.flush();

    return 'data:image/gif;base64,' + base64;
  };

  //---------------------------------------------------------------------
  // returns qrcode function.

  return qrcode;
}();

// multibyte support
!function() {

  qrcode.stringToBytesFuncs['UTF-8'] = function(s) {
    // http://stackoverflow.com/questions/18729405/how-to-convert-utf8-string-to-byte-array
    function toUTF8Array(str) {
      var utf8 = [];
      for (var i=0; i < str.length; i++) {
        var charcode = str.charCodeAt(i);
        if (charcode < 0x80) utf8.push(charcode);
        else if (charcode < 0x800) {
          utf8.push(0xc0 | (charcode >> 6),
              0x80 | (charcode & 0x3f));
        }
        else if (charcode < 0xd800 || charcode >= 0xe000) {
          utf8.push(0xe0 | (charcode >> 12),
              0x80 | ((charcode>>6) & 0x3f),
              0x80 | (charcode & 0x3f));
        }
        // surrogate pair
        else {
          i++;
          // UTF-16 encodes 0x10000-0x10FFFF by
          // subtracting 0x10000 and splitting the
          // 20 bits of 0x0-0xFFFFF into two halves
          charcode = 0x10000 + (((charcode & 0x3ff)<<10)
            | (str.charCodeAt(i) & 0x3ff));
          utf8.push(0xf0 | (charcode >>18),
              0x80 | ((charcode>>12) & 0x3f),
              0x80 | ((charcode>>6) & 0x3f),
              0x80 | (charcode & 0x3f));
        }
      }
      return utf8;
    }
    return toUTF8Array(s);
  };

}();

(function (factory) {
  if (typeof define === 'function' && define.amd) {
      define([], factory);
  } else if (typeof exports === 'object') {
      module.exports = factory();
  }
}(function () {
    return qrcode;
}));

return qrcode;
})();
function qrSvg(text){ const qr=qrcodeLib(0,'M'); qr.addData(String(text)); qr.make(); return qr.createSvgTag({cellSize:6,margin:8,scalable:true}); }

// ---------- 管理页 ----------
const ADMIN_HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>网盘解析</title><style>
body{margin:0;background:#2b2f36;color:#eee;font-family:system-ui,sans-serif;padding:20px}
.card{max-width:760px;margin:16px auto;background:#383d46;border-radius:16px;padding:22px}
h1{font-size:24px}.st{font-size:17px;line-height:1.9}.ok{color:#4ade80}.no{color:#fbbf24}
.qrs{display:flex;gap:16px;flex-wrap:wrap}.qr{flex:1;min-width:260px;text-align:center;background:#2f333b;border-radius:14px;padding:16px}
.qr h2{font-size:20px;margin:4px 0 10px}.qr svg{background:#fff;padding:12px;border-radius:12px;width:240px;height:240px}
.qr .msg{font-size:16px;min-height:24px;margin-top:10px}
.qr button{padding:10px 18px;font-size:16px;border:0;border-radius:10px;background:#7c6cf0;color:#fff;margin-top:8px}
</style></head><body>
<div class="card"><h1>网盘解析 · 扫码绑定</h1>
<div class="st" id="status">读取中…</div>
<div class="qrs">
<div class="qr"><h2>阿里云盘</h2><div id="box-ali">正在出二维码…</div><div class="msg" id="msg-ali"></div><button onclick="startQr('ali')">刷新二维码</button></div>
<div class="qr"><h2>夸克网盘</h2><div id="box-quark">正在出二维码…</div><div class="msg" id="msg-quark"></div><button onclick="startQr('quark')">刷新二维码</button></div>
</div>
<p style="color:#bbb">两个码都在这页，用对应 App 分别扫一扫、手机上确认登录。过期会自动刷新。凭证只存在你自己的服务器里，过期了回来重新扫。</p></div>
<script>
var timers={};
function msg(drive,t){document.getElementById('msg-'+drive).textContent=t;}
function name(drive){return drive==='ali'?'阿里云盘':'夸克';}
function startQr(drive){msg(drive,'正在出二维码…');
 fetch('/api/qr/start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({drive:drive})})
 .then(function(r){return r.json()}).then(function(d){
  if(d.error||!d.svg){msg(drive,'出码失败：'+(d.error||'没拿到二维码')+'，点刷新重试');return;}
  document.getElementById('box-'+drive).innerHTML=d.svg;
  msg(drive,'用'+name(drive)+' App 扫码并确认');
  clearInterval(timers[drive]);
  timers[drive]=setInterval(function(){
   fetch('/api/qr/poll',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({drive:drive,params:d.params})})
   .then(function(r){return r.json()}).then(function(p){
    if(p.state==='scanned')msg(drive,'已扫码，手机上点确认');
    else if(p.state==='done'){clearInterval(timers[drive]);msg(drive,'绑定成功！');document.getElementById('box-'+drive).innerHTML='<p class="ok" style="font-size:22px">已绑定</p>';loadStatus(false);}
    else if(p.state==='expired'){clearInterval(timers[drive]);msg(drive,'二维码过期，自动刷新…');startQr(drive);}
    else if(p.error){clearInterval(timers[drive]);msg(drive,p.error);}
   }).catch(function(){});
  },2000);
 }).catch(function(e){msg(drive,'出码失败：'+e.message+'，点刷新重试');});}
function loadStatus(auto){fetch('/api/status').then(function(r){return r.json()}).then(function(d){
 document.getElementById('status').innerHTML=
 '阿里云盘：'+(d.ali?'<span class="ok">已绑定</span>':'<span class="no">未绑定</span>')+'<br>'+
 '夸克网盘：'+(d.quark?'<span class="ok">已绑定</span>':'<span class="no">未绑定</span>');
 if(auto){ if(d.ali){document.getElementById('box-ali').innerHTML='<p class="ok" style="font-size:22px">已绑定</p>';}else startQr('ali');
  if(d.quark){document.getElementById('box-quark').innerHTML='<p class="ok" style="font-size:22px">已绑定</p>';}else startQr('quark'); }
}).catch(function(e){startQr('ali');startQr('quark');});}
loadStatus(true);
</script></body></html>`;

// ?t= 只在 /admin 入口认（采集站后台签的 1 小时链接），认完种 Cookie 并 302 去掉地址栏里的 t；
// /api/* 只认 Cookie（2027-01 安全修：签名不再留在浏览历史/Referer 里）。
async function adminSessionOk(env, req, url, allowQuery) {
  if (!env.PAN_SIGN_KEY) return false;
  const t = allowQuery ? (url.searchParams.get('t') || '') : '';
  const cookie = (req.headers.get('Cookie') || '').match(/pan_admin=([^;]+)/);
  const raw = t || (cookie && decodeURIComponent(cookie[1])) || '';
  const dot = raw.lastIndexOf('.');
  if (dot < 0) return false;
  const exp = parseInt(raw.slice(0, dot), 10);
  if (!exp || exp < Math.floor(Date.now() / 1000)) return false;
  const expect = (await hmacHex(env.PAN_SIGN_KEY, 'panadmin.' + exp)).slice(0, 32);
  return timingSafeEqual(raw.slice(dot + 1), expect);
}

// ---------- 播放 ----------
const directCache = new Map();
async function resolveDirect(env, shareUrl, f, ft, mode) {
  const key = shareUrl + '|' + f + '|' + (mode || '');
  const hit = directCache.get(key);
  if (hit && Date.now() - hit.at < 20 * 60000) return hit.v;
  let v;
  if (/quark\.cn/.test(shareUrl)) v = await quarkDirect(env, shareUrl, f, ft, mode);
  else if (/alipan|aliyundrive/.test(shareUrl)) v = await aliDirect(env, shareUrl, f);
  else throw new Error('不支持的网盘链接');
  directCache.set(key, { at: Date.now(), v });
  return v;
}
async function handlePlay(env, req, url) {
  const u = url.searchParams.get('u') || '';
  const f = url.searchParams.get('f') || '';
  const ft = url.searchParams.get('ft') || '';
  const exp = parseInt(url.searchParams.get('exp') || '0', 10);
  const sig = url.searchParams.get('sig') || '';
  const mode = url.searchParams.get('m') || '';
  if (!env.PAN_SIGN_KEY || exp < Math.floor(Date.now() / 1000)) return new Response('链接过期', { status: 401 });
  const expect = (await hmacHex(env.PAN_SIGN_KEY, `pan.play.${u}.${f}.${ft}.${exp}.${mode}`)).slice(0, 32);
  const expectOld = mode ? '' : (await hmacHex(env.PAN_SIGN_KEY, `pan.play.${u}.${f}.${ft}.${exp}`)).slice(0, 32);
  if (!timingSafeEqual(sig, expect) && !timingSafeEqual(sig, expectOld)) return new Response('签名不对', { status: 401 });
  let shareUrl = '';
  try { shareUrl = b64urlDecode(u); } catch { return new Response('链接不对', { status: 400 }); }
  let direct;
  try { direct = await resolveDirect(env, shareUrl, f, ft, mode); }
  catch (e) { return new Response(String(e.message || e), { status: 502, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }); }
  if (direct.m3u8) {
    const r0 = await fetch(direct.url, { headers: direct.headers, redirect: 'follow' });
    if (!r0.ok) return new Response('预览列表拉取失败 ' + r0.status, { status: 502 });
    const text = await r0.text();
    const base = r0.url || direct.url;
    const outText = text.split('\n').map(line => {
      const t = line.trim();
      if (!t || t.startsWith('#') || /^https?:\/\//i.test(t)) return line;
      // 手动拼接，别用 URL 构造器——它会编码 {} 等字符，弄坏 OSS 签名
      if (t.startsWith('//')) return 'https:' + t;
      if (t.startsWith('/')) { const m = base.match(/^https?:\/\/[^/]+/); return (m ? m[0] : '') + t; }
      return base.slice(0, base.lastIndexOf('/') + 1) + t;
    }).join('\n');
    return new Response(req.method === 'HEAD' ? null : outText, { headers: { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store', 'X-Pan-Dbg': (direct.dbg || '').slice(0, 500) } });
  }
  const headers = { ...direct.headers };
  const range = req.headers.get('Range');
  if (range) headers.Range = range;
  const ifRange = req.headers.get('If-Range'); if (ifRange) headers['If-Range'] = ifRange;
  let upstream = await fetch(direct.url, { headers, redirect: 'follow' });
  if ((upstream.status === 403 || upstream.status === 410) && directCache.has(shareUrl + '|' + f + '|' + mode)) {
    directCache.delete(shareUrl + '|' + f + '|' + mode);
    try {
      direct = await resolveDirect(env, shareUrl, f, ft, mode);
      const h2 = { ...direct.headers }; if (range) h2.Range = range;
      upstream = await fetch(direct.url, { headers: h2, redirect: 'follow' });
    } catch {}
  }
  const out = new Headers();
  for (const k of ['Content-Type', 'Content-Length', 'Content-Range', 'Accept-Ranges', 'ETag', 'Last-Modified']) {
    const v = upstream.headers.get(k); if (v) out.set(k, v);
  }
  if (!out.get('Content-Type')) out.set('Content-Type', 'video/x-matroska');
  out.set('Accept-Ranges', out.get('Accept-Ranges') || 'bytes');
  out.set('Cache-Control', 'no-store');
  return new Response(req.method === 'HEAD' ? null : upstream.body, { status: upstream.status, headers: out });
}
async function handleList(env, url) {
  const u = url.searchParams.get('u') || '';
  const exp = parseInt(url.searchParams.get('exp') || '0', 10);
  const sig = url.searchParams.get('sig') || '';
  if (!env.PAN_SIGN_KEY || exp < Math.floor(Date.now() / 1000)) return json({ error: 'expired' }, 401);
  const expect = (await hmacHex(env.PAN_SIGN_KEY, `pan.list.${u}.${exp}`)).slice(0, 32);
  if (!timingSafeEqual(sig, expect)) return json({ error: 'bad sig' }, 401);
  let shareUrl = '';
  try { shareUrl = b64urlDecode(u); } catch { return json({ error: 'bad url' }, 400); }
  const cacheKey = new Request('https://pan-list-cache.invalid/v2?u=' + u);
  try {
    const hit = await caches.default.match(cacheKey);
    if (hit) { const d = await hit.json(); return d.error ? json(d, 502) : json(d); }
  } catch {}
  try {
    const r = /quark\.cn/.test(shareUrl) ? await quarkList(env, shareUrl, false, true) : await aliList(env, shareUrl, true);
    const out = { files: (r.files || []).slice(0, 100) };
    try { await caches.default.put(cacheKey, new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=' + (r.files.length ? 21600 : 600) } })); } catch {}
    return json(out);
  } catch (e) {
    const msg = String(e.message || e);
    // 死分享明确标记 dead，采集站据此藏线（失效/取消/不存在/提取码不对）；其余算临时失败
    const dead = /取消|不存在|过期|失效|提取码不对|share.*(cancel|expired|not.?found)/i.test(msg);
    const out = { error: msg, dead };
    try { await caches.default.put(cacheKey, new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=' + (dead ? 3600 : 60) } })); } catch {}
    return json(out, 502);
  }
}

export default {
  async scheduled(event, env) {
    try { await quarkCleanup(env, await quarkCookie(env), { keep: 0, max_age_h: 24, max_gb: 8 }); } catch {}
  },
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname;
    try {
      if (path === '/' || path === '/health') return json({ ok: true, service: 'zxys-pan' });
      if (path === '/api/list') return await handleList(env, url);
      if (/^\/play(\.[a-z0-9]+)?$/i.test(path)) return await handlePlay(env, req, url);
      if (path === '/admin') {
        if (!(await adminSessionOk(env, req, url, true))) {
          return new Response('从采集站后台点「网盘解析」进来扫码绑定。', { status: 401, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
        }
        const t = url.searchParams.get('t');
        if (t) {
          // 签名链接换 Cookie 后跳回干净的 /admin
          return new Response(null, { status: 302, headers: { 'Location': '/admin', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
            'Set-Cookie': 'pan_admin=' + encodeURIComponent(t) + '; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=86400' } });
        }
        return new Response(ADMIN_HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
      }
      if (path.startsWith('/api/')) {
        if (!(await adminSessionOk(env, req, url, false))) return json({ error: 'unauthorized' }, 401);
        if (path === '/api/usage') return json(await panUsage(env));
        if (path === '/api/cleanup' && req.method === 'POST') {
          const b = await req.json().catch(() => ({}));
          const cookie = await quarkCookie(env);
          return json(await quarkCleanup(env, cookie, b));
        }
        if (path === '/api/status') {
          const ali = await getCred(env, 'ali'); const quark = await getCred(env, 'quark');
          return json({ ali: !!(ali && (ali.auth || ali.refresh)), quark: !!(quark && quark.cookie) });
        }
        if (path === '/api/qr/start' && req.method === 'POST') {
          const b = await req.json().catch(() => ({}));
          const r = b.drive === 'quark' ? await qrDrives.quarkStart() : await qrDrives.aliStart();
          return json({ ...r, svg: r.qr ? qrSvg(r.qr) : '' });
        }
        if (path === '/api/qr/poll' && req.method === 'POST') {
          const b = await req.json().catch(() => ({}));
          const r = b.drive === 'quark' ? await qrDrives.quarkPoll(b.params || {}) : await qrDrives.aliPoll(b.params || {});
          if (r.state === 'done' && r.cred) {
            await setCred(env, b.drive === 'quark' ? 'quark' : 'ali', r.cred);
            return json({ state: 'done' });
          }
          return json({ state: r.state });
        }
      }
      return json({ error: 'not found' }, 404);
    } catch (e) {
      return json({ error: String(e.message || e) }, 502);
    }
  },
};
