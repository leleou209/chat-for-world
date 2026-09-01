/* chat for world · 渲染层逻辑 —— 自 demo.html（建构14 版）迁移；B6 起逐步接入真实数据 */
/* ================= 预填数据（vc=加好友验证码；id 仅服务器内部使用，不出现在 UI） ================= */
const DEFAULT_API='https://chat-for-world-server.leleou209.workers.dev'; // B19 部署后替换为官方 Worker 地址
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
  const r=await fetch(API+'/registry'+path,{...opts,headers:{'content-type':'application/json',...(opts.headers||{})}});
  const d=await r.json().catch(()=>({ok:false,error:'响应不是 JSON'}));
  if(!d.ok) throw new Error(d.error||('HTTP '+r.status));
  return d;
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
let presenceClosed=false;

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
window.addEventListener('beforeunload',notifyOffline);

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
function rcpt(m){return m.read?'<svg class="ic" title="已读"><use href="#i-checks"/></svg>':'<svg class="ic sent" title="已送达"><use href="#i-check"/></svg>'}
document.addEventListener('keydown',e=>{if(e.key==='Escape'){document.querySelectorAll('.modal:not(.hidden)').forEach(m=>m.classList.add('hidden'));$('devPanel').classList.remove('open')}});
document.addEventListener('click',e=>{
  if(!e.target.closest('.pcard,#peerName,.mav'))hidePeerCard();
  if(!e.target.closest('.me-pop,.me-id'))closeMePop();
});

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
function wzNickCheck(){
  const v=$('wzNick').value.trim(),h=$('wzNickHint');
  if(v.length<2||v.length>16){h.textContent='昵称需要 2–16 个字符';h.className='hint mut';$('wz1Next').disabled=true;return}
  h.textContent='昵称可用 ✓（允许重名，靠验证码与标记 key 区分）';h.className='hint ok';$('wz1Next').disabled=false;
}
function wzPick(el){
  document.querySelectorAll('#wz2 .radio-opt').forEach(o=>o.classList.toggle('sel',o===el));
  wiz.server=el.dataset.v;
  $('wzUrl').classList.toggle('hidden',wiz.server!=='custom');
  if(wiz.server==='custom')$('wzUrl').focus();
}
async function wzFinish(skipped){
  const nick=$('wzNick').value.trim();
  // B6：昵称与密钥用本机真实身份（指纹来自主进程密钥对）
  let realFp=null,realPub=null;
  try{ const info=await window.cfw.identity.get(); realFp=info.fp; realPub=info.pub; }catch(e){}
  window.__myPub=realPub;
  me={nick,fp:realFp||genFp(),pub:realPub,code:null,vc:'',cur:-1,bootstrapped:false,servers:[{name:OFFICIAL.name,url:OFFICIAL.url,bootstrapped:false}],space:{avatar:'whale',sign:'',avatarImg:null,posts:[]}};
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
  $('wzEnter').classList.add('hidden');$('wzCodeBox').classList.add('hidden');
  const seq=$('wzSeq');seq.innerHTML='';
  const step=t=>{seq.innerHTML+='<div>▸ '+t+'</div>'};
  if(skipped){
    $('wz4Title').textContent='已跳过服务器连接';
    step('未连接任何服务器——身份码将在首次连接时发放');
    step('进入后可在「设置」中随时添加并连接服务器');
  }else{
    $('wz4Title').textContent='连接 '+target.name+'…';
    me.cur=0;
    try{
      const d=await api('/identity',{method:'POST',body:JSON.stringify({fp:me.fp,pub:realPub})});
      me.code=d.code;
      target.code=d.code;
      if(window.cfw&&window.cfw.identity)await window.cfw.identity.set({code:d.code,nick});
      step('已连接 '+target.url+'（本机指纹 '+me.fp+'）');
      step('服务器发放身份码 ✓');
    }catch(err){
      step('✕ 连接失败：'+err.message);
      step('未领取到身份码——重启应用可重试');
      toast('领取身份码失败：'+err.message,'err');
    }
    $('wzCode').textContent=me.code||'——';
    $('wzCodeBox').classList.remove('hidden');
  }
  $('wzEnter').classList.remove('hidden');
}
function enterApp(){
  $('wizard').classList.add('hidden');
  $('screen-app').classList.remove('hidden');
  setActiveServer(curSrv());
  renderIdentity();renderServers();
  refreshPresence(); // 恢复存档后立即确认当前服务器的在线租约
  if(!window.__restored)seed(); // B12：有存档则不注入演示种子
  // B7/B8/B9/B10：初始化网络层（WS 信令 + 中继 + WebRTC + E2E）
  if(window.NET&&me.code){
    NET.setMe({code:me.code,fp:me.fp,nick:me.nick,pub:me.pub});
    friends.forEach(f=>{ if(f.real&&f.fp&&f.code)NET.registerPeer(f.fp,{code:f.code,pub:f.pub,name:f.name}); });
    NET.hooks.onMessage=netOnMessage;
    NET.hooks.onStatus=netOnStatus;
    NET.hooks.onFriendAdd=netOnFriendAdd;
    NET.hooks.onSpace=netOnSpace;
    NET.hooks.onSpaceReq=netOnSpaceReq;
    NET.init({code:me.code,fp:me.fp});
  }
  toast(me.code?'身份码已领取并本地持久化（仅面向服务器）':'未连接服务器，可稍后在设置中连接', me.code?'ok':'');
}

