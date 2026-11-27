/* chat for world · 渲染层逻辑 —— 自 demo.html（建构14 版）迁移；B6 起逐步接入真实数据 */
/* ================= 预填数据（vc=加好友验证码；id 仅服务器内部使用，不出现在 UI） ================= */
const DEFAULT_API='https://chat-for-world-server.leleou209.workers.dev'; // 正式服集群 Worker（cfw-mobile-gateway.pages.dev 当前网络超时）
const OFFICIAL={name:'官方服务',url:DEFAULT_API};
let API=DEFAULT_API;
function normalizeApi(base){
  let u=String(base||'').trim().replace(/\/+$/,'');
  if(u.startsWith('wss://'))u='https://'+u.slice(6);
  if(u.startsWith('ws://'))u='http://'+u.slice(5);
  return u||DEFAULT_API;
}
function validServerUrl(value){
  try{return ['http:','https:','ws:','wss:'].includes(new URL(String(value)).protocol)}catch(e){return false}
}
function setActiveServer(s){
  API=normalizeApi(s&&s.url);
  if(window.NET&&NET.setApi)NET.setApi(API);
}
async function api(path,opts={}){
  const auth=window.NET&&NET.authHeaders?NET.authHeaders():{};
  let r=await fetch(API+'/registry'+path,{...opts,headers:{'content-type':'application/json',...auth,...(opts.headers||{})}});
  let d=await r.json().catch(()=>({ok:false,error:'响应不是 JSON'}));
  if(r.status===401&&window.NET&&NET.authenticate&&NET.me?.code&&!path.startsWith('/auth/')){
    const token=await NET.authenticate(true).catch(()=>null);
    if(token){
      r=await fetch(API+'/registry'+path,{...opts,headers:{'content-type':'application/json',authorization:'Bearer '+token,...(opts.headers||{})}});
      d=await r.json().catch(()=>({ok:false,error:'响应不是 JSON'}));
    }
  }
  if(!d.ok) throw new Error(d.error||('HTTP '+r.status));
  return d;
}
function displayRouteId(code){
  const digits=String(code||'').replace(/\s+/g,'');
  if(/^[1-9]\d{6,}$/.test(digits)){
    const head=digits.slice(0,-6),tail=digits.slice(-6);
    return `${head} ${tail.slice(0,3)} ${tail.slice(3)}`;
  }
  return String(code||'');
}
async function loginWithCredential(nick,credentialCode){
  const info=window.cfw?.identity?await window.cfw.identity.get():{};
  const d=await api('/login',{method:'POST',body:JSON.stringify({nick:String(nick||'').trim(),credentialCode:String(credentialCode||'').trim(),...devicePayload(info)})});
  if(d.code){
    me=me||{};
    me.code=d.code;
    if(d.nick)me.nick=d.nick;
    if(d.credentialCode)me.credentialCode=d.credentialCode;
    else me.credentialCode=String(credentialCode||'').trim().toUpperCase();
    const s=curSrv();
    if(s){s.code=d.code;s.bootstrapped=!!d.listed;}
    if(window.cfw?.identity?.set)await window.cfw.identity.set({code:d.code,nick:me.nick,credentialCode:me.credentialCode});
    if(window.NET){NET.setMe({code:d.code,fp:info.fp||d.fp,nick:me.nick,pub:info.pub||d.pub,deviceId:info.deviceId});await NET.authenticate(true).catch(()=>null);}
    persistState();
  }
  return d;
}
function devicePayload(info){
  const value=info||{};
  return {deviceId:value.deviceId,platform:value.platform||'windows',deviceLabel:value.deviceLabel||'我的电脑'};
}
const REGISTRY=[
  {name:'青野', fp:'3F:9A:C4:7E:11:0B:58:D2', vc:'204 815', online:true,  ip:'203.0.113.7',  lastSeen:'现在在线', space:{avatar:'hat',   sign:'山中何事？松花酿酒。',since:'2026-06-12',posts:['进山第三天，松花酒开坛 🍶','今天雾很大，像住在云里']}},
  {name:'麦冬', fp:'7C:2E:91:04:AA:63:F0:3B', vc:'110 236', online:true,  ip:'198.51.100.17',lastSeen:'现在在线', space:{avatar:'sprout',sign:'慢慢来，比较快。',since:'2026-07-01',posts:['晒晒今天的麦子，金灿灿的']}},
  {name:'Kite', fp:'B1:2C:58:D9:70:4E:22:9F', vc:'773 502', online:false, ip:'198.51.100.42',lastSeen:'2 小时前', space:{avatar:'kite',  sign:'风大，正好起飞。',since:'2026-05-20',posts:['风向评：今日西北风五级，适合起飞 ✓']}},
  {name:'小舟', fp:'41:08:D3:6A:9C:15:F7:20', vc:'331 029', online:false, ip:'192.0.2.51',   lastSeen:'3 天前',   space:{avatar:'scarf', sign:'一号小舟。',since:'2026-04-02',posts:['船底补好了，明天出海']}},
  {name:'小舟', fp:'96:2B:70:1E:44:C8:0A:53', vc:'664 872', online:true,  ip:'203.0.113.58', lastSeen:'现在在线', space:{avatar:'hp',    sign:'二号小舟（同名测试用）。',since:'2026-08-01',posts:['同名测试员的日常，请多关照']}},
];
const REPLIES={
  '青野':['收到收到','哈哈这个通道挺稳的','我看了下连接信息，走的是 P2P 直连，延迟很低','🔒 这条也是端到端加密的','你那边要是显示"中转"就是打洞没成功，会自动降级'],
  '_default':['收到','嗯嗯','好的 👍','再说详细点？']
};
let me=null, friends=[], sessions={}, current=null;
let outbox=[];
const outboxTimers={}, outboxLocks={};
let activeAttachmentTransfers=0;
const attachmentSlotWaiters=[];
const attachmentProgressLast={};
let presenceClosed=false;
let currentPage='chat';
let contextTarget=null;
let contactsFilter='all';
let filesFilter='all';
let contactsTarget=null;
let spaceTarget='me';
let shareConcurrency=1;
function normalizeShareConcurrency(value){const n=Number(value);return Number.isSafeInteger(n)&&n>0?n:1}
function pumpAttachmentSlots(){
  const limit=normalizeShareConcurrency(shareConcurrency);
  while(activeAttachmentTransfers<limit&&attachmentSlotWaiters.length)attachmentSlotWaiters.shift()();
}
function acquireAttachmentSlot(){
  return new Promise(resolve=>{
    const grant=()=>{activeAttachmentTransfers++;let released=false;resolve(()=>{if(released)return;released=true;activeAttachmentTransfers=Math.max(0,activeAttachmentTransfers-1);pumpAttachmentSlots()})};
    if(activeAttachmentTransfers<normalizeShareConcurrency(shareConcurrency))grant();else attachmentSlotWaiters.push(grant);
  });
}
function setShareConcurrency(value){shareConcurrency=normalizeShareConcurrency(value);pumpAttachmentSlots();renderFilesPage()}

// Presence 采用“显式下线 + TTL 兜底”：正常关闭窗口立即取消自举，
// 崩溃、断电或网络中断时由服务端心跳窗口自动判定离线。
function notifyOffline(){
  if(presenceClosed)return;
  const s=curSrv();
  const code=s&&s.code||me&&me.code;
  if(!s||!s.bootstrapped||!code)return;
  presenceClosed=true;
  const endpoint=normalizeApi(s.url)+'/registry/unbootstrap';
  const body=JSON.stringify({code});
  try{
    if(navigator.sendBeacon){
      // text/plain 避免 sendBeacon 为 application/json 触发跨域预检；Worker 仍按 JSON 解析正文。
      const queued=navigator.sendBeacon(endpoint,new Blob([body],{type:'text/plain;charset=UTF-8'}));
      if(queued)return;
    }
    fetch(endpoint,{method:'POST',headers:{'content-type':'application/json'},body,keepalive:true}).catch(()=>{});
  }catch(e){ /* 关闭阶段网络请求失败时由 TTL 兜底 */ }
}
window.addEventListener('pagehide',notifyOffline);
window.addEventListener('beforeunload',()=>{try{clearTimeout(saveTimer);saveNow();}catch(e){}notifyOffline();});

/* ================= 工具 ================= */
const $=id=>document.getElementById(id);
function bindWindowChrome(){
  if(!(window.cfw&&window.cfw.window))return;
  document.querySelectorAll('[data-window-action]').forEach(btn=>{
    btn.addEventListener('click',()=>{
      const action=btn.dataset.windowAction;
      if(action==='minimize')window.cfw.window.minimize();
      else if(action==='maximize')window.cfw.window.maximize();
      else if(action==='close')window.cfw.window.close();
    });
  });
}
bindWindowChrome();
function showPage(page){
  if((page==='space'||page==='contacts'||page==='files')&&!me)return;
  currentPage=['chat','contacts','space','files'].includes(page)?page:'chat';
  const pages={chat:$('chat'),space:$('space-page'),contacts:$('contacts-page'),files:$('files-page')};
  Object.entries(pages).forEach(([name,el])=>{if(el)el.classList.toggle('hidden',name!==currentPage)});
  const sideViews={chat:$('side-chat'),contacts:$('side-contacts'),space:$('side-space'),files:$('side-files')};
  Object.entries(sideViews).forEach(([name,el])=>{if(el)el.classList.toggle('hidden',name!==currentPage)});
  document.querySelectorAll('.chrome-tab[data-page]').forEach(tab=>{
    tab.classList.toggle('active',tab.dataset.page===currentPage);
    tab.setAttribute('aria-current',tab.dataset.page===currentPage?'page':'false');
  });
  if(currentPage==='space')renderSpacePage();
  if(currentPage==='contacts')renderContactsPage();
  if(currentPage==='files')renderFilesPage();
  renderPageSidebar();
}
function renderPageSidebar(){
  if(!me)return;
  if(currentPage==='chat')renderSessions();
  if(currentPage==='contacts')renderContactsSidebar();
  if(currentPage==='space')renderSpaceSidebar();
  if(currentPage==='files')renderFilesSidebar();
}
document.querySelectorAll('.chrome-tab[data-page]').forEach(tab=>tab.addEventListener('click',()=>showPage(tab.dataset.page)));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const nowT=()=>{const d=new Date();return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')};
const today=()=>{const d=new Date();return (d.getMonth()+1)+'月'+d.getDate()+'日'};
function genCode(){const s=String(Math.floor(100000+Math.random()*900000));return s.slice(0,3)+' '+s.slice(3)}
function genFp(){return Array.from({length:8},()=>Math.floor(Math.random()*256).toString(16).padStart(2,'0')).join(':').toUpperCase()}
function toast(msg,type){const t=document.createElement('div');t.className='toast'+(type?' '+type:'');t.textContent=msg;$('toasts').appendChild(t);setTimeout(()=>t.remove(),2800)}
function copyText(t){if(!t){toast('暂无可复制的内容','err');return}
  const fb=()=>{const ta=document.createElement('textarea');ta.value=t;document.body.appendChild(ta);ta.select();try{document.execCommand('copy');toast('已复制')}catch(e){toast('复制失败，请手动复制','err')}ta.remove()};
  if(navigator.clipboard&&window.isSecureContext){navigator.clipboard.writeText(t).then(()=>toast('已复制'),fb)}else fb()}
function openModal(id){$(id).classList.remove('hidden')}
function closeModal(id){$(id).classList.add('hidden')}
function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;')}
function base64urlBytes(s){
  const normalized=String(s||'').replace(/-/g,'+').replace(/_/g,'/');
  const padded=normalized+'='.repeat((4-normalized.length%4)%4);
  const bin=atob(padded),out=new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++)out[i]=bin.charCodeAt(i);
  return out;
}
async function fingerprintFromPub(pub){
  const digest=await crypto.subtle.digest('SHA-256',base64urlBytes(pub));
  return [...new Uint8Array(digest)].slice(0,8).map(b=>b.toString(16).padStart(2,'0').toUpperCase()).join(':');
}
const AV_IDS=['whale','hat','kite','scarf','hp','sprout'];
const AV_NAMES={whale:'原版',hat:'帽帽',kite:'风筝',scarf:'围巾',hp:'乐手',sprout:'小芽'};
function avatarHTML(sp){
  if(sp.avatarImg)return '<img src="'+sp.avatarImg+'" alt="">';
  if(AV_IDS.includes(sp.avatar))return '<svg class="wav" viewBox="0 0 96 96"><use href="#av-'+sp.avatar+'"/></svg>';
  return esc(sp.avatar||'🙂');
}
function setAvatar(el,sp){el.innerHTML=avatarHTML(sp)}
let wsStore=null;
function ensureWsStore(){
  if(wsStore)return wsStore;
  if(!window.CFWWorkspaces||!me)return null;
  wsStore=CFWWorkspaces.createStore({
    localNick:me.localNick||me.nick||'本地账户',
    space:me.space,
    servers:me.servers||[],
    friends,
    sessions,
    preferCloud:Array.isArray(me.servers)&&me.servers.length>0&&me.cur>=0
  });
  return wsStore;
}
function snapshotActiveWorkspace(){
  const st=ensureWsStore();if(!st)return;
  const active=CFWWorkspaces.getActive(st);
  if(!active)return;
  active.friends=friends;
  active.sessions=sessions;
  if(me&&me.space)active.space=me.space;
}
function openAccountSettings(){
  openSettings();
  setTab('id');
}
function openGlobalSettings(){
  openSettings();
  setTab('look');
}
function renderWorkspaceRail(){
  const rail=$('wsRail');if(!rail||!me)return;
  const st=ensureWsStore();if(!st)return;
  const list=CFWWorkspaces.listWorkspaces(st);
  const localWs=list.find(w=>w.kind==='local');
  const clouds=list.filter(w=>w.kind==='cloud');
  const cloudHtml=clouds.map(w=>{
    const active=st.activeId===w.id?' active':'';
    const unread=CFWWorkspaces.unreadCount(w);
    const badge=unread?`<span class="ws-badge">${unread>99?'99+':unread}</span>`:'';
    const label=(w.cloudNick||w.serverName||'云').slice(0,2);
    const tip=`云端账户：${w.serverName}${w.cloudNick?' · '+w.cloudNick:''}\n${w.serverUrl}`;
    return `<button class="ws-btn round${active}" title="${esc(tip)}" onclick="switchDesktopWorkspace('${esc(w.id)}')">${esc(label)}${badge}</button>`;
  }).join('')+`<button class="ws-btn round add" title="添加新的云端服务器账户" onclick="openSettings();setTab('srv')">＋</button>`;
  const localUnread=localWs?CFWWorkspaces.unreadCount(localWs):0;
  const localBadge=localUnread?`<span class="ws-badge">${localUnread>99?'99+':localUnread}</span>`:'';
  const localActive=st.activeId==='local'?' active':'';
  rail.innerHTML=`<div class="ws-rail-clouds">${cloudHtml}</div><div class="ws-sep"></div><button class="ws-btn local-anchor${localActive}" title="我的本地账户（仅 P2P 直连 + 本机全部文件）" onclick="switchDesktopWorkspace('local')">本${localBadge}</button>`;
  const activeWs=CFWWorkspaces.getActive(st);
  const nameEl=$('chromeAcctName'),metaEl=$('chromeMeta');
  if(nameEl&&activeWs){
    nameEl.textContent=activeWs.kind==='local'?(me.localNick||me.nick||'本地账户'):(activeWs.cloudNick||activeWs.serverName||'云端账户');
  }
  if(metaEl&&activeWs){
    metaEl.textContent=activeWs.kind==='local'?'本地账户 · 仅 P2P 直连':`${activeWs.serverName} · 仅中继防漏 IP`;
  }
}
function switchDesktopWorkspace(targetId){
  const st=ensureWsStore();if(!st||!st.workspaces[targetId])return;
  if(st.activeId===targetId){renderWorkspaceRail();return;}
  snapshotActiveWorkspace();
  const next=CFWWorkspaces.switchWorkspace(st,targetId);
  friends=next.friends;
  sessions=next.sessions;
  if(me&&next.space)me.space=next.space;
  current=null;selectedContact=null;
  if(next.kind==='cloud'){
    const idx=(me.servers||[]).findIndex(s=>normalizeApi(s.url)===normalizeApi(next.serverUrl));
    const targetSrv=idx>=0?me.servers[idx]:null;
    if(targetSrv&&targetSrv.code&&idx!==me.cur){
      connectServer(idx);
    }else if(targetSrv&&!targetSrv.code){
      toast(`尚未在「${targetSrv.name}」注册云端身份，请在「设置 → 服务器」中手动注册或登录`);
    }
  }
  renderWorkspaceRail();renderIdentity();renderSessions();
  if(currentPage==='contacts'){renderContactsSidebar();renderContactsPage();}
  else if(currentPage==='space'){renderSpaceSidebar();renderSpacePage();}
  else if(currentPage==='files'){renderFilesSidebar();renderFilesPage();}
  const empty=$('chatEmpty'),box=$('chatBox');
  if(empty&&box){empty.classList.remove('hidden');box.classList.add('hidden');}
  toast(next.kind==='local'?'已切至「本地账户」（本地直连 · 可看本机全部文件）':`已切至云端账户「${next.serverName}${next.cloudNick?' · '+next.cloudNick:''}」`,'ok');
}
function promoteFriendToLocal(fp){
  const st=ensureWsStore();if(!st||st.activeId==='local')return;
  snapshotActiveWorkspace();
  try{
    const promoted=CFWWorkspaces.promoteToLocal(st,st.activeId,fp);
    if(window.NET&&NET.setPeerP2PAllowed){NET.setPeerP2PAllowed(fp,true);NET.connectPeer(fp);}
    persistState();renderWorkspaceRail();
    toast(`已将「${promoted.name}」加入本地账户并开启 P2P 直连（原云端记录保留）`,'ok');
  }catch(e){toast('加入本地账户失败：'+e.message,'err');}
}
function rcpt(m){if(m.receipt==='blocked')return '<span class="receipt blocked" title="已写入本地队列，对方尚未接收">✓×</span>';if(m.read||m.receipt==='read')return '<span class="receipt read" title="对方已读">✓✓</span>';return '<span class="receipt sent" title="对方已接收，尚未阅读">✓</span>'}
document.addEventListener('keydown',e=>{if(e.key==='Escape'){document.querySelectorAll('.modal:not(.hidden)').forEach(m=>m.classList.add('hidden'));$('devPanel').classList.remove('open');hideContextMenu()}});
document.addEventListener('click',e=>{
  if(!e.target.closest('.pcard,#peerName,.mav'))hidePeerCard();
  if(!e.target.closest('.me-pop,.me-id'))closeMePop();
  if(!e.target.closest('#contactContext,.sess,.contact-card'))hideContextMenu();
});
window.addEventListener('resize',hideContextMenu);

