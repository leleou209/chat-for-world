/* chat for world · 渲染层逻辑 —— 自 demo.html（建构14 版）迁移；B6 起逐步接入真实数据 */
/* ================= 预填数据（vc=加好友验证码；id 仅服务器内部使用，不出现在 UI） ================= */
const DEFAULT_API='';
const OFFICIAL={name:'云端服务',url:''};
const SINGAPORE_SERVER={name:'',url:''};
function rewriteLegacySgUrl(u){
  return typeof u==='string'?u:'';
}
function rewriteLegacySgWsId(id){
  return typeof id==='string'?id:'';
}
function friendlyServerLabel(url){
  const u=normalizeApi(url).toLowerCase();
  if(!u)return '云端服务';
  if(OFFICIAL.url&&u===normalizeApi(OFFICIAL.url).toLowerCase())return OFFICIAL.name;
  return String(url||'').replace(/^https?:\/\//i,'').replace(/\/.*$/,'').slice(0,22)||'云端服务';
}
const SAFE_REACTIONS=new Set(['👍','❤️','😂','🎉','😮','🙏','🔥','👏']);
let API=DEFAULT_API;
let __promptResolver=null;
function openInAppPrompt(title,defaultValue=''){
  return new Promise(resolve=>{
    __promptResolver=resolve;
    const t=$('promptTitle'),inp=$('promptInput');
    if(t)t.textContent=title||'请输入';
    if(inp)inp.value=String(defaultValue||'');
    openModal('m-prompt');
    if(inp){inp.focus();inp.select();}
  });
}
function resolveInAppPrompt(val){
  closeModal('m-prompt');
  const fn=__promptResolver;__promptResolver=null;
  if(fn)fn(val===null?null:String(val));
}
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
const DESK_GATE_ERROR_TEXT={
  encrypted_access_required:'该服务器为加密核，请输入服主发放的入服密钥或签名票据',
  invalid_access_proof:'入服密钥错误，请核对后重试',
  access_challenge_expired:'入服挑战已过期，请直接再试一次',
  access_ticket_exhausted:'该签名票据已用尽，请联系服主重新签发',
  access_ticket_revoked:'该签名票据已吊销，请联系服主重新签发',
  invalid_access_ticket:'签名入服票据无效，请检查链接或联系服主',
  shell_core_no_im:'该节点为空核挂件，不提供聊天注册，请从评分板选择聊天服务器',
  rate_limited:'操作过于频繁，请稍后再试'
};
function friendlyDesktopGateError(msg){
  const m=String(msg||'').match(/encrypted_access_required|invalid_access_proof|access_challenge_expired|access_ticket_exhausted|access_ticket_revoked|invalid_access_ticket|shell_core_no_im|rate_limited/);
  return m?(DESK_GATE_ERROR_TEXT[m[0]]||''):'';
}
function formatDesktopNetError(err,targetUrl){
  const msg=String(err&&err.message||err||'网络异常');
  const mapped=friendlyDesktopGateError(msg);
  if(mapped)return mapped;
  const isTimeout=err&&err.name==='AbortError';
  const isWorkers=String(targetUrl||API).includes('workers.dev');
  if(isTimeout||/Failed to fetch|NetworkError|Load failed/i.test(msg)){
    if(isWorkers)return '连接超时：当前网络直连 *.workers.dev 可能受阻，请改用自建 HTTPS 服务器或自定义域名';
    return isTimeout?'连接服务器超时（12 秒），请检查网络或服务器地址':'无法连接到该服务器，请检查网络或地址';
  }
  return msg;
}
const DESK_TRUST_WALL_KEY='cfw-desktop-trust-wall-v1';
const DESK_OFFICIAL_SEED_SERVERS=[];
function extractDesktopHostInfo(rawUrl){
  let host='';
  try{
    const s=String(rawUrl||'').trim();
    if(s){
      const u=/^https?:\/\//i.test(s)?new URL(s):new URL('https://'+s);
      host=String(u.hostname||'').trim().toLowerCase().replace(/\.$/,'');
    }
  }catch(e){}
  let ip='';
  if(/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host))ip=host;
  else{
    const m=host.match(/(?:^|\.)(\d{1,3}(?:\.\d{1,3}){3})\.(?:sslip|nip|xip)\.io$/i);
    if(m)ip=m[1];
  }
  return {host,ip};
}
function loadDesktopTrustWall(){
  try{
    const raw=localStorage.getItem(DESK_TRUST_WALL_KEY);
    if(raw){
      const parsed=JSON.parse(raw);
      if(parsed&&typeof parsed==='object'){
        const now=Date.now();
        return {
          authority:parsed.authority||null,
          servers:Array.isArray(parsed.servers)&&parsed.servers.length?parsed.servers.map(s=>s&&s.endpoint?Object.assign({},s,{endpoint:rewriteLegacySgUrl(s.endpoint)}):s):DESK_OFFICIAL_SEED_SERVERS.slice(),
          blacklist:Array.isArray(parsed.blacklist)?parsed.blacklist.filter(b=>b&&Number(b.expiresAt||0)>now):[],
          updatedAt:Number(parsed.updatedAt)||0
        };
      }
    }
  }catch(e){}
  return {authority:{nodeId:'cf-official',cores:10,unitType:'cf-cluster'},servers:DESK_OFFICIAL_SEED_SERVERS.slice(),blacklist:[],updatedAt:0};
}
let desktopTrustWall=loadDesktopTrustWall();
function saveDesktopTrustWall(){
  try{localStorage.setItem(DESK_TRUST_WALL_KEY,JSON.stringify(desktopTrustWall));}catch(e){}
}
function findDesktopBlacklistedEntry(url,nodeId=''){
  const now=Date.now();
  const list=(desktopTrustWall&&desktopTrustWall.blacklist)||[];
  const info=extractDesktopHostInfo(url);
  for(const b of list){
    if(!b||(b.expiresAt&&now>Number(b.expiresAt)))continue;
    if(nodeId&&b.nodeId&&String(b.nodeId)===String(nodeId))return b;
    if(b.ip&&info.ip&&b.ip===info.ip)return b;
    if(b.host&&info.host){
      if(b.scope==='domain'&&(info.host===b.host||info.host.endsWith('.'+b.host)))return b;
      if((b.scope==='subdomain'||b.scope==='ip')&&info.host===b.host)return b;
    }
  }
  return null;
}
function formatDesktopBlacklistMsg(bl){
  const days=Math.max(1,Math.ceil((Number(bl.expiresAt||Date.now())-Date.now())/(24*3600*1000)));
  return `高危封锁（剩余 ${days} 天）：${bl.reason||'已被大服驱逐出集群'}（通报大服：${bl.issuedBy||'联合评议网'}）`;
}
async function fetchDesktopTrustWall(explicitSource=''){
  const map=new Map();
  DESK_OFFICIAL_SEED_SERVERS.forEach(s=>map.set(normalizeApi(s.endpoint),{...s,fromOfficialScoreboard:true}));
  let authority=desktopTrustWall.authority;
  let blacklist=Array.isArray(desktopTrustWall.blacklist)?desktopTrustWall.blacklist:[];
  let fetchedAny=false;

  // 1) 从内置官方公开空核评分板（CFWVersion.officialScoreboardUrl）拉取已登记节点（按一服一码 serverPubKey 严格去重）
  const spkMap=new Map();
  const resolveDeskKey=(s)=>{
    const spk=String((s&&s.serverPubKey)||'').trim();
    if(spk&&spkMap.has(spk))return spkMap.get(spk);
    const k=spk?('spk:'+spk):(s&&s.url?normalizeApi(s.url):(s&&s.endpoint?normalizeApi(s.endpoint):('id:'+(s&&s.nodeId||''))));
    if(spk)spkMap.set(spk,k);
    return k;
  };
  const officialSbUrl=String((window.CFWVersion&&window.CFWVersion.officialScoreboardUrl)||'').trim().replace(/\/+$/,'');
  if(officialSbUrl&&/^https?:\/\//i.test(officialSbUrl)){
    try{
      const sbRes=await fetchWithTimeout(officialSbUrl+'/scoreboard',{scopeSignal:false},5000);
      const sbData=await sbRes.json().catch(()=>null);
      if(sbRes.ok&&sbData&&sbData.ok&&Array.isArray(sbData.servers)){
        fetchedAny=true;
        authority=sbData.scoreboardHost||authority||'官方评分板';
        sbData.servers.forEach(s=>{
          if(!s||!s.url)return;
          const k=resolveDeskKey(s);
          const sc=Number(s.score??80);
          const eps=Array.isArray(s.endpoints)&&s.endpoints.length
            ? s.endpoints.map(e=>typeof e==='string'?{url:e,status:'alive'}:{url:e.url,status:e.status||'alive',failStreak:Number(e.failStreak)||0}).filter(e=>e.url)
            : [{url:s.url,status:'alive',failStreak:0}];
          map.set(k,{
            ...(map.get(k)||{}),
            nodeId:s.id||s.url,
            serverPubKey:String(s.serverPubKey||'').trim(),
            serverFp:String(s.serverFp||'').trim(),
            name:s.name||s.url,
            endpoint:s.url,
            endpoints:eps,
            endpointCount:eps.length,
            aliveEndpointCount:eps.filter(e=>e.status==='alive').length,
            cores:Number(s.cores)||1,
            unitType:s.coreMode==='shell'?'shell':'official-scoreboard',
            accessMode:s.accessMode==='encrypted'?'encrypted':'open',
            encryptedGate:Boolean(s.encryptedGate||s.accessMode==='encrypted'),
            trustScore:sc,
            safetyGrade:sc>=90?'A+':(sc>=80?'A':'B'),
            status:s.status||'verified',
            verifiedStructure:(s.status||'verified')==='verified',
            fromOfficialScoreboard:true,
            modules:Array.isArray(s.plugins)?s.plugins:[]
          });
        });
      }
    }catch(e){}
  }

  // 2) 合并已连接大服的 /trust/wall
  const sources=[explicitSource,API,OFFICIAL.url].map(s=>String(s||'').trim().replace(/\/+$/,'')).filter((v,i,a)=>v&&/^https?:\/\//i.test(v)&&a.indexOf(v)===i);
  for(const src of sources){
    try{
      const r=await fetchWithTimeout(src+'/trust/wall',{scopeSignal:false},5000);
      const data=await r.json().catch(()=>null);
      if(r.ok&&data&&data.ok&&Array.isArray(data.servers)){
        fetchedAny=true;
        authority=data.authority||authority;
        if(Array.isArray(data.blacklist))blacklist=data.blacklist;
        data.servers.forEach(s=>{
          const k=s.endpoint?normalizeApi(s.endpoint):('id:'+s.nodeId);
          const prev=map.get(k)||{};
          const merged={...prev,...s};
          // 官方评分板条目受保护：除非明确 high-risk，否则不得降级为 unverified。
          if(prev.fromOfficialScoreboard&&s.status!=='high-risk'){
            merged.status='verified';
            merged.verifiedStructure=true;
            if(prev.accessMode)merged.accessMode=prev.accessMode;
            if(prev.encryptedGate)merged.encryptedGate=prev.encryptedGate;
            merged.fromOfficialScoreboard=true;
          }
          map.set(k,merged);
        });
        break;
      }
    }catch(e){}
  }

  if(fetchedAny){
    desktopTrustWall={
      authority,
      servers:[...map.values()].sort((a,b)=>(Number(b.trustScore??80)-Number(a.trustScore??80))),
      blacklist,
      updatedAt:Date.now()
    };
    saveDesktopTrustWall();
  }
  renderDesktopTrustWall();
  const twDisc=$('deskTrustWallDisclosure');
  if(twDisc&&desktopTrustWall.servers&&desktopTrustWall.servers.length&&!($('cjServerUrl')?.value||'').trim()){
    twDisc.open=true;
  }
  return desktopTrustWall;
}
function reportDesktopTrustSighting(endpoint,action='search',nodeId=''){
  const ep=String(endpoint||'').trim().replace(/\/+$/,'');
  if(!ep)return;
  const authUrl=String(API||OFFICIAL.url).trim().replace(/\/+$/,'');
  if(!authUrl)return;
  fetchWithTimeout(authUrl+'/trust/sighting',{
    method:'POST',scopeSignal:false,
    headers:{'content-type':'application/json'},
    body:JSON.stringify({endpoint:ep,nodeId:nodeId||'',action})
  },4000).catch(()=>{});
}
async function reportDesktopWallServer(nodeId,endpoint){
  if(!me||!me.code||!window.NET||!NET.sessionToken){toast('请先登录已接入的云端服务器后再提交预警','err');return;}
  const reason=await openInAppPrompt('提交危险预警（仅触发降档复检，不会直接拉红）','');
  if(reason===null)return;
  const authUrl=String(API||OFFICIAL.url).trim().replace(/\/+$/,'');
  if(!authUrl){toast('尚未配置服务器地址','err');return;}
  try{
    const r=await fetchWithTimeout(authUrl+'/trust/report',{
      method:'POST',scopeSignal:false,
      headers:{'content-type':'application/json',...NET.authHeaders()},
      body:JSON.stringify({targetNodeId:nodeId||'',endpoint:endpoint||'',reason:String(reason||'用户提交危险预警').slice(0,160)})
    },6000);
    const d=await r.json().catch(()=>null);
    if(!r.ok||!d||!d.ok)throw new Error((d&&d.error)||`HTTP ${r.status}`);
    toast(d.downgraded?'已记录预警并触发该服降档复检（黄灯预警）':'已上报危险预警，达阈值后将自动降档复检','ok');
    fetchDesktopTrustWall(authUrl).catch(()=>{});
  }catch(err){toast('提交预警失败：'+(err&&err.message||err),'err');}
}
function selectDesktopWallServer(endpoint,name,status,nodeId){
  const bl=findDesktopBlacklistedEntry(endpoint,nodeId);
  if(status==='high-risk'||bl){toast('禁止加入：该服已被 30 天高危黑名单封锁','err');return;}
  if(status==='unverified')reportDesktopTrustSighting(endpoint,'search',nodeId||'');
  if($('cjServerUrl'))$('cjServerUrl').value=endpoint||'';
  if($('cjServerName')&&name)$('cjServerName').value=String(name).slice(0,24);
  if(typeof inspectCloudJoinGates==='function')inspectCloudJoinGates(true);
  if($('cjCloudNick'))$('cjCloudNick').focus();
}
function renderDesktopTrustWall(){
  const box=$('deskTrustWallList');if(!box)return;
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  const q=String($('deskTrustWallSearch')?.value||'').trim().toLowerCase();
  if(/^https?:\/\//i.test(q)){
    const hit=(desktopTrustWall.servers||[]).find(s=>s&&s.endpoint&&normalizeApi(s.endpoint)===normalizeApi(q));
    if(!hit||hit.status==='unverified')reportDesktopTrustSighting(q,'search',hit?hit.nodeId:'');
  }
  const allServers=Array.isArray(desktopTrustWall.servers)?desktopTrustWall.servers:[];
  const cntEl=$('deskTrustWallCount');
  if(cntEl){
    cntEl.textContent=allServers.length
      ?(isEn?(allServers.length+' listed'):(allServers.length+' 个节点'))
      :(isEn?'Empty':'暂无节点');
  }
  const list=allServers.filter(s=>{
    if(!q)return true;
    return String(s.name||'').toLowerCase().includes(q)||String(s.nodeId||'').toLowerCase().includes(q)||String(s.endpoint||'').toLowerCase().includes(q)||(Array.isArray(s.modules)&&s.modules.some(m=>String(m).toLowerCase().includes(q)));
  });
  if(!list.length){
    box.innerHTML='<div style="padding:10px;text-align:center;font-size:12px;color:var(--muted)">'+esc(isEn?'No public directory servers found. Paste a cfw://join link or server URL above.':'暂无公开目录节点，可直接在上方粘贴 cfw://join 链接或输入服务器地址')+'</div>';
    return;
  }
  const badgeTxt=s=>s.status==='high-risk'||findDesktopBlacklistedEntry(s.endpoint,s.nodeId)?'高危封锁':s.status==='warning'?'预警降档':s.status==='newborn'?'新生观察':s.status==='verified'?'大服认证':'陌生未核验';
  box.innerHTML=list.map(s=>{
    const blocked=s.status==='high-risk'||!!findDesktopBlacklistedEntry(s.endpoint,s.nodeId);
    const stCls=blocked?'high-risk':(s.status||'unverified');
    const tags=(s.modules||[]).slice(0,5).map(m=>`<span class="desk-tw-tag">${esc(m)}</span>`).join('');
    const prog=s.totalBigNodes>1?`<span>大服复核 ${s.greenCount||0}/${s.totalBigNodes}</span>`:'';
    const sponsor=s.sponsoredBy?`<span>担保：${esc(s.sponsoredBy)}</span>`:'';
    const yellowNote=(s.yellowPlugins&&s.yellowPlugins.length)?`<div style="font-size:11px;color:#d97706">含云端记忆/暂存降分插件（${esc(s.yellowPlugins.join(', '))}）</div>`:'';
    return `<div class="desk-tw-card${blocked?' blocked':''}">
      <div class="desk-tw-top"><strong>${esc(s.name||s.nodeId)}</strong><span style="display:inline-flex;align-items:center;gap:4px">${(s.accessMode==='encrypted'||s.encryptedGate)?'<span class="desk-tw-badge" style="background:rgba(217,119,6,.16);color:#b45309">🔒 加密核</span>':(s.accessMode==='open'?'<span class="desk-tw-badge">🌐 开放核</span>':'')}<span class="desk-tw-badge st-${esc(stCls)}">${esc(badgeTxt(s))}</span></span></div>
      <div class="desk-tw-meta"><span>${Number(s.cores)||1}核 · ${esc(s.unitType||'cluster')}</span>${s.status!=='unverified'?`<span>${esc(s.safetyGrade||'A')} · ${Number(s.trustScore??80)}分</span>`:''}${sponsor}${prog}</div>
      ${tags?`<div class="desk-tw-tags">${tags}</div>`:''}
      ${yellowNote}
      <div class="desk-tw-acts">
        <button class="btn-mini acc" type="button" ${blocked||!s.endpoint?'disabled':''} onclick="selectDesktopWallServer('${esc(s.endpoint||'')}','${esc(s.name||s.nodeId)}','${esc(stCls)}','${esc(s.nodeId||'')}')">${blocked?'已封锁（禁入）':'选用此服'}</button>
        ${!blocked?`<button class="btn-mini" type="button" onclick="reportDesktopWallServer('${esc(s.nodeId||'')}','${esc(s.endpoint||'')}')">危险预警</button>`:''}
      </div>
    </div>`;
  }).join('');
}

let desktopWsEpoch=0;
let desktopWsAbortCtrl=typeof AbortController==='function'?new AbortController():null;
let desktopSwitchTimer=null;
let desktopGraceTimer=null;
let desktopConnectTimeoutTimer=null;
let desktopNetState={phase:'idle',wsId:'local',message:'',graceUntil:0,since:0};
function isDesktopSupersededError(err){
  return !!(err&&(err.cfwSuperseded===true||err.code==='WORKSPACE_SWITCHED'));
}
function isDesktopTimeoutError(err){
  return !!(err&&(err.code==='REQUEST_TIMEOUT'||err.name==='AbortError'||/超时|timeout/i.test(String(err.message||''))));
}
function setDesktopNetPhase(phase,wsId,message='',graceMs=0){
  const now=Date.now();
  desktopNetState={phase,wsId:wsId||(wsStore&&wsStore.activeId)||'local',message:String(message||''),graceUntil:graceMs>0?now+graceMs:0,since:now};
  if(desktopGraceTimer){clearTimeout(desktopGraceTimer);desktopGraceTimer=null;}
  if(graceMs>0){
    desktopGraceTimer=setTimeout(()=>{desktopGraceTimer=null;renderWorkspaceRail();renderChatStatusBanner();},graceMs+60);
  }
  renderWorkspaceRail();
  renderChatStatusBanner();
}
function abortDesktopWorkspaceInFlight(){
  if(desktopSwitchTimer){clearTimeout(desktopSwitchTimer);desktopSwitchTimer=null;}
  if(desktopConnectTimeoutTimer){clearTimeout(desktopConnectTimeoutTimer);desktopConnectTimeoutTimer=null;}
  if(desktopWsAbortCtrl){try{desktopWsAbortCtrl.abort();}catch(e){}}
  if(typeof AbortController==='function')desktopWsAbortCtrl=new AbortController();
}
async function fetchWithTimeout(url,opts={},timeoutMs=10000){
  if(typeof AbortController!=='function')return fetch(url,opts);
  const {scopeSignal,...fetchOpts}=opts||{};
  if(scopeSignal&&scopeSignal.aborted){
    const err=new Error('请求已随切换取消');err.code='WORKSPACE_SWITCHED';err.cfwSuperseded=true;
    throw err;
  }
  const controller=new AbortController();
  let timedOut=false,superseded=false;
  const onScopeAbort=()=>{superseded=true;try{controller.abort();}catch(e){}};
  if(scopeSignal)scopeSignal.addEventListener('abort',onScopeAbort,{once:true});
  const timer=setTimeout(()=>{timedOut=true;try{controller.abort();}catch(e){}},timeoutMs);
  try{
    return await fetch(url,{...fetchOpts,signal:controller.signal});
  }catch(err){
    if(superseded||(scopeSignal&&scopeSignal.aborted)){
      const se=new Error('请求已随切换取消');se.code='WORKSPACE_SWITCHED';se.cfwSuperseded=true;
      throw se;
    }
    if(timedOut){
      const te=new Error('服务器加载超时');te.code='REQUEST_TIMEOUT';te.name='AbortError';
      throw te;
    }
    throw err;
  }finally{
    clearTimeout(timer);
    if(scopeSignal)scopeSignal.removeEventListener('abort',onScopeAbort);
  }
}
async function api(path,opts={}){
  const auth=window.NET&&NET.authHeaders?NET.authHeaders():{};
  const scopeSignal=opts&&opts.scopeSignal===false?null:(opts&&opts.scopeSignal)||(desktopWsAbortCtrl?desktopWsAbortCtrl.signal:null);
  let r=await fetchWithTimeout(API+'/registry'+path,{...opts,scopeSignal,headers:{'content-type':'application/json',...auth,...(opts.headers||{})}});
  let d=await r.json().catch(()=>({ok:false,error:'响应不是 JSON'}));
  if(r.status===401&&window.NET&&NET.authenticate&&NET.me?.code&&!path.startsWith('/auth/')){
    if(scopeSignal&&scopeSignal.aborted){const se=new Error('请求已随切换取消');se.code='WORKSPACE_SWITCHED';se.cfwSuperseded=true;throw se;}
    const token=await NET.authenticate(true).catch(()=>null);
    if(scopeSignal&&scopeSignal.aborted){const se=new Error('请求已随切换取消');se.code='WORKSPACE_SWITCHED';se.cfwSuperseded=true;throw se;}
    if(token){
      r=await fetchWithTimeout(API+'/registry'+path,{...opts,scopeSignal,headers:{'content-type':'application/json',authorization:'Bearer '+token,...(opts.headers||{})}});
      d=await r.json().catch(()=>({ok:false,error:'响应不是 JSON'}));
    }
  }
  if(!d.ok){
    const err=new Error(d.error||('HTTP '+r.status));
    err.status=r.status;
    err.data=d;
    throw err;
  }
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
async function loginWithCredential(nick,credentialCode,targetUrl){
  const info=window.cfw?.identity?await window.cfw.identity.get():{};
  if(targetUrl)setActiveServer({url:targetUrl});
  const d=await api('/login',{method:'POST',body:JSON.stringify({nick:String(nick||'').trim(),credentialCode:String(credentialCode||'').trim(),...devicePayload(info)})});
  if(d.code){
    const cloudNick=String(d.nick||nick||'').trim();
    const cred=String(d.credentialCode||credentialCode||'').trim().toUpperCase();
    const normTarget=normalizeApi(targetUrl||API);
    me=me||{servers:[]};
    if(!Array.isArray(me.servers))me.servers=[];
    let idx=me.servers.findIndex(x=>normalizeApi(x.url)===normTarget);
    if(idx<0){
      const label=(OFFICIAL.url&&normTarget===normalizeApi(OFFICIAL.url))?OFFICIAL.name:((SINGAPORE_SERVER.url&&normTarget===normalizeApi(SINGAPORE_SERVER.url))?SINGAPORE_SERVER.name:friendlyServerLabel(normTarget)||('云端服务器 #'+(me.servers.length+1)));
      me.servers.push({name:label,url:normTarget,code:d.code,credentialCode:cred,cloudNick,vc:'',bootstrapped:!!d.listed});
      idx=me.servers.length-1;
    }else{
      me.servers[idx].code=d.code;
      me.servers[idx].credentialCode=cred;
      me.servers[idx].cloudNick=cloudNick;
      me.servers[idx].bootstrapped=!!d.listed;
    }
    const st=ensureWsStore();
    let targetWs=st?CFWWorkspaces.listWorkspaces(st).find(w=>w.kind==='cloud'&&normalizeApi(w.serverUrl)===normTarget):null;
    if(st&&!targetWs){
      targetWs=CFWWorkspaces.addCloudWorkspace(st,{serverName:me.servers[idx].name,serverUrl:normTarget,cloudNick,code:d.code,credentialCode:cred,bootstrapped:!!d.listed});
    }else if(targetWs){
      targetWs.cloudNick=cloudNick;targetWs.code=d.code;targetWs.credentialCode=cred;targetWs.bootstrapped=!!d.listed;
    }
    if(st&&targetWs){
      snapshotActiveWorkspace();
      CFWWorkspaces.switchWorkspace(st,targetWs.id);
      friends=targetWs.friends;sessions=targetWs.sessions;me.space=targetWs.space;
    }
    me.cur=idx;me.code=d.code;me.credentialCode=cred;me.bootstrapped=!!d.listed;
    // 铁律 1：绝不用云端昵称覆盖 me.localNick！
    if(window.cfw?.identity?.set)await window.cfw.identity.set({code:d.code,credentialCode:cred});
    if(window.NET){
      NET.setApi(normTarget);
      NET.setMe({code:d.code,fp:info.fp||d.fp,nick:cloudNick,pub:info.pub||d.pub,deviceId:info.deviceId});
      await NET.authenticate(true).catch(()=>null);
      syncDesktopWorkspacePeers();
      if(NET.switchServerTransport)NET.switchServerTransport({api:normTarget,code:d.code,fp:info.fp||d.fp,deviceId:info.deviceId});
      else NET.init({code:d.code,fp:info.fp||d.fp,deviceId:info.deviceId});
      syncOwnDeviceSessions().catch(()=>{});
    }
    renderWorkspaceRail();renderIdentity();renderServers();renderSessions();persistState();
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

// Presence 采用实时 WS 连接态：退出或卸载页面时干净关闭 WebSocket，
// 由 RelayDO 立即广播离线事件，绝不误调 /registry/unbootstrap 取消公开自举。
function notifyOffline(){
  if(presenceClosed)return;
  presenceClosed=true;
  try{if(window.NET&&NET.stop)NET.stop();}catch(e){}
}
window.addEventListener('pagehide',notifyOffline);
window.addEventListener('beforeunload',()=>{try{if(current&&sessions[current])saveDesktopSessionDraft(current);clearTimeout(saveTimer);saveNow();}catch(e){}notifyOffline();});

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
function desktopPrefersReducedMotion(){
  try{return typeof window!=='undefined'&&typeof window.matchMedia==='function'&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;}catch{return false;}
}
function showPage(page){
  if((page==='space'||page==='contacts'||page==='files')&&!me)return;
  hidePeerCard();
  toggleDesktopStickerPicker(false);
  closeChromeAcctMenu();
  closeContactMoreMenu();
  hideContextMenu();
  currentPage=['chat','contacts','space','files'].includes(page)?page:'chat';
  const pages={chat:$('chat'),space:$('space-page'),contacts:$('contacts-page'),files:$('files-page')};
  const reducedMotion=desktopPrefersReducedMotion();
  Object.entries(pages).forEach(([name,el])=>{
    if(!el)return;
    const active=name===currentPage;
    el.classList.toggle('hidden',!active);
    if(active&&!reducedMotion){el.classList.remove('page-reveal');void el.offsetWidth;el.classList.add('page-reveal');}
  });
  const sideViews={chat:$('side-chat'),contacts:$('side-contacts'),space:$('side-space'),files:$('side-files')};
  Object.entries(sideViews).forEach(([name,el])=>{if(el)el.classList.toggle('hidden',name!==currentPage)});
  document.querySelectorAll('.chrome-tab[data-page]').forEach(tab=>{
    tab.classList.toggle('active',tab.dataset.page===currentPage);
    tab.setAttribute('aria-current',tab.dataset.page===currentPage?'page':'false');
  });
  if(currentPage==='space'){
    renderSpacePage();
    (friends||[]).filter(f=>f&&f.real&&!f.group&&f.fp&&f.online).forEach(f=>requestSpaceDebounced(f.fp));
  }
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
let desktopSessionSearch='';
let desktopFileSearch='';
let desktopFileView='list';
let desktopFileFolderFilter='all';
const DESK_FOLDERS_KEY='cfw-desk-folders-v1';
let desktopFolderState=(()=>{try{const raw=JSON.parse(localStorage.getItem(DESK_FOLDERS_KEY)||'{}');return {folders:Array.isArray(raw.folders)?raw.folders:[],map:raw.map&&typeof raw.map==='object'?raw.map:{}};}catch{return {folders:[],map:{}};}})();
function saveDesktopFolderState(){try{localStorage.setItem(DESK_FOLDERS_KEY,JSON.stringify(desktopFolderState));}catch{}}
let __lastToastMsg='',__lastToastAt=0;
function toast(msg,type){
  const box=$('toasts');if(!box)return;
  const text=String(msg??'').trim();
  if(!text)return;
  const now=Date.now();
  if(text===__lastToastMsg&&now-__lastToastAt<1500)return;
  __lastToastMsg=text;__lastToastAt=now;
  const live=Array.from(box.querySelectorAll('.toast:not(.leaving)'));
  while(live.length>=3){const oldest=live.shift();oldest.remove();}
  const t=document.createElement('div');
  t.className='toast'+(type?' '+type:'');
  t.textContent=text;
  box.appendChild(t);
  const dur=type==='err'?3400:2600;
  setTimeout(()=>{t.classList.add('leaving');setTimeout(()=>{t.remove();},220);},dur);
}
function copyText(t){if(!t){toast('暂无可复制的内容','err');return}
  const fb=()=>{const ta=document.createElement('textarea');ta.value=t;document.body.appendChild(ta);ta.select();try{document.execCommand('copy');toast('已复制')}catch(e){toast('复制失败，请手动复制','err')}ta.remove()};
  if(navigator.clipboard&&window.isSecureContext){navigator.clipboard.writeText(t).then(()=>toast('已复制'),fb)}else fb()}
const __desktopModalStack=[];
function openModal(id){
  const el=$(id);if(!el)return;
  el.classList.remove('hidden');
  const idx=__desktopModalStack.indexOf(id);
  if(idx>=0)__desktopModalStack.splice(idx,1);
  __desktopModalStack.push(id);
}
function closeModal(id){
  const el=$(id);if(el)el.classList.add('hidden');
  const idx=__desktopModalStack.indexOf(id);
  if(idx>=0)__desktopModalStack.splice(idx,1);
  if(id==='m-media-preview'&&typeof clearMediaPreviewState==='function')clearMediaPreviewState();
}
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function safeMediaUrl(raw){
  const s=String(raw||'').trim();
  if(!s)return '';
  if(/^data:(?:image|audio|video)\/[a-z0-9.+-]+(?:;[a-z0-9.=+-]+)*;base64,[a-z0-9+/=_-]+$/i.test(s))return s;
  if(/^blob:/i.test(s))return s;
  if(/^(?:\.\/)?(?:assets|img)\/[a-z0-9._/-]+$/i.test(s)&&!s.includes('..'))return s;
  return '';
}
function safeDownloadUrl(raw){
  const s=String(raw||'').trim();
  if(!s)return '';
  if(/^data:[a-z0-9.+-]+\/[a-z0-9.+-]+(?:;[a-z0-9.=+-]+)*;base64,[a-z0-9+/=_-]+$/i.test(s)&&!/^data:(?:text\/html|application\/xhtml\+xml|image\/svg\+xml|text\/javascript|application\/javascript)/i.test(s))return s;
  if(/^blob:/i.test(s))return s;
  return '';
}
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
function avatarColorIdx(seed){
  const str=String(seed||'W');let h=0;
  for(let i=0;i<str.length;i++)h=(h*31+str.charCodeAt(i))>>>0;
  return h%6;
}
function avatarHTML(sp,fallbackName){
  const obj=sp&&typeof sp==='object'?sp:{};
  const img=safeMediaUrl(obj.avatarImg||(obj.space&&obj.space.avatarImg));
  if(img)return '<img src="'+esc(img)+'" alt="">';
  const av=obj.avatar||(obj.space&&obj.space.avatar);
  if(AV_IDS.includes(av))return '<img class="av-preset" src="img/av-'+av+'.jpg" alt="'+esc(AV_NAMES[av]||av)+'">';
  const label=String(fallbackName||obj.name||obj.localNick||obj.cloudNick||av||'W').trim();
  const initial=(label[0]||'W').toUpperCase();
  return '<span class="av-init av-c'+avatarColorIdx(obj.fp||label)+'">'+esc(initial)+'</span>';
}
function setAvatar(el,sp,fallbackName){if(el)el.innerHTML=avatarHTML(sp,fallbackName)}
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
function activeWorkspace(){
  const st=ensureWsStore();
  return st?CFWWorkspaces.getActive(st):null;
}
function currentDisplayNick(){
  const ws=activeWorkspace();
  if(ws&&ws.kind==='cloud')return ws.cloudNick||ws.serverName||'云端账户';
  return (me&&(me.localNick||me.nick))||'本地账户';
}
function snapshotActiveWorkspace(){
  const st=ensureWsStore();if(!st)return;
  const active=CFWWorkspaces.getActive(st);
  if(!active)return;
  active.friends=friends;
  active.sessions=sessions;
  if(me&&me.space)active.space=me.space;
  if(active.kind==='local'&&me&&(me.localNick||me.nick))active.name=me.localNick||me.nick;
}
const MAX_AVATAR_IMG_LEN=250000;
function validAvatarImg(raw){
  if(typeof raw!=='string')return null;
  const s=raw.trim();
  if(!s||s.length>MAX_AVATAR_IMG_LEN)return null;
  if(!/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=_-]+$/i.test(s))return null;
  return s;
}
function syncDesktopWorkspacePeers(){
  if(!window.NET)return;
  const ws=activeWorkspace();
  const isLocal=!ws||ws.kind==='local';
  const st=ensureWsStore();
  // 只读登记全部云端工作区好友公钥（查看 local 工作区时解密云端控制帧用，绝不开启 allowP2P！）
  if(NET.cloudPeerPubs)NET.cloudPeerPubs={};
  if(st&&st.workspaces&&typeof NET.registerCloudPeerPub==='function'){
    Object.values(st.workspaces).forEach(w=>{
      if(!w||w.kind!=='cloud')return;
      (w.friends||[]).forEach(cf=>{
        if(!cf)return;
        if(cf.group&&cf.roster&&typeof cf.roster==='object'){
          Object.values(cf.roster).forEach(rec=>{
            if(!rec||!rec.fp||(me&&rec.fp===me.fp))return;
            if(rec.pub||rec.code){
              NET.registerCloudPeerPub(rec.fp,{code:rec.code||null,pub:rec.pub||null,name:rec.nick||null});
            }
          });
          return;
        }
        if(!cf.real||cf.group||!cf.fp)return;
        if(cf.pub||cf.code){
          NET.registerCloudPeerPub(cf.fp,{code:cf.code||null,pub:cf.pub||null,name:cf.cloudNick||cf.name||null});
        }
      });
    });
  }
  const keepFps=new Set((friends||[]).filter(f=>f&&f.real&&f.fp).map(f=>f.fp));
  Object.keys(NET.peerCodes||{}).forEach(fp=>{
    if(!keepFps.has(fp)){
      const liveDc=NET.peers&&NET.peers[fp]&&NET.peers[fp].dc&&NET.peers[fp].dc.readyState==='open';
      if(!liveDc){
        if(NET.teardownPeerPC)NET.teardownPeerPC(fp,false);
        else{
          try{NET.peers&&NET.peers[fp]&&NET.peers[fp].pc&&NET.peers[fp].pc.close();}catch(e){}
          if(NET.peers)delete NET.peers[fp];
        }
      }
      delete NET.peerCodes[fp];
      delete NET.peerPubs[fp];
      delete NET.peerAllowP2P[fp];
    }
  });
  if(NET.knownOwnDevices)NET.knownOwnDevices.clear();
  const realFriendCodes=[];
  (friends||[]).forEach(f=>{
    if(!f||!f.real||!f.fp)return;
    if(f.selfDevice&&f.deviceId&&NET.knownOwnDevices)NET.knownOwnDevices.add(f.deviceId);
    // 隐私硬边界：云端工作区严禁对任何联系人启用 P2P（仅本地账户工作区或自有设备允许）
    const allow=isLocal||!!f.selfDevice;
    if(f.code){
      if(!f.group)realFriendCodes.push(String(f.code));
      NET.registerPeer(f.fp,{code:f.code,pub:f.pub,name:f.name,deviceId:f.deviceId||null,allowP2P:allow});
    }
    if(!allow&&NET.setPeerP2PAllowed)NET.setPeerP2PAllowed(f.fp,false);
    if(allow&&f.code)NET.connectPeer(f.fp);
  });
  // 将当前工作区所有群聊名册成员的公钥（只读，不开启 P2P）与路由号加入监听，便于实时追踪主持人在线态
  (friends||[]).forEach(g=>{
    if(!g||!g.group||!g.roster||typeof g.roster!=='object')return;
    Object.values(g.roster).forEach(rec=>{
      if(!rec||!rec.fp||(me&&rec.fp===me.fp))return;
      if(typeof NET.registerCloudPeerPub==='function'&&(rec.pub||rec.code)){
        NET.registerCloudPeerPub(rec.fp,{code:rec.code||null,pub:rec.pub||null,name:rec.nick||null});
      }
      if(rec.code)realFriendCodes.push(String(rec.code));
    });
  });
  if(NET.watchPeers)NET.watchPeers(realFriendCodes);
}
function backfillDesktopLocalOriginPeer(){
  const existing=(friends||[]).find(f=>f&&f.real&&f.originServerUrl&&f.originCode);
  if(existing)return existing;
  const st=ensureWsStore();
  if(!st||!st.workspaces)return null;
  const cloudWorkspaces=Object.values(st.workspaces).filter(w=>w&&w.kind==='cloud'&&w.serverUrl&&w.code);
  let patched=null;
  (friends||[]).forEach(lf=>{
    if(!lf||!lf.real||lf.group)return;
    let srcWs=null,srcFriend=null;
    for(const cw of cloudWorkspaces){
      const match=(cw.friends||[]).find(x=>x&&x.fp&&x.fp===lf.fp);
      if(match){srcWs=cw;srcFriend=match;break;}
    }
    if(!srcWs&&cloudWorkspaces.length)srcWs=cloudWorkspaces[0];
    if(srcWs){
      lf.originServerUrl=lf.originServerUrl||srcWs.serverUrl;
      lf.originCode=lf.originCode||srcWs.code;
      if(srcFriend){
        if(srcFriend.code)lf.code=srcFriend.code;
        if(srcFriend.pub)lf.pub=srcFriend.pub;
      }
      if(!patched&&lf.originServerUrl&&lf.originCode)patched=lf;
    }
  });
  if(patched)persistState();
  return patched;
}
async function ensureDesktopLocalOriginSignaling(){
  if(!window.NET||!me)return;
  const ws=activeWorkspace();
  if(ws&&ws.kind!=='local')return;
  const bootstrapPeer=backfillDesktopLocalOriginPeer();
  if(!bootstrapPeer){
    if(NET.stopServerOnly)NET.stopServerOnly();
    else if(NET.stop)NET.stop();
    if(NET.me)NET.me.code=null;
    NET.sessionToken=null;NET.sessionExpiresAt=0;
    syncDesktopWorkspacePeers();
    return;
  }
  const targetUrl=normalizeApi(bootstrapPeer.originServerUrl);
  let targetCode=String(bootstrapPeer.originCode);
  const sigOpen=!!(NET.signalWs&&NET.signalWs.readyState===WebSocket.OPEN);
  const relOpen=!!(NET.relayWs&&NET.relayWs.readyState===WebSocket.OPEN);
  if(normalizeApi(API)===targetUrl&&String((NET.me&&NET.me.code)||'')===targetCode&&sigOpen&&relOpen){
    syncDesktopWorkspacePeers();
    return;
  }
  API=targetUrl;
  NET.setApi(targetUrl);
  NET.setMe({code:targetCode,fp:me.fp,nick:'',pub:me.pub,deviceId:me.deviceId});
  const tok=await NET.authenticate(true).catch(()=>null);
  if(!tok&&NET.lastAuthStatus===404){
    // 来源云服已清退旧路由号：静默重领新路由号用于本地 P2P 信令握手（绝不自举、绝不上传 localNick）
    try{
      const info=window.cfw&&window.cfw.identity?await window.cfw.identity.get().catch(()=>null):null;
      const useFp=(info&&info.fp)||me.fp;
      const usePub=(info&&info.pub)||me.pub;
      const useDev=(info&&info.deviceId)||me.deviceId;
      const d=await api('/identity',{method:'POST',scopeSignal:false,body:JSON.stringify({fp:useFp,pub:usePub,...devicePayload(info||{deviceId:useDev,deviceLabel:me.deviceLabel})})});
      if(d&&d.code){
        targetCode=String(d.code);
        const st=ensureWsStore();
        const localList=(st&&st.workspaces&&st.workspaces.local&&st.workspaces.local.friends)||friends||[];
        localList.forEach(lf=>{if(lf&&normalizeApi(lf.originServerUrl)===targetUrl)lf.originCode=targetCode;});
        if(st&&st.workspaces){
          Object.values(st.workspaces).forEach(w=>{
            if(w&&w.kind==='cloud'&&normalizeApi(w.serverUrl)===targetUrl){
              w.code=targetCode;w.bootstrapped=false;
              if(d.credentialCode)w.credentialCode=d.credentialCode;
            }
          });
        }
        (me.servers||[]).forEach(sv=>{
          if(sv&&normalizeApi(sv.url)===targetUrl){
            sv.code=targetCode;sv.bootstrapped=false;
            if(d.credentialCode)sv.credentialCode=d.credentialCode;
          }
        });
        NET.setMe({code:targetCode,fp:useFp,nick:'',pub:usePub,deviceId:useDev});
        await NET.authenticate(true).catch(()=>null);
        persistState();
      }
    }catch(e){}
  }
  NET.init({code:targetCode,fp:me.fp,deviceId:me.deviceId});
  syncDesktopWorkspacePeers();
}
function wireDesktopNetHooks(){
  if(!window.NET)return;
  NET.hooks.onMessage=netOnMessage;
  NET.hooks.onAttachmentMeta=netOnAttachmentMeta;
  NET.hooks.onAttachmentProgress=netOnAttachmentProgress;
  NET.hooks.onAttachmentError=netOnAttachmentError;
  NET.hooks.onAttachment=netOnAttachment;
  NET.hooks.onStatus=netOnStatus;
  NET.hooks.onPresence=(code,online)=>{
    const targetCode=String(code||'').trim();
    if(!targetCode)return;
    let changed=false;
    (friends||[]).forEach(f=>{
      if(!f||!f.real||f.group||String(f.code||'').trim()!==targetCode)return;
      const dcOpen=!!(NET.peers&&NET.peers[f.fp]&&NET.peers[f.fp].dc&&NET.peers[f.fp].dc.readyState==='open');
      if(online&&!f.online){
        f.online=true;
        f.mode=dcOpen?'direct':'relay';
        f.lastSeen='现在在线';
        changed=true;
        flushOutbox(f.fp,false,{force:true}).catch(()=>{});
        retryWaitingPullsFor(f.fp).catch(()=>{});
        requestSpaceDebounced(f.fp);
        maybeAutoRenotifyPendingFriend(f);
        maybeAutoReexchangeLocalNick(f.fp);
        if(NET.isP2PAllowed&&NET.isP2PAllowed(f.fp)&&!dcOpen)NET.connectPeer(f.fp);
      }else if(!online&&f.online&&!dcOpen){
        f.online=false;
        f.lastSeen=nowT();
        changed=true;
      }
    });
    if(changed){
      renderBadge();
      renderSessions();
      if(currentPage==='contacts'){renderContactsSidebar();renderContactsPage();}
      if(currentPage==='space')renderSpaceSidebar();
    }
    if(typeof onDesktopGroupRosterPresence==='function'){
      onDesktopGroupRosterPresence(targetCode,!!online);
    }
  };
  NET.hooks.onFriendAdd=netOnFriendAdd;
  NET.hooks.onSpace=netOnSpace;
  NET.hooks.onSpaceReq=netOnSpaceReq;
  NET.hooks.onCallSignal=(fp,d)=>{ if(isPeerBlocked(fp))return; if(window.CFWCall)window.CFWCall.onSignal(fp,d); };
  NET.hooks.onDeviceRevoked=()=>{
    setDesktopNetPhase('offline',(wsStore&&wsStore.activeId)||'local','当前设备已被撤销授权，请重新登录',0);
    toast('当前设备已被其他设备撤销授权，连接已停止，请重新登录该服务器','err');
  };
  NET.hooks.onReconnect=()=>{
    if(typeof attachDesktopGroupWsListeners==='function')attachDesktopGroupWsListeners();
    flushAllOutbox({force:true});
    refreshPeerPresenceNow().catch(()=>{});
    if(typeof refreshActiveWorkspaceManifest==='function'){
      const ws=activeWorkspace();
      if(ws&&ws.kind==='cloud'&&ws.serverUrl)refreshActiveWorkspaceManifest(ws.serverUrl,{force:false}).catch(()=>{});
    }
    if(typeof syncCurrentGroupIfAny==='function')syncCurrentGroupIfAny({force:false});
    try{
      if(window.MobilePlugins&&typeof window.MobilePlugins.pullOfflineMailbox==='function'){
        Promise.resolve(window.MobilePlugins.pullOfflineMailbox()).catch(()=>{});
      }else if(window.CFWPlugins&&typeof window.CFWPlugins.pullOfflineMailbox==='function'){
        Promise.resolve(window.CFWPlugins.pullOfflineMailbox()).catch(()=>{});
      }
    }catch(e){}
  };
  NET.hooks.onServerState=()=>{
    if(typeof attachDesktopGroupWsListeners==='function')attachDesktopGroupWsListeners();
    const wsOpen=!!(NET.signalWs&&NET.signalWs.readyState===WebSocket.OPEN&&NET.relayWs&&NET.relayWs.readyState===WebSocket.OPEN);
    if(wsOpen){
      if(desktopConnectTimeoutTimer){clearTimeout(desktopConnectTimeoutTimer);desktopConnectTimeoutTimer=null;}
      desktopNetState={phase:'connected',wsId:(wsStore&&wsStore.activeId)||'local',message:'',graceUntil:0,since:Date.now()};
    }
    renderWorkspaceRail();
    renderChatStatusBanner();
  };
  if(window.CFWCall){
    window.CFWCall.configure({
      sendSignal:(fp,d)=>NET.sendCallSignal(fp,d),
      canCall:(fp)=>NET.canP2PCall(fp),
      getIceConfig:()=>NET.getRtcConfig?NET.getRtcConfig():null,
      getMyFp:()=>(me&&me.fp)||(window.NET&&NET.me&&NET.me.fp)||'',
      peerName:(fp)=>{ const f=friends.find(x=>x.fp===fp); return (f&&(f.localNick||f.name))||fp; },
      onToast:(msg)=>toast(msg),
      isMobile:false,
      onCallLog:(fp,info)=>{
        const f=friends.find(x=>x.fp===fp); if(!f)return;
        const sid=friendId(f), s=sessions[sid]||(sessions[sid]={unread:0,lastT:Date.now(),msgs:[]});
        const label=(info.mode==='video'?'📹 视频通话':'📞 语音通话')+(info.durationSec?` · ${Math.floor(info.durationSec/60)}:${String(info.durationSec%60).padStart(2,'0')}`:` · ${info.outcome==='rejected'?'已拒接':'已结束'}`);
        s.msgs.push({who:'me',text:label,t:nowT(),ts:Date.now(),mid:'call:'+Date.now(),read:true,receipt:'read'});
        s.lastT=Date.now();
        persistState();
        if(current===sid)renderMessages({scrollMode:'bottom'});
        renderSessions();
      }
    });
  }
}
function openAccountSettings(){
  if(!me)return;
  openSettings();
  setTab('id');
}
function openGlobalSettings(){
  if(!me)return;
  openSettings();
  setTab('look');
}
const SCHEMA_ICON_MAP={
  user:'i-user',
  radio:'i-radio',
  users:'i-contacts',
  star:'i-star',
  activity:'i-zap',
  backup:'i-download',
  'switch-account':'i-user',
  sliders:'i-sliders',
  chat:'i-chat',
  space:'i-card',
  shield:'i-shield',
  folder:'i-folder',
  refresh:'i-refresh',
  trash:'i-trash'
};
function schemaIconId(name){return SCHEMA_ICON_MAP[name]||'i-sliders';}
function getFavCount(){
  let c=0;
  Object.values(sessions||{}).forEach(s=>(s&&s.msgs||[]).forEach(m=>{if(m&&m.star)c++;}));
  return c;
}
function closeChromeAcctMenu(){
  const menu=$('chromeAcctMenu'),btn=$('chromeAcctBtn');
  if(menu)menu.classList.add('hidden');
  if(btn)btn.setAttribute('aria-expanded','false');
}
function renderChromeAcctMenu(){
  const menu=$('chromeAcctMenu');if(!menu||!me)return;
  const ws=activeWorkspace();
  const isCloud=!!(ws&&ws.kind==='cloud');
  const displayNick=currentDisplayNick();
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  const badgeText=isCloud?`${isEn?'Cloud':'云服'} · ${ws.serverName||(isEn?'Cloud':'云端')}${ws.cloudNick?' · '+ws.cloudNick:''}`:(isEn?tDesk('local.account','Local Direct Account')+' · P2P':'本地账户 · 仅 P2P');
  const favCount=getFavCount();
  const groups=(window.CFWUiSchema&&Array.isArray(window.CFWUiSchema.ACCOUNT_MENU_GROUPS))
    ?window.CFWUiSchema.ACCOUNT_MENU_GROUPS
    :[];
  const labelOverrides={
    'ws-identity':tDesk('settings.account','身份与设备'),
    'ws-bootstrap':tDesk('term.publicSearch','公开可被搜索名片'),
    'ws-create-group':tDesk('contacts.newGroup','创建加密群聊'),
    'ws-favorites':isEn?'Starred Messages':'星标收藏',
    'ws-diagnostics':isEn?'Connection Diagnostics':'连接诊断',
    'local-backup':tDesk('settings.backup','本地加密迁移包'),
    'local-accounts':isEn?'Local Accounts':'本机多账号隔离切换',
    'open-settings':tDesk('settings.title','服务器与全局设置')
  };
  const groupsHtml=groups.map(g=>{
    const items=(g.items||[]).filter(it=>!(it.scope==='cloud'&&!isCloud));
    if(!items.length)return '';
    const rows=items.map(it=>{
      const lbl=labelOverrides[it.id]||it.label;
      const cnt=it.id==='ws-favorites'&&favCount?`<span class="cnt">${favCount}</span>`:'';
      return `<button type="button" class="acct-menu-item" role="menuitem" onclick="runChromeAcctMenuAction('${esc(it.id)}')"><svg class="ic"><use href="#${schemaIconId(it.icon)}"/></svg><span>${esc(lbl)}</span>${cnt}</button>`;
    }).join('');
    return `<div class="acct-menu-group"><div class="acct-menu-group-title">${esc(g.title)}</div>${rows}</div>`;
  }).join('');
  const qrMyLabel=typeof tDesk==='function'?tDesk('qr.myCard','我的二维码'):'我的二维码';
  const qrScanLabel=typeof tDesk==='function'?(window.CFWi18n&&CFWi18n.getLang()==='en'?'Scan / Link':'扫码 / 链接'):'扫码 / 链接';
  menu.innerHTML=`
    <div class="acct-menu-head">
      <div class="acct-menu-head-top">
        <div class="avatar">${avatarHTML(me.space,displayNick)}</div>
        <div style="min-width:0;flex:1">
          <div class="acct-menu-name">${esc(displayNick)}</div>
          <span class="acct-menu-badge${isCloud?'':' local'}">${esc(badgeText)}</span>
        </div>
      </div>
      <button type="button" class="acct-menu-fp" title="点击复制本机完整公钥指纹" onclick="event.stopPropagation();copyText(me&&me.fp||'')">
        <span>本机指纹</span>
        <code>${esc(me.fp||'—')}</code>
        <svg class="ic"><use href="#i-copy"/></svg>
      </button>
    </div>
    <div class="acct-menu-quick">
      <button type="button" class="acct-menu-quick-btn" onclick="runChromeAcctMenuAction('ws-qr-share')"><svg class="ic"><use href="#i-qr"/></svg><span>${esc(qrMyLabel)}</span></button>
      <button type="button" class="acct-menu-quick-btn" onclick="runChromeAcctMenuAction('ws-qr-import')"><svg class="ic"><use href="#i-scan"/></svg><span>${esc(qrScanLabel)}</span></button>
    </div>
    ${groupsHtml}`;
}
function toggleChromeAcctMenu(ev){
  if(ev&&ev.stopPropagation)ev.stopPropagation();
  if(!me)return;
  const menu=$('chromeAcctMenu'),btn=$('chromeAcctBtn');
  if(!menu)return;
  const willOpen=menu.classList.contains('hidden');
  if(willOpen){
    hidePeerCard();hideContextMenu();closeContactMoreMenu();toggleDesktopStickerPicker(false);
    renderChromeAcctMenu();
    menu.classList.remove('hidden');
    if(btn)btn.setAttribute('aria-expanded','true');
  }else{
    closeChromeAcctMenu();
  }
}
async function runDesktopDiagnostics(){
  const s=curSrv();
  if(!s){toast('当前为本地账户，无云端服务器连接');return;}
  toast('正在检测 '+s.name+' 连通性与能力…');
  const res=await probeDesktopServerCapabilities();
  if(res&&res.badge)toast(`${s.name}：${res.badge}`,'ok');
  else toast(`无法连通 ${s.name} /health，请检查网络或地址`,'err');
}
function runChromeAcctMenuAction(actionId){
  closeChromeAcctMenu();
  if(!me)return;
  if(actionId==='ws-qr-share'){openQrShareModal('friend');return;}
  if(actionId==='ws-qr-import'){openQrImportModal();return;}
  if(actionId==='ws-identity'){openSettings();setTab('id');return;}
  if(actionId==='ws-bootstrap'){openBootstrapDialog();return;}
  if(actionId==='ws-create-group'){createGroupStart();return;}
  if(actionId==='ws-favorites'){openFav();return;}
  if(actionId==='ws-diagnostics'){runDesktopDiagnostics();return;}
  if(actionId==='local-backup'){openSettings();setTab('data');return;}
  if(actionId==='local-accounts'){openAccounts();return;}
  if(actionId==='open-settings'){openSettings();setTab('srv');return;}
}
function renderWorkspaceRail(){
  const rail=$('wsRail');if(!rail||!me)return;
  const st=ensureWsStore();if(!st)return;
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  const list=CFWWorkspaces.listWorkspaces(st);
  const localWs=list.find(w=>w.kind==='local');
  const clouds=list.filter(w=>w.kind==='cloud');
  const addTip=isEn?'Connect New Cloud Server Workspace':'接入新云服务器工作区';
  const cloudHtml=clouds.map(w=>{
    const active=st.activeId===w.id?' active':'';
    const unread=CFWWorkspaces.unreadCount(w);
    const badge=unread?`<span class="ws-badge">${unread>99?'99+':unread}</span>`:'';
    const label=(w.cloudNick||w.serverName||'云').slice(0,2);
    const tip=`${isEn?'Cloud Workspace':'云端服务器工作区'}：${w.serverName}${w.cloudNick?' · '+w.cloudNick:''}\n${w.serverUrl}`;
    return `<button class="ws-btn round${active}" title="${esc(tip)}" onclick="switchDesktopWorkspace('${esc(w.id)}')">${esc(label)}${badge}</button>`;
  }).join('')+`<button class="ws-btn round add" title="${esc(addTip)}" aria-label="${esc(addTip)}" onclick="openCloudJoinModal()">＋</button>`;
  const localUnread=localWs?CFWWorkspaces.unreadCount(localWs):0;
  const localBadge=localUnread?`<span class="ws-badge">${localUnread>99?'99+':localUnread}</span>`:'';
  const localActive=st.activeId==='local'?' active':'';
  const localTip=isEn?'Local Account (P2P Only)':'本地账户（仅 P2P）';
  rail.innerHTML=`<button class="ws-btn local-anchor${localActive}" title="${esc(localTip)}" aria-label="${esc(localTip)}" onclick="switchDesktopWorkspace('local')">${isEn?'Me':'本'}${localBadge}</button><div class="ws-sep"></div><div class="ws-rail-clouds">${cloudHtml}</div>`;
  pushDesktopUnreadBadge();
  const activeWs=CFWWorkspaces.getActive(st);
  const nameEl=$('chromeAcctName'),metaEl=$('chromeMeta'),avEl=$('chromeAcctAv');
  const dotEl=document.querySelector('#window-chrome .chrome-status-dot');
  const isLocal=!activeWs||activeWs.kind==='local';
  const wsOpen=!!(window.NET&&NET.signalWs&&NET.signalWs.readyState===WebSocket.OPEN&&NET.relayWs&&NET.relayWs.readyState===WebSocket.OPEN);
  if(nameEl&&activeWs){
    nameEl.textContent=isLocal?(me.localNick||me.nick||'本地账户'):(activeWs.cloudNick||activeWs.serverName||'云端账户');
  }
  if(metaEl&&activeWs){
    if(isLocal){
      metaEl.textContent=isEn?'Local Account · P2P Only':'本地账户 · 仅 P2P';
    }else if(me.code&&wsOpen){
      metaEl.textContent=`${activeWs.serverName} · ${isEn?'Connected · Encrypted Relay':'已连 · 加密中继'}`;
    }else if(me.code&&desktopNetState.wsId===activeWs.id&&desktopNetState.phase==='timeout'){
      metaEl.textContent=`${activeWs.serverName} · ${isEn?'Connection Timeout':'加载超时'}`;
    }else if(me.code&&desktopNetState.wsId===activeWs.id&&desktopNetState.phase==='offline'){
      metaEl.textContent=`${activeWs.serverName} · ${isEn?'Unreachable':'暂不可达'}`;
    }else{
      metaEl.textContent=`${activeWs.serverName} · ${me.code?(isEn?'Connecting…':'连接中…'):(isEn?'Disconnected':'未连通')}`;
    }
  }
  if(dotEl){
    const inGrace=!isLocal&&desktopNetState.wsId===activeWs?.id&&(desktopNetState.graceUntil>Date.now()||desktopNetState.phase==='switching'||desktopNetState.phase==='connecting');
    dotEl.classList.toggle('ok',isLocal||!!(me.code&&wsOpen));
    dotEl.classList.toggle('off',!isLocal&&!inGrace&&!(me.code&&wsOpen));
  }
  if(avEl&&activeWs&&activeWs.space){
    setAvatar(avEl,activeWs.space);
  }
  renderChatStatusBanner();
  if(typeof renderChatEmptyActions==='function')renderChatEmptyActions();
}
function switchDesktopWorkspace(targetId){
  const st=ensureWsStore();if(!st||!st.workspaces[targetId])return;
  if(st.activeId===targetId){renderWorkspaceRail();return;}
  const candidate=st.workspaces[targetId];
  if(candidate&&candidate.kind==='cloud'){
    const bl=findDesktopBlacklistedEntry(candidate.serverUrl);
    if(bl){
      // 高危封锁三禁之二：禁止老用户打开已被 30 天黑名单驱逐的高危服务器
      if(window.NET&&NET.stopServerOnly)NET.stopServerOnly();
      toast('已禁止打开高危服务器 · '+formatDesktopBlacklistMsg(bl),'err');
      return;
    }
  }
  desktopWsEpoch++;
  abortDesktopWorkspaceInFlight();
  if(desktopVoiceRec&&desktopVoiceRec.state==='recording')cancelDesktopVoiceRecord();
  if(current&&sessions[current])saveDesktopSessionDraft(current);
  snapshotActiveWorkspace();
  const next=CFWWorkspaces.switchWorkspace(st,targetId);
  friends=next.friends;
  sessions=next.sessions;
  if(typeof normalizeAllDesktopGroups==='function')normalizeAllDesktopGroups();
  if(typeof closeDesktopMentionPopup==='function')closeDesktopMentionPopup();
  if(typeof updateBotPrivacyBanner==='function')updateBotPrivacyBanner('');
  if(me&&next.space)me.space=next.space;
  current=null;contactsTarget=null;spaceTarget='me';filesFilter='all';desktopFileFolderFilter='all';desktopFileSearch='';desktopSessionSearch='';deviceCache=[];
  chatPinnedToBottom=true;chatScrollUnread=0;
  closeChromeAcctMenu();closeContactMoreMenu();hidePeerCard();toggleDesktopChatSearch(false);
  const sInp=$('sessionSearchInput');if(sInp)sInp.value='';
  const msgInp=$('msgInput');if(msgInp){msgInp.value='';resizeDesktopMsgInput();}
  clearDesktopReply();
  updateScrollBottomBtn();
  if(next.kind==='local'){
    me.cur=-1;me.code=null;me.credentialCode=null;me.vc='';me.bootstrapped=false;
    setDesktopNetPhase('idle','local','',0);
    // P0-C：如果本地账户已有放行好友，保留其来源信令通道以便完成 P2P 握手与 id-exchange（不发心跳不自举）；纯本地零好友则停服
    const myEpoch=desktopWsEpoch;
    ensureDesktopLocalOriginSignaling().then(()=>{if(myEpoch===desktopWsEpoch)refreshPeerPresenceNow().catch(()=>{});}).catch(()=>{});
  }else if(next.kind==='cloud'){
    if(window.NET){
      if(NET.stopServerOnly)NET.stopServerOnly();
      else if(NET.stop)NET.stop();
      if(NET.me)NET.me.code=null;
      NET.sessionToken=null;NET.sessionExpiresAt=0;
    }
    const idx=(me.servers||[]).findIndex(s=>normalizeApi(s.url)===normalizeApi(next.serverUrl));
    const targetSrv=idx>=0?me.servers[idx]:null;
    me.cur=idx;
    me.code=next.code||(targetSrv&&targetSrv.code)||null;
    me.credentialCode=next.credentialCode||(targetSrv&&targetSrv.credentialCode)||null;
    me.vc=next.vc||(targetSrv&&targetSrv.vc)||'';
    me.bootstrapped=!!(next.bootstrapped||(targetSrv&&targetSrv.bootstrapped));
    setActiveServer({url:next.serverUrl});
    syncDesktopWorkspacePeers();
    if(targetSrv&&me.code){
      // 1.6s 切换宽限期 + 160ms 防抖：快速连切多个服务器不闪红条、不弹假报错，只真正连最终停留的服务器
      setDesktopNetPhase('switching',targetId,`正在切换至 ${next.serverName}…`,1600);
      const switchEpoch=desktopWsEpoch;
      desktopSwitchTimer=setTimeout(()=>{
        desktopSwitchTimer=null;
        if(switchEpoch!==desktopWsEpoch||!wsStore||wsStore.activeId!==targetId)return;
        connectServer(idx,{epoch:switchEpoch,silentSwitch:true}).then(ok=>{if(ok&&switchEpoch===desktopWsEpoch)refreshPeerPresenceNow().catch(()=>{});}).catch(()=>{});
      },160);
    }else{
      setDesktopNetPhase('idle',targetId,'',0);
      openCloudJoinModal(next.serverUrl,next.serverName);
    }
  }
  persistState();
  if(typeof sweepExpiredBurnMessages==='function'){sweepExpiredBurnMessages();ensureBurnTicker();}
  hydrateAttachmentMessages().catch(()=>{});
  if(typeof renderChromeCautionPill==='function')renderChromeCautionPill();
  if(next.kind==='cloud'&&next.serverUrl&&typeof refreshActiveWorkspaceManifest==='function'){
    refreshActiveWorkspaceManifest(next.serverUrl,{force:false}).catch(()=>{});
  }else if(next.kind!=='cloud'&&typeof checkServerVersionCompat==='function'){
    checkServerVersionCompat(null);
  }
  renderWorkspaceRail();renderIdentity();renderServers();renderSessions();renderChatStatusBanner();
  if(currentPage==='contacts'){renderContactsSidebar();renderContactsPage();}
  else if(currentPage==='space'){renderSpaceSidebar();renderSpacePage();}
  else if(currentPage==='files'){renderFilesSidebar();renderFilesPage();}
  const empty=$('chatEmpty'),box=$('chatBox');
  if(empty&&box){empty.classList.remove('hidden');box.classList.add('hidden');}
}
function finalizeDesktopLocalPromotion(fp,{peerLocalNick=null,sendReplyExchange=false}={}){
  const st=ensureWsStore();if(!st)return null;
  const curWs=activeWorkspace();
  const cloudWs=(curWs&&curWs.kind==='cloud')?curWs:Object.values(st.workspaces||{}).find(w=>w&&w.kind==='cloud'&&(w.friends||[]).some(x=>x&&x.fp===fp));
  const f=(friends||[]).find(x=>x&&x.fp===fp)||(cloudWs&&cloudWs.friends&&cloudWs.friends.find(x=>x&&x.fp===fp));
  if(!f)return null;
  if(peerLocalNick){f.localNick=String(peerLocalNick).slice(0,32);f.localExchanged=true;}
  f.localInviteState='mutual';
  snapshotActiveWorkspace();
  const srcId=(cloudWs&&cloudWs.id)||st.activeId;
  const promoted=CFWWorkspaces.promoteToLocal(st,srcId,fp);
  if(promoted){
    if(f.localNick){promoted.localNick=f.localNick;promoted.name=f.localNick;}
    promoted.localExchanged=!!f.localExchanged;
    promoted.localInviteState='mutual';
    promoted.originServerUrl=(cloudWs&&cloudWs.serverUrl)||f.serverUrl||API;
    promoted.originCode=(cloudWs&&cloudWs.code)||me.code||null;
  }
  // 隐私硬边界：仅当当前活跃工作区为 local 时才启用 P2P，云端工作区严禁触发 ICE 暴露本机 IP
  if(st&&st.activeId==='local'&&window.NET&&NET.setPeerP2PAllowed){
    NET.setPeerP2PAllowed(fp,true);
    NET.connectPeer(fp);
  }
  if(sendReplyExchange)sendLocalIdExchange(fp,false);
  return promoted;
}
function promoteFriendToLocal(fp){
  const st=ensureWsStore();if(!st||st.activeId==='local')return;
  const f=(friends||[]).find(x=>x&&x.fp===fp);if(!f)return;
  if(f.pubAlert){toast('该联系人的公钥发生异常变更，请先核验安全指纹','err');return;}
  if(st.workspaces&&st.workspaces.local&&st.workspaces.local.friends&&st.workspaces.local.friends.some(x=>x&&x.fp===fp)){
    toast('对方已在你的本地账户中','ok');return;
  }
  if(f.localInviteState==='pending_in'){
    acceptDesktopLocalPromote(fp);
    return;
  }
  // 双向同意机制：单方发起仅发申请，不提前泄露 localNick、不提前开启 allowP2P 或发送 ICE
  f.localInviteState='pending_out';
  f.localInviteAt=Date.now();
  const s=curSrv(),ws=activeWorkspace();
  if(window.NET&&me&&me.fp){
    sendControlReliable(fp,{t:'local-promote-req',fp:me.fp,cloudNick:(ws&&ws.cloudNick)||(s&&s.cloudNick)||'',serverUrl:(ws&&ws.serverUrl)||(s&&s.url)||API});
  }
  persistState();renderWorkspaceRail();renderBadge();renderChatStatusBanner();
  if(currentPage==='contacts')renderContactsPage();
  toast(`已向「${f.cloudNick||f.name}」发出本地 P2P 好友邀请，待对方同意后互换身份`,'ok');
}
function acceptDesktopLocalPromote(fp){
  const f=(friends||[]).find(x=>x&&x.fp===fp);if(!f)return;
  if(f.pubAlert){toast('该联系人的公钥发生异常变更，请先核验安全指纹','err');return;}
  try{
    const promoted=finalizeDesktopLocalPromotion(fp,{sendReplyExchange:false});
    const s=curSrv(),ws=activeWorkspace();
    if(window.NET&&me&&me.fp){
      sendControlReliable(fp,{t:'local-promote-ack',fp:me.fp,localNick:me.localNick||me.nick||'',cloudNick:(ws&&ws.cloudNick)||(s&&s.cloudNick)||'',serverUrl:(ws&&ws.serverUrl)||(s&&s.url)||API});
    }
    persistState();renderWorkspaceRail();renderBadge();renderChatStatusBanner();
    if(currentPage==='contacts')renderContactsPage();
    toast(`已同意「${(promoted&&promoted.name)||f.name}」升级为本地 P2P 好友，正在建立加密直连`,'ok');
  }catch(e){toast('建立本地关系失败：'+e.message,'err');}
}
function rejectDesktopLocalPromote(fp){
  const f=(friends||[]).find(x=>x&&x.fp===fp);if(!f)return;
  f.localInviteState=null;
  delete f.localInviteFrom;
  if(window.NET&&me&&me.fp){
    sendControlReliable(fp,{t:'local-promote-reject',fp:me.fp});
  }
  persistState();renderChatStatusBanner();
  if(currentPage==='contacts')renderContactsPage();
  toast('已婉拒升级本地 P2P（继续保持云端加密中继）');
}
function cancelDesktopLocalPromote(keyOrFp){
  const f=friend(keyOrFp)||(friends||[]).find(x=>x&&x.fp===keyOrFp);if(!f)return;
  if(f.localInviteState!=='pending_out')return;
  f.localInviteState=null;
  delete f.localInviteAt;
  outbox=outbox.filter(t=>!(t&&t.kind==='control'&&t.fp===f.fp&&t.payload&&t.payload.t==='local-promote-req'));
  if(window.NET&&me&&me.fp){
    sendControlReliable(f.fp,{t:'local-promote-cancel',fp:me.fp});
  }
  persistState();renderChatStatusBanner();
  if(currentPage==='contacts')renderContactsPage();
  toast('已撤回对「'+(f.cloudNick||f.name)+'」的本地 P2P 好友邀请');
}
function trustDesktopChangedPeerKey(fp){
  const st=ensureWsStore();
  let target=null;
  if(st&&st.workspaces){
    Object.values(st.workspaces).forEach(w=>{
      const hit=(w&&w.friends||[]).find(x=>x&&x.fp===fp&&x.pubAlert);
      if(hit){
        hit.pub=hit.pubAlert.newPub;hit.pinnedPub=hit.pubAlert.newKey;
        if(hit.pubAlert.newCode)hit.code=hit.pubAlert.newCode;
        delete hit.pubAlert;
        target=hit;
      }
    });
  }
  const cur=(friends||[]).find(x=>x&&x.fp===fp);
  if(cur&&cur.pubAlert){
    cur.pub=cur.pubAlert.newPub;cur.pinnedPub=cur.pubAlert.newKey;
    if(cur.pubAlert.newCode)cur.code=cur.pubAlert.newCode;
    delete cur.pubAlert;
    target=cur;
  }
  if(!target)return;
  if(window.NET){
    const ws=activeWorkspace();
    NET.registerPeer(fp,{code:target.code,pub:target.pub,name:target.name,allowP2P:!!(ws&&ws.kind==='local')});
  }
  syncDesktopWorkspacePeers();
  persistState();renderChatStatusBanner();renderSessions();
  if(currentPage==='contacts')renderContactsPage();
  toast('已确认并信任对方的新公钥指纹','ok');
}
function dismissDesktopChangedPeerKey(fp){
  const st=ensureWsStore();
  if(st&&st.workspaces){
    Object.values(st.workspaces).forEach(w=>{
      const hit=(w&&w.friends||[]).find(x=>x&&x.fp===fp&&x.pubAlert);
      if(hit)delete hit.pubAlert;
    });
  }
  const cur=(friends||[]).find(x=>x&&x.fp===fp);
  if(cur&&cur.pubAlert)delete cur.pubAlert;
  persistState();renderChatStatusBanner();
  if(currentPage==='contacts')renderContactsPage();
  toast('已拒绝未知公钥变更，继续锁定原指纹');
}
const desktopSeenMids=(typeof window!=='undefined'&&window.CFWOutbox&&typeof window.CFWOutbox.createSeenMidCache==='function')
  ?window.CFWOutbox.createSeenMidCache({maxPerPeer:512})
  :{has:()=>false,note:()=>true,checkAndNote:()=>true,clear:()=>{}};
function rcptStateOf(m){
  if(window.CFWOutbox&&typeof window.CFWOutbox.normalizeReceiptState==='function'){
    return window.CFWOutbox.normalizeReceiptState(m);
  }
  if(!m||m.who!=='me')return null;
  if(m.read||m.receipt==='read')return 'read';
  if(m.receipt==='delivered')return 'delivered';
  if(m.receipt==='sent')return 'sent';
  if(m.receipt==='failed'||m.receipt==='blocked')return 'failed';
  if(m.receipt==='sending')return 'sending';
  return 'delivered';
}
function rcpt(m){
  const st=rcptStateOf(m);
  if(st==='sending')return '<span class="receipt sending" title="发送中…"><svg class="ic"><use href="#i-clock"/></svg></span>';
  if(st==='failed')return '<span class="receipt failed" title="发送失败 · 点击左侧红叹号重发" onclick="event.stopPropagation();retryDesktopMessage(\''+esc(m.mid||'')+'\')"><svg class="ic"><use href="#i-alert"/></svg></span>';
  if(st==='read')return '<span class="receipt read" title="对方已读"><svg class="ic"><use href="#i-checks"/></svg></span>';
  if(st==='delivered')return '<span class="receipt delivered" title="已送达（对方已解密签收）"><svg class="ic"><use href="#i-checks"/></svg></span>';
  return '<span class="receipt sent" title="已发出，等待对方端到端确认"><svg class="ic"><use href="#i-check"/></svg></span>';
}
let __modalBackdropDown=null;
document.addEventListener('mousedown',e=>{
  __modalBackdropDown=(e.target&&e.target.classList&&e.target.classList.contains('modal'))?e.target:null;
});
document.addEventListener('click',e=>{
  if(__modalBackdropDown&&e.target===__modalBackdropDown&&e.target.classList.contains('modal')){
    const id=e.target.id;
    __modalBackdropDown=null;
    if(id==='m-prompt')resolveInAppPrompt(null);
    else if(id==='m-group-invite')dismissGroupInvite();
    else closeModal(id);
    return;
  }
  __modalBackdropDown=null;
  if(!e.target.closest('.pcard,#peerName,#peerHeadAv,#peerE2eBtn,.e2e,.mav,#contactContext'))hidePeerCard();
  if(!e.target.closest('.me-pop,.me-id'))closeMePop();
  if(!e.target.closest('#chromeAcctMenu,#chromeAcctBtn'))closeChromeAcctMenu();
  if(!e.target.closest('#contactMoreMenu,#contactMoreBtn'))closeContactMoreMenu();
  if(!e.target.closest('#contactContext,.sess,.contact-card'))hideContextMenu();
});
document.addEventListener('keydown',e=>{
  const mod=(e.ctrlKey||e.metaKey)&&!e.altKey;
  if(mod&&e.key.toLowerCase()==='k'){
    if(!me)return;
    e.preventDefault();
    if(currentPage!=='chat')showPage('chat');
    const sInp=$('sessionSearchInput');
    if(sInp){sInp.focus();sInp.select();}
    return;
  }
  if(mod&&e.key.toLowerCase()==='f'){
    if(me&&currentPage==='chat'&&current){
      e.preventDefault();
      toggleDesktopChatSearch(true);
    }
    return;
  }
  if(deskLightbox.open){
    if(e.key==='Escape'){e.preventDefault();closeImageLightbox();return;}
    if(e.key==='ArrowLeft'){e.preventDefault();stepImageLightbox(-1);return;}
    if(e.key==='ArrowRight'){e.preventDefault();stepImageLightbox(1);return;}
    if(e.key==='+'||e.key==='='){e.preventDefault();zoomImageLightbox(0.25);return;}
    if(e.key==='-'){e.preventDefault();zoomImageLightbox(-0.25);return;}
    if(e.key==='0'){e.preventDefault();resetImageLightboxZoom();return;}
    return;
  }
  if(e.key==='Escape'){
    const lb=document.getElementById('imgLightbox');
    if(lb&&lb.classList.contains('open')){e.preventDefault();closeImageLightbox();return;}
    const promptModal=$('m-prompt');
    if(promptModal&&!promptModal.classList.contains('hidden')){e.preventDefault();resolveInAppPrompt(null);return;}
    const openModals=Array.from(document.querySelectorAll('.modal:not(.hidden)'));
    if(openModals.length){
      e.preventDefault();
      let topId=null;
      for(let i=__desktopModalStack.length-1;i>=0;i--){
        const cand=$(__desktopModalStack[i]);
        if(cand&&!cand.classList.contains('hidden')){topId=__desktopModalStack[i];break;}
      }
      const topEl=topId?$(topId):openModals[openModals.length-1];
      if(topEl){
        if(topEl.id==='m-group-invite')dismissGroupInvite();
        else closeModal(topEl.id);
      }
      return;
    }
    const popChecks=[
      ()=>$('deskStickerPop')&&!$('deskStickerPop').classList.contains('hidden')&&(toggleDesktopStickerPicker(false),true),
      ()=>$('chromeAcctMenu')&&!$('chromeAcctMenu').classList.contains('hidden')&&(closeChromeAcctMenu(),true),
      ()=>$('contactMoreMenu')&&!$('contactMoreMenu').classList.contains('hidden')&&(closeContactMoreMenu(),true),
      ()=>$('contactContext')&&!$('contactContext').classList.contains('hidden')&&(hideContextMenu(),true),
      ()=>$('peerCard')&&!$('peerCard').classList.contains('hidden')&&(hidePeerCard(),true),
      ()=>$('mePop')&&!$('mePop').classList.contains('hidden')&&(closeMePop(),true),
      ()=>$('devPanel')&&$('devPanel').classList.contains('open')&&($('devPanel').classList.remove('open'),true)
    ];
    for(const fn of popChecks){if(fn()){e.preventDefault();return;}}
    const searchBar=$('chatSearchBar');
    if(searchBar&&!searchBar.classList.contains('hidden')){e.preventDefault();toggleDesktopChatSearch(false);return;}
    const replyStrip=$('replyStrip');
    if(replyStrip&&!replyStrip.classList.contains('hidden')){e.preventDefault();clearDesktopReply();return;}
    const sessInp=$('sessionSearchInput');
    if(sessInp&&(document.activeElement===sessInp||sessInp.value)){
      e.preventDefault();
      sessInp.value='';
      filterDesktopSessions('');
      sessInp.blur();
      return;
    }
  }
});
window.addEventListener('resize',hideContextMenu);

/* ================= 首启向导（纯本地优先 · 铁律 2） ================= */
function applyWizardI18n(){
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  document.querySelectorAll('.wiz-lang-btn').forEach(el=>el.classList.toggle('sel',el.dataset.lang===(isEn?'en':'zh-CN')));
  if($('wizFc1Title'))$('wizFc1Title').textContent=isEn?'Local-First':'本地优先';
  if($('wizFc1Body'))$('wizFc1Body').textContent=isEn?'Creates local identity only · zero cloud sign-up':'首启仅建本地身份 · 绝不上传云端';
  if($('wizFc2Title'))$('wizFc2Title').textContent=isEn?'End-to-End Encrypted':'端到端加密';
  if($('wizFc2Body'))$('wizFc2Body').textContent=isEn?'End-to-end encrypted · keys never leave this device':'端到端加密 · 密钥永不离本机';
  if($('wizLogoSub'))$('wizLogoSub').textContent=isEn?'LOCAL-FIRST · STRICT ISOLATION · E2E ENCRYPTED':'本 地 优 先 · 严 格 隔 离 · 端 到 端 加 密';
  if($('wzTitle'))$('wzTitle').textContent=isEn?'Create Local Account':'创建本机本地账户';
  if($('wzSub'))$('wzSub').innerHTML=isEn
    ?'This step <b>never contacts any cloud server</b>. Your local nickname and password stay strictly on this device; you can add isolated cloud servers anytime from the left rail.'
    :'此步骤<b>不会连接任何云端服务器</b>。本地昵称与密码只保存在本机；进入后可在左侧随时按需接入独立的云端服务器马甲。';
  if($('wzNick'))$('wzNick').placeholder=isEn?'Local nickname (2–16 characters, local-only)':'本地昵称（2–16 个字符，仅用于本机与已引入本地的好友）';
  if($('wzPassword'))$('wzPassword').placeholder=isEn?'Local password (at least 8 characters)':'本地密码（至少 8 位）';
  if($('wzPasswordConfirm'))$('wzPasswordConfirm').placeholder=isEn?'Confirm local password':'确认本地密码';
  const impSpan=document.querySelector('#wzImportBtn span');
  if(impSpan)impSpan.textContent=isEn?'Import Backup':'导入本地备份';
  if($('wz1Next'))$('wz1Next').textContent=isEn?'Create Local Account':'创建本地账户并进入';
  if($('wzNick')&&$('wzPassword')&&$('wzPasswordConfirm'))wz1Check();
}
function wz1Check(){
  const nick=$('wzNick').value.trim(),pw=$('wzPassword').value,pwc=$('wzPasswordConfirm').value,h=$('wzNickHint'),hp=$('wzPasswordHint');
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  if(nick.length<2||nick.length>16){h.textContent=isEn?'Local nickname must be 2–16 characters':'本地昵称需要 2–16 个字符';h.className='hint mut';}
  else{h.textContent=isEn?'Nickname looks good ✓ (stays on this device only, never uploaded)':'本地昵称格式可用 ✓（仅存本机，绝不会自动上传到任何云端服务器）';h.className='hint ok';}
  if(pw&&pw.length<8){hp.textContent=isEn?'Local password must be at least 8 characters':'本地密码至少需要 8 位';hp.className='hint err';}
  else if(pwc&&pw!==pwc){hp.textContent=isEn?'Passwords do not match':'两次输入的本地密码不一致';hp.className='hint err';}
  else{hp.textContent=isEn?'Used only to protect local keys and encrypted backups — never sent to any server':'本地密码仅用于本机身份保护与加密迁移包导出，绝不发往服务器';hp.className='hint mut';}
  $('wz1Next').disabled=!(nick.length>=2&&nick.length<=16&&pw.length>=8&&pw===pwc);
}
function openWizBackupImport(){
  if($('wizImportPwd'))$('wizImportPwd').value='';
  if($('wizImportFile'))$('wizImportFile').value='';
  openModal('m-wiz-import');
}
async function submitWizBackupImport(){
  const fileEl=$('wizImportFile'),pwdEl=$('wizImportPwd');
  const file=fileEl&&fileEl.files&&fileEl.files[0];
  const pwd=pwdEl?pwdEl.value:'';
  if(!file){toast('请先选择 .cfwbackup.json 迁移包文件','err');return;}
  if(pwd.length<8){toast('请输入至少 8 位的本地密码','err');return;}
  try{
    const text=await file.text();
    const res=await window.cfw.identity.importBackup(text,pwd);
    if(!res||!res.ok)throw new Error('导入失败');
    const localNick=res.localNick||'本地账户';
    window.__myPub=res.identity.pub;
    me={nick:localNick,localNick,fp:res.identity.fp,pub:res.identity.pub,deviceId:res.identity.deviceId||null,deviceLabel:res.identity.deviceLabel||'我的电脑',code:null,credentialCode:null,vc:'',cur:-1,bootstrapped:false,servers:[],space:{avatar:'whale',sign:'',avatarImg:null,posts:[]}};
    if(Array.isArray(res.servers)){
      res.servers.forEach(sv=>{if(sv&&sv.url)me.servers.push({name:sv.name||'导入服务器',url:sv.url,code:sv.code||null,credentialCode:sv.credentialCode||null,cloudNick:sv.cloudNick||'',bootstrapped:false});});
    }
    friends=[];sessions={};
    if(Array.isArray(res.friends)){
      res.friends.forEach(fr=>{
        if(!fr||!fr.fp||friends.some(x=>x.fp===fr.fp))return;
        const fObj={name:fr.name||'好友',localNick:fr.name||'好友',fp:fr.fp,code:fr.code||null,pub:fr.pub||null,localExchanged:true,online:false,mode:'direct',avatar:'whale',space:{avatar:'whale',sign:fr.sign||'（对方未设置）',posts:[]},real:true};
        fObj.sid=friendId(fObj);friends.push(fObj);
        sessions[fObj.sid]={msgs:[],unread:0,pinned:false,lastT:Date.now()};
      });
    }
    wsStore=null;
    if(window.cfw&&window.cfw.identity)await window.cfw.identity.set({nick:localNick});
    closeModal('m-wiz-import');
    ensureWsStore();
    saveNow();
    enterApp();
    toast('已离线还原本地身份（指纹 '+me.fp+'）','ok');
  }catch(err){toast('导入失败：'+err.message,'err');}
}
async function wzFinish(){
  const nick=$('wzNick').value.trim(),password=$('wzPassword').value;
  if(nick.length<2||nick.length>16){toast('请输入 2–16 个字符的本地昵称','err');return;}
  if(password.length<8||password!==$('wzPasswordConfirm').value){toast('请先设置至少 8 位的本地密码且两次输入一致','err');return;}
  let realFp=null,realPub=null,realDevice=null;
  try{ const info=await window.cfw.identity.get(); realFp=info.fp; realPub=info.pub; realDevice=info; }catch(e){}
  window.__myPub=realPub;
  // 铁律 2：首启仅创建纯本地账户，不连接也不注册任何云端服务器
  me={nick,localNick:nick,fp:realFp||genFp(),pub:realPub,deviceId:realDevice&&realDevice.deviceId||null,deviceLabel:realDevice&&realDevice.deviceLabel||'我的电脑',code:null,credentialCode:null,vc:'',cur:-1,bootstrapped:false,servers:[],space:{avatar:'whale',sign:'',avatarImg:null,posts:[]}};
  friends=[];sessions={};wsStore=null;
  if(window.cfw&&window.cfw.identity)await window.cfw.identity.set({nick}).catch(()=>{});
  storeDesktopPasswordVerifier(password).catch(()=>{}); // 供快速锁屏验证（仅存本机）
  ensureWsStore();
  saveNow();
  enterApp();
}
function enterApp(){
  $('wizard').classList.add('hidden');
  $('screen-app').classList.remove('hidden');
  document.body.classList.add('app-ready');
  showPage('chat');
  const st=ensureWsStore();
  const activeWs=st?CFWWorkspaces.getActive(st):null;
  if(activeWs&&activeWs.kind==='cloud')setActiveServer({url:activeWs.serverUrl});
  renderWorkspaceRail();
  renderIdentity();renderServers();
  if(!window.__restored && window.__DEV_AUTOFILL__)seed();
  if(typeof normalizeAllDesktopGroups==='function')normalizeAllDesktopGroups();
  if(typeof sweepExpiredBurnMessages==='function'){sweepExpiredBurnMessages();ensureBurnTicker();}
  if(typeof setDesktopLang==='function'&&window.CFWi18n)setDesktopLang(CFWi18n.getLang(),{silent:true});
  if(typeof scheduleFirstRunOnboarding==='function')scheduleFirstRunOnboarding();
  // 铁律 5：不论当前处于本地账户还是云端账户，始终挂载 NET.hooks 与 CFWCall
  wireDesktopNetHooks();
  if(activeWs&&activeWs.kind==='cloud'&&me.code&&window.NET){
    syncDesktopWorkspacePeers();
    refreshPresence();
    NET.setApi(normalizeApi(activeWs.serverUrl));
    NET.setMe({code:me.code,fp:me.fp,nick:activeWs.cloudNick||'',pub:me.pub,deviceId:me.deviceId});
    NET.init({code:me.code,fp:me.fp,deviceId:me.deviceId});
    if(typeof attachDesktopGroupWsListeners==='function')attachDesktopGroupWsListeners();
    if(typeof refreshActiveWorkspaceManifest==='function')refreshActiveWorkspaceManifest(activeWs.serverUrl,{force:false}).catch(()=>{});
    setTimeout(flushAllOutbox,500);
    setTimeout(()=>refreshPeerPresenceNow().catch(()=>{}),800);
    syncOwnDeviceSessions().catch(()=>{});
  }else if(window.NET){
    ensureDesktopLocalOriginSignaling().then(()=>{
      setTimeout(flushAllOutbox,500);
      setTimeout(()=>refreshPeerPresenceNow().catch(()=>{}),800);
    }).catch(()=>{});
  }else{
    syncDesktopWorkspacePeers();
  }
  toast(activeWs&&activeWs.kind==='cloud'&&me.code?`已接入云端服务器「${activeWs.serverName}」`:'已进入本地账户（零云端串联 · 点左侧「＋」可按需接入独立云端马甲）', 'ok');
  // Sprint 6：深链桥接 / 内容保护恢复 / 未读角标 / 快速锁屏快捷键
  if (window.cfw && window.cfw.desktop) {
    if (typeof window.cfw.desktop.onDeepLink === 'function') window.cfw.desktop.onDeepLink(dispatchDesktopDeepLink);
    if (typeof window.cfw.desktop.setContentProtection === 'function') {
      let prot = false;
      try { prot = localStorage.getItem('cfw-content-protection') === '1'; } catch (_) {}
      applyDesktopContentProtectionUI(prot);
      window.cfw.desktop.setContentProtection(prot);
    }
    applyDesktopReadReceiptsUI(getDesktopSendReadReceiptsPref());
    if (typeof window.cfw.desktop.setUnreadBadge === 'function') window.cfw.desktop.setUnreadBadge(aggregateDesktopUnread());
    if (typeof window.cfw.desktop.onLockScreen === 'function') window.cfw.desktop.onLockScreen(() => lockDesktopNow());
    if (typeof window.cfw.desktop.getSystemPrefs === 'function') syncDesktopSystemPrefsUI();
    if (typeof window.cfw.desktop.consumePendingDeepLink === 'function') {
      window.cfw.desktop.consumePendingDeepLink().then(u => dispatchDesktopDeepLink(u)).catch(() => {});
    }
  }
  if (pendingRendererDeepLink) { const u = pendingRendererDeepLink; pendingRendererDeepLink = null; setTimeout(() => dispatchDesktopDeepLink(u), 350); }
  renderDesktopBlocklist();
  pushDesktopUnreadBadge();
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
  if(!me)return;
  if($('meAv2'))setAvatar($('meAv2'),me.space);
  if($('meAv3'))setAvatar($('meAv3'),me.space);
  const ws=activeWorkspace();
  const displayNick=currentDisplayNick();
  if($('meName2'))$('meName2').textContent=displayNick;
  if($('meName3'))$('meName3').textContent=displayNick;
  const s=ws&&ws.kind==='cloud'?curSrv():null;
  const sub=ws&&ws.kind==='local'?'本地账户 · 仅 P2P 直连':(s?(s.name+' · '+(s.bootstrapped?'已公开':'私密')):'未连接云端');
  if($('meSub2')){$('meSub2').textContent=sub;$('meSub2').className='me-sub'+(ws&&ws.kind==='cloud'&&!s?' off':'');}
  if($('meSub3')){$('meSub3').textContent=sub;$('meSub3').className='me-sub'+(ws&&ws.kind==='cloud'&&!s?' off':'');}
  const myCode=$('myCode');
  if(myCode){myCode.textContent=me.code?displayRouteId(me.code):'未获取';myCode.onclick=()=>copyText(displayRouteId(me.code||''))}
  const myFp=$('myFp');
  if(myFp){myFp.textContent=(me.fp||'').slice(0,11)+'…';myFp.onclick=()=>copyText(me.fp)}
  const setFp=$('setFp');
  if(setFp)setFp.value=me.fp||'—';
  const setCode=$('setCode');
  if(setCode)setCode.value=ws&&ws.kind==='local'?'（本地账户无需云端路由号）':(me.code?displayRouteId(me.code):'（未连接服务器）');
  const setCred=$('setCredCode');
  if(setCred)setCred.value=ws&&ws.kind==='local'?'（切至云端工作区后查看该服 12 位节点指纹凭证）':(me.credentialCode||'（待签发）');
  const bootBtn=$('bootBtn');
  if(bootBtn){bootBtn.innerHTML='<svg class="ic"><use href="#i-radio"/></svg>'+(s&&s.bootstrapped?'已公开':'公开名片');bootBtn.title=(s&&s.bootstrapped)?'管理公开名片或设为私密':'把云端昵称+验证码发布到当前服务器'}
  renderWorkspaceRail();
  renderFavCount();
  if(typeof renderCloudWorkspaceSettings==='function')renderCloudWorkspaceSettings();
  const menu=$('chromeAcctMenu');
  if(menu&&!menu.classList.contains('hidden'))renderChromeAcctMenu();
}
function filterDesktopSessions(q){
  desktopSessionSearch=String(q||'').trim().toLowerCase();
  renderSessions();
}
function isDemoFriend(f){
  if(!f)return false;
  if(f.demo)return true;
  if(!f.real&&!f.selfDevice&&(f.name==='泡泡鲸测试群'||f.name==='青野'||f.name==='Kite'))return true;
  return false;
}
function hasDemoSessions(){
  return (friends||[]).some(f=>isDemoFriend(f));
}
function clearDemoSessions(){
  const demoIds=new Set((friends||[]).filter(f=>isDemoFriend(f)).map(f=>friendId(f)));
  const demoNames=new Set((friends||[]).filter(f=>isDemoFriend(f)).map(f=>f.name));
  if(!demoIds.size){toast(window.CFWi18n&&CFWi18n.getLang()==='en'?'No demo chats to clear':'当前没有示例会话');return;}
  friends=(friends||[]).filter(f=>!isDemoFriend(f));
  Object.keys(sessions||{}).forEach(k=>{
    if(demoIds.has(k)||demoNames.has(k))delete sessions[k];
  });
  if(current&&(demoIds.has(current)||demoNames.has(current))){
    current=null;
    if($('chatBox'))$('chatBox').classList.add('hidden');
    if($('chatEmpty'))$('chatEmpty').classList.remove('hidden');
  }
  renderSessions();
  renderContactsSidebar();
  if(currentPage==='contacts')renderContactsPage();
  renderWorkspaceRail();
  renderChatEmptyActions();
  persistState();
  toast(window.CFWi18n&&CFWi18n.getLang()==='en'?'Demo chats cleared':'已清空示例会话','ok');
}
function openEmptyAddFriends(){
  if(activeWorkspace()?.kind==='cloud')openAddContact();
  else openQrImportModal();
}
function renderChatEmptyActions(){
  const box=$('chatEmptyActions');if(!box)return;
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  const isCloud=activeWorkspace()?.kind==='cloud';
  const hasDemo=hasDemoSessions();
  const clearHtml=hasDemo
    ?`<div class="empty-quick-clear-wrap"><button type="button" class="btn-mini" onclick="clearDemoSessions()"><svg class="ic"><use href="#i-trash"/></svg>${esc(isEn?'Clear Demo Chats':'清理示例对话')}</button></div>`
    :'';
  box.innerHTML=`
    <button type="button" class="empty-quick-card" onclick="openCloudJoinModal()">
      <span class="empty-quick-ic"><svg class="ic"><use href="#i-radio"/></svg></span>
      <b>${esc(isEn?'Join Cloud Server':'接入云服务器')}</b>
      <small>${esc(isEn?'Connect via cfw://join link or URL':'粘贴邀请链接或地址接入节点')}</small>
    </button>
    <button type="button" class="empty-quick-card" onclick="openQrShareModal('friend')">
      <span class="empty-quick-ic"><svg class="ic"><use href="#i-qr"/></svg></span>
      <b>${esc(isEn?'My Invite Card':'复制我的邀请名片')}</b>
      <small>${esc(isEn?'Share QR code or cfw:// link':'生成名片二维码与邀请链接')}</small>
    </button>
    <button type="button" class="empty-quick-card" onclick="openEmptyAddFriends()">
      <span class="empty-quick-ic"><svg class="ic"><use href="#i-contacts"/></svg></span>
      <b>${esc(isEn?'Add Friends':'添加好友')}</b>
      <small>${esc(isCloud?(isEn?'Search nickname or scan QR':'搜索昵称或扫码添加'):(isEn?'Scan QR or paste invite link':'扫码或粘贴好友邀请链接'))}</small>
    </button>
    ${clearHtml}`;
}
function renderSessions(){ pushDesktopUnreadBadge();
  const box=$('sessionList');
  const sessionCount=$('chatSessionCount');
  const allKeys=Object.keys(sessions);
  if(sessionCount)sessionCount.textContent=allKeys.length?String(allKeys.length):'';
  if(!box)return;
  box.querySelectorAll('.sess,.side-empty').forEach(e=>e.remove());
  const q=desktopSessionSearch;
  const MS=window.CFWMultiSync;
  const sortTs=s=>MS&&typeof MS.effectiveSessionSortTs==='function'
    ?MS.effectiveSessionSortTs(s)
    :Math.max(Number(s&&s.lastT||0),(s&&s.draft&&String(s.draft).trim())?Number(s.draftAt||0):0);
  const sorted=allKeys.sort((a,b)=>((sessions[b].pinned?1:0)-(sessions[a].pinned?1:0))||(sortTs(sessions[b])-sortTs(sessions[a]))).filter(n=>{
    if(!q)return true;
    const f=friend(n),label=(f?f.name:n).toLowerCase();
    if(label.includes(q))return true;
    const last=(sessions[n].msgs||[]).slice(-1)[0];
    return !!(last&&String(last.text||'').toLowerCase().includes(q));
  });
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  if(!sorted.length){
    const empty=document.createElement('div');
    empty.className='side-empty';
    empty.textContent=q?(isEn?'No matching chats':'未找到匹配的会话'):tDesk('contacts.empty','还没有会话。在通讯录添加好友后即可开始加密聊天。');
    box.appendChild(empty);
  }
  sorted.forEach(n=>{
    const s=sessions[n],f=friend(n),label=f?f.name:n;
    const isDemo=isDemoFriend(f);
    const demoBadge=isDemo?`<span class="sess-demo-tag">${isEn?'Demo':'示例'}</span>`:'';
    const lastMsg=s.msgs&&s.msgs.length?s.msgs[s.msgs.length-1]:null;
    const hasUnreadMention=Boolean(s&&Array.isArray(s.msgs)&&s.msgs.some(m=>m&&!m.recall&&!m.burned&&m.mentionMe&&(m.mentionUnread||!m.read)));
    const mentionTag=hasUnreadMention?`<span class="sess-mention">${esc(tDesk('group.mentionBadge','[有人@我]'))}</span>`:'';
    const draftMeta=(MS&&typeof MS.getSessionDraftPreview==='function')
      ?MS.getSessionDraftPreview(s)
      :{hasDraft:!!(s&&s.draft&&String(s.draft).trim()),singleLine:s&&s.draft?String(s.draft).trim().replace(/\s+/g,' '):''};
    const draftStr=(current!==n&&draftMeta.hasDraft)?draftMeta.singleLine:'';
    const prevTxt=draftStr
      ?('<span class="sess-draft">'+(isEn?'[Draft] ':'[草稿] ')+'</span>'+mentionTag+esc(draftStr))
      :(mentionTag+(lastMsg?(lastMsg.who==='me'?(isEn?'Me: ':'我：'):'')+esc(lastMsg.burned?('🔥 '+tDesk('burn.burned','此消息已阅后即焚')):(lastMsg.recall?tDesk('chat.recalled','此消息已撤回'):(lastMsg.text||(lastMsg.stickerId||lastMsg.sticker?(isEn?'[Sticker]':'[表情包]'):lastMsg.img?(isEn?'[Image]':'[图片]'):lastMsg.audio?(isEn?'[Voice]':'[语音]'):lastMsg.file?(isEn?'[File]':'[文件]'):'')))): tDesk('chat.empty','（暂无消息）')));
    const isMuted=isDesktopFriendMuted(f);
    const muteTip=isMuted?(f&&f.group&&getDesktopSessionMuteMode(f)==='none'?tDesk('group.notifyNone','彻底静音'):tDesk('group.notifyMentionsOnly','免打扰（仅@我）')):'已免打扰';
    const d=document.createElement('div');
    d.className='sess'+(s.pinned?' pinned':'')+(current===n?' active':'');
    d.dataset.sid=n;
    d.innerHTML=`<div class="av-wrap"><div class="avatar">${avatarHTML(f||{},label)}</div>${f&&f.online?'<span class="av-online" title="在线"></span>':''}</div>
      <div class="meta">
        <div class="n"><b>${esc(label)}${demoBadge}${isMuted?'<svg class="ic sess-mute" title="'+esc(muteTip)+'"><use href="#i-bell-off"/></svg>':''}</b><span>${lastMsg&&lastMsg.t?esc(lastMsg.t):''}</span></div>
        <div class="prev-row">
          <div class="prev">${prevTxt}</div>
          <span class="prev-icons">
            ${s.pinned?'<svg class="ic pin-ic" title="已置顶"><use href="#i-pin"/></svg>':''}
            ${s.unread?'<span class="unread'+(isMuted?' muted':'')+'">'+(s.unread>99?'99+':s.unread)+'</span>':''}
          </span>
        </div>
      </div>`;
    d.onclick=()=>openSession(n);
    d.oncontextmenu=e=>{e.preventDefault();openContextMenu(e,n)};
    box.appendChild(d);
  });
  renderChatEmptyActions();
  persistState(); // B12：任何会话/好友变化都会触发防抖存档
}

function setContactsFilter(filter){contactsFilter=filter||'all';renderContactsSidebar();renderContactsPage()}
function getDesktopSessionMuteMode(f){
  if(!f)return 'all';
  const GP=window.CFWGroupProtocol;
  if(f.group){
    if(GP&&typeof GP.normalizeGroupMuteMode==='function')return GP.normalizeGroupMuteMode(f);
    if(f.muteMode==='all'||f.muteMode==='mentions_only'||f.muteMode==='none')return f.muteMode;
    return f.muted?'mentions_only':'all';
  }
  return f.muted?'none':'all';
}
function isDesktopFriendMuted(f){
  return getDesktopSessionMuteMode(f)!=='all';
}
function desktopMuteModeToast(f,mode){
  const name=f&&f.name?f.name:'群聊';
  if(mode==='mentions_only')return '已对「'+name+'」开启免打扰（仅 @我 / @所有人 时强提醒）';
  if(mode==='none')return '已对「'+name+'」设置彻底静音（屏蔽全部提醒）';
  return '已恢复「'+name+'」接收全部消息提醒';
}
function setDesktopFriendMuteMode(key,mode){
  const f=friend(key);if(!f)return;
  const GP=window.CFWGroupProtocol;
  if(f.group){
    const nextMode=(GP&&typeof GP.normalizeGroupMuteMode==='function')
      ?GP.normalizeGroupMuteMode(mode,false)
      :((mode==='all'||mode==='mentions_only'||mode==='none')?mode:'all');
    f.muteMode=nextMode;
    f.muted=nextMode!=='all';
  }else{
    const nextMuted=mode==='none'||mode===true;
    f.muted=nextMuted;
    delete f.muteMode;
  }
  persistState();renderSessions();renderContactsSidebar();renderContactsPage();
  if($('m-chat-settings')&&!$('m-chat-settings').classList.contains('hidden'))renderChatSettingsModal();
  if($('m-group-manage')&&!$('m-group-manage').classList.contains('hidden'))renderGroupManageModal();
  toast(desktopMuteModeToast(f,getDesktopSessionMuteMode(f)),'ok');
}
function setDesktopChatMuteMode(mode){
  if(!current)return;
  setDesktopFriendMuteMode(current,mode);
}
function setDesktopGroupMuteModeFromModal(mode){
  const g=getCurrentGroup();
  if(!g)return;
  setDesktopFriendMuteMode(friendId(g),mode);
}
let _deskLastChimeAt=0;
let _deskAudioCtx=null;
function playDesktopMsgChime(){
  const now=Date.now();
  if(now-_deskLastChimeAt<1100)return;
  _deskLastChimeAt=now;
  try{
    const Ctx=typeof window!=='undefined'&&(window.AudioContext||window.webkitAudioContext);
    if(!Ctx)return;
    if(!_deskAudioCtx)_deskAudioCtx=new Ctx();
    if(_deskAudioCtx.state==='suspended'&&typeof _deskAudioCtx.resume==='function'){_deskAudioCtx.resume().catch(()=>{});}
    const t=_deskAudioCtx.currentTime;
    const playNote=(freq,start,dur,peak)=>{
      const osc=_deskAudioCtx.createOscillator(),gain=_deskAudioCtx.createGain();
      osc.type='sine';osc.frequency.setValueAtTime(freq,start);
      gain.gain.setValueAtTime(0.0001,start);
      gain.gain.exponentialRampToValueAtTime(peak,start+0.014);
      gain.gain.exponentialRampToValueAtTime(0.0001,start+dur);
      osc.connect(gain);gain.connect(_deskAudioCtx.destination);
      osc.start(start);osc.stop(start+dur+0.02);
    };
    playNote(660,t,0.11,0.06);
    playNote(880,t+0.085,0.15,0.07);
  }catch(_){}
}
function triggerDesktopIncomingAlert({chatId,friend:fArg=null,title='',preview='',mentionMe=false,mentionAll=false,isGroup=false,isLedgerSync=false}={}){
  const f=fArg||(chatId?friend(chatId):null);
  const GP=window.CFWGroupProtocol;
  let policy;
  if((f&&f.group)||isGroup){
    if(GP&&typeof GP.resolveGroupNotificationPolicy==='function'){
      policy=GP.resolveGroupNotificationPolicy(f||{muteMode:'all'},{isMe:false,isLedgerSync:!!isLedgerSync,mentionMe:!!mentionMe,mentionAll:!!mentionAll});
    }else{
      const mode=getDesktopSessionMuteMode(f);
      const hasM=Boolean(mentionMe||mentionAll);
      const ok=!isLedgerSync&&(mode==='all'||(mode==='mentions_only'&&hasM));
      policy={muteMode:mode,shouldNotify:ok,shouldRing:ok,shouldFlash:ok,penetrated:mode==='mentions_only'&&hasM};
    }
  }else{
    const muted=Boolean(f&&f.muted);
    policy={muteMode:muted?'none':'all',shouldNotify:!muted,shouldRing:!muted,shouldFlash:!muted,penetrated:false};
  }
  if(!policy||!policy.shouldNotify)return policy;
  const unfocused=typeof document!=='undefined'&&(document.hidden||(typeof document.hasFocus==='function'&&!document.hasFocus()));
  const viewingSame=!unfocused&&Boolean(chatId&&current===chatId);
  if(policy.shouldRing)playDesktopMsgChime();
  if(unfocused&&policy.shouldFlash&&window.cfw&&window.cfw.desktop&&typeof window.cfw.desktop.flashFrame==='function'){
    try{window.cfw.desktop.flashFrame(true);}catch(_){}
  }
  if((unfocused||!viewingSame)&&typeof Notification==='function'&&Notification.permission==='granted'){
    try{
      const rawTitle=String(title||(f&&f.name)||'Chat for World').slice(0,48);
      const rawBody=String(preview||'收到一条新加密消息').replace(/\s+/g,' ').trim().slice(0,120)||'收到一条新加密消息';
      const body=policy.penetrated&&!rawBody.includes('@')?('[有人@我] '+rawBody):rawBody;
      const notifTitle=policy.penetrated?(rawTitle+' · [有人@我]'):rawTitle;
      const n=new Notification(notifTitle,{body,silent:false});
      n.onclick=()=>{
        try{if(typeof window!=='undefined'&&typeof window.focus==='function')window.focus();}catch(_){}
        try{if(chatId&&typeof openSession==='function')openSession(chatId);}catch(_){}
      };
    }catch(_){}
  }
  return policy;
}
function fMutedToggle(key){
  const f=friend(key);if(!f)return;
  if(f.group){
    const curMode=getDesktopSessionMuteMode(f);
    setDesktopFriendMuteMode(key,curMode==='all'?'mentions_only':'all');
    return;
  }
  setDesktopFriendMuteMode(key,f.muted?'all':'none');
}
function contactListForFilter(){
  const people=friends.filter(f=>!f.group),groups=friends.filter(f=>f.group);
  return contactsFilter==='groups'?groups:contactsFilter==='people'?people:friends;
}
const DESK_BOOT_WHALE_SVG='<svg class="desk-boot-whale-svg" viewBox="0 0 36 36" fill="none" aria-hidden="true">'
  +'<g class="desk-whale-swim">'
  +'<g class="desk-whale-spout">'
  +'<path d="M14.6 11.4c-.2-2.8-2-4.6-4-4" stroke="#bae6fd" stroke-width="1.5" stroke-linecap="round"/>'
  +'<path d="M14.6 11.4c.2-3 2.2-4.8 4.2-4.1" stroke="#bae6fd" stroke-width="1.5" stroke-linecap="round"/>'
  +'<circle cx="9.4" cy="5.8" r="1.05" fill="#e0f2fe"/>'
  +'<circle cx="19.9" cy="5.6" r="0.95" fill="#e0f2fe"/>'
  +'</g>'
  +'<g class="desk-whale-tail">'
  +'<path d="M22.6 19.8c2.8-.4 4.6-2.2 5.8-5.4 1.4-.4 2.8.4 3 2 .1 1.4-1.2 2.8-2.8 3.4 1.7.6 3 1.8 2.6 3.4-.6 1-2.2 1-3.6-.2-1.4-1.2-3-1-5-.8Z" fill="currentColor"/>'
  +'</g>'
  +'<g class="desk-whale-body">'
  +'<path d="M5.5 21.2c0-6 5.1-9.4 11.3-9 4.8.3 7.6 3.4 8.2 7.4l-.4 3c-2.4 3-6.4 4.4-11 4.4-5.2 0-8.1-2.3-8.1-5.8Z" fill="currentColor"/>'
  +'<path d="M8.2 24c2.8 1.6 7.2 1.9 11.4.8" stroke="rgba(224,242,254,0.52)" stroke-width="1.35" stroke-linecap="round"/>'
  +'<path d="M6.4 22.4c1.6 1 3.8 1 5.4.2" stroke="rgba(15,23,42,0.42)" stroke-width="1.15" stroke-linecap="round"/>'
  +'<path d="M15.2 22.8c.8 2.2 3 2.8 4.2 1.5-1-.9-2.5-1.7-4.2-1.5Z" fill="rgba(15,23,42,0.22)"/>'
  +'</g>'
  +'<g class="desk-whale-eye">'
  +'<circle cx="11.2" cy="18.8" r="1.65" fill="#0f172a"/>'
  +'<circle cx="11.75" cy="18.25" r="0.58" fill="#ffffff"/>'
  +'</g>'
  +'</g>'
  +'</svg>';
function updateContactsHeaderAction(){
  const btn=$('contactsHeaderAction');if(!btn)return;
  const ws=activeWorkspace(),s=curSrv();
  const isCloud=ws?.kind==='cloud';
  const isBoot=!!(isCloud&&(s?.bootstrapped||ws?.bootstrapped||me?.bootstrapped));
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  btn.classList.toggle('is-bootstrapped',isBoot);
  if(isCloud&&isBoot){
    btn.innerHTML='<span class="desk-water-ripple r1" aria-hidden="true"></span><span class="desk-water-ripple r2" aria-hidden="true"></span><span class="desk-water-ripple r3" aria-hidden="true"></span>'+DESK_BOOT_WHALE_SVG+'<span>'+esc(isEn?'Public':'已公开')+'</span>';
    btn.title=tDesk('term.publicSearch','已开启公开可被搜索 · 点击管理或设为私密');
  }else if(isCloud){
    btn.innerHTML='<svg class="ic"><use href="#i-contacts"/></svg>'+esc(tDesk('contacts.add','添加'));
    btn.title=isEn?'Add friends via public card, search, or QR code':'通过公开名片、搜索或二维码添加当前云端服务器好友';
  }else{
    btn.innerHTML='<svg class="ic"><use href="#i-plus"/></svg>'+esc(tDesk('cloud.join','接入云端找好友'));
    btn.title=isEn?'Join a server to find friends, then add trusted friends directly':'先接入一个云端服务器找好友，再将信任好友加入本地直连';
  }
}
function onContactsHeaderAction(){
  if(activeWorkspace()?.kind==='cloud')openAddContact();
  else openCloudJoinModal();
}
function closeContactMoreMenu(){
  const m=$('contactMoreMenu');
  if(m)m.classList.add('hidden');
}
function toggleContactMoreMenu(ev){
  if(ev&&ev.stopPropagation)ev.stopPropagation();
  const m=$('contactMoreMenu');if(!m)return;
  const willOpen=m.classList.contains('hidden');
  closeChromeAcctMenu();hideContextMenu();hidePeerCard();
  m.classList.toggle('hidden',!willOpen);
}
function renderContactsSidebar(){
  const side=$('side-contacts');if(!side||!me)return;
  updateContactsHeaderAction();
  const isCloud=activeWorkspace()?.kind==='cloud';
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  const people=friends.filter(f=>!f.group),groups=friends.filter(f=>f.group),list=contactListForFilter();
  if(!contactsTarget||!friends.find(f=>friendId(f)===contactsTarget))contactsTarget=list[0]?friendId(list[0]):null;
  const emptySideCopy=isCloud
    ?tDesk('contacts.empty','还没有联系人。点击右上角「添加」开始。')
    :(isEn?'Local mode does not connect to a server directory. Join a server first, then promote trusted friends to direct P2P.':'本地账户不连云端注册表。先接入云端加好友，再在详情页「加入本地账户」。');
  const onlineTxt=tDesk('common.online','在线');
  const offlineTxt=tDesk('common.offline','离线');
  const grpWord=tDesk('contacts.groups','群聊');
  side.innerHTML=`<div class="side-view-head"><div><div class="side-view-kicker">${esc(tDesk('nav.contacts','通讯录'))}</div><div class="side-view-title">${esc(isEn?'Directory':'联系人管理')}</div></div><span class="side-view-count">${friends.length}${isEn?'':' 位'}</span></div>
    <div class="side-view-list">
      <div class="side-section-title">${esc(isEn?'Filters':'联系人目录')}</div>
      <button class="side-nav ${contactsFilter==='all'?'sel':''}" type="button" data-contact-filter="all"><svg class="ic"><use href="#i-contacts"/></svg>${esc(tDesk('contacts.all','全部联系人'))}<span class="cnt">${friends.length}</span></button>
      <button class="side-nav ${contactsFilter==='people'?'sel':''}" type="button" data-contact-filter="people"><svg class="ic"><use href="#i-user"/></svg>${esc(tDesk('contacts.friends','好友'))}<span class="cnt">${people.length}</span></button>
      <button class="side-nav ${contactsFilter==='groups'?'sel':''}" type="button" data-contact-filter="groups"><svg class="ic"><use href="#i-radio"/></svg>${esc(grpWord)}<span class="cnt">${groups.length}</span></button>
      <div class="side-section-title" style="margin-top:8px">${esc(contactsFilter==='groups'?grpWord:contactsFilter==='people'?tDesk('contacts.friends','好友列表'):(isEn?'Contacts':'最近联系人'))}</div>
      ${list.map(f=>{const key=friendId(f),sub=f.group?(grpWord+' · '+(f.members.length+1)+(isEn?'':' 人')):(f.online?onlineTxt:offlineTxt);return `<div class="side-contact ${contactsTarget===key?'sel':''}" data-contact-key="${esc(key)}"><div class="avatar">${avatarHTML(f)}</div><div class="meta"><div class="name">${esc(f.name)}</div><div class="sub">${esc(sub)}</div></div><span class="dot ${f.online?'on':''}"></span></div>`}).join('')||'<div class="side-empty">'+esc(emptySideCopy)+'</div>'}
    </div>`;
  side.querySelectorAll('[data-contact-filter]').forEach(el=>el.addEventListener('click',()=>setContactsFilter(el.dataset.contactFilter)));
  side.querySelectorAll('[data-contact-key]').forEach(el=>{
    const key=el.dataset.contactKey;
    el.addEventListener('click',()=>{contactsTarget=key;renderContactsSidebar();renderContactsPage()});
    el.addEventListener('contextmenu',e=>{e.preventDefault();openContextMenu(e,key)});
  });
}
async function refreshDesktopContactRoute(key){
  closeContactMoreMenu();
  const f=friend(key);if(!f)return;
  const ws=activeWorkspace();
  const isLocal=!ws||ws.kind==='local';
  // 铁律 4：云端普通联系人严禁发起 WebRTC P2P 打洞，仅刷新在线状态
  if(!isLocal&&!f.selfDevice){
    try{
      const qNick=f.cloudNick||f.name;
      const d=await api('/search?nick='+encodeURIComponent(qNick));
      const m=(d.matches||[]).find(x=>x.fp===f.fp);
      if(m){
        f.online=!!m.online;
        f.lastSeen=f.online?'现在在线':(m.lastSeen?('最近在线 '+new Date(m.lastSeen).toLocaleString()):'离线');
      }
      if(typeof refreshPresence==='function')refreshPresence().catch(()=>{});
      renderBadge();renderSessions();renderContactsSidebar();renderContactsPage();persistState();
      toast('已刷新在线状态：'+f.name+(f.online?'（在线）':'（离线）'),'ok');
    }catch(err){
      toast('刷新在线状态失败：'+formatDesktopNetError(err,API),'err');
    }
    return;
  }
  if(f.real&&f.fp&&window.NET&&NET.connectPeer){
    NET.connectPeer(f.fp);
  }
  toast('已触发 P2P 重连：'+f.name,'ok');
}
function removeDesktopContact(key){
  closeContactMoreMenu();
  const f=friend(key);if(!f)return;
  const confirmMsg=f.group
    ?'确认退出并移除群聊「'+f.name+'」？将通知其他群成员，本地会话记录也会一并移除。'
    :'确认从通讯录移除「'+f.name+'」？本地会话记录也会一并移除。';
  if(!window.confirm(confirmMsg))return;
  const idx=friends.findIndex(x=>friendId(x)===key);if(idx<0)return;
  const sk=sessionKey(key);
  const ws=activeWorkspace();
  const curWsId=(ws&&ws.id)||'local';
  const isLocal=!ws||ws.kind==='local';
  const st=ensureWsStore();
  // 先清理待发队列中该联系人/群的普通消息与附件（避免删除后继续投递）
  if(f.group){
    const myGroupNick=currentDisplayNick();
    const targetFps=new Set();
    (f.memberFps||[]).forEach(tfp=>{if(tfp&&tfp!==me.fp)targetFps.add(tfp);});
    if(f.ownerFp&&f.ownerFp!==me.fp)targetFps.add(f.ownerFp);
    (f.members||[]).forEach(mn=>{
      const mf=friend(mn)||friends.find(x=>x&&!x.group&&(x.cloudNick===mn||x.localNick===mn||x.name===mn));
      if(mf&&mf.real&&mf.fp&&mf.fp!==me.fp)targetFps.add(mf.fp);
    });
    outbox.forEach(t=>{
      if(t&&t.kind==='group-message'&&(t.sessionId===key||t.sessionId===sk||t.gid===f.name)){
        clearTimeout(outboxTimers[outboxTaskId(t)]);delete outboxTimers[outboxTaskId(t)];
      }
    });
    outbox=outbox.filter(t=>!(t&&t.kind==='group-message'&&(t.sessionId===key||t.sessionId===sk||t.gid===f.name)));
    targetFps.forEach(tfp=>{
      sendControlReliable(tfp,{t:'g-leave',gid:f.name,groupName:f.name,member:myGroupNick,memberFp:me.fp},{wsId:curWsId});
    });
  }else if(f.real&&f.fp){
    const targetFp=f.fp;
    const targetCode=f.code;
    const targetPub=f.pub;
    const targetApi=isLocal?(f.originServerUrl||API):API;
    // 清理该联系人在当前工作区的所有 outbox 任务与 ACK 看门狗
    outbox.forEach(t=>{
      if(t&&t.fp===targetFp&&(!t.wsId||t.wsId===curWsId)){
        clearTimeout(outboxTimers[outboxTaskId(t)]);delete outboxTimers[outboxTaskId(t)];
        if(t.mid)clearDeliveryAckTimer(t.mid);
      }
    });
    outbox=outbox.filter(t=>!(t&&t.fp===targetFp&&(!t.wsId||t.wsId===curWsId)));
    // 在拆除公钥与路由前，通过可靠控制信道通知对端对称撤销关系
    if(!f.selfDevice&&window.NET&&me&&me.fp){
      const revokePayload=isLocal
        ?{t:'p2p-revoke',fp:me.fp,scope:'local'}
        :{t:'friend-remove',fp:me.fp,scope:'cloud'};
      sendControlReliable(targetFp,revokePayload,{wsId:curWsId,toCode:targetCode,pub:targetPub,api:targetApi});
    }
    if(isLocal&&st&&st.workspaces){
      Object.values(st.workspaces).forEach(w=>{
        if(!w||w.kind!=='cloud')return;
        const cf=(w.friends||[]).find(x=>x&&x.fp===targetFp);
        if(cf){
          cf.localInviteState=null;
          cf.localExchanged=false;
          delete cf.localNick;
          delete cf.localInviteFrom;
          delete cf.localInviteAt;
        }
      });
    }
    // 关键拆除：立即禁止 P2P、关闭 PC/DC、清除路由号/公钥/密钥，防止幽灵直连与密钥残留
    if(window.NET){
      if(NET.setPeerP2PAllowed)NET.setPeerP2PAllowed(targetFp,false);
      if(NET.teardownPeerPC)NET.teardownPeerPC(targetFp,false);
      else if(NET.peers&&NET.peers[targetFp]){
        try{NET.peers[targetFp].dc&&NET.peers[targetFp].dc.close();}catch(e){}
        try{NET.peers[targetFp].pc&&NET.peers[targetFp].pc.close();}catch(e){}
        delete NET.peers[targetFp];
      }
      if(NET.peerCodes)delete NET.peerCodes[targetFp];
      if(NET.peerPubs)delete NET.peerPubs[targetFp];
      if(NET.peerDeviceIds)delete NET.peerDeviceIds[targetFp];
      if(NET.keys)delete NET.keys[targetFp];
    }
  }
  friends.splice(idx,1);delete sessions[key];delete sessions[sk];
  if(current===key||current===sk){current=null;showPage('chat');$('chatBox').classList.add('hidden');$('chatEmpty').classList.remove('hidden')}
  contactsTarget=null;
  syncDesktopWorkspacePeers();
  clearTimeout(saveTimer);saveNow();
  renderSessions();renderContactsSidebar();renderContactsPage();renderSpaceSidebar();renderFilesSidebar();renderWorkspaceRail();
  toast((f.group?'已退出群聊「':'已从通讯录移除「')+f.name+'」','ok');
}
function renderContactsPage(){
  const body=$('contactsPageBody');if(!body||!me)return;
  updateContactsHeaderAction();
  const ws=activeWorkspace();
  const isCloudWs=!!(ws&&ws.kind==='cloud');
  const list=contactListForFilter();
  if(!contactsTarget||!list.find(f=>friendId(f)===contactsTarget))contactsTarget=list[0]?friendId(list[0]):null;
  const f=contactsTarget?friend(contactsTarget):null;
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  if(!f){
    const emptyDesc=isCloudWs
      ?tDesk('contacts.empty','点击右上角「添加」，通过公开名片、精确昵称搜索或二维码结识好友')
      :(isEn?'Local mode stays offline from servers. Join a community server first, then promote trusted friends for direct P2P.':'本地账户不连接云端注册表。先接入一个云端服务器添加好友，再将信任好友「加为直连好友」即可纯 P2P 直连。');
    const emptyBtn=isCloudWs
      ?`<button class="btn-primary" type="button" style="margin-top:8px" onclick="openAddContact()"><svg class="ic"><use href="#i-contacts"/></svg>${esc(tDesk('contacts.add','添加联系人'))}</button>`
      :`<button class="btn-primary" type="button" style="margin-top:8px" onclick="openCloudJoinModal()"><svg class="ic"><use href="#i-plus"/></svg>${esc(tDesk('cloud.join','接入云端找好友'))}</button>`;
    body.innerHTML=`<div class="detail-page"><div class="empty-chat"><div class="empty-art-stage"><span class="empty-ripple r1" aria-hidden="true"></span><span class="empty-ripple r2" aria-hidden="true"></span><img class="empty-art-img" src="img/empty-contacts.jpg" alt="泡泡鲸"></div><div class="ec-t">${esc(isEn?'No Contacts Yet':'还没有联系人')}</div><div style="font-size:12px;max-width:340px;text-align:center;line-height:1.7">${esc(emptyDesc)}</div>${emptyBtn}</div></div>`;
    renderContactsSidebar();
    return;
  }
  const key=friendId(f),s=sessionFor(f.name)||sessionFor(key),canChat=!!s;
  const status=f.group?'群聊 · '+(f.members.length+1)+' 人':f.online?(f.mode==='relay'?'在线 · 服务器中转':'在线 · P2P 直连'):'离线 · '+(f.lastSeen||'未知');
  const posts=(f.space&&f.space.posts)||[];
  const st=ensureWsStore();
  const inLocal=!!(st&&st.workspaces&&st.workspaces.local&&f.fp&&(st.workspaces.local.friends||[]).some(x=>x&&x.fp===f.fp));
  const localExLabel=f.localExchanged?' · 已交换 ✓':(isCloudWs?' · 未交换（加入本地账户后交换）':' · 待交换');
  const tiers=window.CFWUiSchema&&window.CFWUiSchema.CONTACT_ACTION_TIERS;
  const canP2P=!isCloudWs||!!f.selfDevice;
  const primaryActions=[];
  (tiers&&tiers.primary||[{id:'message'},{id:'space'},{id:'promote-local'}]).forEach(act=>{
    if(act.id==='message'&&canChat){
      primaryActions.push(`<button class="btn-primary detail-primary-btn" type="button" onclick="showPage('chat');openSession('${esc(key)}')"><svg class="ic"><use href="#${schemaIconId(act.icon||'chat')}"/></svg>${esc(act.label||'发消息')}</button>`);
    }else if(act.id==='space'&&!f.group){
      primaryActions.push(`<button class="btn-mini" type="button" onclick="viewSpaceInPage('${esc(key)}')"><svg class="ic"><use href="#${schemaIconId(act.icon||'space')}"/></svg>查看空间</button>`);
    }else if(act.id==='promote-local'&&!f.group&&isCloudWs&&f.fp&&!f.selfDevice){
      const promoteLbl=typeof tDesk==='function'?tDesk('term.promoteLocal','加为直连好友'):'加为直连好友';
      primaryActions.push(inLocal
        ?`<button class="btn-mini acc" type="button" onclick="switchDesktopWorkspace('local')"><svg class="ic"><use href="#i-check"/></svg>已是直连好友 ✓ · 去直连</button>`
        :(f.localInviteState==='pending_out'
          ?`<button class="btn-mini" type="button" onclick="cancelDesktopLocalPromote('${esc(f.fp)}')"><svg class="ic"><use href="#i-x"/></svg>撤回直连邀请</button>`
          :`<button class="btn-mini acc" type="button" onclick="promoteFriendToLocal('${esc(f.fp)}')"><svg class="ic"><use href="#${schemaIconId(act.icon||'shield')}"/></svg>${f.localInviteState==='pending_in'?'同意加为直连好友':esc(promoteLbl)}</button>`));
    }
  });
  const overflowItems=[];
  if(!f.group&&isCloudWs&&f.friendState==='pending_ack'){
    overflowItems.push(`<button type="button" role="menuitem" onclick="closeContactMoreMenu();resendFriendAdd('${esc(key)}')"><svg class="ic"><use href="#i-refresh"/></svg>重发好友验证</button>`);
  }
  (tiers&&tiers.overflow||[{id:'files'},{id:'refresh-route'}]).forEach(act=>{
    if(act.id==='files'&&canChat){
      overflowItems.push(`<button type="button" role="menuitem" onclick="closeContactMoreMenu();filesFilter='${esc(key)}';showPage('files')"><svg class="ic"><use href="#${schemaIconId(act.icon||'folder')}"/></svg>${esc(act.label||'会话文件')}</button>`);
    }else if(act.id==='refresh-route'&&!f.group){
      const routeLbl=canP2P?(act.label||'重连 P2P'):(act.cloudLabel||'刷新在线状态');
      overflowItems.push(`<button type="button" role="menuitem" onclick="refreshDesktopContactRoute('${esc(key)}')"><svg class="ic"><use href="#${schemaIconId(act.icon||'refresh')}"/></svg>${esc(routeLbl)}</button>`);
    }
  });
  const dangerItems=(tiers&&tiers.danger||[{id:'remove',label:'移除联系人',icon:'trash'}]).map(act=>
    `<button type="button" role="menuitem" class="danger" onclick="removeDesktopContact('${esc(key)}')"><svg class="ic"><use href="#${schemaIconId(act.icon||'trash')}"/></svg>${esc(act.label||'移除联系人')}</button>`
  );
  const serverDisplay=isCloudWs?(f.serverUrl||(ws&&ws.serverUrl)||'—'):'仅本地 P2P 直连';
  const cloudNickDisplay=f.cloudNick||(isCloudWs?f.name:'仅本地联系人');
  const detailsBody=f.group
    ?`<div class="detail-section-title">群成员</div>
      <div class="detail-members">${['我'].concat(f.members||[]).map(m=>{const sp=avatarOf(m);return '<div class="detail-member"><div class="avatar">'+avatarHTML(sp,m)+'</div><span>'+esc(m==='我'?currentDisplayNick()+'（我）':m)+'</span></div>'}).join('')}</div>
      <div class="detail-section-title">群说明</div>
      <div class="hint mut">群聊消息逐成员端到端加密发送；文件和聊天记录请从对应会话进入。</div>`
    :`<div class="detail-kv"><span>连接状态</span><span>${esc(status)}</span></div>
      <div class="detail-kv"><span>最近在线</span><span>${esc(f.online?'现在在线':f.lastSeen||'未知')}</span></div>
      <button type="button" class="contact-space-entry" onclick="viewSpaceInPage('${esc(key)}')">
        <span class="entry-left"><svg class="ic"><use href="#i-card"/></svg><span>TA 的空间动态 · ${posts.length} 条</span></span>
        <span class="entry-arrow">查看空间 →</span>
      </button>
      <details class="adv-disclosure detail-tech-disclosure">
        <summary>身份与加密技术详情（本地身份层 / 云端绑定层 / 指纹）</summary>
        <div class="adv-disclosure-body">
          <div class="detail-section-title">本地身份层</div>
          <div class="detail-kv"><span>本地自称</span><span>${esc(f.localNick||f.name)}${localExLabel}</span></div>
          <div class="detail-kv"><span>本地指纹（fp）</span><span class="v" title="点击复制" onclick="copyText('${esc(f.fp||'')}')">${esc(f.fp||'未交换')}</span></div>
          <div class="detail-section-title">云端绑定层</div>
          <div class="detail-kv"><span>云端昵称</span><span>${esc(cloudNickDisplay)}</span></div>
          <div class="detail-kv"><span>所属服务器</span><span class="v">${esc(serverDisplay)}</span></div>
          <div class="detail-kv"><span>在线状态</span><span>${esc(status)}</span></div>
          <div class="detail-kv"><span>最近在线</span><span>${esc(f.online?'现在在线':f.lastSeen||'未知')}</span></div>
        </div>
      </details>`;
  body.innerHTML=`<div class="detail-page">
    <div class="detail-hero"><div class="avatar">${avatarHTML(f,f.name)}</div><div style="min-width:0"><div class="name">${esc(f.name)}</div><div class="sign">${f.group?'群聊成员：'+(f.members.length+1)+' 人':esc(f.space&&f.space.sign||'（对方未设置签名）')}</div><div style="margin-top:7px">${badgeHTML(f)}</div></div></div>
    <div class="detail-actions">
      ${primaryActions.slice(0,3).join('')}
      <div class="contact-more-wrap">
        <button class="btn-mini contact-more-btn" id="contactMoreBtn" type="button" title="更多操作" aria-label="更多操作" onclick="toggleContactMoreMenu(event)"><svg class="ic"><use href="#i-more"/></svg></button>
        <div id="contactMoreMenu" class="contact-more-menu hidden" role="menu">
          ${overflowItems.join('')}
          ${overflowItems.length?'<div class="context-sep"></div>':''}
          ${dangerItems.join('')}
        </div>
      </div>
    </div>
    ${detailsBody}
  </div>`;
  renderContactsSidebar();
}

function classifyDesktopFileType(name,isImg,attachment){
  const kind=attachment&&attachment.kind;
  const mime=String(attachment&&attachment.mime||'').toLowerCase();
  const ext=String(name||'').split('.').pop().toLowerCase();
  if(isImg||kind==='img'||mime.startsWith('image/')||['png','jpg','jpeg','gif','webp','svg','bmp'].includes(ext))return 'image';
  if(kind==='video'||mime.startsWith('video/')||['mp4','webm','mov','mkv','avi'].includes(ext))return 'video';
  return 'doc';
}
function collectFileRows(){
  const rows=[];
  const st=ensureWsStore();
  const activeWs=st?CFWWorkspaces.getActive(st):null;
  // 铁律 6（文件管理例外）：云端账户仅看本云端工作区文件；本地账户查看本机全部工作区的全部文件
  const scopeList=(st&&activeWs&&activeWs.kind==='local')
    ?CFWWorkspaces.listWorkspaces(st)
    :[{id:activeWs?activeWs.id:'local',kind:activeWs?activeWs.kind:'local',serverName:activeWs?activeWs.serverName:'',cloudNick:activeWs?activeWs.cloudNick:'',friends,sessions}];
  scopeList.forEach(ws=>{
    const wsSessions=(ws.id===(activeWs&&activeWs.id))?sessions:(ws.sessions||{});
    const wsFriends=(ws.id===(activeWs&&activeWs.id))?friends:(ws.friends||[]);
    const wsTag=ws.kind==='local'?'本地账户':(ws.cloudNick?`${ws.serverName} · ${ws.cloudNick}`:ws.serverName||'云端');
    Object.entries(wsSessions).forEach(([key,s])=>{
      const f=wsFriends.find(x=>x&&(x.sid===key||x.name===key||friendId(x)===key));
      const baseLabel=f?f.name:key;
      const label=(activeWs&&activeWs.kind==='local'&&ws.kind==='cloud')?`${baseLabel} [${wsTag}]`:baseLabel;
      (s.msgs||[]).forEach((m,index)=>{
        const attachment=m.attachment||{},transferState=attachment.transferState||((m.fileData||m.img)?'complete':'receiving');
        const pending=['queued','sending','paused','receiving','pulling'].includes(transferState);
        const progress=Number.isFinite(Number(attachment.progress))?Math.max(0,Math.min(100,Number(attachment.progress))):null;
        const thumb=m.img||attachmentThumbnailData(attachment)||null;
        if(m.file){
          const id=ws.id+':'+key+':'+index;
          const name=m.file.name||'未命名文件';
          rows.push({id,workspaceId:ws.id,wsTag,folderId:desktopFolderState.map[id]||null,mediaType:classifyDesktopFileType(name,false,attachment),thumb,key,label,fileId:attachment.fileId||null,name,size:m.file.size||'未知大小',data:m.fileData||null,kind:m.who==='me'?'upload':'download',time:m.t||'—',transferState,progress,pending});
        }else if(!m.sticker&&(m.img||attachment.kind==='img')){
          const id=ws.id+':'+key+':img:'+index;
          const name=attachment.name||'图片';
          rows.push({id,workspaceId:ws.id,wsTag,folderId:desktopFolderState.map[id]||null,mediaType:'image',thumb,key,label,fileId:attachment.fileId||null,name,size:attachment.size?fmtSize(attachment.size):'图片',data:m.img||null,kind:m.who==='me'?'upload':'download',time:m.t||'—',transferState,progress,pending,image:true});
        }
      });
    });
  });
  return rows.sort((a,b)=>String(b.time).localeCompare(String(a.time)));
}
function normalizeFilesFilter(filter){
  const f=filter||'all';
  if(f==='downloading')return 'downloads';
  if(f==='uploads')return 'shares';
  if(!['all','downloads','shares','images','videos','docs'].includes(f)){
    const key=sessionKey(f);
    if(Object.prototype.hasOwnProperty.call(sessions,key))return key;
  }
  return f;
}
function setFilesFilter(filter){filesFilter=normalizeFilesFilter(filter);renderFilesPage()}
function setDesktopFileView(mode){desktopFileView=mode==='grid'?'grid':'list';renderFilesPage();}
function setDesktopFolderFilter(fid){desktopFileFolderFilter=fid||'all';renderFilesPage();}
function setDesktopFileSearch(val){
  desktopFileSearch=String(val||'');
  renderFilesPage({resultsOnly:true});
}
async function createDesktopFolder(){
  const name=await openInAppPrompt('新建自定义文件夹名称','');
  if(name===null)return;
  const trimmed=String(name).trim().slice(0,24);
  if(!trimmed){toast('文件夹名称不能为空','err');return;}
  if(desktopFolderState.folders.some(f=>f.name===trimmed)){toast('已存在同名文件夹','err');return;}
  const id='fld_'+Date.now().toString(36);
  desktopFolderState.folders.push({id,name:trimmed});
  saveDesktopFolderState();
  desktopFileFolderFilter=id;
  renderFilesPage();
  toast('已新建文件夹「'+trimmed+'」','ok');
}
function deleteDesktopFolder(fid){
  const f=desktopFolderState.folders.find(x=>x.id===fid);if(!f)return;
  desktopFolderState.folders=desktopFolderState.folders.filter(x=>x.id!==fid);
  Object.keys(desktopFolderState.map).forEach(k=>{if(desktopFolderState.map[k]===fid)delete desktopFolderState.map[k];});
  if(desktopFileFolderFilter===fid)desktopFileFolderFilter='all';
  saveDesktopFolderState();
  renderFilesPage();
  toast('已删除文件夹「'+f.name+'」（文件本体不受影响）');
}
async function assignDesktopFileFolder(rowId){
  if(!desktopFolderState.folders.length){
    await createDesktopFolder();
    if(!desktopFolderState.folders.length)return;
  }
  const curId=desktopFolderState.map[rowId]||null;
  const list=desktopFolderState.folders;
  const idx=curId?list.findIndex(x=>x.id===curId):-1;
  const next=idx+1<list.length?list[idx+1]:null;
  if(next){desktopFolderState.map[rowId]=next.id;toast('已归类至文件夹「'+next.name+'」','ok');}
  else{delete desktopFolderState.map[rowId];toast('已移出自定义文件夹');}
  saveDesktopFolderState();
  renderFilesPage();
}
function renderFilesSidebar(){
  const side=$('side-files');if(!side||!me)return;
  filesFilter=normalizeFilesFilter(filesFilter);
  const rows=collectFileRows(),shares=rows.filter(r=>r.kind==='upload');
  const images=rows.filter(r=>r.mediaType==='image'),videos=rows.filter(r=>r.mediaType==='video'),docs=rows.filter(r=>r.mediaType==='doc');
  const sessionEntries=Object.keys(sessions).map(key=>{const f=friend(key);return {key,label:f?f.name:key,count:rows.filter(x=>x.key===key).length}});
  side.innerHTML=`<div class="side-view-head"><div><div class="side-view-kicker">文件管理</div><div class="side-view-title">文件与文件夹</div></div><span class="side-view-count">${rows.length} 项</span></div>
    <div class="side-view-list">
      <div class="side-section-title">分类浏览</div>
      <button class="side-nav ${filesFilter==='all'?'sel':''}" type="button" data-file-filter="all"><svg class="ic"><use href="#i-folder"/></svg>全部文件<span class="cnt">${rows.length}</span></button>
      <button class="side-nav ${filesFilter==='images'?'sel':''}" type="button" data-file-filter="images"><svg class="ic"><use href="#i-img"/></svg>图片<span class="cnt">${images.length}</span></button>
      <button class="side-nav ${filesFilter==='videos'?'sel':''}" type="button" data-file-filter="videos"><svg class="ic"><use href="#i-video"/></svg>视频<span class="cnt">${videos.length}</span></button>
      <button class="side-nav ${filesFilter==='docs'?'sel':''}" type="button" data-file-filter="docs"><svg class="ic"><use href="#i-clip"/></svg>文档与其它<span class="cnt">${docs.length}</span></button>
      <button class="side-nav ${filesFilter==='downloads'?'sel':''}" type="button" data-file-filter="downloads"><svg class="ic"><use href="#i-download"/></svg>下载记录<span class="cnt">${rows.filter(r=>r.kind==='download').length}</span></button>
      <button class="side-nav ${filesFilter==='shares'?'sel':''}" type="button" data-file-filter="shares"><svg class="ic"><use href="#i-upload"/></svg>我的共享<span class="cnt">${shares.length}</span></button>
      <div class="side-section-title" style="margin-top:8px">会话文件</div>
      ${sessionEntries.map(x=>`<div class="side-contact ${filesFilter===x.key?'sel':''}" data-file-filter="${esc(x.key)}"><div class="avatar">${avatarHTML(friend(x.key)||{},x.label)}</div><div class="meta"><div class="name">${esc(x.label)}</div><div class="sub">${x.count} 个文件</div></div></div>`).join('')||'<div class="side-empty">还没有会话。聊天后会按会话归档文件。</div>'}
    </div>`;
  side.querySelectorAll('[data-file-filter]').forEach(el=>{
    const key=el.dataset.fileFilter;
    el.addEventListener('click',()=>setFilesFilter(key));
    if(!['all','downloads','shares','images','videos','docs'].includes(key))el.addEventListener('contextmenu',e=>{e.preventDefault();openContextMenu(e,key)});
  });
}
function attachmentTransferControls(row){
  if(!row.fileId)return '';
  const task=attachmentTask(row.fileId),tx=window.NET&&NET.attachmentTx&&NET.attachmentTx[row.fileId];
  if(!task&&!tx)return '';
  const paused=!!(task&&task.paused)||!!(tx&&tx.state==='paused');
  if(row.transferState==='failed')return '<span class="file-transfer-actions"><button class="file-action" type="button" data-attachment-action="retry" data-file-id="'+esc(row.fileId)+'" title="重试"><svg class="ic"><use href="#i-refresh"/></svg></button><button class="file-action" type="button" data-attachment-action="cancel" data-file-id="'+esc(row.fileId)+'" title="移除任务"><svg class="ic"><use href="#i-x"/></svg></button></span>';
  return '<span class="file-transfer-actions"><button class="file-action" type="button" data-attachment-action="'+(paused?'resume':'pause')+'" data-file-id="'+esc(row.fileId)+'" title="'+(paused?'继续':'暂停')+'"><svg class="ic"><use href="#i-'+(paused?'play':'pause')+'"/></svg></button><button class="file-action" type="button" data-attachment-action="cancel" data-file-id="'+esc(row.fileId)+'" title="取消"><svg class="ic"><use href="#i-x"/></svg></button></span>';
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
  else pct=Number(r.progress||0);
  pct=Math.max(0,Math.min(100,pct));
  return `<div class="file-progress"><div class="bar ${cls}" style="width:${pct}%"></div></div>`;
}
function desktopFileStatusText(r){
  const state=r.transferState;
  if(state==='failed')return '传输失败';
  if(state==='cancelled')return '已取消';
  if(state==='paused')return '已暂停'+(r.progress==null?'':' · '+r.progress+'%');
  if(state==='ready')return r.kind==='upload'?'等待对方下载':'等待下载';
  if(state==='pulling')return '下载中 · '+(r.progress||0)+'%';
  if(r.kind==='upload')return r.pending?(r.progress==null?'共享排队中':'共享中 · '+r.progress+'%'):'已发送 · 并发 '+shareConcurrency;
  return r.pending?'下载中 · '+(r.progress||0)+'%':'已下载 · 100%';
}
function locateDesktopFileSession(wsId,key){
  const st=ensureWsStore();
  if(wsId&&st&&st.activeId!==wsId&&st.workspaces[wsId]){
    switchDesktopWorkspace(wsId);
  }
  showPage('chat');
  openSession(key);
}
function pullDesktopFileAttachment(wsId,key,fileId){
  const st=ensureWsStore();
  if(wsId&&st&&st.activeId!==wsId&&st.workspaces[wsId]){
    switchDesktopWorkspace(wsId);
  }
  requestAttachmentPull(key,fileId);
}
function renderFilesPage({resultsOnly=false}={}){
  const body=$('filesPageBody');if(!body||!me)return;
  filesFilter=normalizeFilesFilter(filesFilter);
  const ws=activeWorkspace(),isLocal=!ws||ws.kind==='local';
  const rows=collectFileRows(),downloads=rows.filter(r=>r.kind==='download'),shares=rows.filter(r=>r.kind==='upload');
  const q=desktopFileSearch.trim().toLowerCase();
  let visible=filesFilter==='downloads'?downloads:filesFilter==='shares'?shares:filesFilter==='images'?rows.filter(r=>r.mediaType==='image'):filesFilter==='videos'?rows.filter(r=>r.mediaType==='video'):filesFilter==='docs'?rows.filter(r=>r.mediaType==='doc'):filesFilter==='all'?rows:rows.filter(r=>r.key===filesFilter||sessionKey(filesFilter)===r.key);
  if(desktopFileFolderFilter!=='all')visible=visible.filter(r=>r.folderId===desktopFileFolderFilter);
  if(q)visible=visible.filter(r=>String(r.name||'').toLowerCase().includes(q)||String(r.label||'').toLowerCase().includes(q));
  const sessionEntries=Object.keys(sessions).map(key=>{const f=friend(key);return {key,label:f?f.name:key,count:rows.filter(x=>x.key===key).length}});
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  const titleMap=isEn
    ?{all:'All Files',downloads:'Downloads',shares:'My Shares',images:'Images',videos:'Videos',docs:'Documents'}
    :{all:'全部文件',downloads:'下载记录',shares:'我的共享',images:'图片',videos:'视频',docs:'文档与其它'};
  const title=titleMap[filesFilter]||(sessionEntries.find(x=>x.key===filesFilter)||{}).label||(isEn?'Chat Files':'会话文件');
  const folderMapById=Object.fromEntries(desktopFolderState.folders.map(f=>[f.id,f.name]));
  const folderChips=`<button type="button" class="file-folder-chip${desktopFileFolderFilter==='all'?' sel':''}" onclick="setDesktopFolderFilter('all')"><svg class="ic"><use href="#i-folder"/></svg>全部文件夹</button>`
    +desktopFolderState.folders.map(f=>`<button type="button" class="file-folder-chip${desktopFileFolderFilter===f.id?' sel':''}" onclick="setDesktopFolderFilter('${esc(f.id)}')"><svg class="ic"><use href="#i-folder"/></svg>${esc(f.name)}<span class="f-del" title="删除文件夹" onclick="event.stopPropagation();deleteDesktopFolder('${esc(f.id)}')"><svg class="ic"><use href="#i-x"/></svg></span></button>`).join('')
    +`<button type="button" class="file-folder-chip add-btn" onclick="createDesktopFolder()"><svg class="ic"><use href="#i-folder-plus"/></svg>新建文件夹</button>`;
  const renderActions=r=>{
    const state=r.transferState;
    const safeDl=r.data?safeDownloadUrl(r.data):'';
    const dl=safeDl&&!r.pending
      ?'<a class="file-action" href="'+esc(safeDl)+'" download="'+esc(r.name)+'" title="保存到本地"><svg class="ic"><use href="#i-download"/></svg></a>'
      :(r.kind==='download'&&r.fileId&&(state==='ready'||state==='failed')
        ?'<button class="file-action" type="button" title="点击下载" onclick="pullDesktopFileAttachment(\''+esc(r.workspaceId||'')+'\',\''+esc(r.key)+'\',\''+esc(r.fileId)+'\')"><svg class="ic"><use href="#i-download"/></svg></button>'
        :'<button class="file-action" type="button" title="等待上传者在线" onclick="toast(\'等待上传者在线后开始传输\')"><svg class="ic"><use href="#i-download"/></svg></button>');
    const fldBtn=`<button class="file-action" type="button" title="归类到自定义文件夹" onclick="assignDesktopFileFolder('${esc(r.id)}')"><svg class="ic"><use href="#i-folder-plus"/></svg></button>`;
    const chatBtn=`<button class="file-action" type="button" title="定位到原会话" onclick="locateDesktopFileSession('${esc(r.workspaceId||'')}','${esc(r.key)}')"><svg class="ic"><use href="#i-chat"/></svg></button>`;
    return fldBtn+dl+attachmentTransferControls(r)+chatBtn;
  };
  const itemsHtml=visible.length?(desktopFileView==='grid'
    ?'<div class="file-grid">'+visible.map(r=>{
      const status=desktopFileStatusText(r);
      const fldName=r.folderId&&folderMapById[r.folderId];
      const safeThumb=safeMediaUrl(r.thumb);
      const thumbHtml=safeThumb?'<img src="'+esc(safeThumb)+'" alt="'+esc(r.name)+'" onclick="showImageLightbox(\''+esc(safeThumb)+'\',{name:\''+esc(r.name)+'\'})">':'<svg class="ic"><use href="#i-'+(r.mediaType==='video'?'video':'clip')+'"/></svg>';
      return `<div class="file-grid-card"><div class="file-grid-thumb">${thumbHtml}</div><div class="file-grid-body"><div class="file-grid-name" title="${esc(r.name)}">${esc(r.name)}</div><div class="file-grid-sub">${esc(r.label)} · ${esc(r.size)}</div><div class="file-tag-row" style="margin-left:0">${isLocal&&r.wsTag?'<span class="file-ws-tag">'+esc(r.wsTag)+'</span>':''}${fldName?'<span class="file-folder-tag">'+esc(fldName)+'</span>':''}</div>${fileProgressBar(r)}<div class="file-grid-foot"><span class="status ${r.pending||r.transferState==='failed'?'wait':''}">${esc(status)}</span><span class="file-grid-acts">${renderActions(r)}</span></div></div></div>`;
    }).join('')+'</div>'
    :visible.map(r=>{
      const status=desktopFileStatusText(r);
      const fldName=r.folderId&&folderMapById[r.folderId];
      const safeThumb=safeMediaUrl(r.thumb);
      const leading=safeThumb?'<img class="file-row-thumb" src="'+esc(safeThumb)+'" alt="" onclick="showImageLightbox(\''+esc(safeThumb)+'\',{name:\''+esc(r.name)+'\'})">':'<div class="file-icon"><svg class="ic"><use href="#i-'+(r.mediaType==='video'?'video':r.image?'img':'clip')+'"/></svg></div>';
      return `<div class="file-row">${leading}<div class="meta"><div class="name" title="${esc(r.name)}">${esc(r.name)}<span class="file-tag-row">${isLocal&&r.wsTag?'<span class="file-ws-tag">'+esc(r.wsTag)+'</span>':''}${fldName?'<span class="file-folder-tag">'+esc(fldName)+'</span>':''}</span></div><div class="sub">${esc(r.label)} · ${esc(r.size)} · ${esc(r.time)}</div>${fileProgressBar(r)}</div><span class="status ${r.pending||r.transferState==='failed'?'wait':''}">${esc(status)}</span>${renderActions(r)}</div>`;
    }).join('')
  ):('<div class="empty-chat files-empty-stage"><div class="empty-art-stage"><span class="empty-ripple r1" aria-hidden="true"></span><span class="empty-ripple r2" aria-hidden="true"></span><img class="empty-art-img" src="img/empty-files.jpg" alt="泡泡鲸"></div><div class="hint mut" style="margin-top:6px;text-align:center;max-width:360px">'+esc(tDesk('files.empty','这个分类或文件夹下还没有文件。可以在聊天窗口底部发送图片或附件。'))+'</div></div>');
  if(!$('filesResultsContainer')){
    body.innerHTML=`<div class="detail-page file-detail-page" style="max-width:960px">
      <div class="workspace-main-head">
        <div>
          <div class="workspace-main-title" id="filesMainTitle"></div>
          <div class="workspace-main-sub">${esc(isEn?'End-to-end encrypted transfer · Files stay stored locally on this device.':'P2P 加密直传 · 文件本体仅存本机，绝不经云端落盘。')}</div>
        </div>
        <span class="file-scope-banner" id="filesScopeBanner"></span>
      </div>
      <div class="file-toolbar">
        <div class="file-search-box"><svg class="ic"><use href="#i-search"/></svg><input id="fileSearchInput" placeholder="${esc(tDesk('common.search','按文件名或会话名称筛选…'))}" oninput="setDesktopFileSearch(this.value)"></div>
        <div class="file-view-toggle" role="group" aria-label="视图切换">
          <button type="button" id="fileViewListBtn" class="file-view-btn" title="列表视图" onclick="setDesktopFileView('list')"><svg class="ic"><use href="#i-list"/></svg></button>
          <button type="button" id="fileViewGridBtn" class="file-view-btn" title="网格相册视图" onclick="setDesktopFileView('grid')"><svg class="ic"><use href="#i-grid"/></svg></button>
        </div>
      </div>
      <div class="file-folder-bar" id="filesFolderBar"></div>
      <div class="file-policy"><svg class="ic"><use href="#i-upload"/></svg><span>我的共享一次只上传一个文件，其余申请排队。每个文件独立成为共享任务；并发人数 <input id="filesShareConc" class="share-concurrency" type="number" min="1" step="1" inputmode="numeric" aria-label="共享并发人数" onchange="setShareConcurrency(this.value)"> 人</span></div>
      <div id="filesResultsContainer"></div>
    </div>`;
  }
  const titleEl=$('filesMainTitle');if(titleEl)titleEl.textContent=title;
  const scopeEl=$('filesScopeBanner');if(scopeEl)scopeEl.innerHTML=`<svg class="ic"><use href="#i-lock"/></svg>${isLocal?'本地全局文件库（跨全部账户）':'当前云端文件库（严格隔离）'}`;
  const searchEl=$('fileSearchInput');if(searchEl&&document.activeElement!==searchEl)searchEl.value=desktopFileSearch;
  const listBtn=$('fileViewListBtn'),gridBtn=$('fileViewGridBtn');
  if(listBtn)listBtn.classList.toggle('sel',desktopFileView==='list');
  if(gridBtn)gridBtn.classList.toggle('sel',desktopFileView==='grid');
  const folderBar=$('filesFolderBar');if(folderBar)folderBar.innerHTML=folderChips;
  const concEl=$('filesShareConc');if(concEl&&document.activeElement!==concEl)concEl.value=String(shareConcurrency);
  const resBox=$('filesResultsContainer');
  if(resBox){
    resBox.innerHTML=itemsHtml;
    bindAttachmentTransferControls(resBox);
  }
  if(!resultsOnly)renderFilesSidebar();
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
    if(window.NET){if(NET.knownOwnDevices)NET.knownOwnDevices.add(device.id);NET.registerPeer(fp,{code:me.code,pub:me.pub,name:label,deviceId:device.id,allowP2P:true});NET.connectPeer(fp)}
  });
  friends.filter(item=>item.selfDevice&&!seen.has(item.deviceId)).forEach(item=>{item.online=false;item.mode='已撤销或离线';});
  renderSessions();renderContactsSidebar();renderSpaceSidebar();renderFilesSidebar();persistState();
}

function friend(n){
  if(n&&typeof n==='object')return n;
  return friends.find(f=>f.sid===n||f.name===n||friendId(f)===n);
}

/* ================= Sprint 6：深链 / 物理隐私 / 未读角标 / 本地黑名单 / TOFU 对比 ================= */
const __deskSeenDeepLinks = new Set();
let pendingRendererDeepLink = null;
let deskLocked = false;

function dispatchDesktopDeepLink(raw) {
  const url = String(raw || '').trim();
  if (!url) return;
  if (__deskSeenDeepLinks.has(url)) return;
  __deskSeenDeepLinks.add(url);
  if (!me) { pendingRendererDeepLink = url; return; }
  const P = window.CFWInviteLink;
  const parsed = P && typeof P.parseInviteLink === 'function' ? P.parseInviteLink(url) : null;
  if (!parsed || !parsed.ok) { toast('无法识别的 cfw:// 链接', 'err'); return; }
  if (parsed.kind === 'join') {
    const serverUrl = String(parsed.server || '').trim();
    if (!serverUrl) { toast('加入链接缺少服务器地址', 'err'); return; }
    openCloudJoinModal(serverUrl, '', { inviteCode: String(parsed.invite || ''), key: String(parsed.key || ''), ticket: String(parsed.ticket || ''), expandAdvanced: !!parsed.invite });
  } else if (parsed.kind === 'friend') {
    const nick = String(parsed.nick || '').trim();
    const vc = String(parsed.vc || '').trim();
    if (!nick) { toast('好友链接缺少昵称', 'err'); return; }
    if (!curSrv()) { toast('请先接入云端服务器工作区再添加好友', 'err'); return; }
    openFindWithPrefill(nick, vc);
  } else if (parsed.kind === 'group') {
    toast('群邀请链接请在移动端或网页版中使用', 'ok');
  }
}

function openFindWithPrefill(nick, vc) {
  if (!curSrv()) { toast('未连接服务器——请先在「设置」中连接', 'err'); return; }
  const box = $('findResult'); if (box) box.innerHTML = '';
  $('findName').value = nick || '';
  window.__pendingQrFriendVc = vc || '';
  openModal('m-find');
  doSearch();
}

function aggregateDesktopUnread() {
  try {
    const st = ensureWsStore();
    const list = st && window.CFWWorkspaces ? CFWWorkspaces.listWorkspaces(st) : [];
    const GP = window.CFWGroupProtocol;
    return list.reduce((sum, w) => {
      if (!w || !w.sessions) return sum;
      const friendsArr = Array.isArray(w.friends) ? w.friends : [];
      let wsSum = 0;
      for (const [sid, sess] of Object.entries(w.sessions)) {
        const f = friendsArr.find(x => x && (x.sid === sid || friendId(x) === sid)) || null;
        if (GP && typeof GP.countAlertableSessionUnread === 'function') {
          wsSum += GP.countAlertableSessionUnread(f, sess);
        } else {
          const u = Number(sess && sess.unread) || 0;
          if (!f || !isDesktopFriendMuted(f)) wsSum += u;
        }
      }
      return sum + wsSum;
    }, 0);
  } catch (_) { return 0; }
}
function pushDesktopUnreadBadge() {
  if (!(window.cfw && window.cfw.desktop && window.cfw.desktop.setUnreadBadge)) return;
  try { window.cfw.desktop.setUnreadBadge(aggregateDesktopUnread()); } catch (_) {}
}

function applyDesktopContentProtectionUI(enabled) {
  const btn = $('contentProtectToggle');
  if (btn) btn.setAttribute('aria-checked', enabled ? 'true' : 'false');
}
function getDesktopSendReadReceiptsPref() {
  try { return localStorage.getItem('cfw-send-read-receipts') !== '0'; } catch (_) { return true; }
}
function applyDesktopReadReceiptsUI(enabled) {
  const btn = $('readReceiptToggle');
  if (btn) btn.setAttribute('aria-checked', enabled ? 'true' : 'false');
}
function toggleDesktopReadReceipts() {
  const next = !getDesktopSendReadReceiptsPref();
  try { localStorage.setItem('cfw-send-read-receipts', next ? '1' : '0'); } catch (_) {}
  applyDesktopReadReceiptsUI(next);
  toast(next ? '已开启发送已读回执' : '已关闭发送已读回执（仍发送端到端送达回执）', 'ok');
}
function applyDesktopSystemPrefsUI(prefs) {
  const block = $('deskStartupSettingsBlock');
  const hasApi = !!(window.cfw && window.cfw.desktop && typeof window.cfw.desktop.getSystemPrefs === 'function');
  if (block) block.classList.toggle('hidden', !hasApi);
  const autoBtn = $('autoLaunchToggle');
  const minBtn = $('startMinimizedToggle');
  const shotBtn = $('screenshotShortcutToggle');
  if (autoBtn) autoBtn.setAttribute('aria-checked', prefs && prefs.autoLaunch ? 'true' : 'false');
  if (minBtn) minBtn.setAttribute('aria-checked', prefs && prefs.startMinimized ? 'true' : 'false');
  if (shotBtn) shotBtn.setAttribute('aria-checked', prefs && prefs.screenshotShortcut ? 'true' : 'false');
}
let _deskSystemPrefs = { autoLaunch: false, startMinimized: false, screenshotShortcut: false };
async function syncDesktopSystemPrefsUI() {
  const desktopApi = window.cfw && window.cfw.desktop;
  if (!desktopApi || typeof desktopApi.getSystemPrefs !== 'function') {
    applyDesktopSystemPrefsUI(_deskSystemPrefs);
    return _deskSystemPrefs;
  }
  try {
    const prefs = await desktopApi.getSystemPrefs();
    _deskSystemPrefs = {
      autoLaunch: Boolean(prefs && prefs.autoLaunch),
      startMinimized: Boolean(prefs && prefs.startMinimized),
      screenshotShortcut: Boolean(prefs && prefs.screenshotShortcut)
    };
  } catch (_) {}
  applyDesktopSystemPrefsUI(_deskSystemPrefs);
  return _deskSystemPrefs;
}
async function updateDesktopSystemPref(patch, toastMsg) {
  const desktopApi = window.cfw && window.cfw.desktop;
  if (!desktopApi || typeof desktopApi.setSystemPrefs !== 'function') {
    toast('当前运行环境不支持桌面系统启动设置', 'err');
    return;
  }
  const nextPatch = Object.assign({}, _deskSystemPrefs, patch || {});
  try {
    const saved = await desktopApi.setSystemPrefs(nextPatch);
    _deskSystemPrefs = {
      autoLaunch: Boolean(saved && saved.autoLaunch),
      startMinimized: Boolean(saved && saved.startMinimized),
      screenshotShortcut: Boolean(saved && saved.screenshotShortcut)
    };
    applyDesktopSystemPrefsUI(_deskSystemPrefs);
    if (saved && Object.prototype.hasOwnProperty.call(patch || {}, 'screenshotShortcut') && patch.screenshotShortcut && saved.shortcutApplied === false) {
      toast('全局截图快捷键（Alt+Shift+A）注册失败，可能已被其他应用占用', 'err');
      return;
    }
    if (toastMsg) toast(toastMsg, 'ok');
  } catch (err) {
    toast('保存桌面系统设置失败：' + (err && err.message || err), 'err');
  }
}
function toggleDesktopAutoLaunch() {
  const next = !_deskSystemPrefs.autoLaunch;
  updateDesktopSystemPref({ autoLaunch: next }, next ? '已开启开机自动启动' : '已关闭开机自动启动');
}
function toggleDesktopStartMinimized() {
  const next = !_deskSystemPrefs.startMinimized;
  updateDesktopSystemPref({ startMinimized: next }, next ? '已开启启动时最小化到托盘' : '已关闭启动时最小化到托盘');
}
function toggleDesktopScreenshotShortcut() {
  const next = !_deskSystemPrefs.screenshotShortcut;
  updateDesktopSystemPref({ screenshotShortcut: next }, next ? '已开启全局截图快捷发送（Alt+Shift+A）' : '已关闭全局截图快捷发送');
}
function toggleDesktopContentProtection() {
  let next = false;
  try { next = localStorage.getItem('cfw-content-protection') !== '1'; } catch (_) { next = true; }
  try { localStorage.setItem('cfw-content-protection', next ? '1' : '0'); } catch (_) {}
  applyDesktopContentProtectionUI(next);
  if (window.cfw && window.cfw.desktop && window.cfw.desktop.setContentProtection) {
    window.cfw.desktop.setContentProtection(next);
  }
  toast(next ? '已开启窗口内容保护（防截屏/录屏）' : '已关闭窗口内容保护', 'ok');
}

/* 本地恢复密码校验器：仅存本机，用于快速锁屏；首次建号时写入 */
async function desktopPasswordDigest(password, saltHex) {
  const data = new TextEncoder().encode(String(saltHex || '') + ':' + String(password || ''));
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
}
async function storeDesktopPasswordVerifier(password) {
  try {
    const salt = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
    const hash = await desktopPasswordDigest(password, salt);
    localStorage.setItem('cfw-local-password-verifier', JSON.stringify({ salt, hash }));
  } catch (_) {}
}
async function desktopPasswordConfigured() {
  try { const raw = localStorage.getItem('cfw-local-password-verifier'); const o = raw && JSON.parse(raw); return !!(o && o.hash); } catch (_) { return false; }
}
async function verifyDesktopPassword(pw) {
  try {
    const raw = localStorage.getItem('cfw-local-password-verifier');
    const o = raw && JSON.parse(raw);
    if (!o || !o.hash) return false;
    return (await desktopPasswordDigest(pw, o.salt)) === o.hash;
  } catch (_) { return false; }
}
function lockDesktopNow() {
  if (deskLocked) return;
  deskLocked = true;
  const ov = $('deskLockOverlay'); if (ov) ov.classList.remove('hidden');
  const hint = $('deskLockHint');
  const noPwBtn = $('deskLockNoPwBtn');
  const pwdInput = $('deskLockPwd');
  if (pwdInput) pwdInput.value = '';
  desktopPasswordConfigured().then(ok => {
    if (noPwBtn) noPwBtn.classList.toggle('hidden', ok);
    if (hint) hint.textContent = ok ? '输入本地恢复密码解锁' : '尚未设置本地密码，可一键解锁（建议先到「本机账户与备份」设置本地密码）';
    const focusEl = ok ? pwdInput : noPwBtn;
    if (focusEl) focusEl.focus();
  });
}
function hideDeskLock() { deskLocked = false; const ov = $('deskLockOverlay'); if (ov) ov.classList.add('hidden'); }
async function unlockDesktopNow() {
  const input = $('deskLockPwd');
  const pw = input ? (input.value || '') : '';
  if (!pw) { toast('请输入本地恢复密码', 'err'); return; }
  if (!(await verifyDesktopPassword(pw))) { toast('密码不正确，请重试', 'err'); return; }
  hideDeskLock();
  toast('已解锁', 'ok');
}
function unlockDesktopWithoutPassword() {
  hideDeskLock();
  toast('已解锁；建议先设置本地恢复密码后再使用快速锁屏', 'ok');
}

/* 纯本地用户级黑名单（严格本机 localStorage，不上传服务端） */
let blockedPeers = {};
function isPeerBlocked(fpOrKey) {
  const key = String(fpOrKey || '');
  if (!key || !blockedPeers) return false;
  return !!blockedPeers[key];
}
function loadDesktopBlocklist() {
  try { const raw = localStorage.getItem('cfw-blocked-peers'); blockedPeers = raw ? (JSON.parse(raw) || {}) : {}; }
  catch (_) { blockedPeers = {}; }
}
function persistDesktopBlocklist() {
  try { localStorage.setItem('cfw-blocked-peers', JSON.stringify(blockedPeers || {})); } catch (_) {}
}
function blockDesktopPeer(keyOrFp) {
  const f = friend(keyOrFp) || (friends || []).find(x => x && (x.fp === keyOrFp || friendId(x) === keyOrFp));
  if (!f || !f.fp) { toast('仅支持拉黑真实联系人', 'err'); return; }
  const fp = String(f.fp);
  if (blockedPeers[fp]) { toast('该联系人已在黑名单中', 'ok'); return; }
  blockedPeers[fp] = { fp, nick: String(f.cloudNick || f.name || fp.slice(0, 8)), at: Date.now() };
  // 静默清理该联系人的待处理好友请求
  if (Array.isArray(window.__deskPendingFriendReqs)) {
    window.__deskPendingFriendReqs = window.__deskPendingFriendReqs.filter(r => String(r && r.fp) !== fp);
  }
  persistDesktopBlocklist();
  renderDesktopBlocklist();
  if (currentPage === 'contacts') renderContactsPage();
  renderSessions();
  toast('已拉黑「' + (f.cloudNick || f.name) + '」，其消息与来电将被静默忽略', 'ok');
}
function unblockDesktopPeer(fp) {
  const key = String(fp || '');
  if (blockedPeers && blockedPeers[key]) delete blockedPeers[key];
  persistDesktopBlocklist();
  renderDesktopBlocklist();
  renderSessions();
  if (currentPage === 'contacts') renderContactsPage();
  toast('已解除拉黑', 'ok');
}
function renderDesktopBlocklist() {
  const box = $('deskBlocklistBox');
  if (!box) return;
  const list = Object.values(blockedPeers || {});
  if (!list.length) { box.innerHTML = '<div class="hint mut">尚未拉黑任何联系人。</div>'; return; }
  box.innerHTML = list.sort((a, b) => (b.at || 0) - (a.at || 0)).map(e => (
    '<div class="blocklist-item"><div class="bi-meta"><div class="bi-name">' + esc(e.nick || e.fp.slice(0, 10))
    + '</div><div class="bi-sub">' + esc(String(e.fp).slice(0, 18)) + '…</div></div>'
    + '<button class="btn-mini" onclick="unblockDesktopPeer(\'' + esc(e.fp) + '\')">解除拉黑</button></div>'
  )).join('');
}

/* TOFU 公钥变更：新旧指纹并排对比 */
let tofuCompareFp = null;
async function renderTofuCompare(fp) {
  const panel = $('tofuComparePanel');
  if (!panel) return;
  const f = friend(fp) || (friends || []).find(x => x && x.fp === fp);
  if (!f || !f.pubAlert) { panel.classList.add('hidden'); panel.innerHTML = ''; tofuCompareFp = null; return; }
  const oldKey = f.pubAlert.oldKey || f.pinnedPub || '';
  const newKey = f.pubAlert.newKey || '';
  let oldFp = '—', newFp = '—';
  try { if (oldKey) oldFp = await fingerprintFromPub(oldKey); } catch (_) {}
  try { if (newKey) newFp = await fingerprintFromPub(newKey); } catch (_) {}
  panel.innerHTML = '<div class="tofu-title">⚠️ 公钥指纹变更对比</div>'
    + '<div class="tofu-cols"><div class="tofu-col"><h4>旧钉扎指纹</h4><code>' + esc(oldFp) + '</code></div>'
    + '<div class="tofu-col"><h4>当前新指纹</h4><code>' + esc(newFp) + '</code></div></div>'
    + '<div class="tofu-note">常见原因：对方更换新设备未恢复备份；若对方未换机，则可能存在服务器中间人篡改，请线下核对指纹后再信任。</div>';
  panel.classList.remove('hidden');
}
function toggleTofuCompare(fp) {
  const panel = $('tofuComparePanel');
  if (!panel) return;
  if (tofuCompareFp === fp && !panel.classList.contains('hidden')) {
    panel.classList.add('hidden'); tofuCompareFp = null; return;
  }
  tofuCompareFp = fp;
  renderTofuCompare(fp);
}
loadDesktopBlocklist();

/* ================= 联系人右键菜单（聊天/通讯录共用） ================= */
function openContextMenu(e,n){
  const f=friend(n),menu=$('contactContext');
  if(!f||!menu)return;
  contextTarget=friendId(f);
  const s=sessionFor(contextTarget);
  const pin=menu.querySelector('[data-context-action="pin"] span');
  const mute=menu.querySelector('[data-context-action="mute"] span');
  if(pin)pin.textContent=s&&s.pinned?'取消置顶':'置顶会话';
  if(mute)mute.textContent=isDesktopFriendMuted(f)?'取消免打扰':'设置免打扰';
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
  if(action==='block'){blockDesktopPeer(key);return}
  if(action==='remove'){
    removeDesktopContact(key);
  }
}
document.querySelectorAll('#contactContext [data-context-action]').forEach(btn=>btn.addEventListener('click',ev=>{ev.stopPropagation();contextAction(btn.dataset.contextAction)}));

/* ================= 添加联系人 / 自举（发布 / 取消，严格限定云端工作区） ================= */
function openAddContact(){
  if(!me){toast('请先完成本机账号向导','err');return}
  const ws=activeWorkspace();
  const s=curSrv();
  if(!ws||ws.kind!=='cloud'||!s){toast('本地账户不直连云端注册表；请先点击左侧「＋」接入或切换至一个云端服务器','err');return}
  const t=$('addBootTitle');if(t)t.textContent=s.bootstrapped?'修改公开名片':'公开名片';
  const banner=$('addBootActiveBanner'),sub=$('addBootActiveSub');
  if(banner){
    banner.classList.toggle('hidden',!s.bootstrapped);
    if(sub)sub.textContent='当前马甲「'+(ws.cloudNick||s.cloudNick||'当前账户')+'」公开可被搜索';
  }
  openModal('m-add-contact');
}
function chooseAddMode(mode){
  closeModal('m-add-contact');
  if(mode==='search'){openFind();return}
  openBootstrapDialog();
}
function openBootstrapDialog(){
  const ws=activeWorkspace(),s=curSrv();
  if(!ws||ws.kind!=='cloud'||!s){toast('请先切换至云端服务器工作区','err');return}
  // 铁律 1：云端自举弹窗绝不预填 localNick
  $('bootNick').value=(ws.cloudNick||s.cloudNick||'');
  $('bootVc').value=(ws.vc||s.vc||'');
  const active=!!s.bootstrapped,cancel=$('bootCancel'),publish=$('bootPublish');
  if(cancel)cancel.classList.toggle('hidden',!active);
  if(publish)publish.innerHTML='<svg class="ic"><use href="#i-radio"/></svg>'+(active?'更新公开名片':'发布公开名片');
  openModal('m-boot');
}
async function cancelBootstrap(){
  const ws=activeWorkspace(),s=curSrv();if(!s||!me.code)return;
  try{
    await api('/unbootstrap',{method:'POST',body:JSON.stringify({code:me.code})});
    s.bootstrapped=false;if(ws&&ws.kind==='cloud')ws.bootstrapped=false;me.bootstrapped=false;
    renderIdentity();renderContactsSidebar();updateContactsHeaderAction();persistState();closeModal('m-boot');closeModal('m-add-contact');toast('已设为私密：你在 '+s.name+' 上不再可被搜到','ok');
  }catch(err){
    if(err&&err.message==='unknown code'&&Number.isInteger(me.cur)&&me.cur>=0){
      try{
        await connectServer(me.cur);
        const repaired=curSrv();
        if(repaired)repaired.bootstrapped=false;
        if(ws&&ws.kind==='cloud')ws.bootstrapped=false;
        me.bootstrapped=false;
        renderIdentity();renderContactsSidebar();updateContactsHeaderAction();persistState();closeModal('m-boot');closeModal('m-add-contact');
        toast('云端身份已失效，已修复本机状态；请重新发布公开名片','ok');
        return;
      }catch(repairError){err=repairError}
    }
    toast('设为私密失败：'+err.message,'err')
  }
}
async function onBootClick(){
  const ws=activeWorkspace(),s=curSrv();
  if(!ws||ws.kind!=='cloud'||!s){toast('请先切换至云端服务器工作区','err');return}
  if(!me.code){openCloudJoinModal(s.url,s.name);return}
  openBootstrapDialog();
}
async function doBootstrap(){
  const ws=activeWorkspace(),s=curSrv();if(!ws||ws.kind!=='cloud'||!s)return;
  const nick=$('bootNick').value.trim(),vc=$('bootVc').value.trim();
  if(nick.length<2||nick.length>16){toast('云端昵称需要 2–16 个字符','err');return}
  closeModal('m-boot');
  toast('正在向 '+s.name+' 发布云端昵称「'+nick+'」…');
  try{
    const d=await api('/bootstrap',{method:'POST',body:JSON.stringify({code:me.code,nick,vc})});
    s.cloudNick=nick;s.vc=vc;s.code=me.code;s.bootstrapped=true;
    ws.cloudNick=nick;ws.vc=vc;ws.code=me.code;ws.bootstrapped=true;
    me.vc=vc;me.bootstrapped=true;
    // 铁律 1：绝不将云端昵称写入 me.localNick 或覆盖本地 identity.nick
    renderIdentity();
    renderServers();
    renderContactsSidebar();
    updateContactsHeaderAction();
    persistState();
    toast('公开名片已发布：在 '+s.name+' 上以云端马甲「'+nick+'」公开'+(d.hasVc?'（需凭验证码加你）':'（未设验证码，任何人可加）'),'ok');
  }catch(err){
    toast('发布公开名片失败：'+(err.message==='nick already in use'?'这个昵称已被占用，请换一个':err.message),'err');
  }
}

/* ================= 会话与聊天 ================= */
const DESKTOP_MSG_PLACEHOLDER='输入消息，支持 Markdown 与代码块…';
function getDesktopMsgPlaceholder(){
  return typeof tDesk==='function'?tDesk('chat.placeholder',DESKTOP_MSG_PLACEHOLDER):DESKTOP_MSG_PLACEHOLDER;
}
let __deskTypingSentAt=0;
const __deskPeerTypingTimers={};
const __deskPeerTypingState={};
let chatPinnedToBottom=true;
let chatScrollUnread=0;
function resizeDesktopMsgInput(){
  const el=$('msgInput');if(!el)return;
  el.style.height='auto';
  const maxH=132;
  const h=Math.min(el.scrollHeight,maxH);
  el.style.height=(h>0?h:36)+'px';
  el.style.overflowY=el.scrollHeight>maxH?'auto':'hidden';
}
let __deskDraftPersistTimer=null;
function scheduleDesktopDraftPersist(){
  if(!me||!(window.cfw&&window.cfw.appstore))return;
  if(__deskDraftPersistTimer)clearTimeout(__deskDraftPersistTimer);
  __deskDraftPersistTimer=setTimeout(()=>{
    __deskDraftPersistTimer=null;
    persistState();
  },250);
}
function saveDesktopSessionDraft(key){
  if(!key||!sessions[key])return;
  const inp=$('msgInput');
  const val=inp?inp.value:'';
  const MS=window.CFWMultiSync;
  let changed=false;
  if(MS&&typeof MS.applySessionDraft==='function'){
    changed=MS.applySessionDraft(sessions[key],val,window.__desktopReplyTo||null,Date.now());
  }else{
    const prevDraft=sessions[key].draft||'';
    const nextDraft=(val&&val.trim())?val:'';
    const prevReply=sessions[key].replyDraft?JSON.stringify(sessions[key].replyDraft):'';
    const nextReply=window.__desktopReplyTo?JSON.stringify({...window.__desktopReplyTo}):'';
    changed=prevDraft!==nextDraft||prevReply!==nextReply;
    if(nextDraft){sessions[key].draft=nextDraft;if(changed||!sessions[key].draftAt)sessions[key].draftAt=Date.now();}
    else{delete sessions[key].draft;delete sessions[key].draftAt;}
    if(window.__desktopReplyTo)sessions[key].replyDraft={...window.__desktopReplyTo};
    else delete sessions[key].replyDraft;
  }
  if(changed)scheduleDesktopDraftPersist();
}
function onDesktopMsgKeydown(e){
  if(!e)return;
  if(typeof handleDesktopMentionKeydown==='function'&&handleDesktopMentionKeydown(e))return;
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){
    e.preventDefault();
    send();
  }
}
function onDesktopMsgInput(){
  resizeDesktopMsgInput();
  const val=$('msgInput')?.value||'';
  if(typeof updateBotPrivacyBanner==='function')updateBotPrivacyBanner(val);
  if(typeof updateDesktopMentionPopup==='function')updateDesktopMentionPopup();
  if(!current)return;
  if(sessions[current]){
    const MS=window.CFWMultiSync;
    let changed=false;
    if(MS&&typeof MS.applySessionDraft==='function'){
      changed=MS.applySessionDraft(sessions[current],val,window.__desktopReplyTo!==undefined?window.__desktopReplyTo:undefined,Date.now());
    }else{
      const prevDraft=sessions[current].draft||'';
      const nextDraft=(val&&val.trim())?val:'';
      changed=prevDraft!==nextDraft;
      if(nextDraft){sessions[current].draft=nextDraft;if(changed||!sessions[current].draftAt)sessions[current].draftAt=Date.now();}
      else{delete sessions[current].draft;delete sessions[current].draftAt;}
    }
    if(changed)scheduleDesktopDraftPersist();
  }
  const f=friend(current);
  if(!f||!f.real||f.group||!f.fp||!window.NET)return;
  const now=Date.now();
  if(now-__deskTypingSentAt<2500)return;
  __deskTypingSentAt=now;
  NET.sendTo(f.fp,{t:'typing'}).catch(()=>{});
}
function isMessagesAtBottom(box){
  return !box||(box.scrollHeight-box.scrollTop-box.clientHeight<72);
}
function updateScrollBottomBtn(){
  const btn=$('scrollBottomBtn'),badge=$('scrollBottomBadge');
  if(!btn)return;
  const show=!!(current&&!chatPinnedToBottom);
  btn.classList.toggle('hidden',!show);
  if(badge){
    if(show&&chatScrollUnread>0){
      badge.textContent=chatScrollUnread>99?'99+':String(chatScrollUnread);
      badge.classList.remove('hidden');
    }else{
      badge.textContent='';
      badge.classList.add('hidden');
    }
  }
}
function bindMessagesScroll(){
  const box=$('messages');
  if(!box||box._cfwScrollBound)return;
  box._cfwScrollBound=true;
  let scrollEndTimer=null;
  const checkAutoPage=()=>{
    if(!current||!sessions[current]||window.__desktopChatSearch||box._cfwAutoPaging)return;
    const win=typeof getDesktopWindowState==='function'?getDesktopWindowState(current,(sessions[current].msgs||[]).length):null;
    if(!win)return;
    if(box.scrollTop<=48&&win.hiddenBefore>0){
      box._cfwAutoPaging=true;
      try{loadEarlierMsgs();}finally{setTimeout(()=>{box._cfwAutoPaging=false;},60);}
    }else if(win.hiddenAfter>0&&(box.scrollHeight-box.scrollTop-box.clientHeight)<=48){
      box._cfwAutoPaging=true;
      try{if(typeof loadNewerMsgs==='function')loadNewerMsgs();}finally{setTimeout(()=>{box._cfwAutoPaging=false;},60);}
    }
  };
  box.addEventListener('scroll',()=>{
    const atBottom=isMessagesAtBottom(box);
    chatPinnedToBottom=atBottom;
    if(atBottom)chatScrollUnread=0;
    updateScrollBottomBtn();
    clearTimeout(scrollEndTimer);
    scrollEndTimer=setTimeout(checkAutoPage,120);
  },{passive:true});
  if('onscrollend' in box){
    box.addEventListener('scrollend',()=>{
      clearTimeout(scrollEndTimer);
      checkAutoPage();
    },{passive:true});
  }
}
function scrollDesktopMessagesToBottom(){
  const box=$('messages');if(!box)return;
  chatPinnedToBottom=true;
  chatScrollUnread=0;
  if(current&&sessions[current]&&typeof resetDesktopWindowToLatest==='function'){
    const allMsgs=sessions[current].msgs||[];
    const curWin=sessionRenderWindow[current];
    if(curWin&&typeof curWin==='object'&&curWin.hiddenAfter>0){
      resetDesktopWindowToLatest(current,allMsgs.length);
      renderMessages({scrollMode:'bottom'});
      return;
    }
  }
  box.scrollTo({top:box.scrollHeight,behavior:desktopPrefersReducedMotion()?'auto':'smooth'});
  updateScrollBottomBtn();
}
function renderChatStatusBanner(){
  const el=$('chatStatusBanner');if(!el)return;
  if(!current){el.classList.add('hidden');el.innerHTML='';return;}
  const f=friend(current);
  if(!f){el.classList.add('hidden');el.innerHTML='';return;}
  if(f.pubAlert){
    el.className='chat-status-banner warn';
    el.innerHTML=`<span class="csb-text">⚠️ 安全警报：对方加密公钥发生异常变更（防魔改服 MITM，已阻断自动替换），请核验指纹后决定</span><button type="button" class="csb-btn" onclick="toggleTofuCompare('${esc(f.fp)}')">查看新旧指纹对比</button><button type="button" class="csb-btn" onclick="trustDesktopChangedPeerKey('${esc(f.fp)}')">已核验·信任新公钥</button><button type="button" class="csb-btn" onclick="dismissDesktopChangedPeerKey('${esc(f.fp)}')">拒绝变更</button>`;
    return;
  }
  if(typeof isDemoFriend==='function'&&isDemoFriend(f)){
    const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
    el.className='chat-status-banner info';
    el.innerHTML=`<span class="csb-text">${esc(isEn?'Demo chat (local preview) — feel free to send test messages here.':'这是本地示例对话，可直接发消息体验聊天与加密交互。')}</span><button type="button" class="csb-btn" onclick="clearDemoSessions()">${esc(isEn?'Clear Demo Chats':'清空示例会话')}</button>`;
    return;
  }
  if(f.group&&window.CFWGroupProtocol&&typeof CFWGroupProtocol.isMemberMuted==='function'){
    const selfMute=CFWGroupProtocol.isMemberMuted(f,me&&me.fp||'');
    if(selfMute&&selfMute.muted){
      el.className='chat-status-banner warn';
      el.innerHTML=`<span class="csb-text">🔇 ${esc(typeof formatDesktopMuteNotice==='function'?formatDesktopMuteNotice(selfMute):'你已被禁言，暂时无法发送消息')}</span>`;
      return;
    }
  }
  if(!f.group&&(f.removedByPeer||f.friendState==='removed')){
    el.className='chat-status-banner warn';
    el.innerHTML=`<span class="csb-text">⚠️ 对方已将你移出好友列表，消息可能无法送达（如需继续联系请重新搜索添加）</span>`;
    return;
  }
  if(!f.group&&f.friendState==='pending_ack'){
    el.className='chat-status-banner info';
    el.innerHTML=`<span class="csb-text">⏳ 已向对方发送好友验证，等待对方上线同步确认</span><button type="button" class="csb-btn" onclick="resendFriendAdd('${esc(friendId(f))}')">重新发送验证</button>`;
    return;
  }
  if(!f.group&&f.localInviteState==='pending_in'){
    el.className='chat-status-banner info';
    el.innerHTML=`<span class="csb-text">🔐 对方邀请升级为本地 P2P 好友（同意后将互换本地昵称并开启加密直连）</span><button type="button" class="csb-btn" onclick="acceptDesktopLocalPromote('${esc(f.fp)}')">同意并建立本地 P2P</button><button type="button" class="csb-btn" onclick="rejectDesktopLocalPromote('${esc(f.fp)}')">暂不升级</button>`;
    return;
  }
  if(!f.group&&f.localInviteState==='pending_out'){
    el.className='chat-status-banner info';
    el.innerHTML=`<span class="csb-text">⏳ 已向对方发出本地 P2P 好友邀请，等待对方同意（同意前不会泄露本地昵称与直连信息）</span><button type="button" class="csb-btn" onclick="cancelDesktopLocalPromote('${esc(f.fp)}')">撤回邀请</button>`;
    return;
  }
  const ws=activeWorkspace();
  const isCloud=!!(ws&&ws.kind==='cloud');
  const wsOpen=!!(window.NET&&NET.signalWs&&NET.signalWs.readyState===WebSocket.OPEN&&NET.relayWs&&NET.relayWs.readyState===WebSocket.OPEN);
  const curWsId=(ws&&ws.id)||'local';
  const queuedCount=(outbox||[]).filter(t=>t&&t.fp===f.fp&&(!t.wsId||t.wsId===curWsId)&&!t.paused&&!t._awaitingAck&&(t.kind==='message'||t.kind==='attachment'||t.kind==='group-message')).length;
  const dcOpen=!!(window.NET&&NET.peers&&NET.peers[f.fp]&&NET.peers[f.fp].dc&&NET.peers[f.fp].dc.readyState==='open');
  if(isCloud&&me&&me.code&&!wsOpen){
    const inGrace=desktopNetState.wsId===curWsId&&(desktopNetState.graceUntil>Date.now()||desktopNetState.phase==='switching'||desktopNetState.phase==='connecting');
    const isTimeout=desktopNetState.wsId===curWsId&&desktopNetState.phase==='timeout';
    if(inGrace){
      el.className='chat-status-banner info';
      el.innerHTML=`<span class="csb-text">${esc(desktopNetState.message||'正在连接云端服务器…')}</span>`;
      return;
    }
    el.className='chat-status-banner warn';
    const label=isTimeout
      ?`服务器加载超时${queuedCount?'（本地暂存 '+queuedCount+' 条待发）':''}`
      :`服务器连接已断开，正在重连…${queuedCount?'（本地暂存 '+queuedCount+' 条待发）':''}`;
    el.innerHTML=`<span class="csb-text">${esc(label)}</span><button type="button" class="csb-btn" onclick="if(me&&me.cur>=0){connectServer(me.cur,{silentSwitch:true});}else if(window.NET&&NET.resume){NET.resume();}">立即重试</button>`;
    return;
  }
  if(!f.group&&!f.online&&!dcOpen){
    el.className='chat-status-banner info';
    const qTxt=queuedCount?`（本地队列 ${queuedCount} 条待发）`:'';
    el.innerHTML=`<span class="csb-text">对方当前离线 · 消息将暂存本地队列，对方上线自动发送${esc(qTxt)}</span>`;
    return;
  }
  el.classList.add('hidden');
  el.innerHTML='';
}
function highlightChatText(rawText,query){
  const text=String(rawText??'');
  const q=String(query||'').trim();
  if(!q)return esc(text);
  const lower=text.toLowerCase(),ql=q.toLowerCase();
  let out='',pos=0,idx;
  while((idx=lower.indexOf(ql,pos))!==-1){
    out+=esc(text.slice(pos,idx))+'<mark class="chat-hit">'+esc(text.slice(idx,idx+q.length))+'</mark>';
    pos=idx+q.length;
  }
  out+=esc(text.slice(pos));
  return out;
}
function formatGapTime(ts,fallback){
  if(fallback&&fallback!=='—')return fallback;
  if(!ts||!Number.isFinite(Number(ts)))return '';
  const d=new Date(Number(ts));
  return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');
}
function desktopDateLabel(ts){
  if(!ts||!Number.isFinite(Number(ts)))return null;
  const d=new Date(Number(ts)),now=new Date();
  const k=x=>`${x.getFullYear()}-${x.getMonth()+1}-${x.getDate()}`;
  const dk=k(d),nk=k(now);
  if(dk===nk)return '今天';
  const yest=new Date(now.getFullYear(),now.getMonth(),now.getDate()-1);
  if(dk===k(yest))return '昨天';
  return (d.getMonth()+1)+'月'+d.getDate()+'日';
}
function desktopDayKey(ts){
  if(!ts||!Number.isFinite(Number(ts)))return '';
  const d=new Date(Number(ts));
  return `${d.getFullYear()}-${d.getMonth()+1}-${d.getDate()}`;
}
function renderChatHeaderSub(){
  const f=friend(current),signEl=$('peerSign');
  if(!f||!signEl)return;
  if(__deskPeerTypingState[current]){
    signEl.innerHTML='正在输入<span class="typing-dots" aria-hidden="true"><i></i><i></i><i></i></span>';
    signEl.classList.add('typing-live');
  }else{
    signEl.classList.remove('typing-live');
    if(f.group){
      const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
      if(typeof isDemoFriend==='function'&&isDemoFriend(f)){
        signEl.textContent=isEn?'Local demo group · ready to test messaging':'离线示例群聊 · 可直接发消息体验';
      }else{
        signEl.textContent=f.announcement?((isEn?'Notice: ':'公告：')+f.announcement):(isEn?'E2E Encrypted Group · Host Sync Mode':'端到端加密群聊 · 主持人同步模式');
      }
    }else{
      const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
      signEl.textContent=(f.space&&f.space.sign)?f.space.sign:(isEn?'End-to-End Encrypted Channel':'端到端加密通道');
    }
  }
}
function openSession(n){
  const f=friend(n),key=sessionKey(n);
  if(!f||!sessions[key])return;
  if(f.group&&typeof normalizeDesktopGroup==='function')normalizeDesktopGroup(f);
  if(current&&current!==key&&sessions[current])saveDesktopSessionDraft(current);
  if(typeof exitBatchSelectMode==='function'&&batchSelectMode)exitBatchSelectMode({skipRender:true});
  current=key;
  if(typeof resetDesktopWindowToLatest==='function')resetDesktopWindowToLatest(key,(sessions[key].msgs||[]).length);
  else if(typeof sessionRenderWindow==='object'&&sessionRenderWindow)sessionRenderWindow[key]=50;
  chatPinnedToBottom=true;
  chatScrollUnread=0;
  if(typeof sweepExpiredBurnMessages==='function')sweepExpiredBurnMessages();
  if(typeof armUnstartedBurnMessages==='function')armUnstartedBurnMessages(key);
  if(typeof closeDesktopMentionPopup==='function')closeDesktopMentionPopup();
  const unreadIds=(sessions[key].msgs||[]).filter(m=>m.who==='them'&&!m.read&&m.mid).map(m=>m.mid);
  const hadUnread=Number(sessions[key].unread||0)>0||unreadIds.length>0||(sessions[key].msgs||[]).some(m=>m&&m.mentionUnread);
  sessions[key].unread=0;
  (sessions[key].msgs||[]).forEach(m=>{if(m.who==='them')m.read=true;if(m.mentionUnread)m.mentionUnread=false;});
  if(hadUnread)persistState();
  $('chatEmpty').classList.add('hidden');$('chatBox').classList.remove('hidden');
  $('peerName').textContent=f.name;
  setAvatar($('peerHeadAv'),f,f.name);
  renderChatHeaderSub();
  hidePeerCard();
  const inp=$('msgInput');
  if(inp){
    inp.disabled=false;
    inp.placeholder=getDesktopMsgPlaceholder();
    inp.value=sessions[key].draft||'';
    resizeDesktopMsgInput();
    if(typeof updateBotPrivacyBanner==='function')updateBotPrivacyBanner(inp.value);
  }
  if(sessions[key].replyDraft){
    window.__desktopReplyTo={...sessions[key].replyDraft};
    const strip=$('replyStrip'),txt=$('replyStripText');
    if(strip&&txt){txt.textContent='回复 '+(window.__desktopReplyTo.nick||'')+'：'+(window.__desktopReplyTo.preview||'');strip.classList.remove('hidden');}
  }else{
    clearDesktopReply();
  }
  renderBadge();renderMessages({scrollMode:'bottom'});renderSessions();renderWorkspaceRail();
  if(typeof syncBurnTimerForCurrentSession==='function')syncBurnTimerForCurrentSession();
  $('connLog').classList.add('hidden');
  renderChatStatusBanner();
  if(typeof renderGroupAnnouncementBar==='function')renderGroupAnnouncementBar();
  updateScrollBottomBtn();
  if(typeof updateDesktopMentionJumpBtn==='function')updateDesktopMentionJumpBtn();
  if(f.real&&unreadIds.length&&window.NET)sendReadReceiptReliable(f.fp,unreadIds);
  if(hadUnread&&typeof emitDesktopSelfReadSync==='function')emitDesktopSelfReadSync(activeWorkspace(),f,sessions[key],unreadIds);
  if(f.real&&!f.group)refreshPeerPresenceNow().catch(()=>{});
  if(f.group&&typeof syncGroupLedger==='function')syncGroupLedger(f,{force:false}).catch(()=>{});
}
let __desktopMuteExpireTimer=null;
function formatDesktopMuteNotice(muteInfo){
  const base=tDesk('group.mutedNotice','你已被禁言，暂时无法发送消息');
  if(muteInfo&&Number(muteInfo.until)>0){
    const untilStr=new Date(Number(muteInfo.until)).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
    return base+' · '+tDesk('group.mutedUntil','禁言至 {time}',{time:untilStr});
  }
  return base;
}
function formatMeetingPillLabel(meeting){
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  if(!meeting)return '';
  if(!isEn){
    const raw=String(meeting.label||'').replace(/梁山会议/g,'主持人同步').replace(/梁山/g,'主持人');
    return (meeting.mode==='cloud'?'☁️ ':'')+raw;
  }
  let base='';
  if(meeting.mode==='disbanded')base='Group Disbanded';
  else if(meeting.mode==='cloud')base='☁️ '+tDesk('group.cloudLedger','Cloud Sync Ledger');
  else if(meeting.mode==='meeting')base='Host Sync Active'+(meeting.onlineHosts&&meeting.onlineHosts.length?' ('+meeting.onlineHosts.length+')':'');
  else base='Waiting for Host';
  if(meeting.muted)base+=' · 🔇 '+tDesk('group.mutedBadge','Muted');
  return base;
}
function renderGroupMeetingBar(){
  if(__desktopMuteExpireTimer){clearTimeout(__desktopMuteExpireTimer);__desktopMuteExpireTimer=null;}
  const f=current?friend(current):null;
  const pill=$('grpMeetingPill'),inp=$('msgInput'),sendBtn=$('sendBtn');
  if(!f||!f.group){
    if(pill){pill.classList.add('hidden');pill.textContent='';}
    if(inp){inp.disabled=false;inp.placeholder=getDesktopMsgPlaceholder();}
    if(sendBtn)sendBtn.disabled=false;
    return null;
  }
  if(typeof normalizeDesktopGroup==='function')normalizeDesktopGroup(f);
  const GP=window.CFWGroupProtocol;
  const meeting=GP?GP.computeMeetingState(f,{
    onlineFps:typeof getOnlinePeerFpSet==='function'?getOnlinePeerFpSet():new Set([me&&me.fp].filter(Boolean)),
    cloudLedgerAvailable:typeof hasActiveMod==='function'?hasActiveMod('offline-mailbox'):false,
    myFp:me&&me.fp||''
  }):{active:true,mode:'meeting',canSend:true,muted:false,muteInfo:{muted:false,until:null,remainingSec:0},onlineHosts:[],label:'开会中'};
  const inRoster=GP?!!GP.getMemberRole(f,me&&me.fp||''):!f.kicked;
  if(pill){
    pill.classList.remove('hidden');
    pill.className='grp-meeting-pill '+(meeting.muted?'muted':(meeting.mode||'meeting'));
    pill.textContent=formatMeetingPillLabel(meeting);
  }
  const locked=!inRoster||f.disbanded||!meeting.canSend;
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  if(inp){
    inp.disabled=locked;
    if(f.disbanded)inp.placeholder=isEn?'Group disbanded — read-only history':'群聊已解散，仅可查看历史消息';
    else if(!inRoster)inp.placeholder=isEn?'You are no longer in this group':'你已不在该群聊中';
    else if(meeting.muted)inp.placeholder='🔇 '+formatDesktopMuteNotice(meeting.muteInfo);
    else if(!meeting.canSend)inp.placeholder=isEn?'Quiet mode · waiting for a meeting host to come online…':'休会肃静中 · 等待群主/管理员/主持人上线开会…';
    else inp.placeholder=getDesktopMsgPlaceholder();
  }
  if(sendBtn)sendBtn.disabled=locked;
  if(meeting.muted&&meeting.muteInfo&&meeting.muteInfo.remainingSec>0){
    const delay=Math.min(2147483000,(Number(meeting.muteInfo.remainingSec)+1)*1000);
    __desktopMuteExpireTimer=setTimeout(()=>{
      __desktopMuteExpireTimer=null;
      renderGroupMeetingBar();
      renderChatStatusBanner();
      if($('m-group-manage')&&!$('m-group-manage').classList.contains('hidden'))renderGroupManageModal();
    },delay);
  }
  return meeting;
}
function renderBadge(){
  const f=friend(current),b=$('peerBadge');
  if(!f||!b)return;
  const ws=activeWorkspace();
  const isLocal=!ws||ws.kind==='local';
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  const voiceBtn=$('btnVoiceCall'),videoBtn=$('btnVideoCall');
  const canCall=!!(f.real&&!f.group&&window.NET&&NET.canP2PCall&&NET.canP2PCall(f.fp));
  [voiceBtn,videoBtn].forEach(el=>{if(el){el.style.opacity=canCall?'1':'.35';el.title=canCall?(el===videoBtn?'P2P 加密视频通话':'P2P 加密语音通话'):'云端联系人仅中继防漏 IP，加入本地账户后可发起 P2P 音视频通话';}});
  const grpBtn=$('btnGroupManage');
  if(grpBtn)grpBtn.classList.toggle('hidden',!f.group);
  if(typeof updateModComposerButtons==='function')updateModComposerButtons();
  const e2eEl=$('peerE2eBtn')||document.querySelector('#chatBox .e2e');
  if(e2eEl){
    e2eEl.title=f.group
      ?'群聊端到端单密文多信封加密：服务器仅见密文 · 点击查看群资料'
      :'端到端加密（X25519 + AES-256-GCM）：服务器无法解密内容 · 点击核对对方公钥指纹';
  }
  if(f.group){
    if(typeof normalizeDesktopGroup==='function')normalizeDesktopGroup(f);
    const rosterCount=f.roster?Object.keys(f.roster).length:(f.members.length+1);
    b.textContent=isEn?(tDesk('contacts.groups','Group')+' · '+rosterCount):('群聊 · '+rosterCount+' 人');
    b.className='badge direct';
    b.title='群聊会话：单密文多信封端到端加密';
    renderGroupMeetingBar();
    renderChatStatusBanner();
    if(typeof renderGroupAnnouncementBar==='function')renderGroupAnnouncementBar();
    return;
  }
  renderGroupMeetingBar();
  if(typeof renderGroupAnnouncementBar==='function')renderGroupAnnouncementBar();
  const dcOpen=!!(window.NET&&NET.peers&&NET.peers[f.fp]&&NET.peers[f.fp].dc&&NET.peers[f.fp].dc.readyState==='open');
  if(isLocal){
    if(dcOpen){
      b.textContent=isEn?'Online · P2P Direct':'在线 · P2P 直连';b.className='badge direct';
      b.title='已建立 P2P 直连：消息与文件在设备间端到端加密直传，不经过中继服务器';
    }else if(f.online){
      b.textContent=isEn?'Online · P2P':'在线 · P2P 通道';b.className='badge direct';
      b.title='本地信任好友在线：优先使用 P2P 加密直连通道';
    }else{
      b.textContent=(isEn?'Offline · ':'离线 · 上次 ')+f.lastSeen;b.className='badge off';
      b.title='对方当前离线：消息将暂存本地队列，对方上线后自动加密发送';
    }
    renderChatStatusBanner();
    return;
  }
  if(!f.online){
    b.textContent=(isEn?'Offline · ':'离线 · 上次 ')+f.lastSeen;b.className='badge off';
    b.title='对方当前离线：消息将暂存本地队列，对方上线后自动发送';
  }else if(f.mode==='relay'){
    b.textContent=isEn?'Online · Encrypted Relay':'在线 · 经服务器中转（仍加密）';b.className='badge relay';
    b.title='云端加密中继模式：隐藏双方真实 IP，服务器仅转发密文；如需 P2P 直连可在通讯录「加入本地账户」';
  }else{
    b.textContent=isEn?'Online · P2P Direct':'在线 · P2P 直连';b.className='badge direct';
    b.title='已建立 P2P 加密直连：端到端加密传输';
  }
  renderChatStatusBanner();
}
const MSG_TAIL_SVG='<svg class="msg-tail" viewBox="0 0 9 16" aria-hidden="true"><path d="M9 0v16H0c5.2-1.8 8-7.4 9-16z" fill="currentColor"/></svg>';
// 滚动锚点：按首个可见消息的 mid + offsetTop 恢复，避免新消息到达时画面漂移/抽搐
function captureMessagesScrollAnchor(box){
  if(!box||typeof box.querySelectorAll!=='function')return null;
  const rows=box.querySelectorAll('.msg[data-mid]');
  if(!rows||!rows.length)return null;
  const boxTop=typeof box.getBoundingClientRect==='function'?box.getBoundingClientRect().top:Number(box.scrollTop)||0;
  for(let i=0;i<rows.length;i++){
    const el=rows[i];
    const rect=typeof el.getBoundingClientRect==='function'?el.getBoundingClientRect():null;
    if(rect&&rect.bottom>boxTop+1)return {mid:el.dataset?el.dataset.mid:el.getAttribute('data-mid'),offsetTop:Number(el.offsetTop)||0};
  }
  return null;
}
function restoreMessagesScrollAnchor(box,anchor){
  if(!box||!anchor||!anchor.mid||typeof box.querySelectorAll!=='function')return false;
  const rows=box.querySelectorAll('.msg[data-mid]');
  for(let i=0;i<rows.length;i++){
    const el=rows[i];
    const mid=el.dataset?el.dataset.mid:el.getAttribute('data-mid');
    if(mid===anchor.mid){box.scrollTop=(Number(el.offsetTop)||0)-anchor.offsetTop;return true;}
  }
  return false;
}
// markdown 渲染 LRU：按 mid+text 缓存，长会话重复 tick 不再全量重算
const _mdRenderCache=new Map();
const _MD_CACHE_LIMIT=300;
function getDesktopMentionRenderOpts(f){
  const ws=typeof activeWorkspace==='function'?activeWorkspace():null;
  const myNick=typeof currentDisplayNick==='function'?currentDisplayNick():'';
  const myCode=(ws&&ws.kind==='cloud'?(ws.code||''):'')||(me&&me.code||'');
  const mentionNames=f&&f.group&&f.roster&&typeof f.roster==='object'
    ?Object.values(f.roster).map(r=>r&&r.nick).filter(Boolean)
    :[];
  return {highlightMentions:true,myNick,myCode,mentionNames,highlightAll:true};
}
function renderMarkdownCached(m){
  const mentionOpts=arguments.length>1?arguments[1]:undefined;
  const text=String(m&&m.text||'');
  const myNick=mentionOpts&&mentionOpts.myNick?String(mentionOpts.myNick):'';
  const key=String(m&&m.mid||('t:'+text.length+':'+text.slice(0,48)))+String.fromCharCode(0)+myNick+String.fromCharCode(0)+text;
  const hit=_mdRenderCache.get(key);
  if(hit!==undefined){_mdRenderCache.delete(key);_mdRenderCache.set(key,hit);return hit;}
  const html=window.CFWMarkdown.renderMarkdown(text,mentionOpts);
  _mdRenderCache.set(key,html);
  if(_mdRenderCache.size>_MD_CACHE_LIMIT)_mdRenderCache.delete(_mdRenderCache.keys().next().value);
  return html;
}
function renderMessages({scrollMode='preserve'}={}){
  const box=$('messages');if(!box||!current||!sessions[current])return;
  bindMessagesScroll();
  if(!box._cfwCodeCopyBound){
    box._cfwCodeCopyBound=true;
    box.addEventListener('click',ev=>{
      if(typeof batchSelectMode!=='undefined'&&batchSelectMode)return;
      const head=ev.target&&ev.target.closest?ev.target.closest('.md-code-head'):null;
      if(!head)return;
      ev.stopPropagation();
      const block=head.closest('.md-code-block');
      const codeEl=block&&block.querySelector('.md-code');
      if(codeEl&&codeEl.textContent){
        copyText(codeEl.textContent);
        toast(tDesk('toast.copiedCode','代码已复制'),'ok');
      }
    });
  }
  const prevScrollTop=box.scrollTop;
  const scrollAnchor=scrollMode==='bottom'?null:captureMessagesScrollAnchor(box);
  box.innerHTML='';
  const inBatch=typeof batchSelectMode!=='undefined'&&Boolean(batchSelectMode);
  box.classList.toggle('batch-mode',inBatch);
  const f=friend(current),isGroup=!!(f&&f.group);
  const q=String(window.__desktopChatSearch||'').trim().toLowerCase();
  const sf=window.CFWChatSearchForward?CFWChatSearchForward.normalizeFilter(window.__desktopChatSearchFilter||'all'):'all';
  const searchActive=Boolean(q||sf!=='all');
  const allMsgs=sessions[current].msgs||[];
  if(!searchActive&&scrollMode==='bottom'&&typeof resetDesktopWindowToLatest==='function'){
    resetDesktopWindowToLatest(current,allMsgs.length);
  }
  let filtered=[];
  let startIdx=0;
  let hiddenAfter=0;
  if(searchActive&&window.CFWChatSearchForward&&typeof CFWChatSearchForward.searchSessionMessages==='function'){
    const res=CFWChatSearchForward.searchSessionMessages(allMsgs,{query:q,filter:sf});
    filtered=res.entries;
  }else if(window.CFWChatMediaPerf&&typeof CFWChatMediaPerf.sliceWindowEntries==='function'){
    const winState=typeof getDesktopWindowState==='function'?getDesktopWindowState(current,allMsgs.length):null;
    const sliced=CFWChatMediaPerf.sliceWindowEntries(allMsgs,winState,{query:q,excludeBurned:true});
    filtered=sliced.entries;
    startIdx=sliced.hiddenBefore||0;
    hiddenAfter=sliced.hiddenAfter||0;
    if(!searchActive&&typeof sessionRenderWindow==='object'&&sessionRenderWindow)sessionRenderWindow[current]=sliced.window;
  }else if(q){
    allMsgs.forEach((m,i)=>{
      if(m.burned)return;
      if(!String(m.text||'').toLowerCase().includes(q))return;
      filtered.push({m,i});
    });
  }else{
    const rawW=typeof sessionRenderWindow==='object'&&sessionRenderWindow[current];
    const limit=Math.max(50,Number(typeof rawW==='object'&&rawW?(rawW.endIdx-rawW.startIdx):rawW)||50);
    startIdx=Math.max(0,allMsgs.length-limit);
    const visibleMsgs=allMsgs.slice(startIdx);
    visibleMsgs.forEach((m,localIdx)=>{
      filtered.push({m,i:startIdx+localIdx});
    });
  }
  if(!q&&startIdx>0){
    const loadBtn=document.createElement('button');
    loadBtn.type='button';
    loadBtn.className='load-earlier-btn';
    loadBtn.onclick=loadEarlierMsgs;
    loadBtn.textContent=typeof formatLoadEarlierLabel==='function'?formatLoadEarlierLabel(startIdx):('向上加载更早消息（还有 '+startIdx+' 条）');
    box.appendChild(loadBtn);
  }
  const myActor=String((me&&me.fp)||'me');
  let lastDay='';
  const sameCluster=(a,b)=>{
    if(!a||!b||a.recall||b.recall||a.burned||b.burned)return false;
    if(a.who!==b.who||String(a.from||'')!==String(b.from||''))return false;
    if(a.ts&&b.ts){
      if(desktopDayKey(a.ts)!==desktopDayKey(b.ts))return false;
      if(Math.abs(Number(b.ts)-Number(a.ts))>180000)return false;
    }
    return true;
  };
  const renderGridTileHtml=(item)=>{
    const gm=item.m,gi=item.i;
    const mediaAtt=gm.attachment&&gm.attachment.kind==='img'?gm.attachment:null;
    const imgTx=mediaAtt?String(mediaAtt.transferState||''):'';
    const imgInFlight=!!imgTx&&imgTx!=='complete'&&imgTx!=='failed'&&imgTx!=='cancelled'&&!(gm.who==='me'&&imgTx==='ready');
    const thumbData=safeMediaUrl(mediaAtt?attachmentThumbnailData(mediaAtt):null);
    const safeImgSrc=safeMediaUrl(gm.img);
    const canPull=gm.who==='them'&&mediaAtt&&mediaAtt.fileId&&(imgTx==='ready'||imgTx==='failed'||imgTx==='waiting');
    if(safeImgSrc&&!imgInFlight){
      return '<div class="msg-grid-tile" onclick="event.stopPropagation();openImagePreview('+gi+')"><img class="msg-img" src="'+esc(safeImgSrc)+'" alt="图片" loading="lazy"></div>';
    }
    if(gm.who==='them'&&mediaAtt&&mediaAtt.fileId&&imgTx==='ready'&&!safeImgSrc&&typeof scheduleDesktopProgressiveImagePull==='function'){
      scheduleDesktopProgressiveImagePull(current,gm);
    }
    const pullAttr=canPull?' onclick="event.stopPropagation();requestAttachmentPull(\''+esc(current)+'\',\''+esc(mediaAtt.fileId)+'\')"':'';
    const blurCls=(mediaAtt&&mediaAtt.thumbnail&&mediaAtt.thumbnail.tiny)?' msg-thumb-blur':'';
    if(safeImgSrc||thumbData){
      const failBtn=(gm.who==='me'&&rcptStateOf(gm)==='failed')?'<button type="button" class="msg-grid-fail" title="重发" onclick="event.stopPropagation();retryDesktopMessage(\''+esc(gm.mid||'')+'\')">!</button>':'';
      return '<div class="msg-grid-tile"'+pullAttr+'><img class="msg-img msg-thumb'+blurCls+'" src="'+esc(safeImgSrc||thumbData)+'" alt="图片预览" loading="lazy">'+failBtn+'</div>';
    }
    return '<div class="msg-grid-tile"'+pullAttr+'><span class="attachment-placeholder">'+(imgTx==='failed'?'失败':'加载中')+'</span></div>';
  };
  const groupedEntries=(!q&&window.CFWChatMediaPerf&&typeof CFWChatMediaPerf.groupConsecutiveMediaEntries==='function')
    ?CFWChatMediaPerf.groupConsecutiveMediaEntries(filtered,{batchMode:inBatch})
    :filtered.map(entry=>({kind:'single',entry}));
  groupedEntries.forEach((gEntry,gIdx)=>{
    const isGrid=gEntry.kind==='media-grid';
    const entry=isGrid?gEntry.last:gEntry.entry;
    const {m,i}=entry;
    const firstM=isGrid?gEntry.first.m:m;
    if(!isGrid&&m&&(m.who==='system'||m.kind==='group-welcome')){
      const card=document.createElement('div');
      card.className='msg-welcome-card';
      if(m.mid)card.dataset.mid=m.mid;
      const wTitle=m.groupName?`🎉 欢迎加入「${m.groupName}」`:(m.title||'🎉 入群欢迎提示');
      const wBody=m.welcomeText||m.text||'';
      const wAnn=m.announcement||'';
      card.innerHTML=`<div class="msg-welcome-title">${esc(wTitle)}</div>`
        +(wBody?`<div class="msg-welcome-body">${esc(wBody)}</div>`:'')
        +(wAnn?`<div class="msg-welcome-ann">📢 ${esc(tDesk('group.announcement','群公告'))}：${esc(wAnn)}</div>`:'');
      box.appendChild(card);
      return;
    }
    const prevObj=gIdx>0?groupedEntries[gIdx-1]:null;
    const nextObj=gIdx+1<groupedEntries.length?groupedEntries[gIdx+1]:null;
    const prev=prevObj?(prevObj.kind==='media-grid'?prevObj.last.m:prevObj.entry.m):null;
    const next=nextObj?(nextObj.kind==='media-grid'?nextObj.first.m:nextObj.entry.m):null;
    const dayKey=desktopDayKey(firstM.ts);
    let insertedDay=false;
    if(dayKey&&dayKey!==lastDay){
      lastDay=dayKey;
      insertedDay=true;
      const lbl=desktopDateLabel(firstM.ts);
      if(lbl){
        const sep=document.createElement('div');
        sep.className='msg-date-sep';
        sep.textContent=lbl;
        box.appendChild(sep);
      }
    }
    if(!insertedDay&&prev&&prev.ts&&firstM.ts&&desktopDayKey(prev.ts)===dayKey&&(Number(firstM.ts)-Number(prev.ts)>15*60*1000)){
      const gapLbl=formatGapTime(firstM.ts,firstM.t);
      if(gapLbl){
        const gap=document.createElement('div');
        gap.className='msg-time-gap';
        gap.textContent=gapLbl;
        box.appendChild(gap);
      }
    }
    const sp=sameCluster(prev,firstM),sn=sameCluster(m,next);
    const pos=!sp&&!sn?'pos-single':(!sp&&sn?'pos-first':(sp&&sn?'pos-mid':'pos-last'));
    const showTail=pos==='pos-single'||pos==='pos-last';
    const showGroupAv=isGroup&&m.who==='them';
    const hideAv=!showGroupAv;
    const avSpacer=showGroupAv&&!showTail;
    const av=m.who==='me'?avatarHTML(me.space,currentDisplayNick()):(m.from?avatarHTML(avatarOf(m.from),m.from):avatarHTML(f||{},f&&f.name));
    const isFresh=gIdx===groupedEntries.length-1&&(m.ts&&Date.now()-Number(m.ts)<2500);
    const isLedgerSynced=!!(m._ledgerSynced&&Date.now()-Number(m._ledgerSyncAt||0)<3500);
    const isBatchSel=inBatch&&typeof batchSelectedIndices!=='undefined'&&batchSelectedIndices.has(i);
    const d=document.createElement('div');
    d.className='msg msg-row '+m.who+' '+pos+(hideAv?' no-av':'')+(avSpacer?' grp-spacer':'')+(isFresh?' is-fresh':'')+(isLedgerSynced?' msg-ledger-sync':'')+(isBatchSel?' batch-selected':'');
    if(m.mid)d.dataset.mid=m.mid;
    d.dataset.msgIdx=String(i);
    let inner='';
    if(isGrid){
      if(firstM.from&&firstM.who==='them'&&!sp)inner+='<span class="from">'+esc(firstM.from)+'</span>';
      inner+='<div class="msg-media-grid cols-'+gEntry.cols+'">'+gEntry.items.map(renderGridTileHtml).join('')+'</div>';
    }else if(m.burned){
      const burnedTxt=typeof tDesk==='function'?tDesk('burn.burned','此消息已阅后即焚'):'此消息已阅后即焚';
      inner+='<i class="msg-burned">🔥 '+esc(burnedTxt)+'</i>';
    }
    else if(m.recall){
      const CI=window.CFWChatInteractions;
      const canReedit=CI&&typeof CI.hasActiveReedit==='function'&&CI.hasActiveReedit(m,Date.now());
      const recLabel=m.who==='me'?tDesk('chat.recalledSelf','你撤回了一条消息'):tDesk('chat.recalled','此消息已撤回');
      inner+='<i style="opacity:.65">'+esc(recLabel)+'</i>'+(canReedit?' <button type="button" class="msg-reedit-btn" style="margin-left:6px;padding:1px 6px;border:none;border-radius:6px;background:rgba(42,171,238,.14);color:var(--accent);font-size:12px;cursor:pointer" onclick="event.stopPropagation();reeditRecalledMsg('+i+')">'+esc(tDesk('chat.reedit','重新编辑'))+'</button>':'');
    }
    else{
      if(m.from&&m.who==='them'&&!sp)inner+='<span class="from">'+esc(m.from)+'</span>';
      if(m.replyTo&&m.replyTo.preview){
        const rClick=m.replyTo.id?' onclick="event.stopPropagation();jumpToReplyMessage(\''+esc(String(m.replyTo.id))+'\')" style="cursor:pointer" title="定位原消息"':'';
        inner+='<div class="cfw-quote-box"'+rClick+'><strong>'+esc(m.replyTo.nick||'回复')+'</strong>'+esc(String(m.replyTo.preview).slice(0,72))+'</div>';
      }
      const safeAudioSrc=safeMediaUrl(m.audio);
      if(safeAudioSrc){
        const VM=window.CFWVoiceMessage;
        const vmeta=(VM&&typeof VM.validateVoiceMeta==='function'&&m.voiceMeta)?VM.validateVoiceMeta(m.voiceMeta):(VM?VM.buildVoiceMeta({durationSec:m.voiceSec||2}):{durationSec:2,waveform:[30,55,40,70,50,80,45,65,35,60,75,40]});
        const durTxt=VM?VM.formatVoiceDuration(vmeta.durationSec):(vmeta.durationSec+'"');
        const rateTxt=VM?VM.formatPlaybackRate(desktopVoicePlaybackRate):(desktopVoicePlaybackRate+'x');
        const barsHtml=(vmeta.waveform||[]).slice(0,16).map(h=>'<span class="voice-bar" style="display:inline-block;width:3px;height:'+Math.max(4,Math.round(h*0.2))+'px;border-radius:2px;background:currentColor;opacity:.75"></span>').join('');
        inner+='<div class="voice-box voice-wechat-bar" data-voice-idx="'+i+'" style="display:flex;align-items:center;gap:8px;min-width:170px;padding:2px 0"><button type="button" class="voice-play-btn" style="width:28px;height:28px;border-radius:50%;border:none;background:rgba(42,171,238,.18);color:inherit;cursor:pointer;display:inline-flex;align-items:center;justify-content:center" onclick="event.stopPropagation();toggleDesktopVoicePlay(this,'+i+')" title="播放/暂停">▶</button><span class="voice-wave" style="display:inline-flex;align-items:center;gap:2px;height:22px;flex:1">'+barsHtml+'</span><span class="voice-dur" style="font-size:12px;opacity:.8">'+esc(durTxt)+'</span><button type="button" class="voice-rate-btn" style="border:none;border-radius:6px;padding:2px 5px;font-size:11px;background:rgba(128,128,128,.18);color:inherit;cursor:pointer" onclick="event.stopPropagation();cycleDesktopVoiceRate(this)" title="切换倍速">'+esc(rateTxt)+'</button><audio class="voice-hidden-audio" preload="metadata" src="'+esc(safeAudioSrc)+'" style="display:none"></audio></div>';
      }else if(!m.audio&&m.text==='[语音]'){
        inner+='<span class="voice-fallback"><svg class="ic"><use href="#i-mic"/></svg>语音消息（本地未缓存）</span>';
      }
      const imageAttachment=!!(m.attachment&&m.attachment.kind==='img')||!!m.img;
      const videoAttachment=!!(m.attachment&&m.attachment.kind==='video');
      const mediaAttachment=m.attachment&&(m.attachment.kind==='img'||m.attachment.kind==='video')?m.attachment:null;
      const imgTx=mediaAttachment?String(mediaAttachment.transferState||''):'';
      const imgPct=imgTx==='sending'||imgTx==='receiving'||imgTx==='pulling'||imgTx==='paused'?(mediaAttachment.progress==null?'':' '+mediaAttachment.progress+'%'):'';
      const imgInFlight=!!imgTx&&imgTx!=='complete'&&imgTx!=='failed'&&imgTx!=='cancelled'&&!(m.who==='me'&&imgTx==='ready');
      const thumbData=safeMediaUrl(mediaAttachment?attachmentThumbnailData(mediaAttachment):null);
      const safeImgSrc=safeMediaUrl(m.img);
      const safeVidSrc=safeMediaUrl(m.fileData);
      const safeFileHref=safeDownloadUrl(m.fileData);
      const canPull=m.who==='them'&&mediaAttachment&&mediaAttachment.fileId&&(imgTx==='ready'||imgTx==='failed'||imgTx==='waiting');
      const pullClick=canPull?' onclick="requestAttachmentPull(\''+esc(current)+'\',\''+esc(mediaAttachment.fileId)+'\')" style="cursor:pointer"':'';
      const waitCancel=imgTx==='waiting'&&mediaAttachment&&mediaAttachment.fileId?'<a class="pull-wait-cancel" title="停止等待" onclick="event.stopPropagation();cancelAttachmentPull(\''+esc(current)+'\',\''+esc(mediaAttachment.fileId)+'\')" style="display:inline-block;font-size:11px;color:var(--muted);cursor:pointer;margin-top:4px">取消等待</a>':'';
      const mediaTip=imgTx==='ready'?(m.who==='me'?(videoAttachment?'等待对方点击下载':'等待对方点击下载原图'):(videoAttachment?'视频 · 点击加载':'图片 · 点击查看原图')):imgTx==='pulling'?(videoAttachment?'视频下载中'+imgPct+'…':'原图下载中'+imgPct+'…'):imgTx==='paused'?'原图传输已暂停'+imgPct:imgTx==='waiting'?'等待对方上线后自动下载 · 点击立即重试':(m.who==='me'?(videoAttachment?'视频发送中'+imgPct+'…':'原图发送中'+imgPct+'…'):(imgTx==='failed'?'传输失败 · 点击重试':'原图接收中'+imgPct+'…'));
      const ratio=(window.CFWChatMediaPerf&&mediaAttachment&&mediaAttachment.thumbnail)?CFWChatMediaPerf.computeAspectRatioStyle(mediaAttachment.thumbnail):null;
      const wrapStyle=ratio?(' style="aspect-ratio:'+ratio+'"'):'';
      if(videoAttachment){
        if(safeVidSrc)inner+='<video class="msg-img" src="'+esc(safeVidSrc)+'" controls preload="metadata"></video>';
        else if(thumbData)inner+='<img class="msg-img msg-thumb" src="'+esc(thumbData)+'" alt="视频预览" title="'+mediaTip+'"'+pullClick+'>'+(imgTx==='waiting'?waitCancel:'');
        else inner+='<span class="attachment-placeholder'+(imgTx==='failed'?' failed':'')+'"'+pullClick+'>'+(imgTx==='failed'?'视频传输失败 · 点击重试':(imgTx==='waiting'?'视频 · 等待对方上线后自动下载 · 点击立即重试':(m.who==='me'?'视频发送中'+imgPct+'…':(imgTx==='pulling'?'视频下载中'+imgPct+'…':'视频 · 点击加载'))))+'</span>'+(imgTx==='waiting'?waitCancel:'');
      }
      else if(m.stickerId&&window.CFWStickers&&CFWStickers.getById(m.stickerId)){
        const stObj=CFWStickers.getById(m.stickerId);
        inner+='<img class="sticker-img" src="'+stObj.src+'" alt="'+esc(stObj.label)+'" title="'+esc(stObj.label)+'">';
      }
      else if(safeImgSrc&&m.sticker)inner+='<img class="sticker-img" src="'+esc(safeImgSrc)+'" alt="表情包" title="点击预览" onclick="openImagePreview('+i+')" style="cursor:zoom-in">';
      else if(safeImgSrc&&!imgInFlight)inner+='<img class="msg-img" src="'+esc(safeImgSrc)+'" alt="图片" title="点击预览" loading="lazy" onclick="openImagePreview('+i+')">';
      else if(imageAttachment&&imgInFlight&&(safeImgSrc||thumbData)){
        if(m.who==='them'&&mediaAttachment&&mediaAttachment.fileId&&imgTx==='ready'&&!safeImgSrc&&typeof scheduleDesktopProgressiveImagePull==='function'){
          scheduleDesktopProgressiveImagePull(current,m);
        }
        const blurCls=(mediaAttachment&&mediaAttachment.thumbnail&&mediaAttachment.thumbnail.tiny)?' msg-thumb-blur':'';
        inner+='<span class="msg-img-wrap"'+wrapStyle+'><img class="msg-img msg-thumb'+blurCls+'" src="'+esc(safeImgSrc||thumbData)+'" alt="图片预览" title="'+mediaTip+'"'+pullClick+'><span class="msg-img-badge">'+(imgTx==='pulling'?'加载中'+imgPct+'…':(imgTx==='waiting'?'等待对方上线':'加载原图'))+'</span></span>'+(imgTx==='waiting'?waitCancel:'');
      }
      else if(imageAttachment)inner+='<span class="attachment-placeholder'+(imgTx==='failed'?' failed':'')+'"'+(canPull?pullClick:'')+'>'+(imgTx==='failed'?'图片传输失败 · 点击重试':(imgTx==='waiting'?'图片 · 等待对方上线后自动下载 · 点击立即重试':(imgTx==='paused'?'图片传输已暂停'+imgPct:(m.who==='me'?'图片发送中'+imgPct+'…':(imgTx==='ready'?'图片 · 点击查看原图':'图片接收中'+imgPct+'…')))))+'</span>'+(imgTx==='waiting'?waitCancel:'');
      if(m.file){
        const fileState=safeFileHref?'':(m.attachment?(imgTx==='failed'?' · 传输失败':imgTx==='waiting'?' · 等待对方上线后自动下载':imgTx==='ready'?' · 点击下载':imgTx==='pulling'?' · 下载中'+imgPct+'…':(imgTx==='paused'?' · 已暂停'+imgPct:' · 接收中'+imgPct)):' · 接收中');
        inner+=(safeFileHref?'<a class="fchip" href="'+esc(safeFileHref)+'" download="'+esc(m.file.name)+'" style="text-decoration:none;color:inherit">':'<span class="fchip">')+'<svg class="ic"><use href="#i-clip"/></svg><span>'+esc(m.file.name)+'</span><i>'+esc(m.file.size)+fileState+'</i>'+(safeFileHref?'</a>':'</span>');
      }
      const fwdCard=window.CFWChatSearchForward&&typeof CFWChatSearchForward.parseForwardCard==='function'?CFWChatSearchForward.parseForwardCard(m):null;
      if(fwdCard){
        const previewLines=fwdCard.items.slice(0,4).map(it=>'<div style="font-size:12px;opacity:.82;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+esc((it.sender?it.sender+': ':'')+it.text)+'</div>').join('');
        inner+='<div class="cfw-forward-card" style="border:1px solid rgba(128,128,128,.28);border-radius:10px;padding:8px 10px;margin:2px 0;background:rgba(128,128,128,.08);min-width:200px"><div style="font-weight:600;font-size:13px;margin-bottom:4px">📋 '+esc(fwdCard.title)+'</div>'+previewLines+'<div style="font-size:11px;opacity:.6;margin-top:4px;border-top:1px solid rgba(128,128,128,.18);padding-top:3px">聊天记录 · 共 '+fwdCard.count+' 条</div></div>';
      }
      if(m.burnClip&&typeof m.burnClip==='object'){
        const bc=m.burnClip;
        const bcUrl=safeMediaUrl(bc.localUrl);
        if(bcUrl){
          const tag=bc.kind==='video'?'<video controls preload="metadata" src="'+esc(bcUrl)+'"></video>':'<audio controls preload="metadata" src="'+esc(bcUrl)+'"></audio>';
          inner+='<div class="burn-clip-card"><div class="burn-clip-head">🔥 阅后即焚'+esc(bc.kind==='video'?'视频':'语音')+'（已解密·云端已焚毁）</div>'+tag+'</div>';
        }else if(bc.burned){
          inner+='<div class="burn-clip-card burned"><div class="burn-clip-head">🔥 阅后即焚媒体已销毁</div><div class="burn-clip-sub">'+esc(bc.name||'加密媒体')+' · 服务器密文已自动清除</div></div>';
        }else{
          inner+='<div class="burn-clip-card"><div class="burn-clip-head">🔥 阅后即焚'+esc(bc.kind==='video'?'视频':'语音')+'</div><div class="burn-clip-sub">'+esc(bc.name||'AES-256-GCM 端侧加密片段')+' · 拉取一次即从服务器焚毁</div><button type="button" class="burn-clip-btn" onclick="event.stopPropagation();openBurnMediaClip('+i+')">点击解密播放（阅后即焚）</button></div>';
        }
      }
      if(m.driveShare&&typeof m.driveShare==='object'&&m.driveShare.fileId){
        const ds=m.driveShare;
        inner+='<div class="drive-share-card"><div class="drive-share-title">☁️ '+esc(ds.name||'加密云盘文件')+'</div><div class="drive-share-sub">AES-256-GCM 端侧加密 · '+esc(ds.size?fmtSize(ds.size):'密文云盘')+'</div><button type="button" class="btn-mini acc" style="align-self:flex-start" onclick="event.stopPropagation();downloadCloudDriveFile(\''+esc(ds.fileId)+'\',\''+esc(ds.keyB64||'')+'\',\''+esc(ds.ivB64||'')+'\',\''+esc(ds.name||'file')+'\')">下载并端侧解密</button></div>';
      }
      if(m.text&&!(imageAttachment&&m.text==='[图片]')&&!(videoAttachment&&m.text==='[视频]')&&(m.text!=='[语音]')&&!(m.stickerId)&&!(m.sticker&&m.text==='[表情包]')&&!m.burnClip&&!m.driveShare){
        const mentionOpts=getDesktopMentionRenderOpts(f);
        const hasMd=!q&&window.CFWMarkdown&&typeof CFWMarkdown.hasMarkdownSyntax==='function'&&CFWMarkdown.hasMarkdownSyntax(m.text);
        const hasMen=!q&&!hasMd&&window.CFWMarkdown&&typeof CFWMarkdown.hasMentionSyntax==='function'&&typeof CFWMarkdown.renderMentions==='function'&&CFWMarkdown.hasMentionSyntax(m.text);
        const bodyHtml=q
          ?highlightChatText(m.text,q)
          :(hasMd?renderMarkdownCached(m,mentionOpts):(hasMen?CFWMarkdown.renderMentions(m.text,mentionOpts):esc(m.text).replace(/\n/g,'<br>')));
        const editedHtml=m.edited?'<span class="cfw-edited">('+esc(tDesk('msg.edited','已编辑'))+')</span>':'';
        inner+='<span class="cfw-msg-body'+(hasMd?' is-md':'')+'">'+bodyHtml+editedHtml+'</span>';
      }
    }
    const footTime=m.t&&m.t!=='—'?esc(m.t):'';
    const footStar=!m.burned&&m.star?'<svg class="ic star-mark" title="已收藏"><use href="#i-star"/></svg>':'';
    const footRcpt=m.who==='me'&&!m.recall&&!m.burned?rcpt(m):'';
    let footBurn='';
    if(!m.burned&&!m.recall&&Number(m.burnSec)>0){
      if(Number(m.burnAt)>0){
        const remain=Math.max(1,Math.ceil((Number(m.burnAt)-Date.now())/1000));
        footBurn='<span class="msg-burn-badge" data-burn-at="'+Number(m.burnAt)+'">'+esc(typeof formatBurnBadge==='function'?formatBurnBadge(remain):('🔥 '+remain+'s 后焚毁'))+'</span>';
      }else{
        footBurn='<span class="msg-burn-badge">🔥 '+esc(typeof formatBurnDurationShort==='function'?formatBurnDurationShort(m.burnSec):(m.burnSec+'s'))+'</span>';
      }
    }
    inner+='<span class="cfw-bubble-foot">'+footBurn+footStar+footTime+footRcpt+'</span>';
    if(!isGrid&&!m.recall&&!m.burned&&m.reactions&&Object.keys(m.reactions).length){
      const pills=Object.entries(m.reactions).filter(([em,arr])=>SAFE_REACTIONS.has(em)&&Array.isArray(arr)&&arr.length).map(([em,arr])=>'<span class="cfw-react-pill'+(arr.includes(myActor)||arr.includes('me')?' mine':'')+'" onclick="event.stopPropagation();reactDesktopMsg('+i+',\''+esc(em)+'\')">'+esc(em)+' '+arr.length+'</span>').join('');
      if(pills)inner+='<div class="cfw-react-row">'+pills+'</div>';
    }
    const canCopyDesk=!!(!isGrid&&!m.recall&&!m.burned&&m.text&&m.text!=='[图片]'&&m.text!=='[视频]'&&m.text!=='[语音]');
    const hoverBar=(isGrid||m.recall||m.burned||inBatch)?'':('<div class="msg-hover-bar">'
      +'<button type="button" title="'+esc(tDesk('chat.reply','引用回复'))+'" onclick="event.stopPropagation();setDesktopReply('+i+')"><svg class="ic"><use href="#i-reply"/></svg></button>'
      +'<button type="button" title="👍" onclick="event.stopPropagation();reactDesktopMsg('+i+',\'👍\')"><svg class="ic"><use href="#i-thumb"/></svg></button>'
      +(canCopyDesk?'<button type="button" title="'+esc(tDesk('chat.copyText','复制文字'))+'" onclick="event.stopPropagation();copyText(sessions[current]?.msgs?.['+i+']?.text||\'\')"><svg class="ic"><use href="#i-copy"/></svg></button>':'')
      +(m.who==='me'&&m.text&&!m.img&&!m.file&&!m.audio&&!m.stickerId?'<button type="button" title="'+esc(tDesk('msg.edit','编辑消息'))+'" onclick="event.stopPropagation();editDesktopMsg('+i+')"><svg class="ic"><use href="#i-edit"/></svg></button>':'')
      +'<button type="button" title="'+esc(tDesk('batch.select','多选'))+'" onclick="event.stopPropagation();enterBatchSelectMode('+i+')"><svg class="ic"><use href="#i-checks"/></svg></button>'
      +'<button type="button" class="'+(m.star?'star-on':'')+'" title="星标收藏" onclick="event.stopPropagation();toggleStar('+i+')"><svg class="ic"><use href="#i-star"/></svg></button>'
      +(m.who==='me'?'<button type="button" class="danger" title="'+esc(tDesk('chat.recall','撤回消息'))+'" onclick="event.stopPropagation();recallMsg('+i+')"><svg class="ic"><use href="#i-trash"/></svg></button>':'')
      +'</div>');
    const avTap=m.who==='me'?"openSpace('me')":"openPersonCard('"+esc(m.from||current)+"',event)";
    const isStickerOnly=!!(!isGrid&&!m.recall&&!m.burned&&!m.replyTo&&!m.file&&(m.stickerId||(m.img&&m.sticker)));
    const isMediaOnly=!!(isGrid||(!isStickerOnly&&!m.recall&&!m.burned&&!m.replyTo&&!m.file&&m.img&&(!m.text||m.text==='[图片]')));
    const tailHtml=showTail&&!isStickerOnly&&!isMediaOnly?MSG_TAIL_SVG:'';
    const chkHtml=inBatch?'<label class="msg-batch-chk" onclick="event.stopPropagation()"><input type="checkbox" '+(isBatchSel?'checked':'')+' onchange="toggleBatchSelectIndex('+i+')"><span></span></label>':'';
    const failRetryBtn=(!isGrid&&m.who==='me'&&!m.recall&&!m.burned&&rcptStateOf(m)==='failed')?'<button type="button" class="msg-fail-retry" data-action="retry-msg" data-mid="'+esc(m.mid||'')+'" title="发送失败 · 点击重发" aria-label="重新发送" onclick="event.stopPropagation();retryDesktopMessage(\''+esc(m.mid||'')+'\')">!</button>':'';
    d.innerHTML=chkHtml+'<div class="mav" style="cursor:pointer" title="'+(m.who==='me'?'我的空间':'查看资料')+'" onclick="'+(inBatch?'':avTap)+'">'+av+'</div><div class="mbub-wrap">'+hoverBar+failRetryBtn+'<div class="mbub'+(isStickerOnly?' sticker-only':isMediaOnly?' media-only':'')+'">'+inner+tailHtml+'</div></div>';
    if(inBatch){
      d.onclick=ev=>{
        if(ev.target&&ev.target.closest&&ev.target.closest('.msg-batch-chk'))return;
        toggleBatchSelectIndex(i);
      };
    }
    box.appendChild(d);
  });
  if(!q&&hiddenAfter>0){
    const newerBtn=document.createElement('button');
    newerBtn.type='button';
    newerBtn.className='load-newer-btn';
    newerBtn.onclick=()=>scrollDesktopMessagesToBottom();
    newerBtn.textContent=tDesk('chat.loadNewerCount','下方还有 '+hiddenAfter+' 条较新消息 · 点击定位最新',{count:hiddenAfter});
    box.appendChild(newerBtn);
  }
  if(typeof updateBatchActionBar==='function')updateBatchActionBar();
  const cnt=$('chatSearchCount'); if(cnt)cnt.textContent=searchActive?(filtered.length+' 条匹配'):'';
  if(scrollMode==='bottom'){
    chatPinnedToBottom=true;
    chatScrollUnread=0;
    box.scrollTop=box.scrollHeight;
    requestAnimationFrame(()=>{if(box){box.scrollTop=box.scrollHeight;chatPinnedToBottom=true;updateScrollBottomBtn();}});
  }else if(scrollMode==='incoming'){
    if(chatPinnedToBottom){
      box.scrollTop=box.scrollHeight;
      requestAnimationFrame(()=>{if(box&&chatPinnedToBottom){box.scrollTop=box.scrollHeight;updateScrollBottomBtn();}});
    }else{
      chatScrollUnread++;
      if(!restoreMessagesScrollAnchor(box,scrollAnchor))box.scrollTop=prevScrollTop;
      updateScrollBottomBtn();
    }
  }else{
    if(!restoreMessagesScrollAnchor(box,scrollAnchor))box.scrollTop=prevScrollTop;
    chatPinnedToBottom=isMessagesAtBottom(box);
    if(chatPinnedToBottom)chatScrollUnread=0;
    updateScrollBottomBtn();
  }
  if(typeof updateDesktopMentionJumpBtn==='function')updateDesktopMentionJumpBtn();
}
let MIDSEQ=0;
function pushMsg(n,who,text,from,extra){const key=sessionKey(n),s=sessionFor(key);if(!s)return null;const m={who,text,t:nowT(),ts:(extra&&extra.ts)||Date.now(),read:who==='them'&&current===key};if(who==='me'){m.mid=(me&&me.fp?me.fp.replace(/[^0-9A-Fa-f]/g,''):'L')+':'+(++MIDSEQ);m.receipt='sending'}if(from)m.from=from;if(extra)Object.assign(m,extra);s.msgs.push(m);s.lastT=Date.now();
  if(current===key)renderMessages({scrollMode:who==='me'?'bottom':'incoming'});else s.unread++;
  if(who==='them'&&!(extra&&extra._suppressAlert)){
    const fObj=friend(key);
    triggerDesktopIncomingAlert({
      chatId:key,
      friend:fObj,
      title:(fObj&&fObj.name)||from||key,
      preview:text,
      mentionMe:Boolean(extra&&extra.mentionMe),
      mentionAll:Boolean(extra&&extra.mentions&&extra.mentions.all),
      isGroup:Boolean(fObj&&fObj.group)
    });
  }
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
function createAttachmentThumbnail(dataUrl,opts){
  if(!(opts&&opts.fullPreview)&&window.CFWChatMediaPerf&&typeof CFWChatMediaPerf.generateTinyBlurThumbnail==='function'){
    return CFWChatMediaPerf.generateTinyBlurThumbnail(dataUrl,opts);
  }
  if(typeof Image==='undefined'||typeof document==='undefined'||!/^data:image\//i.test(String(dataUrl||'')))return Promise.resolve(null);
  return new Promise(resolve=>{
    const image=new Image();
    image.onload=()=>{try{const max=256,scale=Math.min(1,max/image.naturalWidth||1,max/image.naturalHeight||1),w=Math.max(1,Math.round(image.naturalWidth*scale)),h=Math.max(1,Math.round(image.naturalHeight*scale)),canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;const ctx=canvas.getContext('2d');if(!ctx)return resolve(null);ctx.drawImage(image,0,0,w,h);const thumb=canvas.toDataURL('image/jpeg',.72);resolve(thumb.length<=180000?{mime:'image/jpeg',dataUrl:thumb,size:Math.max(0,Math.round((thumb.length-23)*3/4)),width:image.naturalWidth||w,height:image.naturalHeight||h}:null)}catch(error){resolve(null)}};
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
  const thumb=meta&&meta.thumbnail;
  const value=thumb&&(typeof thumb.thumbDataUrl==='string'&&thumb.thumbDataUrl?thumb.thumbDataUrl:(typeof thumb.dataUrl==='string'?thumb.dataUrl:''));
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
    const a=m.attachment;if(!a||!a.fileId||m.img||m.fileData||m.audio)return;
    jobs.push(api.readDataUrl(a.fileId).then(saved=>{
      if(!saved||!saved.ok)return;
      if(a.sha256&&saved.sha256&&a.sha256!==saved.sha256)return;
      if(a.kind==='audio'||String(a.mime||saved.mime||'').startsWith('audio/'))m.audio=saved.dataUrl;
      else if(a.kind==='img'||String(a.mime||saved.mime||'').startsWith('image/'))m.img=saved.dataUrl;
      else m.fileData=saved.dataUrl;
    }).catch(()=>{}));
  }));
  await Promise.all(jobs);
  if(current&&sessions[current])renderMessages();
  renderFilesPage();
}
function markRead(n){const s=sessionFor(n);if(s)s.msgs.forEach(m=>{if(m.who==='me'){m.read=true;m.receipt='read'}})}
const deliveryAckTimers={};
function clearDeliveryAckTimer(mid){
  const k=String(mid||'');if(!k)return;
  if(deliveryAckTimers[k]){clearTimeout(deliveryAckTimers[k]);delete deliveryAckTimers[k];}
}
function armDeliveryAckWatchdog(task,message,fp,via){
  if(!task||!message||!message.mid)return;
  const mid=String(message.mid);
  clearDeliveryAckTimer(mid);
  deliveryAckTimers[mid]=setTimeout(()=>{
    delete deliveryAckTimers[mid];
    const liveTask=outbox.find(t=>t&&outboxTaskId(t)===outboxTaskId(task));
    const liveMsg=sessionFor(task.sessionId)?.msgs?.find(item=>item&&item.mid===mid)||message;
    if(!liveTask||!liveMsg||liveMsg.recall||liveMsg.read||liveMsg.receipt==='delivered'||liveMsg.receipt==='read'){
      if(liveTask){outbox=outbox.filter(t=>outboxTaskId(t)!==outboxTaskId(liveTask));persistState();}
      return;
    }
    // 8s 未收到对端端到端 delivered/read 回执：若经直连发出则拆除疑似半开 DC，回退中继自动重发
    if(via==='direct'&&window.NET&&NET.teardownPeerPC){
      NET.teardownPeerPC(fp,true);
    }
    if(window.CFWOutbox&&typeof window.CFWOutbox.markTaskFailed==='function'){
      window.CFWOutbox.markTaskFailed(liveTask,liveMsg,'未收到对端确认');
    }else{
      liveMsg.receipt='failed';
      delete liveTask._awaitingAck;
      liveTask.attempts=Math.min(12,Number(liveTask.attempts||0)+1);
      liveTask.nextAt=Date.now()+Math.min(5*60*1000,Math.max(2000,5000*(2**Math.min(liveTask.attempts-1,4))));
    }
    persistState();
    if(current===task.sessionId)renderMessages();
    else renderChatStatusBanner();
    scheduleOutbox(liveTask,liveTask.nextAt-Date.now());
  },8000);
}
function retryDesktopMessage(mid){
  const midStr=String(mid||'').trim();
  if(!midStr)return;
  const curWsId=(activeWorkspace()&&activeWorkspace().id)||'local';
  let task=outbox.find(t=>t&&t.mid===midStr&&(!t.wsId||t.wsId===curWsId)&&(t.kind==='message'||t.kind==='attachment'||t.kind==='group-message'));
  let msg=task?sessionFor(task.sessionId)?.msgs?.find(item=>item&&item.mid===midStr):null;
  let targetSession=task?task.sessionId:current;
  if(!msg&&targetSession){
    msg=sessionFor(targetSession)?.msgs?.find(item=>item&&item.mid===midStr)||null;
  }
  if(!task&&msg&&targetSession){
    const f=friend(targetSession);
    if(f&&f.real&&!f.group&&f.fp){
      const wirePayload={t:'msg',kind:'text',id:msg.mid,text:String(msg.text||''),replyTo:msg.replyTo||null,ts:msg.ts||Date.now(),...(msg.burnSec>0?{burnSec:msg.burnSec}:{})};
      outboxMessage(friendId(f),f.fp,msg,wirePayload);
      task=outbox.find(t=>t&&t.mid===midStr&&(!t.wsId||t.wsId===curWsId));
    }
  }
  if(!task){
    toast('未找到可重发的待发任务','err');
    return;
  }
  clearDeliveryAckTimer(midStr);
  delete task._awaitingAck;
  task.paused=false;
  task.attempts=0;
  task.nextAt=0;
  if(msg){
    if(window.CFWOutbox&&typeof window.CFWOutbox.markTaskSending==='function')window.CFWOutbox.markTaskSending(task,msg);
    else msg.receipt='sending';
  }
  persistState();
  if(current===task.sessionId)renderMessages();
  flushOutbox(task.fp,true,{force:true}).catch(()=>{});
}
function enqueueControlOutbox(fp,payload,opts={}){
  if(!fp||!payload||!payload.t)return null;
  const wsId=opts.wsId!==undefined?opts.wsId:((activeWorkspace()&&activeWorkspace().id)||'local');
  const dedupKey=opts.dedupKey||('ctl:'+fp+':'+payload.t+':'+(payload.id||payload.gid||payload.scope||''));
  const toCode=opts.toCode||(window.NET&&((NET.peerCodes&&NET.peerCodes[fp])||(NET.cloudPeerPubs&&NET.cloudPeerPubs[fp]&&NET.cloudPeerPubs[fp].code)))||null;
  const existingIdx=outbox.findIndex(t=>t&&outboxTaskId(t)===dedupKey);
  let mergedPayload=payload;
  if(existingIdx>=0&&payload.t==='read'&&Array.isArray(payload.mids)){
    const prevMids=Array.isArray(outbox[existingIdx].payload&&outbox[existingIdx].payload.mids)?outbox[existingIdx].payload.mids:[];
    const merged=Array.from(new Set(prevMids.concat(payload.mids))).slice(-200);
    mergedPayload={t:'read',mids:merged};
  }
  const task={
    id:dedupKey,
    kind:'control',
    wsId,
    sessionId:opts.sessionId||null,
    fp,
    mid:payload.id||null,
    toCode,
    api:opts.api||null,
    payload:mergedPayload,
    attempts:existingIdx>=0?Number(outbox[existingIdx].attempts||0):0,
    nextAt:Date.now()+3000,
    createdAt:existingIdx>=0?Number(outbox[existingIdx].createdAt||Date.now()):Date.now()
  };
  if(existingIdx>=0)outbox[existingIdx]=task;
  else outbox.push(task);
  persistState();
  scheduleOutbox(task,3000);
  return task;
}
async function sendControlReliable(fp,payload,opts={}){
  if(!fp||!payload||!window.NET)return false;
  try{
    if(typeof NET.sendControl==='function'){
      const res=await NET.sendControl(fp,payload,{toCode:opts.toCode,pub:opts.pub,api:opts.api});
      if(res&&res.ok)return true;
    }else{
      await NET.sendTo(fp,payload);
      return true;
    }
  }catch(e){}
  enqueueControlOutbox(fp,payload,opts);
  return false;
}
function sendReadReceiptReliable(fp,mids){
  if(!getDesktopSendReadReceiptsPref())return;
  if(!fp||!Array.isArray(mids)||!mids.length||!window.NET)return;
  const dedupKey='ctl:'+fp+':read';
  const existing=outbox.find(t=>t&&outboxTaskId(t)===dedupKey);
  const prevMids=existing&&existing.payload&&Array.isArray(existing.payload.mids)?existing.payload.mids:[];
  const merged=Array.from(new Set(prevMids.concat(mids))).slice(-200);
  const payload={t:'read',mids:merged};
  if(typeof NET.sendControl==='function'){
    NET.sendControl(fp,payload).then(res=>{
      if(res&&res.ok){
        if(existing){outbox=outbox.filter(t=>outboxTaskId(t)!==dedupKey);persistState();}
      }else{
        enqueueControlOutbox(fp,payload,{dedupKey});
      }
    }).catch(()=>{
      enqueueControlOutbox(fp,payload,{dedupKey});
    });
  }else{
    NET.sendTo(fp,payload).catch(()=>{enqueueControlOutbox(fp,payload,{dedupKey});});
  }
}
function outboxTaskId(task){return String(task&&task.id||'')}
function outboxMessage(sessionId,fp,m,payload){
  if(!m||!fp)return;
  const id='msg:'+String(m.mid||'');
  const curWsId=(activeWorkspace()&&activeWorkspace().id)||'local';
  if(!outbox.some(task=>outboxTaskId(task)===id))outbox.push({id,kind:'message',wsId:curWsId,sessionId,fp,mid:m.mid,payload,attempts:0,nextAt:0,createdAt:Date.now()});
  persistState();
  renderChatStatusBanner();
  if(typeof emitDesktopSelfSentEcho==='function'){
    const fObj=friend(sessionId);
    if(fObj&&!fObj.selfDevice)emitDesktopSelfSentEcho(activeWorkspace(),fObj,m,payload);
  }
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
  const curWsId=(activeWorkspace()&&activeWorkspace().id)||'local';
  if(!outbox.some(task=>outboxTaskId(task)===id))outbox.push({id,kind:'attachment',wsId:curWsId,sessionId,fp,mid:message.mid,fileId,payload,attempts:0,nextAt:0,paused:false,createdAt:Date.now()});
  if(message.attachment)message.attachment=Object.assign({},message.attachment,{transferState:'queued'});
  persistState();
  renderChatStatusBanner();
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
const deskLightbox={open:false,items:[],index:0,scale:1,tx:0,ty:0,dragging:false,dragStartX:0,dragStartY:0,origTx:0,origTy:0};
function applyLightboxTransform(){
  const img=document.getElementById('lbImg');if(!img)return;
  if(deskLightbox.scale<=1){deskLightbox.tx=0;deskLightbox.ty=0;}
  img.style.transform=`translate3d(${deskLightbox.tx}px,${deskLightbox.ty}px,0) scale(${deskLightbox.scale})`;
  img.classList.toggle('zoomed',deskLightbox.scale>1);
  img.classList.toggle('dragging',deskLightbox.dragging);
  const resetBtn=document.getElementById('lbResetBtn');
  if(resetBtn)resetBtn.textContent=deskLightbox.scale===1?'1:1':Math.round(deskLightbox.scale*100)+'%';
}
function zoomImageLightbox(delta){
  if(!deskLightbox.open)return;
  deskLightbox.scale=Math.max(0.5,Math.min(4,Math.round((deskLightbox.scale+delta)*100)/100));
  applyLightboxTransform();
}
function resetImageLightboxZoom(){
  deskLightbox.scale=1;deskLightbox.tx=0;deskLightbox.ty=0;
  applyLightboxTransform();
}
function stepImageLightbox(step){
  if(!deskLightbox.open||deskLightbox.items.length<=1)return;
  deskLightbox.index=(deskLightbox.index+step+deskLightbox.items.length)%deskLightbox.items.length;
  deskLightbox.scale=1;deskLightbox.tx=0;deskLightbox.ty=0;
  renderImageLightbox();
}
function saveImageLightbox(){
  const cur=deskLightbox.items[deskLightbox.index];if(!cur)return;
  const safe=safeMediaUrl(cur.src);if(!safe)return;
  const a=document.createElement('a');
  a.href=safe;
  a.download=cur.name||'image.png';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
function ensureLightboxDOM(){
  let box=document.getElementById('imgLightbox');
  if(box)return box;
  box=document.createElement('div');
  box.id='imgLightbox';
  box.className='img-lightbox';
  box.innerHTML=`<div class="lb-stage" id="lbStage"><img id="lbImg" alt="图片预览"></div>
    <button type="button" class="lb-nav prev hidden" id="lbPrev" title="上一张 (←)" aria-label="上一张">←</button>
    <button type="button" class="lb-nav next hidden" id="lbNext" title="下一张 (→)" aria-label="下一张">→</button>
    <div class="lb-toolbar" id="lbToolbar">
      <button type="button" class="lb-btn" id="lbZoomOut" title="缩小 (-)">−</button>
      <button type="button" class="lb-btn" id="lbResetBtn" title="重置比例 (1:1)">1:1</button>
      <button type="button" class="lb-btn" id="lbZoomIn" title="放大 (+)">+</button>
      <span class="lb-sep"></span>
      <span class="lb-count hidden" id="lbCount"></span>
      <button type="button" class="lb-btn" id="lbSave" title="保存图片">保存</button>
      <button type="button" class="lb-btn close-btn" id="lbClose" title="关闭 (Esc)">×</button>
    </div>`;
  document.body.appendChild(box);
  const stage=box.querySelector('#lbStage'),img=box.querySelector('#lbImg');
  box.addEventListener('click',e=>{
    if(e.target===box||e.target===stage)closeImageLightbox();
  });
  img.addEventListener('click',e=>e.stopPropagation());
  img.addEventListener('dblclick',e=>{
    e.stopPropagation();
    if(deskLightbox.scale===1){deskLightbox.scale=2;}else{deskLightbox.scale=1;deskLightbox.tx=0;deskLightbox.ty=0;}
    applyLightboxTransform();
  });
  stage.addEventListener('wheel',e=>{
    if(!deskLightbox.open)return;
    e.preventDefault();
    zoomImageLightbox(e.deltaY<0?0.2:-0.2);
  },{passive:false});
  img.addEventListener('mousedown',e=>{
    if(deskLightbox.scale<=1||e.button!==0)return;
    e.preventDefault();e.stopPropagation();
    deskLightbox.dragging=true;
    deskLightbox.dragStartX=e.clientX;deskLightbox.dragStartY=e.clientY;
    deskLightbox.origTx=deskLightbox.tx;deskLightbox.origTy=deskLightbox.ty;
    applyLightboxTransform();
  });
  window.addEventListener('mousemove',e=>{
    if(!deskLightbox.dragging)return;
    deskLightbox.tx=deskLightbox.origTx+(e.clientX-deskLightbox.dragStartX);
    deskLightbox.ty=deskLightbox.origTy+(e.clientY-deskLightbox.dragStartY);
    applyLightboxTransform();
  });
  window.addEventListener('mouseup',()=>{
    if(!deskLightbox.dragging)return;
    deskLightbox.dragging=false;
    applyLightboxTransform();
  });
  box.querySelector('#lbPrev').addEventListener('click',e=>{e.stopPropagation();stepImageLightbox(-1);});
  box.querySelector('#lbNext').addEventListener('click',e=>{e.stopPropagation();stepImageLightbox(1);});
  box.querySelector('#lbZoomOut').addEventListener('click',e=>{e.stopPropagation();zoomImageLightbox(-0.25);});
  box.querySelector('#lbResetBtn').addEventListener('click',e=>{e.stopPropagation();resetImageLightboxZoom();});
  box.querySelector('#lbZoomIn').addEventListener('click',e=>{e.stopPropagation();zoomImageLightbox(0.25);});
  box.querySelector('#lbSave').addEventListener('click',e=>{e.stopPropagation();saveImageLightbox();});
  box.querySelector('#lbClose').addEventListener('click',e=>{e.stopPropagation();closeImageLightbox();});
  return box;
}
function renderImageLightbox(){
  const box=ensureLightboxDOM();
  const cur=deskLightbox.items[deskLightbox.index];
  if(!cur)return closeImageLightbox();
  const safe=safeMediaUrl(cur.src);
  if(!safe)return closeImageLightbox();
  const img=box.querySelector('#lbImg');
  img.src=safe;
  img.alt=cur.name||'图片预览';
  const multi=deskLightbox.items.length>1;
  box.querySelector('#lbPrev').classList.toggle('hidden',!multi);
  box.querySelector('#lbNext').classList.toggle('hidden',!multi);
  const cnt=box.querySelector('#lbCount');
  if(cnt){
    cnt.classList.toggle('hidden',!multi);
    cnt.textContent=multi?`${deskLightbox.index+1} / ${deskLightbox.items.length}`:'';
  }
  applyLightboxTransform();
}
function showImageLightbox(src,opts={}){
  let items=[];
  let index=0;
  if(opts&&Array.isArray(opts.items)&&opts.items.length){
    items=opts.items.map(it=>({src:safeMediaUrl(it&&it.src),name:(it&&it.name)||'image.png'})).filter(it=>!!it.src);
    index=Math.max(0,Math.min(items.length-1,Number(opts.index)||0));
  }else{
    const safe=safeMediaUrl(src);
    if(!safe)return;
    items=[{src:safe,name:(opts&&opts.name)||'image.png'}];
    index=0;
  }
  if(!items.length)return;
  deskLightbox.open=true;
  deskLightbox.items=items;
  deskLightbox.index=index;
  deskLightbox.scale=1;deskLightbox.tx=0;deskLightbox.ty=0;deskLightbox.dragging=false;
  const box=ensureLightboxDOM();
  renderImageLightbox();
  box.classList.add('open');
  document.body.style.overflow='hidden';
}
function closeImageLightbox(){
  deskLightbox.open=false;
  deskLightbox.dragging=false;
  const box=document.getElementById('imgLightbox');
  if(box)box.classList.remove('open');
  document.body.style.overflow='';
}
function openImagePreview(index){
  const s=sessionFor(current),msgs=(s&&s.msgs)||[];
  const targetIdx=Number(index);
  const items=[];
  let found=-1;
  msgs.forEach((m,idx)=>{
    if(!m||m.recall)return;
    const safe=safeMediaUrl(m.img);
    if(!safe)return;
    if(idx===targetIdx)found=items.length;
    items.push({src:safe,name:(m.attachment&&m.attachment.name)||('image-'+(idx+1)+'.png')});
  });
  if(found<0)return toast('图片尚未就绪，无法预览','err');
  showImageLightbox(items[found].src,{items,index:found});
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
const outboxReflush={};
const OUTBOX_ACTIVE_KINDS=new Set(['message','attachment','group-message','control','friend-notify']);
async function flushOutbox(fp,notify,{force=false}={}){
  if(!fp||!window.NET)return;
  if(force){
    outbox.forEach(task=>{
      if(task&&task.fp===fp&&!task.paused&&!task._awaitingAck){
        task.nextAt=0;
        const id=outboxTaskId(task);
        if(id&&outboxTimers[id]){clearTimeout(outboxTimers[id]);delete outboxTimers[id];}
      }
    });
  }
  if(outboxLocks[fp]){outboxReflush[fp]=true;return;}
  const ws=activeWorkspace();
  const curWsId=(ws&&ws.id)||'local';
  const isCloudWs=!!(ws&&ws.kind==='cloud');
  const pending=outbox.filter(task=>{
    if(!task||task.fp!==fp||!OUTBOX_ACTIVE_KINDS.has(task.kind)||task.paused||task._awaitingAck)return false;
    if(Number(task.nextAt||0)>Date.now())return false;
    if(task.kind==='friend-notify')return isCloudWs&&(!task.wsId||task.wsId===curWsId);
    if(task.kind==='control'){
      if(!task.wsId||task.wsId===curWsId)return true;
      return !!(task.api&&normalizeApi(task.api)===normalizeApi(API));
    }
    return !task.wsId||task.wsId===curWsId;
  });
  if(!pending.length)return;
  outboxLocks[fp]=true;
  delete outboxReflush[fp];
  try{
    for(const task of pending){
      if(task.kind==='attachment'&&task.paused)continue;
      if(task._awaitingAck)continue;
      if(task.kind==='friend-notify'){
        const f=friends.find(x=>x&&x.fp===fp);
        if(!f||f.friendState==='confirmed'){
          outbox=outbox.filter(item=>outboxTaskId(item)!==outboxTaskId(task));
          persistState();
          continue;
        }
        try{
          const srv=curSrv();
          const fromNick=task.fromNick||(ws&&ws.cloudNick)||(srv&&srv.cloudNick)||'';
          const res=await NET.notifyAdd(task.toNick||f.addToNick||f.cloudNick||f.name,task.vc!=null?task.vc:(f.addVc||''),fromNick);
          if(res&&res.ok){
            outbox=outbox.filter(item=>outboxTaskId(item)!==outboxTaskId(task));
            persistState();
            continue;
          }
          if(res&&(res.status===400||res.status===403||res.status===404)){
            outbox=outbox.filter(item=>outboxTaskId(item)!==outboxTaskId(task));
            persistState();
            continue;
          }
          throw new Error((res&&res.error)||'好友验证同步失败');
        }catch(error){
          task.attempts=Math.min(12,Number(task.attempts||0)+1);
          task.nextAt=Date.now()+Math.min(5*60*1000,Math.max(5000,10000*(2**Math.min(task.attempts-1,5))));
          persistState();scheduleOutbox(task,task.nextAt-Date.now());
          continue;
        }
      }
      if(task.kind==='control'){
        try{
          const res=typeof NET.sendControl==='function'
            ?await NET.sendControl(fp,task.payload,{toCode:task.toCode,api:task.api})
            :(await NET.sendTo(fp,task.payload),{ok:true});
          if(!res||!res.ok)throw new Error('控制帧发送失败');
          outbox=outbox.filter(item=>outboxTaskId(item)!==outboxTaskId(task));
          persistState();
          continue;
        }catch(error){
          task.attempts=Math.min(12,Number(task.attempts||0)+1);
          if(task.attempts>=12&&/缺少对方|路由不可达/.test(String(error&&error.message||''))){
            outbox=outbox.filter(item=>outboxTaskId(item)!==outboxTaskId(task));
            persistState();
            continue;
          }
          task.nextAt=Date.now()+Math.min(5*60*1000,Math.max(3000,6000*(2**Math.min(task.attempts-1,5))));
          persistState();scheduleOutbox(task,task.nextAt-Date.now());
          continue;
        }
      }
      if(task.wsId&&task.wsId!==curWsId)continue;
      const message=sessionFor(task.sessionId)?.msgs?.find(item=>item.mid===task.mid);
      if(!message){
        const st=ensureWsStore();
        const existsElsewhere=st&&st.workspaces&&Object.values(st.workspaces).some(w=>w&&w.sessions&&w.sessions[task.sessionId]&&(w.sessions[task.sessionId].msgs||[]).some(item=>item.mid===task.mid));
        if(!existsElsewhere){
          clearDeliveryAckTimer(task.mid);
          outbox=outbox.filter(item=>outboxTaskId(item)!==outboxTaskId(task));
        }
        continue;
      }
      // 撤回防复活硬闸门：一旦消息已撤回，立即从队列剔除，绝不再次发送
      if(message&&message.recall){
        clearDeliveryAckTimer(task.mid);
        outbox=outbox.filter(item=>outboxTaskId(item)!==outboxTaskId(task));
        persistState();
        continue;
      }
      let releaseAttachmentSlot=null;
      try{
        let via;
        if(task.kind==='attachment'){
          releaseAttachmentSlot=await acquireAttachmentSlot();
          if(task.paused||message.recall)continue;
          if(message.attachment)message.attachment=Object.assign({},message.attachment,{transferState:'sending'});
          const dataUrl=await readAttachmentForTask(task,message);
          via=await NET.sendTo(fp,task.payload);
          await NET.sendAttachment(fp,task.payload.attachment,dataUrl,{announce:false});
          if(message.attachment)message.attachment=Object.assign({},message.attachment,{transferState:'complete'});
          message.receipt='delivered';
          outbox=outbox.filter(item=>outboxTaskId(item)!==outboxTaskId(task));
        }else if(task.kind==='group-message'){
          via=await NET.sendTo(fp,task.payload);
          message.groupDeliveredFps=Array.isArray(message.groupDeliveredFps)?message.groupDeliveredFps:[];
          if(!message.groupDeliveredFps.includes(fp))message.groupDeliveredFps.push(fp);
          message.receipt=message.groupDeliveredFps.length>=(Number(message.groupTotal)||1)?'delivered':'sent';
          outbox=outbox.filter(item=>outboxTaskId(item)!==outboxTaskId(task));
        }else{
          if(window.CFWOutbox&&typeof window.CFWOutbox.markTaskSending==='function')window.CFWOutbox.markTaskSending(task,message);
          else if(message.receipt!=='delivered'&&message.receipt!=='read')message.receipt='sending';
          via=await NET.sendTo(fp,task.payload);
          if(message.receipt!=='delivered'&&message.receipt!=='read'){
            if(window.CFWOutbox&&typeof window.CFWOutbox.markTaskSent==='function')window.CFWOutbox.markTaskSent(task,message);
            else{
              message.receipt='sent';
              task._awaitingAck=true;
              task.nextAt=Date.now()+8000;
            }
            task._lastVia=via;
            armDeliveryAckWatchdog(task,message,fp,via);
          }else{
            clearDeliveryAckTimer(message.mid);
            outbox=outbox.filter(item=>outboxTaskId(item)!==outboxTaskId(task));
          }
        }
        const friendRecord=friends.find(item=>item.fp===fp);if(friendRecord){friendRecord.online=true;friendRecord.mode=via==='relay'?'relay':'direct';friendRecord.lastSeen='现在在线';}
        persistState();
        if(current===task.sessionId){renderBadge();renderMessages()}
        else renderChatStatusBanner();
      }catch(error){
        if(error&&error.code==='TARGET_OFFLINE'&&(Date.now()-Number(task._routeHealAt||0)>=30000)){
          task._routeHealAt=Date.now();
          const healed=await healDesktopStalePeerRoutes([fp],{force:true}).catch(()=>false);
          if(healed){
            outboxReflush[fp]=true;
            task.nextAt=0;
            continue;
          }
        }
        if(task.kind==='attachment'&&error&&error.code==='ATTACHMENT_CANCELLED'){
          if(message.attachment)message.attachment=Object.assign({},message.attachment,{transferState:'cancelled'});
          outbox=outbox.filter(item=>outboxTaskId(item)!==outboxTaskId(task));
          refreshAttachmentViews(task);
          break;
        }
        if(task.kind==='attachment'&&message.attachment)message.attachment=Object.assign({},message.attachment,{transferState:'queued'});
        if(window.CFWOutbox&&typeof window.CFWOutbox.markTaskFailed==='function'){
          window.CFWOutbox.markTaskFailed(task,message,error&&error.message);
        }else{
          if(message&&!message.recall&&!message.read&&message.receipt!=='delivered'&&message.receipt!=='read')message.receipt='failed';
          task.attempts=Math.min(12,Number(task.attempts||0)+1);
          task.nextAt=Date.now()+Math.min(5*60*1000,Math.max(5000,15000*(2**Math.min(task.attempts-1,5))));
        }
        persistState();scheduleOutbox(task,task.nextAt-Date.now());
        if(current===task.sessionId)renderMessages();
        else renderChatStatusBanner();
        if(notify){
          if(error&&error.code==='TARGET_OFFLINE')toast('对方当前离线，消息已暂存本机，上线后自动补发');
          else toast('发送失败：'+formatDesktopNetError(error,API),'err');
        }
        break;
      }finally{if(releaseAttachmentSlot)releaseAttachmentSlot()}
    }
  }finally{
    delete outboxLocks[fp];
    const hasMore=outboxReflush[fp]||outbox.some(task=>task&&task.fp===fp&&OUTBOX_ACTIVE_KINDS.has(task.kind)&&!task.paused&&!task._awaitingAck&&Number(task.nextAt||0)<=Date.now());
    if(hasMore){delete outboxReflush[fp];setTimeout(()=>flushOutbox(fp,false).catch(()=>{}),0);}
  }
}
function flushAllOutbox(opts={}){
  const force=!!(opts&&opts.force);
  const now=Date.now();
  if(force){
    outbox.forEach(task=>{
      if(task&&OUTBOX_ACTIVE_KINDS.has(task.kind)&&!task.paused&&!task._awaitingAck){
        task.nextAt=0;
        const id=outboxTaskId(task);
        if(id&&outboxTimers[id]){clearTimeout(outboxTimers[id]);delete outboxTimers[id];}
      }
    });
  }
  outbox.forEach(task=>{if(task&&!task.paused&&!task._awaitingAck&&Number(task.nextAt||0)>now)scheduleOutbox(task,Number(task.nextAt)-now)});
  Array.from(new Set(outbox.filter(task=>task&&OUTBOX_ACTIVE_KINDS.has(task.kind)&&!task.paused&&!task._awaitingAck&&Number(task.nextAt||0)<=now).map(task=>task&&task.fp).filter(Boolean))).forEach(fp=>flushOutbox(fp,false,{force}).catch(()=>{}));
}
function send(){
  const inp=$('msgInput');
  const v=(inp?inp.value:'').trim();if(!v||!current)return;
  const ws=activeWorkspace();
  if(ws&&ws.kind==='cloud'){
    const bl=findDesktopBlacklistedEntry(ws.serverUrl||API);
    if(bl){toast('高危封锁禁止发消息 · '+formatDesktopBlacklistMsg(bl),'err');return;}
  }
  const f=friend(current);
  if(f&&f.pubAlert){toast('对方公钥发生异常变更，请先点击顶部安全警报核对指纹后再发送','err');return;}
  // 升级版梁山群聊：发送前检查解散 / 成员资格 / 梁山开会状态（休会肃静禁止发送）
  if(f&&f.group){
    if(typeof normalizeDesktopGroup==='function')normalizeDesktopGroup(f);
    const GP=window.CFWGroupProtocol;
    if(f.disbanded){toast('群聊已解散，无法发送消息','err');return;}
    if(GP&&!GP.getMemberRole(f,me&&me.fp||'')){toast('你已不在该群聊中','err');return;}
    const meeting=GP?GP.computeMeetingState(f,{
      onlineFps:typeof getOnlinePeerFpSet==='function'?getOnlinePeerFpSet():new Set([me&&me.fp].filter(Boolean)),
      cloudLedgerAvailable:typeof hasActiveMod==='function'?hasActiveMod('offline-mailbox'):false,
      myFp:me&&me.fp||''
    }):{canSend:true};
    if(!meeting.canSend){
      toast(meeting.muted?formatDesktopMuteNotice(meeting.muteInfo):tDesk('group.meetingQuiet','当前休会肃静，等待群主/管理员/主持人上线开会'),'err');
      renderGroupMeetingBar();
      renderChatStatusBanner();
      return;
    }
  }
  if(inp){inp.value='';resizeDesktopMsgInput();}
  if(typeof closeDesktopMentionPopup==='function')closeDesktopMentionPopup();
  if(typeof updateBotPrivacyBanner==='function')updateBotPrivacyBanner('');
  if(sessions[current]){
    const MS=window.CFWMultiSync;
    if(MS&&typeof MS.clearSessionDraft==='function')MS.clearSessionDraft(sessions[current]);
    else{delete sessions[current].draft;delete sessions[current].replyDraft;delete sessions[current].draftAt;}
    renderSessions();
  }
  const replyTo=window.__desktopReplyTo||null;
  clearDesktopReply();
  const burnSec=typeof normalizeBurnSec==='function'?normalizeBurnSec(composerBurnSec):0;
  const msgExtra={};
  if(replyTo)msgExtra.replyTo=replyTo;
  if(burnSec>0){msgExtra.burnSec=burnSec;msgExtra.burnAt=Date.now()+burnSec*1000;}
  const m=pushMsg(current,'me',v,null,Object.keys(msgExtra).length?msgExtra:undefined);
  if(burnSec>0&&typeof ensureBurnTicker==='function')ensureBurnTicker();
  // 升级版 PGP 风格单密文多信封群聊 + 核心盲扇出 + 云端密文账本双写
  if(f&&f.group){
    if(typeof isDemoFriend==='function'&&isDemoFriend(f)){
      m.receipt='read';
      persistState();
      if(current)renderMessages();
      botReply(current);
      return;
    }
    const myGroupNick=currentDisplayNick();
    const targetSession=current;
    const isExplicitBot=/^@(?:bot|ai|助手)\b/i.test(v)&&typeof hasActiveMod==='function'&&hasActiveMod('ai-bot');
    const GP=window.CFWGroupProtocol;
    const mentions=(GP&&typeof GP.extractGroupMentions==='function')?GP.extractGroupMentions(f,v,me&&me.fp||''):null;
    if(mentions)m.mentions=mentions;
    if(typeof sendGroupSealedEvent==='function'){
      const grpPlain={text:v,from:myGroupNick,replyTo:replyTo||null};
      if(mentions)grpPlain.mentions=mentions;
      if(burnSec>0)grpPlain.burnSec=burnSec;
      sendGroupSealedEvent(f,{
        plaintextObj:grpPlain,
        kind:'msg',
        mid:m.mid,
        ts:m.ts||Date.now()
      }).then(res=>{
        if(res&&res.ok){
          m.receipt=res.delivered>0||res.cloudAppended?'delivered':'sent';
          if(m.burnSec>0&&!m.burnAt&&!m.burned){m.burnAt=Date.now()+m.burnSec*1000;if(typeof ensureBurnTicker==='function')ensureBurnTicker();}
          persistState();
          if(current===targetSession)renderMessages();
        }
      }).catch(err=>{
        toast('群消息发送受阻：'+(err&&err.message||err),'err');
      });
    }
    if(isExplicitBot&&typeof triggerDesktopAiBot==='function'){
      triggerDesktopAiBot(v,{mode:'group',group:f,sessionId:targetSession}).catch(()=>{});
    }
    persistState();
    return;
  }
  // B7/B8/B9/B10：真实好友走加密通道（直连优先、中继兜底）；显式 @Bot 在云端工作区支持 AI 触发
  if(/^@(?:bot|ai|助手)\b/i.test(v)&&typeof hasActiveMod==='function'&&hasActiveMod('ai-bot')&&typeof triggerDesktopAiBot==='function'){
    triggerDesktopAiBot(v,{mode:'dm-bot',sessionId:current}).catch(()=>{});
  }
  if(f&&f.real&&window.NET){
    const wirePayload={t:'msg',kind:'text',id:m.mid,text:v,replyTo,ts:Date.now()};
    if(burnSec>0)wirePayload.burnSec=burnSec;
    outboxMessage(friendId(f),f.fp,m,wirePayload);
    flushOutbox(f.fp,true,{force:true}).catch(()=>{});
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
function fmtSize(b){return b>1048576?(b/1048576).toFixed(1)+' MB':(b/1024).toFixed(0)+' KB'}
function readFileAsDataUrl(file){
  return new Promise((resolve,reject)=>{
    const rd=new FileReader();
    rd.onload=e=>resolve(e.target&&e.target.result);
    rd.onerror=()=>reject(rd.error||new Error('读取文件失败'));
    rd.readAsDataURL(file);
  });
}
function isDesktopImageFile(file){
  if(!file)return false;
  const mime=String(file.type||'').toLowerCase();
  if(mime.startsWith('image/'))return true;
  return /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(String(file.name||''));
}
const _deskAutoPullAttempted=new Set();
const _deskAutoPullQueue=[];
let _deskAutoPullActive=0;
function pumpDesktopProgressivePullQueue(){
  while(_deskAutoPullActive<2&&_deskAutoPullQueue.length){
    const job=_deskAutoPullQueue.shift();
    if(!job)continue;
    _deskAutoPullActive++;
    requestAttachmentPull(job.key,job.fileId,0).catch(()=>{}).finally(()=>{
      _deskAutoPullActive=Math.max(0,_deskAutoPullActive-1);
      pumpDesktopProgressivePullQueue();
    });
  }
}
function scheduleDesktopProgressiveImagePull(key,m){
  const fid=m&&m.attachment&&m.attachment.fileId?String(m.attachment.fileId):'';
  if(!key||!fid||m.who!=='them'||m.img||String(m.attachment.transferState||'')!=='ready')return;
  if(_deskAutoPullAttempted.has(fid))return;
  const f=friend(key);
  if(!f||!f.real||!f.fp||!window.NET)return;
  _deskAutoPullAttempted.add(fid);
  if(_deskAutoPullAttempted.size>500){
    const first=_deskAutoPullAttempted.values().next().value;
    if(first)_deskAutoPullAttempted.delete(first);
  }
  _deskAutoPullQueue.push({key,fileId:fid});
  setTimeout(pumpDesktopProgressivePullQueue,20);
}
async function sendDesktopImageFile(f,targetSession,opts){
  if(!f||!targetSession)return false;
  const rf=friend(targetSession);
  if(!(rf&&rf.real&&window.NET)){botReply(targetSession,'img');return true;}
  const sendOriginal=Boolean(opts&&opts.sendOriginal);
  const mediaGroupId=opts&&opts.mediaGroupId?String(opts.mediaGroupId):'';
  let transferMeta=null;
  try{
    let dataUrl='';
    let outMime=f.type||'image/*';
    let outSize=Number(f.size)||0;
    if(window.CFWChatMediaPerf&&typeof CFWChatMediaPerf.compressImageInCanvas==='function'){
      const res=await CFWChatMediaPerf.compressImageInCanvas(f,{sendOriginal,maxDim:1920,quality:0.82,preferWebp:true});
      dataUrl=res.dataUrl;
      outMime=res.mime||outMime;
      outSize=Number(res.bytes)||outSize;
    }else{
      dataUrl=await readFileAsDataUrl(f);
    }
    const thumbnail=await createAttachmentThumbnail(dataUrl);
    const cached=await cacheAttachmentLocally(dataUrl,{fileId:newAttachmentId(),kind:'img',name:f.name||'图片',mime:outMime,size:outSize,thumbnail});
    const meta=Object.assign(attachmentTransferMeta(dataUrl,cached),{transferState:'ready'});
    transferMeta=meta;
    const m=pushMsg(targetSession,'me','[图片]',null,{img:dataUrl,attachment:meta,...(mediaGroupId?{mediaGroupId}:{})});
    outboxMessage(friendId(rf),rf.fp,m,{t:'msg',kind:'img',id:m.mid,attachment:meta,text:'',ts:Date.now(),...(mediaGroupId?{mediaGroupId}:{})});
    flushOutbox(rf.fp,true,{force:true}).catch(()=>{});
    return true;
  }catch(err){
    markAttachmentFailed(targetSession,transferMeta&&transferMeta.fileId);
    toast('发送图片失败：'+(err&&err.message||err),'err');
    return false;
  }
}
async function sendDesktopAttachmentFile(f,targetSession){
  if(!f||!targetSession)return false;
  const rf=friend(targetSession);
  if(!(rf&&rf.real&&window.NET)){botReply(targetSession,'file');return true;}
  let transferMeta=null;
  try{
    const dataUrl=await readFileAsDataUrl(f);
    if(/^video\//i.test(String(f.type||''))){
      const thumbnail=await createVideoThumbnail(dataUrl);
      const cached=await cacheAttachmentLocally(dataUrl,{fileId:newAttachmentId(),kind:'video',name:f.name,mime:f.type||'video/mp4',size:f.size,thumbnail});
      const meta=Object.assign(attachmentTransferMeta(dataUrl,cached),{transferState:'ready'});
      transferMeta=meta;
      const file={name:f.name,size:fmtSize(f.size)};
      const m=pushMsg(targetSession,'me','[视频]',null,{file,fileData:dataUrl,attachment:meta});
      outboxMessage(friendId(rf),rf.fp,m,{t:'msg',kind:'video',id:m.mid,file,attachment:meta,text:'',ts:Date.now()});
      flushOutbox(rf.fp,true,{force:true}).catch(()=>{});
      toast('视频已发送，对方点击后开始传输');
      return true;
    }
    const cached=await cacheAttachmentLocally(dataUrl,{fileId:newAttachmentId(),kind:'file',name:f.name,mime:f.type||'application/octet-stream',size:f.size});
    const meta=attachmentTransferMeta(dataUrl,cached);
    transferMeta=meta;
    const file={name:f.name,size:fmtSize(f.size)};
    const m=pushMsg(targetSession,'me','',null,{file,fileData:dataUrl,attachment:meta});
    queueAttachment(targetSession,rf.fp,m,{t:'msg',kind:'file',id:m.mid,file,attachment:meta,text:'',ts:Date.now()});
    flushOutbox(rf.fp,true,{force:true}).catch(()=>{});
    return true;
  }catch(err){
    markAttachmentFailed(targetSession,transferMeta&&transferMeta.fileId);
    toast('发送文件失败：'+(err&&err.message||err),'err');
    return false;
  }
}
function attachImg(inp){
  const files=Array.from((inp&&inp.files)||[]);
  if(inp)inp.value='';
  if(!files.length||!current)return;
  if(files.length===1){sendDesktopImageFile(files[0],current);return;}
  openMediaPreviewModal(files,{source:'picker'});
}
function attachFile(inp){
  const files=Array.from((inp&&inp.files)||[]);
  if(inp)inp.value='';
  if(!files.length||!current)return;
  if(files.length===1){
    const f=files[0];
    if(isDesktopImageFile(f))sendDesktopImageFile(f,current);
    else sendDesktopAttachmentFile(f,current);
    return;
  }
  openMediaPreviewModal(files,{source:'picker'});
}

/* ── T5-06：拖放多文件 & Ctrl+V 剪贴板贴图预览确认 ─────────────── */
const MAX_PREVIEW_BATCH_FILES=20;
let _mediaPreviewState={targetSession:null,source:'drop',items:[],sending:false,sendOriginal:false};
function clearMediaPreviewState(){
  (_mediaPreviewState.items||[]).forEach(it=>{
    if(it&&it.previewUrl){try{URL.revokeObjectURL(it.previewUrl);}catch(_){}}
  });
  _mediaPreviewState={targetSession:null,source:'drop',items:[],sending:false,sendOriginal:false};
  const cap=$('mediaPreviewCaption');if(cap)cap.value='';
  const chk=$('mediaPreviewOriginalChk');if(chk)chk.checked=false;
  const btn=$('mediaPreviewSendBtn');if(btn)btn.disabled=false;
}
function toggleMediaPreviewOriginal(checked){
  _mediaPreviewState.sendOriginal=Boolean(checked);
}
function normalizePreviewFileName(file,idx,source){
  const raw=String((file&&file.name)||'').trim();
  if(raw&&raw!=='image.png')return raw;
  const ext=(String((file&&file.type)||'').split('/')[1]||'png').replace(/[^a-z0-9]/gi,'')||'png';
  if(source==='paste')return '剪贴板截图_'+(idx+1)+'.'+ext;
  if(source==='screenshot')return '屏幕截图_'+(idx+1)+'.'+ext;
  return raw||('未命名文件_'+(idx+1));
}
function addFilesToPreviewList(fileList,source){
  const incoming=Array.from(fileList||[]).filter(Boolean);
  if(!incoming.length)return 0;
  let added=0;
  for(let i=0;i<incoming.length;i++){
    if(_mediaPreviewState.items.length>=MAX_PREVIEW_BATCH_FILES){
      toast('单次最多支持预览发送 '+MAX_PREVIEW_BATCH_FILES+' 个文件','err');
      break;
    }
    const f=incoming[i];
    const isImg=isDesktopImageFile(f);
    let previewUrl='';
    if(isImg){try{previewUrl=URL.createObjectURL(f);}catch(_){}}
    _mediaPreviewState.items.push({
      id:'mp:'+Date.now().toString(36)+':'+Math.random().toString(36).slice(2,8),
      file:f,
      name:normalizePreviewFileName(f,_mediaPreviewState.items.length,source),
      size:Number(f.size)||0,
      isImg,
      isVideo:/^video\//i.test(String(f.type||'')),
      previewUrl
    });
    added++;
  }
  return added;
}
function renderMediaPreviewModal(){
  const listEl=$('mediaPreviewList'),titleEl=$('mediaPreviewTitle'),countEl=$('mediaPreviewCount'),subEl=$('mediaPreviewPeerSub'),sendBtn=$('mediaPreviewSendBtn');
  if(!listEl)return;
  const items=_mediaPreviewState.items||[];
  const peer=friend(_mediaPreviewState.targetSession);
  const peerTitle=(peer&&(peer.cloudNick||peer.name))||_mediaPreviewState.targetSession||'当前会话';
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  if(titleEl){
    const isSinglePaste=_mediaPreviewState.source==='paste'&&items.length===1&&items[0].isImg;
    const isSingleShot=_mediaPreviewState.source==='screenshot'&&items.length===1&&items[0].isImg;
    titleEl.textContent=isSingleShot
      ?(isEn?'Send Screenshot':'发送屏幕截图')
      :isSinglePaste
        ?(isEn?'Send Clipboard Image':'发送剪贴板截图')
        :(isEn?'Preview Files to Send':'发送文件预览');
  }
  if(countEl)countEl.textContent=items.length?(items.length+(isEn?' files':' 个文件')):'';
  if(subEl)subEl.textContent=(isEn?'Send encrypted to: ':'即将加密发送给：')+peerTitle;
  if(sendBtn){
    sendBtn.disabled=!items.length||_mediaPreviewState.sending;
    sendBtn.textContent=(isEn?'Confirm & Send':'确认发送')+(items.length>1?(' ('+items.length+')'):'');
  }
  const compRow=$('mediaPreviewCompressRow');
  if(compRow)compRow.classList.toggle('hidden',!items.some(it=>it&&it.isImg));
  const compChk=$('mediaPreviewOriginalChk');
  if(compChk)compChk.checked=Boolean(_mediaPreviewState.sendOriginal);
  if(!items.length){
    listEl.innerHTML='<div class="hint mut" style="text-align:center;padding:18px 0">待发送列表为空</div>';
    return;
  }
  if(items.length===1&&items[0].isImg&&items[0].previewUrl){
    const it=items[0];
    listEl.innerHTML=`<div class="media-preview-hero">
      <img src="${esc(it.previewUrl)}" alt="${esc(it.name)}">
      <div class="media-preview-hero-meta"><b>${esc(it.name)}</b><span>${esc(fmtSize(it.size))}</span></div>
    </div>`;
    return;
  }
  listEl.innerHTML=items.map(it=>{
    const kindLabel=it.isImg?(isEn?'Image':'图片'):(it.isVideo?(isEn?'Video':'视频'):(isEn?'File':'文件'));
    const thumb=it.isImg&&it.previewUrl
      ?`<img class="media-preview-thumb" src="${esc(it.previewUrl)}" alt="${esc(it.name)}">`
      :`<div class="media-preview-file-ic"><svg class="ic"><use href="#${it.isVideo?'i-video':'i-clip'}"/></svg></div>`;
    return `<div class="media-preview-item" data-preview-id="${esc(it.id)}">
      ${thumb}
      <div class="media-preview-info">
        <div class="media-preview-name" title="${esc(it.name)}">${esc(it.name)}</div>
        <div class="media-preview-meta"><span class="media-preview-kind">${esc(kindLabel)}</span><span>${esc(fmtSize(it.size))}</span></div>
      </div>
      <button type="button" class="media-preview-rm" title="移除" onclick="removeMediaPreviewItem('${esc(it.id)}')"><svg class="ic"><use href="#i-x"/></svg></button>
    </div>`;
  }).join('');
}
function openMediaPreviewModal(files,{source='drop'}={}){
  if(!me||!current){toast('请先选择一个聊天会话再发送文件','err');return;}
  if(deskLocked)return;
  const modal=$('m-media-preview');
  const alreadyOpen=modal&&!modal.classList.contains('hidden');
  if(!alreadyOpen||_mediaPreviewState.targetSession!==current){
    clearMediaPreviewState();
    _mediaPreviewState={targetSession:current,source,items:[],sending:false,sendOriginal:false};
  }
  const hasImg=(_mediaPreviewState.items||[]).some(it=>it&&it.isImg)||Array.from(files||[]).some(f=>isDesktopImageFile(f));
  const compRow=$('mediaPreviewCompressRow');
  if(compRow)compRow.classList.toggle('hidden',!hasImg);
  const compChk=$('mediaPreviewOriginalChk');
  if(compChk)compChk.checked=Boolean(_mediaPreviewState.sendOriginal);
  const added=addFilesToPreviewList(files,source);
  if(!added){
    if(!alreadyOpen)clearMediaPreviewState();
    return;
  }
  renderMediaPreviewModal();
  if(!alreadyOpen)openModal('m-media-preview');
  setTimeout(()=>{
    const cap=$('mediaPreviewCaption');
    const btn=$('mediaPreviewSendBtn');
    if((source==='paste'||source==='screenshot')&&btn)btn.focus();
    else if(cap)cap.focus();
  },30);
}
function appendFilesToMediaPreview(inp){
  const files=Array.from((inp&&inp.files)||[]);
  if(inp)inp.value='';
  if(!files.length)return;
  addFilesToPreviewList(files,'picker');
  renderMediaPreviewModal();
}
function removeMediaPreviewItem(id){
  const idx=(_mediaPreviewState.items||[]).findIndex(x=>x&&x.id===id);
  if(idx<0)return;
  const [removed]=_mediaPreviewState.items.splice(idx,1);
  if(removed&&removed.previewUrl){try{URL.revokeObjectURL(removed.previewUrl);}catch(_){}}
  if(!_mediaPreviewState.items.length){closeModal('m-media-preview');return;}
  renderMediaPreviewModal();
}
async function confirmMediaPreviewSend(){
  if(_mediaPreviewState.sending)return;
  const targetSession=_mediaPreviewState.targetSession||current;
  const items=(_mediaPreviewState.items||[]).slice();
  if(!targetSession||!items.length){closeModal('m-media-preview');return;}
  const caption=($('mediaPreviewCaption')&&$('mediaPreviewCaption').value||'').trim();
  const sendOriginal=Boolean(_mediaPreviewState.sendOriginal);
  const imgCount=items.filter(it=>it&&it.isImg).length;
  const mediaGroupId=imgCount>=2?('mg:'+Date.now().toString(36)+Math.random().toString(36).slice(2,6)):'';
  _mediaPreviewState.sending=true;
  const btn=$('mediaPreviewSendBtn');if(btn)btn.disabled=true;
  closeModal('m-media-preview');
  for(const it of items){
    if(it.isImg)await sendDesktopImageFile(it.file,targetSession,{sendOriginal,mediaGroupId});
    else await sendDesktopAttachmentFile(it.file,targetSession);
  }
  if(caption&&current===targetSession){
    const inp=$('msgInput');
    if(inp){
      const prev=inp.value;
      inp.value=caption;
      try{send();}finally{
        if(prev){
          inp.value=prev;
          if(sessions[current])sessions[current].draft=prev;
          resizeDesktopMsgInput();
        }
      }
    }
  }
}
function handleDesktopClipboardScreenshot(payload){
  if(!payload||typeof payload.pngBase64!=='string'||!payload.pngBase64)return false;
  if(!me||deskLocked)return false;
  if(!current){
    toast('已捕获截图，请先选择一个聊天会话再发送','err');
    return false;
  }
  try{
    const bin=atob(payload.pngBase64);
    const bytes=new Uint8Array(bin.length);
    for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
    const fileName='屏幕截图_'+new Date().toISOString().replace(/[:.]/g,'-').slice(0,19)+'.png';
    const file=(typeof File==='function')
      ?new File([bytes],fileName,{type:'image/png'})
      :Object.assign(new Blob([bytes],{type:'image/png'}),{name:fileName});
    openMediaPreviewModal([file],{source:'screenshot'});
    return true;
  }catch(_){
    return false;
  }
}
function extractClipboardMediaFiles(clipboardData){
  const out=[],seen=new Set();
  const pushUnique=file=>{
    if(!file)return;
    const key=[file.name||'',file.size||0,file.type||''].join('|');
    if(seen.has(key)&&file.name)return;
    seen.add(key);
    out.push(file);
  };
  const items=(clipboardData&&clipboardData.items)||[];
  for(const it of items){
    if(it&&it.kind==='file'){
      const f=it.getAsFile();
      if(f)pushUnique(f);
    }
  }
  if(!out.length){
    const files=(clipboardData&&clipboardData.files)||[];
    for(const f of files)pushUnique(f);
  }
  return out;
}
function extractDroppedMediaFiles(dataTransfer){
  const files=[],items=(dataTransfer&&dataTransfer.items)||[];
  let skippedDir=false;
  if(items.length){
    for(const it of items){
      if(!it||it.kind!=='file')continue;
      const entry=typeof it.webkitGetAsEntry==='function'?it.webkitGetAsEntry():null;
      if(entry&&entry.isDirectory){skippedDir=true;continue;}
      const f=it.getAsFile();
      if(f)files.push(f);
    }
  }else{
    for(const f of ((dataTransfer&&dataTransfer.files)||[]))if(f)files.push(f);
  }
  return {files,skippedDir};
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
    if(window.__pendingQrFriendFp){
      const exactFp=matches.find(r=>r.fp&&String(r.fp).toUpperCase()===String(window.__pendingQrFriendFp).toUpperCase());
      if(exactFp){window.__pendingQrFriendFp='';renderPick(exactFp);return;}
    }
    window._matches=matches;
    box.innerHTML='<div class="hint mut" style="margin-top:10px">发现 '+matches.length+' 条历史同名记录，请选中后填入其验证码：</div>'+
      matches.map((r,i)=>`<div class="result-card"><div class="rn"><span class="dot ${r.online?'on':''}"></span>${esc(r.name)}<span style="font-size:11px;color:var(--muted);display:inline-flex;align-items:center;gap:4px"><img class="av-preset" style="width:18px;height:18px;border-radius:50%" src="img/av-${esc(AV_IDS.includes(r.space.avatar)?r.space.avatar:'whale')}.jpg" alt="">${r.online?'在线':'离线'}</span></div>
      <div class="rf">服务器已绑定身份 · 验证后自动建立加密档案</div>
      <button class="btn-mini acc" style="margin-top:9px" onclick="renderPick(_matches[${i}])">选这位</button></div>`).join('');
  }catch(err){
    box.innerHTML='<div class="hint err" style="margin-top:10px">查询失败：'+esc(formatDesktopNetError(err,API))+'</div>';
  }
}
let pick=null;
function renderPick(r){
  pick=r;
  $('findResult').innerHTML=`
    <div class="result-card">
      <div class="rn"><span class="dot ${r.online?'on':''}"></span>${esc(r.name)}<span style="font-size:11px;color:var(--muted);display:inline-flex;align-items:center;gap:4px"><img class="av-preset" style="width:18px;height:18px;border-radius:50%" src="img/av-${esc(AV_IDS.includes(r.space.avatar)?r.space.avatar:'whale')}.jpg" alt="">${r.online?'在线':'离线 · '+r.lastSeen}</span></div>
      <div class="rf">服务器已绑定身份 · 验证后自动建立加密档案</div>
    </div>
    <div class="field"><label>填入 ${esc(r.name)} 的<b>加好友验证码</b>（对方通过安全渠道告诉你）</label>
      <div class="row"><input id="findCode" placeholder="对方的加好友验证码" style="font-family:var(--mono)" onkeydown="if(event.key==='Enter')verifyPick()">
      <button class="btn-mini acc" onclick="verifyPick()">验证并添加</button></div>
      <div class="hint err hidden" id="codeErr">验证码不正确——请核对对方发给你的码</div>
    </div>
    <div class="steps hidden" id="addSteps"></div>`;
  if(window.__pendingQrFriendVc){
    $('findCode').value=window.__pendingQrFriendVc;
    window.__pendingQrFriendVc='';
  }
  $('findCode').focus();
}
function maybeAutoRenotifyPendingFriend(f){
  if(!f||!f.real||f.group||f.selfDevice||f.friendState!=='pending_ack'||f._autoRenotified)return;
  const ws=activeWorkspace();
  if(!ws||ws.kind!=='cloud'||!window.NET||typeof NET.notifyAdd!=='function')return;
  f._autoRenotified=true;
  const srv=curSrv();
  const fromNick=ws.cloudNick||(srv&&srv.cloudNick)||'';
  const toNick=f.addToNick||f.cloudNick||f.name;
  const vc=f.addVc!=null?f.addVc:'';
  NET.notifyAdd(toNick,vc,fromNick).then(res=>{
    if(res&&res.ok){
      outbox=outbox.filter(t=>!(t&&t.kind==='friend-notify'&&t.fp===f.fp));
      persistState();
    }
  }).catch(()=>{});
}
async function resendFriendAdd(key){
  const f=friend(key)||(friends||[]).find(x=>x&&x.fp===key);
  if(!f||!f.real||f.group||!f.fp||!window.NET||typeof NET.notifyAdd!=='function')return;
  const ws=activeWorkspace(),srv=curSrv();
  if(!ws||ws.kind!=='cloud'){toast('请先切换到对应云端服务器工作区再重发好友验证','err');return;}
  const fromNick=ws.cloudNick||(srv&&srv.cloudNick)||'';
  const toNick=f.addToNick||f.cloudNick||f.name;
  const vc=f.addVc!=null?f.addVc:'';
  const n=await NET.notifyAdd(toNick,vc,fromNick);
  if(n&&n.ok){
    outbox=outbox.filter(t=>!(t&&t.kind==='friend-notify'&&t.fp===f.fp));
    f.addNotifiedAt=Date.now();
    clearTimeout(saveTimer);saveNow();
    toast(n.delivered?`已向「${f.cloudNick||f.name}」重新发送好友验证，等待对方确认`:`已向「${f.cloudNick||f.name}」发送好友验证，等待对方上线同步`,'ok');
  }else{
    if(!n||n.status===0||n.status>=500){
      const taskId='fadd:'+f.fp;
      const task={id:taskId,kind:'friend-notify',wsId:ws.id,fp:f.fp,code:f.code||null,toNick,vc,fromNick,attempts:0,nextAt:Date.now()+5000,createdAt:Date.now()};
      const idx=outbox.findIndex(t=>t&&outboxTaskId(t)===taskId);
      if(idx>=0)outbox[idx]=task;else outbox.push(task);
      scheduleOutbox(task,5000);
      persistState();
      toast('网络受阻，好友验证已加入自动重试队列','err');
    }else{
      toast('重发好友验证失败：'+(n.error||'对方可能已取消公开自举或修改验证码'),'err');
    }
  }
}
async function verifyPick(){
  const r=pick;
  const vcVal=($('findCode')?.value||'').trim();
  // B6/B7：验证码交服务器比对哈希；B7 起通过 SignalDO 通知对方并交换公钥
  let d;
  try{
    d=await api('/verify',{method:'POST',body:JSON.stringify({nick:r.name,vc:vcVal})});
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
  const step=async t=>{st.innerHTML+='<div>▸ '+t+'</div>';await sleep(320)};
  await step('验证码正确 ✓');
  await step('交换公钥，校验标记 key '+r.fp.slice(0,11)+'… ✓');
  const ws=activeWorkspace(),srv=curSrv();
  const myCloudNick=(ws&&ws.kind==='cloud'&&ws.cloudNick)||(srv&&srv.cloudNick)||'';
  const existing=friends.find(f=>f&&f.real&&f.fp===r.fp);
  if(existing&&existing.friendState!=='removed'&&!existing.removedByPeer&&existing.friendState!=='pending_ack'){
    closeModal('m-find');toast('该用户已经是好友','');return;
  }
  let targetFriend=existing;
  if(targetFriend){
    targetFriend.code=d.code;targetFriend.pub=d.pub;targetFriend.pinnedPub=(d.pub&&d.pub.x25519)||targetFriend.pinnedPub||'';
    targetFriend.cloudNick=r.name;if(!targetFriend.localNick)targetFriend.name=r.name;
    targetFriend.serverUrl=API;targetFriend.online=!!r.online;targetFriend.lastSeen=r.lastSeen;
    targetFriend.friendState='pending_ack';targetFriend.removedByPeer=false;
    targetFriend.addVc=vcVal;targetFriend.addToNick=r.name;targetFriend.addNotifiedAt=Date.now();
    delete targetFriend._autoRenotified;
  }else{
    targetFriend={
      name:r.name,localNick:null,cloudNick:r.name,serverUrl:API,localExchanged:false,
      fp:r.fp,ip:null,code:d.code,pub:d.pub,pinnedPub:(d.pub&&d.pub.x25519)||'',
      lastSeen:r.lastSeen,online:r.online,mode:'relay',avatar:r.space.avatar,space:r.space,real:true,
      friendState:'pending_ack',removedByPeer:false,addVc:vcVal,addToNick:r.name,addNotifiedAt:Date.now()
    };
    targetFriend.sid=friendId(targetFriend);
    friends.push(targetFriend);
    sessions[targetFriend.sid]=sessions[targetFriend.sid]||{unread:0,lastT:Date.now(),msgs:[]};
  }
  let notifyRes={ok:false,delivered:false,error:'网络层未加载'};
  if(window.NET){
    // 铁律 4：云端好友默认仅走加密中继（allowP2P:false），不暴露本机 IP
    NET.registerPeer(r.fp,{code:d.code,pub:d.pub,name:r.name,allowP2P:false});
    syncDesktopWorkspacePeers();
    notifyRes=await NET.notifyAdd(r.name,vcVal,myCloudNick);
    if(notifyRes&&notifyRes.ok){
      await step(notifyRes.delivered?'已通知对方（在线），等待对方回执确认':'对方离线：验证已暂存服务端，上线后自动送达');
    }else{
      await step('通知对方受阻（'+esc((notifyRes&&notifyRes.error)||'网络异常')+'），已加入自动重试队列');
      const taskId='fadd:'+r.fp;
      const task={id:taskId,kind:'friend-notify',wsId:(ws&&ws.id)||null,fp:r.fp,code:d.code,toNick:r.name,vc:vcVal,fromNick:myCloudNick,attempts:0,nextAt:Date.now()+5000,createdAt:Date.now()};
      const oi=outbox.findIndex(t=>t&&outboxTaskId(t)===taskId);
      if(oi>=0)outbox[oi]=task;else outbox.push(task);
      scheduleOutbox(task,5000);
    }
    await step('云端加密中继通道已就绪（如需 P2P 直连，可在通讯录中点击「加入本地账户」）');
  }else{
    await step('档案已建立（网络层未加载）');
  }
  clearTimeout(saveTimer);saveNow();
  closeModal('m-find');
  openSession(targetFriend.sid);
  if(!notifyRes||!notifyRes.ok){
    toast('已记录「'+r.name+'」，但通知对方受阻，将自动重试同步','err');
  }else if(!notifyRes.delivered){
    toast('已向「'+r.name+'」发送好友验证，等待对方上线同步','ok');
  }else{
    toast('已向「'+r.name+'」发送好友验证，等待对方确认','ok');
  }
}

/* ================= 资料弹卡（QQ式）/ 身份栏弹窗 / 收藏 / 直连 ================= */
function curFriend(){return friend(current)}
function toggleMePop(){$('mePop')?.classList.toggle('hidden')}
function closeMePop(){$('mePop')?.classList.add('hidden')}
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
function togglePeerCard(ev){
  if(ev&&ev.stopPropagation)ev.stopPropagation();
  if(!current)return;
  const pc=$('peerCard');
  if(pc&&!pc.classList.contains('hidden')&&cardPerson===current){hidePeerCard();return;}
  openPersonCard(current,ev);
}
function openPersonCard(n,ev){
  if(ev&&ev.stopPropagation)ev.stopPropagation();
  const p=personByName(n);if(!p)return;
  cardPerson=n;
  const pc=$('peerCard');if(!pc)return;
  pc.innerHTML=p.group?groupCardHTML(p):friendCardHTML(p,n===current);
  pc.classList.remove('hidden');
}
function friendCardHTML(f,isCur){
  const canChat=!!friends.find(x=>friendId(x)===friendId(f));
  const fs=sessionFor(f);
  const ws=activeWorkspace();
  const canDirect=!ws||ws.kind==='local'||!!f.selfDevice;
  return `<button class="pc-x" onclick="hidePeerCard()"><svg class="ic"><use href="#i-x"/></svg></button>
  <div class="pc-head"><div class="avatar sp-avatar">${avatarHTML(f)}</div>
    <div style="min-width:0"><div class="pc-n">${esc(f.name)}</div>${badgeHTML(f)}</div></div>
  ${(f.space&&f.space.sign)?'<div class="pc-sign">「'+esc(f.space.sign)+'」</div>':''}
  <div class="pc-kv"><span>标记 key（公钥指纹）</span><span class="v" title="点击复制" onclick="copyText(cardF().fp)">${f.fp}</span></div>
  ${(f.ip&&f.ip!=='—')?'<div class="pc-kv"><span>最近 IP</span><span class="v" title="点击复制" onclick="copyText(cardF().ip)">'+f.ip+'</span></div>':''}
  <div class="pc-kv"><span>上次在线</span><span>${f.online?'现在在线':f.lastSeen}</span></div>
  <span class="pc-sec">TA 的晒晒</span>
  ${(f.space&&f.space.posts&&f.space.posts.length)?f.space.posts.slice(0,2).map(p=>'<div class="post"><div class="pt">'+esc(p.text)+(p.img?' 🖼':'')+'<div class="ptm">'+esc(p.t)+'</div></div></div>').join(''):'<div class="hint mut" style="margin:4px 0">还没有动态</div>'}
  <div class="pc-btns">
    ${(canChat&&!isCur)?'<button class="btn-mini acc" style="flex:1;justify-content:center" onclick="openChatWith(\''+friendId(f)+'\')"><svg class="ic"><use href="#i-send"/></svg>发消息</button>':''}
    <button class="btn-mini acc" style="flex:1;justify-content:center" onclick="togglePin(\''+friendId(f)+'\')"><svg class="ic"><use href="#i-pin"/></svg>${fs&&fs.pinned?'取消置顶':'置顶会话'}</button>
    ${(canChat&&!f.group)?'<button class="btn-mini acc" style="flex:1;justify-content:center" onclick="inviteUI(\''+esc(f.fp||friendId(f))+'\',event)"><svg class="ic"><use href="#i-radio"/></svg>邀请入群</button>':''}
    <button class="btn-mini acc" style="flex:1;justify-content:center" onclick="openSpace(\''+friendId(f)+'\')"><svg class="ic"><use href="#i-card"/></svg>查看空间</button>
    ${(canChat&&!f.group&&!isPeerBlocked(f.fp))?'<button class="btn-mini" style="flex:1;justify-content:center;color:var(--danger)" onclick="blockDesktopPeer(\''+esc(friendId(f))+'\')"><svg class="ic"><use href="#i-shield"/></svg>拉黑此联系人</button>':''}
    ${(isCur&&canChat&&!f.online&&canDirect)?'<button class="btn-connect" onclick="directConnect()"><svg class="ic"><use href="#i-zap"/></svg>直连</button>':''}
  </div>`;
}
function avatarOf(name){
  if(name==='我'||name===me.nick)return me.space;
  const r=REGISTRY.find(x=>x.name===name);
  return r?r.space:{avatar:name[0]};
}
function groupCardHTML(f){
  if(typeof normalizeDesktopGroup==='function')normalizeDesktopGroup(f);
  const GP=window.CFWGroupProtocol;
  const onlineSet=typeof getOnlinePeerFpSet==='function'?getOnlinePeerFpSet():new Set([me&&me.fp].filter(Boolean));
  const rosterEntries=f.roster?Object.values(f.roster):[];
  const roleOrder={owner:0,admin:1,host:2,member:3};
  rosterEntries.sort((a,b)=>{
    const ra=GP?GP.getMemberRole(f,a.fp):'member';
    const rb=GP?GP.getMemberRole(f,b.fp):'member';
    return (roleOrder[ra]??9)-(roleOrder[rb]??9);
  });
  const roleTag=role=>role==='owner'?'<span class="grp-role-badge owner">👑 群主</span>':role==='admin'?'<span class="grp-role-badge admin">🛡️ 管理员</span>':role==='host'?'<span class="grp-role-badge host">🎙️ 主持</span>':'';
  const meeting=GP?GP.computeMeetingState(f,{
    onlineFps:onlineSet,
    cloudLedgerAvailable:typeof hasActiveMod==='function'?hasActiveMod('offline-mailbox'):false,
    myFp:me&&me.fp||''
  }):null;
  return `<button class="pc-x" onclick="hidePeerCard()"><svg class="ic"><use href="#i-x"/></svg></button>
  <div class="pc-head"><div class="avatar sp-avatar">${avatarHTML(f)}</div>
    <div style="min-width:0"><div class="pc-n">${esc(f.name)}</div>${badgeHTML(f)}</div></div>
  ${meeting?'<div style="margin-top:8px"><span class="grp-meeting-pill '+esc(meeting.muted?'muted':meeting.mode)+'">'+esc(formatMeetingPillLabel(meeting))+'</span></div>':''}
  ${f.announcement?'<div class="pc-sign">📢 '+esc(f.announcement)+'</div>':''}
  <span class="pc-sec">成员（${rosterEntries.length}）· 角色与在线状态</span>
  <div class="pc-members">${rosterEntries.map(rec=>{
    const isMe=me&&rec.fp===me.fp;
    const label=isMe?(currentDisplayNick()+'（我）'):(rec.nick||fpToName(rec.fp)||rec.fp.slice(0,8));
    const role=GP?GP.getMemberRole(f,rec.fp):'member';
    const mInfo=GP&&typeof GP.isMemberMuted==='function'?GP.isMemberMuted(f,rec.fp):{muted:false};
    const muteTag=mInfo.muted?'<span class="mute-pill">🔇 '+esc(tDesk('group.mutedBadge','已禁言'))+'</span>':'';
    const on=isMe||onlineSet.has(rec.fp);
    const sp=isMe?me.space:avatarOf(label);
    return '<div class="pc-m"><div class="avatar">'+avatarHTML({avatar:sp&&sp.avatar},label)+'</div><span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+esc(label)+'</span>'+roleTag(role)+muteTag+'<span class="dot '+(on?'on':'')+'"></span></div>';
  }).join('')}</div>
  <div class="pc-kv" style="margin-top:9px"><span>群验证码（拉人用）</span><span class="v" title="点击复制" onclick="copyText(cardF().vc)">${esc(f.vc||'')}</span></div>
  <div class="pc-btns" style="margin-top:10px">
    <button class="btn-mini acc" style="flex:1;justify-content:center" onclick="hidePeerCard();openGroupManageModal()"><svg class="ic"><use href="#i-contacts"/></svg>管理群聊与角色</button>
  </div>`;
}
async function directConnect(){
  const f=curFriend();
  if(!f||f.group){toast('群聊暂不支持直连','err');return}
  hidePeerCard();
  const ws=activeWorkspace();
  if(ws&&ws.kind==='cloud'&&!f.selfDevice){
    toast('云端联系人仅走加密中继以防漏 IP，如需直连请先在通讯录中点击「加入本地账户」','err');
    return;
  }
  // B8/B11：仅本地账户好友 / 自有设备允许尝试 WebRTC 直连
  if(f.real&&window.NET){
    NET.registerPeer(f.fp,{code:f.code,pub:f.pub,name:f.name,allowP2P:true});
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
  step('直连 '+f.ip+' …');
  await sleep(800);
  step('标记 key 校验一致 ✓ 建立直连');
  f.online=true;f.mode='direct';f.lastSeen='现在在线';
  await sleep(500);
  log.classList.add('hidden');
  renderBadge();openSessionState();
  toast('与「'+f.name+'」重新建立直连','ok');
  setTimeout(()=>{markRead(f.name);pushMsg(f.name,'them','重连成功——凭 IP+key 直接拉起来的，没走服务器 🔒')},700);
}
function openSessionState(){$('msgInput').disabled=false;$('sendBtn').disabled=false;$('msgInput').placeholder=getDesktopMsgPlaceholder()}

/* ================= 星标收藏 ================= */
function toggleStar(i){
  const m=sessions[current].msgs[i];if(!m)return;
  m.star=!m.star;
  toast(m.star?'已星标收藏':'已取消星标');
  persistState();
  renderMessages();renderFavCount();
}
function renderFavCount(){
  let c=0;Object.values(sessions).forEach(s=>s.msgs.forEach(m=>{if(m.star)c++}));
  const el=$('favCount');if(el)el.textContent=c?('('+c+')'):'';
}
function openFav(){
  const rows=[];
  Object.keys(sessions).forEach(n=>sessions[n].msgs.forEach((m)=>{if(m.star)rows.push({n,m})}));
  $('favList').innerHTML=rows.length
    ?rows.map(r=>{const f=friend(r.n),label=f?f.name:r.n;const summary=r.m.recall?'（此消息已撤回）':(r.m.text||(r.m.img?'[图片]':r.m.audio?'[语音]':r.m.file?('[文件] '+(r.m.file.name||'未命名')):'消息'));return '<div class="post" style="cursor:pointer" onclick="closeModal(\'m-fav\');showPage(\'chat\');openSession(\''+esc(r.n)+'\')"><div class="pt"><b style="font-size:11px;color:var(--accent-ink)">'+esc(label)+'</b><div>'+esc(summary)+'</div><div class="ptm">'+esc(r.m.t||'')+'</div></div></div>'}).join('')
    :'<div class="hint mut" style="margin-top:6px">还没有星标消息——把鼠标移到消息上，点时间旁的 ☆ 试试</div>';
  openModal('m-fav');
}

function renderSpaceSidebar(){
  const side=$('side-space');if(!side||!me)return;
  const people=friends.filter(f=>!f.group);
  const myNick=currentDisplayNick();
  const ws=activeWorkspace();
  if(spaceTarget!=='me'&&!people.find(f=>friendId(f)===spaceTarget))spaceTarget='me';
  side.innerHTML=`<div class="side-view-head"><div><div class="side-view-kicker">空间</div><div class="side-view-title">空间联系人</div></div><span class="side-view-count">${people.length+1} 位</span></div>
    <div class="side-view-list"><div class="side-section-title">自己与联系人</div>
      <div class="side-contact ${spaceTarget==='me'?'sel':''}" data-space-target="me"><div class="avatar">${avatarHTML(me.space)}</div><div class="meta"><div class="name">${esc(myNick)}（我）</div><div class="sub">${ws&&ws.kind==='cloud'?'本云端独立空间':'本机私有空间'} · 可编辑</div></div><span class="dot on"></span></div>
      ${people.map(f=>{const key=friendId(f);return `<div class="side-contact ${spaceTarget===key?'sel':''}" data-space-target="${esc(key)}"><div class="avatar">${avatarHTML(f)}</div><div class="meta"><div class="name">${esc(f.name)}</div><div class="sub">${f.online?'在线':'离线'} · 空间</div></div><span class="dot ${f.online?'on':''}"></span></div>`}).join('')||'<div class="side-empty">还没有联系人。添加好友后即可查看对方空间。</div>'}
    </div>`;
  side.querySelectorAll('[data-space-target]').forEach(el=>{
    const key=el.dataset.spaceTarget;
    el.addEventListener('click',()=>{spaceTarget=key;renderSpaceSidebar();renderSpacePage()});
    // “我”没有联系人档案，不显示联系人菜单；其他空间联系人与聊天保持同一套右键操作。
    if(key!=='me')el.addEventListener('contextmenu',e=>{e.preventDefault();openContextMenu(e,key)});
  });
}
function renderSpacePage({fetchRemote=true}={}){
  const title=$('spacePageTitle'),kicker=$('spacePageKicker'),sub=$('spacePageSub');
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  if(spaceTarget==='me'||!friend(spaceTarget)){
    const ws=activeWorkspace();
    if(kicker)kicker.textContent=ws&&ws.kind==='cloud'?(isEn?'Isolated Cloud Profile · Never written back locally':'本云端独立资料 · 绝不回写本地'):(isEn?'Local Private Profile · Never uploaded':'本机私有资料 · 绝不上传云端');
    if(title)title.textContent=tDesk('space.title','空间');
    if(sub)sub.textContent=isEn?('Viewing: '+currentDisplayNick()+"'s Space (isolated per account)."):('当前查看：'+currentDisplayNick()+' 的空间（与其它账户完全隔离）。');
    renderMySpacePage();
    return;
  }
  const p=friend(spaceTarget);
  if(kicker)kicker.textContent=isEn?'Contact Profile · E2E Encrypted':'联系人资料 · 加密读取';
  if(title)title.textContent=tDesk('space.title','空间');
  if(sub)sub.textContent=isEn?('Viewing: '+p.name+"'s Space via E2E encrypted channel."):('当前查看：'+p.name+' 的空间；通过端到端加密通道从对方本机读取。');
  renderOtherSpacePage(p,{fetchRemote});
}
function renderOtherSpacePage(p,{fetchRemote=true}={}){
  const body=$('spacePageBody');if(!body)return;
  if(fetchRemote&&p.real&&window.NET)NET.sendTo(p.fp,{t:'space-req'}).catch(()=>{});
  const sp=p.space||{avatar:p.avatar,sign:'（对方未设置）',since:'—',posts:[]};
  const posts=sp.posts||[];
  body.innerHTML=`<div class="detail-page space-detail-page">
    <div class="space-cover-banner">
      <div class="space-cover-bg" aria-hidden="true"></div>
      <div class="space-cover-content">
        <div class="avatar">${avatarHTML(p,p.name)}</div>
        <div style="min-width:0;flex:1">
          <div class="space-cover-name">${esc(p.name)}</div>
          <div class="space-cover-sign">${esc(sp.sign||'（对方未设置签名）')}</div>
        </div>
        <span class="space-cover-badge">${p.online?'在线 · 加密读取':'离线 · 本地缓存'}</span>
      </div>
    </div>
    <div class="detail-actions"><button class="btn-mini acc" type="button" onclick="showPage('chat');openSession('${esc(friendId(p))}')"><svg class="ic"><use href="#i-chat"/></svg>发消息</button><button class="btn-mini" type="button" onclick="showPage('contacts');contactsTarget='${esc(friendId(p))}';renderContactsPage()"><svg class="ic"><use href="#i-contacts"/></svg>查看资料</button></div>
    <div class="detail-section-title">资料</div><div class="detail-kv"><span>签名</span><span>${esc(sp.sign||'（对方未设置）')}</span></div><div class="detail-kv"><span>加入时间</span><span>${esc(sp.since||'—')}</span></div>
    <div class="detail-section-title">TA 的晒晒</div>${posts.length?posts.map(p2=>{const text=typeof p2==='string'?p2:p2.text||'';const time=typeof p2==='string'?'历史':p2.t||'';const imgSrc=safeMediaUrl(typeof p2!=='string'?(p2.thumb||p2.img):null);return '<div class="post"><div class="pt">'+esc(text)+(imgSrc?'<img class="msg-img" src="'+esc(imgSrc)+'" onclick="showImageLightbox(\''+esc(imgSrc)+'\')">':'')+'<div class="ptm">'+esc(time)+'</div></div></div>'}).join(''):'<div class="hint mut">还没有动态</div>'}</div>`;
}
function viewSpaceInPage(key){spaceTarget=key;showPage('space')}

/* ================= 个人空间（Build 161：三态严格解耦 浏览态 / 资料弹窗 / 发动态弹窗） ================= */
function openSpaceProfileModal(){
  if(!me)return;
  const isCloud=activeWorkspace()?.kind==='cloud';
  const lbl=$('spNickLabel'),hint=$('spNickHint'),sub=$('spProfileSub');
  if(lbl)lbl.textContent=isCloud?'本服独立云端昵称（不改本地自称）':'本地昵称（仅存本机，绝不上传云端）';
  if(hint)hint.textContent=isCloud?'仅作用于当前云端服务器，已自举时同步至该服；与本地昵称完全隔离。':'仅作用于本地账户与已引入本地的好友，绝不会同步到任何云服务器。';
  if(sub)sub.textContent=isCloud?'当前编辑：云端工作区独立资料（绝不回写本地身份）。':'当前编辑：本机私有空间资料（绝不上传任何云端服务器）。';
  if($('spNick'))$('spNick').value=currentDisplayNick();
  if($('spSign'))$('spSign').value=(me.space&&me.space.sign)||'';
  setAvatar($('spAvPrevModal'),me.space,currentDisplayNick());
  renderAvGrid();
  openModal('m-space-profile');
}
function openSpaceComposeModal(){
  if(!me)return;
  if($('postText'))$('postText').value='';
  const chip=$('postImgChip');
  if(chip)chip.textContent=postImg?'已选配图 ✓':'可选一张配图';
  openModal('m-space-compose');
  if($('postText'))$('postText').focus();
}
function renderMySpacePage(){
  const body=$('spacePageBody');
  if(!body||!me)return;
  const isCloud=activeWorkspace()?.kind==='cloud';
  const postCount=(me.space&&Array.isArray(me.space.posts))?me.space.posts.length:0;
  body.innerHTML=`
    <div class="space-cover-banner">
      <div class="space-cover-bg" aria-hidden="true"></div>
      <div class="space-cover-content">
        <div class="avatar" id="spAvPrev"></div>
        <div style="min-width:0;flex:1">
          <div class="space-cover-name">${esc(currentDisplayNick())}</div>
          <div class="space-cover-sign">${esc(me.space.sign||'点击右侧「编辑资料」设置个性签名…')}</div>
        </div>
        <div class="space-cover-actions">
          <button class="space-cover-edit-btn" type="button" id="spaceEditProfileBtn" onclick="openSpaceProfileModal()"><svg class="ic"><use href="#i-edit"/></svg>编辑资料</button>
          <button class="space-cover-compose-btn" type="button" id="spaceComposeBtn" onclick="openSpaceComposeModal()"><svg class="ic"><use href="#i-plus"/></svg>发动态</button>
        </div>
      </div>
    </div>
    <div class="detail-section-title" style="display:flex;align-items:center;justify-content:space-between">
      <span>我的动态 · ${postCount} 条</span>
      <span style="font-size:11px;color:var(--muted)">${isCloud?'云端独立空间 · 仅本服好友可见':'本机私有空间 · 仅本地好友可见'}</span>
    </div>
    <div id="postList"></div>`;
  setAvatar($('spAvPrev'),me.space,currentDisplayNick());
  renderPosts();
}
function openSpace(who){
  hidePeerCard();
  if(who==='me'){
    spaceTarget='me';
    showPage('space');
    return;
  }
  const linked=friend(who);
  if(linked&&!linked.group){spaceTarget=friendId(linked);showPage('space');return}
  toast('该联系人暂无可查看的空间','err');
}
function renderPosts(){
  const box=$('postList');if(!box)return;
  box.innerHTML=(me.space.posts&&me.space.posts.length)
    ?me.space.posts.map((p,i)=>{const imgSrc=safeMediaUrl(p.thumb||p.img);return `<div class="post"><div class="pt">${esc(p.text)}${imgSrc?'<img class="msg-img" src="'+esc(imgSrc)+'" onclick="showImageLightbox(\''+esc(imgSrc)+'\')">':''}<div class="ptm">${esc(p.t)}</div></div><button class="del" title="删除" onclick="delPost(${i})"><svg class="ic"><use href="#i-trash"/></svg></button></div>`;}).join('')
    :'<div class="hint mut" style="margin-top:8px">还没有动态，点击封面右上角「＋ 发动态」晒一条试试。</div>';
}
let postImg=null;
function postImgPick(inp){
  const f=inp.files&&inp.files[0];if(!f)return;
  const rd=new FileReader();
  rd.onload=async e=>{
    const raw=e.target.result;
    const th=await createAttachmentThumbnail(raw,{fullPreview:true});
    postImg=(th&&th.dataUrl)||raw;
    const c=$('postImgChip');if(c)c.textContent='已选配图 ✓';
  };
  rd.readAsDataURL(f);
}
function doPost(){
  const inp=$('postText');
  const v=(inp?inp.value:'').trim();
  if(!v&&!postImg){toast('请填写动态内容或选择一张配图','err');return;}
  me.space.posts.unshift({text:v||(postImg?'[图片]':''),thumb:postImg||null,t:'今天 '+nowT()});
  postImg=null;
  if(inp)inp.value='';
  const c=$('postImgChip');if(c)c.textContent='可选一张配图';
  closeModal('m-space-compose');
  if(currentPage==='space'&&spaceTarget==='me')renderMySpacePage();
  else renderPosts();
  persistState();
  broadcastSpace();
  toast('已发布到我的空间并同步给在线好友','ok');
}
function delPost(i){
  me.space.posts.splice(i,1);
  if(currentPage==='space'&&spaceTarget==='me')renderMySpacePage();
  else renderPosts();
  persistState();broadcastSpace();
}
async function loadAvatar(inp){
  const f=inp.files&&inp.files[0];if(!f)return;
  try{
    let dataUrl=await compressImageFileToDataUrl(f,{maxEdge:256,square:true,quality:0.82});
    if(dataUrl.length>MAX_AVATAR_IMG_LEN)dataUrl=await compressImageFileToDataUrl(f,{maxEdge:192,square:true,quality:0.68});
    const safe=validAvatarImg(dataUrl);
    if(!safe){toast('头像图片过大或格式不支持（需 <= 250KB）','err');return;}
    me.space.avatarImg=safe;
    if($('spAvPrev'))setAvatar($('spAvPrev'),me.space);
    if($('spAvPrevModal'))setAvatar($('spAvPrevModal'),me.space);
    renderAvGrid();
  }catch(e){toast('读取头像失败：'+(e&&e.message||e),'err');}
}
function clearAvatarImg(){
  me.space.avatarImg=null;
  if($('spAvPrev'))setAvatar($('spAvPrev'),me.space);
  if($('spAvPrevModal'))setAvatar($('spAvPrevModal'),me.space);
  if($('avGrid'))renderAvGrid();
}
function renderAvGrid(){
  const g=$('avGrid');if(!g)return;
  g.innerHTML=AV_IDS.map(id=>`<div class="av-sw ${(!me.space.avatarImg&&me.space.avatar===id)?'sel':''}" title="${AV_NAMES[id]}" onclick="pickAv('${id}')"><img class="av-preset" src="img/av-${id}.jpg" alt="${AV_NAMES[id]}"></div>`).join('');
}
function pickAv(id){
  me.space.avatar=id;me.space.avatarImg=null;
  if($('spAvPrev'))setAvatar($('spAvPrev'),me.space);
  if($('spAvPrevModal'))setAvatar($('spAvPrevModal'),me.space);
  renderAvGrid();toast('已选用默认头像：'+AV_NAMES[id]);
}
async function saveSpace(){
  const nick=$('spNick').value.trim();
  if(nick.length<2||nick.length>16){toast('昵称需要 2–16 个字符','err');return}
  const ws=activeWorkspace();
  const isCloud=!!(ws&&ws.kind==='cloud');
  const oldNick=currentDisplayNick();
  const oldSign=me.space.sign;
  me.space.sign=$('spSign').value.trim();
  if(isCloud){
    // 铁律 1：云端空间只改当前云端工作区，绝不覆盖 me.localNick
    const s=curSrv();
    if(nick!==oldNick&&s&&s.bootstrapped&&me.code){
      try{
        await api('/bootstrap',{method:'POST',body:JSON.stringify({code:me.code,nick,vc:s.vc||''})});
        s.code=me.code;
      }catch(err){me.space.sign=oldSign;toast('云端昵称未修改：'+(err.message==='nick already in use'?'这个昵称已被占用':err.message),'err');return}
    }
    ws.cloudNick=nick;ws.space=me.space;
    if(s)s.cloudNick=nick;
  }else{
    // 铁律 1：本地空间绝不触发 /bootstrap 或触碰云端
    me.localNick=nick;me.nick=nick;
    if(ws){ws.name=nick;ws.space=me.space;}
    if(window.cfw&&window.cfw.identity)await window.cfw.identity.set({nick}).catch(()=>{});
    if(nick!==oldNick){
      const st=ensureWsStore();
      const localList=(st&&st.workspaces&&st.workspaces.local&&st.workspaces.local.friends)||[];
      localList.forEach(lf=>{if(lf&&lf.real&&!lf.group&&!lf.selfDevice&&lf.fp)sendLocalIdExchange(lf.fp,false);});
    }
  }
  closeModal('m-space-profile');renderIdentity();renderServers();persistState();
  if(currentPage==='space'){renderSpaceSidebar();renderSpacePage()}
  broadcastSpace();
  toast(isCloud?'当前云端空间已保存（未影响本地资料）':'本地空间已保存（未上传云端）','ok');
}

/* ================= 设置（多服务器 / 验证码 / 路由号） ================= */
async function refreshPresence(){
  const ws=activeWorkspace();
  const s=ws&&ws.kind==='cloud'?curSrv():null;
  const code=s&&s.code||me&&me.code;
  if(!s||!s.bootstrapped||!code)return;
  try{
    const info=window.cfw?.identity?await window.cfw.identity.get().catch(()=>null):null;
    const d=await api('/heartbeat',{method:'POST',body:JSON.stringify({code,...devicePayload(info)})});
    s.bootstrapped=!!d.listed;
    ws.bootstrapped=!!d.listed;
    if(d.nick){s.cloudNick=d.nick;ws.cloudNick=d.nick;}
    if(d.previousCode)await applyRouteIdChange(d);
    renderIdentity();renderServers();persistState();
  }catch(e){
    if(e&&e.message==='unknown code'&&Number.isInteger(me.cur)&&me.cur>=0){
      s.code=null;ws.code=null;me.code=null;s.bootstrapped=false;ws.bootstrapped=false;
      renderIdentity();renderServers();persistState();
      return;
    }
  }
}
function openSettings(){
  if(!me)return;
  closeChromeAcctMenu();
  renderIdentity();renderServers();renderLook();
  syncDesktopSystemPrefsUI();
  renderCloudWorkspaceSettings();
  if(typeof renderAboutVersionCard==='function')renderAboutVersionCard();
  openModal('m-settings');
}
function renderCloudWorkspaceSettings(){
  const guide=$('cloudWsLocalGuide'),detail=$('cloudWsDetailPane');
  if(!guide||!detail)return;
  const ws=activeWorkspace();
  const isCloud=!!(ws&&ws.kind==='cloud');
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  guide.classList.toggle('hidden',isCloud);
  detail.classList.toggle('hidden',!isCloud);
  if(!isCloud){
    if($('cloudWsGuideTitle'))$('cloudWsGuideTitle').textContent=isEn?'Pure Local Mode (P2P Only)':'当前处于纯本地模式（仅 P2P）';
    if($('cloudWsGuideDesc'))$('cloudWsGuideDesc').textContent=isEn
      ?'You are not connected to any cloud server workspace yet. Join a cloud server to configure its isolated alias, enabled Mods, routing ID, and linked devices.'
      :'尚未连接到云端服务器工作区。接入云端服务器后，可在此管理该服独立马甲、已启用的服务器插件（Mods）、路由号与已登录设备。';
    return;
  }
  const sum=$('cloudWsActiveSummary');
  if(sum){
    const s=curSrv();
    const alias=ws.cloudNick||(s&&s.cloudNick)||'—';
    const srvName=ws.serverName||(s&&s.name)||friendlyServerLabel(ws.serverUrl||API);
    const srvUrl=ws.serverUrl||(s&&s.url)||API||'';
    const pubState=(s&&s.bootstrapped)||ws.bootstrapped?(isEn?'Public Card':'已公开名片'):(isEn?'Private':'私密');
    sum.innerHTML=`
      <div class="provider-ic"><svg class="ic"><use href="#i-radio"/></svg></div>
      <div class="cloud-ws-summary-meta">
        <div class="cloud-ws-summary-name"><span>${esc(srvName)}</span><span class="provider-pill">${esc(isEn?'Alias: ':'马甲 ') + esc(alias)}</span><span class="provider-pill mut">${esc(pubState)}</span></div>
        <div class="cloud-ws-summary-sub">${esc(srvUrl)}</div>
      </div>
      <button type="button" class="btn-mini" onclick="closeModal('m-settings');openBootstrapDialog()">${esc(isEn?'Manage Card':'管理名片')}</button>`;
  }
  const modsBox=$('cloudWsModsList');
  if(modsBox){
    const mf=typeof getActiveWorkspaceManifest==='function'?getActiveWorkspaceManifest():null;
    const modList=(mf&&Array.isArray(mf.mods)?mf.mods:[]).filter(m=>m&&m.enabled!==false);
    const modLabels={
      'cloud-drive':isEn?'Encrypted Cloud Drive':'加密云盘',
      'offline-mailbox':isEn?'Offline Mailbox / Cloud Ledger':'离线信箱 / 云端账本',
      'ai-bot':isEn?'AI Assistant':'AI 助手',
      'media-relay':isEn?'Burn Media Relay':'阅后即焚媒体',
      'invite-code':isEn?'Invite-Only Gate':'邀请码准入',
      'email-gate':isEn?'Email Verification Gate':'邮箱验证准入',
      'quota-guard':isEn?'Quota Guard':'配额防护',
      'web-app':isEn?'Web App Portal':'网页版入口'
    };
    if(!modList.length){
      modsBox.innerHTML=`<span class="cloud-mod-chip mut">${esc(isEn?'Pure core mode — no optional server mods enabled':'核心纯净模式 · 当前服务器未启用扩展插件')}</span>`;
    }else{
      modsBox.innerHTML=modList.map(m=>{
        const id=String(m.id||m.name||'mod');
        const label=modLabels[id]||m.displayName||m.title||id;
        const isYellow=m.tier==='yellow'||m.privacyTier==='yellow'||Boolean(m.halfTierNotice);
        return `<span class="cloud-mod-chip${isYellow?' yellow':''}" title="${esc(id)}">${isYellow?'⚠️ ':''}${esc(label)}</span>`;
      }).join('');
    }
  }
}
function openCloudCredLogin(){
  closeModal('m-settings');
  openCloudJoinModal('','',{expandAdvanced:true});
}
let deviceCache=[];
function deviceSeenText(value){const stamp=Number(value||0);if(!stamp)return '未上报';const age=Math.max(0,Date.now()-stamp);if(age<65000)return '现在在线';if(age<3600000)return Math.floor(age/60000)+' 分钟前';if(age<86400000)return Math.floor(age/3600000)+' 小时前';return Math.floor(age/86400000)+' 天前'}
function renderDevices(){
  const box=$('deviceList');if(!box)return;
  if(!deviceCache.length){box.innerHTML='<div class="hint mut">服务器还没有登记设备。</div>';return}
  box.innerHTML=deviceCache.map(device=>{const current=device.id===me.deviceId;const platform=device.platform==='android'?'Android':'Windows';return `<div class="device-row"><div><b>${esc(device.label||platform)}${current?' · 当前':''}</b><div class="hint mut">${platform} · ${esc(device.id)} · ${deviceSeenText(device.lastSeen)}</div></div><div class="device-actions"><button class="btn-mini" onclick="renameDevice('${esc(device.id)}')">重命名</button>${current?'':'<button class="btn-mini danger" onclick="revokeDevice(\''+esc(device.id)+'\')">撤销</button>'}</div></div>`}).join('');
}
async function refreshDevices(){
  const box=$('deviceList');if(!box)return;
  const ws=activeWorkspace();
  if(!ws||ws.kind==='local'||!me?.code){
    deviceCache=[];
    box.innerHTML='<div class="hint mut">本地账户不连云端，无云端设备槽位。</div>';
    return;
  }
  box.innerHTML='<div class="hint mut">正在读取设备…</div>';
  try{const result=await api('/devices?code='+encodeURIComponent(me.code));deviceCache=Array.isArray(result.devices)?result.devices:[];renderDevices();}
  catch(error){box.innerHTML='<div class="hint err">读取设备失败：'+esc(error.message)+'</div>'}
}
async function renameDevice(id){
  const device=deviceCache.find(item=>item.id===id);if(!device||!me?.code)return;
  const label=await openInAppPrompt('设备名称',device.label||'设备');if(label===null)return;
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
  if(t==='look')syncDesktopSystemPrefsUI();
  if(t==='id'){renderCloudWorkspaceSettings();refreshDevices();}
  if(t==='privacy'){renderDesktopBlocklist();applyDesktopContentProtectionUI(false);try{applyDesktopContentProtectionUI(localStorage.getItem('cfw-content-protection')==='1');}catch(_){}applyDesktopReadReceiptsUI(getDesktopSendReadReceiptsPref());}
  if(t==='srv')renderServers();
  if(t==='about'&&typeof renderAboutVersionCard==='function')renderAboutVersionCard();
}
let zoom=Number(localStorage.getItem('cfw-zoom'))||100;
const DESKTOP_THEMES={paper:'浅海 · 白昼',deep:'深海 · 夜航',forest:'翠林 · 青岚',sunset:'暖阳 · 琥珀',sakura:'樱落 · 微光',graphite:'极简 · 石墨'};
const DESKTOP_WALLPAPERS=new Set(['wave','minimal','dots','aurora','dusk','custom']);
const DESKTOP_AVATAR_PRESETS=['whale','hat','sprout','kite','scarf','hp'];

function setTheme(t,{silent=false}={}){
  const next=Object.prototype.hasOwnProperty.call(DESKTOP_THEMES,t)?t:'paper';
  document.body.dataset.theme=next;
  try{localStorage.setItem('cfw-theme',next);}catch(e){}
  renderLook();
  if(!silent)toast('已切换风格：'+DESKTOP_THEMES[next],'ok');
}
function applyWallpaperToDom(){
  const wp=localStorage.getItem('cfw-wallpaper')||'wave';
  const safeWp=DESKTOP_WALLPAPERS.has(wp)?wp:'wave';
  const customUrl=localStorage.getItem('cfw-wallpaper-custom')||'';
  const dim=Number(localStorage.getItem('cfw-wallpaper-dim'));
  const safeDim=Number.isFinite(dim)?Math.max(0,Math.min(65,dim)):22;
  document.body.dataset.wallpaper=(safeWp==='custom'&&!customUrl)?'wave':safeWp;
  document.documentElement.style.setProperty('--chat-bg-dim',(safeDim/100).toFixed(2));
  if(customUrl&&safeMediaUrl(customUrl)){
    document.documentElement.style.setProperty('--chat-custom-bg',`url("${customUrl.replace(/"/g,'')}")`);
  }else{
    document.documentElement.style.removeProperty('--chat-custom-bg');
  }
}
function setWallpaper(wp,{silent=false}={}){
  const next=DESKTOP_WALLPAPERS.has(wp)?wp:'wave';
  if(next==='custom'&&!localStorage.getItem('cfw-wallpaper-custom')){
    triggerCustomWallpaperUpload();
    return;
  }
  try{localStorage.setItem('cfw-wallpaper',next);}catch(e){}
  applyWallpaperToDom();
  renderLook();
  if(!silent)toast('聊天背景已更新（仅存本机）','ok');
}
function setWallpaperDim(v){
  const n=Math.max(0,Math.min(65,Number(v)||0));
  try{localStorage.setItem('cfw-wallpaper-dim',String(n));}catch(e){}
  applyWallpaperToDom();
}
function triggerCustomWallpaperUpload(){
  const inp=$('customWallpaperInput');if(inp){inp.value='';inp.click();}
}
function compressImageFileToDataUrl(file,{maxEdge=1440,square=false,quality=0.82}={}){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onerror=()=>reject(new Error('读取图片失败'));
    reader.onload=()=>{
      const img=new Image();
      img.onerror=()=>reject(new Error('图片格式不支持'));
      img.onload=()=>{
        const c=document.createElement('canvas');
        const ctx=c.getContext('2d');
        if(square){
          const side=Math.min(img.width,img.height);
          const sx=Math.floor((img.width-side)/2);
          const sy=Math.floor((img.height-side)/2);
          const out=Math.min(maxEdge,side);
          c.width=out;c.height=out;
          ctx.drawImage(img,sx,sy,side,side,0,0,out,out);
        }else{
          const scale=Math.min(1,maxEdge/Math.max(img.width,img.height));
          c.width=Math.max(1,Math.round(img.width*scale));
          c.height=Math.max(1,Math.round(img.height*scale));
          ctx.drawImage(img,0,0,c.width,c.height);
        }
        resolve(c.toDataURL('image/jpeg',quality));
      };
      img.src=reader.result;
    };
    reader.readAsDataURL(file);
  });
}
async function handleCustomWallpaperFile(input){
  const file=input&&input.files&&input.files[0];if(!file)return;
  try{
    const dataUrl=await compressImageFileToDataUrl(file,{maxEdge:1440,square:false,quality:0.8});
    localStorage.setItem('cfw-wallpaper-custom',dataUrl);
    localStorage.setItem('cfw-wallpaper','custom');
    applyWallpaperToDom();renderLook();
    toast('已设置自定义聊天壁纸（仅存本机）','ok');
  }catch(e){toast('设置自定义背景失败：'+(e.message||e),'err');}
}
function clearCustomWallpaper(){
  try{localStorage.removeItem('cfw-wallpaper-custom');localStorage.setItem('cfw-wallpaper','wave');}catch(e){}
  applyWallpaperToDom();renderLook();
  toast('已恢复默认聊天背景','ok');
}
function triggerCustomAvatarUpload(){
  const inp=$('customAvatarInput');if(inp){inp.value='';inp.click();}
}
async function handleCustomAvatarFile(input){
  const file=input&&input.files&&input.files[0];if(!file||!me)return;
  try{
    let dataUrl=await compressImageFileToDataUrl(file,{maxEdge:256,square:true,quality:0.85});
    if(dataUrl.length>MAX_AVATAR_IMG_LEN)dataUrl=await compressImageFileToDataUrl(file,{maxEdge:192,square:true,quality:0.68});
    const safe=validAvatarImg(dataUrl);
    if(!safe)throw new Error('头像压缩后仍超过 250KB，请换一张较小的图片');
    const ws=activeWorkspace();
    if(ws){
      ws.space=ws.space||{avatar:'whale',sign:'',avatarImg:null,posts:[]};
      ws.space.avatarImg=safe;
    }
    me.space=me.space||{avatar:'whale',sign:'',avatarImg:null,posts:[]};
    me.space.avatarImg=safe;
    persistState();renderLook();renderWorkspaceRail();
    if($('meAv2'))setAvatar($('meAv2'),me.space);
    if($('meAv3'))setAvatar($('meAv3'),me.space);
    if($('chromeAcctAv'))setAvatar($('chromeAcctAv'),me.space,currentDisplayNick());
    if($('spAvPrev'))setAvatar($('spAvPrev'),me.space,currentDisplayNick());
    if($('spAvPrevModal'))setAvatar($('spAvPrevModal'),me.space,currentDisplayNick());
    if(current)renderMessages();
    broadcastSpace();
    toast('已更新当前工作区自定义头像并同步给在线好友','ok');
  }catch(e){toast('上传头像失败：'+(e.message||e),'err');}
}
function selectPresetAvatar(avId){
  if(!me||!DESKTOP_AVATAR_PRESETS.includes(avId))return;
  const ws=activeWorkspace();
  if(ws){
    ws.space=ws.space||{avatar:avId,sign:'',avatarImg:null,posts:[]};
    ws.space.avatar=avId;ws.space.avatarImg=null;
  }
  me.space=me.space||{avatar:avId,sign:'',avatarImg:null,posts:[]};
  me.space.avatar=avId;me.space.avatarImg=null;
  persistState();renderLook();renderWorkspaceRail();
  if($('meAv2'))setAvatar($('meAv2'),me.space);
  if($('meAv3'))setAvatar($('meAv3'),me.space);
  if($('chromeAcctAv'))setAvatar($('chromeAcctAv'),me.space,currentDisplayNick());
  if($('spAvPrev'))setAvatar($('spAvPrev'),me.space,currentDisplayNick());
  if($('spAvPrevModal'))setAvatar($('spAvPrevModal'),me.space,currentDisplayNick());
  if(current)renderMessages();
  broadcastSpace();
  toast('已切换预设头像','ok');
}
function clearCustomAvatar(){selectPresetAvatar('whale');}
function setZoom(z,{silent=false}={}){
  zoom=Number(z)||100;
  document.body.style.zoom=zoom/100;
  try{localStorage.setItem('cfw-zoom',String(zoom));}catch(e){}
  renderLook();
}
try{
  const savedTheme=localStorage.getItem('cfw-theme');
  if(savedTheme&&Object.prototype.hasOwnProperty.call(DESKTOP_THEMES,savedTheme))document.body.dataset.theme=savedTheme;
  applyWallpaperToDom();
  if(zoom&&zoom!==100)document.body.style.zoom=zoom/100;
}catch(e){}
function renderLook(){
  const t=document.body.dataset.theme||'paper';
  const wp=document.body.dataset.wallpaper||'wave';
  document.querySelectorAll('.theme-card').forEach(el=>el.classList.toggle('sel',el.dataset.t===t));
  document.querySelectorAll('.wp-card').forEach(el=>el.classList.toggle('sel',el.dataset.wp===wp));
  document.querySelectorAll('.zoom-btn').forEach(el=>el.classList.toggle('sel',+el.dataset.z===zoom));
  const curLang=(window.CFWi18n&&typeof CFWi18n.getLang==='function')?CFWi18n.getLang():'zh-CN';
  document.querySelectorAll('.lang-btn').forEach(el=>el.classList.toggle('sel',el.dataset.lang===curLang));
  const wpCtrl=$('customWallpaperCtrl');
  if(wpCtrl)wpCtrl.classList.toggle('hidden',wp!=='custom');
  const sl=$('wpDimSlider');if(sl)sl.value=String(Number(localStorage.getItem('cfw-wallpaper-dim'))||22);
  const prev=$('settingsAvatarPreview');
  if(prev&&me){prev.innerHTML=avatarHTML(me.space,currentDisplayNick());}
  const pg=$('settingsAvatarPresets');
  if(pg&&me){
    const curAv=(me.space&&!me.space.avatarImg&&me.space.avatar)||'';
    pg.innerHTML=DESKTOP_AVATAR_PRESETS.map(id=>`<button type="button" class="av-preset-btn ${curAv===id?'sel':''}" title="${AV_NAMES[id]||id}" onclick="selectPresetAvatar('${id}')"><img class="av-preset" style="width:32px;height:32px;border-radius:50%" src="img/av-${id}.jpg" alt="${AV_NAMES[id]||id}"></button>`).join('');
  }
}
function onCloudJoinUrlInput(){
  const urlEl=$('cjServerUrl');
  if(!urlEl)return;
  const raw=String(urlEl.value||'').trim();
  if(raw&&(raw.includes('cfw://')||raw.includes('#cfw='))&&window.CFWInviteLink&&typeof CFWInviteLink.parseInviteLink==='function'){
    const parsed=CFWInviteLink.parseInviteLink(raw);
    if(parsed&&parsed.ok&&parsed.server){
      urlEl.value=parsed.server;
      if(parsed.name&&$('cjServerName')&&!$('cjServerName').value.trim())$('cjServerName').value=String(parsed.name).slice(0,24);
      if(parsed.invite)window.__pendingJoinInviteCode=String(parsed.invite).trim();
      if(parsed.ticket||parsed.key)window.__pendingJoinAccessSecret=String(parsed.ticket||parsed.key).trim();
      toast(window.CFWi18n&&CFWi18n.getLang()==='en'?'Invite link parsed — server URL filled':'已自动解析邀请链接并填入服务器地址','ok');
      if(typeof inspectCloudJoinGates==='function')inspectCloudJoinGates(true);
      if($('cjCloudNick'))$('cjCloudNick').focus();
      return;
    }
  }
  if(typeof scheduleInspectCloudJoinGates==='function')scheduleInspectCloudJoinGates();
}
function openCloudJoinModal(prefillUrl='',prefillName='',opts={}){
  // 铁律 3：新增/接入云端服务器表单必须空白独立，绝不预填 localNick！
  if($('cjServerName'))$('cjServerName').value=prefillName||'';
  if($('cjServerUrl'))$('cjServerUrl').value=prefillUrl||'';
  if($('cjCloudNick'))$('cjCloudNick').value='';
  if($('cjCloudVc'))$('cjCloudVc').value='';
  if($('cjCredCode'))$('cjCredCode').value='';
  if(typeof resetCloudJoinGateState==='function')resetCloudJoinGateState();
  window.__pendingJoinInviteCode=String((opts&&opts.inviteCode)||'').trim();
  window.__pendingJoinAccessSecret=String((opts&&(opts.ticket||opts.key||opts.accessSecret))||'').trim();
  const expandAdv=!!(opts&&opts.expandAdvanced);
  document.querySelectorAll('#m-cloud-join details.adv-disclosure:not(#deskTrustWallDisclosure)').forEach(el=>{el.open=expandAdv;});
  const twDisc=$('deskTrustWallDisclosure');
  if(twDisc)twDisc.open=false;
  if($('deskTrustWallSearch'))$('deskTrustWallSearch').value='';
  renderDesktopTrustWall();
  fetchDesktopTrustWall().catch(()=>{});
  openModal('m-cloud-join');
  if(prefillUrl&&typeof inspectCloudJoinGates==='function')inspectCloudJoinGates(true);
  if(expandAdv&&$('cjCredCode'))$('cjCredCode').focus();
  else if(!prefillUrl&&$('cjServerUrl'))$('cjServerUrl').focus();
  else if($('cjCloudNick'))$('cjCloudNick').focus();
}
function fillCloudPreset(kind){
  const preset=kind==='singapore'?SINGAPORE_SERVER:OFFICIAL;
  if(!preset||!preset.url){
    if($('cjServerUrl'))$('cjServerUrl').focus();
    return;
  }
  if($('cjServerName'))$('cjServerName').value=preset.name;
  if($('cjServerUrl'))$('cjServerUrl').value=preset.url;
  if(typeof inspectCloudJoinGates==='function')inspectCloudJoinGates(true);
  if($('cjCloudNick'))$('cjCloudNick').focus();
}
async function submitCloudJoin(){
  const rawUrl=($('cjServerUrl')?.value||'').trim();
  const customName=($('cjServerName')?.value||'').trim();
  const cloudNick=($('cjCloudNick')?.value||'').trim();
  const vc=($('cjCloudVc')?.value||'').trim();
  const cred=($('cjCredCode')?.value||'').trim();
  if(!validServerUrl(rawUrl)){toast('请输入有效的服务器地址（https:// 或 wss://）','err');return}
  // 高危封锁三禁之一：禁止新用户加入 30 天黑名单高危服务器
  const blJoin=findDesktopBlacklistedEntry(rawUrl);
  if(blJoin){toast('禁止加入 · '+formatDesktopBlacklistMsg(blJoin),'err');return;}
  // 陌生（未核验）服务器：单方面确认提醒 + 主动上报检索/加入情况
  const wallRec=(desktopTrustWall.servers||[]).find(s=>s&&s.endpoint&&normalizeApi(s.endpoint)===normalizeApi(rawUrl));
  if(!wallRec||wallRec.status==='unverified'||!wallRec.verifiedStructure){
    reportDesktopTrustSighting(rawUrl,'join',wallRec?wallRec.nodeId:'');
    const ok=window.confirm('该服务器当前属于「陌生（未核验）」节点：虽可共网转发，但未向大服申请核验其网络结构与功能件。端到端加密仍保护聊天正文，确定继续接入吗？');
    if(!ok)return;
  }
  if(cloudNick.length<2||cloudNick.length>16){toast('请为该服务器起一个独立的云端昵称（2–16 个字符）','err');return}
  if(me&&me.localNick&&cloudNick===me.localNick){toast('提示：为防身份串联，建议云端马甲不要与本地自称相同');}
  const url=normalizeApi(rawUrl);
  const srvName=customName||((OFFICIAL.url&&url===normalizeApi(OFFICIAL.url))?OFFICIAL.name:((SINGAPORE_SERVER.url&&url===normalizeApi(SINGAPORE_SERVER.url))?SINGAPORE_SERVER.name:friendlyServerLabel(url)||('云端服务器 #'+(me.servers.length+1))));
  const btn=$('cjSubmitBtn');
  if(btn){btn.disabled=true;btn.textContent='正在连接并验证…';}
  // 事务化接入：全部请求与自举成功前绝不污染当前工作区或产生僵尸云端账号
  const prevApi=API,prevNetMe=window.NET&&NET.me?{...NET.me}:null,prevTok=window.NET?NET.sessionToken:null,prevExp=window.NET?NET.sessionExpiresAt:0;
  try{
    if(cred){
      await loginWithCredential(cloudNick,cred,url);
      closeModal('m-cloud-join');
      toast(`已通过 12 位节点指纹凭证登录「${srvName} · ${cloudNick}」`,'ok');
      return;
    }
    setActiveServer({url});
    if(window.NET){NET.sessionToken=null;NET.sessionExpiresAt=0;}
    const info=await window.cfw.identity.get();
    const existingSrv=(me.servers||[]).find(x=>normalizeApi(x.url)===url);
    let reuseCode=undefined;
    if(existingSrv&&existingSrv.code&&window.NET){
      NET.setApi(url);
      NET.setMe({code:existingSrv.code,fp:info.fp,nick:cloudNick,pub:info.pub,deviceId:info.deviceId});
      const existingTok=await NET.authenticate(true).catch(()=>null);
      if(existingTok)reuseCode=existingSrv.code;
    }
    if(typeof cjGateState==='object'&&cjGateState&&cjGateState.apiBase===url&&cjGateState.coreMode==='shell'){
      toast('该节点为空核挂件（仅托管评分板与外挂框架），不提供聊天注册，请从评分板选择聊天服务器','err');
      return;
    }
    const inviteCode=($('cjInviteCode')?.value||'').trim();
    const accessSecret=($('cjAccessSecret')?.value||window.__pendingJoinAccessSecret||'').trim();
    const emailTicket=(typeof cjGateState==='object'&&cjGateState&&cjGateState.apiBase===url)?String(cjGateState.emailTicket||''):'';
    if(!cred&&typeof cjGateState==='object'&&cjGateState&&cjGateState.apiBase===url){
      if(cjGateState.encryptedGate&&!accessSecret){
        toast('该服务器为加密核（限制加入），请填写服主发放的入服密钥或签名票据','err');
        if($('cjAccessSecret'))$('cjAccessSecret').focus();
        return;
      }
      if(cjGateState.inviteOnly&&!inviteCode){
        toast('该服务器已开启邀请制，请先填写邀请码','err');
        if($('cjInviteCode'))$('cjInviteCode').focus();
        return;
      }
      if(cjGateState.emailGate&&cjGateState.emailGate.enabled&&!emailTicket){
        toast('该服务器已开启邮箱准入门控，请先完成邮箱校验','err');
        if($('cjEmailInput'))$('cjEmailInput').focus();
        return;
      }
    }
    const idProbe=(window.CFWServerIdentity&&typeof CFWServerIdentity.probeServerIdentity==='function')
      ? await CFWServerIdentity.probeServerIdentity(url,{timeoutMs:6500,fetchFn:(u,o)=>fetchWithTimeout(u,{...(o||{}),scopeSignal:false},6500)}).catch(()=>null)
      : null;
    // 一服一码自动归并：若目标入口背后的 Ed25519 节点指纹与本地已有服务器一致，不建重复工作区，直接合并为同一服的新入口并切过去！
    if(!cred&&idProbe&&idProbe.verified&&idProbe.serverPubKey&&window.CFWServerIdentity){
      const existingIdx=(me.servers||[]).findIndex(x=>x&&x.serverPubKey&&x.serverPubKey===idProbe.serverPubKey);
      if(existingIdx>=0){
        const sameSrv=me.servers[existingIdx];
        CFWServerIdentity.mergeEndpointIntoWorkspace(sameSrv,url,{verifiedPubKey:idProbe.serverPubKey,verifiedFp:idProbe.serverFp,makeActive:true});
        sameSrv.url=url;
        const stSame=ensureWsStore();
        const wsSame=stSame?CFWWorkspaces.listWorkspaces(stSame).find(w=>w.kind==='cloud'&&(w.serverPubKey===idProbe.serverPubKey||normalizeApi(w.serverUrl)===normalizeApi(sameSrv.url))):null;
        if(wsSame){
          wsSame.serverUrl=url;wsSame.serverPubKey=idProbe.serverPubKey;wsSame.serverFp=idProbe.serverFp;
          wsSame.endpoints=sameSrv.endpoints;wsSame.endpointStates=sameSrv.endpointStates;
        }
        persistState();closeModal('m-cloud-join');
        toast(`检测到与现有服务器「${sameSrv.name||sameSrv.cloudNick||url}」同一节点指纹（${idProbe.serverFp}），已合并为新入口并切换`,'ok');
        await switchServer(existingIdx,{silentSwitch:true});
        return;
      }
    }
    let encryptedPayload={};
    if(!cred&&accessSecret){
      const MC=window.CFWModClient;
      if(!MC||typeof MC.buildEncryptedAccessPayload!=='function')throw new Error('加密核认证模块未就绪');
      const encRes=await MC.buildEncryptedAccessPayload(url,info.pub,accessSecret);
      if(!encRes||!encRes.ok)throw new Error((encRes&&encRes.error)||'获取加密核挑战失败');
      encryptedPayload=encRes.payload||{};
    }
    const d=await api('/identity',{method:'POST',body:JSON.stringify({
      code:reuseCode,fp:info.fp,pub:info.pub,...devicePayload(info),
      ...(inviteCode?{inviteCode}:{}),
      ...(emailTicket?{emailTicket}:{}),
      ...encryptedPayload
    })});
    if(!d.code)throw new Error('服务器未返回路由号');
    if(window.NET){
      NET.setApi(url);
      NET.setMe({code:d.code,fp:info.fp,nick:cloudNick,pub:info.pub,deviceId:info.deviceId});
      const tok=await NET.authenticate(true);
      if(!tok)throw new Error('会话鉴权失败，请重试');
    }
    try{
      await api('/bootstrap',{method:'POST',body:JSON.stringify({code:d.code,nick:cloudNick,vc})});
    }catch(bootErr){
      throw new Error(bootErr.message==='nick already in use'?'这个云端昵称已被占用，请换一个独立马甲':('云端自举失败：'+bootErr.message));
    }
    const freshTok=window.NET?NET.sessionToken:null,freshExp=window.NET?NET.sessionExpiresAt:0;
    snapshotActiveWorkspace();
    let idx=me.servers.findIndex(x=>normalizeApi(x.url)===url);
    const probedAccessMode=(typeof cjGateState==='object'&&cjGateState&&cjGateState.apiBase===url&&cjGateState.accessMode==='encrypted')?'encrypted':'open';
    const verifiedPub=(idProbe&&idProbe.verified&&idProbe.serverPubKey)||'';
    const verifiedFp=(idProbe&&idProbe.verified&&idProbe.serverFp)||'';
    const normEps=(window.CFWServerIdentity?CFWServerIdentity.normalizeWorkspaceEndpoints({url,endpoints:[url,...((idProbe&&idProbe.endpoints)||[])]}):{endpoints:[url],endpointStates:{}});
    const rec={name:srvName,url,serverPubKey:verifiedPub,serverFp:verifiedFp,endpoints:normEps.endpoints,endpointStates:normEps.endpointStates,code:d.code,credentialCode:d.credentialCode||existingSrv?.credentialCode||null,cloudNick,vc,bootstrapped:true,accessMode:probedAccessMode,encryptedGate:probedAccessMode==='encrypted'};
    if(idx<0){me.servers.push(rec);idx=me.servers.length-1;}
    else{Object.assign(me.servers[idx],rec);}
    const st=ensureWsStore();
    let ws=st?CFWWorkspaces.listWorkspaces(st).find(w=>w.kind==='cloud'&&normalizeApi(w.serverUrl)===url):null;
    if(st&&!ws){
      ws=CFWWorkspaces.addCloudWorkspace(st,{serverName:srvName,serverUrl:url,cloudNick,code:d.code,credentialCode:rec.credentialCode,vc,bootstrapped:true});
    }else if(ws){
      ws.serverName=srvName;ws.cloudNick=cloudNick;ws.code=d.code;ws.credentialCode=rec.credentialCode||ws.credentialCode;ws.vc=vc;ws.bootstrapped=true;
    }
    if(st&&ws){
      CFWWorkspaces.switchWorkspace(st,ws.id);
      friends=ws.friends;sessions=ws.sessions;me.space=ws.space;
    }
    me.cur=idx;me.code=d.code;me.credentialCode=rec.credentialCode;me.vc=vc;me.bootstrapped=true;
    me.fp=info.fp;me.pub=info.pub;me.deviceId=info.deviceId;
    if(window.cfw&&window.cfw.identity)await window.cfw.identity.set({code:d.code,...(rec.credentialCode?{credentialCode:rec.credentialCode}:{})});
    syncDesktopWorkspacePeers();
    if(window.NET){
      if(NET.stopServerOnly)NET.stopServerOnly();
      NET.setApi(url);
      NET.setMe({code:me.code,fp:me.fp,nick:cloudNick,pub:me.pub,deviceId:me.deviceId});
      NET.sessionToken=freshTok;NET.sessionExpiresAt=freshExp;
      NET.init({code:me.code,fp:me.fp,deviceId:me.deviceId});
      if(typeof attachDesktopGroupWsListeners==='function')attachDesktopGroupWsListeners();
      syncOwnDeviceSessions().catch(()=>{});
    }
    if(typeof refreshActiveWorkspaceManifest==='function')refreshActiveWorkspaceManifest(url,{force:true}).catch(()=>{});
    closeModal('m-cloud-join');
    renderWorkspaceRail();renderIdentity();renderServers();renderSessions();persistState();
    toast(`已注册独立云端马甲「${srvName} · ${cloudNick}」（与本地资料完全隔离）`,'ok');
  }catch(err){
    API=prevApi;
    if(window.NET){
      NET.setApi(prevApi);
      if(prevNetMe)NET.me=prevNetMe;
      NET.sessionToken=prevTok;NET.sessionExpiresAt=prevExp;
    }
    const errMsg=String(err&&err.message||'');
    if((err&&err.status===403)||/invite_code_required|email_verification_required|invite|email/i.test(errMsg)){
      if(typeof inspectCloudJoinGates==='function')inspectCloudJoinGates(true);
      if(/invite_code_required|invite/i.test(errMsg)){
        toast('该服务器需要有效邀请码才能注册，已在表单展开邀请码输入框','err');
      }else if(/email_verification_required|email/i.test(errMsg)){
        toast('该服务器需要完成邮箱校验才能注册，请先在下方获取验证码并验证','err');
      }else{
        toast('接入云端服务器受准入门控拦截：'+formatDesktopNetError(err,url),'err');
      }
    }else{
      toast('接入云端服务器失败：'+formatDesktopNetError(err,url),'err');
    }
  }finally{
    if(btn){btn.disabled=false;btn.textContent='注册 / 登录并接入此云服';}
  }
}
function addOfficialServer(){
  openCloudJoinModal(OFFICIAL.url,OFFICIAL.name);
}
function renderServers(){
  const box=$('srvList');if(!box)return;
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  box.innerHTML='';
  if(!me.servers.length){
    const empty=document.createElement('div');empty.className='provider-card is-empty';
    empty.innerHTML=`<div class="provider-card-top">
      <div class="provider-ic"><svg class="ic"><use href="#i-radio"/></svg></div>
      <div class="provider-meta">
        <div class="provider-name">${esc(isEn?'No Cloud Servers Connected':'尚未接入任何云端服务器')} <span class="provider-pill mut">${esc(isEn?'Local Only':'纯本地模式')}</span></div>
        <div class="provider-sub">${esc(isEn?'Running in pure local P2P mode with zero cloud linkage. Click "Add Cloud Server" below to join your first server.':'当前仅使用本地 P2P 直连，零云端串联。点击下方「增加云端服务器」即可接入首个云服。')}</div>
      </div>
    </div>`;
    box.appendChild(empty);
    return;
  }
  const activeWs=activeWorkspace();
  me.servers.forEach((s,i)=>{
    const d=document.createElement('div');
    const isCur=activeWs&&activeWs.kind==='cloud'&&normalizeApi(activeWs.serverUrl)===normalizeApi(s.url);
    d.className='provider-card'+(isCur?' active':'');
    const pill=isCur?'<span class="provider-pill">当前在线</span>':(s.code?'<span class="provider-pill mut">已接入</span>':'<span class="provider-pill mut">待注册</span>');
    const accessPill=(s.accessMode==='encrypted'||s.encryptedGate)?'<span class="provider-pill" style="background:rgba(217,119,6,.16);color:#b45309">🔒 加密核</span>':(s.accessMode==='open'?'<span class="provider-pill mut">🌐 开放核</span>':'');
    const cloudTag=s.cloudNick?(' · 马甲 '+esc(s.cloudNick)):'';
    const bootTag=s.bootstrapped?' · 已公开':(s.code?'':' · 未注册');
    const actionLabel=s.code?'切换连接':'注册马甲';
    d.innerHTML=`<div class="provider-card-top">
        <div class="provider-ic"><svg class="ic"><use href="#i-radio"/></svg></div>
        <div class="provider-meta">
          <div class="provider-name"><span>${esc(s.name)}</span>${pill}${accessPill}</div>
          <div class="provider-sub">${esc(s.url)}${cloudTag}${bootTag}</div>
        </div>
      </div>
      <div class="provider-card-ops">
        ${isCur?'':'<button class="btn-mini acc" type="button" onclick="connectServer('+i+')">'+actionLabel+'</button>'}
        ${s.code?'<button class="btn-mini" type="button" onclick="editServerProvider('+i+')"><svg class="ic"><use href="#i-edit"/></svg>管理马甲</button>':''}
        ${s.code?'<button class="btn-mini" type="button" onclick="openServerProviderDevices('+i+')"><svg class="ic"><use href="#i-user"/></svg>设备</button>':''}
        <button class="btn-mini danger" type="button" style="margin-left:auto" onclick="removeServerProvider(${i})"><svg class="ic"><use href="#i-trash"/></svg>移除</button>
      </div>`;
    box.appendChild(d);
  });
}
async function editServerProvider(i){
  const s=me.servers[i];if(!s)return;
  if(!s.code){closeModal('m-settings');openCloudJoinModal(s.url,s.name);return;}
  const activeWs=activeWorkspace();
  const isCur=activeWs&&activeWs.kind==='cloud'&&normalizeApi(activeWs.serverUrl)===normalizeApi(s.url);
  if(!isCur){
    const ok=await connectServer(i);
    if(!ok)return;
  }
  closeModal('m-settings');
  openBootstrapDialog();
}
async function openServerProviderDevices(i){
  const s=me.servers[i];if(!s)return;
  if(!s.code){closeModal('m-settings');openCloudJoinModal(s.url,s.name);return;}
  const activeWs=activeWorkspace();
  const isCur=activeWs&&activeWs.kind==='cloud'&&normalizeApi(activeWs.serverUrl)===normalizeApi(s.url);
  if(!isCur){
    const ok=await connectServer(i);
    if(!ok)return;
    openModal('m-settings');
  }
  setTab('id');
}
function removeServerProvider(i){
  const s=me.servers[i];if(!s)return;
  if(!window.confirm(`移除云端服务器「${s.name}」？仅移除本机该云服工作区，不影响本地账户。`))return;
  const targetNorm=normalizeApi(s.url);
  const st=ensureWsStore();
  const activeWs=activeWorkspace();
  const wasCur=activeWs&&activeWs.kind==='cloud'&&normalizeApi(activeWs.serverUrl)===targetNorm;
  me.servers.splice(i,1);
  if(st&&window.CFWWorkspaces){
    const ws=CFWWorkspaces.listWorkspaces(st).find(w=>w.kind==='cloud'&&normalizeApi(w.serverUrl)===targetNorm);
    if(ws)CFWWorkspaces.removeCloudWorkspace(st,ws.id);
  }
  if(wasCur){
    switchDesktopWorkspace('local');
  }else{
    renderWorkspaceRail();renderIdentity();renderServers();persistState();
  }
  toast(`已移除云端服务器「${s.name}」`,'ok');
}
async function connectServer(i,opts={}){
  const s=me.servers[i];
  if(!s)return false;
  // 铁律 3：绝不在未注册的服务器上静默调用 /identity，引导走独立空白马甲弹窗
  if(!s.code){
    closeModal('m-settings');
    openCloudJoinModal(s.url,s.name);
    return false;
  }
  const blConn=findDesktopBlacklistedEntry(s.url);
  if(blConn){
    if(window.NET&&NET.stopServerOnly)NET.stopServerOnly();
    toast('已阻断高危服务器连接 · '+formatDesktopBlacklistMsg(blConn),'err');
    return false;
  }
  if(!me.localNick)me.localNick=me.nick;
  const silentSwitch=!!(opts&&opts.silentSwitch);
  const myEpoch=(opts&&opts.epoch)?opts.epoch:(++desktopWsEpoch);
  if(!(opts&&opts.epoch))abortDesktopWorkspaceInFlight();
  const scopeSignal=desktopWsAbortCtrl?desktopWsAbortCtrl.signal:null;
  const targetWsId='cloud:'+normalizeApi(s.url);
  const prev=curSrv(),prevApi=API,prevCode=me.code,prevCred=me.credentialCode,prevCur=me.cur;
  if(prev){prev.code=me.code||prev.code;if(me.credentialCode)prev.credentialCode=me.credentialCode;}
  setDesktopNetPhase('connecting',targetWsId,`正在连接 ${s.name}…`,silentSwitch?1200:0);
  if(desktopConnectTimeoutTimer)clearTimeout(desktopConnectTimeoutTimer);
  desktopConnectTimeoutTimer=setTimeout(()=>{
    desktopConnectTimeoutTimer=null;
    if(myEpoch!==desktopWsEpoch)return;
    const wsOpen=!!(window.NET&&NET.signalWs&&NET.signalWs.readyState===WebSocket.OPEN&&NET.relayWs&&NET.relayWs.readyState===WebSocket.OPEN);
    if(!wsOpen)setDesktopNetPhase('timeout',targetWsId,`连接 ${s.name} 加载超时`,0);
  },8500);
  try{
    setActiveServer(s);
    const info=await window.cfw.identity.get();
    if(myEpoch!==desktopWsEpoch||(scopeSignal&&scopeSignal.aborted))return false;
    let reuseCode=s.code;
    if(window.NET){
      NET.sessionToken=null;NET.sessionExpiresAt=0;
      NET.setApi(normalizeApi(s.url));
      NET.setMe({code:s.code,fp:info.fp,nick:s.cloudNick||'',pub:info.pub,deviceId:info.deviceId});
      const tok=await NET.authenticate(true).catch(()=>null);
      if(myEpoch!==desktopWsEpoch||(scopeSignal&&scopeSignal.aborted))return false;
      if(!tok&&NET.lastAuthStatus===404){reuseCode=undefined;}
    }
    const d=await api('/identity',{method:'POST',scopeSignal,body:JSON.stringify({code:reuseCode,fp:info.fp,pub:info.pub,...devicePayload(info)})});
    if(myEpoch!==desktopWsEpoch||(scopeSignal&&scopeSignal.aborted))return false;
    const reissued=!reuseCode&&!!s.code&&d.code!==s.code;
    s.code=d.code;me.code=d.code;me.fp=info.fp;me.pub=info.pub;me.deviceId=info.deviceId;me.deviceLabel=info.deviceLabel||'我的电脑';me.cur=i;
    if(d.credentialCode){s.credentialCode=d.credentialCode;me.credentialCode=d.credentialCode;}
    else{me.credentialCode=s.credentialCode||null;}
    if(d.previousCode)await applyRouteIdChange(d,{reconnect:false});
    if(myEpoch!==desktopWsEpoch||(scopeSignal&&scopeSignal.aborted))return false;
    if(reissued&&window.NET){
      NET.setApi(normalizeApi(s.url));
      NET.setMe({code:s.code,fp:info.fp,nick:s.cloudNick||'',pub:info.pub,deviceId:info.deviceId});
      await NET.authenticate(true).catch(()=>null);
      if(myEpoch!==desktopWsEpoch||(scopeSignal&&scopeSignal.aborted))return false;
      if(s.cloudNick){
        await api('/bootstrap',{method:'POST',scopeSignal,body:JSON.stringify({code:s.code,nick:s.cloudNick,vc:s.vc||''})}).then(()=>{s.bootstrapped=true;me.bootstrapped=true;}).catch(()=>{});
      }
      if(myEpoch!==desktopWsEpoch||(scopeSignal&&scopeSignal.aborted))return false;
    }
    const st=ensureWsStore();
    let ws=st?CFWWorkspaces.listWorkspaces(st).find(w=>w.kind==='cloud'&&normalizeApi(w.serverUrl)===normalizeApi(s.url)):null;
    if(st&&!ws){
      ws=CFWWorkspaces.addCloudWorkspace(st,{serverName:s.name,serverUrl:s.url,cloudNick:s.cloudNick||'',code:s.code,credentialCode:s.credentialCode||null,vc:s.vc||'',bootstrapped:!!s.bootstrapped});
    }
    const switchedWs=!!(st&&ws&&st.activeId!==ws.id);
    if(switchedWs){
      snapshotActiveWorkspace();
      CFWWorkspaces.switchWorkspace(st,ws.id);
      friends=ws.friends;sessions=ws.sessions;me.space=ws.space;
    }
    if(switchedWs){
      current=null;contactsTarget=null;spaceTarget='me';deviceCache=[];
      chatPinnedToBottom=true;chatScrollUnread=0;
      const msgInp=$('msgInput');if(msgInp){msgInp.value='';resizeDesktopMsgInput();}
      clearDesktopReply();
      renderChatStatusBanner();
      updateScrollBottomBtn();
      const empty=$('chatEmpty'),box=$('chatBox');
      if(empty&&box){empty.classList.remove('hidden');box.classList.add('hidden');}
    }
    if(window.NET&&me.code){
      NET.setApi(normalizeApi(s.url));
      NET.setMe({code:me.code,fp:me.fp,nick:s.cloudNick||'',pub:me.pub,deviceId:me.deviceId});
      await NET.authenticate(true).catch(()=>null);
      if(myEpoch!==desktopWsEpoch||(scopeSignal&&scopeSignal.aborted))return false;
    }
    s.bootstrapped=false;
    try{
      const hb=await api('/heartbeat',{method:'POST',scopeSignal,body:JSON.stringify({code:s.code,...devicePayload(info)})});
      if(myEpoch!==desktopWsEpoch||(scopeSignal&&scopeSignal.aborted))return false;
      s.bootstrapped=!!hb.listed;
      if(hb.nick)s.cloudNick=hb.nick;
      if(Array.isArray(hb.devices)&&window.NET&&NET.knownOwnDevices&&me&&me.deviceId){
        hb.devices.forEach(dev=>{if(dev&&dev.id&&dev.id!==me.deviceId)NET.knownOwnDevices.add(String(dev.id));});
      }
    }catch(e){
      if(isDesktopSupersededError(e)||myEpoch!==desktopWsEpoch)return false;
    }
    if(ws){
      ws.code=s.code;ws.credentialCode=s.credentialCode||null;ws.cloudNick=s.cloudNick||'';ws.bootstrapped=!!s.bootstrapped;
      if(s.serverPubKey)ws.serverPubKey=s.serverPubKey;
      if(s.serverFp)ws.serverFp=s.serverFp;
      if(Array.isArray(s.endpoints))ws.endpoints=s.endpoints;
      if(s.endpointStates)ws.endpointStates=s.endpointStates;
    }
    if(window.CFWServerIdentity){
      CFWServerIdentity.recordEndpointHealth(s,s.url,{ok:true});
      CFWServerIdentity.probeServerIdentity(s.url,{expectedPubKey:s.serverPubKey||'',timeoutMs:6500,fetchFn:(u,o)=>fetchWithTimeout(u,{...(o||{}),scopeSignal:false},6500)}).then(idRes=>{
        if(!idRes)return;
        if(idRes.verified&&idRes.serverPubKey&&!s.serverPubKey){
          s.serverPubKey=idRes.serverPubKey;s.serverFp=idRes.serverFp||'';
          if(ws){ws.serverPubKey=s.serverPubKey;ws.serverFp=s.serverFp;}
          persistState();
        }else if(idRes.mismatch&&s.serverPubKey){
          CFWServerIdentity.recordEndpointHealth(s,s.url,{mismatch:true,error:idRes.reason||'server_identity_mismatch'});
          persistState();
          toast('安全警告：当前入口的服务器节点指纹（Ed25519）与原服务器不匹配，可能遭遇域名劫持','err');
        }
      }).catch(()=>{});
    }
    me.bootstrapped=!!s.bootstrapped;me.vc=s.vc||'';
    syncDesktopWorkspacePeers();
    if(window.NET&&me.code){
      NET.setMe({code:me.code,fp:me.fp,nick:s.cloudNick||'',pub:me.pub,deviceId:me.deviceId});
      if(NET.switchServerTransport)NET.switchServerTransport({api:API,code:me.code,fp:me.fp,deviceId:me.deviceId});
      else NET.init({code:me.code,fp:me.fp,deviceId:me.deviceId});
      if(typeof attachDesktopGroupWsListeners==='function')attachDesktopGroupWsListeners();
      syncOwnDeviceSessions().catch(()=>{});
    }
    if(typeof refreshActiveWorkspaceManifest==='function')refreshActiveWorkspaceManifest(normalizeApi(s.url),{force:false}).catch(()=>{});
    closeModal('m-settings');renderWorkspaceRail();renderIdentity();renderServers();renderSessions();
    if(currentPage==='contacts'){renderContactsSidebar();renderContactsPage();}
    else if(currentPage==='space'){renderSpaceSidebar();renderSpacePage();}
    else if(currentPage==='files'){renderFilesSidebar();renderFilesPage();}
    persistState();
    flushAllOutbox({force:true});
    setTimeout(()=>flushAllOutbox({force:true}),500);
    return true;
  }catch(err){
    if(desktopConnectTimeoutTimer){clearTimeout(desktopConnectTimeoutTimer);desktopConnectTimeoutTimer=null;}
    // 快速切换工作区导致的中断静默退出：绝不回滚覆盖当前新服务器，也不激发假报错
    if(myEpoch!==desktopWsEpoch||isDesktopSupersededError(err))return false;
    const isTo=isDesktopTimeoutError(err);
    if(window.CFWServerIdentity){
      CFWServerIdentity.recordEndpointHealth(s,s.url,{ok:false,error:String(err&&err.message||err||'unreachable')});
      persistState();
      // 死入口自动容灾：优先探测同服其他备用入口，再按已钉扎 serverPubKey 查官方评分板新存活入口
      const triedDesk=new Set([normalizeApi(s.url)]);
      let failoverUrl='';
      const localAlt=CFWServerIdentity.pickNextFallbackEndpoint(s,s.url);
      if(localAlt&&!triedDesk.has(normalizeApi(localAlt))){
        triedDesk.add(normalizeApi(localAlt));
        const altProbe=await CFWServerIdentity.probeServerIdentity(localAlt,{expectedPubKey:s.serverPubKey||'',timeoutMs:6000,fetchFn:(u,o)=>fetchWithTimeout(u,{...(o||{}),scopeSignal:false},6000)}).catch(()=>null);
        if(altProbe&&altProbe.verified){failoverUrl=localAlt;s.serverPubKey=altProbe.serverPubKey;s.serverFp=altProbe.serverFp;}
        else if(altProbe&&altProbe.mismatch){CFWServerIdentity.recordEndpointHealth(s,localAlt,{mismatch:true,error:altProbe.reason});}
      }
      if(!failoverUrl&&s.serverPubKey){
        const sbBase=String((window.CFWVersion&&window.CFWVersion.officialScoreboardUrl)||'').trim().replace(/\/+$/,'');
        if(sbBase&&/^https?:\/\//i.test(sbBase)){
          try{
            const sr=await fetchWithTimeout(sbBase+'/scoreboard',{scopeSignal:false},5000);
            const sd=await sr.json().catch(()=>null);
            const hit=sd&&sd.ok&&Array.isArray(sd.servers)?sd.servers.find(x=>x&&x.serverPubKey===s.serverPubKey):null;
            const cands=hit?(Array.isArray(hit.endpoints)?hit.endpoints.filter(e=>e&&e.status!=='dead'&&e.status!=='compromised').map(e=>e.url):[hit.url]).filter(u=>u&&!triedDesk.has(normalizeApi(u))):[];
            for(const cand of cands){
              const cp=await CFWServerIdentity.probeServerIdentity(cand,{expectedPubKey:s.serverPubKey,timeoutMs:6000,fetchFn:(u,o)=>fetchWithTimeout(u,{...(o||{}),scopeSignal:false},6000)}).catch(()=>null);
              if(cp&&cp.verified){failoverUrl=cand;break;}
            }
          }catch(_){}
        }
      }
      if(failoverUrl&&myEpoch===desktopWsEpoch){
        CFWServerIdentity.mergeEndpointIntoWorkspace(s,failoverUrl,{verifiedPubKey:s.serverPubKey,verifiedFp:s.serverFp,makeActive:true});
        s.url=failoverUrl;
        persistState();
        toast(`原入口不可达，已自动切换至同服存活入口 ${failoverUrl}（Ed25519 已验真）`,'ok');
        return await switchServer(i,{silentSwitch:true,epoch:myEpoch});
      }
    }
    setDesktopNetPhase(isTo?'timeout':'offline',targetWsId,isTo?`连接 ${s.name} 加载超时`:`暂时无法连接 ${s.name}`,0);
    if(!silentSwitch){
      me.cur=prevCur;me.code=prevCode;me.credentialCode=prevCred;
      if(prev) setActiveServer(prev); else API=prevApi;
      if(window.NET){NET.sessionToken=null;NET.sessionExpiresAt=0;}
      renderIdentity();renderServers();
      toast(isTo?`连接 ${s.name} 加载超时，请稍后重试`:`暂时无法连接 ${s.name}，请检查网络`,'err');
    }
    return false;
  }
}
function addServer(){
  const input=$('newSrv'),err=$('srvErr');
  if(!input){openCloudJoinModal();return;}
  const u=input.value.trim();
  if(!validServerUrl(u)){if(err)err.classList.remove('hidden');return}
  if(err)err.classList.add('hidden');
  const norm=normalizeApi(u);
  if(me.servers.some(s=>normalizeApi(s.url)===norm)){toast('该服务器已在列表中','err');return}
  const label='自建服务器 #'+(me.servers.length+1);
  me.servers.push({name:label,url:norm,bootstrapped:false});
  if(wsStore&&window.CFWWorkspaces){CFWWorkspaces.addCloudWorkspace(wsStore,{serverName:label,serverUrl:norm});renderWorkspaceRail();}
  input.value='';renderServers();persistState();
  toast('已添加，点「注册马甲」即可为该服创建独立身份');
}
function collectDesktopBackupScope(){
  const st=ensureWsStore();
  const chats={};
  const groups=[];
  if(st&&st.workspaces){
    Object.values(st.workspaces).forEach(w=>{
      if(!w)return;
      if(w.sessions){
        Object.entries(w.sessions).forEach(([sid,s])=>{
          if(!s||!Array.isArray(s.msgs)||!s.msgs.length)return;
          if(!chats[sid])chats[sid]=[];
          s.msgs.forEach(m=>{
            chats[sid].push({who:m.who,text:m.text,ts:m.ts,from:m.from||null,mid:m.mid||null,burned:!!m.burned,
              img:(typeof m.img==='string'?m.img:null),file:m.file||null,stickerId:m.stickerId||null,audio:(typeof m.audio==='string'?m.audio:null)});
          });
        });
      }
      (w.friends||[]).filter(f=>f&&f.group).forEach(g=>{
        groups.push({id:g.id||g.fp,name:g.name,vc:g.vc||'',roster:g.roster||{},announcement:g.announcement||''});
      });
    });
  }
  return {chats,groups,blockedPeers:Object.assign({},blockedPeers||{})};
}
async function exportDesktopLocalBackup(){
  const pwd=$('backupExportPwd')?$('backupExportPwd').value:'';
  if(pwd.length<8){toast('请输入至少 8 位的本地密码','err');return}
  try{
    snapshotActiveWorkspace();
    const st=ensureWsStore();
    const localFriends=(st&&st.workspaces&&st.workspaces.local&&st.workspaces.local.friends||[]).filter(f=>f&&f.real&&!f.selfDevice);
    const extra={
      localNick:me.localNick||me.nick||'',
      friends:localFriends.map(f=>({name:f.localNick||f.name,fp:f.fp,code:f.code,pub:f.pub,sign:f.space&&f.space.sign||''})),
      servers:(me.servers||[]).filter(s=>s&&s.url&&s.code).map(s=>({name:s.name,url:s.url,cloudNick:s.cloudNick||'',code:s.code,credentialCode:s.credentialCode||null}))
    };
    const scopeEl=$('backupIncludeHistory');
    if(scopeEl&&scopeEl.checked){
      const scope=collectDesktopBackupScope();
      Object.assign(extra,{chats:scope.chats,groups:scope.groups,blockedPeers:scope.blockedPeers,includeHistory:true});
    }
    const pkg=await window.cfw.identity.exportBackup(pwd,extra);
    const blob=new Blob([JSON.stringify(pkg,null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;a.download=`cfw-backup-${(me.localNick||me.nick||'identity').replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g,'_')}.cfwbackup.json`;
    a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    if($('backupExportPwd'))$('backupExportPwd').value='';
    closeModal('m-backup-export');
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
    snapshotActiveWorkspace();
    const st=ensureWsStore();
    me.fp=res.identity.fp;me.pub=res.identity.pub;window.__myPub=res.identity.pub;
    if(res.localNick){
      me.localNick=res.localNick;
      me.nick=res.localNick;
      if(st&&st.workspaces&&st.workspaces.local)st.workspaces.local.name=res.localNick;
      if(window.cfw&&window.cfw.identity&&window.cfw.identity.set){
        await window.cfw.identity.set({nick:res.localNick}).catch(()=>{});
      }
    }
    // 铁律 5：导入的服务器仅挂载到 me.servers 与独立云端工作区，绝不污染当前活动工作区
    if(Array.isArray(res.servers)&&res.servers.length){
      res.servers.forEach(sv=>{
        if(!sv||!sv.url)return;
        const norm=normalizeApi(sv.url);
        const hit=me.servers.find(x=>normalizeApi(x.url)===norm);
        if(hit){
          if(sv.code)hit.code=sv.code;
          if(sv.credentialCode)hit.credentialCode=sv.credentialCode;
          if(sv.cloudNick)hit.cloudNick=sv.cloudNick;
        }else{
          me.servers.push({name:sv.name||'导入服务器',url:norm,code:sv.code||null,credentialCode:sv.credentialCode||null,cloudNick:sv.cloudNick||'',bootstrapped:false});
        }
        if(st&&window.CFWWorkspaces){
          const wsHit=CFWWorkspaces.listWorkspaces(st).find(w=>w.kind==='cloud'&&normalizeApi(w.serverUrl)===norm);
          if(wsHit){
            if(sv.code)wsHit.code=sv.code;
            if(sv.credentialCode)wsHit.credentialCode=sv.credentialCode;
            if(sv.cloudNick)wsHit.cloudNick=sv.cloudNick;
          }else{
            CFWWorkspaces.addCloudWorkspace(st,{serverName:sv.name||'导入服务器',serverUrl:norm,cloudNick:sv.cloudNick||'',code:sv.code||null,credentialCode:sv.credentialCode||null,bootstrapped:false});
          }
        }
      });
    }
    // 铁律 5：导入的本地好友严格写入 wsStore.workspaces.local（mode:'direct', localExchanged:true）
    const localWs=st&&st.workspaces&&st.workspaces.local;
    const targetFriends=localWs?localWs.friends:friends;
    const targetSessions=localWs?localWs.sessions:sessions;
    if(Array.isArray(res.friends)){
      res.friends.forEach(fr=>{
        if(!fr||!fr.fp||targetFriends.some(x=>x&&x.fp===fr.fp))return;
        const fObj={name:fr.name||'好友',localNick:fr.name||'好友',fp:fr.fp,code:fr.code||null,pub:fr.pub||null,localExchanged:true,online:false,mode:'direct',avatar:'whale',space:{avatar:'whale',sign:fr.sign||'（对方未设置）',posts:[]},real:true};
        fObj.sid=friendId(fObj);
        targetFriends.push(fObj);
        if(!targetSessions[fObj.sid])targetSessions[fObj.sid]={msgs:[],unread:0,pinned:false,lastT:Date.now()};
      });
    }
    // v2 完整迁移包：合并聊天记录 / 群名册 / 黑名单（一律按 sid/fp 去重，不覆盖既有记录）
    let restoredChats=false, restoredGroups=false, restoredBlocked=false;
    const mergeSessions=(targetObj)=>{
      if(!targetObj)return null;
      if(Array.isArray(res.chats)){
        res.chats.forEach(rec=>{
          const sid=String((rec&&rec.sid)||(rec&&rec.id)||'');
          if(!sid||!Array.isArray(rec.msgs))return;
          if(!targetObj[sid])targetObj[sid]={msgs:[],unread:0,pinned:false,lastT:Date.now()};
          rec.msgs.forEach(m=>{
            if(!m||targetObj[sid].msgs.some(x=>x&&x.mid&&m.mid&&x.mid===m.mid))return;
            targetObj[sid].msgs.push(Object.assign({},m,{who:m.who==='me'?'me':'them',ts:Number(m.ts)||Date.now()}));
            restoredChats=true;
          });
        });
      }else if(res.chats&&typeof res.chats==='object'){
        Object.entries(res.chats).forEach(([sid,list])=>{
          if(!Array.isArray(list))return;
          if(!targetObj[sid])targetObj[sid]={msgs:[],unread:0,pinned:false,lastT:Date.now()};
          list.forEach(m=>{
            if(!m||targetObj[sid].msgs.some(x=>x&&x.mid&&m.mid&&x.mid===m.mid))return;
            targetObj[sid].msgs.push(Object.assign({},m,{who:m.who==='me'?'me':'them',ts:Number(m.ts)||Date.now()}));
            restoredChats=true;
          });
        });
      }
      return targetObj;
    };
    if(Array.isArray(res.groups)&&res.groups.length&&st&&st.workspaces){
      Object.values(st.workspaces).forEach(w=>{
        if(!w)return;
        w.friends=w.friends||[];
        res.groups.forEach(g=>{
          if(!g||(!g.id&&!g.fp))return;
          const key=g.id||g.fp;
          const hit=w.friends.find(f=>f&&(f.id===key||f.fp===key));
          if(hit){restoredGroups=true;return}
          const fObj={name:g.name||'群聊',group:true,id:g.id||g.fp,fp:g.fp||('g:'+key),vc:g.vc||'',roster:g.roster||{},announcement:g.announcement||'',real:false,whale:true};
          fObj.sid=friendId(fObj);
          w.friends.push(fObj);
          if(!w.sessions)w.sessions={};
          if(!w.sessions[fObj.sid])w.sessions[fObj.sid]={msgs:[],unread:0,pinned:false,lastT:Date.now()};
          restoredGroups=true;
        });
      });
    }
    if(res.blockedPeers&&typeof res.blockedPeers==='object'){
      blockedPeers=blockedPeers||{};
      Object.entries(res.blockedPeers).forEach(([k, v]) => {
        if(v&&v.fp){blockedPeers[String(v.fp)]=v;restoredBlocked=true}
        else if(k&&typeof v==='object'){blockedPeers[k]=v;restoredBlocked=true}
      });
      persistDesktopBlocklist();
    }
    if(st&&st.activeId==='local'&&localWs){
      mergeSessions(localWs.sessions);
      friends=localWs.friends;
      sessions=localWs.sessions;
    }else{
      mergeSessions(targetSessions);
    }
    if(restoredChats)renderSessions();
    renderDesktopBlocklist();
    // [P1] 导入新身份后强制重置网络层：断开旧连接 → 丢弃旧私钥派生的对称密钥/公钥缓存 → 以新 fp 重新认证连接
    if(window.NET){
      try{NET.stop&&NET.stop();}catch{};
      try{NET.keys={};NET.peerPubs={};NET.cloudPeerPubs={};}catch{};
      NET.setMe({code:me.code||null,fp:me.fp,pub:me.pub,nick:me.nick,deviceId:me.deviceId});
      if(me.code){
        try{NET.init({code:me.code,fp:me.fp,deviceId:me.deviceId});}catch{};
      }
    }
    if(pwdEl)pwdEl.value='';if(fileEl)fileEl.value='';
    closeModal('m-backup-import');
    renderWorkspaceRail();renderIdentity();renderServers();renderSessions();renderPageSidebar();persistState();
    const fullRestore=res.version===2&&(restoredChats||restoredGroups||restoredBlocked||(res.chats&&Object.keys(res.chats||{}).length));
    toast(fullRestore?('已恢复身份、联系人与聊天记录（指纹 '+me.fp+'）'):('已恢复身份与联系人（v1 轻量包 · 指纹 '+me.fp+'）'),'ok');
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
  if($('devToggle'))$('devToggle').classList.toggle('on',on);
  if($('devPanel'))$('devPanel').classList.toggle('open',on);
}

/* ================= 启动种子（演示便捷：预置两位好友） ================= */
function seed(){
  const mk=r=>{const f={name:r.name,fp:r.fp,ip:r.ip,lastSeen:r.lastSeen,online:r.online,mode:'direct',avatar:r.space.avatar,space:r.space,demo:true};f.sid=friendId(f);return f};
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
  const myFp=(me&&me.fp)||'demo-local-self';
  const myNick=(typeof currentDisplayNick==='function'?currentDisplayNick():(me&&me.localNick))||'我';
  const demoGroup={
    name:'泡泡鲸测试群',group:true,demo:true,groupId:'demo-whale-group',fp:'demo-whale-group',
    ip:'—',lastSeen:'现在在线',online:true,mode:'relay',avatar:'whale',
    owner:true,ownerFp:myFp,admins:[],hosts:[],ledgerMode:'meeting',disbanded:false,
    roster:{
      [myFp]:{fp:myFp,nick:myNick,joinedAt:Date.now()},
      'demo-qingye':{fp:'demo-qingye',nick:'青野',joinedAt:Date.now()},
      'demo-kite':{fp:'demo-kite',nick:'Kite',joinedAt:Date.now()},
      'demo-maidong':{fp:'demo-maidong',nick:'麦冬',joinedAt:Date.now()}
    },
    members:['青野','Kite','麦冬'],vc:'777 000'
  };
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
      '<div class="fm">路由号：' + (info.code || '纯本地账户（未连云端）') +
      ' · 加密存储：' + (info.encrypted ? 'safeStorage ✓' : '明文回退（无 DPAPI）') + '</div>';
    // 铁律 5：只要本地存档里有有效身份（含纯本地无 code 账户），直接恢复全部工作区并进入主界面
    function migrateLegacySgPort(saved){
      let changed=false;
      if(!saved||typeof saved!=='object')return false;
      const fixFriends=(list)=>{
        if(!Array.isArray(list))return;
        list.forEach(f=>{
          if(!f||typeof f!=='object')return;
          if(f.serverUrl){const n=rewriteLegacySgUrl(f.serverUrl);if(n!==f.serverUrl){f.serverUrl=n;changed=true;}}
          if(f.originServerUrl){const n=rewriteLegacySgUrl(f.originServerUrl);if(n!==f.originServerUrl){f.originServerUrl=n;changed=true;}}
        });
      };
      const mergeWs=(target,legacy)=>{
        if(!target||!legacy)return;
        if(!target.code&&legacy.code)target.code=legacy.code;
        if(!target.credentialCode&&legacy.credentialCode)target.credentialCode=legacy.credentialCode;
        if(!target.cloudNick&&legacy.cloudNick)target.cloudNick=legacy.cloudNick;
        if(!target.vc&&legacy.vc)target.vc=legacy.vc;
        if(!target.bootstrapped&&legacy.bootstrapped)target.bootstrapped=legacy.bootstrapped;
        if(!target.avatar&&legacy.avatar)target.avatar=legacy.avatar;
        if(legacy.space&&typeof legacy.space==='object'){
          target.space=target.space||{avatar:'whale',sign:'',posts:[]};
          if(!target.space.sign&&legacy.space.sign)target.space.sign=legacy.space.sign;
          if(!target.space.avatar&&legacy.space.avatar)target.space.avatar=legacy.space.avatar;
          if(!target.space.avatarImg&&legacy.space.avatarImg)target.space.avatarImg=legacy.space.avatarImg;
          if(Array.isArray(legacy.space.posts)&&legacy.space.posts.length){
            const ids=new Set((target.space.posts||[]).map(p=>p&&p.id).filter(Boolean));
            target.space.posts=(target.space.posts||[]).concat(legacy.space.posts.filter(p=>p&&(!p.id||!ids.has(p.id))));
          }
        }
        if(Array.isArray(legacy.friends)&&legacy.friends.length){
          target.friends=Array.isArray(target.friends)?target.friends:[];
          const byFp=new Map(target.friends.filter(f=>f&&f.fp).map(f=>[f.fp,f]));
          legacy.friends.forEach(lf=>{
            if(!lf)return;
            const hit=lf.fp&&byFp.get(lf.fp);
            if(!hit)target.friends.push(lf);
            else if(!hit.pinnedPub&&lf.pinnedPub)hit.pinnedPub=lf.pinnedPub;
          });
        }
        if(legacy.sessions&&typeof legacy.sessions==='object'){
          target.sessions=target.sessions||{};
          Object.entries(legacy.sessions).forEach(([sid,ls])=>{
            if(!ls)return;
            if(!target.sessions[sid]){target.sessions[sid]=ls;return;}
            const ts=target.sessions[sid];
            const msgKey=Array.isArray(ts.msgs)||Array.isArray(ls.msgs)?'msgs':'messages';
            const existing=Array.isArray(ts[msgKey])?ts[msgKey]:[];
            const incoming=Array.isArray(ls[msgKey])?ls[msgKey]:[];
            const mids=new Set(existing.map(m=>m&&m.mid).filter(Boolean));
            const extra=incoming.filter(m=>m&&(!m.mid||!mids.has(m.mid)));
            if(extra.length)ts[msgKey]=existing.concat(extra).sort((a,b)=>(Number(a.ts||0)-Number(b.ts||0)));
          });
        }
      };
      if(saved.me&&Array.isArray(saved.me.servers)){
        const dedup=[],byUrl=new Map();
        saved.me.servers.forEach(s=>{
          if(!s||typeof s!=='object')return;
          if(s.url){const nu=rewriteLegacySgUrl(s.url);if(nu!==s.url){s.url=nu;changed=true;}}
          const k=normalizeApi(s.url).toLowerCase();
          if(k&&byUrl.has(k)){
            const prev=byUrl.get(k);
            if(!prev.code&&s.code)prev.code=s.code;
            if(!prev.credentialCode&&s.credentialCode)prev.credentialCode=s.credentialCode;
            if(!prev.cloudNick&&s.cloudNick)prev.cloudNick=s.cloudNick;
            if(!prev.vc&&s.vc)prev.vc=s.vc;
            if(!prev.bootstrapped&&s.bootstrapped)prev.bootstrapped=s.bootstrapped;
            changed=true;
          }else{
            if(k)byUrl.set(k,s);
            dedup.push(s);
          }
        });
        saved.me.servers=dedup;
      }
      if(saved.wsStore&&typeof saved.wsStore==='object'){
        if(saved.wsStore.activeId){
          const na=rewriteLegacySgWsId(saved.wsStore.activeId);
          if(na!==saved.wsStore.activeId){saved.wsStore.activeId=na;changed=true;}
        }
        if(saved.wsStore.workspaces&&typeof saved.wsStore.workspaces==='object'){
          Object.keys(saved.wsStore.workspaces).forEach(k=>{
            const w=saved.wsStore.workspaces[k];
            if(!w||typeof w!=='object')return;
            if(w.serverUrl){const nu=rewriteLegacySgUrl(w.serverUrl);if(nu!==w.serverUrl){w.serverUrl=nu;changed=true;}}
            if(w.id){const nid=rewriteLegacySgWsId(w.id);if(nid!==w.id){w.id=nid;changed=true;}}
            fixFriends(w.friends);
            const nk=rewriteLegacySgWsId(k);
            if(nk!==k){
              w.id=nk;
              if(!saved.wsStore.workspaces[nk])saved.wsStore.workspaces[nk]=w;
              else mergeWs(saved.wsStore.workspaces[nk],w);
              delete saved.wsStore.workspaces[k];
              changed=true;
            }
          });
        }
      }
      fixFriends(saved.friends);
      if(Array.isArray(saved.outbox)){
        saved.outbox.forEach(t=>{
          if(t&&t.wsId){const nw=rewriteLegacySgWsId(t.wsId);if(nw!==t.wsId){t.wsId=nw;changed=true;}}
        });
      }
      return changed;
    }
    if (window.cfw.appstore) {
      const st = await window.cfw.appstore.load();
      // 云盘密钥：只从 safeStorage 加密的 app-state 恢复（历史明文 localStorage 由 loadCloudDriveKeys 平滑迁移）
      if (st && st.data && st.data.driveKeys && typeof st.data.driveKeys === 'object') _cloudDriveKeysCache = st.data.driveKeys;
      const sgMigrated = !!(st && st.data && migrateLegacySgPort(st.data));
      const savedMe = st && st.data && st.data.me;
      if (savedMe && (savedMe.fp || savedMe.localNick || savedMe.nick || savedMe.code)) {
        me = Object.assign({
          cur: -1, bootstrapped: false, code: null, credentialCode: null, vc: '',
          servers: [],
          space: { avatar: 'whale', sign: '', posts: [] }
        }, savedMe);
        me.localNick = me.localNick || me.nick || '本地账户';
        me.nick = me.localNick;
        me.fp = me.fp || info.fp;
        me.pub = me.pub || info.pub;
        me.deviceId = me.deviceId || info.deviceId || null;
        me.deviceLabel = me.deviceLabel || info.deviceLabel || '我的电脑';
        me.servers = Array.isArray(me.servers) ? me.servers : [];
        me.servers.forEach(s => {
          const u = String(s.url || '');
          if (OFFICIAL.url && s.name === OFFICIAL.name && /^(https?:\/\/)?(localhost|127\.0\.0\.1):8787\/?$/i.test(u)) {
            s.url = OFFICIAL.url; s.code = null; s.bootstrapped = false;
          }
        });
        me.space = Object.assign({ avatar: 'whale', sign: '', avatarImg: null, posts: [] }, me.space || {});
        me.space.avatarImg = validAvatarImg(me.space.avatarImg) || null;
        if (st.data.wsStore && st.data.wsStore.workspaces && st.data.wsStore.workspaces.local && window.CFWWorkspaces) {
          wsStore = CFWWorkspaces.createStore(st.data.wsStore);
          Object.values(wsStore.workspaces || {}).forEach(w => {
            if (!w || typeof w !== 'object') return;
            if (w.space && typeof w.space === 'object') {
              w.space.avatarImg = validAvatarImg(w.space.avatarImg) || null;
            }
            if (Array.isArray(w.friends)) {
              w.friends.forEach(f => {
                if (f && f.real && !f.group) f.online = false;
                if (f && f.space && f.space.avatarImg) f.space.avatarImg = validAvatarImg(f.space.avatarImg) || null;
              });
            }
          });
          const activeWs = CFWWorkspaces.getActive(wsStore);
          friends = activeWs.friends || [];
          sessions = activeWs.sessions || {};
          me.space = Object.assign({ avatar: 'whale', sign: '', avatarImg: null, posts: [] }, activeWs.space || me.space);
          me.space.avatarImg = validAvatarImg(me.space.avatarImg) || null;
          if (activeWs.kind === 'cloud') {
            const idx = me.servers.findIndex(s => normalizeApi(s.url) === normalizeApi(activeWs.serverUrl));
            me.cur = idx;
            me.code = activeWs.code || (idx >= 0 && me.servers[idx].code) || null;
            me.credentialCode = activeWs.credentialCode || (idx >= 0 && me.servers[idx].credentialCode) || null;
            me.vc = activeWs.vc || (idx >= 0 && me.servers[idx].vc) || '';
            me.bootstrapped = !!(activeWs.bootstrapped || (idx >= 0 && me.servers[idx].bootstrapped));
          } else {
            me.cur = -1; me.code = null; me.credentialCode = null; me.vc = ''; me.bootstrapped = false;
          }
        } else {
          friends = (st.data.friends || []).filter(f => f && (f.real || (f.group && (f.owner || String(f.fp || '').startsWith('g:'))))).map(f => {
            const copy = Object.assign({ sid: friendId(f) }, f);
            if (copy.real && !copy.group) copy.online = false;
            if (copy.space && copy.space.avatarImg) copy.space.avatarImg = validAvatarImg(copy.space.avatarImg) || null;
            return copy;
          });
          const savedSessions = st.data.sessions || {};
          sessions = {};
          Object.entries(savedSessions).forEach(([key, value]) => {
            const owner = friends.find(f => f.sid === key || f.name === key || friendId(f) === key);
            sessions[owner ? friendId(owner) : key] = value;
          });
          me.cur = Number.isInteger(me.cur) && me.cur >= 0 && me.cur < me.servers.length ? me.cur : -1;
          wsStore = null;
        }
        if (window.CFWOutbox && typeof window.CFWOutbox.sanitizePersistedOutbox === 'function') {
          outbox = window.CFWOutbox.sanitizePersistedOutbox(st.data.outbox);
          window.CFWOutbox.reconcileRestoredOutbox(outbox, task => {
            if (!task || !task.sessionId || !task.mid) return null;
            const curWsId = (activeWorkspace() && activeWorkspace().id) || 'local';
            if (!task.wsId || task.wsId === curWsId) {
              return sessionFor(task.sessionId)?.msgs?.find(item => item && item.mid === task.mid) || null;
            }
            const wsObj = wsStore && wsStore.workspaces && wsStore.workspaces[task.wsId];
            return wsObj && wsObj.sessions && wsObj.sessions[task.sessionId]?.msgs?.find(item => item && item.mid === task.mid) || null;
          });
        } else {
          outbox = Array.isArray(st.data.outbox) ? st.data.outbox.filter(task => {
            if (!task || !task.fp) return false;
            if (task.kind === 'message') return !!(task.mid && task.payload);
            if (task.kind === 'attachment') return !!(task.mid && task.fileId && task.payload);
            if (task.kind === 'group-message') return !!(task.mid && task.payload);
            if (task.kind === 'control') return !!(task.payload && task.payload.t);
            if (task.kind === 'friend-notify') return !!(task.toNick || task.code);
            return false;
          }).map(task => ({...task, paused:task.kind==='attachment'&&task.paused===true})) : [];
        }
        MIDSEQ = st.data.midSeq || 0;
        window.__restored = true;
        // 启动即完成云盘密钥从明文 localStorage → 加密 app-state 的一次性迁移
        try { loadCloudDriveKeys(); } catch (e) {}
        enterApp();
        if (sgMigrated) { try { saveNow(); } catch (e) {} }
        hydrateAttachmentMessages().then(()=>{renderSessions();renderFilesPage();}).catch(()=>{});
      }
    }
    if(typeof maybeShowDesktopAccountChooser==='function'){
      await maybeShowDesktopAccountChooser();
    }
  } catch (e) { /* 主进程不可用时静默 */ }
})();

/* ===== 多本地账号启动选择器（1 个账号直接登入；≥2 个本地账号启动选号直接登入） ===== */
const DESKTOP_CHOOSER_AVATARS=['img/av-whale.jpg','img/av-hat.jpg','img/av-kite.jpg','img/av-scarf.jpg','img/av-hp.jpg','img/av-sprout.jpg'];
async function maybeShowDesktopAccountChooser(){
  if(!(window.cfw&&window.cfw.profiles&&typeof window.cfw.profiles.launchContext==='function'))return;
  if(window.__DEV_AUTOFILL__)return;
  try{
    const ctx=await window.cfw.profiles.launchContext();
    if(!ctx||ctx.explicitProfile)return;
    const all=Array.isArray(ctx.profiles)?ctx.profiles:[];
    const initialized=all.filter(p=>p&&p.hasIdentity);
    // 1 个本地账号且就是当前默认账号：直接登入，零打扰
    if(initialized.length===1&&initialized[0].id===ctx.activeId)return;
    // ≥2 个本地账号，或当前默认槽位为空但存在其他已初始化本地账号：弹出启动选号器
    if(initialized.length>=2||(!window.__restored&&initialized.length>=1)){
      renderDesktopAccountChooser(initialized,ctx.activeId);
    }
  }catch(_){}
}
function renderDesktopAccountChooser(accounts,activeId){
  const overlay=$('deskAccountChooser');
  const listEl=$('deskChooserList');
  if(!overlay||!listEl)return;
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  const titleEl=$('deskChooserTitle');
  const subEl=$('deskChooserSub');
  if(titleEl)titleEl.textContent=isEn?'Choose a Local Account':'选择本地账号登录';
  if(subEl)subEl.textContent=isEn
    ?'Multiple local accounts found on this device. Click one to sign in directly.'
    :'检测到本机有多个独立本地账号，点击任意账号直接登入';
  listEl.innerHTML=accounts.map((p,idx)=>{
    const av=DESKTOP_CHOOSER_AVATARS[idx%DESKTOP_CHOOSER_AVATARS.length];
    const name=p.nick||p.label||p.id;
    const badge=p.id===activeId?(isEn?'Current':'直接进入'):(isEn?'Sign In':'切换登入');
    return `<button type="button" class="desk-chooser-item" onclick="chooseDesktopAccount(${JSON.stringify(p.id)})">
      <div class="desk-chooser-item-left">
        <img class="desk-chooser-av" src="${av}" alt="">
        <div class="desk-chooser-meta">
          <div class="desk-chooser-name">${esc(name)}</div>
          <div class="desk-chooser-id">${esc(p.id==='default'?(isEn?'Default Profile':'默认本地槽位'):p.id)}</div>
        </div>
      </div>
      <span class="desk-chooser-pill">${esc(badge)}</span>
    </button>`;
  }).join('');
  overlay.classList.remove('hidden');
}
async function chooseDesktopAccount(profileId){
  const overlay=$('deskAccountChooser');
  if(!(window.cfw&&window.cfw.profiles&&typeof window.cfw.profiles.switch==='function')){
    if(overlay)overlay.classList.add('hidden');
    return;
  }
  try{
    const res=await window.cfw.profiles.switch(profileId);
    if(res&&res.current){
      if(overlay)overlay.classList.add('hidden');
      if(window.__restored&&$('screen-app')&&$('screen-app').classList.contains('hidden'))enterApp();
    }
  }catch(err){
    toast('切换账号失败：'+(err&&err.message||err),'err');
  }
}
function openDesktopChooserBackupImport(){
  const overlay=$('deskAccountChooser');
  if(overlay)overlay.classList.add('hidden');
  if(typeof openModal==='function')openModal('m-backup-import');
}
async function createDesktopProfileFromChooser(){
  const label=window.prompt('新建本地独立账号名称（例如：工作号）','');
  if(!label||!label.trim())return;
  try{
    const res=await window.cfw.profiles.create(label.trim());
    if(res&&res.ok&&res.id)await window.cfw.profiles.switch(res.id);
  }catch(err){
    toast('新建账号失败：'+(err&&err.message||err),'err');
  }
}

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
function saveNow(){ // 立即写盘：全量持久化 workspaces + activeId + 凭据，剔除媒体二进制本体
  if(!me||!(window.cfw&&window.cfw.appstore))return;
  try{
    snapshotActiveWorkspace();
    const st=ensureWsStore();
    const strip=s=>JSON.parse(JSON.stringify(s,function(k,v){
      if(k==='avatarImg')return validAvatarImg(v)||undefined;
      if(k==='localUrl')return undefined;
      if(k==='dataUrl'&&this&&typeof this==='object'&&typeof v==='string'&&v.length<=200000&&/^data:image\/(?:jpeg|png);base64,/i.test(v))return v;
      return (k==='img'||k==='fileData'||k==='dataUrl'||k==='audio')?undefined:v;
    }));
    const slim={
      version:4,
      me:{
        nick:me.localNick||me.nick,
        localNick:me.localNick||me.nick,
        code:me.code||null,
        credentialCode:me.credentialCode||null,
        vc:me.vc||'',
        fp:me.fp,
        pub:me.pub,
        deviceId:me.deviceId||null,
        deviceLabel:me.deviceLabel||'我的电脑',
        cur:me.cur,
        bootstrapped:!!me.bootstrapped,
        servers:(me.servers||[]).map(s=>({name:s.name,url:s.url,code:s.code||null,credentialCode:s.credentialCode||null,cloudNick:s.cloudNick||'',vc:s.vc||'',bootstrapped:!!s.bootstrapped})),
        space:{avatar:me.space.avatar,avatarImg:validAvatarImg(me.space.avatarImg)||null,sign:me.space.sign,posts:me.space.posts||[]}
      },
      wsStore:st?strip({activeId:st.activeId,order:st.order,workspaces:st.workspaces,files:st.files}):null,
      friends:strip(friends.filter(f=>f.real||f.group)),
      sessions:strip(sessions),
      outbox:outbox.map(task=>({
        id:task.id,kind:task.kind,wsId:task.wsId||null,sessionId:task.sessionId||null,gid:task.gid||null,
        fp:task.fp,mid:task.mid||null,fileId:task.fileId||null,
        toCode:task.toCode||null,toNick:task.toNick||null,vc:task.vc!=null?task.vc:undefined,fromNick:task.fromNick||null,api:task.api||null,
        payload:task.payload||null,attempts:task.attempts||0,nextAt:task.nextAt||0,
        paused:task.kind==='attachment'&&task.paused===true,createdAt:task.createdAt||Date.now()
      })),
      midSeq:MIDSEQ,
      driveKeys:(_cloudDriveKeysCache&&typeof _cloudDriveKeysCache==='object')?_cloudDriveKeysCache:undefined
    };
    window.cfw.appstore.save(slim).catch(()=>{});
  }catch(e){}
}
function broadcastSpace(){ // B13：向所有真实好友推送空间快照
  friends.filter(f=>f.real).forEach(f=>NET.sendTo(f.fp,{t:'space',space:publicSpace()}).catch(()=>{}));
}
/* ===== B15：升级版梁山会议加密群聊 ===== */
function createGroupStart(){
  if(!me)return;
  const GP=window.CFWGroupProtocol;
  const MC=window.CFWModClient;
  const ws=activeWorkspace();
  const isCloud=!!(ws&&ws.kind==='cloud');
  const myGroupNick=currentDisplayNick();
  const name=myGroupNick+'的群聊';
  const hasCloudLedger=isCloud&&typeof hasActiveMod==='function'&&hasActiveMod('offline-mailbox');
  const rec=GP?GP.createGroupRecord({
    name,
    ownerFp:me.fp,
    ownerCode:me.code||'',
    ownerNick:myGroupNick,
    ownerPub:me.pub||null,
    ledgerMode:hasCloudLedger?'cloud':'meeting',
    ledgerToken:hasCloudLedger?GP.generateLedgerToken():''
  }):{
    groupId:'grp_'+Date.now(),name,vc:genCode(),rev:1,ownerFp:me.fp,admins:[],hosts:[],
    roster:{[me.fp]:{fp:me.fp,code:me.code||'',nick:myGroupNick,pub:me.pub||null,joinedAt:Date.now()}},
    ledgerMode:'meeting',ledgerToken:'',cloudSeq:0,disbanded:false,announcement:''
  };
  const g=Object.assign(rec,{
    group:true,fp:rec.groupId,ip:'—',lastSeen:'现在在线',online:true,mode:'relay',avatar:'whale',
    members:[],memberFps:[],owner:true,ledgerEvents:[]
  });
  g.sid=friendId(g);
  friends.push(g);
  const modeHint=g.ledgerMode==='cloud'
    ?'（已自动启用云端密文账本 · 24h 在线 · 服务器零明文）'
    :'（主持人同步模式：群主/管理员/主持人在线即可同步群消息）';
  sessions[g.sid]={unread:0,lastT:Date.now(),msgs:[{who:'them',from:'群助手',text:'群聊已创建'+modeHint+'。群验证码：'+g.vc+'，可在右上角「群聊管理」邀请好友或委任管理员/主持人。',t:nowT(),ts:Date.now(),read:true}]};
  if(g.ledgerMode==='cloud'&&g.ledgerToken&&MC&&typeof MC.groupLedgerInit==='function'){
    ensureDesktopSessionToken().then(tok=>MC.groupLedgerInit(API,tok,{groupId:g.groupId,ledgerToken:g.ledgerToken})).catch(()=>{});
  }
  renderSessions();showPage('chat');openSession(g.sid);persistState();
  toast('加密群聊已创建：'+name,'ok');
}
let groupInvites=[];
function showNextGroupInvite(){
  const inv=groupInvites[0];
  if(!inv){closeModal('m-group-invite');return;}
  $('groupInviteText').textContent='「'+inv.group.name+'」邀请你加入'+(inv.group.announcement?'（公告：'+inv.group.announcement+'）':'')+'。请输入群主通过安全渠道告知你的群验证码。';
  $('groupInviteCode').value=String(inv.prefillVc||'');$('groupInviteErr').classList.add('hidden');openModal('m-group-invite');$('groupInviteCode').focus();
}
function dismissGroupInvite(){groupInvites.shift();showNextGroupInvite()}
function acceptGroupInvite(){
  const inv=groupInvites[0];if(!inv)return;
  const entered=($('groupInviteCode').value||'').replace(/\s/g,'');
  const expected=String(inv.group.vc||'').replace(/\s/g,'');
  if(!entered||(expected&&entered!==expected)){$('groupInviteErr').classList.remove('hidden');return}
  const GP=window.CFWGroupProtocol;
  const targetGid=inv.group.groupId||inv.group.gid||inv.group.name;
  const existing=typeof findGroupByGid==='function'?findGroupByGid(targetGid):friends.find(x=>x.group&&(x.groupId===targetGid||x.name===inv.group.name));
  const myGroupNick=currentDisplayNick();
  if(!existing){
    const inviterFriend=inv.fromFp?friends.find(x=>x&&!x.group&&x.fp===inv.fromFp):null;
    const ownerFp=inv.group.ownerFp||inv.fromFp||'';
    const ownerNick=(inviterFriend&&(inviterFriend.cloudNick||inviterFriend.name))||'群主';
    const rec=GP?GP.createGroupRecord({
      groupId:inv.group.groupId||undefined,
      name:inv.group.name,
      announcement:inv.group.announcement||'',
      welcomeText:inv.group.welcomeText||'',
      vc:inv.group.vc||entered,
      ownerFp,
      ownerCode:(inviterFriend&&inviterFriend.code)||'',
      ownerNick,
      ownerPub:(inviterFriend&&inviterFriend.pub)||null,
      ledgerMode:inv.group.ledgerMode||'meeting'
    }):{
      groupId:inv.group.groupId||('grp_'+Date.now()),name:inv.group.name,announcement:inv.group.announcement||'',welcomeText:inv.group.welcomeText||'',
      vc:inv.group.vc||entered,rev:1,ownerFp,admins:[],hosts:[],roster:{},ledgerMode:'meeting',ledgerToken:'',cloudSeq:0,disbanded:false
    };
    rec.rev=0; // 待群主/管理员回发权威 g-meta 快照覆盖
    if(me&&me.fp){
      rec.roster[me.fp]={fp:me.fp,code:me.code||'',nick:myGroupNick,pub:me.pub||null,joinedAt:Date.now()};
    }
    const g=Object.assign(rec,{
      group:true,fp:rec.groupId,ip:'—',lastSeen:'现在在线',online:true,mode:'relay',avatar:'whale',
      members:[ownerNick],memberFps:ownerFp&&ownerFp!==me.fp?[ownerFp]:[],owner:false,ledgerEvents:[]
    });
    g.sid=friendId(g);
    friends.push(g);
    sessions[g.sid]={unread:0,lastT:Date.now(),msgs:[]};
    if(typeof ensureDesktopGroupWelcomeCard==='function')ensureDesktopGroupWelcomeCard(g);
    renderSessions();persistState();
    const joinPayload={
      t:'g-join',
      gid:g.groupId,
      groupName:g.name,
      vc:entered,
      member:myGroupNick,
      memberFp:me.fp,
      memberCode:me.code||'',
      memberPub:me.pub||null
    };
    if(inv.fromFp){
      sendControlReliable(inv.fromFp,joinPayload);
      toast('已发送入群验证并加入「'+g.name+'」','ok');
    }else{
      const realPeers=friends.filter(x=>x&&!x.group&&x.real&&x.fp&&x.fp!==(me&&me.fp));
      realPeers.forEach(p=>sendControlReliable(p.fp,joinPayload).catch(()=>{}));
      toast(realPeers.length?'已通过邀请链接登记群聊「'+g.name+'」，正在向好友同步入群验证':'已通过邀请链接创建群聊入口「'+g.name+'」，添加群主/管理员为好友后即可完成入群同步','ok');
    }
  }
  groupInvites.shift();showNextGroupInvite();
}
function inviteUI(fp,ev){ // 资料卡内列出可邀请的群（仅展示自己有权限邀请的群）
  if(ev&&ev.stopPropagation)ev.stopPropagation();
  const GP=window.CFWGroupProtocol;
  const groups=friends.filter(x=>x&&x.group&&!x.disbanded&&(!GP||GP.canManageGroup(x,me&&me.fp||'')));
  const el=$('peerCard');if(!el)return;
  if(!groups.length){toast('请先在左上角账户菜单点击「创建加密群聊」','err');return}
  const fObj=friend(fp);
  const rawFp=(fObj&&fObj.fp)||String(fp||'').replace(/^u:/,'');
  el.innerHTML='<button class="pc-x" onclick="hidePeerCard()"><svg class="ic"><use href="#i-x"/></svg></button>'+
    '<div class="pc-n" style="margin-bottom:10px">邀请入群</div>'+
    groups.map(g=>'<div class="pc-m" style="cursor:pointer;margin-bottom:6px" onclick="sendInvite(\''+esc(rawFp)+'\',\''+esc(g.groupId||g.name)+'\')"><span>'+esc(g.name)+'</span><span style="margin-left:auto;font-size:10.5px;color:var(--muted)">验证码 '+esc(g.vc)+'</span></div>').join('');
}
function sendInvite(fp,gidOrName){
  const g=typeof findGroupByGid==='function'?findGroupByGid(gidOrName):friends.find(x=>x&&x.group&&(x.groupId===gidOrName||x.name===gidOrName));
  if(!g)return;
  if(typeof normalizeDesktopGroup==='function')normalizeDesktopGroup(g);
  const GP=window.CFWGroupProtocol;
  if(GP&&!GP.canManageGroup(g,me&&me.fp||'')){toast('仅群主或管理员可邀请新成员','err');return;}
  const fObj=friend(fp);
  const rawFp=(fObj&&fObj.fp)||String(fp||'').replace(/^u:/,'');
  const memberFps=Array.from(new Set(Object.keys(g.roster||{}).concat([me&&me.fp]).filter(Boolean)));
  hidePeerCard();
  sendControlReliable(rawFp,{
    t:'g-invite',
    group:{
      groupId:g.groupId,
      name:g.name,
      vc:g.vc,
      announcement:g.announcement||'',
      welcomeText:g.welcomeText||'',
      ownerFp:g.ownerFp,
      ledgerMode:g.ledgerMode||'meeting',
      memberFps
    }
  }).then(ok=>{toast(ok?'已发送群邀请（对方离线将在上线后送达）':'群邀请已加入自动重试队列','ok');});
}
/* ===== B16：撤回 / 置顶 ===== */
function recallMsg(i){
  const s=sessions[current];const m=s&&s.msgs&&s.msgs[i];
  if(!m||m.recall)return;
  const f=friend(current);
  const CI=window.CFWChatInteractions;
  const isGroup=!!(f&&f.group);
  const isGroupAdmin=isGroup&&typeof isDesktopGroupAdmin==='function'?isDesktopGroupAdmin(f):false;
  if(CI&&typeof CI.applyLocalRecall==='function'){
    const oldMid=m.mid;
    const oldFileId=m.attachment&&m.attachment.fileId;
    const res=CI.applyLocalRecall(m,{now:Date.now(),isGroup,isGroupAdmin,actorFp:(me&&me.fp)||''});
    if(!res.ok){
      if(res.reason==='expired')toast(tDesk('chat.recallExpired','超过 2 分钟无法撤回'));
      return;
    }
    if(oldMid)clearDeliveryAckTimer(oldMid);
    if(oldFileId&&window.NET&&NET.cancelAttachment)NET.cancelAttachment(oldFileId);
    const removedIds=[];
    outbox=outbox.filter(task=>{
      if(!task)return false;
      const tid=outboxTaskId(task);
      const matchMsg=oldMid&&(tid==='msg:'+oldMid||tid.startsWith('gmsg:'+oldMid+':')||(task.kind==='control'&&task.payload&&task.payload.t==='msg-edit'&&task.payload.id===oldMid));
      const matchAtt=oldFileId&&(tid==='att:'+oldFileId||String(task.fileId||'')===String(oldFileId));
      if(matchMsg||matchAtt){removedIds.push(tid);return false;}
      return true;
    });
    removedIds.forEach(tid=>{clearTimeout(outboxTimers[tid]);delete outboxTimers[tid];});
    if(isGroup&&window.NET&&oldMid){
      if(typeof normalizeDesktopGroup==='function')normalizeDesktopGroup(f);
      if(typeof sendGroupSealedEvent==='function'){
        sendGroupSealedEvent(f,{
          plaintextObj:{targetMid:oldMid,recalledBy:me.fp,from:currentDisplayNick()},
          kind:'recall',
          mid:(window.CFWGroupProtocol?window.CFWGroupProtocol.generateEventId():('rec_'+Date.now())),
          ts:Date.now()
        }).catch(()=>{});
      }
      if(typeof broadcastGroupControl==='function'){
        broadcastGroupControl(f,{t:'g-recall',gid:f.groupId,id:oldMid,targetMid:oldMid});
      }
    }else if(f&&f.real&&window.NET&&oldMid){
      sendControlReliable(f.fp,{t:'msg-recall',id:oldMid});
    }
    renderMessages();renderSessions();persistState();
    toast(tDesk('chat.recalledSelf','你撤回了一条消息'));
    return;
  }
  if(m.who!=='me')return;
  const oldMid=m.mid;
  const oldFileId=m.attachment&&m.attachment.fileId;
  m.recall=true; m.text=''; m.img=null; m.audio=null; m.file=null; m.fileData=null; m.attachment=null; m.burnClip=null; m.driveShare=null;
  if(oldMid)clearDeliveryAckTimer(oldMid);
  if(oldFileId&&window.NET&&NET.cancelAttachment)NET.cancelAttachment(oldFileId);
  const removedIds=[];
  outbox=outbox.filter(task=>{
    if(!task)return false;
    const tid=outboxTaskId(task);
    const matchMsg=oldMid&&(tid==='msg:'+oldMid||tid.startsWith('gmsg:'+oldMid+':')||(task.kind==='control'&&task.payload&&task.payload.t==='msg-edit'&&task.payload.id===oldMid));
    const matchAtt=oldFileId&&(tid==='att:'+oldFileId||String(task.fileId||'')===String(oldFileId));
    if(matchMsg||matchAtt){removedIds.push(tid);return false;}
    return true;
  });
  removedIds.forEach(tid=>{clearTimeout(outboxTimers[tid]);delete outboxTimers[tid];});
  if(f&&f.real&&window.NET&&oldMid)sendControlReliable(f.fp,{t:'msg-recall',id:oldMid});
  renderMessages();renderSessions();persistState();
  toast('已撤回');
}
function reeditRecalledMsg(i){
  const s=sessions[current];const m=s&&s.msgs&&s.msgs[i];
  const CI=window.CFWChatInteractions;
  if(!m||!CI||typeof CI.consumeReeditDraft!=='function')return;
  const text=CI.consumeReeditDraft(m,Date.now());
  if(!text){renderMessages();persistState();return;}
  const inp=$('msgInput');
  if(inp){inp.value=text;inp.focus();if(typeof autoGrowInput==='function')autoGrowInput();}
  renderMessages();persistState();
}
function jumpToReplyMessage(mid){
  if(!current||!sessions[current]||!mid)return;
  const allMsgs=sessions[current].msgs||[];
  const CI=window.CFWChatInteractions;
  const found=CI&&typeof CI.findReplyTarget==='function'
    ?CI.findReplyTarget(allMsgs,{id:mid})
    :{status:'missing',index:-1,msg:null};
  if(found.status==='missing'){toast(tDesk('chat.replyMissing','原消息已删除'));return;}
  if(found.status==='recalled'){toast(tDesk('chat.replyRecalled','原消息已撤回'));return;}
  if(found.status==='burned'){toast(tDesk('chat.replyBurned','原消息已焚毁'));return;}
  const winState=typeof getDesktopWindowState==='function'?getDesktopWindowState(current,allMsgs.length):null;
  const curStart=winState?winState.startIdx:0;
  if(found.index<curStart&&typeof sessionRenderWindow==='object'&&sessionRenderWindow){
    sessionRenderWindow[current]=(window.CFWChatMediaPerf&&typeof CFWChatMediaPerf.centerWindowOnIndex==='function')
      ?CFWChatMediaPerf.centerWindowOnIndex(allMsgs.length,found.index)
      :(allMsgs.length-found.index+20);
    renderMessages({scrollMode:'preserve'});
  }
  const box=$('messages');
  let rowEl=null;
  if(box&&typeof box.querySelector==='function'){
    rowEl=box.querySelector(`.msg[data-mid="${CSS&&CSS.escape?CSS.escape(String(mid)):String(mid)}"]`)
      ||box.querySelector(`.msg[data-msg-idx="${found.index}"]`);
  }
  if(rowEl){
    if(typeof rowEl.scrollIntoView==='function')rowEl.scrollIntoView({behavior:desktopPrefersReducedMotion()?'auto':'smooth',block:'center'});
    rowEl.classList.remove('msg-mention-flash');
    if(!desktopPrefersReducedMotion())void rowEl.offsetWidth;
    rowEl.classList.add('msg-mention-flash');
    clearTimeout(_desktopMentionFlashTimer);
    _desktopMentionFlashTimer=setTimeout(()=>{rowEl.classList.remove('msg-mention-flash');},2200);
  }
}
function togglePin(name){
  const key=sessionKey(name),s=sessions[key];if(!s)return;
  s.pinned=!s.pinned;renderSessions();persistState();
  if(currentPage==='contacts')renderContactsPage();
  toast(s.pinned?'已置顶「'+name+'」':'已取消置顶');
}

/* ===== B6：在线心跳（仅云端工作区且已自举时每 45s 续期）与实时在线状态轮询（12s） ===== */
const __spaceReqSentAt={};
function requestSpaceDebounced(fp){
  if(!fp||!window.NET)return;
  const now=Date.now();
  if(now-(__spaceReqSentAt[fp]||0)<30000)return;
  __spaceReqSentAt[fp]=now;
  NET.sendTo(fp,{t:'space-req'}).catch(()=>{});
}
function markPeerSeenOnline(fp,via){
  const f=friends.find(x=>x&&x.fp===fp);if(!f)return;
  const dcOpen=!!(window.NET&&NET.peers&&NET.peers[fp]&&NET.peers[fp].dc&&NET.peers[fp].dc.readyState==='open');
  const nextMode=(via==='direct'||dcOpen)?'direct':'relay';
  const wasOffline=!f.online;
  if(wasOffline||f.mode!==nextMode){
    f.online=true;
    f.mode=nextMode;
    f.lastSeen='现在在线';
    if(current===friendId(f))renderBadge();
    renderSessions();
    if(currentPage==='contacts'){renderContactsSidebar();renderContactsPage();}
    if(currentPage==='space')renderSpaceSidebar();
  }
  if(wasOffline||outbox.some(t=>t&&t.fp===fp&&!t.paused)){
    flushOutbox(fp,false,{force:true}).catch(()=>{});
    if(wasOffline)retryWaitingPullsFor(fp).catch(()=>{});
  }
}
let __presencePollInFlight=false;
let __presenceUnsupportedApi=null;
let __resolveUnsupportedApi=null;
const __lastRouteHealAt={};
async function healDesktopStalePeerRoutes(targetFps=null,{force=false}={}){
  if(!me||!window.NET||typeof NET.resolvePeers!=='function')return false;
  if(__resolveUnsupportedApi===API)return false;
  const now=Date.now();
  const fpsSet=Array.isArray(targetFps)?new Set(targetFps):null;
  const candidates=(friends||[]).filter(f=>f&&f.real&&!f.group&&f.fp&&f.pub&&f.pub.x25519&&(!fpsSet?(!f.online||!f.pub.mlkem768):(fpsSet.has(f.fp)))&&(force||(now-Number(__lastRouteHealAt[f.fp]||0)>=15000)));
  if(!candidates.length)return false;
  candidates.forEach(f=>{__lastRouteHealAt[f.fp]=now;});
  const res=await NET.resolvePeers(candidates.map(f=>({fp:f.fp,pubX25519:f.pub.x25519}))).catch(()=>null);
  if(!res)return false;
  if(res.unsupported){__resolveUnsupportedApi=API;return false;}
  if(!res.ok||!Array.isArray(res.peers)||!res.peers.length)return false;
  let routeChanged=false,uiChanged=false,anyHealedOnline=false;
  const st=ensureWsStore();
  res.peers.forEach(p=>{
    const f=(friends||[]).find(x=>x&&x.fp===p.fp);
    if(!f)return;
    if(p.code&&String(p.code)!==String(f.code||'')){
      f.code=String(p.code);
      routeChanged=true;uiChanged=true;
      const localCopy=st&&st.workspaces&&st.workspaces.local&&Array.isArray(st.workspaces.local.friends)?st.workspaces.local.friends.find(x=>x&&x.fp===p.fp):null;
      if(localCopy)localCopy.code=String(p.code);
    }
    if(p.pub&&typeof p.pub==='object'&&typeof p.pub.mlkem768==='string'&&p.pub.mlkem768.length===1579&&p.pub.x25519===f.pub.x25519&&f.pub.mlkem768!==p.pub.mlkem768){
      f.pub=Object.assign({},f.pub,{mlkem768:p.pub.mlkem768});
      routeChanged=true;
      const localCopy=st&&st.workspaces&&st.workspaces.local&&Array.isArray(st.workspaces.local.friends)?st.workspaces.local.friends.find(x=>x&&x.fp===p.fp):null;
      if(localCopy&&localCopy.pub)localCopy.pub=Object.assign({},localCopy.pub,{mlkem768:p.pub.mlkem768});
    }
    if(p.nick&&typeof p.nick==='string'){
      const cleanNick=p.nick.trim().slice(0,32);
      if(cleanNick&&cleanNick!==f.cloudNick){
        f.cloudNick=cleanNick;
        if(!f.localNick)f.name=cleanNick;
        routeChanged=true;uiChanged=true;
        const localCopy=st&&st.workspaces&&st.workspaces.local&&Array.isArray(st.workspaces.local.friends)?st.workspaces.local.friends.find(x=>x&&x.fp===p.fp):null;
        if(localCopy)localCopy.cloudNick=cleanNick;
      }
    }
    const dcOpen=!!(NET.peers&&NET.peers[f.fp]&&NET.peers[f.fp].dc&&NET.peers[f.fp].dc.readyState==='open');
    if(p.online&&!f.online){
      f.online=true;f.mode=dcOpen?'direct':'relay';f.lastSeen='现在在线';
      uiChanged=true;anyHealedOnline=true;
    }else if(p.online&&routeChanged){
      anyHealedOnline=true;
    }
  });
  if(routeChanged){
    syncDesktopWorkspacePeers();
    persistState();
  }
  if(uiChanged){
    renderBadge();renderSessions();
    if(currentPage==='contacts'){renderContactsSidebar();renderContactsPage();}
    if(currentPage==='space')renderSpaceSidebar();
  }
  if(anyHealedOnline){
    res.peers.forEach(p=>{
      if(p.online){
        const f=(friends||[]).find(x=>x&&x.fp===p.fp);
        const dcOpen=!!(NET.peers&&NET.peers[p.fp]&&NET.peers[p.fp].dc&&NET.peers[p.fp].dc.readyState==='open');
        flushOutbox(p.fp,false,{force:true}).catch(()=>{});
        retryWaitingPullsFor(p.fp).catch(()=>{});
        requestSpaceDebounced(p.fp);
        if(f)maybeAutoRenotifyPendingFriend(f);
        maybeAutoReexchangeLocalNick(p.fp);
        if(NET.isP2PAllowed&&NET.isP2PAllowed(p.fp)&&!dcOpen)NET.connectPeer(p.fp);
      }
    });
  }
  return routeChanged||anyHealedOnline;
}
let __lastPresencePollAt=0;
async function refreshPeerPresenceNow(){
  if(!me||!window.NET||__presencePollInFlight)return;
  const realFriends=(friends||[]).filter(f=>f&&f.real&&!f.group&&f.fp&&f.code);
  const rosterCodes=[];
  (friends||[]).forEach(g=>{
    if(!g||!g.group||!g.roster)return;
    Object.values(g.roster).forEach(rec=>{if(rec&&rec.code&&(!me||rec.fp!==me.fp))rosterCodes.push(String(rec.code));});
  });
  if(!realFriends.length&&!rosterCodes.length)return;
  const ws=activeWorkspace();
  const isCloud=!!(ws&&ws.kind==='cloud');
  if(!isCloud&&!(NET.me&&NET.me.code))return;
  const codes=Array.from(new Set(realFriends.map(f=>String(f.code)).concat(rosterCodes)));
  __lastPresencePollAt=Date.now();
  __presencePollInFlight=true;
  try{
    if(NET.queryPresence&&__presenceUnsupportedApi!==API){
      const res=await NET.queryPresence(codes).catch(()=>null);
      if(res&&res.ok&&res.online){
        let changed=false;
        realFriends.forEach(f=>{
          const codeStr=String(f.code);
          if(!Object.prototype.hasOwnProperty.call(res.online,codeStr))return;
          const on=!!res.online[codeStr];
          const dcOpen=!!(NET.peers&&NET.peers[f.fp]&&NET.peers[f.fp].dc&&NET.peers[f.fp].dc.readyState==='open');
          if(on&&!f.online){
            f.online=true;f.mode=dcOpen?'direct':'relay';f.lastSeen='现在在线';
            changed=true;
            flushOutbox(f.fp,false,{force:true}).catch(()=>{});
            retryWaitingPullsFor(f.fp).catch(()=>{});
            requestSpaceDebounced(f.fp);
            maybeAutoRenotifyPendingFriend(f);
            maybeAutoReexchangeLocalNick(f.fp);
            if(NET.isP2PAllowed&&NET.isP2PAllowed(f.fp)&&!dcOpen)NET.connectPeer(f.fp);
          }else if(!on&&f.online&&!dcOpen){
            f.online=false;f.lastSeen=nowT();
            changed=true;
          }
        });
        if(typeof applyDesktopGroupPresenceBatch==='function'){
          applyDesktopGroupPresenceBatch(res.online);
        }
        if(changed){
          renderBadge();renderSessions();
          if(currentPage==='contacts'){renderContactsSidebar();renderContactsPage();}
          if(currentPage==='space')renderSpaceSidebar();
        }
        if(realFriends.some(f=>!f.online&&f.pub&&f.pub.x25519)){
          healDesktopStalePeerRoutes().catch(()=>{});
        }
        return;
      }
      if(res&&res.unsupported){__presenceUnsupportedApi=API;}
      else return;
    }
    if(__presenceUnsupportedApi===API&&isCloud){
      for(const f of realFriends){
        if(f.selfDevice)continue;
        const qNick=f.cloudNick||f.name;
        if(!qNick)continue;
        const d=await api('/search?nick='+encodeURIComponent(qNick)).catch(()=>null);
        const m=d&&(d.matches||[]).find(x=>x.fp===f.fp);
        if(!m)continue;
        const on=!!m.online;
        const dcOpen=!!(NET.peers&&NET.peers[f.fp]&&NET.peers[f.fp].dc&&NET.peers[f.fp].dc.readyState==='open');
        if(on&&!f.online){
          f.online=true;f.mode=dcOpen?'direct':'relay';f.lastSeen='现在在线';
          flushOutbox(f.fp,false,{force:true}).catch(()=>{});
          maybeAutoRenotifyPendingFriend(f);
          maybeAutoReexchangeLocalNick(f.fp);
          if(NET.isP2PAllowed&&NET.isP2PAllowed(f.fp)&&!dcOpen)NET.connectPeer(f.fp);
          renderBadge();renderSessions();
          if(currentPage==='contacts'){renderContactsSidebar();renderContactsPage();}
        }else if(!on&&f.online&&!dcOpen){
          f.online=false;f.lastSeen=nowT();
          renderBadge();renderSessions();
          if(currentPage==='contacts'){renderContactsSidebar();renderContactsPage();}
        }
      }
    }
  }finally{
    __presencePollInFlight=false;
  }
}
setInterval(() => {
  const ws=activeWorkspace();
  if(!ws||ws.kind!=='cloud')return;
  const s=curSrv();
  const code=s&&s.code||me&&me.code;
  if (s && code && s.bootstrapped) {
    Promise.resolve(window.cfw?.identity?.get?.()).catch(()=>null).then(info=>api('/heartbeat', { method: 'POST', body: JSON.stringify({ code, ...devicePayload(info) }) })).then(d=>{
      if(!d.listed&&s.bootstrapped){
        s.bootstrapped=false;ws.bootstrapped=false;
        renderIdentity();renderServers();persistState();
      }
      if(Array.isArray(d.devices)&&window.NET&&NET.knownOwnDevices&&me&&me.deviceId){
        d.devices.forEach(dev=>{if(dev&&dev.id&&dev.id!==me.deviceId)NET.knownOwnDevices.add(String(dev.id));});
      }
    }).catch(() => {});
  }
}, 45000);
setInterval(() => {
  if(document.visibilityState==='hidden')return;
  // WS 存活时依赖实时 watch 推送，跳过 6 秒 HTTP 轮询，仅每 45 秒轻量对账
  const wsOpen=!!(window.NET&&NET.relayWs&&NET.relayWs.readyState===WebSocket.OPEN);
  if(wsOpen&&(Date.now()-__lastPresencePollAt)<45000)return;
  refreshPeerPresenceNow().catch(()=>{});
}, 6000);
window.addEventListener('focus',()=>{if(me)refreshPeerPresenceNow().catch(()=>{});});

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
function isPeerPromotedLocally(fp){
  if(!fp)return false;
  const st=ensureWsStore();
  const localList=(st&&st.workspaces&&st.workspaces.local&&st.workspaces.local.friends)||[];
  return localList.some(x=>x&&x.fp===fp);
}
const __lastIdExchangeAt={};
function maybeAutoReexchangeLocalNick(fp){
  if(!fp||!isPeerPromotedLocally(fp))return;
  const st=ensureWsStore();
  const lf=st&&st.workspaces&&st.workspaces.local&&st.workspaces.local.friends&&st.workspaces.local.friends.find(x=>x&&x.fp===fp);
  if(!lf||lf.selfDevice)return;
  const now=Date.now();
  if(lf.localExchanged&&lf.localNick&&now-Number(__lastIdExchangeAt[fp]||0)<300000)return;
  if(now-Number(__lastIdExchangeAt[fp]||0)<15000)return;
  __lastIdExchangeAt[fp]=now;
  sendLocalIdExchange(fp,!lf.localExchanged);
}
function sendLocalIdExchange(fp,reply=true){
  if(!window.NET||!me||!me.fp||!fp)return;
  // 铁律 4：仅允许在显式双向升入本地账户之后交换本地身份，绝不向普通云端好友自动泄漏 localNick
  if(!isPeerPromotedLocally(fp))return;
  const s=curSrv(),ws=activeWorkspace();
  const cloudNick=(ws&&ws.kind==='cloud'&&ws.cloudNick)||(s&&s.cloudNick)||'';
  const serverUrl=(ws&&ws.kind==='cloud'&&ws.serverUrl)||(s&&s.url)||'';
  sendControlReliable(fp,{t:'id-exchange',localNick:me.localNick||me.nick||'',fp:me.fp,cloudNick,serverUrl,reply:!!reply});
}
function findCloudPeerContext(fp,sourceApi){
  const st=ensureWsStore();
  const curWs=activeWorkspace();
  const normSrc=sourceApi?normalizeApi(sourceApi):'';
  if(curWs&&curWs.kind==='cloud'&&(!normSrc||normalizeApi(curWs.serverUrl)===normSrc)){
    const f=(friends||[]).find(x=>x&&x.fp===fp);
    if(f)return {ws:curWs,friend:f,isCurrent:true};
  }
  if(st&&st.workspaces){
    const list=Object.values(st.workspaces).filter(w=>w&&w.kind==='cloud');
    if(normSrc){
      const matched=list.find(w=>normalizeApi(w.serverUrl)===normSrc&&(w.friends||[]).some(x=>x&&x.fp===fp));
      if(matched){
        const isCur=!!(curWs&&curWs.id===matched.id);
        const f=(isCur?friends:matched.friends).find(x=>x&&x.fp===fp);
        if(f)return {ws:matched,friend:f,isCurrent:isCur};
      }
    }
    for(const w of list){
      const isCur=!!(curWs&&curWs.id===w.id);
      const f=(isCur?friends:(w.friends||[])).find(x=>x&&x.fp===fp);
      if(f)return {ws:w,friend:f,isCurrent:isCur};
    }
  }
  const f=(friends||[]).find(x=>x&&x.fp===fp);
  if(f)return {ws:curWs,friend:f,isCurrent:true};
  return null;
}
/* ===== E2：多设备同登状态同步（跨端已读消红点 + 自发消息实时加密回显） ===== */
const desktopSeenSelfEchoMids=(window.CFWMultiSync&&typeof window.CFWMultiSync.createSelfEchoDedupCache==='function')
  ?window.CFWMultiSync.createSelfEchoDedupCache({maxEntries:512})
  :null;
function hasDesktopSiblingDevice(){
  if(typeof window!=='undefined'&&window.__cfwForceSelfSync)return true;
  if(window.NET&&NET.knownOwnDevices&&NET.knownOwnDevices.size>0)return true;
  return (friends||[]).some(f=>f&&f.selfDevice);
}
function sendDesktopSelfSyncFrame(payload,dedupKey){
  if(!payload||!window.NET||!me||!me.fp)return false;
  const selfFp=(window.CFWMultiSync&&window.CFWMultiSync.SELF_SYNC_FP)||'self:sync';
  if(me.code&&typeof NET.sendControl==='function'){
    const opts={toCode:me.code,pub:me.pub,api:API,dedupKey};
    NET.sendControl(selfFp,payload,opts).then(res=>{
      if(!res||!res.ok)enqueueControlOutbox(selfFp,payload,opts);
    }).catch(()=>{enqueueControlOutbox(selfFp,payload,opts);});
    return true;
  }
  const openSelf=(friends||[]).filter(f=>f&&f.selfDevice&&f.fp&&NET.peers&&NET.peers[f.fp]&&NET.peers[f.fp].dc&&NET.peers[f.fp].dc.readyState==='open');
  if(!openSelf.length)return false;
  openSelf.forEach(sf=>{NET.sendTo(sf.fp,payload).catch(()=>{});});
  return true;
}
function emitDesktopSelfReadSync(ws,f,s,readMids){
  const MS=window.CFWMultiSync;
  if(!MS||!me||!me.fp||!f||f.selfDevice||isDemoFriend(f))return false;
  if(!hasDesktopSiblingDevice())return false;
  const wsKind=(ws&&ws.kind==='cloud')?'cloud':'local';
  if(wsKind==='cloud'&&!me.code)return false;
  const msgs=(s&&Array.isArray(s.msgs))?s.msgs:[];
  let maxTs=0,lastMid=null;
  for(const m of msgs){
    if(m&&m.who!=='me'){
      const t=Number(m.ts)||0;
      if(t>=maxTs){maxTs=t;if(m.mid)lastMid=m.mid;}
    }
  }
  const cleanMids=Array.isArray(readMids)?readMids:[];
  if(!lastMid&&cleanMids.length)lastMid=cleanMids[cleanMids.length-1];
  const payload=MS.buildSelfReadSyncPayload({
    wsKind,
    serverUrl:wsKind==='cloud'?(ws.serverUrl||API):'',
    chatId:friendId(f),
    peerFp:f.group?(f.groupId||f.fp):f.fp,
    isGroup:!!f.group,
    lastReadMsgId:lastMid,
    lastReadTs:maxTs||Date.now(),
    readMids:cleanMids,
    originDeviceId:me.deviceId||null
  });
  if(!payload)return false;
  const dedupKey='ctl:self:read:'+String(payload.wsKind)+':'+String(payload.peerFp||payload.chatId);
  return sendDesktopSelfSyncFrame(payload,dedupKey);
}
function emitDesktopSelfSentEcho(ws,f,m,rawPayload){
  const MS=window.CFWMultiSync;
  if(!MS||!me||!me.fp||!f||!m||!m.mid||f.selfDevice||isDemoFriend(f)||m.syncedEcho)return false;
  if(!hasDesktopSiblingDevice())return false;
  const wsKind=(ws&&ws.kind==='cloud')?'cloud':'local';
  if(wsKind==='cloud'&&!me.code)return false;
  const payload=MS.buildSelfSentEchoPayload({
    wsKind,
    serverUrl:wsKind==='cloud'?(ws.serverUrl||API):'',
    chatId:friendId(f),
    peerFp:f.group?(f.groupId||f.fp):f.fp,
    isGroup:!!f.group,
    msgId:m.mid,
    ts:Number(m.ts)||Date.now(),
    originDeviceId:me.deviceId||null,
    payload:Object.assign({},rawPayload||{},{
      id:m.mid,
      text:(rawPayload&&rawPayload.text!=null)?rawPayload.text:(m.text||''),
      ts:Number(m.ts)||Date.now(),
      from:(rawPayload&&rawPayload.from)||m.from||'',
      replyTo:(rawPayload&&rawPayload.replyTo)||m.replyTo||null,
      mentions:(rawPayload&&rawPayload.mentions)||m.mentions||null,
      burnSec:(rawPayload&&rawPayload.burnSec)||m.burnSec||0,
      stickerId:(rawPayload&&rawPayload.stickerId)||m.stickerId||null,
      sticker:!!((rawPayload&&rawPayload.sticker)||m.sticker),
      file:(rawPayload&&rawPayload.file)||m.file||null,
      attachment:(rawPayload&&rawPayload.attachment)||m.attachment||null
    })
  });
  if(!payload)return false;
  const dedupKey='ctl:self:echo:'+String(m.mid);
  return sendDesktopSelfSyncFrame(payload,dedupKey);
}
function handleDesktopSelfSyncFrame(fp,obj,ctx){
  const MS=window.CFWMultiSync;
  if(!MS||!obj||!String(fp||'').startsWith('self:'))return false;
  if(obj.originDeviceId&&me&&me.deviceId&&obj.originDeviceId===me.deviceId)return false;
  const st=ensureWsStore();
  if(!st||!st.workspaces)return false;
  const curWsId=st.activeId||'local';
  const sourceApi=(ctx&&ctx.api)||API;
  const wsCtx=MS.resolveWorkspaceContext(st.workspaces,curWsId,obj,sourceApi);
  if(!wsCtx||!wsCtx.ws)return false;
  const targetFriends=wsCtx.isActive?friends:(wsCtx.ws.friends||(wsCtx.ws.friends=[]));
  const targetSessions=wsCtx.isActive?sessions:(wsCtx.ws.sessions||(wsCtx.ws.sessions={}));
  const hit=MS.resolveSessionTarget(targetFriends,targetSessions,obj,f=>friendId(f));
  if(!hit||!hit.sessionId)return false;
  const sess=hit.session||(targetSessions[hit.sessionId]={unread:0,lastT:Date.now(),msgs:[]});
  if(obj.t===MS.SELF_SYNC_TYPES.READ_SYNC){
    const res=MS.applySelfReadSync(sess,obj,{messagesKey:'msgs'});
    if(!res.changed)return false;
    persistState();
    if(wsCtx.isActive){
      renderSessions();
      renderWorkspaceRail();
      if(current===hit.sessionId){renderBadge();updateDesktopMentionJumpBtn();}
    }else{
      renderWorkspaceRail();
      pushDesktopUnreadBadge();
    }
    return true;
  }
  if(obj.t===MS.SELF_SYNC_TYPES.SENT_ECHO){
    const res=MS.applySelfSentEcho(sess,obj,{
      messagesKey:'msgs',
      timeText:typeof now==='function'?now():'',
      myFp:me&&me.fp||'',
      seenCache:desktopSeenSelfEchoMids
    });
    if(!res.inserted)return false;
    persistState();
    if(wsCtx.isActive){
      renderSessions();
      if(current===hit.sessionId)renderMessages({scrollMode:'incoming'});
    }
    return true;
  }
  return false;
}
async function netOnMessage(fp,obj,ctx){
  if(isPeerBlocked(fp))return; // 纯本地黑名单：静默忽略被拉黑者的所有帧
  if(!obj||typeof obj!=='object')return;
  if(obj.t==='self-read-sync'||obj.t==='self-sent-echo'){
    handleDesktopSelfSyncFrame(fp,obj,ctx);
    return;
  }
  const sourceApi=(ctx&&ctx.api)||API;
  const name=fpToSession(fp);
  if(name)markPeerSeenOnline(fp,obj&&obj._via);
  if(obj.t==='friend-ack'){
    if(obj.fp&&obj.fp!==fp)return;
    const found=findCloudPeerContext(fp,sourceApi);
    if(!found||!found.friend)return;
    const f=found.friend;
    f.friendState='confirmed';
    f.removedByPeer=false;
    delete f.addVc;
    if(obj.code&&String(obj.code)!==String(f.code||''))f.code=String(obj.code);
    if(obj.nick){
      const cleanNick=String(obj.nick).trim().slice(0,32);
      if(cleanNick){f.cloudNick=cleanNick;if(!f.localNick)f.name=cleanNick;}
    }
    outbox=outbox.filter(t=>!(t&&t.kind==='friend-notify'&&t.fp===fp));
    if(found.isCurrent&&window.NET&&f.code){
      NET.registerPeer(fp,{code:f.code,pub:f.pub,name:f.name,allowP2P:false});
      syncDesktopWorkspacePeers();
    }
    clearTimeout(saveTimer);saveNow();
    renderChatStatusBanner();renderSessions();
    if(currentPage==='contacts'){renderContactsSidebar();renderContactsPage();}
    toast('「'+(f.cloudNick||f.name)+'」已确认好友关系','ok');
    return;
  }
  if(obj.t==='p2p-revoke'){
    if(obj.fp&&obj.fp!==fp)return;
    const st=ensureWsStore();
    const curWs=activeWorkspace();
    const isViewingLocal=!curWs||curWs.kind==='local';
    if(window.NET){
      if(NET.setPeerP2PAllowed)NET.setPeerP2PAllowed(fp,false);
      if(NET.teardownPeerPC)NET.teardownPeerPC(fp,false);
    }
    let peerLabel=fpToName(fp)||fp.slice(0,8);
    if(st&&st.workspaces&&st.workspaces.local){
      const localWs=st.workspaces.local;
      const lfList=isViewingLocal?friends:(localWs.friends||[]);
      const lfSess=isViewingLocal?sessions:(localWs.sessions||{});
      const idx=lfList.findIndex(x=>x&&x.fp===fp);
      if(idx>=0){
        const removed=lfList[idx];
        peerLabel=removed.localNick||removed.name||peerLabel;
        const rKey=friendId(removed);
        lfList.splice(idx,1);
        delete lfSess[rKey];delete lfSess[removed.name];
        if(isViewingLocal&&(current===rKey||current===removed.name)){
          current=null;showPage('chat');$('chatBox').classList.add('hidden');$('chatEmpty').classList.remove('hidden');
        }
      }
    }
    if(st&&st.workspaces){
      Object.values(st.workspaces).forEach(w=>{
        if(!w||w.kind!=='cloud')return;
        const cf=(w.friends||[]).find(x=>x&&x.fp===fp);
        if(cf){
          peerLabel=cf.cloudNick||cf.name||peerLabel;
          cf.localInviteState=null;cf.localExchanged=false;
          delete cf.localNick;delete cf.localInviteFrom;delete cf.localInviteAt;
        }
      });
    }
    outbox.forEach(t=>{if(t&&t.fp===fp&&(!t.wsId||t.wsId==='local')){clearTimeout(outboxTimers[outboxTaskId(t)]);delete outboxTimers[outboxTaskId(t)];if(t.mid)clearDeliveryAckTimer(t.mid);}});
    outbox=outbox.filter(t=>!(t&&t.fp===fp&&(!t.wsId||t.wsId==='local')));
    syncDesktopWorkspacePeers();
    clearTimeout(saveTimer);saveNow();
    renderWorkspaceRail();renderSessions();renderChatStatusBanner();
    if(currentPage==='contacts'){renderContactsSidebar();renderContactsPage();}
    if(currentPage==='space')renderSpaceSidebar();
    toast('「'+peerLabel+'」已解除本地 P2P 关系（直连已关闭）');
    return;
  }
  if(obj.t==='friend-remove'){
    if(obj.fp&&obj.fp!==fp)return;
    const found=findCloudPeerContext(fp,sourceApi);
    if(!found||!found.friend)return;
    const f=found.friend;
    f.removedByPeer=true;
    f.friendState='removed';
    clearTimeout(saveTimer);saveNow();
    renderChatStatusBanner();renderSessions();
    if(currentPage==='contacts'){renderContactsSidebar();renderContactsPage();}
    toast('「'+(f.cloudNick||f.name)+'」已将你移出好友列表');
    return;
  }
  if(obj.t==='local-promote-req'){
    if(!obj.fp||obj.fp!==fp)return;
    const found=findCloudPeerContext(fp,obj.serverUrl||sourceApi);
    const f=found&&found.friend;
    if(!f)return;
    const alreadyLocal=isPeerPromotedLocally(fp);
    if(alreadyLocal||f.localInviteState==='pending_out'){
      const promoted=finalizeDesktopLocalPromotion(fp,{sendReplyExchange:false});
      const cw=found.ws;
      sendControlReliable(fp,{t:'local-promote-ack',fp:me.fp,localNick:me.localNick||me.nick||'',cloudNick:(cw&&cw.cloudNick)||'',serverUrl:(cw&&cw.serverUrl)||sourceApi},{wsId:cw&&cw.id,toCode:f.code,api:sourceApi});
      clearTimeout(saveTimer);saveNow();renderWorkspaceRail();renderBadge();renderChatStatusBanner();renderSessions();if(currentPage==='contacts')renderContactsPage();
      toast(`已自动同意「${(promoted&&promoted.name)||f.name}」升级为本地 P2P 好友`,'ok');
      return;
    }
    f.localInviteState='pending_in';
    f.localInviteFrom={nick:String(obj.cloudNick||f.cloudNick||f.name||'好友').slice(0,32),serverUrl:String(obj.serverUrl||f.serverUrl||sourceApi).slice(0,120),at:Date.now()};
    clearTimeout(saveTimer);saveNow();renderChatStatusBanner();renderSessions();if(currentPage==='contacts')renderContactsPage();
    toast(`「${f.cloudNick||f.name}」邀请你升级为本地 P2P 好友，可在聊天顶部栏或资料卡确认`,'ok');
    return;
  }
  if(obj.t==='local-promote-ack'){
    if(!obj.fp||obj.fp!==fp)return;
    const found=findCloudPeerContext(fp,obj.serverUrl||sourceApi);
    const f=found&&found.friend;
    if(!f)return;
    const alreadyLocal=isPeerPromotedLocally(fp);
    if(f.localInviteState!=='pending_out'&&!alreadyLocal)return;
    finalizeDesktopLocalPromotion(fp,{peerLocalNick:obj.localNick||null,sendReplyExchange:true});
    clearTimeout(saveTimer);saveNow();renderWorkspaceRail();renderBadge();renderChatStatusBanner();renderSessions();if(currentPage==='contacts')renderContactsPage();
    toast(`「${f.localNick||f.cloudNick||f.name}」已同意建立本地 P2P 关系`,'ok');
    return;
  }
  if(obj.t==='local-promote-reject'){
    if(!obj.fp||obj.fp!==fp)return;
    const found=findCloudPeerContext(fp,sourceApi);
    const f=found&&found.friend;
    if(!f)return;
    if(f.localInviteState==='pending_out'){
      f.localInviteState=null;
      clearTimeout(saveTimer);saveNow();renderChatStatusBanner();if(currentPage==='contacts')renderContactsPage();
      toast(`「${f.cloudNick||f.name}」暂未同意升级本地 P2P（保持云端加密中继）`);
    }
    return;
  }
  if(obj.t==='local-promote-cancel'){
    if(!obj.fp||obj.fp!==fp)return;
    const found=findCloudPeerContext(fp,sourceApi);
    const f=found&&found.friend;
    if(!f)return;
    if(f.localInviteState==='pending_in'){
      f.localInviteState=null;
      delete f.localInviteFrom;
      clearTimeout(saveTimer);saveNow();renderChatStatusBanner();if(currentPage==='contacts')renderContactsPage();
      toast(`「${f.cloudNick||f.name}」已撤回本地 P2P 好友邀请`);
    }
    return;
  }
  if(obj.t==='id-exchange'){
    if(!obj.fp||obj.fp!==fp)return;
    const isPromoted=isPeerPromotedLocally(fp);
    // 铁律 4：严格要求双向已升入本地账户，未升入本地的联系人严禁接收或回发 id-exchange
    if(!isPromoted)return;
    const st=ensureWsStore();
    const lf=st&&st.workspaces&&st.workspaces.local&&st.workspaces.local.friends&&st.workspaces.local.friends.find(x=>x&&x.fp===fp);
    const cleanLocalNick=obj.localNick?String(obj.localNick).slice(0,32):'';
    const cleanCloudNick=obj.cloudNick?String(obj.cloudNick).slice(0,32):'';
    const cleanServerUrl=obj.serverUrl?String(obj.serverUrl).slice(0,120):'';
    if(lf){
      if(cleanLocalNick){lf.localNick=cleanLocalNick;lf.name=cleanLocalNick;}
      if(cleanCloudNick)lf.cloudNick=cleanCloudNick;
      if(cleanServerUrl)lf.serverUrl=cleanServerUrl;
      lf.localExchanged=true;
    }
    if(st&&st.workspaces){
      Object.values(st.workspaces).forEach(w=>{
        if(!w||w.kind!=='cloud')return;
        const cf=(w.friends||[]).find(x=>x&&x.fp===fp);
        if(cf){
          if(cleanLocalNick)cf.localNick=cleanLocalNick;
          if(cleanCloudNick)cf.cloudNick=cleanCloudNick;
          if(cleanServerUrl)cf.serverUrl=cleanServerUrl;
          cf.localExchanged=true;
          cf.localInviteState='mutual';
        }
      });
    }
    if(st&&st.activeId==='local'&&window.NET&&NET.setPeerP2PAllowed){
      NET.setPeerP2PAllowed(fp,true);
      const p=NET.peers&&NET.peers[fp];
      const dcOpen=!!(p&&p.dc&&p.dc.readyState==='open');
      const freshInFlight=!!(p&&p.pc&&p.pc.connectionState!=='closed'&&p.pc.connectionState!=='failed'&&(Date.now()-(p.createdAt||0)<2500));
      if(!dcOpen&&!freshInFlight){
        if(p&&NET.teardownPeerPC)NET.teardownPeerPC(fp,false);
        NET.connectPeer(fp);
      }
    }
    persistState();renderBadge();renderSessions();if(currentPage==='contacts')renderContactsPage();
    if(obj.reply&&isPromoted)sendLocalIdExchange(fp,false);
    return;
  }
  // 升级版梁山群聊协议帧优先分发（支持非 1v1 好友群成员，绝不受 !name 门禁阻断！）
  if(obj.t==='g-sealed'||obj.t==='g-meta'||obj.t==='g-invite'||obj.t==='g-join'||obj.t==='g-members'||obj.t==='g-leave'||obj.t==='g-recall'||obj.t==='g-host-sync-head'||obj.t==='g-host-sync-req'||obj.t==='g-host-sync-patch'||obj.t==='gmsg'||(obj.t==='msg-recall'&&obj.gid)){
    if(typeof handleDesktopGroupProtocolFrame==='function'){
      await handleDesktopGroupProtocolFrame(fp,obj,ctx);
    }
    return;
  }
  if(!name){
    // 允许控制帧（如已读/撤回/编辑/表态/退群）在查看其他工作区时依然准确落盘到对应云端工作区
    if(ctx&&ctx.viaControl){
      const found=findCloudPeerContext(fp,sourceApi);
      if(found&&found.ws&&found.friend){
        const sid=friendId(found.friend);
        const s=found.ws.sessions&&found.ws.sessions[sid];
        if(obj.t==='read'&&s){
          let hit=false;
          (s.msgs||[]).forEach(m=>{if(m.who==='me'&&obj.mids&&obj.mids.includes(m.mid)){m.read=true;m.receipt='read';clearDeliveryAckTimer(m.mid);outbox=outbox.filter(t=>outboxTaskId(t)!=='msg:'+m.mid);hit=true;}});
          if(hit)persistState();
        }else if(obj.t==='msg-recall'&&s&&obj.id){
          const target=(s.msgs||[]).find(m=>m.mid===obj.id);
          if(target){target.recall=true;target.text='';target.img=null;target.audio=null;target.file=null;target.fileData=null;target.attachment=null;persistState();}
        }else if(obj.t==='msg-edit'&&s&&obj.id){
          const target=(s.msgs||[]).find(m=>m.mid===obj.id);
          if(target&&!target.recall){target.text=String(obj.text||'').slice(0,4000);target.edited=true;persistState();}
        }else if(obj.t==='msg-react'&&s&&obj.id&&SAFE_REACTIONS.has(obj.emoji)){
          const target=(s.msgs||[]).find(m=>m.mid===obj.id);
          if(target){
            target.reactions=target.reactions||{};
            const arr=target.reactions[obj.emoji]||(target.reactions[obj.emoji]=[]);
            const idx=arr.indexOf(String(fp));if(idx>=0)arr.splice(idx,1);else arr.push(String(fp));
            persistState();
          }
        }
      }
    }
    return;
  }
  if(obj.t==='msg'){
    const fRec=friends.find(x=>x&&x.fp===fp);
    if(fRec&&(fRec.friendState==='pending_ack'||fRec.removedByPeer||fRec.friendState==='removed')){
      fRec.friendState='confirmed';fRec.removedByPeer=false;delete fRec.addVc;
      outbox=outbox.filter(t=>!(t&&t.kind==='friend-notify'&&t.fp===fp));
      renderChatStatusBanner();
    }
    const attachment=obj.attachment||null;
    if(attachment&&attachment.fileId&&NET.noteAttachmentMeta)NET.noteAttachmentMeta(fp,attachment);
    const existing=sessionFor(name)?.msgs?.find(item=>item.mid&&item.mid===obj.id);
    if(existing||(obj.id&&desktopSeenMids.has(fp,obj.id))){
      NET.sendTo(fp,{t:'delivered',mids:[obj.id]}).catch(()=>{});
      if(current===name)sendReadReceiptReliable(fp,[obj.id]);
      return;
    }
    if(obj.id)desktopSeenMids.note(fp,obj.id);
    const file=obj.file||(attachment&&(attachment.kind==='file'||attachment.kind==='video')?{name:attachment.name||'未命名文件',size:attachment.size?fmtSize(attachment.size):'未知大小'}:null);
    const receivedAttachment=attachment?Object.assign({},attachment,{transferState:attachment.transferState||'receiving'}):null;
    const burnSec=typeof normalizeBurnSec==='function'?normalizeBurnSec(obj.burnSec):0;
    const burnAt=(burnSec>0&&current===name)?(Date.now()+burnSec*1000):null;
    const m=pushMsg(name,'them',obj.text||(obj.burnClip?'[阅后即焚媒体]':obj.driveShare?'[加密云盘文件]':obj.kind==='sticker'?'[表情包]':obj.kind==='audio'?'[语音]':attachment&&attachment.kind==='video'?'[视频]':attachment&&attachment.kind==='img'?'[图片]':''),null,{mid:obj.id,ts:obj.ts||Date.now(),img:obj.img||null,audio:obj.audio||null,stickerId:obj.stickerId||null,sticker:!!obj.sticker,replyTo:obj.replyTo||null,file,fileData:obj.fileData||null,attachment:receivedAttachment,burnClip:obj.burnClip||null,driveShare:obj.driveShare||null,_via:obj._via,...(burnSec>0?{burnSec,...(burnAt?{burnAt}:{})}:{})});
    if(burnAt&&typeof ensureBurnTicker==='function')ensureBurnTicker();
    if(obj.driveShare&&obj.driveShare.fileId&&obj.driveShare.keyB64&&typeof rememberCloudDriveKey==='function'){
      rememberCloudDriveKey(obj.driveShare.fileId,{keyB64:obj.driveShare.keyB64,ivB64:obj.driveShare.ivB64||'',name:obj.driveShare.name||'',mime:obj.driveShare.mime||''});
    }
    const inline=obj.img||obj.fileData||obj.audio;
    if(m&&inline){
      const isAudio=!!obj.audio&&!obj.img&&!obj.fileData;
      const inferredKind=(attachment&&attachment.kind)||(isAudio?'audio':((obj.kind==='img'||obj.sticker)?'img':'file'));
      const rawMime=(attachment&&attachment.mime)||(isAudio?'audio/webm':(inferredKind==='img'?'image/png':'application/octet-stream'));
      const cleanMime=String(rawMime).split(';')[0].trim()||'application/octet-stream';
      try{
        m.attachment=await cacheAttachmentLocally(inline,Object.assign({},attachment||{},{fileId:attachment&&attachment.fileId||newAttachmentId(),kind:inferredKind,name:(file&&file.name)||(attachment&&attachment.name)||(isAudio?'语音消息.webm':(obj.sticker?'自定义表情.png':'图片')),mime:cleanMime,size:attachment&&attachment.size||0}));
        persistState();
      }catch(err){toast('附件缓存失败：'+err.message,'err')}
    }
    if(m&&attachment&&pendingAttachmentData[fp+'|'+attachment.fileId]){const data=pendingAttachmentData[fp+'|'+attachment.fileId];delete pendingAttachmentData[fp+'|'+attachment.fileId];await netOnAttachment(fp,data)}
    NET.sendTo(fp,{t:'delivered',mids:[obj.id]}).catch(()=>{});
    if(current===name){
      sendReadReceiptReliable(fp,[obj.id]);
      if(typeof emitDesktopSelfReadSync==='function')emitDesktopSelfReadSync(activeWorkspace(),fRec||friend(name),sessionFor(name),[obj.id]);
    }
  }else if(obj.t==='read'){
    const s=sessionFor(name);if(!s)return;
    let hit=false;
    if(window.CFWOutbox&&typeof window.CFWOutbox.applyIncomingReceipt==='function'){
      const res=window.CFWOutbox.applyIncomingReceipt(s.msgs,'read',obj.mids);
      hit=res.changed;
      res.matchedMids.forEach(mid=>{
        const msg=s.msgs.find(m=>m&&m.mid===mid);
        if(msg&&msg.burnSec>0&&!msg.burnAt&&!msg.burned){msg.burnAt=Date.now()+msg.burnSec*1000;if(typeof ensureBurnTicker==='function')ensureBurnTicker();}
        clearDeliveryAckTimer(mid);
        outbox=outbox.filter(t=>outboxTaskId(t)!=='msg:'+mid);
      });
    }else{
      s.msgs.forEach(m=>{
        if(m.who==='me'&&obj.mids&&obj.mids.includes(m.mid)){
          m.read=true;m.receipt='read';hit=true;
          if(m.burnSec>0&&!m.burnAt&&!m.burned){m.burnAt=Date.now()+m.burnSec*1000;if(typeof ensureBurnTicker==='function')ensureBurnTicker();}
          clearDeliveryAckTimer(m.mid);
          outbox=outbox.filter(t=>outboxTaskId(t)!=='msg:'+m.mid);
        }
      });
    }
    if(hit){persistState();if(current===name)renderMessages();}
  }else if(obj.t==='delivered'){
    const s=sessionFor(name);if(!s)return;
    let hit=false;
    if(window.CFWOutbox&&typeof window.CFWOutbox.applyIncomingReceipt==='function'){
      const res=window.CFWOutbox.applyIncomingReceipt(s.msgs,'delivered',obj.mids);
      hit=res.changed;
      res.matchedMids.forEach(mid=>{
        const msg=s.msgs.find(m=>m&&m.mid===mid);
        clearDeliveryAckTimer(mid);
        outbox=outbox.filter(t=>outboxTaskId(t)!=='msg:'+mid);
        if(msg&&msg.burnSec>0&&!msg.burnAt&&!msg.burned){msg.burnAt=Date.now()+msg.burnSec*1000;if(typeof ensureBurnTicker==='function')ensureBurnTicker();hit=true;}
      });
    }else{
      s.msgs.forEach(m=>{
        if(m.who==='me'&&obj.mids&&obj.mids.includes(m.mid)){
          clearDeliveryAckTimer(m.mid);
          outbox=outbox.filter(t=>outboxTaskId(t)!=='msg:'+m.mid);
          if(m.burnSec>0&&!m.burnAt&&!m.burned){m.burnAt=Date.now()+m.burnSec*1000;if(typeof ensureBurnTicker==='function')ensureBurnTicker();hit=true;}
          if(m.receipt==='blocked'||m.receipt==='sent'||m.receipt==='sending'||m.receipt==='failed'){m.receipt='delivered';hit=true;}
        }
      });
    }
    if(hit){persistState();if(current===name)renderMessages();else renderChatStatusBanner();}
  }else if(obj.t==='msg-recall'){
    const targetSid=obj.gid?sessionKey(obj.gid):name;
    const s=sessionFor(targetSid);if(!s||!obj.id)return;
    const target=s.msgs.find(m=>m.mid===obj.id);
    const CI=window.CFWChatInteractions;
    if(target){
      if(CI&&typeof CI.applyIncomingRecall==='function'){
        const res=CI.applyIncomingRecall(target,{now:Date.now(),actorFp:String(fp||''),isGroup:!!obj.gid});
        if(!res.ok)return;
      }else{
        if(!obj.gid&&target.who!=='them')return;
        target.recall=true;target.text='';target.img=null;target.audio=null;target.file=null;target.fileData=null;target.attachment=null;
      }
      persistState();if(current===targetSid)renderMessages();renderSessions();
    }
  }else if(obj.t==='msg-edit'){
    const s=sessionFor(name);if(!s||!obj.id)return;
    const target=s.msgs.find(m=>m.mid===obj.id);
    const CI=window.CFWChatInteractions;
    if(target){
      if(CI&&typeof CI.applyIncomingEdit==='function'){
        const res=CI.applyIncomingEdit(target,obj,{now:Date.now(),actorFp:String(fp||''),isGroup:false});
        if(!res.ok)return;
      }else{
        if(target.who!=='them'||target.recall)return;
        target.text=String(obj.text||'').slice(0,4000);target.edited=true;
      }
      persistState();if(current===name)renderMessages();renderSessions();
    }
  }else if(obj.t==='msg-react'){
    const s=sessionFor(name);if(!s||!obj.id||!SAFE_REACTIONS.has(obj.emoji))return;
    const target=s.msgs.find(m=>m.mid===obj.id);
    const CI=window.CFWChatInteractions;
    if(target){
      if(CI&&typeof CI.applyReaction==='function'){
        const res=CI.applyReaction(target,{emoji:obj.emoji,actorFp:String(fp),action:obj.action});
        if(!res.ok)return;
      }else{
        target.reactions=target.reactions||{};
        const arr=target.reactions[obj.emoji]||(target.reactions[obj.emoji]=[]);
        const actor=String(fp);
        const idx=arr.indexOf(actor);
        if(idx>=0)arr.splice(idx,1);else arr.push(actor);
      }
      persistState();if(current===name)renderMessages();
    }
  }else if(obj.t==='typing'){
    __deskPeerTypingState[name]=true;
    clearTimeout(__deskPeerTypingTimers[name]);
    __deskPeerTypingTimers[name]=setTimeout(()=>{
      delete __deskPeerTypingState[name];
      if(current===name)renderChatHeaderSub();
    },3500);
    if(current===name)renderChatHeaderSub();
  }
  else if(obj.t==='recall'){ // B16：对方撤回
    const s=sessionFor(name);if(!s)return;
    let hit=false;
    s.msgs.forEach(m=>{if(m.who==='them'&&obj.mids&&obj.mids.includes(m.mid)){m.recall=true;hit=true;}});
    if(hit){persistState();if(current===name)renderMessages();}
  }
  else if(obj.t==='attachment-pull'){ // 对方点击缩略图，按需推送完整媒体；本机缺失时立即回复 attachment-pull-miss
    const key=fpToSession(fp),s=key&&sessionFor(key);
    const fid=String(obj.fileId||'');
    const m=s&&s.msgs&&s.msgs.find(item=>item.attachment&&String(item.attachment.fileId)===fid);
    let available=!!(m&&m.attachment&&!m.recall&&(m.img||m.fileData));
    if(!available&&m&&m.attachment&&!m.recall&&window.cfw&&window.cfw.attachments&&window.cfw.attachments.readDataUrl){
      try{
        const cached=await window.cfw.attachments.readDataUrl(fid);
        available=!!(cached&&cached.ok&&cached.dataUrl);
      }catch(e){available=false;}
    }
    if(!m||!m.attachment||m.recall||!available){
      NET.sendTo(fp,{t:'attachment-pull-miss',fileId:fid}).catch(()=>{});
      return;
    }
    const a=m.attachment;
    const payload=a.kind==='video'?{t:'msg',kind:'video',id:m.mid,file:{name:a.name||'视频',size:fmtSize(a.size||0)},attachment:a,text:'',ts:Date.now()}:{t:'msg',kind:'img',id:m.mid,attachment:a,text:'',ts:Date.now()};
    queueAttachment(key,fp,m,payload);
    flushOutbox(fp,true).catch(()=>{});
  }
  else if(obj.t==='attachment-pull-miss'){ // 对端已无此附件缓存
    const key=fpToSession(fp),s=key&&sessionFor(key);
    const fid=String(obj.fileId||'');
    clearTimeout(pullTimers[fid]);delete pullTimers[fid];
    clearTimeout(pullRetryTimers[fid]);delete pullRetryTimers[fid];
    const m=s&&s.msgs&&s.msgs.find(item=>item.attachment&&String(item.attachment.fileId)===fid);
    if(m&&m.attachment&&(String(m.attachment.transferState)==='pulling'||String(m.attachment.transferState)==='waiting')){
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
  if(st==='direct'){
    f.online=true;f.mode='direct';f.lastSeen='现在在线';
    maybeAutoReexchangeLocalNick(fp);
    toast('与「'+f.name+'」已建立 P2P 直连','ok');
  }
  else if(st==='relay'){
    f.online=true;f.mode='relay';f.lastSeen='现在在线';
    maybeAutoRenotifyPendingFriend(f);
    maybeAutoReexchangeLocalNick(fp);
  }
  else if(st==='offline'){f.online=false;f.lastSeen='刚才';}
  else if(st==='connecting'){f.lastSeen='连接中…';}
  if(st==='direct'||st==='relay'){
    flushOutbox(fp,false,{force:true}).catch(()=>{});
    retryWaitingPullsFor(fp);
    if(typeof onDesktopGroupHostOnline==='function')onDesktopGroupHostOnline(fp);
  }
  if(current===friendId(f)){renderBadge();if(f.online)openSessionState();}
  else{const curF=friend(current);if(curF&&curF.group)renderBadge();}
  renderSessions();
}
function netOnFriendAdd(fp,from,meta){
  if(!from)return;
  const senderFp=fp||from.fp;
  if(!senderFp)return;
  if(isPeerBlocked(senderFp)){ // 黑名单：静默确认后丢弃，不弹窗、不入列表
    if(window.NET&&NET.ackSignal&&meta&&meta.sigId)NET.ackSignal(meta.sigId,meta.ws);
    return;
  }
  const st=ensureWsStore();
  const curWs=activeWorkspace();
  const sourceApi=normalizeApi((meta&&meta.api)||(window.NET&&NET.api)||API);
  // 铁律 1+4：严格按来源服务器 URL 路由到对应云端工作区，绝不落入 local 或错误的云端工作区！
  let targetWs=null;
  if(st&&st.workspaces){
    targetWs=Object.values(st.workspaces).find(w=>w&&w.kind==='cloud'&&normalizeApi(w.serverUrl)===sourceApi)||null;
  }
  if(!targetWs&&curWs&&curWs.kind==='cloud'&&normalizeApi(curWs.serverUrl)===sourceApi){
    targetWs=curWs;
  }
  if(!targetWs||targetWs.kind!=='cloud')return;
  const isCurrent=!!(curWs&&curWs.id===targetWs.id);
  const targetFriends=isCurrent?friends:(targetWs.friends||(targetWs.friends=[]));
  const targetSessions=isCurrent?sessions:(targetWs.sessions||(targetWs.sessions={}));
  const existing=targetFriends.find(x=>x&&x.fp===senderFp);
  if(existing){
    // TOFU 公钥钉扎防魔改服 MITM：已有好友若收到不同公钥，绝不静默覆盖，阻断并提示核对安全指纹
    const pinnedKey=existing.pinnedPub||(existing.pub&&existing.pub.x25519)||'';
    const incomingKey=(from.pub&&from.pub.x25519)||'';
    if(pinnedKey&&incomingKey&&pinnedKey!==incomingKey){
      existing.pubAlert={oldKey:pinnedKey,newKey:incomingKey,newPub:from.pub,newCode:from.code,detectedAt:Date.now()};
      clearTimeout(saveTimer);saveNow();
      if(window.NET&&NET.ackSignal&&meta&&meta.sigId)NET.ackSignal(meta.sigId,meta.ws);
      renderChatStatusBanner();renderSessions();if(currentPage==='contacts')renderContactsPage();
      toast('⚠️ 安全警告：「'+(existing.cloudNick||existing.name)+'」的加密公钥发生异常变更，已阻止自动更新','err');
      return;
    }
    if(incomingKey&&!existing.pinnedPub)existing.pinnedPub=incomingKey;
    existing.code=from.code||existing.code;
    existing.pub=from.pub||existing.pub;
    if(from.nick){existing.cloudNick=from.nick;if(!existing.localNick)existing.name=from.nick;}
    existing.online=true;existing.mode='relay';existing.serverUrl=sourceApi;
    existing.friendState='confirmed';existing.removedByPeer=false;delete existing.addVc;
    const lf=st&&st.workspaces&&st.workspaces.local&&st.workspaces.local.friends&&st.workspaces.local.friends.find(x=>x&&x.fp===senderFp);
    if(lf){lf.code=existing.code;lf.pub=existing.pub;if(incomingKey&&!lf.pinnedPub)lf.pinnedPub=incomingKey;}
    if(window.NET&&NET.registerCloudPeerPub)NET.registerCloudPeerPub(senderFp,{code:existing.code,pub:existing.pub,name:existing.cloudNick||existing.name});
    if(isCurrent&&window.NET){
      NET.registerPeer(senderFp,{code:existing.code,pub:existing.pub,name:existing.name,allowP2P:false});
      syncDesktopWorkspacePeers();
      renderSessions();renderContactsSidebar();
      flushOutbox(senderFp,false).catch(()=>{});
    }
    clearTimeout(saveTimer);saveNow();
    if(window.NET&&NET.ackSignal&&meta&&meta.sigId)NET.ackSignal(meta.sigId,meta.ws);
    sendControlReliable(senderFp,{t:'friend-ack',fp:me.fp,code:targetWs.code||me.code,nick:targetWs.cloudNick||''},{wsId:targetWs.id,toCode:existing.code,pub:existing.pub,api:sourceApi});
    toast('已更新「'+(existing.cloudNick||existing.name)+'」的最新路由地址','ok');
    return;
  }
  const name=from.nick||('好友-'+senderFp.slice(0,5));
  // 铁律 4：云端新增好友仅走加密中继（allowP2P:false），不自动泄漏 localNick
  const fNew={name:name,localNick:null,cloudNick:name,serverUrl:sourceApi,localExchanged:false,fp:senderFp,code:from.code,pub:from.pub,pinnedPub:(from.pub&&from.pub.x25519)||'',ip:null,lastSeen:'现在在线',online:true,mode:'relay',avatar:'whale',space:{avatar:'whale',sign:'（对方未设置）',since:'—',posts:[]},real:true,friendState:'confirmed',removedByPeer:false};
  fNew.sid=friendId(fNew);targetFriends.push(fNew);
  targetSessions[fNew.sid]=targetSessions[fNew.sid]||{unread:0,lastT:Date.now(),msgs:[]};
  if(window.NET&&NET.registerCloudPeerPub)NET.registerCloudPeerPub(senderFp,{code:from.code,pub:from.pub,name});
  if(isCurrent&&window.NET){
    NET.registerPeer(senderFp,{code:from.code,pub:from.pub,name:name,allowP2P:false});
    syncDesktopWorkspacePeers();
    renderSessions();renderContactsSidebar();
  }
  clearTimeout(saveTimer);saveNow();
  if(window.NET&&NET.ackSignal&&meta&&meta.sigId)NET.ackSignal(meta.sigId,meta.ws);
  sendControlReliable(senderFp,{t:'friend-ack',fp:me.fp,code:targetWs.code||me.code,nick:targetWs.cloudNick||''},{wsId:targetWs.id,toCode:from.code,pub:from.pub,api:sourceApi});
  renderWorkspaceRail();
  toast('「'+name+'」通过验证码添加了你（云端仅中继）','ok');
}
function netOnSpace(fp,space){ // B13：好友空间同步（校验 avatarImg 与 scope 隔离，即时重绘，fetchRemote:false 杜绝 space-req 乒乓）
  markPeerSeenOnline(fp);
  if(!space||typeof space!=='object')return;
  const ws=activeWorkspace();
  const activeKind=(ws&&ws.kind)||'local';
  const incomingScope=(space.scope==='local'||space.scope==='cloud')?space.scope:null;
  let f=friends.find(x=>x&&x.fp===fp);
  let targetIsCurrent=true;
  if(incomingScope&&incomingScope!==activeKind){
    const st=ensureWsStore();
    if(incomingScope==='local'){
      f=st&&st.workspaces&&st.workspaces.local&&(st.workspaces.local.friends||[]).find(x=>x&&x.fp===fp);
      targetIsCurrent=false;
    }else if(st&&st.workspaces){
      const cw=Object.values(st.workspaces).find(w=>w&&w.kind==='cloud'&&normalizeApi(w.serverUrl)===normalizeApi(API)&&(w.friends||[]).some(x=>x&&x.fp===fp))
        ||Object.values(st.workspaces).find(w=>w&&w.kind==='cloud'&&(w.friends||[]).some(x=>x&&x.fp===fp));
      f=cw&&(cw.friends||[]).find(x=>x&&x.fp===fp);
      targetIsCurrent=!!(cw&&ws&&cw.id===ws.id);
    }
  }
  if(!f)return;
  const safeAvatarImg=space.avatarImg===null?null:(space.avatarImg!==undefined?validAvatarImg(space.avatarImg):(f.space&&validAvatarImg(f.space.avatarImg))||null);
  const safeAvatar=(typeof space.avatar==='string'&&AV_IDS.includes(space.avatar))?space.avatar:((f.space&&f.space.avatar)||'whale');
  const safePosts=Array.isArray(space.posts)
    ?space.posts.slice(0,20).map(p=>(typeof p==='string'?{text:p.slice(0,2000),t:'',thumb:null}:{text:String((p&&p.text)||'').slice(0,2000),t:String((p&&p.t)||'').slice(0,40),thumb:(p&&safeMediaUrl(p.thumb))||null}))
    :((f.space&&f.space.posts)||[]);
  f.space=Object.assign({},f.space||{},{
    avatar:safeAvatar,
    avatarImg:safeAvatarImg,
    sign:typeof space.sign==='string'?space.sign.slice(0,120):((f.space&&f.space.sign)||''),
    since:typeof space.since==='string'?space.since.slice(0,40):((f.space&&f.space.since)||'—'),
    posts:safePosts
  });
  f.avatar=safeAvatar;
  persistState(); // 空间同步必须落盘，否则重启后回退为占位符
  if(targetIsCurrent){
    renderSessions();
    renderSpaceSidebar();
    if(currentPage==='space')renderSpacePage({fetchRemote:false});
    if(currentPage==='contacts'){renderContactsSidebar();renderContactsPage();}
    if(current===friendId(f)){setAvatar($('peerHeadAv'),f,f.name);renderChatHeaderSub();}
    toast('「'+f.name+'」的空间已更新');
  }
}
function netOnSpaceReq(fp){
  const ws=activeWorkspace();
  // 铁律 1：绝不向云端未放行的陌生人返回本地空间
  if(ws&&ws.kind==='local'){
    const allowed=ws.friends&&ws.friends.some(x=>x&&x.fp===fp);
    if(!allowed)return;
  }
  NET.sendTo(fp,{t:'space',space:publicSpace()}).catch(()=>{});
}
function publicSpace(){ // 仅返回当前工作区空间快照，带 scope 与校验后的 avatarImg（<=250KB），严禁跨工作区泄漏
  const ws=activeWorkspace();
  const sp=(ws&&ws.space)||me.space||{avatar:'whale',sign:'',avatarImg:null,posts:[]};
  return {
    scope:(ws&&ws.kind)||'local',
    avatar:sp.avatar||'whale',
    avatarImg:validAvatarImg(sp.avatarImg)||null,
    sign:sp.sign||'',
    since:'—',
    posts:(sp.posts||[]).slice(0,20).map(p=>({text:p.text,t:p.t,thumb:p.thumb||null}))
  };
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
  else{window.__desktopChatSearch='';window.__desktopChatSearchFilter='all';const inp=$('chatSearchInput');if(inp)inp.value='';const sel=$('chatSearchFilter');if(sel)sel.value='all';if(current)renderMessages();}
}
function setDesktopChatSearchFilter(f){
  window.__desktopChatSearchFilter=window.CFWChatSearchForward?CFWChatSearchForward.normalizeFilter(f):'all';
  if(current)renderMessages();
}
function filterDesktopChat(q){
  window.__desktopChatSearch=String(q||'');
  if(current)renderMessages();
}

function setDesktopReply(i){
  const s=sessions[current]; const m=s&&s.msgs&&s.msgs[i];
  if(!m||m.recall)return;
  const f=friend(current),ws=activeWorkspace();
  // 铁律 1：云端聊天回复绝不引用 localNick
  const myNick=currentDisplayNick();
  const peerNick=(ws&&ws.kind==='cloud')?(m.from||(f&&(f.cloudNick||f.name))||'对方'):(m.from||(f&&(f.localNick||f.name))||'对方');
  const nick=m.who==='me'?myNick:peerNick;
  const preview=m.text||(m.img?'[图片]':m.audio?'[语音]':m.file?('[文件] '+m.file.name):'消息');
  window.__desktopReplyTo={id:m.mid||null,nick,preview:String(preview).slice(0,80)};
  if(current&&sessions[current]){
    const MS=window.CFWMultiSync;
    if(MS&&typeof MS.applySessionDraft==='function'){
      MS.applySessionDraft(sessions[current],$('msgInput')?.value||'',window.__desktopReplyTo,Date.now());
    }else{
      sessions[current].replyDraft={...window.__desktopReplyTo};
    }
    scheduleDesktopDraftPersist();
  }
  const strip=$('replyStrip'), txt=$('replyStripText');
  if(strip&&txt){txt.textContent='回复 '+nick+'：'+window.__desktopReplyTo.preview; strip.classList.remove('hidden');}
  $('msgInput')&&$('msgInput').focus();
}
function clearDesktopReply(){
  window.__desktopReplyTo=null;
  if(current&&sessions[current]){
    const MS=window.CFWMultiSync;
    if(MS&&typeof MS.applySessionDraft==='function'){
      MS.applySessionDraft(sessions[current],$('msgInput')?.value||'',null,Date.now());
    }else{
      delete sessions[current].replyDraft;
    }
    scheduleDesktopDraftPersist();
  }
  const strip=$('replyStrip'); if(strip)strip.classList.add('hidden');
}

function reactDesktopMsg(i,emoji){
  if(!SAFE_REACTIONS.has(emoji))return;
  const s=sessions[current]; const m=s&&s.msgs&&s.msgs[i];
  if(!m||m.recall||m.burned)return;
  const CI=window.CFWChatInteractions;
  const actor=String((me&&me.fp)||'me');
  let action='add';
  if(CI&&typeof CI.computeNextReactionAction==='function'&&typeof CI.applyReaction==='function'){
    action=CI.computeNextReactionAction(m,emoji,actor);
    const res=CI.applyReaction(m,{emoji,actorFp:actor,action});
    if(!res.ok)return;
  }else{
    m.reactions=m.reactions||{};
    const arr=m.reactions[emoji]||(m.reactions[emoji]=[]);
    const idx=arr.indexOf(actor);
    if(idx>=0){arr.splice(idx,1);action='remove';}else{arr.push(actor);action='add';}
  }
  const f=friend(current);
  if(f&&f.real&&window.NET&&m.mid){
    const reactKey='ctl:'+f.fp+':msg-react:'+m.mid+':'+emoji;
    const pendingIdx=outbox.findIndex(t=>t&&outboxTaskId(t)===reactKey);
    if(pendingIdx>=0){
      clearTimeout(outboxTimers[reactKey]);delete outboxTimers[reactKey];
      outbox.splice(pendingIdx,1);
    }else{
      sendControlReliable(f.fp,{t:'msg-react',id:m.mid,emoji,action},{dedupKey:reactKey});
    }
  }
  persistState(); renderMessages();
}

async function editDesktopMsg(i){
  const targetSession=current;
  const s=sessions[targetSession]; const m=s&&s.msgs&&s.msgs[i];
  if(!m||m.who!=='me'||m.recall)return;
  const CI=window.CFWChatInteractions;
  if(CI&&typeof CI.canEditMessage==='function'){
    const chk=CI.canEditMessage(m,{now:Date.now()});
    if(!chk.ok){
      if(chk.reason==='expired')toast(tDesk('chat.editExpired','超过 15 分钟无法编辑'));
      return;
    }
  }
  const next=await openInAppPrompt('编辑消息内容',m.text||'');
  if(next===null)return;
  const trimmed=String(next).trim();
  if(!trimmed||trimmed===m.text)return;
  const now=Date.now();
  if(CI&&typeof CI.applyLocalEdit==='function'){
    const res=CI.applyLocalEdit(m,trimmed,{now});
    if(!res.ok){
      if(res.reason==='expired')toast(tDesk('chat.editExpired','超过 15 分钟无法编辑'));
      return;
    }
  }else{
    m.text=trimmed; m.edited=true; m.editedAt=now;
  }
  const f=friend(targetSession);
  if(f&&f.real&&window.NET&&m.mid){
    const queuedTask=outbox.find(t=>t&&t.kind==='message'&&t.mid===m.mid&&!t._awaitingAck&&t.payload);
    if(queuedTask){
      queuedTask.payload.text=m.text;
    }else{
      sendControlReliable(f.fp,{t:'msg-edit',id:m.mid,text:m.text,editedAt:m.editedAt||now},{dedupKey:'ctl:'+f.fp+':msg-edit:'+m.mid});
    }
  }
  persistState(); if(current===targetSession)renderMessages(); renderSessions();
  toast('消息已编辑');
}

let desktopVoiceRec=null;
let desktopVoiceChunks=[];
let desktopVoiceCancelled=false;
let desktopVoiceTimer=null;
let desktopVoiceStartedAt=0;
let desktopVoiceSamples=[];
let desktopVoicePlaybackRate=1;
let desktopVoiceActiveAudio=null;
let desktopVoiceActiveBtn=null;
const DESKTOP_VOICE_MAX_SEC=120;
function toggleDesktopVoicePlay(btn,idx){
  const box=btn&&btn.closest?btn.closest('.voice-box'):null;
  const audio=box?box.querySelector('audio'):null;
  if(!audio)return;
  if(desktopVoiceActiveAudio&&desktopVoiceActiveAudio!==audio){
    try{desktopVoiceActiveAudio.pause();desktopVoiceActiveAudio.currentTime=0;}catch{}
    if(desktopVoiceActiveBtn)desktopVoiceActiveBtn.textContent='▶';
  }
  if(!audio.paused){
    audio.pause();
    btn.textContent='▶';
    desktopVoiceActiveAudio=null;
    desktopVoiceActiveBtn=null;
    return;
  }
  audio.playbackRate=desktopVoicePlaybackRate||1;
  desktopVoiceActiveAudio=audio;
  desktopVoiceActiveBtn=btn;
  btn.textContent='⏸';
  audio.onended=()=>{btn.textContent='▶';if(desktopVoiceActiveAudio===audio){desktopVoiceActiveAudio=null;desktopVoiceActiveBtn=null;}};
  audio.play().catch(()=>{btn.textContent='▶';});
}
function cycleDesktopVoiceRate(btn){
  const VM=window.CFWVoiceMessage;
  desktopVoicePlaybackRate=VM?VM.nextPlaybackRate(desktopVoicePlaybackRate):(desktopVoicePlaybackRate===1?1.5:desktopVoicePlaybackRate===1.5?2:1);
  const label=VM?VM.formatPlaybackRate(desktopVoicePlaybackRate):(desktopVoicePlaybackRate+'x');
  if(desktopVoiceActiveAudio)desktopVoiceActiveAudio.playbackRate=desktopVoicePlaybackRate;
  document.querySelectorAll('.voice-rate-btn').forEach(b=>{b.textContent=label;});
  if(btn)btn.textContent=label;
}
function fmtDesktopVoiceTime(sec){
  const s=Math.max(0,Math.floor(sec));
  return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');
}
function setDesktopVoiceUI(recording){
  const btn=$('btnVoiceRec'),bar=$('voiceRecBar'),timer=$('voiceRecTimer'),pill=bar?bar.closest('.composer-pill'):null;
  if(pill)pill.classList.toggle('is-recording',!!recording);
  if(bar)bar.classList.toggle('hidden',!recording);
  if(btn){
    btn.classList.toggle('recording',!!recording);
    btn.innerHTML=recording?'<svg class="ic"><use href="#i-stop"/></svg>':'<svg class="ic"><use href="#i-mic"/></svg>';
  }
  if(!recording){
    clearInterval(desktopVoiceTimer);
    desktopVoiceTimer=null;
    if(timer)timer.textContent='00:00';
  }
}
function cancelDesktopVoiceRecord(){
  if(!desktopVoiceRec){setDesktopVoiceUI(false);return;}
  desktopVoiceCancelled=true;
  try{if(desktopVoiceRec.state==='recording')desktopVoiceRec.stop();}catch(e){}
  setDesktopVoiceUI(false);
  toast('已取消语音录制');
}
async function toggleDesktopVoiceRecord(){
  if(!current){toast('请先打开一个聊天会话','err');return;}
  const targetSession=current;
  if(desktopVoiceRec&&desktopVoiceRec.state==='recording'){
    desktopVoiceCancelled=false;
    desktopVoiceRec.stop();
    setDesktopVoiceUI(false);
    return;
  }
  if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia||typeof MediaRecorder==='undefined'){
    toast('当前环境不支持录音','err');return;
  }
  try{
    const stream=await navigator.mediaDevices.getUserMedia({audio:true});
    const mime=MediaRecorder.isTypeSupported('audio/webm;codecs=opus')?'audio/webm;codecs=opus':(MediaRecorder.isTypeSupported('audio/webm')?'audio/webm':'');
    desktopVoiceChunks=[];
    desktopVoiceCancelled=false;
    const recOpts=mime?{mimeType:mime,audioBitsPerSecond:24000}:{audioBitsPerSecond:24000};
    const rec=new MediaRecorder(stream,recOpts);
    desktopVoiceRec=rec;
    rec.ondataavailable=e=>{if(e.data&&e.data.size>0)desktopVoiceChunks.push(e.data);};
    rec.onerror=()=>{
      try{stream.getTracks().forEach(t=>t.stop());}catch(e){}
      desktopVoiceRec=null;
      desktopVoiceChunks=[];
      desktopVoiceCancelled=false;
      setDesktopVoiceUI(false);
      toast('录音异常中断，请重试','err');
    };
    rec.onstop=()=>{
      stream.getTracks().forEach(t=>t.stop());
      const wasCancelled=desktopVoiceCancelled;
      desktopVoiceRec=null;
      desktopVoiceCancelled=false;
      setDesktopVoiceUI(false);
      if(wasCancelled){desktopVoiceChunks=[];return;}
      const cleanMime=String(mime||rec.mimeType||'audio/webm').split(';')[0].trim()||'audio/webm';
      const blob=new Blob(desktopVoiceChunks,{type:cleanMime});
      if(blob.size<200){toast('录音时间太短');return;}
      const rd=new FileReader();
      rd.onload=async ()=>{
        const rawUrl=String(rd.result||'');
        const audioUrl=rawUrl.replace(/^data:([^;,]+);[^,]*;base64,/i,'data:$1;base64,');
        const f=friend(targetSession);
        let attMeta=null;
        try{
          attMeta=await cacheAttachmentLocally(audioUrl,{fileId:newAttachmentId(),kind:'audio',name:'voice-'+Date.now()+'.webm',mime:cleanMime,size:blob.size});
        }catch(e){}
        const durSec=Math.max(1,Math.round((Date.now()-(desktopVoiceStartedAt||Date.now()))/1000));
        const voiceMeta=window.CFWVoiceMessage?window.CFWVoiceMessage.buildVoiceMeta({durationSec:durSec,waveform:desktopVoiceSamples,mime:cleanMime}):{durationSec:durSec,waveform:[],mime:cleanMime};
        desktopVoiceSamples=[];
        const m=pushMsg(targetSession,'me','[语音]',null,{audio:audioUrl,voiceMeta,...(attMeta?{attachment:attMeta}:{})});
        if(f&&f.real&&window.NET){
          outboxMessage(friendId(f),f.fp,m,{t:'msg',kind:'audio',id:m.mid,text:'[语音]',audio:audioUrl,voiceMeta,...(attMeta?{attachment:attMeta}:{}),ts:Date.now()});
          flushOutbox(f.fp,true,{force:true}).catch(()=>{});
        }
        persistState();
      };
      rd.readAsDataURL(blob);
    };
    rec.start();
    desktopVoiceStartedAt=Date.now();
    setDesktopVoiceUI(true);
    clearInterval(desktopVoiceTimer);
    desktopVoiceTimer=setInterval(()=>{
      const elapsed=Math.floor((Date.now()-desktopVoiceStartedAt)/1000);
      const timer=$('voiceRecTimer');
      if(timer)timer.textContent=fmtDesktopVoiceTime(elapsed);
      if(elapsed>=DESKTOP_VOICE_MAX_SEC&&desktopVoiceRec&&desktopVoiceRec.state==='recording'){
        toast('已达 120 秒录音上限，自动发送');
        desktopVoiceCancelled=false;
        desktopVoiceRec.stop();
      }
    },250);
  }catch(err){
    setDesktopVoiceUI(false);
    toast('无法启动录音：'+(err&&err.message||err),'err');
  }
}

// Ctrl+V 直接粘贴截图发送 + 会话搜索 Enter 快捷打开 + 消息滚动监听
window.addEventListener('DOMContentLoaded',()=>{
  bindMessagesScroll();
  const sInp=$('sessionSearchInput');
  if(sInp){
    sInp.addEventListener('keydown',ev=>{
      if(ev.key==='Enter'&&!ev.isComposing&&ev.keyCode!==229){
        const first=$('sessionList')?.querySelector('.sess[data-sid]');
        if(first&&first.dataset.sid){
          ev.preventDefault();
          openSession(first.dataset.sid);
          const mi=$('msgInput');if(mi)mi.focus();
        }
      }
    });
  }
  const handleChatPaste=ev=>{
    if(!me||!current||deskLocked||currentPage!=='chat')return;
    const files=extractClipboardMediaFiles(ev.clipboardData);
    if(!files.length)return;
    ev.preventDefault();
    openMediaPreviewModal(files,{source:'paste'});
  };
  const inp=$('msgInput');
  if(inp)inp.addEventListener('paste',handleChatPaste);
  document.addEventListener('paste',ev=>{
    if(ev.defaultPrevented)return;
    const activeModal=document.querySelector('.modal:not(.hidden)');
    if(activeModal&&activeModal.id!=='m-media-preview')return;
    const tag=String(ev.target&&ev.target.tagName||'').toUpperCase();
    if((tag==='INPUT'||tag==='TEXTAREA')&&ev.target!==inp&&ev.target.id!=='mediaPreviewCaption')return;
    handleChatPaste(ev);
  });
  if(window.cfw&&window.cfw.desktop&&typeof window.cfw.desktop.onClipboardScreenshot==='function'){
    window.cfw.desktop.onClipboardScreenshot(handleDesktopClipboardScreenshot);
  }
  // 全局阻止 Electron 默认拖拽文件跳转，并在聊天区提供多文件拖拽预览发送
  const hasDraggedFiles=dt=>Boolean(dt&&dt.types&&Array.from(dt.types).includes('Files'));
  document.addEventListener('dragover',ev=>{if(hasDraggedFiles(ev.dataTransfer))ev.preventDefault();});
  document.addEventListener('drop',ev=>{if(hasDraggedFiles(ev.dataTransfer))ev.preventDefault();});
  const chatEl=$('chat'),dropOverlay=$('chatDropOverlay'),dropTargetEl=$('chatDropTarget');
  if(chatEl&&dropOverlay){
    let dragDepth=0;
    const hideDropOverlay=()=>{dragDepth=0;dropOverlay.classList.add('hidden');};
    chatEl.addEventListener('dragenter',ev=>{
      if(!me||!current||deskLocked||!hasDraggedFiles(ev.dataTransfer))return;
      ev.preventDefault();
      dragDepth++;
      const pf=friend(current);
      if(dropTargetEl)dropTargetEl.textContent='发送给：'+((pf&&(pf.cloudNick||pf.name))||current);
      dropOverlay.classList.remove('hidden');
    });
    chatEl.addEventListener('dragover',ev=>{
      if(!hasDraggedFiles(ev.dataTransfer))return;
      ev.preventDefault();
      if(ev.dataTransfer)ev.dataTransfer.dropEffect=(me&&current&&!deskLocked)?'copy':'none';
    });
    chatEl.addEventListener('dragleave',()=>{
      if(dragDepth>0)dragDepth--;
      if(dragDepth<=0)hideDropOverlay();
    });
    chatEl.addEventListener('drop',ev=>{
      if(!hasDraggedFiles(ev.dataTransfer))return;
      ev.preventDefault();
      ev.stopPropagation();
      hideDropOverlay();
      if(!me||!current||deskLocked){toast('请先选择一个聊天会话再拖拽发送文件','err');return;}
      const {files,skippedDir}=extractDroppedMediaFiles(ev.dataTransfer);
      if(skippedDir&&!files.length){toast('暂不支持直接拖拽文件夹，请拖拽文件','err');return;}
      if(skippedDir)toast('已自动忽略文件夹，仅载入拖拽的文件','ok');
      if(files.length)openMediaPreviewModal(files,{source:'drop'});
    });
  }
  // 启动后异步探测当前服务器 /health 能力与延迟（用于前端可见的服务器能力与信任徽章）
  setTimeout(()=>{ if(typeof probeDesktopServerCapabilities==='function')probeDesktopServerCapabilities().catch(()=>{}); }, 1200);
});

async function probeDesktopServerCapabilities(){
  const s=curSrv();
  if(!s||!s.url){
    if(typeof checkServerVersionCompat==='function')checkServerVersionCompat(null);
    return null;
  }
  const base=String(s.url).replace(/\/+$/,'');
  const t0=Date.now();
  try{
    const res=await fetch(base+'/health');
    if(!res.ok)return null;
    const info=await res.json();
    if(typeof checkServerVersionCompat==='function')checkServerVersionCompat(info,s.name||'');
    const rtt=Date.now()-t0;
    const mods=Array.isArray(info.modules)?info.modules:[];
    const hasOffline=mods.includes('offline-mailbox');
    if(window.NET&&typeof NET.setServerCapabilities==='function'){
      const caps=info&&info.capabilities&&typeof info.capabilities==='object'?info.capabilities:{muxWs:false};
      NET.setServerCapabilities(base,caps);
    }
    s.capBadge=(info.unitType||'服务')+' · '+rtt+'ms · '+(hasOffline?'含离线托管(降级)':'零留存');
    s.capTrust=hasOffline?'warn':'zero-storage';
    const subEl=$('chromeMeta')||$('meSub2');
    if(subEl&&s.capBadge){subEl.title='服务器能力：'+s.capBadge;}
    if(typeof refreshActiveWorkspaceManifest==='function')refreshActiveWorkspaceManifest(base,{force:false}).catch(()=>{});
    return {rtt,info,badge:s.capBadge,trust:s.capTrust};
  }catch{return null;}
}

/* ================= 建构 154：桌面端表情与泡泡鲸表情包面板 ================= */
let deskStickerTab='whale';
function toggleDesktopStickerPicker(force){
  const pop=$('deskStickerPop');if(!pop)return;
  const open=typeof force==='boolean'?force:pop.classList.contains('hidden');
  pop.classList.toggle('hidden',!open);
  if(open)renderDesktopStickerPicker();
}
function renderDesktopStickerPicker(){
  const pop=$('deskStickerPop');if(!pop||!window.CFWStickers)return;
  const tabs=[['whale','i-sparkles','泡泡鲸'],['emoji','i-smile','常用表情'],['custom','i-star','我的收藏']].map(([k,ic,t])=>`<button type="button" class="st-tab${deskStickerTab===k?' sel':''}" onclick="deskStickerTab='${k}';renderDesktopStickerPicker()"><svg class="ic"><use href="#${ic}"/></svg>${t}</button>`).join('');
  let body='';
  if(deskStickerTab==='emoji'){
    body='<div class="st-emoji-grid">'+CFWStickers.EMOJIS.map(em=>`<button type="button" class="st-emoji-cell" onclick="insertDesktopEmoji('${em}')">${em}</button>`).join('')+'</div>';
  }else if(deskStickerTab==='whale'){
    body='<div class="st-whale-grid">'+CFWStickers.WHALE_STICKERS.map(st=>`<button type="button" class="st-whale-cell" title="${esc(st.label)}" onclick="sendDesktopSticker('${esc(st.id)}')"><img src="${st.src}" alt="${esc(st.label)}"></button>`).join('')+'</div>';
  }else{
    const list=CFWStickers.listCustom();
    body='<div class="st-whale-grid"><button type="button" class="st-whale-cell" style="border:1px dashed var(--line2);min-height:80px;color:var(--accent-ink);font-weight:600;gap:5px" onclick="$(\'deskStickerFile\').click()"><svg class="ic" style="width:18px;height:18px"><use href="#i-plus"/></svg><small style="color:var(--accent-ink)">添加贴纸</small></button>'+list.map(st=>`<div class="st-whale-cell" style="cursor:pointer" title="${esc(st.label)}" onclick="sendDesktopCustomSticker('${esc(st.id)}')"><button type="button" class="st-del" title="删除" onclick="event.stopPropagation();CFWStickers.removeCustom('${esc(st.id)}');renderDesktopStickerPicker()"><svg class="ic"><use href="#i-x"/></svg></button><img src="${st.src}" alt="${esc(st.label)}"></div>`).join('')+'</div>';
  }
  pop.innerHTML=`<div class="st-tabs">${tabs}</div>${body}`;
}
function insertDesktopEmoji(em){
  const inp=$('msgInput');if(!inp)return;
  const s=inp.selectionStart??inp.value.length,e=inp.selectionEnd??inp.value.length;
  inp.value=inp.value.slice(0,s)+em+inp.value.slice(e);
  inp.focus();try{inp.setSelectionRange(s+em.length,s+em.length);}catch{}
  onDesktopMsgInput();
}
function sendDesktopSticker(stickerId){
  const st=window.CFWStickers&&CFWStickers.getById(stickerId);
  if(!st||!current)return;
  toggleDesktopStickerPicker(false);
  const f=friend(current),label='[表情包] '+st.label;
  const m=pushMsg(current,'me',label,null,{stickerId:st.id,ts:Date.now()});
  persistState();
  if(f&&f.real&&window.NET){
    outboxMessage(friendId(f),f.fp,m,{t:'msg',kind:'sticker',id:m.mid,stickerId:st.id,text:label,ts:Date.now()});
    flushOutbox(f.fp,true,{force:true}).catch(()=>{});
  }
}
async function sendDesktopCustomSticker(id){
  const item=(window.CFWStickers&&CFWStickers.listCustom()||[]).find(x=>x.id===id);
  if(!item||!current)return;
  const targetSession=current;
  toggleDesktopStickerPicker(false);
  const f=friend(targetSession);
  let attMeta=null;
  try{
    attMeta=await cacheAttachmentLocally(item.src,{fileId:newAttachmentId(),kind:'img',name:(item.label||'表情包')+'.png',mime:'image/png',size:0});
  }catch(e){}
  const m=pushMsg(targetSession,'me','[表情包]',null,{img:item.src,sticker:true,...(attMeta?{attachment:attMeta}:{}),ts:Date.now()});
  persistState();
  if(f&&f.real&&window.NET){
    outboxMessage(friendId(f),f.fp,m,{t:'msg',kind:'img',sticker:true,id:m.mid,img:item.src,...(attMeta?{attachment:attMeta}:{}),text:'[表情包]',ts:Date.now()});
    flushOutbox(f.fp,true,{force:true}).catch(()=>{});
  }
}
document.getElementById('deskStickerFile')?.addEventListener('change',async ev=>{
  const file=ev.target.files&&ev.target.files[0];ev.target.value='';
  if(!file||!window.CFWStickers)return;
  try{await CFWStickers.addCustomFromFile(file);renderDesktopStickerPicker();toast('已添加到我的表情包','ok');}
  catch(err){toast(err.message||'添加表情失败','err');}
});
document.addEventListener('click',e=>{
  if(!e.target.closest('#deskStickerPop,#btnDeskSticker'))toggleDesktopStickerPicker(false);
  if(!e.target.closest('#mentionPopup,#msgInput'))closeDesktopMentionPopup();
});

/* ============================================================================
   升级版梁山会议加密群聊（PGP单密文多信封 + 多主持账本收敛 + 云端密文账本）
   + 统一 6 大用户侧 Mod 能力适配层（Manifest / 准入门控 / 盲扇出 / 云盘 / Bot / 阅后即焚）
   ============================================================================ */
const wsModManifests={};
const groupRosterPresence={}; // fp -> boolean
const _cfwGroupWsBound=new WeakSet();
const CLOUD_DRIVE_KEYS_STORAGE='cfw_cloud_drive_keys_v1';
let _cloudDriveKeysCache=null;
let _cloudDriveKeysMigrated=false;
let _cjGateDebounceTimer=null;
let _ledgerSyncPillTimer=null;
let _currentCloudDriveRoomId='';
let _mentionItems=[];
let _mentionIndex=0;
let _mentionRange=null;
const hostSyncScheduler=(window.CFWGroupProtocol&&typeof window.CFWGroupProtocol.createHostSyncScheduler==='function')
  ?window.CFWGroupProtocol.createHostSyncScheduler(3000)
  :null;
let cjGateState={
  apiBase:'',
  inviteOnly:false,
  quotaGuard:null,
  emailGate:null,
  halfTierNotice:null,
  emailTicket:'',
  emailVerified:false,
  otpRequested:false,
  verifiedEmail:''
};

/* ---------- 1. Mod Manifest / 能力探测 / 降半档提醒 ---------- */
function getActiveCloudApiBase(){
  const ws=activeWorkspace();
  if(!ws||ws.kind!=='cloud')return '';
  return normalizeApi(ws.serverUrl||API);
}
function getActiveWorkspaceManifest(){
  const base=getActiveCloudApiBase();
  return base?(wsModManifests[base]||null):null;
}
function hasActiveMod(modId){
  const MC=window.CFWModClient;
  const mf=getActiveWorkspaceManifest();
  if(!MC||!mf)return false;
  return MC.hasMod(mf,modId);
}
async function ensureDesktopSessionToken(){
  if(!window.NET)return '';
  if(NET.sessionToken&&(NET.sessionExpiresAt||0)>Date.now()+30000)return NET.sessionToken;
  if(typeof NET.authenticate==='function'){
    const tok=await NET.authenticate().catch(()=>null);
    if(tok)return tok;
  }
  return NET.sessionToken||'';
}
async function refreshActiveWorkspaceManifest(apiBase,{force=false}={}){
  const MC=window.CFWModClient;
  const base=normalizeApi(apiBase||getActiveCloudApiBase());
  if(!MC||!base)return null;
  try{
    const mf=await MC.fetchManifest(base,{force,includeHealth:true});
    if(mf){
      wsModManifests[base]=mf;
      if(base===getActiveCloudApiBase()){
        renderChromeCautionPill();
        updateModComposerButtons();
        if(typeof renderCloudWorkspaceSettings==='function')renderCloudWorkspaceSettings();
        const curF=current?friend(current):null;
        if(curF&&curF.group){
          renderBadge();
          if(MC.hasMod(mf,'offline-mailbox')&&curF.ledgerMode==='cloud'){
            syncGroupLedger(curF,{force:false}).catch(()=>{});
          }
        }
      }
    }
    return mf;
  }catch{return null;}
}
function renderChromeCautionPill(){
  const el=$('chromeCautionPill');
  if(!el)return;
  const MC=window.CFWModClient;
  const mf=getActiveWorkspaceManifest();
  const notice=MC&&mf?MC.getHalfTierNotice(mf):null;
  if(notice&&notice.hasYellowMods){
    el.textContent='⚠️ 降半档提醒 · 含云端存储/隐私边界扩展';
    el.title=notice.message||'该服务器启用了云端存储或隐私边界扩展模块';
    el.classList.remove('hidden');
  }else{
    el.textContent='';
    el.title='';
    el.classList.add('hidden');
  }
}
function updateModComposerButtons(){
  const ws=activeWorkspace();
  const isCloud=!!(ws&&ws.kind==='cloud');
  const driveBtn=$('btnCloudDrive');
  if(driveBtn)driveBtn.classList.toggle('hidden',!(isCloud&&hasActiveMod('cloud-drive')));
  const burnBtn=$('btnBurnMedia');
  if(burnBtn)burnBtn.classList.toggle('hidden',!(isCloud&&hasActiveMod('media-relay')));
}

/* ---------- 2. 云端接入准入门控（quota-guard + email-gate + halfTierNotice） ---------- */
function resetCloudJoinGateState(){
  cjGateState={
    apiBase:'',
    coreMode:'full',
    accessMode:'open',
    encryptedGate:false,
    scoreboardEnabled:false,
    scoreboardServers:[],
    scoreboardLoading:false,
    inviteOnly:false,
    quotaGuard:null,
    emailGate:null,
    halfTierNotice:null,
    emailTicket:'',
    emailVerified:false,
    otpRequested:false,
    verifiedEmail:''
  };
  const area=$('cjGateArea');
  if(area){area.innerHTML='';area.classList.add('hidden');}
  const btn=$('cjSubmitBtn');
  if(btn){btn.disabled=false;btn.textContent='注册 / 登录并接入此云服';}
}
function scheduleInspectCloudJoinGates(){
  clearTimeout(_cjGateDebounceTimer);
  _cjGateDebounceTimer=setTimeout(()=>inspectCloudJoinGates(false),360);
}
async function loadDesktopJoinScoreboard(rawUrl){
  const MC=window.CFWModClient;
  const url=normalizeApi(rawUrl||($('cjServerUrl')?.value||'').trim());
  if(!MC||typeof MC.fetchScoreboard!=='function'||!url)return;
  cjGateState.scoreboardLoading=true;
  renderCloudJoinGateArea();
  try{
    const res=await MC.fetchScoreboard(url);
    if(cjGateState.apiBase===url){
      cjGateState.scoreboardServers=(res&&Array.isArray(res.servers))?res.servers:[];
    }
  }catch{
    if(cjGateState.apiBase===url)cjGateState.scoreboardServers=[];
  }finally{
    cjGateState.scoreboardLoading=false;
    renderCloudJoinGateArea();
  }
}
function pickDesktopScoreboardServer(url,name=''){
  if(!url)return;
  if($('cjServerUrl'))$('cjServerUrl').value=String(url);
  if(name&&$('cjServerName'))$('cjServerName').value=String(name).slice(0,24);
  inspectCloudJoinGates(true);
  if($('cjCloudNick'))$('cjCloudNick').focus();
}
async function inspectCloudJoinGates(force=false){
  const MC=window.CFWModClient;
  const raw=($('cjServerUrl')?.value||'').trim();
  const area=$('cjGateArea');
  if(!MC||!validServerUrl(raw)){
    resetCloudJoinGateState();
    return null;
  }
  const url=normalizeApi(raw);
  if(cjGateState.apiBase&&cjGateState.apiBase!==url){
    cjGateState.emailTicket='';
    cjGateState.emailVerified=false;
    cjGateState.otpRequested=false;
    cjGateState.verifiedEmail='';
    cjGateState.scoreboardServers=[];
  }
  if(area){
    area.classList.remove('hidden');
    area.innerHTML='<div class="hint mut" style="margin:0">正在探测服务器核心模式与注册准入门控…</div>';
  }
  try{
    const req=await MC.inspectRegistrationRequirements(url,{force});
    if(normalizeApi(($('cjServerUrl')?.value||'').trim())!==url)return null;
    if(req&&req.manifest)wsModManifests[url]=req.manifest;
    cjGateState=Object.assign({},cjGateState,{
      apiBase:url,
      coreMode:(req&&req.coreMode==='shell')?'shell':'full',
      accessMode:(req&&req.accessMode==='encrypted')?'encrypted':'open',
      encryptedGate:Boolean(req&&(req.encryptedGate||req.accessMode==='encrypted')),
      scoreboardEnabled:Boolean(req&&req.scoreboardEnabled),
      scoreboardServers:[],
      scoreboardLoading:false,
      inviteOnly:Boolean(req&&req.inviteOnly),
      quotaGuard:(req&&req.quotaGuard)||null,
      emailGate:(req&&req.emailGate)||null,
      halfTierNotice:(req&&req.halfTierNotice)||null
    });
    renderCloudJoinGateArea();
    if(cjGateState.coreMode==='shell'){
      loadDesktopJoinScoreboard(url);
    }
    return req;
  }catch{
    if(area){area.innerHTML='';area.classList.add('hidden');}
    return null;
  }
}
function renderCloudJoinGateArea(){
  const area=$('cjGateArea');
  if(!area)return;
  const btn=$('cjSubmitBtn');
  if(btn){
    if(cjGateState.coreMode==='shell'){
      btn.disabled=true;
      btn.textContent='空核挂件不提供聊天注册（请从上方评分板选服）';
    }else{
      btn.disabled=false;
      btn.textContent='注册 / 登录并接入此云服';
    }
  }
  const parts=[];
  if(cjGateState.coreMode==='shell'){
    const sbRows=cjGateState.scoreboardLoading
      ?'<div class="hint mut" style="margin:4px 0">正在加载官方评分板服务器列表…</div>'
      :(cjGateState.scoreboardServers&&cjGateState.scoreboardServers.length
        ?cjGateState.scoreboardServers.map(srv=>{
            const encBadge=srv.accessMode==='encrypted'
              ?'<span class="cj-email-badge" style="background:rgba(217,119,6,.16);color:#b45309">🔒 加密核</span>'
              :'<span class="cj-email-badge">🌐 开放核</span>';
            return `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 9px;border:1px solid var(--line);border-radius:8px;margin-top:6px">
              <div style="min-width:0">
                <div style="font-size:12.5px;font-weight:600;display:flex;align-items:center;gap:6px;flex-wrap:wrap"><span>${esc(srv.name||srv.url)}</span>${encBadge}</div>
                <div class="hint mut" style="margin:2px 0 0;font-size:11px">${Number(srv.cores)||1}核 · ⭐ ${srv.score??80}分 · ${esc(srv.url||'')}</div>
              </div>
              <button class="btn-mini acc" type="button" onclick="pickDesktopScoreboardServer('${esc(srv.url||'')}','${esc(srv.name||'')}')">选用此服</button>
            </div>`;
          }).join('')
        :'<div class="hint mut" style="margin:4px 0">该评分板暂未登记聊天服务器。</div>');
    parts.push(`<div class="cj-gate-card" style="border-color:rgba(14,165,233,.45)">
      <div class="cj-gate-head"><span>🧩 空核挂件 · 官方评分板</span><span class="cj-email-badge">无聊天会话</span></div>
      <div class="hint mut" style="margin:0 0 4px">此节点仅维持功能框架与评分板，不提供账号注册与消息会话。请点选下方已连接的聊天服务器：</div>
      ${sbRows}
    </div>`);
  }else if(cjGateState.apiBase){
    const modeHtml=cjGateState.encryptedGate
      ?'<span style="font-weight:600;color:#b45309">🔒 加密核 · 限制注册（需入服密钥或签名票据）</span>'
      :'<span style="font-weight:600">🌐 开放核 · 公开注册</span>';
    const sbBtn=cjGateState.scoreboardEnabled
      ?'<button class="btn-mini" type="button" onclick="loadDesktopJoinScoreboard()">📊 查看评分板</button>'
      :'';
    const extraSb=(cjGateState.scoreboardServers&&cjGateState.scoreboardServers.length)
      ?cjGateState.scoreboardServers.map(srv=>`<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border:1px solid var(--line);border-radius:8px;margin-top:6px">
          <div style="min-width:0"><b style="font-size:12px">${esc(srv.name||srv.url)}</b> <span class="cj-email-badge">${srv.accessMode==='encrypted'?'🔒 加密核':'🌐 开放核'}</span><div class="hint mut" style="margin:2px 0 0;font-size:11px">⭐ ${srv.score??80}分 · ${esc(srv.url||'')}</div></div>
          <button class="btn-mini acc" type="button" onclick="pickDesktopScoreboardServer('${esc(srv.url||'')}','${esc(srv.name||'')}')">选用</button>
        </div>`).join('')
      :'';
    parts.push(`<div class="cj-gate-card"><div class="cj-gate-head">${modeHtml}${sbBtn}</div>${extraSb}</div>`);
  }
  if(cjGateState.coreMode!=='shell'&&(cjGateState.encryptedGate||window.__pendingJoinAccessSecret)){
    const curSec=$('cjAccessSecret')?$('cjAccessSecret').value:(window.__pendingJoinAccessSecret||'');
    parts.push(`<div class="cj-gate-card" style="border-color:rgba(217,119,6,.45)">
      <div class="cj-gate-head"><span>🔒 加密核入服凭证</span><span class="cj-email-badge hash">零明文 HMAC 挑战</span></div>
      <input id="cjAccessSecret" placeholder="输入服主发放的入服密钥，或 cfwt1.... 签名票据" value="${esc(curSec)}" style="font-family:var(--mono)">
      <div class="hint mut" style="margin:4px 0 0">密钥仅在本机完成 HMAC-SHA256 挑战计算，绝不明文上传服务器。</div>
    </div>`);
  }
  const notice=cjGateState.halfTierNotice;
  if(notice&&notice.hasYellowMods){
    parts.push(`<div class="cj-gate-card"><span class="caution-pill">⚠️ 降半档提醒 · 含云端存储/隐私边界扩展</span><div class="hint mut" style="margin:0">${esc(notice.message||'该服启用了黄色数据扩展模块')}</div></div>`);
  }
  if(cjGateState.coreMode!=='shell'&&cjGateState.inviteOnly){
    const curInv=$('cjInviteCode')?$('cjInviteCode').value:(window.__pendingJoinInviteCode||'');
    parts.push(`<div class="cj-gate-card"><div class="cj-gate-head"><span>🎟️ 邀请制准入（quota-guard）</span><span class="cj-email-badge">必填</span></div><input id="cjInviteCode" placeholder="输入管理员发放的邀请码" value="${esc(curInv)}" style="font-family:var(--mono)"></div>`);
  }
  const eg=cjGateState.emailGate;
  if(eg&&eg.enabled){
    const curEmail=$('cjEmailInput')?$('cjEmailInput').value:(cjGateState.verifiedEmail||'');
    const modeLabel=String(eg.mode||'allowlist');
    const domainsHint=Array.isArray(eg.allowedDomains)&&eg.allowedDomains.length?(' · 仅限 '+eg.allowedDomains.map(d=>'@'+d).join(' / ')):'';
    const hashBadge=eg.hashOnly!==false?'<span class="cj-email-badge hash">🔒 仅存加盐哈希 · 零明文邮箱</span>':'';
    const showOtpRow=Boolean(cjGateState.otpRequested||eg.requiresOtp||modeLabel.includes('otp'));
    const ticketHtml=cjGateState.emailVerified&&cjGateState.emailTicket
      ?`<div id="cjEmailTicket" class="cj-email-verified">✓ 邮箱已验证（已签发一次性准入票据）</div>`
      :`<div id="cjEmailTicket" class="hint mut" style="margin:0">请先完成邮箱校验后注册${esc(domainsHint)}</div>`;
    parts.push(`<div id="cjEmailGateBox" class="cj-gate-card">
      <div class="cj-gate-head"><span>📧 邮箱准入门控</span><span class="cj-email-badge">${esc(modeLabel)}</span>${hashBadge}</div>
      <div class="row">
        <input id="cjEmailInput" type="email" placeholder="输入用于准入校验的邮箱" value="${esc(curEmail)}" oninput="onCloudJoinEmailInputChange()">
        <button class="btn-mini acc" type="button" onclick="requestCloudJoinEmailGate()">获取验证码 / 校验邮箱</button>
      </div>
      <div id="cjEmailOtpRow" class="row${showOtpRow?'':' hidden'}">
        <input id="cjEmailOtpInput" maxlength="6" placeholder="输入 6 位邮箱验证码" style="font-family:var(--mono);letter-spacing:2px">
        <button class="btn-mini acc" type="button" onclick="verifyCloudJoinEmailOtp()">验证</button>
      </div>
      ${ticketHtml}
    </div>`);
  }
  if(!parts.length){
    area.innerHTML='';
    area.classList.add('hidden');
    return;
  }
  area.innerHTML=parts.join('');
  area.classList.remove('hidden');
}
function onCloudJoinEmailInputChange(){
  const email=($('cjEmailInput')?.value||'').trim().toLowerCase();
  if(cjGateState.emailVerified&&email!==cjGateState.verifiedEmail){
    cjGateState.emailVerified=false;
    cjGateState.emailTicket='';
    const el=$('cjEmailTicket');
    if(el){el.className='hint mut';el.textContent='邮箱已修改，请重新校验';}
  }
}
async function requestCloudJoinEmailGate(){
  const MC=window.CFWModClient;
  const url=normalizeApi(($('cjServerUrl')?.value||'').trim());
  const email=($('cjEmailInput')?.value||'').trim();
  if(!MC||!validServerUrl(url)){toast('请先填写有效的服务器地址','err');return;}
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){toast('请输入有效的邮箱地址','err');return;}
  const eg=cjGateState.emailGate||{mode:'allowlist'};
  const needOtp=Boolean(eg.requiresOtp||String(eg.mode||'').includes('otp'));
  try{
    if(needOtp){
      const res=await MC.requestEmailOtp(url,email);
      if(!res||!res.ok){toast('获取验证码失败：'+(res&&(res.error||res.reason)||'邮箱不在白名单或请求受限'),'err');return;}
      cjGateState.otpRequested=true;
      const otpRow=$('cjEmailOtpRow');
      if(otpRow)otpRow.classList.remove('hidden');
      const hint=res.devOtp?`验证码已发送（调试码：${res.devOtp}）`:'验证码已发送至你的邮箱，请填入下方 6 位验证码';
      toast(hint,'ok');
      if($('cjEmailOtpInput'))$('cjEmailOtpInput').focus();
    }else{
      const res=await MC.checkEmailAllowlist(url,email);
      if(!res||!res.ok||res.allowed===false){toast('邮箱校验未通过：'+(res&&(res.error||res.reason)||'不在允许的域名白名单内'),'err');return;}
      const ticket=res.ticket||res.emailTicket||'';
      if(ticket){
        cjGateState.emailTicket=ticket;
        cjGateState.emailVerified=true;
        cjGateState.verifiedEmail=email.toLowerCase();
        renderCloudJoinGateArea();
        toast('邮箱白名单校验通过 ✓','ok');
      }else{
        cjGateState.otpRequested=true;
        renderCloudJoinGateArea();
        toast('白名单已确认，请继续输入验证码','ok');
      }
    }
  }catch(err){toast('邮箱校验请求失败：'+(err&&err.message||err),'err');}
}
async function verifyCloudJoinEmailOtp(){
  const MC=window.CFWModClient;
  const url=normalizeApi(($('cjServerUrl')?.value||'').trim());
  const email=($('cjEmailInput')?.value||'').trim();
  const otp=($('cjEmailOtpInput')?.value||'').trim();
  if(!MC||!validServerUrl(url))return;
  if(!email||!otp){toast('请输入邮箱和 6 位验证码','err');return;}
  try{
    const res=await MC.verifyEmailOtp(url,email,otp);
    if(!res||!res.ok||!(res.ticket||res.emailTicket)){
      toast('验证码校验失败：'+(res&&(res.error||res.reason)||'验证码错误或已过期'),'err');
      return;
    }
    cjGateState.emailTicket=res.ticket||res.emailTicket;
    cjGateState.emailVerified=true;
    cjGateState.verifiedEmail=email.toLowerCase();
    renderCloudJoinGateArea();
    toast('邮箱验证码验证通过 ✓','ok');
  }catch(err){toast('验证失败：'+(err&&err.message||err),'err');}
}

/* ---------- 3. 群聊标准化、名册同步、WS 盲扇出接收与在线主持追踪 ---------- */
function getGroupDeriveWrapKey(){
  return (peerPubX)=>window.cfw.crypto.shared(peerPubX);
}
function syncLegacyGroupArrays(g){
  if(!g||!g.group)return;
  const myFp=me&&me.fp||'';
  const entries=g.roster&&typeof g.roster==='object'?Object.values(g.roster):[];
  g.memberFps=entries.map(r=>r&&r.fp).filter(fp=>fp&&fp!==myFp);
  g.members=entries.filter(r=>r&&r.fp&&r.fp!==myFp).map(r=>r.nick||fpToName(r.fp)||r.fp.slice(0,8));
  g.owner=Boolean(myFp&&g.ownerFp===myFp);
  if(!Array.isArray(g.ledgerEvents))g.ledgerEvents=[];
  else if(g.ledgerEvents.length>500)g.ledgerEvents=g.ledgerEvents.slice(-500);
}
function normalizeDesktopGroup(g){
  if(!g||!g.group)return g;
  if(typeof isDemoFriend==='function'&&isDemoFriend(g)){
    g.demo=true;
    g.disbanded=false;
    if(!g.groupId||g.groupId==='—')g.groupId='demo-whale-group';
    if(!g.fp||g.fp==='—')g.fp=g.groupId;
    if(me&&me.fp){
      g.ownerFp=me.fp;
      g.owner=true;
      g.roster=g.roster&&typeof g.roster==='object'?g.roster:{};
      if(!g.roster[me.fp]){
        g.roster[me.fp]={fp:me.fp,code:me.code||'',nick:currentDisplayNick(),pub:me.pub||null,joinedAt:Date.now()};
      }
      if(!Object.keys(g.roster).some(k=>k!==me.fp)){
        g.roster['demo-qingye']={fp:'demo-qingye',nick:'青野',joinedAt:Date.now()};
        g.roster['demo-kite']={fp:'demo-kite',nick:'Kite',joinedAt:Date.now()};
        g.roster['demo-maidong']={fp:'demo-maidong',nick:'麦冬',joinedAt:Date.now()};
      }
    }
  }
  const GP=window.CFWGroupProtocol;
  if(GP&&typeof GP.normalizeGroupRecord==='function'){
    GP.normalizeGroupRecord(g);
    // 补全自己在名册中的最新 code/nick/pub，以及 1v1 好友表里的已知 pub/code
    if(me&&me.fp&&g.roster&&g.roster[me.fp]){
      const selfRec=g.roster[me.fp];
      if(!selfRec.code&&me.code)selfRec.code=String(me.code);
      if(!selfRec.pub&&me.pub)selfRec.pub=me.pub;
      if(!selfRec.nick)selfRec.nick=currentDisplayNick();
    }
    if(g.roster){
      Object.values(g.roster).forEach(rec=>{
        if(!rec||!rec.fp||(me&&rec.fp===me.fp))return;
        const f1=friends.find(x=>x&&!x.group&&x.fp===rec.fp);
        if(f1){
          if(!rec.code&&f1.code)rec.code=String(f1.code);
          if(!rec.pub&&f1.pub)rec.pub=f1.pub;
          if(!rec.nick)rec.nick=f1.cloudNick||f1.localNick||f1.name||'';
        }
        if(window.NET&&typeof NET.registerCloudPeerPub==='function'&&(rec.pub||rec.code)){
          NET.registerCloudPeerPub(rec.fp,{code:rec.code||null,pub:rec.pub||null,name:rec.nick||null});
        }
      });
    }
  }
  syncLegacyGroupArrays(g);
  return g;
}
function normalizeAllDesktopGroups(){
  (friends||[]).forEach(f=>{if(f&&f.group)normalizeDesktopGroup(f);});
  const st=wsStore;
  if(st&&st.workspaces){
    Object.values(st.workspaces).forEach(w=>{
      if(w&&Array.isArray(w.friends)){
        w.friends.forEach(f=>{if(f&&f.group)normalizeDesktopGroup(f);});
      }
    });
  }
}
function findGroupByGid(gidOrName){
  if(!gidOrName)return null;
  const q=String(gidOrName).trim();
  if(!q)return null;
  let hit=(friends||[]).find(x=>x&&x.group&&(x.groupId===q||x.fp===q||x.sid===q));
  if(!hit)hit=(friends||[]).find(x=>x&&x.group&&x.name===q);
  if(hit)normalizeDesktopGroup(hit);
  return hit||null;
}
function getOnlinePeerFpSet(){
  const set=new Set();
  if(me&&me.fp)set.add(me.fp);
  (friends||[]).forEach(f=>{
    if(!f||f.group||!f.fp)return;
    const dcOpen=!!(window.NET&&NET.peers&&NET.peers[f.fp]&&NET.peers[f.fp].dc&&NET.peers[f.fp].dc.readyState==='open');
    if(f.online||dcOpen)set.add(f.fp);
  });
  Object.entries(groupRosterPresence).forEach(([fp,on])=>{if(on)set.add(fp);});
  return set;
}
function onDesktopGroupRosterPresence(code,online){
  const targetCode=String(code||'').trim();
  if(!targetCode)return;
  let changed=false;
  const newlyOnlineHosts=[];
  const GP=window.CFWGroupProtocol;
  (friends||[]).forEach(g=>{
    if(!g||!g.group||!g.roster)return;
    Object.values(g.roster).forEach(rec=>{
      if(!rec||!rec.fp||String(rec.code||'').trim()!==targetCode)return;
      const prev=Boolean(groupRosterPresence[rec.fp]);
      groupRosterPresence[rec.fp]=Boolean(online);
      if(prev!==Boolean(online)){
        changed=true;
        if(online&&GP&&GP.isHostRole(g,rec.fp))newlyOnlineHosts.push({g,fp:rec.fp});
      }
    });
  });
  if(changed){
    const curF=current?friend(current):null;
    if(curF&&curF.group)renderBadge();
    if($('m-group-manage')&&!$('m-group-manage').classList.contains('hidden'))renderGroupManageModal();
  }
  newlyOnlineHosts.forEach(({g})=>syncGroupLedger(g,{force:false}).catch(()=>{}));
}
function applyDesktopGroupPresenceBatch(onlineMap){
  if(!onlineMap||typeof onlineMap!=='object')return;
  Object.entries(onlineMap).forEach(([code,on])=>onDesktopGroupRosterPresence(code,!!on));
}
function onDesktopGroupHostOnline(fp){
  if(!fp)return;
  groupRosterPresence[fp]=true;
  const GP=window.CFWGroupProtocol;
  (friends||[]).forEach(g=>{
    if(!g||!g.group)return;
    if(GP&&GP.isHostRole(g,fp)){
      syncGroupLedger(g,{force:false}).catch(()=>{});
    }
  });
}
function attachDesktopGroupWsListeners(){
  if(!window.NET)return;
  const sockets=[NET.relayWs,NET.signalWs];
  if(NET.serverConns&&typeof NET.serverConns==='object'){
    Object.values(NET.serverConns).forEach(c=>{if(c){sockets.push(c.relayWs,c.signalWs);}});
  }
  sockets.forEach(ws=>{
    if(!ws||_cfwGroupWsBound.has(ws))return;
    _cfwGroupWsBound.add(ws);
    ws.addEventListener('message',onRawGroupWsMessage);
  });
}
function onRawGroupWsMessage(ev){
  try{
    const m=JSON.parse(ev.data);
    if(!m||typeof m!=='object'||m.from==='__server__')return;
    const d=m.data;
    if(!d||typeof d!=='object')return;
    if(d.t==='g-sealed'||d.t==='g-recall'||d.t==='g-host-sync-head'||d.t==='g-host-sync-req'||d.t==='g-host-sync-patch'||d.t==='g-meta'){
      netOnMessage(m.from,Object.assign({},d,{_via:'relay'}),{api:API,viaFanout:true}).catch(()=>{});
    }
  }catch{}
}
function resolveRosterPeerCode(g,fp){
  const rec=g&&g.roster&&g.roster[fp];
  if(rec&&rec.code)return String(rec.code);
  const f1=(friends||[]).find(x=>x&&!x.group&&x.fp===fp);
  if(f1&&f1.code)return String(f1.code);
  if(window.NET&&NET.peerCodes&&NET.peerCodes[fp])return String(NET.peerCodes[fp]);
  if(window.NET&&NET.cloudPeerPubs&&NET.cloudPeerPubs[fp]&&NET.cloudPeerPubs[fp].code)return String(NET.cloudPeerPubs[fp].code);
  return '';
}
function resolveRosterPeerPub(g,fp){
  if(me&&fp===me.fp)return me.pub||null;
  const rec=g&&g.roster&&g.roster[fp];
  if(rec&&rec.pub)return rec.pub;
  const f1=(friends||[]).find(x=>x&&!x.group&&x.fp===fp);
  if(f1&&f1.pub)return f1.pub;
  if(window.NET&&NET.peerPubs&&NET.peerPubs[fp])return NET.peerPubs[fp];
  if(window.NET&&NET.cloudPeerPubs&&NET.cloudPeerPubs[fp]&&NET.cloudPeerPubs[fp].pub)return NET.cloudPeerPubs[fp].pub;
  return null;
}
function applyGroupStateInPlace(g,nextGroup){
  if(!g||!nextGroup)return;
  Object.assign(g,{
    groupId:nextGroup.groupId,
    name:nextGroup.name,
    announcement:nextGroup.announcement||'',
    announcementId:nextGroup.announcementId||'',
    announcementAuthorCode:nextGroup.announcementAuthorCode||'',
    announcementAuthorFp:nextGroup.announcementAuthorFp||'',
    announcementAuthorNick:nextGroup.announcementAuthorNick||'',
    announcementUpdatedAt:Number(nextGroup.announcementUpdatedAt)||0,
    announcementPinned:Boolean(nextGroup.announcement)&&nextGroup.announcementPinned!==false,
    welcomeText:nextGroup.welcomeText||'',
    announcementHistory:Array.isArray(nextGroup.announcementHistory)?nextGroup.announcementHistory.map(e=>({...e})):[],
    vc:nextGroup.vc||g.vc,
    rev:nextGroup.rev,
    ownerFp:nextGroup.ownerFp,
    admins:Array.isArray(nextGroup.admins)?nextGroup.admins:[],
    hosts:Array.isArray(nextGroup.hosts)?nextGroup.hosts:[],
    roster:nextGroup.roster||{},
    muted:nextGroup.muted&&typeof nextGroup.muted==='object'?nextGroup.muted:{},
    ledgerMode:nextGroup.ledgerMode||'meeting',
    ledgerToken:nextGroup.ledgerToken||'',
    disbanded:Boolean(nextGroup.disbanded),
    updatedAt:nextGroup.updatedAt||Date.now()
  });
  normalizeDesktopGroup(g);
}
window.__desktopAnnExpanded=window.__desktopAnnExpanded||{};
window.__desktopAnnHistExpanded=window.__desktopAnnHistExpanded||{};
function getDesktopAnnReadKey(g){
  if(!g)return '';
  if(g.announcementId)return String(g.announcementId);
  if(g.announcement)return 'legacy:'+String(g.announcement);
  return '';
}
function ensureDesktopGroupWelcomeCard(g){
  if(!g||!g.groupId)return false;
  const sid=friendId(g);
  const s=sessions[sid]||(sessions[sid]={unread:0,lastT:Date.now(),msgs:[]});
  s.msgs=Array.isArray(s.msgs)?s.msgs:[];
  const cardMid='welcome:'+g.groupId;
  const idx=s.msgs.findIndex(m=>m&&(m.mid===cardMid||m.kind==='group-welcome'));
  const card={
    who:'system',
    kind:'group-welcome',
    mid:cardMid,
    groupName:g.name||'群聊',
    welcomeText:g.welcomeText||'',
    announcement:g.announcement||'',
    ts:0,
    read:true
  };
  if(idx>=0){
    Object.assign(s.msgs[idx],card);
    if(idx>0){
      const [moved]=s.msgs.splice(idx,1);
      s.msgs.unshift(moved);
    }
    return true;
  }
  s.msgs.unshift(card);
  return true;
}
function toggleDesktopAnnouncementExpand(gid){
  const key=String(gid||'');
  if(!key)return;
  window.__desktopAnnExpanded[key]=!window.__desktopAnnExpanded[key];
  renderGroupAnnouncementBar();
}
function toggleDesktopAnnouncementHistory(gid){
  const key=String(gid||'');
  if(!key)return;
  window.__desktopAnnHistExpanded[key]=!window.__desktopAnnHistExpanded[key];
  renderGroupAnnouncementBar();
}
function ackDesktopGroupAnnouncement(gid){
  const g=findGroupByGid(gid)||getCurrentGroup();
  if(!g)return;
  const sid=friendId(g);
  const s=sessions[sid]||(sessions[sid]={unread:0,lastT:Date.now(),msgs:[]});
  const key=getDesktopAnnReadKey(g);
  if(key)s.readAnnouncementId=key;
  window.__desktopAnnExpanded[g.groupId]=false;
  persistState();
  renderGroupAnnouncementBar();
  toast(tDesk('group.acknowledged','已读'),'ok');
}
function renderGroupAnnouncementBar(){
  const el=$('groupAnnouncementBar');
  if(!el)return;
  const f=current?friend(current):null;
  const hist=f&&Array.isArray(f.announcementHistory)?f.announcementHistory:[];
  const hasAnn=Boolean(f&&f.group&&f.announcement&&f.announcementPinned!==false);
  if(!f||!f.group||(!hasAnn&&hist.length===0)){
    el.classList.add('hidden');
    el.innerHTML='';
    return;
  }
  const gid=f.groupId||f.id||current;
  const sid=friendId(f);
  const s=sessions[sid];
  const readKey=getDesktopAnnReadKey(f);
  const isUnread=Boolean(hasAnn&&readKey&&(!s||s.readAnnouncementId!==readKey));
  const expanded=Boolean(window.__desktopAnnExpanded[gid]);
  const showHist=Boolean(window.__desktopAnnHistExpanded[gid]);
  const GP=window.CFWGroupProtocol;
  const canManage=Boolean(GP&&me&&GP.canManageGroup(f,me.fp)&&!f.disbanded);
  const previewText=hasAnn?f.announcement:(hist[0]&&hist[0].text?`历史公告：${hist[0].text}`:'');
  const authorLabel=f.announcementAuthorNick||(f.announcementAuthorCode?`路由号 ${f.announcementAuthorCode}`:'');
  const timeLabel=f.announcementUpdatedAt?new Date(Number(f.announcementUpdatedAt)).toLocaleString([],{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'';
  const metaParts=[authorLabel,timeLabel].filter(Boolean).join(' · ');

  let bodyHtml='';
  if(expanded){
    const histHtml=showHist&&hist.length
      ? `<div class="grp-announce-history">${hist.map(h=>{
          const hAuthor=h.authorNick||(h.authorCode?`路由号 ${h.authorCode}`:'管理员');
          const hTime=h.updatedAt?new Date(Number(h.updatedAt)).toLocaleString([],{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'';
          return `<div class="grp-announce-hist-item"><div class="grp-announce-hist-meta"><span>${esc(hAuthor)}</span><span>${esc(hTime)}</span></div><div class="grp-announce-hist-text">${esc(h.text)}</div></div>`;
        }).join('')}</div>`
      : '';
    bodyHtml=`<div class="grp-announce-body">
      ${hasAnn?`<div class="grp-announce-full">${esc(f.announcement)}</div>`:''}
      ${f.welcomeText?`<div class="grp-announce-welcome">🎉 ${esc(tDesk('group.welcomeLabel','入群欢迎语'))}：${esc(f.welcomeText)}</div>`:''}
      <div class="grp-announce-meta">
        <span>${esc(metaParts||tDesk('group.announcement','群公告'))}</span>
        <div class="grp-announce-actions">
          ${isUnread?`<button type="button" class="btn-mini acc" onclick="ackDesktopGroupAnnouncement('${esc(gid)}')">${esc(tDesk('group.ackAnnouncement','我知道了'))}</button>`:(hasAnn?`<span class="grp-announce-read-tag">✓ ${esc(tDesk('group.acknowledged','已读'))}</span>`:'')}
          ${hist.length?`<button type="button" class="btn-mini" onclick="toggleDesktopAnnouncementHistory('${esc(gid)}')">${esc(tDesk('group.announcementHistory','历史公告'))} (${hist.length})</button>`:''}
          ${canManage?`<button type="button" class="btn-mini" onclick="openGroupManageModal()">编辑</button>`:''}
        </div>
      </div>
      ${histHtml}
    </div>`;
  }

  el.className='grp-announce-banner'+(isUnread?' unread':'');
  el.innerHTML=`<div class="grp-announce-head" onclick="toggleDesktopAnnouncementExpand('${esc(gid)}')">
    <span class="grp-announce-icon" aria-hidden="true">📢</span>
    <span class="grp-announce-preview">${esc(previewText)}</span>
    ${isUnread?`<span class="grp-announce-badge">${esc(tDesk('group.newAnnouncementBadge','新公告'))}</span>`:''}
    <button type="button" class="grp-announce-toggle">${esc(expanded?tDesk('group.collapseAnnouncement','收起'):tDesk('group.expandAnnouncement','展开'))}</button>
  </div>${bodyHtml}`;
}
async function broadcastGroupMeta(g,extraFps=[]){
  const GP=window.CFWGroupProtocol;
  if(!g||!GP)return;
  normalizeDesktopGroup(g);
  const snap=GP.buildMetaSnapshot(g);
  const targets=new Set(Object.keys(g.roster||{}).concat(extraFps||[]));
  targets.delete(me&&me.fp);
  for(const tfp of targets){
    const toCode=resolveRosterPeerCode(g,tfp);
    const pub=resolveRosterPeerPub(g,tfp);
    if(!toCode||!pub)continue;
    sendControlReliable(tfp,snap,{toCode,pub}).catch(()=>{});
  }
}
async function broadcastGroupControl(g,payload){
  if(!g||!payload)return;
  const ws=activeWorkspace();
  const isCloud=!!(ws&&ws.kind==='cloud');
  const MC=window.CFWModClient;
  const myFp=me&&me.fp||'';
  const otherFps=Object.keys(g.roster||{}).filter(fp=>fp&&fp!==myFp);
  if(isCloud&&MC&&typeof MC.sendFanout==='function'){
    const codes=otherFps.map(fp=>resolveRosterPeerCode(g,fp)).filter(Boolean);
    if(codes.length){
      const tok=await ensureDesktopSessionToken();
      await MC.sendFanout(API,'relay',{sessionToken:tok,from:myFp,targets:codes,data:payload}).catch(()=>{});
    }
    return;
  }
  otherFps.forEach(tfp=>{
    const toCode=resolveRosterPeerCode(g,tfp);
    const pub=resolveRosterPeerPub(g,tfp);
    sendControlReliable(tfp,payload,{toCode,pub}).catch(()=>{});
  });
}
async function sendGroupDirectOrRelay(g,targetFp,payload){
  if(!g||!targetFp||!payload)return false;
  const ws=activeWorkspace();
  const isCloud=!!(ws&&ws.kind==='cloud');
  const MC=window.CFWModClient;
  if(isCloud&&MC&&typeof MC.sendFanout==='function'){
    const code=resolveRosterPeerCode(g,targetFp);
    if(!code)return false;
    const tok=await ensureDesktopSessionToken();
    const res=await MC.sendFanout(API,'relay',{sessionToken:tok,from:me&&me.fp||'',targets:[code],data:payload});
    return Boolean(res&&res.ok);
  }
  if(window.NET&&typeof NET.sendTo==='function'){
    try{await NET.sendTo(targetFp,payload);return true;}catch{return false;}
  }
  return false;
}
async function sendGroupSealedEvent(g,{plaintextObj,kind='msg',mid,ts}={}){
  const GP=window.CFWGroupProtocol;
  const MC=window.CFWModClient;
  if(!g||!GP)return {ok:false,error:'protocol_unavailable'};
  normalizeDesktopGroup(g);
  const recipients=GP.listRecipientMembers(g).map(r=>({
    fp:r.fp,
    code:r.code||resolveRosterPeerCode(g,r.fp),
    nick:r.nick,
    pub:r.pub||resolveRosterPeerPub(g,r.fp)
  }));
  const sealedEnv=await GP.sealGroupPayload({
    groupId:g.groupId,
    authorFp:me&&me.fp||'',
    deriveWrapKey:getGroupDeriveWrapKey(),
    recipients,
    plaintextObj,
    kind,
    mid,
    ts:ts||Date.now()
  });
  const merged=GP.mergeLedgerEvents(g.ledgerEvents,[sealedEnv]);
  g.ledgerEvents=merged.merged;
  const ws=activeWorkspace();
  const isCloud=!!(ws&&ws.kind==='cloud');
  let delivered=0;
  let cloudAppended=false;
  if(isCloud&&MC&&typeof MC.sendFanout==='function'){
    const tok=await ensureDesktopSessionToken();
    const targetCodes=recipients.filter(r=>r.fp!==(me&&me.fp)).map(r=>r.code).filter(Boolean);
    if(targetCodes.length){
      const fan=await MC.sendFanout(API,'relay',{
        sessionToken:tok,
        from:me&&me.fp||'',
        targets:targetCodes,
        data:{t:'g-sealed',env:sealedEnv}
      }).catch(()=>null);
      if(fan&&fan.ok)delivered=Number(fan.delivered||fan.total||0);
    }
    if(g.ledgerMode==='cloud'&&g.ledgerToken&&hasActiveMod('offline-mailbox')&&typeof MC.groupLedgerAppend==='function'){
      const appRes=await MC.groupLedgerAppend(API,tok,g.ledgerToken,{
        groupId:g.groupId,
        eventId:sealedEnv.mid,
        authorFp:sealedEnv.authorFp,
        ts:sealedEnv.ts,
        kind:sealedEnv.kind,
        cipher:sealedEnv.cipher,
        iv:sealedEnv.iv,
        heads:sealedEnv.heads
      }).catch(()=>null);
      if(appRes&&appRes.ok){
        cloudAppended=true;
        if(Number(appRes.seq)>Number(g.cloudSeq||0))g.cloudSeq=Number(appRes.seq);
      }
    }
  }else if(window.NET&&typeof NET.sendTo==='function'){
    const others=recipients.filter(r=>r.fp!==(me&&me.fp));
    await Promise.all(others.map(async r=>{
      try{
        await NET.sendTo(r.fp,{t:'g-sealed',env:sealedEnv});
        delivered++;
      }catch{}
    }));
  }
  persistState();
  if(kind==='msg'&&!isDemoFriend(g)&&typeof emitDesktopSelfSentEcho==='function'){
    emitDesktopSelfSentEcho(ws,g,{mid,ts:ts||Date.now(),text:(plaintextObj&&plaintextObj.text)||'',from:(plaintextObj&&plaintextObj.from)||'',replyTo:(plaintextObj&&plaintextObj.replyTo)||null,mentions:(plaintextObj&&plaintextObj.mentions)||null,burnSec:(plaintextObj&&plaintextObj.burnSec)||0},Object.assign({t:'msg',id:mid,ts:ts||Date.now()},plaintextObj||{}));
  }
  return {ok:true,sealedEnv,delivered,cloudAppended};
}

/* ---------- 4. 解密群密文信封、账本补录动画与多主持收敛 ---------- */
function showLedgerSyncPill(g,count){
  if(!g||!count)return;
  const sid=friendId(g);
  if(current!==sid)return;
  const pill=$('ledgerSyncPill');
  if(!pill)return;
  pill.textContent=`✨ 已从账本同步补录 +${count} 条记录`;
  pill.classList.remove('hidden');
  clearTimeout(_ledgerSyncPillTimer);
  _ledgerSyncPillTimer=setTimeout(()=>{pill.classList.add('hidden');},3600);
}
async function ingestSealedGroupEnvelope(g,envelope,{isLedgerSync=false,deferCommit=false}={}){
  const GP=window.CFWGroupProtocol;
  if(!g||!GP||!envelope||typeof envelope!=='object'||!envelope.mid)return {added:false};
  normalizeDesktopGroup(g);
  const sid=friendId(g);
  const s=sessions[sid]||(sessions[sid]={unread:0,lastT:Date.now(),msgs:[]});
  const alreadyHaveMsg=(s.msgs||[]).some(m=>m&&m.mid===envelope.mid);
  const authorPub=resolveRosterPeerPub(g,envelope.authorFp);
  const opened=await GP.openGroupPayload({
    envelope,
    myFp:me&&me.fp||'',
    deriveWrapKey:getGroupDeriveWrapKey(),
    authorPub
  });
  if(!opened||!opened.ok){
    if(opened&&opened.reason==='auth-failed'){
      console.warn('[group] rejected tampered sealed envelope',envelope.mid,envelope.authorFp);
      return {added:false,rejected:true};
    }
    return {added:false};
  }
  const merged=GP.mergeLedgerEvents(g.ledgerEvents,[envelope]);
  g.ledgerEvents=merged.merged;
  const payload=opened.payload||{};
  if(envelope.kind==='group-announcement'||payload.t==='group-announcement'){
    const annRes=GP.applyGroupAnnouncement(g,payload,envelope.authorFp);
    if(!annRes||!annRes.applied){
      console.warn('[group] rejected unauthorized/stale announcement frame',envelope.mid,envelope.authorFp,annRes&&annRes.reason);
      return {added:false,rejected:true};
    }
    applyGroupStateInPlace(g,annRes.group);
    if(current===sid){
      renderChatHeaderSub();
      if(typeof renderGroupAnnouncementBar==='function')renderGroupAnnouncementBar();
    }
    if($('m-group-manage')&&!$('m-group-manage').classList.contains('hidden'))renderGroupManageModal();
    return {added:false,announcementApplied:true};
  }
  if(envelope.kind==='recall'||payload.targetMid){
    const tMid=String(payload.targetMid||'');
    const target=tMid?(s.msgs||[]).find(m=>m&&m.mid===tMid):null;
    if(target&&!target.recall){
      target.recall=true;target.text='';target.img=null;target.audio=null;target.file=null;target.fileData=null;target.attachment=null;target.burnClip=null;target.driveShare=null;
      return {added:false,recalled:true};
    }
    return {added:false};
  }
  if(alreadyHaveMsg)return {added:false};
  const isMe=Boolean(me&&envelope.authorFp===me.fp);
  const senderNick=payload.from||(g.roster&&g.roster[envelope.authorFp]&&g.roster[envelope.authorFp].nick)||fpToName(envelope.authorFp)||'群成员';
  const evTs=Number(envelope.ts)||Date.now();
  const dObj=new Date(evTs);
  const tStr=String(dObj.getHours()).padStart(2,'0')+':'+String(dObj.getMinutes()).padStart(2,'0');
  if(payload.driveShare&&payload.driveShare.fileId&&payload.driveShare.keyB64){
    rememberCloudDriveKey(payload.driveShare.fileId,{
      keyB64:payload.driveShare.keyB64,
      ivB64:payload.driveShare.ivB64||'',
      name:payload.driveShare.name||'',
      mime:payload.driveShare.mime||''
    });
  }
  const burnSec=typeof normalizeBurnSec==='function'?normalizeBurnSec(payload.burnSec):0;
  const burnAt=(burnSec>0&&(isMe||current===sid))?(Date.now()+burnSec*1000):null;
  const ws=typeof activeWorkspace==='function'?activeWorkspace():null;
  const myCode=(ws&&ws.kind==='cloud'?(ws.code||''):'')||(me&&me.code||'');
  const myNick=typeof currentDisplayNick==='function'?currentDisplayNick():'';
  const mentions=(GP&&typeof GP.normalizeMentions==='function')
    ?GP.normalizeMentions(payload.mentions,{group:g,authorFp:envelope.authorFp})
    :(payload.mentions||null);
  const msgText=String(payload.text||(payload.burnClip?'[阅后即焚媒体]':payload.driveShare?'[加密云盘文件]':''));
  const mentionMe=Boolean(!isMe&&GP&&typeof GP.isMessageMentioningMe==='function'&&GP.isMessageMentioningMe(g,{text:msgText,mentions,authorFp:envelope.authorFp},{myCode,myFp:me&&me.fp||'',myNick,authorFp:envelope.authorFp}));
  const mentionUnread=Boolean(mentionMe&&(current!==sid||!chatPinnedToBottom));
  const msgObj={
    who:isMe?'me':'them',
    from:isMe?undefined:senderNick,
    authorFp:envelope.authorFp,
    text:msgText,
    ...(mentions?{mentions}:{}),
    ...(mentionMe?{mentionMe:true,mentionUnread}:{}),
    t:tStr,
    ts:evTs,
    mid:envelope.mid,
    read:isMe||current===sid,
    receipt:isMe?'delivered':undefined,
    replyTo:payload.replyTo||null,
    burnClip:payload.burnClip||null,
    driveShare:payload.driveShare||null,
    ...(burnSec>0?{burnSec,...(burnAt?{burnAt}:{})}:{}),
    ...(isLedgerSync?{_ledgerSynced:true,_ledgerSyncAt:Date.now()}:{})
  };
  s.msgs.push(msgObj);
  if(burnAt&&typeof ensureBurnTicker==='function')ensureBurnTicker();
  if(deferCommit)return {added:true,msg:msgObj,burnAt};
  s.msgs.sort((a,b)=>(Number(a.ts||0)-Number(b.ts||0))||String(a.mid||'').localeCompare(String(b.mid||'')));
  s.lastT=Math.max(Number(s.lastT||0),evTs);
  if(!isMe&&current!==sid)s.unread=(Number(s.unread)||0)+1;
  if(!isMe&&!isLedgerSync){
    triggerDesktopIncomingAlert({
      chatId:sid,
      friend:g,
      title:g.name||'群聊消息',
      preview:senderNick+': '+msgText,
      mentionMe,
      mentionAll:Boolean(mentions&&mentions.all),
      isGroup:true
    });
  }
  return {added:true,msg:msgObj,burnAt};
}
// 群账本补录批处理：整批按 mid 去重 → 逐条解密（deferCommit）→ 一次排序/一次落盘/单帧渲染
async function ingestSealedGroupEnvelopeBatch(g,envelopes,{isLedgerSync=true}={}){
  if(!g||!Array.isArray(envelopes)||!envelopes.length)return 0;
  const sid=friendId(g);
  const s=sessions[sid]||(sessions[sid]={unread:0,lastT:Date.now(),msgs:[]});
  // 仅做批内去重；已存在的 mid 仍交给 ingest 合并 ledgerEvents 后返回 added:false，保证账本收敛不丢事件
  const seen=new Set();
  let added=0,addedUnread=0,needBurn=false,recalled=false,announcementApplied=false,maxTs=0;
  let latestAlertMsg=null,mentionAlertMsg=null;
  for(const env of envelopes){
    const mid=env&&env.mid;
    if(!mid||seen.has(mid))continue;
    seen.add(mid);
    const r=await ingestSealedGroupEnvelope(g,env,{isLedgerSync,deferCommit:true});
    if(r&&r.added){
      added++;
      const msg=r.msg;
      if(msg&&Number(msg.ts)>maxTs)maxTs=Number(msg.ts);
      if(msg&&msg.who!=='me'&&current!==sid)addedUnread++;
      if(msg&&msg.who!=='me'){
        latestAlertMsg=msg;
        if(msg.mentionMe)mentionAlertMsg=msg;
      }
      if(r.burnAt)needBurn=true;
    }else if(r&&r.recalled){recalled=true;}
    else if(r&&r.announcementApplied){announcementApplied=true;}
    else seen.delete(mid); // 解密失败/拒收：允许后续重试
  }
  if(!added&&!recalled&&!announcementApplied)return 0;
  if(added){
    (s.msgs||[]).sort((a,b)=>(Number(a.ts||0)-Number(b.ts||0))||String(a.mid||'').localeCompare(String(b.mid||'')));
    if(maxTs)s.lastT=Math.max(Number(s.lastT||0),maxTs);
    if(addedUnread)s.unread=(Number(s.unread)||0)+addedUnread;
    if(needBurn&&typeof ensureBurnTicker==='function')ensureBurnTicker();
  }
  persistState();
  renderSessions();
  if(current===sid){
    renderMessages({scrollMode:'incoming'});
    if(added&&isLedgerSync)showLedgerSyncPill(g,added);
    if(added&&!isLedgerSync&&!isDemoFriend(g)&&typeof emitDesktopSelfReadSync==='function'){
      emitDesktopSelfReadSync(activeWorkspace(),g,s,[]);
    }
  }
  if(!isLedgerSync&&added){
    const alertMsg=mentionAlertMsg||latestAlertMsg;
    if(alertMsg){
      triggerDesktopIncomingAlert({
        chatId:sid,
        friend:g,
        title:g.name||'群聊消息',
        preview:(alertMsg.from?alertMsg.from+': ':'')+(alertMsg.text||''),
        mentionMe:Boolean(alertMsg.mentionMe),
        mentionAll:Boolean(alertMsg.mentions&&alertMsg.mentions.all),
        isGroup:true
      });
    }
  }
  return added;
}
async function syncGroupLedger(g,{force=false}={}){
  const GP=window.CFWGroupProtocol;
  const MC=window.CFWModClient;
  if(!g||!GP||g.disbanded||!me||!me.fp)return 0;
  normalizeDesktopGroup(g);
  if(!GP.getMemberRole(g,me.fp))return 0;
  const meeting=GP.computeMeetingState(g,{
    onlineFps:getOnlinePeerFpSet(),
    cloudLedgerAvailable:hasActiveMod('offline-mailbox'),
    myFp:me.fp
  });
  // 1. 云端密文账本模式：自动从 offline-mailbox 拉取增量密文事件
  if(meeting.mode==='cloud'&&MC&&typeof MC.groupLedgerPull==='function'&&g.ledgerToken){
    try{
      const tok=await ensureDesktopSessionToken();
      const res=await MC.groupLedgerPull(API,tok,g.ledgerToken,{groupId:g.groupId,after:Number(g.cloudSeq||0),limit:100});
      if(res&&res.ok&&Array.isArray(res.events)&&res.events.length){
        let maxSeq=Number(g.cloudSeq||0);
        const batch=res.events.map(ev=>{
          if(Number(ev.seq)>maxSeq)maxSeq=Number(ev.seq);
          return {
            v:1,
            gid:g.groupId,
            mid:ev.eventId||ev.mid,
            authorFp:ev.authorFp,
            ts:Number(ev.ts)||Date.now(),
            kind:ev.kind||'msg',
            cipher:ev.cipher,
            iv:ev.iv,
            heads:ev.heads||{}
          };
        });
        // 先更新 cloudSeq，令批处理的唯一一次 persistState 一并落盘
        g.cloudSeq=Math.max(maxSeq,Number(res.nextSeq||0));
        return await ingestSealedGroupEnvelopeBatch(g,batch,{isLedgerSync:true});
      }
    }catch{}
    return 0;
  }
  // 2. 梁山会议多主持收敛模式
  if(meeting.mode==='meeting'){
    const otherHosts=(meeting.onlineHosts||[]).filter(fp=>fp&&fp!==me.fp);
    if(!otherHosts.length)return 0;
    const digest=GP.buildLedgerDigest(g.ledgerEvents);
    const selfIsHost=GP.isHostRole(g,me.fp);
    if(selfIsHost){
      for(const hfp of otherHosts){
        if(!force&&hostSyncScheduler&&!hostSyncScheduler.canSync(g.groupId,hfp))continue;
        if(hostSyncScheduler)hostSyncScheduler.markSynced(g.groupId,hfp);
        sendGroupDirectOrRelay(g,hfp,{t:'g-host-sync-head',gid:g.groupId,digest}).catch(()=>{});
      }
    }else{
      const preferred=otherHosts.find(fp=>fp===g.ownerFp)
        ||otherHosts.find(fp=>Array.isArray(g.admins)&&g.admins.includes(fp))
        ||otherHosts[0];
      if(preferred&&(force||!hostSyncScheduler||hostSyncScheduler.canSync(g.groupId,preferred))){
        if(hostSyncScheduler)hostSyncScheduler.markSynced(g.groupId,preferred);
        sendGroupDirectOrRelay(g,preferred,{t:'g-host-sync-head',gid:g.groupId,digest}).catch(()=>{});
      }
    }
  }
  return 0;
}
function syncCurrentGroupIfAny(opts={}){
  const curF=current?friend(current):null;
  if(curF&&curF.group)syncGroupLedger(curF,opts).catch(()=>{});
}
function triggerManualGroupSync(){
  const curF=current?friend(current):null;
  if(!curF||!curF.group)return;
  if(hostSyncScheduler)hostSyncScheduler.reset(curF.groupId);
  syncGroupLedger(curF,{force:true}).then(n=>{
    toast(n>0?`已从账本补录 ${n} 条记录`:'已发起账本同步请求','ok');
  }).catch(()=>{});
}

/* ---------- 5. 统一群协议入站帧处理（支持非 1v1 好友群成员） ---------- */
async function handleDesktopGroupProtocolFrame(fp,obj,ctx){
  const GP=window.CFWGroupProtocol;
  if(!obj||typeof obj!=='object')return;
  if(fp)groupRosterPresence[fp]=true;

  if(obj.t==='g-invite'&&obj.group&&obj.group.name){
    const targetId=obj.group.groupId||obj.group.gid||obj.group.name;
    const exists=findGroupByGid(targetId);
    const queued=groupInvites.find(x=>(x.group.groupId||x.group.name)===targetId);
    if(!exists&&!queued){
      groupInvites.push({fromFp:fp,group:obj.group});
      showNextGroupInvite();
    }
    return;
  }

  if(obj.t==='g-join'){
    const g=findGroupByGid(obj.gid||obj.groupName);
    if(!g||!GP)return;
    if(!GP.canManageGroup(g,me&&me.fp||''))return;
    // 群主/管理员二次强校验群验证码 vc
    const enteredVc=String(obj.vc||'').replace(/\s/g,'');
    const expectedVc=String(g.vc||'').replace(/\s/g,'');
    if(expectedVc&&enteredVc!==expectedVc){
      console.warn('[group] rejected g-join with invalid vc from',fp);
      return;
    }
    const peerFriend=friends.find(x=>x&&!x.group&&x.fp===fp);
    const mNick=String(obj.member||(peerFriend&&(peerFriend.cloudNick||peerFriend.name))||'成员').slice(0,32);
    const mCode=String(obj.memberCode||(peerFriend&&peerFriend.code)||resolveRosterPeerCode(g,fp)||'');
    const mPub=obj.memberPub||(peerFriend&&peerFriend.pub)||resolveRosterPeerPub(g,fp)||null;
    const res=GP.addGroupMember(g,me.fp,{fp,code:mCode,nick:mNick,pub:mPub});
    if(!res.ok)return;
    applyGroupStateInPlace(g,res.group);
    syncDesktopWorkspacePeers();
    renderSessions();
    if(current===friendId(g))renderBadge();
    if($('m-group-manage')&&!$('m-group-manage').classList.contains('hidden'))renderGroupManageModal();
    persistState();
    await broadcastGroupMeta(g);
    toast(mNick+' 加入了群聊「'+g.name+'」','ok');
    return;
  }

  if(obj.t==='g-meta'&&obj.gid){
    if(!GP)return;
    const localG=findGroupByGid(obj.gid);
    const bootstrapTarget=(localG&&Number(localG.rev||0)===0)?null:localG;
    const applied=GP.applyGroupMeta(bootstrapTarget||null,obj,fp,me&&me.fp||'');
    if(!applied||!applied.applied)return;
    let g=localG;
    if(!g){
      g=Object.assign(applied.group,{
        group:true,fp:applied.group.groupId,ip:'—',lastSeen:'现在在线',online:true,mode:'relay',avatar:'whale',
        members:[],memberFps:[],ledgerEvents:[]
      });
      g.sid=friendId(g);
      friends.push(g);
      sessions[g.sid]=sessions[g.sid]||{unread:0,lastT:Date.now(),msgs:[]};
      normalizeDesktopGroup(g);
      if(!applied.kickedSelf&&typeof ensureDesktopGroupWelcomeCard==='function'){
        ensureDesktopGroupWelcomeCard(g);
      }
    }else{
      const prevRev=Number(g.rev||0);
      applyGroupStateInPlace(g,applied.group);
      if(prevRev===0&&!applied.kickedSelf&&typeof ensureDesktopGroupWelcomeCard==='function'){
        ensureDesktopGroupWelcomeCard(g);
      }
    }
    syncDesktopWorkspacePeers();
    if(applied.becameHost){
      toast('你已被委任为本群主持人：开会期间将向群成员公开直连入口并同步近期 200 条加密账本，可在群设置随时退出主持','ok');
    }
    if(applied.kickedSelf){
      g.kicked=true;
      toast('你已被移出群聊「'+g.name+'」','err');
    }
    if(applied.disbanded){
      toast('群聊「'+g.name+'」已被群主解散','err');
    }
    renderSessions();
    if(current===friendId(g)){
      $('peerName').textContent=g.name;
      renderChatHeaderSub();
      renderBadge();
      if(typeof renderGroupAnnouncementBar==='function')renderGroupAnnouncementBar();
      renderMessages();
    }
    if($('m-group-manage')&&!$('m-group-manage').classList.contains('hidden'))renderGroupManageModal();
    persistState();
    if(!applied.kickedSelf&&!applied.disbanded){
      syncGroupLedger(g,{force:false}).catch(()=>{});
    }
    return;
  }

  if(obj.t==='g-sealed'&&obj.env){
    const g=findGroupByGid(obj.env.gid||obj.gid);
    if(!g)return;
    const res=await ingestSealedGroupEnvelope(g,obj.env,{isLedgerSync:false});
    if(res&&(res.added||res.recalled)){
      persistState();
      renderSessions();
      if(current===friendId(g))renderMessages({scrollMode:'incoming'});
    }
    return;
  }

  if(obj.t==='g-recall'||(obj.t==='msg-recall'&&obj.gid)){
    const g=findGroupByGid(obj.gid);
    if(!g)return;
    const targetMid=String(obj.targetMid||obj.id||'');
    if(!targetMid)return;
    const sid=friendId(g);
    const s=sessions[sid];
    const target=s&&(s.msgs||[]).find(m=>m&&m.mid===targetMid);
    if(target&&!target.recall){
      const canRecall=(target.authorFp&&target.authorFp===fp)||(GP&&GP.canManageGroup(g,fp))||!target.authorFp;
      if(canRecall){
        target.recall=true;target.text='';target.img=null;target.audio=null;target.file=null;target.fileData=null;target.attachment=null;target.burnClip=null;target.driveShare=null;
        persistState();
        if(current===sid)renderMessages();
        renderSessions();
      }
    }
    return;
  }

  if(obj.t==='g-host-sync-head'&&obj.gid&&GP){
    const g=findGroupByGid(obj.gid);
    if(!g||g.disbanded||!g.roster||!g.roster[fp])return;
    const remoteMids=(obj.digest&&Array.isArray(obj.digest.mids))?obj.digest.mids:[];
    const selfIsHost=GP.isHostRole(g,me&&me.fp||'');
    const peerIsHost=GP.isHostRole(g,fp);
    // 1. 拉取我缺失的（对端是主持人时）
    if(peerIsHost){
      const missingForMe=GP.computeMissingMids(g.ledgerEvents,remoteMids);
      if(missingForMe.length){
        sendGroupDirectOrRelay(g,fp,{t:'g-host-sync-req',gid:g.groupId,mids:missingForMe.slice(0,GP.MAX_SYNC_BATCH)}).catch(()=>{});
      }
    }
    // 2. 如果我是主持人，主动把对端缺失的密文信封补推给对端
    if(selfIsHost){
      const remoteSet=new Set(remoteMids);
      const myDigest=GP.buildLedgerDigest(g.ledgerEvents);
      const missingForPeer=myDigest.mids.filter(mid=>!remoteSet.has(mid));
      if(missingForPeer.length){
        const batch=GP.selectEventsByMids(g.ledgerEvents,missingForPeer,GP.MAX_SYNC_BATCH);
        if(batch.length){
          sendGroupDirectOrRelay(g,fp,{t:'g-host-sync-patch',gid:g.groupId,events:batch}).catch(()=>{});
        }
      }
    }
    return;
  }

  if(obj.t==='g-host-sync-req'&&obj.gid&&GP){
    const g=findGroupByGid(obj.gid);
    if(!g||g.disbanded||!g.roster||!g.roster[fp])return;
    if(!GP.isHostRole(g,me&&me.fp||''))return;
    const batch=GP.selectEventsByMids(g.ledgerEvents,Array.isArray(obj.mids)?obj.mids:[],GP.MAX_SYNC_BATCH);
    if(batch.length){
      sendGroupDirectOrRelay(g,fp,{t:'g-host-sync-patch',gid:g.groupId,events:batch}).catch(()=>{});
    }
    return;
  }

  if(obj.t==='g-host-sync-patch'&&obj.gid&&Array.isArray(obj.events)){
    const g=findGroupByGid(obj.gid);
    if(!g||g.disbanded)return;
    await ingestSealedGroupEnvelopeBatch(g,obj.events,{isLedgerSync:true});
    return;
  }

  if(obj.t==='g-members'){
    const g=findGroupByGid(obj.gid);
    const myGroupNick=currentDisplayNick();
    if(g&&(!g.ownerFp||g.ownerFp===fp)){
      g.members=(obj.members||[]).filter(m=>m!==myGroupNick);
      if(Array.isArray(obj.memberFps))g.memberFps=obj.memberFps.filter(x=>x&&x!==me.fp);
      normalizeDesktopGroup(g);
      renderSessions();if(current===friendId(g))renderBadge();if(currentPage==='contacts')renderContactsPage();persistState();
    }
    return;
  }

  if(obj.t==='g-leave'&&(obj.gid||obj.groupName)){
    const g=findGroupByGid(obj.gid||obj.groupName);
    if(!g)return;
    const mName=String(obj.member||(g.roster&&g.roster[fp]&&g.roster[fp].nick)||fpToName(fp)||'成员').slice(0,32);
    if(GP&&GP.canManageGroup(g,me&&me.fp||'')){
      const res=GP.removeGroupMember(g,fp,fp);
      if(res.ok){
        const oldTok=g.ledgerToken;
        applyGroupStateInPlace(g,res.group);
        if(res.tokenRotated&&oldTok&&g.ledgerToken&&window.CFWModClient){
          ensureDesktopSessionToken().then(tok=>CFWModClient.groupLedgerRotateToken(API,tok,{groupId:g.groupId,oldToken:oldTok,newToken:g.ledgerToken})).catch(()=>{});
        }
        await broadcastGroupMeta(g,[fp]);
      }
    }else if(g.roster&&g.roster[fp]){
      delete g.roster[fp];
      g.admins=(g.admins||[]).filter(x=>x!==fp);
      g.hosts=(g.hosts||[]).filter(x=>x!==fp);
      syncLegacyGroupArrays(g);
    }
    renderSessions();if(current===friendId(g))renderBadge();if(currentPage==='contacts')renderContactsPage();persistState();
    toast('「'+mName+'」退出了群聊「'+g.name+'」');
    return;
  }

  if(obj.t==='gmsg'){
    const g=findGroupByGid(obj.gid);
    const gid=g?friendId(g):sessionKey(obj.gid);
    const gs=sessions[gid];
    if(gs){
      if(obj.id&&(gs.msgs||[]).some(x=>x&&x.mid===obj.id))return;
      const ws=typeof activeWorkspace==='function'?activeWorkspace():null;
      const myCode=(ws&&ws.kind==='cloud'?(ws.code||''):'')||(me&&me.code||'');
      const myNick=typeof currentDisplayNick==='function'?currentDisplayNick():'';
      const mentions=(GP&&typeof GP.normalizeMentions==='function')?GP.normalizeMentions(obj.mentions,{group:g,authorFp:fp}):(obj.mentions||null);
      const mentionMe=Boolean(g&&GP&&typeof GP.isMessageMentioningMe==='function'&&GP.isMessageMentioningMe(g,{text:String(obj.text||''),mentions,authorFp:fp},{myCode,myFp:me&&me.fp||'',myNick,authorFp:fp}));
      const mentionUnread=Boolean(mentionMe&&(current!==gid||!chatPinnedToBottom));
      pushMsg(gid,'them',obj.text,obj.from,{...(obj.id?{mid:obj.id}:{}),...(obj.ts?{ts:obj.ts}:{}),...(obj.replyTo?{replyTo:obj.replyTo}:{}),...(mentions?{mentions}:{}),...(mentionMe?{mentionMe:true,mentionUnread}:{}),authorFp:fp});
    }
  }
}

/* ---------- 6. 群聊管理与梁山角色弹窗 (#m-group-manage) ---------- */
function getCurrentGroup(){
  const f=current?friend(current):null;
  if(!f||!f.group)return null;
  normalizeDesktopGroup(f);
  return f;
}
function openGroupManageModal(){
  const g=getCurrentGroup();
  if(!g){toast('请先打开一个群聊会话','err');return;}
  renderGroupManageModal();
  openModal('m-group-manage');
}
function copyCurrentGroupVc(){
  const g=getCurrentGroup();
  if(g&&g.vc)copyText(g.vc);
}
function copyCurrentGroupId(){
  const g=getCurrentGroup();
  if(g&&g.groupId)copyText(g.groupId);
}
function renderGroupManageModal(){
  const g=getCurrentGroup();
  const GP=window.CFWGroupProtocol;
  if(!g||!GP)return;
  const myFp=me&&me.fp||'';
  const myRole=GP.getMemberRole(g,myFp);
  const isOwner=myRole==='owner';
  const canManage=GP.canManageGroup(g,myFp)&&!g.disbanded;
  const onlineSet=getOnlinePeerFpSet();
  const hasOfflineMod=hasActiveMod('offline-mailbox');
  const meeting=GP.computeMeetingState(g,{onlineFps:onlineSet,cloudLedgerAvailable:hasOfflineMod,myFp});

  const statusEl=$('gmMeetingStatus');
  if(statusEl){
    statusEl.className='grp-meeting-pill '+(meeting.muted?'muted':meeting.mode);
    statusEl.textContent=formatMeetingPillLabel(meeting);
  }
  if($('gmVcText'))$('gmVcText').textContent=g.vc||'—';
  if($('gmGidText'))$('gmGidText').textContent=g.groupId||'—';
  const nameInp=$('gmNameInput'),annInp=$('gmAnnouncementInput'),welInp=$('gmWelcomeInput');
  if(nameInp){nameInp.value=g.name||'';nameInp.disabled=!canManage;}
  if(annInp){annInp.value=g.announcement||'';annInp.disabled=!canManage;}
  if(welInp){welInp.value=g.welcomeText||'';welInp.disabled=!canManage;}
  const saveRow=$('gmSaveRow');
  if(saveRow)saveRow.classList.toggle('hidden',!canManage&&g.disbanded);
  const gmMuteMode=getDesktopSessionMuteMode(g);
  document.querySelectorAll('#gmMuteModeBox [data-gm-mute-mode]').forEach(btn=>{
    const m=btn.getAttribute('data-gm-mute-mode');
    btn.classList.toggle('active',m===gmMuteMode);
    btn.setAttribute('aria-checked',m===gmMuteMode?'true':'false');
  });
  if($('gmMuteModeLabel'))$('gmMuteModeLabel').textContent=tDesk('group.notifyModeTitle','群消息提醒')+'（本地）';
  if($('gmMuteModeHint')){
    $('gmMuteModeHint').textContent=gmMuteMode==='mentions_only'
      ?tDesk('group.notifyMentionsOnlyDesc','普通消息静默不打扰，被 @我 或 @所有人 时仍穿透强提醒')
      :(gmMuteMode==='none'
        ?tDesk('group.notifyNoneDesc','屏蔽全部群消息通知，包括 @我 与 @所有人')
        :tDesk('group.notifyAllDesc','所有新消息均弹出通知并响铃'));
  }

  // 云端密文账本切换（仅云端工作区且服务器启用 offline-mailbox 时展示）
  const cloudBox=$('gmCloudLedgerBox');
  const cloudBtn=$('gmCloudLedgerToggleBtn');
  const cloudDesc=$('gmCloudLedgerDesc');
  if(cloudBox){
    const ws=activeWorkspace();
    const showCloud=Boolean(ws&&ws.kind==='cloud'&&hasOfflineMod&&!g.disbanded);
    cloudBox.classList.toggle('hidden',!showCloud);
    if(showCloud){
      const isCloudMode=g.ledgerMode==='cloud';
      if(cloudDesc){
        cloudDesc.textContent=isCloudMode
          ?'当前已开启云端密文账本：24h 可发言，离线成员上线自动补录，踢人自动轮换令牌。'
          :'当前为主持人同步模式（零云端留存）：可由群主切换为云端密文账本以支持 24h 在线。';
      }
      if(cloudBtn){
        cloudBtn.textContent=isCloudMode?'切回主持人同步':'开启云端账本';
        cloudBtn.disabled=!isOwner;
        cloudBtn.title=isOwner?'仅群主可切换账本模式':'仅群主可修改账本模式';
      }
    }
  }

  // 邀请好友下拉框
  const invBox=$('gmInviteBox'),invSel=$('gmInviteSelect');
  if(invBox&&invSel){
    const candidates=(friends||[]).filter(f=>f&&f.real&&!f.group&&!f.selfDevice&&f.fp&&(!g.roster||!g.roster[f.fp]));
    invBox.classList.toggle('hidden',!canManage);
    if(canManage){
      invSel.innerHTML=candidates.length
        ?candidates.map(f=>`<option value="${esc(f.fp)}">${esc(f.cloudNick||f.localNick||f.name)} ${f.online?'(在线)':'(离线)'}</option>`).join('')
        :'<option value="">暂无可邀请的其他好友</option>';
      invSel.disabled=!candidates.length;
    }
  }

  // 完整成员名册与梁山角色操作
  const rosterEl=$('gmRosterList');
  const rosterEntries=g.roster?Object.values(g.roster):[];
  const roleOrder={owner:0,admin:1,host:2,member:3};
  rosterEntries.sort((a,b)=>(roleOrder[GP.getMemberRole(g,a.fp)]??9)-(roleOrder[GP.getMemberRole(g,b.fp)]??9));
  const adminCount=(g.admins||[]).length;
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  if($('gmRosterLabel')){
    $('gmRosterLabel').textContent=isEn
      ?`Members & Roles (${rosterEntries.length} total · Admins ${adminCount}/${GP.MAX_ADMINS})`
      :`群成员与角色（共 ${rosterEntries.length} 人 · 管理员 ${adminCount}/${GP.MAX_ADMINS}）`;
  }
  if(rosterEl){
    rosterEl.innerHTML=rosterEntries.map(rec=>{
      const rfp=rec.fp;
      const isMe=rfp===myFp;
      const role=GP.getMemberRole(g,rfp);
      const on=isMe||onlineSet.has(rfp);
      const label=isMe?(currentDisplayNick()+(isEn?' (Me)':'（我）')):(rec.nick||fpToName(rfp)||rfp.slice(0,10));
      const badgeHtml=role==='owner'
        ?`<span class="grp-role-badge owner">👑 ${esc(tDesk('group.roleOwner','群主'))}</span>`
        :role==='admin'
          ?`<span class="grp-role-badge admin">🛡️ ${esc(tDesk('group.roleAdmin','管理员'))} (≤3)</span>`
          :role==='host'
            ?`<span class="grp-role-badge host">🎙️ ${esc(tDesk('group.roleHost','主持人'))}</span>`
            :`<span class="grp-role-badge member">${esc(tDesk('group.roleMember','成员'))}</span>`;
      const muteInfo=typeof GP.isMemberMuted==='function'?GP.isMemberMuted(g,rfp):{muted:false,until:null,remainingSec:0};
      let muteBadgeHtml='';
      if(muteInfo.muted){
        const untilHint=muteInfo.until>0?(' · '+new Date(muteInfo.until).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})):(isEn?' · ∞':' · 永久');
        muteBadgeHtml=`<span class="mute-pill">🔇 ${esc(tDesk('group.mutedBadge','已禁言'))}${esc(untilHint)}</span>`;
      }
      const canMuteTarget=!g.disbanded&&!isMe&&((isOwner&&role!=='owner')||(myRole==='admin'&&role!=='owner'&&role!=='admin'));
      const ops=[];
      if(!g.disbanded){
        if(isOwner&&!isMe){
          const wantAdm=role!=='admin';
          ops.push(`<button class="btn-mini" type="button" onclick="toggleGroupMemberAdmin('${esc(rfp)}',${wantAdm})">${esc(wantAdm?(isEn?'Make Admin':'设为管理'):(isEn?'Revoke Admin':'撤销管理'))}</button>`);
        }
        if(canManage&&!isMe&&role!=='owner'&&role!=='admin'){
          const wantHost=role!=='host';
          ops.push(`<button class="btn-mini" type="button" onclick="toggleGroupMemberHost('${esc(rfp)}',${wantHost})">${esc(wantHost?(isEn?'Set Host':'委任主持'):(isEn?'Unset Host':'撤销主持'))}</button>`);
        }
        if(canMuteTarget){
          if(muteInfo.muted){
            ops.push(`<button class="btn-mini acc" type="button" onclick="setDesktopGroupMute('${esc(g.groupId)}','${esc(rfp)}',null)">${esc(tDesk('group.unmute','解除禁言'))}</button>`);
          }else{
            ops.push(`<span class="gm-mute-btns">`
              +`<button class="btn-mini" type="button" title="${esc(tDesk('group.mute10m','禁言 10 分钟'))}" onclick="setDesktopGroupMute('${esc(g.groupId)}','${esc(rfp)}',600)">${esc(isEn?'10m':'10 分钟')}</button>`
              +`<button class="btn-mini" type="button" title="${esc(tDesk('group.mute1h','禁言 1 小时'))}" onclick="setDesktopGroupMute('${esc(g.groupId)}','${esc(rfp)}',3600)">${esc(isEn?'1h':'1 小时')}</button>`
              +`<button class="btn-mini danger" type="button" title="${esc(tDesk('group.muteForever','永久禁言'))}" onclick="setDesktopGroupMute('${esc(g.groupId)}','${esc(rfp)}',0)">${esc(isEn?'Forever':'永久')}</button>`
              +`</span>`);
          }
        }
        if(isMe&&role==='host'){
          ops.push(`<button class="btn-mini" type="button" onclick="stepDownGroupHost()">${esc(tDesk('group.stepDownHost','退出主持'))}</button>`);
        }
        if(!isMe&&((isOwner)||(myRole==='admin'&&role!=='owner'&&role!=='admin'))){
          ops.push(`<button class="btn-mini danger" type="button" onclick="kickGroupMember('${esc(rfp)}')">${esc(tDesk('group.kick','移出'))}</button>`);
        }
      }
      return `<div class="gm-roster-row">
        <span class="dot ${on?'on':''}" title="${esc(on?tDesk('common.online','在线'):tDesk('common.offline','离线'))}"></span>
        <div class="gm-roster-meta">
          <div class="gm-roster-name"><span>${esc(label)}</span>${badgeHtml}${muteBadgeHtml}</div>
          <div class="gm-roster-sub">${esc(rfp.slice(0,17))}…</div>
        </div>
        <div class="gm-roster-ops">${ops.join('')}</div>
      </div>`;
    }).join('')||'<div class="hint mut">暂无成员</div>';
  }

  // 底部按钮：退出群聊 / 群主解散群聊
  const foot=$('gmFooterActions');
  if(foot){
    const btns=[];
    if(myRole==='host'&&!g.disbanded){
      btns.push(`<button class="btn-ghost" type="button" onclick="stepDownGroupHost()">${esc(tDesk('group.stepDownHost','自愿退出主持人'))}</button>`);
    }
    if(!isOwner&&myRole&&!g.disbanded){
      btns.push(`<button class="btn-mini danger" type="button" onclick="leaveCurrentGroup()">${esc(isEn?'Leave Group':'退出群聊')}</button>`);
    }
    if(isOwner&&!g.disbanded){
      btns.push(`<button class="btn-mini danger" type="button" onclick="disbandCurrentGroup()">${esc(tDesk('group.disband','解散群聊'))}</button>`);
    }
    btns.push(`<button class="btn-ghost" type="button" onclick="closeModal('m-group-manage')">${esc(tDesk('common.close','关闭'))}</button>`);
    foot.innerHTML=btns.join('');
  }
}
async function setDesktopGroupMute(gid,targetFp,durationSec){
  const GP=window.CFWGroupProtocol;
  const g=(gid?findGroupByGid(gid):null)||getCurrentGroup();
  if(!g||!GP||!me||!targetFp)return;
  const res=GP.setGroupMute(g,me.fp,targetFp,durationSec);
  if(!res||!res.ok){
    toast(tDesk('toast.actionFailed','操作失败：{reason}',{reason:(res&&res.error)||'forbidden'}),'err');
    return;
  }
  const nick=(g.roster&&g.roster[targetFp]&&g.roster[targetFp].nick)||fpToName(targetFp)||targetFp.slice(0,8);
  applyGroupStateInPlace(g,res.group);
  renderBadge();
  renderGroupMeetingBar();
  renderGroupManageModal();
  persistState();
  await broadcastGroupMeta(g);
  if(res.muted){
    toast(tDesk('group.muteSuccess','已对 {name} 设置禁言',{name:nick}),'ok');
  }else{
    toast(tDesk('group.unmuteSuccess','已解除 {name} 的禁言',{name:nick}),'ok');
  }
}
async function saveGroupManageInfo(){
  const g=getCurrentGroup(),GP=window.CFWGroupProtocol;
  if(!g||!GP)return;
  const name=($('gmNameInput')?.value||'').trim();
  const announcement=($('gmAnnouncementInput')?.value||'').trim();
  const welcomeText=($('gmWelcomeInput')?.value||'').trim();
  const prevAnn=String(g.announcement||'');
  const prevWelcome=String(g.welcomeText||'');
  const annOrWelcomeChanged=(announcement!==prevAnn)||(welcomeText!==prevWelcome);
  let changed=false;
  let annEvent=null;
  if(name!==String(g.name||'')){
    const nameRes=GP.updateGroupMetaInfo(g,me.fp,{name});
    if(!nameRes.ok){toast('保存失败：'+(nameRes.error==='invalid_group_name'?'群名称需 1–32 字':nameRes.error),'err');return;}
    applyGroupStateInPlace(g,nameRes.group);
    changed=true;
  }
  if(annOrWelcomeChanged&&typeof GP.createGroupAnnouncementEvent==='function'){
    const annRes=GP.createGroupAnnouncementEvent(g,me.fp,{
      text:announcement,
      welcomeText,
      pinned:Boolean(announcement),
      authorCode:me.code||'',
      authorNick:currentDisplayNick()
    });
    if(!annRes.ok){toast('保存失败：'+annRes.error,'err');return;}
    applyGroupStateInPlace(g,annRes.group);
    annEvent=annRes.event;
    changed=true;
  }else if(annOrWelcomeChanged){
    const res=GP.updateGroupMetaInfo(g,me.fp,{announcement,welcomeText});
    if(!res.ok){toast('保存失败：'+res.error,'err');return;}
    if(res.changed){applyGroupStateInPlace(g,res.group);changed=true;}
  }
  if(!changed){toast('群名称与公告未变化');return;}
  const sid=friendId(g);
  const s=sessions[sid]||(sessions[sid]={unread:0,lastT:Date.now(),msgs:[]});
  const readKey=getDesktopAnnReadKey(g);
  if(readKey)s.readAnnouncementId=readKey;
  $('peerName').textContent=g.name;
  renderChatHeaderSub();renderBadge();renderSessions();renderGroupManageModal();
  if(typeof renderGroupAnnouncementBar==='function')renderGroupAnnouncementBar();
  persistState();
  if(annEvent&&typeof sendGroupSealedEvent==='function'){
    await sendGroupSealedEvent(g,{plaintextObj:annEvent,kind:'group-announcement',mid:annEvent.id,ts:annEvent.updatedAt}).catch(()=>{});
  }
  await broadcastGroupMeta(g);
  toast('已保存并同步群资料','ok');
}
async function toggleGroupCloudLedger(){
  const g=getCurrentGroup(),GP=window.CFWGroupProtocol,MC=window.CFWModClient;
  if(!g||!GP)return;
  const nextMode=g.ledgerMode==='cloud'?'meeting':'cloud';
  const res=GP.updateGroupMetaInfo(g,me.fp,{ledgerMode:nextMode});
  if(!res.ok){toast('仅群主可切换账本模式','err');return;}
  applyGroupStateInPlace(g,res.group);
  if(g.ledgerMode==='cloud'&&g.ledgerToken&&MC&&typeof MC.groupLedgerInit==='function'){
    const tok=await ensureDesktopSessionToken();
    await MC.groupLedgerInit(API,tok,{groupId:g.groupId,ledgerToken:g.ledgerToken}).catch(()=>{});
  }
  renderBadge();renderGroupManageModal();persistState();
  await broadcastGroupMeta(g);
  toast(g.ledgerMode==='cloud'?'已切换为云端密文账本模式（24h 在线）':'已切回主持人同步本地模式','ok');
}
function inviteSelectedFriendToGroup(){
  const g=getCurrentGroup();
  const sel=$('gmInviteSelect');
  const fp=sel&&sel.value?sel.value:'';
  if(!g||!fp){toast('没有可邀请的好友','err');return;}
  sendInvite(fp,g.groupId);
}
async function toggleGroupMemberAdmin(targetFp,wantAdmin){
  const g=getCurrentGroup(),GP=window.CFWGroupProtocol;
  if(!g||!GP)return;
  const res=GP.setGroupAdmin(g,me.fp,targetFp,wantAdmin);
  if(!res.ok){
    toast(res.error==='max_admins_reached'?`最多只能任命 ${GP.MAX_ADMINS} 位管理员`:'操作失败：'+res.error,'err');
    return;
  }
  applyGroupStateInPlace(g,res.group);
  renderBadge();renderGroupManageModal();persistState();
  await broadcastGroupMeta(g);
  toast(wantAdmin?'已任命为群管理员':'已撤销管理员身份','ok');
}
async function toggleGroupMemberHost(targetFp,wantHost){
  const g=getCurrentGroup(),GP=window.CFWGroupProtocol;
  if(!g||!GP)return;
  const res=GP.setGroupHost(g,me.fp,targetFp,wantHost);
  if(!res.ok){toast('操作失败：'+res.error,'err');return;}
  applyGroupStateInPlace(g,res.group);
  renderBadge();renderGroupManageModal();persistState();
  await broadcastGroupMeta(g);
  toast(wantHost?'已委任为本群主持人（将同步本地账本）':'已撤销主持人身份','ok');
}
async function stepDownGroupHost(){
  const g=getCurrentGroup(),GP=window.CFWGroupProtocol;
  if(!g||!GP||!me)return;
  const res=GP.setGroupHost(g,me.fp,me.fp,false);
  if(!res.ok){toast('当前无法退出主持：'+res.error,'err');return;}
  applyGroupStateInPlace(g,res.group);
  renderBadge();renderGroupManageModal();persistState();
  await broadcastGroupMeta(g);
  toast('已自愿退出本群主持人身份','ok');
}
async function kickGroupMember(targetFp){
  const g=getCurrentGroup(),GP=window.CFWGroupProtocol,MC=window.CFWModClient;
  if(!g||!GP)return;
  const nick=(g.roster&&g.roster[targetFp]&&g.roster[targetFp].nick)||targetFp.slice(0,8);
  if(!window.confirm(`确认将「${nick}」移出群聊「${g.name}」吗？`))return;
  const oldTok=g.ledgerToken;
  const res=GP.removeGroupMember(g,me.fp,targetFp);
  if(!res.ok){toast('移出失败：'+res.error,'err');return;}
  applyGroupStateInPlace(g,res.group);
  if(res.tokenRotated&&oldTok&&g.ledgerToken&&MC&&typeof MC.groupLedgerRotateToken==='function'){
    const tok=await ensureDesktopSessionToken();
    await MC.groupLedgerRotateToken(API,tok,{groupId:g.groupId,oldToken:oldTok,newToken:g.ledgerToken}).catch(()=>{});
  }
  renderBadge();renderSessions();renderGroupManageModal();persistState();
  await broadcastGroupMeta(g,[targetFp]);
  toast('已移出「'+nick+'」'+(res.tokenRotated?'并已轮换云端账本令牌':''),'ok');
}
async function leaveCurrentGroup(){
  const g=getCurrentGroup(),GP=window.CFWGroupProtocol;
  if(!g||!GP||!me)return;
  if(!window.confirm(`确定退出群聊「${g.name}」吗？`))return;
  const myNick=currentDisplayNick();
  const notifyFps=Array.from(new Set([g.ownerFp].concat(g.admins||[]).filter(fp=>fp&&fp!==me.fp)));
  notifyFps.forEach(tfp=>{
    sendControlReliable(tfp,{t:'g-leave',gid:g.groupId,groupName:g.name,member:myNick},{toCode:resolveRosterPeerCode(g,tfp),pub:resolveRosterPeerPub(g,tfp)}).catch(()=>{});
  });
  const sid=friendId(g);
  friends=friends.filter(x=>x!==g);
  delete sessions[sid];
  closeModal('m-group-manage');
  current=null;
  $('chatBox').classList.add('hidden');
  $('chatEmpty').classList.remove('hidden');
  renderSessions();persistState();
  toast('已退出群聊「'+g.name+'」');
}
async function disbandCurrentGroup(){
  const g=getCurrentGroup(),GP=window.CFWGroupProtocol;
  if(!g||!GP||!me)return;
  if(!window.confirm(`确定解散群聊「${g.name}」？解散后全体成员将无法继续发言。`))return;
  const res=GP.disbandGroup(g,me.fp);
  if(!res.ok){toast('仅群主可解散群聊','err');return;}
  applyGroupStateInPlace(g,res.group);
  renderBadge();renderSessions();renderGroupManageModal();persistState();
  await broadcastGroupMeta(g);
  toast('群聊「'+g.name+'」已解散','ok');
}

/* ---------- 7. @成员 / @Bot 输入框联想与 AI Bot 显式触发 ---------- */
function updateBotPrivacyBanner(val){
  const el=$('botPrivacyBanner');
  if(!el)return;
  const text=String(val||'').trim();
  const show=Boolean(hasActiveMod('ai-bot')&&/^@(?:bot|ai|助手)(?:\s|$)/i.test(text));
  el.classList.toggle('hidden',!show);
}
function closeDesktopMentionPopup(){
  _mentionItems=[];
  _mentionIndex=0;
  _mentionRange=null;
  const pop=$('mentionPopup');
  if(pop){pop.classList.add('hidden');pop.innerHTML='';}
}
function updateDesktopMentionPopup(){
  const inp=$('msgInput'),pop=$('mentionPopup');
  if(!inp||!pop||!current){closeDesktopMentionPopup();return;}
  const pos=inp.selectionStart??inp.value.length;
  const before=inp.value.slice(0,pos);
  const m=before.match(/(?:^|\s)@([^\s@]{0,20})$/);
  if(!m){closeDesktopMentionPopup();return;}
  const query=String(m[1]||'').toLowerCase();
  const startIdx=before.lastIndexOf('@');
  const candidates=[];
  if(hasActiveMod('ai-bot')){
    candidates.push({
      insert:'@Bot ',
      label:'Bot · AI 助手',
      hint:'仅显式 @Bot 触发 · 本条将离开端到端加密域',
      icon:'🤖',
      isBot:true
    });
  }
  const f=friend(current);
  if(f&&f.group&&f.roster){
    const GP=window.CFWGroupProtocol;
    if(GP&&typeof GP.listMentionCandidates==='function'){
      const list=GP.listMentionCandidates(f,{myFp:me&&me.fp||'',query,includeAll:true});
      list.forEach(item=>{
        if(item.isAll){
          candidates.push({
            insert:item.insert,
            label:item.label,
            hint:tDesk('group.mentionAllHint','通知全部群成员'),
            icon:'📢',
            isBot:false,
            isAll:true
          });
          return;
        }
        const roleHint=item.role==='owner'?'👑 群主':item.role==='admin'?'🛡️ 管理员':item.role==='host'?'🎙️ 主持人':'群成员';
        const hint=item.code?`${roleHint} · 路由号 ${item.code}`:roleHint;
        candidates.push({
          insert:item.insert,
          label:item.nick,
          hint,
          code:item.code||'',
          icon:item.nick.slice(0,1),
          isBot:false
        });
      });
    }else{
      Object.values(f.roster).forEach(rec=>{
        if(!rec||!rec.fp||(me&&rec.fp===me.fp))return;
        const nick=rec.nick||fpToName(rec.fp)||rec.fp.slice(0,8);
        const role=GP?GP.getMemberRole(f,rec.fp):'member';
        const roleHint=role==='owner'?'👑 群主':role==='admin'?'🛡️ 管理员':role==='host'?'🎙️ 主持人':'群成员';
        candidates.push({
          insert:'@'+nick+' ',
          label:nick,
          hint:rec.code?`${roleHint} · 路由号 ${rec.code}`:roleHint,
          code:rec.code||'',
          icon:nick.slice(0,1),
          isBot:false
        });
      });
    }
  }
  const filtered=candidates.filter(c=>!query||c.label.toLowerCase().includes(query)||c.insert.toLowerCase().includes(query)||(c.code&&String(c.code).toLowerCase().includes(query)));
  if(!filtered.length){closeDesktopMentionPopup();return;}
  _mentionItems=filtered.slice(0,8);
  _mentionIndex=Math.min(_mentionIndex,_mentionItems.length-1);
  _mentionRange={start:startIdx,end:pos};
  renderDesktopMentionPopup();
}
function getDesktopUnreadMentionList(sid=current){
  if(!sid||!sessions[sid]||!Array.isArray(sessions[sid].msgs))return [];
  const list=[];
  sessions[sid].msgs.forEach((m,i)=>{
    if(m&&!m.recall&&!m.burned&&m.mentionMe&&m.mentionUnread)list.push({m,i});
  });
  return list;
}
function updateDesktopMentionJumpBtn(){
  const btn=$('mentionJumpBtn'),cnt=$('mentionJumpCount');
  if(!btn)return;
  const list=getDesktopUnreadMentionList(current);
  const show=Boolean(current&&list.length>0);
  btn.classList.toggle('hidden',!show);
  if(cnt)cnt.textContent=list.length>1?String(list.length):'';
}
let _desktopMentionFlashTimer=null;
function jumpToNextUnreadMention(){
  if(!current||!sessions[current])return;
  const list=getDesktopUnreadMentionList(current);
  if(!list.length){updateDesktopMentionJumpBtn();return;}
  const target=list[0];
  const allMsgs=sessions[current].msgs||[];
  const winState=typeof getDesktopWindowState==='function'?getDesktopWindowState(current,allMsgs.length):null;
  const curStart=winState?winState.startIdx:0;
  if(target.i<curStart&&typeof sessionRenderWindow==='object'&&sessionRenderWindow){
    sessionRenderWindow[current]=(window.CFWChatMediaPerf&&typeof CFWChatMediaPerf.centerWindowOnIndex==='function')
      ?CFWChatMediaPerf.centerWindowOnIndex(allMsgs.length,target.i)
      :(allMsgs.length-target.i+20);
    renderMessages({scrollMode:'preserve'});
  }
  const box=$('messages');
  let rowEl=null;
  if(box&&typeof box.querySelector==='function'){
    rowEl=target.m.mid
      ?box.querySelector(`.msg[data-mid="${CSS&&CSS.escape?CSS.escape(target.m.mid):target.m.mid}"]`)
      :box.querySelector(`.msg[data-msg-idx="${target.i}"]`);
    if(!rowEl)rowEl=box.querySelector(`.msg[data-msg-idx="${target.i}"]`);
  }
  if(rowEl){
    if(typeof rowEl.scrollIntoView==='function')rowEl.scrollIntoView({behavior:desktopPrefersReducedMotion()?'auto':'smooth',block:'center'});
    rowEl.classList.remove('msg-mention-flash');
    if(!desktopPrefersReducedMotion())void rowEl.offsetWidth;
    rowEl.classList.add('msg-mention-flash');
    clearTimeout(_desktopMentionFlashTimer);
    _desktopMentionFlashTimer=setTimeout(()=>{rowEl.classList.remove('msg-mention-flash');},2200);
  }
  target.m.mentionUnread=false;
  persistState();
  renderSessions();
  updateDesktopMentionJumpBtn();
}
function renderDesktopMentionPopup(){
  const pop=$('mentionPopup');
  if(!pop||!_mentionItems.length){closeDesktopMentionPopup();return;}
  pop.innerHTML=_mentionItems.map((it,idx)=>`<button type="button" class="mention-item${idx===_mentionIndex?' sel':''}${it.isBot?' is-bot':''}" role="option" aria-selected="${idx===_mentionIndex}" onmousedown="event.preventDefault();selectDesktopMentionItem(${idx})">
    <span class="mention-badge">${esc(it.icon)}</span>
    <span class="mention-meta">
      <span class="mention-name">${esc(it.label)}</span>
      <span class="mention-hint">${esc(it.hint)}</span>
    </span>
  </button>`).join('');
  pop.classList.remove('hidden');
}
function selectDesktopMentionItem(idx){
  const inp=$('msgInput'),it=_mentionItems[idx];
  if(!inp||!it||!_mentionRange){closeDesktopMentionPopup();return;}
  const nextVal=inp.value.slice(0,_mentionRange.start)+it.insert+inp.value.slice(_mentionRange.end);
  const caret=_mentionRange.start+it.insert.length;
  inp.value=nextVal;
  inp.focus();
  try{inp.setSelectionRange(caret,caret);}catch{}
  closeDesktopMentionPopup();
  onDesktopMsgInput();
}
function handleDesktopMentionKeydown(e){
  const pop=$('mentionPopup');
  if(!pop||pop.classList.contains('hidden')||!_mentionItems.length)return false;
  if(e.key==='ArrowDown'){
    e.preventDefault();
    _mentionIndex=(_mentionIndex+1)%_mentionItems.length;
    renderDesktopMentionPopup();
    return true;
  }
  if(e.key==='ArrowUp'){
    e.preventDefault();
    _mentionIndex=(_mentionIndex-1+_mentionItems.length)%_mentionItems.length;
    renderDesktopMentionPopup();
    return true;
  }
  if(e.key==='Enter'||e.key==='Tab'){
    e.preventDefault();
    selectDesktopMentionItem(_mentionIndex);
    return true;
  }
  if(e.key==='Escape'){
    e.preventDefault();
    closeDesktopMentionPopup();
    return true;
  }
  return false;
}
async function triggerDesktopAiBot(promptText,{mode='group',group=null,sessionId=null}={}){
  const MC=window.CFWModClient;
  const sid=sessionId||current;
  if(!MC||!sid||!hasActiveMod('ai-bot'))return;
  try{
    const tok=await ensureDesktopSessionToken();
    const res=await MC.askBot(API,tok,{
      mode,
      prompt:promptText,
      senderNick:currentDisplayNick()
    });
    if(!res||!res.ok){
      toast('AI Bot 响应失败：'+(res&&(res.reason||res.error)||'服务暂不可用'),'err');
      return;
    }
    const reply=String(res.reply||res.answer||res.text||'（AI Bot 返回空内容）');
    const botLabel='🤖 '+(res.botName||'AI 助手');
    pushMsg(sid,'them',reply,botLabel,{mid:'bot:'+Date.now(),ts:Date.now(),isBotReply:true});
    persistState();
  }catch(err){
    toast('AI Bot 请求失败：'+(err&&err.message||err),'err');
  }
}

/* ---------- 8. 加密云盘 Modal (cloud-drive · AES-256-GCM) ---------- */
function isSafeDriveFileKey(fileId){
  const s=String(fileId||'');
  return !!s&&s.length<=256&&!['__proto__','prototype','constructor'].includes(s);
}
function sanitizeDriveKeyMap(raw){
  const out={};
  if(!raw||typeof raw!=='object')return out;
  Object.keys(raw).forEach(fileId=>{
    if(!isSafeDriveFileKey(fileId))return;
    const info=raw[fileId];
    if(!info||typeof info!=='object'||typeof info.keyB64!=='string'||!info.keyB64)return;
    out[String(fileId)]={keyB64:String(info.keyB64),ivB64:String(info.ivB64||''),name:String(info.name||''),mime:String(info.mime||'')};
  });
  return out;
}
function loadCloudDriveKeys(){
  if(_cloudDriveKeysCache&&_cloudDriveKeysMigrated)return _cloudDriveKeysCache;
  // 与移动端 vault 策略对齐：密钥只存 safeStorage 加密的 app-state；
  // 历史版本的明文 localStorage 键在此一次性迁移并立即清除。
  let legacy=null;
  try{legacy=localStorage.getItem(CLOUD_DRIVE_KEYS_STORAGE);}catch{}
  const restored=sanitizeDriveKeyMap(_cloudDriveKeysCache);
  if(legacy!==null){
    let legacyMap={};
    try{legacyMap=sanitizeDriveKeyMap(JSON.parse(legacy));}catch{legacyMap={};}
    _cloudDriveKeysCache=Object.assign({},legacyMap,restored);
    try{localStorage.removeItem(CLOUD_DRIVE_KEYS_STORAGE);}catch{}
    persistState();
  }else{
    _cloudDriveKeysCache=restored;
  }
  _cloudDriveKeysMigrated=true;
  return _cloudDriveKeysCache;
}
function rememberCloudDriveKey(fileId,info){
  if(!isSafeDriveFileKey(fileId)||!info||!info.keyB64)return;
  const map=loadCloudDriveKeys();
  map[String(fileId)]={keyB64:String(info.keyB64),ivB64:String(info.ivB64||''),name:String(info.name||''),mime:String(info.mime||'')};
  persistState();
}
function getCurrentCloudDriveRoom(){
  const f=current?friend(current):null;
  if(f&&f.group){
    normalizeDesktopGroup(f);
    return {roomId:f.groupId,title:'群加密云盘 · '+f.name};
  }
  if(f&&!f.group&&f.fp&&me&&me.fp){
    const pair=[me.fp,f.fp].sort().join('_').replace(/[^A-Za-z0-9_-]/g,'').slice(0,48);
    return {roomId:'dm_'+pair,title:'会话加密云盘 · '+f.name};
  }
  const own=String((me&&me.fp)||'local').replace(/[^A-Za-z0-9_-]/g,'').slice(0,24);
  return {roomId:'personal_'+own,title:'个人加密云盘'};
}
function openCloudDriveModal(){
  if(!hasActiveMod('cloud-drive')){toast('当前服务器未启用 cloud-drive 加密云盘模块','err');return;}
  const info=getCurrentCloudDriveRoom();
  _currentCloudDriveRoomId=info.roomId;
  if($('cdRoomTitle'))$('cdRoomTitle').textContent=info.title;
  if($('cdUploadStatus'))$('cdUploadStatus').textContent='';
  openModal('m-cloud-drive');
  refreshCloudDriveList();
}
async function refreshCloudDriveList(){
  const MC=window.CFWModClient;
  const box=$('cdFileList');
  if(!MC||!box)return;
  box.innerHTML='<div class="hint mut">正在加载加密云盘文件…</div>';
  try{
    const tok=await ensureDesktopSessionToken();
    const res=await MC.listDriveFiles(API,tok,_currentCloudDriveRoomId);
    if(!res||!res.ok){
      box.innerHTML='<div class="hint err">加载失败：'+esc(res&&res.error||'未知错误')+'</div>';
      return;
    }
    const files=Array.isArray(res.files)?res.files:[];
    if(!files.length){
      box.innerHTML='<div class="hint mut">该房间云盘暂无加密文件，点击上方按钮上传（全程端侧 AES-256-GCM 加密）。</div>';
      return;
    }
    const keys=loadCloudDriveKeys();
    const myCode=String(me&&me.code||'');
    const myFp=String(me&&me.fp||'');
    box.innerHTML=files.map(file=>{
      const fid=String(file.fileId||file.id||'');
      const hasKey=Boolean(keys[fid]&&keys[fid].keyB64);
      const sizeStr=file.size?fmtSize(Number(file.size)):'—';
      const timeStr=file.createdAt?new Date(Number(file.createdAt)).toLocaleString():'—';
      const isUploader=Boolean((file.uploaderFp&&file.uploaderFp===myFp)||(file.uploaderCode&&file.uploaderCode===myCode)||(file.ownerCode&&file.ownerCode===myCode)||hasKey);
      return `<div class="cd-file-row">
        <div class="cd-file-meta">
          <div class="cd-file-name">${esc(file.name||'encrypted.bin')}</div>
          <div class="cd-file-sub">${esc(sizeStr)} · ${esc(timeStr)} · ${hasKey?'🔑 本机持有密钥':'🔒 需端侧密钥'}</div>
        </div>
        <div class="cd-file-ops">
          <button class="btn-mini acc" type="button" onclick="downloadCloudDriveFile('${esc(fid)}','','${esc(file.iv||'')}','${esc(file.name||'encrypted.bin')}')">下载解密</button>
          ${isUploader?`<button class="btn-mini danger" type="button" onclick="deleteCloudDriveFile('${esc(fid)}')">删除</button>`:''}
        </div>
      </div>`;
    }).join('');
  }catch(err){
    box.innerHTML='<div class="hint err">加载异常：'+esc(err&&err.message||err)+'</div>';
  }
}
async function uploadCloudDriveFile(input){
  const MC=window.CFWModClient;
  const file=input&&input.files&&input.files[0];
  if(input)input.value='';
  if(!file||!MC)return;
  const statusEl=$('cdUploadStatus');
  if(statusEl)statusEl.textContent='正在端侧 AES-256-GCM 加密并上传…';
  try{
    const arrayBuffer=await file.arrayBuffer();
    const tok=await ensureDesktopSessionToken();
    const res=await MC.uploadEncryptedDriveFile(API,tok,{
      roomId:_currentCloudDriveRoomId||'default',
      name:file.name,
      mime:file.type||'application/octet-stream',
      arrayBuffer
    });
    if(!res||!res.ok){
      if(statusEl)statusEl.textContent='上传失败：'+(res&&res.error||'未知错误');
      toast('加密云盘上传失败：'+(res&&res.error||'未知错误'),'err');
      return;
    }
    const fid=res.file&&(res.file.fileId||res.file.id);
    if(fid){
      rememberCloudDriveKey(fid,{keyB64:res.keyB64,ivB64:res.ivB64,name:file.name,mime:file.type||'application/octet-stream'});
      // 若当前正打开对应会话，通过端到端聊天分发文件密钥卡片给成员（密钥绝不经云盘明文上传）
      const curF=current?friend(current):null;
      if(curF){
        const shareObj={fileId:fid,name:file.name,mime:file.type||'application/octet-stream',size:file.size,keyB64:res.keyB64,ivB64:res.ivB64,roomId:_currentCloudDriveRoomId};
        const m=pushMsg(current,'me','[加密云盘文件] '+file.name,null,{driveShare:shareObj});
        if(curF.group){
          sendGroupSealedEvent(curF,{plaintextObj:{text:'[加密云盘文件] '+file.name,from:currentDisplayNick(),driveShare:shareObj},kind:'msg',mid:m.mid,ts:m.ts}).catch(()=>{});
        }else if(curF.real&&window.NET){
          outboxMessage(friendId(curF),curF.fp,m,{t:'msg',kind:'text',id:m.mid,text:'[加密云盘文件] '+file.name,driveShare:shareObj,ts:m.ts});
          flushOutbox(curF.fp,false,{force:true}).catch(()=>{});
        }
        persistState();
      }
    }
    if(statusEl)statusEl.textContent='加密上传完成 ✓（密钥仅留本机与端到端会话）';
    toast('已端侧加密上传至云盘：'+file.name,'ok');
    refreshCloudDriveList();
  }catch(err){
    if(statusEl)statusEl.textContent='上传失败';
    toast('上传异常：'+(err&&err.message||err),'err');
  }
}
async function downloadCloudDriveFile(fileId,explicitKeyB64='',explicitIvB64='',fallbackName='encrypted.bin'){
  const MC=window.CFWModClient;
  if(!MC||!fileId)return;
  const stored=loadCloudDriveKeys()[String(fileId)]||null;
  let keyB64=String(explicitKeyB64||(stored&&stored.keyB64)||'').trim();
  const ivB64=String(explicitIvB64||(stored&&stored.ivB64)||'').trim();
  if(!keyB64){
    const entered=await openInAppPrompt('输入该加密文件的端侧解密密钥 (keyB64)','');
    keyB64=String(entered||'').trim();
    if(!keyB64)return;
  }
  try{
    const tok=await ensureDesktopSessionToken();
    const res=await MC.downloadEncryptedDriveFile(API,tok,{fileId,keyB64,ivB64});
    if(!res||!res.ok||!res.bytes){
      toast('下载或解密失败：'+(res&&res.error||'密钥错误或文件已删除'),'err');
      return;
    }
    const mime=(res.file&&res.file.mime)||(stored&&stored.mime)||'application/octet-stream';
    const name=(res.file&&res.file.name)||(stored&&stored.name)||fallbackName;
    const blob=new Blob([res.bytes],{type:mime});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;a.download=name;
    document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),15000);
    toast('已在端侧解密并下载：'+name,'ok');
  }catch(err){
    toast('下载解密失败：'+(err&&err.message||err),'err');
  }
}
async function deleteCloudDriveFile(fileId){
  const MC=window.CFWModClient;
  if(!MC||!fileId)return;
  if(!window.confirm('确认从加密云盘删除该文件吗？'))return;
  try{
    const tok=await ensureDesktopSessionToken();
    const res=await MC.deleteDriveFile(API,tok,fileId);
    if(!res||!res.ok){toast('删除失败：'+(res&&res.error||'无权限'),'err');return;}
    toast('已从加密云盘删除','ok');
    refreshCloudDriveList();
  }catch(err){
    toast('删除异常：'+(err&&err.message||err),'err');
  }
}

/* ---------- 9. 阅后即焚加密媒体 (media-relay · AES-256-GCM) ---------- */
async function attachBurnMedia(input){
  const MC=window.CFWModClient;
  const file=input&&input.files&&input.files[0];
  if(input)input.value='';
  if(!file||!current||!MC)return;
  if(!hasActiveMod('media-relay')){toast('当前服务器未启用 media-relay 模块','err');return;}
  const f=friend(current);
  if(!f)return;
  const kind=/^video\//i.test(String(file.type||''))?'video':'audio';
  toast('正在端侧加密阅后即焚媒体并上传…');
  try{
    const arrayBuffer=await file.arrayBuffer();
    const tok=await ensureDesktopSessionToken();
    const res=await MC.uploadBurnMediaClip(API,tok,{
      kind,
      toCode:f.group?'':(f.code||''),
      arrayBuffer,
      durationMs:0,
      burnOnFetch:true
    });
    if(!res||!res.ok||!res.clipId){
      toast('阅后即焚上传失败：'+(res&&res.error||'未知错误'),'err');
      return;
    }
    const burnClip={
      clipId:res.clipId,
      keyB64:res.keyB64,
      ivB64:res.ivB64,
      kind,
      mime:file.type||(kind==='video'?'video/mp4':'audio/webm'),
      name:file.name,
      burnOnFetch:res.burnOnFetch!==false,
      expiresAt:res.expiresAt||0,
      burned:false
    };
    const m=pushMsg(current,'me','[阅后即焚媒体]',null,{burnClip});
    if(f.group){
      await sendGroupSealedEvent(f,{
        plaintextObj:{text:'[阅后即焚媒体]',from:currentDisplayNick(),burnClip},
        kind:'msg',
        mid:m.mid,
        ts:m.ts||Date.now()
      });
      m.receipt='delivered';
    }else if(f.real&&window.NET){
      outboxMessage(friendId(f),f.fp,m,{t:'msg',kind:'text',id:m.mid,text:'[阅后即焚媒体]',burnClip,ts:m.ts||Date.now()});
      flushOutbox(f.fp,true,{force:true}).catch(()=>{});
    }
    persistState();
    if(current)renderMessages();
    toast('阅后即焚加密媒体已发送（对方拉取一次即焚毁）','ok');
  }catch(err){
    toast('发送阅后即焚媒体失败：'+(err&&err.message||err),'err');
  }
}
async function openBurnMediaClip(msgIdx){
  const MC=window.CFWModClient;
  const s=current&&sessions[current];
  const m=s&&s.msgs&&s.msgs[msgIdx];
  if(!MC||!m||!m.burnClip||!m.burnClip.clipId)return;
  const bc=m.burnClip;
  if(bc.burned&&!bc.localUrl){toast('该阅后即焚媒体已销毁');return;}
  try{
    const tok=await ensureDesktopSessionToken();
    const res=await MC.fetchBurnMediaClip(API,tok,{clipId:bc.clipId,keyB64:bc.keyB64,ivB64:bc.ivB64});
    if(!res||!res.ok||!res.bytes){
      if(res&&res.status===404){
        bc.burned=true;
        persistState();renderMessages();
        toast('该阅后即焚媒体已被查看并从服务器销毁','err');
      }else{
        toast('解密拉取失败：'+(res&&res.error||'未知错误'),'err');
      }
      return;
    }
    const blob=new Blob([res.bytes],{type:bc.mime||(bc.kind==='video'?'video/mp4':'audio/webm')});
    bc.localUrl=URL.createObjectURL(blob);
    bc.burned=Boolean(res.burned!==false);
    persistState();
    renderMessages();
    toast('已在端侧解密播放，服务器密文已焚毁 🔥','ok');
  }catch(err){
    toast('拉取阅后即焚媒体失败：'+(err&&err.message||err),'err');
  }
}

/* ============================================================================
 * Step-2 UX Upgrades:
 *  1. Bilingual i18n Switcher (CFWi18n) & Plain-Language Helpers
 *  2. Long-Conversation Windowed Pagination (default 80 msgs)
 *  3. Burn-After-Read / Timed Self-Destruct Messages
 *  4. QR Code & cfw:// One-Tap Server Join / Friend Add / Group Invite
 * ============================================================================ */

/* ---------- 1. Bilingual i18n (CFWi18n) ---------- */
function tDesk(key,fallback,params){
  if(window.CFWi18n&&typeof CFWi18n.t==='function'){
    const val=CFWi18n.t(key,params||{});
    if(val&&val!==key)return val;
  }
  return fallback!==undefined?fallback:key;
}
function updateBurnTimerOptionsI18n(){
  const sel=$('burnTimerSel');if(!sel)return;
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  const labels=isEn
    ?{'0':'Off','10':'10 seconds','60':'1 minute','300':'5 minutes','3600':'1 hour','86400':'24 hours'}
    :{'0':'关闭','10':'10 秒','60':'1 分钟','300':'5 分钟','3600':'1 小时','86400':'24 小时'};
  Array.from(sel.options).forEach(opt=>{
    if(labels[opt.value])opt.textContent=labels[opt.value];
  });
  sel.title=isEn?'Auto-delete timer for new messages':'新消息定时自动销毁';
}
function setDesktopLang(lang,{silent=false}={}){
  const target=window.CFWi18n&&typeof CFWi18n.setLang==='function'
    ?CFWi18n.setLang(lang)
    :(lang==='en'?'en':'zh-CN');
  if(window.CFWi18n&&typeof CFWi18n.applyI18nDom==='function'){
    CFWi18n.applyI18nDom(document);
  }
  const isEn=target==='en';
  document.querySelectorAll('.lang-btn').forEach(el=>el.classList.toggle('sel',el.dataset.lang===target));
  if(typeof applyWizardI18n==='function')applyWizardI18n();
  updateBurnTimerOptionsI18n();
  if($('setGrpLocalHd'))$('setGrpLocalHd').textContent=isEn?'Local & General':'本机与通用设置';
  if($('setGrpCloudHd'))$('setGrpCloudHd').textContent=isEn?'Cloud Workspace':'云端服务器工作区';
  if($('setTabLocalBackup'))$('setTabLocalBackup').textContent=isEn?'Local Account & Backup':'本机账户与备份';
  if($('setTabServerMgr'))$('setTabServerMgr').textContent=isEn?'Server Manager':'服务器管理';
  if($('setTabCloudWs'))$('setTabCloudWs').textContent=isEn?'Active Cloud & Mods':'当前云服与插件';
  if($('cjModalSub'))$('cjModalSub').innerHTML=isEn
    ?'Each cloud server has an isolated alias and contact list. Paste a <code>cfw://join</code> link or enter a server URL below.'
    :'每个云端服务器拥有独立马甲与联系人，互不互通。粘贴 <code>cfw://join</code> 链接或输入服务器地址即可加入。';
  if($('cjUrlLabel'))$('cjUrlLabel').textContent=isEn?'Server URL or cfw://join Invite Link (required)':'服务器地址或邀请链接（必填）';
  if($('cjNickLabel'))$('cjNickLabel').textContent=isEn?'Cloud Alias for This Server (required, separate from local name)':'本服独立云端昵称（必填，绝不复用本地昵称）';
  if($('cjNameLabel'))$('cjNameLabel').textContent=isEn?'Server Label (optional, derived from hostname if blank)':'服务器备注名（选填，留空自动按域名生成）';
  if($('deskTrustWallSummary'))$('deskTrustWallSummary').textContent=isEn?'Discover servers from public directory':'从公开服务器目录发现节点';
  const cHead=document.querySelector('#contacts-page .workspace-head h2');
  if(cHead)cHead.innerHTML='<svg class="ic"><use href="#i-contacts"/></svg><span data-i18n="nav.contacts">'+esc(tDesk('nav.contacts','联系人'))+'</span>';
  const fHead=document.querySelector('#files-page .workspace-head h2');
  if(fHead)fHead.innerHTML='<svg class="ic"><use href="#i-folder"/></svg><span data-i18n="files.title">'+esc(tDesk('files.title','文件与加密云盘'))+'</span>';
  const sHead=$('spacePageTitle');
  if(sHead)sHead.textContent=tDesk('space.title','加密空间');
  const setTitle=document.querySelector('#m-settings h3');
  if(setTitle)setTitle.innerHTML='<svg class="ic" style="color:var(--accent-ink)"><use href="#i-gear"/></svg><span data-i18n="settings.title">'+esc(tDesk('settings.title','设置'))+'</span>';
  const qrTabs=document.querySelectorAll('#qrShareTabs .qr-mode-tab');
  qrTabs.forEach(btn=>{
    const m=btn.dataset.qrMode;
    if(m==='friend')btn.textContent=isEn?'My Friend Card':'我的好友名片';
    else if(m==='server')btn.textContent=isEn?'Share Server':'分享当前服务器';
    else if(m==='group')btn.textContent=isEn?'Group Invite':'当前群聊邀请';
  });
  const impBtn=$('qrImportApplyBtn');
  if(impBtn)impBtn.textContent=isEn?'Apply Now':'立即执行';
  if(typeof renderIdentity==='function'&&me)renderIdentity();
  if(typeof renderServers==='function'&&me)renderServers();
  if(typeof renderCloudWorkspaceSettings==='function'&&me)renderCloudWorkspaceSettings();
  if(typeof renderDesktopTrustWall==='function')renderDesktopTrustWall();
  if(typeof updateContactsHeaderAction==='function'&&me)updateContactsHeaderAction();
  if(typeof renderLook==='function')renderLook();
  if(typeof renderSessions==='function'&&me)renderSessions();
  if(typeof renderChatEmptyActions==='function')renderChatEmptyActions();
  if(typeof renderContactsSidebar==='function'&&me)renderContactsSidebar();
  if(typeof renderContactsPage==='function'&&me)renderContactsPage();
  if(typeof renderFilesPage==='function'&&me)renderFilesPage();
  if(typeof renderSpacePage==='function'&&me)renderSpacePage({fetchRemote:false});
  if(typeof renderBadge==='function'&&current)renderBadge();
  else if(typeof renderGroupMeetingBar==='function')renderGroupMeetingBar();
  if(typeof renderChatBurnPill==='function')renderChatBurnPill();
  if(current&&sessions[current]&&typeof renderMessages==='function')renderMessages({scrollMode:'preserve'});
  if(typeof updateBatchActionBar==='function')updateBatchActionBar();
  const csModal=$('m-chat-settings');
  if(csModal&&!csModal.classList.contains('hidden')&&typeof renderChatSettingsModal==='function')renderChatSettingsModal();
  const gmModal=$('m-group-manage');
  if(gmModal&&!gmModal.classList.contains('hidden')&&typeof renderGroupManageModal==='function')renderGroupManageModal();
  const obModal=$('m-onboarding');
  if(obModal&&!obModal.classList.contains('hidden')&&typeof renderOnboardingStep==='function')renderOnboardingStep();
  const bfModal=$('m-batch-forward');
  if(bfModal&&!bfModal.classList.contains('hidden')&&typeof renderBatchForwardList==='function')renderBatchForwardList();
  const acctMenu=$('chromeAcctMenu');
  if(acctMenu&&!acctMenu.classList.contains('hidden')&&typeof renderChromeAcctMenu==='function')renderChromeAcctMenu();
  if(typeof renderAboutVersionCard==='function')renderAboutVersionCard();
  if(typeof renderVersionCompatBanner==='function')renderVersionCompatBanner();
  if(!silent){
    toast(isEn?'Language switched to English':'界面语言已切换为简体中文','ok');
  }
  return target;
}

/* ---------- 2. Long-Conversation Windowed Pagination ---------- */
const sessionRenderWindow={};
function getDesktopWindowState(key,totalCount){
  const total=Math.max(0,Number(totalCount)||0);
  if(!key)return window.CFWChatMediaPerf?CFWChatMediaPerf.createWindowState(total):{startIdx:Math.max(0,total-50),endIdx:total,total,pageSize:50,maxDomWindow:200,hiddenBefore:Math.max(0,total-50),hiddenAfter:0};
  const existing=sessionRenderWindow[key];
  if(window.CFWChatMediaPerf){
    const next=typeof existing==='object'&&existing
      ?CFWChatMediaPerf.normalizeWindowState(existing,total)
      :(typeof existing==='number'&&existing>0
        ?CFWChatMediaPerf.normalizeWindowState({startIdx:Math.max(0,total-existing),endIdx:total,total,pageSize:50,maxDomWindow:200},total)
        :CFWChatMediaPerf.createWindowState(total));
    sessionRenderWindow[key]=next;
    return next;
  }
  const lim=Math.max(50,Number(existing)||50);
  const startIdx=Math.max(0,total-lim);
  return {startIdx,endIdx:total,total,pageSize:50,maxDomWindow:200,hiddenBefore:startIdx,hiddenAfter:0};
}
function resetDesktopWindowToLatest(key,totalCount){
  if(!key)return null;
  const total=Math.max(0,Number(totalCount)||0);
  if(window.CFWChatMediaPerf){
    sessionRenderWindow[key]=CFWChatMediaPerf.createWindowState(total);
    return sessionRenderWindow[key];
  }
  sessionRenderWindow[key]=50;
  return sessionRenderWindow[key];
}
function formatLoadEarlierLabel(remaining){
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  return isEn
    ?('Load Earlier Messages ('+remaining+' more)')
    :('向上加载更早消息（还有 '+remaining+' 条）');
}
function loadEarlierMsgs(){
  if(!current||!sessions[current])return;
  const box=$('messages');
  const prevHeight=box?box.scrollHeight:0;
  const prevTop=box?box.scrollTop:0;
  const total=(sessions[current].msgs||[]).length;
  if(window.CFWChatMediaPerf&&typeof CFWChatMediaPerf.shiftWindowOlder==='function'){
    sessionRenderWindow[current]=CFWChatMediaPerf.shiftWindowOlder(getDesktopWindowState(current,total),total);
  }else{
    sessionRenderWindow[current]=(Number(sessionRenderWindow[current])||50)+50;
  }
  renderMessages({scrollMode:'preserve'});
  if(box){
    const delta=box.scrollHeight-prevHeight;
    box.scrollTop=Math.max(0,prevTop+delta);
  }
}
function loadNewerMsgs(){
  if(!current||!sessions[current])return;
  const box=$('messages');
  const prevTop=box?box.scrollTop:0;
  const total=(sessions[current].msgs||[]).length;
  if(window.CFWChatMediaPerf&&typeof CFWChatMediaPerf.shiftWindowNewer==='function'){
    sessionRenderWindow[current]=CFWChatMediaPerf.shiftWindowNewer(getDesktopWindowState(current,total),total);
  }else{
    resetDesktopWindowToLatest(current,total);
  }
  renderMessages({scrollMode:'preserve'});
  if(box){
    box.scrollTop=Math.max(0,prevTop);
  }
}

/* ---------- 3. Burn-After-Read / Timed Self-Destruct Messages & Chat Settings ---------- */
let composerBurnSec=0;
let __burnTickerId=null;
const ALLOWED_DESKTOP_BURN_SECS=new Set([0,10,30,60,300,3600,86400]);
function normalizeBurnSec(raw){
  const n=Math.floor(Number(raw)||0);
  if(!Number.isFinite(n)||n<=0)return 0;
  return Math.min(86400,Math.max(1,n));
}
function formatBurnOptionLabel(sec){
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  const n=Number(sec)||0;
  if(n<=0)return isEn?'Off':'关闭';
  if(n<60)return isEn?(n+'s'):(n+'秒');
  if(n<3600)return isEn?(Math.round(n/60)+'m'):(Math.round(n/60)+'分钟');
  return isEn?(Math.round(n/3600)+'h'):(Math.round(n/3600)+'小时');
}
function renderChatBurnPill(){
  const pill=$('chatBurnPill');if(!pill)return;
  const s=current&&sessions[current]?sessions[current]:null;
  const sec=s&&ALLOWED_DESKTOP_BURN_SECS.has(Number(s.burnSec))?Number(s.burnSec):composerBurnSec;
  if(!current||sec<=0){
    pill.classList.add('hidden');
    pill.textContent='';
    return;
  }
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  pill.textContent=(isEn?'🔥 Auto-delete: ':'🔥 定时销毁: ')+formatBurnOptionLabel(sec);
  pill.title=isEn?'Auto-delete timer for new messages · Click to adjust in Chat Settings':'已开启新消息定时自动销毁 · 点击调整会话设置';
  pill.classList.remove('hidden');
}
function syncBurnTimerForCurrentSession(){
  const s=current&&sessions[current]?sessions[current]:null;
  const saved=s&&ALLOWED_DESKTOP_BURN_SECS.has(Number(s.burnSec))?Number(s.burnSec):0;
  composerBurnSec=saved;
  const sel=$('burnTimerSel');
  if(sel){
    sel.value=String(composerBurnSec);
    sel.classList.toggle('active',composerBurnSec>0);
  }
  renderChatBurnPill();
}
function onDesktopBurnTimerChange(val){
  const n=Number(val)||0;
  composerBurnSec=ALLOWED_DESKTOP_BURN_SECS.has(n)?n:0;
  if(current&&sessions[current]){
    sessions[current].burnSec=composerBurnSec;
    persistState();
  }
  const sel=$('burnTimerSel');
  if(sel){
    sel.value=String(composerBurnSec);
    sel.classList.toggle('active',composerBurnSec>0);
  }
  renderChatBurnPill();
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  toast(composerBurnSec>0
    ?(isEn?('New messages auto-delete after '+formatBurnOptionLabel(composerBurnSec)):('已开启本会话新消息定时销毁：'+formatBurnOptionLabel(composerBurnSec)))
    :(isEn?'Auto-delete timer turned off':'已关闭本会话定时销毁'),'ok');
}
function openChatSettingsModal(){
  if(!current||!sessions[current])return;
  closeChromeAcctMenu();hidePeerCard();hideContextMenu();
  renderChatSettingsModal();
  openModal('m-chat-settings');
}
function renderChatSettingsModal(){
  if(!current||!sessions[current])return;
  const f=friend(current),s=sessions[current];
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  const name=f?f.name:current;
  if($('csModalTitle'))$('csModalTitle').textContent=(isEn?'Chat Settings · ':'会话设置 · ')+name;
  if($('csModalSub'))$('csModalSub').textContent=isEn
    ?'These settings apply only to this conversation.'
    :'以下设置仅对当前会话生效，不会影响其他聊天。';
  if($('csBurnTitle'))$('csBurnTitle').textContent=isEn?'🔥 Auto-Delete New Messages':'🔥 定时自动销毁新消息（阅后即焚）';
  if($('csBurnDesc'))$('csBurnDesc').textContent=isEn
    ?'When enabled, new messages sent in this chat auto-erase on both ends after the countdown. Past history stays untouched.'
    :'开启后，本会话新发出的消息会在倒计时结束后自动在双端抹除，不影响历史聊天记录。';
  if($('csBurnLabel'))$('csBurnLabel').textContent=isEn?'Timer for new messages':'自动销毁倒计时';
  if($('csPrefTitle'))$('csPrefTitle').textContent=isEn?'Preferences':'会话偏好';
  if($('csPinLabel'))$('csPinLabel').textContent=isEn?'Pin Chat':'置顶此会话';
  if($('csPinSub'))$('csPinSub').textContent=isEn?'Keep this chat at the top of your sidebar':'将当前会话固定在左侧列表顶部';
  if($('csMuteLabel'))$('csMuteLabel').textContent=isEn?'Mute Notifications':'消息免打扰';
  if($('csMuteSub'))$('csMuteSub').textContent=isEn?'Silence desktop alerts for new messages':'新消息不再弹出桌面提醒';
  if($('csGroupManageBtnText'))$('csGroupManageBtnText').textContent=isEn?'Open Group Management & Roles…':'打开群聊管理、公告与成员角色…';
  if($('csDangerTitle'))$('csDangerTitle').textContent=isEn?'Clear History or Delete Chat':'清理与销毁本会话';
  if($('csDangerDesc'))$('csDangerDesc').textContent=isEn
    ?'Immediately wipe local history or remove this conversation completely. This only affects existing data and cannot be undone.'
    :'立即清空本机记录或彻底移除本会话（与上方“定时自动销毁新消息”不同，此操作立即生效且不可撤销）。';
  if($('csClearHistoryText'))$('csClearHistoryText').textContent=isEn?'Clear Local History':'清空本机聊天记录';
  if($('csDestroyChatText'))$('csDestroyChatText').textContent=f&&f.group
    ?(isEn?'Leave & Delete Group':'退出并销毁本群会话')
    :(isEn?'Delete Chat':'销毁本会话');
  updateBurnTimerOptionsI18n();
  syncBurnTimerForCurrentSession();
  const pinToggle=$('csPinToggle');
  if(pinToggle)pinToggle.checked=Boolean(s.pinned);
  const isGroup=Boolean(f&&f.group);
  const muteRow=$('csMuteRow');
  if(muteRow)muteRow.classList.toggle('hidden',isGroup);
  const groupMuteRow=$('csGroupMuteRow');
  if(groupMuteRow)groupMuteRow.classList.toggle('hidden',!isGroup);
  const muteToggle=$('csMuteToggle');
  if(muteToggle)muteToggle.checked=Boolean(f&&isDesktopFriendMuted(f));
  if(isGroup){
    const curMuteMode=getDesktopSessionMuteMode(f);
    if($('csGroupMuteTitle'))$('csGroupMuteTitle').textContent=tDesk('group.notifyModeTitle','群消息提醒');
    if($('csGroupMuteHint')){
      $('csGroupMuteHint').textContent=curMuteMode==='mentions_only'
        ?tDesk('group.notifyMentionsOnlyDesc','普通消息静默不打扰，被 @我 或 @所有人 时仍穿透强提醒')
        :(curMuteMode==='none'
          ?tDesk('group.notifyNoneDesc','屏蔽全部群消息通知，包括 @我 与 @所有人')
          :tDesk('group.notifyAllDesc','所有新消息均弹出通知并响铃'));
    }
    document.querySelectorAll('#csGroupMuteRow [data-cs-mute-mode]').forEach(btn=>{
      const m=btn.getAttribute('data-cs-mute-mode');
      btn.classList.toggle('active',m===curMuteMode);
      btn.setAttribute('aria-checked',m===curMuteMode?'true':'false');
      if(m==='all')btn.textContent='🔔 '+tDesk('group.notifyAll','接收全部');
      else if(m==='mentions_only')btn.textContent='🔕 '+tDesk('group.notifyMentionsOnly','免打扰（仅@我）');
      else if(m==='none')btn.textContent='🔇 '+tDesk('group.notifyNone','彻底静音');
    });
  }
  const grpRow=$('csGroupManageRow');
  if(grpRow)grpRow.classList.toggle('hidden',!isGroup);
}
function toggleChatSettingsPin(checked){
  if(!current||!sessions[current])return;
  if(Boolean(sessions[current].pinned)!==Boolean(checked))togglePin(current);
  renderChatSettingsModal();
}
function toggleChatSettingsMute(checked){
  if(!current)return;
  const f=friend(current);
  if(f&&isDesktopFriendMuted(f)!==Boolean(checked))fMutedToggle(current);
  renderChatSettingsModal();
}
function clearCurrentChatHistory(){
  if(!current||!sessions[current])return;
  const f=friend(current),name=f?f.name:current;
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  const msg=isEn
    ?`Clear all local chat messages in "${name}"? Contact will remain in your list.`
    :`确认清空「${name}」在本机的全部聊天记录？联系人/群聊仍会保留，此操作不可撤销。`;
  if(!window.confirm(msg))return;
  sessions[current].msgs=[];
  sessions[current].unread=0;
  delete sessions[current].draft;
  delete sessions[current].replyDraft;
  persistState();
  renderMessages({scrollMode:'bottom'});
  renderSessions();
  closeModal('m-chat-settings');
  toast(isEn?'Local chat history cleared':'已清空本机聊天记录','ok');
}
function destroyCurrentChatSession(){
  if(!current)return;
  const target=current;
  closeModal('m-chat-settings');
  removeDesktopContact(target);
}
function formatBurnDurationShort(sec){
  const n=Math.max(1,Math.floor(Number(sec)||0));
  if(n>=3600)return Math.round(n/3600)+'h';
  if(n>=60)return Math.round(n/60)+'m';
  return n+'s';
}
function formatBurnBadge(remainSec){
  const r=Math.max(1,Math.ceil(Number(remainSec)||0));
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  if(r<60){
    return isEn?('🔥 '+r+'s'):('🔥 '+r+'s 后焚毁');
  }
  if(r<3600){
    const m=Math.floor(r/60),s=r%60;
    const body=m+'m'+(s<10?'0':'')+s+'s';
    return isEn?('🔥 '+body):('🔥 '+body+' 后焚毁');
  }
  const h=Math.floor(r/3600),m=Math.floor((r%3600)/60);
  const body=h+'h'+(m<10?'0':'')+m+'m';
  return isEn?('🔥 '+body):('🔥 '+body+' 后焚毁');
}
function wipeBurnedMessage(m){
  if(!m||m.burned)return false;
  m.text='';
  m.img=null;
  m.audio=null;
  m.file=null;
  m.fileData=null;
  m.attachment=null;
  m.burnClip=null;
  m.driveShare=null;
  m.stickerId=null;
  m.sticker=false;
  m.replyTo=null;
  m.reactions=null;
  m.burned=true;
  m.burnAt=null;
  return true;
}
function forEachAllDesktopSessionMsgs(fn){
  const seenSessions=new Set();
  const visitMap=(sessMap,isCurrentWs)=>{
    if(!sessMap||typeof sessMap!=='object')return;
    Object.entries(sessMap).forEach(([sid,s])=>{
      if(!s||seenSessions.has(s))return;
      seenSessions.add(s);
      const list=s.msgs||[];
      for(let i=0;i<list.length;i++){
        const m=list[i];
        if(m)fn(m,i,sid,isCurrentWs);
      }
    });
  };
  visitMap(sessions,true);
  if(wsStore&&wsStore.workspaces){
    Object.values(wsStore.workspaces).forEach(w=>{
      if(w&&w.sessions)visitMap(w.sessions,false);
    });
  }
}
function armUnstartedBurnMessages(sid){
  const s=sid&&sessions[sid];
  if(!s||!Array.isArray(s.msgs))return false;
  const now=Date.now();
  let changed=false;
  s.msgs.forEach(m=>{
    if(m&&!m.burned&&!m.recall&&Number(m.burnSec)>0&&!m.burnAt){
      m.burnAt=now+Number(m.burnSec)*1000;
      changed=true;
    }
  });
  if(changed){
    persistState();
    ensureBurnTicker();
  }
  return changed;
}
function updateBurnedBubbleInDom(msg,msgIdx){
  const box=$('messages');if(!box)return false;
  let el=null;
  if(msg&&msg.mid){
    const nodes=box.querySelectorAll('.msg[data-mid]');
    for(let i=0;i<nodes.length;i++){
      if(nodes[i].dataset.mid===String(msg.mid)){el=nodes[i];break;}
    }
  }
  if(!el&&msgIdx!=null){
    el=box.querySelector('.msg[data-msg-idx="'+String(msgIdx)+'"]');
  }
  if(!el)return false;
  const hover=el.querySelector('.msg-hover-bar');
  if(hover)hover.remove();
  const bub=el.querySelector('.mbub');
  if(!bub)return false;
  bub.classList.remove('media-only','sticker-only');
  const tail=bub.querySelector('.msg-tail');
  const footTime=msg&&msg.t&&msg.t!=='—'?esc(msg.t):'';
  const burnedTxt=tDesk('burn.burned','此消息已阅后即焚');
  bub.innerHTML='<i class="msg-burned">🔥 '+esc(burnedTxt)+'</i><span class="cfw-bubble-foot">'+footTime+'</span>'+(tail?tail.outerHTML:'');
  return true;
}
function sweepExpiredBurnMessages(){
  const now=Date.now();
  let wiped=0;
  let hasActive=false;
  const currentWiped=[];
  forEachAllDesktopSessionMsgs((m,idx,sid,isCurrentWs)=>{
    if(m.burned)return;
    const bAt=Number(m.burnAt)||0;
    if(bAt>0){
      if(now>=bAt){
        if(wipeBurnedMessage(m)){
          wiped++;
          if(isCurrentWs&&sid===current)currentWiped.push({m,idx});
        }
      }else{
        hasActive=true;
      }
    }
  });
  if(wiped>0){
    currentWiped.forEach(({m,idx})=>updateBurnedBubbleInDom(m,idx));
    persistState();
    if(typeof renderSessions==='function')renderSessions();
  }
  return {wiped,hasActive};
}
function tickBurnMessages(){
  const res=sweepExpiredBurnMessages();
  const now=Date.now();
  const badges=document.querySelectorAll('#messages .msg-burn-badge[data-burn-at]');
  for(let i=0;i<badges.length;i++){
    const el=badges[i];
    const bAt=Number(el.getAttribute('data-burn-at'))||0;
    if(!bAt)continue;
    const remain=Math.max(1,Math.ceil((bAt-now)/1000));
    el.textContent=formatBurnBadge(remain);
  }
  if(!res.hasActive&&__burnTickerId){
    clearInterval(__burnTickerId);
    __burnTickerId=null;
  }
}
function ensureBurnTicker(){
  if(__burnTickerId)return;
  let hasActive=false;
  forEachAllDesktopSessionMsgs(m=>{
    if(!m.burned&&Number(m.burnAt)>0)hasActive=true;
  });
  if(!hasActive)return;
  __burnTickerId=setInterval(tickBurnMessages,1000);
}

/* ---------- 4. QR Code & cfw:// Share / Import Flows ---------- */
let _qrShareMode='friend';
function openQrShareModal(mode='friend'){
  if(!me){toast('请先完成本机账号向导','err');return;}
  closeChromeAcctMenu();
  _qrShareMode=mode||'friend';
  openModal('m-qr-share');
  renderQrShareModal(_qrShareMode);
}
function renderQrShareModal(mode='friend'){
  _qrShareMode=mode||'friend';
  const IL=window.CFWInviteLink;
  const QR=window.CFWQrSvg;
  document.querySelectorAll('#qrShareTabs .qr-mode-tab').forEach(el=>{
    el.classList.toggle('sel',el.dataset.qrMode===_qrShareMode);
  });
  const svgBox=$('qrShareSvg');
  const metaEl=$('qrShareMeta');
  const linkInp=$('qrShareLink');
  const webWrap=$('qrShareWebWrap');
  const webInp=$('qrShareWebLink');
  if(!svgBox||!linkInp)return;
  if(!IL||!QR){
    svgBox.classList.add('empty');
    svgBox.textContent='QR / 邀请链接模块未加载';
    linkInp.value='';
    if(webWrap)webWrap.classList.add('hidden');
    return;
  }
  const ws=activeWorkspace();
  const s=curSrv();
  const isCloud=!!(ws&&ws.kind==='cloud');
  let uri='';
  let webServer='';
  let metaText='';
  let emptyReason='';

  if(_qrShareMode==='friend'){
    if(isCloud){
      const nick=String(ws.cloudNick||(s&&s.cloudNick)||'').trim();
      const vc=String(ws.vc||(s&&s.vc)||'').trim();
      const srvUrl=String(ws.serverUrl||(s&&s.url)||'').trim();
      webServer=srvUrl;
      uri=IL.buildFriendInviteLink({server:srvUrl,nick,vc,fp:me.fp||'',code:vc?'':(me.code||'')});
      if(!uri&&me.fp)uri=IL.buildFriendInviteLink({server:srvUrl,nick:nick||currentDisplayNick(),fp:me.fp,code:me.code||me.fp.slice(0,16)});
      if(s&&s.bootstrapped){
        metaText='好友名片：'+nick+(vc?(' · 验证码 '+vc):' · 无需验证码')+' · '+(ws.serverName||(s&&s.name)||'云端服务器');
      }else{
        metaText='提示：当前名片尚未设为公开；建议在「公开名片」中发布并设置验证码，方便朋友扫码一键添加。';
      }
    }else{
      const localNick=currentDisplayNick();
      const fallbackSrv=(me.servers&&me.servers[0]&&me.servers[0].url)||'';
      uri=IL.buildFriendInviteLink({nick:localNick,fp:me.fp||'',code:(me.fp||'local').replace(/[^A-Za-z0-9]/g,'').slice(0,16)});
      webServer=fallbackSrv;
      metaText='当前为本地账户（仅 P2P 指纹名片）；切换至云端工作区可生成含服务器地址与验证码的一键加好友二维码。';
    }
  }else if(_qrShareMode==='server'){
    const targetSrv=isCloud
      ?{url:ws.serverUrl||(s&&s.url)||'',name:ws.serverName||(s&&s.name)||''}
      :(me.servers&&me.servers[0]?{url:me.servers[0].url,name:me.servers[0].name}:null);
    if(!targetSrv||!targetSrv.url){
      emptyReason='当前尚未接入云端服务器，请先点击左侧「＋」接入服务器后再生成分享二维码。';
    }else{
      webServer=targetSrv.url;
      uri=IL.buildServerJoinLink({server:targetSrv.url,name:targetSrv.name});
      metaText='服务器「'+(targetSrv.name||friendlyServerLabel(targetSrv.url))+'」· 扫码或点击链接即可预填地址并探测准入门控。';
    }
  }else if(_qrShareMode==='group'){
    const curF=current?friend(current):null;
    const targetG=(curF&&curF.group&&!curF.disbanded)?curF:(friends||[]).find(x=>x&&x.group&&!x.disbanded);
    if(!targetG){
      emptyReason='当前工作区暂无活跃群聊，请先打开或创建一个加密群聊。';
    }else{
      const srvUrl=isCloud?String(ws.serverUrl||(s&&s.url)||'').trim():'';
      webServer=srvUrl;
      uri=IL.buildGroupInviteLink({
        gid:targetG.groupId||targetG.fp||targetG.name,
        name:targetG.name||'',
        vc:targetG.vc||'',
        server:srvUrl
      });
      metaText='群聊「'+(targetG.name||'加密群聊')+'」'+(targetG.vc?(' · 群验证码 '+targetG.vc):'')+' · 扫码可预填群验证信息。';
    }
  }

  if(!uri){
    svgBox.classList.add('empty');
    svgBox.textContent=emptyReason||'无法生成邀请链接';
    if(metaEl)metaEl.textContent=metaText||'';
    linkInp.value='';
    if(webWrap)webWrap.classList.add('hidden');
    return;
  }

  svgBox.classList.remove('empty');
  try{
    svgBox.innerHTML=QR.renderQrSvg(uri,{size:220,ecc:'M',title:'Chat for World invite QR'});
  }catch(_){
    try{
      svgBox.innerHTML=QR.renderQrSvg(uri,{size:220,ecc:'L',title:'Chat for World invite QR'});
    }catch(err){
      svgBox.classList.add('empty');
      svgBox.textContent='链接过长，无法编码为二维码，请直接复制下方链接。';
    }
  }
  if(metaEl)metaEl.textContent=metaText;
  linkInp.value=uri;

  const webUrl=webServer?IL.buildWebAppShareLink(webServer,uri):'';
  if(webWrap&&webInp){
    if(webUrl){
      webInp.value=webUrl;
      webWrap.classList.remove('hidden');
    }else{
      webInp.value='';
      webWrap.classList.add('hidden');
    }
  }
}
function copyQrShareLink(){
  const val=($('qrShareLink')?.value||'').trim();
  if(!val){toast('暂无可复制的链接','err');return;}
  copyText(val);
}
function copyQrShareWebLink(){
  const val=($('qrShareWebLink')?.value||'').trim();
  if(!val){toast('暂无可复制的网页链接','err');return;}
  copyText(val);
}

function openQrImportModal(prefillRaw=''){
  if(!me){toast('请先完成本机账号向导','err');return;}
  closeChromeAcctMenu();
  const inp=$('qrImportInput');
  const fileInp=$('qrImportFile');
  const hint=$('qrImportScanHint');
  if(inp)inp.value=String(prefillRaw||'');
  if(fileInp)fileInp.value='';
  if(hint)hint.textContent='';
  openModal('m-qr-import');
  previewImportedInviteLink();
  if(inp)inp.focus();
}
function previewImportedInviteLink(){
  const inp=$('qrImportInput');
  const box=$('qrImportPreview');
  const btn=$('qrImportApplyBtn');
  if(!inp||!box||!btn)return;
  const raw=String(inp.value||'').trim();
  if(!raw){
    box.className='qr-import-preview hidden';
    box.innerHTML='';
    btn.disabled=true;
    return;
  }
  const IL=window.CFWInviteLink;
  if(!IL){
    box.className='qr-import-preview invalid';
    box.textContent='邀请链接解析模块未加载';
    btn.disabled=true;
    return;
  }
  const parsed=IL.parseInviteLink(raw);
  if(!parsed||!parsed.ok){
    box.className='qr-import-preview invalid';
    box.innerHTML='<div class="qr-import-preview-title">⚠️ '+esc(tDesk('qr.invalidLink','无法识别的邀请链接'))+'</div><div class="qr-import-preview-kv">'+esc((parsed&&parsed.error)||'')+'</div>';
    btn.disabled=true;
    return;
  }
  btn.disabled=false;
  box.className='qr-import-preview valid';
  const rows=[];
  let title='';
  if(parsed.kind==='join'){
    title='🌐 加入云端服务器';
    if(parsed.name)rows.push('名称：'+parsed.name);
    if(parsed.server)rows.push('地址：'+parsed.server);
    if(parsed.invite)rows.push('邀请码：'+parsed.invite);
  }else if(parsed.kind==='friend'){
    title='👤 添加好友名片';
    if(parsed.nick)rows.push('昵称：'+parsed.nick);
    if(parsed.vc)rows.push('验证码：'+parsed.vc);
    if(parsed.server)rows.push('服务器：'+parsed.server);
    if(parsed.fp)rows.push('指纹：'+parsed.fp.slice(0,20)+'…');
  }else if(parsed.kind==='group'){
    title='👥 加入加密群聊';
    if(parsed.name)rows.push('群名称：'+parsed.name);
    if(parsed.gid)rows.push('群 ID：'+parsed.gid);
    if(parsed.vc)rows.push('群验证码：'+parsed.vc);
    if(parsed.server)rows.push('服务器：'+parsed.server);
  }
  box.innerHTML='<div class="qr-import-preview-title">'+esc(title)+'</div>'+rows.map(r=>'<div class="qr-import-preview-kv">'+esc(r)+'</div>').join('');
}
async function pasteFromClipboardToQrImport(){
  const inp=$('qrImportInput');if(!inp)return;
  try{
    const txt=await navigator.clipboard.readText();
    if(txt){
      inp.value=txt;
      previewImportedInviteLink();
      toast('已从剪贴板粘贴','ok');
    }
  }catch(_){
    toast('请使用 Ctrl+V 手动粘贴邀请链接','err');
    inp.focus();
  }
}
async function handleQrImportImage(input){
  const file=input&&input.files&&input.files[0];
  if(input)input.value='';
  if(!file)return;
  const hint=$('qrImportScanHint');
  const QR=window.CFWQrSvg;
  if(!QR||typeof QR.scanImageWithBarcodeDetector!=='function'){
    toast(tDesk('qr.scanUnsupported','当前设备不支持本地扫码，请直接粘贴邀请链接'),'err');
    return;
  }
  if(hint)hint.textContent='正在识别二维码图片…';
  let bitmap=null;
  try{
    let imgSource=null;
    if(typeof createImageBitmap==='function'){
      bitmap=await createImageBitmap(file);
      imgSource=bitmap;
    }else{
      const url=URL.createObjectURL(file);
      imgSource=await new Promise((resolve,reject)=>{
        const img=new Image();
        img.onload=()=>{URL.revokeObjectURL(url);resolve(img);};
        img.onerror=e=>{URL.revokeObjectURL(url);reject(e);};
        img.src=url;
      });
    }
    const res=await QR.scanImageWithBarcodeDetector(imgSource);
    if(!res||!res.supported){
      if(hint)hint.textContent='当前系统未启用原生二维码解码器，请直接粘贴链接';
      toast(tDesk('qr.scanUnsupported','当前设备不支持本地扫码，请直接粘贴邀请链接'),'err');
      return;
    }
    if(!res.value){
      if(hint)hint.textContent='未检测到清晰二维码';
      toast('未在图片中识别到二维码，请换清晰截图或直接粘贴链接','err');
      return;
    }
    if($('qrImportInput'))$('qrImportInput').value=res.value;
    if(hint)hint.textContent='已识别二维码 ✓';
    previewImportedInviteLink();
    toast('已识别二维码内容','ok');
  }catch(err){
    if(hint)hint.textContent='识别失败';
    toast('二维码图片解析失败：'+(err&&err.message||err),'err');
  }finally{
    if(bitmap&&typeof bitmap.close==='function'){try{bitmap.close();}catch(_){}}
  }
}
function applyImportedInviteLink(rawOverride){
  const raw=rawOverride!==undefined?String(rawOverride||''):String(($('qrImportInput')?.value)||'');
  const IL=window.CFWInviteLink;
  if(!IL){toast('邀请链接解析模块未加载','err');return false;}
  const parsed=IL.parseInviteLink(raw);
  if(!parsed||!parsed.ok){
    toast(tDesk('qr.invalidLink','无法识别的邀请链接')+(parsed&&parsed.error?('：'+parsed.error):''),'err');
    return false;
  }
  closeModal('m-qr-import');

  if(parsed.kind==='join'){
    openCloudJoinModal(parsed.server,parsed.name||'',{inviteCode:parsed.invite||'',key:parsed.key||'',ticket:parsed.ticket||''});
    toast('已载入服务器邀请信息，请确认昵称后接入','ok');
    return true;
  }

  if(parsed.kind==='friend'){
    const st=ensureWsStore();
    let ws=activeWorkspace();
    if(parsed.server&&st&&st.workspaces){
      const targetNorm=normalizeApi(parsed.server);
      const matchedWs=Object.values(st.workspaces).find(w=>w&&w.kind==='cloud'&&normalizeApi(w.serverUrl)===targetNorm);
      if(matchedWs&&(!ws||ws.id!==matchedWs.id)){
        switchDesktopWorkspace(matchedWs.id);
        ws=activeWorkspace();
      }else if(!matchedWs&&(!ws||ws.kind!=='cloud')){
        openCloudJoinModal(parsed.server,'');
        toast('请先接入该好友所在的服务器，随后即可按名片添加','ok');
        return true;
      }
    }
    if(!ws||ws.kind!=='cloud'||!curSrv()){
      if(parsed.server){
        openCloudJoinModal(parsed.server,'');
        toast('请先接入服务器「'+friendlyServerLabel(parsed.server)+'」后再添加好友','ok');
      }else{
        toast('请先切换至云端服务器工作区后再搜索添加好友','err');
      }
      return false;
    }
    openFind();
    window.__pendingQrFriendVc=parsed.vc||'';
    window.__pendingQrFriendFp=parsed.fp||'';
    if($('findName'))$('findName').value=parsed.nick||'';
    if(parsed.nick){
      setTimeout(()=>doSearch(),120);
    }
    return true;
  }

  if(parsed.kind==='group'){
    const existing=typeof findGroupByGid==='function'?findGroupByGid(parsed.gid):null;
    if(existing){
      showPage('chat');
      openSession(friendId(existing));
      toast('你已在该群聊中：'+existing.name,'ok');
      return true;
    }
    const existingIdx=groupInvites.findIndex(x=>x&&x.group&&(x.group.groupId===parsed.gid||x.group.gid===parsed.gid));
    if(existingIdx>=0){
      const [item]=groupInvites.splice(existingIdx,1);
      item.prefillVc=parsed.vc||item.prefillVc||'';
      groupInvites.unshift(item);
      showNextGroupInvite();
      return true;
    }
    groupInvites.unshift({
      fromFp:null,
      fromQr:true,
      prefillVc:parsed.vc||'',
      server:parsed.server||'',
      group:{
        groupId:parsed.gid,
        name:parsed.name||('加密群聊 '+parsed.gid.slice(0,8)),
        vc:parsed.vc||''
      }
    });
    showNextGroupInvite();
    return true;
  }

  return false;
}

/* ---------- 5. Message Multi-Select Batch Mode ---------- */
let batchSelectMode=false;
const batchSelectedIndices=new Set();

function updateBatchActionBar(){
  const bar=$('batchActionBar');
  if(!bar)return;
  const active=Boolean(batchSelectMode&&current&&sessions[current]);
  bar.classList.toggle('hidden',!active);
  if(!active)return;
  const count=batchSelectedIndices.size;
  const cntEl=$('batchCountText');
  if(cntEl)cntEl.textContent=tDesk('batch.selected','已选 {count} 条',{count});
  ['batchForwardBtn','batchExportMediaBtn','batchDeleteBtn'].forEach(id=>{
    const btn=$(id);
    if(btn)btn.disabled=count===0;
  });
  const allBtn=$('batchSelectAllBtn');
  if(allBtn){
    const msgs=(sessions[current]&&sessions[current].msgs)||[];
    const total=msgs.length;
    const allSelected=total>0&&count>=total;
    const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
    allBtn.textContent=allSelected?(isEn?'Clear':'取消全选'):tDesk('batch.selectAll','全选');
  }
}

function enterBatchSelectMode(initialIdx){
  if(!current||!sessions[current])return;
  batchSelectMode=true;
  batchSelectedIndices.clear();
  if(typeof initialIdx==='number'&&Number.isInteger(initialIdx)&&initialIdx>=0){
    const msgs=sessions[current].msgs||[];
    if(initialIdx<msgs.length)batchSelectedIndices.add(initialIdx);
  }
  updateBatchActionBar();
  renderMessages({scrollMode:'preserve'});
}

function exitBatchSelectMode({skipRender=false}={}){
  batchSelectMode=false;
  batchSelectedIndices.clear();
  const bar=$('batchActionBar');
  if(bar)bar.classList.add('hidden');
  const box=$('messages');
  if(box)box.classList.remove('batch-mode');
  if(!skipRender&&current&&sessions[current]){
    renderMessages({scrollMode:'preserve'});
  }
}

function toggleBatchSelectIndex(idx){
  if(!batchSelectMode||!current||!sessions[current])return;
  const i=Number(idx);
  if(!Number.isInteger(i)||i<0)return;
  if(batchSelectedIndices.has(i))batchSelectedIndices.delete(i);
  else batchSelectedIndices.add(i);
  const box=$('messages');
  if(box){
    const row=box.querySelector('.msg-row[data-msg-idx="'+i+'"]');
    if(row){
      const sel=batchSelectedIndices.has(i);
      row.classList.toggle('batch-selected',sel);
      const chk=row.querySelector('.msg-batch-chk input[type="checkbox"]');
      if(chk)chk.checked=sel;
    }
  }
  updateBatchActionBar();
}

function batchSelectAll(){
  if(!batchSelectMode||!current||!sessions[current])return;
  const msgs=sessions[current].msgs||[];
  if(!msgs.length)return;
  const allSelected=batchSelectedIndices.size>=msgs.length;
  batchSelectedIndices.clear();
  if(!allSelected){
    for(let i=0;i<msgs.length;i++)batchSelectedIndices.add(i);
  }
  updateBatchActionBar();
  renderMessages({scrollMode:'preserve'});
}

function batchDeleteSelected(){
  if(!current||!sessions[current]||!batchSelectedIndices.size)return;
  const count=batchSelectedIndices.size;
  if(!window.confirm(tDesk('batch.confirmDelete','确定删除选中的 {count} 条消息吗？',{count})))return;
  const s=sessions[current];
  const nextMsgs=(s.msgs||[]).filter((_,idx)=>!batchSelectedIndices.has(idx));
  s.msgs=nextMsgs;
  const lastMsg=nextMsgs.length?nextMsgs[nextMsgs.length-1]:null;
  s.lastT=lastMsg&&lastMsg.ts?Number(lastMsg.ts):Date.now();
  s.last=lastMsg?(lastMsg.text||''):'';
  persistState();
  exitBatchSelectMode({skipRender:true});
  renderSessions();
  renderMessages({scrollMode:'preserve'});
  toast(tDesk('batch.deleted','已删除 {count} 条消息',{count}),'ok');
}

function openBatchForwardModal(){
  if(!current||!sessions[current]||!batchSelectedIndices.size)return;
  const inp=$('batchForwardSearch');
  if(inp)inp.value='';
  const sub=$('batchForwardSub');
  if(sub){
    const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
    const n=batchSelectedIndices.size;
    sub.textContent=isEn
      ?(`Merge and forward ${n} selected message${n>1?'s':''} via end-to-end encryption.`)
      :(`将选中的 ${n} 条消息合并为端到端加密聊天记录并转发。`);
  }
  renderBatchForwardList();
  openModal('m-batch-forward');
  if(inp)inp.focus();
}

function renderBatchForwardList(){
  const listEl=$('batchForwardList');
  if(!listEl)return;
  const q=String(($('batchForwardSearch')?.value)||'').trim().toLowerCase();
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  const keys=Object.keys(sessions||{});
  const candidates=[];
  const seen=new Set();
  keys.forEach(sid=>{
    const f=friend(sid);
    if(!f||seen.has(sid))return;
    if(f.group&&(f.disbanded||f.kicked))return;
    seen.add(sid);
    candidates.push({sid,f});
  });
  (friends||[]).forEach(f=>{
    if(!f)return;
    const sid=friendId(f);
    if(!sid||seen.has(sid))return;
    if(f.group&&(f.disbanded||f.kicked))return;
    seen.add(sid);
    candidates.push({sid,f});
  });
  const filtered=candidates.filter(({f})=>{
    if(!q)return true;
    return String(f.name||'').toLowerCase().includes(q);
  });
  if(!filtered.length){
    listEl.innerHTML='<div class="hint mut" style="padding:12px 4px;text-align:center">'+esc(isEn?'No matching contacts or groups':'暂无可转发的好友或群聊')+'</div>';
    return;
  }
  listEl.innerHTML=filtered.map(({sid,f})=>{
    const sub=f.group
      ?(isEn?('Group · '+(f.roster?Object.keys(f.roster).length:(f.members.length+1))):('群聊 · '+(f.roster?Object.keys(f.roster).length:(f.members.length+1))+' 人'))
      :(f.online?tDesk('common.online','在线'):tDesk('common.offline','离线'));
    return `<button type="button" class="batch-forward-item" onclick="confirmBatchForward('${esc(sid)}')">
      <div class="avatar">${avatarHTML(f,f.name)}</div>
      <div class="batch-forward-meta">
        <div class="batch-forward-name">${esc(f.name)}</div>
        <div class="batch-forward-sub">${esc(sub)}</div>
      </div>
      <svg class="ic" style="color:var(--accent-ink)"><use href="#i-send"/></svg>
    </button>`;
  }).join('');
}

function formatBatchForwardLine(m,curF){
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  const sender=m.who==='me'
    ?currentDisplayNick()
    :(m.from||(curF&&!curF.group?curF.name:'')||(isEn?'Peer':'对方'));
  let body='';
  if(m.burned)body=isEn?'[Burned]':'[已阅后即焚]';
  else if(m.recall)body=isEn?'[Recalled]':'[已撤回]';
  else if(m.text&&m.text.trim())body=m.text.trim();
  else if(m.img)body=isEn?'[Image]':'[图片]';
  else if(m.audio)body=isEn?'[Voice]':'[语音]';
  else if(m.file&&m.file.name)body=(isEn?'[File: ':'[文件：')+m.file.name+']';
  else if(m.stickerId||m.sticker)body=isEn?'[Sticker]':'[表情包]';
  else body=isEn?'[Message]':'[消息]';
  return sender+': '+body;
}

function confirmBatchForward(targetSid){
  if(!current||!sessions[current]||!batchSelectedIndices.size||!targetSid)return;
  const tf=friend(targetSid);
  if(!tf){toast(tDesk('toast.actionFailed','操作失败：{reason}',{reason:'target_not_found'}),'err');return;}
  const ws=activeWorkspace();
  if(ws&&ws.kind==='cloud'){
    const bl=findDesktopBlacklistedEntry(ws.serverUrl||API);
    if(bl){toast('高危封锁禁止发消息 · '+formatDesktopBlacklistMsg(bl),'err');return;}
  }
  if(tf.pubAlert){toast('对方公钥发生异常变更，请先核对指纹后再转发','err');return;}
  if(tf.group){
    if(typeof normalizeDesktopGroup==='function')normalizeDesktopGroup(tf);
    const GP=window.CFWGroupProtocol;
    if(tf.disbanded){toast('目标群聊已解散','err');return;}
    if(GP&&!GP.getMemberRole(tf,me&&me.fp||'')){toast('你已不在目标群聊中','err');return;}
    const meeting=GP?GP.computeMeetingState(tf,{
      onlineFps:typeof getOnlinePeerFpSet==='function'?getOnlinePeerFpSet():new Set([me&&me.fp].filter(Boolean)),
      cloudLedgerAvailable:typeof hasActiveMod==='function'?hasActiveMod('offline-mailbox'):false,
      myFp:me&&me.fp||''
    }):{canSend:true};
    if(!meeting.canSend){
      toast(meeting.muted?formatDesktopMuteNotice(meeting.muteInfo):tDesk('group.meetingQuiet','目标群聊当前休会肃静，暂时无法发送'),'err');
      return;
    }
  }
  const curF=friend(current);
  const srcMsgs=sessions[current].msgs||[];
  const indices=Array.from(batchSelectedIndices).filter(i=>i>=0&&i<srcMsgs.length).sort((a,b)=>a-b);
  if(!indices.length)return;
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  const builtFwd=(window.CFWChatSearchForward&&typeof CFWChatSearchForward.buildForwardCardPayload==='function')
    ?CFWChatSearchForward.buildForwardCardPayload(indices.map(i=>srcMsgs[i]),{
      lang:isEn?'en':'zh',
      resolveSender:m=>m.who==='me'?currentDisplayNick():(m.from||(curF&&!curF.group?curF.name:'')||(isEn?'Peer':'对方'))
    })
    :null;
  const mergedText=builtFwd?builtFwd.summaryText:((isEn?`[Merged Forward · ${indices.length} message${indices.length>1?'s':''}]`:`[合并转发 · ${indices.length} 条消息]`)+'\n'+indices.map(i=>formatBatchForwardLine(srcMsgs[i],curF)).join('\n'));
  const forwardCard=builtFwd?builtFwd.forwardCard:null;

  sessions[targetSid]=sessions[targetSid]||{unread:0,lastT:Date.now(),msgs:[]};
  const sentMsg=pushMsg(targetSid,'me',mergedText,null,forwardCard?{forwardCard}:undefined);
  if(tf.group){
    if(typeof sendGroupSealedEvent==='function'){
      sendGroupSealedEvent(tf,{
        plaintextObj:{text:mergedText,from:currentDisplayNick(),replyTo:null,...(forwardCard?{forwardCard}:{})},
        kind:'msg',
        mid:sentMsg&&sentMsg.mid,
        ts:(sentMsg&&sentMsg.ts)||Date.now()
      }).then(res=>{
        if(res&&res.ok&&sentMsg){
          sentMsg.receipt=res.delivered>0||res.cloudAppended?'delivered':'sent';
          persistState();
          if(current===targetSid)renderMessages({scrollMode:'preserve'});
        }
      }).catch(err=>{
        toast('群消息转发受阻：'+(err&&err.message||err),'err');
      });
    }
  }else if(tf.real&&window.NET&&sentMsg){
    outboxMessage(friendId(tf),tf.fp,sentMsg,{t:'msg',kind:'text',id:sentMsg.mid,text:mergedText,replyTo:null,ts:Date.now()});
    flushOutbox(tf.fp,true,{force:true}).catch(()=>{});
  }
  closeModal('m-batch-forward');
  exitBatchSelectMode();
  persistState();
  toast(tDesk('batch.forwarded','已合并转发 {count} 条消息',{count:indices.length}),'ok');
}

async function batchExportMedia(){
  if(!current||!sessions[current]||!batchSelectedIndices.size)return;
  const srcMsgs=sessions[current].msgs||[];
  const indices=Array.from(batchSelectedIndices).filter(i=>i>=0&&i<srcMsgs.length).sort((a,b)=>a-b);
  const exportsList=[];
  const attApi=window.cfw&&window.cfw.attachments&&window.cfw.attachments.readDataUrl?window.cfw.attachments:null;
  for(const idx of indices){
    const m=srcMsgs[idx];
    if(!m||m.burned||m.recall)continue;
    let rawUrl=m.img||m.fileData||m.audio||'';
    let fileName=(m.file&&m.file.name)||(m.attachment&&m.attachment.name)||'';
    if(!rawUrl&&m.attachment&&m.attachment.fileId&&attApi){
      try{
        const saved=await attApi.readDataUrl(m.attachment.fileId);
        if(saved&&saved.ok&&saved.dataUrl){
          rawUrl=saved.dataUrl;
          if(!fileName&&saved.name)fileName=saved.name;
        }
      }catch(_){}
    }
    const safeUrl=safeDownloadUrl(rawUrl);
    if(!safeUrl)continue;
    if(!fileName){
      const ext=m.img?'png':m.audio?'webm':'bin';
      fileName='cfw-media-'+(idx+1)+'.'+ext;
    }
    exportsList.push({url:safeUrl,name:fileName});
  }
  if(!exportsList.length){
    const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
    toast(isEn?tDesk('batch.noMedia','No exportable media in selected messages'):'未选中可保存的媒体文件','err');
    return;
  }
  exportsList.forEach((item,n)=>{
    setTimeout(()=>{
      const a=document.createElement('a');
      a.href=item.url;
      a.download=item.name;
      a.style.display='none';
      document.body.appendChild(a);
      a.click();
      setTimeout(()=>a.remove(),120);
    },n*120);
  });
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  toast(isEn?(`Exported ${exportsList.length} media file${exportsList.length>1?'s':''}`):(`已开始保存 ${exportsList.length} 个媒体文件`),'ok');
}

/* ---------- 6. 30-Second First-Run Interactive Onboarding ---------- */
const ONBOARD_STORAGE_KEY='cfw_onboarded_v1';
const ONBOARD_STEP_ARTS=['🔐','💬','🌐'];
let onboardStepIdx=0;

function renderOnboardingStep(){
  const idx=Math.max(0,Math.min(2,Number(onboardStepIdx)||0));
  onboardStepIdx=idx;
  const artEl=$('onboardStepArt');
  const badgeEl=$('onboardStepBadge');
  const titleEl=$('onboardStepTitle');
  const bodyEl=$('onboardStepBody');
  const prevBtn=$('onboardPrevBtn');
  const nextBtn=$('onboardNextBtn');
  if(artEl)artEl.textContent=ONBOARD_STEP_ARTS[idx]||'✨';
  if(badgeEl)badgeEl.textContent=(idx+1)+' / 3';
  const stepNum=idx+1;
  if(titleEl)titleEl.textContent=tDesk('onboard.step'+stepNum+'Title','快速上手');
  if(bodyEl)bodyEl.textContent=tDesk('onboard.step'+stepNum+'Body','');
  document.querySelectorAll('#onboardDots .onboard-dot').forEach(dot=>{
    dot.classList.toggle('active',Number(dot.dataset.step)===idx);
  });
  if(prevBtn)prevBtn.disabled=idx===0;
  if(nextBtn){
    nextBtn.textContent=idx>=2?tDesk('onboard.done','开始使用'):tDesk('onboard.next','下一步');
  }
}

function goToOnboardingStep(idx){
  onboardStepIdx=Math.max(0,Math.min(2,Number(idx)||0));
  renderOnboardingStep();
}

function openOnboardingModal(force=false){
  let seen='';
  try{seen=localStorage.getItem(ONBOARD_STORAGE_KEY)||'';}catch(_){}
  if(!force&&seen==='1')return false;
  onboardStepIdx=0;
  renderOnboardingStep();
  openModal('m-onboarding');
  return true;
}

function onboardStep(delta){
  const next=onboardStepIdx+Number(delta||0);
  if(next<0){
    onboardStepIdx=0;
    renderOnboardingStep();
    return;
  }
  if(next>=3){
    closeOnboardingModal(true);
    return;
  }
  onboardStepIdx=next;
  renderOnboardingStep();
}

function closeOnboardingModal(markDone=true){
  if(markDone){
    try{localStorage.setItem(ONBOARD_STORAGE_KEY,'1');}catch(_){}
  }
  closeModal('m-onboarding');
}

function scheduleFirstRunOnboarding(){
  let seen='';
  try{seen=localStorage.getItem(ONBOARD_STORAGE_KEY)||'';}catch(_){}
  if(seen==='1')return;
  setTimeout(()=>{
    const appScreen=$('screen-app');
    if(!me||!appScreen||appScreen.classList.contains('hidden'))return;
    const anyOpen=document.querySelector('.modal:not(.hidden)');
    if(anyOpen)return;
    openOnboardingModal(false);
  },450);
}

/* ============================================================================
 * Desktop Updater & About/Updates UI (Privacy-First, Ed25519 + SHA-256)
 * ============================================================================ */
const desktopUpdateState={
  checking:false,
  downloading:false,
  verifying:false,
  progressPct:0,
  progressReceived:0,
  progressTotal:0,
  result:null,
  error:'',
  downloadError:'',
  downloadedPath:'',
  compatWarning:null,
  compatDismissedKey:''
};
let _desktopUpdateProgressUnsub=null;

function getDesktopVersionMeta(){
  const v=(window.CFWVersion&&typeof window.CFWVersion==='object')?window.CFWVersion:{};
  const external=String(v.external||v.version||'0.20');
  return {
    external,
    protocol:Number(v.protocol)||2,
    channel:String(v.channel||'stable'),
    repo:String(v.repo||'leleou209/chat-for-world'),
    platform:(window.cfw&&window.cfw.platform)||'win32'
  };
}

function formatUpdateBytes(n){
  const v=Number(n)||0;
  if(v<=0)return '';
  if(v<1024)return v+' B';
  if(v<1024*1024)return (v/1024).toFixed(1)+' KB';
  return (v/(1024*1024)).toFixed(1)+' MB';
}

function openAboutSettings(){
  if(!me)return;
  openSettings();
  setTab('about');
}

function collectConnectedServerOrigins(){
  const list=[];
  const seen=new Set();
  const add=(raw)=>{
    const s=String(raw||'').trim().replace(/\/+$/,'');
    if(!s||seen.has(s))return;
    seen.add(s);
    list.push(s);
  };
  if(typeof getActiveCloudApiBase==='function'){
    const activeBase=getActiveCloudApiBase();
    if(activeBase)add(activeBase);
  }
  if(me&&Array.isArray(me.servers)){
    me.servers.forEach(s=>{if(s&&s.url)add(s.url);});
  }
  if(typeof ensureWsStore==='function'){
    const st=ensureWsStore();
    if(st&&st.workspaces){
      Object.values(st.workspaces).forEach(w=>{
        if(w&&w.kind==='cloud'&&w.serverUrl)add(w.serverUrl);
      });
    }
  }
  if(window.CFWVersion&&window.CFWVersion.officialScoreboardUrl)add(window.CFWVersion.officialScoreboardUrl);
  return list;
}

function renderAboutVersionCard(){
  const meta=getDesktopVersionMeta();
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  const verPill=$('aboutVerPill');
  const verVal=$('aboutVerValue');
  const protoVal=$('aboutProtoValue');
  const chVal=$('aboutChannelValue');
  const chLabel=$('aboutChannelLabel');
  if(verPill)verPill.textContent='v'+meta.external;
  if(verVal)verVal.textContent='v'+meta.external;
  if(protoVal)protoVal.textContent='v'+meta.protocol;
  if(chVal)chVal.textContent=meta.channel;
  if(chLabel)chLabel.textContent=isEn?'Channel':'发布通道';

  const checkBtn=$('btnCheckUpdates');
  if(checkBtn){
    checkBtn.disabled=desktopUpdateState.checking||desktopUpdateState.downloading;
    const span=checkBtn.querySelector('span');
    if(span){
      span.textContent=desktopUpdateState.checking
        ?tDesk('update.checking','正在检查更新…')
        :tDesk('update.checkBtn','检查更新');
    }
  }

  const box=$('updateResultBox');
  if(!box)return;
  if(!desktopUpdateState.checking&&!desktopUpdateState.result&&!desktopUpdateState.error){
    box.classList.add('hidden');
    box.innerHTML='';
    return;
  }
  box.classList.remove('hidden');

  if(desktopUpdateState.checking){
    box.innerHTML=`<div class="update-status-row"><span class="update-status-text">${esc(tDesk('update.checking','正在检查更新…'))}</span></div>`;
    return;
  }

  const res=desktopUpdateState.result;
  if(desktopUpdateState.error||(res&&!res.ok)){
    const reason=desktopUpdateState.error||(res&&res.error)||'network_error';
    box.innerHTML=`<div class="update-status-row"><span class="update-status-text err">${esc(tDesk('update.checkFailed','检查更新失败：{reason}',{reason}))}</span></div>`;
    return;
  }
  if(!res)return;

  const statusText=res.hasUpdate
    ?tDesk('update.available','发现新版本 v{ver}',{ver:res.latestVersion})
    :tDesk('update.upToDate','已是最新版本（v{ver}）',{ver:res.currentVersion||meta.external});
  const statusCls=res.hasUpdate?'avail':'ok';
  const srcHtml=res.sourceLabel
    ?`<span class="update-source-tag">${esc(tDesk('update.sourceMirror','来源：{src}',{src:res.sourceLabel}))}</span>`
    :'';

  let badgeHtml='';
  if(res.verified){
    badgeHtml=`<div class="update-badge verified"><svg class="ic"><use href="#i-shield"/></svg><span>${esc(tDesk('update.verifiedBadge','Ed25519 官方签名已验证'))}</span></div>`;
  }else if(res.hasUpdate||res.advisoryOnly){
    badgeHtml=`<div class="update-badge unverified"><span>⚠</span><span>${esc(tDesk('update.unverifiedWarn','未检测到官方签名清单，仅提供发布页链接，不自动安装'))}</span></div>`;
  }

  const lang=(window.CFWi18n&&typeof CFWi18n.getLang==='function')?CFWi18n.getLang():'zh-CN';
  const rawNotes=res.notes&&typeof res.notes==='object'
    ?(res.notes[lang]||res.notes['zh-CN']||res.notes.en||'')
    :(typeof res.notes==='string'?res.notes:'');
  const trimmedNotes=String(rawNotes||'').trim();
  const notesHtml=trimmedNotes
    ?`<div class="update-notes-box">${esc(trimmedNotes.slice(0,2000))}</div>`
    :'';

  const canDirectDownload=Boolean(res.hasUpdate&&res.verified&&res.asset&&res.asset.url&&res.asset.sha256);
  const assetMetaHtml=canDirectDownload
    ?`<div class="update-asset-meta">${esc(res.asset.fileName)}${res.asset.size?' · '+esc(formatUpdateBytes(res.asset.size)):''}</div>`
    :'';

  const showProgress=desktopUpdateState.downloading||desktopUpdateState.verifying||Boolean(desktopUpdateState.downloadedPath);
  let progText='';
  if(desktopUpdateState.verifying){
    progText=tDesk('update.verifying','正在校验 SHA-256 完整性…');
  }else if(desktopUpdateState.downloading){
    const pct=desktopUpdateState.progressPct||0;
    const bytesInfo=desktopUpdateState.progressTotal>0
      ?` (${formatUpdateBytes(desktopUpdateState.progressReceived)} / ${formatUpdateBytes(desktopUpdateState.progressTotal)})`
      :(desktopUpdateState.progressReceived>0?` (${formatUpdateBytes(desktopUpdateState.progressReceived)})`:'');
    progText=tDesk('update.downloading','正在下载 {pct}%…',{pct})+bytesInfo;
  }else if(desktopUpdateState.downloadedPath){
    progText=tDesk('update.readyInstall','校验通过，正在调起安装…');
  }
  const progressHtml=showProgress
    ?`<div id="updateProgressWrap" class="update-progress-wrap"><div class="update-progress-track"><div id="updateProgressBar" class="update-progress-bar" style="width:${desktopUpdateState.downloadedPath?100:(desktopUpdateState.progressPct||0)}%"></div></div><div id="updateProgressText" class="update-progress-text">${esc(progText)}</div></div>`
    :'';

  let actionHtml='';
  if(res.hasUpdate){
    const backupGuardHtml=`<div class="update-backup-guard"><span>🛡️ ${esc(isEn?'Back up your local encrypted identity & chats before updating.':'升级前建议先导出本地加密备份，保护私钥与聊天记录万无一失')}</span><button type="button" class="btn-mini" id="btnPreUpdateBackup" onclick="openModal('m-backup-export')">${esc(isEn?'Export Backup First':'先导出加密备份')}</button></div>`;
    if(canDirectDownload){
      const btnLabel=desktopUpdateState.verifying
        ?tDesk('update.verifying','正在校验 SHA-256 完整性…')
        :desktopUpdateState.downloading
          ?tDesk('update.downloading','正在下载 {pct}%…',{pct:desktopUpdateState.progressPct||0})
          :tDesk('update.downloadBtn','下载并校验安装');
      actionHtml=`${backupGuardHtml}<div class="update-install-row"><button type="button" class="btn-primary update-install-btn" id="btnInstallUpdate" ${desktopUpdateState.downloading||desktopUpdateState.verifying?'disabled':''} onclick="startDesktopUpdateDownload()"><svg class="ic"><use href="#i-download"/></svg><span>${esc(btnLabel)}</span></button></div>`;
    }else{
      actionHtml=`${backupGuardHtml}<div class="update-install-row"><button type="button" class="btn-mini acc update-install-btn" id="btnInstallUpdate" onclick="openDesktopReleasePage()"><svg class="ic"><use href="#i-download"/></svg><span>${esc(tDesk('update.openReleasePage','打开发布页下载'))}</span></button></div>`;
    }
  }

  const errNoteHtml=desktopUpdateState.downloadError
    ?`<div class="update-err-note">${esc(desktopUpdateState.downloadError)}</div>`
    :'';

  box.innerHTML=`
    <div class="update-status-row">
      <span class="update-status-text ${statusCls}">${esc(statusText)}</span>
      ${srcHtml}
    </div>
    ${badgeHtml}
    ${assetMetaHtml}
    ${notesHtml}
    ${progressHtml}
    ${actionHtml}
    ${errNoteHtml}`;
}

async function checkDesktopUpdates(){
  if(desktopUpdateState.checking||desktopUpdateState.downloading)return;
  if(!window.CFWUpdater||typeof CFWUpdater.checkForUpdates!=='function'){
    toast(tDesk('update.checkFailed','检查更新失败：{reason}',{reason:'updater_unavailable'}),'err');
    return;
  }
  const meta=getDesktopVersionMeta();
  const platform=meta.platform==='linux'
    ?'linux-appimage'
    :(meta.platform==='darwin'?'mac-dmg':'win-setup');
  const serverUrls=collectConnectedServerOrigins();
  const ipcFetch=(window.cfw&&window.cfw.updater&&typeof window.cfw.updater.fetchJson==='function')
    ?(url)=>window.cfw.updater.fetchJson(url)
    :undefined;

  desktopUpdateState.checking=true;
  desktopUpdateState.error='';
  desktopUpdateState.downloadError='';
  desktopUpdateState.downloadedPath='';
  renderAboutVersionCard();

  try{
    const res=await CFWUpdater.checkForUpdates({
      currentVersion:meta.external,
      currentProtocol:meta.protocol,
      platform,
      serverUrls,
      repo:meta.repo,
      allowNetwork:true,
      fetchJson:ipcFetch
    });
    desktopUpdateState.result=res;
    desktopUpdateState.error=(res&&!res.ok)?(res.error||'check_failed'):'';
  }catch(err){
    desktopUpdateState.result=null;
    desktopUpdateState.error=String((err&&err.message)||err||'check_failed');
  }finally{
    desktopUpdateState.checking=false;
    renderAboutVersionCard();
  }
}

async function openDesktopReleasePage(){
  const meta=getDesktopVersionMeta();
  const res=desktopUpdateState.result;
  const fallback=`https://github.com/${meta.repo}/releases`;
  const target=(res&&typeof res.htmlUrl==='string'&&res.htmlUrl.startsWith('https://'))?res.htmlUrl:fallback;
  if(window.cfw&&window.cfw.updater&&typeof window.cfw.updater.openExternalUrl==='function'){
    const r=await window.cfw.updater.openExternalUrl(target).catch(e=>({ok:false,error:String(e&&e.message||e)}));
    if(!r||!r.ok)toast(tDesk('toast.actionFailed','操作失败：{reason}',{reason:(r&&r.error)||'open_failed'}),'err');
  }else{
    window.open(target,'_blank','noopener,noreferrer');
  }
}

async function startDesktopUpdateDownload(){
  if(desktopUpdateState.downloading||desktopUpdateState.verifying)return;
  const res=desktopUpdateState.result;
  if(!res||!res.ok||!res.hasUpdate||!res.verified||!res.manifest||!res.asset){
    toast(tDesk('update.unverifiedWarn','未检测到官方签名清单，仅提供发布页链接，不自动安装'),'err');
    return;
  }
  const updaterBridge=window.cfw&&window.cfw.updater;
  if(!updaterBridge||typeof updaterBridge.downloadAndVerify!=='function'||typeof updaterBridge.openInstaller!=='function'){
    openDesktopReleasePage();
    return;
  }

  // 防御纵深：下载前再次强制校验 Ed25519 官方签名
  if(!window.CFWUpdater||typeof CFWUpdater.verifyManifestSignature!=='function'){
    toast(tDesk('update.unverifiedWarn','未检测到官方签名清单，仅提供发布页链接，不自动安装'),'err');
    return;
  }
  const sigCheck=await CFWUpdater.verifyManifestSignature(res.manifest);
  if(!sigCheck||!sigCheck.verified){
    desktopUpdateState.downloadError=tDesk('update.unverifiedWarn','未检测到官方签名清单，仅提供发布页链接，不自动安装');
    renderAboutVersionCard();
    return;
  }

  // 若已下载并完成 SHA-256 校验，直接再次调起安装器
  if(desktopUpdateState.downloadedPath){
    const openRes=await updaterBridge.openInstaller(desktopUpdateState.downloadedPath).catch(e=>({ok:false,error:String(e&&e.message||e)}));
    if(openRes&&openRes.ok){
      toast(tDesk('update.readyInstall','校验通过，正在调起安装…'),'ok');
      return;
    }
    desktopUpdateState.downloadedPath='';
  }

  const urls=Array.isArray(res.asset.urls)&&res.asset.urls.length?res.asset.urls:[res.asset.url];
  desktopUpdateState.downloading=true;
  desktopUpdateState.verifying=false;
  desktopUpdateState.progressPct=0;
  desktopUpdateState.progressReceived=0;
  desktopUpdateState.progressTotal=Number(res.asset.size)||0;
  desktopUpdateState.downloadError='';
  desktopUpdateState.downloadedPath='';
  renderAboutVersionCard();

  if(_desktopUpdateProgressUnsub){
    try{_desktopUpdateProgressUnsub();}catch(_){}
    _desktopUpdateProgressUnsub=null;
  }
  if(typeof updaterBridge.onProgress==='function'){
    _desktopUpdateProgressUnsub=updaterBridge.onProgress((ev)=>{
      const pct=Math.max(0,Math.min(100,Number(ev&&ev.pct)||0));
      desktopUpdateState.progressPct=pct;
      desktopUpdateState.progressReceived=Number(ev&&ev.received)||0;
      desktopUpdateState.progressTotal=Number(ev&&ev.total)||desktopUpdateState.progressTotal;
      if(pct>=100){desktopUpdateState.verifying=true;}
      const bar=$('updateProgressBar');
      const txt=$('updateProgressText');
      if(bar)bar.style.width=pct+'%';
      if(txt){
        if(desktopUpdateState.verifying){
          txt.textContent=tDesk('update.verifying','正在校验 SHA-256 完整性…');
        }else{
          const bytesInfo=desktopUpdateState.progressTotal>0
            ?` (${formatUpdateBytes(desktopUpdateState.progressReceived)} / ${formatUpdateBytes(desktopUpdateState.progressTotal)})`
            :(desktopUpdateState.progressReceived>0?` (${formatUpdateBytes(desktopUpdateState.progressReceived)})`:'');
          txt.textContent=tDesk('update.downloading','正在下载 {pct}%…',{pct})+bytesInfo;
        }
      }
      const btn=$('btnInstallUpdate');
      const btnSpan=btn&&btn.querySelector('span');
      if(btnSpan){
        btnSpan.textContent=desktopUpdateState.verifying
          ?tDesk('update.verifying','正在校验 SHA-256 完整性…')
          :tDesk('update.downloading','正在下载 {pct}%…',{pct});
      }
    });
  }

  let lastErr='download_failed';
  let verifiedPath='';
  try{
    for(let i=0;i<urls.length;i++){
      const dl=await updaterBridge.downloadAndVerify({
        url:urls[i],
        sha256:res.asset.sha256,
        fileName:res.asset.fileName
      });
      if(dl&&dl.ok&&dl.filePath){
        verifiedPath=dl.filePath;
        break;
      }
      lastErr=(dl&&dl.error)||'download_failed';
      if(lastErr==='sha256_mismatch'){
        break;
      }
    }
  }catch(err){
    lastErr=String((err&&err.message)||err||'download_failed');
  }finally{
    if(_desktopUpdateProgressUnsub){
      try{_desktopUpdateProgressUnsub();}catch(_){}
      _desktopUpdateProgressUnsub=null;
    }
    desktopUpdateState.downloading=false;
    desktopUpdateState.verifying=false;
  }

  if(!verifiedPath){
    const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
    desktopUpdateState.downloadError=lastErr==='sha256_mismatch'
      ?(isEn?'SHA-256 integrity verification failed. Tampered file deleted and install aborted.':'SHA-256 完整性校验失败，已立即删除异常文件并阻止安装。')
      :tDesk('toast.actionFailed','操作失败：{reason}',{reason:lastErr});
    renderAboutVersionCard();
    toast(desktopUpdateState.downloadError,'err');
    return;
  }

  desktopUpdateState.downloadedPath=verifiedPath;
  desktopUpdateState.progressPct=100;
  renderAboutVersionCard();
  toast(tDesk('update.readyInstall','校验通过，正在调起安装…'),'ok');

  const openRes=await updaterBridge.openInstaller(verifiedPath).catch(e=>({ok:false,error:String(e&&e.message||e)}));
  if(!openRes||!openRes.ok){
    desktopUpdateState.downloadError=tDesk('toast.actionFailed','操作失败：{reason}',{reason:(openRes&&openRes.error)||'open_installer_failed'});
    renderAboutVersionCard();
    toast(desktopUpdateState.downloadError,'err');
  }
}

function checkServerVersionCompat(healthData,serverName=''){
  if(!healthData||typeof healthData!=='object'||!window.CFWUpdater||typeof CFWUpdater.checkCompatibility!=='function'){
    desktopUpdateState.compatWarning=null;
    renderVersionCompatBanner();
    return null;
  }
  const meta=getDesktopVersionMeta();
  const compat=CFWUpdater.checkCompatibility({external:meta.external,protocol:meta.protocol},healthData);
  if(compat&&!compat.compatible){
    desktopUpdateState.compatWarning={...compat,serverName:String(serverName||'')};
  }else{
    desktopUpdateState.compatWarning=null;
  }
  renderVersionCompatBanner();
  return compat;
}

function renderVersionCompatBanner(){
  const banner=$('versionCompatBanner');
  const txt=$('versionCompatText');
  if(!banner||!txt)return;
  const w=desktopUpdateState.compatWarning;
  if(!w){
    banner.classList.add('hidden');
    document.body.classList.remove('has-compat-banner');
    return;
  }
  const key=`${w.serverName}|${w.minClientVersion}|${w.serverProtocol}`;
  if(desktopUpdateState.compatDismissedKey===key){
    banner.classList.add('hidden');
    document.body.classList.remove('has-compat-banner');
    return;
  }
  const isEn=window.CFWi18n&&CFWi18n.getLang()==='en';
  let msg='';
  if(w.belowMinClient&&w.minClientVersion){
    msg=tDesk('update.minVersionBanner','当前服务器要求客户端版本 ≥ v{min}（当前 v{cur}），建议尽快升级',{
      min:w.minClientVersion,
      cur:w.localVersion
    });
  }else if(w.protocolMismatch){
    msg=isEn
      ?`This server uses protocol v${w.serverProtocol} (local v${w.localProtocol}). Please upgrade soon.`
      :`当前服务器协议版本为 v${w.serverProtocol}（当前客户端 v${w.localProtocol}），建议尽快升级`;
  }
  if(!msg){
    banner.classList.add('hidden');
    document.body.classList.remove('has-compat-banner');
    return;
  }
  txt.textContent=msg;
  banner.classList.remove('hidden');
  document.body.classList.add('has-compat-banner');
}

function dismissVersionCompatBanner(){
  const w=desktopUpdateState.compatWarning;
  if(w){
    desktopUpdateState.compatDismissedKey=`${w.serverName}|${w.minClientVersion}|${w.serverProtocol}`;
  }
  const banner=$('versionCompatBanner');
  if(banner)banner.classList.add('hidden');
  document.body.classList.remove('has-compat-banner');
}

if(window.CFWi18n&&typeof CFWi18n.applyI18nDom==='function'){
  try{
    CFWi18n.applyI18nDom(document);
    updateBurnTimerOptionsI18n();
    if(typeof applyWizardI18n==='function')applyWizardI18n();
  }catch(_){}
}
try{
  renderAboutVersionCard();
  if(typeof renderChatEmptyActions==='function')renderChatEmptyActions();
}catch(_){}