/* ================= 侧栏渲染 ================= */
function curSrv(){return me.cur>=0?me.servers[me.cur]:null}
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
  const f=friend(n);return f?friendId(f):n;
}
function sessionFor(n){return sessions[sessionKey(n)]}
function renderIdentity(){
  setAvatar($('meAv2'),me.space);setAvatar($('meAv3'),me.space);
  $('meName2').textContent=me.nick;$('meName3').textContent=me.nick;
  const s=curSrv();
  const sub=s?(s.name+' · '+(s.bootstrapped?'已自举':'未自举')):'未连接服务器';
  $('meSub2').textContent=sub;$('meSub3').textContent=sub;
  $('meSub2').className='me-sub'+(s?'':' off');$('meSub3').className='me-sub'+(s?'':' off');
  $('myCode').textContent=me.code||'未获取';
  $('myCode').onclick=()=>copyText(me.code);
  $('myFp').textContent=me.fp.slice(0,11)+'…';
  $('myFp').onclick=()=>copyText(me.fp);
  $('setCode').value=me.code||'（未连接服务器）';
  $('bootBtn').innerHTML='<svg class="ic"><use href="#i-radio"/></svg>'+(s&&s.bootstrapped?'已自举':'自举');
  $('bootBtn').title=(s&&s.bootstrapped)?'点击取消自举':'把昵称+验证码发布到当前服务器';
  const chromeMeta=$('chromeMeta');
  if(chromeMeta)chromeMeta.textContent=s?(s.bootstrapped?'在线 · '+s.name:'未自举 · '+s.name):'未连接服务器';
  renderFavCount();
}
function renderSessions(){
  const box=$('sessionList');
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
    box.appendChild(d);
  });
  persistState(); // B12：任何会话/好友变化都会触发防抖存档
}
function friend(n){
  if(n&&typeof n==='object')return n;
  return friends.find(f=>f.sid===n||f.name===n||friendId(f)===n);
}

/* ================= 自举（发布 / 取消，B6 接真服务器） ================= */
async function onBootClick(){
  const s=curSrv();
  if(!s){toast('未连接服务器——请先在「设置」中连接','err');return}
  if(s.bootstrapped){
    if(!me.code){toast('本机没有身份码，无需取消','err');return}
    try{
      await api('/unbootstrap',{method:'POST',body:JSON.stringify({code:me.code})});
      s.bootstrapped=false;
      renderIdentity();
      toast('已取消自举：你在 '+s.name+' 上不再可被搜到','ok');
    }catch(err){toast('取消自举失败：'+err.message,'err')}
    return;
  }
  if(!me.code){toast('尚未领取身份码——请重启应用完成向导','err');return}
  $('bootNick').value=me.nick;
  $('bootVc').value=me.vc||'';
  openModal('m-boot');
}
async function doBootstrap(){
  const s=curSrv();if(!s)return;
  const nick=$('bootNick').value.trim(),vc=$('bootVc').value.trim();
  if(nick.length<2||nick.length>16){toast('昵称需要 2–16 个字符','err');return}
  closeModal('m-boot');
  toast('正在向 '+s.name+' 发布「'+nick+'」…');
  try{
    const d=await api('/bootstrap',{method:'POST',body:JSON.stringify({code:me.code,nick,vc})});
    me.nick=nick;me.vc=vc;s.code=me.code;s.bootstrapped=true;
    if(window.cfw&&window.cfw.identity)await window.cfw.identity.set({nick,vc});
    renderIdentity();
    toast('自举完成：别人可以搜到你了'+(d.hasVc?'（需凭验证码加你）':'（未设验证码，任何人可加）'),'ok');
  }catch(err){
    toast('自举失败：'+err.message,'err');
  }
}