/* ================= 首启向导 ================= */
let wiz={step:1,server:'official'};
function wzGo(n){
  if(n===3&&wiz.server==='custom'){
    const u=$('wzUrl').value.trim();
    if(!validServerUrl(u)){$('wzUrlErr').classList.remove('hidden');return}
    $('wzUrlErr').classList.add('hidden');
  }
  wiz.step=n;
  [1,2,3].forEach(i=>{$('wz'+i).classList.toggle('hidden',i!==n);$('sd'+i).classList.toggle('on',i<=n)});
  $('wz4').classList.add('hidden');
}
function wz1Check(){
  // 双端统一（2026-09-11 裁决）：注册需昵称 + 登录密码（≥8 位，两次一致）
  const nick=$('wzNick').value.trim(),pw=$('wzPassword').value,pwc=$('wzPasswordConfirm').value,h=$('wzNickHint'),hp=$('wzPasswordHint');
  if(nick.length<2||nick.length>16){h.textContent='昵称需要 2–16 个字符';h.className='hint mut';}
  else{h.textContent='昵称格式可用 ✓（发布到服务器时会检查是否已被占用）';h.className='hint ok';}
  if(pw&&pw.length<8){hp.textContent='密码至少需要 8 位';hp.className='hint err';}
  else if(pwc&&pw!==pwc){hp.textContent='两次输入的密码不一致';hp.className='hint err';}
  else{hp.textContent='密码用于本机身份管理与加密，并只加密恢复包上云——服务器拿不到明文密码或私钥';hp.className='hint mut';}
  $('wz1Next').disabled=!(nick.length>=2&&nick.length<=16&&pw.length>=8&&pw===pwc);
}
function wzPick(el){
  document.querySelectorAll('#wz2 .radio-opt').forEach(o=>o.classList.toggle('sel',o===el));
  wiz.server=el.dataset.v;
  $('wzUrl').classList.toggle('hidden',wiz.server!=='custom');
  if(wiz.server==='custom')$('wzUrl').focus();
}
async function wzFinish(skipped){
  const nick=$('wzNick').value.trim(),password=$('wzPassword').value;
  if(password.length<8||password!==$('wzPasswordConfirm').value){toast('请先设置至少 8 位的登录密码且两次输入一致','err');wzGo(1);return}
  // B6：昵称与密钥用本机真实身份（指纹来自主进程密钥对）
  let realFp=null,realPub=null,realDevice=null;
  try{ const info=await window.cfw.identity.get(); realFp=info.fp; realPub=info.pub; realDevice=info; }catch(e){}
  window.__myPub=realPub;
  me={nick,localNick:nick,fp:realFp||genFp(),pub:realPub,deviceId:realDevice&&realDevice.deviceId||null,deviceLabel:realDevice&&realDevice.deviceLabel||'我的电脑',code:null,vc:'',cur:-1,bootstrapped:false,servers:skipped?[]:[{name:OFFICIAL.name,url:OFFICIAL.url,bootstrapped:false}],space:{avatar:'whale',sign:'',avatarImg:null,posts:[]}};
  let target=null;
  if(!skipped){
    if(wiz.server==='custom'){
      const u=$('wzUrl').value.trim();
      if(!validServerUrl(u)){toast('自定义服务器地址无效','err');return}
      me.servers.unshift({name:'自建服务器',url:u,bootstrapped:false});
    }
    target=me.servers[0];
    setActiveServer(target);
  }
  [1,2,3].forEach(i=>{$('wz'+i).classList.add('hidden');$('sd'+i).classList.add('on')});
  $('wz4').classList.remove('hidden');
  $('wzEnter').classList.add('hidden');$('wzRetry').classList.add('hidden');$('wzLocalOnly').classList.add('hidden');
  $('wzCodeBox').classList.add('hidden');
  const seq=$('wzSeq');seq.innerHTML='';
  const step=t=>{seq.innerHTML+='<div>▸ '+t+'</div>'};
  if(skipped){
    $('wz4Title').textContent='已跳过服务器连接';
    step('未连接任何服务器——路由号将在首次连接时发放');
    step('进入后可在「设置」中随时添加并连接服务器');
    $('wzEnter').classList.remove('hidden');
  }else{
    $('wz4Title').textContent='连接 '+target.name+'…';
    me.cur=0;
    try{
      // G3-I01：本地密码绝不发往服务器；仅上报公钥与设备信息，领取路由号与 12 位 CFW 身份码凭证
      const d=await api('/identity',{method:'POST',body:JSON.stringify({code:me.code||undefined,fp:me.fp,pub:realPub,...devicePayload(realDevice)})});
      me.code=d.code;
      target.code=d.code;
      if(d.credentialCode){me.credentialCode=d.credentialCode;target.credentialCode=d.credentialCode;}
      if(window.cfw&&window.cfw.identity)await window.cfw.identity.set({code:d.code,nick,...(d.credentialCode?{credentialCode:d.credentialCode}:{})});
      if(d.previousCode)await applyRouteIdChange(d,{reconnect:false});
      step('已连接 '+target.url+'（本机指纹 '+me.fp+'）');
      step('服务器发放路由号 ✓'+(d.credentialCode?' · 已自动保存 12 位身份码凭证':''));
    }catch(err){
      step('✕ 连接失败：'+err.message);
      step('未领取到路由号——可重试连接，或暂不连接仅本地使用');
      toast('领取路由号失败：'+err.message,'err');
    }
    $('wzCode').textContent=me.code?displayRouteId(me.code):'——';
    $('wzCodeBox').classList.remove('hidden');
    // 失败语义（2026-09-11 裁决）：未领到路由号不得直接进入聊天，只给重试或仅本地使用
    if(me.code)$('wzEnter').classList.remove('hidden');
    else{$('wzRetry').classList.remove('hidden');$('wzLocalOnly').classList.remove('hidden');}
  }
}
function enterApp(){
  $('wizard').classList.add('hidden');
  $('screen-app').classList.remove('hidden');
  document.body.classList.add('app-ready');
  showPage('chat');
  setActiveServer(curSrv());
  ensureWsStore();renderWorkspaceRail();
  renderIdentity();renderServers();
  refreshPresence(); // 恢复存档后立即确认当前服务器的在线租约
  // 正式包不自动注入演示联系人；仅在显式开发开关下保留 seed() 便于 UI 联测。
  if(!window.__restored && window.__DEV_AUTOFILL__)seed();
  // B7/B8/B9/B10：初始化网络层（WS 信令 + 中继 + WebRTC + E2E）
  if(window.NET&&me.code){
    NET.setMe({code:me.code,fp:me.fp,nick:me.nick,pub:me.pub,deviceId:me.deviceId});
    friends.forEach(f=>{ if(f.real&&f.fp&&f.code)NET.registerPeer(f.fp,{code:f.code,pub:f.pub,name:f.name}); });
    NET.hooks.onMessage=netOnMessage;
    NET.hooks.onAttachmentMeta=netOnAttachmentMeta;
    NET.hooks.onAttachmentProgress=netOnAttachmentProgress;
    NET.hooks.onAttachmentError=netOnAttachmentError;
    NET.hooks.onAttachment=netOnAttachment;
    NET.hooks.onStatus=netOnStatus;
    NET.hooks.onFriendAdd=netOnFriendAdd;
    NET.hooks.onSpace=netOnSpace;
    NET.hooks.onSpaceReq=netOnSpaceReq;
    NET.hooks.onCallSignal=(fp,d)=>{ if(window.CFWCall)window.CFWCall.onSignal(fp,d); };
    if(window.CFWCall){
      window.CFWCall.configure({
        sendSignal:(fp,d)=>NET.sendCallSignal(fp,d),
        canCall:(fp)=>NET.canP2PCall(fp),
        peerName:(fp)=>{ const f=friends.find(x=>x.fp===fp); return (f&&(f.localNick||f.name))||fp; },
        onToast:(msg)=>toast(msg),
        isMobile:false,
        onCallLog:(fp,info)=>{
          const f=friends.find(x=>x.fp===fp); if(!f)return;
          const sid=friendId(f), s=sessions[sid]||(sessions[sid]={unread:0,msgs:[]});
          const label=(info.mode==='video'?'📹 视频通话':'📞 语音通话')+(info.durationSec?` · ${Math.floor(info.durationSec/60)}:${String(info.durationSec%60).padStart(2,'0')}`:` · ${info.outcome==='rejected'?'已拒接':'已结束'}`);
          s.msgs.push({who:'me',t:label,time:nowT(),mid:'call:'+Date.now(),read:true,receipt:'read'});
          saveState(); if(cur===sid)renderMsgs(); renderList();
        }
      });
    }
    NET.init({code:me.code,fp:me.fp,deviceId:me.deviceId});
    setTimeout(flushAllOutbox,500);
    syncOwnDeviceSessions().catch(()=>{});
  }
  toast(me.code?'路由号已领取并本地持久化（仅面向服务器）':'未连接服务器，可稍后在设置中连接', me.code?'ok':'');
}

/* ================= 侧栏渲染 ================= */
function curSrv(){return me&&me.cur>=0&&Array.isArray(me.servers)?me.servers[me.cur]:null}
function friendId(f){
  if(!f)return null;
  if(f.sid)return f.sid;
  if(f.group)return 'g:'+String(f.fp||f.name);
  if(f.real&&f.fp)return 'u:'+f.fp;
  return 'n:'+f.name;
}
function sessionKey(n){
  if(n&&typeof n==='object')return friendId(n);
  if(Object.prototype.hasOwnProperty.call(sessions,n))return n;
  const f=friend(n);
  if(f&&Object.prototype.hasOwnProperty.call(sessions,f.name))return f.name;
  return f?friendId(f):n;
}
function sessionFor(n){return sessions[sessionKey(n)]}
function renderIdentity(){
  setAvatar($('meAv2'),me.space);setAvatar($('meAv3'),me.space);
  $('meName2').textContent=me.nick;$('meName3').textContent=me.nick;
  const s=curSrv();
  const sub=s?(s.name+' · '+(s.bootstrapped?'已自举':'未自举')):'未连接服务器';
  $('meSub2').textContent=sub;$('meSub3').textContent=sub;
  $('meSub2').className='me-sub'+(s?'':' off');$('meSub3').className='me-sub'+(s?'':' off');
  const myCode=$('myCode');
  if(myCode){myCode.textContent=me.code?displayRouteId(me.code):'未获取';myCode.onclick=()=>copyText(displayRouteId(me.code||''))}
  $('myFp').textContent=me.fp.slice(0,11)+'…';
  $('myFp').onclick=()=>copyText(me.fp);
  $('setCode').value=me.code?displayRouteId(me.code):'（未连接服务器）';
  const setCred=$('setCredCode');
  if(setCred)setCred.value=me.credentialCode||'（待签发或旧账号登录后自动补发）';
  const bootBtn=$('bootBtn');
  if(bootBtn){bootBtn.innerHTML='<svg class="ic"><use href="#i-radio"/></svg>'+(s&&s.bootstrapped?'已自举':'自举');bootBtn.title=(s&&s.bootstrapped)?'管理或取消自举':'把昵称+验证码发布到当前服务器'}
  const chromeMeta=$('chromeMeta');
  if(chromeMeta)chromeMeta.textContent=s?(s.bootstrapped?'在线 · '+s.name:'未自举 · '+s.name):'未连接服务器';
  renderFavCount();
}
function renderSessions(){
  const box=$('sessionList');
  const sessionCount=$('chatSessionCount');
  if(sessionCount)sessionCount.textContent=Object.keys(sessions).length?Object.keys(sessions).length+' 个会话':'暂无会话';
  if(!box)return;
  box.querySelectorAll('.sess').forEach(e=>e.remove());
  Object.keys(sessions).sort((a,b)=>((sessions[b].pinned?1:0)-(sessions[a].pinned?1:0))||(sessions[b].lastT-sessions[a].lastT)).forEach(n=>{
    const s=sessions[n],f=friend(n),label=f?f.name:n;
    const d=document.createElement('div');
    d.className='sess'+(current===n?' active':'');
    d.innerHTML=`<div class="avatar">${f?avatarHTML(f):esc(label[0]||'?')}</div>
      <div class="meta"><div class="n"><b>${esc(label)}</b><span>${s.msgs.length?s.msgs[s.msgs.length-1].t:''}</span></div>
      <div class="prev">${s.msgs.length?(s.msgs[s.msgs.length-1].who==='me'?'我：':'')+esc(s.msgs[s.msgs.length-1].text):'（无消息）'}</div></div>
      ${s.pinned?'<svg class="ic" style="width:11px;color:var(--accent-ink)"><use href="#i-pin"/></svg>':''}
      <span class="dot ${f&&f.online?'on':''}"></span>
      ${s.unread?'<span class="unread">'+s.unread+'</span>':''}`;
    d.onclick=()=>openSession(n);
    d.oncontextmenu=e=>{e.preventDefault();openContextMenu(e,n)};
    box.appendChild(d);
  });
  persistState(); // B12：任何会话/好友变化都会触发防抖存档
}

function setContactsFilter(filter){contactsFilter=filter||'all';renderContactsSidebar();renderContactsPage()}
function fMutedToggle(key){
  const f=friend(key);if(!f)return;
  f.muted=!f.muted;persistState();renderContactsSidebar();renderContactsPage();toast(f.muted?'已对「'+f.name+'」设置免打扰':'已取消「'+f.name+'」的免打扰','ok');
}
function contactListForFilter(){
  const people=friends.filter(f=>!f.group),groups=friends.filter(f=>f.group);
  return contactsFilter==='groups'?groups:contactsFilter==='people'?people:friends;
}
function renderContactsSidebar(){
  const side=$('side-contacts');if(!side||!me)return;
  const people=friends.filter(f=>!f.group),groups=friends.filter(f=>f.group),list=contactListForFilter();
  if(!contactsTarget||!friends.find(f=>friendId(f)===contactsTarget))contactsTarget=list[0]?friendId(list[0]):null;
  side.innerHTML=`<div class="side-view-head"><div><div class="side-view-kicker">通讯录</div><div class="side-view-title">联系人管理</div></div><span class="side-view-count">${friends.length} 位</span></div>
    <div class="side-view-list">
      <div class="side-section-title">联系人目录</div>
      <button class="side-nav ${contactsFilter==='all'?'sel':''}" type="button" data-contact-filter="all"><svg class="ic"><use href="#i-contacts"/></svg>全部联系人<span class="cnt">${friends.length}</span></button>
      <button class="side-nav ${contactsFilter==='people'?'sel':''}" type="button" data-contact-filter="people"><svg class="ic"><use href="#i-user"/></svg>好友<span class="cnt">${people.length}</span></button>
      <button class="side-nav ${contactsFilter==='groups'?'sel':''}" type="button" data-contact-filter="groups"><svg class="ic"><use href="#i-radio"/></svg>群聊<span class="cnt">${groups.length}</span></button>
      <div class="side-section-title" style="margin-top:8px">${contactsFilter==='groups'?'群聊列表':contactsFilter==='people'?'好友列表':'最近联系人'}</div>
      ${list.map(f=>{const key=friendId(f),sub=f.group?'群聊 · '+(f.members.length+1)+' 人':(f.online?'在线':'离线');return `<div class="side-contact ${contactsTarget===key?'sel':''}" data-contact-key="${esc(key)}"><div class="avatar">${avatarHTML(f)}</div><div class="meta"><div class="name">${esc(f.name)}</div><div class="sub">${esc(sub)}</div></div><span class="dot ${f.online?'on':''}"></span></div>`}).join('')||'<div class="side-empty">还没有联系人。点击右侧“添加联系人”开始。</div>'}
    </div>`;
  side.querySelectorAll('[data-contact-filter]').forEach(el=>el.addEventListener('click',()=>setContactsFilter(el.dataset.contactFilter)));
  side.querySelectorAll('[data-contact-key]').forEach(el=>{
    const key=el.dataset.contactKey;
    el.addEventListener('click',()=>{contactsTarget=key;renderContactsSidebar();renderContactsPage()});
    el.addEventListener('contextmenu',e=>{e.preventDefault();openContextMenu(e,key)});
  });
}
function renderContactsPage(){
  const body=$('contactsPageBody');if(!body||!me)return;
  const list=contactListForFilter();
  if(!contactsTarget||!list.find(f=>friendId(f)===contactsTarget))contactsTarget=list[0]?friendId(list[0]):null;
  const f=contactsTarget?friend(contactsTarget):null;
  if(!f){body.innerHTML='<div class="detail-page"><div class="empty-chat"><svg viewBox="0 0 120 96"><use href="#i-whale"/></svg><div class="ec-t">还没有联系人</div><div style="font-size:12px">点击右上角“添加联系人”开始</div></div></div>';renderContactsSidebar();return}
  const key=friendId(f),s=sessionFor(f.name)||sessionFor(key),canChat=!!s;
  const status=f.group?'群聊 · '+(f.members.length+1)+' 人':f.online?(f.mode==='relay'?'在线 · 服务器中转':'在线 · P2P 直连'):'离线 · '+(f.lastSeen||'未知');
  const posts=(f.space&&f.space.posts)||[];
  body.innerHTML=`<div class="detail-page">
    <div class="detail-hero"><div class="avatar">${avatarHTML(f)}</div><div style="min-width:0"><div class="name">${esc(f.name)}</div><div class="sign">${f.group?'群聊成员：'+(f.members.length+1)+' 人':esc(f.space&&f.space.sign||'（对方未设置签名）')}</div><div style="margin-top:7px">${badgeHTML(f)}</div></div></div>
    <div class="detail-actions">
      ${canChat?'<button class="btn-mini acc" type="button" onclick="showPage(\'chat\');openSession(\''+esc(key)+'\')"><svg class="ic"><use href="#i-chat"/></svg>发消息</button>':''}
      ${!f.group?'<button class="btn-mini" type="button" onclick="viewSpaceInPage(\''+esc(key)+'\')"><svg class="ic"><use href="#i-card"/></svg>查看空间</button>':''}
      ${canChat?'<button class="btn-mini" type="button" onclick="filesFilter=\''+esc(key)+'\';showPage(\'files\')"><svg class="ic"><use href="#i-folder"/></svg>会话文件</button>':''}
      ${(!f.group&&wsStore&&wsStore.activeId!=='local'&&f.fp)?'<button class="btn-mini acc" type="button" onclick="promoteFriendToLocal(\''+esc(f.fp)+'\')">加入本地账户</button>':''}
    </div>
    ${f.group?'<div class="detail-section-title">群成员</div><div class="detail-members">'+['我'].concat(f.members||[]).map(m=>{const sp=avatarOf(m);return '<div class="detail-member"><div class="avatar">'+avatarHTML(sp)+'</div><span>'+esc(m==='我'?me.nick+'（我）':m)+'</span></div>'}).join('')+'</div>':'<div class="detail-section-title">本地身份层</div><div class="detail-kv"><span>本地自称</span><span>'+esc(f.localNick||f.name)+(f.localExchanged?' · 已交换 ✓':' · 待交换')+'</span></div><div class="detail-kv"><span>本地指纹（fp）</span><span class="v" title="点击复制" onclick="copyText(\''+esc(f.fp||'')+'\')">'+esc(f.fp||'未交换')+'</span></div><div class="detail-section-title">云端绑定层</div><div class="detail-kv"><span>云端昵称</span><span>'+esc(f.cloudNick||f.name)+'</span></div><div class="detail-kv"><span>所属服务器</span><span class="v">'+esc(f.serverUrl||API)+'</span></div><div class="detail-kv"><span>在线状态</span><span>'+esc(status)+'</span></div><div class="detail-kv"><span>最近在线</span><span>'+esc(f.online?'现在在线':f.lastSeen||'未知')+'</span></div>'}
    <div class="detail-section-title">${f.group?'群说明':'TA 的空间动态'}</div>
    ${f.group?'<div class="hint mut">群聊不是空间联系人，文件和消息请从对应会话进入。</div>':posts.length?posts.slice(0,3).map(p=>'<div class="post"><div class="pt">'+esc(typeof p==='string'?p:p.text||'')+'<div class="ptm">'+esc(typeof p==='string'?'历史':p.t||'')+'</div></div></div>').join(''):'<div class="hint mut">还没有动态</div>'}
  </div>`;
  renderContactsSidebar();
}

