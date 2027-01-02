import { COMPLAINT_EMAIL, SITE_NAME } from "../util.js";

// 主题：默认灰暗，自动/浅色/灰暗三档，localStorage 记住（登录/前台/后台共用）
export const THEME_SNIPPET = `<script>
(function(){
  var mode='dark';
  try{ mode=localStorage.getItem('zxys-theme')||'dark'; }catch(e){}
  if(['auto','light','dark'].indexOf(mode)<0) mode='dark';
  function resolved(m){ return m==='auto' ? (window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light') : m; }
  window.__zxysThemeMode=mode;
  document.documentElement.dataset.theme=resolved(mode);
  document.addEventListener('DOMContentLoaded',function(){
    var bar=document.createElement('div'); bar.className='themebar'; bar.setAttribute('role','group'); bar.setAttribute('aria-label','主题');
    [['auto','自动'],['light','浅色'],['dark','灰暗']].forEach(function(pair){
      var b=document.createElement('button'); b.type='button'; b.textContent=pair[1]; b.dataset.mode=pair[0];
      if(pair[0]===mode) b.className='on';
      b.onclick=function(){
        mode=pair[0]; window.__zxysThemeMode=mode;
        try{ localStorage.setItem('zxys-theme',mode); }catch(e){}
        document.documentElement.dataset.theme=resolved(mode);
        var bs=bar.querySelectorAll('button'); for(var i=0;i<bs.length;i++) bs[i].className=(bs[i].dataset.mode===mode?'on':'');
      };
      bar.appendChild(b);
    });
    document.body.appendChild(bar);
    if(window.matchMedia){ var mq=matchMedia('(prefers-color-scheme: dark)');
      var onCh=function(){ if(window.__zxysThemeMode==='auto') document.documentElement.dataset.theme=resolved('auto'); };
      if(mq.addEventListener) mq.addEventListener('change',onCh); }
  });
})();
</script><style>
.themebar{position:fixed;right:12px;bottom:12px;z-index:998;display:flex;gap:2px;padding:3px;border-radius:999px;background:rgba(255,255,255,.85);border:1px solid rgba(0,0,0,.08);box-shadow:0 6px 20px rgba(0,0,0,.18)}
.themebar button{border:0;background:transparent;color:#5d6785;font-size:13px;padding:7px 12px;border-radius:999px;cursor:pointer}
.themebar button.on{background:linear-gradient(90deg,#5f7cff,#a65cff);color:#fff;font-weight:700}
html[data-theme="dark"] body{background:linear-gradient(160deg,#22252c,#2a2d35 48%,#242833);color:#e8eaf0}
html[data-theme="dark"] .blob{opacity:.22}
html[data-theme="dark"] .themebar{background:rgba(44,48,58,.92);border-color:rgba(255,255,255,.12)}
html[data-theme="dark"] .themebar button{color:#a7adbb}
html[data-theme="dark"] .themebar button.on{color:#fff}
html[data-theme="dark"] .card,html[data-theme="dark"] .glass,html[data-theme="dark"] .stat,html[data-theme="dark"] .src,html[data-theme="dark"] details.adv>summary{background:rgba(52,56,66,.88);border-color:rgba(255,255,255,.09);box-shadow:0 10px 26px rgba(0,0,0,.35);color:#e8eaf0}
html[data-theme="dark"] .card.grad{background:linear-gradient(140deg,rgba(95,124,255,.22),rgba(166,92,255,.18)),rgba(52,56,66,.9)}
html[data-theme="dark"] input,html[data-theme="dark"] select,html[data-theme="dark"] textarea,html[data-theme="dark"] .inp{background:#333743;color:#e8eaf0;border-color:#454b5a}
html[data-theme="dark"] input::placeholder,html[data-theme="dark"] textarea::placeholder{color:#8b93a5}
html[data-theme="dark"] .btn{background:#3a3f4c;color:#dbe0ec;border-color:#4a5062}
html[data-theme="dark"] .btn.pri{background:linear-gradient(90deg,#5f7cff,#a65cff);color:#fff;border-color:transparent}
html[data-theme="dark"] .btn.del{background:#4a2b33;color:#ff9db0;border-color:#6b3a45}
html[data-theme="dark"] .linkbtn{color:#a7adbb}
html[data-theme="dark"] .sub,html[data-theme="dark"] .notes,html[data-theme="dark"] label,html[data-theme="dark"] .card p,html[data-theme="dark"] .stat .k,html[data-theme="dark"] .stat .s,html[data-theme="dark"] .src .url,html[data-theme="dark"] .src .meta,html[data-theme="dark"] .note,html[data-theme="dark"] .foot,html[data-theme="dark"] .meta .s,html[data-theme="dark"] .info .k,html[data-theme="dark"] .sheet .sub2{color:#a7adbb}
html[data-theme="dark"] .notes b,html[data-theme="dark"] .statebox b{color:#e8eaf0}
html[data-theme="dark"] .lock,html[data-theme="dark"] .lockpill,html[data-theme="dark"] .kind,html[data-theme="dark"] .mchip{background:#39415c;color:#b9c6ff}
html[data-theme="dark"] .kind.var{background:#453a63;color:#cdbcf5}
html[data-theme="dark"] .kind.uns{background:#57471f;color:#f2d492}
html[data-theme="dark"] .kind.live{background:#3a3f4c;color:#a7adbb}
html[data-theme="dark"] .chip,html[data-theme="dark"] .filters .sel,html[data-theme="dark"] .headbtn,html[data-theme="dark"] #more,html[data-theme="dark"] .line,html[data-theme="dark"] .ep,html[data-theme="dark"] .closebtn{background:rgba(58,63,76,.9);color:#dbe0ec;border-color:#4a5062}
html[data-theme="dark"] .chip.on,html[data-theme="dark"] .line.on{background:linear-gradient(90deg,#5f7cff,#a65cff);color:#fff;border-color:transparent}
html[data-theme="dark"] .search input{background:transparent;color:#e8eaf0}
html[data-theme="dark"] pre{background:#2c303a;border-color:#454b5a;color:#c9cfdd}
html[data-theme="dark"] label.chk,html[data-theme="dark"] .warn{background:#4a4028;border-color:#6b5c33;color:#ecd9a8}
html[data-theme="dark"] .addr,html[data-theme="dark"] .policy{background:#2e3852;border-color:#42507a;color:#c3cffb}
html[data-theme="dark"] .pill{background:#1f4634;color:#7fe0ae}
html[data-theme="dark"] .pill.off{background:#4a2b33;color:#ff9db0}
html[data-theme="dark"] .err{color:#ff9db0}
html[data-theme="dark"] .srcerr{background:#4a2b33;color:#ff9db0}
html[data-theme="dark"] .sheet{background:rgba(44,48,58,.97);border-top-color:#454b5a;color:#e8eaf0}
html[data-theme="dark"] .sheet p.desc{color:#c9cfdd}
html[data-theme="dark"] .nopic{background:linear-gradient(160deg,#3a3f4c,#2c303a);color:#a7adbb}
html[data-theme="dark"] .card img{background:#3a3f4c}
html[data-theme="dark"] .skel{background:linear-gradient(100deg,#343945 40%,#3f4554 50%,#343945 60%);background-size:200% 100%}
html[data-theme="dark"] .statebox{color:#a7adbb}
</style>`;
// ---------- 页面（亮色液态玻璃，手机优先；设置常量注入站名/投诉邮箱）----------
export function complaintLine() {
  return COMPLAINT_EMAIL ? COMPLAINT_EMAIL : "（部署时填写真实联系邮箱）";
}
export function loginPage() {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
${THEME_SNIPPET}
<title>登录 · ${SITE_NAME}</title><style>
*{box-sizing:border-box}body{margin:0;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#1d2440;background:linear-gradient(160deg,#e7efff,#f2edff 48%,#e3f6ff);min-height:100vh}
.blob{position:fixed;border-radius:50%;filter:blur(50px);opacity:.55}.b1{width:260px;height:260px;background:#9db4ff;top:-80px;right:-60px}.b2{width:220px;height:220px;background:#d3a6ff;bottom:60px;left:-90px}
.wrap{position:relative;max-width:440px;margin:0 auto;padding:56px 16px 24px}
.card{background:rgba(255,255,255,.68);border:1px solid rgba(255,255,255,.95);box-shadow:0 16px 40px rgba(84,102,190,.16);backdrop-filter:blur(14px);border-radius:24px;padding:26px 22px 22px;text-align:center}
.brand{font-size:26px;font-weight:800}.brand span{background:linear-gradient(90deg,#5f7cff,#a65cff);-webkit-background-clip:text;background-clip:text;color:transparent}
.sub{color:#5d6785;font-size:14px;margin-top:8px;line-height:1.65}
.lock{display:inline-block;margin-top:14px;padding:6px 14px;border-radius:999px;background:#e6ecff;color:#3d4b8f;font-size:12px;font-weight:700}
label{display:block;text-align:left;font-size:13px;color:#5d6785;font-weight:600;margin:22px 2px 8px}
.inp{width:100%;height:52px;border-radius:16px;border:1px solid rgba(255,255,255,.95);background:rgba(255,255,255,.85);padding:0 16px;font-size:16px;color:#1d2440;outline:none}
.btn{margin-top:16px;width:100%;height:52px;border:0;border-radius:16px;background:linear-gradient(90deg,#5f7cff,#a65cff);color:#fff;font-size:16px;font-weight:700;box-shadow:0 10px 24px rgba(122,108,255,.35);cursor:pointer}
.err{display:none;margin-top:12px;border-radius:14px;background:#fff0f3;border:1px solid #ffd3dd;color:#b02a3f;font-size:13px;line-height:1.6;padding:10px 12px;text-align:left}
.notes{margin-top:16px;text-align:left;font-size:13px;color:#5d6785;line-height:1.75}.notes b{color:#1d2440}
.foot{margin-top:18px;text-align:center;font-size:12px;color:#5d6785;line-height:1.7}
</style></head><body>
<div class="blob b1"></div><div class="blob b2"></div>
<div class="wrap"><div class="card">
<div class="brand"><span>${SITE_NAME}</span></div>
<div class="sub">个人自用采集目录<br>登录后才能看目录与管理源，没有注册和访客浏览。</div>
<span class="lock">仅个人使用 · 不公开收录</span>
<form id="loginForm">
<label for="token">管理口令</label>
<input class="inp" id="token" type="password" placeholder="输入你的管理口令" autocomplete="current-password">
<button class="btn" type="submit">登录</button>
</form>
<div class="err" id="err"></div>
<div class="notes"><b>登录后去哪：</b>目录海报墙和后台管理共用同一个登录会话。<br><b>会话：</b>登录成功发 HttpOnly Cookie，7 天过期；过期自动回登录页。<br><b>口令来源：</b>初始口令在 Worker secret 里；后台改过口令后认新口令（只存哈希），聊天和仓库里都没有明文。</div>
</div>
<p class="foot">本站仅保存目录元数据，不保存、不转发视频文件。<br>权利方投诉与下架联系：${complaintLine()}</p>
</div>
<script>
var next=new URLSearchParams(location.search).get('next')||'/';
if(next.charAt(0)!=='/'||next.charAt(1)==='/') next='/';
document.getElementById('loginForm').addEventListener('submit',function(ev){
  ev.preventDefault();
  var v=document.getElementById('token').value;
  var errEl=document.getElementById('err');
  fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:v})}).then(function(r){
    return r.json().then(function(d){ if(!r.ok) throw new Error(d.error||'登录失败'); return d; });
  }).then(function(){ location.href=next; }).catch(function(e){ errEl.style.display='block'; errEl.textContent=e.message; });
});
</script></body></html>`;
}
export function frontPage() {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
${THEME_SNIPPET}
<title>${SITE_NAME}</title><style>
*{box-sizing:border-box}body{margin:0;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#1d2440;background:linear-gradient(160deg,#e7efff,#f2edff 48%,#e3f6ff);min-height:100vh}
.blob{position:fixed;border-radius:50%;filter:blur(50px);opacity:.55;z-index:0}.b1{width:260px;height:260px;background:#9db4ff;top:-80px;right:-60px}.b2{width:220px;height:220px;background:#d3a6ff;bottom:60px;left:-90px}
.wrap{position:relative;z-index:1;max-width:520px;margin:0 auto;padding:14px 16px 20px}
.glass{background:rgba(255,255,255,.62);border:1px solid rgba(255,255,255,.9);box-shadow:0 10px 30px rgba(84,102,190,.14);backdrop-filter:blur(14px)}
header{display:flex;align-items:center;gap:8px;padding:10px 14px;border-radius:20px}
.brand{font-size:19px;font-weight:700;flex:1}.brand span{background:linear-gradient(90deg,#5f7cff,#a65cff);-webkit-background-clip:text;background-clip:text;color:transparent}
.lockpill{padding:6px 12px;border-radius:999px;background:#e6ecff;color:#3d4b8f;font-size:12px;font-weight:700;white-space:nowrap}
.headbtn{width:44px;height:44px;border-radius:14px;border:1px solid rgba(255,255,255,.9);background:rgba(255,255,255,.75);font-size:18px;color:#46518c;text-decoration:none;display:flex;align-items:center;justify-content:center}
.search{display:flex;align-items:center;gap:8px;margin-top:12px;border-radius:18px;padding:0 8px 0 16px;height:52px}
.search input{flex:1;border:0;outline:0;background:transparent;font-size:16px;color:#1d2440;min-width:0}
.search button{height:40px;padding:0 18px;border:0;border-radius:13px;color:#fff;font-size:15px;background:linear-gradient(90deg,#5f7cff,#a65cff)}
.cats{display:flex;gap:8px;overflow-x:auto;padding:12px 2px 4px;scrollbar-width:none}.cats::-webkit-scrollbar{display:none}
.chip{flex:0 0 auto;min-height:38px;padding:0 16px;border-radius:999px;border:1px solid rgba(255,255,255,.9);background:rgba(255,255,255,.55);color:#3d4769;font-size:14px}
.chip.on{background:linear-gradient(90deg,#5f7cff,#a65cff);color:#fff;border-color:transparent;font-weight:600}
.filters{display:flex;gap:8px;margin-top:8px}.filters .sel{flex:1;height:40px;border-radius:13px;border:1px solid rgba(255,255,255,.9);background:rgba(255,255,255,.62);color:#3d4769;font-size:14px;padding:0 10px;min-width:0}
.note{font-size:12px;color:#5d6785;margin:10px 2px 0;min-height:16px}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:12px 10px;margin-top:10px}
.card{border-radius:18px;overflow:hidden;background:rgba(255,255,255,.72);border:1px solid rgba(255,255,255,.95);box-shadow:0 8px 22px rgba(84,102,190,.13);cursor:pointer}
.card img{width:100%;aspect-ratio:3/4;object-fit:cover;display:block;background:#dfe6fb}
.nopic{aspect-ratio:3/4;display:flex;align-items:center;justify-content:center;background:linear-gradient(160deg,#dfe6fb,#eef1ff);color:#5d6785;font-size:13px;font-weight:600}
.meta{padding:7px 9px 9px}.meta .t{font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.meta .s{font-size:11px;color:#5d6785;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.skel{aspect-ratio:3/4;background:linear-gradient(100deg,#e3e9fa 40%,#f4f6ff 50%,#e3e9fa 60%);background-size:200% 100%;animation:sh 1.4s infinite}
@keyframes sh{to{background-position:-200% 0}}
.statebox{display:none;margin-top:14px;border-radius:16px;padding:16px 12px;font-size:13px;color:#5d6785;text-align:center}
.statebox b{display:block;color:#1d2440;font-size:14px;margin-bottom:4px}
.statebox button{margin-top:8px;height:40px;padding:0 18px;border-radius:12px;border:0;background:linear-gradient(90deg,#5f7cff,#a65cff);color:#fff;font-size:14px}
#moreWrap{text-align:center;margin-top:14px}#more{height:48px;padding:0 30px;border-radius:14px;border:1px solid rgba(255,255,255,.9);background:rgba(255,255,255,.7);color:#33407c;font-size:15px;font-weight:600}
#more:disabled{opacity:.45}
.foot{margin-top:16px;text-align:center;font-size:12px;color:#5d6785;line-height:1.7}
.sheetwrap{display:none;position:fixed;inset:0;z-index:5;background:rgba(40,48,90,.28);backdrop-filter:blur(3px)}
.sheet{position:absolute;left:0;right:0;bottom:0;max-height:88vh;overflow:auto;background:rgba(255,255,255,.92);border-radius:24px 24px 0 0;padding:18px 18px 26px;border-top:1px solid #fff}
.sheet h2{margin:0 0 4px;font-size:22px}.sheet .sub2{color:#5d6785;font-size:13px}
.chips{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.mchip{padding:7px 13px;border-radius:999px;background:#eef1ff;color:#3d4b8f;font-size:13px;font-weight:600}
.info{display:grid;grid-template-columns:1fr 1fr;gap:10px 14px;margin-top:14px}.info .k{font-size:12px;color:#5d6785}.info .v{font-size:15px;font-weight:600;margin-top:2px}
.sheet p.desc{font-size:14px;line-height:1.7;color:#3d4769}
.lines{display:flex;gap:8px;flex-wrap:wrap}.line{height:42px;padding:0 16px;border-radius:12px;border:1px solid #dfe5fb;background:#f4f6ff;color:#3d4769;font-size:14px}
.line.on{background:linear-gradient(90deg,#5f7cff,#a65cff);color:#fff;border-color:transparent;font-weight:600}
.eps{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.ep{min-width:52px;height:44px;padding:0 12px;border-radius:13px;border:1px solid #dfe5fb;background:#f4f6ff;color:#33407c;font-size:14px}
.policy{margin-top:14px;border-radius:16px;padding:12px 14px;background:#eef3ff;border:1px solid #dbe4ff;color:#46518c;font-size:13px;line-height:1.65}
.closebtn{float:right;width:42px;height:42px;border-radius:13px;border:1px solid #dfe5fb;background:#fff;color:#46518c;font-size:16px}
@media(min-width:760px){.wrap{max-width:1080px}.grid{grid-template-columns:repeat(6,1fr)}.sheet{left:50%;right:auto;width:680px;transform:translateX(-50%);border-radius:24px;bottom:24px}}
</style></head><body>
<div class="blob b1"></div><div class="blob b2"></div>
<div class="wrap">
<header class="glass"><div class="brand"><span>${SITE_NAME}</span></div><span class="lockpill">仅个人使用</span><a class="headbtn" href="/admin" aria-label="管理">⚙</a></header>
<div class="search glass"><input id="kw" type="search" placeholder="搜索片名、演员…"><button id="go" type="button">搜索</button></div>
<div class="cats" id="cats"></div>
<div class="filters">
<select class="sel" id="typeSel"><option value="">分类：全部</option></select>
<input class="sel" id="year" type="text" inputmode="numeric" placeholder="年份">
<select class="sel" id="sortSel"><option value="">排序：最新</option><option value="name">片名</option></select>
</div>
<p class="note" id="status">加载中…</p>
<div id="grid" class="grid"></div>
<div class="statebox glass" id="emptyBox"><b>没有找到匹配的目录</b>换个关键词再试试</div>
<div class="statebox glass" id="failBox"><b>网络出了点问题</b><br><button id="retryBtn" type="button">重新加载</button></div>
<div id="moreWrap"><button id="more" type="button">加载更多</button></div>
<p class="foot">本站仅保存目录元数据，不保存、不转发视频文件。权利方投诉与下架联系：${complaintLine()}<br>全部接口由站长自行确认有权使用，违规源可一键停用下架。本站为个人自用目录，不公开收录。</p>
</div>
<div class="sheetwrap" id="sheetWrap"><div class="sheet" id="sheet"></div></div>
<script>
var page=1, ended=false, busy=false, curType='', sortMode='';
var grid=document.getElementById('grid'), statusEl=document.getElementById('status');
var kwEl=document.getElementById('kw'), typeEl=document.getElementById('typeSel'), yearEl=document.getElementById('year'), sortEl=document.getElementById('sortSel'), catsEl=document.getElementById('cats');
var moreBtn=document.getElementById('more'), emptyBox=document.getElementById('emptyBox'), failBox=document.getElementById('failBox');
function apiUrl(params){ return '/api.php/provide/vod/?' + params.toString(); }
function el(tag, cls, text){ var d=document.createElement(tag); if(cls) d.className=cls; if(text!=null) d.textContent=text; return d; }
function loadTypes(){
  fetch(apiUrl(new URLSearchParams({ac:'list'}))).then(function(r){ if(r.status===401){ location.href='/login?next=/'; throw new Error('login'); } return r.json(); }).then(function(d){
    var all=document.createElement('button'); all.className='chip on'; all.type='button'; all.textContent='全部';
    all.onclick=function(){ setType('', all); }; catsEl.appendChild(all);
    (d.class||[]).forEach(function(c){
      var o=document.createElement('option'); o.value=c.type_id; o.textContent=c.type_name; typeEl.appendChild(o);
      var b=document.createElement('button'); b.className='chip'; b.type='button'; b.textContent=c.type_name;
      b.onclick=function(){ setType(c.type_id, b); }; catsEl.appendChild(b);
    });
  }).catch(function(){});
}
function setType(t, btn){
  curType=t; typeEl.value=t;
  var chips=catsEl.querySelectorAll('.chip'); for(var i=0;i<chips.length;i++) chips[i].classList.remove('on');
  if(btn) btn.classList.add('on');
  ended=false; load(true);
}
function showSkel(){
  grid.textContent='';
  for(var i=0;i<6;i++){ var c=el('div','card'); var s=el('div','skel'); c.appendChild(s); var mt=el('div','meta'); mt.appendChild(el('div','t','加载中')); mt.appendChild(el('div','s','·')); c.appendChild(mt); grid.appendChild(c); }
}
function card(it){
  var d=el('div','card');
  var picFallback=function(){ var n=el('div','nopic',(it.vod_name||'暂无海报').slice(0,12)); n.style.padding='10px'; n.style.textAlign='center'; n.style.wordBreak='break-all'; return n; };
  if(it.vod_pic){ var img=document.createElement('img'); img.src=it.vod_pic; img.alt=it.vod_name||''; img.loading='lazy'; img.onerror=function(){ img.parentNode.replaceChild(picFallback(),img); }; d.appendChild(img); }
  else d.appendChild(picFallback());
  var mt=el('div','meta'); mt.appendChild(el('div','t',it.vod_name||'')); 
  var parts=[]; if(it.vod_year) parts.push(it.vod_year); if(it.type_name) parts.push(it.type_name); if(it.vod_remarks) parts.push(it.vod_remarks);
  mt.appendChild(el('div','s',parts.join(' · '))); d.appendChild(mt);
  d.onclick=function(){ openDetail(it.vod_id); };
  return d;
}
function load(reset){
  if(busy||ended) return;
  if(reset){ page=1; ended=false; }
  busy=true; failBox.style.display='none';
  if(reset) showSkel();
  statusEl.textContent='加载中…';
  var p=new URLSearchParams({ac:'videolist', pg:String(page), limit:'24'});
  var wd=kwEl.value.trim(); if(wd) p.set('wd',wd);
  var t=curType||typeEl.value; if(t) p.set('t',t);
  var y=yearEl.value.trim(); if(y) p.set('year',y);
  fetch(apiUrl(p)).then(function(r){ if(r.status===401){ location.href='/login?next=/'; throw new Error('login'); } return r.json(); }).then(function(d){
    busy=false;
    if(reset) grid.textContent='';
    var list=d.list||[];
    if(sortMode==='name') list=list.slice().sort(function(a,b){ return (a.vod_name||'').localeCompare(b.vod_name||'','zh'); });
    list.forEach(function(it){ grid.appendChild(card(it)); });
    if(!list.length || (d.pagecount && page>=d.pagecount)) ended=true;
    emptyBox.style.display=(reset&&!list.length)?'block':'none';
    var scope=(wd||t||y)?'筛选后共 ':'能播共 ';
    statusEl.textContent=scope+(d.total||0)+' 条（同名多源已合并显示；库里全部条目数在后台）· 本页 '+list.length+' 条';
    moreBtn.disabled=ended; moreBtn.textContent=ended?'已经到底了':'加载更多';
    page+=1;
  }).catch(function(e){ busy=false; if(e.message!=='login'){ failBox.style.display='block'; statusEl.textContent='加载失败'; } });
}
function openDetail(id){
  var wrap=document.getElementById('sheetWrap'), sheet=document.getElementById('sheet');
  sheet.textContent='加载中…'; wrap.style.display='block';
  fetch(apiUrl(new URLSearchParams({ac:'detail', ids:id}))).then(function(r){ return r.json(); }).then(function(d){
    var it=(d.list||[])[0]; if(!it){ sheet.textContent='没有找到这条目录'; return; }
    sheet.textContent='';
    var close=el('button','closebtn','✕'); close.type='button'; close.onclick=function(){ wrap.style.display='none'; }; sheet.appendChild(close);
    sheet.appendChild(el('h2','',it.vod_name||''));
    sheet.appendChild(el('div','sub2',it.vod_sub||''));
    var chips=el('div','chips');
    [it.type_name,it.vod_year,it.vod_area,it.vod_lang].forEach(function(x){ if(x) chips.appendChild(el('span','mchip',x)); });
    sheet.appendChild(chips);
    var info=el('div','info');
    [['状态备注',it.vod_remarks],['更新时间',it.vod_time],['主演',it.vod_actor],['导演',it.vod_director]].forEach(function(pair){
      if(pair[1]){ var cell=el('div',''); cell.appendChild(el('div','k',pair[0])); cell.appendChild(el('div','v',pair[1])); info.appendChild(cell); }
    });
    sheet.appendChild(info);
    if(it.vod_content){ sheet.appendChild(el('p','desc',it.vod_content)); }
    var froms=String(it.vod_play_from||'').split('$$$');
    var urls=String(it.vod_play_url||'').split('$$$');
    if(froms.length&&froms[0]){
      var h=el('h3','','线路与选集'); sheet.appendChild(h);
      var lines=el('div','lines'); var eps=el('div','eps');
      froms.forEach(function(f,i){
        var b=el('button','line'+(i===0?' on':''),f||('线路'+(i+1))); b.type='button';
        b.onclick=function(){
          var bs=lines.querySelectorAll('.line'); for(var j=0;j<bs.length;j++) bs[j].classList.remove('on'); b.classList.add('on');
          renderEps(eps, urls[i]||'');
        }; lines.appendChild(b);
        if(i===0) renderEps(eps, urls[i]||'');
      });
      sheet.appendChild(lines); sheet.appendChild(eps);
    } else if(urls[0]){
      var h2=el('h3','','选集'); sheet.appendChild(h2);
      var eps2=el('div','eps'); renderEps(eps2, urls[0]); sheet.appendChild(eps2);
    }
    var pol=el('div','policy','播放口径：本站只保存目录信息和接口返回的线路 / 集数地址字段，不下载、不托管视频文件。地址由你的播放器壳按该地址播放；地址失效时回目录刷新即可。');
    sheet.appendChild(pol);
  }).catch(function(){ sheet.textContent='详情加载失败，关掉重试一次。'; });
}
function renderEps(box, str){
  box.textContent='';
  String(str||'').split('#').filter(Boolean).forEach(function(ep){
    var name=String(ep).split('$')[0]||'选集';
    box.appendChild(el('button','ep',name));
  });
}
document.getElementById('go').addEventListener('click',function(){ ended=false; load(true); });
document.getElementById('retryBtn').addEventListener('click',function(){ ended=false; load(true); });
kwEl.addEventListener('keydown',function(e){ if(e.key==='Enter'){ ended=false; load(true); } });
typeEl.addEventListener('change',function(){ curType=typeEl.value; var chips=catsEl.querySelectorAll('.chip'); for(var i=0;i<chips.length;i++) chips[i].classList.remove('on'); if(chips[0]) chips[0].classList.add('on'); ended=false; load(true); });
sortEl.addEventListener('change',function(){ sortMode=sortEl.value; ended=false; load(true); });
moreBtn.addEventListener('click',function(){ load(false); });
document.getElementById('sheetWrap').addEventListener('click',function(e){ if(e.target.id==='sheetWrap') e.target.style.display='none'; });
loadTypes(); load(true);
</script></body></html>`;
}
export function adminPage() {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
${THEME_SNIPPET}
<title>管理 · ${SITE_NAME}</title><style>
*{box-sizing:border-box}body{margin:0;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#1d2440;background:linear-gradient(165deg,#e7efff,#f2edff 55%,#e3f6ff);min-height:100vh}
.blob{position:fixed;border-radius:50%;filter:blur(48px);opacity:.5}.b1{width:220px;height:220px;background:#9db4ff;top:-70px;right:-50px}.b2{width:190px;height:190px;background:#d3a6ff;bottom:30px;left:-70px}
.wrap{position:relative;max-width:980px;margin:0 auto;padding:14px 16px 28px}
.top{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.top h1{font-size:22px;margin:0;flex:1}.top h1 span{background:linear-gradient(90deg,#5f7cff,#a65cff);-webkit-background-clip:text;background-clip:text;color:transparent}
.btn{min-height:44px;padding:0 18px;border-radius:14px;border:1px solid #dfe5fb;background:#f4f6ff;color:#33407c;font-size:14px;font-weight:600;cursor:pointer}
.btn.pri{background:linear-gradient(90deg,#5f7cff,#a65cff);color:#fff;border-color:transparent;box-shadow:0 8px 18px rgba(122,108,255,.3)}
.btn.del{background:#fff0f3;color:#b02a3f;border-color:#ffd3dd}
.btn:disabled{opacity:.5}
.card{margin-top:12px;border-radius:20px;padding:16px;background:rgba(255,255,255,.72);border:1px solid rgba(255,255,255,.95);box-shadow:0 10px 26px rgba(84,102,190,.13)}
.card.grad{background:linear-gradient(140deg,rgba(95,124,255,.14),rgba(166,92,255,.12)),rgba(255,255,255,.72)}
.card h2{margin:0 0 8px;font-size:16px}.card p{font-size:13px;line-height:1.65;color:#5d6785;margin:6px 0}
.stats{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:12px}
.stat{border-radius:18px;padding:14px;background:rgba(255,255,255,.68);border:1px solid rgba(255,255,255,.95)}
.stat .k{font-size:12px;color:#5d6785}.stat .v{font-size:24px;font-weight:800;margin-top:4px}.stat .s{font-size:12px;color:#5d6785;margin-top:2px}
input,select,textarea{background:rgba(255,255,255,.85);color:#1d2440;border:1px solid #dfe5fb;border-radius:12px;padding:10px 12px;font-size:14px;min-height:44px}
textarea{width:100%}
.row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0}
.err{color:#b02a3f;font-size:13px;min-height:18px}.ok{color:#137a4a;font-size:13px}
#toast{position:fixed;left:50%;bottom:calc(28px + env(safe-area-inset-bottom));width:max-content;transform:translateX(-50%);z-index:999;max-width:min(92vw,560px);padding:12px 18px;border-radius:14px;background:#b02a3f;color:#fff;font-size:16px;font-weight:700;line-height:1.5;box-shadow:0 10px 30px rgba(0,0,0,.28);display:none;text-align:center}
#toast.ok{background:#137a4a}
.card.big h2{font-size:20px}.card.big input,.card.big select{font-size:17px;min-height:56px;border-radius:14px}
.btn.big{width:100%;min-height:56px;font-size:17px;border-radius:14px}
.linkbtn{background:none;border:0;color:#5d6785;font-size:13px;text-decoration:underline;cursor:pointer;padding:8px 4px}
details.adv{margin-top:14px}details.adv>summary{cursor:pointer;font-size:16px;font-weight:700;color:#33407c;padding:16px;border-radius:20px;background:rgba(255,255,255,.72);border:1px solid rgba(255,255,255,.95);list-style:none}
details.adv>summary::-webkit-details-marker{display:none}
.src{margin-top:10px;border-radius:18px;padding:14px 16px;background:rgba(255,255,255,.78);border:1px solid rgba(255,255,255,.95);box-shadow:0 8px 22px rgba(84,102,190,.11)}
.src .nm{font-size:16px;font-weight:700}
.kind{padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;background:#e6ecff;color:#3d4b8f;margin-left:8px}
.kind.var{background:#ece4ff;color:#6a3fc9}.kind.uns{background:#ffeec2;color:#8a6400}.kind.live{background:#eef1f7;color:#5d6785}
.src .url{font-size:12px;color:#5d6785;margin-top:7px;word-break:break-all;line-height:1.55}
.src .meta{font-size:12px;color:#5d6785;margin-top:5px}
.srcerr{margin-top:8px;font-size:13px;color:#b02a3f;background:#fff0f3;border-radius:12px;padding:9px 11px;line-height:1.55}
pre{background:#fff;border:1px solid #e6ebfa;border-radius:14px;padding:12px;overflow:auto;font-size:12px;white-space:pre-wrap;color:#3d4769;max-height:320px}
label.chk{display:flex;gap:8px;align-items:flex-start;font-size:13px;color:#3d4769;line-height:1.6;background:#fff7e0;border:1px solid #ffe2a3;border-radius:14px;padding:10px 12px}
label.chk input{min-height:0;width:18px;height:18px;margin-top:2px}
.addr{margin-top:10px;border-radius:14px;background:#eef1ff;border:1px solid #dbe4ff;padding:12px;font-size:13px;line-height:1.6;word-break:break-all;color:#33407c;font-weight:600}
.warn{margin-top:10px;font-size:13px;line-height:1.65;color:#7a5a00;background:#fff3d9;border:1px solid #ffe2a3;border-radius:14px;padding:11px 13px}
.pill{display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;background:#dcf7e8;color:#137a4a}
.pill.off{background:#ffe3e8;color:#b02a3f}
.foot{margin-top:14px;text-align:center;font-size:12px;color:#5d6785;line-height:1.7}
@media(min-width:860px){.stats{grid-template-columns:repeat(4,1fr)}}
</style></head><body>
<div class="blob b1"></div><div class="blob b2"></div>
<div class="wrap">
<div class="top"><h1><span>${SITE_NAME}</span> · 管理</h1><a class="btn" href="/" style="text-decoration:none;display:inline-flex;align-items:center">看目录</a><button class="btn" id="logoutBtn" type="button">退出登录</button></div>
<p class="err" id="globalErr"></p>
<div id="toast" role="status"></div>
<div class="stats">
<div class="stat"><div class="k">目录条目（全部）</div><div class="v" id="stItems">—</div><div class="s">含同名多源；首页只出能播的并合并同名</div></div>
<div class="stat"><div class="k">播放源（MacCMS）</div><div class="v" id="stSources">—</div><div class="s" id="stEnabled">—</div></div>
<div class="stat"><div class="k">分类数量</div><div class="v" id="stTypes">—</div><div class="s">由条目自动归类</div></div>
<div class="stat"><div class="k">登录会话</div><div class="v" style="font-size:16px;padding-top:6px">已登录</div><div class="s">HttpOnly Cookie · 7 天过期</div></div>
</div>

<div class="card grad big">
<h2>输剧名采集</h2>
<p>选个网站，输剧名，点采集。采好的资料自动进播放器，能搜能播。</p>
<div class="row"><select id="webSourceSelect" style="flex:1;min-width:160px"><option value="">先添加网站</option></select></div>
<div class="row"><input id="webKeyword" placeholder="输剧名，如：藏海传" style="flex:1;min-width:160px"></div>
<button class="btn pri big" id="startWebSearch" type="button">开始采集</button>
<p class="ok" id="webResult" style="font-size:15px;margin-top:10px"></p>
</div>

<div class="card big">
<h2>加网站</h2>
<p>填网站名和网址就行，类型和搜索方式自动认。</p>
<div class="row"><input id="webName" placeholder="网站名称，如：小宝" style="flex:1;min-width:140px"></div>
<div class="row"><input id="webBase" placeholder="网站网址，如 https://ibaotv.com" style="flex:1;min-width:200px"></div>
<label class="chk"><input id="webRights" type="checkbox"><span>我确认只采公开资料，不绕登录/付费。</span></label>
<div style="height:8px"></div>
<button class="btn pri big" id="addWebSource" type="button">添加网站</button>
<p class="ok" id="addWebMsg" style="font-size:16px;font-weight:700;margin-top:10px"></p>
<h3 id="mySitesTitle" style="margin:18px 0 4px;font-size:17px">已加的站</h3>
<div id="mySites"><p>读取中…</p></div>
</div>

<div class="card big">
<h2>订阅链接</h2>
<p>五条链接别填错地方：<b>订阅地址</b>只填播放器的「批量导入/导入链接」；手动添加单个点播源填<b>点播源地址</b>；直播订阅填<b>直播地址</b>。把订阅地址当单个源添加，打开只会看到一堆 JSON 原文。</p>
<div id="subState">读取中…</div>
<div style="height:8px"></div>
<div class="row" style="margin-bottom:2px"><label style="font-weight:700;flex:1">订阅地址（批量导入用，带点播+直播）</label><button class="btn" type="button" data-copy="subUrl">复制这条</button></div>
<input id="subUrl" readonly placeholder="订阅链接读取中…" style="width:100%;font-size:15px;padding:12px" onclick="this.select()">
<div style="height:8px"></div>
<div class="row" style="margin-bottom:2px"><label style="font-weight:700;flex:1">点播源地址（手动添加单个源用）</label><button class="btn" type="button" data-copy="vodUrl">复制这条</button></div>
<input id="vodUrl" readonly placeholder="点播源链接读取中…" style="width:100%;font-size:15px;padding:12px" onclick="this.select()">
<div style="height:8px"></div>
<div class="row" style="margin-bottom:2px"><label style="font-weight:700;flex:1">直播地址（直播订阅用，txt 格式）</label><button class="btn" type="button" data-copy="liveUrl">复制这条</button></div>
<input id="liveUrl" readonly placeholder="直播链接读取中…" style="width:100%;font-size:15px;padding:12px" onclick="this.select()">
<div style="height:8px"></div>
<div class="row" style="margin-bottom:2px"><label style="font-weight:700;flex:1">点播源地址 XML 版（老壳 type 0 用，上面 JSON 版能用就别用这个）</label><button class="btn" type="button" data-copy="vodXmlUrl">复制这条</button></div>
<input id="vodXmlUrl" readonly placeholder="XML 链接读取中…" style="width:100%;font-size:15px;padding:12px" onclick="this.select()">
<div style="height:8px"></div>
<div class="row" style="margin-bottom:2px"><label style="font-weight:700;flex:1">直播地址 m3u 版（只认 m3u 的播放器用）</label><button class="btn" type="button" data-copy="liveM3uUrl">复制这条</button></div>
<input id="liveM3uUrl" readonly placeholder="m3u 链接读取中…" style="width:100%;font-size:15px;padding:12px" onclick="this.select()">
<p>适配：OK影视/影视仓等 TVBox 壳、猫影视填订阅地址；老播放器手动加源填点播源地址；只认 XML 的老壳填 XML 版；直播 txt/m3u 二选一。</p>
<p class="ok" id="subMsg" style="font-size:16px;font-weight:700;margin-top:8px"></p>
<div style="height:8px"></div>
<button class="btn pri big" id="subCopy" type="button" disabled>复制导入地址</button>
<div style="margin-top:26px;border-top:1px dashed #d3daf2;padding-top:14px">
<p style="color:#b02a3f;font-weight:700">危险操作：重新生成后旧链接约 1 分钟内失效，播放器要改填新地址。没泄露别点。</p>
<button class="btn del" id="subRotate" type="button">重新生成链接（旧链接会失效）</button></div>
<h3 style="margin:18px 0 4px;font-size:17px">网盘解析</h3>
<p>阿里/夸克网盘线点开能播，要先扫码绑定自己的账号。凭证只存在你自己的解析站里。</p>
<a class="btn big" id="panAdmin" href="#" target="_blank" rel="noopener" style="display:block;text-align:center;text-decoration:none">网盘解析（扫码绑定阿里/夸克）</a>
<h3 style="margin:18px 0 4px;font-size:17px">直播源</h3>
<p>订阅里带直播，只出凤凰、中央和广东地方频道（另合并 iptv-org 与范明明/米古）。下面是主上游直播列表地址，可改。</p>
<div class="row"><input id="liveName" placeholder="直播名称" style="flex:1;min-width:120px"></div>
<div class="row"><input id="liveUpstream" placeholder="直播列表地址（m3u/txt）" style="flex:1;min-width:220px"></div>
<button class="btn big" id="liveSave" type="button">保存直播源</button>
<p class="ok" id="liveMsg" style="font-size:16px;font-weight:700;margin-top:10px"></p>
</div>


<details class="adv" id="musicBox">
<summary>音乐音源（洛雪 / MusicFree 脚本链接）</summary>
<div class="card big">
<h2>音乐音源</h2>
<p>这里只存脚本<b>链接</b>，不存脚本本体。启用的会进订阅地址的 music 段，播放器导入订阅时弹窗确认后自动下载安装；停用的不下发。链接泄露等于脚本链接泄露，订阅地址别外发。</p>
<div id="musicList"><p>读取中…</p></div>
<h3 style="margin:18px 0 4px;font-size:17px" id="musicFormTitle">添加音源</h3>
<div class="row"><input id="musicName" placeholder="名称，如：洛雪音源1" style="flex:1;min-width:160px"></div>
<div class="row"><select id="musicKind" style="flex:1;min-width:160px"><option value="lx">洛雪 LX</option><option value="mf">MusicFree MF</option></select></div>
<div class="row"><input id="musicUrl" placeholder="脚本链接，如 https://example.com/source.js" style="flex:1;min-width:220px"></div>
<label class="chk"><input id="musicEnabled" type="checkbox" checked><span>启用（进订阅，播放器导入时弹窗确认安装）</span></label>
<div style="height:8px"></div>
<button class="btn pri big" id="musicAdd" type="button">添加并保存</button>
<button class="btn big" id="musicCancelEdit" type="button" style="display:none;margin-top:8px">取消编辑</button>
<p class="ok" id="musicMsg" style="font-size:16px;font-weight:700;margin-top:10px"></p>
</div>
</details>

<details class="adv" id="advancedBox">
<summary>高级设置（源管理 / 批量导入 / 日志 / 改口令）</summary>

<div class="card">
<h2>网页采集源管理</h2>
<p>选一个已加的站，改它的搜索模板（<b>{keyword}</b> 代表关键词），点保存才生效。加网站时没认出的，在这里补填。</p>
<div class="row"><select id="tplSource" style="flex:1;min-width:150px"><option value="">先选站</option></select><select id="webKey" style="display:none"><option value="generic">通用网页</option><option value="iqiyi">爱奇艺页面</option><option value="tencent">腾讯视频页面</option><option value="youku">优酷页面</option></select></div>
<div class="row"><input id="webSearchTemplate" placeholder="搜索 URL 模板（可留空）如 https://example.com/search?key={keyword}" style="flex:1;min-width:260px"></div>
<div class="row"><button class="btn pri" id="saveTpl" type="button">保存搜索模板</button><button class="btn" id="reloadWeb" type="button">刷新网页库</button></div>
<p class="ok" id="tplMsg"></p>
<h2 style="margin-top:18px">批量导入影视详情页网址</h2>
<p>每行一个详情页 URL，最多 100 条；网址需属于上面「输剧名采集」里选定的网站。</p>
<textarea id="webUrls" rows="5" placeholder="https://www.example.com/movie/123.html
https://www.example.com/movie/456.html"></textarea>
<div class="row"><button class="btn pri" id="startWebImport" type="button">开始批量采集</button></div>
<h2 style="margin-top:18px">网页采集任务 / 日志</h2>
<div class="row"><input id="taskQ" placeholder="搜站名 / 剧名 / 原因" style="flex:1;min-width:160px"><button class="btn" id="taskSearch" type="button">搜索</button></div>
<pre id="webTasks">—</pre>
<div class="row"><button class="btn" id="taskPrev" type="button">上一页</button><span id="taskPageInfo"></span><button class="btn" id="taskNext" type="button">下一页</button></div>
<h2 style="margin-top:18px">已采集网页资料</h2>
<div class="row"><input id="itemQ" placeholder="搜剧名" style="flex:1;min-width:160px"><button class="btn" id="itemSearch" type="button">搜索</button></div>
<div id="webItems"></div>
<div class="row"><button class="btn" id="itemPrev" type="button">上一页</button><span id="itemPageInfo"></span><button class="btn" id="itemNext" type="button">下一页</button></div>
</div>

<div class="card">
<h2>来源与同步</h2>
<div class="row"><button class="btn pri" id="syncAll" type="button">同步全部启用源（等完成）</button><button class="btn" id="reload" type="button">刷新</button></div>
<div id="sources"></div>
<p class="ok" id="syncMsg"></p>
</div>

<div class="card">
<h2>新增 / 编辑来源</h2>
<input type="hidden" id="editId">
<div class="row"><input id="name" placeholder="来源名称" style="flex:1;min-width:150px">
<input id="api_url" placeholder="接口地址，如 https://example.com/api.php/provide/vod/" style="flex:2;min-width:220px"></div>
<div class="row"><select id="kind">
<option value="maccms">标准 MacCMS provide</option>
<option value="maccms-variant">MacCMS 变体（xinlang / api_mac10）</option>
<option value="generic">通用 JSON 列表</option>
<option value="unsupported">非标准接口（未支持）</option>
<option value="live">直播（预留，v1 不点播同步）</option>
</select>
<label style="font-size:14px"><input id="enabled" type="checkbox" checked style="min-height:0"> 启用</label></div>
<label class="chk"><input id="rightsConfirm" type="checkbox"><span>我确认对这个接口有权使用（只采有权使用的接口元数据，不绕过登录/付费/DRM）。勾选会留痕确认时间；没勾选保存不了。</span></label>
<div class="row"><button class="btn pri" id="saveSrc" type="button">保存来源</button><button class="btn" id="cancelEdit" type="button" style="display:none">取消编辑</button></div>
</div>

<div class="card">
<h2>CSV 批量导入（点播源收藏表）</h2>
<p>表头应为：序号,资源名称,类型,地址,状态。地址尾部的重复括号网址会自动截掉；没有可用地址的行会跳过并回显，不会编造补全；按清洗后地址去重。导入即视为确认对这些接口有权使用并留痕。整份收藏只在后台导入，不要进公开仓库。</p>
<textarea id="csvText" rows="6" placeholder="在这里粘贴 CSV 全文，或用下方按钮选择 .csv 文件"></textarea>
<div class="row"><label class="btn" style="display:inline-flex;align-items:center;cursor:pointer">选择 CSV 文件<input id="csvFile" type="file" accept=".csv,text/csv" style="display:none"></label><span id="csvFileName"></span><button class="btn pri" id="importCsv" type="button">导入 CSV</button></div>
<pre id="csvResult">导入结果会显示在这里</pre>
</div>

<div class="card">
<h2>同步日志</h2>
<pre id="logs">—</pre>
<div class="row"><button class="btn" id="logPrev" type="button">上一页</button><span id="logPageInfo"></span><button class="btn" id="logNext" type="button">下一页</button></div>
<h2 style="margin-top:18px">设置说明</h2>
<p>定时采集：每 6 小时一轮（北京时间 2/8/14/20 点），每源先拉最新页+历年各一页+老库一页；播放检测每 2 小时跑一轮（死线当天确认、按延迟排线路）。初始口令存于 Worker secret ADMIN_TOKEN，后台改过的口令只存哈希，页面不回显明文。权利方投诉下架联系：${complaintLine()}（部署时填真实邮箱，违规源在上面停用即可下架。）</p>
</div>
<div class="card">
<h2>修改管理口令</h2>
<p>改成你好记的口令，下次登录（前台和后台同一个）就用新口令；改完当前页面保持登录，其它设备上的登录会失效，旧口令立即失效。至少 6 位，只存哈希不存明文。</p>
<div class="row"><input id="newPw" type="password" placeholder="新口令（至少6位）" autocomplete="new-password" style="flex:1;min-width:160px">
<input id="confirmPw" type="password" placeholder="再输一遍新口令" autocomplete="new-password" style="flex:1;min-width:160px">
<button class="btn pri" id="savePw" type="button">保存新口令</button></div>
<p class="ok" id="pwMsg"></p>
</div>

</details>
<p class="foot">仅个人使用 · 页面不公开收录（noindex/no-follow）<br>本站只存目录元数据，不存、不转发视频文件。</p>
</div>
<script>
var toastTimer=null;
function showToast(m, ok){
  var t=document.getElementById('toast'); if(!t) return;
  if(!m){ t.style.display='none'; return; }
  t.textContent=m; t.className=ok?'ok':''; t.style.display='block';
  if(toastTimer) clearTimeout(toastTimer);
  toastTimer=setTimeout(function(){ t.style.display='none'; }, ok?5000:9000);
}
function showErr(m){ document.getElementById('globalErr').textContent=m||''; showToast(m||'', false); }
function showOk(m){ document.getElementById('globalErr').textContent=''; showToast(m||'', true); }
function fmtBJ(v){ if(!v) return '—'; var t=String(v).trim(); var d;
  if(/Z$|[+-]\d\d:?\d\d$/.test(t)) d=new Date(t);
  else d=new Date(t.replace(' ','T')+'Z'); // 库里存的是 UTC，显示转北京时间
  if(isNaN(d.getTime())) return t;
  var bj=new Date(d.getTime()+8*3600000);
  function z(n){ return (n<10?'0':'')+n; }
  return (bj.getUTCMonth()+1)+'月'+bj.getUTCDate()+'日 '+z(bj.getUTCHours())+':'+z(bj.getUTCMinutes())+'（北京时间）'; }
function zhErr(m){ m=String(m||'');
  if(/aborted|aborterror/i.test(m)) return '请求超时被中断（下轮自动重试）';
  if(/timeout|timed out/i.test(m)) return '请求超时（下轮自动重试）';
  if(/fetch failed|network/i.test(m)) return '网络连接失败（下轮自动重试）';
  if(/search failed/i.test(m)) return m.replace(/search failed/i,'搜索采集失败');
  return m; }
function statusZh(st){ return {success:'成功',failed:'失败',queued:'排队中',running:'采集中',error:'出错',ok:'成功'}[st]||st||'—'; }
function api(path, opts){
  opts=opts||{}; opts.headers=opts.headers||{};
  if(window.AbortController&&!opts.signal){ var ctrl=new AbortController(); opts.signal=ctrl.signal; setTimeout(function(){ ctrl.abort(); },20000); }
  var isJson=opts.body&&opts.headers['Content-Type']==='application/json';
  return fetch(path,opts).catch(function(e){ throw new Error(e&&e.name==='AbortError'?'请求超时，刷新页面重试':'网络请求失败：'+(e&&e.message||e)); }).then(function(r){
    return r.json().catch(function(){ return {}; }).then(function(d){
      if(r.status===401){ location.href='/login?next=/admin'; throw new Error('请重新登录'); }
      if(!r.ok) throw new Error(d.error||('HTTP '+r.status));
      return d;
    });
  });
}
function kindLabel(k){
  if(k==='maccms') return ['标准 MacCMS',''];
  if(k==='maccms-variant') return ['MacCMS 变体',' var'];
  if(k==='generic') return ['通用 JSON',''];
  if(k==='unsupported') return ['非标准 · 未支持',' uns'];
  if(k==='live') return ['直播（预留）',' live'];
  return [k,''];
}
var lastImportUrl='';
function setSubUrl(u,vod,live,vodXml,liveM3u){
  lastImportUrl=u||'';
  var inp=document.getElementById('subUrl');
  inp.value=lastImportUrl;
  inp.placeholder=lastImportUrl?'':'暂无可显示的订阅链接';
  document.getElementById('vodUrl').value=vod||'';
  document.getElementById('liveUrl').value=live||'';
  document.getElementById('vodXmlUrl').value=vodXml||'';
  document.getElementById('liveM3uUrl').value=liveM3u||'';
  document.getElementById('subCopy').disabled=!lastImportUrl;
}
function loadSub(){
  api('/api/admin/subscription').then(function(d){
    if(d.pan_admin_url) document.getElementById('panAdmin').href=d.pan_admin_url;
    var box=document.getElementById('subState');
    if(d.configured){
      box.innerHTML=''; var p=document.createElement('span'); p.className='pill'; p.textContent='令牌有效中'; box.appendChild(p);
      box.appendChild(document.createTextNode(' 上次生成：'+fmtBJ(d.created_at)+' · 完整链接在下面，点一下全选可手动复制'));
      setSubUrl(d.import_url||'',d.vod_url||'',d.live_url||'',d.vod_xml_url||'',d.live_m3u_url||'');
      if(!d.import_url) document.getElementById('subMsg').textContent='旧令牌明文未保存，显示不出来；重新生成后会一直显示。';
    } else {
      box.innerHTML=''; var p2=document.createElement('span'); p2.className='pill off'; p2.textContent='尚未生成'; box.appendChild(p2);
      box.appendChild(document.createTextNode(' 点「重新生成链接」生成后，把带令牌的地址填进播放器。'));
      setSubUrl('');
    }
  }).catch(function(e){ document.getElementById('subState').textContent='订阅链接读取失败：'+e.message+'（刷新页面重试）'; showErr(e.message); });
}
document.getElementById('subRotate').addEventListener('click',function(){
  if(!confirm('确定重新生成订阅令牌？旧令牌约 1 分钟内失效，播放器要改填新地址。')) return;
  if(!confirm('再确认一次：真的重新生成？旧链接马上不能用。')) return;
  api('/api/admin/subscription/rotate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirm:true})}).then(function(d){
    setSubUrl(d.import_url,d.vod_url,d.live_url,d.vod_xml_url,d.live_m3u_url);
    document.getElementById('subMsg').textContent='新订阅链接已生成，在上面框里，可复制。';
    showOk('新订阅链接已生成，记得复制到播放器。'); loadSub();
  }).catch(function(e){ showErr(e.message); });
});
document.getElementById('subCopy').addEventListener('click',function(){
  var inp=document.getElementById('subUrl'); var msg=document.getElementById('subMsg');
  if(!lastImportUrl){ msg.textContent='暂无链接可复制，先重新生成。'; showErr('暂无链接可复制'); return; }
  function manual(){
    inp.focus(); inp.select(); inp.setSelectionRange(0,inp.value.length);
    var ok=false; try{ ok=document.execCommand('copy'); }catch(e){}
    if(ok){ msg.textContent='已复制导入地址，去播放器里粘贴。'; showOk('已复制导入地址，去播放器里粘贴。'); }
    else { msg.textContent='自动复制失败，链接已全选，按 Ctrl+C 手动复制。'; showErr('自动复制失败，链接已全选，按 Ctrl+C 手动复制'); }
  }
  if(navigator.clipboard&&navigator.clipboard.writeText){
    navigator.clipboard.writeText(lastImportUrl).then(function(){
      msg.textContent='已复制导入地址，去播放器里粘贴。'; showOk('已复制导入地址，去播放器里粘贴。');
    }).catch(manual);
  } else manual();
});
document.querySelectorAll('[data-copy]').forEach(function(b){ b.addEventListener('click',function(){
  var inp=document.getElementById(b.getAttribute('data-copy')); if(!inp||!inp.value){ showErr('这条链接还没生成'); return; }
  function manual(){ inp.focus(); inp.select(); var ok=false; try{ ok=document.execCommand('copy'); }catch(e){}
    if(ok) showOk('已复制这条链接'); else showErr('自动复制失败，链接已全选，手动复制'); }
  if(navigator.clipboard&&navigator.clipboard.writeText) navigator.clipboard.writeText(inp.value).then(function(){ showOk('已复制这条链接'); }).catch(manual);
  else manual();
}); });
function loadLive(){
  api('/api/admin/live').then(function(d){
    document.getElementById('liveName').value=d.name||'';
    document.getElementById('liveUpstream').value=d.upstream||'';
  }).catch(function(e){ document.getElementById('liveMsg').textContent='直播源读取失败：'+e.message; });
}
document.getElementById('liveSave').addEventListener('click',function(){
  var name=document.getElementById('liveName').value.trim();
  var upstream=document.getElementById('liveUpstream').value.trim();
  var msg=document.getElementById('liveMsg');
  if(!upstream){ msg.textContent='先填直播列表地址'; return; }
  msg.textContent='保存中…';
  api('/api/admin/live',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:name,upstream:upstream})}).then(function(){
    msg.textContent='已保存，播放器重新导入订阅后直播更新。'; showOk('直播源已保存');
  }).catch(function(e){ msg.textContent='保存失败：'+e.message; showErr(e.message); });
});
document.getElementById('logoutBtn').addEventListener('click',function(){
  fetch('/api/auth/logout',{method:'POST'}).then(function(){ location.href='/login'; });
});
document.getElementById('savePw').addEventListener('click',function(){
  var pw=document.getElementById('newPw').value.trim();
  var pw2=document.getElementById('confirmPw').value.trim();
  var msg=document.getElementById('pwMsg');
  if(pw.length<6){ msg.textContent='新口令至少 6 位'; return; }
  if(pw!==pw2){ msg.textContent='两次输入的新口令不一致'; return; }
  api('/api/admin/password',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({new_password:pw,confirm_password:pw2})}).then(function(d){
    document.getElementById('newPw').value=''; document.getElementById('confirmPw').value='';
    msg.textContent=d.note||'口令已改好，下次登录用新口令。'; showErr('');
  }).catch(function(e){ msg.textContent=e.message; });
});
function sourceCard(s){
  var d=document.createElement('div'); d.className='src';
  var head=document.createElement('div');
  var nm=document.createElement('span'); nm.className='nm'; nm.textContent='#'+s.id+' '+s.name; head.appendChild(nm);
  var kl=kindLabel(s.kind); var kb=document.createElement('span'); kb.className='kind'+kl[1]; kb.textContent=kl[0]; head.appendChild(kb);
  head.appendChild(document.createTextNode(s.enabled?' · 已启用':' · 已停用'));
  d.appendChild(head);
  var url=document.createElement('div'); url.className='url'; url.textContent=s.api_url; d.appendChild(url);
  var meta=document.createElement('div'); meta.className='meta';
  meta.textContent='上次同步 '+fmtBJ(s.last_sync_at)+' · 状态 '+statusZh(s.last_status)+' · 下次拉取第 '+(s.next_page||1)+' 页'+(s.rights_confirmed_at?' · 权利确认 '+fmtBJ(s.rights_confirmed_at):' · 未留痕确认');
  d.appendChild(meta);
  if(s.last_error){ var er=document.createElement('div'); er.className='srcerr'; er.textContent=zhErr(s.last_error); d.appendChild(er); }
  var row=document.createElement('div'); row.className='row';
  function mk(label, cls, fn){ var b=document.createElement('button'); b.type='button'; b.className='btn '+cls; b.textContent=label; b.onclick=fn; return b; }
  row.appendChild(mk('同步','pri',function(){ document.getElementById('syncMsg').textContent='同步「'+s.name+'」中…'; api('/api/admin/sources/'+s.id+'/sync?wait=1&pages=2',{method:'POST'}).then(function(){ document.getElementById('syncMsg').textContent='同步完成'; loadAll(); }).catch(function(e){ showErr(e.message); }); }));
  row.appendChild(mk(s.enabled?'停用':'启用','',function(){ api('/api/admin/sources/'+s.id,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled:s.enabled?0:1})}).then(loadAll).catch(function(e){ showErr(e.message); }); }));
  row.appendChild(mk('编辑','',function(){
    document.getElementById('editId').value=s.id;
    document.getElementById('name').value=s.name;
    document.getElementById('api_url').value=s.api_url;
    document.getElementById('kind').value=s.kind;
    document.getElementById('enabled').checked=!!s.enabled;
    document.getElementById('rightsConfirm').checked=false;
    document.getElementById('cancelEdit').style.display='';
    window.scrollTo(0,0);
  }));
  row.appendChild(mk('删除','del',function(){
    if(!confirm('确定删除「'+s.name+'」及其全部目录条目？删后可重新导入。此确认不可批量误点。')) return;
    if(!confirm('再次确认：真的删除「'+s.name+'」？')) return;
    api('/api/admin/sources/'+s.id,{method:'DELETE'}).then(loadAll).catch(function(e){ showErr(e.message); });
  }));
  d.appendChild(row);
  return d;
}
function loadAll(){
  showErr('');
  api('/api/admin/stats').then(function(d){
    document.getElementById('stItems').textContent=d.items;
    document.getElementById('stSources').textContent=d.sources;
    document.getElementById('stEnabled').textContent='启用 '+d.enabled_sources+' 个 · 网页站 '+(d.web_sources||0)+' 个（启用 '+(d.enabled_web_sources||0)+'）';
    document.getElementById('stTypes').textContent=d.types;
  }).catch(function(){});
  api('/api/admin/sources').then(function(d){
    var box=document.getElementById('sources'); box.textContent='';
    (d.sources||[]).forEach(function(s){ box.appendChild(sourceCard(s)); });
    if(!(d.sources||[]).length) box.textContent='暂无来源，请先新增或导入 CSV。';
  }).catch(function(){});
  loadSyncLogs();
  loadSub(); loadLive();
}
var logPage=1, logHasMore=false;
function loadSyncLogs(){
  api('/api/admin/sync-logs?limit=15&page='+logPage).then(function(d){
    logHasMore=!!d.has_more;
    var lines=(d.logs||[]).map(function(l){ return fmtBJ(l.finished_at||l.started_at)+' · '+(l.source_name||('来源'+l.source_id))+' · '+statusZh(l.status)+' · 拉取'+l.fetched+' 入库'+l.upserted+' 页数'+l.pages+(l.error?' · 原因：'+zhErr(l.error):''); });
    document.getElementById('logs').textContent=lines.length?lines.join(String.fromCharCode(10)):'暂无日志';
    document.getElementById('logPageInfo').textContent='第 '+logPage+' 页';
    document.getElementById('logPrev').disabled=logPage<=1;
    document.getElementById('logNext').disabled=!logHasMore;
  }).catch(function(){});
}
document.getElementById('logPrev').addEventListener('click',function(){ if(logPage>1){ logPage--; loadSyncLogs(); } });
document.getElementById('logNext').addEventListener('click',function(){ if(logHasMore){ logPage++; loadSyncLogs(); } });
document.getElementById('reload').addEventListener('click',loadAll);
document.getElementById('syncAll').addEventListener('click',function(){
  document.getElementById('syncMsg').textContent='同步全部启用源中，请稍等…';
  api('/api/admin/sync-all?wait=1&pages=2',{method:'POST'}).then(function(){ document.getElementById('syncMsg').textContent='同步全部完成'; loadAll(); }).catch(function(e){ showErr(e.message); });
});
document.getElementById('cancelEdit').addEventListener('click',function(){
  document.getElementById('editId').value=''; document.getElementById('name').value=''; document.getElementById('api_url').value='';
  document.getElementById('rightsConfirm').checked=false;
  document.getElementById('cancelEdit').style.display='none';
});
document.getElementById('saveSrc').addEventListener('click',function(){
  var id=document.getElementById('editId').value;
  var body={name:document.getElementById('name').value.trim(), api_url:document.getElementById('api_url').value.trim(), kind:document.getElementById('kind').value, enabled:document.getElementById('enabled').checked?1:0, rights_confirmed:document.getElementById('rightsConfirm').checked};
  var p=id?api('/api/admin/sources/'+id,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}):api('/api/admin/sources',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  p.then(function(){ document.getElementById('cancelEdit').click(); loadAll(); }).catch(function(e){ showErr(e.message); });
});
document.getElementById('csvFile').addEventListener('change',function(ev){
  var f=ev.target.files&&ev.target.files[0]; if(!f) return; document.getElementById('csvFileName').textContent=f.name;
  var rd=new FileReader();
  rd.onload=function(){ document.getElementById('csvText').value=String(rd.result||''); refreshFormStates(); };
  rd.readAsText(f,'UTF-8');
});
document.getElementById('importCsv').addEventListener('click',function(){
  var txt=document.getElementById('csvText').value;
  if(!txt.trim()){ showErr('请先粘贴 CSV 或选择 .csv 文件'); return; }
  api('/api/admin/import-csv',{method:'POST',headers:{'Content-Type':'text/plain; charset=utf-8'},body:txt}).then(function(d){
    document.getElementById('csvResult').textContent=JSON.stringify(d,null,2);
    loadAll();
  }).catch(function(e){ showErr(e.message); });
});
function webApi(path, opts){ return api(path,opts); }
function loadWebSources(){
  webApi('/api/admin/web-sources').then(function(d){
    var list=d.sources||[];
    var sel=document.getElementById('webSourceSelect'); var prevSel=sel.value; sel.textContent='';
    var tplSel=document.getElementById('tplSource'); var prevTpl=tplSel.value; tplSel.textContent=''; window._webSrcTpl={};
    list.forEach(function(src){ var o2=document.createElement('option'); o2.value=src.id; o2.textContent=src.name; tplSel.appendChild(o2); window._webSrcTpl[src.id]=src.search_url_template||''; });
    if(prevTpl&&window._webSrcTpl[prevTpl]!==undefined) tplSel.value=prevTpl;
    document.getElementById('webSearchTemplate').value=tplSel.value?(window._webSrcTpl[tplSel.value]||''):'';
    var box=document.getElementById('mySites'); box.textContent='';
    document.getElementById('mySitesTitle').textContent='已加的站（共 '+list.length+' 个）';
    list.forEach(function(src){ var o=document.createElement('option'); o.value=src.id; o.textContent=src.name; sel.appendChild(o);
      var row=document.createElement('div'); row.className='src';
      var h=document.createElement('div'); h.className='nm'; h.textContent=src.name+' · '+(src.enabled?'启用中':'已停用'); row.appendChild(h);
      var u=document.createElement('div'); u.className='url'; u.textContent=src.base_url; row.appendChild(u);
      var btns=document.createElement('div'); btns.className='row';
      var b=document.createElement('button'); b.className='btn'; b.type='button'; b.textContent=src.enabled?'停用':'启用';
      b.onclick=function(){ webApi('/api/admin/web-sources/'+src.id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled:!src.enabled})}).then(function(){ showOk(src.name+(src.enabled?' 已停用':' 已启用')); loadWebSources(); }).catch(function(e){showErr(e.message);}); };
      btns.appendChild(b);
      var del=document.createElement('button'); del.className='btn del'; del.type='button'; del.textContent='删除';
      del.onclick=function(){ if(!confirm('删除「'+src.name+'」这个站？它采的资料也会一起删。')) return; if(!confirm('再确认一次：真的删除「'+src.name+'」？')) return;
        del.disabled=true; del.textContent='删除中…';
        webApi('/api/admin/web-sources/'+src.id,{method:'DELETE'}).then(function(){ showOk('已删除：'+src.name); loadWebSources(); loadWebItems(); }).catch(function(e){ del.disabled=false; del.textContent='删除'; showErr('删除失败：'+e.message); }); };
      btns.appendChild(del); row.appendChild(btns); box.appendChild(row);
    });
    if(!list.length){ box.innerHTML='<p>还没加站，在上面填名字和网址添加。</p>'; sel.innerHTML='<option value="">先添加网站</option>'; }
    else { var pick=null; for(var i=0;i<sel.options.length;i++){ if(sel.options[i].value===prevSel) pick=prevSel; }
      if(!pick){ for(var j=0;j<sel.options.length;j++){ if(/TMDB/i.test(sel.options[j].textContent)) { pick=sel.options[j].value; break; } } }
      if(pick) sel.value=pick; } refreshFormStates();
  }).catch(function(e){ document.getElementById('mySites').innerHTML='<p>站点列表读取失败：'+e.message+'</p>'; showErr(e.message); });
}
var itemPage=1, itemHasMore=false;
function loadWebItems(){
  var q=document.getElementById('itemQ').value.trim();
  webApi('/api/admin/web-items?limit=20&page='+itemPage+(q?'&q='+encodeURIComponent(q):'')).then(function(d){
    itemHasMore=!!d.has_more;
    var box=document.getElementById('webItems'); box.textContent='';
    (d.items||[]).forEach(function(it){ var row=document.createElement('div'); row.className='src'; var t=document.createElement('div'); t.className='nm'; t.textContent=it.title||'未命名页面'; row.appendChild(t); var p=document.createElement('div'); p.className='url'; p.textContent=(it.year||'')+' · '+(it.source_name||'')+' · '+fmtBJ(it.updated_at)+' · '+it.canonical_url; row.appendChild(p); if(it.description){var desc=document.createElement('div');desc.className='meta';desc.textContent=it.description.slice(0,220);row.appendChild(desc);} box.appendChild(row); });
    if(!(d.items||[]).length) box.textContent=q?'没搜到，换个词试试':'暂无采集资料';
    document.getElementById('itemPageInfo').textContent='第 '+itemPage+' 页';
    document.getElementById('itemPrev').disabled=itemPage<=1;
    document.getElementById('itemNext').disabled=!itemHasMore;
  }).catch(function(e){showErr(e.message);});
}
document.getElementById('addWebSource').addEventListener('click',function(){
  var btn=this, msgEl=document.getElementById('addWebMsg');
  function fail(m, focusId){ msgEl.style.color='#b02a3f'; msgEl.textContent=m; showErr(m);
    if(focusId){ var el=document.getElementById(focusId); if(el){ el.scrollIntoView({block:'center'}); if(el.focus) el.focus(); } } }
  var baseRaw=document.getElementById('webBase').value.trim();
  if(!baseRaw){ fail('先填网站网址，再点添加。','webBase'); return; }
  var lowBase=baseRaw.toLowerCase(); if(lowBase.indexOf('http://')!==0&&lowBase.indexOf('https://')!==0) baseRaw='https://'+baseRaw;
  var host=''; try{ host=new URL(baseRaw).hostname.toLowerCase(); }catch(e){}
  if(!host){ fail('网址不对，检查一下再添加。','webBase'); return; }
  if(!document.getElementById('webRights').checked){
    var chk=document.getElementById('webRights'); chk.parentNode.style.outline='3px solid #b02a3f';
    fail('先勾上上面那句确认，才能添加。','webRights'); return;
  }
  document.getElementById('webRights').parentNode.style.outline='';
  var nameVal=document.getElementById('webName').value.trim()||host;
  var keyVal=document.getElementById('webKey').value, tplVal='', inferred=true; // 搜索模板改在高级设置里按站保存，加站自动认
  if(!tplVal){
    if((host==='themoviedb.org'||host.slice(-15)==='.themoviedb.org')){ keyVal='generic'; tplVal='https://www.themoviedb.org/search?query={keyword}&language=zh-CN'; }
    else if((host==='iqiyi.com'||host.slice(-10)==='.iqiyi.com')){ keyVal='iqiyi'; tplVal='https://so.iqiyi.com/so/q_{keyword}'; }
    else if((host==='v.qq.com'||host.slice(-9)==='.v.qq.com')){ keyVal='tencent'; tplVal='https://v.qq.com/x/search/?q={keyword}'; }
    else if((host==='youku.com'||host.slice(-10)==='.youku.com')){ keyVal='youku'; tplVal='https://so.youku.com/search_video/q_{keyword}'; }
    else { keyVal='generic'; tplVal='https://'+host+'/vodsearch/-------------.html?wd={keyword}'; }
  }
  var body={name:nameVal,base_url:baseRaw,site_key:keyVal,search_url_template:tplVal,rights_confirmed:true};
  btn.disabled=true; btn.textContent='添加中…'; msgEl.style.color=''; msgEl.textContent='正在添加「'+nameVal+'」…';
  webApi('/api/admin/web-sources',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  .then(function(d){ var nm=(d.source&&d.source.name)||body.name;
    var msg='已添加：'+nm+'。'+(d.note?d.note+'。':'在下面「已加的站」里能看到。');
    msgEl.style.color='#137a4a'; msgEl.textContent=msg; showOk(msg);
    document.getElementById('webName').value=''; document.getElementById('webBase').value='';
    document.getElementById('webRights').checked=false;
    loadWebSources(); })
  .catch(function(e){ fail('添加失败：'+e.message); })
  .then(function(){ btn.disabled=false; btn.textContent='添加网站'; });
});
document.getElementById('startWebImport').addEventListener('click',function(){ var urls=document.getElementById('webUrls').value.split(String.fromCharCode(10)).map(function(x){return x.trim();}).filter(Boolean); var sid=Number(document.getElementById('webSourceSelect').value); if(!sid||!urls.length){showErr('先选择网页采集源，并粘贴详情页网址');return;} webApi('/api/admin/web-import',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({source_id:sid,urls:urls})}).then(function(d){document.getElementById('webResult').textContent='任务已创建：#'+d.task_id+'。采集完成后点击刷新网页库。';showOk('批量采集任务已创建：#'+d.task_id);}).catch(function(e){showErr(e.message);}); });
document.getElementById('startWebSearch').addEventListener('click',function(){ var sid=Number(document.getElementById('webSourceSelect').value), keyword=document.getElementById('webKeyword').value.trim(); if(!sid||!keyword){showErr('先选择来源并输入关键词');return;} webApi('/api/admin/web-search',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({source_id:sid,keyword:keyword})}).then(function(d){document.getElementById('webResult').textContent='搜索采集任务已创建：#'+d.task_id+'。完成后刷新网页库。';showOk('搜索采集任务已创建：#'+d.task_id);}).catch(function(e){showErr(e.message);}); });
var taskPage=1, taskHasMore=false;
function loadWebTasks(){
  var q=document.getElementById('taskQ').value.trim(); var qs=q?'&q='+encodeURIComponent(q):'';
  Promise.all([webApi('/api/admin/web-tasks?limit=15&page='+taskPage+qs),webApi('/api/admin/web-logs?limit=15&page='+taskPage+qs)]).then(function(a){
    taskHasMore=!!(a[0].has_more||a[1].has_more);
    var lines=(a[0].tasks||[]).map(function(t){ var kw=''; try{ var pl=JSON.parse(t.payload||'{}'); kw=pl.keyword||(pl.urls&&pl.urls[0])||''; }catch(e){}
      return fmtBJ(t.finished_at||t.created_at)+' · '+(t.source_name||'未知站')+' · '+(kw?'《'+kw+'》':'')+' · '+(t.task_type==='search'?'搜索采集':'批量导入')+' · '+statusZh(t.status)+(t.error?' · 原因：'+zhErr(t.error):''); });
    var logs=(a[1].logs||[]).map(function(l){ return fmtBJ(l.created_at)+' · '+(l.source_name||'未知站')+' · '+(l.title?'《'+l.title+'》':'')+' · '+statusZh(l.status)+(l.message?' · '+zhErr(l.message):''); });
    document.getElementById('webTasks').textContent=(lines.concat(logs).join(String.fromCharCode(10))||(q?'没搜到，换个词试试':'暂无任务'));
    document.getElementById('taskPageInfo').textContent='第 '+taskPage+' 页';
    document.getElementById('taskPrev').disabled=taskPage<=1;
    document.getElementById('taskNext').disabled=!taskHasMore;
  }).catch(function(e){showErr(e.message);});
}
document.getElementById('taskSearch').addEventListener('click',function(){ taskPage=1; loadWebTasks(); });
document.getElementById('taskQ').addEventListener('keydown',function(e){ if(e.key==='Enter'){ taskPage=1; loadWebTasks(); } });
document.getElementById('taskPrev').addEventListener('click',function(){ if(taskPage>1){ taskPage--; loadWebTasks(); } });
document.getElementById('taskNext').addEventListener('click',function(){ if(taskHasMore){ taskPage++; loadWebTasks(); } });
document.getElementById('itemSearch').addEventListener('click',function(){ itemPage=1; loadWebItems(); });
document.getElementById('itemQ').addEventListener('keydown',function(e){ if(e.key==='Enter'){ itemPage=1; loadWebItems(); } });
document.getElementById('itemPrev').addEventListener('click',function(){ if(itemPage>1){ itemPage--; loadWebItems(); } });
document.getElementById('itemNext').addEventListener('click',function(){ if(itemHasMore){ itemPage++; loadWebItems(); } });
document.getElementById('tplSource').addEventListener('change',function(){ document.getElementById('webSearchTemplate').value=(window._webSrcTpl||{})[this.value]||''; });
document.getElementById('saveTpl').addEventListener('click',function(){
  var sid=document.getElementById('tplSource').value; var tpl=document.getElementById('webSearchTemplate').value.trim();
  if(!sid){ showErr('先选一个站'); return; }
  webApi('/api/admin/web-sources/'+sid,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({search_url_template:tpl})})
  .then(function(){ document.getElementById('tplMsg').textContent='搜索模板已保存'; showOk('搜索模板已保存'); loadWebSources(); })
  .catch(function(e){ showErr('保存失败：'+e.message); });
});
document.getElementById('reloadWeb').addEventListener('click',function(){loadWebSources();loadWebItems();loadWebTasks();});

var musicSources=[]; var musicEditIdx=-1;
function musicMsg(t,ok){ var el=document.getElementById('musicMsg'); el.textContent=t||''; el.style.color=ok?'':'#b02a3f'; if(t) showToast(t,!!ok); }
function renderMusicSources(){
  var box=document.getElementById('musicList'); box.innerHTML='';
  if(!musicSources.length){ var p=document.createElement('p'); p.textContent='还没有音乐音源，在下面添加。'; box.appendChild(p); return; }
  musicSources.forEach(function(src,idx){
    var card=document.createElement('div'); card.className='src';
    var head=document.createElement('div');
    var nm=document.createElement('span'); nm.className='nm'; nm.textContent=src.name; head.appendChild(nm);
    var kd=document.createElement('span'); kd.className='kind'; kd.textContent=src.kind==='mf'?'MusicFree':'洛雪 LX'; head.appendChild(kd);
    var pill=document.createElement('span'); pill.className='pill'+(src.enabled?'':' off'); pill.style.marginLeft='8px'; pill.textContent=src.enabled?'启用中':'已停用'; head.appendChild(pill);
    card.appendChild(head);
    var u=document.createElement('div'); u.className='url'; u.textContent=src.url; card.appendChild(u);
    var row=document.createElement('div'); row.className='row';
    function mkBtn(label,cls,fn){ var b=document.createElement('button'); b.type='button'; b.className='btn '+cls; b.textContent=label; b.onclick=function(){ fn(b); }; row.appendChild(b); return b; }
    mkBtn(src.enabled?'停用':'启用','',function(b){ var next=musicSources.map(function(x,i){ return i===idx?{name:x.name,kind:x.kind,url:x.url,enabled:!x.enabled}:x; }); saveMusicSources(next,src.name+(src.enabled?' 已停用':' 已启用'),b); });
    mkBtn('编辑','',function(){ musicEditIdx=idx; document.getElementById('musicName').value=src.name; document.getElementById('musicKind').value=src.kind; document.getElementById('musicUrl').value=src.url; document.getElementById('musicEnabled').checked=!!src.enabled; document.getElementById('musicFormTitle').textContent='编辑音源：'+src.name; document.getElementById('musicAdd').textContent='保存修改'; document.getElementById('musicCancelEdit').style.display=''; refreshFormStates(); document.getElementById('musicName').focus(); });
    mkBtn('删除','del',function(b){ if(!confirm('确定删除音乐音源「'+src.name+'」？')) return; var next=musicSources.filter(function(x,i){ return i!==idx; }); if(musicEditIdx===idx) resetMusicForm(); saveMusicSources(next,'已删除：'+src.name,b); });
    card.appendChild(row); box.appendChild(card);
  });
}
function resetMusicForm(){ musicEditIdx=-1; document.getElementById('musicName').value=''; document.getElementById('musicKind').value='lx'; document.getElementById('musicUrl').value=''; document.getElementById('musicEnabled').checked=true; document.getElementById('musicFormTitle').textContent='添加音源'; document.getElementById('musicAdd').textContent='添加并保存'; document.getElementById('musicCancelEdit').style.display='none'; refreshFormStates(); }
function saveMusicSources(next,okText,btn){
  if(btn) btn.disabled=true;
  return api('/api/admin/music-sources',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({sources:next})}).then(function(d){
    musicSources=d.sources||[]; renderMusicSources(); musicMsg(okText||'已保存',true); return true;
  }).catch(function(e){ musicMsg('保存失败：'+e.message,false); loadMusicSources(); return false; }).then(function(ok){ if(btn) btn.disabled=false; return ok; });
}
function loadMusicSources(){
  return api('/api/admin/music-sources').then(function(d){ musicSources=d.sources||[]; renderMusicSources(); })
  .catch(function(e){ document.getElementById('musicList').innerHTML=''; var p=document.createElement('p'); p.textContent='音乐音源读取失败：'+e.message+'（刷新页面重试）'; document.getElementById('musicList').appendChild(p); });
}
document.getElementById('musicAdd').addEventListener('click',function(){
  var item={name:document.getElementById('musicName').value.trim(),kind:document.getElementById('musicKind').value,url:document.getElementById('musicUrl').value.trim(),enabled:document.getElementById('musicEnabled').checked};
  if(!item.name||!item.url){ musicMsg('名称和脚本链接都要填',false); return; }
  var next=musicSources.slice();
  if(musicEditIdx>=0) next[musicEditIdx]=item; else next.push(item);
  var wasEdit=musicEditIdx>=0;
  saveMusicSources(next,(wasEdit?'已保存修改：':'已添加：')+item.name,this).then(function(ok){ if(ok) resetMusicForm(); });
});
document.getElementById('musicCancelEdit').addEventListener('click',resetMusicForm);
loadMusicSources();

function refreshFormStates(){
  function v(id){ var e=document.getElementById(id); return e?e.value.trim():''; }
  function dis(id,off){ var e=document.getElementById(id); if(e) e.disabled=!!off; }
  dis('startWebSearch', !(v('webSourceSelect')&&v('webKeyword')));
  dis('addWebSource', !(v('webBase')&&document.getElementById('webRights').checked));
  dis('startWebImport', !(v('webSourceSelect')&&v('webUrls')));
  dis('savePw', !(v('newPw').length>=6&&v('confirmPw').length>=6));
  dis('importCsv', !v('csvText'));
  dis('liveSave', !v('liveUpstream'));
  dis('saveSrc', !(v('name')&&v('api_url')&&document.getElementById('rightsConfirm').checked));
  dis('saveTpl', !v('tplSource'));
  dis('musicAdd', !(v('musicName')&&v('musicUrl')));
}
document.addEventListener('input',refreshFormStates);
document.addEventListener('change',refreshFormStates);
loadWebSources(); loadWebItems(); loadWebTasks(); refreshFormStates();
loadAll();
</script></body></html>`;
}