/* ================= 会话与聊天 ================= */
function openSession(n){
  const f=friend(n),key=sessionKey(n);
  if(!f||!sessions[key])return;
  current=key;sessions[key].unread=0;
  $('chatEmpty').classList.add('hidden');$('chatBox').classList.remove('hidden');
  $('peerName').textContent=f.name;
  $('peerSign').textContent=(f.space&&f.space.sign)?'「'+f.space.sign+'」':'';
  hidePeerCard();
  renderBadge();renderMessages();renderSessions();
  $('msgInput').disabled=!f.online;
  $('msgInput').placeholder=f.online?'输入消息，回车发送…':'对方离线——去「档案 / 连接」发起直连';
  $('sendBtn').disabled=!f.online;
  $('connLog').classList.add('hidden');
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
  sessions[current].msgs.forEach((m,i)=>{
    const av=m.who==='me'?avatarHTML(me.space):(m.from?avatarHTML(avatarOf(m.from)):avatarHTML(f));
    const d=document.createElement('div');d.className='msg '+m.who;
    let inner='';
    if(m.recall){inner+='<i style="opacity:.6">此消息已撤回</i>';}
    else{
      if(m.from&&m.who==='them')inner+='<span class="from">'+esc(m.from)+'</span>';
      if(m.img)inner+='<img class="msg-img" src="'+m.img+'" onclick="toast(\'图片经 P2P 通道加密传输\')">';
      if(m.file)inner+=(m.fileData?'<a class="fchip" href="'+m.fileData+'" download="'+esc(m.file.name)+'" style="text-decoration:none;color:inherit">':'<span class="fchip">')+'<svg class="ic"><use href="#i-clip"/></svg><span>'+esc(m.file.name)+'</span><i>'+m.file.size+(m.fileData?'':' · 接收中')+'</i>'+(m.fileData?'</a>':'</span>');
      if(m.text)inner+=esc(m.text);
    }
    inner+='<span class="t">'+(m.t!=='—'?m.t:'')+(m.who==='me'?rcpt(m)+(m.recall?'':'<svg class="ic st" title="撤回" onclick="event.stopPropagation();recallMsg('+i+')"><use href="#i-trash"/></svg>'):'')+'<svg class="ic st '+(m.star?'on':'')+'" title="星标收藏" onclick="event.stopPropagation();toggleStar('+i+')"><use href="#i-star"/></svg></span>';
    const avTap=m.who==='me'?"openSpace('me')":"openPersonCard('"+(m.from||current)+"')";
    d.innerHTML='<div class="mav" style="cursor:pointer" title="'+(m.who==='me'?'我的空间':'查看资料')+'" onclick="'+avTap+'">'+av+'</div><div class="mbub">'+inner+'</div>';
    box.appendChild(d);
  });
  box.scrollTop=box.scrollHeight;
}
let MIDSEQ=0;
function pushMsg(n,who,text,from,extra){const key=sessionKey(n),s=sessionFor(key);if(!s)return null;const m={who,text,t:nowT(),read:who!=='me'};if(who==='me')m.mid=++MIDSEQ;if(from)m.from=from;if(extra)Object.assign(m,extra);s.msgs.push(m);s.lastT=Date.now();
  if(current===key)renderMessages();else s.unread++;
  renderSessions();return m}