function collectFileRows(){
  const rows=[];
  Object.entries(sessions).forEach(([key,s])=>{
    const f=friend(key),label=f?f.name:key;
    (s.msgs||[]).forEach((m,index)=>{
      const attachment=m.attachment||{},transferState=attachment.transferState||((m.fileData||m.img)?'complete':'receiving');
      const pending=['queued','sending','paused','receiving','pulling'].includes(transferState);
      const progress=Number.isFinite(Number(attachment.progress))?Math.max(0,Math.min(100,Number(attachment.progress))):null;
      if(m.file)rows.push({id:key+':'+index,key,label,fileId:attachment.fileId||null,name:m.file.name||'未命名文件',size:m.file.size||'未知大小',data:m.fileData||null,kind:m.who==='me'?'upload':'download',time:m.t||'—',transferState,progress,pending});
      else if(m.img||attachment.kind==='img')rows.push({id:key+':img:'+index,key,label,fileId:attachment.fileId||null,name:attachment.name||'图片',size:attachment.size?fmtSize(attachment.size):'图片',data:m.img||null,kind:m.who==='me'?'upload':'download',time:m.t||'—',transferState,progress,pending,image:true});
    });
  });
  return rows.sort((a,b)=>String(b.time).localeCompare(String(a.time)));
}
function normalizeFilesFilter(filter){
  const f=filter||'all';
  if(f==='downloading')return 'downloads';
  if(f==='uploads')return 'shares';
  if(!['all','downloads','shares'].includes(f)){
    const key=sessionKey(f);
    if(Object.prototype.hasOwnProperty.call(sessions,key))return key;
  }
  return f;
}
function setFilesFilter(filter){filesFilter=normalizeFilesFilter(filter);renderFilesPage()}
function renderFilesSidebar(){
  const side=$('side-files');if(!side||!me)return;
  filesFilter=normalizeFilesFilter(filesFilter);
  const rows=collectFileRows(),pending=rows.filter(r=>r.pending),shares=rows.filter(r=>r.kind==='upload');
  const sessionEntries=Object.keys(sessions).map(key=>{const f=friend(key);return {key,label:f?f.name:key,count:rows.filter(x=>x.key===key).length}});
  side.innerHTML=`<div class="side-view-head"><div><div class="side-view-kicker">文件管理</div><div class="side-view-title">传输任务</div></div><span class="side-view-count">${rows.length} 项</span></div>
    <div class="side-view-list"><div class="side-section-title">传输分类</div>
      <button class="side-nav ${filesFilter==='all'?'sel':''}" type="button" data-file-filter="all"><svg class="ic"><use href="#i-folder"/></svg>全部文件<span class="cnt">${rows.length}</span></button>
      <button class="side-nav ${filesFilter==='downloads'?'sel':''}" type="button" data-file-filter="downloads"><svg class="ic"><use href="#i-download"/></svg>下载<span class="cnt">${rows.filter(r=>r.kind==='download').length}</span></button>
      <button class="side-nav ${filesFilter==='shares'?'sel':''}" type="button" data-file-filter="shares"><svg class="ic"><use href="#i-upload"/></svg>我的共享<span class="cnt">${shares.length}</span></button>
      <div class="side-section-title" style="margin-top:8px">会话文件</div>
      ${sessionEntries.map(x=>`<div class="side-contact ${filesFilter===x.key?'sel':''}" data-file-filter="${esc(x.key)}"><div class="avatar"><svg class="ic"><use href="#i-chat"/></svg></div><div class="meta"><div class="name">${esc(x.label)}</div><div class="sub">${x.count} 个文件</div></div></div>`).join('')||'<div class="side-empty">还没有会话。聊天后会按会话归档文件。</div>'}
    </div>`;
  side.querySelectorAll('[data-file-filter]').forEach(el=>{
    const key=el.dataset.fileFilter;
    el.addEventListener('click',()=>setFilesFilter(key));
    // 文件页沿用聊天/通讯录的联系人右键菜单；分类按钮本身不弹菜单。
    if(!['all','downloads','shares'].includes(key))el.addEventListener('contextmenu',e=>{e.preventDefault();openContextMenu(e,key)});
  });
}
function attachmentTransferControls(row){
  if(!row.fileId)return '';
  const task=attachmentTask(row.fileId),tx=window.NET&&NET.attachmentTx&&NET.attachmentTx[row.fileId];
  if(!task&&!tx)return '';
  const paused=!!(task&&task.paused)||!!(tx&&tx.state==='paused');
  if(row.transferState==='failed')return '<span class="file-transfer-actions"><button class="file-action" type="button" data-attachment-action="retry" data-file-id="'+esc(row.fileId)+'" title="重试">↻</button><button class="file-action" type="button" data-attachment-action="cancel" data-file-id="'+esc(row.fileId)+'" title="移除任务">×</button></span>';
  return '<span class="file-transfer-actions"><button class="file-action" type="button" data-attachment-action="'+(paused?'resume':'pause')+'" data-file-id="'+esc(row.fileId)+'" title="'+(paused?'继续':'暂停')+'">'+(paused?'▶':'Ⅱ')+'</button><button class="file-action" type="button" data-attachment-action="cancel" data-file-id="'+esc(row.fileId)+'" title="取消">×</button></span>';
}
function bindAttachmentTransferControls(root){
  root.querySelectorAll('[data-attachment-action]').forEach(el=>el.addEventListener('click',event=>{event.stopPropagation();const action=el.dataset.attachmentAction,fileId=el.dataset.fileId;if(action==='pause')pauseAttachment(fileId);else if(action==='resume')resumeAttachment(fileId);else if(action==='cancel')cancelAttachment(fileId);else if(action==='retry')retryAttachment(fileId)}));
}
function fileProgressBar(r){
  const st=String(r.transferState||'');
  if(!['sending','receiving','pulling','paused','queued'].includes(st)&&!(r.kind==='upload'&&r.pending))return '';
  let pct=0,cls='';
  if(st==='paused'){pct=Number(r.progress||0);cls='st-paused'}
  else if(st==='failed'){pct=Number(r.progress||0);cls='st-failed'}
  else if(st==='pulling')pct=Number(r.progress||0);
  else if(r.kind==='upload'&&r.pending)pct=Number(r.progress||0);
  else if(r.pending)pct=Number(r.progress||0);
  else pct=Number(r.progress||0);
  pct=Math.max(0,Math.min(100,pct));
  return `<div class="file-progress"><div class="bar ${cls}" style="width:${pct}%"></div></div>`;
}
function renderFilesPage(){
  const body=$('filesPageBody');if(!body||!me)return;
  filesFilter=normalizeFilesFilter(filesFilter);
  const rows=collectFileRows(),pending=rows.filter(r=>r.pending),downloads=rows.filter(r=>r.kind==='download'),shares=rows.filter(r=>r.kind==='upload');
  const visible=filesFilter==='downloads'?downloads:filesFilter==='shares'?shares:filesFilter==='all'?rows:rows.filter(r=>r.key===filesFilter||sessionKey(filesFilter)===r.key);
  const sessionEntries=Object.keys(sessions).map(key=>{const f=friend(key);return {key,label:f?f.name:key,count:rows.filter(x=>x.key===key).length}});
  const title=filesFilter==='downloads'?'下载':filesFilter==='shares'?'我的共享':filesFilter==='all'?'全部文件':(sessionEntries.find(x=>x.key===filesFilter)||{}).label||'会话文件';
  body.innerHTML=`<div class="detail-page file-detail-page"><div class="workspace-main-head"><div><div class="workspace-main-title">${title}</div><div class="workspace-main-sub">P2P 传输：文件不经过云端，上传者需保持在线；每个文件独立成为共享任务。</div></div></div>
    <div class="file-policy"><svg class="ic"><use href="#i-upload"/></svg><span>我的共享一次只上传一个文件，其余申请排队。每个文件独立成为共享任务，可查看下载历史、排队顺序和速度；并发人数 <input class="share-concurrency" type="number" min="1" step="1" inputmode="numeric" aria-label="共享并发人数" value="${shareConcurrency}" onchange="setShareConcurrency(this.value)"> 人</span></div>
     ${visible.length?visible.map((r,i)=>{const state=r.transferState,status=state==='failed'?'传输失败':state==='cancelled'?'已取消':state==='paused'?'已暂停'+(r.progress==null?'':' · '+r.progress+'%'):state==='ready'?(r.kind==='upload'?'等待对方下载 · 点击后传输':'等待下载 · 点击获取'):state==='pulling'?'下载中 · 0%':r.kind==='upload'?(r.pending?(r.progress==null?'共享排队中':'共享中 · '+r.progress+'%'):'共享中 · '+shareConcurrency+' 人并发'):r.pending?'下载中 · 0% · 排队 1':'已下载 · 100%';return `<div class="file-row"><div class="file-icon"><svg class="ic"><use href="#i-${r.image?'img':'clip'}"/></svg></div><div class="meta"><div class="name" title="${esc(r.name)}">${esc(r.name)}</div><div class="sub">${esc(r.label)} · ${esc(r.size)} · ${esc(r.time)}${r.kind==='upload'?' · 排队 0':r.pending?' · 速度等待上传者':''}</div>${fileProgressBar(r)}</div><span class="status ${r.pending||state==='failed'?'wait':''}">${status}</span>${r.data&&!r.pending?'<a class="file-action" href="'+r.data+'" download="'+esc(r.name)+'" title="下载"><svg class="ic"><use href="#i-download"/></svg></a>':(r.kind==='download'&&r.fileId&&(state==='ready'||state==='failed')?'<button class="file-action" type="button" title="点击下载" onclick="requestAttachmentPull(\''+esc(r.key)+'\',\''+esc(r.fileId)+'\')"><svg class="ic"><use href="#i-download"/></svg></button>':'<button class="file-action" type="button" title="等待上传者在线" onclick="toast(\'等待上传者在线后开始传输\')"><svg class="ic"><use href="#i-download"/></svg></button>')}${attachmentTransferControls(r)}<button class="file-action" type="button" title="打开会话" onclick="showPage(\'chat\');openSession(\'${esc(r.key)}\')"><svg class="ic"><use href="#i-chat"/></svg></button></div>`}).join(''):'<div class="hint mut" style="margin-top:12px">这个分类还没有文件。可以在聊天窗口底部使用回形针发送文件。</div>'}
  </div>`;
   renderFilesSidebar();
   bindAttachmentTransferControls(body);
}

async function syncOwnDeviceSessions(){
  if(!me||!me.code)return;
  const result=await api('/devices?code='+encodeURIComponent(me.code));
  const devices=Array.isArray(result.devices)?result.devices:[];
  const seen=new Set();
  devices.forEach(device=>{
    if(!device||!device.id||device.id===me.deviceId)return;
    const fp='self:'+device.id,key='self:'+device.id,label=device.label||(device.platform==='android'?'我的手机':'我的电脑');
    seen.add(device.id);
    let f=friends.find(item=>item.selfDevice&&item.deviceId===device.id);
    if(!f){
      f={sid:key,name:label,fp,code:me.code,pub:me.pub,deviceId:device.id,selfDevice:true,real:true,whale:true,online:Date.now()-Number(device.lastSeen||0)<65000,mode:'等待连接',lastSeen:'尚未连接',space:{avatar:'whale',sign:'我的自有设备',posts:[]}};
      friends.push(f);
    }else{
      f.name=label;f.code=me.code;f.pub=me.pub;f.online=Date.now()-Number(device.lastSeen||0)<65000;f.lastSeen=f.online?'现在在线':'离线';
    }
    sessions[f.sid]=sessions[f.sid]||{unread:0,lastT:Date.now(),msgs:[]};
    if(window.NET){NET.registerPeer(fp,{code:me.code,pub:me.pub,name:label,deviceId:device.id});NET.connectPeer(fp)}
  });
  friends.filter(item=>item.selfDevice&&!seen.has(item.deviceId)).forEach(item=>{item.online=false;item.mode='已撤销或离线';});
  renderSessions();renderContactsSidebar();renderSpaceSidebar();renderFilesSidebar();persistState();
}

function friend(n){
  if(n&&typeof n==='object')return n;
  return friends.find(f=>f.sid===n||f.name===n||friendId(f)===n);
}

/* ================= 联系人右键菜单（聊天/通讯录共用） ================= */
function openContextMenu(e,n){
  const f=friend(n),menu=$('contactContext');
  if(!f||!menu)return;
  contextTarget=friendId(f);
  const s=sessionFor(contextTarget);
  const pin=menu.querySelector('[data-context-action="pin"] span');
  const mute=menu.querySelector('[data-context-action="mute"] span');
  if(pin)pin.textContent=s&&s.pinned?'取消置顶':'置顶会话';
  if(mute)mute.textContent=f.muted?'取消免打扰':'设置免打扰';
  menu.classList.remove('hidden');
  const pad=8,w=menu.offsetWidth,h=menu.offsetHeight;
  menu.style.left=Math.max(pad,Math.min(e.clientX,window.innerWidth-w-pad))+'px';
  menu.style.top=Math.max(pad,Math.min(e.clientY,window.innerHeight-h-pad))+'px';
}
function hideContextMenu(){const menu=$('contactContext');if(menu)menu.classList.add('hidden');contextTarget=null}
function contextAction(action){
  const f=friend(contextTarget);if(!f){hideContextMenu();return}
  const key=friendId(f);hideContextMenu();
  if(action==='chat'){showPage('chat');openSession(key);return}
  if(action==='card'){showPage('chat');openPersonCard(key);return}
  if(action==='pin'){togglePin(key);return}
  if(action==='mute'){
    fMutedToggle(key);return;
  }
  if(action==='files'){filesFilter=key;showPage('files');return}
  if(action==='remove'){
    const idx=friends.findIndex(x=>friendId(x)===key);if(idx<0)return;
    const sk=sessionKey(key);
    friends.splice(idx,1);delete sessions[key];delete sessions[sk];if(current===key||current===sk){current=null;showPage('chat');$('chatBox').classList.add('hidden');$('chatEmpty').classList.remove('hidden')}
    renderSessions();renderContactsSidebar();renderContactsPage();renderSpaceSidebar();renderFilesSidebar();persistState();toast('已从通讯录移除「'+f.name+'」','ok');
  }
}
document.querySelectorAll('#contactContext [data-context-action]').forEach(btn=>btn.addEventListener('click',()=>contextAction(btn.dataset.contextAction)));

/* ================= 添加联系人 / 自举（发布 / 取消，B6 接真服务器） ================= */
function openAddContact(){
  if(!me){toast('请先完成本机账号向导','err');return}
  const s=curSrv();if(!s){toast('未连接服务器——请先在「设置」中连接','err');return}
  const t=$('addBootTitle');if(t)t.textContent=s.bootstrapped?'管理自举':'自举';
  openModal('m-add-contact');
}
function chooseAddMode(mode){
  closeModal('m-add-contact');
  if(mode==='search'){openFind();return}
  openBootstrapDialog();
}
function openBootstrapDialog(){
  const s=curSrv();if(!s){toast('未连接服务器——请先在「设置」中连接','err');return}
  if(!me.localNick)me.localNick=me.nick;
  $('bootNick').value=(s&&s.cloudNick)||me.localNick||me.nick;$('bootVc').value=(s&&s.vc)||me.vc||'';
  const active=!!s.bootstrapped,cancel=$('bootCancel'),publish=$('bootPublish');
  if(cancel)cancel.classList.toggle('hidden',!active);
  if(publish)publish.innerHTML='<svg class="ic"><use href="#i-radio"/></svg>'+(active?'更新公开资料':'发布到服务器');
  openModal('m-boot');
}
async function cancelBootstrap(){
  const s=curSrv();if(!s||!me.code)return;
  try{
    await api('/unbootstrap',{method:'POST',body:JSON.stringify({code:me.code})});
    s.bootstrapped=false;renderIdentity();renderContactsSidebar();closeModal('m-boot');toast('已取消自举：你在 '+s.name+' 上不再可被搜到','ok');
  }catch(err){
    if(err&&err.message==='unknown code'&&Number.isInteger(me.cur)&&me.cur>=0){
      try{
        await connectServer(me.cur);
        const repaired=curSrv();
        if(repaired)repaired.bootstrapped=false;
        renderIdentity();renderContactsSidebar();closeModal('m-boot');
        toast('云端身份已失效，已修复本机状态；请重新自举','ok');
        return;
      }catch(repairError){err=repairError}
    }
    toast('取消自举失败：'+err.message,'err')
  }
}
async function onBootClick(){
  const s=curSrv();
  if(!s){toast('未连接服务器——请先在「设置」中连接','err');return}
  if(!me.code){toast('尚未领取路由号——请重启应用完成向导','err');return}
  openBootstrapDialog();
}
async function doBootstrap(){
  const s=curSrv();if(!s)return;
  const nick=$('bootNick').value.trim(),vc=$('bootVc').value.trim();
  if(nick.length<2||nick.length>16){toast('昵称需要 2–16 个字符','err');return}
  closeModal('m-boot');
  toast('正在向 '+s.name+' 发布「'+nick+'」…');
  try{
    const d=await api('/bootstrap',{method:'POST',body:JSON.stringify({code:me.code,nick,vc})});
    if(!me.localNick)me.localNick=me.nick||nick;
    s.cloudNick=nick;s.vc=vc;s.code=me.code;s.bootstrapped=true;
    me.vc=vc;
    if(window.cfw&&window.cfw.identity)await window.cfw.identity.set({nick:me.localNick,vc});
    renderIdentity();
    renderServers();
    renderContactsSidebar();
    persistState();
    toast('自举完成：在 '+s.name+' 上以「'+nick+'」公开'+(d.hasVc?'（需凭验证码加你）':'（未设验证码，任何人可加）'),'ok');
  }catch(err){
    toast('自举失败：'+(err.message==='nick already in use'?'这个昵称已被占用，请换一个':err.message),'err');
  }
}

/* ================= 会话与聊天 ================= */
function openSession(n){
  const f=friend(n),key=sessionKey(n);
  if(!f||!sessions[key])return;
  current=key;
  const unreadIds=(sessions[key].msgs||[]).filter(m=>m.who==='them'&&!m.read&&m.mid).map(m=>m.mid);
  sessions[key].unread=0;
  (sessions[key].msgs||[]).forEach(m=>{if(m.who==='them')m.read=true});
  if(unreadIds.length)persistState();
  $('chatEmpty').classList.add('hidden');$('chatBox').classList.remove('hidden');
  $('peerName').textContent=f.name;
  $('peerSign').textContent=(f.space&&f.space.sign)?'「'+f.space.sign+'」':'';
  hidePeerCard();
  renderBadge();renderMessages();renderSessions();
  $('msgInput').disabled=!f.online;
  $('msgInput').placeholder=f.online?'输入消息，回车发送…':'对方离线——去「档案 / 连接」发起直连';
  $('sendBtn').disabled=!f.online;
  $('connLog').classList.add('hidden');
  if(f.real&&unreadIds.length&&window.NET)NET.sendTo(f.fp,{t:'read',mids:unreadIds}).catch(()=>{});
}
function renderBadge(){
  const f=friend(current),b=$('peerBadge');
  if(f.group){b.textContent='群聊 · '+(f.members.length+1)+' 人';b.className='badge direct';return}
  if(!f.online){b.textContent='离线 · 上次 '+f.lastSeen;b.className='badge off'}
  else if(f.mode==='relay'){b.textContent='在线 · 经服务器中转（仍加密）';b.className='badge relay'}
  else{b.textContent='在线 · P2P 直连';b.className='badge direct'}
}
function renderMessages(){
  const box=$('messages');box.innerHTML='';
  const f=friend(current);
  const q=String(window.__desktopChatSearch||'').trim().toLowerCase();
  let matched=0;
  sessions[current].msgs.forEach((m,i)=>{
    if(q&&!String(m.text||'').toLowerCase().includes(q))return;
    if(q)matched++;
    const av=m.who==='me'?avatarHTML(me.space):(m.from?avatarHTML(avatarOf(m.from)):avatarHTML(f));
    const d=document.createElement('div');d.className='msg '+m.who;
    if(m.mid)d.dataset.mid=m.mid;
    let inner='';
    if(m.recall){inner+='<i style="opacity:.6">此消息已撤回</i>';}
    else{
      if(m.from&&m.who==='them')inner+='<span class="from">'+esc(m.from)+'</span>';
      if(m.replyTo&&m.replyTo.preview){
        inner+='<div class="reply-quote" style="font-size:11px;padding:4px 8px;margin-bottom:5px;border-left:2px solid #0ea5e9;background:rgba(14,165,233,.08);border-radius:4px;opacity:.9;"><strong>'+esc(m.replyTo.nick||'回复')+'</strong>: '+esc(String(m.replyTo.preview).slice(0,60))+'</div>';
      }
      if(m.audio){
        inner+='<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;"><span>🎙</span><audio controls preload="metadata" src="'+esc(m.audio)+'" style="height:30px;max-width:220px;"></audio></div>';
      }
      const imageAttachment=!!(m.attachment&&m.attachment.kind==='img')||!!m.img;
      const videoAttachment=!!(m.attachment&&m.attachment.kind==='video');
      const mediaAttachment=m.attachment&&(m.attachment.kind==='img'||m.attachment.kind==='video')?m.attachment:null;
      const imgTx=mediaAttachment?String(mediaAttachment.transferState||''):'';
      const imgPct=imgTx==='sending'||imgTx==='receiving'||imgTx==='pulling'||imgTx==='paused'?(mediaAttachment.progress==null?'':' '+mediaAttachment.progress+'%'):'';
      const imgInFlight=!!imgTx&&imgTx!=='complete'&&imgTx!=='failed'&&imgTx!=='cancelled'&&!(m.who==='me'&&imgTx==='ready');
      const thumbData=mediaAttachment?attachmentThumbnailData(mediaAttachment):null;
      const canPull=m.who==='them'&&mediaAttachment&&mediaAttachment.fileId&&(imgTx==='ready'||imgTx==='failed'||imgTx==='waiting');
      const pullClick=canPull?' onclick="requestAttachmentPull(\''+esc(current)+'\',\''+esc(mediaAttachment.fileId)+'\')" style="cursor:pointer"':'';
      const waitCancel=imgTx==='waiting'&&mediaAttachment&&mediaAttachment.fileId?'<a class="pull-wait-cancel" title="停止等待" onclick="event.stopPropagation();cancelAttachmentPull(\''+esc(current)+'\',\''+esc(mediaAttachment.fileId)+'\')" style="display:inline-block;font-size:11px;color:var(--muted,#8a8f98);cursor:pointer;margin-top:4px">取消等待</a>':'';
      const mediaTip=imgTx==='ready'?(m.who==='me'?(videoAttachment?'等待对方点击下载':'等待对方点击下载原图'):(videoAttachment?'视频 · 点击加载':'图片 · 点击查看原图')):imgTx==='pulling'?(videoAttachment?'视频下载中'+imgPct+'…':'原图下载中'+imgPct+'…'):imgTx==='paused'?'原图传输已暂停'+imgPct:imgTx==='waiting'?(videoAttachment?'等待对方上线后自动下载 · 点击立即重试':'等待对方上线后自动下载 · 点击立即重试'):(m.who==='me'?(videoAttachment?'视频发送中'+imgPct+'…':'原图发送中'+imgPct+'…'):(imgTx==='failed'?'传输失败 · 点击重试':'原图接收中'+imgPct+'…'));
      if(videoAttachment){
        if(m.fileData)inner+='<video class="msg-img" src="'+esc(m.fileData)+'" controls preload="metadata"></video>';
        else if(thumbData)inner+='<img class="msg-img msg-thumb" src="'+esc(thumbData)+'" alt="视频预览" title="'+mediaTip+'"'+pullClick+'>'+(imgTx==='waiting'?waitCancel:'');
        else inner+='<span class="attachment-placeholder'+(imgTx==='failed'?' failed':'')+'"'+pullClick+'>'+(imgTx==='failed'?'视频传输失败 · 点击重试':(imgTx==='waiting'?'视频 · 等待对方上线后自动下载 · 点击立即重试':(m.who==='me'?'视频发送中'+imgPct+'…':(imgTx==='pulling'?'视频下载中'+imgPct+'…':'视频 · 点击加载'))))+'</span>'+(imgTx==='waiting'?waitCancel:'');
      }
      else if(m.img&&!imgInFlight)inner+='<img class="msg-img" src="'+esc(m.img)+'" alt="图片" title="点击预览" onclick="openImagePreview('+i+')">';
      else if(imageAttachment&&imgInFlight&&(m.img||thumbData))inner+='<img class="msg-img msg-thumb" src="'+esc(m.img||thumbData)+'" alt="图片预览" title="'+mediaTip+'"'+pullClick+'>'+(imgTx==='waiting'?waitCancel:'');
      else if(imageAttachment)inner+='<span class="attachment-placeholder'+(imgTx==='failed'?' failed':'')+'"'+(canPull?pullClick:'')+'>'+(imgTx==='failed'?'图片传输失败 · 点击重试':(imgTx==='waiting'?'图片 · 等待对方上线后自动下载 · 点击立即重试':(imgTx==='paused'?'图片传输已暂停'+imgPct:(m.who==='me'?'图片发送中'+imgPct+'…':(imgTx==='ready'?'图片 · 点击查看原图':'图片接收中'+imgPct+'…')))))+'</span>'+(imgTx==='waiting'?waitCancel:'');
      if(m.file){
        const fileState=m.fileData?'':(m.attachment?(imgTx==='failed'?' · 传输失败':imgTx==='waiting'?' · 等待对方上线后自动下载':imgTx==='ready'?' · 点击下载':imgTx==='pulling'?' · 下载中'+imgPct+'…':(imgTx==='paused'?' · 已暂停'+imgPct:' · 接收中'+imgPct)):' · 接收中');
        inner+=(m.fileData?'<a class="fchip" href="'+m.fileData+'" download="'+esc(m.file.name)+'" style="text-decoration:none;color:inherit">':'<span class="fchip">')+'<svg class="ic"><use href="#i-clip"/></svg><span>'+esc(m.file.name)+'</span><i>'+m.file.size+fileState+'</i>'+(m.fileData?'</a>':'</span>');
      }
      if(m.text&&!(imageAttachment&&m.text==='[图片]')&&!(videoAttachment&&m.text==='[视频]')&&!(m.audio&&m.text==='[语音]'))inner+=esc(m.text)+(m.edited?'<span style="font-size:10px;opacity:.6;margin-left:5px;">(已编辑)</span>':'');
      if(m.reactions&&Object.keys(m.reactions).length){
        const pills=Object.entries(m.reactions).filter(([,arr])=>Array.isArray(arr)&&arr.length).map(([em,arr])=>'<span class="react-pill" onclick="event.stopPropagation();reactDesktopMsg('+i+',\''+em+'\')" style="display:inline-flex;align-items:center;gap:2px;font-size:11px;padding:1px 6px;border-radius:999px;background:rgba(14,165,233,.12);cursor:pointer;margin-right:4px;">'+em+' '+arr.length+'</span>').join('');
        if(pills)inner+='<div style="margin-top:4px;">'+pills+'</div>';
      }
    }
    const quickActs=m.recall?'':('<span class="msg-act" title="引用回复" onclick="event.stopPropagation();setDesktopReply('+i+')" style="cursor:pointer;margin-left:5px;opacity:.75;">↩</span><span class="msg-act" title="点赞回应" onclick="event.stopPropagation();reactDesktopMsg('+i+',\'👍\')" style="cursor:pointer;margin-left:4px;opacity:.75;">👍</span>'+(m.who==='me'&&m.text&&!m.img&&!m.file&&!m.audio?'<span class="msg-act" title="编辑" onclick="event.stopPropagation();editDesktopMsg('+i+')" style="cursor:pointer;margin-left:4px;opacity:.75;">✎</span>':''));
    inner+='<span class="t">'+(m.t!=='—'?m.t:'')+(m.who==='me'?rcpt(m)+(m.recall?'':'<svg class="ic st" title="撤回" onclick="event.stopPropagation();recallMsg('+i+')"><use href="#i-trash"/></svg>'):'')+quickActs+'<svg class="ic st '+(m.star?'on':'')+'" title="星标收藏" onclick="event.stopPropagation();toggleStar('+i+')"><use href="#i-star"/></svg></span>';
    const avTap=m.who==='me'?"openSpace('me')":"openPersonCard('"+(m.from||current)+"')";
    d.innerHTML='<div class="mav" style="cursor:pointer" title="'+(m.who==='me'?'我的空间':'查看资料')+'" onclick="'+avTap+'">'+av+'</div><div class="mbub">'+inner+'</div>';
    box.appendChild(d);
  });
  const cnt=$('chatSearchCount'); if(cnt)cnt.textContent=q?(matched+' 条匹配'):'';
  box.scrollTop=box.scrollHeight;
}
let MIDSEQ=0;
function pushMsg(n,who,text,from,extra){const key=sessionKey(n),s=sessionFor(key);if(!s)return null;const m={who,text,t:nowT(),read:who==='them'&&current===key};if(who==='me'){m.mid=(me&&me.fp?me.fp.replace(/[^0-9A-Fa-f]/g,''):'L')+':'+(++MIDSEQ);m.receipt='blocked'}if(from)m.from=from;if(extra)Object.assign(m,extra);s.msgs.push(m);s.lastT=Date.now();
  if(current===key)renderMessages();else s.unread++;
  renderSessions();return m}