function markRead(n){const s=sessionFor(n);if(s)s.msgs.forEach(m=>{if(m.who==='me')m.read=true})}
function send(){
  const v=$('msgInput').value.trim();if(!v||!current)return;
  const f=friend(current);
  $('msgInput').value='';
  const m=pushMsg(current,'me',v);
  // B15：群聊扇出（逐成员加密转发）
  if(f&&f.group){
    let sent=0;
    f.members.forEach(mn=>{const mf=friend(mn);
      if(mf&&mf.real&&mf.fp){NET.sendTo(mf.fp,{t:'gmsg',gid:f.name,from:me.nick,text:v,id:m.mid}).catch(()=>{});sent++;}
    });
    if(sent)toast('已发往 '+sent+' 位成员（各自加密）');else toast('暂无可达成员','err');
    return;
  }
  // B7/B8/B9/B10：真实好友走加密通道（直连优先、中继兜底）；演示种子好友仍走本地模拟
  if(f&&f.real&&window.NET){
    NET.sendTo(f.fp,{t:'msg',kind:'text',id:m.mid,text:v,ts:Date.now()})
      .then(via=>{f.online=true;f.mode=via==='relay'?'relay':'direct';if(current===friendId(f))renderBadge();})
      .catch(err=>{toast('发送失败：'+err.message,'err')});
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
  const rd=new FileReader();
  rd.onload=e=>{
    if(rf&&rf.real&&window.NET){ // B14：真实好友加密分块发送
      const m=pushMsg(current,'me','[图片]',null,{img:e.target.result});
      NET.sendTo(rf.fp,{t:'msg',kind:'img',id:m.mid,img:e.target.result,ts:Date.now()})
        .then(via=>{rf.mode=via==='relay'?'relay':'direct';rf.online=true;if(current===friendId(rf))renderBadge();})
        .catch(err=>toast('发送失败：'+err.message,'err'));
    }else{botReply(current,'img')}
  };
  rd.readAsDataURL(f);inp.value='';
}
function fmtSize(b){return b>1048576?(b/1048576).toFixed(1)+' MB':(b/1024).toFixed(0)+' KB'}
function attachFile(inp){
  const f=inp.files&&inp.files[0];if(!f||!current)return;
  const rf=friend(current);
  const rd=new FileReader();
  rd.onload=e=>{
    if(rf&&rf.real&&window.NET){ // B14：文件=元数据+dataURL 分块
      const m=pushMsg(current,'me','',null,{file:{name:f.name,size:fmtSize(f.size)},fileData:e.target.result});
      NET.sendTo(rf.fp,{t:'msg',kind:'file',id:m.mid,file:{name:f.name,size:fmtSize(f.size)},fileData:e.target.result,ts:Date.now()})
        .then(()=>{rf.online=true;if(current===friendId(rf))renderBadge();})
        .catch(err=>toast('发送失败：'+err.message,'err'));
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
    box.innerHTML='<div class="hint mut" style="margin-top:10px">找到 '+matches.length+' 位同名用户，请选中后填入其验证码：</div>'+
      matches.map((r,i)=>`<div class="result-card"><div class="rn"><span class="dot ${r.online?'on':''}"></span>${esc(r.name)}<span style="font-size:11px;color:var(--muted);display:inline-flex;align-items:center;gap:4px"><svg class="wav" style="width:17px;height:17px;border-radius:5px" viewBox="0 0 96 96"><use href="#av-${r.space.avatar}"/></svg>${r.online?'在线':'离线'}</span></div>
      <div class="rf">标记 key：${r.fp}</div>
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
      <div class="rf">标记 key：${r.fp}</div>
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
    d=await api('/verify',{method:'POST',body:JSON.stringify({fp:r.fp,vc:$('findCode').value.trim()})});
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
  const fNew={name:r.name,fp:r.fp,ip:null,code:d.code,pub:d.pub,lastSeen:r.lastSeen,online:r.online,mode:'direct',avatar:r.space.avatar,space:r.space,real:true};
  fNew.sid=friendId(fNew);
  friends.push(fNew);
  sessions[fNew.sid]={unread:0,lastT:Date.now(),msgs:[]};
  if(window.NET){
    NET.registerPeer(r.fp,{code:d.code,pub:d.pub,name:r.name});
    try{
      const n=await NET.notifyAdd(r.fp,$('findCode').value.trim());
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
    step('回退：向服务器按昵称「'+f.name+'」+身份码查询…');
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

/* ================= 个人空间（头像/签名/晒晒动态） ================= */
function openSpace(who){
  const body=$('spaceBody');
  if(who==='me'){
    body.innerHTML=`
      <h3><svg class="ic" style="color:var(--accent-ink)"><use href="#i-card"/></svg>我的空间</h3>
      <div class="sub">本地存储，接入多个服务器也保持不变；朋友与你连接后可查看。</div>
      <div class="sp-head">
        <div class="avatar sp-avatar" id="spAvPrev"></div>
        <div style="flex:1">
          <label class="btn-mini" style="cursor:pointer"><svg class="ic"><use href="#i-cam"/></svg>上传图片头像<input type="file" accept="image/*" hidden onchange="loadAvatar(this)"></label>
          <button class="btn-mini" style="margin-left:6px" onclick="clearAvatarImg()">清除上传图片</button>
          <div class="hint mut">图片仅存本机，优先于默认头像显示（正式版随空间加密存储并经 P2P 同步给朋友）</div>
        </div>
      </div>
      <div class="field"><label>默认头像 · 泡泡鲸变体（点击选用）</label><div class="av-grid" id="avGrid"></div></div>
      <div class="field"><label>昵称</label><input id="spNick" value="${esc(me.nick)}" maxlength="16">
        <div class="hint mut">修改后，下次自举将使用新昵称</div></div>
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
      <button class="btn-primary" style="width:100%;margin-top:14px" onclick="saveSpace()">保存资料到本机</button>`;
    setAvatar($('spAvPrev'),me.space);
    renderAvGrid();
    renderPosts();
  }else{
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
  }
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
function saveSpace(){
  const nick=$('spNick').value.trim();
  if(nick.length>=2&&nick.length<=16)me.nick=nick;
  me.space.sign=$('spSign').value.trim();
  closeModal('m-space');renderIdentity();persistState();
  broadcastSpace();
  toast('空间已保存到本机','ok');
}

/* ================= 设置（多服务器 / 验证码 / 身份码） ================= */
async function refreshPresence(){
  const s=curSrv();
  const code=s&&s.code||me&&me.code;
  if(!s||!s.bootstrapped||!code)return;
  try{
    const d=await api('/heartbeat',{method:'POST',body:JSON.stringify({code})});
    s.bootstrapped=!!d.listed;
    if(d.nick)me.nick=d.nick;
    renderIdentity();renderServers();persistState();
  }catch(e){ /* 网络暂不可用时保留本地状态，后续心跳继续重试 */ }
}
function openSettings(){renderServers();renderLook();openModal('m-settings')}
function setTab(t){
  document.querySelectorAll('.set-tab').forEach(el=>el.classList.toggle('sel',el.dataset.t===t));
  document.querySelectorAll('.set-pane').forEach(el=>el.classList.toggle('hidden',el.id!=='sp-'+t));
}
let zoom=100;
function setTheme(t){document.body.dataset.theme=t;renderLook();toast(t==='deep'?'已切换：深海 · 夜航':'已切换：纸白 · 日间','ok')}
function setZoom(z){zoom=z;document.body.style.zoom=z/100;renderLook()}
function renderLook(){
  const t=document.body.dataset.theme||'paper';
  document.querySelectorAll('.theme-card').forEach(el=>el.classList.toggle('sel',el.dataset.t===t));
  document.querySelectorAll('.zoom-btn').forEach(el=>el.classList.toggle('sel',+el.dataset.z===zoom));
}
function renderServers(){
  const box=$('srvList');box.innerHTML='';
  me.servers.forEach((s,i)=>{
    const d=document.createElement('div');d.className='srvrow';
    d.innerHTML=`<div><div>${esc(s.name)} ${i===me.cur?'<span class="cur">· 当前</span>':''}</div><div class="su">${esc(s.url)}${s.bootstrapped?' · 已自举':''}</div></div>
      <div>${i===me.cur?'<button class="btn-mini" disabled>当前</button>':'<button class="btn-mini acc" onclick="connectServer('+i+')">连接</button>'}</div>`;
    box.appendChild(d);
  });
}
async function connectServer(i){
  const s=me.servers[i];
  if(!s)return;
  const prev=curSrv(),prevApi=API,prevCode=me.code,prevCur=me.cur;
  toast('正在连接 '+s.name+'…');
  try{
    setActiveServer(s);
    const info=await window.cfw.identity.get();
    const d=await api('/identity',{method:'POST',body:JSON.stringify({fp:info.fp,pub:info.pub})});
    s.code=d.code;me.code=d.code;me.fp=info.fp;me.pub=info.pub;me.cur=i;
    s.bootstrapped=false;
    try{
      const hb=await api('/heartbeat',{method:'POST',body:JSON.stringify({code:s.code})});
      s.bootstrapped=!!hb.listed;
      if(hb.nick)me.nick=hb.nick;
    }catch(e){}
    if(window.NET&&me.code){
      NET.stop&&NET.stop();
      NET.setMe({code:me.code,fp:me.fp,nick:me.nick,pub:me.pub});
      NET.init({code:me.code,fp:me.fp});
    }
    closeModal('m-settings');renderIdentity();renderServers();persistState();
    toast('已连接 '+s.name+(s.bootstrapped?'（已恢复自举状态）':'（请在此服务器重新自举）'),'ok');
  }catch(err){
    me.cur=prevCur;me.code=prevCode;
    if(prev) setActiveServer(prev); else API=prevApi;
    renderIdentity();renderServers();
    toast('连接 '+s.name+' 失败：'+err.message,'err');
  }
}
function addServer(){
  const u=$('newSrv').value.trim(),err=$('srvErr');
  if(!validServerUrl(u)){err.classList.remove('hidden');return}
  err.classList.add('hidden');
  me.servers.push({name:'自建服务器 #'+me.servers.length,url:u,bootstrapped:false});
  $('newSrv').value='';renderServers();
  toast('已添加，点「连接」切换过去');
}
let clearArm=false,clearTimer=null;
function clearDemo(btn){
  if(!clearArm){
    clearArm=true;btn.innerHTML='<svg class="ic"><use href="#i-trash"/></svg>再点一次确认清空';btn.classList.add('danger');
    clearTimer=setTimeout(()=>{clearArm=false;btn.innerHTML='<svg class="ic"><use href="#i-trash"/></svg>清空演示数据并重启';btn.classList.remove('danger')},2600);
    return;
  }
  clearTimeout(clearTimer);location.reload();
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
      '<div class="fm">身份码：' + (info.code || '未领取（B6 对接服务器）') +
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
        me.servers = Array.isArray(me.servers) && me.servers.length ? me.servers : [{ name: OFFICIAL.name, url: OFFICIAL.url, bootstrapped: false }];
        // B19：旧版本把官方服务写成 localhost；升级后迁移到已部署的官方 Worker，避免继续打到开发端口。
        me.servers.forEach(s => {
          if (s.name === OFFICIAL.name && /^(https?:\/\/)?(localhost|127\.0\.0\.1):8787\/?$/i.test(String(s.url || ''))) {
            s.url = OFFICIAL.url;
            s.code = null;
            s.bootstrapped = false;
          }
        });
        me.cur = Number.isInteger(me.cur) && me.cur >= 0 && me.cur < me.servers.length ? me.cur : 0;
        me.space = Object.assign({ avatar: 'whale', sign: '', posts: [] }, me.space || {});
        me.space.avatarImg = null;
        friends = (st.data.friends || []).map(f => Object.assign({ sid: friendId(f) }, f));
        const savedSessions = st.data.sessions || {};
        sessions = {};
        Object.entries(savedSessions).forEach(([key, value]) => {
          const owner = friends.find(f => f.sid === key || f.name === key || friendId(f) === key);
          sessions[owner ? friendId(owner) : key] = value;
        });
        MIDSEQ = st.data.midSeq || 0;
        window.__restored = true;
        enterApp();
      }
    }
  } catch (e) { /* 主进程不可用时静默 */ }
})();

/* ===== B12：本地加密持久化（防抖全量保存；图片/文件本体不入盘，正式版分块落盘） ===== */
let saveTimer=null;
function persistState(){
  if(!me||!(window.cfw&&window.cfw.appstore))return;
  clearTimeout(saveTimer);
  saveTimer=setTimeout(()=>{
    try{
      const strip=s=>JSON.parse(JSON.stringify(s,(k,v)=>(k==='img'||k==='fileData'||k==='avatarImg')?undefined:v));
      const slim={
        me:{nick:me.nick,code:me.code,vc:me.vc,fp:me.fp,pub:me.pub,cur:me.cur,bootstrapped:me.bootstrapped,servers:(me.servers||[]).map(s=>({name:s.name,url:s.url,code:s.code||null,bootstrapped:!!s.bootstrapped})),space:{avatar:me.space.avatar,sign:me.space.sign,posts:me.space.posts||[]}},
        friends:friends.filter(f=>f.real||f.group),
        sessions:strip(sessions), midSeq:MIDSEQ
      };
      window.cfw.appstore.save(slim).catch(()=>{});
    }catch(e){}
  },600);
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
  m.recall=true;
  const f=friend(current);
  if(f&&f.real&&window.NET)NET.sendTo(f.fp,{t:'recall',mids:[m.mid]}).catch(()=>{});
  renderMessages();persistState();
  toast('已撤回');
}
function togglePin(name){
  const key=sessionKey(name),s=sessions[key];if(!s)return;
  s.pinned=!s.pinned;renderSessions();persistState();
  toast(s.pinned?'已置顶「'+name+'」':'已取消置顶');
}

/* ===== B6：在线心跳（已自举时每 30s 续期） ===== */
setInterval(() => {
  const s=curSrv();
  const code=s&&s.code||me&&me.code;
  if (s && code && s.bootstrapped) {
    api('/heartbeat', { method: 'POST', body: JSON.stringify({ code }) }).then(d=>{
      if(!d.listed&&s.bootstrapped){
        s.bootstrapped=false;
        renderIdentity();renderServers();persistState();
      }
    }).catch(() => {});
  }
}, 30000);

/* ===== B7/B8/B9/B10：网络事件处理（由 net.js 回调） ===== */
function fpToName(fp){ const f=friends.find(x=>x.fp===fp); return f?f.name:null; }
function fpToSession(fp){ const f=friends.find(x=>x.fp===fp); return f?friendId(f):null; }
function netOnMessage(fp,obj){
  const name=fpToSession(fp);if(!name)return;
  if(obj.t==='msg'){
    pushMsg(name,'them',obj.text||'',null,{mid:obj.id,img:obj.img||null,file:obj.file||null,_via:obj._via});
    NET.sendTo(fp,{t:'read',mids:[obj.id]}).catch(()=>{});
  }else if(obj.t==='read'){
    const s=sessionFor(name);if(!s)return;
    let hit=false;
    s.msgs.forEach(m=>{ if(m.who==='me'&&obj.mids&&obj.mids.includes(m.mid)){m.read=true;hit=true;} });
    if(hit&&current===name)renderMessages();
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
    if(hit&&current===name)renderMessages();
  }
}
function netOnStatus(fp,st){
  const f=friends.find(x=>x.fp===fp);if(!f)return;
  if(st==='direct'){f.online=true;f.mode='direct';f.lastSeen='现在在线';toast('与「'+f.name+'」已建立 P2P 直连','ok');}
  else if(st==='relay'){f.online=true;f.mode='relay';f.lastSeen='现在在线';}
  else if(st==='offline'){f.online=false;f.lastSeen='刚才';}
  else if(st==='connecting'){f.lastSeen='连接中…';}
  if(current===friendId(f)){renderBadge();if(f.online)openSessionState();}
  renderSessions();
}
function netOnFriendAdd(fp,from){
  if(!from||friends.find(x=>x.fp===fp))return;
  const name=from.nick||('好友-'+fp.slice(0,5));
  const fNew={name:name,fp:fp,code:from.code,pub:from.pub,ip:null,lastSeen:'现在在线',online:true,mode:'direct',avatar:'whale',space:{avatar:'whale',sign:'（对方未设置）',since:'—',posts:[]},real:true};
  fNew.sid=friendId(fNew);friends.push(fNew);
  sessions[fNew.sid]={unread:0,lastT:Date.now(),msgs:[]};
  NET.registerPeer(fp,{code:from.code,pub:from.pub,name:name});
  renderSessions();
  toast('「'+name+'」通过验证码添加了你','ok');
}
function netOnSpace(fp,space){ // B13：好友空间同步
  const f=friends.find(x=>x.fp===fp);if(!f||!space)return;
  f.space=Object.assign({},f.space,space,{avatar:f.space&&f.space.avatar?space.avatar||f.space.avatar:'whale'});
  toast('「'+f.name+'」的空间已更新');
}
function netOnSpaceReq(fp){
  NET.sendTo(fp,{t:'space',space:publicSpace()}).catch(()=>{});
}
function publicSpace(){ // 对外空间快照（不含图片本体，B14 起改分块传输）
  return {avatar:me.space.avatar,sign:me.space.sign,since:'—',posts:(me.space.posts||[]).map(p=>({text:p.text,t:p.t}))};
}