function newAttachmentId(){
  const bytes=crypto.getRandomValues(new Uint8Array(12));
  return 'f:'+Date.now().toString(36)+':'+Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}
function attachmentMetaOnly(meta){
  const out={};
  ['fileId','kind','name','mime','size','thumbnail','totalChunks','chunkSize','sha256','transferState'].forEach(key=>{
    if(meta&&meta[key]!==undefined&&meta[key]!==null)out[key]=meta[key];
  });
  return out;
}
function attachmentTransferMeta(dataUrl,meta){
  const raw=String(dataUrl||'').slice(String(dataUrl||'').indexOf(',')+1);
  return Object.assign({},meta,{totalChunks:Math.max(1,Math.ceil(raw.length/48000)),chunkSize:48000});
}
function createAttachmentThumbnail(dataUrl){
  if(typeof Image==='undefined'||typeof document==='undefined'||!/^data:image\//i.test(String(dataUrl||'')))return Promise.resolve(null);
  return new Promise(resolve=>{
    const image=new Image();
    image.onload=()=>{try{const max=256,scale=Math.min(1,max/image.naturalWidth||1,max/image.naturalHeight||1),w=Math.max(1,Math.round(image.naturalWidth*scale)),h=Math.max(1,Math.round(image.naturalHeight*scale)),canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;const ctx=canvas.getContext('2d');if(!ctx)return resolve(null);ctx.drawImage(image,0,0,w,h);const thumb=canvas.toDataURL('image/jpeg',.72);resolve(thumb.length<=180000?{mime:'image/jpeg',dataUrl:thumb,size:Math.max(0,Math.round((thumb.length-23)*3/4))}:null)}catch(error){resolve(null)}};
    image.onerror=()=>resolve(null);
    image.src=String(dataUrl);
  });
}
function createVideoThumbnail(dataUrl){
  if(typeof document==='undefined'||!/^data:video\//i.test(String(dataUrl||'')))return Promise.resolve(null);
  return new Promise(resolve=>{
    const video=document.createElement('video');
    video.muted=true;video.playsInline=true;video.preload='metadata';
    let settled=false;
    const done=value=>{if(settled)return;settled=true;clearTimeout(timer);try{video.pause();video.removeAttribute('src');video.load()}catch(error){}resolve(value)};
    const timer=setTimeout(()=>done(null),6000);
    video.onloadeddata=()=>{try{video.currentTime=Math.min(.5,(Number(video.duration)||1)/3)}catch(error){setTimeout(()=>done(null),1500)}};
    video.onseeked=()=>{try{const max=256,scale=Math.min(1,max/(video.videoWidth||1),max/(video.videoHeight||1)),w=Math.max(1,Math.round((video.videoWidth||1)*scale)),h=Math.max(1,Math.round((video.videoHeight||1)*scale)),canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;const ctx=canvas.getContext('2d');if(!ctx)return done(null);ctx.drawImage(video,0,0,w,h);const thumb=canvas.toDataURL('image/jpeg',.72);done(thumb.length<=180000?{mime:'image/jpeg',dataUrl:thumb,size:Math.max(0,Math.round((thumb.length-23)*3/4))}:null)}catch(error){done(null)}};
    video.onerror=()=>done(null);
    video.src=String(dataUrl);
  });
}
function attachmentThumbnailData(meta){
  const value=meta&&meta.thumbnail&&typeof meta.thumbnail.dataUrl==='string'?meta.thumbnail.dataUrl:'';
  return /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]*={0,2}$/i.test(value)&&value.length<=180000?value:null;
}
async function cacheAttachmentLocally(dataUrl,meta){
  const base=attachmentMetaOnly(meta);
  if(window.cfw&&window.cfw.attachments&&window.cfw.attachments.saveDataUrl){
    const saved=await window.cfw.attachments.saveDataUrl(Object.assign({},base,{dataUrl}));
    if(!saved||!saved.ok)throw new Error(saved&&saved.error||'附件本地缓存失败');
    if(base.sha256&&saved.sha256&&base.sha256!==saved.sha256)throw new Error('附件校验失败');
    return Object.assign(base,{fileId:saved.fileId||base.fileId,name:saved.name||base.name,mime:saved.mime||base.mime,size:saved.size??base.size,sha256:saved.sha256||base.sha256});
  }
  return base;
}
const pendingAttachmentData={};
function markAttachmentFailed(sessionId,fileId){
  if(!sessionId||!fileId)return;
  const session=sessions[sessionId];
  const message=session&&session.msgs&&session.msgs.find(item=>item.attachment&&item.attachment.fileId===fileId);
  if(message){message.attachment=Object.assign({},message.attachment,{transferState:'failed'});if(current===sessionId)renderMessages();renderFilesPage();persistState();}
}
async function hydrateAttachmentMessages(){
  const api=window.cfw&&window.cfw.attachments;if(!api||!api.readDataUrl)return;
  const jobs=[];
  Object.values(sessions).forEach(s=>(s.msgs||[]).forEach(m=>{
    const a=m.attachment;if(!a||!a.fileId||m.img||m.fileData)return;
    jobs.push(api.readDataUrl(a.fileId).then(saved=>{
      if(!saved||!saved.ok)return;
      if(a.sha256&&saved.sha256&&a.sha256!==saved.sha256)return;
      if(a.kind==='img'||String(a.mime||saved.mime||'').startsWith('image/'))m.img=saved.dataUrl;else m.fileData=saved.dataUrl;
    }).catch(()=>{}));
  }));
  await Promise.all(jobs);
  if(current&&sessions[current])renderMessages();
  renderFilesPage();
}
function markRead(n){const s=sessionFor(n);if(s)s.msgs.forEach(m=>{if(m.who==='me'){m.read=true;m.receipt='read'}})}
function outboxTaskId(task){return String(task&&task.id||'')}
function outboxMessage(sessionId,fp,m,payload){
  if(!m||!fp)return;
  const id='msg:'+String(m.mid||'');
  if(!outbox.some(task=>outboxTaskId(task)===id))outbox.push({id,kind:'message',sessionId,fp,mid:m.mid,payload,attempts:0,nextAt:0,createdAt:Date.now()});
  persistState();
}
function scheduleOutbox(task,delay){
  const id=outboxTaskId(task);if(!id)return;
  clearTimeout(outboxTimers[id]);
  outboxTimers[id]=setTimeout(()=>{delete outboxTimers[id];flushOutbox(task.fp,false).catch(()=>{})},Math.max(1000,delay||1000));
}
async function readAttachmentForTask(task,message){
  const inline=message&&(message.img||message.fileData);
  const api=window.cfw&&window.cfw.attachments;
  // 优先 Blob 流式：避免整文件 Data URL 常驻内存
  if(api&&api.readBlob&&task.fileId){
    try{
      const saved=await api.readBlob(task.fileId);
      if(saved&&saved.ok&&saved.buffer){
        if(task.payload&&task.payload.attachment&&task.payload.attachment.sha256&&saved.sha256&&task.payload.attachment.sha256!==saved.sha256)throw new Error('附件缓存校验失败');
        return new Blob([saved.buffer],{type:saved.mime||'application/octet-stream'});
      }
    }catch(e){/* fall through to dataUrl path */}
  }
  if(inline)return inline;
  if(!api||!api.readDataUrl)throw new Error('当前环境无法读取附件缓存');
  const saved=await api.readDataUrl(task.fileId);
  if(!saved||!saved.ok||!saved.dataUrl)throw new Error('附件缓存不存在');
  if(task.payload&&task.payload.attachment&&task.payload.attachment.sha256&&saved.sha256&&task.payload.attachment.sha256!==saved.sha256)throw new Error('附件缓存校验失败');
  return saved.dataUrl;
}
function queueAttachment(sessionId,fp,message,payload){
  const fileId=payload&&payload.attachment&&payload.attachment.fileId;if(!message||!fp||!fileId)return;
  const id='att:'+String(fileId);
  if(!outbox.some(task=>outboxTaskId(task)===id))outbox.push({id,kind:'attachment',sessionId,fp,mid:message.mid,fileId,payload,attempts:0,nextAt:0,paused:false,createdAt:Date.now()});
  if(message.attachment)message.attachment=Object.assign({},message.attachment,{transferState:'queued'});
  persistState();
}
function attachmentTask(fileId){return outbox.find(task=>task&&task.kind==='attachment'&&String(task.fileId)===String(fileId))||null}
function attachmentMessage(task){return task&&sessionFor(task.sessionId)?.msgs?.find(item=>item.mid===task.mid)||null}
function refreshAttachmentViews(task){if(task&&current===task.sessionId)renderMessages();if(currentPage==='files')renderFilesPage();persistState()}
function pauseAttachment(fileId){
  const task=attachmentTask(fileId),message=attachmentMessage(task),active=window.NET&&NET.pauseAttachment&&NET.pauseAttachment(fileId);
  if(!task&&!active)return toast('这个附件当前没有可暂停的传输','err');
  if(task){task.paused=true;clearTimeout(outboxTimers[outboxTaskId(task)]);if(message?.attachment)message.attachment=Object.assign({},message.attachment,{transferState:'paused'})}
  refreshAttachmentViews(task);toast('附件传输已暂停');
}
function resumeAttachment(fileId){
  const task=attachmentTask(fileId),message=attachmentMessage(task),active=window.NET&&NET.resumeAttachment&&NET.resumeAttachment(fileId);
  if(!task&&!active)return toast('这个附件当前没有可继续的传输','err');
  if(task){task.paused=false;task.nextAt=0;if(message?.attachment)message.attachment=Object.assign({},message.attachment,{transferState:'queued'});flushOutbox(task.fp,false).catch(()=>{})}
  refreshAttachmentViews(task);toast('附件传输已继续');
}
function cancelAttachment(fileId){
  const task=attachmentTask(fileId),message=attachmentMessage(task),active=window.NET&&NET.cancelAttachment&&NET.cancelAttachment(fileId);
  if(!task&&!active)return toast('这个附件当前没有可取消的传输','err');
  if(task){clearTimeout(outboxTimers[outboxTaskId(task)]);outbox=outbox.filter(item=>outboxTaskId(item)!==outboxTaskId(task));if(message?.attachment)message.attachment=Object.assign({},message.attachment,{transferState:'cancelled'})}
  refreshAttachmentViews(task);toast('附件传输已取消');
}
function retryAttachment(fileId){
  const task=attachmentTask(fileId),message=attachmentMessage(task);
  if(!task)return toast('没有找到可重试的附件任务','err');
  task.paused=false;task.attempts=0;task.nextAt=0;if(message?.attachment)message.attachment=Object.assign({},message.attachment,{transferState:'queued'});
  refreshAttachmentViews(task);flushOutbox(task.fp,true).catch(()=>{});
}
const pullTimers={};
function showImageLightbox(src){
  if(!src)return;
  let box=document.getElementById('imgLightbox');
  if(!box){box=document.createElement('div');box.id='imgLightbox';box.className='img-lightbox';box.addEventListener('click',()=>closeImageLightbox());document.body.appendChild(box)}
  box.innerHTML='<img src="'+esc(src)+'" alt="图片预览">';
  box.classList.add('open');
  document.body.style.overflow='hidden';
}
function closeImageLightbox(){
  const box=document.getElementById('imgLightbox');
  if(box)box.classList.remove('open');
  document.body.style.overflow='';
}
function openImagePreview(index){
  const s=sessionFor(current),m=s&&s.msgs&&s.msgs[Number(index)];
  const src=m&&m.img;
  if(!src)return toast('图片尚未就绪，无法预览','err');
  showImageLightbox(src);
}
const pullRetryTimers={};
const PULL_RETRY_DELAYS=[30000,60000,120000,300000];
function waitingPullsFor(fp){
  const out=[];
  Object.keys(sessions).forEach(sid=>{
    const f=friend(sid);if(!f||f.fp!==fp)return;
    (sessions[sid].msgs||[]).forEach(m=>{if(m&&m.attachment&&m.who==='them'&&String(m.attachment.transferState)==='waiting')out.push({key:sid,fileId:String(m.attachment.fileId)})});
  });
  return out;
}
function scheduleWaitingPull(key,fileId,attempt){
  const fid=String(fileId||'');clearTimeout(pullRetryTimers[fid]);
  const s=sessionFor(key),m=s&&s.msgs&&s.msgs.find(item=>item.attachment&&String(item.attachment.fileId)===fid);
  if(!m||!m.attachment)return;
  m.attachment=Object.assign({},m.attachment,{transferState:'waiting'});
  persistState();if(current===key)renderMessages();renderFilesPage();
  pullRetryTimers[fid]=setTimeout(()=>{delete pullRetryTimers[fid];requestAttachmentPull(key,fid,Number(attempt)||0).catch(()=>{})},PULL_RETRY_DELAYS[Math.min(Math.max(Number(attempt)||0,0),PULL_RETRY_DELAYS.length-1)]);
}
async function retryWaitingPullsFor(fp){
  if(!window.NET)return;
  waitingPullsFor(fp).forEach(item=>{clearTimeout(pullRetryTimers[item.fileId]);delete pullRetryTimers[item.fileId];requestAttachmentPull(item.key,item.fileId,0).catch(()=>{})});
}
function cancelAttachmentPull(key,fileId){
  const fid=String(fileId||'');clearTimeout(pullTimers[fid]);clearTimeout(pullRetryTimers[fid]);delete pullTimers[fid];delete pullRetryTimers[fid];
  const s=sessionFor(key),m=s&&s.msgs&&s.msgs.find(item=>item.attachment&&String(item.attachment.fileId)===fid);
  if(!m||!m.attachment)return;
  m.attachment=Object.assign({},m.attachment,{transferState:'failed'});
  persistState();if(current===key)renderMessages();renderFilesPage();
}
async function requestAttachmentPull(key,fileId,attempt){
  const s=sessionFor(key),fid=String(fileId||'');if(!s||!fid)return;
  const m=s.msgs.find(item=>item.attachment&&String(item.attachment.fileId)===fid);
  if(!m||!m.attachment||m.who!=='them')return;
  const tx=String(m.attachment.transferState||'');
  if(['queued','sending','receiving','pulling','complete'].includes(tx))return;
  const f=friend(key);
  if(!f||!f.real||!f.fp||!window.NET)return toast('对方暂不可达，无法下载','err');
  m.attachment=Object.assign({},m.attachment,{transferState:'pulling'});
  persistState();renderMessages();renderFilesPage();
  try{await NET.sendTo(f.fp,{t:'attachment-pull',fileId:fid})}
  catch(error){
    // 发送方离线/通道未就绪：不判失败，进入等待态按退避重试，对端上线后自动完成
    if(String(m.attachment.transferState)==='pulling')scheduleWaitingPull(key,fid,Number(attempt)||0);
    return;
  }
  clearTimeout(pullTimers[fid]);
  pullTimers[fid]=setTimeout(()=>{
    delete pullTimers[fid];
    const s2=sessionFor(key),m2=s2&&s2.msgs.find(item=>item.attachment&&String(item.attachment.fileId)===fid);
    if(m2&&m2.attachment&&String(m2.attachment.transferState)==='pulling')scheduleWaitingPull(key,fid,(Number(attempt)||0)+1);
  },20000);
}
async function flushOutbox(fp,notify){
  if(!fp||outboxLocks[fp]||!window.NET)return;
  const pending=outbox.filter(task=>task&&task.fp===fp&&(task.kind==='message'||task.kind==='attachment')&&!task.paused&&Number(task.nextAt||0)<=Date.now());
  if(!pending.length)return;
  outboxLocks[fp]=true;
  try{
    for(const task of pending){
      if(task.kind==='attachment'&&task.paused)continue;
      const message=sessionFor(task.sessionId)?.msgs?.find(item=>item.mid===task.mid);
      if(!message){outbox=outbox.filter(item=>outboxTaskId(item)!==outboxTaskId(task));continue}
      let releaseAttachmentSlot=null;
      try{
        let via;
        if(task.kind==='attachment'){
          releaseAttachmentSlot=await acquireAttachmentSlot();
          if(task.paused)continue;
          if(message.attachment)message.attachment=Object.assign({},message.attachment,{transferState:'sending'});
          const dataUrl=await readAttachmentForTask(task,message);
          via=await NET.sendTo(fp,task.payload);
          await NET.sendAttachment(fp,task.payload.attachment,dataUrl,{announce:false});
          if(message.attachment)message.attachment=Object.assign({},message.attachment,{transferState:'complete'});
        }else via=await NET.sendTo(fp,task.payload);
        message.receipt='delivered';
        const friendRecord=friends.find(item=>item.fp===fp);if(friendRecord){friendRecord.online=true;friendRecord.mode=via==='relay'?'relay':'direct'}
        outbox=outbox.filter(item=>outboxTaskId(item)!==outboxTaskId(task));
        persistState();
        if(current===task.sessionId){renderBadge();renderMessages()}
      }catch(error){
        if(task.kind==='attachment'&&error&&error.code==='ATTACHMENT_CANCELLED'){
          if(message.attachment)message.attachment=Object.assign({},message.attachment,{transferState:'cancelled'});
          outbox=outbox.filter(item=>outboxTaskId(item)!==outboxTaskId(task));
          refreshAttachmentViews(task);
          break;
        }
        if(task.kind==='attachment'&&message.attachment)message.attachment=Object.assign({},message.attachment,{transferState:'queued'});
        task.attempts=Math.min(12,Number(task.attempts||0)+1);
        task.nextAt=Date.now()+Math.min(5*60*1000,Math.max(5000,15000*(2**Math.min(task.attempts-1,5))));
        persistState();scheduleOutbox(task,task.nextAt-Date.now());
        if(notify)toast('对方当前未接收，消息已保留在本地','err');
        break;
      }finally{if(releaseAttachmentSlot)releaseAttachmentSlot()}
    }
  }finally{delete outboxLocks[fp]}
}
function flushAllOutbox(){
  const now=Date.now();
  outbox.forEach(task=>{if(task&&!task.paused&&Number(task.nextAt||0)>now)scheduleOutbox(task,Number(task.nextAt)-now)});
  Array.from(new Set(outbox.filter(task=>task&&(task.kind==='message'||task.kind==='attachment')&&!task.paused&&Number(task.nextAt||0)<=now).map(task=>task&&task.fp).filter(Boolean))).forEach(fp=>flushOutbox(fp,false).catch(()=>{}));
}
function send(){
  const v=$('msgInput').value.trim();if(!v||!current)return;
  const f=friend(current);
  $('msgInput').value='';
  const replyTo=window.__desktopReplyTo||null;
  clearDesktopReply();
  const m=pushMsg(current,'me',v,null,replyTo?{replyTo}:undefined);
  // B15：群聊扇出（逐成员加密转发）
  if(f&&f.group){
    let sent=0;
    f.members.forEach(mn=>{const mf=friend(mn);
      if(mf&&mf.real&&mf.fp){NET.sendTo(mf.fp,{t:'gmsg',gid:f.name,from:me.nick,text:v,id:m.mid,replyTo}).catch(()=>{});sent++;}
    });
    if(sent)toast('已发往 '+sent+' 位成员（各自加密）');else toast('暂无可达成员','err');
    return;
  }
  // B7/B8/B9/B10：真实好友走加密通道（直连优先、中继兜底）；演示种子好友仍走本地模拟
  if(f&&f.real&&window.NET){
    outboxMessage(friendId(f),f.fp,m,{t:'msg',kind:'text',id:m.mid,text:v,replyTo,ts:Date.now()});
    flushOutbox(f.fp,true).catch(()=>{});
  }else{
    botReply(current);
  }
}
function botReply(n,kind){ // 演示对方：已读 → 打字中 → 回复
  setTimeout(()=>{
    if(current===n){const f2=friend(n);const d=document.createElement('div');d.className='msg them typing';d.id='typing';d.innerHTML='<div class="mav">'+avatarHTML(f2)+'</div><div class="mbub">对方正在输入…</div>';$('messages').appendChild(d);$('messages').scrollTop=1e9}
    setTimeout(()=>{
      markRead(n); // 对方看到消息 → 我的消息置为已读
      const f=friend(n);
      let pool=REPLIES[n]||REPLIES._default;
      if(kind==='img')pool=['收到图片！','哈哈这张可以','截图挺清楚的'];
      if(kind==='file')pool=['文件收到了 ✓','收到，我这边开始接收了'];
      const from=(f&&f.group)?f.members[Math.floor(Math.random()*f.members.length)]:undefined;
      const wasCurrent=current===n;
      pushMsg(n,'them',pool[Math.floor(Math.random()*pool.length)],from);
      if(wasCurrent){const tp=$('typing');if(tp)tp.remove();renderMessages()}
    },1100);
  },500);
}
function attachImg(inp){
  const f=inp.files&&inp.files[0];if(!f||!current)return;
  const rf=friend(current);
  let transferMeta=null;
  const rd=new FileReader();
  rd.onload=async e=>{
    if(rf&&rf.real&&window.NET){ // B14：真实好友加密分块发送；图片/视频只发缩略图，对方点击后按需拉取
      try{
        const dataUrl=e.target.result,thumbnail=await createAttachmentThumbnail(dataUrl),cached=await cacheAttachmentLocally(dataUrl,{fileId:newAttachmentId(),kind:'img',name:f.name||'图片',mime:f.type||'image/*',size:f.size,thumbnail}),meta=Object.assign(attachmentTransferMeta(dataUrl,cached),{transferState:'ready'});transferMeta=meta;
        const m=pushMsg(current,'me','[图片]',null,{img:dataUrl,attachment:meta});
        outboxMessage(friendId(rf),rf.fp,m,{t:'msg',kind:'img',id:m.mid,attachment:meta,text:'',ts:Date.now()});
        flushOutbox(rf.fp,true).catch(()=>{});
      }catch(err){markAttachmentFailed(current,transferMeta&&transferMeta.fileId);toast('发送图片失败：'+err.message,'err')}
    }else{botReply(current,'img')}
  };
  rd.readAsDataURL(f);inp.value='';
}
function fmtSize(b){return b>1048576?(b/1048576).toFixed(1)+' MB':(b/1024).toFixed(0)+' KB'}
function attachFile(inp){
  const f=inp.files&&inp.files[0];if(!f||!current)return;
  const rf=friend(current);
  let transferMeta=null;
  const rd=new FileReader();
  rd.onload=async e=>{
    if(rf&&rf.real&&window.NET){ // B14：文件=元数据+dataURL 分块；视频只发缩略图，对方点击后按需拉取
      try{
        const dataUrl=e.target.result;
        if(/^video\//i.test(String(f.type||''))){
          const thumbnail=await createVideoThumbnail(dataUrl),cached=await cacheAttachmentLocally(dataUrl,{fileId:newAttachmentId(),kind:'video',name:f.name,mime:f.type||'video/mp4',size:f.size,thumbnail}),meta=Object.assign(attachmentTransferMeta(dataUrl,cached),{transferState:'ready'});transferMeta=meta;
          const file={name:f.name,size:fmtSize(f.size)};
          const m=pushMsg(current,'me','[视频]',null,{file,fileData:dataUrl,attachment:meta});
          outboxMessage(friendId(rf),rf.fp,m,{t:'msg',kind:'video',id:m.mid,file,attachment:meta,text:'',ts:Date.now()});
          flushOutbox(rf.fp,true).catch(()=>{});
          toast('视频已发送，对方点击后开始传输');
        }else{
          const cached=await cacheAttachmentLocally(dataUrl,{fileId:newAttachmentId(),kind:'file',name:f.name,mime:f.type||'application/octet-stream',size:f.size}),meta=attachmentTransferMeta(dataUrl,cached);transferMeta=meta;
          const file={name:f.name,size:fmtSize(f.size)};
          const m=pushMsg(current,'me','',null,{file,fileData:dataUrl,attachment:meta});
          queueAttachment(current,rf.fp,m,{t:'msg',kind:'file',id:m.mid,file,attachment:meta,text:'',ts:Date.now()});
          flushOutbox(rf.fp,true).catch(()=>{});
        }
      }catch(err){markAttachmentFailed(current,transferMeta&&transferMeta.fileId);toast('发送文件失败：'+err.message,'err')}
    }else{botReply(current,'file')}
  };
  rd.readAsDataURL(f);inp.value='';
}

/* ================= 搜索与加好友（凭验证码） ================= */
function openFind(){
  if(!curSrv()){toast('未连接服务器——请先在「设置」中连接','err');return}
  $('findResult').innerHTML='';$('findName').value='';openModal('m-find');$('findName').focus();
}
async function doSearch(){
  const q=$('findName').value.trim(),box=$('findResult');
  if(!q)return;
  box.innerHTML='<div class="steps">向 '+esc(curSrv().name)+' 查询「'+esc(q)+'」…</div>';
  try{
    const d=await api('/search?nick='+encodeURIComponent(q));
    // 过滤掉自己；同名的真实用户构造为可展示对象（真实记录暂无空间数据，用默认泡泡鲸）
    const matches=d.matches.filter(m=>m.fp!==me.fp).map(m=>({
      name:q,fp:m.fp,ip:null,online:m.online,
      lastSeen:m.online?'现在在线':('最近在线 '+new Date(m.lastSeen).toLocaleString()),
      mode:'direct',avatar:'whale',
      space:{avatar:'whale',sign:'（对方未设置）',since:'—',posts:[]},vc:null
    }));
    if(!matches.length){box.innerHTML='<div class="hint err" style="margin-top:10px">未找到「'+esc(q)+'」——注意仅支持完整昵称精确搜索</div>';return}
    if(matches.length===1){renderPick(matches[0]);return}
    window._matches=matches;
    box.innerHTML='<div class="hint mut" style="margin-top:10px">发现 '+matches.length+' 条历史同名记录，请选中后填入其验证码：</div>'+
      matches.map((r,i)=>`<div class="result-card"><div class="rn"><span class="dot ${r.online?'on':''}"></span>${esc(r.name)}<span style="font-size:11px;color:var(--muted);display:inline-flex;align-items:center;gap:4px"><svg class="wav" style="width:17px;height:17px;border-radius:5px" viewBox="0 0 96 96"><use href="#av-${r.space.avatar}"/></svg>${r.online?'在线':'离线'}</span></div>
      <div class="rf">服务器已绑定身份 · 验证后自动建立加密档案</div>
      <button class="btn-mini acc" style="margin-top:9px" onclick="renderPick(_matches[${i}])">选这位</button></div>`).join('');
  }catch(err){
    box.innerHTML='<div class="hint err" style="margin-top:10px">查询失败：'+esc(err.message)+'（确认本地 wrangler dev 已启动）</div>';
  }
}
let pick=null;
function renderPick(r){
  pick=r;
  $('findResult').innerHTML=`
    <div class="result-card">
      <div class="rn"><span class="dot ${r.online?'on':''}"></span>${esc(r.name)}<span style="font-size:11px;color:var(--muted);display:inline-flex;align-items:center;gap:4px"><svg class="wav" style="width:17px;height:17px;border-radius:5px" viewBox="0 0 96 96"><use href="#av-${r.space.avatar}"/></svg>${r.online?'在线':'离线 · '+r.lastSeen}</span></div>
      <div class="rf">服务器已绑定身份 · 验证后自动建立加密档案</div>
    </div>
    <div class="field"><label>填入 ${esc(r.name)} 的<b>加好友验证码</b>（对方通过 Telegram 告诉你）</label>
      <div class="row"><input id="findCode" placeholder="对方的加好友验证码" style="font-family:var(--mono)" onkeydown="if(event.key==='Enter')verifyPick()">
      <button class="btn-mini acc" onclick="verifyPick()">验证并添加</button></div>
      <div class="hint err hidden" id="codeErr">验证码不正确——请核对对方发给你的码</div>
    </div>
    <div class="steps hidden" id="addSteps"></div>`;
  $('findCode').focus();
}
async function verifyPick(){
  const r=pick;
  // B6/B7：验证码交服务器比对哈希；B7 起通过 SignalDO 通知对方并交换公钥
  let d;
  try{
    d=await api('/verify',{method:'POST',body:JSON.stringify({nick:r.name,vc:$('findCode').value.trim()})});
  }catch(err){
    $('codeErr').textContent=err.message==='wrong vc'?'验证码不正确——请核对对方发给你的码':('校验失败：'+err.message);
    $('codeErr').classList.remove('hidden');return;
  }
  $('codeErr').classList.add('hidden');
  if(!d.pub||!d.pub.x25519||await fingerprintFromPub(d.pub.x25519)!==r.fp){
    $('codeErr').textContent='公钥指纹不一致——已拒绝可能的冒名记录';
    $('codeErr').classList.remove('hidden');return;
  }
  const st=$('addSteps');st.classList.remove('hidden');st.innerHTML='';
  const step=async t=>{st.innerHTML+='<div>▸ '+t+'</div>';await sleep(500)};
  await step('验证码正确 ✓');
  await step('交换公钥，校验标记 key '+r.fp.slice(0,11)+'… ✓');
  if(friends.find(f=>f.real&&f.fp===r.fp)){ closeModal('m-find'); toast('该用户已经是好友',''); return; }
  const fNew={name:r.name,localNick:null,cloudNick:r.name,serverUrl:API,localExchanged:false,fp:r.fp,ip:null,code:d.code,pub:d.pub,lastSeen:r.lastSeen,online:r.online,mode:'direct',avatar:r.space.avatar,space:r.space,real:true};
  fNew.sid=friendId(fNew);
  friends.push(fNew);
  sessions[fNew.sid]={unread:0,lastT:Date.now(),msgs:[]};
  if(window.NET){
    NET.registerPeer(r.fp,{code:d.code,pub:d.pub,name:r.name});
    try{
      const n=await NET.notifyAdd(r.name,$('findCode').value.trim());
      await step(n.delivered?'已通知对方（在线）':'对方离线：通知已暂存，上线送达');
    }catch(err){ await step('通知对方失败：'+err.message); }
    await step('尝试建立直连…（失败自动走加密中继）');
    NET.connectPeer(r.fp);
  }else{
    await step('档案已建立（网络层未加载）');
  }
  closeModal('m-find');
  openSession(fNew.sid);
  toast('「'+r.name+'」已添加为好友','ok');
}

/* ================= 资料弹卡（QQ式）/ 身份栏弹窗 / 收藏 / 直连 ================= */
function curFriend(){return friend(current)}
function toggleMePop(){$('mePop').classList.toggle('hidden')}
function closeMePop(){$('mePop').classList.add('hidden')}
async function openAccounts(){
  if(!(window.cfw&&window.cfw.profiles)){toast('当前版本不支持多账号','err');return}
  const box=$('profileList');
  box.innerHTML='<div class="hint mut">正在读取本机账号…</div>';
  openModal('m-accounts');
  try{
    const list=await window.cfw.profiles.list();
    box.innerHTML=list.map(p=>`<div class="profile-row ${p.active?'active':''}" onclick="switchProfile('${esc(p.id)}')">
      <div class="avatar" style="width:34px;height:34px;border-radius:11px">${esc((p.nick||p.label||'?').slice(0,1))}</div>
      <div class="profile-meta"><div class="profile-name">${esc(p.nick||'未设置昵称')}</div><div class="profile-sub">${esc(p.label||p.id)}${p.hasIdentity?' · 本机身份已创建':' · 尚未开始向导'}</div></div>
      ${p.active?'<span class="profile-check">当前账号</span>':'<span class="profile-check">切换</span>'}
    </div>`).join('')||'<div class="hint mut">还没有本机账号</div>';
  }catch(err){box.innerHTML='<div class="hint err">读取账号失败：'+esc(err.message)+'</div>'}
}
async function switchProfile(id){
  try{
    const d=await window.cfw.profiles.switch(id);
    if(d&&d.current){toast('已经是当前账号');return}
    toast('正在切换账号…','ok');
  }catch(err){toast('切换失败：'+err.message,'err')}
}
async function createProfile(){
  const label=$('newProfileLabel').value.trim();
  if(!label){toast('先填写账号备注','err');$('newProfileLabel').focus();return}
  try{
    const d=await window.cfw.profiles.create(label);
    if(!d||!d.id)throw new Error('未创建账号');
    $('newProfileLabel').value='';
    await window.cfw.profiles.switch(d.id);
  }catch(err){toast('新建账号失败：'+err.message,'err')}
}
function hidePeerCard(){$('peerCard').classList.add('hidden')}
function badgeHTML(f){
  if(f.group)return '<span class="badge direct">群聊 · '+(f.members.length+1)+' 人</span>';
  if(!f.online)return '<span class="badge off">离线 · 上次 '+f.lastSeen+'</span>';
  return f.mode==='relay'?'<span class="badge relay">在线 · 经服务器中转</span>':'<span class="badge direct">在线 · P2P 直连</span>';
}
let cardPerson=null;
function personByName(n){
  const f=friend(n);if(f)return f;
  const r=REGISTRY.find(x=>x.name===n);
  if(r)return {name:r.name,fp:r.fp,ip:r.ip,lastSeen:r.lastSeen,online:r.online,mode:'direct',avatar:r.space.avatar,space:r.space,vc:r.vc};
  return null;
}
function cardF(){return personByName(cardPerson)}
function openChatWith(n){hidePeerCard();openSession(n)}
function togglePeerCard(){if(current)openPersonCard(current)}
function openPersonCard(n){
  const p=personByName(n);if(!p)return;
  cardPerson=n;
  const pc=$('peerCard');
  pc.innerHTML=p.group?groupCardHTML(p):friendCardHTML(p,n===current);
  pc.classList.remove('hidden');
}
function friendCardHTML(f,isCur){
  const canChat=!!friends.find(x=>friendId(x)===friendId(f));
  const fs=sessionFor(f);
  return `<button class="pc-x" onclick="hidePeerCard()"><svg class="ic"><use href="#i-x"/></svg></button>
  <div class="pc-head"><div class="avatar sp-avatar">${avatarHTML(f)}</div>
    <div style="min-width:0"><div class="pc-n">${esc(f.name)}</div>${badgeHTML(f)}</div></div>
  ${(f.space&&f.space.sign)?'<div class="pc-sign">「'+esc(f.space.sign)+'」</div>':''}
  <div class="pc-kv"><span>标记 key（公钥指纹）</span><span class="v" title="点击复制" onclick="copyText(cardF().fp)">${f.fp}</span></div>
  ${(f.ip&&f.ip!=='—')?'<div class="pc-kv"><span>最近 IP</span><span class="v" title="点击复制" onclick="copyText(cardF().ip)">'+f.ip+'</span></div>':''}
  <div class="pc-kv"><span>上次在线</span><span>${f.online?'现在在线':f.lastSeen}</span></div>
  ${(isCur&&canChat&&!f.online)?'<label class="pc-demo"><input type="checkbox" id="pfIpChanged" style="width:auto"> 模拟对方 IP 已变化（演示回退）</label>':''}
  <span class="pc-sec">TA 的晒晒</span>
  ${(f.space&&f.space.posts&&f.space.posts.length)?f.space.posts.slice(0,2).map(p=>'<div class="post"><div class="pt">'+esc(p.text)+(p.img?' 🖼':'')+'<div class="ptm">'+esc(p.t)+'</div></div></div>').join(''):'<div class="hint mut" style="margin:4px 0">还没有动态</div>'}
  <div class="pc-btns">
    ${(canChat&&!isCur)?'<button class="btn-mini acc" style="flex:1;justify-content:center" onclick="openChatWith(\''+friendId(f)+'\')"><svg class="ic"><use href="#i-send"/></svg>发消息</button>':''}
    <button class="btn-mini acc" style="flex:1;justify-content:center" onclick="togglePin(\''+friendId(f)+'\')"><svg class="ic"><use href="#i-pin"/></svg>${fs&&fs.pinned?'取消置顶':'置顶会话'}</button>
    ${(canChat&&!f.group)?'<button class="btn-mini acc" style="flex:1;justify-content:center" onclick="inviteUI(\''+friendId(f)+'\')"><svg class="ic"><use href="#i-radio"/></svg>邀请入群</button>':''}
    <button class="btn-mini acc" style="flex:1;justify-content:center" onclick="openSpace(\''+friendId(f)+'\')"><svg class="ic"><use href="#i-card"/></svg>查看空间</button>
    ${(isCur&&canChat&&!f.online)?'<button class="btn-connect" onclick="directConnect()"><svg class="ic"><use href="#i-zap"/></svg>直连</button>':''}
  </div>`;
}
function avatarOf(name){
  if(name==='我'||name===me.nick)return me.space;
  const r=REGISTRY.find(x=>x.name===name);
  return r?r.space:{avatar:name[0]};
}
function groupCardHTML(f){
  const all=['我'].concat(f.members);
  return `<button class="pc-x" onclick="hidePeerCard()"><svg class="ic"><use href="#i-x"/></svg></button>
  <div class="pc-head"><div class="avatar sp-avatar">${avatarHTML(f)}</div>
    <div style="min-width:0"><div class="pc-n">${esc(f.name)}</div>${badgeHTML(f)}</div></div>
  <span class="pc-sec">成员（${all.length}）· 点成员可看资料</span>
  <div class="pc-members">${all.map(m=>{
    const sp=avatarOf(m);const on=m==='我'?true:(REGISTRY.find(x=>x.name===m)||{}).online;
    const tap=m==='我'?"openSpace('me')":"openPersonCard('"+m+"')";
    return '<div class="pc-m" style="cursor:pointer" onclick="'+tap+'"><div class="avatar">'+avatarHTML({avatar:sp.avatar})+'</div><span>'+esc(m==='我'?me.nick+'（我）':m)+'</span><span class="dot '+(on?'on':'')+'"></span></div>'}).join('')}</div>
  <div class="pc-kv" style="margin-top:9px"><span>群验证码（拉人用）</span><span class="v" title="点击复制" onclick="copyText(cardF().vc)">${f.vc}</span></div>
  <div class="hint mut" style="margin-top:8px">邀请成员：把群验证码发给朋友，对方凭码入群（协议规划中）</div>`;
}
async function directConnect(){
  const f=curFriend();
  if(!f||f.group){toast('群聊成员间直连 mesh——协议规划中','err');return}
  hidePeerCard();
  // B8/B11：真实好友尝试 WebRTC 直连（信令协商）；超时回退服务器查询并提示走中继
  if(f.real&&window.NET){
    NET.registerPeer(f.fp,{code:f.code,pub:f.pub,name:f.name});
    NET.connectPeer(f.fp);
    toast('正在与「'+f.name+'」协商直连…');
    const b=$('peerBadge');b.textContent='连接中…';b.className='badge busy';
    setTimeout(()=>{
      const f2=f;
      const st=NET.peers[f2.fp]&&NET.peers[f2.fp].status;
      if(st!=='direct'&&st!=='relay'){
        api('/search?nick='+encodeURIComponent(f2.name))
          .then(d=>{
            const m=(d.matches||[]).find(x=>x.fp===f2.fp);
            if(m){f2.online=m.online;renderBadge();}
            toast(m&&m.online?'直连超时：对方在线，建议等待其发起或走中继':'直连超时：服务器显示对方不在线','err');
            renderBadge();
          }).catch(()=>{});
      }
    },9000);
    return;
  }
  const log=$('connLog');log.classList.remove('hidden');log.innerHTML='';
  const step=t=>{log.innerHTML+='<div>▸ '+t+'</div>';log.scrollTop=1e9};
  const b=$('peerBadge');b.textContent='连接中…';b.className='badge busy';
  await sleep(600);
  if($('pfIpChanged')&&$('pfIpChanged').checked){
    step('直连 '+f.ip+' … 超时（IP 已失效）');
    await sleep(800);
    step('回退：向服务器按昵称「'+f.name+'」+路由号查询…');
    await sleep(800);
    f.ip='203.0.113.99';
    step('服务器返回新地址 '+f.ip+'，标记 key 校验一致 ✓');
    await sleep(600);
    step('建立直连 ✓');
  }else{
    step('直连 '+f.ip+' …');
    await sleep(800);
    step('标记 key 校验一致 ✓ 建立直连');
  }
  f.online=true;f.mode='direct';f.lastSeen='现在在线';
  await sleep(500);
  log.classList.add('hidden');
  renderBadge();openSessionState();
  toast('与「'+f.name+'」重新建立直连','ok');
  setTimeout(()=>{markRead(f.name);pushMsg(f.name,'them','重连成功——凭 IP+key 直接拉起来的，没走服务器 🔒')},700);
}
function openSessionState(){$('msgInput').disabled=false;$('sendBtn').disabled=false;$('msgInput').placeholder='输入消息，回车发送…'}

/* ================= 星标收藏 ================= */
function toggleStar(i){
  const m=sessions[current].msgs[i];if(!m)return;
  m.star=!m.star;
  toast(m.star?'已星标收藏':'已取消星标');
  renderMessages();renderFavCount();
}
function renderFavCount(){
  let c=0;Object.values(sessions).forEach(s=>s.msgs.forEach(m=>{if(m.star)c++}));
  const el=$('favCount');if(el)el.textContent=c?('('+c+')'):'';
}
function openFav(){
  const rows=[];
  Object.keys(sessions).forEach(n=>sessions[n].msgs.forEach((m,i)=>{if(m.star)rows.push({n,m})}));
  $('favList').innerHTML=rows.length
    ?rows.map(r=>{const f=friend(r.n),label=f?f.name:r.n;return '<div class="post" style="cursor:pointer" onclick="closeModal(\'m-fav\');openSession(\''+esc(r.n)+'\')"><div class="pt"><b style="font-size:11px;color:var(--accent-ink)">'+esc(label)+'</b><div>'+esc(r.m.text||(r.m.img?'[图片]':'[文件] '+esc(r.m.file.name)))+'</div><div class="ptm">'+esc(r.m.t)+'</div></div></div>'}).join('')
    :'<div class="hint mut" style="margin-top:6px">还没有星标消息——把鼠标移到消息上，点时间旁的 ☆ 试试</div>';
  openModal('m-fav');
}

function renderSpaceSidebar(){
  const side=$('side-space');if(!side||!me)return;
  const people=friends.filter(f=>!f.group);
  if(spaceTarget!=='me'&&!people.find(f=>friendId(f)===spaceTarget))spaceTarget='me';
  side.innerHTML=`<div class="side-view-head"><div><div class="side-view-kicker">空间</div><div class="side-view-title">空间联系人</div></div><span class="side-view-count">${people.length+1} 位</span></div>
    <div class="side-view-list"><div class="side-section-title">自己与联系人</div>
      <div class="side-contact ${spaceTarget==='me'?'sel':''}" data-space-target="me"><div class="avatar">${avatarHTML(me.space)}</div><div class="meta"><div class="name">${esc(me.nick)}（我）</div><div class="sub">本机资料 · 可编辑</div></div><span class="dot on"></span></div>
      ${people.map(f=>{const key=friendId(f);return `<div class="side-contact ${spaceTarget===key?'sel':''}" data-space-target="${esc(key)}"><div class="avatar">${avatarHTML(f)}</div><div class="meta"><div class="name">${esc(f.name)}</div><div class="sub">${f.online?'在线':'离线'} · 空间</div></div><span class="dot ${f.online?'on':''}"></span></div>`}).join('')||'<div class="side-empty">还没有联系人。添加好友后即可查看对方空间。</div>'}
    </div>`;
  side.querySelectorAll('[data-space-target]').forEach(el=>{
    const key=el.dataset.spaceTarget;
    el.addEventListener('click',()=>{spaceTarget=key;renderSpaceSidebar();renderSpacePage()});
    // “我”没有联系人档案，不显示联系人菜单；其他空间联系人与聊天保持同一套右键操作。
    if(key!=='me')el.addEventListener('contextmenu',e=>{e.preventDefault();openContextMenu(e,key)});
  });
}
function renderSpacePage(){
  const title=$('spacePageTitle'),kicker=$('spacePageKicker'),sub=$('spacePageSub');
  if(spaceTarget==='me'||!friend(spaceTarget)){
    if(kicker)kicker.textContent='本机资料 · 仅你可编辑';
    if(title)title.textContent='空间';
    if(sub)sub.textContent='当前查看：'+(me?me.nick:'我')+' 的空间；昵称、头像、签名和动态保存在本机账号。';
    renderMySpacePage();
    return;
  }
  const p=friend(spaceTarget);
  if(kicker)kicker.textContent='联系人资料 · 加密读取';
  if(title)title.textContent='空间';
  if(sub)sub.textContent='当前查看：'+p.name+' 的空间；通过端到端加密通道从对方本机读取。';
  renderOtherSpacePage(p);
}
function renderOtherSpacePage(p){
  const body=$('spacePageBody');if(!body)return;
  if(p.real&&window.NET)NET.sendTo(p.fp,{t:'space-req'}).catch(()=>{});
  const sp=p.space||{avatar:p.avatar,sign:'（对方未设置）',since:'—',posts:[]};
  const posts=sp.posts||[];
  body.innerHTML=`<div class="detail-page space-detail-page"><div class="detail-hero"><div class="avatar">${avatarHTML(p)}</div><div style="min-width:0"><div class="name">${esc(p.name)}</div><div class="sign">${esc(sp.sign||'（对方未设置签名）')}</div><div style="margin-top:7px">${badgeHTML(p)}</div></div></div>
    <div class="detail-actions"><button class="btn-mini acc" type="button" onclick="showPage('chat');openSession('${esc(friendId(p))}')"><svg class="ic"><use href="#i-chat"/></svg>发消息</button><button class="btn-mini" type="button" onclick="showPage('contacts');contactsTarget='${esc(friendId(p))}';renderContactsPage()"><svg class="ic"><use href="#i-contacts"/></svg>查看资料</button></div>
    <div class="detail-section-title">资料</div><div class="detail-kv"><span>签名</span><span>${esc(sp.sign||'（对方未设置）')}</span></div><div class="detail-kv"><span>加入时间</span><span>${esc(sp.since||'—')}</span></div>
    <div class="detail-section-title">TA 的晒晒</div>${posts.length?posts.map(p2=>{const text=typeof p2==='string'?p2:p2.text||'';const time=typeof p2==='string'?'历史':p2.t||'';return '<div class="post"><div class="pt">'+esc(text)+(typeof p2!=='string'&&p2.img?'<img class="msg-img" style="max-width:260px" src="'+p2.img+'">':'')+'<div class="ptm">'+esc(time)+'</div></div></div>'}).join(''):'<div class="hint mut">还没有动态</div>'}</div>`;
}
function viewSpaceInPage(key){spaceTarget=key;showPage('space')}

/* ================= 个人空间（头像/签名/晒晒动态） ================= */
function renderMySpacePage(){
  const body=$('spacePageBody');
  if(!body||!me)return;
  body.innerHTML=`
    <div class="sp-head">
      <div class="avatar sp-avatar" id="spAvPrev"></div>
      <div style="flex:1">
        <label class="btn-mini" style="cursor:pointer"><svg class="ic"><use href="#i-cam"/></svg>上传图片头像<input type="file" accept="image/*" hidden onchange="loadAvatar(this)"></label>
        <button class="btn-mini" style="margin-left:6px" onclick="clearAvatarImg()">清除上传图片</button>
        <div class="hint mut">图片仅存本机，优先于默认头像显示；好友连接后通过加密通道查看。</div>
      </div>
    </div>
    <div class="field"><label>默认头像 · 泡泡鲸变体（点击选用）</label><div class="av-grid" id="avGrid"></div></div>
    <div class="field"><label>昵称身份</label><input id="spNick" value="${esc(me.nick)}" maxlength="16">
      <div class="hint mut">昵称是好友搜索和服务器身份绑定的唯一入口；保存后会同步当前服务器。</div></div>
    <div class="field"><label>签名</label><input id="spSign" value="${esc(me.space.sign)}" maxlength="40" placeholder="写一句放在空间里的话"></div>
    <div class="field">
      <label>晒晒动态（本地保存 · 朋友连接后可看）</label>
      <div class="row">
        <input id="postText" maxlength="120" placeholder="晒晒今天的…" onkeydown="if(event.key==='Enter')doPost()">
        <button class="btn-mini acc" onclick="doPost()"><svg class="ic"><use href="#i-send"/></svg>发布</button>
      </div>
      <div class="row" style="margin-top:8px">
        <label class="btn-mini" style="cursor:pointer"><svg class="ic"><use href="#i-img"/></svg>配图<input type="file" accept="image/*" hidden onchange="postImgPick(this)"></label>
        <span class="hint mut" id="postImgChip" style="margin:0">${postImg?'已选配图 ✓':'可选一张配图'}</span>
      </div>
    </div>
    <div id="postList"></div>
    <button class="btn-primary" style="width:100%;margin-top:14px" onclick="saveSpace()">保存资料到本机并同步</button>`;
  setAvatar($('spAvPrev'),me.space);
  renderAvGrid();
  renderPosts();
}
function openSpace(who){
  if(who==='me'){
    spaceTarget='me';
    showPage('space');
    return;
  }
  const linked=friend(who);
  if(linked&&!linked.group){spaceTarget=friendId(linked);showPage('space');return}
  const body=$('spaceBody');
  const p=personByName(who);if(!p)return;
  window.__spaceWho=who;
  if(p.real&&window.NET)NET.sendTo(p.fp,{t:'space-req'}).catch(()=>{}); // B13：请求最新空间
  const sp=p.space||{avatar:p.avatar,sign:'（对方未设置）',since:'—',posts:[]};
  body.innerHTML=`
    <h3><svg class="ic" style="color:var(--accent-ink)"><use href="#i-card"/></svg>${esc(p.name)} 的空间</h3>
    <div class="sub">经加密通道从对方本机读取（演示数据）。</div>
    <div class="sp-head"><div class="avatar sp-avatar">${avatarHTML(p)}</div>
      <div><div style="font-weight:700;font-size:15px">${esc(p.name)}</div><div class="sp-sign">${esc(sp.sign)}</div></div></div>
    <div class="sp-meta">加入于 ${esc(sp.since)} · 标记 key：${esc(p.fp)}</div>
    <label style="display:block;font-size:12px;color:var(--muted);margin:12px 0 2px">TA 的晒晒</label>
    ${(sp.posts&&sp.posts.length)?sp.posts.map(p2=>'<div class="post"><div class="pt">'+esc(p2.text)+(p2.img?'<img class="msg-img" style="max-width:170px" src="'+p2.img+'">':'')+'<div class="ptm">'+esc(p2.t)+'</div></div></div>').join(''):'<div class="hint mut" style="margin-top:8px">还没有动态</div>'}`;
  openModal('m-space');
}
function renderPosts(){
  const box=$('postList');if(!box)return;
  box.innerHTML=(me.space.posts&&me.space.posts.length)
    ?me.space.posts.map((p,i)=>`<div class="post"><div class="pt">${esc(p.text)}${p.img?'<img class="msg-img" style="max-width:170px" src="'+p.img+'">':''}<div class="ptm">${esc(p.t)}</div></div><button class="del" title="删除" onclick="delPost(${i})"><svg class="ic"><use href="#i-trash"/></svg></button></div>`).join('')
    :'<div class="hint mut" style="margin-top:8px">还没有动态，晒一条试试</div>';
}
let postImg=null;
function postImgPick(inp){
  const f=inp.files&&inp.files[0];if(!f)return;
  const rd=new FileReader();
  rd.onload=e=>{postImg=e.target.result;const c=$('postImgChip');if(c)c.textContent='已选配图 ✓'};
  rd.readAsDataURL(f);
}
function doPost(){
  const v=$('postText').value.trim();
  if(!v&&!postImg)return;
  me.space.posts.unshift({text:v||(postImg?'[图片]':''),img:postImg||null,t:'今天 '+nowT()});
  postImg=null;
  $('postText').value='';renderPosts();
  const c=$('postImgChip');if(c)c.textContent='可选一张配图';
  toast('已发布到我的空间（本机）','ok');
}
function delPost(i){me.space.posts.splice(i,1);renderPosts()}
function loadAvatar(inp){
  const f=inp.files&&inp.files[0];if(!f)return;
  const rd=new FileReader();
  rd.onload=e=>{me.space.avatarImg=e.target.result;setAvatar($('spAvPrev'),me.space);renderAvGrid()};
  rd.readAsDataURL(f);
}
function clearAvatarImg(){me.space.avatarImg=null;if($('spAvPrev'))setAvatar($('spAvPrev'),me.space);if($('avGrid'))renderAvGrid()}
function renderAvGrid(){
  const g=$('avGrid');
  g.innerHTML=AV_IDS.map(id=>`<div class="av-sw ${(!me.space.avatarImg&&me.space.avatar===id)?'sel':''}" title="${AV_NAMES[id]}" onclick="pickAv('${id}')"><svg viewBox="0 0 96 96"><use href="#av-${id}"/></svg></div>`).join('');
}
function pickAv(id){me.space.avatar=id;me.space.avatarImg=null;setAvatar($('spAvPrev'),me.space);renderAvGrid();toast('已选用默认头像：'+AV_NAMES[id])}
async function saveSpace(){
  const nick=$('spNick').value.trim();
  if(nick.length<2||nick.length>16){toast('昵称需要 2–16 个字符','err');return}
  const oldNick=me.nick;
  const oldSign=me.space.sign;
  me.space.sign=$('spSign').value.trim();
  if(nick!==oldNick){
    const s=curSrv();
    if(s&&s.bootstrapped&&me.code){
      try{
        await api('/bootstrap',{method:'POST',body:JSON.stringify({code:me.code,nick,vc:me.vc||''})});
        s.code=me.code;
      }catch(err){me.space.sign=oldSign;toast('昵称未修改：'+(err.message==='nick already in use'?'这个昵称已被占用':err.message),'err');return}
    }
    me.nick=nick;
    if(window.cfw&&window.cfw.identity)await window.cfw.identity.set({nick});
  }
  closeModal('m-space');renderIdentity();persistState();
  if(currentPage==='space'){renderSpaceSidebar();renderSpacePage()}
  broadcastSpace();
  toast(nick!==oldNick?'空间已保存，昵称身份已同步':'空间已保存到本机','ok');
}

/* ================= 设置（多服务器 / 验证码 / 路由号） ================= */
async function refreshPresence(){
  const s=curSrv();
  const code=s&&s.code||me&&me.code;
  if(!s||!s.bootstrapped||!code)return;
  try{
    const info=window.cfw?.identity?await window.cfw.identity.get().catch(()=>null):null;
    const d=await api('/heartbeat',{method:'POST',body:JSON.stringify({code,...devicePayload(info)})});
    s.bootstrapped=!!d.listed;
    if(d.nick)me.nick=d.nick;
    if(d.previousCode)await applyRouteIdChange(d);
    renderIdentity();renderServers();persistState();
  }catch(e){
    // 云端注册表被清理或账号迁移后，本地旧路由号会变成 unknown code。
    // 用同一台设备的密钥重新领取身份，保留本地聊天记录，再由用户重新自举。
    if(e&&e.message==='unknown code'&&Number.isInteger(me.cur)&&me.cur>=0){
      await connectServer(me.cur);
      return;
    }
    /* 网络暂不可用时保留本地状态，后续心跳继续重试 */
  }
}
function openSettings(){renderServers();renderLook();openModal('m-settings')}
async function submitDesktopCredLogin(){
  const nick=($('credLoginNick')?.value||'').trim(),cred=($('credLoginCode')?.value||'').trim();
  if(nick.length<2||nick.length>16){toast('请输入 2–16 位云端昵称','err');return}
  if(!cred){toast('请输入 12 位身份码凭证','err');return}
  try{
    const d=await loginWithCredential(nick,cred);
    $('credLoginCode').value='';
    renderIdentity();renderServers();refreshDevices();
    toast('已通过 12 位身份码凭证接入云端（路由号 '+displayRouteId(d.code)+'）','ok');
  }catch(err){
    toast('云端接入失败：'+err.message,'err');
  }
}
async function saveRecoveryPassword(){
  const password=$('recoveryPassword')?.value||'',confirm=$('recoveryConfirm')?.value||'';
  if(password.length<8){toast('登录密码至少需要 8 位','err');return}
  if(password!==confirm){toast('两次输入的密码不一致','err');return}
  if(!me||!me.fp||!me.code){toast('当前账号尚未连接服务器','err');return}
  try{
    const info=await window.cfw.identity.get(),recovery=await window.cfw.identity.createRecovery(password),d=await api('/identity',{method:'POST',body:JSON.stringify({code:me.code||undefined,fp:info.fp,pub:info.pub,password,recovery,...devicePayload(info)})});
    if(!d.ok)throw new Error(d.error||'服务器拒绝保存');
    if(d.previousCode)await applyRouteIdChange(d);
    toast('登录密码已更新，可在移动端恢复此身份','ok');
    $('recoveryPassword').value='';$('recoveryConfirm').value='';
  }catch(err){toast('恢复密码保存失败：'+err.message,'err')}
}
let deviceCache=[];
function deviceSeenText(value){const stamp=Number(value||0);if(!stamp)return '未上报';const age=Math.max(0,Date.now()-stamp);if(age<65000)return '现在在线';if(age<3600000)return Math.floor(age/60000)+' 分钟前';if(age<86400000)return Math.floor(age/3600000)+' 小时前';return Math.floor(age/86400000)+' 天前'}
function renderDevices(){
  const box=$('deviceList');if(!box)return;
  if(!deviceCache.length){box.innerHTML='<div class="hint mut">服务器还没有登记设备。</div>';return}
  box.innerHTML=deviceCache.map(device=>{const current=device.id===me.deviceId;const platform=device.platform==='android'?'Android':'Windows';return `<div class="device-row"><div><b>${esc(device.label||platform)}${current?' · 当前':''}</b><div class="hint mut">${platform} · ${esc(device.id)} · ${deviceSeenText(device.lastSeen)}</div></div><div class="device-actions"><button class="btn-mini" onclick="renameDevice('${esc(device.id)}')">重命名</button>${current?'':'<button class="btn-mini danger" onclick="revokeDevice(\''+esc(device.id)+'\')">撤销</button>'}</div></div>`}).join('');
}
async function refreshDevices(){
  const box=$('deviceList');if(!box||!me?.code)return;
  box.innerHTML='<div class="hint mut">正在读取设备…</div>';
  try{const result=await api('/devices?code='+encodeURIComponent(me.code));deviceCache=Array.isArray(result.devices)?result.devices:[];renderDevices();}
  catch(error){box.innerHTML='<div class="hint err">读取设备失败：'+esc(error.message)+'</div>'}
}
async function renameDevice(id){
  const device=deviceCache.find(item=>item.id===id);if(!device||!me?.code)return;
  const label=window.prompt('设备名称',device.label||'设备');if(label===null)return;
  const next=label.trim();if(!next){toast('设备名称不能为空','err');return}
  try{await api('/devices/rename',{method:'POST',body:JSON.stringify({code:me.code,deviceId:id,deviceLabel:next})});toast('设备名称已更新','ok');await refreshDevices();syncOwnDeviceSessions().catch(()=>{});}
  catch(error){toast('设备重命名失败：'+error.message,'err')}
}
async function revokeDevice(id){
  if(id===me?.deviceId){toast('当前设备不能在本机撤销','err');return}
  if(!window.confirm('撤销此设备？它下次上线需要重新登记。'))return;
  try{await api('/devices/revoke',{method:'POST',body:JSON.stringify({code:me.code,deviceId:id})});toast('设备已撤销','ok');await refreshDevices();syncOwnDeviceSessions().catch(()=>{});}
  catch(error){toast('设备撤销失败：'+error.message,'err')}
}
function setTab(t){
  document.querySelectorAll('.set-tab').forEach(el=>el.classList.toggle('sel',el.dataset.t===t));
  document.querySelectorAll('.set-pane').forEach(el=>el.classList.toggle('hidden',el.id!=='sp-'+t));
  if(t==='id')refreshDevices();
}
let zoom=100;
function setTheme(t){document.body.dataset.theme=t;renderLook();toast(t==='deep'?'已切换：深海 · 夜航':'已切换：纸白 · 日间','ok')}
function setZoom(z){zoom=z;document.body.style.zoom=z/100;renderLook()}
function renderLook(){
  const t=document.body.dataset.theme||'paper';
  document.querySelectorAll('.theme-card').forEach(el=>el.classList.toggle('sel',el.dataset.t===t));
  document.querySelectorAll('.zoom-btn').forEach(el=>el.classList.toggle('sel',+el.dataset.z===zoom));
}
function addOfficialServer(){
  if(!me.servers.some(s=>normalizeApi(s.url)===normalizeApi(OFFICIAL.url))){
    me.servers.unshift({name:OFFICIAL.name,url:OFFICIAL.url,bootstrapped:false});
    if(wsStore&&window.CFWWorkspaces){CFWWorkspaces.addCloudWorkspace(wsStore,{serverName:OFFICIAL.name,serverUrl:OFFICIAL.url});renderWorkspaceRail();}
    persistState();renderServers();
    toast('已加入列表，点击「注册并连接」才会创建云端身份');
  }
}
function renderServers(){
  const box=$('srvList');box.innerHTML='';
  if(!me.servers.length){
    const empty=document.createElement('div');empty.className='srvrow';
    empty.innerHTML='<div><div>尚未添加任何云端服务器</div><div class="su">当前为纯本地账户（仅 P2P 直连）</div></div><div><button class="btn-mini acc" onclick="addOfficialServer()">+ 官方服务</button></div>';
    box.appendChild(empty);
    return;
  }
  me.servers.forEach((s,i)=>{
    const d=document.createElement('div');d.className='srvrow';
    const cloudTag=s.cloudNick?(' · 云端昵称 '+esc(s.cloudNick)):'';
    const actionLabel=s.code?'连接':'注册并连接';
    d.innerHTML=`<div><div>${esc(s.name)} ${i===me.cur?'<span class="cur">· 当前</span>':''}</div><div class="su">${esc(s.url)}${cloudTag}${s.bootstrapped?' · 已自举':(s.code?'':' · 未注册')}</div></div>
      <div>${i===me.cur?'<button class="btn-mini" disabled>当前</button>':'<button class="btn-mini acc" onclick="connectServer('+i+')">'+actionLabel+'</button>'}</div>`;
    box.appendChild(d);
  });
}
async function connectServer(i){
  const s=me.servers[i];
  if(!s)return;
  if(!me.localNick)me.localNick=me.nick;
  const prev=curSrv(),prevApi=API,prevCode=me.code,prevCred=me.credentialCode,prevCur=me.cur;
  if(prev){prev.code=me.code||prev.code;if(me.credentialCode)prev.credentialCode=me.credentialCode;}
  toast('正在连接 '+s.name+'…');
  try{
    setActiveServer(s);
    if(window.NET){NET.sessionToken=null;NET.sessionExpiresAt=0;}
    const info=await window.cfw.identity.get();
    const d=await api('/identity',{method:'POST',body:JSON.stringify({code:s.code||undefined,fp:info.fp,pub:info.pub,...devicePayload(info)})});
    s.code=d.code;me.code=d.code;me.fp=info.fp;me.pub=info.pub;me.deviceId=info.deviceId;me.deviceLabel=info.deviceLabel||'我的电脑';me.cur=i;
    if(d.credentialCode){s.credentialCode=d.credentialCode;me.credentialCode=d.credentialCode;}
    else{me.credentialCode=s.credentialCode||null;}
    if(window.cfw&&window.cfw.identity)await window.cfw.identity.set({code:d.code,nick:me.localNick||me.nick,...(me.credentialCode?{credentialCode:me.credentialCode}:{})});
    if(d.previousCode)await applyRouteIdChange(d,{reconnect:false});
    if(window.NET&&me.code){
      NET.setMe({code:me.code,fp:me.fp,nick:s.cloudNick||me.localNick||me.nick,pub:me.pub,deviceId:me.deviceId});
      await NET.authenticate(true).catch(()=>null);
    }
    s.bootstrapped=false;
    try{
      const hb=await api('/heartbeat',{method:'POST',body:JSON.stringify({code:s.code,...devicePayload(info)})});
      s.bootstrapped=!!hb.listed;
      if(hb.nick)s.cloudNick=hb.nick;
    }catch(e){}
    if(window.NET&&me.code){
      NET.setMe({code:me.code,fp:me.fp,nick:s.cloudNick||me.localNick||me.nick,pub:me.pub,deviceId:me.deviceId});
      if(NET.switchServerTransport)NET.switchServerTransport({api:API,code:me.code,fp:me.fp,deviceId:me.deviceId});
      else NET.init({code:me.code,fp:me.fp,deviceId:me.deviceId});
      syncOwnDeviceSessions().catch(()=>{});
    }
    closeModal('m-settings');renderIdentity();renderServers();persistState();
    const nickNote=s.cloudNick?('（云端昵称「'+s.cloudNick+'」）'):'（请在此服务器设置云端昵称并自举）';
    toast('已切换到 '+s.name+nickNote+' · 本地好友库已保留','ok');
  }catch(err){
    me.cur=prevCur;me.code=prevCode;me.credentialCode=prevCred;
    if(prev) setActiveServer(prev); else API=prevApi;
    if(window.NET){NET.sessionToken=null;NET.sessionExpiresAt=0;}
    renderIdentity();renderServers();
    toast('连接 '+s.name+' 失败：'+err.message,'err');
  }
}
function addServer(){
  const u=$('newSrv').value.trim(),err=$('srvErr');
  if(!validServerUrl(u)){err.classList.remove('hidden');return}
  err.classList.add('hidden');
  me.servers.push({name:'自建服务器 #'+me.servers.length,url:u,bootstrapped:false});
  if(wsStore&&window.CFWWorkspaces){CFWWorkspaces.addCloudWorkspace(wsStore,{serverName:'自建服务器 #'+(me.servers.length-1),serverUrl:u});renderWorkspaceRail();}
  $('newSrv').value='';renderServers();
  toast('已添加，点「连接」切换过去');
}
async function exportDesktopLocalBackup(){
  const pwd=$('backupExportPwd')?$('backupExportPwd').value:'';
  if(pwd.length<8){toast('请输入至少 8 位的本地密码','err');return}
  try{
    const extra={
      localNick:me.nick||'',
      friends:(friends||[]).filter(f=>f&&f.real&&!f.selfDevice).map(f=>({name:f.name,fp:f.fp,code:f.code,pub:f.pub,sign:f.space&&f.space.sign||''})),
      servers:(me.servers||[]).map(s=>({name:s.name,url:s.url,code:s.code||null,credentialCode:s.credentialCode||null}))
    };
    const pkg=await window.cfw.identity.exportBackup(pwd,extra);
    const blob=new Blob([JSON.stringify(pkg,null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;a.download=`cfw-backup-${(me.nick||'identity').replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g,'_')}.cfwbackup.json`;
    a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    if($('backupExportPwd'))$('backupExportPwd').value='';
    toast('本地加密迁移包已导出（密码未离开本机）','ok');
  }catch(err){toast('导出失败：'+err.message,'err');}
}
async function importDesktopLocalBackup(){
  const fileEl=$('backupImportFile'),pwdEl=$('backupImportPwd');
  const file=fileEl&&fileEl.files&&fileEl.files[0];
  const pwd=pwdEl?pwdEl.value:'';
  if(!file){toast('请先选择 .cfwbackup.json 迁移包文件','err');return}
  if(pwd.length<8){toast('请输入至少 8 位的本地密码','err');return}
  try{
    const text=await file.text();
    const res=await window.cfw.identity.importBackup(text,pwd);
    if(!res||!res.ok)throw new Error('导入失败');
    me.fp=res.identity.fp;me.pub=res.identity.pub;window.__myPub=res.identity.pub;
    if(res.localNick)me.nick=res.localNick;
    if(Array.isArray(res.servers)&&res.servers.length){
      res.servers.forEach(sv=>{
        if(!sv||!sv.url)return;
        const hit=me.servers.find(x=>normalizeApi(x.url)===normalizeApi(sv.url));
        if(hit){if(sv.code)hit.code=sv.code;if(sv.credentialCode)hit.credentialCode=sv.credentialCode;}
        else me.servers.push({name:sv.name||'导入服务器',url:sv.url,code:sv.code||null,credentialCode:sv.credentialCode||null,bootstrapped:false});
      });
    }
    if(Array.isArray(res.friends)){
      res.friends.forEach(fr=>{
        if(!fr||!fr.fp||friends.some(x=>x.fp===fr.fp))return;
        const fObj={name:fr.name||'好友',fp:fr.fp,code:fr.code||null,pub:fr.pub||null,online:false,mode:'relay',avatar:'whale',space:{avatar:'whale',sign:fr.sign||'（对方未设置）',posts:[]},real:true};
        fObj.sid=friendId(fObj);friends.push(fObj);
        if(!sessions[fObj.sid])sessions[fObj.sid]={msgs:[],unread:0,pinned:false,lastT:Date.now()};
      });
    }
    if(pwdEl)pwdEl.value='';if(fileEl)fileEl.value='';
    renderIdentity();renderServers();renderSessions();persistState();
    toast('已离线还原本地身份（指纹 '+me.fp+'）','ok');
  }catch(err){toast('导入失败：'+err.message,'err');}
}
let clearArm=false,clearTimer=null;
async function clearDemo(btn){
  if(!clearArm){
    clearArm=true;btn.innerHTML='<svg class="ic"><use href="#i-trash"/></svg>再点一次确认清空';btn.classList.add('danger');
    clearTimer=setTimeout(()=>{clearArm=false;btn.innerHTML='<svg class="ic"><use href="#i-trash"/></svg>清除本机账号与数据并重启';btn.classList.remove('danger')},2600);
    return;
  }
  clearTimeout(clearTimer);
  try{
    if(window.cfw?.appstore?.clear)await window.cfw.appstore.clear();
    if(window.cfw?.identity?.reset)await window.cfw.identity.reset();
    location.reload();
  }catch(e){
    clearArm=false;btn.classList.remove('danger');toast('清理失败，请稍后重试','err');
  }
}

/* ================= 开发标注 ================= */
function toggleDev(){
  document.body.classList.toggle('dev');
  const on=document.body.classList.contains('dev');
  $('devToggle').classList.toggle('on',on);
  $('devPanel').classList.toggle('open',on);
}

/* ================= 启动种子（演示便捷：预置两位好友） ================= */
function seed(){
  const mk=r=>{const f={name:r.name,fp:r.fp,ip:r.ip,lastSeen:r.lastSeen,online:r.online,mode:'direct',avatar:r.space.avatar,space:r.space};f.sid=friendId(f);return f};
  friends=[mk(REGISTRY[0]),mk(REGISTRY[2])];
  const t=nowT();
  sessions={
    '青野':{unread:0,lastT:Date.now()-6e5,msgs:[
      {who:'them',text:'喂？能看见我发的吗',t:t,read:true},
      {who:'me',  text:'能，收到了。你现在走的是直连吗',t:t,read:true},
      {who:'them',text:'对，连接信息里是绿色「P2P 直连」，没经过中转',t:t,read:true},
      {who:'me',  text:'稳。以后就靠这个聊了 🔒',t:t,read:true},
      {who:'them',text:'记录都在你本地加密存着，服务器只过手密文',t:t,read:true},
    ]},
    'Kite':{unread:1,lastT:Date.now()-72e5,msgs:[
      {who:'them',text:'上次聊到一半掉线了。回头用档案里的 IP+key 直接拉我就行',t:'—',read:true},
    ]},
  };
  // 群聊演示会话（协议规划中，UI 预演）
  const demoGroup={name:'泡泡鲸测试群',group:true,fp:'—',ip:'—',lastSeen:'现在在线',online:true,mode:'relay',avatar:'whale',members:['青野','Kite','麦冬'],vc:'777 000'};
  demoGroup.sid=friendId(demoGroup);friends.push(demoGroup);
  sessions[demoGroup.sid]={unread:0,lastT:Date.now()-3e5,msgs:[
    {who:'them',from:'青野',text:'群里测试：大家能收到吗',t:t,read:true},
    {who:'me',  text:'能，群消息也走端到端加密',t:t,read:true,star:true},
    {who:'them',from:'麦冬',text:'+1，延迟不错',t:t,read:true},
  ]};
  renderSessions();
}

/* ===== B4：本机真实身份（主进程 safeStorage 加密存储，经 IPC 读取） ===== */
(async () => {
  if (!(window.cfw && window.cfw.identity)) return;
  try {
    const info = await window.cfw.identity.get();
    const el = document.getElementById('devIdentity');
    if (el) el.innerHTML =
      '<div class="fn">本机身份 <span style="font-family:var(--mono);color:var(--accent-ink)">' + info.fp + '</span></div>' +
      '<div class="fm">路由号：' + (info.code || '未领取（B6 对接服务器）') +
      ' · 加密存储：' + (info.encrypted ? 'safeStorage ✓' : '明文回退（无 DPAPI）') + '</div>';
    // B12：恢复应用数据（好友/会话/收藏/空间）——有存档则跳过向导直接进主界面
    if (window.cfw.appstore && info.code) {
      const st = await window.cfw.appstore.load();
      if (st.data && st.data.me && st.data.me.code) {
        me = Object.assign({
          cur: 0, bootstrapped: false,
          servers: [{ name: OFFICIAL.name, url: OFFICIAL.url, bootstrapped: false }],
          space: { avatar: 'whale', sign: '', posts: [] }
        }, st.data.me);
        me.deviceId = me.deviceId || info.deviceId || null;
        me.deviceLabel = me.deviceLabel || info.deviceLabel || '我的电脑';
        me.servers = Array.isArray(me.servers) && me.servers.length ? me.servers : [{ name: OFFICIAL.name, url: OFFICIAL.url, bootstrapped: false }];
        // 迁移旧官方地址（localhost / 超时的 cfw-mobile-gateway.pages.dev）至已上线的正式集群 Worker。
        me.servers.forEach(s => {
          const u = String(s.url || '');
          if (s.name === OFFICIAL.name && (/^(https?:\/\/)?(localhost|127\.0\.0\.1):8787\/?$/i.test(u) || /cfw-mobile-gateway\.pages\.dev(\/)?$/i.test(u))) {
            s.url = OFFICIAL.url;
            s.code = null;
            s.bootstrapped = false;
          }
        });
        me.cur = Number.isInteger(me.cur) && me.cur >= 0 && me.cur < me.servers.length ? me.cur : 0;
        me.space = Object.assign({ avatar: 'whale', sign: '', posts: [] }, me.space || {});
        me.space.avatarImg = null;
        // 只恢复真实好友和明确归属的群聊，旧版本的演示联系人不会再次出现。
        friends = (st.data.friends || []).filter(f => f && (f.real || (f.group && (f.owner || String(f.fp || '').startsWith('g:'))))).map(f => Object.assign({ sid: friendId(f) }, f));
        const savedSessions = st.data.sessions || {};
        sessions = {};
        Object.entries(savedSessions).forEach(([key, value]) => {
          const owner = friends.find(f => f.sid === key || f.name === key || friendId(f) === key);
          sessions[owner ? friendId(owner) : key] = value;
        });
        outbox = Array.isArray(st.data.outbox) ? st.data.outbox.filter(task => task && (task.kind === 'message' || task.kind === 'attachment') && task.fp && task.mid && task.payload && (task.kind !== 'attachment' || task.fileId)).map(task => ({...task, paused:task.kind==='attachment'&&task.paused===true})) : [];
        MIDSEQ = st.data.midSeq || 0;
        window.__restored = true;
        enterApp();
        hydrateAttachmentMessages().then(()=>{renderSessions();renderFilesPage();}).catch(()=>{});
      }
    }
  } catch (e) { /* 主进程不可用时静默 */ }
})();

/* ===== B12：本地加密持久化（防抖全量保存；图片/文件本体不入盘，正式版分块落盘） ===== */
let saveTimer=null;
// 服务端把旧 6 位路由号被动换成了集群码（G4-K04c）。本地必须三处同时收敛：
// 内存 me.code、当前服务器条目、身份存储；否则下次心跳/连接仍拿旧号，界面却显示新号。
async function applyRouteIdChange(data,{reconnect=true}={}){
  const next=data&&data.code,prev=data&&data.previousCode;
  if(!next||!prev||next===prev)return false;
  const stale=new Set([prev,me.code].filter(Boolean));
  me.code=next;
  (me.servers||[]).forEach(s=>{if(s&&stale.has(s.code))s.code=next});
  if(window.cfw&&window.cfw.identity){try{await window.cfw.identity.set({code:next})}catch(e){}}
  persistState();renderIdentity();renderServers();
  if(reconnect&&window.NET&&me.code){
    NET.stop&&NET.stop();
    NET.setMe({code:me.code,fp:me.fp,nick:me.nick,pub:me.pub,deviceId:me.deviceId});
    NET.init({code:me.code,fp:me.fp,deviceId:me.deviceId});
    syncOwnDeviceSessions().catch(()=>{});
  }
  copyText(next);
  toast(`路由号已更换：${next}（旧号 ${prev} 仍可投递 180 天），新号已复制`,'ok');
  return true;
}
function persistState(){
  if(!me||!(window.cfw&&window.cfw.appstore))return;
  clearTimeout(saveTimer);
  saveTimer=setTimeout(saveNow,600);
}
function saveNow(){ // 立即写盘：防抖到期或关窗前 flush，避免最后 600ms 内的变化丢失
  if(!me||!(window.cfw&&window.cfw.appstore))return;
  try{
    const strip=s=>JSON.parse(JSON.stringify(s,(k,v)=>(k==='img'||k==='fileData'||k==='avatarImg'||k==='dataUrl')?undefined:v));
    const slim={
      me:{nick:me.nick,code:me.code,vc:me.vc,fp:me.fp,pub:me.pub,deviceId:me.deviceId||null,deviceLabel:me.deviceLabel||'我的电脑',cur:me.cur,bootstrapped:me.bootstrapped,servers:(me.servers||[]).map(s=>({name:s.name,url:s.url,code:s.code||null,bootstrapped:!!s.bootstrapped})),space:{avatar:me.space.avatar,sign:me.space.sign,posts:me.space.posts||[]}},
      friends:friends.filter(f=>f.real||f.group),
      sessions:strip(sessions),
      outbox:outbox.map(task=>({id:task.id,kind:task.kind,sessionId:task.sessionId,fp:task.fp,mid:task.mid,payload:task.payload,attempts:task.attempts||0,nextAt:task.nextAt||0,paused:task.kind==='attachment'&&task.paused===true,createdAt:task.createdAt||Date.now()})),
      midSeq:MIDSEQ
    };
    window.cfw.appstore.save(slim).catch(()=>{});
  }catch(e){}
}
function broadcastSpace(){ // B13：向所有真实好友推送空间快照
  friends.filter(f=>f.real).forEach(f=>NET.sendTo(f.fp,{t:'space',space:publicSpace()}).catch(()=>{}));
}
/* ===== B15：群聊 ===== */
function createGroupStart(){
  if(!me)return;
  const name=me.nick+'的群聊';
  const vc=genCode();
  const g={name,group:true,fp:'g:'+Date.now(),ip:'—',lastSeen:'现在在线',online:true,mode:'relay',avatar:'whale',members:[],vc,owner:true};g.sid=friendId(g);
  friends.push(g);
  sessions[g.sid]={unread:0,lastT:Date.now(),msgs:[{who:'them',from:'群助手',text:'群已创建。通过好友资料卡「邀请入群」把群发给朋友。',t:nowT(),read:true}]};
  renderSessions();openSession(g.sid);persistState();
  toast('群聊已创建：'+name,'ok');
}
let groupInvites=[];
function showNextGroupInvite(){
  const inv=groupInvites[0];
  if(!inv){closeModal('m-group-invite');return;}
  $('groupInviteText').textContent='「'+inv.group.name+'」邀请你加入。请输入群主通过安全渠道告知你的群验证码。';
  $('groupInviteCode').value='';$('groupInviteErr').classList.add('hidden');openModal('m-group-invite');$('groupInviteCode').focus();
}
function dismissGroupInvite(){groupInvites.shift();showNextGroupInvite()}
function acceptGroupInvite(){
  const inv=groupInvites[0];if(!inv)return;
  const entered=($('groupInviteCode').value||'').replace(/\s/g,'');
  const expected=String(inv.group.vc||'').replace(/\s/g,'');
  if(!entered||entered!==expected){$('groupInviteErr').classList.remove('hidden');return}
  if(!friends.find(x=>x.group&&x.name===inv.group.name)){
    const g={name:inv.group.name,group:true,fp:'g:'+Date.now(),ip:'—',lastSeen:'现在在线',online:true,mode:'relay',avatar:'whale',members:[fpToName(inv.fromFp)||'群主'],vc:inv.group.vc,ownerFp:inv.fromFp};
    g.sid=friendId(g);friends.push(g);sessions[g.sid]={unread:0,lastT:Date.now(),msgs:[]};renderSessions();persistState();
    NET.sendTo(inv.fromFp,{t:'g-join',gid:g.name,member:me.nick}).catch(()=>{});
    toast('已加入「'+g.name+'」','ok');
  }
  groupInvites.shift();showNextGroupInvite();
}
function inviteUI(fp){ // 资料卡内列出可邀请的群
  const groups=friends.filter(x=>x.group);
  const el=$('peerCard');if(!el)return;
  if(!groups.length){toast('请先在身份栏「创建群聊」','err');return}
  el.innerHTML='<button class="pc-x" onclick="hidePeerCard()"><svg class="ic"><use href="#i-x"/></svg></button>'+
    '<div class="pc-n" style="margin-bottom:10px">邀请入群</div>'+
    groups.map(g=>'<div class="pc-m" style="cursor:pointer;margin-bottom:6px" onclick="sendInvite(\''+fp+'\',\''+esc(g.name)+'\')"><span>'+esc(g.name)+'</span><span style="margin-left:auto;font-size:10.5px;color:var(--muted)">验证码 '+g.vc+'</span></div>').join('');
}
function sendInvite(fp,gname){
  const g=friends.find(x=>x.name===gname);if(!g)return;
  NET.sendTo(fp,{t:'g-invite',group:{name:g.name,vc:g.vc}})
    .then(()=>{toast('已向对方发送群邀请','ok');hidePeerCard();})
    .catch(e=>toast('邀请失败：'+e.message,'err'));
}
/* ===== B16：撤回 / 置顶 ===== */
function recallMsg(i){
  const s=sessions[current];const m=s.msgs[i];
  if(!m||m.who!=='me'||m.recall)return;
  m.recall=true; m.text=''; m.img=null; m.audio=null;
  const f=friend(current);
  if(f&&f.real&&window.NET&&m.mid)NET.sendTo(f.fp,{t:'msg-recall',id:m.mid}).catch(()=>{});
  renderMessages();renderSessions();persistState();
  toast('已撤回');
}
function togglePin(name){
  const key=sessionKey(name),s=sessions[key];if(!s)return;
  s.pinned=!s.pinned;renderSessions();persistState();
  if(currentPage==='contacts')renderContactsPage();
  toast(s.pinned?'已置顶「'+name+'」':'已取消置顶');
}

/* ===== B6：在线心跳（已自举时每 30s 续期） ===== */
setInterval(() => {
  const s=curSrv();
  const code=s&&s.code||me&&me.code;
  if (s && code && s.bootstrapped) {
    Promise.resolve(window.cfw?.identity?.get?.()).catch(()=>null).then(info=>api('/heartbeat', { method: 'POST', body: JSON.stringify({ code, ...devicePayload(info) }) })).then(d=>{
      if(!d.listed&&s.bootstrapped){
        s.bootstrapped=false;
        renderIdentity();renderServers();persistState();
      }
    }).catch(() => {});
  }
  // 在线态补漏（2026-09-11 实机验收发现）：relay 好友离线时没有 DataChannel 关闭事件，
  // 好友卡片会一直显示在线。随心跳顺带轮询服务器在场判定（65s TTL），翻转本地在线态。
  if (s && s.bootstrapped) {
    friends.filter(f=>f.real&&!f.group&&!f.selfDevice&&f.fp&&f.code).forEach(f=>{
      api('/search?nick='+encodeURIComponent(f.name)).then(d=>{
        const m=(d.matches||[]).find(x=>x.fp===f.fp);
        if(!m)return;
        const online=!!m.online;
        if(f.online!==online){f.online=online;f.lastSeen=online?'现在在线':'刚才';renderBadge();render();}
      }).catch(()=>{});
    });
  }
}, 45000);

/* ===== B7/B8/B9/B10：网络事件处理（由 net.js 回调） ===== */
function fpToName(fp){ const f=friends.find(x=>x.fp===fp); return f?f.name:null; }
function fpToSession(fp){ const f=friends.find(x=>x.fp===fp); return f?friendId(f):null; }
async function netOnAttachment(fp,obj){
  const key=fpToSession(fp);if(!key||!obj||!obj.fileId)return;
  const s=sessions[key],pendingKey=String(fp)+'|'+String(obj.fileId);
  const m=s&&s.msgs&&s.msgs.find(item=>item.attachment&&item.attachment.fileId===obj.fileId);
  if(!m){pendingAttachmentData[pendingKey]=obj;return;}
  try{
    const meta=await cacheAttachmentLocally(obj.dataUrl,Object.assign({},m.attachment,obj));
    m.attachment=Object.assign({},meta,{transferState:'complete'});
    if(meta.kind==='img'||String(meta.mime||'').startsWith('image/'))m.img=obj.dataUrl;else m.fileData=obj.dataUrl;
    persistState();
    if(current===key)renderMessages();
    renderFilesPage();
  }catch(err){toast('附件接收失败：'+err.message,'err')}
}
function netOnAttachmentMeta(fp,obj){
  if(!obj||!obj.fileId)return;
  const key=fpToSession(fp),s=key&&sessions[key],m=s&&s.msgs&&s.msgs.find(item=>item.attachment&&item.attachment.fileId===obj.fileId);
  if(!m)return;
  m.attachment=Object.assign({},m.attachment,obj,{transferState:m.attachment&&m.attachment.transferState==='failed'?'failed':'receiving'});
  persistState();
  if(current===key)renderMessages();
  renderFilesPage();
}
function netOnAttachmentProgress(fp,tx){
  if(!tx||!tx.fileId)return;
  const task=attachmentTask(tx.fileId),message=attachmentMessage(task);if(!message)return;
  const now=Date.now(),last=attachmentProgressLast[tx.fileId]||0;
  if(tx.state==='sending'&&now-last<250)return;
  attachmentProgressLast[tx.fileId]=now;
  const total=Math.max(1,Number(tx.totalChunks)||1),sent=Math.max(0,Number(tx.sent)||0);
  const transferState=tx.state==='paused'?'paused':tx.state==='cancelled'?'cancelled':tx.state==='complete'?'complete':tx.state==='failed'?'failed':'sending';
  message.attachment=Object.assign({},message.attachment,{transferState,sentChunks:sent,totalChunks:total,progress:Math.min(100,Math.round(sent*100/total))});
  if(current===task?.sessionId)renderMessages();
  if(currentPage==='files')renderFilesPage();
}
function sendLocalIdExchange(fp,reply=true){
  if(!window.NET||!me||!me.fp)return;
  const s=curSrv();
  NET.sendTo(fp,{t:'id-exchange',localNick:me.localNick||me.nick||'',fp:me.fp,cloudNick:(s&&s.cloudNick)||me.nick||'',serverUrl:(s&&s.url)||API,reply:!!reply}).catch(()=>{});
}
async function netOnMessage(fp,obj){
  const name=fpToSession(fp);if(!name)return;
  if(obj.t==='id-exchange'){
    const f=friends.find(x=>x.fp===fp);
    if(!f||!obj.fp||obj.fp!==fp)return;
    if(obj.localNick)f.localNick=String(obj.localNick).slice(0,32);
    if(obj.cloudNick)f.cloudNick=String(obj.cloudNick).slice(0,32);
    if(obj.serverUrl)f.serverUrl=String(obj.serverUrl).slice(0,120);
    f.localExchanged=true;
    persistState();renderSessions();if(currentPage==='contacts')renderContactsPage();
    if(obj.reply)sendLocalIdExchange(fp,false);
    return;
  }
  if(obj.t==='msg'){
    const attachment=obj.attachment||null;
    if(attachment&&NET.noteAttachmentMeta&&(obj.img||obj.fileData||attachment.kind==='file'))NET.noteAttachmentMeta(fp,attachment);
    const existing=sessionFor(name)?.msgs?.find(item=>item.mid&&item.mid===obj.id);
    if(existing){
      NET.sendTo(fp,{t:'delivered',mids:[obj.id]}).catch(()=>{});
      if(current===name)NET.sendTo(fp,{t:'read',mids:[obj.id]}).catch(()=>{});
      return;
    }
    const file=obj.file||(attachment&&(attachment.kind==='file'||attachment.kind==='video')?{name:attachment.name||'未命名文件',size:attachment.size?fmtSize(attachment.size):'未知大小'}:null);
    const receivedAttachment=attachment?Object.assign({},attachment,{transferState:attachment.transferState||'receiving'}):null;
    const m=pushMsg(name,'them',obj.text||(obj.kind==='audio'?'[语音]':attachment&&attachment.kind==='video'?'[视频]':attachment&&attachment.kind==='img'?'[图片]':''),null,{mid:obj.id,img:obj.img||null,audio:obj.audio||null,replyTo:obj.replyTo||null,file,fileData:obj.fileData||null,attachment:receivedAttachment,_via:obj._via});
    const inline=obj.img||obj.fileData;
    if(m&&inline){
      try{
        m.attachment=await cacheAttachmentLocally(inline,Object.assign({},attachment||{},{fileId:attachment&&attachment.fileId||newAttachmentId(),kind:attachment&&attachment.kind||(obj.kind==='img'?'img':'file'),name:file&&file.name||'图片',mime:attachment&&attachment.mime||(obj.kind==='img'?'image/*':'application/octet-stream'),size:attachment&&attachment.size||0}));
        persistState();
      }catch(err){toast('附件缓存失败：'+err.message,'err')}
    }
    if(m&&attachment&&pendingAttachmentData[fp+'|'+attachment.fileId]){const data=pendingAttachmentData[fp+'|'+attachment.fileId];delete pendingAttachmentData[fp+'|'+attachment.fileId];await netOnAttachment(fp,data)}
    NET.sendTo(fp,{t:'delivered',mids:[obj.id]}).catch(()=>{});
    if(current===name)NET.sendTo(fp,{t:'read',mids:[obj.id]}).catch(()=>{});
  }else if(obj.t==='read'){
    const s=sessionFor(name);if(!s)return;
    let hit=false;
    s.msgs.forEach(m=>{ if(m.who==='me'&&obj.mids&&obj.mids.includes(m.mid)){m.read=true;m.receipt='read';hit=true;} });
    if(hit){persistState();if(current===name)renderMessages();}
  }else if(obj.t==='delivered'){
    const s=sessionFor(name);if(!s)return;
    let hit=false;s.msgs.forEach(m=>{if(m.who==='me'&&obj.mids&&obj.mids.includes(m.mid)&&m.receipt==='blocked'){m.receipt='delivered';hit=true}});
    if(hit){persistState();if(current===name)renderMessages();}
  }else if(obj.t==='msg-recall'){
    const s=sessionFor(name);if(!s||!obj.id)return;
    const target=s.msgs.find(m=>m.mid===obj.id);
    if(target){target.recall=true;target.text='';target.img=null;target.audio=null;persistState();if(current===name)renderMessages();renderSessions();}
  }else if(obj.t==='msg-edit'){
    const s=sessionFor(name);if(!s||!obj.id)return;
    const target=s.msgs.find(m=>m.mid===obj.id);
    if(target&&!target.recall){target.text=String(obj.text||'').slice(0,4000);target.edited=true;persistState();if(current===name)renderMessages();renderSessions();}
  }else if(obj.t==='msg-react'){
    const s=sessionFor(name);if(!s||!obj.id||!obj.emoji)return;
    const target=s.msgs.find(m=>m.mid===obj.id);
    if(target){
      target.reactions=target.reactions||{};
      const arr=target.reactions[obj.emoji]||(target.reactions[obj.emoji]=[]);
      const actor=String(fp);
      const idx=arr.indexOf(actor);
      if(idx>=0)arr.splice(idx,1);else arr.push(actor);
      persistState();if(current===name)renderMessages();
    }
  }else if(obj.t==='typing'){ /* 可扩展：输入中指示 */ }
  else if(obj.t==='g-invite'){ // B15：收到群邀请，必须输入群验证码后加入
    if(!friends.find(x=>x.group&&x.name===obj.group.name)&&!groupInvites.find(x=>x.group.name===obj.group.name)){
      groupInvites.push({fromFp:fp,group:obj.group});showNextGroupInvite();
    }
  }
  else if(obj.t==='g-join'){ // 群主收：登记成员并广播
    const g=friends.find(x=>x.group&&x.name===obj.gid);
    if(g&&!g.members.includes(obj.member)){
      g.members.push(obj.member);renderSessions();persistState();
      [me.nick].concat(g.members).forEach(mn=>{const mf=friend(mn);if(mf&&mf.real)NET.sendTo(mf.fp,{t:'g-members',gid:obj.gid,members:[me.nick].concat(g.members)}).catch(()=>{});});
      toast(obj.member+' 加入了 '+obj.gid,'ok');
    }
  }
  else if(obj.t==='g-members'){ // 成员名单同步
    const g=friends.find(x=>x.group&&x.name===obj.gid);
    if(g){g.members=obj.members.filter(m=>m!==me.nick);renderSessions();}
  }
  else if(obj.t==='gmsg'){ // B15：群消息
    const gid=sessionKey(obj.gid);if(sessions[gid]){pushMsg(gid,'them',obj.text,obj.from);}
  }
  else if(obj.t==='recall'){ // B16：对方撤回
    const name=fpToSession(fp);const s=sessionFor(name);if(!s)return;
    let hit=false;
    s.msgs.forEach(m=>{if(m.who==='them'&&obj.mids&&obj.mids.includes(m.mid)){m.recall=true;hit=true;}});
    if(hit){persistState();if(current===name)renderMessages();}
  }
  else if(obj.t==='attachment-pull'){ // 对方点击缩略图，按需推送完整媒体
    const key=fpToSession(fp),s=key&&sessionFor(key);
    const m=s&&s.msgs&&s.msgs.find(item=>item.attachment&&String(item.attachment.fileId)===String(obj.fileId));
    if(!m||!m.attachment)return; // 本机已没有该附件：不回执，由对方超时提示
    const a=m.attachment;
    const payload=a.kind==='video'?{t:'msg',kind:'video',id:m.mid,file:{name:a.name||'视频',size:fmtSize(a.size||0)},attachment:a,text:'',ts:Date.now()}:{t:'msg',kind:'img',id:m.mid,attachment:a,text:'',ts:Date.now()};
    queueAttachment(key,fp,m,payload);
    flushOutbox(fp,true).catch(()=>{});
  }
  else if(obj.t==='attachment-pull-miss'){ // 对端已无此附件缓存
    const key=fpToSession(fp),s=key&&sessionFor(key);
    const m=s&&s.msgs&&s.msgs.find(item=>item.attachment&&String(item.attachment.fileId)===String(obj.fileId));
    if(m&&m.attachment&&String(m.attachment.transferState)==='pulling'){
      m.attachment=Object.assign({},m.attachment,{transferState:'failed'});persistState();
      if(current===key)renderMessages();renderFilesPage();
      toast('对方设备上没有这个文件了','err');
    }
  }
}
function netOnAttachmentError(fp,obj){
  const key=fpToSession(fp),s=key&&sessions[key],m=s&&s.msgs&&s.msgs.find(item=>item.attachment&&item.attachment.fileId===obj.fileId);
  if(m){m.attachment=Object.assign({},m.attachment,{transferState:'failed'});if(current===key)renderMessages();renderFilesPage();persistState();}
  toast(obj&&obj.error||'附件传输失败','err');
}
function netOnStatus(fp,st){
  const f=friends.find(x=>x.fp===fp);if(!f)return;
  if(st==='direct'){f.online=true;f.mode='direct';f.lastSeen='现在在线';toast('与「'+f.name+'」已建立 P2P 直连','ok');}
  else if(st==='relay'){f.online=true;f.mode='relay';f.lastSeen='现在在线';}
  else if(st==='offline'){f.online=false;f.lastSeen='刚才';}
  else if(st==='connecting'){f.lastSeen='连接中…';}
  if(st==='direct'||st==='relay'){flushOutbox(fp,false);retryWaitingPullsFor(fp);if(!f.localExchanged&&!f.selfDevice)sendLocalIdExchange(fp,true);}
  if(current===friendId(f)){renderBadge();if(f.online)openSessionState();}
  renderSessions();
}
function netOnFriendAdd(fp,from){
  if(!from||friends.find(x=>x.fp===fp))return;
  const name=from.nick||('好友-'+fp.slice(0,5));
  const fNew={name:name,localNick:null,cloudNick:name,serverUrl:API,localExchanged:false,fp:fp,code:from.code,pub:from.pub,ip:null,lastSeen:'现在在线',online:true,mode:'direct',avatar:'whale',space:{avatar:'whale',sign:'（对方未设置）',since:'—',posts:[]},real:true};
  fNew.sid=friendId(fNew);friends.push(fNew);
  sessions[fNew.sid]={unread:0,lastT:Date.now(),msgs:[]};
  NET.registerPeer(fp,{code:from.code,pub:from.pub,name:name});
  sendLocalIdExchange(fp,true);
  renderSessions();
  toast('「'+name+'」通过验证码添加了你','ok');
}
function netOnSpace(fp,space){ // B13：好友空间同步
  const f=friends.find(x=>x.fp===fp);if(!f||!space)return;
  f.space=Object.assign({},f.space,space,{avatar:f.space&&f.space.avatar?space.avatar||f.space.avatar:'whale'});
  persistState(); // 空间同步必须落盘，否则重启后回退为占位符
  toast('「'+f.name+'」的空间已更新');
}
function netOnSpaceReq(fp){
  NET.sendTo(fp,{t:'space',space:publicSpace()}).catch(()=>{});
}
function publicSpace(){ // 对外空间快照（不含图片本体，B14 起改分块传输）
  return {avatar:me.space.avatar,sign:me.space.sign,since:'—',posts:(me.space.posts||[]).map(p=>({text:p.text,t:p.t}))};
}

/* ================= P2P 音视频通话 & QQ/TG 高频消息交互（桌面端） ================= */
function startDesktopCall(mode){
  if(!current){toast('请先打开一个聊天会话','err');return;}
  const f=friend(current);
  if(!f||!f.real||!f.fp){toast('仅真实联系人支持音视频通话','err');return;}
  if(!window.CFWCall){toast('通话引擎未就绪','err');return;}
  if(mode==='video')window.CFWCall.startVideo(f.fp);
  else window.CFWCall.startVoice(f.fp);
}

function toggleDesktopChatSearch(force){
  const bar=$('chatSearchBar'); if(!bar)return;
  const show=typeof force==='boolean'?force:bar.classList.contains('hidden');
  bar.classList.toggle('hidden',!show);
  if(show){const inp=$('chatSearchInput');if(inp){inp.focus();inp.select();}}
  else{window.__desktopChatSearch='';const inp=$('chatSearchInput');if(inp)inp.value='';if(current)renderMessages();}
}
function filterDesktopChat(q){
  window.__desktopChatSearch=String(q||'');
  if(current)renderMessages();
}

function setDesktopReply(i){
  const s=sessions[current]; const m=s&&s.msgs&&s.msgs[i];
  if(!m||m.recall)return;
  const f=friend(current);
  const nick=m.who==='me'?(me.localNick||me.nick||'我'):(m.from||(f&&(f.localNick||f.name))||'对方');
  const preview=m.text||(m.img?'[图片]':m.audio?'[语音]':m.file?('[文件] '+m.file.name):'消息');
  window.__desktopReplyTo={id:m.mid||null,nick,preview:String(preview).slice(0,80)};
  const strip=$('replyStrip'), txt=$('replyStripText');
  if(strip&&txt){txt.textContent='回复 '+nick+'：'+window.__desktopReplyTo.preview; strip.classList.remove('hidden');}
  $('msgInput')&&$('msgInput').focus();
}
function clearDesktopReply(){
  window.__desktopReplyTo=null;
  const strip=$('replyStrip'); if(strip)strip.classList.add('hidden');
}

function reactDesktopMsg(i,emoji){
  const s=sessions[current]; const m=s&&s.msgs&&s.msgs[i];
  if(!m||m.recall)return;
  m.reactions=m.reactions||{};
  const arr=m.reactions[emoji]||(m.reactions[emoji]=[]);
  const actor=String((me&&me.fp)||'me');
  const idx=arr.indexOf(actor);
  if(idx>=0)arr.splice(idx,1);else arr.push(actor);
  const f=friend(current);
  if(f&&f.real&&window.NET&&m.mid)NET.sendTo(f.fp,{t:'msg-react',id:m.mid,emoji}).catch(()=>{});
  persistState(); renderMessages();
}

function editDesktopMsg(i){
  const s=sessions[current]; const m=s&&s.msgs&&s.msgs[i];
  if(!m||m.who!=='me'||m.recall)return;
  const next=window.prompt('编辑消息内容',m.text||'');
  if(next===null)return;
  const trimmed=String(next).trim();
  if(!trimmed||trimmed===m.text)return;
  m.text=trimmed; m.edited=true;
  const f=friend(current);
  if(f&&f.real&&window.NET&&m.mid)NET.sendTo(f.fp,{t:'msg-edit',id:m.mid,text:trimmed}).catch(()=>{});
  persistState(); renderMessages(); renderSessions();
  toast('消息已编辑');
}

let desktopVoiceRec=null;
let desktopVoiceChunks=[];
async function toggleDesktopVoiceRecord(){
  const btn=$('btnVoiceRec');
  if(!current){toast('请先打开一个聊天会话','err');return;}
  if(desktopVoiceRec&&desktopVoiceRec.state==='recording'){
    desktopVoiceRec.stop();
    if(btn){btn.style.background='';btn.textContent='🎙';}
    return;
  }
  if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia||typeof MediaRecorder==='undefined'){
    toast('当前环境不支持录音','err');return;
  }
  try{
    const stream=await navigator.mediaDevices.getUserMedia({audio:true});
    const mime=MediaRecorder.isTypeSupported('audio/webm;codecs=opus')?'audio/webm;codecs=opus':'audio/webm';
    desktopVoiceChunks=[];
    const rec=new MediaRecorder(stream,{mimeType:mime});
    desktopVoiceRec=rec;
    rec.ondataavailable=e=>{if(e.data&&e.data.size>0)desktopVoiceChunks.push(e.data);};
    rec.onstop=()=>{
      stream.getTracks().forEach(t=>t.stop());
      desktopVoiceRec=null;
      const blob=new Blob(desktopVoiceChunks,{type:mime});
      if(blob.size<200){toast('录音时间太短');return;}
      const rd=new FileReader();
      rd.onload=()=>{
        const audioUrl=String(rd.result||'');
        const f=friend(current);
        const m=pushMsg(current,'me','[语音]',null,{audio:audioUrl});
        if(f&&f.real&&window.NET){
          outboxMessage(friendId(f),f.fp,m,{t:'msg',kind:'audio',id:m.mid,text:'[语音]',audio:audioUrl,ts:Date.now()});
          flushOutbox(f.fp,true).catch(()=>{});
        }
        persistState();
      };
      rd.readAsDataURL(blob);
    };
    rec.start();
    if(btn){btn.style.background='#fee2e2';btn.textContent='⏹';}
    toast('正在录音，再次点击停止并发送');
  }catch(err){
    toast('无法启动录音：'+(err&&err.message||err),'err');
  }
}

// Ctrl+V 直接粘贴截图发送
window.addEventListener('DOMContentLoaded',()=>{
  const inp=$('msgInput');
  if(inp){
    inp.addEventListener('paste',ev=>{
      const items=(ev.clipboardData&&ev.clipboardData.items)||[];
      for(const it of items){
        if(it.type&&it.type.startsWith('image/')){
          const file=it.getAsFile();
          if(file&&current){
            ev.preventDefault();
            attachImg({files:[file]});
            return;
          }
        }
      }
    });
  }
  // 启动后异步探测当前服务器 /health 能力与延迟（用于前端可见的服务器能力与信任徽章）
  setTimeout(()=>{ if(typeof probeDesktopServerCapabilities==='function')probeDesktopServerCapabilities().catch(()=>{}); }, 1200);
});

async function probeDesktopServerCapabilities(){
  const s=curSrv(); if(!s||!s.url)return null;
  const base=String(s.url).replace(/\/+$/,'');
  const t0=Date.now();
  try{
    const res=await fetch(base+'/health');
    if(!res.ok)return null;
    const info=await res.json();
    const rtt=Date.now()-t0;
    const mods=Array.isArray(info.modules)?info.modules:[];
    const hasOffline=mods.includes('offline-mailbox');
    s.capBadge=(info.unitType||'服务')+' · '+rtt+'ms · '+(hasOffline?'含离线托管(降级)':'零留存');
    s.capTrust=hasOffline?'warn':'zero-storage';
    const subEl=$('chromeSub')||$('meSub2');
    if(subEl&&s.capBadge){subEl.title='服务器能力：'+s.capBadge;}
    return {rtt,info,badge:s.capBadge,trust:s.capTrust};
  }catch{return null;}
}


