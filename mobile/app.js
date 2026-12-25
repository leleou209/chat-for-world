const API_KEY='cfw-mobile-api';
const THEME_KEY='cfw-mobile-theme';
const WALLPAPER_KEY='cfw-mobile-wallpaper';
const WALLPAPER_CUSTOM_KEY='cfw-mobile-wallpaper-custom';
const WALLPAPER_DIM_KEY='cfw-mobile-wallpaper-dim';
const APPEARANCE_VAULT_KEY='cfw_appearance_v1';
let __mobileCustomWallpaperMem='';
const MOBILE_THEMES={
  paper:{label:'浅海 · 白昼',dark:false,meta:'#f2f5f9',top:'#f4f8fb',nav:'#ffffff'},
  deep:{label:'深海 · 夜航',dark:true,meta:'#0b1220',top:'#0e1726',nav:'#0b1220'},
  forest:{label:'翠林 · 青岚',dark:false,meta:'#eef5f0',top:'#eef5f0',nav:'#ffffff'},
  sunset:{label:'暖阳 · 琥珀',dark:false,meta:'#faf3ec',top:'#faf3ec',nav:'#ffffff'},
  sakura:{label:'樱落 · 微光',dark:false,meta:'#faf1f5',top:'#faf1f5',nav:'#ffffff'},
  graphite:{label:'极简 · 石墨',dark:true,meta:'#101214',top:'#181b1f',nav:'#101214'}
};
const MOBILE_WALLPAPERS=new Set(['wave','minimal','dots','aurora','dusk','custom']);
function readAppearanceVault(){
  try{
    if(window.CfwNative&&typeof window.CfwNative.vaultGet==='function'){
      const raw=window.CfwNative.vaultGet(APPEARANCE_VAULT_KEY);
      if(raw){
        const parsed=JSON.parse(raw);
        if(parsed&&typeof parsed==='object')return parsed;
      }
    }
  }catch(e){}
  return null;
}
function saveAppearanceVault(patch){
  try{
    if(!(window.CfwNative&&typeof window.CfwNative.vaultSet==='function'))return false;
    const cur=readAppearanceVault()||{};
    let lsTheme='',lsWp='',lsDim=null,lsCustom='';
    try{lsTheme=localStorage.getItem(THEME_KEY)||'';}catch(e){}
    try{lsWp=localStorage.getItem(WALLPAPER_KEY)||'';}catch(e){}
    try{const d=localStorage.getItem(WALLPAPER_DIM_KEY);if(d!==null)lsDim=Number(d);}catch(e){}
    try{lsCustom=localStorage.getItem(WALLPAPER_CUSTOM_KEY)||'';}catch(e){}
    const next={
      theme:patch&&patch.theme!==undefined?patch.theme:(lsTheme||cur.theme||'paper'),
      wallpaper:patch&&patch.wallpaper!==undefined?patch.wallpaper:(lsWp||cur.wallpaper||'wave'),
      wallpaperDim:patch&&patch.wallpaperDim!==undefined?patch.wallpaperDim:(Number.isFinite(lsDim)?lsDim:(Number.isFinite(Number(cur.wallpaperDim))?Number(cur.wallpaperDim):22)),
      wallpaperCustom:patch&&patch.wallpaperCustom!==undefined?patch.wallpaperCustom:(__mobileCustomWallpaperMem||lsCustom||cur.wallpaperCustom||'')
    };
    return !!window.CfwNative.vaultSet(APPEARANCE_VAULT_KEY,JSON.stringify(next));
  }catch(e){return false;}
}
function restoreAppearanceFromVaultIfNeeded(){
  const v=readAppearanceVault();
  if(!v)return;
  try{
    if(!localStorage.getItem(THEME_KEY)&&v.theme&&Object.prototype.hasOwnProperty.call(MOBILE_THEMES,v.theme)){
      localStorage.setItem(THEME_KEY,v.theme);
    }
  }catch(e){}
  try{
    if(localStorage.getItem(WALLPAPER_DIM_KEY)===null&&Number.isFinite(Number(v.wallpaperDim))){
      localStorage.setItem(WALLPAPER_DIM_KEY,String(Math.max(0,Math.min(65,Number(v.wallpaperDim)))));
    }
  }catch(e){}
  if(typeof v.wallpaperCustom==='string'&&/^data:image\/[a-z0-9.+-]+;base64,/i.test(v.wallpaperCustom)){
    __mobileCustomWallpaperMem=v.wallpaperCustom;
    try{
      if(!localStorage.getItem(WALLPAPER_CUSTOM_KEY))localStorage.setItem(WALLPAPER_CUSTOM_KEY,v.wallpaperCustom);
    }catch(e){}
  }
  try{
    if(!localStorage.getItem(WALLPAPER_KEY)&&v.wallpaper&&MOBILE_WALLPAPERS.has(v.wallpaper)){
      localStorage.setItem(WALLPAPER_KEY,v.wallpaper);
    }
  }catch(e){}
}
function getMobileCustomWallpaperData(){
  if(__mobileCustomWallpaperMem)return __mobileCustomWallpaperMem;
  try{
    const ls=localStorage.getItem(WALLPAPER_CUSTOM_KEY)||'';
    if(ls){__mobileCustomWallpaperMem=ls;return ls;}
  }catch(e){}
  const v=readAppearanceVault();
  if(v&&typeof v.wallpaperCustom==='string'&&/^data:image\/[a-z0-9.+-]+;base64,/i.test(v.wallpaperCustom)){
    __mobileCustomWallpaperMem=v.wallpaperCustom;
    return v.wallpaperCustom;
  }
  return '';
}
function getMobileTheme(){
  let raw='paper';
  try{raw=localStorage.getItem(THEME_KEY)||'paper';}catch(e){}
  return Object.prototype.hasOwnProperty.call(MOBILE_THEMES,raw)?raw:'paper';
}
function notifyF7(reason){try{syncMobileUnreadBadge();}catch(_){}if(typeof window.__cfwF7Sync==='function')window.__cfwF7Sync(reason||'sync');}
function applyMobileTheme(theme,{silent=false}={}){
  const next=Object.prototype.hasOwnProperty.call(MOBILE_THEMES,theme)?theme:'paper';
  const cfg=MOBILE_THEMES[next];
  try{localStorage.setItem(THEME_KEY,next);}catch(e){}
  if(!silent)saveAppearanceVault({theme:next});
  document.body.dataset.theme=next;
  document.documentElement.classList.toggle('dark',cfg.dark);
  const meta=document.querySelector('meta[name="theme-color"]');
  if(meta)meta.setAttribute('content',cfg.meta);
  try{
    if(window.CfwNative&&typeof window.CfwNative.setSystemBars==='function'){
      window.CfwNative.setSystemBars(!cfg.dark,cfg.top,cfg.nav);
    }
  }catch(e){}
  document.querySelectorAll('[data-action="set-theme"]').forEach(el=>el.classList.toggle('active',el.dataset.theme===next));
  notifyF7('theme');
  if(!silent)showToast('已切换风格：'+cfg.label);
}
function getMobileWallpaper(){
  let raw='wave',dimRaw=NaN;
  try{raw=localStorage.getItem(WALLPAPER_KEY)||'wave';}catch(e){}
  try{const d=localStorage.getItem(WALLPAPER_DIM_KEY);dimRaw=d===null?NaN:Number(d);}catch(e){}
  const custom=getMobileCustomWallpaperData();
  const dim=Number.isFinite(dimRaw)?Math.max(0,Math.min(65,dimRaw)):22;
  return {
    id:MOBILE_WALLPAPERS.has(raw)?((raw==='custom'&&!custom)?'wave':raw):'wave',
    hasCustom:!!custom,
    dim
  };
}
function applyMobileWallpaper(wp,{silent=false}={}){
  const next=MOBILE_WALLPAPERS.has(wp)?wp:getMobileWallpaper().id;
  const custom=getMobileCustomWallpaperData();
  const finalWp=(next==='custom'&&!custom)?'wave':next;
  try{localStorage.setItem(WALLPAPER_KEY,finalWp);}catch(e){}
  if(!silent)saveAppearanceVault({wallpaper:finalWp});
  let dimRaw=NaN;
  try{const d=localStorage.getItem(WALLPAPER_DIM_KEY);dimRaw=d===null?NaN:Number(d);}catch(e){}
  const dim=Number.isFinite(dimRaw)?Math.max(0,Math.min(65,dimRaw)):22;
  document.body.dataset.wallpaper=finalWp;
  document.documentElement.style.setProperty('--tg-chat-bg-dim',(dim/100).toFixed(2));
  if(custom&&/^data:image\/[a-z0-9.+-]+;base64,/i.test(custom)){
    document.documentElement.style.setProperty('--tg-chat-custom-bg',`url("${custom.replace(/"/g,'')}")`);
  }else{
    document.documentElement.style.removeProperty('--tg-chat-custom-bg');
  }
  notifyF7('wallpaper');
  if(!silent)showToast('聊天背景已更新（仅存本机）');
}
function setMobileWallpaperDim(val){
  const n=Math.max(0,Math.min(65,Number(val)||0));
  try{localStorage.setItem(WALLPAPER_DIM_KEY,String(n));}catch(e){}
  saveAppearanceVault({wallpaperDim:n});
  applyMobileWallpaper(getMobileWallpaper().id,{silent:true});
}
function setMobileCustomWallpaper(dataUrl){
  if(!dataUrl||!/^data:image\/[a-z0-9.+-]+;base64,/i.test(String(dataUrl)))return showToast('图片格式不支持',true);
  const clean=String(dataUrl);
  __mobileCustomWallpaperMem=clean;
  let lsOk=false;
  try{
    localStorage.setItem(WALLPAPER_CUSTOM_KEY,clean);
    localStorage.setItem(WALLPAPER_KEY,'custom');
    lsOk=true;
  }catch(e){
    try{localStorage.removeItem(WALLPAPER_CUSTOM_KEY);localStorage.setItem(WALLPAPER_KEY,'custom');}catch(e2){}
  }
  const vaultOk=saveAppearanceVault({wallpaper:'custom',wallpaperCustom:clean});
  applyMobileWallpaper('custom',{silent:true});
  if(!lsOk&&!vaultOk){
    showToast('已应用自定义聊天背景（仅本次生效，建议选更小图片以持久化）');
    return;
  }
  showToast('已应用自定义聊天背景（仅存本机）');
}
function clearMobileCustomWallpaper(){
  __mobileCustomWallpaperMem='';
  try{localStorage.removeItem(WALLPAPER_CUSTOM_KEY);localStorage.setItem(WALLPAPER_KEY,'wave');}catch(e){}
  saveAppearanceVault({wallpaper:'wave',wallpaperCustom:''});
  applyMobileWallpaper('wave',{silent:true});
  showToast('已恢复默认聊天背景');
}
function getMobileWorkspaceAvatar(wsId){
  try{
    const wss=ensureMobileWorkspaces();
    const targetId=wsId||state.activeWsId;
    const target=wss&&wss[targetId];
    return (target&&target.space&&target.space.avatarImg)||'';
  }catch(e){return '';}
}
function setMobileWorkspaceAvatar(dataUrl){
  const raw=String(dataUrl||'').trim();
  const isPreset=/^assets\/av-(whale|hat|kite|scarf|hp|sprout)\.jpg$/i.test(raw);
  if(!raw||(!isPreset&&!/^data:image\/[a-z0-9.+-]+;base64,/i.test(raw)))return showToast('头像图片格式不支持',true);
  const wss=ensureMobileWorkspaces();
  const cur=wss&&wss[state.activeWsId];
  if(cur){
    cur.space=cur.space||{sign:'',posts:[]};
    cur.space.avatarImg=raw;
  }
  state.space=cur?cur.space:{sign:'',posts:[],avatarImg:raw};
  persist();render();broadcastMobileSpace();notifyF7('avatar');
  showToast(isPreset?'已切换预设水彩泡泡鲸头像':'已更新当前工作区自定义头像');
}
function clearMobileWorkspaceAvatar(){
  const wss=ensureMobileWorkspaces();
  const cur=wss&&wss[state.activeWsId];
  if(cur&&cur.space)cur.space.avatarImg='';
  state.space=(cur&&cur.space)?cur.space:{sign:'',posts:[],avatarImg:''};
  persist();render();broadcastMobileSpace();notifyF7('avatar');
  showToast('已恢复默认头像');
}
const NOTIFY_PREFS_KEY='cfw-mobile-notify-prefs-v1';
const DEFAULT_NOTIFY_PREFS={notifyEnabled:true,notifyPreview:true,notifySound:true,notifyVibrate:true,keepAliveEnabled:true,sendReadReceipts:true};
function getMobileNotifyPrefs(){
  try{
    const raw=localStorage.getItem(NOTIFY_PREFS_KEY);
    if(raw){
      const parsed=JSON.parse(raw);
      if(parsed&&typeof parsed==='object')return {...DEFAULT_NOTIFY_PREFS,...parsed};
    }
  }catch(e){}
  return {...DEFAULT_NOTIFY_PREFS};
}
function setMobileNotifyPref(key,val){
  const prefs=getMobileNotifyPrefs();
  if(!(key in DEFAULT_NOTIFY_PREFS))return prefs;
  prefs[key]=!!val;
  try{localStorage.setItem(NOTIFY_PREFS_KEY,JSON.stringify(prefs));}catch(e){}
  if(key==='keepAliveEnabled'&&window.CfwNative&&typeof window.CfwNative.setKeepAliveEnabled==='function'){
    try{window.CfwNative.setKeepAliveEnabled(!!val);}catch(e){}
  }
  notifyF7('notify-prefs');
  return prefs;
}
function getAndroidSystemStatus(){
  const bridge=window.CfwNative||window.CFWNative;
  if(!(bridge&&typeof bridge.getSystemStatusJson==='function'))return null;
  try{return JSON.parse(bridge.getSystemStatusJson());}catch(e){return null;}
}
const PRIVACY_SCREEN_KEY='cfw-mobile-privacy-screen';
const NOTIFY_PRIVACY_MODE_KEY='cfw-mobile-notify-privacy-mode';
const KEEPALIVE_MODE_KEY='cfw-mobile-keepalive-mode';
function getMobilePrivacyScreenPref(){try{return localStorage.getItem(PRIVACY_SCREEN_KEY)==='1';}catch(e){return false;}}
function setMobilePrivacyScreen(enabled){
  try{localStorage.setItem(PRIVACY_SCREEN_KEY,enabled?'1':'0');}catch(e){}
  const bridge=window.CfwNative||window.CFWNative;
  if(bridge&&typeof bridge.setPrivacyScreen==='function'){try{return !!bridge.setPrivacyScreen(!!enabled);}catch(e){return false;}}
  return false;
}
function getMobileNotifyPrivacyMode(){
  try{
    const raw=localStorage.getItem(NOTIFY_PRIVACY_MODE_KEY);
    if(raw==='0')return false;
    if(raw==='1')return true;
  }catch(e){}
  const bridge=nativeMobileBridge();
  if(bridge&&typeof bridge.getNotifyPrivacyMode==='function'){
    try{return !!bridge.getNotifyPrivacyMode();}catch(e){}
  }
  return true;
}
function setMobileNotifyPrivacyMode(enabled){
  const next=!!enabled;
  try{localStorage.setItem(NOTIFY_PRIVACY_MODE_KEY,next?'1':'0');}catch(e){}
  const bridge=nativeMobileBridge();
  if(bridge&&typeof bridge.setNotifyPrivacyMode==='function'){
    try{return !!bridge.setNotifyPrivacyMode(next);}catch(e){return next;}
  }
  return next;
}
// 高实时档在历史配置里存在 high / aggressive 两种写法，统一识别为 'high'（UI 口径）。
function getMobileKeepAliveMode(){try{const v=String(localStorage.getItem(KEEPALIVE_MODE_KEY)||'').trim().toLowerCase();return (v==='high'||v==='aggressive')?'high':'balanced';}catch(e){return 'balanced';}}
function setMobileKeepAliveMode(mode){
  const next=mode==='high'?'high':'balanced';
  const bridge=window.CfwNative||window.CFWNative;
  // 先尝试原生落盘；失败时以原生实际档位回滚本地缓存，避免 UI 与原生长期不一致。
  if(bridge&&typeof bridge.setKeepAliveMode==='function'){
    let ok=false;
    try{ok=!!bridge.setKeepAliveMode(next);}catch(e){ok=false;}
    if(!ok){
      let actual='balanced';
      try{const raw=String((typeof bridge.getKeepAliveMode==='function'?bridge.getKeepAliveMode():'')||'').trim().toLowerCase();actual=(raw==='aggressive'||raw==='high')?'high':'balanced';}catch(e){}
      try{localStorage.setItem(KEEPALIVE_MODE_KEY,actual);}catch(e){}
      return false;
    }
  }
  try{localStorage.setItem(KEEPALIVE_MODE_KEY,next);}catch(e){}
  return true;
}
const APP_LOCK_MODE_KEY='cfw-mobile-app-lock-mode';
function normalizeMobileAppLockMode(mode){
  const v=String(mode||'').trim().toLowerCase();
  if(v==='immediate'||v==='0')return 'immediate';
  if(v==='1m'||v==='60'||v==='60s')return '1m';
  if(v==='5m'||v==='300'||v==='300s')return '5m';
  return 'off';
}
function getMobileAppLockMode(){
  const bridge=nativeMobileBridge();
  if(bridge&&typeof bridge.getAppLockMode==='function'){
    try{
      const actual=normalizeMobileAppLockMode(bridge.getAppLockMode());
      try{localStorage.setItem(APP_LOCK_MODE_KEY,actual);}catch(e){}
      return actual;
    }catch(e){}
  }
  try{return normalizeMobileAppLockMode(localStorage.getItem(APP_LOCK_MODE_KEY));}catch(e){return 'off';}
}
function setMobileAppLockMode(mode){
  const next=normalizeMobileAppLockMode(mode);
  const bridge=nativeMobileBridge();
  if(bridge&&typeof bridge.setAppLockMode==='function'){
    let ok=false;
    try{ok=!!bridge.setAppLockMode(next);}catch(e){ok=false;}
    if(!ok){
      let actual='off';
      try{if(typeof bridge.getAppLockMode==='function')actual=normalizeMobileAppLockMode(bridge.getAppLockMode());}catch(e){}
      try{localStorage.setItem(APP_LOCK_MODE_KEY,actual);}catch(e){}
      return false;
    }
  }
  try{localStorage.setItem(APP_LOCK_MODE_KEY,next);}catch(e){}
  return true;
}
function isMobileAppLockAvailable(){
  const bridge=nativeMobileBridge();
  if(bridge&&typeof bridge.isAppLockAvailable==='function'){
    try{return !!bridge.isAppLockAvailable();}catch(e){return false;}
  }
  return false;
}
let _lastUnifiedPushSyncedSig='';
function getMobileUnifiedPushStatus(){
  const fallback={supported:false,enabled:false,distributor:'',distributors:[],endpoint:'',hasEndpoint:false,error:'',hasToken:false};
  const bridge=nativeMobileBridge();
  if(!(bridge&&typeof bridge.getUnifiedPushStatusJson==='function'))return fallback;
  try{
    const parsed=JSON.parse(bridge.getUnifiedPushStatusJson());
    if(!parsed||typeof parsed!=='object')return fallback;
    return {
      supported:parsed.supported!==false,
      enabled:!!parsed.enabled,
      distributor:String(parsed.distributor||''),
      distributors:Array.isArray(parsed.distributors)?parsed.distributors:[],
      endpoint:String(parsed.endpoint||''),
      hasEndpoint:!!(parsed.endpoint&&parsed.enabled),
      error:String(parsed.error||''),
      hasToken:!!parsed.hasToken
    };
  }catch(e){
    return fallback;
  }
}
async function syncUnifiedPushEndpointToServer(force=false){
  const status=getMobileUnifiedPushStatus();
  if(!status.supported)return {ok:false,skipped:'unsupported'};
  if(!(state&&state.authenticated&&state.activeWsId!=='local'&&state.me&&state.me.code&&state.me.deviceId)){
    return {ok:false,skipped:'not_cloud_authenticated'};
  }
  const targetEndpoint=(status.enabled&&status.endpoint&&/^https:\/\//i.test(status.endpoint))?status.endpoint:'';
  if(status.enabled&&!targetEndpoint&&!force){
    return {ok:false,skipped:'awaiting_endpoint'};
  }
  const sig=`${API}|${state.me.code}|${state.me.deviceId}|${targetEndpoint}`;
  if(!force&&_lastUnifiedPushSyncedSig===sig){
    return {ok:true,cached:true,endpoint:targetEndpoint};
  }
  try{
    const response=await mobFetch(`${API}/registry/push-wake`,{
      method:'POST',
      headers:{'content-type':'application/json'},
      body:JSON.stringify({code:state.me.code,deviceId:state.me.deviceId,endpoint:targetEndpoint})
    });
    const data=await response.json().catch(()=>null);
    if(!response.ok||!data||data.ok===false){
      return {ok:false,status:response.status,error:(data&&data.error)||`HTTP ${response.status}`};
    }
    _lastUnifiedPushSyncedSig=sig;
    notifyF7('native-status');
    return {ok:true,enabled:!!data.enabled};
  }catch(err){
    return {ok:false,error:err&&err.message?err.message:String(err)};
  }
}
function setMobileUnifiedPushEnabled(enabled,distributorPkg=''){
  const bridge=nativeMobileBridge();
  if(!(bridge&&typeof bridge.setUnifiedPushEnabled==='function'))return false;
  let ok=false;
  try{ok=!!bridge.setUnifiedPushEnabled(!!enabled,String(distributorPkg||''));}catch(e){ok=false;}
  _lastUnifiedPushSyncedSig='';
  if(!enabled||(ok&&getMobileUnifiedPushStatus().hasEndpoint)){
    syncUnifiedPushEndpointToServer(true).catch(()=>{});
  }
  notifyF7('native-status');
  return ok;
}
function nativeMobileBridge(){return window.CfwNative||window.CFWNative||null;}
let _lastMsgChimeAt=0;
let _msgAudioCtx=null;
function playMobileMsgChime(){
  const prefs=getMobileNotifyPrefs();
  if(!prefs.notifySound)return;
  const now=Date.now();
  if(now-_lastMsgChimeAt<1100)return;
  _lastMsgChimeAt=now;
  try{
    const Ctx=window.AudioContext||window.webkitAudioContext;
    if(!Ctx)return;
    if(!_msgAudioCtx)_msgAudioCtx=new Ctx();
    if(_msgAudioCtx.state==='suspended'&&typeof _msgAudioCtx.resume==='function'){_msgAudioCtx.resume().catch(()=>{});}
    const t=_msgAudioCtx.currentTime;
    const playNote=(freq,start,dur,peak)=>{
      const osc=_msgAudioCtx.createOscillator(),gain=_msgAudioCtx.createGain();
      osc.type='sine';osc.frequency.setValueAtTime(freq,start);
      gain.gain.setValueAtTime(0.0001,start);
      gain.gain.exponentialRampToValueAtTime(peak,start+0.014);
      gain.gain.exponentialRampToValueAtTime(0.0001,start+dur);
      osc.connect(gain);gain.connect(_msgAudioCtx.destination);
      osc.start(start);osc.stop(start+dur+0.02);
    };
    playNote(660,t,0.11,0.08);
    playNote(880,t+0.085,0.16,0.09);
  }catch(e){}
}
function mobileHaptic(kind='send'){
  const prefs=getMobileNotifyPrefs();
  if(!prefs.notifyVibrate)return;
  const now=Date.now();
  if(kind==='send'&&window.__cfwLastSendHapticAt&&now-window.__cfwLastSendHapticAt<120)return;
  if(kind==='send')window.__cfwLastSendHapticAt=now;
  try{
    if(window.CfwNative&&typeof window.CfwNative.haptic==='function'){window.CfwNative.haptic(kind);return;}
    if(navigator.vibrate)navigator.vibrate(kind==='msg'?[25,45,25]:12);
  }catch(e){}
}
function isMobileInBackground(){
  if(window.CfwNative&&typeof window.CfwNative.isForeground==='function'){
    try{return !window.CfwNative.isForeground();}catch(e){}
  }
  return !!document.hidden;
}
function totalMobileUnreadCount(){
  try{
    const wss=ensureMobileWorkspaces();
    return Object.values(wss||{}).reduce((acc,w)=>acc+countMobileWorkspaceAlertableUnread(w),0);
  }catch(e){
    return countMobileWorkspaceAlertableUnread({friends:state&&state.friends,sessions:(state&&state.sessions)||{}});
  }
}
function countMobileSessionAlertableUnread(fr,sess){
  const gp=(typeof globalThis!=='undefined'&&globalThis.CFWGroupProtocol)||null;
  if(gp&&typeof gp.countAlertableSessionUnread==='function'){
    return gp.countAlertableSessionUnread(fr,sess);
  }
  const u=Number(sess&&sess.unread)||0;
  if(u<=0)return 0;
  if(!fr||typeof fr!=='object')return u;
  if(!fr.group)return fr.muted?0:u;
  const mode=(fr.muteMode==='all'||fr.muteMode==='mentions_only'||fr.muteMode==='none')?fr.muteMode:(fr.muted?'mentions_only':'all');
  if(mode==='all')return u;
  if(mode==='none')return 0;
  const msgs=Array.isArray(sess&&sess.messages)?sess.messages:[];
  let mCnt=0;
  for(let i=0;i<msgs.length;i++){
    const m=msgs[i];
    if(m&&!m.recall&&!m.burned&&m.mentionMe&&(m.mentionUnread||!m.read))mCnt++;
  }
  return Math.min(u,mCnt);
}
function countMobileWorkspaceAlertableUnread(w){
  if(!w||!w.sessions)return 0;
  const friendsArr=Array.isArray(w.friends)?w.friends:null;
  let sum=0;
  const entries=Object.entries(w.sessions);
  for(let i=0;i<entries.length;i++){
    const sid=entries[i][0],sess=entries[i][1];
    const u=Number(sess&&sess.unread)||0;
    if(u<=0)continue;
    let fr=null;
    if(friendsArr){
      for(let j=0;j<friendsArr.length;j++){
        if(friendsArr[j]&&friendsArr[j].id===sid){fr=friendsArr[j];break;}
      }
    }
    sum+=countMobileSessionAlertableUnread(fr,sess);
  }
  return sum;
}
let _lastSyncedBadgeCount=-1;
function syncMobileUnreadBadge(force=false){
  try{
    if(!state)return 0;
    const unread=state.authenticated?Math.max(0,totalMobileUnreadCount()|0):0;
    if(!force&&unread===_lastSyncedBadgeCount)return unread;
    _lastSyncedBadgeCount=unread;
    const bridge=nativeMobileBridge();
    if(bridge&&typeof bridge.setUnreadBadgeCount==='function'){
      try{bridge.setUnreadBadgeCount(unread);}catch(e){}
    }
    return unread;
  }catch(e){
    return 0;
  }
}
function getMobileBootstrappedAccounts(){
  try{
    const wss=ensureMobileWorkspaces();
    const list=[];
    const seen=new Set();
    Object.values(wss||{}).forEach(w=>{
      if(!w||w.kind!=='cloud'||!w.bootstrapped)return;
      const key=w.id||normServerKey(w.serverUrl||'');
      if(seen.has(key))return;
      seen.add(key);
      const nick=String(w.cloudNick||(w.id===state.activeWsId?state.me.name:'')||friendlyServerLabel(w.serverUrl)).trim()||'云端马甲';
      list.push({id:key,nick,serverUrl:w.serverUrl||''});
    });
    return list;
  }catch(e){
    return (state.activeWsId!=='local'&&state.me&&state.me.bootstrapped)?[{id:state.activeWsId,nick:state.me.name||'云端马甲',serverUrl:API}]:[];
  }
}
function syncMobileKeepAliveStatus(){
  syncMobileUnreadBadge();
  if(!window.CfwNative)return;
  const prefs=getMobileNotifyPrefs();
  if(!state.authenticated||!prefs.keepAliveEnabled){
    try{window.CfwNative.setKeepAliveEnabled&&window.CfwNative.setKeepAliveEnabled(false);}catch(e){}
    return;
  }
  try{
    if(typeof window.CfwNative.isKeepAliveRunning==='function'&&!window.CfwNative.isKeepAliveRunning()){
      window.CfwNative.setKeepAliveEnabled&&window.CfwNative.setKeepAliveEnabled(true);
    }
    const unread=totalMobileUnreadCount();
    const wsOpen=!!(window.MobileNet&&MobileNet.signalWs&&MobileNet.signalWs.readyState===1&&MobileNet.relayWs&&MobileNet.relayWs.readyState===1);
    const bootList=getMobileBootstrappedAccounts();
    const bootSummary=bootList.length===1
      ?`「${bootList[0].nick}」账户已自举`
      :(bootList.length>1?`有 ${bootList.length} 个账户正在自举`:'');
    const title='Chat for World';
    let subtitle;
    if(unread>0&&bootSummary){
      subtitle=`有 ${unread} 条未读新消息 · ${bootSummary}`;
    }else if(unread>0){
      subtitle=`有 ${unread} 条未读新消息 · 点击立即查看`;
    }else if(bootSummary){
      subtitle=`${bootSummary} · ${wsOpen?'后台加密通道在线':'后台保活运行中'}`;
    }else{
      subtitle=wsOpen?'后台加密通道在线 · 随时接收消息':'后台保活运行中 · 正在保持连接';
    }
    if(typeof window.CfwNative.updateKeepAliveStatus==='function'){
      window.CfwNative.updateKeepAliveStatus(title,subtitle);
    }
  }catch(e){}
}
function triggerMobileIncomingAlert({chatId,title,preview,kind='msg',wsId=null,mentionMe=false,mentionAll=false}){
  // 单会话/群免打扰：普通消息静默（未读仍如实累计）；群 'mentions_only' 下命中 @我/@所有人 时穿透强提醒。
  let penetrated=false;
  try{
    const wss=ensureMobileWorkspaces();
    const ws=wsId&&wss[wsId]?wss[wsId]:(wss[state.activeWsId]||null);
    const fr=ws&&Array.isArray(ws.friends)?ws.friends.find(x=>x&&x.id===chatId):null;
    if(fr&&fr.group){
      const GP=getMobileGP();
      const policy=GP&&typeof GP.resolveGroupNotificationPolicy==='function'
        ?GP.resolveGroupNotificationPolicy(fr,{isMe:false,isLedgerSync:false,mentionMe:!!mentionMe,mentionAll:!!mentionAll})
        :(()=>{
          const mode=(fr.muteMode==='all'||fr.muteMode==='mentions_only'||fr.muteMode==='none')?fr.muteMode:(fr.muted?'mentions_only':'all');
          const hasM=Boolean(mentionMe||mentionAll);
          return {shouldNotify:mode==='all'||(mode==='mentions_only'&&hasM),penetrated:mode==='mentions_only'&&hasM};
        })();
      if(!policy.shouldNotify)return;
      penetrated=Boolean(policy.penetrated);
    }else if(fr&&fr.muted){
      return;
    }
  }catch(e){}
  const prefs=getMobileNotifyPrefs();
  if(!prefs.notifyEnabled)return;
  const safeTitle=(penetrated?`${String(title||'群聊消息').slice(0,38)} · [有人@我]`:String(title||'新消息')).slice(0,48);
  const rawPreview=String(preview||'收到一条新加密消息').replace(/\s+/g,' ').trim().slice(0,120)||'收到一条新加密消息';
  const body=prefs.notifyPreview?(penetrated&&!rawPreview.includes('@')?`[有人@我] ${rawPreview}`:rawPreview):'收到一条新加密消息';
  const inBg=isMobileInBackground();
  const viewingSame=!inBg&&state.page==='chat'&&state.chatId===chatId&&(!wsId||wsId===state.activeWsId);
  if(viewingSame){
    playMobileMsgChime();
    return;
  }
  const unread=Math.max(1,totalMobileUnreadCount());
  syncMobileUnreadBadge();
  if(inBg){
    if(window.CfwNative){
      if(typeof window.CfwNative.notifyChat==='function'){
        window.CfwNative.notifyChat(String(chatId||''),safeTitle,body,kind,unread);
      }else if(typeof window.CfwNative.notify==='function'){
        window.CfwNative.notify(safeTitle,body,kind);
      }
    }
    syncMobileKeepAliveStatus();
    return;
  }
  // 前台但未停留在当前会话：弹出应用内顶部悬浮横幅 + 提示音 + 轻微震动
  playMobileMsgChime();
  mobileHaptic('msg');
  if(typeof window.__cfwF7InAppBanner==='function'){
    window.__cfwF7InAppBanner({chatId:String(chatId||''),wsId:wsId||state.activeWsId,title:safeTitle,body,kind,penetrated});
  }else{
    showToast(`${safeTitle}：${body.slice(0,28)}`);
  }
}
restoreAppearanceFromVaultIfNeeded();
applyMobileTheme(getMobileTheme(),{silent:true});
applyMobileWallpaper(getMobileWallpaper().id,{silent:true});
const DEFAULT_API='';
const LEGACY_API='';
const mascot='assets/mascot-bubble-whale.png';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function safeMediaUrl(raw){
  const s=String(raw||'').trim();
  if(!s)return '';
  if(/^data:(?:image|audio|video)\/[a-z0-9.+-]+(?:;[a-z0-9.=+-]+)*;base64,[a-z0-9+/=_-]+$/i.test(s))return s;
  if(/^blob:/i.test(s))return s;
  if(/^(?:\.\/)?(?:assets|img)\/[a-z0-9._/-]+$/i.test(s)&&!s.includes('..'))return s;
  return '';
}
const initials=name=>String(name||'?').trim().slice(0,1).toUpperCase();
const avatar=(person,cls='')=>person&&person.whale?`<div class="avatar ${cls}"><img src="${mascot}" alt="泡泡鲸"></div>`:`<div class="avatar ${person&&person.group?'group ':''}${cls}">${esc(initials(person&&person.name))}</div>`;
const nowTime=()=>new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
const ACCOUNTS_KEY='cfw-mobile-accounts-v1';
function mobileVaultKey(k){return String(k||'').replace(/::/g,'.').replace(/[^A-Za-z0-9._-]/g,'_').slice(0,64);}
function mobileVaultRead(key){
  try{
    if(window.CfwNative&&typeof window.CfwNative.vaultGet==='function'){
      const v=window.CfwNative.vaultGet(mobileVaultKey(key));
      if(v)return v;
    }
  }catch(e){}
  const ls=localStorage.getItem(key);
  if(ls&&window.CfwNative&&typeof window.CfwNative.vaultSet==='function'){
    try{if(window.CfwNative.vaultSet(mobileVaultKey(key),ls))localStorage.removeItem(key);}catch(e){}
  }
  return ls;
}
function mobileVaultWrite(key,val){
  try{
    if(window.CfwNative&&typeof window.CfwNative.vaultSet==='function'){
      if(window.CfwNative.vaultSet(mobileVaultKey(key),val)){
        try{localStorage.removeItem(key);}catch(e){}
        return;
      }
    }
  }catch(e){}
  try{localStorage.setItem(key,val);}catch(e){}
}
function mobileVaultDelete(key){
  try{localStorage.removeItem(key);}catch(e){}
  try{
    if(window.CfwNative&&typeof window.CfwNative.vaultDelete==='function'){
      window.CfwNative.vaultDelete(mobileVaultKey(key));
    }
  }catch(e){}
}
const SAFE_REACTIONS=new Set(['👍','❤️','😂','😮','🔥','🎉']);
function safeReactionEmoji(raw){const s=String(raw||'').trim();return SAFE_REACTIONS.has(s)?s:null;}
function localFingerprint(){
  let fp=mobileVaultRead(FP_KEY);
  if(fp)return fp;
  const bytes=new Uint8Array(16);crypto.getRandomValues(bytes);
  fp=[...bytes].map(b=>b.toString(16).padStart(2,'0')).join(':').toUpperCase();
  mobileVaultWrite(FP_KEY,fp);
  return fp;
}
function readAccountRegistry(){
  try{
    const raw=JSON.parse(mobileVaultRead(ACCOUNTS_KEY)||'null');
    if(raw&&Array.isArray(raw.accounts)){
      const accounts=raw.accounts.filter(a=>a&&a.id);
      if(accounts.length){
        raw.accounts=accounts;
        // activeId 必须真实存在，否则安全回退到首个账号（防 registry 损坏进入空槽位）。
        if(!accounts.some(a=>a.id===String(raw.activeId||'default')))raw.activeId=accounts[0].id||'default';
        return raw;
      }
    }
  }catch(e){}
  return {activeId:'default',accounts:[{id:'default',label:'默认账户',nick:'',fp:''}]};
}
function saveAccountRegistry(reg){mobileVaultWrite(ACCOUNTS_KEY,JSON.stringify(reg))}
const activeAccountId=readAccountRegistry().activeId||'default';
const STATE_KEY=activeAccountId==='default'?'cfw-mobile-state':('cfw-mobile-state::'+activeAccountId);
const FP_KEY=activeAccountId==='default'?'cfw-mobile-fp':('cfw-mobile-fp::'+activeAccountId);
if(window.MobileNet&&MobileNet.setAccountScope)MobileNet.setAccountScope(activeAccountId);

const state={
  page:'chat',chatId:null,contactFilter:'all',contactId:null,spaceId:'me',fileFilter:'all',
  fileViewMode:'list',fileQuery:'',
  chatSearchOpen:false,chatSearchQuery:'',chatSearchFilter:'all',
  stickerOpen:false,stickerTab:'whale',
  spaceDraftImg:null,
  activeWsId:'local',
  workspaces:null,
  searchMatches:[],
  authenticated:false,
  accountChooserOpen:false,
  pendingGroupInvite:null,
  pendingGroupInvites:[],
  modManifest:null,
  halfTierNotice:null,
  lastLedgerSyncBanner:null,
  onlineRosterCodes:{},
  driveKeys:{},
  composerBurnSec:0,
  burnTick:0,
  batchMode:false,
  batchSelectedMids:[],
  uiLang:(typeof window!=='undefined'&&window.CFWi18n&&typeof window.CFWi18n.getLang==='function')?window.CFWi18n.getLang():'zh-CN',
  updateState:{checking:false,result:null,progress:null,compatWarning:null,compatDismissed:false},
  me:{name:'',localNick:'',sign:'',code:null,credentialCode:null,vc:null,pub:null,deviceId:null,whale:true,bootstrapped:false,fp:localFingerprint()},
  blockedPeers:[], // 纯本地黑名单（按 fp/cloudNick），绝不上传云端
  servers:[],
  friends:[], sessions:{}, files:[], folders:[], outbox:[]
};
const mobileFriendAddVcCache={};
const mobileTypingTimers={};
let mobileLastTypingSentAt=0;
const mobileAttachmentProgressLast={};
const ATTACH_DB=activeAccountId==='default'?'cfw-mobile-attachments-v1':('cfw-mobile-attachments-v1::'+activeAccountId);
let shareConcurrency=1,activeAttachmentTransfers=0;
const attachmentSlotWaiters=[];
function normalizeMobileShareConcurrency(value){const n=Number(value);return Number.isSafeInteger(n)&&n>0?n:1}
function pumpMobileAttachmentSlots(){const limit=normalizeMobileShareConcurrency(shareConcurrency);while(activeAttachmentTransfers<limit&&attachmentSlotWaiters.length)attachmentSlotWaiters.shift()()}
function acquireMobileAttachmentSlot(){return new Promise(resolve=>{const grant=()=>{activeAttachmentTransfers++;let released=false;resolve(()=>{if(released)return;released=true;activeAttachmentTransfers=Math.max(0,activeAttachmentTransfers-1);pumpMobileAttachmentSlots()})};if(activeAttachmentTransfers<normalizeMobileShareConcurrency(shareConcurrency))grant();else attachmentSlotWaiters.push(grant)})}
function setMobileShareConcurrency(value){shareConcurrency=normalizeMobileShareConcurrency(value);pumpMobileAttachmentSlots();renderFiles()}
let attachDbPromise=null;
function openAttachmentDb(){
  if(attachDbPromise)return attachDbPromise;
  if(!window.indexedDB)return Promise.resolve(null);
  attachDbPromise=new Promise((resolve,reject)=>{
    const request=indexedDB.open(ATTACH_DB,2);
    request.onupgradeneeded=()=>{
      const db=request.result;
      if(!db.objectStoreNames.contains('attachments'))db.createObjectStore('attachments',{keyPath:'fileId'});
      const receiving=db.objectStoreNames.contains('receiving')?request.transaction.objectStore('receiving'):db.createObjectStore('receiving',{keyPath:'fileId'});
      if(!receiving.indexNames.contains('updatedAt'))receiving.createIndex('updatedAt','updatedAt',{unique:false});
      const chunks=db.objectStoreNames.contains('chunks')?request.transaction.objectStore('chunks'):db.createObjectStore('chunks',{keyPath:'id'});
      if(!chunks.indexNames.contains('fileId'))chunks.createIndex('fileId','fileId',{unique:false});
    };
    request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error||new Error('附件数据库打开失败'));
  });
  return attachDbPromise;
}
function attachmentTx(db,stores,mode,run){
  return new Promise((resolve,reject)=>{const tx=db.transaction(stores,mode);let result;try{result=run(tx)}catch(error){reject(error);return}tx.oncomplete=()=>resolve(result);tx.onerror=()=>reject(tx.error||new Error('附件事务失败'));tx.onabort=()=>reject(tx.error||new Error('附件事务中止'))});
}
function clearMobileReceiveChunks(db,fileId){
  return new Promise((resolve,reject)=>{const tx=db.transaction('chunks','readwrite'),index=tx.objectStore('chunks').index('fileId'),request=index.openCursor(IDBKeyRange.only(fileId));request.onsuccess=()=>{const cursor=request.result;if(cursor){cursor.delete();cursor.continue()}};request.onerror=()=>reject(request.error||new Error('附件分块清理失败'));tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error||new Error('附件分块清理失败'));tx.onabort=()=>reject(tx.error||new Error('附件分块清理中止'))});
}
function mobileAttachmentReceiveStore(){
  const store={
    async begin(meta){
      const db=await openAttachmentDb();if(!db)return {received:[]};
      const existing=await new Promise((resolve,reject)=>{const tx=db.transaction('receiving','readonly'),request=tx.objectStore('receiving').get(meta.fileId);request.onsuccess=()=>resolve(request.result||null);request.onerror=()=>reject(request.error||new Error('附件任务读取失败'))});
      if(existing&&existing.totalChunks===meta.totalChunks&&Number(existing.size)===Number(meta.size)&&String(existing.sha256||'')===String(meta.sha256||''))return {received:Array.isArray(existing.received)?existing.received:[]};
      await clearMobileReceiveChunks(db,meta.fileId);
      const record={fileId:meta.fileId,totalChunks:meta.totalChunks,size:Number(meta.size)||0,sha256:String(meta.sha256||''),received:[],receivedBytes:0,meta:{...meta},updatedAt:Date.now()};
      await attachmentTx(db,'receiving','readwrite',tx=>tx.objectStore('receiving').put(record));
      return {received:[]};
    },
    async writeChunk(meta){
      const db=await openAttachmentDb();if(!db)return;
      const fileId=String(meta.fileId||''),seq=Number(meta.seq),part=String(meta.part||''),bytes=attachmentBytes('data:application/octet-stream;base64,'+part);
      await attachmentTx(db,['receiving','chunks'],'readwrite',tx=>{
        const receiving=tx.objectStore('receiving'),chunks=tx.objectStore('chunks'),chunkId=fileId+'|'+seq;
        chunks.put({id:chunkId,fileId,seq,totalChunks:Number(meta.totalChunks),bytes:bytes.buffer,byteLength:bytes.byteLength,storage:'binary-v1'});
        const request=receiving.get(fileId);request.onsuccess=()=>{const record=request.result;if(!record)return;const has=Array.isArray(record.received)&&record.received.includes(seq);record.received=Array.from(new Set([...(record.received||[]),seq])).sort((a,b)=>a-b);if(!has)record.receivedBytes=Number(record.receivedBytes||0)+bytes.byteLength;record.updatedAt=Date.now();receiving.put(record)};
      });
    },
    async finish(meta){
      const db=await openAttachmentDb();if(!db)return null;
      const record=await new Promise((resolve,reject)=>{const tx=db.transaction('receiving','readonly'),request=tx.objectStore('receiving').get(meta.fileId);request.onsuccess=()=>resolve(request.result||null);request.onerror=()=>reject(request.error||new Error('附件任务读取失败'))});
      if(!record||!Array.isArray(record.received)||record.received.length!==Number(meta.totalChunks))throw new Error('附件分块尚未收齐');
      const chunks=await new Promise((resolve,reject)=>{const tx=db.transaction('chunks','readonly'),request=tx.objectStore('chunks').index('fileId').getAll(IDBKeyRange.only(meta.fileId));request.onsuccess=()=>resolve((request.result||[]).sort((a,b)=>a.seq-b.seq));request.onerror=()=>reject(request.error||new Error('附件分块读取失败'))});
      if(chunks.length!==Number(meta.totalChunks))throw new Error('附件分块记录缺失');
      const mime=String(meta.mime||'application/octet-stream').toLowerCase().split(';')[0].trim()||'application/octet-stream';
      const parts=chunks.map(item=>item&&item.bytes&&typeof item.bytes.byteLength==='number'?new Uint8Array(item.bytes):item&&item.bytes instanceof Uint8Array?item.bytes:attachmentBytes('data:application/octet-stream;base64,'+String(item&&item.part||'')));
      if(typeof Blob==='function')return mobileBlobToDataUrl(new Blob(parts,{type:mime})).then(dataUrl=>({dataUrl,mime,size:parts.reduce((sum,part)=>sum+part.byteLength,0),storage:'binary-v1'}));
      const raw=chunks.map(item=>String(item&&item.part||'')).join('');
      return {dataUrl:'data:'+mime+';base64,'+raw,mime,size:Math.max(0,Math.floor(raw.length*3/4)),storage:'data-url-fallback'};
    },
    async abort(fileId){const db=await openAttachmentDb();if(!db)return;await clearMobileReceiveChunks(db,fileId);await attachmentTx(db,'receiving','readwrite',tx=>tx.objectStore('receiving').delete(fileId))},
    async complete(fileId){const db=await openAttachmentDb();if(!db)return;await clearMobileReceiveChunks(db,fileId);await attachmentTx(db,'receiving','readwrite',tx=>tx.objectStore('receiving').delete(fileId))}
  };
  return store;
}
const MobileAttachmentStore=mobileAttachmentReceiveStore();
window.MobileAttachmentStore=MobileAttachmentStore;
function attachmentBytes(dataUrl){
  const value=String(dataUrl||''),comma=value.indexOf(',');if(comma<0)throw new Error('附件数据格式无效');
  const raw=value.slice(comma+1),normalized=raw.replace(/-/g,'+').replace(/_/g,'/'),bin=atob(normalized),bytes=new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);return bytes;
}
function mobileDataUrlMime(dataUrl){
  const match=String(dataUrl||'').match(/^data:([^;,]+)?(?:;[^,]*)?,/i);
  return match&&match[1]?match[1].toLowerCase():'application/octet-stream';
}
function mobileDataUrlToBlob(dataUrl,mime){
  if(typeof Blob!=='function')return null;
  return new Blob([attachmentBytes(dataUrl)],{type:String(mime||mobileDataUrlMime(dataUrl))});
}
function mobileBytesToBase64(bytes){
  const value=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes||[]);let out='';
  for(let offset=0;offset<value.length;offset+=0x8000)out+=String.fromCharCode(...value.subarray(offset,Math.min(value.length,offset+0x8000)));
  return btoa(out);
}
function mobileBlobToDataUrl(blob){
  if(!blob)return Promise.resolve(null);
  if(typeof FileReader==='function')return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result||''));reader.onerror=()=>reject(reader.error||new Error('附件读取失败'));reader.readAsDataURL(blob)});
  if(typeof blob.arrayBuffer==='function')return blob.arrayBuffer().then(buffer=>'data:'+(blob.type||'application/octet-stream')+';base64,'+mobileBytesToBase64(new Uint8Array(buffer)));
  return Promise.reject(new Error('当前设备不支持二进制附件读取'));
}
async function attachmentHash(dataUrl){
  const bytes=attachmentBytes(dataUrl),digest=await crypto.subtle.digest('SHA-256',bytes);
  return [...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');
}
function mobileAttachmentId(){const bytes=new Uint8Array(12);crypto.getRandomValues(bytes);return 'f:'+Date.now().toString(36)+':'+[...bytes].map(b=>b.toString(16).padStart(2,'0')).join('')}
function attachmentMetaOnly(meta){
  const out={};
  ['fileId','kind','name','mime','size','thumbnail','totalChunks','chunkSize','sha256','transferState'].forEach(key=>{
    if(meta&&meta[key]!==undefined&&meta[key]!==null)out[key]=meta[key];
  });
  return out;
}
function attachmentTransferMeta(dataUrl,meta){
  const value=String(dataUrl||''),raw=value.slice(value.indexOf(',')+1);
  return {...meta,totalChunks:Math.max(1,Math.ceil(raw.length/48000)),chunkSize:48000};
}
function createMobileAttachmentThumbnail(dataUrl,opts){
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
function createMobileVideoThumbnail(dataUrl){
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
function mobileAttachmentThumbnailData(meta){
  const thumb=meta&&meta.thumbnail;
  const value=thumb&&(typeof thumb.thumbDataUrl==='string'&&thumb.thumbDataUrl?thumb.thumbDataUrl:(typeof thumb.dataUrl==='string'?thumb.dataUrl:''));
  return /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]*={0,2}$/i.test(value)&&value.length<=180000?value:null;
}
const _mobAutoPullAttempted=new Set();
const _mobAutoPullQueue=[];
let _mobAutoPullActive=0;
function pumpMobileProgressivePullQueue(){
  while(_mobAutoPullActive<2&&_mobAutoPullQueue.length){
    const fid=_mobAutoPullQueue.shift();
    if(!fid)continue;
    _mobAutoPullActive++;
    requestMobileAttachmentPull(fid,0).catch(()=>{}).finally(()=>{
      _mobAutoPullActive=Math.max(0,_mobAutoPullActive-1);
      pumpMobileProgressivePullQueue();
    });
  }
}
function scheduleMobileProgressiveImagePull(chatId,message){
  const fid=message&&message.attachment&&message.attachment.fileId?String(message.attachment.fileId):'';
  if(!chatId||!fid||message.who!=='them'||message.img||String(message.attachment.transferState||'')!=='ready')return;
  if(_mobAutoPullAttempted.has(fid))return;
  const f=friend(chatId);
  if(!f||!f.real||!f.fp||!window.MobileNet)return;
  _mobAutoPullAttempted.add(fid);
  if(_mobAutoPullAttempted.size>500){
    const first=_mobAutoPullAttempted.values().next().value;
    if(first)_mobAutoPullAttempted.delete(first);
  }
  _mobAutoPullQueue.push(fid);
  setTimeout(pumpMobileProgressivePullQueue,20);
}
async function saveMobileAttachment(dataUrl,meta){
  const base=attachmentMetaOnly(meta),sha256=base.sha256||await attachmentHash(dataUrl);base.sha256=sha256;
  const db=await openAttachmentDb();
  if(db){
    const blob=mobileDataUrlToBlob(dataUrl,base.mime),record={fileId:base.fileId,blob,mime:base.mime,name:base.name,size:base.size,sha256:base.sha256,storage:blob?'binary-v1':'data-url-fallback'};
    if(!blob)record.dataUrl=dataUrl;
    await new Promise((resolve,reject)=>{const tx=db.transaction('attachments','readwrite');tx.objectStore('attachments').put(record);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error||new Error('附件写入失败'))})
  }
  return base;
}
async function readMobileAttachment(fileId){
  const preferBlob=arguments[1]&&arguments[1].preferBlob===true;
  const db=await openAttachmentDb();if(!db)return null;
  const record=await new Promise((resolve,reject)=>{const tx=db.transaction('attachments','readonly'),request=tx.objectStore('attachments').get(fileId);request.onsuccess=()=>resolve(request.result||null);request.onerror=()=>reject(request.error||new Error('附件读取失败'))});
  if(record&&!preferBlob&&!record.dataUrl&&record.blob)record.dataUrl=await mobileBlobToDataUrl(record.blob);
  return record;
}
const pendingMobileAttachments={};
function markMobileAttachmentFailed(fileId){
  if(!fileId)return;
  state.sessions&&Object.values(state.sessions).forEach(session=>(session.messages||[]).forEach(message=>{if(message.attachment&&message.attachment.fileId===fileId)message.attachment={...message.attachment,transferState:'failed'}}));
  const file=state.files.find(item=>item.fileId===fileId);if(file)file.status='传输失败';
  persist();render();
}
const SINGAPORE_API='';
function rewriteLegacySgUrl(u){
  return typeof u==='string'?u:'';
}
function rewriteLegacySgWsId(id){
  return typeof id==='string'?id:'';
}
const TRUST_WALL_CACHE_KEY='cfw-trust-wall-cache-v1';
const OFFICIAL_SEED_SERVERS=[];
function extractMobileHostInfo(rawUrl){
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
function loadMobileTrustWallCache(){
  try{
    const raw=localStorage.getItem(TRUST_WALL_CACHE_KEY);
    if(raw){
      const parsed=JSON.parse(raw);
      if(parsed&&typeof parsed==='object'){
        const now=Date.now();
        return {
          authority:parsed.authority||null,
          servers:Array.isArray(parsed.servers)&&parsed.servers.length?parsed.servers.map(s=>s&&s.endpoint?({...s,endpoint:rewriteLegacySgUrl(s.endpoint)}):s):OFFICIAL_SEED_SERVERS.slice(),
          blacklist:Array.isArray(parsed.blacklist)?parsed.blacklist.filter(b=>b&&Number(b.expiresAt||0)>now):[],
          updatedAt:Number(parsed.updatedAt)||0
        };
      }
    }
  }catch(e){}
  return {authority:{nodeId:'cf-official',cores:10,unitType:'cf-cluster'},servers:OFFICIAL_SEED_SERVERS.slice(),blacklist:[],updatedAt:0};
}
let mobileTrustWallState=loadMobileTrustWallCache();
function saveMobileTrustWallCache(){
  try{localStorage.setItem(TRUST_WALL_CACHE_KEY,JSON.stringify(mobileTrustWallState));}catch(e){}
}
function findMobileBlacklistedEntry(url,nodeId=''){
  const now=Date.now();
  const list=(mobileTrustWallState&&mobileTrustWallState.blacklist)||[];
  const info=extractMobileHostInfo(url);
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
function formatBlacklistBlockMsg(bl){
  const days=Math.max(1,Math.ceil((Number(bl.expiresAt||Date.now())-Date.now())/(24*3600*1000)));
  return `高危封锁（剩余 ${days} 天）：${bl.reason||'已被大服联合网驱逐'}（通报大服：${bl.issuedBy||'联合评议网'}）`;
}
function getMobileTrustWall(){return mobileTrustWallState;}
async function fetchMobileTrustWall(explicitSource=''){
  const mergedMap=new Map();
  OFFICIAL_SEED_SERVERS.forEach(s=>mergedMap.set(normServerKey(s.endpoint),{...s,fromOfficialScoreboard:true}));
  let authority=mobileTrustWallState.authority;
  let blacklist=Array.isArray(mobileTrustWallState.blacklist)?mobileTrustWallState.blacklist:[];
  let fetchedAny=false;

  // 1) 优先从官方公开空核评分板（CFWVersion.officialScoreboardUrl）拉取已登记的评分服务器（严格按一服一码 serverPubKey 去重）
  const spkIndex=new Map();
  const resolveWallKey=(s)=>{
    const spk=String((s&&s.serverPubKey)||'').trim();
    if(spk&&spkIndex.has(spk))return spkIndex.get(spk);
    const k=spk?('spk:'+spk):(s&&s.url?normServerKey(s.url):(s&&s.endpoint?normServerKey(s.endpoint):('id:'+(s&&s.nodeId||''))));
    if(spk)spkIndex.set(spk,k);
    return k;
  };
  const officialSbUrl=String((window.CFWVersion&&window.CFWVersion.officialScoreboardUrl)||'').trim().replace(/\/+$/,'');
  if(officialSbUrl&&/^https?:\/\//i.test(officialSbUrl)){
    try{
      const sbRes=await fetchWithTimeout(`${officialSbUrl}/scoreboard`,{scopeSignal:false},5000);
      const sbData=await sbRes.json().catch(()=>null);
      if(sbRes.ok&&sbData&&sbData.ok&&Array.isArray(sbData.servers)){
        fetchedAny=true;
        authority=sbData.scoreboardHost||authority||'官方评分板';
        sbData.servers.forEach(s=>{
          if(!s||!s.url)return;
          const k=resolveWallKey(s);
          const sc=Number(s.score??80);
          const eps=Array.isArray(s.endpoints)&&s.endpoints.length
            ? s.endpoints.map(e=>typeof e==='string'?{url:e,status:'alive'}:{url:e.url,status:e.status||'alive',failStreak:Number(e.failStreak)||0,lastError:e.lastError||''}).filter(e=>e.url)
            : [{url:s.url,status:'alive',failStreak:0,lastError:''}];
          mergedMap.set(k,{
            ...(mergedMap.get(k)||{}),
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

  // 2) 同步拉取已连接大服的 /trust/wall（按一服一码 + 入口 URL 归并去重）
  const sources=[explicitSource,API,DEFAULT_API].map(s=>String(s||'').trim().replace(/\/+$/,'')).filter((v,i,a)=>v&&/^https?:\/\//i.test(v)&&a.indexOf(v)===i);
  for(const src of sources){
    try{
      const res=await fetchWithTimeout(`${src}/trust/wall`,{scopeSignal:false},5000);
      const data=await res.json().catch(()=>null);
      if(res.ok&&data&&data.ok&&Array.isArray(data.servers)){
        fetchedAny=true;
        authority=data.authority||authority;
        if(Array.isArray(data.blacklist))blacklist=data.blacklist;
        data.servers.forEach(s=>{
          let k=resolveWallKey(s);
          if(!mergedMap.has(k)&&s&&s.endpoint){
            const targetNorm=normServerKey(s.endpoint);
            for(const [ek,ev] of mergedMap.entries()){
              if(ev&&((ev.endpoint&&normServerKey(ev.endpoint)===targetNorm)||(Array.isArray(ev.endpoints)&&ev.endpoints.some(ep=>ep&&ep.url&&normServerKey(ep.url)===targetNorm)))){
                k=ek;break;
              }
            }
          }
          const prev=mergedMap.get(k)||{};
          const merged={...prev,...s};
          // 官方评分板条目默认受保护：除非 /trust/wall 明确标为 high-risk，否则不得把
          // 已核验状态/准入形态/多入口列表降级覆盖为 unverified，避免「选用此服」误弹陌生服务器提醒。
          if(prev.fromOfficialScoreboard&&s.status!=='high-risk'){
            merged.status=prev.status==='offline'?'offline':'verified';
            merged.verifiedStructure=true;
            if(prev.accessMode)merged.accessMode=prev.accessMode;
            if(prev.encryptedGate)merged.encryptedGate=prev.encryptedGate;
            if(prev.serverPubKey)merged.serverPubKey=prev.serverPubKey;
            if(prev.serverFp)merged.serverFp=prev.serverFp;
            if(Array.isArray(prev.endpoints)&&prev.endpoints.length)merged.endpoints=prev.endpoints;
            merged.fromOfficialScoreboard=true;
          }
          mergedMap.set(k,merged);
        });
        break;
      }
    }catch(e){}
  }

  if(fetchedAny){
    mobileTrustWallState={
      authority,
      servers:[...mergedMap.values()].sort((a,b)=>(Number(b.trustScore??80)-Number(a.trustScore??80))),
      blacklist,
      updatedAt:Date.now()
    };
    saveMobileTrustWallCache();
    notifyF7('trust-wall');
  }
  return mobileTrustWallState;
}
function reportMobileTrustSighting(endpoint,action='search',nodeId=''){
  const ep=String(endpoint||'').trim().replace(/\/+$/,'');
  if(!ep)return;
  const authUrl=String(API||DEFAULT_API).trim().replace(/\/+$/,'');
  if(!authUrl)return;
  fetchWithTimeout(`${authUrl}/trust/sighting`,{
    method:'POST',
    scopeSignal:false,
    headers:{'content-type':'application/json'},
    body:JSON.stringify({endpoint:ep,nodeId:nodeId||'',action})
  },4000).catch(()=>{});
}
async function submitMobileTrustWarning(targetNodeId,endpoint,reason=''){
  if(!state.me||!state.me.code||!window.MobileNet||!MobileNet.sessionToken){
    showToast('请先登录已接入的云端服务器后再提交预警',true);
    return {ok:false};
  }
  const authUrl=String(API||DEFAULT_API).trim().replace(/\/+$/,'');
  if(!authUrl){
    showToast('尚未配置服务器地址',true);
    return {ok:false};
  }
  try{
    const res=await fetchWithTimeout(`${authUrl}/trust/report`,{
      method:'POST',
      scopeSignal:false,
      headers:{'content-type':'application/json',...MobileNet.authHeaders()},
      body:JSON.stringify({targetNodeId:targetNodeId||'',endpoint:endpoint||'',reason:String(reason||'用户提交危险预警').slice(0,160)})
    },6000);
    const data=await res.json().catch(()=>null);
    if(!res.ok||!data||!data.ok)throw new Error((data&&data.error)||`HTTP ${res.status}`);
    showToast(data.downgraded?'已记录预警并触发该服降档复检（黄灯预警）':'已上报危险预警，达到独立用户阈值后将自动降档复检');
    fetchMobileTrustWall(authUrl).catch(()=>{});
    return data;
  }catch(err){
    showToast(`提交预警失败：${err&&err.message||err}`,true);
    return {ok:false};
  }
}

let mobileWsAbortCtrl=typeof AbortController==='function'?new AbortController():null;
let mobileSwitchTimer=null;
let mobileOutboxDelayTimer=null;
let mobileGraceTimer=null;
let mobileConnectTimeoutTimer=null;
window.__mobileNetState={phase:'idle',wsId:'local',message:'',graceUntil:0,since:0};
function isSupersededError(err){
  return !!(err&&(err.cfwSuperseded===true||err.code==='WORKSPACE_SWITCHED'));
}
function isTimeoutError(err){
  return !!(err&&(err.code==='REQUEST_TIMEOUT'||err.name==='AbortError'||/超时|timeout/i.test(String(err.message||''))));
}
function setMobileNetPhase(phase,wsId,message='',graceMs=0){
  const now=Date.now();
  window.__mobileNetState={phase,wsId:wsId||state.activeWsId,message:String(message||''),graceUntil:graceMs>0?now+graceMs:0,since:now};
  if(mobileGraceTimer){clearTimeout(mobileGraceTimer);mobileGraceTimer=null;}
  if(graceMs>0){
    mobileGraceTimer=setTimeout(()=>{mobileGraceTimer=null;notifyF7('net-grace');},graceMs+60);
  }
  updateHeader();
  notifyF7('net-phase');
}
function abortWorkspaceInFlight(){
  if(mobileSwitchTimer){clearTimeout(mobileSwitchTimer);mobileSwitchTimer=null;}
  if(mobileOutboxDelayTimer){clearTimeout(mobileOutboxDelayTimer);mobileOutboxDelayTimer=null;}
  if(mobileConnectTimeoutTimer){clearTimeout(mobileConnectTimeoutTimer);mobileConnectTimeoutTimer=null;}
  if(typeof clearMobileInitRetry==='function')clearMobileInitRetry();
  if(mobileWsAbortCtrl){
    try{mobileWsAbortCtrl.abort();}catch(e){}
  }
  if(typeof AbortController==='function')mobileWsAbortCtrl=new AbortController();
}
const CFW_GATE_ERROR_TEXT={
  encrypted_access_required:'该服务器为加密核，请输入服主发放的入服密钥或签名票据',
  invalid_access_proof:'入服密钥错误，请核对后重试',
  access_challenge_expired:'入服挑战已过期，请直接再试一次',
  access_ticket_exhausted:'该签名票据已用尽，请联系服主重新签发',
  access_ticket_revoked:'该签名票据已吊销，请联系服主重新签发',
  invalid_access_ticket:'签名入服票据无效，请检查链接或联系服主',
  shell_core_no_im:'该节点为空核挂件，不提供聊天注册，请从评分板选择聊天服务器',
  rate_limited:'操作过于频繁，请稍后再试'
};
function friendlyCfwGateError(msg){
  const m=String(msg||'').match(/encrypted_access_required|invalid_access_proof|access_challenge_expired|access_ticket_exhausted|access_ticket_revoked|invalid_access_ticket|shell_core_no_im|rate_limited/);
  return m?(CFW_GATE_ERROR_TEXT[m[0]]||''):'';
}
function formatNetworkError(err,targetUrl){
  if(isSupersededError(err))return '';
  const msg=String(err&&err.message||err||'网络异常');
  const mapped=friendlyCfwGateError(msg);
  if(mapped)return mapped;
  const isTimeout=isTimeoutError(err);
  const isWorkers=String(targetUrl||API).includes('workers.dev');
  if(isTimeout||/Failed to fetch|NetworkError|Load failed/i.test(msg)){
    if(isWorkers)return '连接超时：*.workers.dev 默认域名在部分网络下可能无法直连，请切换网络、为节点绑定自定义域名，或改用自建 HTTPS 服务器';
    return isTimeout?'服务器加载超时，请检查网络或点击重试':'暂时无法连接到该服务器，请检查网络或服务器地址';
  }
  return msg;
}
async function fetchWithTimeout(url,opts={},timeoutMs=10000){
  const {scopeSignal,...fetchOpts}=opts||{};
  if(scopeSignal&&scopeSignal.aborted){
    const err=new Error('请求已随切换取消');err.code='WORKSPACE_SWITCHED';err.cfwSuperseded=true;
    throw err;
  }
  const canNative=!!(window.MobileNet&&typeof MobileNet.nativeFetch==='function'&&typeof MobileNet.hasNativeHttp==='function'&&MobileNet.hasNativeHttp()&&/^https?:\/\//i.test(String(url||''))&&(fetchOpts.body===undefined||fetchOpts.body===null||typeof fetchOpts.body==='string'));
  if(canNative){
    let superseded=false;
    const controller=typeof AbortController==='function'?new AbortController():null;
    const onScopeAbort=()=>{superseded=true;try{controller&&controller.abort();}catch(e){}};
    if(scopeSignal)scopeSignal.addEventListener('abort',onScopeAbort,{once:true});
    try{
      return await MobileNet.nativeFetch(url,{...fetchOpts,signal:controller?controller.signal:undefined},timeoutMs);
    }catch(err){
      if(superseded||(scopeSignal&&scopeSignal.aborted)){
        const se=new Error('请求已随切换取消');se.code='WORKSPACE_SWITCHED';se.cfwSuperseded=true;
        throw se;
      }
      if(err&&(err.code==='REQUEST_TIMEOUT'||err.name==='AbortError')){
        const te=new Error('服务器加载超时');te.code='REQUEST_TIMEOUT';te.name='AbortError';
        throw te;
      }
      throw err;
    }finally{
      if(scopeSignal)scopeSignal.removeEventListener('abort',onScopeAbort);
    }
  }
  if(typeof AbortController!=='function')return fetch(url,fetchOpts);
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
let API=localStorage.getItem(API_KEY)||'';
if(LEGACY_API&&API===LEGACY_API){API='';}
if(window.MobileNet&&MobileNet.setApi)MobileNet.setApi(API);
async function mobFetch(url,opts={}){
  if(window.MobileNet&&MobileNet.setApi)MobileNet.setApi(API);
  const auth=window.MobileNet&&MobileNet.authHeaders?MobileNet.authHeaders():{};
  const scopeSignal=opts&&opts.scopeSignal===false?null:(opts&&opts.scopeSignal)||(mobileWsAbortCtrl?mobileWsAbortCtrl.signal:null);
  let res=await fetchWithTimeout(url,{...opts,scopeSignal,headers:{...(opts.headers||{}),...auth}});
  if(res.status===401&&window.MobileNet&&state.me&&state.me.code&&MobileNet.authenticate){
    if(scopeSignal&&scopeSignal.aborted){const se=new Error('请求已随切换取消');se.code='WORKSPACE_SWITCHED';se.cfwSuperseded=true;throw se;}
    MobileNet.setMe({code:state.me.code,fp:state.me.fp,pub:state.me.pub,deviceId:state.me.deviceId});
    const tok=await MobileNet.authenticate(true).catch(()=>null);
    if(scopeSignal&&scopeSignal.aborted){const se=new Error('请求已随切换取消');se.code='WORKSPACE_SWITCHED';se.cfwSuperseded=true;throw se;}
    if(tok)res=await fetchWithTimeout(url,{...opts,scopeSignal,headers:{...(opts.headers||{}),authorization:'Bearer '+tok}});
  }
  return res;
}

function friend(id){return state.friends.find(f=>f.id===id)}
let _lastMobileToastText='',_lastMobileToastAt=0;
function showToast(message,error=false){
  const text=String(message||'').trim();
  if(!text)return;
  const now=Date.now();
  if(text===_lastMobileToastText&&now-_lastMobileToastAt<1500)return;
  _lastMobileToastText=text;_lastMobileToastAt=now;
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Toast==='function'){window.__cfwF7Toast(text,error);return;}
  const root=document.getElementById('toastRoot');if(!root)return;
  const el=document.createElement('div');while(root.children.length>=2)root.firstChild.remove();
  el.className='toast'+(error?' error':'');el.textContent=text;root.appendChild(el);setTimeout(()=>el.remove(),2400);
}
function isNativeBrowserDialog(fn){return typeof fn==='function'&&/\[native code\]/.test(Function.prototype.toString.call(fn));}
async function askMobileConfirm(message,opts={}){
  if(window.__CFW_AUTO_CONFIRM__===true)return true;
  if(!isNativeBrowserDialog(window.confirm))return !!window.confirm(message);
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Confirm==='function')return !!(await window.__cfwF7Confirm(message,opts));
  return !!window.confirm(message);
}
async function askMobilePrompt(title,defaultValue='',opts={}){
  if(!isNativeBrowserDialog(window.prompt))return window.prompt(title,defaultValue);
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Prompt==='function')return await window.__cfwF7Prompt(title,defaultValue,opts);
  return window.prompt(title,defaultValue);
}
const mobileSeenMids=(typeof window!=='undefined'&&window.CFWOutbox&&typeof window.CFWOutbox.createSeenMidCache==='function')
  ?window.CFWOutbox.createSeenMidCache({maxPerPeer:512})
  :{has:()=>false,note:()=>true,checkAndNote:()=>true,clear:()=>{}};
function mobileReceiptStateOf(message){
  if(window.CFWOutbox&&typeof window.CFWOutbox.normalizeReceiptState==='function'){
    return window.CFWOutbox.normalizeReceiptState(message);
  }
  if(!message||message.who!=='me')return null;
  if(message.read||message.receipt==='read')return 'read';
  if(message.receipt==='delivered')return 'delivered';
  if(message.receipt==='sent')return 'sent';
  if(message.receipt==='failed'||message.receipt==='blocked')return 'failed';
  if(message.receipt==='sending')return 'sending';
  return 'delivered';
}
function mobileReceipt(message){
  const st=mobileReceiptStateOf(message);
  if(st==='sending')return '<span class="receipt sending" title="发送中…">◷</span>';
  if(st==='failed')return '<span class="receipt blocked" title="发送失败 · 点击重发">!</span>';
  if(st==='read')return '<span class="receipt read" title="对方已读">✓✓</span>';
  if(st==='delivered')return '<span class="receipt delivered" title="已送达（对方已解密签收）">✓✓</span>';
  return '<span class="receipt sent" title="已发出，等待对方确认">✓</span>';
}
const mobileOutboxTimers={},mobileOutboxLocks={};
const MOBILE_OUTBOX_BACKOFF_MS=[3000,6000,12000,25000,60000];
const mobileDeliveryWatchdogs={};
function clearMobileDeliveryWatchdog(mid){
  const key=String(mid||'');
  if(!key||!mobileDeliveryWatchdogs[key])return;
  clearTimeout(mobileDeliveryWatchdogs[key]);
  delete mobileDeliveryWatchdogs[key];
}
function scheduleMobileDeliveryWatchdog(sessionId,fp,mid,payload,wsId,via){
  const key=String(mid||'');
  if(!key||!fp||!payload||!window.MobileNet)return;
  clearMobileDeliveryWatchdog(key);
  mobileDeliveryWatchdogs[key]=setTimeout(()=>{
    delete mobileDeliveryWatchdogs[key];
    const msg=state.sessions[sessionId]?.messages?.find(item=>item&&item.mid===key);
    const task=state.outbox.find(t=>t&&String(t.id)==='msg:'+key);
    if(!msg||msg.recall||msg.read||msg.receipt==='delivered'||msg.receipt==='read'){
      if(task){
        state.outbox=state.outbox.filter(t=>String(t&&t.id)!=='msg:'+key);
        persist();
      }
      return;
    }
    if(msg.receipt!=='sent')return;
    if(via==='direct'&&MobileNet.teardownPeerPC){
      try{MobileNet.teardownPeerPC(fp,true);}catch(e){}
    }
    if(task){
      if(window.CFWOutbox&&typeof window.CFWOutbox.markTaskFailed==='function'){
        window.CFWOutbox.markTaskFailed(task,msg,'未收到对端确认');
      }else{
        msg.receipt='failed';
        delete task._awaitingAck;
        task.attempts=Math.min(12,Number(task.attempts||0)+1);
        task.nextAt=Date.now()+MOBILE_OUTBOX_BACKOFF_MS[Math.min(task.attempts-1,MOBILE_OUTBOX_BACKOFF_MS.length-1)];
      }
      persist();
      if(state.chatId===sessionId)renderChat();
      scheduleMobileOutbox(task,task.nextAt-Date.now());
      return;
    }
    msg.receipt='failed';
    persist();
    if(state.chatId===sessionId)renderChat();
  },8000);
}
const MOBILE_OUTBOX_KINDS=new Set(['message','attachment','control','friend-notify','group-message']);
function isMobileOutboxKind(kind){return MOBILE_OUTBOX_KINDS.has(kind);}
function queueMobileMessage(sessionId,fp,message,payload){
  if(!message||!fp)return;
  const id='msg:'+String(message.mid||'');
  if(!state.outbox.some(task=>String(task&&task.id)===id))state.outbox.push({id,kind:'message',wsId:state.activeWsId||'local',sessionId,fp,mid:message.mid,payload,attempts:0,nextAt:0,createdAt:Date.now()});
  persist();
  if(typeof emitMobileSelfSentEcho==='function'){
    const fObj=typeof friend==='function'?friend(sessionId):null;
    if(fObj&&!fObj.selfDevice)emitMobileSelfSentEcho(fObj,message,payload);
  }
}
function queueMobileControl(fp,payload,{wsId=null,code=null,pub=null,dedupId=null,delayMs=0}={}){
  if(!fp||!payload||typeof payload!=='object')return null;
  const targetWsId=wsId||state.activeWsId||'local';
  const id=dedupId||('ctl:'+String(payload.t||'evt')+':'+String(fp)+':'+Date.now().toString(36)+Math.floor(Math.random()*1e3));
  const existing=state.outbox.find(task=>task&&String(task.id)===String(id));
  if(existing){
    existing.payload=payload;
    existing.wsId=targetWsId;
    if(code)existing.code=code;
    if(pub)existing.pub=pub;
    existing.nextAt=delayMs>0?Date.now()+delayMs:0;
    persist();
    if(delayMs>0)scheduleMobileOutbox(existing,delayMs);
    return existing;
  }
  const task={id,kind:'control',wsId:targetWsId,sessionId:null,fp,code:code||null,pub:pub||null,mid:null,fileId:null,payload,attempts:0,nextAt:delayMs>0?Date.now()+delayMs:0,createdAt:Date.now()};
  state.outbox.push(task);
  persist();
  if(delayMs>0)scheduleMobileOutbox(task,delayMs);
  return task;
}
function queueMobileReadReceipt(fp,mids,wsId=null){
  const prefs=getMobileNotifyPrefs();
  if(prefs&&prefs.sendReadReceipts===false)return;
  const clean=Array.from(new Set((Array.isArray(mids)?mids:[mids]).map(m=>String(m||'').trim()).filter(Boolean)));
  if(!fp||!clean.length)return;
  const id='ctl:read:'+String(fp);
  const targetWsId=wsId||state.activeWsId||'local';
  const existing=state.outbox.find(task=>task&&String(task.id)===id&&(!task.wsId||task.wsId===targetWsId));
  if(existing&&existing.payload){
    const merged=Array.from(new Set([...(Array.isArray(existing.payload.mids)?existing.payload.mids:[]),...clean]));
    existing.payload={t:'read',mids:merged};
    existing.nextAt=0;
  }else{
    state.outbox.push({id,kind:'control',wsId:targetWsId,sessionId:null,fp,code:null,pub:null,mid:null,fileId:null,payload:{t:'read',mids:clean},attempts:0,nextAt:0,createdAt:Date.now()});
  }
  persist();
  flushMobileOutbox(fp,false,{force:true}).catch(()=>{});
}
function queueMobileFriendNotify(fp,code,wsId,payload,delayMs=3000){
  if(!fp||!payload)return null;
  const id='fnotify:'+String(fp);
  const targetWsId=wsId||state.activeWsId||'local';
  const existing=state.outbox.find(task=>task&&String(task.id)===id);
  const nextAt=delayMs>0?Date.now()+delayMs:0;
  if(existing){
    existing.code=code||existing.code||null;
    existing.wsId=targetWsId;
    existing.payload=payload;
    existing.nextAt=nextAt;
    persist();
    if(delayMs>0)scheduleMobileOutbox(existing,delayMs);
    return existing;
  }
  const task={id,kind:'friend-notify',wsId:targetWsId,sessionId:null,fp,code:code||null,pub:null,mid:null,fileId:null,payload,attempts:0,nextAt,createdAt:Date.now()};
  state.outbox.push(task);
  persist();
  if(delayMs>0)scheduleMobileOutbox(task,delayMs);
  return task;
}
function sendMobileControlReliable(fp,payload,{wsId=null,code=null,pub=null,dedupId=null}={}){
  if(!fp||!payload||!window.MobileNet)return Promise.resolve(false);
  const targetWsId=wsId||state.activeWsId||'local';
  const enqueueFallback=()=>{
    queueMobileControl(fp,payload,{wsId:targetWsId,code,pub,dedupId,delayMs:3000});
    return false;
  };
  if(typeof MobileNet.sendControl==='function'){
    return MobileNet.sendControl(fp,payload,{code,pub}).then(()=>true).catch(()=>enqueueFallback());
  }
  return MobileNet.sendTo(fp,payload).then(()=>true).catch(()=>enqueueFallback());
}
function purgeMobileOutboxFor(fp,wsId=null){
  const targetFp=String(fp||'');
  if(!targetFp)return;
  state.outbox=state.outbox.filter(task=>{
    if(!task)return false;
    const matchFp=String(task.fp||'')===targetFp;
    const matchWs=!wsId||!task.wsId||task.wsId===wsId;
    if(matchFp&&matchWs){
      clearTimeout(mobileOutboxTimers[String(task.id)]);
      delete mobileOutboxTimers[String(task.id)];
      return false;
    }
    return true;
  });
}
function purgeMobileMessageFromOutbox(mid,fileId=null){
  const midStr=String(mid||'');
  const fidStr=fileId?String(fileId):'';
  state.outbox=state.outbox.filter(task=>{
    if(!task)return false;
    const drop=(midStr&&(String(task.id)==='msg:'+midStr||(task.kind==='group-message'&&String(task.mid||'')===midStr)))
      ||(fidStr&&String(task.id)==='att:'+fidStr);
    if(drop){
      clearTimeout(mobileOutboxTimers[String(task.id)]);
      delete mobileOutboxTimers[String(task.id)];
      return false;
    }
    return true;
  });
}
function scheduleMobileOutbox(task,delay){
  const id=String(task&&task.id||'');if(!id)return;
  clearTimeout(mobileOutboxTimers[id]);
  mobileOutboxTimers[id]=setTimeout(()=>{delete mobileOutboxTimers[id];flushMobileOutbox(task.fp,false).catch(()=>{})},Math.max(1000,delay||1000));
}
async function readMobileAttachmentForTask(task,message){
  const inline=message&&(message.img||message.fileData);
  if(inline)return inline;
  const saved=await readMobileAttachment(task.fileId,{preferBlob:true});
  if(!saved||(!saved.dataUrl&&!saved.blob))throw new Error('附件缓存不存在');
  if(task.payload&&task.payload.attachment&&task.payload.attachment.sha256&&saved.sha256&&task.payload.attachment.sha256!==saved.sha256)throw new Error('附件缓存校验失败');
  return saved.blob&&typeof saved.blob.slice==='function'&&typeof saved.blob.arrayBuffer==='function'?saved.blob:saved.dataUrl;
}
function queueMobileAttachment(sessionId,fp,message,payload){
  const fileId=payload&&payload.attachment&&payload.attachment.fileId;if(!message||!fp||!fileId)return;
  const id='att:'+String(fileId);
  if(!state.outbox.some(task=>String(task&&task.id)===id))state.outbox.push({id,kind:'attachment',wsId:state.activeWsId||'local',sessionId,fp,mid:message.mid,fileId,payload,attempts:0,nextAt:0,paused:false,createdAt:Date.now()});
  if(message.attachment)message.attachment={...message.attachment,transferState:'queued'};
  persist();
  if(typeof emitMobileSelfSentEcho==='function'){
    const fObj=typeof friend==='function'?friend(sessionId):null;
    if(fObj&&!fObj.selfDevice)emitMobileSelfSentEcho(fObj,message,payload);
  }
}
function mobileAttachmentTask(fileId){return state.outbox.find(task=>task&&task.kind==='attachment'&&String(task.fileId)===String(fileId))||null}
function mobileAttachmentMessage(task){return task&&state.sessions[task.sessionId]?.messages?.find(item=>item.mid===task.mid)||null}
function setMobileAttachmentStatus(fileId,status){state.files.filter(file=>String(file.fileId)===String(fileId)).forEach(file=>{file.status=status})}
function refreshMobileAttachmentViews(task){if(task&&state.chatId===task.sessionId)renderChat();renderFiles();persist()}
function pauseMobileAttachment(fileId){
  const task=mobileAttachmentTask(fileId),message=mobileAttachmentMessage(task),active=window.MobileNet&&MobileNet.pauseAttachment&&MobileNet.pauseAttachment(fileId);
  if(!task&&!active)return showToast('这个附件当前没有可暂停的传输',true);
  if(task){task.paused=true;clearTimeout(mobileOutboxTimers[String(task.id)]);if(message?.attachment)message.attachment={...message.attachment,transferState:'paused'};setMobileAttachmentStatus(fileId,'已暂停')}
  refreshMobileAttachmentViews(task);showToast('附件传输已暂停');
}
function resumeMobileAttachment(fileId){
  const task=mobileAttachmentTask(fileId),message=mobileAttachmentMessage(task),active=window.MobileNet&&MobileNet.resumeAttachment&&MobileNet.resumeAttachment(fileId);
  if(!task&&!active)return showToast('这个附件当前没有可继续的传输',true);
  if(task){task.paused=false;task.nextAt=0;if(message?.attachment)message.attachment={...message.attachment,transferState:'queued'};setMobileAttachmentStatus(fileId,'共享中');flushMobileOutbox(task.fp,false,{force:true}).catch(()=>{})}
  refreshMobileAttachmentViews(task);showToast('附件传输已继续');
}
function cancelMobileAttachment(fileId){
  const task=mobileAttachmentTask(fileId),message=mobileAttachmentMessage(task),active=window.MobileNet&&MobileNet.cancelAttachment&&MobileNet.cancelAttachment(fileId);
  if(!task&&!active)return showToast('这个附件当前没有可取消的传输',true);
  if(task){clearTimeout(mobileOutboxTimers[String(task.id)]);state.outbox=state.outbox.filter(item=>String(item&&item.id)!==String(task.id));if(message?.attachment)message.attachment={...message.attachment,transferState:'cancelled'};setMobileAttachmentStatus(fileId,'已取消')}
  refreshMobileAttachmentViews(task);showToast('附件传输已取消');
}
function retryMobileAttachment(fileId){
  const task=mobileAttachmentTask(fileId),message=mobileAttachmentMessage(task);
  if(!task)return showToast('没有找到可重试的附件任务',true);
  task.paused=false;task.attempts=0;task.nextAt=0;if(message?.attachment)message.attachment={...message.attachment,transferState:'queued'};setMobileAttachmentStatus(fileId,'共享中');
  refreshMobileAttachmentViews(task);flushMobileOutbox(task.fp,true,{force:true}).catch(()=>{});
}
const mobilePullTimers={};
const mobilePullRetryTimers={};
const MOBILE_PULL_RETRY_DELAYS=[30000,60000,120000,300000];
function mobileAttachmentMessageByFileId(fileId){
  const fid=String(fileId||'');let hit=null;
  Object.keys(state.sessions||{}).forEach(id=>{if(hit)return;(state.sessions[id].messages||[]).forEach(item=>{if(!hit&&item.attachment&&String(item.attachment.fileId)===fid)hit=item})});
  return hit;
}
function mobileWaitingPullsFor(fp){
  const out=[];
  Object.keys(state.sessions||{}).forEach(id=>{
    const f=friend(id);if(!f||f.fp!==fp)return;
    (state.sessions[id].messages||[]).forEach(item=>{if(item&&item.attachment&&item.who==='them'&&String(item.attachment.transferState)==='waiting')out.push({sessionId:id,fileId:String(item.attachment.fileId)})});
  });
  return out;
}
function scheduleMobileWaitingPull(fileId,attempt){
  const fid=String(fileId||'');clearTimeout(mobilePullRetryTimers[fid]);
  const message=mobileAttachmentMessageByFileId(fid);
  if(!message||!message.attachment)return;
  message.attachment={...message.attachment,transferState:'waiting'};
  const file=state.files.find(item=>String(item.fileId)===fid);if(file)file.status='等待对方上线…';
  persist();renderChat();renderFiles();
  mobilePullRetryTimers[fid]=setTimeout(()=>{delete mobilePullRetryTimers[fid];requestMobileAttachmentPull(fid,Number(attempt)||0).catch(()=>{})},MOBILE_PULL_RETRY_DELAYS[Math.min(Math.max(Number(attempt)||0,0),MOBILE_PULL_RETRY_DELAYS.length-1)]);
}
async function retryMobileWaitingPullsFor(fp){
  if(!window.MobileNet)return;
  mobileWaitingPullsFor(fp).forEach(item=>{clearTimeout(mobilePullRetryTimers[item.fileId]);delete mobilePullRetryTimers[item.fileId];requestMobileAttachmentPull(item.fileId,0).catch(()=>{})});
}
function cancelMobileAttachmentPull(fileId){
  const fid=String(fileId||'');clearTimeout(mobilePullTimers[fid]);clearTimeout(mobilePullRetryTimers[fid]);delete mobilePullTimers[fid];delete mobilePullRetryTimers[fid];
  const message=mobileAttachmentMessageByFileId(fid);
  if(!message||!message.attachment)return;
  message.attachment={...message.attachment,transferState:'failed'};
  const file=state.files.find(item=>String(item.fileId)===fid);if(file)file.status='传输失败';
  persist();renderChat();renderFiles();
}
async function requestMobileAttachmentPull(fileId,attempt){
  const fid=String(fileId||'');if(!fid)return;
  const message=mobileAttachmentMessageByFileId(fid);
  if(!message||!message.attachment||message.who!=='them')return;
  const tx=String(message.attachment.transferState||'');
  if(['queued','sending','receiving','pulling','complete'].includes(tx))return;
  const sessionId=Object.keys(state.sessions||{}).find(id=>(state.sessions[id].messages||[]).includes(message));
  const f=sessionId&&friend(sessionId);
  if(!f||!f.real||!f.fp||!window.MobileNet)return showToast('对方暂不可达，无法下载',true);
  message.attachment={...message.attachment,transferState:'pulling'};
  const file=state.files.find(item=>String(item.fileId)===fid);if(file)file.status='下载中…';
  persist();renderChat();renderFiles();
  try{await MobileNet.sendTo(f.fp,{t:'attachment-pull',fileId:fid})}
  catch(error){
    // 发送方离线/通道未就绪：不判失败，进入等待态按退避重试，对端上线后自动完成
    if(String(message.attachment.transferState)==='pulling')scheduleMobileWaitingPull(fid,Number(attempt)||0);
    return;
  }
  clearTimeout(mobilePullTimers[fid]);
  mobilePullTimers[fid]=setTimeout(()=>{
    delete mobilePullTimers[fid];
    const m2=mobileAttachmentMessageByFileId(fid);
    if(m2&&m2.attachment&&String(m2.attachment.transferState)==='pulling')scheduleMobileWaitingPull(fid,(Number(attempt)||0)+1);
  },20000);
}
const mobileOutboxReflush={};
async function flushMobileOutbox(fp,notify,{force=false}={}){
  if(!fp||!window.MobileNet)return;
  if(force){
    state.outbox.forEach(task=>{
      if(task&&isMobileOutboxKind(task.kind)&&!task.paused&&!task._awaitingAck&&task.fp===fp){
        task.nextAt=0;
        clearTimeout(mobileOutboxTimers[String(task.id)]);
        delete mobileOutboxTimers[String(task.id)];
      }
    });
  }
  if(mobileOutboxLocks[fp]){mobileOutboxReflush[fp]=true;return;}
  const pending=state.outbox.filter(task=>task&&isMobileOutboxKind(task.kind)&&!task.paused&&!task._awaitingAck&&task.fp===fp&&(!task.wsId||task.wsId===state.activeWsId)&&Number(task.nextAt||0)<=Date.now());
  if(!pending.length)return;
  mobileOutboxLocks[fp]=true;
  delete mobileOutboxReflush[fp];
  try{
    for(const task of pending){
      if(task.kind==='attachment'&&task.paused)continue;
      if(task.wsId&&task.wsId!==state.activeWsId)continue;
      if(task.kind==='control'){
        try{
          if(typeof MobileNet.sendControl==='function'){
            try{
              await MobileNet.sendControl(fp,task.payload,{code:task.code||null,pub:task.pub||null});
            }catch(ctlErr){
              // 纯本地无云端路由号但 P2P DC 在线时回退直连发送
              const liveDc=MobileNet.peers&&MobileNet.peers[fp]&&MobileNet.peers[fp].dc&&MobileNet.peers[fp].dc.readyState==='open';
              if(liveDc&&!MobileNet.me?.code)await MobileNet.sendTo(fp,task.payload);
              else throw ctlErr;
            }
          }else{
            await MobileNet.sendTo(fp,task.payload);
          }
          state.outbox=state.outbox.filter(item=>String(item&&item.id)!==String(task.id));
          persist();
        }catch(error){
          task.attempts=Math.min(12,Number(task.attempts||0)+1);
          const retryDelay=MOBILE_OUTBOX_BACKOFF_MS[Math.min(task.attempts-1,MOBILE_OUTBOX_BACKOFF_MS.length-1)];
          task.nextAt=Date.now()+retryDelay;
          persist();scheduleMobileOutbox(task,retryDelay);
          break;
        }
        continue;
      }
      if(task.kind==='friend-notify'){
        try{
          const wss=ensureMobileWorkspaces();
          const targetWs=task.wsId&&wss[task.wsId];
          const targetApi=(targetWs&&targetWs.serverUrl)||API;
          const notifyRes=await mobFetch(`${targetApi}/signal/notify-add`,{
            method:'POST',
            headers:{'content-type':'application/json'},
            body:JSON.stringify(task.payload||{})
          });
          const notified=await notifyRes.json().catch(()=>null);
          if(notifyRes.status===400||notifyRes.status===403){
            // 验证码错误或自加等永久性错误：移除重试任务避免死循环
            state.outbox=state.outbox.filter(item=>String(item&&item.id)!==String(task.id));
            persist();
            continue;
          }
          if(!notifyRes.ok||!notified||!notified.ok)throw new Error((notified&&notified.error)||`HTTP ${notifyRes.status}`);
          const f=mobileFriendByFp(fp);
          if(f)f.lastFriendNotifyAt=Date.now();
          state.outbox=state.outbox.filter(item=>String(item&&item.id)!==String(task.id));
          persist();
        }catch(error){
          task.attempts=Math.min(12,Number(task.attempts||0)+1);
          const retryDelay=MOBILE_OUTBOX_BACKOFF_MS[Math.min(task.attempts-1,MOBILE_OUTBOX_BACKOFF_MS.length-1)];
          task.nextAt=Date.now()+retryDelay;
          persist();scheduleMobileOutbox(task,retryDelay);
          break;
        }
        continue;
      }
      const message=state.sessions[task.sessionId]?.messages?.find(item=>item.mid===task.mid);
      if(!message){
        // 若为未带 wsId 的历史任务且在其他工作区仍存在该消息，切勿误删
        const existsElsewhere=Object.values(state.workspaces||{}).some(w=>w&&w.sessions&&w.sessions[task.sessionId]&&(w.sessions[task.sessionId].messages||[]).some(item=>item.mid===task.mid));
        if(!existsElsewhere)state.outbox=state.outbox.filter(item=>String(item&&item.id)!==String(task.id));
        continue;
      }
      // 防撤回复活：消息已被撤回时立即清除出队，绝不重新发送
      if(message.recall){
        state.outbox=state.outbox.filter(item=>String(item&&item.id)!==String(task.id));
        persist();
        continue;
      }
      let releaseAttachmentSlot=null;
      try{
        let via;
        if(task.kind==='attachment'){
          releaseAttachmentSlot=await acquireMobileAttachmentSlot();
          if(task.paused)continue;
          if(message.recall){
            state.outbox=state.outbox.filter(item=>String(item&&item.id)!==String(task.id));
            persist();
            continue;
          }
          if(message.attachment)message.attachment={...message.attachment,transferState:'sending'};
          const dataUrl=await readMobileAttachmentForTask(task,message);
          via=await MobileNet.sendTo(fp,task.payload);
          await MobileNet.sendAttachment(fp,task.payload.attachment,dataUrl,{announce:false});
          if(message.attachment)message.attachment={...message.attachment,transferState:'complete'};
          message.receipt='delivered';
        }else if(task.kind==='group-message'){
          via=await MobileNet.sendTo(fp,task.payload);
          state.outbox=state.outbox.filter(item=>String(item&&item.id)!==String(task.id));
          message.groupDeliveredFps=Array.from(new Set([...(Array.isArray(message.groupDeliveredFps)?message.groupDeliveredFps:[]),fp]));
          const stillPendingForMid=state.outbox.some(item=>item&&item.kind==='group-message'&&String(item.mid||'')===String(task.mid||''));
          message.receipt=stillPendingForMid?'sent':'delivered';
          const f=mobileFriendByFp(fp);if(f){f.online=true;f.mode=via==='direct'?'P2P 直连':'服务器中转（加密）';}
          persist();
          if(state.chatId===task.sessionId)renderChat();
          continue;
        }else{
          if(window.CFWOutbox&&typeof window.CFWOutbox.markTaskSending==='function')window.CFWOutbox.markTaskSending(task,message);
          else if(message.receipt!=='delivered'&&message.receipt!=='read')message.receipt='sending';
          via=await MobileNet.sendTo(fp,task.payload);
          const isMsgTask=task.payload&&task.payload.t==='msg';
          if(isMsgTask&&message.receipt!=='delivered'&&message.receipt!=='read'){
            if(window.CFWOutbox&&typeof window.CFWOutbox.markTaskSent==='function')window.CFWOutbox.markTaskSent(task,message);
            else{
              message.receipt='sent';
              task._awaitingAck=true;
              task.nextAt=Date.now()+8000;
            }
            if(typeof armBurnMessage==='function')armBurnMessage(message);
            scheduleMobileDeliveryWatchdog(task.sessionId,fp,task.mid,task.payload,task.wsId||state.activeWsId,via);
            const f=mobileFriendByFp(fp);if(f){f.online=true;f.mode=via==='direct'?'P2P 直连':'服务器中转（加密）'}
            persist();
            if(state.chatId===task.sessionId)renderChat();
            continue;
          }else if(message.receipt!=='read'){
            message.receipt='delivered';
            if(typeof armBurnMessage==='function')armBurnMessage(message);
          }
        }
        const f=mobileFriendByFp(fp);if(f){f.online=true;f.mode=via==='direct'?'P2P 直连':'服务器中转（加密）'}
        state.outbox=state.outbox.filter(item=>String(item&&item.id)!==String(task.id));
        persist();
        if(state.chatId===task.sessionId)renderChat();
      }catch(error){
        if(error&&error.code==='TARGET_OFFLINE'&&(Date.now()-Number(task._routeHealAt||0)>=30000)){
          task._routeHealAt=Date.now();
          const healed=await healMobileStalePeerRoutes([fp],{force:true}).catch(()=>false);
          if(healed){
            mobileOutboxReflush[fp]=true;
            task.nextAt=0;
            continue;
          }
        }
        if(task.kind==='attachment'&&error&&error.code==='ATTACHMENT_CANCELLED'){
          if(message.attachment)message.attachment={...message.attachment,transferState:'cancelled'};
          state.outbox=state.outbox.filter(item=>String(item&&item.id)!==String(task.id));
          setMobileAttachmentStatus(task.fileId,'已取消');
          refreshMobileAttachmentViews(task);
          break;
        }
        if(task.kind==='attachment'&&message.attachment)message.attachment={...message.attachment,transferState:'queued'};
        if(window.CFWOutbox&&typeof window.CFWOutbox.markTaskFailed==='function'){
          window.CFWOutbox.markTaskFailed(task,message,error&&error.message);
        }else{
          if(message&&!message.recall&&!message.read&&message.receipt!=='delivered'&&message.receipt!=='read')message.receipt='failed';
          task.attempts=Math.min(12,Number(task.attempts||0)+1);
          const retryDelay=MOBILE_OUTBOX_BACKOFF_MS[Math.min(task.attempts-1,MOBILE_OUTBOX_BACKOFF_MS.length-1)];
          task.nextAt=Date.now()+retryDelay;
        }
        persist();scheduleMobileOutbox(task,task.nextAt-Date.now());
        if(state.chatId===task.sessionId)renderChat();
        if(notify){
          if(error&&error.code==='TARGET_OFFLINE')showToast('对方当前离线，消息已暂存本机，上线后自动补发',true);
          else showToast('发送失败：'+formatNetworkError(error,API),true);
        }
        break;
      }finally{if(releaseAttachmentSlot)releaseAttachmentSlot()}
    }
  }finally{
    delete mobileOutboxLocks[fp];
    const hasMore=mobileOutboxReflush[fp]||state.outbox.some(task=>task&&isMobileOutboxKind(task.kind)&&!task.paused&&!task._awaitingAck&&task.fp===fp&&(!task.wsId||task.wsId===state.activeWsId)&&Number(task.nextAt||0)<=Date.now());
    if(hasMore){delete mobileOutboxReflush[fp];setTimeout(()=>flushMobileOutbox(fp,false).catch(()=>{}),0);}
  }
}
function flushAllMobileOutbox({force=false}={}){
  const now=Date.now();
  if(force){
    state.outbox.forEach(task=>{
      if(task&&isMobileOutboxKind(task.kind)&&!task.paused&&!task._awaitingAck){
        task.nextAt=0;
        clearTimeout(mobileOutboxTimers[String(task.id)]);
        delete mobileOutboxTimers[String(task.id)];
      }
    });
  }else{
    state.outbox.forEach(task=>{if(task&&!task.paused&&!task._awaitingAck&&Number(task.nextAt||0)>now)scheduleMobileOutbox(task,Number(task.nextAt)-now)});
  }
  Array.from(new Set(state.outbox.filter(task=>task&&isMobileOutboxKind(task.kind)&&!task.paused&&!task._awaitingAck&&(force||Number(task.nextAt||0)<=now)).map(task=>task&&task.fp).filter(Boolean))).forEach(fp=>flushMobileOutbox(fp,false,{force}).catch(()=>{}));
}
// 服务端把旧号换成了集群码（G4-K04c）：本地存档、界面和网络层必须同时切到新号，
// 否则下一次心跳/连接仍拿旧号，界面却已经显示新号。
async function applyMobileRouteChange(data,{reconnect=true}={}){
  const next=data&&data.code,prev=data&&data.previousCode;
  if(!next||!prev||next===prev)return false;
  state.me.code=next;
  if(Object.prototype.hasOwnProperty.call(data,'listed'))state.me.bootstrapped=!!data.listed;
  persistNow();render();
  if(reconnect&&window.MobileNet&&state.me.code){
    MobileNet.stop&&MobileNet.stop();
    MobileNet.setMe({code:state.me.code,fp:state.me.fp,pub:state.me.pub,nick:state.me.name,deviceId:state.me.deviceId,platform:'android',deviceLabel:'我的手机'});
    MobileNet.init({code:state.me.code,fp:state.me.fp,pub:state.me.pub,nick:state.me.name,deviceId:state.me.deviceId,platform:'android',deviceLabel:'我的手机'});
  }
  try{await navigator.clipboard.writeText(next)}catch(e){}
  showToast(`路由号已更换为 ${next}，旧号仍可投递 180 天`);
  return true;
}
function snapshotMobileActiveWorkspace(){
  const wss=ensureMobileWorkspaces();
  const cur=wss[state.activeWsId];
  if(!cur)return;
  cur.friends=state.friends;
  cur.sessions=state.sessions;
  cur.space={...(cur.space||{}),sign:state.me.sign||''};
  if(cur.kind==='local'){
    cur.name=state.me.localNick||cur.name||'本地账户';
  }else{
    if(state.me.code)cur.code=state.me.code;
    if(state.me.credentialCode)cur.credentialCode=state.me.credentialCode;
    if(state.me.name)cur.cloudNick=state.me.name;
    cur.vc=state.me.vc||null;
    cur.bootstrapped=!!state.me.bootstrapped;
  }
}
function stripHeavyMedia(obj){
  return JSON.parse(JSON.stringify(obj,function(key,value){
    if(key==='ledgerSynced')return undefined;
    if(key==='dataUrl'&&this&&typeof this==='object'&&typeof value==='string'&&value.length<=200000&&/^data:image\/(?:jpeg|png);base64,/i.test(value))return value;
    return (key==='img'||key==='fileData'||key==='dataUrl'||key==='audio')?undefined:value;
  }));
}
// 写盘节流：高频路径只标脏并 400ms 防抖，避免每收一条消息就同步全量 AES-GCM + fsync 阻塞 WebView
const MOBILE_PERSIST_DEBOUNCE_MS=400;
let _persistTimer=null;
let _persistDirty=false;
function persist(){
  _persistDirty=true;
  if(_persistTimer)return;
  _persistTimer=setTimeout(()=>{
    _persistTimer=null;
    if(_persistDirty)persistNow();
  },MOBILE_PERSIST_DEBOUNCE_MS);
}
function persistNow(){
  if(_persistTimer){clearTimeout(_persistTimer);_persistTimer=null;}
  _persistDirty=false;
  snapshotMobileActiveWorkspace();
  const sessions=stripHeavyMedia(state.sessions);
  const workspaces=stripHeavyMedia(state.workspaces||{});
  const files=state.files.map(file=>{const copy={...file};delete copy.data;return copy});
  const folders=Array.isArray(state.folders)?state.folders.filter(f=>f&&f.id&&f.name):[];
  const outbox=state.outbox.map(task=>({id:task.id,kind:task.kind,wsId:task.wsId||null,sessionId:task.sessionId||null,fp:task.fp,code:task.code||null,pub:task.pub||null,mid:task.mid||null,fileId:task.fileId||null,payload:task.payload,attempts:task.attempts||0,nextAt:task.nextAt||0,paused:task.kind==='attachment'&&task.paused===true,createdAt:task.createdAt||Date.now()}));
  const driveKeys=(state.driveKeys&&typeof state.driveKeys==='object')?state.driveKeys:{};
  mobileVaultWrite(STATE_KEY,JSON.stringify({version:4,activeWsId:state.activeWsId,workspaces,me:state.me,servers:state.servers||[],friends:state.friends.filter(f=>f&&(f.real||f.group)),sessions,files,folders,outbox,driveKeys,blockedPeers:Array.isArray(state.blockedPeers)?state.blockedPeers:[]}));
  const reg=readAccountRegistry();
  let cur=reg.accounts.find(a=>a.id===activeAccountId);
  if(!cur){cur={id:activeAccountId,label:activeAccountId==='default'?'默认账户':activeAccountId,nick:'',fp:''};reg.accounts.push(cur);}
  if(state.me.localNick)cur.nick=state.me.localNick;
  if(state.me.fp)cur.fp=state.me.fp;
  saveAccountRegistry(reg);
}
async function hydrateMobileAttachments(){
  const jobs=[];
  Object.values(state.sessions).forEach(session=>(session.messages||[]).forEach(message=>{
    const attachment=message.attachment;if(!attachment?.fileId||message.img||message.fileData||message.audio)return;
    jobs.push(readMobileAttachment(attachment.fileId).then(record=>{if(!record||attachment.sha256&&record.sha256&&attachment.sha256!==record.sha256)return;if(attachment.kind==='audio'||String(attachment.mime||record.mime||'').startsWith('audio/'))message.audio=record.dataUrl;else if(attachment.kind==='img'||String(attachment.mime||record.mime||'').startsWith('image/'))message.img=record.dataUrl;else message.fileData=record.dataUrl}).catch(()=>{}));
  }));
  state.files.forEach(file=>{if(!file.fileId||file.data)return;jobs.push(readMobileAttachment(file.fileId).then(record=>{if(record)file.data=record.dataUrl}).catch(()=>{}))});
  await Promise.all(jobs);render();
}
function migrateMobileFriendsSgPort(list){
  let changed=false;
  if(!Array.isArray(list))return false;
  list.forEach(f=>{
    if(!f||typeof f!=='object')return;
    if(f.serverUrl){const n=rewriteLegacySgUrl(f.serverUrl);if(n!==f.serverUrl){f.serverUrl=n;changed=true;}}
    if(f.originServerUrl){const n=rewriteLegacySgUrl(f.originServerUrl);if(n!==f.originServerUrl){f.originServerUrl=n;changed=true;}}
  });
  return changed;
}
function mergeLegacyMobileWorkspace(target,legacy){
  if(!target||!legacy)return;
  if(!target.code&&legacy.code)target.code=legacy.code;
  if(!target.credentialCode&&legacy.credentialCode)target.credentialCode=legacy.credentialCode;
  if(!target.cloudNick&&legacy.cloudNick)target.cloudNick=legacy.cloudNick;
  if(!target.vc&&legacy.vc)target.vc=legacy.vc;
  if(!target.bootstrapped&&legacy.bootstrapped)target.bootstrapped=legacy.bootstrapped;
  if(!target.avatar&&legacy.avatar)target.avatar=legacy.avatar;
  if(legacy.space&&typeof legacy.space==='object'){
    target.space=target.space||{sign:'',posts:[]};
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
    const byId=new Map(target.friends.filter(f=>f&&f.id).map(f=>[f.id,f]));
    legacy.friends.forEach(lf=>{
      if(!lf)return;
      const hit=(lf.fp&&byFp.get(lf.fp))||(lf.id&&byId.get(lf.id));
      if(!hit)target.friends.push(lf);
      else{
        if(!hit.pinnedPub&&lf.pinnedPub)hit.pinnedPub=lf.pinnedPub;
        if(!hit.code&&lf.code)hit.code=lf.code;
      }
    });
  }
  if(legacy.sessions&&typeof legacy.sessions==='object'){
    target.sessions=target.sessions||{};
    Object.entries(legacy.sessions).forEach(([sid,ls])=>{
      if(!ls)return;
      if(!target.sessions[sid]){target.sessions[sid]=ls;return;}
      const ts=target.sessions[sid];
      const mids=new Set((ts.messages||[]).map(m=>m&&m.mid).filter(Boolean));
      const extra=(ls.messages||[]).filter(m=>m&&(!m.mid||!mids.has(m.mid)));
      if(extra.length){
        ts.messages=(ts.messages||[]).concat(extra).sort((a,b)=>(Number(a.ts||0)-Number(b.ts||0)));
      }
    });
  }
}
function migrateLegacySgPort(saved){
  let changed=false;
  const storedApi=localStorage.getItem(API_KEY);
  if(storedApi){
    const nextStored=rewriteLegacySgUrl(storedApi);
    if(nextStored!==storedApi){localStorage.setItem(API_KEY,nextStored);changed=true;}
  }
  const nextCurApi=rewriteLegacySgUrl(API);
  if(nextCurApi!==API){API=nextCurApi;if(window.MobileNet&&MobileNet.setApi)MobileNet.setApi(API);changed=true;}
  if(!saved||typeof saved!=='object')return changed;
  if(saved.activeWsId){
    const nextWsId=rewriteLegacySgWsId(saved.activeWsId);
    if(nextWsId!==saved.activeWsId){saved.activeWsId=nextWsId;changed=true;}
  }
  if(saved.workspaces&&typeof saved.workspaces==='object'){
    Object.keys(saved.workspaces).forEach(k=>{
      const w=saved.workspaces[k];
      if(!w||typeof w!=='object')return;
      if(w.serverUrl){const nu=rewriteLegacySgUrl(w.serverUrl);if(nu!==w.serverUrl){w.serverUrl=nu;changed=true;}}
      if(w.id){const nid=rewriteLegacySgWsId(w.id);if(nid!==w.id){w.id=nid;changed=true;}}
      if(migrateMobileFriendsSgPort(w.friends))changed=true;
      const nk=rewriteLegacySgWsId(k);
      if(nk!==k){
        w.id=nk;
        if(!saved.workspaces[nk])saved.workspaces[nk]=w;
        else mergeLegacyMobileWorkspace(saved.workspaces[nk],w);
        delete saved.workspaces[k];
        changed=true;
      }
    });
  }
  if(Array.isArray(saved.servers)){
    const dedup=[],byKey=new Map();
    saved.servers.forEach(s=>{
      if(!s||typeof s!=='object')return;
      if(s.url){const nu=rewriteLegacySgUrl(s.url);if(nu!==s.url){s.url=nu;changed=true;}}
      const sk=normServerKey(s.url);
      if(sk&&byKey.has(sk)){
        const prev=byKey.get(sk);
        if(!prev.code&&s.code)prev.code=s.code;
        if(!prev.credentialCode&&s.credentialCode)prev.credentialCode=s.credentialCode;
        if(!prev.cloudNick&&s.cloudNick)prev.cloudNick=s.cloudNick;
        if(!prev.vc&&s.vc)prev.vc=s.vc;
        if(!prev.bootstrapped&&s.bootstrapped)prev.bootstrapped=s.bootstrapped;
        changed=true;
      }else{
        if(sk)byKey.set(sk,s);
        dedup.push(s);
      }
    });
    saved.servers=dedup;
  }
  if(migrateMobileFriendsSgPort(saved.friends))changed=true;
  if(Array.isArray(saved.outbox)){
    saved.outbox.forEach(task=>{
      if(task&&task.wsId){const nw=rewriteLegacySgWsId(task.wsId);if(nw!==task.wsId){task.wsId=nw;changed=true;}}
    });
  }
  return changed;
}
function loadPersisted(){
  try{
    const saved=JSON.parse(mobileVaultRead(STATE_KEY)||'null');
    if(!saved||![2,3,4].includes(saved.version))return;
    const sgMigrated=migrateLegacySgPort(saved);
    if(saved.me)state.me={...state.me,...saved.me,fp:saved.me.fp||state.me.fp};
    if(Array.isArray(saved.servers))state.servers=saved.servers;
    if(Array.isArray(saved.blockedPeers))state.blockedPeers=saved.blockedPeers.filter(b=>b&&(b.fp||b.cloudNick||b.name));
    state.authenticated=!!(state.me.localNick||state.me.name);
    if(saved.workspaces&&saved.workspaces.local){
      // 清理旧版遗留的“无独立云端昵称”幽灵云端工作区（避免升级覆盖安装后凭空冒出未命名的默认官方服）
      const cleaned={local:saved.workspaces.local};
      Object.entries(saved.workspaces).forEach(([id,w])=>{
        if(id==='local'||!w)return;
        if(w.kind==='cloud'&&(w.cloudNick||w.code||w.serverUrl))cleaned[id]=w;
      });
      state.workspaces=cleaned;
      state.activeWsId=(saved.activeWsId&&cleaned[saved.activeWsId])?saved.activeWsId:'local';
      const active=state.workspaces[state.activeWsId];
      state.friends=Array.isArray(active.friends)?active.friends.filter(f=>f&&(f.real||f.group)):[];
      state.sessions=active.sessions||{};
      active.space=active.space||{sign:'',posts:[]};
      state.space=active.space;
      state.me.sign=(active.space&&active.space.sign)||'';
      if(active.kind==='cloud'){
        if(active.serverUrl){API=rewriteLegacySgUrl(active.serverUrl);localStorage.setItem(API_KEY,API);if(window.MobileNet&&MobileNet.setApi)MobileNet.setApi(API);}
        state.me.code=active.code||null;
        state.me.credentialCode=active.credentialCode||null;
        state.me.name=active.cloudNick||'';
        state.me.vc=active.vc||null;
        state.me.bootstrapped=!!active.bootstrapped;
      }else{
        state.me.name=state.me.localNick||active.name||'';
        state.me.code=null;state.me.credentialCode=null;state.me.bootstrapped=false;
      }
    }else{
      // 旧版（version < 4）升级迁移：保留本地账户与本地好友，默认落回 local 工作区，绝不从旧默认 API 凭空生成云端账号
      if(!state.me.localNick&&state.me.name)state.me.localNick=state.me.name;
      state.me.code=null;state.me.credentialCode=null;state.me.bootstrapped=false;
      state.activeWsId='local';
      state.servers=(state.servers||[]).filter(s=>s&&s.url&&s.code&&s.cloudNick);
      if(Array.isArray(saved.friends))state.friends=saved.friends.filter(f=>f&&f.real);
      if(saved.sessions)state.sessions=saved.sessions;
    }
    // 冷启动在线态归零：确保每次启动都能触发完整的 offline -> online 边沿（空间同步、待发补发、P2P 建连）
    const resetOnlineFlags=list=>{
      if(!Array.isArray(list))return;
      list.forEach(f=>{if(f&&!f.group)f.online=false;});
    };
    if(state.workspaces&&typeof state.workspaces==='object'){
      Object.values(state.workspaces).forEach(w=>{if(w)resetOnlineFlags(w.friends);});
    }
    resetOnlineFlags(state.friends);
    if(saved.driveKeys&&typeof saved.driveKeys==='object')state.driveKeys=saved.driveKeys;
    normalizeAllMobileGroups();
    if(Array.isArray(saved.files))state.files=saved.files;
    if(Array.isArray(saved.folders))state.folders=saved.folders.filter(f=>f&&f.id&&f.name);
    if(Array.isArray(saved.outbox)){
      if(window.CFWOutbox&&typeof window.CFWOutbox.sanitizePersistedOutbox==='function'){
        state.outbox=window.CFWOutbox.sanitizePersistedOutbox(saved.outbox);
        window.CFWOutbox.reconcileRestoredOutbox(state.outbox,task=>{
          if(!task||!task.sessionId||!task.mid)return null;
          if(!task.wsId||task.wsId===state.activeWsId){
            return state.sessions[task.sessionId]?.messages?.find(item=>item&&item.mid===task.mid)||null;
          }
          const wsObj=state.workspaces&&state.workspaces[task.wsId];
          return wsObj&&wsObj.sessions&&wsObj.sessions[task.sessionId]?.messages?.find(item=>item&&item.mid===task.mid)||null;
        });
      }else{
        state.outbox=saved.outbox.filter(task=>{
          if(!task||!task.fp||!task.payload)return false;
          if(task.kind==='message')return !!task.mid;
          if(task.kind==='attachment')return !!(task.mid&&task.fileId);
          if(task.kind==='group-message')return !!(task.mid&&task.sessionId);
          if(task.kind==='control'||task.kind==='friend-notify')return true;
          return false;
        }).map(task=>({...task,paused:task.kind==='attachment'&&task.paused===true}));
      }
    }
    if(sgMigrated){try{persistNow();}catch(e){}}
  }catch(e){
    // 解析失败时绝不静默删库，保留原密文供后续诊断或恢复
    console.warn('[mobile] loadPersisted failed (vault preserved):', e && e.message);
  }
}
function setPage(page){
  state.page=page;
  if(page!=='chat')state.chatId=null;
  document.querySelectorAll('.view').forEach(el=>el.classList.toggle('active',el.dataset.view===page));
  document.querySelectorAll('.nav-item').forEach(el=>el.classList.toggle('active',el.dataset.nav===page));
  render();
  if(page==='space')requestAllMobileFriendsSpaceDebounced();
  const m=document.getElementById('main');if(m)m.scrollTop=0;else window.scrollTo({top:0,behavior:'smooth'});
}
function friendlyServerLabel(url){
  const u=normServerKey(url);
  if(!u)return '云端服务';
  if(DEFAULT_API&&u===normServerKey(DEFAULT_API))return '云端服务';
  return String(url||'').replace(/^https?:\/\//i,'').replace(/\/.*$/,'').slice(0,22)||'云端服务';
}
function ensureMobileWorkspaces(){
  if(state.workspaces&&state.workspaces.local)return state.workspaces;
  // 铁律 1+2：默认仅建 local 工作区，绝不从旧默认 API 静默伪造云端账户
  const localWs={id:'local',kind:'local',name:state.me.localNick||state.me.name||'本地账户',space:{sign:state.me.sign||'',posts:[]},friends:state.friends||[],sessions:state.sessions||{}};
  const wss={local:localWs};
  const list=Array.isArray(state.servers)?state.servers:[];
  list.forEach(s=>{
    if(!s||!s.url||!s.code||!s.cloudNick)return;
    const cid='cloud:'+normServerKey(s.url);
    wss[cid]={id:cid,kind:'cloud',serverUrl:s.url,cloudNick:s.cloudNick,code:s.code,credentialCode:s.credentialCode||null,vc:s.vc||null,bootstrapped:!!s.bootstrapped,space:{sign:'',posts:[]},friends:[],sessions:{}};
  });
  if(!wss[state.activeWsId])state.activeWsId='local';
  state.workspaces=wss;
  return state.workspaces;
}
async function removeMobileCloudWorkspace(wsId){
  const wss=ensureMobileWorkspaces();
  const target=wss[wsId];
  if(!target||target.kind!=='cloud')return;
  if(!(await askMobileConfirm(`确定移除云端账户「${target.cloudNick||friendlyServerLabel(target.serverUrl)}」？（不影响本地账户与其他服务器）`,{title:'移除服务器',confirmText:'移除',danger:true})))return;
  const targetKey=normServerKey(target.serverUrl);
  delete wss[wsId];
  state.servers=(state.servers||[]).filter(s=>normServerKey(s&&s.url)!==targetKey);
  if(state.activeWsId===wsId){
    state.activeWsId='local';
    const local=wss.local;
    state.friends=local.friends||[];
    state.sessions=local.sessions||{};
    state.chatId=null;state.contactId=null;state.spaceId='me';state.fileFilter='all';window.__mobileReplyTo=null;
    state.me.sign=(local.space&&local.space.sign)||'';
    state.me.name=state.me.localNick||local.name||'本地账户';
    state.me.code=null;state.me.credentialCode=null;state.me.vc=null;state.me.bootstrapped=false;
    if(typeof mobileHeartbeatTimer!=='undefined'&&mobileHeartbeatTimer){clearInterval(mobileHeartbeatTimer);mobileHeartbeatTimer=null;}
    if(typeof mobilePresenceTimer!=='undefined'&&mobilePresenceTimer){clearInterval(mobilePresenceTimer);mobilePresenceTimer=null;}
    if(window.MobileNet&&MobileNet.stopServerOnly)MobileNet.stopServerOnly();
    syncMobileWorkspacePeers();
  }
  persist();closeModal();render();
  showToast('已移除该云端账户，已切回本地账户');
}
function resetNonOpenPeerAndSignalReady(fp){
  if(!window.MobileNet||!fp)return;
  const existing=MobileNet.peers&&MobileNet.peers[fp];
  const dcOpen=!!(existing&&existing.dc&&existing.dc.readyState==='open');
  const freshInFlight=!!(existing&&existing.pc&&existing.pc.connectionState!=='closed'&&existing.pc.connectionState!=='failed'&&(Date.now()-(existing.createdAt||0)<2500));
  if(!dcOpen&&!freshInFlight){
    if(existing){
      try{clearTimeout(existing.connectTimer);clearTimeout(existing.offerRetry);clearTimeout(existing.iceTimer);existing.pc&&existing.pc.close();}catch(e){}
      delete MobileNet.peers[fp];
    }
    MobileNet.connectPeer(fp);
  }
}
function syncMobileWorkspacePeers(){
  if(!window.MobileNet)return;
  const wss=ensureMobileWorkspaces(), cur=wss[state.activeWsId]||wss.local;
  const isLocal=cur.kind==='local';
  const keepFps=new Set((state.friends||[]).filter(f=>f&&f.real&&f.fp).map(f=>f.fp));
  // 也将当前工作区所有群聊 roster 成员加入 keepFps，支持非好友群成员直接加解密通信
  (state.friends||[]).filter(f=>f&&f.group&&f.roster&&typeof f.roster==='object').forEach(g=>{
    Object.keys(g.roster).forEach(mfp=>{if(mfp&&mfp!==state.me.fp)keepFps.add(mfp);});
  });
  // 保留本地已连通的 P2P DataChannel，不粗暴清空存活直连，仅清理不属于当前工作区的 peer 路由
  Object.keys(MobileNet.peerCodes||{}).forEach(fp=>{
    if(!keepFps.has(fp)){
      const liveDc=MobileNet.peers&&MobileNet.peers[fp]&&MobileNet.peers[fp].dc&&MobileNet.peers[fp].dc.readyState==='open';
      if(!liveDc){
        try{MobileNet.peers&&MobileNet.peers[fp]&&MobileNet.peers[fp].connectTimer&&clearTimeout(MobileNet.peers[fp].connectTimer);MobileNet.peers&&MobileNet.peers[fp]&&MobileNet.peers[fp].pc&&MobileNet.peers[fp].pc.close();}catch(e){}
        if(MobileNet.peers)delete MobileNet.peers[fp];
      }
      delete MobileNet.peerCodes[fp];
      delete MobileNet.peerPubs[fp];
      delete MobileNet.peerAllowP2P[fp];
    }
  });
  (state.friends||[]).filter(f=>f&&f.real&&f.fp&&f.code).forEach(f=>{
    // 隐私硬边界：云端工作区绝不对任何联系人启用 P2P（仅本地工作区或自有设备允许）
    const allow=isLocal||!!f.selfDevice;
    MobileNet.registerPeer(f.fp,{code:f.code,pub:f.pub,name:f.name,deviceId:f.deviceId||null,allowP2P:allow});
    if(!allow&&MobileNet.setPeerP2PAllowed)MobileNet.setPeerP2PAllowed(f.fp,false);
    if(allow)MobileNet.connectPeer(f.fp);
  });
  // 登记当前工作区所有群聊成员路由与公钥（云端群严格禁 P2P，本地群允许 P2P）
  const groupRosterCodes=[];
  (state.friends||[]).filter(f=>f&&f.group&&f.roster&&typeof f.roster==='object').forEach(g=>{
    Object.values(g.roster).forEach(rec=>{
      if(!rec||!rec.fp||rec.fp===state.me.fp)return;
      if(rec.code)groupRosterCodes.push(String(rec.code));
      if(rec.pub||rec.code){
        const hasExisting=!!(MobileNet.peerCodes&&MobileNet.peerCodes[rec.fp]&&MobileNet.peerPubs&&MobileNet.peerPubs[rec.fp]);
        if(!hasExisting){
          MobileNet.registerPeer(rec.fp,{code:rec.code||undefined,pub:rec.pub||undefined,name:rec.nick||rec.fp,allowP2P:isLocal});
          if(!isLocal&&MobileNet.setPeerP2PAllowed)MobileNet.setPeerP2PAllowed(rec.fp,false);
          if(isLocal&&rec.code)MobileNet.connectPeer(rec.fp);
        }
        if(!isLocal&&typeof MobileNet.registerCloudPeerPub==='function'&&rec.pub){
          MobileNet.registerCloudPeerPub(rec.fp,{code:rec.code||null,pub:rec.pub,name:rec.nick||'',api:cur.serverUrl||API});
        }
      }
    });
  });
  // 将所有云端工作区联系人与群成员公钥登记进只读 cloudPeerPubs（仅用于跨工作区解密 ctl 控制帧，严禁开启 P2P）
  if(typeof MobileNet.registerCloudPeerPub==='function'){
    Object.values(wss||{}).forEach(w=>{
      if(!w||w.kind!=='cloud'||!Array.isArray(w.friends))return;
      w.friends.forEach(cf=>{
        if(cf&&cf.real&&!cf.group&&cf.fp&&cf.pub){
          MobileNet.registerCloudPeerPub(cf.fp,{code:cf.code||null,pub:cf.pub,name:cf.cloudNick||cf.name||'',api:w.serverUrl||null});
        }else if(cf&&cf.group&&cf.roster&&typeof cf.roster==='object'){
          Object.values(cf.roster).forEach(rec=>{
            if(rec&&rec.fp&&rec.fp!==state.me.fp&&rec.pub){
              MobileNet.registerCloudPeerPub(rec.fp,{code:rec.code||null,pub:rec.pub,name:rec.nick||'',api:w.serverUrl||null});
            }
          });
        }
      });
    });
  }
  const realFriendCodes=Array.from(new Set([
    ...(state.friends||[]).filter(f=>f&&f.real&&!f.group&&f.code).map(f=>String(f.code)),
    ...groupRosterCodes
  ].filter(Boolean)));
  if(MobileNet.watchPeers)MobileNet.watchPeers(realFriendCodes);
}
function backfillMobileLocalOriginPeer(wss,localWs){
  if(!wss||!localWs||!Array.isArray(localWs.friends)||!localWs.friends.length)return null;
  const existing=localWs.friends.find(f=>f&&f.real&&f.originServerUrl&&f.originCode);
  if(existing)return existing;
  const cloudWorkspaces=Object.values(wss).filter(w=>w&&w.kind==='cloud'&&w.serverUrl&&w.code);
  let patched=null;
  localWs.friends.forEach(lf=>{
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
  if(patched)persist();
  return patched;
}
async function ensureMobileLocalOriginSignaling(){
  if(!window.MobileNet||!state.authenticated)return false;
  const wss=ensureMobileWorkspaces(), localWs=wss.local;
  if(!localWs)return false;
  const bootstrapPeer=backfillMobileLocalOriginPeer(wss,localWs);
  if(!bootstrapPeer)return false;
  const targetApi=String(bootstrapPeer.originServerUrl||'').trim().replace(/\/+$/,'');
  const targetCode=String(bootstrapPeer.originCode||'').trim();
  if(!targetApi||!targetCode)return false;
  const alreadyMatched=MobileNet.started
    &&normServerKey(MobileNet.api)===normServerKey(targetApi)
    &&String(MobileNet.me?.code||'')===targetCode
    &&MobileNet.signalWs&&MobileNet.signalWs.readyState===WebSocket.OPEN
    &&MobileNet.relayWs&&MobileNet.relayWs.readyState===WebSocket.OPEN;
  if(alreadyMatched){
    syncMobileWorkspacePeers();
    refreshMobilePeerPresenceNow();
    return true;
  }
  try{
    const id=await MobileNet.ensureIdentity();
    if(state.activeWsId!=='local')return false;
    state.me={...state.me,fp:id.fp,pub:id.pub,deviceId:id.deviceId};
    MobileNet.setApi(targetApi);
    let activeCode=targetCode;
    MobileNet.setMe({code:activeCode,fp:id.fp,pub:id.pub,nick:'',deviceId:id.deviceId,platform:'android',deviceLabel:'我的手机'});
    const tok=await MobileNet.authenticate(true).catch(()=>null);
    if(state.activeWsId!=='local')return false;
    if(!tok&&MobileNet.lastAuthStatus===404){
      // 来源服务器已重置或旧路由号失效（404）：在 targetApi 上无旧 code 重新签发身份并同步更新 originCode
      const idRes=await fetchWithTimeout(`${targetApi}/registry/identity`,{
        method:'POST',
        headers:{'content-type':'application/json'},
        body:JSON.stringify({fp:id.fp,pub:id.pub,deviceId:id.deviceId,platform:'android',deviceLabel:'我的手机'})
      },10000);
      const idData=await idRes.json().catch(()=>null);
      if(state.activeWsId!=='local')return false;
      if(!idRes.ok||!idData||!idData.ok||!idData.code)return false;
      activeCode=String(idData.code);
      const targetKey=normServerKey(targetApi);
      (localWs.friends||[]).forEach(lf=>{
        if(lf&&lf.originServerUrl&&normServerKey(lf.originServerUrl)===targetKey)lf.originCode=activeCode;
      });
      const cloudWs=wss['cloud:'+targetKey];
      if(cloudWs){
        cloudWs.code=activeCode;
        if(idData.credentialCode)cloudWs.credentialCode=idData.credentialCode;
        cloudWs.bootstrapped=false;
      }
      const srvRec=(state.servers||[]).find(s=>s&&normServerKey(s.url)===targetKey);
      if(srvRec){
        srvRec.code=activeCode;
        if(idData.credentialCode)srvRec.credentialCode=idData.credentialCode;
        srvRec.bootstrapped=false;
      }
      persist();
      MobileNet.setMe({code:activeCode,fp:id.fp,pub:id.pub,nick:'',deviceId:id.deviceId,platform:'android',deviceLabel:'我的手机'});
      await MobileNet.authenticate(true).catch(()=>null);
      if(state.activeWsId!=='local')return false;
    }
    MobileNet.init({code:activeCode,fp:id.fp,pub:id.pub,nick:'',deviceId:id.deviceId,platform:'android',deviceLabel:'我的手机'});
    syncMobileWorkspacePeers();
    restartMobilePresencePoll();
    setTimeout(()=>flushAllMobileOutbox({force:true}),500);
    return true;
  }catch(e){
    return false;
  }
}
function switchMobileWorkspace(targetId){
  const wss=ensureMobileWorkspaces();
  if(!wss[targetId]||state.activeWsId===targetId)return;
  const targetCandidate=wss[targetId];
  if(targetCandidate&&targetCandidate.kind==='cloud'){
    const bl=findMobileBlacklistedEntry(targetCandidate.serverUrl);
    if(bl){
      // 高危封锁三禁之二：禁止老用户打开已被 30 天全网黑名单驱逐的高危服务器
      if(window.MobileNet&&MobileNet.stopServerOnly)MobileNet.stopServerOnly();
      showToast(`已禁止打开高危服务器 · ${formatBlacklistBlockMsg(bl)}`,true);
      return;
    }
  }
  if(typeof mobileNetEpoch!=='undefined')mobileNetEpoch++;
  abortWorkspaceInFlight();
  window.__mobileNetError=false;
  snapshotMobileActiveWorkspace();
  persistNow();
  if(typeof mobileHeartbeatTimer!=='undefined'&&mobileHeartbeatTimer){clearInterval(mobileHeartbeatTimer);mobileHeartbeatTimer=null;}
  if(typeof mobilePresenceTimer!=='undefined'&&mobilePresenceTimer){clearInterval(mobilePresenceTimer);mobilePresenceTimer=null;}
  state.activeWsId=targetId;
  const next=wss[targetId];
  state.friends=next.friends||[];
  state.sessions=next.sessions||{};
  next.space=next.space||{sign:'',posts:[]};
  state.space=next.space;
  state.me.sign=(next.space&&next.space.sign)||'';
  state.chatId=null;state.contactId=null;state.spaceId='me';state.fileFilter='all';window.__mobileReplyTo=null;
  state.batchMode=false;state.batchSelectedMids=[];
  state.lastLedgerSyncBanner=null;
  state.onlineRosterCodes={};
  normalizeAllMobileGroups();
  if(typeof sweepExpiredBurnMessages==='function')sweepExpiredBurnMessages({silent:true});
  if(next.kind==='local'){
    state.modManifest=null;
    state.halfTierNotice=null;
    state.me.name=state.me.localNick||next.name||'本地账户';
    state.me.code=null;state.me.credentialCode=null;state.me.vc=null;state.me.bootstrapped=false;
    setMobileNetPhase('idle','local','',0);
    // P0-C：如果本地账户已有经云端放行的 P2P 好友，保留其来源信令通道以便完成 WebRTC 握手与 id-exchange（不发心跳不自举）；纯本地零好友则彻底停服
    const bootstrapPeer=backfillMobileLocalOriginPeer(wss,next);
    if(!bootstrapPeer){
      if(window.MobileNet){
        if(MobileNet.stopServerOnly)MobileNet.stopServerOnly();
        else if(MobileNet.stop)MobileNet.stop();
        if(MobileNet.me)MobileNet.me.code=null;
      }
      syncMobileWorkspacePeers();
    }else{
      syncMobileWorkspacePeers();
      ensureMobileLocalOriginSignaling().catch(()=>{});
    }
    persist();render();syncMobileKeepAliveStatus();
  }else{
    if(window.MobileNet){
      if(MobileNet.stopServerOnly)MobileNet.stopServerOnly();
      else if(MobileNet.stop)MobileNet.stop();
      if(MobileNet.me)MobileNet.me.code=null;
      MobileNet.sessionToken=null;MobileNet.sessionExpiresAt=0;
    }
    API=next.serverUrl;localStorage.setItem(API_KEY,API);
    if(window.MobileNet)MobileNet.setApi?.(API);
    state.me.code=next.code||null;
    state.me.credentialCode=next.credentialCode||null;
    state.me.name=next.cloudNick||'';
    state.me.vc=next.vc||null;
    state.me.bootstrapped=!!next.bootstrapped;
    // 1.6s 切换宽限期：快速连切服务器不闪红条、不弹假报错，160ms 防抖只真正连接最终目标服
    setMobileNetPhase('switching',targetId,`正在切换至 ${friendlyServerLabel(next.serverUrl)}…`,1600);
    syncMobileWorkspacePeers();
    persist();render();syncMobileKeepAliveStatus();
    if(state.me.code){
      const switchEpoch=mobileNetEpoch;
      mobileSwitchTimer=setTimeout(()=>{
        mobileSwitchTimer=null;
        if(switchEpoch!==mobileNetEpoch||state.activeWsId!==targetId)return;
        startMobileNetwork({registerIfMissing:false});
      },160);
    }
  }
}
function finalizeMobileLocalPromotion(fp,{peerLocalNick=null,sendReplyExchange=false}={}){
  const wss=ensureMobileWorkspaces();
  const src=wss[state.activeWsId];
  const cloudWs=(src&&src.kind==='cloud')?src:Object.values(wss).find(w=>w&&w.kind==='cloud'&&(w.friends||[]).some(x=>x&&x.fp===fp));
  const f=(state.friends||[]).find(x=>x&&x.fp===fp)||(cloudWs&&cloudWs.friends&&cloudWs.friends.find(x=>x&&x.fp===fp));
  if(!f)return null;
  const dst=wss.local;
  const originUrl=(cloudWs&&cloudWs.serverUrl)||f.serverUrl||API;
  const originCode=(cloudWs&&cloudWs.code)||state.me.code||null;
  if(peerLocalNick){f.localNick=String(peerLocalNick).slice(0,32);f.localExchanged=true;}
  f.localInviteState='mutual';
  let copy=dst.friends.find(x=>x&&x.fp===fp);
  if(!copy){
    copy={...f,name:f.localNick||f.name,localExchanged:!!f.localExchanged,localInviteState:'mutual',mode:'等待 P2P 握手',originServerUrl:originUrl,originCode};
    dst.friends.push(copy);
    if(!dst.sessions[copy.id])dst.sessions[copy.id]={unread:0,last:'双方已同意建立本地 P2P 关系',time:nowTime(),lastTs:Date.now(),messages:[]};
  }else{
    copy.code=f.code||copy.code;
    copy.pub=f.pub||copy.pub;
    if(f.localNick){copy.localNick=f.localNick;copy.name=f.localNick;}
    copy.localExchanged=!!f.localExchanged;
    copy.localInviteState='mutual';
    copy.originServerUrl=originUrl;
    copy.originCode=originCode||copy.originCode;
  }
  // 隐私硬边界：仅当当前活跃工作区为 local 时才启用 P2P，云端工作区严禁触发 ICE 暴露本机 IP
  if(state.activeWsId==='local'&&window.MobileNet&&MobileNet.setPeerP2PAllowed){
    MobileNet.setPeerP2PAllowed(fp,true);
    resetNonOpenPeerAndSignalReady(fp);
  }
  if(sendReplyExchange)sendMobileLocalIdExchange(fp,false);
  return copy;
}
function findMobileCloudFriendByFp(fp,preferredApi=null){
  const wss=ensureMobileWorkspaces();
  const ordered=[];
  if(preferredApi){
    const byApi=wss['cloud:'+normServerKey(preferredApi)];
    if(byApi&&byApi.kind==='cloud')ordered.push(byApi);
  }
  const activeWs=wss[state.activeWsId];
  if(activeWs&&activeWs.kind==='cloud'&&!ordered.includes(activeWs))ordered.push(activeWs);
  Object.values(wss||{}).forEach(w=>{if(w&&w.kind==='cloud'&&!ordered.includes(w))ordered.push(w);});
  for(const w of ordered){
    const list=w.id===state.activeWsId?state.friends:(w.friends||[]);
    const hit=list.find(x=>x&&x.real&&!x.group&&x.fp===fp);
    if(hit)return {friend:hit,ws:w};
  }
  return {friend:null,ws:null};
}
function promoteMobileFriendToLocal(fp){
  const wss=ensureMobileWorkspaces();
  const src=wss[state.activeWsId];if(!src||src.kind!=='cloud')return;
  const f=state.friends.find(x=>x&&x.fp===fp);if(!f)return;
  if(f.pubAlert){showToast('该联系人的公钥发生异常变更，请先核验安全指纹',true);return;}
  if(wss.local&&wss.local.friends&&wss.local.friends.some(x=>x&&x.fp===fp)){
    openPromotedFriendInLocal(fp);return;
  }
  // 双向同意：若对方已经发来邀请，点击直接同意并完成双向握手
  if(f.localInviteState==='pending_in'){
    acceptMobileLocalPromote(fp);
    return;
  }
  // 单方发起阶段：绝不提前泄露 localNick、绝不提前开启 allowP2P 或发送 ICE
  f.localInviteState='pending_out';
  f.localInviteAt=Date.now();
  const myCloudNick=(src&&src.cloudNick)||state.me.name||'';
  sendMobileControlReliable(fp,{t:'local-promote-req',fp:state.me.fp,cloudNick:myCloudNick,serverUrl:src.serverUrl||API},{wsId:src.id,code:f.code});
  persist();render();
  showToast(`已向「${f.cloudNick||f.name}」发出本地 P2P 邀请，待对方同意后互换身份`);
}
function cancelMobileLocalPromote(contactIdOrFp){
  const key=String(contactIdOrFp||'').trim();
  if(!key)return false;
  const wss=ensureMobileWorkspaces();
  let f=(state.friends||[]).find(x=>x&&(x.id===key||x.fp===key));
  let ownerWs=wss[state.activeWsId]||null;
  if(!f){
    for(const w of Object.values(wss||{})){
      if(!w||w.kind!=='cloud'||!Array.isArray(w.friends))continue;
      const hit=w.friends.find(x=>x&&(x.id===key||x.fp===key));
      if(hit){f=hit;ownerWs=w;break;}
    }
  }
  if(!f||!f.fp)return false;
  if(f.localInviteState!=='pending_out')return false;
  f.localInviteState=null;
  delete f.localInviteAt;
  sendMobileControlReliable(f.fp,{t:'local-promote-cancel',fp:state.me.fp},{wsId:(ownerWs&&ownerWs.id)||state.activeWsId,code:f.code});
  persist();render();
  showToast(`已撤回向「${f.cloudNick||f.name}」发出的本地 P2P 邀请`);
  return true;
}
function acceptMobileLocalPromote(fp){
  const wss=ensureMobileWorkspaces();
  const activeWs=wss[state.activeWsId];
  let f=(state.friends||[]).find(x=>x&&x.fp===fp);
  let cloudWs=(activeWs&&activeWs.kind==='cloud')?activeWs:null;
  if(!f||!cloudWs){
    const found=findMobileCloudFriendByFp(fp);
    if(!f)f=found.friend;
    if(!cloudWs)cloudWs=found.ws;
  }
  if(!f)return;
  if(f.pubAlert){showToast('该联系人的公钥发生异常变更，请先核验安全指纹',true);return;}
  finalizeMobileLocalPromotion(fp,{sendReplyExchange:false});
  const myCloudNick=(cloudWs&&cloudWs.cloudNick)||state.me.name||'';
  sendMobileControlReliable(fp,{t:'local-promote-ack',fp:state.me.fp,localNick:state.me.localNick||'',cloudNick:myCloudNick,serverUrl:(cloudWs&&cloudWs.serverUrl)||API},{wsId:(cloudWs&&cloudWs.id)||state.activeWsId,code:f.code});
  persist();render();
  showToast(`已同意「${f.localNick||f.cloudNick||f.name}」升级为本地 P2P 好友`);
}
function rejectMobileLocalPromote(fp){
  const wss=ensureMobileWorkspaces();
  const activeWs=wss[state.activeWsId];
  let f=(state.friends||[]).find(x=>x&&x.fp===fp);
  let cloudWs=(activeWs&&activeWs.kind==='cloud')?activeWs:null;
  if(!f){
    const found=findMobileCloudFriendByFp(fp);
    f=found.friend;cloudWs=found.ws;
  }
  if(!f)return;
  f.localInviteState=null;
  delete f.localInviteFrom;
  sendMobileControlReliable(fp,{t:'local-promote-reject',fp:state.me.fp},{wsId:(cloudWs&&cloudWs.id)||state.activeWsId,code:f.code});
  persist();render();
  showToast('已婉拒升级为本地好友（继续使用云端加密中继）');
}
function trustMobileChangedPeerKey(fp){
  const wss=ensureMobileWorkspaces();
  let target=null;
  for(const w of Object.values(wss||{})){
    const hit=(w&&w.friends||[]).find(x=>x&&x.fp===fp&&x.pubAlert);
    if(hit){
      hit.pub=hit.pubAlert.newPub;
      hit.pinnedPub=hit.pubAlert.newKey;
      if(hit.pubAlert.newCode)hit.code=hit.pubAlert.newCode;
      delete hit.pubAlert;
      target=hit;
    }
  }
  const cur=(state.friends||[]).find(x=>x&&x.fp===fp);
  if(cur&&cur.pubAlert){
    cur.pub=cur.pubAlert.newPub;cur.pinnedPub=cur.pubAlert.newKey;
    if(cur.pubAlert.newCode)cur.code=cur.pubAlert.newCode;
    delete cur.pubAlert;
    target=cur;
  }
  if(!target)return;
  if(window.MobileNet){
    const isLocalWs=state.activeWsId==='local';
    MobileNet.registerPeer(fp,{code:target.code,pub:target.pub,name:target.name,allowP2P:isLocalWs});
  }
  syncMobileWorkspacePeers();
  persist();render();
  showToast('已确认并信任对方的新公钥指纹');
}
function dismissMobileChangedPeerKey(fp){
  const wss=ensureMobileWorkspaces();
  for(const w of Object.values(wss||{})){
    const hit=(w&&w.friends||[]).find(x=>x&&x.fp===fp&&x.pubAlert);
    if(hit)delete hit.pubAlert;
  }
  const cur=(state.friends||[]).find(x=>x&&x.fp===fp);
  if(cur&&cur.pubAlert)delete cur.pubAlert;
  persist();render();
  showToast('已拒绝未知公钥变更，继续锁定原指纹');
}
function openPromotedFriendInLocal(fp){
  const wss=ensureMobileWorkspaces();
  const lf=wss.local&&wss.local.friends&&wss.local.friends.find(x=>x&&x.fp===fp);
  if(!lf){promoteMobileFriendToLocal(fp);return;}
  if(state.activeWsId!=='local')switchMobileWorkspace('local');
  if(!state.sessions[lf.id])state.sessions[lf.id]={unread:0,last:'',time:nowTime(),lastTs:Date.now(),messages:[]};
  state.chatId=lf.id;
  setPage('chat');
  persist();
}
async function removeMobileContact(contactId){
  const f=friend(contactId);if(!f)return;
  const wss=ensureMobileWorkspaces(),cur=wss[state.activeWsId]||wss.local;
  const scopeLabel=cur.kind==='local'?'本地账户':friendlyServerLabel(cur.serverUrl||API);
  const confirmPrompt=f.group
    ?`确定退出并删除群聊「${f.name}」？`
    :`确定从「${scopeLabel}」移除联系人「${f.localNick||f.name}」？（不影响其他工作区）`;
  if(!(await askMobileConfirm(confirmPrompt,{title:f.group?'退出群聊':'移除联系人',confirmText:f.group?'退出':'移除',danger:true})))return;
  if(f.group){
    const myNick=currentMobileDisplayNick();
    const rosterFps=f.roster&&typeof f.roster==='object'?Object.keys(f.roster):[];
    const notifyFps=new Set([...rosterFps,...(Array.isArray(f.memberFps)?f.memberFps:[]),...(Array.isArray(f.pendingInviteFps)?f.pendingInviteFps:[]),f.ownerFp].filter(x=>x&&x!==state.me.fp));
    notifyFps.forEach(tfp=>{
      const rec=f.roster&&f.roster[tfp];
      sendMobileControlReliable(tfp,{t:'g-leave',gid:f.groupId||f.id||f.name,groupName:f.name,member:myNick,memberFp:state.me.fp},{wsId:state.activeWsId,code:rec&&rec.code,pub:rec&&rec.pub});
    });
    state.outbox=state.outbox.filter(t=>{
      if(t&&t.kind==='group-message'&&t.sessionId===f.id){
        clearTimeout(mobileOutboxTimers[String(t.id)]);
        delete mobileOutboxTimers[String(t.id)];
        return false;
      }
      return true;
    });
  }else if(f.fp){
    // 先清本工作区待发队列，再向对方发送对称解除/降权加密控制帧（离线经 SignalDO 可靠投递）
    purgeMobileOutboxFor(f.fp,state.activeWsId);
    const savedCode=f.code||null;
    const savedPub=f.pub||null;
    if(cur.kind==='local'){
      Object.values(wss||{}).forEach(w=>{
        if(!w||w.kind!=='cloud'||!Array.isArray(w.friends))return;
        const cf=w.friends.find(x=>x&&x.fp===f.fp);
        if(cf){cf.localInviteState=null;cf.localExchanged=false;delete cf.localInviteFrom;}
      });
      sendMobileControlReliable(f.fp,{t:'p2p-revoke',fp:state.me.fp,scope:'local'},{wsId:state.activeWsId,code:savedCode,pub:savedPub});
    }else{
      sendMobileControlReliable(f.fp,{t:'friend-remove',fp:state.me.fp,scope:'cloud'},{wsId:state.activeWsId,code:savedCode,pub:savedPub});
    }
    delete mobileFriendAddVcCache[f.fp];
  }
  state.friends=state.friends.filter(x=>x&&x.id!==f.id);
  delete state.sessions[f.id];
  if(state.contactId===f.id)state.contactId=state.friends[0]?.id||null;
  if(state.chatId===f.id){state.chatId=null;window.__mobileReplyTo=null;}
  if(state.spaceId===f.id)state.spaceId='me';
  if(!f.group&&f.fp&&window.MobileNet){
    if(MobileNet.setPeerP2PAllowed)MobileNet.setPeerP2PAllowed(f.fp,false);
    if(MobileNet.teardownPeerPC)MobileNet.teardownPeerPC(f.fp);
    else{try{MobileNet.peers&&MobileNet.peers[f.fp]&&MobileNet.peers[f.fp].pc&&MobileNet.peers[f.fp].pc.close();}catch(e){}}
    if(MobileNet.peers)delete MobileNet.peers[f.fp];
    if(MobileNet.keys)delete MobileNet.keys[f.fp];
    if(MobileNet.peerDeviceIds)delete MobileNet.peerDeviceIds[f.fp];
    if(MobileNet.peerCodes)delete MobileNet.peerCodes[f.fp];
    if(MobileNet.peerPubs)delete MobileNet.peerPubs[f.fp];
    if(MobileNet.peerAllowP2P)delete MobileNet.peerAllowP2P[f.fp];
    if(cur.kind==='cloud'&&MobileNet.cloudPeerPubs){
      const stillInCloud=Object.values(wss||{}).some(w=>w&&w.kind==='cloud'&&w.id!==cur.id&&Array.isArray(w.friends)&&w.friends.some(x=>x&&x.fp===f.fp));
      if(!stillInCloud)delete MobileNet.cloudPeerPubs[f.fp];
    }
    syncMobileWorkspacePeers();
  }
  persist();render();showToast(f.group?`已退出群聊「${f.name}」`:`已移除联系人「${f.localNick||f.name}」`);
}
async function refreshMobileContact(contactId){
  const f=friend(contactId);if(!f||!f.real||f.group)return;
  const wss=ensureMobileWorkspaces(),cur=wss[state.activeWsId]||wss.local;
  if(cur.kind==='local'){
    if(window.MobileNet&&f.fp){MobileNet.registerPeer(f.fp,{code:f.code,pub:f.pub,name:f.localNick||f.name,allowP2P:true});MobileNet.connectPeer(f.fp);sendMobileLocalIdExchange(f.fp,true);}
    showToast('正在重新发起本地 P2P 直连握手…');
    return;
  }
  const nick=f.cloudNick||f.name;
  if(!nick)return;
  showToast(`正在查询「${nick}」最新状态…`);
  try{
    const res=await fetchWithTimeout(`${API}/registry/search?nick=${encodeURIComponent(nick)}`);
    const data=await res.json().catch(()=>null);
    if(!res.ok||!data||!data.ok)throw new Error((data&&data.error)||`HTTP ${res.status}`);
    const match=(data.matches||[]).find(m=>m&&m.fp===f.fp)||(data.matches||[])[0];
    if(!match){
      f.online=false;f.mode='对方暂未公开在线';persist();renderContacts();
      showToast(`当前服务器未搜到「${nick}」（对方可能未上线或已改名）`,true);
      return;
    }
    f.online=!!match.online;
    if(f.online&&f.mode==='离线')f.mode='服务器加密中继';
    state.searchMatches=[{...match,nick}];
    persist();renderContacts();
    openFriendRequest(0,{refresh:true});
  }catch(err){showToast(`刷新失败：${formatNetworkError(err,API)}`,true);}
}
function updateUnreadBadges(){
  const chatTab=document.querySelector('.nav-item[data-nav="chat"]');
  if(!chatTab)return;
  const total=Object.values(state.sessions||{}).reduce((sum,s)=>sum+(Number(s&&s.unread)||0),0);
  let badge=chatTab.querySelector('.nav-badge');
  if(total>0){
    if(!badge){badge=document.createElement('span');badge.className='nav-badge';chatTab.appendChild(badge);}
    badge.textContent=total>99?'99+':String(total);
  }else if(badge){badge.remove();}
}
function render(){
  syncMobileUnreadBadge();
  if(window.__CFW_F7_ACTIVE__){notifyF7('render');return;}
  const nav=document.querySelector('.bottom-nav');
  if(!state.authenticated){document.body.classList.remove('in-chat');renderWelcome();nav?.classList.add('hidden');updateHeader();updateUnreadBadges();return}
  document.body.classList.toggle('in-chat',!!(state.page==='chat'&&state.chatId));
  nav?.classList.remove('hidden');
  renderChat();renderContacts();renderSpace();renderFiles();
  updateHeader();updateUnreadBadges();
}
function updateHeader(){
  if(window.__CFW_F7_ACTIVE__){notifyF7('header');return;}
  const status=document.getElementById('serverStatus'),label=document.getElementById('serverStatusText');
  const wss=ensureMobileWorkspaces(),cur=wss[state.activeWsId]||wss.local;
  const isLocal=!cur||cur.kind==='local';
  const wsOpen=!!(window.MobileNet&&MobileNet.signalWs&&MobileNet.signalWs.readyState===WebSocket.OPEN&&MobileNet.relayWs&&MobileNet.relayWs.readyState===WebSocket.OPEN);
  const wsConnecting=!!(window.MobileNet&&((MobileNet.signalWs&&MobileNet.signalWs.readyState===WebSocket.CONNECTING)||(MobileNet.relayWs&&MobileNet.relayWs.readyState===WebSocket.CONNECTING)));
  if(label){
    if(isLocal)label.textContent='本地账户 · 仅 P2P 直连';
    else if(state.me.code&&wsOpen){
      const rtt=window.__mobileServerCap&&window.__mobileServerCap.api===normServerKey(cur.serverUrl||API)&&Number.isFinite(window.__mobileServerCap.rtt)?` · ${window.__mobileServerCap.rtt}ms`:'';
      label.textContent=`${friendlyServerLabel(cur.serverUrl||API)} · 已连${rtt}`;
    }else if(state.me.code&&wsConnecting){
      label.textContent=`${friendlyServerLabel(cur.serverUrl||API)} · 连接中…`;
    }else if(state.me.code&&window.__mobileNetError){
      label.textContent=`${friendlyServerLabel(cur.serverUrl||API)} · 已断开`;
    }else{
      label.textContent=`${friendlyServerLabel(cur.serverUrl||API)} · ${state.me.code?'重连中…':'未连通'}`;
    }
  }
  // P0-4：状态点真实反映连接状态，云端断线或未注册时不亮假绿灯
  if(status){
    status.classList.toggle('connected',!isLocal&&!!(state.me.code&&wsOpen));
    status.classList.toggle('local',isLocal);
    status.classList.toggle('connecting',!isLocal&&!!state.me.code&&!wsOpen&&wsConnecting);
  }
  const account=document.getElementById('accountName'),avatarEl=document.getElementById('accountAvatar');
  if(account)account.textContent=state.authenticated?(isLocal?(state.me.localNick||state.me.name||'本地账户'):(cur.cloudNick||friendlyServerLabel(cur.serverUrl))):'登录 / 注册';
  if(avatarEl){
    avatarEl.textContent=state.authenticated?(isLocal?'🐳':initials(cur.cloudNick||friendlyServerLabel(cur.serverUrl))):'🐳';
    avatarEl.classList.toggle('cloud-av',!isLocal);
  }
}
let mobileHeartbeatTimer=null;
let mobilePresenceTimer=null;
let mobilePresenceUnsupportedApi=null;
const mobileLastSpaceReqAt={};
const mobileLastIdExchangeAt={};
function requestMobileSpaceDebounced(fp){
  if(!fp||!window.MobileNet||!MobileNet.peerCodes||!MobileNet.peerCodes[fp])return;
  const now=Date.now();
  if(now-(mobileLastSpaceReqAt[fp]||0)<30000)return;
  mobileLastSpaceReqAt[fp]=now;
  const wss=ensureMobileWorkspaces(),cur=wss[state.activeWsId]||wss.local;
  MobileNet.sendTo(fp,{t:'space-req',scope:cur.kind}).catch(()=>{});
}
function requestAllMobileFriendsSpaceDebounced(){
  (state.friends||[]).filter(f=>f&&f.real&&!f.group&&f.fp).forEach(f=>requestMobileSpaceDebounced(f.fp));
}
function maybeAutoReexchangeLocalNick(fp){
  if(!fp||!window.MobileNet)return;
  const wss=ensureMobileWorkspaces();
  const lf=wss.local&&wss.local.friends&&wss.local.friends.find(x=>x&&x.fp===fp);
  if(!lf||lf.localExchanged)return;
  const now=Date.now();
  if(now-(mobileLastIdExchangeAt[fp]||0)<30000)return;
  mobileLastIdExchangeAt[fp]=now;
  sendMobileLocalIdExchange(fp,true);
}
function sendMobileHeartbeat(){
  if(state.me.code&&state.me.bootstrapped){
    mobFetch(`${API}/registry/heartbeat`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code:state.me.code,deviceId:state.me.deviceId,platform:'android',deviceLabel:'我的手机'})})
      .then(r=>r.ok?r.json().catch(()=>null):null)
      .then(d=>{
        if(d&&Array.isArray(d.devices)&&window.MobileNet&&MobileNet.knownOwnDevices&&state.me.deviceId){
          d.devices.forEach(dev=>{if(dev&&dev.id&&dev.id!==state.me.deviceId)MobileNet.knownOwnDevices.add(String(dev.id));});
        }
      })
      .catch(()=>{});
  }
}
function restartMobileHeartbeat(){
  clearInterval(mobileHeartbeatTimer);
  if(state.authenticated){
    sendMobileHeartbeat();
    mobileHeartbeatTimer=setInterval(sendMobileHeartbeat,45000);
  }else{
    mobileHeartbeatTimer=null;
  }
}
function onMobilePresence(code,online){
  const target=String(code||'').trim();
  if(!target)return;
  if(!state.onlineRosterCodes||typeof state.onlineRosterCodes!=='object')state.onlineRosterCodes={};
  const prevRosterOn=!!state.onlineRosterCodes[target];
  state.onlineRosterCodes[target]=!!online;
  const rosterChanged=prevRosterOn!==!!online;
  const matches=(state.friends||[]).filter(f=>f&&f.real&&!f.group&&String(f.code||'').trim()===target);
  let changed=false;
  matches.forEach(f=>{
    const dcOpen=!!(window.MobileNet&&MobileNet.peers&&MobileNet.peers[f.fp]&&MobileNet.peers[f.fp].dc&&MobileNet.peers[f.fp].dc.readyState==='open');
    if(online){
      const hasPendingOutbox=Array.isArray(state.outbox)&&state.outbox.some(t=>t&&isMobileOutboxKind(t.kind)&&!t.paused&&t.fp===f.fp&&(!t.wsId||t.wsId===state.activeWsId));
      // 若好友仍处于 pending_ack，上线时每 30s 最多静默补发一次 /signal/notify-add 自愈单边关系
      if(f.friendState==='pending_ack'&&state.activeWsId!=='local'&&state.me.code&&(Date.now()-Number(f.lastFriendNotifyAt||0)>=30000)){
        f.lastFriendNotifyAt=Date.now();
        const wss=ensureMobileWorkspaces(),cur=wss[state.activeWsId];
        const targetApi=(cur&&cur.serverUrl)||API;
        const vc=mobileFriendAddVcCache[f.fp]||f._pendingVc||'';
        mobFetch(`${targetApi}/signal/notify-add`,{
          method:'POST',
          headers:{'content-type':'application/json'},
          body:JSON.stringify({fromFp:state.me.fp,fromCode:state.me.code||null,fromNick:(cur&&cur.cloudNick)||state.me.name,fromPub:state.me.pub||null,toNick:f.cloudNick||f.name,vc})
        }).catch(()=>{});
      }
      if(!f.online){
        f.online=true;
        f.mode=dcOpen?'P2P 直连':'服务器中转（加密）';
        changed=true;
        flushMobileOutbox(f.fp,false,{force:true}).catch(()=>{});
        retryMobileWaitingPullsFor(f.fp).catch(()=>{});
        requestMobileSpaceDebounced(f.fp);
        if(!f.localExchanged)maybeAutoReexchangeLocalNick(f.fp);
        if(window.MobileNet&&MobileNet.isP2PAllowed&&MobileNet.isP2PAllowed(f.fp)&&!dcOpen)MobileNet.connectPeer(f.fp);
      }else if(hasPendingOutbox){
        flushMobileOutbox(f.fp,false,{force:true}).catch(()=>{});
      }
    }else{
      if(f.online&&!dcOpen){
        f.online=false;
        f.mode='离线';
        changed=true;
      }
    }
  });
  // 群聊主持上线时触发多主持账本收敛
  let groupPresenceTouched=false;
  if(rosterChanged){
    (state.friends||[]).filter(g=>g&&g.group&&g.roster).forEach(g=>{
      const hit=Object.values(g.roster).find(rec=>rec&&String(rec.code||'').trim()===target);
      if(hit){
        groupPresenceTouched=true;
        if(online&&hit.fp&&hit.fp!==state.me.fp&&window.CFWGroupProtocol&&CFWGroupProtocol.isHostRole(g,hit.fp)){
          triggerGroupHostSyncWithPeer(g,hit.fp).catch(()=>{});
        }
      }
    });
  }
  if(changed||groupPresenceTouched){
    if(changed)persist();
    if(window.__CFW_F7_ACTIVE__)notifyF7('presence');
    else render();
  }
}
let mobileResolveUnsupportedApi=null;
const mobileLastRouteHealAt={};
async function healMobileStalePeerRoutes(targetFps=null,{force=false}={}){
  if(!state.authenticated||!window.MobileNet||typeof MobileNet.resolvePeers!=='function')return false;
  if(!MobileNet.started||!MobileNet.me||!MobileNet.me.code)return false;
  if(mobileResolveUnsupportedApi&&mobileResolveUnsupportedApi===MobileNet.api)return false;
  const now=Date.now();
  const fpsSet=Array.isArray(targetFps)?new Set(targetFps):null;
  const candidates=(state.friends||[]).filter(f=>f&&f.real&&!f.group&&f.fp&&f.pub&&f.pub.x25519&&(!fpsSet?(!f.online||!f.pub.mlkem768):(fpsSet.has(f.fp)))&&(force||(now-Number(mobileLastRouteHealAt[f.fp]||0)>=15000)));
  if(!candidates.length)return false;
  candidates.forEach(f=>{mobileLastRouteHealAt[f.fp]=now;});
  const res=await MobileNet.resolvePeers(candidates.map(f=>({fp:f.fp,pubX25519:f.pub.x25519}))).catch(()=>null);
  if(!res)return false;
  if(res.unsupported){mobileResolveUnsupportedApi=MobileNet.api;return false;}
  if(!res.ok||!Array.isArray(res.peers)||!res.peers.length)return false;
  let routeChanged=false,uiChanged=false,anyHealedOnline=false;
  const wss=ensureMobileWorkspaces();
  res.peers.forEach(p=>{
    const f=(state.friends||[]).find(x=>x&&x.fp===p.fp);
    if(!f)return;
    if(p.code&&String(p.code)!==String(f.code||'')){
      f.code=String(p.code);
      routeChanged=true;uiChanged=true;
      const localCopy=wss&&wss.local&&Array.isArray(wss.local.friends)?wss.local.friends.find(x=>x&&x.fp===p.fp):null;
      if(localCopy)localCopy.code=String(p.code);
    }
    if(p.pub&&typeof p.pub==='object'&&typeof p.pub.mlkem768==='string'&&p.pub.mlkem768.length===1579&&p.pub.x25519===f.pub.x25519&&f.pub.mlkem768!==p.pub.mlkem768){
      f.pub=Object.assign({},f.pub,{mlkem768:p.pub.mlkem768});
      routeChanged=true;
      const localCopy=wss&&wss.local&&Array.isArray(wss.local.friends)?wss.local.friends.find(x=>x&&x.fp===p.fp):null;
      if(localCopy&&localCopy.pub)localCopy.pub=Object.assign({},localCopy.pub,{mlkem768:p.pub.mlkem768});
    }
    if(p.nick&&String(p.nick).trim()&&String(p.nick).trim()!==String(f.cloudNick||'')){
      const nextNick=String(p.nick).trim().slice(0,32);
      f.cloudNick=nextNick;
      if(!f.localNick)f.name=nextNick;
      routeChanged=true;uiChanged=true;
      Object.values(wss||{}).forEach(w=>{
        if(!w||w.kind!=='cloud'||!Array.isArray(w.friends))return;
        const cf=w.friends.find(x=>x&&x.fp===p.fp);
        if(cf){cf.cloudNick=nextNick;if(!cf.localNick)cf.name=nextNick;}
      });
    }
    const dcOpen=!!(MobileNet.peers&&MobileNet.peers[f.fp]&&MobileNet.peers[f.fp].dc&&MobileNet.peers[f.fp].dc.readyState==='open');
    if(p.online&&!f.online){
      f.online=true;f.mode=dcOpen?'P2P 直连':'服务器中转（加密）';
      uiChanged=true;anyHealedOnline=true;
    }else if(p.online&&routeChanged){
      anyHealedOnline=true;
    }
  });
  if(routeChanged){
    syncMobileWorkspacePeers();
    persist();
  }
  if(uiChanged){
    if(window.__CFW_F7_ACTIVE__)notifyF7('presence');
    else render();
  }
  if(anyHealedOnline){
    res.peers.forEach(p=>{
      if(p.online){
        flushMobileOutbox(p.fp,false,{force:true}).catch(()=>{});
        retryMobileWaitingPullsFor(p.fp).catch(()=>{});
        requestMobileSpaceDebounced(p.fp);
      }
    });
  }
  return routeChanged||anyHealedOnline;
}
let mobileLastPresencePollAt=0;
async function refreshMobilePeerPresenceNow(){
  if(!state.authenticated||!window.MobileNet||typeof MobileNet.queryPresence!=='function')return;
  if(!MobileNet.started||!MobileNet.me||!MobileNet.me.code)return;
  if(mobilePresenceUnsupportedApi&&mobilePresenceUnsupportedApi===MobileNet.api)return;
  const groupCodes=[];
  (state.friends||[]).filter(g=>g&&g.group&&g.roster).forEach(g=>{
    Object.values(g.roster).forEach(rec=>{if(rec&&rec.code&&rec.fp!==state.me.fp)groupCodes.push(String(rec.code));});
  });
  const codes=Array.from(new Set([...(state.friends||[]).filter(f=>f&&f.real&&!f.group&&f.code).map(f=>String(f.code)),...groupCodes]));
  if(!codes.length)return;
  mobileLastPresencePollAt=Date.now();
  try{
    const res=await MobileNet.queryPresence(codes);
    if(!res)return;
    if(res.unsupported){mobilePresenceUnsupportedApi=MobileNet.api;return;}
    if(res.ok&&res.online&&typeof res.online==='object'){
      Object.entries(res.online).forEach(([c,on])=>onMobilePresence(c,!!on));
      if((state.friends||[]).some(f=>f&&f.real&&!f.group&&!f.online&&f.pub&&f.pub.x25519)){
        healMobileStalePeerRoutes().catch(()=>{});
      }
    }
  }catch(e){}
}
function restartMobilePresencePoll(){
  clearInterval(mobilePresenceTimer);
  if(state.authenticated){
    refreshMobilePeerPresenceNow();
    mobilePresenceTimer=setInterval(()=>{
      if(document.visibilityState==='hidden')return;
      // WS 存活时依赖实时 watch 推送，跳过 6 秒 HTTP 轮询风暴，仅每 45 秒做一次轻量对账
      const wsOpen=!!(window.MobileNet&&MobileNet.relayWs&&MobileNet.relayWs.readyState===1);
      if(wsOpen&&(Date.now()-mobileLastPresencePollAt)<45000)return;
      refreshMobilePeerPresenceNow();
    },6000);
  }else{
    mobilePresenceTimer=null;
  }
}
function markMobileFriendActiveOnline(fp){
  const f=mobileFriendByFp(fp);
  if(!f)return;
  const wasOffline=!f.online;
  if(wasOffline){
    const dcOpen=!!(window.MobileNet&&MobileNet.peers&&MobileNet.peers[fp]&&MobileNet.peers[fp].dc&&MobileNet.peers[fp].dc.readyState==='open');
    f.online=true;
    f.mode=dcOpen?'P2P 直连':'服务器中转（加密）';
    if(window.__CFW_F7_ACTIVE__)notifyF7('presence');
    else if(state.page==='chat')renderChat();
  }
  flushMobileOutbox(fp,false,{force:true}).catch(()=>{});
  if(wasOffline){
    retryMobileWaitingPullsFor(fp).catch(()=>{});
    if(!f.localExchanged)maybeAutoReexchangeLocalNick(fp);
  }
}
function mobileFriendByFp(fp){return state.friends.find(f=>f.real&&f.fp===fp)}
async function syncOwnDeviceSessions(){
  if(!state.me||!state.me.code||!window.MobileNet)return;
  const response=await mobFetch(`${API}/registry/devices?code=${encodeURIComponent(state.me.code)}`);
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data||!data.ok)throw new Error(data&&data.error||`HTTP ${response.status}`);
  const devices=Array.isArray(data.devices)?data.devices:[],seen=new Set();
  devices.forEach(device=>{
    if(!device||!device.id||device.id===state.me.deviceId)return;
    const fp='self:'+device.id,label=String(device.label||(device.platform==='windows'?'我的电脑':'我的手机')).slice(0,40);
    seen.add(device.id);
    let existing=state.friends.find(item=>item.selfDevice&&item.deviceId===device.id);
    if(!existing){
      existing={id:fp,name:label,online:Date.now()-Number(device.lastSeen||0)<65000,mode:'等待连接',sign:'我的自有设备',fp,code:state.me.code,pub:state.me.pub,deviceId:device.id,selfDevice:true,real:true,whale:true,space:{sign:'我的自有设备',posts:[]}};
      state.friends.push(existing);
    }else{
      existing.id=fp;existing.name=label;existing.code=state.me.code;existing.pub=state.me.pub;existing.deviceId=device.id;existing.online=Date.now()-Number(device.lastSeen||0)<65000;
      if(!existing.online&&existing.mode!=='P2P 直连'&&existing.mode!=='服务器中转（加密）')existing.mode='离线';
    }
    state.sessions[fp]=state.sessions[fp]||{unread:0,last:'',time:'',messages:[]};
    MobileNet.registerPeer(fp,{code:state.me.code,pub:state.me.pub,name:label,deviceId:device.id});
    MobileNet.connectPeer(fp);
  });
  state.friends.filter(item=>item.selfDevice&&!seen.has(item.deviceId)).forEach(item=>{item.online=false;item.mode='已撤销或离线'});
  persist();render();
}
function onMobileStatus(fp,status){
  const f=mobileFriendByFp(fp);if(!f)return;
  if(status==='direct'){
    f.online=true;f.mode='P2P 直连';
    if(!f.localExchanged)maybeAutoReexchangeLocalNick(fp);
  }
  else if(status==='relay'){f.online=true;f.mode='服务器中转（加密）'}
  else if(status==='offline'){f.online=false;f.mode='离线'}
  else if(status==='connecting'){f.mode='连接中…'}
  if(status==='direct'||status==='relay'){flushMobileOutbox(fp,false,{force:true});retryMobileWaitingPullsFor(fp);}
  persist();
  if(window.__CFW_F7_ACTIVE__)notifyF7('presence');
  else if(state.page==='chat')renderChat();
}
let mobileInitRetryTimer=null;
let mobileInitRetryCount=0;
function clearMobileInitRetry(){
  if(mobileInitRetryTimer){clearTimeout(mobileInitRetryTimer);mobileInitRetryTimer=null;}
  mobileInitRetryCount=0;
}
function reconnectMobileNetwork(){
  clearMobileInitRetry();
  if(!state.authenticated||!window.MobileNet)return;
  if(state.activeWsId==='local'){
    ensureMobileLocalOriginSignaling().then(ok=>{
      if(ok&&MobileNet.started)MobileNet.forceReconnect?.();
    }).catch(()=>{});
    return;
  }
  if(!MobileNet.started||window.__mobileNetError){
    startMobileNetwork({registerIfMissing:false});
  }else if(MobileNet.forceReconnect){
    MobileNet.forceReconnect();
  }else{
    MobileNet.resume?.();
  }
}
function onMobileNetwork(info){
  if(info&&info.online){
    if(state.authenticated){
      if(state.activeWsId==='local'){
        ensureMobileLocalOriginSignaling().catch(()=>{});
      }else if(state.me.code&&(!window.MobileNet?.started||window.__mobileNetError)){
        clearMobileInitRetry();
        startMobileNetwork({registerIfMissing:false});
      }
    }
    sendMobileHeartbeat();
    refreshMobilePeerPresenceNow();
    flushAllMobileOutbox({force:true});
  }
  if(state.page==='chat'&&document.visibilityState==='visible')renderChat();
}
async function onMobileAttachment(fp,object){
  if(isMobileBlockedFp(fp))return;
  const f=mobileFriendByFp(fp);if(!f||!object||!object.fileId)return;
  const s=state.sessions[f.id],pendingKey=String(fp)+'|'+String(object.fileId);
  const message=s&&s.messages&&s.messages.find(item=>item.attachment&&item.attachment.fileId===object.fileId);
  if(!message){pendingMobileAttachments[pendingKey]=object;return;}
  try{
    const meta=await saveMobileAttachment(object.dataUrl,{...(message.attachment||{}),...object});
    try{await MobileAttachmentStore.complete(object.fileId)}catch(e){}
    message.attachment={...meta,transferState:'complete'};
    if(meta.kind==='img'||String(meta.mime||'').startsWith('image/'))message.img=object.dataUrl;else message.fileData=object.dataUrl;
    const file=state.files.find(item=>item.fileId===object.fileId);if(file){file.data=object.dataUrl;file.status='已下载'}
    persist();if(state.page==='chat'&&state.chatId===f.id)renderChat();renderFiles();
  }catch(error){showToast(`附件接收失败：${error.message}`,true)}
}
function onMobileAttachmentMeta(fp,object){
  if(isMobileBlockedFp(fp))return;
  if(!object||!object.fileId)return;
  const f=mobileFriendByFp(fp),s=f&&state.sessions[f.id],message=s&&s.messages&&s.messages.find(item=>item.attachment&&item.attachment.fileId===object.fileId);
  if(!message)return;
  message.attachment={...(message.attachment||{}),...object,transferState:message.attachment?.transferState==='failed'?'failed':'receiving'};
  persist();
  if(state.page==='chat'&&state.chatId===f.id)renderChat();
  renderFiles();
}
function onMobileAttachmentProgress(fp,tx){
  if(isMobileBlockedFp(fp))return;
  if(!tx||!tx.fileId)return;
  const task=mobileAttachmentTask(tx.fileId),message=mobileAttachmentMessage(task);if(!message)return;
  const now=Date.now(),last=mobileAttachmentProgressLast[tx.fileId]||0;
  if(tx.state==='sending'&&now-last<250)return;
  mobileAttachmentProgressLast[tx.fileId]=now;
  const total=Math.max(1,Number(tx.totalChunks)||1),sent=Math.max(0,Number(tx.sent)||0);
  const transferState=tx.state==='paused'?'paused':tx.state==='cancelled'?'cancelled':tx.state==='complete'?'complete':tx.state==='failed'?'failed':'sending';
  message.attachment={...(message.attachment||{}),transferState,sentChunks:sent,totalChunks:total,progress:Math.min(100,Math.round(sent*100/total))};
  const file=state.files.find(item=>String(item.fileId)===String(tx.fileId));
  if(file){file.progress=message.attachment.progress;file.status=transferState==='paused'?'已暂停'+(message.attachment.progress==null?'':' · '+message.attachment.progress+'%'):transferState==='sending'?'共享中 · '+message.attachment.progress+'%':transferState==='cancelled'?'已取消':transferState==='complete'?'已上传':transferState==='failed'?'传输失败':file.status}
  if(state.page==='chat'&&state.chatId===task?.sessionId)renderChat();
  renderFiles();
}
function sendMobileLocalIdExchange(fp,reply=true){
  if(!window.MobileNet||!state.me||!state.me.fp)return;
  const wss=ensureMobileWorkspaces();
  const isPromoted=!!(wss.local&&wss.local.friends&&wss.local.friends.some(x=>x&&x.fp===fp));
  if(!isPromoted)return; // 铁律 4：绝不向未升入本地账户的云端陌生人发送本地自称
  const cur=wss[state.activeWsId];
  const lf=wss.local.friends.find(x=>x&&x.fp===fp);
  const peerCode=(lf&&lf.code)||(MobileNet.peerCodes&&MobileNet.peerCodes[fp])||null;
  sendMobileControlReliable(fp,{t:'id-exchange',localNick:state.me.localNick||'',fp:state.me.fp,cloudNick:(cur&&cur.kind==='cloud'&&cur.cloudNick)||'',serverUrl:API,reply:!!reply},{wsId:state.activeWsId,code:peerCode});
}
/* ===== E2：草稿节流持久化 + 多设备同登状态同步（self-read-sync + self-sent-echo） ===== */
let _mobileDraftPersistTimer=null;
function scheduleMobileDraftPersist(){
  if(_mobileDraftPersistTimer)clearTimeout(_mobileDraftPersistTimer);
  _mobileDraftPersistTimer=setTimeout(()=>{
    _mobileDraftPersistTimer=null;
    persist();
  },250);
}
function saveMobileSessionDraft(chatId,text,replyTo,wsId=null){
  const cid=String(chatId||'').trim();
  if(!cid)return false;
  const wss=ensureMobileWorkspaces();
  const targetWsId=wsId||state.activeWsId||'local';
  const targetWs=wss[targetWsId]||wss.local;
  const targetSessions=(targetWsId===state.activeWsId)?state.sessions:(targetWs.sessions||(targetWs.sessions={}));
  const sess=targetSessions[cid]||(targetWsId===state.activeWsId&&state.sessions[cid]);
  if(!sess)return false;
  const MS=window.CFWMultiSync;
  let changed=false;
  if(MS&&typeof MS.applySessionDraft==='function'){
    changed=MS.applySessionDraft(sess,text,replyTo!==undefined?replyTo:undefined,Date.now());
  }else{
    const prevDraft=sess.draft||'';
    const nextDraft=(text&&String(text).trim())?String(text):'';
    const prevReply=sess.replyDraft?JSON.stringify(sess.replyDraft):'';
    const hasReplyArg=replyTo!==undefined;
    const nextReply=hasReplyArg?(replyTo?JSON.stringify(replyTo):''):prevReply;
    changed=prevDraft!==nextDraft||prevReply!==nextReply;
    if(nextDraft)sess.draft=nextDraft;else delete sess.draft;
    if(hasReplyArg){if(replyTo)sess.replyDraft={...replyTo};else delete sess.replyDraft;}
    if(nextDraft||sess.replyDraft){if(changed||!sess.draftAt)sess.draftAt=Date.now();}
    else delete sess.draftAt;
  }
  if(changed)scheduleMobileDraftPersist();
  return changed;
}
function clearMobileSessionDraft(chatId,wsId=null){
  const cid=String(chatId||'').trim();
  if(!cid)return false;
  const wss=ensureMobileWorkspaces();
  const targetWsId=wsId||state.activeWsId||'local';
  const targetWs=wss[targetWsId]||wss.local;
  const targetSessions=(targetWsId===state.activeWsId)?state.sessions:(targetWs.sessions||(targetWs.sessions={}));
  const sess=targetSessions[cid];
  if(!sess)return false;
  const MS=window.CFWMultiSync;
  const cleared=(MS&&typeof MS.clearSessionDraft==='function')
    ?MS.clearSessionDraft(sess)
    :(delete sess.draft,delete sess.replyDraft,delete sess.draftAt,true);
  if(cleared)persist();
  return cleared;
}
function getMobileSessionDraft(chatId,wsId=null){
  const cid=String(chatId||'').trim();
  if(!cid)return {draft:'',replyDraft:null,draftAt:0};
  const wss=ensureMobileWorkspaces();
  const targetWsId=wsId||state.activeWsId||'local';
  const targetWs=wss[targetWsId]||wss.local;
  const targetSessions=(targetWsId===state.activeWsId)?state.sessions:(targetWs.sessions||(targetWs.sessions={}));
  const sess=targetSessions[cid];
  if(!sess)return {draft:'',replyDraft:null,draftAt:0};
  return {
    draft:typeof sess.draft==='string'?sess.draft:'',
    replyDraft:sess.replyDraft&&typeof sess.replyDraft==='object'?{...sess.replyDraft}:null,
    draftAt:Number(sess.draftAt)||0
  };
}
const mobileSeenSelfEchoMids=(window.CFWMultiSync&&typeof window.CFWMultiSync.createSelfEchoDedupCache==='function')
  ?window.CFWMultiSync.createSelfEchoDedupCache({maxEntries:512})
  :null;
function hasMobileSiblingDevice(){
  if(typeof window!=='undefined'&&window.__cfwForceSelfSync)return true;
  if(window.MobileNet&&MobileNet.knownOwnDevices&&MobileNet.knownOwnDevices.size>0)return true;
  return (state.friends||[]).some(f=>f&&f.selfDevice);
}
function sendMobileSelfSyncFrame(payload,wsId=null,dedupId=null){
  if(!payload||!window.MobileNet||!state.me||!state.me.fp)return false;
  const selfFp=(window.CFWMultiSync&&window.CFWMultiSync.SELF_SYNC_FP)||'self:sync';
  const targetWsId=wsId||state.activeWsId||'local';
  if(state.me.code&&typeof MobileNet.sendControl==='function'){
    sendMobileControlReliable(selfFp,payload,{wsId:targetWsId,code:state.me.code,pub:state.me.pub,dedupId});
    return true;
  }
  const openSelf=(state.friends||[]).filter(f=>f&&f.selfDevice&&f.fp&&MobileNet.peers&&MobileNet.peers[f.fp]&&MobileNet.peers[f.fp].dc&&MobileNet.peers[f.fp].dc.readyState==='open');
  if(!openSelf.length)return false;
  openSelf.forEach(sf=>{MobileNet.sendTo(sf.fp,payload).catch(()=>{});});
  return true;
}
function emitMobileSelfReadSync(ws,f,s,readMids){
  const MS=window.CFWMultiSync;
  if(!MS||!state.me||!state.me.fp||!f||f.selfDevice)return false;
  if(!hasMobileSiblingDevice())return false;
  const wss=ensureMobileWorkspaces();
  const targetWs=ws||wss[state.activeWsId]||wss.local;
  const wsKind=(targetWs&&targetWs.kind==='cloud')?'cloud':'local';
  if(wsKind==='cloud'&&!state.me.code)return false;
  const msgs=(s&&Array.isArray(s.messages))?s.messages:[];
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
    serverUrl:wsKind==='cloud'?(targetWs.serverUrl||API):'',
    chatId:f.id,
    peerFp:f.group?(f.groupId||f.fp||f.id):f.fp,
    isGroup:!!f.group,
    lastReadMsgId:lastMid,
    lastReadTs:maxTs||Date.now(),
    readMids:cleanMids,
    originDeviceId:state.me.deviceId||null
  });
  if(!payload)return false;
  const dedupId='ctl:self:read:'+String(payload.wsKind)+':'+String(payload.peerFp||payload.chatId);
  return sendMobileSelfSyncFrame(payload,targetWs.id,dedupId);
}
function emitMobileSelfSentEcho(f,m,rawPayload,ws=null){
  const MS=window.CFWMultiSync;
  if(!MS||!state.me||!state.me.fp||!f||!m||!m.mid||f.selfDevice||m.syncedEcho)return false;
  if(!hasMobileSiblingDevice())return false;
  const wss=ensureMobileWorkspaces();
  const targetWs=ws||wss[state.activeWsId]||wss.local;
  const wsKind=(targetWs&&targetWs.kind==='cloud')?'cloud':'local';
  if(wsKind==='cloud'&&!state.me.code)return false;
  const payload=MS.buildSelfSentEchoPayload({
    wsKind,
    serverUrl:wsKind==='cloud'?(targetWs.serverUrl||API):'',
    chatId:f.id,
    peerFp:f.group?(f.groupId||f.fp||f.id):f.fp,
    isGroup:!!f.group,
    msgId:m.mid,
    ts:Number(m.ts)||Date.now(),
    originDeviceId:state.me.deviceId||null,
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
  const dedupId='ctl:self:echo:'+String(m.mid);
  return sendMobileSelfSyncFrame(payload,targetWs.id,dedupId);
}
function handleMobileSelfSyncFrame(fp,object,meta=null){
  const MS=window.CFWMultiSync;
  if(!MS||!object||!String(fp||'').startsWith('self:'))return false;
  if(object.originDeviceId&&state.me&&state.me.deviceId&&object.originDeviceId===state.me.deviceId)return false;
  const wss=ensureMobileWorkspaces();
  const preferredApi=(meta&&meta.api)||(window.MobileNet&&MobileNet.api)||API;
  const wsCtx=MS.resolveWorkspaceContext(wss,state.activeWsId,object,preferredApi);
  if(!wsCtx||!wsCtx.ws)return false;
  const wsFriends=wsCtx.isActive?state.friends:(wsCtx.ws.friends||(wsCtx.ws.friends=[]));
  const wsSessions=wsCtx.isActive?state.sessions:(wsCtx.ws.sessions||(wsCtx.ws.sessions={}));
  const hit=MS.resolveSessionTarget(wsFriends,wsSessions,object,f=>f.id);
  if(!hit||!hit.sessionId)return false;
  const sess=hit.session||(wsSessions[hit.sessionId]={unread:0,last:'',time:nowTime(),lastTs:Date.now(),messages:[]});
  if(object.t===MS.SELF_SYNC_TYPES.READ_SYNC){
    const res=MS.applySelfReadSync(sess,object,{messagesKey:'messages'});
    if(!res.changed)return false;
    try{window.CfwNative&&window.CfwNative.cancelNotification&&window.CfwNative.cancelNotification(String(hit.sessionId));}catch(e){}
    persist();
    syncMobileUnreadBadge();
    if(wsCtx.isActive){
      if(window.__CFW_F7_ACTIVE__)notifyF7('chat');
      else render();
    }
    return true;
  }
  if(object.t===MS.SELF_SYNC_TYPES.SENT_ECHO){
    const res=MS.applySelfSentEcho(sess,object,{
      messagesKey:'messages',
      timeText:nowTime(),
      myFp:state.me&&state.me.fp||'',
      seenCache:mobileSeenSelfEchoMids
    });
    if(!res.inserted)return false;
    persist();
    if(wsCtx.isActive){
      if(window.__CFW_F7_ACTIVE__)notifyF7('chat');
      else if(state.page==='chat'&&state.chatId===hit.sessionId)renderChat();
      else render();
    }
    return true;
  }
  return false;
}
async function onMobileMessage(fp,object,meta=null){
  if(!object||typeof object!=='object')return;
  if(object.t==='self-read-sync'||object.t==='self-sent-echo'){
    handleMobileSelfSyncFrame(fp,object,meta);
    return;
  }
  // 纯本地黑名单：好友请求、消息、群邀请与一切控制帧静默丢弃。
  if(isMobileBlockedFp(fp))return;
  const wss=ensureMobileWorkspaces();
  const viaControl=!!(meta&&meta.viaControl);
  const preferredApi=(meta&&meta.api)||(window.MobileNet&&MobileNet.api)||API;
  // 1. 跨工作区优先处理的对称控制事件（即便当前停留在 local 工作区也不静默丢弃）
  if(object.t==='p2p-revoke'){
    if(object.fp&&object.fp!==fp)return;
    if(window.MobileNet){
      if(MobileNet.setPeerP2PAllowed)MobileNet.setPeerP2PAllowed(fp,false);
      if(MobileNet.teardownPeerPC)MobileNet.teardownPeerPC(fp);
    }
    let peerLabel='';
    const localWs=wss.local;
    if(localWs&&Array.isArray(localWs.friends)){
      const lf=localWs.friends.find(x=>x&&x.fp===fp);
      if(lf){
        peerLabel=lf.localNick||lf.cloudNick||lf.name||'';
        localWs.friends=localWs.friends.filter(x=>x&&x.fp!==fp);
        if(state.activeWsId==='local'){
          state.friends=localWs.friends;
          if(state.chatId===lf.id){state.chatId=null;window.__mobileReplyTo=null;}
          if(state.contactId===lf.id)state.contactId=state.friends[0]?.id||null;
          if(state.spaceId===lf.id)state.spaceId='me';
        }
      }
    }
    purgeMobileOutboxFor(fp,'local');
    Object.values(wss||{}).forEach(w=>{
      if(!w||w.kind!=='cloud'||!Array.isArray(w.friends))return;
      const cf=w.friends.find(x=>x&&x.fp===fp);
      if(cf){
        if(!peerLabel)peerLabel=cf.cloudNick||cf.name||'';
        cf.localInviteState=null;
        cf.localExchanged=false;
        delete cf.localInviteFrom;
      }
    });
    syncMobileWorkspacePeers();
    persist();render();
    showToast(`「${peerLabel||fp}」已解除本地 P2P 直连`);
    return;
  }
  if(object.t==='friend-ack'){
    if(object.fp&&object.fp!==fp)return;
    const hit=findMobileCloudFriendByFp(fp,preferredApi);
    const cf=hit.friend||mobileFriendByFp(fp);
    if(!cf)return;
    const wasPending=cf.friendState==='pending_ack'||cf.removedByPeer||cf.friendState==='removed';
    cf.friendState='confirmed';
    cf.removedByPeer=false;
    delete cf._pendingVc;
    delete mobileFriendAddVcCache[fp];
    if(object.nick){
      cf.cloudNick=String(object.nick).slice(0,32);
      if(!cf.localNick)cf.name=cf.cloudNick;
    }
    if(object.code){
      cf.code=String(object.code);
      const localPeer=wss.local&&wss.local.friends&&wss.local.friends.find(x=>x&&x.fp===fp);
      if(localPeer)localPeer.code=cf.code;
    }
    state.outbox=state.outbox.filter(t=>!(t&&t.kind==='friend-notify'&&t.fp===fp));
    if(hit.ws){
      const sm=hit.ws.id===state.activeWsId?state.sessions:(hit.ws.sessions||(hit.ws.sessions={}));
      const sess=sm[cf.id];
      if(sess&&(!sess.messages||!sess.messages.length)){
        sess.last='双方已确认好友关系，可以开始聊天';
        sess.time=nowTime();
      }
    }
    syncMobileWorkspacePeers();
    persist();render();
    if(wasPending)showToast(`「${cf.cloudNick||cf.name}」已确认好友关系`);
    return;
  }
  if(object.t==='friend-remove'){
    if(object.fp&&object.fp!==fp)return;
    const hit=findMobileCloudFriendByFp(fp,preferredApi);
    const cf=hit.friend||mobileFriendByFp(fp);
    if(!cf)return;
    cf.removedByPeer=true;
    cf.friendState='removed';
    persist();render();
    showToast(`「${cf.cloudNick||cf.name}」已解除好友关系`);
    return;
  }
  if(object.t==='local-promote-req'){
    if(!object.fp||object.fp!==fp)return;
    const hit=findMobileCloudFriendByFp(fp,object.serverUrl||preferredApi);
    const cf=hit.friend||mobileFriendByFp(fp);
    const cfWs=hit.ws||wss[state.activeWsId];
    if(!cf||!cfWs)return;
    const alreadyLocal=!!(wss.local&&wss.local.friends&&wss.local.friends.some(x=>x&&x.fp===fp));
    // 双向同时点击或对方已在本地：直接完成双向握手
    if(alreadyLocal||cf.localInviteState==='pending_out'){
      acceptMobileLocalPromote(fp);
      return;
    }
    cf.localInviteState='pending_in';
    cf.localInviteFrom={nick:String(object.cloudNick||cf.cloudNick||cf.name||'好友').slice(0,32),serverUrl:String(object.serverUrl||cf.serverUrl||cfWs.serverUrl||API).slice(0,120),at:Date.now()};
    persist();render();
    triggerMobileIncomingAlert({chatId:cf.id,title:cf.cloudNick||cf.name||'好友',preview:'邀请你升级为本地 P2P 好友（需你确认后才互换本地昵称）',kind:'msg',wsId:cfWs.id});
    return;
  }
  if(object.t==='local-promote-ack'){
    if(!object.fp||object.fp!==fp)return;
    const hit=findMobileCloudFriendByFp(fp,object.serverUrl||preferredApi);
    const cf=hit.friend||mobileFriendByFp(fp);
    if(!cf)return;
    const alreadyLocal=!!(wss.local&&wss.local.friends&&wss.local.friends.some(x=>x&&x.fp===fp));
    // 防越权：仅在我方确实发起过邀请（或已在本地）时才接受 ack
    if(cf.localInviteState!=='pending_out'&&!alreadyLocal)return;
    finalizeMobileLocalPromotion(fp,{peerLocalNick:object.localNick||null,sendReplyExchange:true});
    persist();render();
    showToast(`「${cf.localNick||cf.cloudNick||cf.name}」已同意建立本地 P2P 关系`);
    return;
  }
  if(object.t==='local-promote-reject'){
    if(!object.fp||object.fp!==fp)return;
    const hit=findMobileCloudFriendByFp(fp,preferredApi);
    const cf=hit.friend||mobileFriendByFp(fp);
    if(!cf)return;
    if(cf.localInviteState==='pending_out'){
      cf.localInviteState=null;
      delete cf.localInviteAt;
      persist();render();
      showToast(`「${cf.cloudNick||cf.name}」暂未同意升级本地 P2P（继续使用云端加密中继）`);
    }
    return;
  }
  if(object.t==='local-promote-cancel'){
    if(!object.fp||object.fp!==fp)return;
    const hit=findMobileCloudFriendByFp(fp,preferredApi);
    const cf=hit.friend||mobileFriendByFp(fp);
    if(!cf)return;
    if(cf.localInviteState==='pending_in'){
      cf.localInviteState=null;
      delete cf.localInviteFrom;
      persist();render();
      showToast(`「${cf.cloudNick||cf.name}」已撤回本地 P2P 升级邀请`);
    }
    return;
  }
  if(object.t==='id-exchange'){
    if(!object.fp||object.fp!==fp)return;
    const isPromoted=!!(wss.local&&wss.local.friends&&wss.local.friends.some(x=>x&&x.fp===fp));
    // 隐私硬守卫：未完成双向升入本地账户前严禁写入 localNick
    if(!isPromoted)return;
    const lf=wss.local.friends.find(x=>x&&x.fp===fp);
    const hit=findMobileCloudFriendByFp(fp,object.serverUrl||preferredApi);
    const cf=hit.friend;
    if(object.localNick){
      const nickStr=String(object.localNick).slice(0,32);
      if(lf){lf.localNick=nickStr;lf.name=nickStr;}
      if(cf)cf.localNick=nickStr;
    }
    if(object.cloudNick&&cf)cf.cloudNick=String(object.cloudNick).slice(0,32);
    if(object.serverUrl&&cf)cf.serverUrl=String(object.serverUrl).slice(0,120);
    if(lf)lf.localExchanged=true;
    if(cf)cf.localExchanged=true;
    if(state.activeWsId==='local'&&window.MobileNet&&MobileNet.setPeerP2PAllowed){
      MobileNet.setPeerP2PAllowed(fp,true);
      resetNonOpenPeerAndSignalReady(fp);
    }
    persist();render();
    // 只有自己也已主动信任并把对方升入本地账户时，才单向回复本地自称，杜绝陌生人套取
    if(object.reply&&isPromoted)sendMobileLocalIdExchange(fp,false);
    return;
  }
  // 1b. 加密群聊与梁山多主持协议帧（支持非 1v1 好友群成员直接互通，绝不在 1v1 friend 查表前丢弃）
  const GROUP_EVT_TYPES=new Set(['g-sealed','g-meta','g-join','g-leave','g-recall','g-host-sync-head','g-host-sync-req','g-host-sync-patch','g-invite','g-members','gmsg']);
  if(GROUP_EVT_TYPES.has(object.t)){
    await handleMobileGroupIncoming(fp,object,meta);
    return;
  }
  // 2. 定位归属工作区（普通消息按当前工作区；离线 ctl 控制帧跨工作区精准路由）
  let targetWs=wss[state.activeWsId]||wss.local;
  let f=mobileFriendByFp(fp);
  if(!f&&viaControl){
    const hit=findMobileCloudFriendByFp(fp,preferredApi);
    if(hit.friend&&hit.ws){f=hit.friend;targetWs=hit.ws;}
  }
  if(!f)return;
  const isActiveWs=targetWs.id===state.activeWsId;
  const wsFriends=isActiveWs?state.friends:(targetWs.friends||(targetWs.friends=[]));
  const wsSessions=isActiveWs?state.sessions:(targetWs.sessions||(targetWs.sessions={}));
  if(!viaControl)markMobileFriendActiveOnline(fp);
  const s=wsSessions[f.id]||(wsSessions[f.id]={unread:0,messages:[]});
  if(object.t==='typing'){
    if(!isActiveWs)return;
    f.typing=true;
    clearTimeout(mobileTypingTimers[fp]);
    mobileTypingTimers[fp]=setTimeout(()=>{f.typing=false;if(window.__CFW_F7_ACTIVE__){notifyF7('typing');return;}if(state.page==='chat'&&state.chatId===f.id){const sub=document.querySelector('#view-chat .sub-head-meta p');if(sub)sub.innerHTML=`<span class="online-dot ${f.online?'on':''}"></span>${esc(f.mode||'端到端加密')}`;}},3500);
    if(window.__CFW_F7_ACTIVE__){notifyF7('typing');return;}
    if(state.page==='chat'&&state.chatId===f.id){const sub=document.querySelector('#view-chat .sub-head-meta p');if(sub)sub.innerHTML='<span class="online-dot on"></span>正在输入…';}
    return;
  }
  if(object.t==='msg'){
    f.typing=false;
    if(f.friendState==='pending_ack'){
      f.friendState='confirmed';
      f.removedByPeer=false;
      delete f._pendingVc;
      delete mobileFriendAddVcCache[fp];
      state.outbox=state.outbox.filter(t=>!(t&&t.kind==='friend-notify'&&t.fp===fp));
    }
    const attachment=object.attachment||null;
    // 修复按需图片/视频拉取变 application/octet-stream：所有含 fileId 的附件元信息一律登记
    if(attachment&&attachment.fileId&&MobileNet.noteAttachmentMeta)MobileNet.noteAttachmentMeta(fp,attachment);
    const duplicate=(s.messages||[]).find(item=>item.mid&&item.mid===object.id);
    if(duplicate||(object.id&&mobileSeenMids.has(fp,object.id))){
      MobileNet.sendTo(fp,{t:'delivered',mids:[object.id]}).catch(()=>{});
      if(isActiveWs&&state.chatId===f.id&&!isMobileInBackground())queueMobileReadReceipt(fp,[object.id],targetWs.id);
      return;
    }
    if(object.id)mobileSeenMids.note(fp,object.id);
    const isSticker=object.kind==='sticker'||!!object.stickerId||!!object.sticker;
    const isVideo=object.kind==='video'||attachment?.kind==='video';
    const isImage=(object.kind==='img'||attachment?.kind==='img'),file=object.file||(attachment&&(attachment.kind==='file'||attachment.kind==='video')?{name:attachment.name||'未命名文件',size:attachment.size?Math.max(1,Math.round(attachment.size/1024))+' KB':'未知大小'}:null),isFile=!!file;
    const text=isSticker?(String(object.text||'[表情包]')):object.burnClip?'[阅后即焚媒体]':isFile?(isVideo?'[视频] '+(file.name||'视频'):'[文件] '+(file.name||'文件')):isImage?'[图片]':String(object.text||'');
    const receivedAttachment=attachment?{...attachment,transferState:attachment.transferState||'receiving'}:null;
    const viewingChat=isActiveWs&&state.chatId===f.id&&!isMobileInBackground();
    const burnSec=normalizeBurnSec(object.burnSec);
    const message={who:'them',text:isSticker?text:(object.burnClip?'[阅后即焚媒体]':(isImage?'[图片]':(object.kind==='audio'?'[语音]':text))),time:nowTime(),ts:Number(object.ts)||Date.now(),mid:object.id||null,read:viewingChat,img:isImage&&typeof object.img==='string'?object.img:null,stickerId:object.stickerId||null,sticker:!!object.sticker,audio:object.audio||null,replyTo:object.replyTo||null,file:isFile?file:null,fileData:isFile&&typeof object.fileData==='string'?object.fileData:null,attachment:receivedAttachment,burnClip:object.burnClip||null,...(burnSec>0?{burnSec,burnAt:null}:{})};
    if(burnSec>0&&viewingChat)armBurnMessage(message);
    s.messages=s.messages||[];s.messages.push(message);s.last=object.kind==='audio'?'[语音]':text;s.time=nowTime();s.lastTs=Date.now();
    if(!viewingChat)s.unread=(s.unread||0)+1;
    const alertTitle=targetWs.kind==='local'?(f.localNick||f.name||'新消息'):(f.cloudNick||f.name||'新消息');
    triggerMobileIncomingAlert({chatId:f.id,title:alertTitle,preview:object.kind==='audio'?'[语音消息]':text,kind:'msg',wsId:targetWs.id});
    if((isFile||isImage)&&!object.sticker){state.files.unshift({id:'remote-'+Date.now(),workspaceId:targetWs.id,fileId:attachment?.fileId||null,session:f.id,name:file?.name||attachment?.name||'图片',size:file?.size|| (attachment?.size?Math.max(1,Math.round(attachment.size/1024))+' KB':'图片'),mime:attachment?.mime||(isImage?'image/png':isVideo?'video/mp4':'application/octet-stream'),kind:isVideo?'video':isImage?'img':'file',folderId:null,direction:'download',status:message.img||message.fileData?'已下载':(attachment&&(attachment.kind==='img'||attachment.kind==='video')?'等待下载 · 点击获取':'下载中 · 等待上传者'),data:message.img||message.fileData||null,meta:f.name+' · '+nowTime()});}
    const inline=object.img||object.fileData||object.audio;
    if(inline){
      try{message.attachment=await saveMobileAttachment(inline,{...(attachment||{}),fileId:attachment?.fileId||mobileAttachmentId(),kind:attachment?.kind||(object.kind==='audio'?'audio':object.kind==='img'?'img':'file'),name:object.kind==='audio'?'语音消息.webm':(file?.name||'图片'),mime:attachment?.mime||(object.kind==='audio'?'audio/webm':object.kind==='img'?'image/*':'application/octet-stream'),size:attachment?.size||0});}catch(error){showToast(`附件缓存失败：${error.message}`,true)}
    }
    if(attachment&&pendingMobileAttachments[fp+'|'+attachment.fileId]){const data=pendingMobileAttachments[fp+'|'+attachment.fileId];delete pendingMobileAttachments[fp+'|'+attachment.fileId];await onMobileAttachment(fp,data)}
    persist();
    MobileNet.sendTo(fp,{t:'delivered',mids:[object.id]}).catch(()=>{});
    if(viewingChat){
      queueMobileReadReceipt(fp,[object.id],targetWs.id);
      if(typeof emitMobileSelfReadSync==='function')emitMobileSelfReadSync(targetWs,f,s,[object.id]);
    }
    if(isActiveWs&&state.page==='chat'&&state.chatId===f.id){
      if(window.__CFW_F7_ACTIVE__){notifyF7('chat');}
      else{
        // 输入框聚焦时只增量刷新消息列表，避免吞掉焦点或漏显新消息
        const ml=document.querySelector('#view-chat .message-list');
        if(ml&&document.activeElement?.id==='messageInput'){
          ml.innerHTML=renderMessageTimelineHtml(f,s.messages||[]).html;
          ml.scrollTop=ml.scrollHeight;
        }else{renderChat();}
      }
    }else if(window.__CFW_F7_ACTIVE__){notifyF7('chat');}
  }else if(object.t==='read'){
    let changed=false;
    if(window.CFWOutbox&&typeof window.CFWOutbox.applyIncomingReceipt==='function'){
      const res=window.CFWOutbox.applyIncomingReceipt(s.messages,'read',object.mids);
      changed=res.changed;
      res.matchedMids.forEach(mid=>{
        const m=(s.messages||[]).find(item=>item&&item.mid===mid);
        clearMobileDeliveryWatchdog(mid);
        state.outbox=state.outbox.filter(t=>String(t&&t.id)!=='msg:'+mid);
        if(m&&typeof armBurnMessage==='function')armBurnMessage(m);
      });
    }else{
      (s.messages||[]).forEach(m=>{
        if(m.who==='me'&&object.mids&&object.mids.includes(m.mid)){
          m.read=true;m.receipt='read';changed=true;
          clearMobileDeliveryWatchdog(m.mid);
          state.outbox=state.outbox.filter(t=>String(t&&t.id)!=='msg:'+m.mid);
          if(typeof armBurnMessage==='function')armBurnMessage(m);
        }
      });
    }
    if(changed||((object.mids||[]).length)){persist();if(isActiveWs&&state.page==='chat'&&state.chatId===f.id)renderChat();}
  }else if(object.t==='delivered'){
    let changed=false;
    if(window.CFWOutbox&&typeof window.CFWOutbox.applyIncomingReceipt==='function'){
      const res=window.CFWOutbox.applyIncomingReceipt(s.messages,'delivered',object.mids);
      changed=res.changed;
      res.matchedMids.forEach(mid=>{
        const m=(s.messages||[]).find(item=>item&&item.mid===mid);
        clearMobileDeliveryWatchdog(mid);
        state.outbox=state.outbox.filter(t=>String(t&&t.id)!=='msg:'+mid);
        if(m&&typeof armBurnMessage==='function')armBurnMessage(m);
      });
    }else{
      (s.messages||[]).forEach(m=>{
        if(m.who==='me'&&object.mids&&object.mids.includes(m.mid)&&(m.receipt==='blocked'||m.receipt==='sent'||m.receipt==='sending'||m.receipt==='failed')){
          m.receipt='delivered';changed=true;
          clearMobileDeliveryWatchdog(m.mid);
          state.outbox=state.outbox.filter(t=>String(t&&t.id)!=='msg:'+m.mid);
          if(typeof armBurnMessage==='function')armBurnMessage(m);
        }
      });
    }
    if(changed||((object.mids||[]).length)){persist();if(isActiveWs&&state.page==='chat'&&state.chatId===f.id)renderChat();}
  }else if(object.t==='msg-recall'){
    const target=(s.messages||[]).find(m=>m.mid===object.id);
    const CI=window.CFWChatInteractions;
    if(target){
      if(CI&&typeof CI.applyIncomingRecall==='function'){
        const res=CI.applyIncomingRecall(target,{now:Date.now(),actorFp:String(fp||''),isGroup:false});
        if(!res.ok)return;
      }else{
        if(target.who!=='them')return;
        target.recall=true;target.text='';target.img=null;target.audio=null;target.file=null;target.fileData=null;target.attachment=null;
      }
      s.last='此消息已撤回';persist();if(isActiveWs&&state.page==='chat'&&state.chatId===f.id)renderChat();
    }
  }else if(object.t==='msg-edit'){
    const target=(s.messages||[]).find(m=>m.mid===object.id);
    const CI=window.CFWChatInteractions;
    if(target){
      if(CI&&typeof CI.applyIncomingEdit==='function'){
        const res=CI.applyIncomingEdit(target,object,{now:Date.now(),actorFp:String(fp||''),isGroup:false});
        if(!res.ok)return;
      }else{
        if(target.who!=='them'||target.recall||target.burned)return;
        target.text=String(object.text||'').slice(0,4000);target.edited=true;
      }
      if(s.messages[s.messages.length-1]===target)s.last=target.text;persist();if(isActiveWs&&state.page==='chat'&&state.chatId===f.id)renderChat();
    }
  }else if(object.t==='msg-react'){
    const target=(s.messages||[]).find(m=>m.mid===object.id);
    const safeEm=safeReactionEmoji(object.emoji);
    const CI=window.CFWChatInteractions;
    if(target&&safeEm){
      if(CI&&typeof CI.applyReaction==='function'){
        const res=CI.applyReaction(target,{emoji:safeEm,actorFp:String(fp),action:object.action});
        if(!res.ok)return;
      }else{
        target.reactions=target.reactions||{};const arr=target.reactions[safeEm]||(target.reactions[safeEm]=[]);const idx=arr.indexOf(String(fp));if(idx>=0)arr.splice(idx,1);else arr.push(String(fp));
      }
      persist();if(isActiveWs&&state.page==='chat'&&state.chatId===f.id)renderChat();
    }
  }else if(object.t==='g-invite'&&object.group&&object.group.name){
    const gname=String(object.group.name).slice(0,32);
    if(!wsFriends.some(x=>x.group&&x.name===gname)){
      const inv={
        fromFp:fp,
        fromName:f.cloudNick||f.localNick||f.name||'好友',
        wsId:targetWs.id,
        group:{id:object.group.id||null,name:gname,vc:String(object.group.vc||''),memberFps:Array.isArray(object.group.memberFps)?object.group.memberFps:[]}
      };
      if(!Array.isArray(state.pendingGroupInvites))state.pendingGroupInvites=[];
      const dupIdx=state.pendingGroupInvites.findIndex(x=>x&&x.fromFp===fp&&x.group&&x.group.name===gname);
      if(dupIdx>=0)state.pendingGroupInvites[dupIdx]=inv;
      else state.pendingGroupInvites.push(inv);
      state.pendingGroupInvite=state.pendingGroupInvites[0]||null;
      if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){window.__cfwF7Modal('group-invite',state.pendingGroupInvite);}
      else{showToast(`收到群聊「${gname}」邀请，验证码校验后可加入`);}
      triggerMobileIncomingAlert({chatId:f.id,title:`群聊邀请 · ${gname}`,preview:`${inv.fromName} 邀请你加入群聊「${gname}」`,kind:'msg',wsId:targetWs.id});
      notifyF7('group-invite');
    }
  }else if(object.t==='g-join'&&object.gid){
    const g=wsFriends.find(x=>x.group&&(x.name===object.gid||x.id===object.gid||(object.groupId&&x.id===object.groupId)));
    if(g&&(!g.ownerFp||g.ownerFp===state.me.fp)){
      const mName=String(object.member||f.cloudNick||f.localNick||f.name||'成员').slice(0,32);
      const mFp=fp;
      g.members=Array.isArray(g.members)?g.members:[];
      g.memberFps=Array.isArray(g.memberFps)?g.memberFps:[];
      if(Array.isArray(g.pendingInviteFps))g.pendingInviteFps=g.pendingInviteFps.filter(x=>x!==mFp);
      if(!g.members.includes(mName))g.members.push(mName);
      if(mFp&&!g.memberFps.includes(mFp))g.memberFps.push(mFp);
      const myNick=targetWs.kind==='cloud'?(targetWs.cloudNick||state.me.name||'群主'):(state.me.localNick||state.me.name||'群主');
      const allMembers=[myNick].concat(g.members);
      const allFps=Array.from(new Set([state.me.fp].concat(g.memberFps).filter(Boolean)));
      g.memberFps.forEach(tfp=>{
        if(tfp&&tfp!==state.me.fp)sendMobileControlReliable(tfp,{t:'g-members',gid:g.name,groupId:g.id,members:allMembers,memberFps:allFps},{wsId:targetWs.id});
      });
      persist();render();showToast(`${mName} 加入了群聊「${g.name}」`);
    }
  }else if(object.t==='g-members'&&object.gid){
    const g=wsFriends.find(x=>x.group&&(x.name===object.gid||x.id===object.gid||(object.groupId&&x.id===object.groupId)));
    if(g&&(!g.ownerFp||g.ownerFp===fp)){
      const myNick=targetWs.kind==='cloud'?(targetWs.cloudNick||state.me.name||''):(state.me.localNick||state.me.name||'');
      g.members=(object.members||[]).filter(m=>m&&m!==myNick);
      if(Array.isArray(object.memberFps))g.memberFps=object.memberFps.filter(x=>x&&x!==state.me.fp);
      persist();render();
    }
  }else if(object.t==='g-leave'&&object.gid){
    const g=wsFriends.find(x=>x.group&&(x.id===object.gid||x.name===object.gid||(object.groupName&&x.name===object.groupName)));
    if(g){
      const leaveName=String(object.member||f.cloudNick||f.localNick||f.name||'成员').slice(0,32);
      if(Array.isArray(g.memberFps))g.memberFps=g.memberFps.filter(x=>x!==fp);
      if(Array.isArray(g.pendingInviteFps))g.pendingInviteFps=g.pendingInviteFps.filter(x=>x!==fp);
      if(Array.isArray(g.members))g.members=g.members.filter(m=>m!==leaveName);
      if(!g.ownerFp||g.ownerFp===state.me.fp){
        const myNick=targetWs.kind==='cloud'?(targetWs.cloudNick||state.me.name||'群主'):(state.me.localNick||state.me.name||'群主');
        const allMembers=[myNick].concat(g.members||[]);
        const allFps=Array.from(new Set([state.me.fp].concat(g.memberFps||[]).filter(Boolean)));
        (g.memberFps||[]).forEach(tfp=>{
          if(tfp&&tfp!==state.me.fp)sendMobileControlReliable(tfp,{t:'g-members',gid:g.name,groupId:g.id,members:allMembers,memberFps:allFps},{wsId:targetWs.id});
        });
      }
      persist();render();showToast(`${leaveName} 退出了群聊「${g.name}」`);
    }
  }else if(object.t==='gmsg'&&object.gid){
    // 严格忽略未通过 g-invite + vc 验证加入的未知群消息，杜绝未经确认自动建群
    const g=wsFriends.find(x=>x.group&&(x.name===object.gid||x.id===object.gid));
    if(!g)return;
    const gs=wsSessions[g.id]||(wsSessions[g.id]={unread:0,last:'',time:nowTime(),lastTs:Date.now(),messages:[]});
    if(object.id&&(gs.messages||[]).some(m=>m&&m.mid&&m.mid===object.id))return;
    const sender=String(object.from||f.cloudNick||f.name||'成员');
    const txt=String(object.text||'');
    const viewingGrp=isActiveWs&&state.page==='chat'&&state.chatId===g.id&&!isMobileInBackground();
    const GP=getMobileGP();
    const myCode=(targetWs&&targetWs.kind==='cloud'?(targetWs.code||state.me.code||''):'');
    const myNick=(targetWs&&targetWs.kind==='cloud'?(targetWs.cloudNick||state.me.name||''):(state.me.localNick||state.me.name||''));
    const mentions=(GP&&typeof GP.normalizeMentions==='function')?GP.normalizeMentions(object.mentions,{group:g,authorFp:fp}):(object.mentions||null);
    const mentionMe=Boolean(GP&&typeof GP.isMessageMentioningMe==='function'&&GP.isMessageMentioningMe(g,{text:txt,mentions,authorFp:fp},{myCode,myFp:state.me.fp,myNick,authorFp:fp}));
    const nearBottom=typeof window!=='undefined'?window.__cfwMobileNearBottom!==false:true;
    const mentionUnread=Boolean(mentionMe&&(!viewingGrp||!nearBottom));
    const gMsg={who:'them',from:sender,authorFp:fp,text:txt,...(mentions?{mentions}:{}),...(mentionMe?{mentionMe:true,mentionUnread}:{}),replyTo:object.replyTo||null,time:nowTime(),ts:Date.now(),mid:object.id||('gm:'+Date.now()),read:viewingGrp};
    gs.messages=gs.messages||[];gs.messages.push(gMsg);
    gs.last=`${sender}: ${txt}`;gs.time=nowTime();gs.lastTs=Date.now();
    if(!viewingGrp)gs.unread=(gs.unread||0)+1;
    triggerMobileIncomingAlert({chatId:g.id,title:g.name||'群聊消息',preview:`${sender}: ${txt}`,kind:'msg',wsId:targetWs.id,mentionMe,mentionAll:Boolean(mentions&&mentions.all)});
    persist();render();
  }else if(object.t==='attachment-pull'){ // 对方点击缩略图，按需推送完整媒体
    const fid=String(object.fileId||'');
    const message=(s.messages||[]).find(item=>item.attachment&&String(item.attachment.fileId)===fid);
    if(!message||!message.attachment){
      if(fid)MobileNet.sendTo(fp,{t:'attachment-pull-miss',fileId:fid}).catch(()=>{});
      return;
    }
    const hasInline=!!(message.img||message.fileData);
    if(!hasInline){
      const cached=await readMobileAttachment(fid,{preferBlob:true}).catch(()=>null);
      if(!cached||(!cached.dataUrl&&!cached.blob)){
        MobileNet.sendTo(fp,{t:'attachment-pull-miss',fileId:fid}).catch(()=>{});
        return;
      }
    }
    const a=message.attachment;
    const payload=a.kind==='video'?{t:'msg',kind:'video',id:message.mid,file:{name:a.name||'视频',size:a.size?Math.max(1,Math.round(a.size/1024))+' KB':'未知大小'},attachment:a,text:'',ts:Date.now()}:{t:'msg',kind:'img',id:message.mid,attachment:a,text:'',ts:Date.now()};
    queueMobileAttachment(f.id,fp,message,payload);
    flushMobileOutbox(fp,true).catch(()=>{});
  }else if(object.t==='attachment-pull-miss'){ // 对端已无此附件缓存
    const fid=String(object.fileId||'');
    clearTimeout(mobilePullTimers[fid]);delete mobilePullTimers[fid];
    clearTimeout(mobilePullRetryTimers[fid]);delete mobilePullRetryTimers[fid];
    const message=(s.messages||[]).find(item=>item.attachment&&String(item.attachment.fileId)===fid);
    if(message&&message.attachment&&(String(message.attachment.transferState)==='pulling'||String(message.attachment.transferState)==='waiting')){
      message.attachment={...message.attachment,transferState:'failed'};
      const file=state.files.find(item=>String(item.fileId)===fid);if(file)file.status='传输失败';
      persist();renderChat();renderFiles();showToast('对方设备上没有这个文件了',true);
    }
  }
}
function onMobileAttachmentError(fp,object){
  if(isMobileBlockedFp(fp))return;
  const f=mobileFriendByFp(fp),s=f&&state.sessions[f.id],m=s&&s.messages&&s.messages.find(item=>item.attachment&&item.attachment.fileId===object.fileId);
  if(m)m.attachment={...m.attachment,transferState:'failed'};
  const file=state.files.find(item=>item.fileId===object.fileId);if(file)file.status='传输失败';
  persist();render();showToast(object&&object.error||'附件传输失败',true);
}
async function onMobileFriendAdd(fp,from,meta=null){
  if(isMobileBlockedFp(fp))return; // 黑名单内好友请求静默丢弃
  if(!from||!from.code||!from.pub||!from.pub.x25519)return;
  if(window.MobileNet&&typeof MobileNet.fingerprintFromPub==='function'){
    try{
      const computedFp=await MobileNet.fingerprintFromPub(from.pub.x25519);
      if(computedFp!==fp)return;
    }catch(e){return;}
  }
  const wss=ensureMobileWorkspaces();
  // 严格路由到 meta.api / MobileNet.api 对应的云端工作区，切到 local 视图时绝不静默丢弃
  const srcApi=(meta&&meta.api)||(window.MobileNet&&MobileNet.api)||API;
  const srcKey=normServerKey(srcApi);
  const targetWs=wss['cloud:'+srcKey]||Object.values(wss||{}).find(w=>w&&w.kind==='cloud'&&normServerKey(w.serverUrl)===srcKey);
  if(!targetWs||targetWs.kind!=='cloud')return;
  const list=targetWs.id===state.activeWsId?state.friends:(targetWs.friends||(targetWs.friends=[]));
  const sessMap=targetWs.id===state.activeWsId?state.sessions:(targetWs.sessions||(targetWs.sessions={}));
  const existing=list.find(x=>x&&x.fp===fp);
  const ackSignalAfterPersist=()=>{
    if(meta&&meta.sigId&&window.MobileNet&&typeof MobileNet.ackSignal==='function'){
      MobileNet.ackSignal(meta.sigId,meta.wsId||null);
    }
  };
  const sendFriendAck=()=>{
    const ackPayload={t:'friend-ack',fp:state.me.fp,code:targetWs.code||state.me.code||null,nick:targetWs.cloudNick||state.me.name||''};
    sendMobileControlReliable(fp,ackPayload,{wsId:targetWs.id,code:from.code,pub:from.pub});
  };
  if(existing){
    // TOFU 公钥钉扎防魔改服 MITM：已有好友若收到不同的 X25519 公钥，绝不静默覆盖，标红阻断并交由用户核验指纹
    const pinnedKey=existing.pinnedPub||(existing.pub&&existing.pub.x25519)||'';
    const incomingKey=(from.pub&&from.pub.x25519)||'';
    if(pinnedKey&&incomingKey&&pinnedKey!==incomingKey){
      existing.pubAlert={oldKey:pinnedKey,newKey:incomingKey,newPub:from.pub,newCode:from.code,detectedAt:Date.now()};
      persist();
      ackSignalAfterPersist();
      render();
      triggerMobileIncomingAlert({chatId:existing.id,title:'安全警报 · 公钥变更',preview:`「${existing.cloudNick||existing.name}」的加密公钥发生变化，请核对安全指纹`,kind:'msg',wsId:targetWs.id});
      showToast(`安全警告：「${existing.cloudNick||existing.name}」公钥异常变更，已暂停自动更新`,true);
      return;
    }
    if(incomingKey&&!existing.pinnedPub)existing.pinnedPub=incomingKey;
    // 好友重连/换路由号后重新添加：无损刷新 code/昵称并保留全部历史消息，自动冲刷本地待发队列
    existing.code=from.code;
    existing.pub=from.pub;
    if(from.nick){existing.cloudNick=from.nick;if(!existing.localNick)existing.name=from.nick;}
    existing.online=true;
    existing.mode='服务器加密中继';
    existing.serverUrl=targetWs.serverUrl||srcApi;
    existing.friendState='confirmed';
    existing.removedByPeer=false;
    delete existing._pendingVc;
    delete mobileFriendAddVcCache[fp];
    const localPeer=wss.local&&wss.local.friends&&wss.local.friends.find(x=>x&&x.fp===fp);
    if(localPeer){localPeer.code=from.code;localPeer.pub=from.pub;if(incomingKey&&!localPeer.pinnedPub)localPeer.pinnedPub=incomingKey;}
    if(!sessMap[existing.id])sessMap[existing.id]={unread:0,last:'已更新对方最新路由',time:nowTime(),lastTs:Date.now(),messages:[]};
    if(window.MobileNet){
      MobileNet.registerCloudPeerPub?.(fp,{code:from.code,pub:from.pub,name:existing.cloudNick||existing.name,api:targetWs.serverUrl||srcApi});
      if(targetWs.id===state.activeWsId){
        MobileNet.registerPeer(fp,{code:from.code,pub:from.pub,name:existing.name,allowP2P:false});
      }else if(state.activeWsId==='local'&&localPeer){
        MobileNet.registerPeer(fp,{code:from.code,pub:from.pub,name:localPeer.localNick||localPeer.name,allowP2P:true});
      }
    }
    syncMobileWorkspacePeers();
    persist();
    ackSignalAfterPersist();
    sendFriendAck();
    render();
    if(targetWs.id===state.activeWsId)flushMobileOutbox(fp,false,{force:true}).catch(()=>{});
    showToast(`已更新「${existing.cloudNick||existing.name}」的最新路由地址`);
    return;
  }
  const id='remote-'+String(fp).replace(/[^A-Z0-9]/gi,'').slice(0,20);
  const f={id,name:from.nick||'新联系人',localNick:null,cloudNick:from.nick||'新联系人',serverUrl:targetWs.serverUrl||srcApi,localExchanged:false,friendState:'confirmed',removedByPeer:false,online:true,mode:'服务器加密中继',sign:'已通过验证码建立连接',fp,code:from.code,pub:from.pub,pinnedPub:(from.pub&&from.pub.x25519)||'',whale:true,real:true,space:{sign:'（对方未设置）',posts:[]}};
  list.push(f);sessMap[id]=sessMap[id]||{unread:0,last:'已添加好友，可以开始聊天',time:nowTime(),lastTs:Date.now(),messages:[]};
  // 铁律 4：云端联系人严格禁 P2P 且绝不自动发送本地身份（id-exchange）
  if(window.MobileNet){
    MobileNet.registerCloudPeerPub?.(fp,{code:from.code,pub:from.pub,name:f.name,api:targetWs.serverUrl||srcApi});
    if(targetWs.id===state.activeWsId)MobileNet.registerPeer(fp,{code:from.code,pub:from.pub,name:f.name,allowP2P:false});
  }
  syncMobileWorkspacePeers();
  persist();
  ackSignalAfterPersist();
  sendFriendAck();
  render();
  triggerMobileIncomingAlert({chatId:id,title:f.name||'新好友',preview:'已通过验证码建立端到端连接，可以开始聊天了',kind:'msg',wsId:targetWs.id});
  showToast(`收到「${f.name}」的好友请求`);
}
function onMobileSpace(fp,space,rawObj=null){
  if(!space)return;
  const wss=ensureMobileWorkspaces();
  const scope=rawObj&&(rawObj.scope==='local'||rawObj.scope==='cloud')?rawObj.scope:null;
  let f=null;
  if(scope==='local'){
    f=wss.local&&Array.isArray(wss.local.friends)?wss.local.friends.find(x=>x&&x.real&&x.fp===fp):null;
  }else if(scope==='cloud'){
    const hit=findMobileCloudFriendByFp(fp,(window.MobileNet&&MobileNet.api)||API);
    f=hit.friend;
  }else{
    f=mobileFriendByFp(fp);
  }
  if(!f)return;
  markMobileFriendActiveOnline(fp);
  const nextSpace={...(f.space||{}),...space};
  if(Object.prototype.hasOwnProperty.call(space,'avatarImg')){
    const rawAv=String(space.avatarImg||'');
    nextSpace.avatarImg=(rawAv&&rawAv.length<=300000&&/^data:image\/[a-z0-9.+-]+;base64,/i.test(rawAv))?rawAv:'';
  }
  f.space=nextSpace;
  persist();
  notifyF7('space');
  if(!window.__CFW_F7_ACTIVE__&&state.page==='space')renderSpace();
}
function onMobileSpaceReq(fp,reqObj=null){
  if(!window.MobileNet)return;
  const wss=ensureMobileWorkspaces(), cur=wss[state.activeWsId];
  const reqScope=reqObj&&(reqObj.scope==='local'||reqObj.scope==='cloud')?reqObj.scope:(cur&&cur.kind==='local'?'local':'cloud');
  if(reqScope==='local'){
    // 铁律 1+4：本地空间仅对已显式放行入本地账户的好友开放，且仅从 wss.local 读取
    const okLocal=!!(wss.local&&wss.local.friends&&wss.local.friends.some(x=>x&&x.fp===fp));
    if(!okLocal)return;
    const localSpace=wss.local.space||{};
    MobileNet.sendTo(fp,{
      t:'space',
      scope:'local',
      space:{sign:localSpace.sign||'',avatarImg:localSpace.avatarImg||'',posts:(localSpace.posts||[]).slice(0,20)}
    }).catch(()=>{});
    return;
  }
  // 云端空间请求严格只读匹配云端工作区的 space，绝不泄露本地空间内容
  const cloudWs=(cur&&cur.kind==='cloud')?cur:(findMobileCloudFriendByFp(fp,MobileNet.api||API).ws);
  if(!cloudWs||cloudWs.kind!=='cloud'||!cloudWs.code)return;
  const cloudSpace=cloudWs.space||{};
  MobileNet.sendTo(fp,{
    t:'space',
    scope:'cloud',
    space:{sign:cloudSpace.sign||'',avatarImg:cloudSpace.avatarImg||'',posts:(cloudSpace.posts||[]).slice(0,20)}
  }).catch(()=>{});
}
function broadcastMobileSpace(){
  if(!window.MobileNet)return;
  const wss=ensureMobileWorkspaces(), cur=wss[state.activeWsId];
  if(!cur)return;
  const payload={
    t:'space',
    scope:cur.kind==='local'?'local':'cloud',
    space:{
      sign:(cur.space&&cur.space.sign)||'',
      avatarImg:(cur.space&&cur.space.avatarImg)||'',
      posts:((cur.space&&cur.space.posts)||[]).slice(0,20)
    }
  };
  (state.friends||[]).filter(f=>f&&f.real&&f.fp&&!f.group).forEach(f=>{
    MobileNet.sendTo(f.fp,payload).catch(()=>{});
  });
}
function wireMobileNetHooks(){
  if(!window.MobileNet)return;
  MobileNet.hooks={
    onStatus:onMobileStatus,
    onPresence:onMobilePresence,
    onNetwork:onMobileNetwork,
    onTransportChanged:()=>{ if(window.CFWCall&&window.CFWCall.restartIce)window.CFWCall.restartIce(); },
    onMessage:onMobileMessage,
    onAttachmentMeta:onMobileAttachmentMeta,
    onAttachmentProgress:onMobileAttachmentProgress,
    onAttachment:onMobileAttachment,
    onAttachmentError:onMobileAttachmentError,
    onFriendAdd:onMobileFriendAdd,
    onSpace:onMobileSpace,
    onSpaceReq:onMobileSpaceReq,
    onCallSignal:(fp,d)=>{if(isMobileBlockedFp(fp))return false;return window.CFWCall&&window.CFWCall.onSignal(fp,d);},
    onDeviceRevoked:()=>{
      if(typeof mobileHeartbeatTimer!=='undefined'&&mobileHeartbeatTimer){clearInterval(mobileHeartbeatTimer);mobileHeartbeatTimer=null;}
      if(typeof mobilePresenceTimer!=='undefined'&&mobilePresenceTimer){clearInterval(mobilePresenceTimer);mobilePresenceTimer=null;}
      window.__mobileNetError=true;
      setMobileNetPhase('offline',state.activeWsId,'当前设备已被撤销，请重新登录',0);
      showToast('当前设备已被账号撤销，已断开云端连接，请重新登录',true);
    },
    onReconnect:()=>{
      wrapMobileSocketsForGroupFanout();
      flushAllMobileOutbox({force:true});
      refreshMobilePeerPresenceNow();
      syncAllActiveGroupLedgers().catch(()=>{});
      try{
        if(window.MobilePlugins&&typeof window.MobilePlugins.pullOfflineMailbox==='function'){
          Promise.resolve(window.MobilePlugins.pullOfflineMailbox()).catch(()=>{});
        }else if(window.MobilePlugins&&typeof window.MobilePlugins.pull==='function'){
          Promise.resolve(window.MobilePlugins.pull('offline-mailbox')).catch(()=>{});
        }
      }catch(e){}
      syncUnifiedPushEndpointToServer(false).catch(()=>{});
    },
    onServerState:()=>{
      wrapMobileSocketsForGroupFanout();
      const open=!!(MobileNet.signalWs&&MobileNet.signalWs.readyState===1&&MobileNet.relayWs&&MobileNet.relayWs.readyState===1);
      if(open){
        window.__mobileNetError=false;
        clearMobileInitRetry();
        if(mobileConnectTimeoutTimer){clearTimeout(mobileConnectTimeoutTimer);mobileConnectTimeoutTimer=null;}
        window.__mobileNetState={phase:'connected',wsId:state.activeWsId,message:'',graceUntil:0,since:Date.now()};
      }
      updateHeader();
      syncMobileKeepAliveStatus();
    }
  };
  if(window.CFWCall){
    window.CFWCall.configure({
      sendSignal:(fp,d)=>MobileNet.sendCallSignal(fp,d),
      canCall:(fp)=>MobileNet.canP2PCall(fp),
      getIceConfig:()=>MobileNet.getRtcConfig?MobileNet.getRtcConfig():null,
      getMeFp:()=>(state.me&&state.me.fp)||(window.MobileNet&&MobileNet.me&&MobileNet.me.fp)||'',
      peerName:(fp)=>{ const f=mobileFriendByFp(fp); return (f&&(f.localNick||f.name))||fp; },
      onToast:(msg)=>showToast(msg),
      isMobile:true,
      onCallLog:(fp,info)=>{
        const f=mobileFriendByFp(fp); if(!f)return;
        const s=state.sessions[f.id]||(state.sessions[f.id]={unread:0,messages:[]});
        const label=(info.mode==='video'?'📹 视频通话':'📞 语音通话')+(info.durationSec?` · ${Math.floor(info.durationSec/60)}:${String(info.durationSec%60).padStart(2,'0')}`:` · ${info.outcome==='rejected'?'已拒接':'已结束'}`);
        s.messages.push({who:'me',text:label,time:nowTime(),mid:'call:'+Date.now(),read:true,receipt:'read'});
        s.last=label; s.time=nowTime(); persist(); if(state.page==='chat'&&state.chatId===f.id)renderChat();
      }
    });
  }
}
let mobileNetEpoch=0;
async function startMobileNetwork({registerIfMissing=false}={}){
  if(!state.authenticated||!window.MobileNet)return;
  const epoch=++mobileNetEpoch;
  const startApi=API;
  const startWsId=state.activeWsId;
  if(startWsId!=='local'){
    const bl=findMobileBlacklistedEntry(startApi);
    if(bl){
      // 高危封锁三禁之三：禁止向高危服务器建连或传递信息
      if(MobileNet.stopServerOnly)MobileNet.stopServerOnly();
      setMobileNetPhase('offline',startWsId,`已封锁高危服务器：${bl.reason||'30天黑名单'}`,0);
      showToast(`已阻断连接 · ${formatBlacklistBlockMsg(bl)}`,true);
      return;
    }
  }
  wireMobileNetHooks();
  try{consumePendingMobileMarkRead();consumePendingMobileQuickReply();consumePendingMobileShare();}catch(_){}
  if(!state.me.code&&!registerIfMissing){
    try{
      const id=await MobileNet.ensureIdentity();
      if(epoch!==mobileNetEpoch)return;
      state.me={...state.me,fp:id.fp,pub:id.pub,deviceId:id.deviceId};
      if(state.activeWsId==='local'){
        const signaled=await ensureMobileLocalOriginSignaling();
        if(!signaled)syncMobileWorkspacePeers();
      }else{
        syncMobileWorkspacePeers();
      }
      persist();
    }catch(e){}
    return;
  }
  try{
    window.__mobileNetError=false;
    setMobileNetPhase('connecting',startWsId,`正在连接 ${friendlyServerLabel(startApi)}…`,1200);
    if(mobileConnectTimeoutTimer)clearTimeout(mobileConnectTimeoutTimer);
    mobileConnectTimeoutTimer=setTimeout(()=>{
      mobileConnectTimeoutTimer=null;
      if(epoch!==mobileNetEpoch||state.activeWsId!==startWsId)return;
      const wsOpen=!!(MobileNet.signalWs&&MobileNet.signalWs.readyState===1&&MobileNet.relayWs&&MobileNet.relayWs.readyState===1);
      if(!wsOpen)setMobileNetPhase('timeout',startWsId,'服务器加载超时 · 点此重试',0);
    },8500);
    const id=await MobileNet.ensureIdentity();
    if(epoch!==mobileNetEpoch||state.activeWsId!==startWsId)return;
    state.me={...state.me,fp:id.fp,pub:id.pub,deviceId:id.deviceId};
    // P0-B：携带已有 code 调用 /registry/identity 前必须先完成 X25519 鉴权；若服务端明确返回 404（例如服务器重置/清退）则自动无 code 重建并重自举，避免永久卡在“连接中…”
    MobileNet.setApi(startApi);
    let sendCode=state.me.code||undefined;
    let reissuedFromReset=false;
    if(sendCode){
      MobileNet.setMe({code:sendCode,fp:id.fp,pub:id.pub,nick:state.me.name||'',deviceId:id.deviceId,platform:'android',deviceLabel:'我的手机'});
      const tok=await MobileNet.authenticate(true).catch(()=>null);
      if(epoch!==mobileNetEpoch||state.activeWsId!==startWsId)return;
      if(!tok&&MobileNet.lastAuthStatus===404){
        sendCode=undefined;
        reissuedFromReset=true;
      }
    }
    const identityResponse=await mobFetch(`${startApi}/registry/identity`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code:sendCode,fp:state.me.fp,pub:state.me.pub,deviceId:id.deviceId,platform:'android',deviceLabel:'我的手机'})});
    const identity=await identityResponse.json();
    if(epoch!==mobileNetEpoch||state.activeWsId!==startWsId)return;
    if(!identityResponse.ok||!identity.ok)throw new Error(identity.error||`HTTP ${identityResponse.status}`);
    if(identity.previousCode)await applyMobileRouteChange(identity,{reconnect:false});
    else if(identity.code&&identity.code!==state.me.code){state.me.code=identity.code;state.me.bootstrapped=false;}
    if(identity.credentialCode)state.me.credentialCode=identity.credentialCode;
    MobileNet.setApi(startApi);
    MobileNet.setMe({code:state.me.code,fp:state.me.fp,pub:state.me.pub,nick:state.me.name||'',deviceId:id.deviceId,platform:'android',deviceLabel:'我的手机'});
    if(!MobileNet.sessionToken||reissuedFromReset){
      await MobileNet.authenticate(true).catch(()=>null);
      if(epoch!==mobileNetEpoch||state.activeWsId!==startWsId)return;
    }
    if(reissuedFromReset&&state.me.name&&state.me.code){
      const bootRes=await mobFetch(`${startApi}/registry/bootstrap`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code:state.me.code,nick:state.me.name,vc:state.me.vc||''})}).catch(()=>null);
      const bootData=bootRes?await bootRes.json().catch(()=>null):null;
      if(epoch!==mobileNetEpoch||state.activeWsId!==startWsId)return;
      if(bootRes&&bootRes.ok&&bootData&&bootData.ok)state.me.bootstrapped=true;
    }
    syncCurrentServerRecord();
    const wss=ensureMobileWorkspaces();
    const curWs=wss[startWsId]&&wss[startWsId].kind==='cloud'?wss[startWsId]:null;
    const cid=curWs?curWs.id:('cloud:'+normServerKey(startApi));
    if(!wss[cid]){
      wss[cid]={id:cid,kind:'cloud',serverUrl:startApi,endpoints:[startApi],endpointStates:{},cloudNick:state.me.name||'',code:state.me.code,credentialCode:state.me.credentialCode||null,vc:state.me.vc||null,bootstrapped:!!state.me.bootstrapped,space:{sign:'',posts:[]},friends:[],sessions:{}};
    }else{
      wss[cid].serverUrl=startApi;
      wss[cid].code=state.me.code;
      if(state.me.credentialCode)wss[cid].credentialCode=state.me.credentialCode;
      if(state.me.name)wss[cid].cloudNick=state.me.name;
      wss[cid].bootstrapped=!!state.me.bootstrapped;
    }
    if(window.CFWServerIdentity){
      CFWServerIdentity.recordEndpointHealth(wss[cid],startApi,{ok:true});
      syncMobileWorkspaceServerMeta(wss[cid]);
      // 被动 Ed25519 真身验签：老工作区首连自动补钉扎 serverPubKey，已钉扎工作区核防域名劫持
      probeMobileServerIdentity(startApi,wss[cid].serverPubKey||'').then(idRes=>{
        if(!idRes)return;
        if(idRes.verified&&idRes.serverPubKey){
          if(!wss[cid].serverPubKey){
            wss[cid].serverPubKey=idRes.serverPubKey;
            wss[cid].serverFp=idRes.serverFp||'';
            syncMobileWorkspaceServerMeta(wss[cid]);
            persist();render();
          }
        }else if(idRes.mismatch&&wss[cid].serverPubKey){
          CFWServerIdentity.recordEndpointHealth(wss[cid],startApi,{mismatch:true,error:idRes.reason||'server_identity_mismatch'});
          syncMobileWorkspaceServerMeta(wss[cid]);
          persist();render();
          showToast('安全警告：当前入口的服务器节点指纹与原服务器不匹配，可能遭遇域名易主或劫持，请切换/移除该入口',true);
        }
      }).catch(()=>{});
    }
    state.activeWsId=cid;
    state.friends=wss[cid].friends;
    state.sessions=wss[cid].sessions;
    persist();render();syncMobileKeepAliveStatus();
    MobileNet.init({code:state.me.code,fp:state.me.fp,pub:state.me.pub,nick:state.me.name||'',deviceId:id.deviceId,platform:'android',deviceLabel:'我的手机'});
    wrapMobileSocketsForGroupFanout();
    clearMobileInitRetry();
    probeMobileServerHealth(startApi);
    refreshMobileModManifest(startApi).then(()=>{syncAllActiveGroupLedgers().catch(()=>{});}).catch(()=>{});
    if(mobileOutboxDelayTimer)clearTimeout(mobileOutboxDelayTimer);
    mobileOutboxDelayTimer=setTimeout(()=>{
      mobileOutboxDelayTimer=null;
      if(epoch!==mobileNetEpoch||state.activeWsId!==cid)return;
      flushAllMobileOutbox({force:true});
    },500);
    restartMobileHeartbeat();
    syncMobileWorkspacePeers();
    restartMobilePresencePoll();
    (async()=>{for(let attempt=1;attempt<=3;attempt++){if(epoch!==mobileNetEpoch||state.activeWsId!==cid)return;try{await syncOwnDeviceSessions();return}catch(error){if(epoch!==mobileNetEpoch||state.activeWsId!==cid||isSupersededError(error))return;if(attempt<3)await new Promise(r=>setTimeout(r,1500*attempt));}}})();
  }catch(error){
    if(mobileConnectTimeoutTimer){clearTimeout(mobileConnectTimeoutTimer);mobileConnectTimeoutTimer=null;}
    // 切换服务器导致的中断完全静默，绝不激发假报错或弹窗
    if(epoch!==mobileNetEpoch||state.activeWsId!==startWsId||isSupersededError(error))return;
    window.__mobileNetError=true;
    const isTo=isTimeoutError(error);
    const wssErr=ensureMobileWorkspaces();
    const failedWs=wssErr[startWsId];
    if(failedWs&&failedWs.kind==='cloud'&&window.CFWServerIdentity){
      CFWServerIdentity.recordEndpointHealth(failedWs,startApi,{ok:false,error:String(error&&error.message||error||'unreachable')});
      syncMobileWorkspaceServerMeta(failedWs);
      persist();
      // 死入口自动容灾：优先探活本服其他备用入口，再按已钉扎 serverPubKey 去官方评分板找存活新入口
      const switched=await tryMobileEndpointFailover(failedWs,startApi,epoch).catch(()=>false);
      if(switched)return;
    }
    const epHost=friendlyServerLabel(startApi);
    setMobileNetPhase(isTo?'timeout':'offline',startWsId,isTo?`入口 ${epHost} 超时 · 点此重试或更换入口`:`暂时无法连通 ${epHost} · 点此重试或更换入口`,0);
    // 切网（Wi-Fi -> 4G/5G）期间偶发握手失败后自动指数退避重试，状态仅在页内横幅呈现，不弹红窗
    const delay=Math.min(20000,3000*(2**Math.min(mobileInitRetryCount,3)));
    mobileInitRetryCount++;
    if(mobileInitRetryTimer)clearTimeout(mobileInitRetryTimer);
    mobileInitRetryTimer=setTimeout(()=>{
      mobileInitRetryTimer=null;
      if(epoch!==mobileNetEpoch||state.activeWsId!==startWsId||!state.authenticated)return;
      if(window.MobileNet&&MobileNet.network&&MobileNet.network.online===false)return;
      startMobileNetwork({registerIfMissing:false});
    },delay);
  }
}

async function probeMobileServerIdentity(url,expectedPubKey=''){
  if(!window.CFWServerIdentity||typeof CFWServerIdentity.probeServerIdentity!=='function')return null;
  return await CFWServerIdentity.probeServerIdentity(url,{
    expectedPubKey:String(expectedPubKey||'').trim(),
    timeoutMs:6500,
    fetchFn:(u,o)=>fetchWithTimeout(u,{...(o||{}),scopeSignal:false},6500)
  });
}

function findMobileCloudWorkspace(wsIdOrUrl){
  const wss=ensureMobileWorkspaces();
  const key=String(wsIdOrUrl||'').trim();
  if(!key)return null;
  if(wss[key]&&wss[key].kind==='cloud')return wss[key];
  const nk=normServerKey(key);
  if(wss['cloud:'+nk]&&wss['cloud:'+nk].kind==='cloud')return wss['cloud:'+nk];
  return Object.values(wss).find(w=>{
    if(!w||w.kind!=='cloud')return false;
    if(w.serverPubKey&&w.serverPubKey===key)return true;
    if(w.serverUrl&&normServerKey(w.serverUrl)===nk)return true;
    return Array.isArray(w.endpoints)&&w.endpoints.some(ep=>ep&&normServerKey(ep)===nk);
  })||null;
}

function syncMobileWorkspaceServerMeta(ws){
  if(!ws||ws.kind!=='cloud')return;
  if(!Array.isArray(state.servers))state.servers=[];
  const norm=window.CFWServerIdentity?CFWServerIdentity.normalizeWorkspaceEndpoints({url:ws.serverUrl,endpoints:ws.endpoints,endpointStates:ws.endpointStates}):{endpoints:ws.serverUrl?[ws.serverUrl]:[],endpointStates:{}};
  ws.endpoints=norm.endpoints;
  ws.endpointStates=norm.endpointStates;
  const matchUrls=new Set([ws.serverUrl,...ws.endpoints].filter(Boolean).map(u=>normServerKey(u)));
  let rec=state.servers.find(s=>s&&((ws.serverPubKey&&s.serverPubKey===ws.serverPubKey)||matchUrls.has(normServerKey(s.url))));
  if(!rec){rec={url:ws.serverUrl};state.servers.push(rec);}
  rec.url=ws.serverUrl;
  rec.wsId=ws.id;
  rec.serverPubKey=ws.serverPubKey||rec.serverPubKey||'';
  rec.serverFp=ws.serverFp||rec.serverFp||'';
  rec.endpoints=ws.endpoints.slice();
  rec.endpointStates={...(ws.endpointStates||{})};
  if(ws.code)rec.code=ws.code;
  if(ws.credentialCode)rec.credentialCode=ws.credentialCode;
  if(ws.cloudNick)rec.cloudNick=ws.cloudNick;
  if(ws.accessMode)rec.accessMode=ws.accessMode;
  if(typeof ws.encryptedGate==='boolean')rec.encryptedGate=ws.encryptedGate;
  // 清理因换域名残留在 state.servers 里的同服旧条目，保证一服一码不重复
  state.servers=state.servers.filter(s=>{
    if(s===rec)return true;
    if(!s)return false;
    if(rec.serverPubKey&&s.serverPubKey&&s.serverPubKey===rec.serverPubKey)return false;
    if(s.wsId&&s.wsId===ws.id)return false;
    return true;
  });
}

let mobileFailoverLockAt=0;
async function tryMobileEndpointFailover(ws,failedUrl,epoch){
  if(!ws||ws.kind!=='cloud'||!window.CFWServerIdentity)return false;
  const now=Date.now();
  if(now-mobileFailoverLockAt<5000)return false;
  mobileFailoverLockAt=now;
  // 1) 优先探测本工作区已保存的其他备用入口
  const tried=new Set([normServerKey(failedUrl)]);
  for(let round=0;round<3;round++){
    const alt=CFWServerIdentity.pickNextFallbackEndpoint({url:ws.serverUrl,endpoints:ws.endpoints,endpointStates:ws.endpointStates},failedUrl);
    if(!alt||tried.has(normServerKey(alt)))break;
    tried.add(normServerKey(alt));
    const idRes=await probeMobileServerIdentity(alt,ws.serverPubKey||'').catch(()=>null);
    if(epoch!==mobileNetEpoch||state.activeWsId!==ws.id)return false;
    if(idRes&&idRes.mismatch){
      CFWServerIdentity.recordEndpointHealth(ws,alt,{mismatch:true,error:idRes.reason||'server_identity_mismatch'});
      syncMobileWorkspaceServerMeta(ws);persist();
      continue;
    }
    if(idRes&&idRes.verified){
      CFWServerIdentity.mergeEndpointIntoWorkspace(ws,alt,{verifiedPubKey:idRes.serverPubKey,verifiedFp:idRes.serverFp,makeActive:true});
      ws.serverUrl=alt;
      API=alt;localStorage.setItem(API_KEY,API);
      syncMobileWorkspaceServerMeta(ws);persist();render();
      showToast(`原入口不可达，已自动切至同服存活入口「${friendlyServerLabel(alt)}」（身份已验真）`);
      startMobileNetwork({registerIfMissing:false});
      return true;
    }
    CFWServerIdentity.recordEndpointHealth(ws,alt,{ok:false,error:(idRes&&idRes.reason)||'unreachable'});
    syncMobileWorkspaceServerMeta(ws);persist();
  }
  // 2) 若本工作区已钉扎 serverPubKey 且本地备用入口均失败，去官方评分板按同一 serverPubKey 找新存活入口
  if(ws.serverPubKey){
    const sbUrl=String((window.CFWVersion&&window.CFWVersion.officialScoreboardUrl)||'').trim().replace(/\/+$/,'');
    if(sbUrl&&/^https?:\/\//i.test(sbUrl)){
      try{
        const r=await fetchWithTimeout(`${sbUrl}/scoreboard`,{scopeSignal:false},5000);
        const d=await r.json().catch(()=>null);
        const match=d&&d.ok&&Array.isArray(d.servers)?d.servers.find(s=>s&&s.serverPubKey===ws.serverPubKey):null;
        if(match){
          const candidates=(Array.isArray(match.endpoints)?match.endpoints.filter(e=>e&&e.status!=='dead'&&e.status!=='compromised').map(e=>e.url):[match.url]).filter(u=>u&&!tried.has(normServerKey(u)));
          for(const cand of candidates){
            const idRes=await probeMobileServerIdentity(cand,ws.serverPubKey).catch(()=>null);
            if(epoch!==mobileNetEpoch||state.activeWsId!==ws.id)return false;
            if(idRes&&idRes.verified){
              CFWServerIdentity.mergeEndpointIntoWorkspace(ws,cand,{verifiedPubKey:idRes.serverPubKey,verifiedFp:idRes.serverFp,makeActive:true});
              ws.serverUrl=cand;
              API=cand;localStorage.setItem(API_KEY,API);
              syncMobileWorkspaceServerMeta(ws);persist();render();
              showToast(`已从官方评分板找回同服新入口「${friendlyServerLabel(cand)}」（Ed25519 已验真）`);
              startMobileNetwork({registerIfMissing:false});
              return true;
            }
          }
        }
      }catch(e){}
    }
  }
  return false;
}

async function addOrSwitchMobileWorkspaceEndpoint(wsIdOrUrl,rawNewUrl,{makeActive=true}={}){
  const ws=findMobileCloudWorkspace(wsIdOrUrl);
  if(!ws)return {ok:false,error:'未找到对应云端工作区'};
  const cleanUrl=window.CFWServerIdentity?CFWServerIdentity.normalizeEndpointUrl(rawNewUrl):String(rawNewUrl||'').trim().replace(/\/+$/,'');
  if(!cleanUrl)return {ok:false,error:'请输入有效的 https:// 服务器地址'};
  const idRes=await probeMobileServerIdentity(cleanUrl,ws.serverPubKey||'').catch(()=>null);
  if(!idRes||!idRes.verified){
    if(idRes&&idRes.mismatch){
      CFWServerIdentity.recordEndpointHealth(ws,cleanUrl,{mismatch:true,error:idRes.reason||'server_identity_mismatch'});
      syncMobileWorkspaceServerMeta(ws);persist();render();
      return {ok:false,mismatch:true,error:'拒绝接入：该地址的服务器节点指纹（Ed25519）与原服务器不匹配，可能遭遇域名易主或钓鱼替换'};
    }
    return {ok:false,error:`无法连接或验证新入口（${(idRes&&idRes.reason)||'网络超时'}）`};
  }
  // 历史未钉扎公钥的旧工作区（如迁移前的 workers.dev 工作区）：必须用本机设备私钥跑一次 /registry/auth/challenge，
  // 确认目标服确实认识原账号（code），绝不允许误绑到陌生服务器造成串号！
  if(!ws.serverPubKey&&ws.code){
    const prevApi=MobileNet.api,prevMe=MobileNet.me?{...MobileNet.me}:null,prevTok=MobileNet.sessionToken,prevExp=MobileNet.sessionExpiresAt;
    try{
      const devId=await MobileNet.ensureIdentity();
      MobileNet.setApi(cleanUrl);
      MobileNet.setMe({code:ws.code,fp:devId.fp,pub:devId.pub,nick:ws.cloudNick||'',deviceId:devId.deviceId});
      const tok=await MobileNet.authenticate(true);
      if(!tok)throw new Error('目标服务器不认识当前账号，请确认未填错服务器');
    }catch(e){
      if(prevApi)MobileNet.setApi(prevApi);
      if(prevMe)MobileNet.me=prevMe;
      MobileNet.sessionToken=prevTok;MobileNet.sessionExpiresAt=prevExp;
      return {ok:false,error:`账号归属核验失败：${formatNetworkError(e,cleanUrl)}（目标服不认识原账号 ${displayRouteId(ws.code)}）`};
    }
  }
  const mergeRes=CFWServerIdentity.mergeEndpointIntoWorkspace(ws,cleanUrl,{
    verifiedPubKey:idRes.serverPubKey,
    verifiedFp:idRes.serverFp,
    makeActive
  });
  if(!mergeRes.ok)return {ok:false,error:mergeRes.reason||'merge_failed'};
  if(makeActive)ws.serverUrl=cleanUrl;
  ws.serverPubKey=idRes.serverPubKey;
  ws.serverFp=idRes.serverFp;
  if(idRes.accessMode){ws.accessMode=idRes.accessMode;ws.encryptedGate=!!idRes.encryptedGate;}
  syncMobileWorkspaceServerMeta(ws);
  if(makeActive&&state.activeWsId===ws.id){
    API=cleanUrl;localStorage.setItem(API_KEY,API);
    if(window.MobileNet&&MobileNet.stopServerOnly)MobileNet.stopServerOnly();
    MobileNet.setApi(cleanUrl);
    persist();render();
    startMobileNetwork({registerIfMissing:false});
  }else{
    persist();render();
  }
  showToast(`已核验同服身份（${idRes.serverFp}）并切换至入口「${friendlyServerLabel(cleanUrl)}」`);
  return {ok:true,wsId:ws.id,activeUrl:ws.serverUrl,serverFp:ws.serverFp,endpoints:ws.endpoints};
}

async function switchMobileWorkspaceEndpoint(wsIdOrUrl,targetUrl){
  return await addOrSwitchMobileWorkspaceEndpoint(wsIdOrUrl,targetUrl,{makeActive:true});
}

function removeMobileWorkspaceEndpoint(wsIdOrUrl,targetUrl){
  const ws=findMobileCloudWorkspace(wsIdOrUrl);
  if(!ws||!window.CFWServerIdentity)return {ok:false,error:'未找到工作区'};
  const res=CFWServerIdentity.removeEndpointFromWorkspace({url:ws.serverUrl,endpoints:ws.endpoints,endpointStates:ws.endpointStates},targetUrl);
  if(!res.ok)return {ok:false,error:res.reason==='cannot_remove_last_endpoint'?'至少需保留 1 个入口（如需彻底移除请使用「移除此服务器」）':'移除入口失败'};
  ws.endpoints=res.endpoints;
  ws.serverUrl=res.activeUrl;
  const norm=CFWServerIdentity.normalizeWorkspaceEndpoints({url:ws.serverUrl,endpoints:ws.endpoints,endpointStates:ws.endpointStates});
  ws.endpointStates=norm.endpointStates;
  syncMobileWorkspaceServerMeta(ws);
  if(state.activeWsId===ws.id&&normServerKey(API)!==normServerKey(ws.serverUrl)){
    API=ws.serverUrl;localStorage.setItem(API_KEY,API);
    if(window.MobileNet&&MobileNet.stopServerOnly)MobileNet.stopServerOnly();
    MobileNet.setApi(API);
    persist();render();
    startMobileNetwork({registerIfMissing:false});
  }else{
    persist();render();
  }
  showToast(`已移除失效入口「${friendlyServerLabel(targetUrl)}」`);
  return {ok:true,activeUrl:ws.serverUrl,endpoints:ws.endpoints};
}

function pruneMobileWorkspaceDeadEndpoints(wsIdOrUrl){
  const ws=findMobileCloudWorkspace(wsIdOrUrl);
  if(!ws||!window.CFWServerIdentity)return {ok:false,removed:0};
  const copy={url:ws.serverUrl,endpoints:ws.endpoints,endpointStates:ws.endpointStates};
  const res=CFWServerIdentity.pruneDeadEndpointsFromWorkspace(copy);
  ws.endpoints=copy.endpoints;
  ws.endpointStates=copy.endpointStates;
  ws.serverUrl=copy.url;
  syncMobileWorkspaceServerMeta(ws);
  persist();render();
  showToast(res.removed>0?`已清理 ${res.removed} 个死入口`:'暂无可清理的失效入口');
  return res;
}
let welcomeMode='register';
function renderWelcome(){
  if(window.__CFW_F7_ACTIVE__){notifyF7('welcome');return;}
  document.querySelectorAll('.view').forEach(el=>el.classList.toggle('active',el.dataset.view==='chat'));
  const root=document.getElementById('view-chat');if(!root)return;
  // 铁律 2：首启永远只建本地账户，不混杂任何云端服务器注册
  root.innerHTML=`<div class="welcome-page"><div class="welcome-card"><img src="${mascot}" alt="泡泡鲸" class="welcome-mascot"><h1>创建本地账户</h1><form class="modal-form" id="setupForm"><label for="setupNick">本地自称（绝不上传云端）</label><input id="setupNick" minlength="2" maxlength="16" placeholder="2–16 个字符" required autocomplete="nickname"><label for="setupPassword">本地密码（至少 8 位，不上传）</label><input id="setupPassword" type="password" minlength="8" placeholder="至少 8 位" required autocomplete="new-password"><label for="setupPasswordConfirm">确认密码</label><input id="setupPasswordConfirm" type="password" minlength="8" placeholder="再次输入" required autocomplete="new-password"><button class="modal-primary" type="submit" data-action="setup-local-only">创建本地账户并进入</button></form><button class="modal-secondary" type="button" data-action="open-local-backup">离线导入本地迁移包</button></div></div>`;
}
function isStandaloneMediaMessage(m){
  if(!m||m.recall||m.replyTo||m.file)return false;
  const hasImg=!!(m.img||(m.attachment&&m.attachment.kind==='img'));
  const hasVid=!!(m.attachment&&m.attachment.kind==='video');
  if(!hasImg&&!hasVid)return false;
  const txt=String(m.text||'').trim();
  return !txt||txt==='[图片]'||txt==='[表情包]'||txt.startsWith('[视频]');
}
function isStandaloneStickerMessage(m){
  if(!m||m.recall||m.replyTo||m.file)return false;
  return !!(m.stickerId||(m.sticker&&m.img));
}
function formatDateDivider(ts){
  const n=Number(ts);if(!Number.isFinite(n)||n<=0)return '';
  const d=new Date(n),now=new Date();
  const dayKey=dt=>`${dt.getFullYear()}-${dt.getMonth()}-${dt.getDate()}`;
  if(dayKey(d)===dayKey(now))return '今天';
  const y=new Date(now.getFullYear(),now.getMonth(),now.getDate()-1);
  if(dayKey(d)===dayKey(y))return '昨天';
  return `${d.getMonth()+1}月${d.getDate()}日`;
}
function renderMessageBubbleHtml(f,m,idx){
  const stickerOnly=isStandaloneStickerMessage(m);
  const mediaOnly=!stickerOnly&&isStandaloneMediaMessage(m)&&!!(m.img||m.fileData||mobileAttachmentThumbnailData(m.attachment));
  const sheetAttr=m.recall?'':` data-msg-sheet="${idx}"`;
  const cls=stickerOnly?' sticker-only':(mediaOnly?' media-only':'');
  return `<div class="message ${m.who==='me'?'me':''}">${m.who!=='me'?avatar(f,'small'):''}<div class="message-content"><div class="message-bubble${cls}"${sheetAttr}>${renderMessageContent(m)}</div><div class="message-meta"><span>${esc(m.time||'')}</span>${m.who==='me'?mobileReceipt(m):''}${m.recall?'':`<button class="msg-more-btn" type="button" data-action="mob-msg-sheet" data-idx="${idx}" aria-label="消息操作">···</button>`}</div></div></div>`;
}
function renderMessageTimelineHtml(f,messages){
  const q=state.chatSearchOpen?String(state.chatSearchQuery||'').trim().toLowerCase():'';
  let lastDay='',matched=0;
  const out=[];
  const list=Array.isArray(messages)?messages:[];
  const entries=(window.CFWChatMediaPerf&&typeof CFWChatMediaPerf.sliceWindowEntries==='function')
    ?CFWChatMediaPerf.sliceWindowEntries(list,null,{query:q}).entries
    :(q?list.map((m,i)=>({m,i})).filter(e=>String(e.m?.text||'').toLowerCase().includes(q)):list.slice(Math.max(0,list.length-50)).map((m,k)=>({m,i:Math.max(0,list.length-50)+k})));
  entries.forEach(({m,i})=>{
    matched++;
    const day=m.ts?formatDateDivider(m.ts):'';
    if(day&&day!==lastDay){lastDay=day;out.push(`<div class="date-divider">${esc(day)}</div>`);}
    out.push(renderMessageBubbleHtml(f,m,i));
  });
  return {html:out.join(''),matched};
}
function renderMobileStickerDrawer(){
  if(!state.stickerOpen||!window.CFWStickers)return '';
  const tabs=[['whale','🐳 泡泡鲸'],['emoji','😀 常用表情'],['custom','★ 我的收藏']].map(([k,t])=>`<button type="button" class="sticker-tab${state.stickerTab===k?' active':''}" data-action="sticker-tab" data-tab="${k}">${t}</button>`).join('');
  let body='';
  if(state.stickerTab==='emoji'){
    body=`<div class="sticker-emoji-grid">${CFWStickers.EMOJIS.map(em=>`<button type="button" class="sticker-emoji-btn" data-action="insert-emoji" data-emoji="${esc(em)}">${em}</button>`).join('')}</div>`;
  }else if(state.stickerTab==='whale'){
    body=`<div class="sticker-pack-grid">${CFWStickers.WHALE_STICKERS.map(st=>`<button type="button" class="sticker-item-btn" data-action="send-whale-sticker" data-sticker-id="${esc(st.id)}"><img src="${st.src}" alt="${esc(st.label)}"><small>${esc(st.label)}</small></button>`).join('')}</div>`;
  }else{
    const list=CFWStickers.listCustom();
    body=`<div class="sticker-pack-grid"><button type="button" class="sticker-item-btn sticker-add-tile" data-action="add-custom-sticker">＋ 添加表情</button>${list.map(st=>`<div class="sticker-item-btn" role="button" tabindex="0" data-action="send-custom-sticker" data-custom-id="${esc(st.id)}"><button type="button" class="sticker-item-del" data-action="del-custom-sticker" data-custom-id="${esc(st.id)}" aria-label="删除">×</button><img src="${st.src}" alt="${esc(st.label)}"><small>${esc(st.label)}</small></div>`).join('')}</div>`;
  }
  return `<div class="sticker-drawer">${`<div class="sticker-tabs">${tabs}</div>`}${body}</div>`;
}
async function cacheMobileAttachmentLocally(dataUrl,meta){
  try{return await saveMobileAttachment(dataUrl,meta);}
  catch(e){return null;}
}
function sendMobileSticker(stickerId){
  const st=window.CFWStickers&&CFWStickers.getById(stickerId);
  if(!st||!state.chatId)return;
  const f=friend(state.chatId),s=state.sessions[state.chatId]||(state.sessions[state.chatId]={messages:[]});
  const mid='m:'+Date.now().toString(36)+Math.floor(Math.random()*1e4),label='[表情包] '+st.label,now=Date.now();
  const message={who:'me',text:label,stickerId:st.id,time:nowTime(),ts:now,mid,receipt:f?.real?'sending':'read'};
  s.messages=s.messages||[];s.messages.push(message);s.last=label;s.time=nowTime();s.lastTs=now;
  state.stickerOpen=false;persist();renderChat();
  if(f?.real&&window.MobileNet){
    queueMobileMessage(state.chatId,f.fp,message,{t:'msg',kind:'sticker',id:mid,stickerId:st.id,text:label,ts:now});
    flushMobileOutbox(f.fp,true,{force:true}).catch(()=>{});
  }
}
async function sendMobileCustomSticker(customId){
  const item=(window.CFWStickers&&CFWStickers.listCustom()||[]).find(x=>x.id===customId);
  if(!item||!state.chatId)return;
  const targetChatId=state.chatId;
  const f=friend(targetChatId),s=state.sessions[targetChatId]||(state.sessions[targetChatId]={messages:[]});
  const mid='m:'+Date.now().toString(36)+Math.floor(Math.random()*1e4),now=Date.now();
  const rawSrc=String(item.src||'');
  const comma=rawSrc.indexOf(',');
  const approxSize=comma>=0?Math.max(0,Math.round((rawSrc.length-comma-1)*3/4)):0;
  const cached=await cacheMobileAttachmentLocally(rawSrc,{fileId:mobileAttachmentId(),kind:'img',name:(item.label||'表情包')+'.png',mime:mobileDataUrlMime(rawSrc)||'image/png',size:approxSize});
  const message={who:'me',text:'[表情包]',img:rawSrc,sticker:true,attachment:cached,time:nowTime(),ts:now,mid,receipt:f?.real?'sending':'read'};
  s.messages=s.messages||[];s.messages.push(message);s.last='[表情包]';s.time=nowTime();s.lastTs=now;
  state.stickerOpen=false;persist();renderChat();
  if(f?.real&&window.MobileNet){
    queueMobileMessage(targetChatId,f.fp,message,{t:'msg',kind:'img',sticker:true,id:mid,img:rawSrc,text:'[表情包]',ts:now});
    flushMobileOutbox(f.fp,true,{force:true}).catch(()=>{});
  }
}
function openMobileMsgSheet(idx){
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){window.__cfwF7Modal('msg-sheet',{idx:Number(idx)});return;}
  const s=state.sessions[state.chatId], m=s&&s.messages&&s.messages[Number(idx)];
  if(!m||m.recall)return;
  const preview=String(m.text||(m.img?'[图片]':m.audio?'[语音]':m.file?'[文件]':'消息')).slice(0,90);
  const canCopy=!!(m.text&&m.text!=='[图片]'&&m.text!=='[语音]'&&!String(m.text).startsWith('[文件]'));
  const canEdit=m.who==='me'&&canCopy&&!m.img&&!m.audio&&!m.file;
  const emojiBar=[...SAFE_REACTIONS].map(em=>`<button class="msg-emoji-btn" type="button" data-action="mob-react-em" data-idx="${idx}" data-emoji="${esc(em)}">${esc(em)}</button>`).join('');
  openModal(`<div class="modal-top"><h2>消息操作</h2><button class="modal-close" type="button" data-action="close-modal">×</button></div><div class="msg-sheet-preview">${esc(preview)}</div><div class="msg-sheet-emojis">${emojiBar}</div><div class="msg-sheet-actions"><button class="msg-sheet-btn" type="button" data-action="mob-reply" data-idx="${idx}">↩ 引用回复</button>${canCopy?`<button class="msg-sheet-btn" type="button" data-action="mob-copy" data-idx="${idx}">📋 复制文字</button>`:''}${canEdit?`<button class="msg-sheet-btn" type="button" data-action="mob-edit" data-idx="${idx}">✎ 编辑消息</button>`:''}${m.who==='me'?`<button class="msg-sheet-btn danger" type="button" data-action="mob-recall" data-idx="${idx}">↺ 撤回消息</button>`:''}</div>`);
}
function toggleMobilePin(chatId){
  const f=friend(chatId);if(!f)return;
  const s=state.sessions[chatId]||(state.sessions[chatId]={unread:0,last:'',time:nowTime(),lastTs:Date.now(),messages:[]});
  s.pinned=!s.pinned;
  persist();render();
  showToast(s.pinned?`已置顶「${f.localNick||f.name}」`:'已取消置顶');
}
function getMobileFriendMuteMode(f){
  if(!f)return 'all';
  const GP=getMobileGP();
  if(f.group){
    if(GP&&typeof GP.normalizeGroupMuteMode==='function')return GP.normalizeGroupMuteMode(f);
    if(f.muteMode==='all'||f.muteMode==='mentions_only'||f.muteMode==='none')return f.muteMode;
    return f.muted?'mentions_only':'all';
  }
  return f.muted?'none':'all';
}
function setMobileMuteMode(chatId,mode){
  const f=friend(chatId);if(!f)return;
  state.sessions[chatId]||(state.sessions[chatId]={unread:0,last:'',time:nowTime(),lastTs:Date.now(),messages:[]});
  const GP=getMobileGP();
  const label=f.localNick||f.cloudNick||f.name||'群聊';
  if(f.group){
    const nextMode=(GP&&typeof GP.normalizeGroupMuteMode==='function')
      ?GP.normalizeGroupMuteMode(mode,false)
      :((mode==='all'||mode==='mentions_only'||mode==='none')?mode:'all');
    f.muteMode=nextMode;
    if(nextMode==='all')delete f.muted;
    else f.muted=true;
    persist();render();
    try{if(window.__cfwF7Sync)window.__cfwF7Sync('mute-mode');}catch(e){}
    if(nextMode==='mentions_only')showToast(`已开启免打扰「${label}」（仅@我提醒）`);
    else if(nextMode==='none')showToast(`已彻底静音「${label}」`);
    else showToast(`已恢复「${label}」接收全部提醒`);
    return;
  }
  const nextMuted=mode==='none'||mode===true;
  if(nextMuted)f.muted=true;
  else delete f.muted;
  delete f.muteMode;
  persist();render();
  try{if(window.__cfwF7Sync)window.__cfwF7Sync('mute-mode');}catch(e){}
  showToast(nextMuted?`已静音「${label}」`:'已取消静音');
}
function toggleMobileMute(chatId){
  const f=friend(chatId);if(!f)return;
  if(f.group){
    const cur=getMobileFriendMuteMode(f);
    setMobileMuteMode(chatId,cur==='all'?'mentions_only':'all');
    return;
  }
  setMobileMuteMode(chatId,f.muted?'all':'none');
}
/* 纯本地黑名单：只写本机状态库，绝不进任何云端工作区或上传服务器。 */
function normalizeBlockedEntry(target){
  if(!target)return null;
  const fp=String(target.fp||'');
  const cloudNick=String(target.cloudNick||target.name||'');
  const name=String(target.name||cloudNick||'');
  if(!fp&&!cloudNick)return null;
  return {fp,cloudNick,name,at:Number(target.at)||Date.now()};
}
function isMobileBlockedFp(fp){
  const id=String(fp||'');
  if(!id)return false;
  return (state.blockedPeers||[]).some(b=>b&&b.fp===id);
}
function isMobileBlockedContact(f){
  if(!f)return false;
  if(isMobileBlockedFp(f.fp))return true;
  const nick=String(f.cloudNick||f.name||'');
  return !!nick&&(state.blockedPeers||[]).some(b=>b&&(b.cloudNick===nick||b.name===nick));
}
function blockMobilePeer(target){
  const entry=normalizeBlockedEntry(target);
  if(!entry)return false;
  state.blockedPeers=Array.isArray(state.blockedPeers)?state.blockedPeers:[];
  const idx=state.blockedPeers.findIndex(b=>b&&((entry.fp&&b.fp===entry.fp)||(entry.cloudNick&&b.cloudNick===entry.cloudNick)));
  if(idx>=0)state.blockedPeers[idx]=entry;else state.blockedPeers.unshift(entry);
  // 拉黑即静默清理已有会话未读，避免残留红点诱导用户回看。
  const f=target&&target.id?friend(target.id):null;
  if(f&&state.sessions[f.id])state.sessions[f.id].unread=0;
  persist();render();
  try{if(window.__cfwF7Sync)window.__cfwF7Sync();}catch(e){}
  return true;
}
function unblockMobilePeer(fpOrNick){
  const key=String(fpOrNick||'');
  if(!key)return false;
  const before=(state.blockedPeers||[]).length;
  state.blockedPeers=(state.blockedPeers||[]).filter(b=>b&&b.fp!==key&&b.cloudNick!==key&&b.name!==key);
  const changed=state.blockedPeers.length!==before;
  if(changed){persist();render();try{if(window.__cfwF7Sync)window.__cfwF7Sync();}catch(e){}}
  return changed;
}
function getMobileBlockedPeers(){return Array.isArray(state.blockedPeers)?state.blockedPeers.slice():[];}
function openMobileChatInfoSheet(){
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){window.__cfwF7Modal('chat-info');return;}
  const f=friend(state.chatId);if(!f)return;
  const s=state.sessions[state.chatId]||{};
  openModal(`<div class="modal-top"><h2>${esc(f.localNick||f.name)}</h2><button class="modal-close" type="button" data-action="close-modal">×</button></div><p>${esc(f.online?(f.mode||'在线'):'离线')} · 端到端加密会话</p><div class="msg-sheet-actions"><button class="msg-sheet-btn" type="button" data-action="open-chat-contact" data-contact-id="${esc(f.id)}">👤 查看联系人档案</button><button class="msg-sheet-btn" type="button" data-action="toggle-pin" data-chat-id="${esc(f.id)}">📌 ${s.pinned?'取消置顶会话':'置顶此会话'}</button><button class="msg-sheet-btn danger" type="button" data-action="clear-chat-msgs" data-chat-id="${esc(f.id)}">🗑 清空本机聊天记录</button></div>`);
}
const MOB_SVG={
  phone:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.362 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.338 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/></svg>',
  video:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2.5"/></svg>',
  search:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',
  smile:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>',
  mic:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><line x1="12" y1="17" x2="12" y2="22"/><line x1="8" y1="22" x2="16" y2="22"/></svg>',
  plus:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
  send:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>'
};
function buildChatDetailHtml(){
  const f=friend(state.chatId),s=state.sessions[state.chatId]||{messages:[]};
  if(!f)return `<div class="chat-split-empty"><img src="${mascot}" alt="泡泡鲸"><span>选择一个会话开始加密聊天</span></div>`;
  const callDim=!(f&&f.real&&f.fp&&window.MobileNet&&typeof MobileNet.canP2PCall==='function'&&MobileNet.canP2PCall(f.fp))?' dimmed':'';
  const replyBanner=window.__mobileReplyTo?`<div class="reply-banner"><span>回复 <b>${esc(window.__mobileReplyTo.nick)}</b>：${esc(window.__mobileReplyTo.preview)}</span><button type="button" data-action="mob-reply-clear" aria-label="取消回复">✕</button></div>`:'';
  const timeline=renderMessageTimelineHtml(f,s.messages||[]);
  const searchBar=state.chatSearchOpen?`<div class="chat-search-bar"><input id="chatSearchInput" value="${esc(state.chatSearchQuery||'')}" placeholder="搜索本会话消息…"><span>${state.chatSearchQuery?timeline.matched+' 条匹配':''}</span><button type="button" data-action="close-chat-search" aria-label="关闭搜索">✕</button></div>`:'';
  const subText=f.typing?'正在输入…':(f.group?'群聊 · '+((f.members||[]).length+1)+' 人':(f.mode||'端到端加密'));
  return `<div class="chat-detail"><div class="sub-head"><button class="back" type="button" data-action="chat-back" aria-label="返回">‹</button><button type="button" data-action="open-chat-info" style="display:flex;align-items:center;gap:9px;flex:1;min-width:0;text-align:left;padding:0">${avatar(f)}<div class="sub-head-meta"><h2>${esc((state.activeWsId==='local'?(f?.localNick||f?.name):(f?.cloudNick||f?.name))||'会话')}</h2><p><span class="online-dot ${f?.online||f?.typing?'on':''}"></span>${esc(subText)}</p></div></button><div class="sub-head-actions"><button class="round-action call-btn" type="button" data-action="toggle-chat-search" aria-label="搜索消息" title="搜索聊天记录">${MOB_SVG.search}</button><button class="round-action call-btn${callDim}" type="button" data-action="call-voice" aria-label="语音通话" title="${callDim?'请先在资料页「加入本地账户」后开启 P2P 通话':'语音通话'}">${MOB_SVG.phone}</button><button class="round-action call-btn${callDim}" type="button" data-action="call-video" aria-label="视频通话" title="${callDim?'请先在资料页「加入本地账户」后开启 P2P 通话':'视频通话'}">${MOB_SVG.video}</button></div></div>${searchBar}<div class="message-list">${timeline.html||(state.chatSearchQuery?'<div class="empty">没有匹配的消息</div>':'<div class="empty">还没有消息，发一句打个招呼吧</div>')}</div>${replyBanner}<form class="composer" id="composer"><button class="round-action" type="button" data-action="pick-file" aria-label="发送图片或文件">${MOB_SVG.plus}</button><button class="round-action${state.stickerOpen?' active':''}" type="button" data-action="toggle-stickers" aria-label="表情包">${MOB_SVG.smile}</button><button class="round-action" type="button" data-action="mob-voice-rec" id="mobVoiceRecBtn" aria-label="语音消息">${MOB_SVG.mic}</button><input id="messageInput" autocomplete="off" placeholder="输入加密消息…"><button class="round-action send" type="submit" aria-label="发送">${MOB_SVG.send}</button></form>${renderMobileStickerDrawer()}</div>`;
}
function buildChatListHtml(){
  const sessions=state.friends.filter(f=>state.sessions[f.id]).sort((a,b)=>((state.sessions[b.id]?.pinned?1:0)-(state.sessions[a.id]?.pinned?1:0))||(Number(state.sessions[b.id]?.lastTs||0)-Number(state.sessions[a.id]?.lastTs||0)));
  const wss=ensureMobileWorkspaces(),cur=wss[state.activeWsId]||wss.local;
  const emptyTip=cur.kind==='local'?'当前为本地账户 · 仅 P2P 直连<br>点左上头像可接入云服，或从云端好友「加入本地账户」':'暂无会话 · 点击右上「＋」搜索或自举添加好友';
  const sessionTitle=f=>cur.kind==='local'?(f.localNick||f.name):(f.cloudNick||f.name);
  return `<div class="qq-search-bar"><button class="qq-search-pill" type="button" data-action="open-search">🔍 搜索${cur.kind==='local'?'本地联系人':'当前服务器成员'}</button><button class="qq-add-btn" type="button" data-action="add-contact" aria-label="添加">＋</button></div>${sessions.length?`<div class="session-list qq-flat-list">${sessions.map(f=>{const s=state.sessions[f.id];return `<button class="session-card qq-row${s.pinned?' pinned':''}${state.chatId===f.id?' selected':''}" type="button" data-chat="${f.id}">${avatar(f)}<span class="item-main"><span class="item-title">${esc(sessionTitle(f))}${s.pinned?'<small class="pin-tag">置顶</small>':''}${f.group?'<small class="badge">群</small>':''}</span><span class="item-sub">${esc(s.last||'')}</span></span><span class="qq-row-right"><span class="item-time">${esc(s.time||'')}</span>${s.unread?`<span class="unread">${s.unread}</span>`:''}</span></button>`}).join('')}</div>`:`<div class="qq-empty"><img src="${mascot}" alt="泡泡鲸"><p>${emptyTip}</p></div>`}`;
}
function renderChat(){
  if(window.__CFW_F7_ACTIVE__){notifyF7('chat');return;}
  const root=document.getElementById('view-chat');if(!root)return;
  const isTabletSplit=window.innerWidth>=820;
  document.body.classList.toggle('in-chat',!!(!isTabletSplit&&state.authenticated&&state.page==='chat'&&state.chatId));
  if(isTabletSplit){
    root.innerHTML=`<div class="chat-split"><div class="chat-split-list">${buildChatListHtml()}</div><div class="chat-split-detail">${buildChatDetailHtml()}</div></div>`;
  }else if(state.chatId){
    root.innerHTML=buildChatDetailHtml();
  }else{
    root.innerHTML=buildChatListHtml();
  }
  const ml=root.querySelector('.message-list'); if(ml)ml.scrollTop=ml.scrollHeight;
  const sInp=root.querySelector('#chatSearchInput');
  if(sInp){
    sInp.addEventListener('input',()=>{
      state.chatSearchQuery=sInp.value;
      const f=friend(state.chatId),s=state.sessions[state.chatId]||{messages:[]};
      const tl=renderMessageTimelineHtml(f,s.messages||[]);
      const box=root.querySelector('.message-list');
      if(box)box.innerHTML=tl.html||'<div class="empty">没有匹配的消息</div>';
      const cnt=root.querySelector('.chat-search-bar span');
      if(cnt)cnt.textContent=state.chatSearchQuery?tl.matched+' 条匹配':'';
    });
  }
  const msgInp=root.querySelector('#messageInput');
  if(msgInp){
    msgInp.addEventListener('input',()=>{
      const f=friend(state.chatId);
      if(!f||!f.real||!window.MobileNet||!msgInp.value.trim())return;
      const now=Date.now();
      if(now-mobileLastTypingSentAt>2500){
        mobileLastTypingSentAt=now;
        MobileNet.sendTo(f.fp,{t:'typing'}).catch(()=>{});
      }
    });
  }
}
function renderMessageContent(message){
  if(message.recall)return '<i style="opacity:.65">此消息已撤回</i>';
  let html='';
  if(message.replyTo&&message.replyTo.preview){
    html+=`<div class="msg-quote"><strong>${esc(message.replyTo.nick||'回复')}</strong><span>${esc(String(message.replyTo.preview).slice(0,60))}</span></div>`;
  }
  if(message.audio){
    html+=`<div class="msg-audio"><span>🎙</span><audio controls preload="metadata" src="${esc(message.audio)}"></audio></div>`;
  }else if(String(message.text||'')==='[语音]'){
    html+=`<div class="msg-audio-miss">🎙 <span>语音消息（本地未缓存）</span></div>`;
  }
  const imageAttachment=!!(message.attachment&&message.attachment.kind==='img')||!!message.img;
  const videoAttachment=!!(message.attachment&&message.attachment.kind==='video');
  const mediaAttachment=message.attachment&&(message.attachment.kind==='img'||message.attachment.kind==='video')?message.attachment:null;
  const imgTx=mediaAttachment?String(mediaAttachment.transferState||''):'';
  const imgPct=imgTx==='sending'||imgTx==='receiving'||imgTx==='pulling'||imgTx==='paused'?(mediaAttachment.progress==null?'':' '+mediaAttachment.progress+'%'):'';
  const imgInFlight=!!imgTx&&imgTx!=='complete'&&imgTx!=='failed'&&imgTx!=='cancelled'&&!(message.who==='me'&&imgTx==='ready');
  const thumbData=mediaAttachment?mobileAttachmentThumbnailData(mediaAttachment):null;
  const canPull=message.who==='them'&&mediaAttachment&&mediaAttachment.fileId&&(imgTx==='ready'||imgTx==='failed'||imgTx==='waiting');
  const pullAttrs=canPull?` data-action="pull-attachment" data-file-id="${esc(mediaAttachment.fileId)}" style="cursor:pointer"`:'';
  const waitCancel=imgTx==='waiting'&&mediaAttachment&&mediaAttachment.fileId?`<a class="message-wait-cancel" data-action="cancel-pull-attachment" data-file-id="${esc(mediaAttachment.fileId)}" style="display:inline-block;font-size:11px;color:var(--muted,#8a8f98);cursor:pointer;margin-top:4px">取消等待</a>`:'';
  const mediaTip=imgTx==='ready'?(message.who==='me'?(videoAttachment?'等待对方点击下载':'等待对方点击下载原图'):(videoAttachment?'视频 · 点击加载':'图片 · 点击查看原图')):imgTx==='pulling'?(videoAttachment?'视频下载中'+imgPct+'…':'原图下载中'+imgPct+'…'):imgTx==='paused'?'原图传输已暂停'+imgPct:imgTx==='waiting'?'等待对方上线后自动下载 · 点击立即重试':(message.who==='me'?(videoAttachment?'视频发送中'+imgPct+'…':'原图发送中'+imgPct+'…'):(imgTx==='failed'?'传输失败 · 点击重试':'原图接收中'+imgPct+'…'));
  if(message.stickerId&&window.CFWStickers&&CFWStickers.getById(message.stickerId)){
    const stObj=CFWStickers.getById(message.stickerId);
    html+=`<img class="sticker-img" src="${stObj.src}" alt="${esc(stObj.label)}" title="${esc(stObj.label)}">`;
  }
  else if(message.sticker&&message.img){
    html+=`<img class="sticker-img" src="${esc(message.img)}" alt="表情包" data-action="preview-image" style="cursor:zoom-in">`;
  }
  else if(videoAttachment){
    if(message.fileData)html+=`<video class="message-image" src="${esc(message.fileData)}" controls preload="metadata"></video>`;
    else if(thumbData)html+=`<img class="message-image message-thumb" src="${esc(thumbData)}" alt="视频预览" title="${mediaTip}"${pullAttrs}>${imgTx==='waiting'?waitCancel:''}`;
    else html+=`<span class="message-attachment-placeholder${imgTx==='failed'?' failed':''}"${pullAttrs}>${imgTx==='failed'?'视频传输失败 · 点击重试':(imgTx==='waiting'?'视频 · 等待对方上线后自动下载 · 点击立即重试':(message.who==='me'?'视频发送中'+imgPct+'…':(imgTx==='pulling'?'视频下载中'+imgPct+'…':'视频 · 点击加载')))}</span>${imgTx==='waiting'?waitCancel:''}`;
  }
  else if(message.img&&!imgInFlight){html+=`<img class="message-image" src="${esc(message.img)}" alt="图片" title="点击预览" data-action="preview-image" style="cursor:zoom-in">`;}
  else if(imageAttachment&&imgInFlight&&(message.img||thumbData)){html+=`<img class="message-image message-thumb" src="${esc(message.img||thumbData)}" alt="图片预览" title="${mediaTip}"${pullAttrs}>${imgTx==='waiting'?waitCancel:''}`;}
  else if(imageAttachment){html+=`<span class="message-attachment-placeholder${imgTx==='failed'?' failed':''}"${canPull?pullAttrs:''}>${imgTx==='failed'?'图片传输失败 · 点击重试':(imgTx==='waiting'?'图片 · 等待对方上线后自动下载 · 点击立即重试':(imgTx==='paused'?'图片传输已暂停'+imgPct:(message.who==='me'?'图片发送中'+imgPct+'…':(imgTx==='ready'?'图片 · 点击查看原图':'图片接收中'+imgPct+'…'))))}</span>${imgTx==='waiting'?waitCancel:''}`;}
  if(message.file){
    const label=esc(message.file.name||'未命名文件'),size=esc(message.file.size||'未知大小');
    const fileState=message.fileData?'':(message.attachment?(imgTx==='failed'?' · 传输失败':imgTx==='waiting'?' · 等待对方上线后自动下载':imgTx==='ready'?' · 点击下载':imgTx==='pulling'?' · 下载中'+imgPct+'…':(imgTx==='paused'?' · 已暂停'+imgPct:' · 接收中'+imgPct)):' · 接收中');
    const fid=esc(message.attachment?.fileId||'');
    html+=message.fileData?`<button class="message-file" type="button" data-action="download-file" data-file-id="${fid}" data-file-name="${label}" style="text-align:left;cursor:pointer"><span>⌁</span><span>${label}</span><small>${size}</small></button>`:`<span class="message-file"><span>⌁</span><span>${label}</span><small>${size}${fileState}</small></span>`;
  }
  const text=String(message.text||'');
  if(text&&!(message.stickerId)&&!(message.sticker&&text==='[表情包]')&&!(imageAttachment&&text==='[图片]')&&!(videoAttachment&&text.startsWith('[视频]'))&&!(message.file&&text.startsWith('[文件]'))&&!(text==='[语音]')){html+=esc(text)+(message.edited?'<span style="font-size:10px;opacity:.6;margin-left:4px;">(已编辑)</span>':'');}
  if(message.reactions&&Object.keys(message.reactions).length){
    const pills=Object.entries(message.reactions).filter(([em,arr])=>safeReactionEmoji(em)&&Array.isArray(arr)&&arr.length).map(([em,arr])=>`<span class="msg-react-pill">${esc(em)} ${arr.length}</span>`).join('');
    if(pills)html+=`<div class="msg-react-row">${pills}</div>`;
  }
  return html||'<span class="message-placeholder">[空消息]</span>';
}
function closeMobileImageLightbox(){
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Lightbox==='function')window.__cfwF7Lightbox(null);
  const box=document.getElementById('imgLightbox');
  if(box){
    box.classList.remove('open');
    const img=box.querySelector('.img-lightbox-stage img');
    if(img)img.style.transform='';
    if(box._lbGesture){box._lbGesture={...box._lbGesture,scale:1,panX:0,panY:0}}
  }
  document.body.style.overflow='';
}
async function saveMobileLightboxImage(){
  const img=document.querySelector('#imgLightbox .img-lightbox-stage img');
  if(!img||!img.src||!/^data:image\//i.test(String(img.src)))return showToast('图片尚未就绪，无法保存',true);
  if(!(window.CfwNative&&typeof window.CfwNative.saveImage==='function'))return showToast('当前环境不支持保存图片',true);
  const name='cfw-'+Date.now()+'.'+(String(img.src).startsWith('data:image/png')?'png':'jpg');
  const ok=window.CfwNative.saveImage(String(img.src),name);
  showToast(ok?'已保存到系统相册':'保存失败',!ok);
}
function showMobileImageLightbox(src){
  if(!src)return showToast('图片尚未就绪，无法预览',true);
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Lightbox==='function'){window.__cfwF7Lightbox(src);return;}
  let box=document.getElementById('imgLightbox');
  if(!box){
    box=document.createElement('div');box.id='imgLightbox';box.className='img-lightbox';
    box._lbGesture={scale:1,panX:0,panY:0,gestured:false};
    box.addEventListener('click',event=>{
      if(event.target.closest('.img-lightbox-close')){closeMobileImageLightbox();return}
      if(event.target.closest('.img-lightbox-save'))return;
      const gesture=box._lbGesture;
      if(gesture&&gesture.gestured){gesture.gestured=false;return}
      closeMobileImageLightbox();
    });
    box.addEventListener('touchstart',event=>{
      if(event.target.closest('.img-lightbox-close,.img-lightbox-save'))return;
      const gesture=box._lbGesture,img=box.querySelector('.img-lightbox-stage img');
      if(!gesture||!img)return;
      if(event.touches.length===1){
        if(gesture.scale>1){gesture.panStartX=event.touches[0].clientX-gesture.panX;gesture.panStartY=event.touches[0].clientY-gesture.panY;gesture.panning=true}
        const now=Date.now();
        if(now-(gesture.lastTap||0)<300){gesture.scale=gesture.scale>1?1:2.5;if(gesture.scale===1){gesture.panX=0;gesture.panY=0}applyLightboxTransform(box)}
        gesture.lastTap=now;
      }else if(event.touches.length===2){
        const dx=event.touches[0].clientX-event.touches[1].clientX,dy=event.touches[0].clientY-event.touches[1].clientY;
        gesture.startDist=Math.hypot(dx,dy)||1;gesture.startScale=gesture.scale;gesture.panning=false;
      }
    },{passive:true});
    box.addEventListener('touchmove',event=>{
      if(event.target.closest('.img-lightbox-close,.img-lightbox-save'))return;
      const gesture=box._lbGesture;
      if(!gesture)return;
      if(event.touches.length===2){
        event.preventDefault();gesture.gestured=true;
        const dx=event.touches[0].clientX-event.touches[1].clientX,dy=event.touches[0].clientY-event.touches[1].clientY;
        gesture.scale=Math.max(1,Math.min(5,(gesture.startScale||1)*Math.hypot(dx,dy)/(gesture.startDist||1)));
        if(gesture.scale===1){gesture.panX=0;gesture.panY=0}
        applyLightboxTransform(box);
      }else if(gesture.panning&&gesture.scale>1&&event.touches.length===1){
        event.preventDefault();gesture.gestured=true;
        gesture.panX=event.touches[0].clientX-gesture.panStartX;gesture.panY=event.touches[0].clientY-gesture.panStartY;
        applyLightboxTransform(box);
      }else if(gesture.scale<=1){
        event.preventDefault();
      }
    },{passive:false});
    box.addEventListener('touchend',event=>{const gesture=box._lbGesture;if(gesture&&event.touches.length===0){gesture.panning=false;gesture.lastTap=0}},{passive:true});
    document.body.appendChild(box);
  }
  box.innerHTML='<button class="img-lightbox-close" type="button" aria-label="关闭预览">×</button><button class="img-lightbox-save" type="button" data-action="save-lightbox-image" aria-label="保存图片">保存图片</button><div class="img-lightbox-stage"><img src="'+esc(src)+'" alt="图片预览"></div>';
  box._lbGesture={scale:1,panX:0,panY:0,gestured:false};
  box.classList.add('open');
  document.body.style.overflow='hidden';
}
function applyLightboxTransform(box){
  const img=box.querySelector('.img-lightbox-stage img'),gesture=box._lbGesture;
  if(img&&gesture)img.style.transform='translate('+gesture.panX+'px,'+gesture.panY+'px) scale('+gesture.scale+')';
}
function renderContacts(){
  if(window.__CFW_F7_ACTIVE__){notifyF7('contacts');return;}
  const root=document.getElementById('view-contacts'),people=state.friends.filter(f=>!f.group),groups=state.friends.filter(f=>f.group);
  if(!root)return;
  const list=state.contactFilter==='friends'?people:state.contactFilter==='groups'?groups:state.friends;
  const selected=list.find(f=>f.id===state.contactId)||list[0]||null;
  state.contactId=selected?selected.id:null;
  const isLocal=state.activeWsId==='local';
  const displayNameOf=f=>isLocal?(f.localNick||f.name):(f.cloudNick||f.name);
  const emptyMsg=state.contactFilter==='groups'?'暂无群聊':(isLocal?'本地账户暂无好友 · 从云端好友资料页点「加入本地账户」即可直连':'暂无联系人 · 点击右上「＋」搜索或自举添加');
  root.innerHTML=`<div class="qq-search-bar"><button class="qq-search-pill" type="button" data-action="open-search">🔍 搜索${isLocal?'本地联系人':'当前服务器成员'}</button><button class="qq-add-btn" type="button" data-action="add-contact" aria-label="添加">＋</button></div><div class="filter-row qq-tabs">${[['all','全部 '+state.friends.length],['friends','好友 '+people.length],['groups','群聊 '+groups.length]].map(([k,t])=>`<button class="filter ${state.contactFilter===k?'active':''}" type="button" data-contact-filter="${k}">${t}</button>`).join('')}</div>${list.length?`<div class="contacts-grid${selected?' has-detail':''}"><div class="contacts-list-col"><div class="contact-list qq-flat-list">${list.map(f=>`<button class="contact-card qq-row ${selected&&selected.id===f.id?'selected':''}" type="button" data-contact="${f.id}">${avatar(f)}<span class="item-main"><span class="item-title">${esc(displayNameOf(f))}${f.selfDevice?'<small class="badge">自有设备</small>':''}</span><span class="item-sub"><span class="online-dot ${f.online?'on':''}" style="display:inline-block;vertical-align:middle;margin-right:4px"></span>${f.group?((f.members||[]).length+1)+' 人':esc(f.online?(f.mode||'在线'):'离线')}${f.sign?' · '+esc(f.sign):''}</span></span><span class="item-chevron">›</span></button>`).join('')}</div></div>${selected?`<div class="contacts-detail-col">${contactDetail(selected)}</div>`:''}</div>`:`<div class="qq-empty"><img src="${mascot}" alt="泡泡鲸"><p>${emptyMsg}</p></div>`}`;
}
function contactDetail(f){
  const posts=f.space?.posts||[];
  const wss=ensureMobileWorkspaces();
  const isLocal=state.activeWsId==='local';
  const alreadyLocal=!!(wss.local&&wss.local.friends&&f.fp&&wss.local.friends.some(x=>x&&x.fp===f.fp));
  const titleName=isLocal?(f.localNick||f.name):(f.cloudNick||f.name);
  const localNickText=f.localExchanged&&f.localNick?`${esc(f.localNick)} · 已交换 ✓`:(isLocal?`${esc(f.localNick||f.name)} · 等待交换`:'未交换（加入本地账户后交换）');
  const srvLabel=f.serverUrl?friendlyServerLabel(f.serverUrl):(isLocal?'仅本地直连':friendlyServerLabel(API));
  const promoteBtn=!f.group&&!isLocal&&f.fp?(alreadyLocal?`<button class="detail-button promoted" type="button" data-action="open-in-local" data-fp="${esc(f.fp)}">已在本地 ✓ · 去直连</button>`:`<button class="detail-button" type="button" data-action="promote-to-local" data-fp="${esc(f.fp)}">加入本地账户</button>`):'';
  return `<div class="section-label" id="contactDetailAnchor">联系人档案</div><article class="card detail-card"><div class="profile-hero">${avatar(f)}<div style="min-width:0;flex:1"><h2>${esc(titleName)}</h2><p class="contact-mode-line"><span class="online-dot ${f.online?'on':''}"></span>${f.group?'群聊 · '+((f.members||[]).length+1)+' 人':esc(f.online?f.mode:'离线')}</p></div></div><div class="detail-actions"><button class="detail-button dark" type="button" data-chat="${esc(f.id)}">发消息</button>${!f.group?`<button class="detail-button" type="button" data-space="${esc(f.id)}">查看空间</button>`:''}<button class="detail-button" type="button" data-file-session="${esc(f.id)}">会话文件</button>${promoteBtn}${!f.group?`<button class="detail-button subtle" type="button" data-action="refresh-contact" data-contact-id="${esc(f.id)}">${isLocal?'重连 P2P':'刷新路由'}</button>`:''}<button class="detail-button danger" type="button" data-action="remove-contact" data-contact-id="${esc(f.id)}">移除联系人</button></div>${f.group?'<div class="section-label">群成员</div><div class="info-list">'+(f.members||[]).map(m=>'<div class="info-row"><span>'+esc(m)+'</span><span>群成员</span></div>').join('')+'</div>':'<div class="section-label">本地身份层</div><div class="info-list"><div class="info-row"><span>本地自称</span><span>'+localNickText+'</span></div><div class="info-row"><span>本地指纹（fp）</span><span class="mono-copy" data-action="copy-fp" data-fp="'+esc(f.fp||'')+'">'+esc(f.fp||'未交换')+'</span></div></div><div class="section-label">云端绑定层</div><div class="info-list"><div class="info-row"><span>云端昵称</span><span>'+esc(f.cloudNick||f.name)+'</span></div><div class="info-row"><span>所属服务器</span><span>'+esc(srvLabel)+'</span></div><div class="info-row"><span>在线状态</span><span>'+esc(f.online?f.mode:'离线')+'</span></div></div><div class="section-label">空间动态</div>'+(posts.length?posts.map(p=>'<div class="post">'+esc(p.text||'')+'<small>'+esc(p.t||'')+'</small></div>').join(''):'<div class="empty">还没有动态</div>')}</article>`;
}
function renderSpace(){
  if(window.__CFW_F7_ACTIVE__){notifyF7('space');return;}
  const root=document.getElementById('view-space'),people=state.friends.filter(f=>!f.group),selected=state.spaceId==='me'?state.me:friend(state.spaceId)||state.me,isMe=state.spaceId==='me';
  if(!root)return;
  const wss=ensureMobileWorkspaces(),cur=wss[state.activeWsId]||wss.local;
  cur.space=cur.space||{sign:'',posts:[]};
  const myPosts=Array.isArray(cur.space.posts)?cur.space.posts:[];
  const scopeTag=cur.kind==='local'?'本地空间 · 仅存本机不上传':`云端空间 · ${friendlyServerLabel(cur.serverUrl||API)}`;
  const myHero=`<article class="card detail-card space-editor"><div class="profile-hero">${avatar(state.me,'me')}<div style="min-width:0;flex:1"><h2>${esc(state.me.name||'我')}</h2><p class="space-scope-badge">${esc(scopeTag)}</p></div>${!isMe?'<button class="detail-button" type="button" data-space="me">回到我的空间</button>':''}</div>${isMe?`<div class="field"><label>${cur.kind==='local'?'本地自称（不上传）':'本服云端昵称（同步服务器目录）'}</label><input id="spaceNick" value="${esc(state.me.name)}" maxlength="16"></div><div class="field"><label>个性签名</label><textarea id="spaceSign" maxlength="80" placeholder="写一句签名…">${esc(state.me.sign||'')}</textarea></div><button class="save-button" type="button" data-action="save-space">保存修改</button>`:''}</article>`;
  const postComposer=isMe?`<article class="card space-composer"><textarea id="spacePostInput" maxlength="280" placeholder="发一条动态（仅同步至当前工作区好友）…"></textarea>${state.spaceDraftImg?`<div style="display:flex;align-items:center;gap:8px"><img class="space-post-thumb" src="${esc(state.spaceDraftImg)}" alt="配图"><button class="detail-button subtle" type="button" data-action="clear-space-img">移除配图</button></div>`:''}<div class="space-composer-foot"><button class="detail-button subtle" type="button" data-action="pick-space-img">📷 添加配图</button><button class="detail-button dark" type="button" data-action="publish-space-post">发布动态</button></div></article>`:'';
  const myPostsBlock=isMe?`<div class="section-label">我的动态（${myPosts.length}）</div>${myPosts.length?`<div class="space-list">${myPosts.map((p,idx)=>`<article class="card space-post-card"><div class="space-post-text">${esc(p.text||'')}</div>${p.thumb?`<img class="space-post-img" src="${esc(p.thumb)}" alt="动态配图" data-action="preview-image">`:''}<div class="space-post-foot"><span>${esc(p.t||'')}</span><button class="detail-button danger" type="button" style="padding:4px 8px;font-size:10.5px" data-action="delete-space-post" data-post-idx="${idx}">删除</button></div></article>`).join('')}</div>`:'<div class="card empty">还没有动态，写一条记录此刻吧</div>'}`:'';
  const friendsBlock=people.length?`<div class="section-label">好友空间</div><div class="space-list qq-flat-list">${people.map(f=>`<button class="space-card qq-row ${!isMe&&selected.id===f.id?'selected':''}" type="button" data-space="${f.id}">${avatar(f)}<span class="item-main"><span class="item-title">${esc(cur.kind==='local'?(f.localNick||f.name):(f.cloudNick||f.name))}</span><span class="item-sub">${f.online?'在线':'离线'}${f.space?.sign&&f.space.sign!=='（对方未设置）'?' · '+esc(f.space.sign):''}${(f.space?.posts||[]).length?' · '+f.space.posts.length+' 条动态':''}</span></span><span class="item-chevron">›</span></button>`).join('')}</div>`:'';
  root.innerHTML=`${myHero}${postComposer}${myPostsBlock}${!isMe?`<div style="margin-top:10px">${spaceDetail(selected)}</div>`:''}${friendsBlock}`;
}
function spaceDetail(f){const posts=f?.space?.posts||[];const name=state.activeWsId==='local'?(f?.localNick||f?.name):(f?.cloudNick||f?.name);return `<article class="card detail-card"><div class="profile-hero">${avatar(f)}<div style="min-width:0;flex:1"><h2>${esc(name||'联系人')}</h2><p>${esc(f?.online?f.mode:'离线')}</p></div><button class="detail-button subtle" type="button" data-action="refresh-friend-space" data-fp="${esc(f?.fp||'')}">刷新</button></div><div class="info-list"><div class="info-row"><span>签名</span><span>${esc(f?.space?.sign||f?.sign||'未设置')}</span></div><div class="info-row"><span>空间权限</span><span>只读 · 加密通道</span></div></div><div class="section-label">TA 的动态（${posts.length}）</div>${posts.length?posts.map(p=>`<div class="post"><div>${esc(p.text||'')}</div>${p.thumb?`<img class="space-post-img" style="margin-top:6px" src="${esc(p.thumb)}" alt="动态配图" data-action="preview-image">`:''}<small>${esc(p.t||'')}</small></div>`).join(''):'<div class="empty">还没有动态</div>'}</article>`}
function publishSpacePost(){
  const inp=document.getElementById('spacePostInput');
  const text=String(inp&&inp.value||'').trim().slice(0,280);
  if(!text&&!state.spaceDraftImg){showToast('请输入动态内容或选择配图',true);return false;}
  const wss=ensureMobileWorkspaces(),cur=wss[state.activeWsId]||wss.local;
  cur.space=cur.space||{sign:'',posts:[]};
  cur.space.posts=Array.isArray(cur.space.posts)?cur.space.posts:[];
  const d=new Date(),stamp=`${d.getMonth()+1}月${d.getDate()}日 ${nowTime()}`;
  cur.space.posts.unshift({id:'p-'+Date.now().toString(36),text,thumb:state.spaceDraftImg||null,t:stamp,ts:Date.now()});
  if(cur.space.posts.length>50)cur.space.posts.length=50;
  if(inp)inp.value='';
  state.spaceDraftImg=null;
  persist();renderSpace();broadcastMobileSpace();
  showToast(cur.kind==='local'?'动态已发布（仅本机与本地好友可见）':'动态已发布至当前云服空间');
  return true;
}
async function deleteSpacePost(idx){
  const wss=ensureMobileWorkspaces(),cur=wss[state.activeWsId]||wss.local;
  if(!cur.space||!Array.isArray(cur.space.posts))return false;
  if(!(await askMobileConfirm('确定删除这条动态？',{title:'删除动态',confirmText:'删除',danger:true})))return false;
  cur.space.posts.splice(Number(idx),1);
  persist();renderSpace();broadcastMobileSpace();
  showToast('动态已删除');
  return true;
}
function mobileAttachmentTransferControls(file){
  if(!file.fileId)return '';
  const task=mobileAttachmentTask(file.fileId),tx=window.MobileNet&&MobileNet.attachmentTx&&MobileNet.attachmentTx[file.fileId];
  if(!task&&!tx)return '';
  const paused=!!(task&&task.paused)||!!(tx&&tx.state==='paused');
  if(String(file.status||'').includes('失败'))return `<span class="file-transfer-actions"><button class="file-action" type="button" data-action="retry-attachment" data-file-id="${esc(file.fileId)}" aria-label="重试">↻</button><button class="file-action" type="button" data-action="cancel-attachment" data-file-id="${esc(file.fileId)}" aria-label="移除任务">×</button></span>`;
  return `<span class="file-transfer-actions"><button class="file-action" type="button" data-action="${paused?'resume-attachment':'pause-attachment'}" data-file-id="${esc(file.fileId)}" aria-label="${paused?'继续':'暂停'}">${paused?'▶':'Ⅱ'}</button><button class="file-action" type="button" data-action="cancel-attachment" data-file-id="${esc(file.fileId)}" aria-label="取消">×</button></span>`;
}
async function shareMobileAttachment(fileId){
  const file=state.files.find(item=>String(item&&item.fileId)===String(fileId));
  if(!file||!file.data)return showToast('文件尚未完整落盘，暂时不能分享',true);
  if(typeof navigator.share!=='function'||typeof File!=='function')return showToast('当前系统不支持文件分享，请使用下载按钮',true);
  try{
    const response=await fetch(file.data),blob=await response.blob(),item=new File([blob],file.name||'文件',{type:blob.type||'application/octet-stream'});
    if(typeof navigator.canShare==='function'&&!navigator.canShare({files:[item]}))throw new Error('当前系统不支持文件分享');
    await navigator.share({title:file.name||'Chat for World',files:[item]});
  }catch(error){if(error&&error.name==='AbortError')return;showToast('系统分享失败：'+(error&&error.message||'未知错误'),true)}
}
function mobileFileProgressBar(f){
  const st=String(f.status||'');
  if(!st.match(/(下载中|共享中|暂停|排队|等待对方)/))return '';
  const pct=Math.max(0,Math.min(100,Number(f.progress||0)));
  const cls=st.includes('暂停')?'st-paused':st.includes('失败')?'st-failed':'';
  return '<div class="file-progress"><div class="bar '+cls+'" style="width:'+pct+'%"></div></div>';
}
function classifyMobileFile(f){
  const k=String(f.kind||'').toLowerCase(),mime=String(f.mime||'').toLowerCase(),name=String(f.name||'').toLowerCase();
  if(k==='img'||mime.startsWith('image/')||/\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(name))return 'img';
  if(k==='video'||mime.startsWith('video/')||/\.(mp4|mov|webm|mkv|avi)$/i.test(name))return 'video';
  if(k==='audio'||mime.startsWith('audio/')||/\.(mp3|wav|ogg|m4a|flac|webm)$/i.test(name)&&name.includes('语音'))return 'audio';
  return 'doc';
}
function fileWorkspaceTag(wsId){
  if(!wsId||wsId==='local')return '本地';
  const wss=ensureMobileWorkspaces(),w=wss[wsId];
  return w&&w.cloudNick?w.cloudNick:friendlyServerLabel(String(wsId).replace(/^cloud:/,''));
}
async function createMobileFolder(){
  const raw=await askMobilePrompt('新建文件夹','',{placeholder:'例如：工作资料、证件照片'});
  if(raw===null)return;
  const name=raw.trim().slice(0,24);
  if(!name){showToast('文件夹名称不能为空',true);return;}
  if(state.folders.some(x=>x.name===name)){showToast('已存在同名文件夹',true);return;}
  const f={id:'fld-'+Date.now().toString(36),name,createdAt:Date.now()};
  state.folders.push(f);
  state.fileFilter='folder:'+f.id;
  persist();renderFiles();showToast(`已创建文件夹「${name}」`);
}
async function deleteMobileFolder(folderId){
  const folder=state.folders.find(x=>x.id===folderId);if(!folder)return;
  if(!(await askMobileConfirm(`确定删除文件夹「${folder.name}」？（里面的文件会保留在「全部」中，不会被删除）`,{title:'删除文件夹',confirmText:'删除',danger:true})))return;
  state.folders=state.folders.filter(x=>x.id!==folderId);
  state.files.forEach(f=>{if(f.folderId===folderId)f.folderId=null;});
  if(state.fileFilter==='folder:'+folderId)state.fileFilter='all';
  persist();renderFiles();showToast(`已删除文件夹「${folder.name}」`);
}
function openMoveFileFolderModal(fileKey){
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){window.__cfwF7Modal('move-file-folder',{fileKey});return;}
  const file=state.files.find(x=>String(x.id)===String(fileKey)||String(x.fileId||'')===String(fileKey));
  if(!file)return;
  const rows=state.folders.map(fld=>`<button class="msg-sheet-btn" type="button" data-action="assign-file-folder" data-file-key="${esc(file.id)}" data-folder-id="${esc(fld.id)}">📁 ${esc(fld.name)}${file.folderId===fld.id?' · 当前':''}</button>`).join('');
  openModal(`<div class="modal-top"><h2>整理文件到文件夹</h2><button class="modal-close" type="button" data-action="close-modal">×</button></div><p>${esc(file.name||'文件')}</p><div class="msg-sheet-actions">${rows}${file.folderId?`<button class="msg-sheet-btn" type="button" data-action="assign-file-folder" data-file-key="${esc(file.id)}" data-folder-id="">📤 移出当前文件夹</button>`:''}<button class="msg-sheet-btn" type="button" data-action="create-folder-and-move" data-file-key="${esc(file.id)}">＋ 新建文件夹并移入</button></div>`);
}
function renderFiles(){
  if(window.__CFW_F7_ACTIVE__){notifyF7('files');return;}
  const root=document.getElementById('view-files');if(!root)return;
  // 铁律 6：云端工作区只看本云端工作区文件；本地账户查看本机全部账户的文件
  const isLocal=state.activeWsId==='local';
  const wsScoped=isLocal?state.files:state.files.filter(f=>f.workspaceId===state.activeWsId);
  const q=String(state.fileQuery||'').trim().toLowerCase();
  const byFilter=wsScoped.filter(f=>{
    if(state.fileFilter==='all')return true;
    if(state.fileFilter==='img'||state.fileFilter==='video'||state.fileFilter==='doc'||state.fileFilter==='audio')return classifyMobileFile(f)===state.fileFilter;
    if(state.fileFilter==='downloads')return f.direction==='download';
    if(state.fileFilter==='shares')return f.direction==='share';
    if(String(state.fileFilter).startsWith('folder:'))return f.folderId===String(state.fileFilter).slice(7);
    return f.session===state.fileFilter;
  });
  const visible=q?byFilter.filter(f=>String(f.name||'').toLowerCase().includes(q)||String(f.meta||'').toLowerCase().includes(q)):byFilter;
  const sessionNames=state.friends.filter(f=>state.sessions[f.id]);
  const activeFolderId=String(state.fileFilter).startsWith('folder:')?String(state.fileFilter).slice(7):null;
  const activeFolder=activeFolderId?state.folders.find(x=>x.id===activeFolderId):null;
  const folderBar=`<div class="folder-strip"><button class="folder-chip" type="button" data-action="create-folder">＋ 新建文件夹</button>${state.folders.map(fld=>{const cnt=wsScoped.filter(x=>x.folderId===fld.id).length;return `<button class="folder-chip${state.fileFilter==='folder:'+fld.id?' active':''}" type="button" data-file-filter="folder:${esc(fld.id)}">📁 ${esc(fld.name)} <small>${cnt}</small></button>`}).join('')}</div>`;
  const summary=`<div class="file-summary"><span>${isLocal?'本地全局文件库（跨全部账户）':'当前云端工作区文件'} · 共 ${visible.length} 项</span>${activeFolder?`<button class="detail-button danger" type="button" style="padding:3px 8px;font-size:10px" data-action="delete-folder" data-folder-id="${esc(activeFolder.id)}">删除此文件夹</button>`:''}</div>`;
  const toolbar=`<div class="file-toolbar"><input id="fileSearchInput" value="${esc(state.fileQuery||'')}" placeholder="🔍 按文件名搜索…"><button class="file-tool-btn${state.fileViewMode==='list'?' active':''}" type="button" data-action="set-file-view" data-mode="list" title="列表视图">☰</button><button class="file-tool-btn${state.fileViewMode==='grid'?' active':''}" type="button" data-action="set-file-view" data-mode="grid" title="网格视图">⊞</button></div>`;
  const filterTabs=`<div class="filter-row">${[['all','全部'],['img','图片'],['video','视频'],['doc','文档'],['downloads','下载'],['shares','我的共享']].map(([k,t])=>`<button class="filter ${state.fileFilter===k?'active':''}" type="button" data-file-filter="${k}">${t}</button>`).join('')}${sessionNames.map(f=>`<button class="filter ${state.fileFilter===f.id?'active':''}" type="button" data-file-filter="${f.id}">${esc(f.name)}</button>`).join('')}</div>`;
  const folderNameOf=fid=>state.folders.find(x=>x.id===fid)?.name||'';
  let body='';
  if(!visible.length){
    body=`<div class="qq-empty"><img src="${mascot}" alt="泡泡鲸"><p>${activeFolder?`文件夹「${esc(activeFolder.name)}」暂无文件 · 点文件旁的 📁 即可归档进来`:(isLocal?'暂无本机文件 · 所有账户收发的图片与文件都会汇总于此':'当前云端账户暂无文件 · 聊天中收发的媒体将自动保存在本机')}</p></div>`;
  }else if(state.fileViewMode==='grid'){
    body=`<div class="file-grid">${visible.map(f=>{const kind=classifyMobileFile(f),name=esc(f.name),fid=esc(f.fileId||''),fn=folderNameOf(f.folderId),isImg=kind==='img'&&f.data;const media=isImg?`<img src="${esc(f.data)}" alt="${name}" data-action="preview-image">`:(kind==='video'?'🎬':kind==='audio'?'🎙':'📄');return `<article class="file-grid-tile"><div class="file-grid-media">${media}</div><div class="file-grid-meta"><b>${name}</b><small>${esc(f.size||'')}${isLocal?' · '+esc(fileWorkspaceTag(f.workspaceId)):''}</small></div><div class="file-grid-bar"><span>${fn?`<span class="file-folder-tag">📁 ${esc(fn)}</span>`:''}</span><span class="file-card-ops"><button class="file-action" type="button" data-action="move-file-folder" data-file-key="${esc(f.id)}" title="移至文件夹">📁</button>${f.data?`<button class="file-action" type="button" data-action="download-file" data-file-id="${fid}" data-file-name="${name}" aria-label="下载">↓</button>`:''}</span></div></article>`}).join('')}</div>`;
  }else{
    body=`<div class="file-list">${visible.map(f=>{const p=friend(f.session),kind=classifyMobileFile(f),name=esc(f.name),fid=esc(f.fileId||''),fn=folderNameOf(f.folderId),st=String(f.status||'');const iconHtml=kind==='img'&&f.data?`<img class="file-thumb-sm" src="${esc(f.data)}" alt="${name}" data-action="preview-image">`:`<div class="file-icon">${kind==='video'?'🎬':kind==='audio'?'🎙':'⌁'}</div>`;const download=f.data?`<button class="file-action" type="button" data-action="download-file" data-file-id="${fid}" data-file-name="${name}" aria-label="下载">↓</button>`:'',pull=!f.data&&f.fileId&&(st.includes('等待下载')||st.includes('失败'))?`<button class="file-action" type="button" data-action="pull-attachment" data-file-id="${fid}" aria-label="点击下载">↓</button>`:'',share=f.data?`<button class="file-action" type="button" data-action="share-file" data-file-id="${fid}" aria-label="分享">↗</button>`:'';const move=`<button class="file-action" type="button" data-action="move-file-folder" data-file-key="${esc(f.id)}" aria-label="移至文件夹" title="移至文件夹">📁</button>`;const waitCls=st.includes('下载中')||st.includes('暂停')||st.includes('等待下载')?' wait':'';return `<article class="file-card">${iconHtml}<div class="item-main"><div class="item-title">${name}</div><div class="item-sub">${isLocal?`<span class="file-ws-tag">${esc(fileWorkspaceTag(f.workspaceId))}</span>`:''}${fn?`<span class="file-folder-tag">📁 ${esc(fn)}</span>`:''}${st?`<span class="file-status-pill${waitCls}">${esc(st)}</span>`:''}<span>${esc(f.size||'')}</span></div>${mobileFileProgressBar(f)}</div><div class="file-card-ops">${move}${download}${pull}${share}${mobileAttachmentTransferControls(f)}</div></article>`}).join('')}</div>`;
  }
  root.innerHTML=`${toolbar}${filterTabs}${folderBar}${summary}${body}`;
  const fSearch=root.querySelector('#fileSearchInput');
  if(fSearch){
    fSearch.addEventListener('input',()=>{
      const pos=fSearch.selectionStart;
      state.fileQuery=fSearch.value;
      renderFiles();
      const nextInp=document.querySelector('#view-files #fileSearchInput');
      if(nextInp){nextInp.focus();try{nextInp.setSelectionRange(pos,pos);}catch{}}
    });
  }
}

function setModalScrollLock(on){document.body.style.overflow=on?'hidden':''}
function openModal(content){const root=document.getElementById('modalRoot');root.classList.remove('drawer-root','left-slide');root.innerHTML=`<div class="modal" role="dialog" aria-modal="true">${content}</div>`;root.classList.remove('hidden');root.setAttribute('aria-hidden','false');setModalScrollLock(true)}
function closeModal(){if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){window.__cfwF7Modal(null);return;}const root=document.getElementById('modalRoot');if(!root)return;root.classList.add('hidden');root.classList.remove('drawer-root','left-slide');root.innerHTML='';root.setAttribute('aria-hidden','true');setModalScrollLock(false)}
function openAddContact(prefill=null){
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){window.__cfwF7Modal('add-contact',prefill&&typeof prefill==='object'?prefill:{});return;}
  const wss=ensureMobileWorkspaces(),cur=wss[state.activeWsId]||wss.local;
  if(cur.kind==='local'){
    openModal(`<div class="modal-top"><h2>本地账户联系人说明</h2><button class="modal-close" type="button" data-action="close-modal">×</button></div><p>本地账户不连接任何云端注册表，也不会把您的本地昵称上传到服务器。</p><p>如需添加新联系人：请先切换或接入一个云端服务器，在云端通过验证码加为好友，随后在好友资料页点击<b>「加入本地账户」</b>即可升级为本地 P2P 直连好友。</p><button class="modal-primary" type="button" data-action="open-settings">前往云端服务器管理</button>`);
    return;
  }
  openModal(`<div class="modal-top"><h2>添加联系人</h2><button class="modal-close" type="button" data-action="close-modal">×</button></div><div class="mode-grid"><button class="mode-card" type="button" data-action="open-bootstrap"><b>自举</b><span>公开云端昵称</span></button><button class="mode-card" type="button" data-action="open-search"><b>搜索</b><span>搜索当前服务器成员</span></button></div>`);
}
function openBootstrap(){
  const wss=ensureMobileWorkspaces(), cur=wss[state.activeWsId];
  if(!cur||cur.kind!=='cloud'){showToast('请先切换至云端服务器工作区再自举',true);return;}
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){window.__cfwF7Modal('bootstrap');return;}
  const curCloudNick=(cur&&cur.kind==='cloud'&&cur.cloudNick)||'';
  openModal(`<div class="modal-top"><h2>${state.me.bootstrapped?'管理自举':'云端自举'}</h2><button class="modal-close" type="button" data-action="close-modal">×</button></div><form class="modal-form" id="bootstrapForm"><div><label>本服云端昵称（独立马甲，勿与本地一致）</label><input id="bootstrapNick" value="${esc(curCloudNick)}" placeholder="输入本服专用昵称" maxlength="16" required></div><div><label>加好友验证码（选填）</label><input id="bootstrapVc" placeholder="留空表示公开可添加" value="${esc(state.me.vc||'')}"></div><button class="modal-primary" type="submit">${state.me.bootstrapped?'更新公开资料':'保存自举状态'}</button>${state.me.bootstrapped?'<button class="modal-secondary" type="button" data-action="cancel-bootstrap">取消自举</button>':''}</form>`);
}
function openSearch(){
  const wss=ensureMobileWorkspaces(),cur=wss[state.activeWsId]||wss.local;
  state.searchMatches=[];
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){window.__cfwF7Modal('search');return;}
  if(cur.kind==='local'){
    const items=(state.friends||[]).filter(f=>f&&f.real);
    openModal(`<div class="modal-top"><h2>本地联系人查找</h2><button class="modal-close" type="button" data-action="close-modal">×</button></div><p>本地账户仅在已放行进入本机的联系人中查找，不向任何云服务器发请求。</p>${items.length?`<input id="localSearchFilter" placeholder="输入昵称过滤本地联系人…" style="width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:11px;background:var(--card-soft);margin-bottom:8px"><div id="localSearchList" class="search-results">${items.map(f=>`<button class="search-result" type="button" data-chat="${esc(f.id)}" data-local-name="${esc((f.localNick||f.name||'').toLowerCase())}" style="width:100%;text-align:left">${avatar(f)}<div class="item-main"><div class="item-title">${esc(f.localNick||f.name)}</div><small>本地 P2P 信任好友 · 点击进入聊天</small></div></button>`).join('')}</div>`:'<div class="empty">本地账户暂无联系人；可先从云端好友资料页「加入本地账户」</div>'}`);
    const filterInp=document.getElementById('localSearchFilter');
    if(filterInp){
      filterInp.addEventListener('input',()=>{
        const q=filterInp.value.trim().toLowerCase();
        document.querySelectorAll('#localSearchList [data-local-name]').forEach(el=>{
          el.style.display=!q||el.dataset.localName.includes(q)?'':'none';
        });
      });
    }
    return;
  }
  openModal(`<div class="modal-top"><h2>搜索成员</h2><button class="modal-close" type="button" data-action="close-modal">×</button></div><p>输入完整昵称，查询当前「${esc(friendlyServerLabel(API))}」中已自举的成员。</p><form class="modal-form" id="searchForm"><input id="searchNick" placeholder="完整昵称" required><button class="modal-primary" type="submit">搜索当前服务器</button></form><div id="searchResults" class="search-results"></div>`);
}
function normServerKey(u){return String(u||'').trim().replace(/\/+$/,'').toLowerCase()}
function syncCurrentServerRecord(){
  if(!Array.isArray(state.servers))state.servers=[];
  const key=normServerKey(API);if(!key||!state.me.code)return null;
  let rec=state.servers.find(s=>normServerKey(s.url)===key);
  if(!rec){rec={url:API,code:null,credentialCode:null,cloudNick:null,vc:null,bootstrapped:false};state.servers.push(rec);}
  if(state.me.code)rec.code=state.me.code;
  if(state.me.credentialCode)rec.credentialCode=state.me.credentialCode;
  if(state.me.name)rec.cloudNick=state.me.name;
  if(state.me.vc!==undefined)rec.vc=state.me.vc;
  rec.bootstrapped=!!state.me.bootstrapped;
  return rec;
}
function switchMobileServer(targetUrl,{cloudNick='',vc='',registerIfMissing=false}={}){
  const nextUrl=String(targetUrl||'').trim().replace(/\/+$/,'');
  if(!/^https?:\/\//i.test(nextUrl))throw new Error('服务地址需要以 http:// 或 https:// 开头');
  snapshotMobileActiveWorkspace();
  syncCurrentServerRecord();
  API=nextUrl;localStorage.setItem(API_KEY,API);
  if(window.MobileNet){MobileNet.sessionToken=null;MobileNet.sessionExpiresAt=0;MobileNet.setApi?.(API);}
  let target=(state.servers||[]).find(s=>normServerKey(s.url)===normServerKey(nextUrl));
  if(!target){
    // 铁律 1：新建云端服务器记录绝不继承 localNick
    target={url:nextUrl,code:null,credentialCode:null,cloudNick:String(cloudNick||'').trim(),vc:String(vc||'').trim()||null,bootstrapped:false};
    state.servers.push(target);
  }else if(cloudNick){
    target.cloudNick=String(cloudNick).trim();
    if(vc!==undefined)target.vc=String(vc).trim()||null;
  }
  const wss=ensureMobileWorkspaces();
  const cid='cloud:'+normServerKey(nextUrl);
  if(!wss[cid]){
    wss[cid]={id:cid,kind:'cloud',serverUrl:nextUrl,cloudNick:target.cloudNick||'',code:target.code||null,credentialCode:target.credentialCode||null,vc:target.vc||null,bootstrapped:!!target.bootstrapped,space:{sign:'',posts:[]},friends:[],sessions:{}};
  }else if(cloudNick){
    wss[cid].cloudNick=String(cloudNick).trim();
  }
  state.activeWsId=cid;
  state.friends=wss[cid].friends;
  state.sessions=wss[cid].sessions;
  state.me.sign=(wss[cid].space&&wss[cid].space.sign)||'';
  state.me.code=target.code||null;
  state.me.credentialCode=target.credentialCode||null;
  state.me.name=target.cloudNick||'';
  state.me.vc=target.vc||null;
  state.me.bootstrapped=!!target.bootstrapped;
  state.chatId=null;state.contactId=null;window.__mobileReplyTo=null;
  syncMobileWorkspacePeers();
  persist();render();
  if(state.authenticated&&(state.me.code||registerIfMissing))return startMobileNetwork({registerIfMissing:!!registerIfMissing});
  return Promise.resolve(target);
}
async function joinMobileCloudServer(event,opts={}){
  if(event&&event.preventDefault)event.preventDefault();
  const url=String(opts.url??document.getElementById('apiInput')?.value??'').trim().replace(/\/+$/,'');
  const cloudNick=String(opts.cloudNick??document.getElementById('cloudJoinNick')?.value??'').trim();
  const vc=String(opts.vc??document.getElementById('cloudJoinVc')?.value??'').trim();
  const cred=String(opts.cred??document.getElementById('cloudJoinCred')?.value??'').trim();
  const inviteCode=String(opts.inviteCode??document.getElementById('cloudJoinInviteCode')?.value??'').trim();
  const emailTicket=String(opts.emailTicket??document.getElementById('cloudJoinEmailTicket')?.value??'').trim();
  const accessSecret=String(opts.accessSecret??document.getElementById('cloudJoinAccessSecret')?.value??'').trim();
  if(!/^https?:\/\//i.test(url)){showToast('服务地址需要以 https:// 开头',true);return;}
  // P1-6：安卓正式版页面位于 https://appassets.androidplatform.net 且禁止明文流量，提前提示而非静默 Failed to fetch
  if(window.CfwNative&&location.protocol==='https:'&&!/^https:\/\//i.test(url)){
    showToast('安卓正式版仅支持 https:// 安全服务器地址',true);return;
  }
  // 高危封锁三禁之一：禁止新用户加入 30 天全网黑名单服务器
  const blHit=findMobileBlacklistedEntry(url);
  if(blHit){
    showToast(`禁止加入 · ${formatBlacklistBlockMsg(blHit)}`,true);
    return;
  }
  // 陌生（未向大服申请核验结构）服务器：单方面风险提醒 + 主动上报检索/加入情况
  const wallList=(mobileTrustWallState&&mobileTrustWallState.servers)||[];
  const wallRec=wallList.find(s=>s&&s.endpoint&&normServerKey(s.endpoint)===normServerKey(url));
  if(!wallRec||wallRec.status==='unverified'||!wallRec.verifiedStructure){
    reportMobileTrustSighting(url,'join',wallRec?wallRec.nodeId:'');
    const ok=await askMobileConfirm(
      '该服务器当前属于「陌生（未核验）」节点：虽可维持共网转发，但服务器方面未申请大服核验其网络结构与功能件。端到端加密仍保护聊天正文，确定继续接入吗？',
      {title:'陌生服务器提醒',confirmText:'知情并继续接入',cancelText:'取消'}
    );
    if(!ok)return;
  }
  if(cloudNick.length<2||cloudNick.length>16){showToast('请为该云服起一个独立云端昵称（2–16 字符）',true);return;}
  const btn=event?.target?.querySelector?.('button[type="submit"]');
  if(btn){btn.disabled=true;btn.textContent='正在连接并验证…';}
  // P0-2：事务化接入 —— 全部网络请求与自举都成功前，绝不污染当前活跃工作区、state.servers 或关闭弹窗
  const prevApi=MobileNet.api, prevMe=MobileNet.me?{...MobileNet.me}:null, prevTok=MobileNet.sessionToken, prevExp=MobileNet.sessionExpiresAt;
  try{
    const [gateProbe, idProbe]=await Promise.all([
      inspectServerGates(url).catch(()=>null),
      probeMobileServerIdentity(url).catch(()=>null)
    ]);
    if(gateProbe&&gateProbe.coreMode==='shell'){
      throw new Error('该节点为空核挂件（仅提供评分板/外挂框架），不提供聊天账号注册，请从评分板选用聊天服务器');
    }
    // 一服一码自动归并：若目标入口背后的 Ed25519 节点指纹与本地已有云端工作区一致，绝不新建重复工作区，直接合并为同一服的新入口并切过去！
    if(idProbe&&idProbe.verified&&idProbe.serverPubKey&&window.CFWServerIdentity){
      const wssAll=ensureMobileWorkspaces();
      const sameWs=CFWServerIdentity.findWorkspaceByServerPubKey(Object.values(wssAll),idProbe.serverPubKey);
      if(sameWs&&!cred){
        CFWServerIdentity.mergeEndpointIntoWorkspace(sameWs,url,{verifiedPubKey:idProbe.serverPubKey,verifiedFp:idProbe.serverFp,makeActive:true});
        sameWs.serverUrl=url;
        sameWs.serverPubKey=idProbe.serverPubKey;
        sameWs.serverFp=idProbe.serverFp;
        syncMobileWorkspaceServerMeta(sameWs);
        persist();closeModal();
        if(state.activeWsId===sameWs.id){
          API=url;localStorage.setItem(API_KEY,API);
          if(window.MobileNet&&MobileNet.stopServerOnly)MobileNet.stopServerOnly();
          MobileNet.setApi(url);
          render();
          startMobileNetwork({registerIfMissing:false});
        }else{
          switchMobileWorkspace(sameWs.id);
        }
        showToast(`检测到与现有工作区「${sameWs.cloudNick||friendlyServerLabel(url)}」同一节点指纹（${idProbe.serverFp}），已自动合并为该服新入口`);
        return;
      }
    }
    if(!cred&&gateProbe&&gateProbe.encryptedGate&&!accessSecret){
      throw new Error('该服务器为加密核（限制加入），请填写服主发放的入服密钥或签名票据');
    }
    const id=await MobileNet.ensureIdentity();
    let finalCode=null, finalCred=null, finalNick=cloudNick, finalBootstrapped=false;
    const probedAccessMode=(gateProbe&&gateProbe.accessMode==='encrypted')?'encrypted':'open';
    const probedEncryptedGate=Boolean((gateProbe&&gateProbe.encryptedGate)||probedAccessMode==='encrypted');
    if(cred){
      const res=await fetchWithTimeout(`${url}/registry/login`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({nick:cloudNick,credentialCode:cred})});
      const data=await res.json().catch(()=>({}));
      if(!res.ok||!data.ok||!data.code)throw new Error(data.error||`HTTP ${res.status}`);
      finalCode=data.code;
      finalCred=data.credentialCode||cred.toUpperCase();
      finalNick=data.nick||cloudNick;
      finalBootstrapped=!!data.listed;
      MobileNet.setApi(url);
      MobileNet.setMe({code:finalCode,fp:id.fp,pub:id.pub,nick:finalNick,deviceId:id.deviceId});
      await MobileNet.authenticate(true);
      const devRes=await fetchWithTimeout(`${url}/registry/identity`,{method:'POST',headers:{'content-type':'application/json',...MobileNet.authHeaders()},body:JSON.stringify({code:finalCode,fp:id.fp,pub:id.pub,deviceId:id.deviceId,platform:'android',deviceLabel:'我的手机'})});
      const devData=await devRes.json().catch(()=>({}));
      if(!devRes.ok||!devData.ok)throw new Error(devData.error||`HTTP ${devRes.status}`);
      if(devData.code)finalCode=devData.code;
    }else{
      // P0-B：如果本地存有旧 code，先尝试鉴权；鉴权失败（例如服务器已重置或旧号失效）则不带旧 code，干净注册新身份，避免 session authentication required
      const existingRec=(state.servers||[]).find(s=>normServerKey(s.url)===normServerKey(url));
      let reuseCode=undefined,reuseAuth={};
      if(existingRec&&existingRec.code){
        MobileNet.setApi(url);
        MobileNet.setMe({code:existingRec.code,fp:id.fp,pub:id.pub,nick:cloudNick,deviceId:id.deviceId});
        const existingTok=await MobileNet.authenticate(true).catch(()=>null);
        if(existingTok){reuseCode=existingRec.code;reuseAuth={authorization:'Bearer '+existingTok};}
      }
      const idBody={code:reuseCode,fp:id.fp,pub:id.pub,deviceId:id.deviceId,platform:'android',deviceLabel:'我的手机'};
      if(inviteCode)idBody.inviteCode=inviteCode;
      if(emailTicket)idBody.emailTicket=emailTicket;
      if(accessSecret){
        const MC=getMobileMC();
        if(!MC||typeof MC.buildEncryptedAccessPayload!=='function')throw new Error('加密核认证模块未就绪');
        const encRes=await MC.buildEncryptedAccessPayload(url,id.pub,accessSecret,{fetchImpl:modFetchImpl});
        if(!encRes||!encRes.ok)throw new Error((encRes&&encRes.error)||'获取加密核挑战失败');
        Object.assign(idBody,encRes.payload||{});
      }
      const idRes=await fetchWithTimeout(`${url}/registry/identity`,{method:'POST',headers:{'content-type':'application/json',...reuseAuth},body:JSON.stringify(idBody)});
      const idData=await idRes.json().catch(()=>({}));
      if(!idRes.ok||!idData.ok||!idData.code)throw new Error(idData.error||`HTTP ${idRes.status}`);
      finalCode=idData.code;
      finalCred=idData.credentialCode||existingRec?.credentialCode||null;
      MobileNet.setApi(url);
      MobileNet.setMe({code:finalCode,fp:id.fp,pub:id.pub,nick:cloudNick,deviceId:id.deviceId});
      const tok=await MobileNet.authenticate(true);
      if(!tok)throw new Error('会话鉴权失败，请重试');
      const bootRes=await fetchWithTimeout(`${url}/registry/bootstrap`,{method:'POST',headers:{'content-type':'application/json',...MobileNet.authHeaders()},body:JSON.stringify({code:finalCode,nick:cloudNick,vc})});
      const boot=await bootRes.json().catch(()=>({}));
      if(!bootRes.ok||!boot.ok){
        throw new Error(boot.error==='nick already in use'?'这个云端昵称已被占用，请换一个独立马甲':(boot.error||`自举失败 HTTP ${bootRes.status}`));
      }
      finalBootstrapped=true;
    }
    // 全部校验通过，原子提交工作区并切换连接（保留刚刚签发的有效 sessionToken，免重复鉴权往返）
    const freshTok=MobileNet.sessionToken, freshExp=MobileNet.sessionExpiresAt;
    snapshotMobileActiveWorkspace();
    if(typeof mobileHeartbeatTimer!=='undefined'&&mobileHeartbeatTimer){clearInterval(mobileHeartbeatTimer);mobileHeartbeatTimer=null;}
    if(typeof mobilePresenceTimer!=='undefined'&&mobilePresenceTimer){clearInterval(mobilePresenceTimer);mobilePresenceTimer=null;}
    if(window.MobileNet&&MobileNet.stopServerOnly)MobileNet.stopServerOnly();
    API=url;localStorage.setItem(API_KEY,API);
    if(!Array.isArray(state.servers))state.servers=[];
    let rec=state.servers.find(s=>normServerKey(s.url)===normServerKey(url));
    if(!rec){rec={url};state.servers.push(rec);}
    rec.code=finalCode;rec.credentialCode=finalCred;rec.cloudNick=finalNick;rec.vc=vc||null;rec.bootstrapped=finalBootstrapped;rec.accessMode=probedAccessMode;rec.encryptedGate=probedEncryptedGate;
    const wss=ensureMobileWorkspaces(),cid='cloud:'+normServerKey(url);
    const verifiedPub=(idProbe&&idProbe.verified&&idProbe.serverPubKey)||'';
    const verifiedFp=(idProbe&&idProbe.verified&&idProbe.serverFp)||'';
    const mergedEps=(window.CFWServerIdentity?CFWServerIdentity.normalizeWorkspaceEndpoints({url,endpoints:[url,...((idProbe&&idProbe.endpoints)||[])]}):{endpoints:[url],endpointStates:{}});
    if(!wss[cid]){
      wss[cid]={id:cid,kind:'cloud',serverUrl:url,serverPubKey:verifiedPub,serverFp:verifiedFp,endpoints:mergedEps.endpoints,endpointStates:mergedEps.endpointStates,cloudNick:finalNick,code:finalCode,credentialCode:finalCred,vc:vc||null,bootstrapped:finalBootstrapped,accessMode:probedAccessMode,encryptedGate:probedEncryptedGate,space:{sign:'',posts:[]},friends:[],sessions:{}};
    }else{
      wss[cid].serverUrl=url;wss[cid].code=finalCode;wss[cid].credentialCode=finalCred;wss[cid].cloudNick=finalNick;wss[cid].vc=vc||null;wss[cid].bootstrapped=finalBootstrapped;wss[cid].accessMode=probedAccessMode;wss[cid].encryptedGate=probedEncryptedGate;
      if(verifiedPub)wss[cid].serverPubKey=verifiedPub;
      if(verifiedFp)wss[cid].serverFp=verifiedFp;
      wss[cid].endpoints=mergedEps.endpoints;
      wss[cid].endpointStates=mergedEps.endpointStates;
    }
    if(window.CFWServerIdentity)CFWServerIdentity.recordEndpointHealth(wss[cid],url,{ok:true});
    syncMobileWorkspaceServerMeta(wss[cid]);
    state.activeWsId=cid;
    state.friends=wss[cid].friends;
    state.sessions=wss[cid].sessions;
    state.me.sign=(wss[cid].space&&wss[cid].space.sign)||'';
    state.me.fp=id.fp;state.me.pub=id.pub;state.me.deviceId=id.deviceId;
    state.me.code=finalCode;state.me.credentialCode=finalCred;state.me.name=finalNick;state.me.vc=vc||null;state.me.bootstrapped=finalBootstrapped;
    state.chatId=null;state.contactId=null;state.spaceId='me';state.fileFilter='all';window.__mobileReplyTo=null;
    wireMobileNetHooks();
  try{consumePendingMobileMarkRead();consumePendingMobileQuickReply();}catch(_){}
    syncMobileWorkspacePeers();
    MobileNet.setApi(API);
    MobileNet.setMe({code:finalCode,fp:id.fp,pub:id.pub,nick:finalNick,deviceId:id.deviceId,platform:'android',deviceLabel:'我的手机'});
    MobileNet.sessionToken=freshTok;MobileNet.sessionExpiresAt=freshExp;
    MobileNet.init({code:finalCode,fp:id.fp,pub:id.pub,nick:finalNick,deviceId:id.deviceId,platform:'android',deviceLabel:'我的手机'});
    wrapMobileSocketsForGroupFanout();
    refreshMobileModManifest(url,true).then(()=>{syncAllActiveGroupLedgers().catch(()=>{});}).catch(()=>{});
    restartMobileHeartbeat();
    restartMobilePresencePoll();
    setTimeout(()=>flushAllMobileOutbox({force:true}),500);
    syncOwnDeviceSessions().catch(()=>{});
    persist();closeModal();render();
    showToast(cred?`已登录「${friendlyServerLabel(url)} · ${finalNick}」`:`已接入「${friendlyServerLabel(url)}」并注册独立马甲「${finalNick}」`);
  }catch(err){
    // 失败时还原 MobileNet 临时状态，保留弹窗与原工作区，绝不产生坏账号
    if(prevApi)MobileNet.setApi(prevApi);
    if(prevMe)MobileNet.me=prevMe;
    MobileNet.sessionToken=prevTok;MobileNet.sessionExpiresAt=prevExp;
    if(btn){btn.disabled=false;btn.textContent='注册 / 登录并接入此云服';}
    showToast(`接入失败：${formatNetworkError(err,url)}`,true);
  }
}
function openSettings(tab=null){
  syncCurrentServerRecord();
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){window.__cfwF7Modal('settings',tab?{tab:String(tab)}:{});return;}
  const list=(state.servers||[]).filter(s=>s&&s.code&&s.cloudNick).map(s=>{
    const cid='cloud:'+normServerKey(s.url);
    const isCur=state.activeWsId===cid;
    return `<div class="info-row"><span><b>${esc(s.cloudNick)}</b><br><small>${esc(friendlyServerLabel(s.url))}${s.bootstrapped?' · 已自举':''}</small></span>${isCur?'<span>当前</span>':`<button class="modal-secondary" type="button" data-action="switch-ws" data-ws-id="${esc(cid)}" style="width:auto;padding:4px 10px">切换</button>`}</div>`;
  }).join('');
  const curTheme=getMobileTheme();
  // 铁律 3：新增云端服务器表单必须空白独立，绝不预填 localNick
  openModal(`<div class="modal-top"><h2>服务器与全局设置</h2><button class="modal-close" type="button" data-action="close-modal">×</button></div><div class="theme-toggle-row"><button class="theme-pill-btn${curTheme==='paper'?' active':''}" type="button" data-action="set-theme" data-theme="paper">☀ 纸白 · 日间</button><button class="theme-pill-btn${curTheme==='deep'?' active':''}" type="button" data-action="set-theme" data-theme="deep">🌙 深海 · 夜航</button></div>${list?`<div class="info-list">${list}</div>`:''}<div style="margin:10px 0 6px;font-size:11.5px;color:var(--muted)">填写自建服务器 https:// 地址，或扫描 cfw://join 二维码一键接入</div><form class="modal-form" id="settingsForm"><label>服务器地址（仅支持 https://）</label><input id="apiInput" value="" placeholder="https://..." inputmode="url" required><label>本服独立云端昵称（必填，不复用本地自称）</label><input id="cloudJoinNick" value="" minlength="2" maxlength="16" placeholder="为该服务器另起一个云端马甲" required><label>加好友验证码（新注册选填）</label><input id="cloudJoinVc" value="" placeholder="留空表示公开可添加"><label>12 位节点指纹凭证（仅登录已有账号时填写）</label><input id="cloudJoinCred" value="" placeholder="新注册留空；登录已有号填 CFW..."><button class="modal-primary" type="submit">注册 / 登录并接入此云服</button></form><div style="display:flex;gap:8px;margin-top:12px;padding-top:12px;border-top:1px solid var(--line)"><button class="modal-secondary" type="button" data-action="open-local-backup" style="font-size:11px">📦 本地迁移包</button><button class="modal-secondary" type="button" data-action="account-switch" style="font-size:11px">⇄ 多本地账户</button></div>`);
}
function openCloudJoin(prefillUrl='',returnTo=null,extra=null){
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){
    window.__cfwF7Modal('cloud-join',{
      prefillUrl:String(prefillUrl||''),
      prefillName:String((extra&&extra.name)||''),
      prefillInvite:String((extra&&extra.invite)||''),
      prefillAccessSecret:String((extra&&(extra.ticket||extra.key||extra.accessSecret))||''),
      returnTo:returnTo||null
    });
    return;
  }
  openSettings();
}
function openServerDetail(url,returnTo='settings'){
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){window.__cfwF7Modal('server-detail',{url:String(url||''),returnTo:returnTo||null});return;}
  openSettings();
}
function openContactProfile(contactId,returnTo=null){
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){window.__cfwF7Modal('contact-profile',{contactId:String(contactId||''),returnTo:returnTo||null});return;}
  state.contactId=contactId;setPage('contacts');
}
function openSpaceCompose(){
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){window.__cfwF7Modal('space-compose');return;}
}
function openSpaceProfile(){
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){window.__cfwF7Modal('space-profile');return;}
}
async function ensureProviderActive(url,actionLabel){
  const cid='cloud:'+normServerKey(url);
  if(state.activeWsId===cid)return true;
  const ok=await askMobileConfirm(`管理「${friendlyServerLabel(url)}」的${actionLabel}需要先切换至此服务器工作区，是否现在切换？`,{title:'切换工作区',confirmText:'切换并继续'});
  if(!ok)return false;
  switchMobileWorkspace(cid);
  return true;
}
async function openCloudProviderBootstrap(url){
  if(!(await ensureProviderActive(url,'云端名片与公开自举')))return;
  openBootstrap();
}
async function openCloudProviderDevices(url){
  if(!(await ensureProviderActive(url,'设备管理')))return;
  openDevices();
}
async function openCloudProviderDiagnostics(url){
  if(!(await ensureProviderActive(url,'连接诊断')))return;
  openDiagnostics();
}
function displayRouteId(code){
  const digits=String(code||'').replace(/\s+/g,'');
  if(/^[1-9]\d{6,}$/.test(digits)){
    const head=digits.slice(0,-6),tail=digits.slice(-6);
    return `${head} ${tail.slice(0,3)} ${tail.slice(3)}`;
  }
  return String(code||'');
}
function openCurrentAccountSettings(returnTo=null){
  const wss=ensureMobileWorkspaces(),cur=wss[state.activeWsId]||wss.local;
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){
    if(cur.kind==='cloud')window.__cfwF7Modal('server-detail',{url:cur.serverUrl||API,returnTo:returnTo||null});
    else window.__cfwF7Modal('local-identity',{returnTo:returnTo||null});
    return;
  }
  const routeText=state.me.code?('路由号 '+displayRouteId(state.me.code)):'仅本地身份（未连云端）';
  const credButton=state.me.credentialCode?`<button class="modal-secondary" type="button" data-action="copy-cred-code">🔑 复制 12 位节点指纹凭证：${esc(state.me.credentialCode)}</button>`:'';
  const removeCloudBtn=cur.kind==='cloud'?`<button class="modal-secondary" type="button" data-action="remove-cloud-ws" data-ws-id="${esc(cur.id)}" style="color:var(--danger)">🗑 移除此云端服务器账户</button>`:'';
  openModal(`<div class="modal-top"><h2>${cur.kind==='local'?'本地账户设置':'当前云端账户设置'}</h2><button class="modal-close" type="button" data-action="close-modal">×</button></div><p>${esc(routeText)} · 指纹 ${esc(state.me.fp||'—')}</p><div style="display:flex;flex-direction:column;gap:8px">${credButton}${cur.kind==='cloud'?'<button class="modal-secondary" type="button" data-action="open-bootstrap">✎ 修改云端昵称与自举验证码</button><button class="modal-secondary" type="button" data-action="open-devices">▣ 设备管理（2+2 槽位）</button><button class="modal-secondary" type="button" data-action="open-diagnostics">⌁ 连接诊断</button>':''}${removeCloudBtn}<button class="modal-secondary" type="button" data-action="open-local-backup">📦 本地密码迁移包（导出 / 离线导入）</button><button class="modal-secondary" type="button" data-action="account-switch">⇄ 本机多本地账户隔离</button></div>`);
}
function openAccountDrawer(){
  if(!state.authenticated){showToast('请先创建或导入本地身份');return;}
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){window.__cfwF7Modal('account-drawer');return;}
  const root=document.getElementById('modalRoot');
  const wss=ensureMobileWorkspaces(),cur=wss[state.activeWsId]||wss.local;
  const others=Object.values(wss).filter(w=>w.id!==state.activeWsId);
  root.classList.add('drawer-root','left-slide');root.classList.remove('hidden');root.setAttribute('aria-hidden','false');setModalScrollLock(true);
  const curName=cur.kind==='local'?(state.me.localNick||state.me.name||'我的本地账户'):(cur.cloudNick||friendlyServerLabel(cur.serverUrl));
  const curSub=cur.kind==='local'?'当前本地账号 · 点击进入设置':`${friendlyServerLabel(cur.serverUrl)} · 点击进入设置`;
  const otherRows=others.map(w=>{
    const name=w.kind==='local'?(state.me.localNick||state.me.name||'我的本地账户'):(w.cloudNick||friendlyServerLabel(w.serverUrl));
    const sub=w.kind==='local'?'本地账户 · 仅 P2P 直连 · 全机文件':`${friendlyServerLabel(w.serverUrl)} · 仅中继 · 点击切换`;
    const wsUnread=Object.values(w.sessions||{}).reduce((sum,s)=>sum+(Number(s&&s.unread)||0),0);
    return `<button class="sidebar-other-card" type="button" data-action="switch-ws" data-ws-id="${esc(w.id)}"><span class="mobile-av-lg${w.kind==='cloud'?' cloud-av':''}">${w.kind==='local'?'🐳':esc(initials(name))}</span><span class="mobile-head-meta"><strong>${esc(name)}</strong><small>${esc(sub)}</small></span>${wsUnread?`<span class="ws-drawer-badge">${wsUnread>99?'99+':wsUnread}</span>`:''}</button>`;
  }).join('');
  const isDeep=getMobileTheme()==='deep';
  root.innerHTML=`<aside class="drawer left-sidebar" role="dialog" aria-modal="true"><div style="display:flex;justify-content:space-between;align-items:center"><strong style="font-size:13px;color:var(--muted)">当前账号（点击进设置）</strong><button class="modal-close" type="button" data-action="close-modal">×</button></div><button class="sidebar-cur-card" type="button" data-action="open-cur-acct-settings"><span class="mobile-av-lg${cur.kind==='cloud'?' cloud-av':''}">${cur.kind==='local'?'🐳':esc(initials(curName))}</span><span class="mobile-head-meta"><strong>${esc(curName)}</strong><small>${esc(curSub)}</small></span></button><div class="sidebar-sep"></div><strong style="font-size:13px;color:var(--muted)">其它账号（点击快速切换）</strong><div style="flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:8px">${otherRows||'<div class="empty">暂无其它云端账号</div>'}<button class="modal-secondary" type="button" data-action="open-settings">＋ 接入新服务器注册云端账号</button></div><div class="sidebar-sep"></div><button class="modal-secondary" type="button" data-action="toggle-theme">${isDeep?'☀ 切换为纸白 · 日间主题':'🌙 切换为深海 · 夜航主题'}</button></aside>`;
}
function deviceSeenText(value){const stamp=Number(value||0);if(!stamp)return '未上报';const age=Math.max(0,Date.now()-stamp);if(age<65000)return '现在在线';if(age<3600000)return Math.floor(age/60000)+' 分钟前';if(age<86400000)return Math.floor(age/3600000)+' 小时前';return Math.floor(age/86400000)+' 天前'}
function renderMobileDevices(devices){
  const box=document.getElementById('mobileDeviceList');if(!box)return;
  if(!devices.length){box.innerHTML='<div class="empty">服务器还没有登记其他设备</div>';return}
  box.innerHTML=devices.map(device=>{const current=device.id===state.me.deviceId,platform=device.platform==='android'?'Android':'Windows';return `<div class="device-item"><div class="device-item-main"><b>${esc(device.label||platform)}${current?' · 当前':''}</b><small>${platform} · ${esc(device.id)} · ${deviceSeenText(device.lastSeen)}</small></div><div class="device-item-actions"><button type="button" data-device-rename="${esc(device.id)}">重命名</button>${current?'':'<button type="button" class="danger" data-device-revoke="'+esc(device.id)+'">撤销</button>'}</div></div>`}).join('');
  box.querySelectorAll('[data-device-rename]').forEach(button=>button.addEventListener('click',()=>renameMobileDevice(button.dataset.deviceRename)));
  box.querySelectorAll('[data-device-revoke]').forEach(button=>button.addEventListener('click',()=>revokeMobileDevice(button.dataset.deviceRevoke)));
}
async function refreshMobileDevices(){
  const box=document.getElementById('mobileDeviceList');if(!box||!state.me.code)return;
  box.innerHTML='<div class="empty">正在读取设备…</div>';
  try{const response=await mobFetch(`${API}/registry/devices?code=${encodeURIComponent(state.me.code)}`),data=await response.json();if(!response.ok||!data.ok)throw new Error(data.error||`HTTP ${response.status}`);renderMobileDevices(Array.isArray(data.devices)?data.devices:[])}catch(error){box.innerHTML='<div class="empty">读取设备失败：'+esc(error.message)+'</div>'}
}
function openDevices(){
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){window.__cfwF7Modal('devices');return;}
  openModal(`<div class="modal-top"><h2>设备管理</h2><button class="modal-close" type="button" data-action="close-modal">×</button></div><p>同一账号最多登录 2 台 Windows 和 2 台 Android。撤销后设备下次上线需要重新登记。</p><div id="mobileDeviceList" class="device-list-mobile"><div class="empty">正在读取设备…</div></div><button class="modal-secondary" type="button" data-action="refresh-devices">刷新设备</button>`);
  refreshMobileDevices();
}
async function renameMobileDevice(id){
  const next=await askMobilePrompt('设备名称','我的设备',{placeholder:'输入新设备名称'});if(next===null)return;
  const label=next.trim();if(!label){showToast('设备名称不能为空',true);return}
  try{const response=await mobFetch(`${API}/registry/devices/rename`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code:state.me.code,deviceId:id,deviceLabel:label})}),data=await response.json();if(!response.ok||!data.ok)throw new Error(data.error||`HTTP ${response.status}`);await refreshMobileDevices();await syncOwnDeviceSessions();showToast('设备名称已更新')}catch(error){showToast(`设备重命名失败：${error.message}`,true)}
}
async function revokeMobileDevice(id){
  if(id===state.me.deviceId){showToast('当前设备不能在本机撤销',true);return}
  if(!(await askMobileConfirm('撤销此设备？它下次上线需要重新登记。',{title:'撤销设备',confirmText:'撤销',danger:true})))return;
  try{const response=await mobFetch(`${API}/registry/devices/revoke`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code:state.me.code,deviceId:id})}),data=await response.json();if(!response.ok||!data.ok)throw new Error(data.error||`HTTP ${response.status}`);await refreshMobileDevices();await syncOwnDeviceSessions();showToast('设备已撤销')}catch(error){showToast(`设备撤销失败：${error.message}`,true)}
}
function socketState(socket){return !socket?'未启动':(['CONNECTING','OPEN','CLOSING','CLOSED'][socket.readyState]||'未知')}
function openDiagnostics(){
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){window.__cfwF7Modal('diagnostics');return;}
  const peers=Object.entries(window.MobileNet?.peers||{}),signal=socketState(window.MobileNet?.signalWs),relay=socketState(window.MobileNet?.relayWs);
  openModal(`<div class="modal-top"><h2>连接诊断</h2><button class="modal-close" type="button" data-action="close-modal">×</button></div><p>用于真机联测排查。消息仍保持端到端加密，下面只显示连接状态。</p><div class="info-list"><div class="info-row"><span>信令 WebSocket</span><span>${esc(signal)}</span></div><div class="info-row"><span>中转 WebSocket</span><span>${esc(relay)}</span></div><div class="info-row"><span>网络</span><span>${navigator.onLine?'在线':'离线'}</span></div></div><div class="section-label">联系人连接</div>${peers.length?`<div class="info-list">${peers.map(([fp,p])=>`<div class="info-row"><span>${esc(fp)}</span><span>${esc(p.dc?.readyState==='open'?'P2P 直连':p.status==='relay'?'服务器中转':p.pc?.connectionState||p.status||'等待')}</span></div>`).join('')}</div>`:'<div class="empty">还没有建立联系人连接</div>'}<button class="modal-primary" type="button" data-action="resume-network">重新连接</button>`);
}
function openLocalBackup(initialTab='export'){
  const tab=initialTab==='import'?'import':'export';
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){window.__cfwF7Modal('local-backup',{tab});return;}
  openModal(`<div class="modal-top"><h2>本地密码迁移包</h2><button class="modal-close" type="button" data-action="close-modal">×</button></div><p>本地密码绝不发往服务器。导出文件含 X25519 私钥、指纹与好友列表，可在 Windows 与 Android 之间离线互导。</p><form class="modal-form" id="mobileBackupExportForm"><label>导出加密密码（至少 8 位）</label><input id="mobBackupExportPwd" type="password" minlength="8" placeholder="输入本地密码" required><button class="modal-primary" type="submit">导出迁移包（.cfwbackup.json）</button></form><hr style="border:none;border-top:1px solid var(--line);margin:14px 0"><form class="modal-form" id="mobileBackupImportForm"><label>导入迁移包文件</label><input id="mobBackupImportFile" type="file" accept=".json,.cfwbackup,application/json" required><label>导出时的本地密码</label><input id="mobBackupImportPwd" type="password" minlength="8" placeholder="输入本地密码" required><button class="modal-secondary" type="submit">离线导入并还原身份</button></form>`);
}
async function exportMobileLocalBackup(event){
  event.preventDefault();
  const pwd=document.getElementById('mobBackupExportPwd')?.value||'';
  if(pwd.length<8){showToast('本地密码至少需要 8 位',true);return}
  try{
    snapshotMobileActiveWorkspace();
    const wss=ensureMobileWorkspaces();
    const localWs=wss.local||{};
    const localFriends=(localWs.friends||[]).filter(f=>f&&f.real&&!f.selfDevice);
    // P1-3：严格只导出 localNick、本地信任好友与全部有效云端服务器清单；v2 额外携带本机历史。
    const includeHistory = typeof document==='undefined'
      ? true
      : (document.getElementById('mobBackupIncludeHistory')?.checked !== false); // 默认开启
    const MAX_MEDIA_CHARS = 256 * 1024; // >256KB 的 raw data URL 剥离，防大对象内存溢出
    let chats = [];
    let groups = [];
    if (includeHistory) {
      const localSessions = localWs.sessions || {};
      // 与桌面端 v2 字段形状一致：chats = { sid: messages[] }
      chats = Object.entries(localSessions).reduce((acc, [sid, s]) => {
        acc[sid] = (Array.isArray(s && s.messages) ? s.messages : []).map(m => {
          const copy = { ...(m || {}) };
          ['img', 'fileData', 'audio', 'dataUrl'].forEach(k => {
            if (typeof copy[k] === 'string' && copy[k].length > MAX_MEDIA_CHARS) delete copy[k];
          });
          if (copy.attachment && typeof copy.attachment.dataUrl === 'string' && copy.attachment.dataUrl.length > MAX_MEDIA_CHARS) {
            const att = { ...copy.attachment };
            delete att.dataUrl;
            copy.attachment = att;
          }
          return copy;
        });
        return acc;
      }, {});
      groups = (localWs.friends || []).filter(f => f && f.group).map(g => ({
        id: g.id,
        groupId: g.groupId || g.id,
        name: g.name || '',
        members: Array.isArray(g.members) ? g.members : [],
        vc: g.vc || ''
      }));
    }
    const extra={
      localNick:state.me.localNick||'',
      friends:localFriends.map(f=>({name:f.localNick||f.name,fp:f.fp,code:f.code,pub:f.pub,sign:f.sign||''})),
      servers:(state.servers||[]).filter(s=>s&&s.url&&s.code).map(s=>({name:friendlyServerLabel(s.url),url:s.url,cloudNick:s.cloudNick||'',code:s.code,credentialCode:s.credentialCode||null})),
      includeHistory
    };
    // 仅当开关开启（或确有历史数据）才携带 v2 字段；关闭时严格输出 v1 字节格式。
    if(includeHistory){
      extra.chats=chats;
      extra.groups=groups;
      // 与桌面端 v2 一致：{ key: {fp?, cloudNick?, name?, at?} }
      extra.blockedPeers=(Array.isArray(state.blockedPeers)?state.blockedPeers:[]).reduce((acc,b)=>{
        if(!b)return acc;
        const key=String(b.fp||b.cloudNick||b.name||'');
        if(key)acc[key]={...(acc[key]||{}),...b};
        return acc;
      },{});
    }
    const pkg=await MobileNet.exportLocalBackup(pwd,extra);
    const json=JSON.stringify(pkg,null,2);
    const filename=`cfw-backup-${(state.me.localNick||'identity').replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g,'_')}.cfwbackup.json`;
    if(window.CfwNative&&typeof window.CfwNative.saveDownload==='function'){
      const b64=btoa(unescape(encodeURIComponent(json)));
      const savedPath=window.CfwNative.saveDownload(filename,'application/json',b64);
      if(savedPath){closeModal();showToast(`迁移包已保存到 ${savedPath}`);return}
    }
    const blob=new Blob([json],{type:'application/json'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');a.href=url;a.download=filename;a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    closeModal();showToast('本地加密迁移包已导出（密码未离开本机）');
  }catch(error){showToast(`导出失败：${error.message}`,true)}
}
async function importMobileLocalBackup(event){
  event.preventDefault();
  const file=document.getElementById('mobBackupImportFile')?.files?.[0];
  const pwd=document.getElementById('mobBackupImportPwd')?.value||'';
  if(!file){showToast('请先选择迁移包文件',true);return}
  if(pwd.length<8){showToast('本地密码至少需要 8 位',true);return}
  try{
    const text=await file.text();
    const res=await MobileNet.importLocalBackup(text,pwd);
    const restoredNick=res.localNick||state.me.localNick||'本地账户';
    snapshotMobileActiveWorkspace();
    const wss=ensureMobileWorkspaces();
    state.me={...state.me,fp:res.identity.fp,pub:res.identity.pub,deviceId:res.identity.deviceId,name:restoredNick,localNick:restoredNick,code:null,credentialCode:null,bootstrapped:false};
    state.authenticated=true;
    state.activeWsId='local';
    if(Array.isArray(res.servers)){
      res.servers.forEach(sv=>{
        if(!sv||!sv.url||!sv.code)return;
        const hit=(state.servers||[]).find(x=>normServerKey(x.url)===normServerKey(sv.url));
        if(hit){hit.code=sv.code;if(sv.credentialCode)hit.credentialCode=sv.credentialCode;if(sv.cloudNick)hit.cloudNick=sv.cloudNick;}
        else state.servers.push({url:sv.url,code:sv.code,credentialCode:sv.credentialCode||null,cloudNick:sv.cloudNick||'',vc:null,bootstrapped:false});
      });
    }
    const localWs=wss.local;
    localWs.name=restoredNick;
    localWs.friends=Array.isArray(localWs.friends)?localWs.friends:[];
    localWs.sessions=localWs.sessions||{};
    if(Array.isArray(res.friends)){
      res.friends.forEach(fr=>{
        if(!fr||!fr.fp||localWs.friends.some(x=>x.fp===fr.fp))return;
        const id='remote-'+String(fr.fp).replace(/[^A-Z0-9]/gi,'').slice(0,20);
        localWs.friends.push({id,name:fr.name||'好友',localNick:fr.name||'好友',localExchanged:true,online:false,mode:'等待对方上线',sign:fr.sign||'已从本地迁移包还原',fp:fr.fp,code:fr.code||null,pub:fr.pub||null,whale:true,real:true,space:{sign:'（对方未设置）',posts:[]}});
        if(!localWs.sessions[id])localWs.sessions[id]={unread:0,last:'已从迁移包还原',time:nowTime(),messages:[]};
      });
    }
    if(res.version===2){
      // v2：额外恢复本机聊天记录、群聊名册与纯本地黑名单。
      // 兼容 v2 的两种形状：{sid: messages[]}（与桌面端一致）或 [{id,messages}]。
      const chatMap=Array.isArray(res.chats)
        ? res.chats.reduce((acc,c)=>{if(c&&c.id)acc[c.id]=Array.isArray(c.messages)?c.messages:[];return acc;},{})
        : (res.chats&&typeof res.chats==='object'?res.chats:{});
      Object.entries(chatMap).forEach(([sid,msgs])=>{
        const list=Array.isArray(msgs)?msgs:[];
        const prev=localWs.sessions[sid]||{unread:0,last:'已从迁移包还原',time:nowTime(),lastTs:Date.now(),messages:[]};
        localWs.sessions[sid]={...prev,messages:list.length?list:(prev.messages||[])};
      });
      if(Array.isArray(res.groups)){
        localWs.friends=localWs.friends||[];
        res.groups.forEach(g=>{
          if(!g||(!g.id&&!g.groupId))return;
          const key=String(g.id||g.groupId);
          const hit=localWs.friends.find(x=>x&&(x.id===key||(x.groupId&&String(x.groupId)===key)));
          if(hit){hit.name=g.name||hit.name||'';hit.members=Array.isArray(g.members)?g.members:(hit.members||[]);if(g.vc)hit.vc=g.vc;}
          else localWs.friends.push({id:'group-'+key.replace(/[^A-Za-z0-9]/g,'').slice(0,24),groupId:g.groupId||g.id,name:g.name||'加密群聊',group:true,members:Array.isArray(g.members)?g.members:[],vc:g.vc||'',online:false,real:false,whale:true,fp:g.groupId||g.id,mode:'主持人同步模式 · 端到端加密',space:{sign:'',posts:[]}});
        });
      }
      // blockedPeers 兼容对象（桌面端 v2）与数组两种形状。
      const blockedList=Array.isArray(res.blockedPeers)
        ? res.blockedPeers
        : Object.entries(res.blockedPeers||{}).map(([key,val])=>val&&typeof val==='object'
            ? {...val,fp:val.fp||key,cloudNick:val.cloudNick||val.name||'',name:val.name||val.cloudNick||key}
            : {fp:'',cloudNick:key,name:key,at:Date.now()});
      if(blockedList.length){
        state.blockedPeers=Array.isArray(state.blockedPeers)?state.blockedPeers:[];
        blockedList.forEach(b=>{
          if(!b||(!b.fp&&!b.cloudNick&&!b.name))return;
          const hit=state.blockedPeers.find(x=>x&&((b.fp&&x.fp===b.fp)||(b.cloudNick&&x.cloudNick===b.cloudNick)||(b.name&&x.name===b.name)));
          if(!hit)state.blockedPeers.unshift({fp:String(b.fp||''),cloudNick:String(b.cloudNick||b.name||''),name:String(b.name||b.cloudNick||''),at:Number(b.at)||Date.now()});
        });
      }
    }
    state.friends=localWs.friends;
    state.sessions=localWs.sessions;
    if(window.MobileNet){MobileNet.keys={};MobileNet.sessionToken=null;MobileNet.sessionExpiresAt=0;}
    ensureMobileWorkspaces();
    persistNow();closeModal();render();
    showToast(res.version===2
      ? `已离线还原本机完整迁移包 v2（含聊天记录 / 群名册 / 黑名单，指纹 ${state.me.fp}）`
      : `已离线还原本地身份（指纹 ${state.me.fp}）`);
  }catch(error){showToast(`导入失败：${error.message}`,true)}
}
function openRecovery(){
  openLocalBackup();
}
async function saveRecovery(event){
  event.preventDefault();
  showToast('本产品本地密码永不上云，请使用「本地密码迁移包」备份与跨设备恢复',true);
  openLocalBackup();
}
function resetLocalData(){
  window.MobileNet?.stop?.();
  window.MobileNet?.clearPeers?.();
  window.MobileNet?.clearIdentityStorage?.();
  if(window.MobileNet){MobileNet.sessionToken=null;MobileNet.sessionExpiresAt=0;}
  mobileVaultDelete(STATE_KEY);mobileVaultDelete(FP_KEY);
  state.workspaces=null;state.activeWsId='local';state.outbox=[];
  state.authenticated=false;state.me={name:'',localNick:'',sign:'',code:null,credentialCode:null,vc:null,pub:null,deviceId:null,whale:true,bootstrapped:false,fp:localFingerprint()};state.servers=[];state.friends=[];state.sessions={};state.files=[];closeModal();render();showToast('当前本地账户数据已清除');
}
function switchMobileAccount(targetId){
  const reg=readAccountRegistry();
  if(!reg.accounts.some(a=>a.id===targetId))return;
  persistNow();
  window.MobileNet?.stop?.();
  try{sessionStorage.setItem('cfw_acct_chosen_session','1');}catch(_){}
  reg.activeId=targetId;
  saveAccountRegistry(reg);
  location.reload();
}
function evaluateMobileLaunchChooser(){
  const reg=readAccountRegistry();
  const accts=(reg.accounts||[]).filter(a=>a&&a.id);
  let chosenAlready=false;
  try{chosenAlready=sessionStorage.getItem('cfw_acct_chosen_session')==='1';}catch(_){}
  if(chosenAlready){state.accountChooserOpen=false;return;}
  const othersInitialized=accts.filter(a=>a.id!==activeAccountId&&(a.nick||a.fp));
  // 1 个账号直接登入；有 ≥2 个本地账户（或当前槽位为空但本机已有其他已初始化账户）时，启动弹出账户选择器直接登入
  if(accts.length>=2||(!state.authenticated&&othersInitialized.length>=1)){
    state.accountChooserOpen=true;
  }else{
    state.accountChooserOpen=false;
  }
}
function selectLaunchAccount(targetId){
  try{sessionStorage.setItem('cfw_acct_chosen_session','1');}catch(_){}
  if(!targetId||targetId===activeAccountId){
    state.accountChooserOpen=false;
    notifyF7('account-chooser');
    try{consumePendingMobileShare();}catch(_){}
    return;
  }
  switchMobileAccount(targetId);
}
function dismissAccountChooser(){
  try{sessionStorage.setItem('cfw_acct_chosen_session','1');}catch(_){}
  state.accountChooserOpen=false;
  notifyF7('account-chooser');
  try{consumePendingMobileShare();}catch(_){}
}
async function createMobileAccount(){
  const label=await askMobilePrompt('新建本地独立账户','账户 '+(readAccountRegistry().accounts.length+1),{placeholder:'例如：工作号'});
  if(label===null)return;
  const clean=label.trim()||'新账户';
  const id='acct-'+Date.now().toString(36);
  persistNow();
  window.MobileNet?.stop?.();
  try{sessionStorage.setItem('cfw_acct_chosen_session','1');}catch(_){}
  const reg=readAccountRegistry();
  reg.accounts.push({id,label:clean,nick:'',fp:''});
  reg.activeId=id;
  saveAccountRegistry(reg);
  location.reload();
}
function openAccountSwitch(){
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){window.__cfwF7Modal('account-switch');return;}
  const reg=readAccountRegistry();
  const rows=reg.accounts.map(a=>`<div class="info-row"><span><b>${esc(a.nick||a.label||a.id)}</b><br><small>${esc(a.fp||'尚未初始化密钥')}</small></span>${a.id===activeAccountId?'<span>当前</span>':`<button class="modal-secondary" type="button" data-action="switch-local-account" data-account-id="${esc(a.id)}" style="width:auto;padding:4px 10px">切换</button>`}</div>`).join('');
  openModal(`<div class="modal-top"><h2>本机多账户隔离</h2><button class="modal-close" type="button" data-action="close-modal">×</button></div><p>每个本地账户拥有独立的 X25519 密钥、好友库、聊天记录与附件库，切换不删旧数据、互不串号。</p><div class="info-list">${rows}</div><button class="modal-primary" type="button" data-action="create-local-account">新建本地独立账户</button><button class="modal-secondary" type="button" data-action="reset-local">仅清除当前账户并重注册</button>`);
}
async function setupLocalOnlyAccount(event){
  if(event&&event.preventDefault)event.preventDefault();
  const nick=(document.getElementById('setupNick')?.value||'').trim();
  const password=document.getElementById('setupPassword')?.value||'';
  const confirm=document.getElementById('setupPasswordConfirm')?.value||'';
  if(nick.length<2||nick.length>16){showToast('昵称需要 2–16 个字符',true);return}
  if(password.length<8){showToast('本地密码至少需要 8 位',true);return}
  if(password!==confirm){showToast('两次输入的密码不一致',true);return}
  try{
    const localIdentity=await MobileNet.ensureIdentity();
    state.me={...state.me,name:nick,localNick:nick,fp:localIdentity.fp,pub:localIdentity.pub,deviceId:localIdentity.deviceId,code:null,credentialCode:null,bootstrapped:false};
    state.authenticated=true;
    state.workspaces=null;
    state.activeWsId='local';
    ensureMobileWorkspaces();
    wireMobileNetHooks();
  try{consumePendingMobileMarkRead();consumePendingMobileQuickReply();consumePendingMobileShare();}catch(_){}
    persist();render();
    showToast(state.uiLang==='en'?'Local account created (no cloud server connected)':'本地账户已创建（未连接任何云端服务器）');
    setTimeout(()=>{try{openOnboardingModal(false);}catch(e){}},260);
  }catch(error){showToast(`创建失败：${error.message}`,true)}
}
async function setupAccount(event){
  return setupLocalOnlyAccount(event);
}
async function loginAccount(event){
  event.preventDefault();
  const nick=document.getElementById('loginNick').value.trim(),password=document.getElementById('loginPassword').value,button=event.target.querySelector('button[type="submit"]');
  button.disabled=true;button.textContent='正在验证…';
  try{
    const isCred=/^cfw/i.test(password.replace(/[\s-]+/g,''));
    const payload=isCred?{nick,credentialCode:password}:{nick,password};
    const response=await fetchWithTimeout(`${API}/registry/login`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});
    const data=await response.json();
    if(!response.ok||!data.ok)throw new Error(data.error||`HTTP ${response.status}`);
    const id=isCred?await MobileNet.ensureIdentity():await MobileNet.restoreRecovery(data.recovery,password,data.fp);
    if(data.previousCode)await applyMobileRouteChange(data,{reconnect:false});
    if(window.MobileNet){MobileNet.setApi(API);MobileNet.setMe({code:data.code,fp:id.fp,pub:id.pub,deviceId:id.deviceId});await MobileNet.authenticate(true).catch(()=>null);}
    const authHdr=window.MobileNet&&MobileNet.authHeaders?MobileNet.authHeaders():{};
    const deviceResponse=await fetchWithTimeout(`${API}/registry/identity`,{method:'POST',headers:{'content-type':'application/json',...authHdr},body:JSON.stringify({code:data.code||undefined,fp:id.fp,pub:id.pub,deviceId:id.deviceId,platform:'android',deviceLabel:'我的手机'})});
    const deviceData=await deviceResponse.json();
    if(!deviceResponse.ok||!deviceData.ok)throw new Error(deviceData.error||`HTTP ${deviceResponse.status}`);
    state.me={...state.me,name:data.nick||nick,code:deviceData.code||data.code,credentialCode:data.credentialCode||(isCred?password.trim().toUpperCase():state.me.credentialCode||null),vc:null,deviceId:id.deviceId,bootstrapped:!!data.listed,fp:id.fp,pub:id.pub,whale:true};
    state.authenticated=true;welcomeMode='register';persist();render();startMobileNetwork();showToast('登录成功，已恢复本机身份');
  }catch(error){
    button.disabled=false;button.textContent='验证并登录';
    const message=error.message==='account not found'?'服务器没有这个昵称：请先在 Windows 端连接官方服务并完成自举':error.message==='password incorrect'?'密码不正确':error.message;
    showToast(`登录失败：${message}`,true);
  }
}
async function searchServer(){const q=document.getElementById('searchNick').value.trim(),box=document.getElementById('searchResults');if(!q)return;box.innerHTML='<div class="empty">正在查询…</div>';try{const response=await fetchWithTimeout(`${API}/registry/search?nick=${encodeURIComponent(q)}`);const data=await response.json();if(!response.ok||!data.ok)throw new Error(data.error||`HTTP ${response.status}`);state.searchMatches=(data.matches||[]).map(r=>({...r,nick:q}));box.innerHTML=state.searchMatches.length?state.searchMatches.map((r,i)=>{const isSelf=!!(state.me.fp&&r.fp===state.me.fp);const added=state.friends.some(f=>f.real&&f.fp===r.fp);const disabled=isSelf;const label=isSelf?'我自己':(added?'刷新路由':'添加好友');return `<div class="search-result" data-search-index="${i}"><div class="avatar">${esc(q.slice(0,1))}</div><div class="item-main"><div class="item-title">${esc(q)} <span class="online-dot ${r.online?'on':''}"></span></div><small>${r.online?'在线':'离线'} · ${isSelf?'当前本机在此服的马甲':(added?'已在联系人中，点右侧可刷新其最新路由号':'服务器已绑定身份，验证后再建立好友档案')}</small></div><button class="search-add${isSelf?' done':(added?' refresh':'')}" type="button" data-action="add-search-result" data-search-index="${i}"${disabled?' disabled':''}>${label}</button></div>`}).join(''):'<div class="empty">没有找到已自举成员</div>';updateHeader();}catch(error){const message=formatNetworkError(error,API);box.innerHTML=`<div class="empty">查询失败：${esc(message)}</div>`;showToast(message,true)}}
function openFriendRequest(index,{refresh=false,prefillVc=''}={}){
  const r=state.searchMatches[index];
  if(!r)return;
  const existing=state.friends.find(f=>f.real&&f.fp===r.fp);
  const isRefresh=refresh||!!existing;
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){window.__cfwF7Modal('friend-request',{index,nick:r.nick||'联系人',online:!!r.online,isRefresh,prefillVc:String(prefillVc||'')});return;}
  openModal(`<div class="modal-top"><h2>${isRefresh?'刷新联系人路由：':'添加 '}${esc(r.nick||'联系人')}</h2><button class="modal-close" type="button" data-action="close-modal">×</button></div><p>${isRefresh?'该联系人已在列表中；验证后将更新对方最新路由地址并保留全部历史聊天记录。':(r.online?'对方当前在线。':'对方当前离线，验证成功后请求会暂存。')}<br>请输入对方自举时设置的加好友验证码；对方未设置验证码时可留空。</p><form class="modal-form" id="friendAddForm" data-search-index="${index}"><input id="friendVc" placeholder="对方提供的验证码（可留空）" autocomplete="one-time-code"><button class="modal-primary" type="submit">${isRefresh?'验证并刷新路由':'验证并添加'}</button></form><div id="friendAddStatus" class="empty" hidden></div>`);
}
async function sendFriendRequest(event){
  event.preventDefault();
  const index=Number(event.target.dataset.searchIndex),r=state.searchMatches[index],vc=document.getElementById('friendVc').value.trim(),button=event.target.querySelector('button[type="submit"]'),status=document.getElementById('friendAddStatus');
  if(!r)return;
  const existing=state.friends.find(x=>x&&x.fp===r.fp);
  button.disabled=true;button.textContent='正在验证…';status.hidden=false;status.textContent='正在向服务器验证联系人…';
  try{
    const verifyResponse=await fetchWithTimeout(`${API}/registry/verify`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({nick:r.nick,vc})});
    const verified=await verifyResponse.json();
    if(!verifyResponse.ok||!verified.ok)throw new Error(verified.error||`HTTP ${verifyResponse.status}`);
    // 公钥指纹端侧强校验：拒绝服务器返回与目标 fp 不一致的公钥
    if(!verified.pub||!verified.pub.x25519||!window.MobileNet||typeof MobileNet.fingerprintFromPub!=='function'){
      throw new Error('服务器未返回有效的联系人公钥');
    }
    const computedFp=await MobileNet.fingerprintFromPub(verified.pub.x25519);
    if(computedFp!==r.fp||(verified.fp&&verified.fp!==r.fp)){
      throw new Error('联系人公钥与身份指纹不匹配，已拒绝添加');
    }
    status.textContent='验证码正确，正在发送好友请求…';
    const wssNow=ensureMobileWorkspaces(),curWs=wssNow[state.activeWsId];
    const notifyPayload={fromFp:state.me.fp,fromCode:state.me.code||null,fromNick:(curWs&&curWs.cloudNick)||state.me.name,fromPub:state.me.pub||null,toNick:verified.nick||r.nick,vc};
    let notified=null,notifyQueued=false;
    try{
      const notifyResponse=await mobFetch(`${API}/signal/notify-add`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(notifyPayload)});
      const notifyJson=await notifyResponse.json().catch(()=>null);
      if(notifyResponse.status===400||notifyResponse.status===403){
        throw new Error((notifyJson&&notifyJson.error)||`HTTP ${notifyResponse.status}`);
      }
      if(!notifyResponse.ok||!notifyJson||!notifyJson.ok){
        notifyQueued=true;
      }else{
        notified=notifyJson;
      }
    }catch(netErr){
      if(netErr&&(/wrong vc|cannot add self|required/i.test(String(netErr.message||''))))throw netErr;
      notifyQueued=true;
    }
    if(vc)mobileFriendAddVcCache[r.fp]=vc;
    const id=existing?existing.id:`remote-${r.fp.replace(/[^A-Z0-9]/gi,'').slice(0,20)}`;
    const delivered=!!(notified&&notified.delivered===true);
    const subtitle=delivered?'已通知对方设备确认，等待同步':'已发送好友验证，对方上线后自动同步确认';
    let f;
    if(existing){
      existing.cloudNick=verified.nick||r.nick;
      if(!existing.localNick)existing.name=existing.cloudNick;
      existing.code=verified.code;
      existing.pub=verified.pub;
      existing.pinnedPub=verified.pub.x25519;
      delete existing.pubAlert;
      existing.online=!!r.online;
      existing.mode='服务器加密中继';
      existing.serverUrl=API;
      existing.removedByPeer=false;
      if(!existing.friendState||existing.friendState==='removed')existing.friendState='pending_ack';
      existing.lastFriendNotifyAt=Date.now();
      if(vc)existing._pendingVc=vc;
      f=existing;
      const lf=wssNow.local&&wssNow.local.friends&&wssNow.local.friends.find(x=>x&&x.fp===r.fp);
      if(lf){lf.code=verified.code;lf.pub=verified.pub;lf.pinnedPub=verified.pub.x25519;}
      if(!state.sessions[id])state.sessions[id]={unread:0,last:'已刷新对方路由地址',time:nowTime(),lastTs:Date.now(),messages:[]};
    }else{
      f={id,name:verified.nick||r.nick,localNick:null,cloudNick:verified.nick||r.nick,serverUrl:API,localExchanged:false,friendState:'pending_ack',removedByPeer:false,lastFriendNotifyAt:Date.now(),_pendingVc:vc||'',online:!!r.online,mode:'服务器加密中继',sign:'已发送好友验证，等待对方确认',fp:r.fp,code:verified.code,pub:verified.pub,pinnedPub:verified.pub.x25519,whale:true,real:true,space:{sign:'（对方未设置）',posts:[]}};
      state.friends.push(f);
      state.sessions[id]=state.sessions[id]||{unread:0,last:subtitle,time:nowTime(),lastTs:Date.now(),messages:[]};
    }
    if(notifyQueued){
      queueMobileFriendNotify(r.fp,verified.code,state.activeWsId,notifyPayload,3000);
    }
    const inLocalNow=!!(existing&&wssNow.local&&wssNow.local.friends&&wssNow.local.friends.some(x=>x&&x.fp===r.fp));
    if(window.MobileNet){
      MobileNet.registerCloudPeerPub?.(r.fp,{code:verified.code,pub:verified.pub,name:f.cloudNick||f.name,api:API});
      MobileNet.registerPeer(r.fp,{code:verified.code,pub:verified.pub,name:f.name,allowP2P:state.activeWsId==='local'&&inLocalNow});
      syncMobileWorkspacePeers();
    }
    persist();state.searchMatches=[];closeModal();state.chatId=id;setPage('chat');
    if(existing)flushMobileOutbox(r.fp,false,{force:true}).catch(()=>{});
    refreshMobilePeerPresenceNow();
    if(existing){
      showToast(`已刷新「${f.cloudNick||f.name}」的最新路由地址`);
    }else if(delivered){
      showToast(`已添加「${f.name}」并通知对方设备确认`);
    }else{
      showToast(`已发送好友验证给「${f.name}」，对方上线后将自动同步确认`);
    }
  }catch(error){status.textContent=error.message==='wrong vc'?'验证码不正确，请核对后重试':`添加失败：${formatNetworkError(error,API)}`;button.disabled=false;button.textContent=existing?'验证并刷新路由':'验证并添加';showToast('好友验证失败',true)}
}
async function resendMobileFriendAdd(contactId){
  const f=(state.friends||[]).find(x=>x&&(x.id===contactId||x.fp===contactId));
  if(!f||!f.real||f.group||!f.fp)return false;
  const wss=ensureMobileWorkspaces(),cur=wss[state.activeWsId];
  if(!cur||cur.kind!=='cloud'){showToast('请先切换到对应云端服务器后再重新发送验证',true);return false;}
  const targetApi=cur.serverUrl||API;
  const toNick=f.cloudNick||f.name;
  let vc=mobileFriendAddVcCache[f.fp]||f._pendingVc||'';
  const sendOnce=async codeVal=>{
    const payload={fromFp:state.me.fp,fromCode:state.me.code||null,fromNick:cur.cloudNick||state.me.name,fromPub:state.me.pub||null,toNick,vc:codeVal};
    const res=await mobFetch(`${targetApi}/signal/notify-add`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});
    const data=await res.json().catch(()=>null);
    return {res,data,payload};
  };
  try{
    let {res,data,payload}=await sendOnce(vc);
    if(res.status===403&&data&&data.error==='wrong vc'){
      const entered=await askMobilePrompt(`重新通知「${toNick}」`,vc,{placeholder:'输入对方加好友验证码（无则留空）'});
      if(entered===null)return false;
      vc=entered.trim();
      ({res,data,payload}=await sendOnce(vc));
    }
    if(res.status===400||res.status===403){
      showToast((data&&data.error)==='wrong vc'?'验证码不正确，请核对后重试':`重新通知失败：${(data&&data.error)||res.status}`,true);
      return false;
    }
    if(!res.ok||!data||!data.ok){
      queueMobileFriendNotify(f.fp,f.code,cur.id,payload,3000);
      showToast(`网络波动，已将「${toNick}」的好友验证加入自动重试队列`);
      return true;
    }
    if(vc){mobileFriendAddVcCache[f.fp]=vc;f._pendingVc=vc;}
    f.lastFriendNotifyAt=Date.now();
    if(f.friendState==='removed'||f.removedByPeer){f.friendState='pending_ack';f.removedByPeer=false;}
    persist();render();
    showToast(data.delivered?`已通知「${toNick}」的设备确认好友`:`已发送好友验证给「${toNick}」，对方上线后将自动同步确认`);
    return true;
  }catch(err){
    const payload={fromFp:state.me.fp,fromCode:state.me.code||null,fromNick:cur.cloudNick||state.me.name,fromPub:state.me.pub||null,toNick,vc};
    queueMobileFriendNotify(f.fp,f.code,cur.id,payload,3000);
    showToast(`网络异常，已将「${toNick}」的好友验证加入自动重试队列`);
    return true;
  }
}
async function saveBootstrap(event){
  event.preventDefault();const nick=document.getElementById('bootstrapNick').value.trim(),vc=document.getElementById('bootstrapVc').value.trim(),button=event.target.querySelector('button[type="submit"]');
  if(nick.length<2||nick.length>16){showToast('昵称需要 2–16 个字符',true);return}
  if(!state.me.code){showToast('当前身份尚未注册，请先接入云端服务器',true);return}
  button.disabled=true;button.textContent='正在保存…';
  try{
    const response=await mobFetch(`${API}/registry/bootstrap`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code:state.me.code,nick,vc})}),data=await response.json();
    if(!response.ok||!data.ok)throw new Error(data.error||`HTTP ${response.status}`);
    state.me.name=nick;state.me.vc=vc||null;state.me.bootstrapped=true;
    const wss=ensureMobileWorkspaces(),cur=wss[state.activeWsId];
    if(cur&&cur.kind==='cloud'){cur.cloudNick=nick;cur.vc=vc||null;cur.bootstrapped=true;}
    syncCurrentServerRecord();
    persist();closeModal();render();syncMobileKeepAliveStatus();showToast('公开资料已同步到服务器');
  }catch(error){button.disabled=false;button.textContent='保存自举状态';showToast(error.message==='nick already in use'?'这个昵称已被占用，请换一个':`保存失败：${error.message}`,true)}
}
async function cancelBootstrap(){
  if(state.me.code){try{await mobFetch(`${API}/registry/unbootstrap`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code:state.me.code})})}catch(e){}}
  state.me.bootstrapped=false;
  const wss=ensureMobileWorkspaces(),cur=wss[state.activeWsId];
  if(cur&&cur.kind==='cloud')cur.bootstrapped=false;
  syncCurrentServerRecord();
  persist();closeModal();render();syncMobileKeepAliveStatus();showToast('已解除公开自举')
}
async function saveSpace(){
  const nick=document.getElementById('spaceNick').value.trim(),sign=document.getElementById('spaceSign').value.trim();
  if(nick.length<2||nick.length>16){showToast('昵称需要 2–16 个字符',true);return false}
  const wss=ensureMobileWorkspaces(),cur=wss[state.activeWsId]||wss.local;
  const finalSign=sign||'未设置签名';
  if(cur.kind==='cloud'&&nick!==cur.cloudNick&&state.me.code){
    // P1-5：修改云端空间昵称必须同步至当前服务器自举注册表，避免本地显示与服务器目录脱节
    try{
      const res=await mobFetch(`${API}/registry/bootstrap`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code:state.me.code,nick,vc:state.me.vc||''})});
      const data=await res.json().catch(()=>({}));
      if(!res.ok||!data.ok)throw new Error(data.error==='nick already in use'?'这个云端昵称已被占用，请换一个':(data.error||`HTTP ${res.status}`));
      state.me.bootstrapped=true;cur.bootstrapped=true;
    }catch(err){showToast(`云端昵称未修改：${formatNetworkError(err,API)}`,true);return false;}
  }
  cur.space=cur.space||{sign:'',posts:[]};
  cur.space.sign=finalSign;
  state.me.sign=finalSign;
  state.me.name=nick;
  if(cur.kind==='local'){
    state.me.localNick=nick;
    localStorage.setItem('cfw-mobile-nick',nick);
  }else{
    cur.cloudNick=nick;
    syncCurrentServerRecord();
  }
  persist();render();syncMobileKeepAliveStatus();broadcastMobileSpace();showToast(cur.kind==='cloud'?'云端空间已保存并同步（未影响本地资料）':'本地空间已保存（未上传云端）');
  return true;
}
function currentMobileDisplayNick(){
  const wss=ensureMobileWorkspaces(),cur=wss[state.activeWsId]||wss.local;
  if(cur&&cur.kind==='cloud')return cur.cloudNick||state.me.name||'云端成员';
  return state.me.localNick||state.me.name||'本地账户';
}
function openCreateGroup(){
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){window.__cfwF7Modal('create-group');return;}
}

/* ==================== 统一 6-Mod 能力插座 + 升级版加密群聊（梁山会议 + 多主持账本收敛 + 云端密文账本） ==================== */
const GP_FALLBACK_SCHEDULER={canSync:()=>true,markSynced:()=>{},reset:()=>{}};
let mobileHostSyncScheduler=null;
function getMobileGP(){return window.CFWGroupProtocol||null;}
function getMobileMC(){return window.CFWModClient||null;}
function getMobileHostSyncScheduler(){
  const GP=getMobileGP();
  if(!mobileHostSyncScheduler&&GP&&typeof GP.createHostSyncScheduler==='function'){
    mobileHostSyncScheduler=GP.createHostSyncScheduler(3000);
  }
  return mobileHostSyncScheduler||GP_FALLBACK_SCHEDULER;
}
function modFetchImpl(url,opts){
  return fetchWithTimeout(url,{...(opts||{}),scopeSignal:false},15000);
}
async function ensureMobileModToken(){
  if(!window.MobileNet||!state.me||!state.me.code)return '';
  if(MobileNet.sessionToken&&Date.now()<(Number(MobileNet.sessionExpiresAt)||0)-60000){
    return MobileNet.sessionToken;
  }
  const tok=await MobileNet.authenticate(true).catch(()=>null);
  return tok||MobileNet.sessionToken||'';
}
function wrapMobileSocketsForGroupFanout(){
  if(!window.MobileNet)return;
  const sockets=Array.from(new Set([MobileNet.relayWs,MobileNet.signalWs].filter(Boolean)));
  sockets.forEach(sock=>{
    if(!sock||sock._cfwGroupFanoutWrapped||typeof sock.onmessage!=='function')return;
    const origOnMessage=sock.onmessage;
    sock._cfwGroupFanoutWrapped=true;
    sock.onmessage=function(event){
      try{
        const parsed=JSON.parse(event&&event.data);
        if(parsed&&parsed.from&&parsed.from!=='__server__'&&parsed.data&&parsed.data.t==='g-sealed'&&parsed.data.env){
          const fp=parsed.from===MobileNet.me?.fp&&parsed.fromDeviceId&&parsed.fromDeviceId!==MobileNet.me?.deviceId
            ?('self:'+parsed.fromDeviceId)
            :parsed.from;
          onMobileMessage(fp,parsed.data,{api:MobileNet.api||API,viaFanout:true});
        }
      }catch(e){}
      return origOnMessage.call(this,event);
    };
  });
}
function formatTsTime(ts){
  const n=Number(ts);
  if(!Number.isFinite(n)||n<=0)return nowTime();
  return new Date(n).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
}

/* ---------- 1. Unified Mod Manifest & Registration Gates ---------- */
const mobileManifestByWs={};
async function refreshMobileModManifest(targetApi='',force=false){
  const MC=getMobileMC();
  if(!MC)return null;
  const wss=ensureMobileWorkspaces(),cur=wss[state.activeWsId];
  const base=String(targetApi||(cur&&cur.kind==='cloud'?cur.serverUrl:'')||API||'').trim().replace(/\/+$/,'');
  if(!base||state.activeWsId==='local'){
    state.modManifest=null;
    state.halfTierNotice=null;
    return null;
  }
  try{
    const manifest=await MC.fetchManifest(base,{fetchImpl:modFetchImpl,force:!!force,includeHealth:false});
    mobileManifestByWs[normServerKey(base)]=manifest;
    if(state.activeWsId!=='local'&&normServerKey(API)===normServerKey(base)){
      state.modManifest=manifest;
      state.halfTierNotice=MC.getHalfTierNotice(manifest);
      notifyF7('mod-manifest');
    }
    return manifest;
  }catch(e){
    return null;
  }
}
function hasActiveMod(id){
  if(!id||state.activeWsId==='local')return false;
  const MC=getMobileMC();
  if(!MC)return false;
  const mf=state.modManifest||mobileManifestByWs[normServerKey(API)]||null;
  return MC.hasMod(mf,id);
}
async function inspectServerGates(apiBase){
  const MC=getMobileMC();
  const base=String(apiBase||'').trim().replace(/\/+$/,'');
  if(!MC||!base)return {ok:false,coreMode:'full',accessMode:'open',encryptedGate:false,scoreboardEnabled:false,inviteOnly:false,quotaGuard:null,emailGate:null,halfTierNotice:null,manifest:null};
  return MC.inspectRegistrationRequirements(base,{fetchImpl:modFetchImpl,force:true});
}
async function fetchServerScoreboard(apiBase){
  const MC=getMobileMC();
  const base=String(apiBase||'').trim().replace(/\/+$/,'');
  if(!MC||!base||typeof MC.fetchScoreboard!=='function')return {ok:false,coreMode:'full',servers:[]};
  return MC.fetchScoreboard(base,{fetchImpl:modFetchImpl});
}
async function requestEmailGateOtp(apiBase,email){
  const MC=getMobileMC();
  if(!MC)return {ok:false,error:'mod-client unavailable'};
  return MC.requestEmailOtp(apiBase,email,{fetchImpl:modFetchImpl});
}
async function verifyEmailGateOtp(apiBase,email,otp){
  const MC=getMobileMC();
  if(!MC)return {ok:false,error:'mod-client unavailable'};
  return MC.verifyEmailOtp(apiBase,email,otp,{fetchImpl:modFetchImpl});
}
async function checkEmailGateAllowlist(apiBase,email){
  const MC=getMobileMC();
  if(!MC)return {ok:false,error:'mod-client unavailable'};
  return MC.checkEmailAllowlist(apiBase,email,{fetchImpl:modFetchImpl});
}

/* ---------- 2. 群档案标准化与查找 ---------- */
function syncGroupRosterToLegacyFields(g){
  if(!g||!g.group)return g;
  const roster=(g.roster&&typeof g.roster==='object')?g.roster:{};
  const others=Object.values(roster).filter(rec=>rec&&rec.fp&&rec.fp!==state.me.fp);
  g.memberFps=others.map(r=>r.fp);
  g.members=others.map(r=>r.nick||r.fp.slice(0,8));
  g.owner=g.ownerFp===state.me.fp;
  if(!g.id)g.id=g.groupId;
  if(!g.groupId)g.groupId=g.id;
  g.fp=g.groupId;
  return g;
}
function normalizeMobileGroup(g,wsFriends=null){
  const GP=getMobileGP();
  if(!g||!g.group)return g;
  if(GP&&typeof GP.normalizeGroupRecord==='function'){
    if(!g.groupId&&g.id)g.groupId=g.id;
    GP.normalizeGroupRecord(g);
    // 用本工作区好友资料补齐缺省 code / pub / nick
    const friendList=Array.isArray(wsFriends)?wsFriends:(state.friends||[]);
    Object.values(g.roster||{}).forEach(rec=>{
      if(!rec||!rec.fp)return;
      if(rec.fp===state.me.fp){
        if(!rec.code&&state.me.code)rec.code=state.me.code;
        if(!rec.pub&&state.me.pub)rec.pub={...(typeof state.me.pub==='string'?{x25519:state.me.pub}:state.me.pub)};
        if(!rec.nick)rec.nick=currentMobileDisplayNick();
        return;
      }
      const fMatch=friendList.find(x=>x&&!x.group&&x.fp===rec.fp);
      if(fMatch){
        if(!rec.code&&fMatch.code)rec.code=fMatch.code;
        if(!rec.pub&&fMatch.pub)rec.pub={...(typeof fMatch.pub==='string'?{x25519:fMatch.pub}:fMatch.pub)};
        if(!rec.nick)rec.nick=fMatch.cloudNick||fMatch.localNick||fMatch.name||'成员';
      }
    });
  }
  if(!Array.isArray(g.ledgerEvents))g.ledgerEvents=[];
  syncGroupRosterToLegacyFields(g);
  return g;
}
function normalizeAllMobileGroups(){
  const wss=state.workspaces;
  if(wss&&typeof wss==='object'){
    Object.values(wss).forEach(w=>{
      if(!w||!Array.isArray(w.friends))return;
      w.friends.forEach(item=>{if(item&&item.group)normalizeMobileGroup(item,w.friends);});
    });
  }
  (state.friends||[]).forEach(item=>{if(item&&item.group)normalizeMobileGroup(item,state.friends);});
}
function findMobileGroup(list,gid,fallbackName=''){
  const arr=Array.isArray(list)?list:(state.friends||[]);
  const key=String(gid||'').trim();
  const nameKey=String(fallbackName||'').trim();
  if(key){
    const byId=arr.find(x=>x&&x.group&&(String(x.groupId||'')===key||String(x.id||'')===key));
    if(byId)return byId;
  }
  if(key){
    const byName=arr.find(x=>x&&x.group&&String(x.name||'')===key);
    if(byName)return byName;
  }
  if(nameKey){
    const byFallback=arr.find(x=>x&&x.group&&String(x.name||'')===nameKey);
    if(byFallback)return byFallback;
  }
  return null;
}
function resolveGroupWorkspace(preferredApi=null,wsId=null,gid=''){
  const wss=ensureMobileWorkspaces();
  if(wsId&&wss[wsId]){
    const w=wss[wsId];
    return {ws:w,friends:w.id===state.activeWsId?state.friends:(w.friends||(w.friends=[])),sessions:w.id===state.activeWsId?state.sessions:(w.sessions||(w.sessions={}))};
  }
  if(gid){
    const activeHit=findMobileGroup(state.friends,gid);
    if(activeHit){
      const cur=wss[state.activeWsId]||wss.local;
      return {ws:cur,friends:state.friends,sessions:state.sessions};
    }
    for(const w of Object.values(wss||{})){
      if(!w||!Array.isArray(w.friends))continue;
      if(findMobileGroup(w.friends,gid)){
        return {ws:w,friends:w.id===state.activeWsId?state.friends:w.friends,sessions:w.id===state.activeWsId?state.sessions:(w.sessions||(w.sessions={}))};
      }
    }
  }
  if(preferredApi){
    const byApi=wss['cloud:'+normServerKey(preferredApi)];
    if(byApi){
      return {ws:byApi,friends:byApi.id===state.activeWsId?state.friends:(byApi.friends||(byApi.friends=[])),sessions:byApi.id===state.activeWsId?state.sessions:(byApi.sessions||(byApi.sessions={}))};
    }
  }
  const cur=wss[state.activeWsId]||wss.local;
  return {ws:cur,friends:state.friends,sessions:state.sessions};
}

function getGroupOnlineFps(g){
  const online=new Set();
  (state.friends||[]).forEach(f=>{if(f&&!f.group&&f.fp&&f.online)online.add(f.fp);});
  if(window.MobileNet&&MobileNet.peers){
    Object.entries(MobileNet.peers).forEach(([pfp,p])=>{
      if(p&&p.dc&&p.dc.readyState==='open')online.add(pfp);
    });
  }
  const codeMap=state.onlineRosterCodes||{};
  if(g&&g.roster&&typeof g.roster==='object'){
    Object.values(g.roster).forEach(rec=>{
      if(rec&&rec.fp&&rec.code&&codeMap[String(rec.code).trim()])online.add(rec.fp);
    });
  }
  return online;
}
function getGroupMeetingState(gidOrGroup){
  const g=typeof gidOrGroup==='string'?findMobileGroup(state.friends,gidOrGroup):gidOrGroup;
  const GP=getMobileGP();
  if(!g||!g.group){
    return {active:false,mode:'quiet',canSend:false,onlineHosts:[],label:'群聊不可用'};
  }
  if(!GP||typeof GP.computeMeetingState!=='function'){
    return {active:true,mode:'meeting',canSend:true,onlineHosts:[state.me.fp],label:'开会中'};
  }
  const onlineFps=getGroupOnlineFps(g);
  const cloudLedgerAvailable=state.activeWsId!=='local'&&hasActiveMod('offline-mailbox');
  const selfOnline=state.activeWsId==='local'?true:(window.MobileNet&&MobileNet.network?MobileNet.network.online!==false:true);
  return GP.computeMeetingState(g,{onlineFps,cloudLedgerAvailable,myFp:state.me.fp,selfOnline});
}
function sendGroupControlToRoster(g,payload,wsId=null,excludeFp=null){
  if(!g||!g.roster)return;
  const targetWsId=wsId||state.activeWsId||'local';
  const skip=excludeFp||state.me.fp;
  Object.values(g.roster).forEach(rec=>{
    if(!rec||!rec.fp||rec.fp===skip)return;
    const fMatch=(state.friends||[]).find(x=>x&&!x.group&&x.fp===rec.fp);
    const code=rec.code||(fMatch&&fMatch.code)||null;
    const pub=rec.pub||(fMatch&&fMatch.pub)||null;
    sendMobileControlReliable(rec.fp,payload,{wsId:targetWsId,code,pub});
  });
}

/* ---------- 3. 建群 / 邀请 / 入群 ---------- */
function createMobileGroup(rawName,memberIds,opts={}){
  const GP=getMobileGP();
  const MC=getMobileMC();
  const wss=ensureMobileWorkspaces(),curWs=wss[state.activeWsId]||wss.local;
  const isCloud=curWs.kind==='cloud';
  const myNick=currentMobileDisplayNick();
  const name=String(rawName||'').trim().slice(0,32)||`${myNick}的群聊`;
  const announcement=String(opts&&opts.announcement||'').trim().slice(0,300);
  const useCloudLedger=isCloud&&hasActiveMod('offline-mailbox')&&(opts.ledgerMode!=='meeting');
  const selected=(Array.isArray(memberIds)?memberIds:[]).map(id=>friend(id)).filter(x=>x&&!x.group&&x.real&&x.fp);
  let rec;
  if(GP&&typeof GP.createGroupRecord==='function'){
    rec=GP.createGroupRecord({
      name,
      ownerFp:state.me.fp,
      ownerCode:state.me.code||'',
      ownerNick:myNick,
      ownerPub:state.me.pub||null,
      announcement,
      welcomeText:String(opts&&opts.welcomeText||'').trim().slice(0,300),
      ledgerMode:useCloudLedger?'cloud':'meeting'
    });
  }else{
    const gid='grp_'+Date.now().toString(36)+Math.floor(Math.random()*1e4);
    rec={groupId:gid,name,announcement,welcomeText:String(opts&&opts.welcomeText||'').trim().slice(0,300),vc:String(Math.floor(100000+Math.random()*900000)),rev:1,ownerFp:state.me.fp,admins:[],hosts:[],roster:{[state.me.fp]:{fp:state.me.fp,code:state.me.code||'',nick:myNick,pub:state.me.pub||null,joinedAt:Date.now()}},ledgerMode:'meeting',ledgerToken:'',cloudSeq:0,disbanded:false,updatedAt:Date.now()};
  }
  const gid=rec.groupId;
  const pendingInviteFps=selected.map(x=>x.fp);
  const g={
    ...rec,
    id:gid,
    group:true,
    online:true,
    mode:rec.ledgerMode==='cloud'?'云端账本常驻 · 端到端加密':'主持人同步模式 · 端到端加密',
    members:[],
    memberFps:[],
    pendingInviteFps,
    ledgerEvents:[],
    owner:true,
    fp:gid,
    real:false,
    whale:true
  };
  state.friends.unshift(g);
  const modeDesc=rec.ledgerMode==='cloud'?'已自动启用云端密文账本（24h 在线，仅存密文）':'纯端到端主持人同步模式（群主/管理员/主持人在线即可同步）';
  state.sessions[gid]={
    unread:0,
    last:'群聊已创建',
    time:nowTime(),
    lastTs:Date.now(),
    messages:[{
      who:'them',
      from:'群助手',
      text:`群聊「${name}」已创建（入群验证码 ${rec.vc}）。${modeDesc}。${selected.length?'已向 '+selected.length+' 位好友发送加密群邀请，待对方校验验证码加入。':'可在群设置中随时邀请成员。'}`,
      time:nowTime(),
      ts:Date.now(),
      mid:'sys:'+Date.now(),
      read:true
    }]
  };
  if(rec.ledgerMode==='cloud'&&MC&&isCloud&&rec.ledgerToken){
    ensureMobileModToken().then(tok=>{
      if(!tok)return;
      MC.groupLedgerInit(API,tok,{groupId:gid,ledgerToken:rec.ledgerToken},{fetchImpl:modFetchImpl}).catch(()=>{});
    }).catch(()=>{});
  }
  selected.forEach(peer=>{
    sendMobileControlReliable(peer.fp,{
      t:'g-invite',
      group:{
        id:gid,
        groupId:gid,
        name:g.name,
        vc:g.vc,
        announcement:g.announcement||'',
        welcomeText:g.welcomeText||'',
        ownerFp:g.ownerFp,
        ledgerMode:g.ledgerMode,
        memberFps:[state.me.fp]
      }
    },{wsId:state.activeWsId,code:peer.code,pub:peer.pub});
  });
  closeModal();
  state.chatId=gid;
  setPage('chat');
  syncMobileWorkspacePeers();
  persist();render();
  showToast(`已创建群聊「${name}」`);
  return g;
}
function advanceMobilePendingGroupInvite(handledInv=null){
  if(!Array.isArray(state.pendingGroupInvites))state.pendingGroupInvites=[];
  if(handledInv){
    state.pendingGroupInvites=state.pendingGroupInvites.filter(x=>x!==handledInv);
  }else if(state.pendingGroupInvites.length){
    state.pendingGroupInvites.shift();
  }
  state.pendingGroupInvite=state.pendingGroupInvites[0]||null;
}
function getMobileAnnReadKey(g){
  if(!g)return '';
  if(g.announcementId)return String(g.announcementId);
  if(g.announcement)return 'legacy:'+String(g.announcement);
  return '';
}
function ensureMobileGroupWelcomeCard(g,wsSessions=null){
  if(!g||!g.group)return false;
  const gid=g.groupId||g.id;
  if(!gid)return false;
  const sessMap=wsSessions||state.sessions;
  const gs=sessMap[gid]||(sessMap[gid]={unread:0,last:'',time:nowTime(),lastTs:Date.now(),messages:[]});
  gs.messages=Array.isArray(gs.messages)?gs.messages:[];
  const cardMid='welcome:'+gid;
  const idx=gs.messages.findIndex(m=>m&&(m.mid===cardMid||m.kind==='group-welcome'));
  const card={
    who:'system',
    kind:'group-welcome',
    mid:cardMid,
    groupName:g.name||'群聊',
    welcomeText:g.welcomeText||'',
    announcement:g.announcement||'',
    time:'',
    ts:0,
    read:true
  };
  if(idx>=0){
    Object.assign(gs.messages[idx],card);
    if(idx>0){
      const [moved]=gs.messages.splice(idx,1);
      gs.messages.unshift(moved);
    }
    return true;
  }
  gs.messages.unshift(card);
  return true;
}
function ackGroupAnnouncement(gid){
  const g=findMobileGroup(state.friends,gid||state.chatId);
  if(!g)return false;
  const key=getMobileAnnReadKey(g);
  const sid=g.id||g.groupId;
  const gs=state.sessions[sid]||(state.sessions[sid]={unread:0,last:'',time:nowTime(),lastTs:Date.now(),messages:[]});
  if(key)gs.readAnnouncementId=key;
  persist();
  renderChat();
  notifyF7('group-announcement');
  showToast(mobT('group.acknowledged'));
  return true;
}
function acceptMobileGroupInvite(enteredCode){
  const inv=state.pendingGroupInvite||(Array.isArray(state.pendingGroupInvites)?state.pendingGroupInvites[0]:null);
  if(!inv)return false;
  const entered=String(enteredCode||'').replace(/\s+/g,'');
  const expected=String(inv.group?.vc||'').replace(/\s+/g,'');
  if(!entered||(expected&&entered!==expected)){showToast('群验证码不正确，请核对后重试',true);return false;}
  const wss=ensureMobileWorkspaces();
  const targetWsId=inv.wsId&&wss[inv.wsId]?inv.wsId:state.activeWsId;
  const targetWs=wss[targetWsId]||wss.local;
  const wsFriends=targetWs.id===state.activeWsId?state.friends:(targetWs.friends||(targetWs.friends=[]));
  const wsSessions=targetWs.id===state.activeWsId?state.sessions:(targetWs.sessions||(targetWs.sessions={}));
  const gname=inv.group.name;
  const gid=inv.group.groupId||inv.group.id||('grp_'+Date.now().toString(36)+Math.floor(Math.random()*1e4));
  let g=findMobileGroup(wsFriends,gid,gname);
  const myNick=targetWs.kind==='cloud'?(targetWs.cloudNick||state.me.name||'成员'):(state.me.localNick||state.me.name||'成员');
  const myCode=targetWs.kind==='cloud'?(targetWs.code||state.me.code||''):'';
  const inviterFriend=wsFriends.find(x=>x&&!x.group&&x.fp===inv.fromFp);
  if(!g){
    const roster={};
    if(inv.fromFp){
      roster[inv.fromFp]={fp:inv.fromFp,code:(inviterFriend&&inviterFriend.code)||'',nick:inv.fromName||'群主',pub:(inviterFriend&&inviterFriend.pub)||null,joinedAt:Date.now()};
    }
    if(state.me.fp){
      roster[state.me.fp]={fp:state.me.fp,code:myCode,nick:myNick,pub:state.me.pub||null,joinedAt:Date.now()};
    }
    g={
      id:gid,
      groupId:gid,
      name:gname,
      announcement:String(inv.group.announcement||''),
      welcomeText:String(inv.group.welcomeText||''),
      vc:inv.group.vc,
      rev:0,
      ownerFp:inv.group.ownerFp||inv.fromFp||'',
      admins:[],
      hosts:[],
      roster,
      ledgerMode:inv.group.ledgerMode==='cloud'?'cloud':'meeting',
      ledgerToken:'',
      cloudSeq:0,
      disbanded:false,
      ledgerEvents:[],
      group:true,
      online:true,
      mode:'加密群聊',
      members:[inv.fromName||'群主'],
      memberFps:inv.fromFp?[inv.fromFp]:[],
      fp:gid,
      real:false,
      whale:true
    };
    normalizeMobileGroup(g,wsFriends);
    wsFriends.unshift(g);
    wsSessions[gid]={unread:0,last:'已加入群聊，等待同步成员名册',time:nowTime(),lastTs:Date.now(),messages:[]};
    ensureMobileGroupWelcomeCard(g,wsSessions);
  }
  if(inv.fromFp){
    sendMobileControlReliable(inv.fromFp,{
      t:'g-join',
      gid,
      groupId:gid,
      groupName:gname,
      vc:entered,
      member:myNick,
      memberFp:state.me.fp,
      memberCode:myCode,
      memberPub:state.me.pub||null
    },{wsId:targetWs.id,code:inviterFriend&&inviterFriend.code,pub:inviterFriend&&inviterFriend.pub});
  }
  advanceMobilePendingGroupInvite(inv);
  closeModal();
  if(targetWs.id===state.activeWsId){
    state.chatId=g.id;
    setPage('chat');
  }
  syncMobileWorkspacePeers();
  persist();render();
  if(state.pendingGroupInvite&&window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){
    setTimeout(()=>window.__cfwF7Modal('group-invite',state.pendingGroupInvite),200);
  }
  showToast(`已加入群聊「${gname}」`);
  return true;
}
function dismissMobileGroupInvite(){
  const cur=state.pendingGroupInvite;
  advanceMobilePendingGroupInvite(cur);
  closeModal();
  if(state.pendingGroupInvite&&window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){
    setTimeout(()=>window.__cfwF7Modal('group-invite',state.pendingGroupInvite),150);
  }
  notifyF7('group-invite');
}

/* ---------- 4. 群密文封包、解包、多主持收敛 & 云端密文账本 ---------- */
async function decryptAndInsertGroupEvents(g,targetWs,events,{isSync=false}={}){
  const GP=getMobileGP();
  if(!GP||!g||!Array.isArray(events)||!events.length)return {inserted:0,recalled:0};
  const wsSessions=targetWs.id===state.activeWsId?state.sessions:(targetWs.sessions||(targetWs.sessions={}));
  const wsFriends=targetWs.id===state.activeWsId?state.friends:(targetWs.friends||(targetWs.friends=[]));
  const gs=wsSessions[g.id]||(wsSessions[g.id]={unread:0,last:'',time:nowTime(),lastTs:Date.now(),messages:[]});
  gs.messages=Array.isArray(gs.messages)?gs.messages:[];
  const id=await MobileNet.ensureIdentity();
  const isActiveWs=targetWs.id===state.activeWsId;
  const viewingGrp=isActiveWs&&state.page==='chat'&&state.chatId===g.id&&!isMobileInBackground();
  let inserted=0,recalled=0,edited=0,announcementApplied=0,latestMsg=null,mentionAlertMsg=null;
  const existingMids=new Set(gs.messages.map(m=>m&&m.mid).filter(Boolean));

  for(const env of events){
    if(!env||typeof env!=='object'||!env.mid)continue;
    if(env.kind==='recall'){
      const tMid=String(env.targetMid||env.recalledMid||'');
      const targetMsg=tMid?gs.messages.find(m=>m&&m.mid===tMid):null;
      if(targetMsg&&!targetMsg.recall&&(env.authorFp===targetMsg.authorFp||GP.canManageGroup(g,env.authorFp))){
        targetMsg.recall=true;targetMsg.text='';targetMsg.img=null;targetMsg.audio=null;targetMsg.file=null;targetMsg.fileData=null;targetMsg.attachment=null;targetMsg.burnClip=null;
        recalled++;
      }
      continue;
    }
    if(existingMids.has(env.mid))continue;
    let authorPub=null;
    if(env.authorFp===state.me.fp)authorPub=state.me.pub||id.pub;
    else if(g.roster&&g.roster[env.authorFp]&&g.roster[env.authorFp].pub)authorPub=g.roster[env.authorFp].pub;
    else{
      const fHit=wsFriends.find(x=>x&&!x.group&&x.fp===env.authorFp);
      if(fHit&&fHit.pub)authorPub=fHit.pub;
    }
    if(!authorPub)continue;
    const opened=await GP.openGroupPayload({envelope:env,myFp:state.me.fp,myPrivJwk:id.privateJwk,authorPub}).catch(()=>({ok:false}));
    if(!opened||!opened.ok||!opened.payload)continue;
    const p=opened.payload;
    if((env.kind==='group-announcement'||(p&&p.t==='group-announcement'))&&typeof GP.applyGroupAnnouncement==='function'){
      const annRes=GP.applyGroupAnnouncement(g,p,env.authorFp);
      if(annRes&&annRes.applied){
        Object.assign(g,annRes.group);
        syncGroupRosterToLegacyFields(g);
        announcementApplied++;
        notifyF7('group-announcement');
      }
      continue;
    }
    if(p&&p.t==='recall'&&p.targetMid){
      const targetMsg=gs.messages.find(m=>m&&m.mid===p.targetMid);
      if(targetMsg&&!targetMsg.recall&&(env.authorFp===targetMsg.authorFp||GP.canManageGroup(g,env.authorFp))){
        targetMsg.recall=true;targetMsg.text='';targetMsg.img=null;targetMsg.audio=null;targetMsg.file=null;targetMsg.fileData=null;targetMsg.attachment=null;targetMsg.burnClip=null;
        recalled++;
      }
      continue;
    }
    if(p&&(p.t==='edit'||p.kind==='edit'||env.kind==='edit')&&p.targetMid){
      const targetMsg=gs.messages.find(m=>m&&m.mid===p.targetMid);
      const nextText=String(p.text||'').trim().slice(0,4000);
      if(targetMsg&&nextText&&!targetMsg.recall&&!targetMsg.burned&&env.authorFp===targetMsg.authorFp){
        targetMsg.text=nextText;
        targetMsg.edited=true;
        if(gs.messages[gs.messages.length-1]===targetMsg){
          gs.last=`${targetMsg.from||''}: ${nextText}`.replace(/^:\s*/,'');
        }
        edited++;
      }
      continue;
    }
    const isMine=env.authorFp===state.me.fp;
    const sender=String(p.from||(g.roster&&g.roster[env.authorFp]&&g.roster[env.authorFp].nick)||'成员').slice(0,32);
    const txt=String(p.text||(p.burnClip?'[阅后即焚媒体]':(p.driveFile?`[群云盘文件] ${p.driveFile.name||''}`:'')));
    const burnSec=normalizeBurnSec(p.burnSec);
    const myCode=(targetWs&&targetWs.kind==='cloud'?(targetWs.code||state.me.code||''):'');
    const myNick=(targetWs&&targetWs.kind==='cloud'?(targetWs.cloudNick||state.me.name||''):(state.me.localNick||state.me.name||''));
    const mentions=typeof GP.normalizeMentions==='function'?GP.normalizeMentions(p.mentions,{group:g,authorFp:env.authorFp}):(p.mentions||null);
    const mentionMe=Boolean(!isMine&&typeof GP.isMessageMentioningMe==='function'&&GP.isMessageMentioningMe(g,{text:txt,mentions,authorFp:env.authorFp},{myCode,myFp:state.me.fp,myNick,authorFp:env.authorFp}));
    const nearBottom=typeof window!=='undefined'?window.__cfwMobileNearBottom!==false:true;
    const mentionUnread=Boolean(mentionMe&&(!viewingGrp||!nearBottom));
    const msgObj={
      who:isMine?'me':'them',
      from:sender,
      authorFp:env.authorFp,
      text:txt,
      ...(mentions?{mentions}:{}),
      ...(mentionMe?{mentionMe:true,mentionUnread}:{}),
      replyTo:p.replyTo||null,
      attachment:p.attachment||null,
      burnClip:p.burnClip||null,
      driveFile:p.driveFile||null,
      isAiBot:!!p.isAiBot,
      time:formatTsTime(env.ts),
      ts:Number(env.ts)||Date.now(),
      mid:env.mid,
      read:isMine||viewingGrp,
      ...(burnSec>0?{burnSec,burnAt:null}:{}),
      ...(isMine?{receipt:'delivered'}:{}),
      ...(isSync?{ledgerSynced:true}:{})
    };
    if(burnSec>0&&(viewingGrp||isMine))armBurnMessage(msgObj);
    if(p.driveFile&&p.driveFile.fileId&&p.driveFile.keyB64){
      state.driveKeys[p.driveFile.fileId]={keyB64:p.driveFile.keyB64,ivB64:p.driveFile.ivB64||'',name:p.driveFile.name||'加密文件',mime:p.driveFile.mime||'application/octet-stream',roomId:g.groupId};
    }
    gs.messages.push(msgObj);
    existingMids.add(env.mid);
    inserted++;
    latestMsg=msgObj;
    if(!isMine&&msgObj.mentionMe)mentionAlertMsg=msgObj;
    if(!isSync&&!isMine&&!viewingGrp)gs.unread=(gs.unread||0)+1;
  }

  if(inserted>0){
    gs.messages.sort((a,b)=>(Number(a&&a.ts)||0)-(Number(b&&b.ts)||0));
    const tail=gs.messages[gs.messages.length-1];
    if(tail){
      gs.last=tail.recall?'此消息已撤回':`${tail.from||''}: ${tail.text||''}`.replace(/^:\s*/,'');
      gs.time=tail.time||nowTime();
      gs.lastTs=Number(tail.ts)||Date.now();
    }
    if(isSync){
      state.lastLedgerSyncBanner={gid:g.groupId,count:inserted,ts:Date.now()};
      setTimeout(()=>{
        if(state.lastLedgerSyncBanner&&state.lastLedgerSyncBanner.gid===g.groupId&&(Date.now()-state.lastLedgerSyncBanner.ts)>=5500){
          state.lastLedgerSyncBanner=null;
          notifyF7('ledger-sync');
        }
      },6000);
    }else{
      const alertMsg=mentionAlertMsg||(latestMsg&&latestMsg.who==='them'?latestMsg:null);
      if(alertMsg&&alertMsg.who==='them'){
        triggerMobileIncomingAlert({
          chatId:g.id,
          title:g.name||'群聊消息',
          preview:`${alertMsg.from}: ${alertMsg.text}`,
          kind:'msg',
          wsId:targetWs.id,
          mentionMe:Boolean(alertMsg.mentionMe),
          mentionAll:Boolean(alertMsg.mentions&&alertMsg.mentions.all)
        });
      }
    }
    if(!isSync&&viewingGrp&&typeof emitMobileSelfReadSync==='function'){
      emitMobileSelfReadSync(targetWs,g,gs,[]);
    }
  }
  return {inserted,recalled,edited,announcementApplied};
}

async function triggerGroupHostSyncWithPeer(g,peerFp,{force=false}={}){
  const GP=getMobileGP();
  if(!GP||!g||!g.group||!peerFp||peerFp===state.me.fp||g.disbanded)return false;
  const sched=getMobileHostSyncScheduler();
  if(!force&&!sched.canSync(g.groupId,peerFp))return false;
  sched.markSynced(g.groupId,peerFp);
  const digest=GP.buildLedgerDigest(g.ledgerEvents||[],GP.DEFAULT_LEDGER_WINDOW);
  const rec=g.roster&&g.roster[peerFp];
  const fMatch=(state.friends||[]).find(x=>x&&!x.group&&x.fp===peerFp);
  sendMobileControlReliable(peerFp,{
    t:'g-host-sync-head',
    gid:g.groupId,
    count:digest.count,
    latestTs:digest.latestTs,
    mids:digest.mids
  },{wsId:state.activeWsId,code:(rec&&rec.code)||(fMatch&&fMatch.code)||null,pub:(rec&&rec.pub)||(fMatch&&fMatch.pub)||null});
  return true;
}

async function pullGroupCloudLedger(g,targetWs=null){
  const GP=getMobileGP(),MC=getMobileMC();
  if(!GP||!MC||!g||!g.group||g.disbanded)return 0;
  if(g.ledgerMode!=='cloud'||!g.ledgerToken||state.activeWsId==='local'||!hasActiveMod('offline-mailbox'))return 0;
  const tok=await ensureMobileModToken();
  if(!tok)return 0;
  const wss=ensureMobileWorkspaces();
  const ws=targetWs||wss[state.activeWsId]||wss.local;
  const base=(ws&&ws.serverUrl)||API;
  try{
    const res=await MC.groupLedgerPull(base,tok,g.ledgerToken,{groupId:g.groupId,after:Number(g.cloudSeq)||0,limit:100},{fetchImpl:modFetchImpl});
    if(!res||!res.ok||!Array.isArray(res.events)||!res.events.length)return 0;
    const normalizedEvents=res.events.map(ev=>({
      v:1,
      gid:ev.groupId||g.groupId,
      mid:ev.eventId||ev.mid,
      authorFp:ev.authorFp,
      ts:Number(ev.ts)||Date.now(),
      kind:ev.kind||'msg',
      cipher:ev.cipher,
      iv:ev.iv,
      heads:ev.heads||{}
    }));
    const merged=GP.mergeLedgerEvents(g.ledgerEvents||[],normalizedEvents,GP.MAX_LEDGER_EVENTS);
    g.ledgerEvents=merged.merged;
    const maxSeq=res.events.reduce((acc,ev)=>Math.max(acc,Number(ev.seq)||0),Number(g.cloudSeq)||0);
    if(maxSeq>Number(g.cloudSeq||0))g.cloudSeq=maxSeq;
    const dec=await decryptAndInsertGroupEvents(g,ws,merged.addedEvents,{isSync:true});
    persist();
    if(dec.inserted>0||dec.recalled>0){
      render();
      if(dec.inserted>0)showToast(`✨ 已从云端账本补录 +${dec.inserted} 条加密记录`);
    }
    return dec.inserted;
  }catch(e){
    return 0;
  }
}

async function syncGroupLedgerNow(gid,{silent=false}={}){
  const g=findMobileGroup(state.friends,gid);
  if(!g||!g.group)return 0;
  const GP=getMobileGP();
  let pulled=0;
  if(g.ledgerMode==='cloud'&&g.ledgerToken&&state.activeWsId!=='local'&&hasActiveMod('offline-mailbox')){
    pulled+=await pullGroupCloudLedger(g);
  }
  if(GP&&!g.disbanded){
    const meeting=getGroupMeetingState(g);
    const hosts=(meeting.onlineHosts||[]).filter(hfp=>hfp&&hfp!==state.me.fp);
    for(const hfp of hosts){
      await triggerGroupHostSyncWithPeer(g,hfp,{force:true});
    }
    if(!silent&&pulled===0){
      if(g.ledgerMode==='cloud'&&hasActiveMod('offline-mailbox'))showToast('云端密文账本已是最新');
      else if(hosts.length)showToast(`已向 ${hosts.length} 位在线主持发起加密账本同步`);
      else showToast('当前无其他在线主持，等待主持人上线自动收敛');
    }
  }
  return pulled;
}

async function syncAllActiveGroupLedgers(){
  const groups=(state.friends||[]).filter(g=>g&&g.group&&!g.disbanded);
  for(const g of groups){
    if(g.ledgerMode==='cloud'&&g.ledgerToken&&hasActiveMod('offline-mailbox')){
      await pullGroupCloudLedger(g).catch(()=>{});
    }else{
      const meeting=getGroupMeetingState(g);
      for(const hfp of (meeting.onlineHosts||[])){
        if(hfp&&hfp!==state.me.fp)await triggerGroupHostSyncWithPeer(g,hfp).catch(()=>{});
      }
    }
  }
}

async function handleMobileGroupIncoming(fp,object,meta=null){
  const GP=getMobileGP();
  const preferredApi=(meta&&meta.api)||(window.MobileNet&&MobileNet.api)||API;
  const rawGid=(object.env&&object.env.gid)||object.gid||object.groupId||(object.group&&(object.group.groupId||object.group.id))||'';
  const ctx=resolveGroupWorkspace(preferredApi,meta&&meta.wsId,rawGid);
  const targetWs=ctx.ws,wsFriends=ctx.friends,wsSessions=ctx.sessions;
  const senderFriend=wsFriends.find(x=>x&&!x.group&&x.fp===fp);

  if(object.t==='g-invite'&&object.group&&object.group.name){
    const gname=String(object.group.name).slice(0,32);
    const invGid=String(object.group.groupId||object.group.id||'').trim();
    if(!findMobileGroup(wsFriends,invGid,gname)){
      const inv={
        fromFp:fp,
        fromName:(senderFriend&&(senderFriend.cloudNick||senderFriend.localNick||senderFriend.name))||'好友',
        wsId:targetWs.id,
        group:{
          id:invGid||null,
          groupId:invGid||null,
          name:gname,
          vc:String(object.group.vc||''),
          announcement:String(object.group.announcement||''),
          welcomeText:String(object.group.welcomeText||''),
          ownerFp:String(object.group.ownerFp||fp),
          ledgerMode:object.group.ledgerMode==='cloud'?'cloud':'meeting',
          memberFps:Array.isArray(object.group.memberFps)?object.group.memberFps:[]
        }
      };
      if(!Array.isArray(state.pendingGroupInvites))state.pendingGroupInvites=[];
      const dupIdx=state.pendingGroupInvites.findIndex(x=>x&&x.fromFp===fp&&x.group&&((invGid&&(x.group.groupId===invGid||x.group.id===invGid))||x.group.name===gname));
      if(dupIdx>=0)state.pendingGroupInvites[dupIdx]=inv;
      else state.pendingGroupInvites.push(inv);
      state.pendingGroupInvite=state.pendingGroupInvites[0]||null;
      if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){window.__cfwF7Modal('group-invite',state.pendingGroupInvite);}
      else{showToast(`收到群聊「${gname}」邀请，验证码校验后可加入`);}
      triggerMobileIncomingAlert({chatId:(senderFriend&&senderFriend.id)||invGid||'group-invite',title:`群聊邀请 · ${gname}`,preview:`${inv.fromName} 邀请你加入群聊「${gname}」`,kind:'msg',wsId:targetWs.id});
      notifyF7('group-invite');
    }
    return;
  }

  if(object.t==='g-join'&&(object.gid||object.groupId)){
    const g=findMobileGroup(wsFriends,object.gid||object.groupId,object.groupName);
    if(!g)return;
    normalizeMobileGroup(g,wsFriends);
    const canManage=GP?GP.canManageGroup(g,state.me.fp):(!g.ownerFp||g.ownerFp===state.me.fp);
    if(!canManage)return;
    // 严格核验入群验证码
    const expectedVc=String(g.vc||'').replace(/\s+/g,'');
    const incomingVc=String(object.vc||'').replace(/\s+/g,'');
    if(expectedVc&&incomingVc!==expectedVc)return;
    const mFp=String(object.memberFp||fp);
    const mNick=String(object.member||(senderFriend&&(senderFriend.cloudNick||senderFriend.localNick||senderFriend.name))||'成员').slice(0,32);
    const mCode=String(object.memberCode||(senderFriend&&senderFriend.code)||'').trim();
    const mPub=object.memberPub||(senderFriend&&senderFriend.pub)||null;
    if(GP){
      const res=GP.addGroupMember(g,state.me.fp,{fp:mFp,code:mCode,nick:mNick,pub:mPub});
      if(!res.ok)return;
      Object.assign(g,res.group);
    }else{
      g.roster=g.roster||{};
      g.roster[mFp]={fp:mFp,code:mCode,nick:mNick,pub:mPub,joinedAt:Date.now()};
    }
    if(Array.isArray(g.pendingInviteFps))g.pendingInviteFps=g.pendingInviteFps.filter(x=>x!==mFp);
    syncGroupRosterToLegacyFields(g);
    syncMobileWorkspacePeers();
    if(GP){
      const snap=GP.buildMetaSnapshot(g);
      sendGroupControlToRoster(g,snap,targetWs.id);
    }
    if(Array.isArray(g.ledgerEvents)&&g.ledgerEvents.length&&GP&&GP.isHostRole(g,state.me.fp)){
      setTimeout(()=>{triggerGroupHostSyncWithPeer(g,mFp,{force:true}).catch(()=>{});},600);
    }
    persist();render();showToast(`${mNick} 加入了群聊「${g.name}」`);
    return;
  }

  if(object.t==='g-meta'&&object.gid&&GP){
    let g=findMobileGroup(wsFriends,object.gid,object.name);
    const res=GP.applyGroupMeta(g,object,fp,state.me.fp);
    if(!res.applied)return;
    if(!g){
      g={
        ...res.group,
        id:res.group.groupId,
        group:true,
        online:true,
        mode:res.group.ledgerMode==='cloud'?'云端账本常驻 · 端到端加密':'主持人同步模式 · 端到端加密',
        members:[],
        memberFps:[],
        ledgerEvents:[],
        fp:res.group.groupId,
        real:false,
        whale:true
      };
      wsFriends.unshift(g);
      wsSessions[g.id]=wsSessions[g.id]||{unread:0,last:'已同步群聊信息',time:nowTime(),lastTs:Date.now(),messages:[]};
      if(!res.kickedSelf)ensureMobileGroupWelcomeCard(g,wsSessions);
    }else{
      const prevRev=Number(g.rev||0);
      Object.assign(g,res.group);
      g.mode=g.ledgerMode==='cloud'?'云端账本常驻 · 端到端加密':'主持人同步模式 · 端到端加密';
      if(prevRev===0&&!res.kickedSelf)ensureMobileGroupWelcomeCard(g,wsSessions);
    }
    syncGroupRosterToLegacyFields(g);
    syncMobileWorkspacePeers();
    if(res.kickedSelf){
      showToast(`你已被移出群聊「${g.name}」`,true);
    }else if(res.disbanded){
      showToast(`群主已解散群聊「${g.name}」`,true);
    }else if(res.becameHost){
      showToast(`你已被设为「${g.name}」主持人 · 本机在线时将参与开会主持与加密账本同步（可在群设置退出主持）`);
    }
    persist();render();
    if(!res.kickedSelf&&!res.disbanded&&g.ledgerMode==='cloud'&&g.ledgerToken){
      pullGroupCloudLedger(g,targetWs).catch(()=>{});
    }
    return;
  }

  if(object.t==='g-sealed'&&object.env&&GP){
    const env=object.env;
    const g=findMobileGroup(wsFriends,env.gid);
    if(!g||g.disbanded)return;
    normalizeMobileGroup(g,wsFriends);
    if(env.authorFp&&fp&&env.authorFp!==fp&&!GP.isHostRole(g,fp))return;
    const merged=GP.mergeLedgerEvents(g.ledgerEvents||[],[env],GP.MAX_LEDGER_EVENTS);
    g.ledgerEvents=merged.merged;
    const dec=await decryptAndInsertGroupEvents(g,targetWs,[env],{isSync:false});
    if(dec.inserted>0||dec.recalled>0||dec.edited>0||dec.announcementApplied>0){
      persist();render();
    }
    return;
  }

  if(object.t==='g-recall'&&object.gid&&object.mid){
    const g=findMobileGroup(wsFriends,object.gid);
    if(!g)return;
    const gs=wsSessions[g.id];
    const targetMsg=gs&&Array.isArray(gs.messages)?gs.messages.find(m=>m&&m.mid===object.mid):null;
    const allowed=targetMsg&&(targetMsg.authorFp===fp||(GP&&GP.canManageGroup(g,fp)));
    if(allowed&&!targetMsg.recall){
      targetMsg.recall=true;targetMsg.text='';targetMsg.img=null;targetMsg.audio=null;targetMsg.file=null;targetMsg.fileData=null;targetMsg.attachment=null;targetMsg.burnClip=null;
      gs.last='此消息已撤回';
      if(GP){
        const revEv={v:1,gid:g.groupId,mid:'rc:'+object.mid,authorFp:fp,ts:Date.now(),kind:'recall',targetMid:object.mid};
        g.ledgerEvents=GP.mergeLedgerEvents(g.ledgerEvents||[],[revEv],GP.MAX_LEDGER_EVENTS).merged;
      }
      persist();render();
    }
    return;
  }

  if(object.t==='g-host-sync-head'&&object.gid&&GP){
    const g=findMobileGroup(wsFriends,object.gid);
    if(!g||g.disbanded)return;
    const missing=GP.computeMissingMids(g.ledgerEvents||[],object.mids||[]);
    const rec=g.roster&&g.roster[fp];
    if(missing.length){
      sendMobileControlReliable(fp,{
        t:'g-host-sync-req',
        gid:g.groupId,
        mids:missing.slice(0,GP.MAX_SYNC_BATCH)
      },{wsId:targetWs.id,code:(rec&&rec.code)||(senderFriend&&senderFriend.code)||null,pub:(rec&&rec.pub)||(senderFriend&&senderFriend.pub)||null});
    }
    // 双向收敛：若我也是主持且本地有对端缺失的消息，按冷却节流回发我的摘要
    if(GP.isHostRole(g,state.me.fp)){
      const remoteSet=new Set(Array.isArray(object.mids)?object.mids:[]);
      const iHaveExtra=(g.ledgerEvents||[]).some(ev=>ev&&ev.mid&&!remoteSet.has(ev.mid));
      if(iHaveExtra){
        triggerGroupHostSyncWithPeer(g,fp,{force:false}).catch(()=>{});
      }
    }
    return;
  }

  if(object.t==='g-host-sync-req'&&object.gid&&GP){
    const g=findMobileGroup(wsFriends,object.gid);
    if(!g||g.disbanded)return;
    const batch=GP.selectEventsByMids(g.ledgerEvents||[],object.mids||[],GP.MAX_SYNC_BATCH);
    if(!batch.length)return;
    const rec=g.roster&&g.roster[fp];
    sendMobileControlReliable(fp,{
      t:'g-host-sync-patch',
      gid:g.groupId,
      events:batch
    },{wsId:targetWs.id,code:(rec&&rec.code)||(senderFriend&&senderFriend.code)||null,pub:(rec&&rec.pub)||(senderFriend&&senderFriend.pub)||null});
    return;
  }

  if(object.t==='g-host-sync-patch'&&object.gid&&GP){
    const g=findMobileGroup(wsFriends,object.gid);
    if(!g||g.disbanded||!Array.isArray(object.events))return;
    const merged=GP.mergeLedgerEvents(g.ledgerEvents||[],object.events,GP.MAX_LEDGER_EVENTS);
    g.ledgerEvents=merged.merged;
    const dec=await decryptAndInsertGroupEvents(g,targetWs,merged.addedEvents,{isSync:true});
    if(dec.inserted>0||dec.recalled>0||dec.edited>0||dec.announcementApplied>0){
      persist();render();
      if(dec.inserted>0)showToast(`✨ 已从群主持账本补录 +${dec.inserted} 条加密记录`);
    }
    return;
  }

  if(object.t==='g-leave'&&object.gid){
    const g=findMobileGroup(wsFriends,object.gid,object.groupName);
    if(!g)return;
    const leaveName=String(object.member||(g.roster&&g.roster[fp]&&g.roster[fp].nick)||(senderFriend&&(senderFriend.cloudNick||senderFriend.localNick||senderFriend.name))||'成员').slice(0,32);
    if(g.roster&&g.roster[fp])delete g.roster[fp];
    if(Array.isArray(g.admins))g.admins=g.admins.filter(x=>x!==fp);
    if(Array.isArray(g.hosts))g.hosts=g.hosts.filter(x=>x!==fp);
    if(Array.isArray(g.pendingInviteFps))g.pendingInviteFps=g.pendingInviteFps.filter(x=>x!==fp);
    syncGroupRosterToLegacyFields(g);
    if(GP&&GP.canManageGroup(g,state.me.fp)){
      g.rev=Number(g.rev||1)+1;
      g.updatedAt=Date.now();
      sendGroupControlToRoster(g,GP.buildMetaSnapshot(g),targetWs.id);
    }
    syncMobileWorkspacePeers();
    persist();render();showToast(`${leaveName} 退出了群聊「${g.name}」`);
    return;
  }

  // 兼容旧版 g-members 与 gmsg
  if(object.t==='g-members'&&object.gid){
    const g=findMobileGroup(wsFriends,object.groupId||object.gid,object.gid);
    if(g&&(!g.ownerFp||g.ownerFp===fp)){
      const myNick=targetWs.kind==='cloud'?(targetWs.cloudNick||state.me.name||''):(state.me.localNick||state.me.name||'');
      g.members=(object.members||[]).filter(m=>m&&m!==myNick);
      if(Array.isArray(object.memberFps))g.memberFps=object.memberFps.filter(x=>x&&x!==state.me.fp);
      persist();render();
    }
    return;
  }
  if(object.t==='gmsg'&&object.gid){
    const g=findMobileGroup(wsFriends,object.gid);
    if(!g)return;
    const gs=wsSessions[g.id]||(wsSessions[g.id]={unread:0,last:'',time:nowTime(),lastTs:Date.now(),messages:[]});
    if(object.id&&(gs.messages||[]).some(m=>m&&m.mid&&m.mid===object.id))return;
    const sender=String(object.from||(senderFriend&&(senderFriend.cloudNick||senderFriend.name))||'成员');
    const txt=String(object.text||'');
    const isActiveWs=targetWs.id===state.activeWsId;
    const viewingGrp=isActiveWs&&state.page==='chat'&&state.chatId===g.id&&!isMobileInBackground();
    const myCode=(targetWs&&targetWs.kind==='cloud'?(targetWs.code||state.me.code||''):'');
    const myNick=(targetWs&&targetWs.kind==='cloud'?(targetWs.cloudNick||state.me.name||''):(state.me.localNick||state.me.name||''));
    const mentions=(GP&&typeof GP.normalizeMentions==='function')?GP.normalizeMentions(object.mentions,{group:g,authorFp:fp}):(object.mentions||null);
    const mentionMe=Boolean(GP&&typeof GP.isMessageMentioningMe==='function'&&GP.isMessageMentioningMe(g,{text:txt,mentions,authorFp:fp},{myCode,myFp:state.me.fp,myNick,authorFp:fp}));
    const nearBottom=typeof window!=='undefined'?window.__cfwMobileNearBottom!==false:true;
    const mentionUnread=Boolean(mentionMe&&(!viewingGrp||!nearBottom));
    const gMsg={who:'them',from:sender,authorFp:fp,text:txt,...(mentions?{mentions}:{}),...(mentionMe?{mentionMe:true,mentionUnread}:{}),replyTo:object.replyTo||null,time:nowTime(),ts:Date.now(),mid:object.id||('gm:'+Date.now()),read:viewingGrp};
    gs.messages=gs.messages||[];gs.messages.push(gMsg);
    gs.last=`${sender}: ${txt}`;gs.time=nowTime();gs.lastTs=Date.now();
    if(!viewingGrp)gs.unread=(gs.unread||0)+1;
    triggerMobileIncomingAlert({chatId:g.id,title:g.name||'群聊消息',preview:`${sender}: ${txt}`,kind:'msg',wsId:targetWs.id,mentionMe,mentionAll:Boolean(mentions&&mentions.all)});
    persist();render();
  }
}

/* ---------- 5. 群治理操作（改名/公告/管理员≤3/主持人不限/邀人/踢人轮换令牌/解散/撤回） ---------- */
function openGroupManage(gid){
  const g=findMobileGroup(state.friends,gid||state.chatId);
  if(!g)return;
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){
    window.__cfwF7Modal('group-manage',{gid:g.groupId||g.id});
  }
}
function openGroupCloudDrive(gid){
  const g=findMobileGroup(state.friends,gid||state.chatId);
  const roomId=(g&&(g.groupId||g.id))||state.chatId||'default';
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){
    window.__cfwF7Modal('cloud-drive',{roomId,title:g?g.name:'群加密云盘'});
  }
}
function updateGroupInfo(gid,{name,announcement,welcomeText}={}){
  const GP=getMobileGP();
  const g=findMobileGroup(state.friends,gid);
  if(!GP||!g)return {ok:false,error:'group_not_found'};
  let changed=false;
  let annEvent=null;
  const cleanName=name!==undefined?String(name).trim():undefined;
  if(cleanName!==undefined&&cleanName!==String(g.name||'')){
    const nameRes=GP.updateGroupMetaInfo(g,state.me.fp,{name:cleanName});
    if(!nameRes.ok){
      showToast(nameRes.error==='forbidden'?'仅群主或管理员可修改群资料':nameRes.error==='invalid_group_name'?'群名称需 1–32 个字符':`更新失败：${nameRes.error}`,true);
      return nameRes;
    }
    Object.assign(g,nameRes.group);
    changed=true;
  }
  const annChanged=announcement!==undefined&&String(announcement).trim()!==String(g.announcement||'');
  const welChanged=welcomeText!==undefined&&String(welcomeText).trim()!==String(g.welcomeText||'');
  if((annChanged||welChanged)&&typeof GP.createGroupAnnouncementEvent==='function'){
    const nextAnn=announcement!==undefined?String(announcement).trim():String(g.announcement||'');
    const nextWel=welcomeText!==undefined?String(welcomeText).trim():g.welcomeText;
    const myRec=(g.roster&&g.roster[state.me.fp])||{};
    const annRes=GP.createGroupAnnouncementEvent(g,state.me.fp,{
      text:nextAnn,
      ...(welcomeText!==undefined?{welcomeText:nextWel}:{}),
      pinned:Boolean(nextAnn),
      authorCode:myRec.code||state.me.code||'',
      authorNick:myRec.nick||currentMobileDisplayNick()
    });
    if(!annRes.ok){
      showToast(annRes.error==='forbidden'?'仅群主或管理员可修改群资料':`更新失败：${annRes.error}`,true);
      return annRes;
    }
    Object.assign(g,annRes.group);
    annEvent=annRes.event;
    changed=true;
  }else if(annChanged||welChanged){
    const patch={};
    if(announcement!==undefined)patch.announcement=announcement;
    if(welcomeText!==undefined)patch.welcomeText=welcomeText;
    const res=GP.updateGroupMetaInfo(g,state.me.fp,patch);
    if(!res.ok){
      showToast(res.error==='forbidden'?'仅群主或管理员可修改群资料':`更新失败：${res.error}`,true);
      return res;
    }
    if(res.changed){Object.assign(g,res.group);changed=true;}
  }
  if(!changed)return {ok:true,group:g,changed:false};
  const gs=state.sessions[g.id]||(state.sessions[g.id]={unread:0,last:'',time:nowTime(),lastTs:Date.now(),messages:[]});
  const readKey=getMobileAnnReadKey(g);
  if(readKey)gs.readAnnouncementId=readKey;
  syncGroupRosterToLegacyFields(g);
  if(annEvent){
    sendSealedGroupMessage(g,annEvent,{kind:'group-announcement',mid:annEvent.id,ts:annEvent.updatedAt}).catch(()=>{});
  }
  sendGroupControlToRoster(g,GP.buildMetaSnapshot(g),state.activeWsId);
  persist();render();notifyF7('group-announcement');
  showToast('已更新群资料并同步至全群');
  return {ok:true,group:g,changed:true,event:annEvent};
}
function setGroupMemberRole(gid,targetFp,{admin,host}={}){
  const GP=getMobileGP();
  const g=findMobileGroup(state.friends,gid);
  if(!GP||!g)return {ok:false,error:'group_not_found'};
  let res={ok:false,error:'no_op'};
  if(admin!==undefined){
    res=GP.setGroupAdmin(g,state.me.fp,targetFp,!!admin);
  }else if(host!==undefined){
    res=GP.setGroupHost(g,state.me.fp,targetFp,!!host);
  }
  if(!res.ok){
    const msgMap={
      owner_only:'仅群主可任免管理员',
      max_admins_reached:`管理员最多设置 ${GP.MAX_ADMINS} 名`,
      already_privileged_host:'群主和管理员已自动具备主持人身份',
      forbidden:'权限不足'
    };
    showToast(msgMap[res.error]||`角色变更失败：${res.error}`,true);
    return res;
  }
  if(!res.changed)return res;
  Object.assign(g,res.group);
  syncGroupRosterToLegacyFields(g);
  sendGroupControlToRoster(g,GP.buildMetaSnapshot(g),state.activeWsId);
  persist();render();
  const targetNick=(g.roster&&g.roster[targetFp]&&g.roster[targetFp].nick)||'成员';
  if(admin!==undefined)showToast(admin?`已任命「${targetNick}」为管理员`:`已撤销「${targetNick}」的管理员`);
  else if(targetFp===state.me.fp&&host===false)showToast('你已自愿退出本群主持人身份');
  else showToast(host?`已设「${targetNick}」为主持人`:`已取消「${targetNick}」的主持人身份`);
  return res;
}
function setGroupMemberMute(gid,targetFp,durationSec){
  const GP=getMobileGP();
  const g=findMobileGroup(state.friends,gid);
  if(!GP||!g||typeof GP.setGroupMute!=='function')return {ok:false,error:'group_not_found'};
  const res=GP.setGroupMute(g,state.me.fp,targetFp,durationSec);
  if(!res.ok){
    const msgMap={
      cannot_mute_owner:state.uiLang==='en'?'Cannot mute group owner':'无法禁言群主',
      cannot_mute_privileged:state.uiLang==='en'?'Admins cannot mute owner or other admins':'管理员无法禁言群主或其他管理员',
      forbidden:state.uiLang==='en'?'Permission denied':'权限不足',
      member_not_found:state.uiLang==='en'?'Member not found':'未找到该群成员',
      group_disbanded:state.uiLang==='en'?'Group is disbanded':'群聊已解散'
    };
    showToast(msgMap[res.error]||mobT('toast.actionFailed',{reason:res.error}),true);
    return res;
  }
  Object.assign(g,res.group);
  syncGroupRosterToLegacyFields(g);
  sendGroupControlToRoster(g,GP.buildMetaSnapshot(g),state.activeWsId);
  persist();render();notifyF7('group-mute');
  const targetNick=(g.roster&&g.roster[targetFp]&&g.roster[targetFp].nick)||mobT('group.roleMember');
  if(res.muted){
    showToast(mobT('group.muteSuccess',{name:targetNick}));
  }else{
    showToast(mobT('group.unmuteSuccess',{name:targetNick}));
  }
  return res;
}
function inviteToExistingGroup(gid,peerFps){
  const GP=getMobileGP();
  const g=findMobileGroup(state.friends,gid);
  if(!g||g.disbanded)return 0;
  if(GP&&!GP.canManageGroup(g,state.me.fp)){showToast('仅群主或管理员可邀请新成员',true);return 0;}
  const fps=Array.isArray(peerFps)?peerFps:[peerFps];
  let sent=0;
  fps.forEach(tfp=>{
    const peer=(state.friends||[]).find(x=>x&&!x.group&&x.real&&(x.fp===tfp||x.id===tfp));
    if(!peer||!peer.fp||(g.roster&&g.roster[peer.fp]))return;
    g.pendingInviteFps=Array.from(new Set([...(Array.isArray(g.pendingInviteFps)?g.pendingInviteFps:[]),peer.fp]));
    sendMobileControlReliable(peer.fp,{
      t:'g-invite',
      group:{
        id:g.groupId,
        groupId:g.groupId,
        name:g.name,
        vc:g.vc,
        announcement:g.announcement||'',
        welcomeText:g.welcomeText||'',
        ownerFp:g.ownerFp,
        ledgerMode:g.ledgerMode,
        memberFps:Object.keys(g.roster||{})
      }
    },{wsId:state.activeWsId,code:peer.code,pub:peer.pub});
    sent++;
  });
  if(sent>0){
    persist();render();
    showToast(`已向 ${sent} 位好友发送入群验证码邀请（验证码 ${g.vc}）`);
  }
  return sent;
}
async function kickGroupMember(gid,targetFp){
  const GP=getMobileGP(),MC=getMobileMC();
  const g=findMobileGroup(state.friends,gid);
  if(!GP||!g)return {ok:false,error:'group_not_found'};
  const prevToken=g.ledgerToken||'';
  const kickedRec=g.roster&&g.roster[targetFp];
  const res=GP.removeGroupMember(g,state.me.fp,targetFp);
  if(!res.ok){
    const msgMap={
      cannot_remove_privileged:'管理员无权移除群主或其他管理员',
      owner_must_disband:'群主不可直接退群，请使用「解散群聊」',
      forbidden:'无权执行移出操作'
    };
    showToast(msgMap[res.error]||`移出失败：${res.error}`,true);
    return res;
  }
  // 先向云端账本轮换 ledgerToken，彻底切断被踢成员后续拉取云端密文权限
  if(res.tokenRotated&&MC&&state.activeWsId!=='local'&&hasActiveMod('offline-mailbox')&&prevToken){
    try{
      const tok=await ensureMobileModToken();
      if(tok){
        await MC.groupLedgerRotateToken(API,tok,{groupId:g.groupId,oldToken:prevToken,newToken:res.group.ledgerToken},{fetchImpl:modFetchImpl});
      }
    }catch(e){}
  }
  Object.assign(g,res.group);
  syncGroupRosterToLegacyFields(g);
  const snap=GP.buildMetaSnapshot(g);
  sendGroupControlToRoster(g,snap,state.activeWsId);
  // 也通知被踢成员更新状态（不暴露新 ledgerToken）
  if(kickedRec&&kickedRec.fp){
    sendMobileControlReliable(kickedRec.fp,{...snap,ledgerToken:''},{wsId:state.activeWsId,code:kickedRec.code||null,pub:kickedRec.pub||null});
  }
  syncMobileWorkspacePeers();
  persist();render();
  showToast(`已将「${(kickedRec&&kickedRec.nick)||'成员'}」移出群聊${res.tokenRotated?'并已轮换云端账本密钥':''}`);
  return res;
}
async function disbandMobileGroup(gid){
  const GP=getMobileGP();
  const g=findMobileGroup(state.friends,gid);
  if(!GP||!g)return {ok:false,error:'group_not_found'};
  const ok=await askMobileConfirm(`确定解散群聊「${g.name}」？解散后全群将无法继续发言。`,{title:'解散群聊',confirmText:'确认解散',danger:true});
  if(!ok)return {ok:false,cancelled:true};
  const res=GP.disbandGroup(g,state.me.fp);
  if(!res.ok){showToast('仅群主可解散群聊',true);return res;}
  Object.assign(g,res.group);
  sendGroupControlToRoster(g,GP.buildMetaSnapshot(g),state.activeWsId);
  closeModal();
  persist();render();
  showToast(`已解散群聊「${g.name}」`);
  return res;
}
async function recallGroupMessage(gid,mid){
  const GP=getMobileGP();
  const g=findMobileGroup(state.friends,gid);
  if(!g||!mid)return false;
  const gs=state.sessions[g.id];
  const m=gs&&Array.isArray(gs.messages)?gs.messages.find(x=>x&&x.mid===mid):null;
  if(!m||m.recall)return false;
  const canRecall=m.who==='me'||(GP&&GP.canManageGroup(g,state.me.fp));
  if(!canRecall){showToast('仅本人或群主/管理员可撤回此消息',true);return false;}
  purgeMobileMessageFromOutbox(mid,m.attachment&&m.attachment.fileId);
  m.recall=true;m.text='';m.img=null;m.audio=null;m.file=null;m.fileData=null;m.attachment=null;m.burnClip=null;
  gs.last='此消息已撤回';
  if(GP){
    const revEv={v:1,gid:g.groupId,mid:'rc:'+mid,authorFp:state.me.fp,ts:Date.now(),kind:'recall',targetMid:mid};
    g.ledgerEvents=GP.mergeLedgerEvents(g.ledgerEvents||[],[revEv],GP.MAX_LEDGER_EVENTS).merged;
  }
  sendGroupControlToRoster(g,{t:'g-recall',gid:g.groupId,mid},state.activeWsId);
  persist();renderChat();showToast('已撤回群消息');
  return true;
}

/* ---------- 6. 发送加密群消息（单密文多信封 + 盲扇出 + 云端密文账本） ---------- */
async function sendSealedGroupMessage(g,plaintextObj,{mid,ts,localMessage,kind='msg'}={}){
  const GP=getMobileGP(),MC=getMobileMC();
  const wss=ensureMobileWorkspaces(),curWs=wss[state.activeWsId]||wss.local;
  const isCloud=curWs.kind==='cloud';
  const id=await MobileNet.ensureIdentity();
  normalizeMobileGroup(g,state.friends);
  // 确保自己在名册且公钥完整
  if(state.me.fp&&g.roster){
    g.roster[state.me.fp]={
      fp:state.me.fp,
      code:isCloud?(state.me.code||''):'',
      nick:currentMobileDisplayNick(),
      pub:state.me.pub||id.pub,
      joinedAt:(g.roster[state.me.fp]&&g.roster[state.me.fp].joinedAt)||Date.now()
    };
  }
  const recipients=GP.listRecipientMembers(g);
  const sealedEnv=await GP.sealGroupPayload({
    groupId:g.groupId,
    authorFp:state.me.fp,
    myPrivJwk:id.privateJwk,
    recipients,
    plaintextObj,
    kind:kind||'msg',
    mid,
    ts
  });
  const merged=GP.mergeLedgerEvents(g.ledgerEvents||[],[sealedEnv],GP.MAX_LEDGER_EVENTS);
  g.ledgerEvents=merged.merged;

  const others=recipients.filter(r=>r&&r.fp&&r.fp!==state.me.fp);
  let deliveredAny=false;
  if(isCloud&&MC){
    const tok=await ensureMobileModToken();
    const targetCodes=Array.from(new Set(others.map(r=>String(r.code||'').trim()).filter(Boolean)));
    if(targetCodes.length&&tok){
      const fanRes=await MC.sendFanout(API,'relay',{
        sessionToken:tok,
        from:state.me.fp,
        fromDeviceId:state.me.deviceId||undefined,
        targets:targetCodes,
        data:{t:'g-sealed',env:sealedEnv},
        fetchImpl:modFetchImpl
      }).catch(()=>null);
      if(fanRes&&fanRes.ok)deliveredAny=true;
    }
    if(g.ledgerMode==='cloud'&&g.ledgerToken&&hasActiveMod('offline-mailbox')&&tok){
      const appRes=await MC.groupLedgerAppend(API,tok,g.ledgerToken,sealedEnv,{fetchImpl:modFetchImpl}).catch(()=>null);
      if(appRes&&appRes.ok){
        deliveredAny=true;
        if(Number(appRes.seq)>Number(g.cloudSeq||0))g.cloudSeq=Number(appRes.seq);
      }
    }
  }else{
    // Local P2P 工作区：逐成员走 P2P 加密通道发送 g-sealed
    await Promise.all(others.map(async r=>{
      try{
        await MobileNet.sendTo(r.fp,{t:'g-sealed',env:sealedEnv});
        deliveredAny=true;
      }catch(e){
        const taskId='gmsg:'+mid+':'+r.fp;
        state.outbox.push({
          id:taskId,
          kind:'group-message',
          wsId:state.activeWsId||'local',
          sessionId:g.id,
          fp:r.fp,
          mid,
          payload:{t:'g-sealed',env:sealedEnv},
          attempts:0,
          nextAt:Date.now()+3000,
          createdAt:ts
        });
      }
    }));
  }
  if(localMessage){
    localMessage.receipt=(deliveredAny||others.length===0)?'delivered':'sent';
    if(typeof armBurnMessage==='function')armBurnMessage(localMessage);
  }
  persist();renderChat();
  if((kind||'msg')==='msg'&&typeof emitMobileSelfSentEcho==='function'){
    emitMobileSelfSentEcho(g,{mid,ts:ts||Date.now(),text:(plaintextObj&&plaintextObj.text)||'',from:(plaintextObj&&plaintextObj.from)||'',replyTo:(plaintextObj&&plaintextObj.replyTo)||null,mentions:(plaintextObj&&plaintextObj.mentions)||null,burnSec:(plaintextObj&&plaintextObj.burnSec)||0},Object.assign({t:'msg',id:mid,ts:ts||Date.now()},plaintextObj||{}),curWs);
  }
  return {ok:true,envelope:sealedEnv};
}

/* ---------- 7. 6 大用户侧 Mod 能力动作（AI Bot / 群加密云盘 / 阅后即焚媒体中转） ---------- */
async function askMobileAiBot(prompt,{mode='group',groupId=null}={}){
  const MC=getMobileMC();
  if(!MC||state.activeWsId==='local'||!hasActiveMod('ai-bot')){
    showToast('当前服务器未启用 AI Bot 助手模块',true);
    return {ok:false,error:'ai-bot-disabled'};
  }
  const cleanPrompt=String(prompt||'').trim();
  if(mode==='group'&&!/^@(?:bot|ai|助手)\b/i.test(cleanPrompt)){
    showToast('群聊仅支持显式 @bot / @ai / @助手 触发 AI，绝不旁听全群',true);
    return {ok:false,error:'passive-group-listening-forbidden'};
  }
  const tok=await ensureMobileModToken();
  if(!tok){showToast('会话未鉴权，无法调用 AI 助手',true);return {ok:false,error:'unauthorized'};}
  try{
    const res=await MC.askBot(API,tok,{mode,prompt:cleanPrompt,senderNick:currentMobileDisplayNick()},{fetchImpl:modFetchImpl});
    if(!res||!res.ok){
      showToast(`AI 助手回复失败：${(res&&(res.reason||res.error))||'服务不可用'}`,true);
      return res||{ok:false};
    }
    const replyText=String(res.reply||res.answer||res.text||'').trim();
    if(!replyText)return res;
    const targetChatId=groupId?((findMobileGroup(state.friends,groupId)||{}).id||state.chatId):state.chatId;
    const g=targetChatId?findMobileGroup(state.friends,targetChatId):null;
    const s=targetChatId?(state.sessions[targetChatId]||(state.sessions[targetChatId]={unread:0,messages:[]})):null;
    const now=Date.now();
    const botMid='bot:'+now.toString(36)+Math.floor(Math.random()*1e4);
    if(s){
      const botMsg={who:'them',from:'🤖 泡泡鲸助手',authorFp:state.me.fp,text:replyText,isAiBot:true,time:nowTime(),ts:now,mid:botMid,read:true};
      s.messages=s.messages||[];s.messages.push(botMsg);
      s.last=`🤖 泡泡鲸助手: ${replyText}`;s.time=nowTime();s.lastTs=now;
      persist();renderChat();
      if(g&&getMobileGP()){
        sendSealedGroupMessage(g,{text:replyText,from:'🤖 泡泡鲸助手',isAiBot:true},{mid:botMid,ts:now,localMessage:null}).catch(()=>{});
      }
    }
    return res;
  }catch(err){
    showToast(`AI 助手请求失败：${formatNetworkError(err,API)}`,true);
    return {ok:false,error:String(err&&err.message||err)};
  }
}

async function uploadGroupDriveFile(roomId,file){
  const MC=getMobileMC();
  if(!MC||state.activeWsId==='local'||!hasActiveMod('cloud-drive')){
    showToast('当前服务器未启用群文件加密云盘模块',true);
    return {ok:false,error:'cloud-drive-disabled'};
  }
  if(!file)return {ok:false,error:'file_required'};
  const tok=await ensureMobileModToken();
  if(!tok){showToast('请先完成云端会话鉴权',true);return {ok:false,error:'unauthorized'};}
  try{
    const arrayBuffer=await file.arrayBuffer();
    const res=await MC.uploadEncryptedDriveFile(API,tok,{
      roomId:String(roomId||'default'),
      name:file.name||'encrypted.bin',
      mime:file.type||'application/octet-stream',
      arrayBuffer
    },{fetchImpl:modFetchImpl});
    if(!res||!res.ok)throw new Error((res&&res.error)||'上传失败');
    const fid=res.file&&res.file.id;
    if(fid){
      state.driveKeys[fid]={keyB64:res.keyB64,ivB64:res.ivB64,name:file.name||'encrypted.bin',mime:file.type||'application/octet-stream',roomId:String(roomId||'default'),sha256:res.sha256};
      persist();
      // 若为群聊房间，顺带通过 E2E 群密文将解密密钥分发给群成员
      const g=findMobileGroup(state.friends,roomId);
      if(g&&getMobileGP()){
        const now=Date.now(),mid='drv:'+now.toString(36)+Math.floor(Math.random()*1e4);
        const driveFile={fileId:fid,name:file.name||'encrypted.bin',mime:file.type||'application/octet-stream',size:file.size||0,keyB64:res.keyB64,ivB64:res.ivB64};
        const gs=state.sessions[g.id]||(state.sessions[g.id]={unread:0,messages:[]});
        const localMsg={who:'me',from:currentMobileDisplayNick(),authorFp:state.me.fp,text:`[群加密云盘] ${driveFile.name}`,driveFile,time:nowTime(),ts:now,mid,receipt:'sent'};
        gs.messages=gs.messages||[];gs.messages.push(localMsg);
        gs.last=localMsg.text;gs.time=nowTime();gs.lastTs=now;
        sendSealedGroupMessage(g,{text:localMsg.text,from:currentMobileDisplayNick(),driveFile},{mid,ts:now,localMessage:localMsg}).catch(()=>{});
      }
    }
    showToast(`已端侧加密并上传至云盘：${file.name}`);
    notifyF7('cloud-drive');
    return res;
  }catch(err){
    showToast(`云盘上传失败：${err&&err.message||err}`,true);
    return {ok:false,error:String(err&&err.message||err)};
  }
}

async function listGroupDriveFiles(roomId=''){
  const MC=getMobileMC();
  if(!MC||state.activeWsId==='local'||!hasActiveMod('cloud-drive'))return {ok:false,files:[]};
  const tok=await ensureMobileModToken();
  if(!tok)return {ok:false,files:[]};
  try{
    const res=await MC.listDriveFiles(API,tok,roomId,{fetchImpl:modFetchImpl});
    const list=Array.isArray(res&&res.files)?res.files.map(item=>({
      ...item,
      hasLocalKey:!!(item&&item.id&&state.driveKeys[item.id])
    })):[];
    return {ok:!!(res&&res.ok),files:list};
  }catch(err){
    return {ok:false,files:[],error:String(err&&err.message||err)};
  }
}

async function downloadGroupDriveFile(fileId,keyB64='',ivB64='',fallbackName=''){
  const MC=getMobileMC();
  if(!MC||state.activeWsId==='local'||!hasActiveMod('cloud-drive')){
    showToast('当前服务器未启用加密云盘模块',true);
    return {ok:false};
  }
  const savedKey=state.driveKeys&&state.driveKeys[fileId];
  let useKey=String(keyB64||(savedKey&&savedKey.keyB64)||'').trim();
  const useIv=String(ivB64||(savedKey&&savedKey.ivB64)||'').trim();
  if(!useKey){
    const entered=await askMobilePrompt('输入文件端侧解密密钥（Base64）','',{placeholder:'服务器仅存密文，请输入上传者分享的密钥'});
    if(!entered||!entered.trim())return {ok:false,cancelled:true};
    useKey=entered.trim();
  }
  const tok=await ensureMobileModToken();
  if(!tok)return {ok:false,error:'unauthorized'};
  try{
    const res=await MC.downloadEncryptedDriveFile(API,tok,{fileId,keyB64:useKey,ivB64:useIv},{fetchImpl:modFetchImpl});
    if(!res||!res.ok||!res.bytes)throw new Error((res&&res.error)||'下载或解密失败');
    const name=fallbackName||(res.file&&res.file.name)||(savedKey&&savedKey.name)||'cfw-drive-file.bin';
    const mime=(res.file&&res.file.mime)||(savedKey&&savedKey.mime)||'application/octet-stream';
    if(window.CfwNative&&typeof window.CfwNative.saveDownload==='function'){
      const b64=mobileBytesToBase64(res.bytes);
      const savedPath=window.CfwNative.saveDownload(name,mime,b64);
      if(savedPath){showToast(`已解密并保存到 ${savedPath}`);return {ok:true,savedPath};}
    }
    const blob=new Blob([res.bytes],{type:mime});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');a.href=url;a.download=name;a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1500);
    showToast(`已解密并下载：${name}`);
    return {ok:true};
  }catch(err){
    showToast(`解密下载失败：${err&&err.message||err}`,true);
    return {ok:false,error:String(err&&err.message||err)};
  }
}

async function deleteGroupDriveFile(fileId){
  const MC=getMobileMC();
  if(!MC||state.activeWsId==='local'||!hasActiveMod('cloud-drive'))return {ok:false};
  const tok=await ensureMobileModToken();
  if(!tok)return {ok:false};
  try{
    const res=await MC.deleteDriveFile(API,tok,fileId,{fetchImpl:modFetchImpl});
    if(!res||!res.ok)throw new Error((res&&res.error)||'删除失败');
    if(state.driveKeys&&state.driveKeys[fileId])delete state.driveKeys[fileId];
    persist();notifyF7('cloud-drive');
    showToast('已从云盘删除加密文件');
    return res;
  }catch(err){
    showToast(`删除失败：${err&&err.message||err}`,true);
    return {ok:false,error:String(err&&err.message||err)};
  }
}

async function sendBurnMediaClip(chatId,file,kind=''){
  const MC=getMobileMC();
  if(!MC||state.activeWsId==='local'||!hasActiveMod('media-relay')){
    showToast('当前服务器未启用阅后即焚媒体中转模块',true);
    return {ok:false,error:'media-relay-disabled'};
  }
  const f=friend(chatId||state.chatId);
  if(!f||!file)return {ok:false};
  if(f.group){
    const meeting=getGroupMeetingState(f);
    if(!meeting.canSend){
      showToast('当前休会肃静，等待群主/管理员/主持人上线开会',true);
      return {ok:false,error:'quiet'};
    }
  }
  const tok=await ensureMobileModToken();
  if(!tok){showToast('会话未鉴权',true);return {ok:false};}
  const resolvedKind=kind||(String(file.type||'').startsWith('video/')?'video':'audio');
  try{
    const arrayBuffer=await file.arrayBuffer();
    const res=await MC.uploadBurnMediaClip(API,tok,{
      kind:resolvedKind,
      toCode:f.group?'':(f.code||''),
      arrayBuffer,
      burnOnFetch:true
    },{fetchImpl:modFetchImpl});
    if(!res||!res.ok||!res.clipId)throw new Error((res&&res.error)||'上传即焚媒体失败');
    const burnClip={
      clipId:res.clipId,
      keyB64:res.keyB64,
      ivB64:res.ivB64,
      kind:resolvedKind,
      name:file.name||(resolvedKind==='video'?'即焚视频.mp4':'即焚语音.webm'),
      mime:file.type||(resolvedKind==='video'?'video/mp4':'audio/webm'),
      expiresAt:res.expiresAt||0,
      burned:false
    };
    const now=Date.now(),mid='burn:'+now.toString(36)+Math.floor(Math.random()*1e4);
    const s=state.sessions[f.id]||(state.sessions[f.id]={unread:0,messages:[]});
    const label=`🔥 阅后即焚${resolvedKind==='video'?'视频':'语音'}`;
    const message={who:'me',from:currentMobileDisplayNick(),authorFp:state.me.fp,text:label,burnClip,time:nowTime(),ts:now,mid,receipt:(f.group||f.real)?'sending':'read'};
    s.messages=s.messages||[];s.messages.push(message);
    s.last=label;s.time=nowTime();s.lastTs=now;
    persist();renderChat();
    if(f.group&&getMobileGP()){
      await sendSealedGroupMessage(f,{text:label,from:currentMobileDisplayNick(),burnClip},{mid,ts:now,localMessage:message});
    }else if(f.real&&window.MobileNet){
      queueMobileMessage(f.id,f.fp,message,{t:'msg',kind:'burn-clip',id:mid,text:label,burnClip,ts:now});
      flushMobileOutbox(f.fp,true,{force:true}).catch(()=>{});
    }
    showToast('已发送阅后即焚媒体（拉取解密一次后服务端即刻销毁）');
    return {ok:true,burnClip};
  }catch(err){
    showToast(`发送即焚媒体失败：${err&&err.message||err}`,true);
    return {ok:false,error:String(err&&err.message||err)};
  }
}

async function openBurnMediaClip(clipMeta){
  const MC=getMobileMC();
  if(!MC||!clipMeta||!clipMeta.clipId||!clipMeta.keyB64){
    showToast('即焚媒体凭据无效或已销毁',true);
    return {ok:false};
  }
  if(clipMeta.burned){
    showToast('此阅后即焚媒体已查看并销毁',true);
    return {ok:false,burned:true};
  }
  const tok=await ensureMobileModToken();
  if(!tok){showToast('会话未鉴权',true);return {ok:false};}
  try{
    const res=await MC.fetchBurnMediaClip(API,tok,{clipId:clipMeta.clipId,keyB64:clipMeta.keyB64,ivB64:clipMeta.ivB64},{fetchImpl:modFetchImpl});
    if(!res||!res.ok||!res.bytes){
      clipMeta.burned=true;persist();renderChat();
      showToast('该即焚媒体已被他人查看销毁或已过期',true);
      return {ok:false,burned:true};
    }
    clipMeta.burned=true;
    // 在会话记录中同步标记已焚毁
    Object.values(state.sessions||{}).forEach(s=>{
      (s&&s.messages||[]).forEach(m=>{
        if(m&&m.burnClip&&m.burnClip.clipId===clipMeta.clipId)m.burnClip={...m.burnClip,burned:true};
      });
    });
    persist();renderChat();
    const mime=clipMeta.mime||(clipMeta.kind==='video'?'video/mp4':'audio/webm');
    const blobUrl=URL.createObjectURL(new Blob([res.bytes],{type:mime}));
    showToast('已解密播放 · 服务端密文已即时销毁');
    return {ok:true,blobUrl,kind:clipMeta.kind||'audio',mime,name:clipMeta.name||'阅后即焚媒体',burned:true};
  }catch(err){
    showToast(`解密即焚媒体失败：${err&&err.message||err}`,true);
    return {ok:false,error:String(err&&err.message||err)};
  }
}

function sendMessage(event){
  event.preventDefault();
  const input=document.getElementById('messageInput'),text=(input?.value||'').trim();
  if(!text||!state.chatId)return;
  if(state.activeWsId!=='local'){
    const bl=findMobileBlacklistedEntry(API);
    if(bl){showToast(`高危封锁禁止发消息 · ${formatBlacklistBlockMsg(bl)}`,true);return;}
  }
  const f=friend(state.chatId);
  if(f&&f.pubAlert){showToast('对方公钥发生异常变更，请先点击顶部安全提示核对指纹后再发送',true);return;}
  if(f&&f.group){
    normalizeMobileGroup(f,state.friends);
    const meeting=getGroupMeetingState(f);
    if(meeting.muted||!meeting.canSend){
      if(meeting.muted){
        const until=meeting.muteInfo&&Number(meeting.muteInfo.until)>0?new Date(meeting.muteInfo.until).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}):'';
        showToast(until?`${mobT('group.mutedNotice')}（${mobT('group.mutedUntil',{time:until})}）`:mobT('group.mutedNotice'),true);
      }else{
        showToast(meeting.mode==='disbanded'?(state.uiLang==='en'?'This group has been disbanded':'该群聊已解散，无法发送消息'):(state.uiLang==='en'?'No active meeting host right now':'当前休会肃静，等待群主/管理员/主持人上线开会'),true);
      }
      return;
    }
  }
  if(input)input.value='';
  if(typeof clearMobileSessionDraft==='function')clearMobileSessionDraft(state.chatId);
  mobileHaptic('send');
  const s=state.sessions[state.chatId]||(state.sessions[state.chatId]={messages:[]}),mid='m:'+Date.now().toString(36)+Math.floor(Math.random()*1e4),replyTo=window.__mobileReplyTo||null,now=Date.now();
  const myNick=currentMobileDisplayNick();
  const burnSec=normalizeBurnSec(s.burnSec!==undefined&&s.burnSec!==null?s.burnSec:state.composerBurnSec);
  const message={who:'me',from:myNick,authorFp:state.me.fp,text,replyTo,time:nowTime(),ts:now,mid,receipt:(f&&(f.group||f.real))?'sending':'read',...(burnSec>0?{burnSec,burnAt:null}:{})};
  window.__mobileReplyTo=null;state.stickerOpen=false;s.messages=s.messages||[];s.messages.push(message);s.last=text;s.time=nowTime();s.lastTs=now;
  const isExplicitBot=/^@(?:bot|ai|助手)\b/i.test(text);
  if(f&&f.group){
    const GP=getMobileGP();
    const mentions=(GP&&typeof GP.extractGroupMentions==='function')?GP.extractGroupMentions(f,text,state.me.fp):null;
    if(mentions)message.mentions=mentions;
    persist();renderChat();document.getElementById('messageInput')?.focus();
    if(GP){
      const groupPayload={text,from:myNick,replyTo,...(mentions?{mentions}:{}),...(burnSec>0?{burnSec}:{})};
      sendSealedGroupMessage(f,groupPayload,{mid,ts:now,localMessage:message}).catch(err=>{
        showToast(`群加密发送失败：${err&&err.message||err}`,true);
      });
    }else{
      const targetFps=new Set((f.memberFps||[]).filter(tfp=>tfp&&tfp!==state.me.fp));
      if(f.ownerFp&&f.ownerFp!==state.me.fp)targetFps.add(f.ownerFp);
      targetFps.forEach(tfp=>{
        state.outbox.push({id:'gmsg:'+mid+':'+tfp,kind:'group-message',wsId:state.activeWsId||'local',sessionId:state.chatId,fp:tfp,mid,payload:{t:'gmsg',gid:f.name,from:myNick,text,id:mid,replyTo,...(burnSec>0?{burnSec}:{})},attempts:0,nextAt:0,createdAt:now});
      });
      targetFps.forEach(tfp=>{flushMobileOutbox(tfp,false,{force:true}).catch(()=>{});});
    }
    if(isExplicitBot&&state.activeWsId!=='local'&&hasActiveMod('ai-bot')){
      askMobileAiBot(text,{mode:'group',groupId:f.groupId||f.id}).catch(()=>{});
    }
    return;
  }
  if(!f?.real&&burnSec>0)armBurnMessage(message);
  persist();renderChat();document.getElementById('messageInput')?.focus();
  if(f?.real&&window.MobileNet){queueMobileMessage(state.chatId,f.fp,message,{t:'msg',kind:'text',id:mid,text,replyTo,ts:now,...(burnSec>0?{burnSec}:{})});flushMobileOutbox(f.fp,true,{force:true}).catch(()=>{});}
  if(isExplicitBot&&state.activeWsId!=='local'&&hasActiveMod('ai-bot')){
    askMobileAiBot(text,{mode:'dm-bot'}).catch(()=>{});
  }
}
async function addLocalFile(file,opts){
  if(!file||!state.chatId)return;
  const targetChatId=opts&&opts.targetChatId?opts.targetChatId:state.chatId,targetWsId=state.activeWsId,wss=ensureMobileWorkspaces(),targetWs=wss[targetWsId]||wss.local;
  const f=(targetWs.friends||state.friends).find(x=>x.id===targetChatId),s=targetWs.sessions[targetChatId]||(targetWs.sessions[targetChatId]={messages:[]}),mime=String(file.type||''),isImage=isLikelyMobileImageFile(file),isVideo=mime.startsWith('video/');
  const sendOriginal=Boolean(opts&&opts.sendOriginal);
  const mediaGroupId=opts&&opts.mediaGroupId?String(opts.mediaGroupId):'';
  let data='',outMime=mime||'application/octet-stream',outSize=Number(file.size)||0;
  try{
    if(isImage&&window.CFWChatMediaPerf&&typeof CFWChatMediaPerf.compressImageInCanvas==='function'){
      const comp=await CFWChatMediaPerf.compressImageInCanvas(file,{sendOriginal,maxDim:1920,quality:0.82,preferWebp:true});
      data=String(comp.dataUrl||'');
      outMime=comp.mime||outMime;
      outSize=Number(comp.bytes)||outSize;
    }else{
      data=await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=event=>resolve(String(event.target?.result||''));
        reader.onerror=()=>reject(new Error('读取文件失败，请重试'));
        reader.readAsDataURL(file);
      });
    }
  }catch(err){
    showToast((err&&err.message)||'读取文件失败，请重试',true);
    return;
  }
  const time=nowTime(),name=file.name||'未命名文件',size=Math.max(1,Math.round(outSize/1024))+' KB',id='local-'+Date.now(),thumbnail=isImage?await createMobileAttachmentThumbnail(data):isVideo?await createMobileVideoThumbnail(data):null,cached=await saveMobileAttachment(data,{fileId:mobileAttachmentId(),kind:isImage?'img':isVideo?'video':'file',name,mime:outMime,size:outSize,thumbnail}),attachment=attachmentTransferMeta(data,cached);
  const mid='m:'+Date.now().toString(36)+Math.floor(Math.random()*1e4);
  let message;
  if(isImage){
    message={who:'me',text:'[图片]',img:data,time,ts:Date.now(),mid,receipt:(f&&(f.group||f.real))?'sending':'read',attachment:{...attachment,transferState:'ready'},...(mediaGroupId?{mediaGroupId}:{})};s.messages.push(message);s.last='[图片]';
  }else if(isVideo){
    message={who:'me',text:'[视频]',file:{name,size},fileData:data,time,ts:Date.now(),mid,receipt:(f&&(f.group||f.real))?'sending':'read',attachment:{...attachment,transferState:'ready'}};s.messages.push(message);s.last='[视频]';
  }else{
    message={who:'me',text:'[文件] '+name,file:{name,size},fileData:data,time,ts:Date.now(),mid,receipt:(f&&(f.group||f.real))?'sending':'read',attachment};s.messages.push(message);s.last='[文件] '+name;
  }
  s.time=time;s.lastTs=Date.now();
  state.files.unshift({id,workspaceId:targetWsId,fileId:attachment.fileId,session:targetChatId,name,size,mime:outMime,kind:isImage?'img':isVideo?'video':'file',folderId:null,direction:'share',status:isVideo?'等待对方下载 · 点击后传输':'共享中',data,meta:(f?.name||'会话')+' · '+time});
  persist();render();showToast(isImage?'图片已发送，对方点击后下载原图':isVideo?'视频已发送，对方点击后开始传输':'文件已加入我的共享队列');
  if(f?.real&&window.MobileNet){
    if(isImage||isVideo){ // 媒体：只发消息+缩略图，完整数据等对方拉取
      const payload={t:'msg',kind:isImage?'img':'video',id:mid,file:isVideo?{name,size}:undefined,attachment:message.attachment,text:'',ts:Date.now(),...(mediaGroupId?{mediaGroupId}:{})};
      queueMobileMessage(targetChatId,f.fp,message,payload);
    }else{
      const payload={t:'msg',kind:'file',id:mid,file:{name,size},attachment,text:'',ts:Date.now()};
      queueMobileAttachment(targetChatId,f.fp,message,payload);
    }
    flushMobileOutbox(f.fp,true,{force:true}).catch(()=>{});
  }
}
async function editMobileMessage(chatIdOrIdx,midArg,newTextArg){
  const isDirect=arguments.length>=3||(typeof chatIdOrIdx==='string'&&typeof midArg==='string'&&newTextArg!==undefined);
  const chatId=isDirect?chatIdOrIdx:state.chatId;
  const s=state.sessions[chatId];
  const f=friend(chatId);
  const m=isDirect
    ?(s&&Array.isArray(s.messages)?s.messages.find(item=>item&&String(item.mid||'')===String(midArg)):null)
    :(s&&Array.isArray(s.messages)?s.messages[Number(chatIdOrIdx)]:null);
  if(!isDirect)closeModal();
  if(!m||m.who!=='me'||m.recall||m.burned)return false;
  const CI=window.CFWChatInteractions;
  if(CI&&typeof CI.canEditMessage==='function'){
    const chk=CI.canEditMessage(m,{now:Date.now()});
    if(!chk.ok){
      if(chk.reason==='expired')showToast(mobT('chat.editExpired')||'超过 15 分钟无法编辑',true);
      return false;
    }
  }
  let next=newTextArg;
  if(!isDirect){
    next=await askMobilePrompt(mobT('msg.edit')||'编辑消息',String(m.text||''),{confirmText:mobT('msg.editSave')||'保存修改',cancelText:mobT('msg.editCancel')||'取消'});
    if(next===null)return false;
  }
  const clean=String(next||'').trim().slice(0,4000);
  if(!clean||clean===m.text)return false;
  const now=Date.now();
  if(CI&&typeof CI.applyLocalEdit==='function'){
    const res=CI.applyLocalEdit(m,clean,{now});
    if(!res.ok){
      if(res.reason==='expired')showToast(mobT('chat.editExpired')||'超过 15 分钟无法编辑',true);
      return false;
    }
  }else{
    m.text=clean;
    m.edited=true;
    m.editedAt=now;
  }
  if(s.messages[s.messages.length-1]===m){
    s.last=f&&f.group?`${m.from||currentMobileDisplayNick()}: ${m.text}`:m.text;
  }
  if(f&&f.group&&m.mid){
    const GP=getMobileGP();
    if(GP){
      sendSealedGroupMessage(f,{kind:'edit',t:'edit',targetMid:m.mid,text:m.text,editedAt:m.editedAt||now},{mid:'ed:'+m.mid+':'+now.toString(36),ts:now,kind:'edit'}).catch(err=>{
        showToast(`群消息编辑同步失败：${err&&err.message||err}`,true);
      });
    }
  }else if(f?.real&&window.MobileNet&&m.mid){
    const pendingTask=state.outbox.find(t=>t&&t.kind==='message'&&String(t.mid||'')===String(m.mid));
    if(pendingTask&&pendingTask.payload){
      pendingTask.payload={...pendingTask.payload,text:m.text};
    }else{
      sendMobileControlReliable(f.fp,{t:'msg-edit',id:m.mid,text:m.text,editedAt:m.editedAt||now},{wsId:state.activeWsId,code:f.code});
    }
  }
  persist();renderChat();notifyF7('chat');
  showToast(state.uiLang==='en'?'Message edited':'已编辑消息');
  return true;
}
function reactMobileMessage(idx,emoji){
  const s=state.sessions[state.chatId],m=s&&s.messages&&s.messages[Number(idx)],f=friend(state.chatId);
  const em=safeReactionEmoji(emoji||'👍')||'👍';
  closeModal();
  if(!m||m.recall||m.burned)return;
  const CI=window.CFWChatInteractions;
  const actor=String(state.me.fp||'me');
  let action='add';
  if(CI&&typeof CI.computeNextReactionAction==='function'&&typeof CI.applyReaction==='function'){
    action=CI.computeNextReactionAction(m,em,actor);
    const res=CI.applyReaction(m,{emoji:em,actorFp:actor,action});
    if(!res.ok)return;
  }else{
    m.reactions=m.reactions||{};const arr=m.reactions[em]||(m.reactions[em]=[]);
    const pos=arr.indexOf(actor);
    if(pos>=0){arr.splice(pos,1);action='remove';}else{arr.push(actor);action='add';}
  }
  if(f?.real&&window.MobileNet&&m.mid){
    queueMobileControl(f.fp,{t:'msg-react',id:m.mid,emoji:em,action},{wsId:state.activeWsId,code:f.code});
    flushMobileOutbox(f.fp,false,{force:true}).catch(()=>{});
  }
  persist();renderChat();
}
function recallMobileMessage(idx){
  const s=state.sessions[state.chatId],m=s&&s.messages&&s.messages[Number(idx)],f=friend(state.chatId);
  closeModal();
  if(!m||m.recall)return;
  if(f&&f.group&&m.mid){
    recallGroupMessage(f.groupId||f.id,m.mid);
    return;
  }
  const CI=window.CFWChatInteractions;
  const wasTransmitted=m.receipt==='sent'||m.receipt==='delivered'||m.receipt==='read';
  const fileId=m.attachment&&m.attachment.fileId?String(m.attachment.fileId):null;
  if(CI&&typeof CI.applyLocalRecall==='function'){
    const res=CI.applyLocalRecall(m,{now:Date.now(),isGroup:false,actorFp:state.me.fp||''});
    if(!res.ok){
      if(res.reason==='expired')showToast(mobT('chat.recallExpired')||'超过 2 分钟无法撤回',true);
      return;
    }
  }else{
    if(m.who!=='me')return;
    m.recall=true;m.text='';m.img=null;m.audio=null;m.file=null;m.fileData=null;m.attachment=null;
  }
  // 立即从本机待发队列摘除 msg:<mid> 与 att:<fileId>，彻底阻断撤回复活
  if(m.mid||fileId)purgeMobileMessageFromOutbox(m.mid,fileId);
  if(fileId&&window.MobileNet&&typeof MobileNet.cancelAttachment==='function')MobileNet.cancelAttachment(fileId);
  if(m.mid)clearMobileDeliveryWatchdog(m.mid);
  s.last='此消息已撤回';
  if(wasTransmitted&&f?.real&&window.MobileNet&&m.mid){
    sendMobileControlReliable(f.fp,{t:'msg-recall',id:m.mid},{wsId:state.activeWsId,code:f.code});
  }
  persist();renderChat();showToast(mobT('chat.recalledSelf')||'你撤回了一条消息');
}
function reeditMobileRecalledMessage(idx){
  const s=state.sessions[state.chatId],m=s&&s.messages&&s.messages[Number(idx)];
  const CI=window.CFWChatInteractions;
  if(!m||!CI||typeof CI.consumeReeditDraft!=='function')return null;
  const text=CI.consumeReeditDraft(m,Date.now());
  persist();renderChat();notifyF7('chat');
  return text;
}
function handleAction(target){
  const action=target.dataset.action;
  if(action==='close-modal')return closeModal();
  if(action==='open-account')return openAccountDrawer();
  if(action==='open-login'){welcomeMode='login';return renderWelcome();}
  if(action==='welcome-register'){welcomeMode='register';return renderWelcome();}
  if(action==='add-contact')return openAddContact();
  if(action==='open-bootstrap')return openBootstrap();
  if(action==='open-search')return openSearch();
  if(action==='add-search-result')return openFriendRequest(Number(target.dataset.searchIndex));
  if(action==='open-settings')return openSettings();
  if(action==='copy-cred-code'){
    if(state.me.credentialCode){navigator.clipboard?.writeText?.(state.me.credentialCode).catch(()=>{});showToast('已复制 12 位节点指纹凭证');}
    return;
  }
  if(action==='setup-local-only')return setupLocalOnlyAccount();
  if(action==='open-local-backup')return openLocalBackup(target.dataset.tab||'export');
  if(action==='open-recovery')return openRecovery();
  if(action==='open-devices')return openDevices();
  if(action==='refresh-devices')return refreshMobileDevices();
  if(action==='open-diagnostics')return openDiagnostics();
  if(action==='resume-network'){reconnectMobileNetwork();closeModal();return showToast('已请求重新连接')}
  if(action==='pause-attachment')return pauseMobileAttachment(target.dataset.fileId);
  if(action==='resume-attachment')return resumeMobileAttachment(target.dataset.fileId);
  if(action==='cancel-attachment')return cancelMobileAttachment(target.dataset.fileId);
  if(action==='retry-attachment')return retryMobileAttachment(target.dataset.fileId);
  if(action==='pull-attachment')return requestMobileAttachmentPull(target.dataset.fileId);
  if(action==='cancel-pull-attachment')return cancelMobileAttachmentPull(target.dataset.fileId);
  if(action==='save-lightbox-image')return saveMobileLightboxImage();
  if(action==='preview-image')return showMobileImageLightbox(target.getAttribute('src'));
  if(action==='share-file')return shareMobileAttachment(target.dataset.fileId);
  if(action==='switch-ws'){closeModal();return switchMobileWorkspace(target.dataset.wsId);}
  if(action==='remove-cloud-ws')return removeMobileCloudWorkspace(target.dataset.wsId);
  if(action==='open-cur-acct-settings')return openCurrentAccountSettings();
  if(action==='promote-to-local')return promoteMobileFriendToLocal(target.dataset.fp);
  if(action==='open-in-local')return openPromotedFriendInLocal(target.dataset.fp);
  if(action==='remove-contact')return removeMobileContact(target.dataset.contactId);
  if(action==='refresh-contact')return refreshMobileContact(target.dataset.contactId);
  if(action==='copy-fp'){
    if(target.dataset.fp){navigator.clipboard?.writeText?.(target.dataset.fp).catch(()=>{});showToast('已复制本地指纹');}
    return;
  }
  if(action==='account-switch')return openAccountSwitch();
  if(action==='switch-local-account')return switchMobileAccount(target.dataset.accountId);
  if(action==='create-local-account')return createMobileAccount();
  if(action==='reset-local')return resetLocalData();
  if(action==='cancel-bootstrap')return cancelBootstrap();
  if(action==='preset-server'){
    const inp=document.getElementById('apiInput'),nickInp=document.getElementById('cloudJoinNick');
    if(inp)inp.value=target.dataset.serverUrl||'';
    // P1-1：填入预设地址后直接聚焦到云端昵称框并滚动居中，避免键盘把输入追加到 URL 末尾或遮挡提交按钮
    if(nickInp){nickInp.focus();setTimeout(()=>nickInp.scrollIntoView({block:'center',behavior:'smooth'}),120);}
    return;
  }
  if(action==='download-file'){return downloadMobileFile(target.dataset.fileId,target.dataset.fileName);}
  if(action==='switch-server'){try{switchMobileServer(target.dataset.serverUrl);closeModal();render();return showToast('已切换服务器')}catch(e){return showToast(e.message,true)}}
  if(action==='reset-api'){if(!DEFAULT_API)return showToast('请手动输入服务器地址',true);try{switchMobileServer(DEFAULT_API);closeModal();render();return showToast('已切至默认服务')}catch(e){return showToast(e.message,true)}}
  if(action==='chat-back'){state.chatId=null;window.__mobileReplyTo=null;renderChat();return}
  if(action==='call-voice'||action==='call-video'){
    const f=friend(state.chatId); if(!f||!f.real||!f.fp)return showToast('仅真实联系人支持音视频通话',true);
    if(!window.CFWCall)return showToast('通话引擎未就绪',true);
    return action==='call-video'?window.CFWCall.startVideo(f.fp):window.CFWCall.startVoice(f.fp);
  }
  if(action==='set-theme'){applyMobileTheme(target.dataset.theme);return;}
  if(action==='toggle-theme'){applyMobileTheme(getMobileTheme()==='deep'?'paper':'deep');closeModal();return;}
  if(action==='open-chat-info')return openMobileChatInfoSheet();
  if(action==='open-chat-contact'){closeModal();state.contactId=target.dataset.contactId;setPage('contacts');return;}
  if(action==='toggle-pin'){closeModal();return toggleMobilePin(target.dataset.chatId);}
  if(action==='clear-chat-msgs'){
    const cid=target.dataset.chatId,s=state.sessions[cid];
    if(!s)return closeModal();
    askMobileConfirm('确定清空本机此会话的全部聊天记录？',{title:'清空聊天记录',confirmText:'清空',danger:true}).then(ok=>{
      if(!ok)return;
      s.messages=[];s.last='聊天记录已清空';s.time=nowTime();s.unread=0;
      closeModal();persist();render();showToast('已清空本机聊天记录');
    });
    return;
  }
  if(action==='mob-msg-sheet')return openMobileMsgSheet(Number(target.dataset.idx));
  if(action==='mob-copy'){
    const s=state.sessions[state.chatId], m=s&&s.messages&&s.messages[Number(target.dataset.idx)];
    closeModal();
    if(m&&m.text){navigator.clipboard?.writeText?.(String(m.text)).catch(()=>{});showToast('已复制文字');}
    return;
  }
  if(action==='mob-edit'){
    editMobileMessage(Number(target.dataset.idx));
    return;
  }
  if(action==='mob-reply'){
    const s=state.sessions[state.chatId], m=s&&s.messages&&s.messages[Number(target.dataset.idx)], f=friend(state.chatId);
    closeModal();
    if(!m||m.recall)return;
    const wss=ensureMobileWorkspaces(), cur=wss[state.activeWsId];
    const myReplyNick=(cur&&cur.kind==='cloud')?(cur.cloudNick||'我'):(state.me.localNick||'我');
    window.__mobileReplyTo={id:m.mid||null,nick:m.who==='me'?myReplyNick:(cur&&cur.kind==='cloud'?(f?.cloudNick||f?.name||'对方'):(f?.localNick||f?.name||'对方')),preview:String(m.text||(m.img?'[图片]':m.audio?'[语音]':'消息')).slice(0,60)};
    if(typeof saveMobileSessionDraft==='function'){const curDraft=document.getElementById('messageInput')?.value||getMobileSessionDraft(state.chatId).draft;saveMobileSessionDraft(state.chatId,curDraft,window.__mobileReplyTo);}
    renderChat(); document.getElementById('messageInput')?.focus(); return;
  }
  if(action==='mob-reply-clear'){
    window.__mobileReplyTo=null;
    if(typeof saveMobileSessionDraft==='function'){const curDraft=document.getElementById('messageInput')?.value||getMobileSessionDraft(state.chatId).draft;saveMobileSessionDraft(state.chatId,curDraft,null);}
    renderChat();return;
  }
  if(action==='mob-react'||action==='mob-react-em'){
    reactMobileMessage(Number(target.dataset.idx),target.dataset.emoji||'👍');
    return;
  }
  if(action==='mob-recall'){
    recallMobileMessage(Number(target.dataset.idx));
    return;
  }
  if(action==='mob-voice-rec')return toggleMobileVoiceRecord();
  if(action==='pick-file'){document.getElementById('mobileFileInput').click();return}
  if(action==='toggle-chat-search'){state.chatSearchOpen=!state.chatSearchOpen;if(!state.chatSearchOpen)state.chatSearchQuery='';renderChat();if(state.chatSearchOpen)document.getElementById('chatSearchInput')?.focus();return;}
  if(action==='close-chat-search'){state.chatSearchOpen=false;state.chatSearchQuery='';renderChat();return;}
  if(action==='toggle-stickers'){state.stickerOpen=!state.stickerOpen;renderChat();return;}
  if(action==='sticker-tab'){state.stickerTab=target.dataset.tab||'whale';renderChat();return;}
  if(action==='insert-emoji'){
    const inp=document.getElementById('messageInput'),em=target.dataset.emoji||'';
    if(inp&&em){const s=inp.selectionStart??inp.value.length,e=inp.selectionEnd??inp.value.length;inp.value=inp.value.slice(0,s)+em+inp.value.slice(e);inp.focus();}
    return;
  }
  if(action==='send-whale-sticker')return sendMobileSticker(target.dataset.stickerId);
  if(action==='send-custom-sticker')return sendMobileCustomSticker(target.dataset.customId);
  if(action==='add-custom-sticker'){document.getElementById('mobileStickerInput')?.click();return;}
  if(action==='del-custom-sticker'){window.CFWStickers&&CFWStickers.removeCustom(target.dataset.customId);renderChat();showToast('已删除表情');return;}
  if(action==='pick-space-img'){document.getElementById('mobileSpaceImgInput')?.click();return;}
  if(action==='clear-space-img'){state.spaceDraftImg=null;renderSpace();return;}
  if(action==='publish-space-post')return publishSpacePost();
  if(action==='delete-space-post')return deleteSpacePost(target.dataset.postIdx);
  if(action==='refresh-friend-space'){
    if(target.dataset.fp&&window.MobileNet){
      const wss=ensureMobileWorkspaces(),cur=wss[state.activeWsId]||wss.local;
      MobileNet.sendTo(target.dataset.fp,{t:'space-req',scope:cur.kind}).catch(()=>{});
      showToast('正在拉取好友最新空间…');
    }
    return;
  }
  if(action==='create-folder')return createMobileFolder();
  if(action==='delete-folder')return deleteMobileFolder(target.dataset.folderId);
  if(action==='set-file-view'){state.fileViewMode=target.dataset.mode==='grid'?'grid':'list';renderFiles();return;}
  if(action==='move-file-folder')return openMoveFileFolderModal(target.dataset.fileKey);
  if(action==='assign-file-folder'){
    const file=state.files.find(x=>String(x.id)===String(target.dataset.fileKey));
    if(file){file.folderId=target.dataset.folderId||null;persist();closeModal();renderFiles();showToast(file.folderId?'已移入文件夹':'已移出文件夹');}
    return;
  }
  if(action==='create-folder-and-move'){
    const file=state.files.find(x=>String(x.id)===String(target.dataset.fileKey));
    askMobilePrompt('新建文件夹','',{placeholder:'输入文件夹名称'}).then(raw=>{
      if(!raw||!raw.trim())return;
      const name=raw.trim().slice(0,24);
      let fld=state.folders.find(x=>x.name===name);
      if(!fld){fld={id:'fld-'+Date.now().toString(36),name,createdAt:Date.now()};state.folders.push(fld);}
      if(file)file.folderId=fld.id;
      persist();closeModal();renderFiles();showToast(`已移入文件夹「${name}」`);
    });
    return;
  }
  if(action==='save-space')return saveSpace();
}
document.addEventListener('click',event=>{
  if(window.__CFW_F7_ACTIVE__)return;
  const target=event.target.closest('[data-action],[data-nav],[data-chat],[data-contact],[data-space],[data-file-filter],[data-contact-filter],[data-file-session],[data-msg-sheet]');
  if(!target)return;
  if(target.dataset.msgSheet!==undefined){
    if(event.target.closest('img,video,audio,a,button,[data-action]'))return;
    return openMobileMsgSheet(Number(target.dataset.msgSheet));
  }
  if(target.dataset.nav){if(!state.authenticated)return showToast('请先注册或登录',true);return setPage(target.dataset.nav)}
  if(target.dataset.chat){
    if(target.closest('#modalRoot'))closeModal();
    state.chatId=target.dataset.chat;
    const f=friend(state.chatId);
    const s=state.sessions[state.chatId]||(state.sessions[state.chatId]={unread:0,last:'',time:nowTime(),lastTs:Date.now(),messages:[]});
    const unreadIds=(s?.messages||[]).filter(message=>message.who==='them'&&!message.read&&message.mid).map(message=>message.mid);
    if(s){s.unread=0;(s.messages||[]).forEach(message=>{if(message.who==='them')message.read=true})}
    setPage('chat');
    if(f?.real&&window.MobileNet){MobileNet.connectPeer(f.fp);if(unreadIds.length)queueMobileReadReceipt(f.fp,unreadIds);refreshMobilePeerPresenceNow();}
    persist();return;
  }
  if(target.dataset.contact){
    state.contactId=target.dataset.contact;
    renderContacts();
    setTimeout(()=>{document.getElementById('contactDetailAnchor')?.scrollIntoView({behavior:'smooth',block:'nearest'});},40);
    return;
  }
  if(target.dataset.space){
    state.spaceId=target.dataset.space;
    const sf=friend(state.spaceId);
    if(sf&&sf.real&&sf.fp&&window.MobileNet){
      const wss=ensureMobileWorkspaces(),cur=wss[state.activeWsId]||wss.local;
      MobileNet.sendTo(sf.fp,{t:'space-req',scope:cur.kind}).catch(()=>{});
    }
    setPage('space');return;
  }
  if(target.dataset.fileFilter){state.fileFilter=target.dataset.fileFilter;renderFiles();return}
  if(target.dataset.fileSession){state.fileFilter=target.dataset.fileSession;setPage('files');return}
  if(target.dataset.contactFilter){state.contactFilter=target.dataset.contactFilter;renderContacts();return}
  handleAction(target);
});
 document.addEventListener('submit',event=>{if(window.__CFW_F7_ACTIVE__)return;if(event.target.id==='composer')sendMessage(event);if(event.target.id==='setupForm')setupAccount(event);if(event.target.id==='loginForm')loginAccount(event);if(event.target.id==='recoveryForm')saveRecovery(event);if(event.target.id==='mobileBackupExportForm')exportMobileLocalBackup(event);if(event.target.id==='mobileBackupImportForm')importMobileLocalBackup(event);if(event.target.id==='bootstrapForm')saveBootstrap(event);if(event.target.id==='friendAddForm')sendFriendRequest(event);if(event.target.id==='searchForm'){event.preventDefault();searchServer()}if(event.target.id==='settingsForm'){joinMobileCloudServer(event);}});
 document.getElementById('serverStatus')?.addEventListener('click',()=>{if(!window.__CFW_F7_ACTIVE__)openSettings();});
 document.getElementById('accountButton')?.addEventListener('click',()=>{if(!window.__CFW_F7_ACTIVE__)openAccountDrawer();});
document.getElementById('modalRoot')?.addEventListener('click',event=>{if(!window.__CFW_F7_ACTIVE__&&event.target===event.currentTarget)closeModal()});
document.getElementById('modalRoot')?.addEventListener('focusin',event=>{if(window.__CFW_F7_ACTIVE__)return;const el=event.target;if(el&&(el.tagName==='INPUT'||el.tagName==='TEXTAREA'))setTimeout(()=>{try{el.scrollIntoView({block:'center',behavior:'smooth'});}catch{}},180);});
document.addEventListener('keydown',event=>{if(event.key==='Escape'){if(typeof window.__cfwF7CancelDialog==='function'&&window.__cfwF7CancelDialog())return;if(typeof window.__cfwF7Lightbox==='function')window.__cfwF7Lightbox(null);closeModal();}});
const _mobileMediaSendQueue={targetChatId:null,items:[],sendOriginal:false,sending:false};
function clearMobileMediaSendQueue(){
  (_mobileMediaSendQueue.items||[]).forEach(it=>{if(it&&it.previewUrl){try{URL.revokeObjectURL(it.previewUrl);}catch(e){}}});
  _mobileMediaSendQueue.targetChatId=null;
  _mobileMediaSendQueue.items=[];
  _mobileMediaSendQueue.sendOriginal=false;
  _mobileMediaSendQueue.sending=false;
}
function openMobileMediaSendPreview(files){
  const list=Array.from(files||[]).filter(Boolean).slice(0,20);
  if(!list.length||!state.chatId)return;
  if(!window.__CFW_F7_ACTIVE__||typeof window.__cfwF7Modal!=='function'){
    const mgId=list.filter(f=>isLikelyMobileImageFile(f)).length>=2?('mg:'+Date.now().toString(36)):'';
    list.forEach(file=>addLocalFile(file,{mediaGroupId:mgId}));
    return;
  }
  clearMobileMediaSendQueue();
  _mobileMediaSendQueue.targetChatId=state.chatId;
  _mobileMediaSendQueue.items=list.map(f=>{
    const isImg=isLikelyMobileImageFile(f);
    let previewUrl='';
    if(isImg&&typeof URL!=='undefined'&&typeof URL.createObjectURL==='function'){try{previewUrl=URL.createObjectURL(f);}catch(e){}}
    return {id:'mmp:'+Date.now().toString(36)+':'+Math.random().toString(36).slice(2,7),file:f,name:f.name||'未命名文件',size:Number(f.size)||0,isImg,previewUrl};
  });
  window.__cfwF7Modal('media-send-preview');
  try{if(window.__cfwF7Sync)window.__cfwF7Sync('media-send-preview');}catch(e){}
}
function getMobileMediaSendQueue(){
  return _mobileMediaSendQueue;
}
function setMobileMediaSendOriginal(val){
  _mobileMediaSendQueue.sendOriginal=Boolean(val);
}
function removeMobileMediaSendItem(id){
  const idx=(_mobileMediaSendQueue.items||[]).findIndex(it=>it&&it.id===id);
  if(idx<0)return;
  const [rm]=_mobileMediaSendQueue.items.splice(idx,1);
  if(rm&&rm.previewUrl){try{URL.revokeObjectURL(rm.previewUrl);}catch(e){}}
  if(!_mobileMediaSendQueue.items.length){clearMobileMediaSendQueue();closeModal();}
  try{if(window.__cfwF7Sync)window.__cfwF7Sync('media-send-preview');}catch(e){}
}
async function confirmMobileMediaSend(){
  if(_mobileMediaSendQueue.sending)return;
  const targetChatId=_mobileMediaSendQueue.targetChatId||state.chatId;
  const items=(_mobileMediaSendQueue.items||[]).slice();
  const sendOriginal=Boolean(_mobileMediaSendQueue.sendOriginal);
  if(!targetChatId||!items.length){clearMobileMediaSendQueue();closeModal();return;}
  _mobileMediaSendQueue.sending=true;
  const imgCount=items.filter(it=>it&&it.isImg).length;
  const mediaGroupId=imgCount>=2?('mg:'+Date.now().toString(36)+Math.random().toString(36).slice(2,6)):'';
  closeModal();
  try{
    for(const it of items){
      await addLocalFile(it.file,{targetChatId,sendOriginal,mediaGroupId:it.isImg?mediaGroupId:''});
    }
  }finally{
    clearMobileMediaSendQueue();
  }
}
document.getElementById('mobileFileInput').addEventListener('change',event=>{
  const files=Array.from(event.target.files||[]);
  event.target.value='';
  if(!files.length)return;
  const hasImg=files.some(f=>isLikelyMobileImageFile(f));
  if(files.length===1&&!hasImg){addLocalFile(files[0]);return;}
  openMobileMediaSendPreview(files);
});
document.getElementById('mobileStickerInput')?.addEventListener('change',async event=>{
  const file=event.target.files&&event.target.files[0];event.target.value='';
  if(!file||!window.CFWStickers)return;
  try{await CFWStickers.addCustomFromFile(file);state.stickerOpen=true;state.stickerTab='custom';renderChat();showToast('已添加到我的表情包');}
  catch(err){showToast(err.message||'添加表情失败',true);}
});
function isLikelyMobileImageFile(file){
  if(!file)return false;
  const type=String(file.type||'').trim().toLowerCase();
  if(type.startsWith('image/'))return true;
  if(!type||type==='application/octet-stream'){
    const name=String(file.name||'').trim();
    if(!name||!name.includes('.'))return true;
    return /\.(png|jpe?g|webp|gif|bmp|heic|heif|avif)$/i.test(name);
  }
  return false;
}
function decodeMobileImageFileToDataUrl(file,maxDim=1080,quality=0.82){
  return new Promise((resolve,reject)=>{
    const run=(src,cleanup)=>{
      const img=new Image();
      img.onload=()=>{
        try{
          const nw=img.naturalWidth||img.width||1,nh=img.naturalHeight||img.height||1;
          const scale=Math.min(1,maxDim/Math.max(nw,nh));
          const w=Math.max(1,Math.round(nw*scale)),h=Math.max(1,Math.round(nh*scale));
          const canvas=document.createElement('canvas');
          canvas.width=w;canvas.height=h;
          const ctx=canvas.getContext('2d');
          if(!ctx){if(cleanup)cleanup();return reject(new Error('图片编码失败'));}
          ctx.drawImage(img,0,0,w,h);
          const out=canvas.toDataURL('image/jpeg',quality);
          if(cleanup)cleanup();
          resolve(out);
        }catch(err){if(cleanup)cleanup();reject(err);}
      };
      img.onerror=()=>{if(cleanup)cleanup();reject(new Error('无法解析该图片文件'));};
      img.src=src;
    };
    if(typeof URL!=='undefined'&&typeof URL.createObjectURL==='function'){
      try{
        const objUrl=URL.createObjectURL(file);
        run(objUrl,()=>{try{URL.revokeObjectURL(objUrl);}catch(e){}});
        return;
      }catch(e){}
    }
    const rd=new FileReader();
    rd.onerror=()=>reject(new Error('读取图片失败'));
    rd.onload=()=>run(String(rd.result||''),null);
    rd.readAsDataURL(file);
  });
}
document.getElementById('mobileSpaceImgInput')?.addEventListener('change',async event=>{
  const file=event.target.files&&event.target.files[0];event.target.value='';
  if(!isLikelyMobileImageFile(file))return showToast('请选择图片作为动态配图',true);
  try{
    const raw=await decodeMobileImageFileToDataUrl(file,1080,0.82);
    const thumb=await createMobileAttachmentThumbnail(raw,{fullPreview:true}).catch(()=>null);
    state.spaceDraftImg=(thumb&&thumb.dataUrl)||raw;
    renderSpace();
  }catch(err){
    showToast('请选择有效的图片作为动态配图',true);
  }
});
window.addEventListener('resize',()=>{if(!window.__CFW_F7_ACTIVE__&&state.authenticated&&state.page==='chat')renderChat();});
window.addEventListener('pagehide',()=>{try{persistNow();}catch(e){}});
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState!=='visible'){try{persistNow();}catch(e){}return;}
  if(!state.authenticated)return;
  sendMobileHeartbeat();
  if(state.activeWsId==='local')ensureMobileLocalOriginSignaling().catch(()=>{});
  refreshMobilePeerPresenceNow();
  flushAllMobileOutbox({force:true});
});
/* ==================== Step-2 UX: i18n + Burn-After-Read + QR / cfw:// ==================== */
const BURN_SEC_PRESETS=[0,10,60,300,3600,86400];
let mobileBurnSweepTimer=null;

function getMobileLang(){
  if(typeof window!=='undefined'&&window.CFWi18n&&typeof window.CFWi18n.getLang==='function'){
    const l=window.CFWi18n.getLang();
    state.uiLang=l;
    return l;
  }
  return state.uiLang||'zh-CN';
}
function mobT(key,params){
  const lang=getMobileLang();
  if(typeof window!=='undefined'&&window.CFWi18n&&typeof window.CFWi18n.t==='function'){
    return window.CFWi18n.t(key,params||{},lang);
  }
  return key;
}
function setMobileLang(lang,{silent=false}={}){
  let next=(String(lang||'').toLowerCase().startsWith('en'))?'en':'zh-CN';
  if(typeof window!=='undefined'&&window.CFWi18n&&typeof window.CFWi18n.setLang==='function'){
    next=window.CFWi18n.setLang(lang);
  }
  state.uiLang=next;
  if(typeof document!=='undefined'&&document.documentElement){
    document.documentElement.lang=next;
  }
  if(typeof window!=='undefined'&&window.CFWi18n&&typeof window.CFWi18n.applyI18nDom==='function'){
    try{window.CFWi18n.applyI18nDom();}catch(e){}
  }
  notifyF7('lang');
  if(!silent){
    showToast(next==='en'?'Language switched to English':'界面语言已切换为简体中文');
  }
  return next;
}

/* ==================== Markdown 安全渲染 / 消息多选批量操作 / 30 秒新手引导 ==================== */
const MOBILE_ONBOARD_KEY='cfw_mobile_onboarded_v1';

function renderMessageMarkdown(text,opts){
  const raw=String(text==null?'':text);
  if(!raw)return '';
  if(typeof window!=='undefined'&&window.CFWMarkdown&&typeof window.CFWMarkdown.renderMarkdown==='function'){
    return window.CFWMarkdown.renderMarkdown(raw,opts);
  }
  return esc(raw).replace(/\n/g,'<br>');
}
function markGroupMentionRead(chatId,mid,idx){
  const cid=chatId||state.chatId;
  const s=cid?state.sessions[cid]:null;
  if(!s||!Array.isArray(s.messages))return false;
  let target=null;
  if(mid)target=s.messages.find(m=>m&&m.mid===mid);
  if(!target&&typeof idx==='number'&&idx>=0&&idx<s.messages.length)target=s.messages[idx];
  if(!target||!target.mentionUnread)return false;
  target.mentionUnread=false;
  persist();
  notifyF7('mention-read');
  return true;
}

function mobileBatchMidOf(m,idx){
  return (m&&m.mid)?String(m.mid):('idx:'+idx);
}
function enterBatchMode(initialMid){
  closeModal();
  state.batchMode=true;
  state.batchSelectedMids=initialMid?[String(initialMid)]:[];
  notifyF7('batch');
  return true;
}
function toggleBatchSelect(mid){
  if(mid===undefined||mid===null||mid==='')return [];
  const key=String(mid);
  const cur=Array.isArray(state.batchSelectedMids)?state.batchSelectedMids:[];
  if(cur.includes(key)){
    state.batchSelectedMids=cur.filter(x=>x!==key);
  }else{
    state.batchSelectedMids=[...cur,key];
  }
  notifyF7('batch');
  return state.batchSelectedMids;
}
function exitBatchMode(){
  if(!state.batchMode&&(!state.batchSelectedMids||!state.batchSelectedMids.length))return;
  state.batchMode=false;
  state.batchSelectedMids=[];
  notifyF7('batch');
}
function collectSelectedBatchEntries(chatId){
  const s=state.sessions[chatId||state.chatId];
  const msgs=(s&&Array.isArray(s.messages))?s.messages:[];
  const sel=new Set(Array.isArray(state.batchSelectedMids)?state.batchSelectedMids.map(String):[]);
  const picked=[];
  msgs.forEach((m,idx)=>{
    if(!m)return;
    const key=mobileBatchMidOf(m,idx);
    if(sel.has(key))picked.push({m,idx,key});
  });
  return {s,msgs,picked,sel};
}
async function batchDeleteMessages(){
  const cid=state.chatId;
  if(!cid)return 0;
  const {s,msgs,picked,sel}=collectSelectedBatchEntries(cid);
  if(!picked.length){
    showToast(mobT('batch.selected',{count:0}),true);
    return 0;
  }
  const ok=await askMobileConfirm(mobT('batch.confirmDelete',{count:picked.length}),{
    title:mobT('batch.delete'),
    confirmText:mobT('common.delete'),
    cancelText:mobT('common.cancel'),
    danger:true
  });
  if(!ok)return 0;
  const remaining=[];
  msgs.forEach((m,idx)=>{
    if(!m)return;
    const key=mobileBatchMidOf(m,idx);
    if(!sel.has(key))remaining.push(m);
  });
  s.messages=remaining;
  const last=remaining[remaining.length-1]||null;
  s.last=last?(last.recall?mobT('chat.recalled'):(last.burned?mobT('burn.burned'):String(last.text||''))):'';
  s.time=last?(last.time||''):'';
  exitBatchMode();
  persist();renderChat();notifyF7('chat');
  showToast(mobT('batch.deleted',{count:picked.length}));
  return picked.length;
}
async function batchMergeForward(targetChatId){
  const srcChatId=state.chatId;
  if(!srcChatId||!targetChatId)return false;
  const {picked}=collectSelectedBatchEntries(srcChatId);
  const valid=picked.filter(e=>e.m&&!e.m.recall&&!e.m.burned);
  if(!valid.length){
    showToast(mobT('batch.selected',{count:0}),true);
    return false;
  }
  if(state.activeWsId!=='local'){
    const bl=findMobileBlacklistedEntry(API);
    if(bl){showToast(`高危封锁禁止发消息 · ${formatBlacklistBlockMsg(bl)}`,true);return false;}
  }
  const target=friend(targetChatId);
  if(!target){showToast(mobT('toast.actionFailed',{reason:'target_not_found'}),true);return false;}
  if(target.pubAlert){showToast(state.uiLang==='en'?'Peer key changed; verify fingerprint first':'对方公钥发生异常变更，请先核对指纹后再发送',true);return false;}
  if(target.group){
    normalizeMobileGroup(target,state.friends);
    const meeting=getGroupMeetingState(target);
    if(meeting.muted||!meeting.canSend){
      showToast(meeting.muted?mobT('group.mutedNotice'):(meeting.mode==='disbanded'?(state.uiLang==='en'?'This group has been disbanded':'该群聊已解散，无法发送消息'):(state.uiLang==='en'?'No active meeting host right now':'当前休会肃静，等待主持人上线开会')),true);
      return false;
    }
  }
  const srcFriend=friend(srcChatId);
  const isLoc=state.activeWsId==='local';
  const myNick=currentMobileDisplayNick();
  const srcTitle=srcFriend?(isLoc?(srcFriend.localNick||srcFriend.name):(srcFriend.cloudNick||srcFriend.name)):(state.uiLang==='en'?'Chat':'会话');
  const lines=valid.map(({m})=>{
    const sender=m.who==='me'?myNick:(m.from||srcTitle);
    const tm=m.time||(m.ts?new Date(m.ts).toTimeString().slice(0,5):'');
    const body=String(m.text||(m.img?'[图片]':m.audio?'[语音]':m.file?('[文件] '+(m.file.name||'')):'[消息]'));
    return `[${tm||'--:--'}] ${sender}: ${body}`;
  });
  const header=state.uiLang==='en'
    ?`📋 Merged Forward (${valid.length} · ${srcTitle})`
    :`📋 合并转发（共 ${valid.length} 条 · 来自「${srcTitle}」）`;
  const builtFwd=(window.CFWChatSearchForward&&typeof CFWChatSearchForward.buildForwardCardPayload==='function')
    ?CFWChatSearchForward.buildForwardCardPayload(valid.map(v=>v.m),{
      lang:state.uiLang==='en'?'en':'zh',
      title:state.uiLang==='en'?`Chat History (${valid.length} · ${srcTitle})`:`聊天记录（${valid.length} 条 · ${srcTitle}）`,
      resolveSender:m=>m.who==='me'?myNick:(m.from||srcTitle)
    })
    :null;
  const mergedText=(builtFwd?builtFwd.summaryText:(header+'\n'+lines.join('\n'))).slice(0,8000);
  const forwardCard=builtFwd?builtFwd.forwardCard:null;
  const now=Date.now();
  const mid='m:'+now.toString(36)+Math.floor(Math.random()*1e4);
  const tsSess=state.sessions[targetChatId]||(state.sessions[targetChatId]={unread:0,last:'',time:nowTime(),lastTs:now,messages:[]});
  const msg={who:'me',from:myNick,authorFp:state.me.fp,text:mergedText,...(forwardCard?{forwardCard}:{}),time:nowTime(),ts:now,mid,receipt:(target.group||target.real)?'sending':'read'};
  tsSess.messages=tsSess.messages||[];
  tsSess.messages.push(msg);
  tsSess.last=header;
  tsSess.time=nowTime();
  tsSess.lastTs=now;
  if(target.group){
    const GP=getMobileGP();
    if(GP){
      sendSealedGroupMessage(target,{text:mergedText,from:myNick},{mid,ts:now,localMessage:msg}).catch(err=>{
        showToast(`群加密转发失败：${err&&err.message||err}`,true);
      });
    }else{
      const targetFps=new Set((target.memberFps||[]).filter(tfp=>tfp&&tfp!==state.me.fp));
      if(target.ownerFp&&target.ownerFp!==state.me.fp)targetFps.add(target.ownerFp);
      targetFps.forEach(tfp=>{
        state.outbox.push({id:'gmsg:'+mid+':'+tfp,kind:'group-message',wsId:state.activeWsId||'local',sessionId:targetChatId,fp:tfp,mid,payload:{t:'gmsg',gid:target.name,from:myNick,text:mergedText,id:mid},attempts:0,nextAt:0,createdAt:now});
      });
      targetFps.forEach(tfp=>{flushMobileOutbox(tfp,false,{force:true}).catch(()=>{});});
    }
  }else if(target.real&&window.MobileNet){
    queueMobileMessage(targetChatId,target.fp,msg,{t:'msg',kind:'text',id:mid,text:mergedText,ts:now});
    flushMobileOutbox(target.fp,true,{force:true}).catch(()=>{});
  }
  closeModal();
  exitBatchMode();
  persist();renderChat();notifyF7('chat');
  showToast(mobT('batch.forwarded',{count:valid.length}));
  return true;
}
async function batchSaveMedia(){
  const cid=state.chatId;
  if(!cid)return 0;
  const {picked}=collectSelectedBatchEntries(cid);
  const mediaEntries=picked.filter(({m})=>m&&!m.recall&&!m.burned&&(m.img||m.fileData||m.audio||(m.attachment&&m.attachment.fileId)));
  if(!mediaEntries.length){
    showToast(mobT('batch.noMedia'),true);
    return 0;
  }
  let saved=0;
  for(let i=0;i<mediaEntries.length;i++){
    const m=mediaEntries[i].m;
    try{
      if(m.img&&/^data:image\//i.test(String(m.img))&&!m.fileData){
        const ext=String(m.img).startsWith('data:image/png')?'png':'jpg';
        const name=`cfw-${Date.now()}-${i+1}.${ext}`;
        if(window.CfwNative&&typeof window.CfwNative.saveImage==='function'){
          if(window.CfwNative.saveImage(String(m.img),name))saved++;
        }else{
          const a=document.createElement('a');a.href=String(m.img);a.download=name;a.click();
          saved++;
        }
      }else if(m.fileData||m.attachment?.fileId){
        let data=m.fileData||'';
        const fid=m.attachment&&m.attachment.fileId;
        if(!data&&fid){
          const fRec=state.files.find(x=>String(x.fileId)===String(fid));
          data=(fRec&&fRec.data)||'';
          if(!data){try{const cached=await readMobileAttachment(fid);data=cached&&cached.dataUrl||'';}catch(e){}}
        }
        if(data){
          const name=(m.file&&m.file.name)||(m.attachment&&m.attachment.name)||`cfw-media-${Date.now()}-${i+1}.bin`;
          if(window.CfwNative&&typeof window.CfwNative.saveDownload==='function'){
            const comma=data.indexOf(',');
            const mime=comma>5?data.slice(5,comma).split(';')[0]:'application/octet-stream';
            const b64=comma>=0?data.slice(comma+1):data;
            if(window.CfwNative.saveDownload(name,mime,b64))saved++;
          }else{
            const a=document.createElement('a');a.href=data;a.download=name;a.click();
            saved++;
          }
        }
      }else if(m.audio&&/^data:/i.test(String(m.audio))){
        const data=String(m.audio);
        const name=`cfw-voice-${Date.now()}-${i+1}.webm`;
        if(window.CfwNative&&typeof window.CfwNative.saveDownload==='function'){
          const comma=data.indexOf(',');
          const mime=comma>5?data.slice(5,comma).split(';')[0]:'audio/webm';
          const b64=comma>=0?data.slice(comma+1):data;
          if(window.CfwNative.saveDownload(name,mime,b64))saved++;
        }else{
          const a=document.createElement('a');a.href=data;a.download=name;a.click();
          saved++;
        }
      }
      if(i<mediaEntries.length-1)await new Promise(r=>setTimeout(r,120));
    }catch(e){}
  }
  if(!saved){
    showToast(mobT('batch.noMedia'),true);
    return 0;
  }
  exitBatchMode();
  showToast(state.uiLang==='en'?`Saved ${saved} media item(s)`:`已保存 ${saved} 个媒体文件`);
  return saved;
}

function openOnboardingModal(force=false){
  if(!force){
    try{
      if(localStorage.getItem(MOBILE_ONBOARD_KEY)==='1')return false;
    }catch(e){}
  }
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){
    window.__cfwF7Modal('onboarding',{step:1});
    return true;
  }
  return false;
}
function completeOnboarding(){
  try{localStorage.setItem(MOBILE_ONBOARD_KEY,'1');}catch(e){}
  closeModal();
  notifyF7('onboarding');
  return true;
}

function normalizeBurnSec(sec){
  const n=Math.floor(Number(sec)||0);
  if(!Number.isFinite(n)||n<=0)return 0;
  return Math.min(86400,n);
}
function getChatBurnSec(cid=state.chatId){
  const s=cid&&state.sessions&&state.sessions[cid];
  if(s&&s.burnSec!==undefined&&s.burnSec!==null)return normalizeBurnSec(s.burnSec);
  return normalizeBurnSec(state.composerBurnSec);
}
function setComposerBurnSec(sec,cid=state.chatId){
  const val=normalizeBurnSec(sec);
  state.composerBurnSec=val;
  if(cid){
    const s=state.sessions[cid]||(state.sessions[cid]={unread:0,last:'',time:nowTime(),lastTs:Date.now(),messages:[]});
    s.burnSec=val;
    persist();
  }
  notifyF7('burn');
  return val;
}
function armBurnMessage(m,now=Date.now()){
  if(!m||m.burned||m.recall)return false;
  const sec=normalizeBurnSec(m.burnSec);
  if(sec<=0)return false;
  if(Number(m.burnAt)>0){
    ensureBurnSweepRunning();
    return false;
  }
  m.burnSec=sec;
  m.burnAt=now+sec*1000;
  ensureBurnSweepRunning();
  return true;
}
function ensureBurnSweepRunning(){
  if(mobileBurnSweepTimer)return;
  mobileBurnSweepTimer=setInterval(()=>{
    sweepExpiredBurnMessages({silent:false});
  },1000);
}
function stopBurnSweep(){
  if(mobileBurnSweepTimer){
    clearInterval(mobileBurnSweepTimer);
    mobileBurnSweepTimer=null;
  }
}
function sweepSessionBurnMap(sessionsMap,now){
  let changed=false,hasPending=false;
  if(!sessionsMap||typeof sessionsMap!=='object')return {changed,hasPending};
  Object.values(sessionsMap).forEach(s=>{
    if(!s||!Array.isArray(s.messages))return;
    for(let i=0;i<s.messages.length;i++){
      const m=s.messages[i];
      if(!m||m.burned||m.recall)continue;
      const at=Number(m.burnAt)||0;
      if(at<=0)continue;
      if(now>=at){
        m.text='';
        m.img=null;
        m.audio=null;
        m.file=null;
        m.fileData=null;
        m.attachment=null;
        m.burnClip=null;
        m.burned=true;
        m.burnAt=null;
        if(m.mid&&typeof purgeMobileMessageFromOutbox==='function'){
          purgeMobileMessageFromOutbox(m.mid,null);
        }
        if(i===s.messages.length-1){
          s.last='此消息已阅后即焚';
        }
        changed=true;
      }else{
        hasPending=true;
      }
    }
  });
  return {changed,hasPending};
}
function sweepExpiredBurnMessages({silent=false}={}){
  const now=Date.now();
  let changed=false,hasPending=false;
  const seenMaps=new Set();
  const visit=map=>{
    if(!map||seenMaps.has(map))return;
    seenMaps.add(map);
    const r=sweepSessionBurnMap(map,now);
    if(r.changed)changed=true;
    if(r.hasPending)hasPending=true;
  };
  visit(state.sessions);
  if(state.workspaces&&typeof state.workspaces==='object'){
    Object.values(state.workspaces).forEach(w=>{if(w&&w.sessions)visit(w.sessions);});
  }
  if(hasPending){
    state.burnTick=now;
    ensureBurnSweepRunning();
  }else{
    stopBurnSweep();
  }
  if(changed){
    persist();
  }
  if((changed||hasPending)&&!silent){
    notifyF7('burn');
  }
  return {changed,hasPending};
}

function buildShareQr(mode='friend',opts={}){
  const IL=window.CFWInviteLink,QR=window.CFWQrSvg;
  if(!IL||!QR){
    return {ok:false,mode,error:getMobileLang()==='en'?'QR / invite module not loaded':'二维码模块未就绪'};
  }
  const wss=ensureMobileWorkspaces();
  const curWs=wss[state.activeWsId]||wss.local;
  const isCloud=curWs&&curWs.kind==='cloud';
  const curServerUrl=isCloud?(curWs.serverUrl||API):((state.servers&&state.servers[0]&&state.servers[0].url)||'');
  const normMode=mode==='join'?'server':mode;
  let uri='',webLink='',title='',subtitle='',meta={};

  if(normMode==='server'){
    const srv=String(opts.server||curServerUrl||API||'').trim();
    const name=String(opts.name||friendlyServerLabel(srv)||'').trim();
    const invite=String(opts.invite||'').trim();
    uri=IL.buildServerJoinLink({server:srv,name,invite});
    if(!uri){
      return {ok:false,mode:'server',error:getMobileLang()==='en'?'No valid HTTPS server URL available':'暂无可用的 HTTPS 服务器地址'};
    }
    webLink=IL.buildWebAppShareLink(srv,uri);
    title=name||friendlyServerLabel(srv);
    subtitle=srv;
    meta={server:srv,name,invite};
  }else if(normMode==='group'){
    const targetId=opts.gid||state.chatId;
    let g=(state.friends||[]).find(x=>x&&x.group&&(x.groupId===targetId||x.id===targetId));
    if(!g)g=(state.friends||[]).find(x=>x&&x.group);
    if(!g){
      return {ok:false,mode:'group',error:getMobileLang()==='en'?'No group available in current workspace':'当前工作区暂无可分享的群聊'};
    }
    const gid=g.groupId||g.id;
    const srv=isCloud?(curWs.serverUrl||API):'';
    uri=IL.buildGroupInviteLink({gid,name:g.name||gid,vc:g.vc||'',server:srv});
    if(!uri){
      return {ok:false,mode:'group',error:getMobileLang()==='en'?'Failed to build group invite link':'无法生成群邀请链接'};
    }
    webLink=srv?IL.buildWebAppShareLink(srv,uri):'';
    title=g.name||gid;
    subtitle=g.vc?(getMobileLang()==='en'?`Group Code: ${g.vc}`:`入群验证码：${g.vc}`):(getMobileLang()==='en'?'Encrypted Group':'加密群聊');
    meta={gid,name:g.name||gid,vc:g.vc||'',server:srv};
  }else{
    const nick=isCloud?(curWs.cloudNick||state.me.name||''):(state.me.localNick||state.me.name||'');
    const vc=isCloud?(curWs.vc||state.me.vc||''):'';
    const fp=String(state.me.fp||'');
    const code=isCloud?String(curWs.code||state.me.code||''):(fp?('fp:'+fp.replace(/[^A-Za-z0-9:-]/g,'').slice(0,24)):'');
    const srv=isCloud?(curWs.serverUrl||API):'';
    uri=IL.buildFriendInviteLink({server:srv,nick,vc,fp,code});
    if(!uri){
      return {ok:false,mode:'friend',error:getMobileLang()==='en'?'Join a server or set your profile first':'请先设置昵称或接入云服务器'};
    }
    webLink=srv?IL.buildWebAppShareLink(srv,uri):'';
    title=nick||(getMobileLang()==='en'?'My Card':'我的名片');
    subtitle=isCloud?(friendlyServerLabel(srv)+(code?` · ${displayRouteId(code)}`:'')):(getMobileLang()==='en'?'Local Direct Account':'本地直连账户');
    meta={server:srv,nick,vc,fp,code};
  }
  try{
    const svg=QR.renderQrSvg(uri,{size:Number(opts.size)||220,margin:4,ecc:'M',title:title||'QR Code'});
    return {ok:true,mode:normMode,uri,webLink,svg,title,subtitle,meta};
  }catch(err){
    return {ok:false,mode:normMode,error:String(err&&err.message||err)};
  }
}

function handleDeepLinkUrl(raw){
  const url=String(raw||'').trim();
  if(!url)return false;
  // 只消费邀请类深链，其余 URL 不接管。
  if(!/^(cfw:\/\/|#cfw=)/i.test(url))return false;
  parseAndApplyInviteLink(url);
  return true;
}
function consumePendingMobileDeepLink(){
  const bridge=nativeMobileBridge();
  if(!bridge||typeof bridge.consumePendingDeepLink!=='function')return null;
  try{return bridge.consumePendingDeepLink();}catch(e){return null;}
}
if(window&&window.addEventListener)window.addEventListener('cfw-deep-link',ev=>{handleDeepLinkUrl(ev&&ev.detail&&(ev.detail.url||ev.detail));});
function parseAndApplyInviteLink(rawInput){
  const IL=window.CFWInviteLink;
  if(!IL){
    showToast(mobT('qr.invalidLink'),true);
    return {ok:false,error:'CFWInviteLink unavailable'};
  }
  const parsed=IL.parseInviteLink(String(rawInput||''));
  if(!parsed||!parsed.ok){
    showToast((parsed&&parsed.error)||mobT('qr.invalidLink'),true);
    return parsed||{ok:false,error:mobT('qr.invalidLink')};
  }
  if(parsed.kind==='join'){
    openCloudJoin(parsed.server||'',null,{name:parsed.name||'',invite:parsed.invite||'',key:parsed.key||'',ticket:parsed.ticket||''});
    return {ok:true,parsed};
  }
  if(parsed.kind==='friend'){
    // 若链接带有目标服务器且已接入该工作区，自动切至该服务器以便直接搜索加好友
    if(parsed.server){
      const cid='cloud:'+normServerKey(parsed.server);
      const wss=ensureMobileWorkspaces();
      if(wss[cid]&&state.activeWsId!==cid){
        switchMobileWorkspace(cid);
      }
    }
    openAddContact({
      prefillNick:parsed.nick||'',
      prefillVc:parsed.vc||'',
      prefillServer:parsed.server||'',
      prefillFp:parsed.fp||'',
      prefillCode:parsed.code||''
    });
    return {ok:true,parsed};
  }
  if(parsed.kind==='group'){
    if(parsed.server){
      const cid='cloud:'+normServerKey(parsed.server);
      const wss=ensureMobileWorkspaces();
      if(wss[cid]&&state.activeWsId!==cid){
        switchMobileWorkspace(cid);
      }
    }
    const gname=parsed.name||parsed.gid||'加密群聊';
    const inv={
      fromFp:'',
      fromName:getMobileLang()==='en'?'Invite Link':'邀请链接',
      wsId:state.activeWsId,
      fromLink:true,
      group:{
        id:parsed.gid,
        groupId:parsed.gid,
        name:gname,
        vc:parsed.vc||'',
        server:parsed.server||'',
        memberFps:[]
      }
    };
    if(!Array.isArray(state.pendingGroupInvites))state.pendingGroupInvites=[];
    const dupIdx=state.pendingGroupInvites.findIndex(x=>x&&x.group&&(x.group.groupId===parsed.gid||x.group.id===parsed.gid));
    if(dupIdx>=0)state.pendingGroupInvites[dupIdx]=inv;
    else state.pendingGroupInvites.unshift(inv);
    state.pendingGroupInvite=inv;
    if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){
      window.__cfwF7Modal('group-invite',{...inv,gid:parsed.gid,name:gname,vc:parsed.vc||''});
    }else{
      showToast(`已解析群聊「${gname}」邀请链接`);
    }
    notifyF7('group-invite');
    return {ok:true,parsed};
  }
  return {ok:false,error:mobT('qr.invalidLink')};
}

async function scanQrImageFile(file){
  const QR=window.CFWQrSvg;
  if(!file){
    return {ok:false,supported:true,error:getMobileLang()==='en'?'No image selected':'未选择图片'};
  }
  if(!QR||typeof QR.scanImageWithBarcodeDetector!=='function'){
    return {ok:false,supported:false,error:mobT('qr.scanUnsupported')};
  }
  let bitmap=null,objUrl='';
  try{
    let source=null;
    if(typeof createImageBitmap==='function'){
      try{bitmap=await createImageBitmap(file);source=bitmap;}catch(e){bitmap=null;}
    }
    if(!source&&typeof Image==='function'&&typeof URL!=='undefined'&&typeof URL.createObjectURL==='function'){
      objUrl=URL.createObjectURL(file);
      source=await new Promise((resolve,reject)=>{
        const img=new Image();
        img.onload=()=>resolve(img);
        img.onerror=()=>reject(new Error('Image decode failed'));
        img.src=objUrl;
      });
    }
    const res=await QR.scanImageWithBarcodeDetector(source);
    if(!res||!res.supported){
      return {ok:false,supported:false,error:mobT('qr.scanUnsupported')};
    }
    if(!res.value){
      return {ok:false,supported:true,error:getMobileLang()==='en'?'No QR code found in image':'未在图片中识别到二维码，请换一张清晰图片或直接粘贴链接'};
    }
    const parsed=window.CFWInviteLink?window.CFWInviteLink.parseInviteLink(res.value):null;
    return {ok:true,supported:true,value:res.value,parsed};
  }catch(err){
    return {ok:false,supported:false,error:mobT('qr.scanUnsupported')};
  }finally{
    try{bitmap&&bitmap.close&&bitmap.close();}catch(e){}
    if(objUrl){try{URL.revokeObjectURL(objUrl);}catch(e){}}
  }
}

function openQrShareModal(mode='friend',opts={}){
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){
    window.__cfwF7Modal('qr-share',{mode:String(mode||'friend'),...(opts||{})});
    return;
  }
  const built=buildShareQr(mode,opts);
  if(built.ok&&built.uri){
    navigator.clipboard?.writeText?.(built.uri).catch(()=>{});
    showToast(mobT('qr.copied'));
  }else if(built.error){
    showToast(built.error,true);
  }
}

function openQrImportModal(prefillText=''){
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){
    window.__cfwF7Modal('qr-import',{prefillText:String(prefillText||'')});
    return;
  }
  if(prefillText)parseAndApplyInviteLink(prefillText);
}

function checkMobileHashInviteLink(){
  try{
    if(typeof location==='undefined'||!location.hash||!location.hash.includes('cfw='))return;
    const full=location.href;
    const parsed=window.CFWInviteLink&&window.CFWInviteLink.parseInviteLink(full);
    if(parsed&&parsed.ok){
      try{history.replaceState(null,'',location.pathname+location.search);}catch(e){}
      if(state.authenticated)parseAndApplyInviteLink(full);
    }
  }catch(e){}
}

loadPersisted();
setMobileLang(getMobileLang(),{silent:true});
sweepExpiredBurnMessages({silent:true});
render();
setTimeout(checkMobileHashInviteLink,900);
hydrateMobileAttachments().catch(()=>{});
startMobileNetwork();
if('serviceWorker' in navigator){
  const isNativeWebView=!!window.CfwNative||location.hostname==='appassets.androidplatform.net';
  if(isNativeWebView){
    // Android APK 资产已直接打包在本地，严禁注册 Cache-First Service Worker，并主动清理旧版缓存避免升级后继续跑旧 JS
    navigator.serviceWorker.getRegistrations().then(regs=>Promise.all(regs.map(r=>r.unregister()))).catch(()=>{});
    if(window.caches&&caches.keys)caches.keys().then(keys=>Promise.all(keys.map(k=>caches.delete(k)))).catch(()=>{});
  }else{
    window.addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}));
  }
}

async function downloadMobileFile(fileId,fileName){
  const f=state.files.find(x=>String(x.fileId)===String(fileId));
  let data=f&&f.data;
  if(!data&&fileId){try{const rec=await readMobileAttachment(fileId);data=rec&&rec.dataUrl;}catch{}}
  if(!data){showToast('文件数据尚未就绪',true);return;}
  const name=fileName||(f&&f.name)||'cfw-file.bin';
  if(window.CfwNative&&typeof window.CfwNative.saveDownload==='function'){
    const comma=data.indexOf(',');
    const mime=comma>5?data.slice(5,comma).split(';')[0]:'application/octet-stream';
    const b64=comma>=0?data.slice(comma+1):data;
    const saved=window.CfwNative.saveDownload(name,mime,b64);
    if(saved){showToast(`已保存到 ${saved}`);return;}
  }
  const a=document.createElement('a');a.href=data;a.download=name;a.click();
}
let mobileVoiceRec=null, mobileVoiceChunks=[], mobileVoiceCancelled=false, mobileVoiceStartedAt=0, mobileVoiceSamples=[], mobileVoiceAudioRoute='speaker';
function setMobileVoiceAudioRoute(route){
  const VM=window.CFWVoiceMessage;
  mobileVoiceAudioRoute=VM?VM.normalizeAudioRoute(route):(route==='earpiece'?'earpiece':'speaker');
  try{if(window.CfwNative&&typeof window.CfwNative.setVoiceAudioRoute==='function')window.CfwNative.setVoiceAudioRoute(mobileVoiceAudioRoute);}catch{}
  return mobileVoiceAudioRoute;
}
function toggleMobileVoiceAudioRoute(){
  const VM=window.CFWVoiceMessage;
  return setMobileVoiceAudioRoute(VM?VM.toggleAudioRoute(mobileVoiceAudioRoute):(mobileVoiceAudioRoute==='speaker'?'earpiece':'speaker'));
}
function cancelMobileVoiceRecord(){
  if(!mobileVoiceRec||mobileVoiceRec.state!=='recording')return;
  mobileVoiceCancelled=true;
  try{mobileVoiceRec.stop();}catch(e){mobileVoiceRec=null;mobileVoiceChunks=[];}
  if(typeof window.__cfwF7VoiceRec==='function')window.__cfwF7VoiceRec(false);
  else{
    const btn=document.getElementById('mobVoiceRecBtn');
    if(btn){btn.classList.remove('recording');btn.innerHTML=MOB_SVG.mic;}
  }
  showToast('已取消录音');
}
async function toggleMobileVoiceRecord(){
  const btn=document.getElementById('mobVoiceRecBtn');
  if(!state.chatId)return;
  const targetChatId=state.chatId;
  if(mobileVoiceRec&&mobileVoiceRec.state==='recording'){
    mobileVoiceRec.stop();
    if(typeof window.__cfwF7VoiceRec==='function')window.__cfwF7VoiceRec(false);
    else if(btn){btn.classList.remove('recording');btn.innerHTML=MOB_SVG.mic;}
    return;
  }
  if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia||typeof MediaRecorder==='undefined'){
    return showToast('当前环境不支持录音',true);
  }
  try{
    const stream=await navigator.mediaDevices.getUserMedia({audio:true});
    const mime=MediaRecorder.isTypeSupported('audio/webm;codecs=opus')?'audio/webm;codecs=opus':(MediaRecorder.isTypeSupported('audio/webm')?'audio/webm':'');
    mobileVoiceChunks=[];
    mobileVoiceCancelled=false;
    const recOpts=mime?{mimeType:mime,audioBitsPerSecond:24000}:{audioBitsPerSecond:24000};
    const rec=new MediaRecorder(stream,recOpts);
    mobileVoiceRec=rec;
    rec.ondataavailable=e=>{if(e.data&&e.data.size>0)mobileVoiceChunks.push(e.data);};
    rec.onerror=()=>{
      try{stream.getTracks().forEach(t=>t.stop());}catch(e){}
      mobileVoiceRec=null;
      mobileVoiceChunks=[];
      mobileVoiceCancelled=false;
      if(typeof window.__cfwF7VoiceRec==='function')window.__cfwF7VoiceRec(false);
      else if(btn){btn.classList.remove('recording');btn.innerHTML=MOB_SVG.mic;}
      showToast('录音异常已中止',true);
    };
    rec.onstop=()=>{
      stream.getTracks().forEach(t=>t.stop());
      mobileVoiceRec=null;
      if(typeof window.__cfwF7VoiceRec==='function')window.__cfwF7VoiceRec(false);
      if(mobileVoiceCancelled){
        mobileVoiceCancelled=false;
        mobileVoiceChunks=[];
        return;
      }
      const rawMime=String(mime||rec.mimeType||'audio/webm');
      const cleanMime=rawMime.split(';')[0].trim().toLowerCase()||'audio/webm';
      const blob=new Blob(mobileVoiceChunks,{type:cleanMime});
      if(blob.size<200)return showToast('录音时间太短');
      const rd=new FileReader();
      rd.onload=async()=>{
        const audioUrl=String(rd.result||'');
        const f=friend(targetChatId), s=state.sessions[targetChatId]||(state.sessions[targetChatId]={messages:[]});
        const mid='m:'+Date.now().toString(36)+Math.floor(Math.random()*1e4);
        let audioAttachment=null;
        try{audioAttachment=await saveMobileAttachment(audioUrl,{fileId:mobileAttachmentId(),kind:'audio',name:'语音消息.webm',mime:cleanMime,size:blob.size});}catch{}
        const durSec=Math.max(1,Math.round((Date.now()-(mobileVoiceStartedAt||Date.now()))/1000));
        const voiceMeta=window.CFWVoiceMessage?window.CFWVoiceMessage.buildVoiceMeta({durationSec:durSec,waveform:mobileVoiceSamples,mime:cleanMime}):{durationSec:durSec,waveform:[],mime:cleanMime};
        mobileVoiceSamples=[];
        const message={who:'me',text:'[语音]',audio:audioUrl,voiceMeta,attachment:audioAttachment,time:nowTime(),mid,receipt:(f&&(f.group||f.real))?'sending':'read'};
        s.messages.push(message); s.last='[语音]'; s.time=nowTime(); s.lastTs=Date.now(); persist(); if(state.chatId===targetChatId)renderChat();
        if(f?.real&&window.MobileNet){
          queueMobileMessage(targetChatId,f.fp,message,{t:'msg',kind:'audio',id:mid,text:'[语音]',audio:audioUrl,voiceMeta,ts:Date.now()});
          flushMobileOutbox(f.fp,true,{force:true}).catch(()=>{});
        }
      };
      rd.readAsDataURL(blob);
    };
    mobileVoiceStartedAt=Date.now();
    mobileVoiceSamples=[];
    rec.start();
    if(typeof window.__cfwF7VoiceRec==='function')window.__cfwF7VoiceRec(true);
    else if(btn){btn.classList.add('recording');btn.innerHTML='⏹';}
    showToast('正在录音，再次点击停止发送');
  }catch(err){showToast('无法启动录音：'+(err&&err.message||err),true);}
}

// 移动端边缘右滑手势：聊天页右滑返回列表；列表页左边缘右滑打开账户侧边栏
(()=>{
  let sx=0, sy=0;
  document.addEventListener('touchstart',e=>{
    const t=e.touches&&e.touches[0]; if(!t)return;
    sx=t.clientX; sy=t.clientY;
  },{passive:true});
  document.addEventListener('touchend',e=>{
    const t=e.changedTouches&&e.changedTouches[0]; if(!t)return;
    const dx=t.clientX-sx, dy=Math.abs(t.clientY-sy);
    if(sx<28&&dx>72&&dy<56){
      if(state.chatId){state.chatId=null;state.chatSearchOpen=false;state.chatSearchQuery='';state.stickerOpen=false;window.__mobileReplyTo=null;renderChat();}
      else if(state.authenticated){openAccountDrawer();}
    }
  },{passive:true});
})();

// ==================== 双源安全更新（Ed25519 + SHA-256 + 零静默联网） ====================
function getAppVersionInfo(){
  const v=(typeof window!=='undefined'&&window.CFWVersion)?window.CFWVersion:null;
  const external=String((v&&(v.external||v.version))||'0.20');
  const protocol=Number(v&&v.protocol)||2;
  const versionCode=Number(v&&v.versionCode)||2000;
  const repo=String((v&&v.repo)||'leleou209/chat-for-world');
  let nativeInfo=null;
  if(window.CfwNative&&typeof window.CfwNative.getAppVersionInfo==='function'){
    try{nativeInfo=JSON.parse(window.CfwNative.getAppVersionInfo());}catch(e){nativeInfo=null;}
  }
  const canInstall=typeof nativeInfo?.canInstallPackages==='boolean'
    ?nativeInfo.canInstallPackages
    :(window.CfwNative&&typeof window.CfwNative.canInstallPackages==='function'?!!window.CfwNative.canInstallPackages():false);
  return {
    external,
    version:external,
    protocol,
    versionCode:Number(nativeInfo?.versionCode)||versionCode,
    sdkInt:Number(nativeInfo?.sdkInt)||0,
    canInstallPackages:canInstall,
    isAndroidNative:!!(window.CfwNative&&typeof window.CfwNative.downloadAndInstallApk==='function'),
    repo
  };
}

function collectUpdateServerUrls(){
  const urls=[];
  const seen=new Set();
  const push=raw=>{
    const s=String(raw||'').trim().replace(/\/+$/,'');
    if(!s)return;
    if(!/^https:\/\//i.test(s)&&!/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)/i.test(s))return;
    const key=s.toLowerCase();
    if(seen.has(key))return;
    seen.add(key);
    urls.push(s);
  };
  try{
    const wss=ensureMobileWorkspaces();
    const cur=wss&&wss[state.activeWsId];
    if(cur&&cur.kind==='cloud'&&cur.serverUrl)push(cur.serverUrl);
    Object.values(wss||{}).forEach(w=>{if(w&&w.kind==='cloud'&&w.serverUrl)push(w.serverUrl);});
  }catch(e){}
  (state.servers||[]).forEach(s=>{if(s&&s.url)push(s.url);});
  if(window.CFWVersion&&window.CFWVersion.officialScoreboardUrl)push(window.CFWVersion.officialScoreboardUrl);
  return urls;
}

function isSafeUpdateHttpUrl(raw){
  try{
    const u=new URL(String(raw||'').trim());
    return u.protocol==='https:'||(u.protocol==='http:'&&(u.hostname==='127.0.0.1'||u.hostname==='localhost'));
  }catch(e){return false;}
}

async function fetchUpdateJson(startUrl,timeoutMs=9000){
  let curUrl=String(startUrl||'').trim();
  for(let hop=0;hop<6;hop++){
    if(!isSafeUpdateHttpUrl(curUrl))throw new Error('blocked_url');
    const res=await fetchWithTimeout(curUrl,{method:'GET',headers:{Accept:'application/json'}},timeoutMs);
    if(res&&(res.status===301||res.status===302||res.status===303||res.status===307||res.status===308)){
      const loc=res.headers&&typeof res.headers.get==='function'?res.headers.get('location'):'';
      if(!loc)throw new Error('empty_redirect');
      curUrl=new URL(String(loc).trim(),curUrl).toString();
      continue;
    }
    if(!res||!res.ok)throw new Error('HTTP '+(res?res.status:0));
    return await res.json();
  }
  throw new Error('too_many_redirects');
}

async function checkMobileUpdates(){
  if(state.updateState.checking)return state.updateState.result;
  const info=getAppVersionInfo();
  if(!(window.CFWUpdater&&typeof window.CFWUpdater.checkForUpdates==='function')){
    state.updateState.result={ok:false,verified:false,currentVersion:info.external,latestVersion:info.external,hasUpdate:false,error:'updater_unavailable'};
    notifyF7('update');
    return state.updateState.result;
  }
  state.updateState={...state.updateState,checking:true,progress:null};
  notifyF7('update');
  try{
    const res=await window.CFWUpdater.checkForUpdates({
      currentVersion:info.external,
      currentProtocol:info.protocol,
      platform:'android-apk',
      serverUrls:collectUpdateServerUrls(),
      repo:info.repo,
      allowNetwork:true,
      fetchJson:fetchUpdateJson,
      timeoutMs:6000
    });
    state.updateState={...state.updateState,result:res};
    return res;
  }catch(err){
    const fail={ok:false,verified:false,currentVersion:info.external,latestVersion:info.external,hasUpdate:false,error:String(err&&err.message||err||'check_failed')};
    state.updateState={...state.updateState,result:fail};
    return fail;
  }finally{
    state.updateState={...state.updateState,checking:false};
    notifyF7('update');
  }
}

function openExternalReleaseUrl(url){
  const info=getAppVersionInfo();
  const fallback='https://github.com/'+info.repo+'/releases';
  const candidate=String(url||'').trim();
  const safeUrl=/^https:\/\//i.test(candidate)?candidate:fallback;
  if(window.CfwNative&&typeof window.CfwNative.openExternalUrl==='function'){
    try{
      if(window.CfwNative.openExternalUrl(safeUrl))return true;
    }catch(e){}
  }
  try{window.open(safeUrl,'_blank','noopener,noreferrer');return true;}catch(e){return false;}
}

function openMobileInstallPermission(){
  if(window.CfwNative&&typeof window.CfwNative.openInstallPermissionSettings==='function'){
    try{window.CfwNative.openInstallPermissionSettings();return true;}catch(e){}
  }
  return false;
}

async function startMobileUpdateInstall(){
  const res=state.updateState.result;
  if(!res||!res.ok||!res.hasUpdate){
    showToast(mobT('update.upToDate',{ver:getAppVersionInfo().external}));
    return {ok:false,reason:'no_update'};
  }
  if(!res.verified||!res.manifest||!res.asset||!res.asset.url||!res.asset.sha256){
    showToast(mobT('update.unverifiedWarn'),true);
    openExternalReleaseUrl(res.htmlUrl);
    return {ok:false,reason:'unverified_advisory_only'};
  }
  if(window.CFWUpdater&&typeof window.CFWUpdater.verifyManifestSignature==='function'){
    const recheck=await window.CFWUpdater.verifyManifestSignature(res.manifest,{
      publicKeyX:window.CFWVersion&&window.CFWVersion.releasePublicKeyX,
      publicKeySpkiB64:window.CFWVersion&&window.CFWVersion.releasePublicKeySpkiB64
    });
    if(!recheck||!recheck.verified){
      showToast(mobT('update.unverifiedWarn'),true);
      return {ok:false,reason:'signature_recheck_failed'};
    }
  }
  if(window.CfwNative&&typeof window.CfwNative.downloadAndInstallApk==='function'){
    state.updateState={...state.updateState,progress:{stage:'downloading',pct:0,received:0,total:Number(res.asset.size)||0,message:''}};
    notifyF7('update');
    const fname=String(res.asset.fileName||('chat-for-world-'+res.latestVersion+'.apk'));
    window.CfwNative.downloadAndInstallApk(String(res.asset.url),String(res.asset.sha256),fname);
    return {ok:true,mode:'native'};
  }
  openExternalReleaseUrl(res.htmlUrl||res.asset.url);
  return {ok:true,mode:'external'};
}

function openAboutUpdates(returnTo='settings'){
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){
    window.__cfwF7Modal('about-updates',{returnTo:returnTo||null});
    return;
  }
  openSettings();
}

function dismissCompatWarning(){
  state.updateState={...state.updateState,compatDismissed:true};
  notifyF7('update');
}

window.__cfwUpdateProgress=function(ev){
  if(!ev||typeof ev!=='object')return;
  const stage=String(ev.stage||'');
  const pct=Math.max(0,Math.min(100,Number(ev.pct)||0));
  const received=Math.max(0,Number(ev.received)||0);
  const total=Math.max(0,Number(ev.total)||0);
  const message=String(ev.message||'');
  state.updateState={...state.updateState,progress:{stage,pct,received,total,message}};
  notifyF7('update');
  if(stage==='installing'){
    showToast(mobT('update.readyInstall'));
  }else if(stage==='need_permission'){
    showToast(mobT('update.installPermHint'),true);
  }else if(stage==='error'){
    const reason=message==='sha256_mismatch'
      ?(state.uiLang==='en'?'SHA-256 verification failed; tampered file deleted.':'SHA-256 完整性校验失败，已自动删除异常安装包')
      :(message||'download_failed');
    showToast(mobT('update.checkFailed',{reason}),true);
  }
};

window.getAppVersionInfo=getAppVersionInfo;
window.checkMobileUpdates=checkMobileUpdates;
window.startMobileUpdateInstall=startMobileUpdateInstall;
window.openMobileInstallPermission=openMobileInstallPermission;
window.openExternalReleaseUrl=openExternalReleaseUrl;

// 异步探测当前服务器 /health 能力与延迟（仅写入缓存并刷新顶栏，绝不伪造已连状态）
async function probeMobileServerHealth(targetUrl){
  try{
    const base=String(targetUrl||API||'').replace(/\/+$/,'');
    if(!base)return;
    const t0=Date.now();
    const res=await fetchWithTimeout(base+'/health',{},8000);
    if(!res.ok)return;
    const info=await res.json();
    const rtt=Date.now()-t0;
    const mods=Array.isArray(info.modules)?info.modules:[];
    const hasOffline=mods.includes('offline-mailbox');
    if(window.MobileNet&&typeof MobileNet.setServerCapabilities==='function'){
      const caps=info&&info.capabilities&&typeof info.capabilities==='object'?info.capabilities:{muxWs:false};
      MobileNet.setServerCapabilities(base,caps);
    }
    if(window.CFWUpdater&&typeof window.CFWUpdater.checkCompatibility==='function'&&window.CFWVersion){
      const compat=window.CFWUpdater.checkCompatibility(window.CFWVersion,info);
      if(compat&&!compat.compatible){
        const prevKey=state.updateState.compatWarning&&state.updateState.compatWarning.serverUrl;
        state.updateState.compatWarning={...compat,serverUrl:base};
        if(prevKey!==base)state.updateState.compatDismissed=false;
        notifyF7('update');
      }else if(state.updateState.compatWarning&&state.updateState.compatWarning.serverUrl===base){
        state.updateState.compatWarning=null;
        notifyF7('update');
      }
    }
    const accessTag=(info.accessMode==='encrypted'||info.encryptedGate)?'🔒 加密核':'🌐 开放核';
    const srvRec=(state.servers||[]).find(s=>s&&normServerKey(s.url)===normServerKey(base));
    if(srvRec){srvRec.accessMode=(info.accessMode==='encrypted'||info.encryptedGate)?'encrypted':'open';srvRec.encryptedGate=Boolean(info.encryptedGate||info.accessMode==='encrypted');}
    const wssMap=ensureMobileWorkspaces(),wRec=wssMap['cloud:'+normServerKey(base)];
    if(wRec){wRec.accessMode=(info.accessMode==='encrypted'||info.encryptedGate)?'encrypted':'open';wRec.encryptedGate=Boolean(info.encryptedGate||info.accessMode==='encrypted');}
    window.__mobileServerCap={api:normServerKey(base),rtt,info,badge:(info.unitType||'服务')+' · '+accessTag+' · '+rtt+'ms · '+(hasOffline?'含离线托管(降级)':'零留存')};
    refreshMobileModManifest(base).catch(()=>{});
    updateHeader();
  }catch{}
}
setTimeout(()=>{const wss=ensureMobileWorkspaces(),cur=wss[state.activeWsId];if(cur&&cur.kind==='cloud')probeMobileServerHealth(cur.serverUrl||API);},1200);

// Framework7 + Vue 3 展示层统一桥接出口（零复制底层协议与工作区逻辑）
window.CFWEngine={
  state,DEFAULT_API,SINGAPORE_API,mascot,activeAccountId,
  getApi:()=>API,
  ensureMobileWorkspaces,friendlyServerLabel,normServerKey,getMobileTheme,applyMobileTheme,
  getMobileWallpaper,applyMobileWallpaper,setMobileWallpaperDim,setMobileCustomWallpaper,clearMobileCustomWallpaper,
  getMobileWorkspaceAvatar,setMobileWorkspaceAvatar,clearMobileWorkspaceAvatar,
  getMobileNotifyPrefs,setMobileNotifyPref,getAndroidSystemStatus,syncMobileKeepAliveStatus,mobileHaptic,
  getMobileTrustWall,fetchMobileTrustWall,findMobileBlacklistedEntry,reportMobileTrustSighting,submitMobileTrustWarning,
  formatDateDivider,classifyMobileFile,fileWorkspaceTag,displayRouteId,mobileAttachmentThumbnailData,
  readAccountRegistry,setPage,switchMobileWorkspace,removeMobileCloudWorkspace,
  probeMobileServerIdentity,findMobileCloudWorkspace,addOrSwitchMobileWorkspaceEndpoint,switchMobileWorkspaceEndpoint,removeMobileWorkspaceEndpoint,pruneMobileWorkspaceDeadEndpoints,
  promoteMobileFriendToLocal,cancelMobileLocalPromote,acceptMobileLocalPromote,rejectMobileLocalPromote,trustMobileChangedPeerKey,dismissMobileChangedPeerKey,openPromotedFriendInLocal,removeMobileContact,refreshMobileContact,
  startMobileNetwork,reconnectMobileNetwork,setupLocalOnlyAccount,joinMobileCloudServer,openFriendRequest,sendFriendRequest,resendMobileFriendAdd,
  saveBootstrap,cancelBootstrap,saveSpace,publishSpacePost,deleteSpacePost,
  sendMessage,sendMobileSticker,sendMobileCustomSticker,toggleMobilePin,toggleMobileMute,getMobileFriendMuteMode,setMobileMuteMode,countMobileWorkspaceAlertableUnread,toggleMobileVoiceRecord,cancelMobileVoiceRecord,
  blockMobilePeer,unblockMobilePeer,getMobileBlockedPeers,isMobileBlockedContact,
  setMobilePrivacyScreen,getMobilePrivacyScreenPref,setMobileNotifyPrivacyMode,getMobileNotifyPrivacyMode,setMobileKeepAliveMode,getMobileKeepAliveMode,setMobileAppLockMode,getMobileAppLockMode,isMobileAppLockAvailable,getMobileUnifiedPushStatus,setMobileUnifiedPushEnabled,syncUnifiedPushEndpointToServer,handleDeepLinkUrl,
  consumePendingMobileShare,submitPendingShareToTarget,cancelPendingShare,
  retryChatOutbox(fp){
    if(!fp)return;
    const has=state.outbox.some(t=>t&&isMobileOutboxKind(t.kind)&&!t.paused&&t.fp===fp&&(!t.wsId||t.wsId===state.activeWsId));
    if(!has)return;
    state.outbox.forEach(t=>{
      if(t&&isMobileOutboxKind(t.kind)&&!t.paused&&t.fp===fp&&(!t.wsId||t.wsId===state.activeWsId)){
        delete t._awaitingAck;
        t.attempts=0;
        t.nextAt=0;
        const msg=t.sessionId&&t.mid?state.sessions[t.sessionId]?.messages?.find(m=>m&&m.mid===t.mid):null;
        if(msg&&window.CFWOutbox&&typeof window.CFWOutbox.markTaskSending==='function')window.CFWOutbox.markTaskSending(t,msg);
      }
    });
    renderChat();
    flushMobileOutbox(fp,true,{force:true}).catch(()=>{});
  },
  retryMobileMessage(mid){
    const midStr=String(mid||'').trim();
    if(!midStr)return false;
    let task=state.outbox.find(t=>t&&String(t.mid||'')===midStr&&(!t.wsId||t.wsId===state.activeWsId)&&(t.kind==='message'||t.kind==='attachment'||t.kind==='group-message'));
    let sessionId=task?task.sessionId:state.chatId;
    let msg=sessionId?state.sessions[sessionId]?.messages?.find(m=>m&&m.mid===midStr):null;
    if(!task&&msg&&sessionId){
      const f=friend(sessionId);
      if(f&&f.real&&!f.group&&f.fp){
        queueMobileMessage(sessionId,f.fp,msg,{t:'msg',kind:'text',id:midStr,text:String(msg.text||''),replyTo:msg.replyTo||null,ts:msg.ts||Date.now(),...(msg.burnSec>0?{burnSec:msg.burnSec}:{})});
        task=state.outbox.find(t=>t&&String(t.mid||'')===midStr&&(!t.wsId||t.wsId===state.activeWsId));
      }
    }
    if(!task){showToast('未找到可重发的待发任务',true);return false;}
    clearMobileDeliveryWatchdog(midStr);
    delete task._awaitingAck;
    task.paused=false;
    task.attempts=0;
    task.nextAt=0;
    if(msg){
      if(window.CFWOutbox&&typeof window.CFWOutbox.markTaskSending==='function')window.CFWOutbox.markTaskSending(task,msg);
      else msg.receipt='sending';
    }
    persist();
    if(state.chatId===task.sessionId)renderChat();
    flushMobileOutbox(task.fp,true,{force:true}).catch(()=>{});
    return true;
  },
  downloadMobileFile,shareMobileAttachment,createMobileFolder,deleteMobileFolder,openMoveFileFolderModal,
  pauseMobileAttachment,resumeMobileAttachment,cancelMobileAttachment,retryMobileAttachment,
  cancelMobileAttachmentPull,mobileAttachmentTask,deviceSeenText,
  saveImageToGallery(src){
    if(!src||!/^data:image\//i.test(String(src)))return showToast('图片尚未就绪，无法保存',true);
    if(window.CfwNative&&typeof window.CfwNative.saveImage==='function'){
      const name='cfw-'+Date.now()+'.'+(String(src).startsWith('data:image/png')?'png':'jpg');
      const ok=window.CfwNative.saveImage(String(src),name);
      return showToast(ok?'已保存到系统相册':'保存失败',!ok);
    }
    const a=document.createElement('a');a.href=src;a.download='cfw-'+Date.now()+'.png';a.click();
    showToast('已触发图片下载');
  },
  openMobileMsgSheet,openMobileChatInfoSheet,openAddContact,openCreateGroup,createMobileGroup,acceptMobileGroupInvite,dismissMobileGroupInvite,openBootstrap,openSearch,openSettings,openCloudJoin,openServerDetail,openContactProfile,openSpaceCompose,openSpaceProfile,openCloudProviderBootstrap,openCloudProviderDevices,openCloudProviderDiagnostics,
  openCurrentAccountSettings,openAccountDrawer,openDevices,openDiagnostics,openLocalBackup,openAccountSwitch,
  // Step-2 UX: QR & cfw:// Invite Links, Burn-After-Read, Message Editing, Bilingual i18n
  BURN_SEC_PRESETS,buildShareQr,parseAndApplyInviteLink,scanQrImageFile,openQrShareModal,openQrImportModal,
  getChatBurnSec,setComposerBurnSec,sweepExpiredBurnMessages,editMobileMessage,
  getMobileLang,setMobileLang,mobT,
  // 5 Report UX Features: Markdown, Multi-Select Batch, Group Mute, 30s Onboarding
  renderMessageMarkdown,mobileBatchMidOf,enterBatchMode,toggleBatchSelect,exitBatchMode,batchDeleteMessages,batchMergeForward,batchSaveMedia,
  setGroupMemberMute,openOnboardingModal,completeOnboarding,
  // Dual-Source Safe Updates (Ed25519 + SHA-256 + Privacy-First)
  getAppVersionInfo,checkMobileUpdates,startMobileUpdateInstall,openMobileInstallPermission,openExternalReleaseUrl,openAboutUpdates,dismissCompatWarning,
  // Unified 6-Mod & Liangshan Group Chat API
  refreshMobileModManifest,hasActiveMod,inspectServerGates,fetchServerScoreboard,requestEmailGateOtp,verifyEmailGateOtp,checkEmailGateAllowlist,
  getGroupMeetingState,openGroupManage,openGroupCloudDrive,updateGroupInfo,ackGroupAnnouncement,markGroupMentionRead,setGroupMemberRole,inviteToExistingGroup,kickGroupMember,disbandMobileGroup,recallGroupMessage,syncGroupLedgerNow,
  askMobileAiBot,uploadGroupDriveFile,listGroupDriveFiles,downloadGroupDriveFile,deleteGroupDriveFile,sendBurnMediaClip,openBurnMediaClip,
  askMobileConfirm,askMobilePrompt,
  exportMobileLocalBackup,importMobileLocalBackup,switchMobileAccount,createMobileAccount,selectLaunchAccount,dismissAccountChooser,resetLocalData,
  renameMobileDevice,revokeMobileDevice,closeModal,showToast,persist,render,renderChat,renderContacts,renderSpace,renderFiles,
  saveSessionDraft:saveMobileSessionDraft,clearSessionDraft:clearMobileSessionDraft,getSessionDraft:getMobileSessionDraft,
  pullAttachment:fid=>requestMobileAttachmentPull(fid),
  scheduleProgressiveImagePull:scheduleMobileProgressiveImagePull,
  getMobileMediaSendQueue,setMobileMediaSendOriginal,removeMobileMediaSendItem,confirmMobileMediaSend,clearMobileMediaSendQueue,
  openChatSession(chatId){
    state.chatId=chatId;
    state.batchMode=false;
    state.batchSelectedMids=[];
    const f=friend(chatId);
    const s=state.sessions[chatId]||(state.sessions[chatId]={unread:0,last:'',time:nowTime(),lastTs:Date.now(),messages:[]});
    window.__mobileReplyTo=(s&&s.replyDraft&&typeof s.replyDraft==='object')?{...s.replyDraft}:null;
    state.composerBurnSec=normalizeBurnSec(s&&s.burnSec!==undefined&&s.burnSec!==null?s.burnSec:0);
    const unreadIds=(s?.messages||[]).filter(m=>m.who==='them'&&!m.read&&m.mid).map(m=>m.mid);
    const hadUnread=Number(s?.unread||0)>0||unreadIds.length>0||(s?.messages||[]).some(m=>m&&m.mentionUnread);
    if(s){
      s.unread=0;
      (s.messages||[]).forEach(m=>{
        if(m.who==='them')m.read=true;
        if(m.mentionUnread)m.mentionUnread=false;
        if(m&&Number(m.burnSec)>0&&!m.burnAt&&!m.burned&&!m.recall){
          if(m.who==='them'||m.receipt==='sent'||m.receipt==='delivered'||m.receipt==='read'||!f?.real){
            armBurnMessage(m);
          }
        }
      });
    }
    sweepExpiredBurnMessages({silent:true});
    try{window.CfwNative&&window.CfwNative.cancelNotification&&window.CfwNative.cancelNotification(String(chatId||''));}catch(e){}
    setPage('chat');
    if(f?.group){
      normalizeMobileGroup(f,state.friends);
      refreshMobilePeerPresenceNow();
      syncGroupLedgerNow(f.groupId||f.id,{silent:true}).catch(()=>{});
    }else if(f?.real&&window.MobileNet){
      MobileNet.connectPeer(f.fp);if(unreadIds.length)queueMobileReadReceipt(f.fp,unreadIds);refreshMobilePeerPresenceNow();
    }
    if(hadUnread&&typeof emitMobileSelfReadSync==='function'){
      const wss=ensureMobileWorkspaces();
      emitMobileSelfReadSync(wss[state.activeWsId],f,s,unreadIds);
    }
    persist();notifyF7('chat');
    syncMobileKeepAliveStatus();
  },
  sendTyping(){
    const f=friend(state.chatId);
    if(!f||!f.real||!window.MobileNet)return;
    const now=Date.now();
    if(now-mobileLastTypingSentAt>2500){
      mobileLastTypingSentAt=now;
      MobileNet.sendTo(f.fp,{t:'typing'}).catch(()=>{});
    }
  },
  async searchServerData(rawQ){
    const q=String(rawQ||'').trim();if(!q)return [];
    const response=await fetchWithTimeout(`${API}/registry/search?nick=${encodeURIComponent(q)}`);
    const data=await response.json();
    if(!response.ok||!data.ok)throw new Error(data.error||`HTTP ${response.status}`);
    state.searchMatches=(data.matches||[]).map(r=>({...r,nick:q}));
    updateHeader();notifyF7('search');
    return state.searchMatches;
  },
  async fetchMobileDevices(){
    if(!state.me.code)return [];
    const response=await mobFetch(`${API}/registry/devices?code=${encodeURIComponent(state.me.code)}`);
    const data=await response.json();
    if(!response.ok||!data.ok)throw new Error(data.error||`HTTP ${response.status}`);
    return Array.isArray(data.devices)?data.devices:[];
  },
  async clearChatSession(cid){
    const s=state.sessions[cid];
    if(!s)return closeModal();
    const isEn=state.uiLang==='en';
    if(!(await askMobileConfirm(
      isEn?'Clear all local chat history in this conversation?':'确定清空本机此会话的全部聊天记录？',
      {title:isEn?'Clear Local History':'清空本机记录',confirmText:isEn?'Clear':'清空',cancelText:isEn?'Cancel':'取消',danger:true}
    )))return;
    s.messages=[];s.last=isEn?'History cleared':'聊天记录已清空';s.time=nowTime();s.unread=0;
    closeModal();persistNow();render();showToast(isEn?'Local chat history cleared':'已清空本机聊天记录');
  },
  async destroyChatSession(cid){
    const targetId=cid||state.chatId;
    const f=friend(targetId);
    const s=state.sessions[targetId];
    if(!s&&!f)return closeModal();
    const isEn=state.uiLang==='en';
    const name=f?(state.activeWsId==='local'?(f.localNick||f.name):(f.cloudNick||f.name)):'';
    const promptMsg=isEn
      ? `Immediately wipe all local messages and remove this chat session${name?` with "${name}"`:''}? (The contact or group remains in Contacts.)`
      : `确定立即抹除本机该会话的全部记录并销毁会话窗口${name?`（${name}）`:''}？（联系人或群聊仍保留在通讯录中）`;
    if(!(await askMobileConfirm(promptMsg,{
      title:isEn?'Destroy Chat Session':'立即销毁本会话',
      confirmText:isEn?'Destroy':'确认销毁',
      cancelText:isEn?'Cancel':'取消',
      danger:true
    })))return;
    if(Array.isArray(state.outbox)){
      state.outbox=state.outbox.filter(t=>{
        if(t&&t.sessionId===targetId){
          clearTimeout(mobileOutboxTimers[String(t.id)]);
          delete mobileOutboxTimers[String(t.id)];
          return false;
        }
        return true;
      });
    }
    delete state.sessions[targetId];
    if(state.chatId===targetId){
      state.chatId=null;
      state.batchMode=false;
      state.batchSelectedMids=[];
      state.chatSearchOpen=false;
      state.chatSearchQuery='';
      state.stickerOpen=false;
      state.composerBurnSec=0;
      window.__mobileReplyTo=null;
    }
    closeModal();persistNow();render();
    showToast(isEn?'Chat session destroyed locally':'已销毁本机该会话');
  },
  assignFileFolder(fileKey,folderId){
    const file=state.files.find(x=>String(x.id)===String(fileKey));
    if(file){file.folderId=folderId||null;persist();closeModal();renderFiles();showToast(file.folderId?'已移入文件夹':'已移出文件夹');}
  },
  async createFolderAndMove(fileKey){
    const file=state.files.find(x=>String(x.id)===String(fileKey));
    const raw=await askMobilePrompt('新建文件夹','',{placeholder:'输入文件夹名称'});
    if(!raw||!raw.trim())return;
    const name=raw.trim().slice(0,24);
    let fld=state.folders.find(x=>x.name===name);
    if(!fld){fld={id:'fld-'+Date.now().toString(36),name,createdAt:Date.now()};state.folders.push(fld);}
    if(file)file.folderId=fld.id;
    persist();closeModal();renderFiles();showToast(`已移入文件夹「${name}」`);
  },
  reactMsg(idx,emoji){return reactMobileMessage(idx,emoji);},
  replyMsg(idx){
    const s=state.sessions[state.chatId],m=s&&s.messages&&s.messages[Number(idx)],f=friend(state.chatId);
    closeModal();
    if(!m||m.recall)return;
    const wss=ensureMobileWorkspaces(),cur=wss[state.activeWsId];
    const myReplyNick=(cur&&cur.kind==='cloud')?(cur.cloudNick||'我'):(state.me.localNick||'我');
    window.__mobileReplyTo={id:m.mid||null,nick:m.who==='me'?myReplyNick:(cur&&cur.kind==='cloud'?(f?.cloudNick||f?.name||'对方'):(f?.localNick||f?.name||'对方')),preview:String(m.text||(m.img?'[图片]':m.audio?'[语音]':'消息')).slice(0,60)};
    if(typeof saveMobileSessionDraft==='function'){const curDraft=document.getElementById('messageInput')?.value||getMobileSessionDraft(state.chatId).draft;saveMobileSessionDraft(state.chatId,curDraft,window.__mobileReplyTo);}
    renderChat();document.getElementById('messageInput')?.focus();
  },
  copyMsg(idx){
    const s=state.sessions[state.chatId],m=s&&s.messages&&s.messages[Number(idx)];
    closeModal();
    if(m&&m.text){navigator.clipboard?.writeText?.(String(m.text)).catch(()=>{});showToast('已复制文字');}
  },
  async editMsg(idx){return editMobileMessage(idx);},
  recallMsg(idx){return recallMobileMessage(idx);},
  reeditMsg(idx){return reeditMobileRecalledMessage(idx);},
  toggleVoiceAudioRoute(){return toggleMobileVoiceAudioRoute();},
  getVoiceAudioRoute(){return mobileVoiceAudioRoute;}
};
window.__CFW_MOBILE_ENGINE__=window.CFWEngine;
window.__cfwEngine=window.CFWEngine;

// Android 原生通知深链、前后台生命周期与后台保活自启动桥接
window.__cfwOpenChatFromNotification=function(rawId){
  const target=String(rawId||'').trim();
  if(!target||!state.authenticated)return false;
  const findInList=list=>(list||[]).find(x=>x&&(String(x.id)===target||String(x.fp)===target));
  let hit=findInList(state.friends);
  if(!hit){
    const wss=ensureMobileWorkspaces();
    for(const w of Object.values(wss||{})){
      const found=findInList(w&&w.friends);
      if(found){
        if(w.id&&w.id!==state.activeWsId)switchMobileWorkspace(w.id);
        hit=findInList(state.friends)||found;
        break;
      }
    }
  }
  if(!hit)return false;
  closeModal();
  window.CFWEngine.openChatSession(hit.id);
  return true;
};
window.__cfwNativeMarkRead=function(rawId){
  const target=String(rawId||'').trim();
  if(!target||!state.authenticated)return false;
  const wss=ensureMobileWorkspaces();
  let matched=false;
  const markInScope=(friendsList,sessionsObj,wsId,wsObj)=>{
    const list=friendsList||[];
    const sessMap=sessionsObj||{};
    const hit=list.find(x=>x&&(String(x.id)===target||String(x.fp)===target));
    const sessionKey=hit?hit.id:(sessMap[target]?target:null);
    if(!hit&&!sessionKey)return false;
    const s=sessMap[sessionKey];
    let changed=false;
    if(s){
      const unreadIds=(s.messages||[]).filter(m=>m&&m.who==='them'&&!m.read&&m.mid).map(m=>m.mid);
      const hadUnread=!!s.unread||unreadIds.length>0||(s.messages||[]).some(m=>m&&m.mentionUnread);
      if(s.unread){s.unread=0;changed=true;}
      (s.messages||[]).forEach(m=>{
        if(!m)return;
        if(m.who==='them'&&!m.read){m.read=true;changed=true;}
        if(m.mentionUnread){m.mentionUnread=false;changed=true;}
        if(Number(m.burnSec)>0&&!m.burnAt&&!m.burned&&!m.recall&&m.who==='them'){
          if(armBurnMessage(m))changed=true;
        }
      });
      if(hit&&hit.real&&!hit.group&&window.MobileNet&&unreadIds.length){
        queueMobileReadReceipt(hit.fp,unreadIds,wsId);
      }
      if(hadUnread&&hit&&typeof emitMobileSelfReadSync==='function'){
        emitMobileSelfReadSync(wsObj,hit,s,unreadIds);
      }
    }
    return changed||!!hit;
  };
  if(markInScope(state.friends,state.sessions,state.activeWsId,wss[state.activeWsId])){
    matched=true;
  }else{
    for(const w of Object.values(wss||{})){
      if(!w||w.id===state.activeWsId)continue;
      if(markInScope(w.friends,w.sessions,w.id,w)){matched=true;break;}
    }
  }
  try{window.CfwNative&&window.CfwNative.cancelNotification&&window.CfwNative.cancelNotification(target);}catch(e){}
  if(!matched)return false;
  persist();
  notifyF7('chat');
  syncMobileKeepAliveStatus();
  return true;
};
function decodeMobileB64Utf8(b64){
  if(!b64)return '';
  try{
    const bin=atob(b64);
    const bytes=new Uint8Array(bin.length);
    for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
    return new TextDecoder().decode(bytes).trim();
  }catch(_){
    try{return atob(b64).trim();}catch(e){return '';}
  }
}
window.__cfwNativeQuickReply=function(rawId,textB64){
  const target=String(rawId||'').trim();
  const text=decodeMobileB64Utf8(textB64);
  if(!target||!text||!state.authenticated)return false;
  const cleanText=text.length>4000?text.slice(0,4000):text;
  const f=friend(target);
  const sessionId=f?f.id:(state.sessions[target]?target:null);
  if(!f&&!sessionId)return false;
  if(f&&f.pubAlert)return false;
  if(f&&f.group){
    normalizeMobileGroup(f,state.friends);
    const meeting=getGroupMeetingState(f);
    if(meeting.muted||!meeting.canSend)return false;
  }
  const s=state.sessions[sessionId]||(state.sessions[sessionId]={messages:[]});
  const mid='m:'+Date.now().toString(36)+Math.floor(Math.random()*1e4);
  const now=Date.now();
  const myNick=currentMobileDisplayNick();
  const burnSec=normalizeBurnSec(s.burnSec!==undefined&&s.burnSec!==null?s.burnSec:0);
  const message={
    who:'me',
    from:myNick,
    authorFp:state.me.fp,
    text:cleanText,
    replyTo:null,
    time:nowTime(),
    ts:now,
    mid,
    receipt:(f&&(f.group||f.real))?'sending':'read',
    ...(burnSec>0?{burnSec,burnAt:null}:{})
  };
  s.messages=s.messages||[];
  s.messages.push(message);
  s.last=cleanText;
  s.time=nowTime();
  s.lastTs=now;
  if(f&&f.group){
    persist();
    const GP=getMobileGP();
    if(GP){
      sendSealedGroupMessage(f,{text:cleanText,from:myNick,...(burnSec>0?{burnSec}:{})},{mid,ts:now,localMessage:message}).catch(()=>{});
    }else{
      const targetFps=new Set((f.memberFps||[]).filter(tfp=>tfp&&tfp!==state.me.fp));
      if(f.ownerFp&&f.ownerFp!==state.me.fp)targetFps.add(f.ownerFp);
      targetFps.forEach(tfp=>{
        state.outbox.push({id:'gmsg:'+mid+':'+tfp,kind:'group-message',wsId:state.activeWsId||'local',sessionId,fp:tfp,mid,payload:{t:'gmsg',gid:f.name,from:myNick,text:cleanText,id:mid,...(burnSec>0?{burnSec}:{})},attempts:0,nextAt:0,createdAt:now});
      });
      targetFps.forEach(tfp=>{flushMobileOutbox(tfp,false,{force:true}).catch(()=>{});});
    }
  }else{
    if(!f?.real&&burnSec>0)armBurnMessage(message);
    persist();
    if(f?.real&&window.MobileNet){
      queueMobileMessage(sessionId,f.fp,message,{t:'msg',kind:'text',id:mid,text:cleanText,replyTo:null,ts:now,...(burnSec>0?{burnSec}:{})});
      flushMobileOutbox(f.fp,true,{force:true}).catch(()=>{});
    }
  }
  try{window.CfwNative&&window.CfwNative.cancelNotification&&window.CfwNative.cancelNotification(target);}catch(e){}
  notifyF7('chat');
  syncMobileKeepAliveStatus();
  return true;
};
function consumePendingMobileQuickReply(){
  if(!state.authenticated)return;
  const bridge=nativeMobileBridge();
  if(!(bridge&&typeof bridge.consumePendingQuickReplies==='function'))return;
  let items=[];
  try{
    const raw=bridge.consumePendingQuickReplies();
    const parsed=raw?JSON.parse(raw):[];
    if(Array.isArray(parsed))items=parsed;
  }catch(e){items=[];}
  for(const item of items){
    if(item&&item.chatId&&item.textB64&&typeof window.__cfwNativeQuickReply==='function'){
      try{window.__cfwNativeQuickReply(item.chatId,item.textB64);}catch(e){}
    }
  }
}
function consumePendingMobileMarkRead(){
  if(!state.authenticated)return;
  const bridge=nativeMobileBridge();
  if(!(bridge&&typeof bridge.consumePendingMarkReadIds==='function'))return;
  let ids=[];
  try{
    const raw=bridge.consumePendingMarkReadIds();
    const parsed=raw?JSON.parse(raw):[];
    if(Array.isArray(parsed))ids=parsed;
  }catch(e){ids=[];}
  for(const id of ids){
    if(id&&typeof window.__cfwNativeMarkRead==='function'){
      try{window.__cfwNativeMarkRead(id);}catch(e){}
    }
  }
}
window.__cfwNativeLifecycle=function(phase){
  if(phase==='background'){
    try{persist();}catch(e){}
    syncMobileKeepAliveStatus();
    return;
  }
  if(phase==='foreground'){
    if(state.page==='chat'&&state.chatId){
      const s=state.sessions[state.chatId];
      if(s){
        let armedAny=false;
        (s.messages||[]).forEach(m=>{
          if(m&&Number(m.burnSec)>0&&!m.burnAt&&!m.burned&&!m.recall&&m.who==='them'){
            if(armBurnMessage(m))armedAny=true;
          }
        });
        if(s.unread){
          const unreadIds=(s.messages||[]).filter(m=>m.who==='them'&&!m.read&&m.mid).map(m=>m.mid);
          s.unread=0;(s.messages||[]).forEach(m=>{if(m.who==='them')m.read=true;if(m.mentionUnread)m.mentionUnread=false;});
          const f=friend(state.chatId);
          if(f?.real&&window.MobileNet&&unreadIds.length)queueMobileReadReceipt(f.fp,unreadIds);
          if(f&&typeof emitMobileSelfReadSync==='function'){
            const wss=ensureMobileWorkspaces();
            emitMobileSelfReadSync(wss[state.activeWsId],f,s,unreadIds);
          }
          persist();notifyF7('chat');
        }else if(armedAny){
          persist();notifyF7('chat');
        }
      }
      try{window.CfwNative&&window.CfwNative.cancelNotification&&window.CfwNative.cancelNotification(String(state.chatId));}catch(e){}
    }
    sweepExpiredBurnMessages({silent:false});
    syncMobileKeepAliveStatus();
    try{refreshMobilePeerPresenceNow&&refreshMobilePeerPresenceNow();}catch(e){}
    try{flushAllMobileOutbox&&flushAllMobileOutbox({force:true});}catch(e){}
    consumePendingMobileMarkRead();
    consumePendingMobileQuickReply();
    consumePendingMobileShare();
    if(window.CfwNative&&typeof window.CfwNative.consumePendingChatId==='function'){
      const pending=window.CfwNative.consumePendingChatId();
      if(pending)window.__cfwOpenChatFromNotification(pending);
    }
  }
};
let pendingNativeSharePayload=null;
function normalizePendingSharePayload(raw){
  if(!raw)return null;
  let obj=raw;
  if(typeof raw==='string'){
    const trimmed=raw.trim();
    if(!trimmed)return null;
    try{obj=JSON.parse(trimmed);}catch(_){return null;}
  }
  if(!obj||typeof obj!=='object')return null;
  const text=typeof obj.text==='string'?obj.text.trim().slice(0,16000):'';
  const rawFiles=Array.isArray(obj.files)?obj.files:[];
  const files=[];
  for(const item of rawFiles){
    if(!item||typeof item!=='object')continue;
    const fileRef=String(item.fileRef||'').trim();
    if(!/^[A-Za-z0-9._-]{1,64}$/.test(fileRef)||fileRef.includes('..'))continue;
    const name=String(item.name||'shared-file.bin').trim().slice(0,120)||'shared-file.bin';
    const mime=String(item.mime||'application/octet-stream').trim().slice(0,120)||'application/octet-stream';
    const size=Math.max(0,Number(item.size)||0);
    files.push({fileRef,name,mime,size});
    if(files.length>=9)break;
  }
  const skippedCount=Math.max(0,Number(obj.skippedCount)||0);
  if(!text&&!files.length&&skippedCount<=0)return null;
  return {text,files,skippedCount,ts:Number(obj.ts)||Date.now()};
}
function decodeShareBase64Bytes(b64){
  const bin=atob(String(b64||''));
  const len=bin.length;
  const bytes=new Uint8Array(len);
  for(let i=0;i<len;i++)bytes[i]=bin.charCodeAt(i);
  return bytes;
}
function sharedFileMetaToFile(meta,b64){
  const bytes=decodeShareBase64Bytes(b64);
  const name=String(meta&&meta.name||'shared-file.bin');
  const mime=String(meta&&meta.mime||'application/octet-stream');
  if(typeof File==='function'){
    try{return new File([bytes],name,{type:mime});}catch(_){}
  }
  const blob=new Blob([bytes],{type:mime});
  try{Object.defineProperty(blob,'name',{value:name,configurable:true});}catch(_){blob.name=name;}
  return blob;
}
function sendTextToMobileChat(targetChatId,rawText){
  const target=String(targetChatId||'').trim();
  const cleanText=String(rawText||'').trim().slice(0,8000);
  if(!target||!cleanText||!state.authenticated)return false;
  if(state.activeWsId!=='local'){
    const bl=findMobileBlacklistedEntry(API);
    if(bl){showToast(`高危封锁禁止发消息 · ${formatBlacklistBlockMsg(bl)}`,true);return false;}
  }
  const f=friend(target);
  const sessionId=f?f.id:(state.sessions[target]?target:null);
  if(!f&&!sessionId)return false;
  if(f&&f.pubAlert){showToast('对方公钥发生异常变更，请先核对指纹后再发送',true);return false;}
  if(f&&f.group){
    normalizeMobileGroup(f,state.friends);
    const meeting=getGroupMeetingState(f);
    if(meeting.muted||!meeting.canSend){
      showToast(meeting.muted?mobT('group.mutedNotice'):(meeting.mode==='disbanded'?'该群聊已解散，无法发送消息':'当前休会肃静，等待主持人上线开会'),true);
      return false;
    }
  }
  const s=state.sessions[sessionId]||(state.sessions[sessionId]={messages:[]});
  const mid='m:'+Date.now().toString(36)+Math.floor(Math.random()*1e4);
  const now=Date.now();
  const myNick=currentMobileDisplayNick();
  const burnSec=normalizeBurnSec(s.burnSec!==undefined&&s.burnSec!==null?s.burnSec:0);
  const message={
    who:'me',
    from:myNick,
    authorFp:state.me.fp,
    text:cleanText,
    replyTo:null,
    time:nowTime(),
    ts:now,
    mid,
    receipt:(f&&(f.group||f.real))?'sending':'read',
    ...(burnSec>0?{burnSec,burnAt:null}:{})
  };
  s.messages=s.messages||[];
  s.messages.push(message);
  s.last=cleanText;
  s.time=nowTime();
  s.lastTs=now;
  if(f&&f.group){
    persist();
    const GP=getMobileGP();
    if(GP){
      sendSealedGroupMessage(f,{text:cleanText,from:myNick,...(burnSec>0?{burnSec}:{})},{mid,ts:now,localMessage:message}).catch(()=>{});
    }else{
      const targetFps=new Set((f.memberFps||[]).filter(tfp=>tfp&&tfp!==state.me.fp));
      if(f.ownerFp&&f.ownerFp!==state.me.fp)targetFps.add(f.ownerFp);
      targetFps.forEach(tfp=>{
        state.outbox.push({id:'gmsg:'+mid+':'+tfp,kind:'group-message',wsId:state.activeWsId||'local',sessionId,fp:tfp,mid,payload:{t:'gmsg',gid:f.name,from:myNick,text:cleanText,id:mid,...(burnSec>0?{burnSec}:{})},attempts:0,nextAt:0,createdAt:now});
      });
      targetFps.forEach(tfp=>{flushMobileOutbox(tfp,false,{force:true}).catch(()=>{});});
    }
  }else{
    if(!f?.real&&burnSec>0)armBurnMessage(message);
    persist();
    if(f?.real&&window.MobileNet){
      queueMobileMessage(sessionId,f.fp,message,{t:'msg',kind:'text',id:mid,text:cleanText,replyTo:null,ts:now,...(burnSec>0?{burnSec}:{})});
      flushMobileOutbox(f.fp,true,{force:true}).catch(()=>{});
    }
  }
  return true;
}
function openPendingShareTargetModal(){
  if(!pendingNativeSharePayload||!state.authenticated||state.accountChooserOpen)return false;
  state.pendingShare=pendingNativeSharePayload;
  if(window.__CFW_F7_ACTIVE__&&typeof window.__cfwF7Modal==='function'){
    window.__cfwF7Modal('share-target',{share:pendingNativeSharePayload});
    return true;
  }
  notifyF7('share-target');
  return true;
}
function consumePendingMobileShare(){
  if(!state.authenticated||state.accountChooserOpen)return false;
  if(pendingNativeSharePayload){
    return openPendingShareTargetModal();
  }
  const bridge=nativeMobileBridge();
  if(!(bridge&&typeof bridge.consumePendingShare==='function'))return false;
  let parsed=null;
  try{
    const raw=bridge.consumePendingShare();
    parsed=normalizePendingSharePayload(raw);
  }catch(_){parsed=null;}
  if(!parsed)return false;
  if(!parsed.text&&!parsed.files.length&&parsed.skippedCount>0){
    showToast(state.uiLang==='en'?'Shared files are unsupported or exceed 16 MB limit':'分享的文件不受支持或超过 16 MB 大小限制',true);
    try{typeof bridge.clearPendingShareFiles==='function'&&bridge.clearPendingShareFiles();}catch(_){}
    return false;
  }
  pendingNativeSharePayload=parsed;
  return openPendingShareTargetModal();
}
function cancelPendingShare(){
  pendingNativeSharePayload=null;
  state.pendingShare=null;
  const bridge=nativeMobileBridge();
  try{bridge&&typeof bridge.clearPendingShareFiles==='function'&&bridge.clearPendingShareFiles();}catch(_){}
  closeModal();
}
async function submitPendingShareToTarget(targetChatId,opts={}){
  const payload=pendingNativeSharePayload||state.pendingShare;
  if(!payload||!targetChatId||!state.authenticated)return {ok:false,reason:'missing_payload'};
  if(state.activeWsId!=='local'){
    const bl=findMobileBlacklistedEntry(API);
    if(bl){showToast(`高危封锁禁止发消息 · ${formatBlacklistBlockMsg(bl)}`,true);return {ok:false,reason:'blacklisted'};}
  }
  const f=friend(targetChatId);
  if(!f){showToast('未找到目标会话',true);return {ok:false,reason:'target_not_found'};}
  if(f.pubAlert){showToast('对方公钥发生异常变更，请先核对指纹后再发送',true);return {ok:false,reason:'pub_alert'};}
  if(f.group){
    normalizeMobileGroup(f,state.friends);
    const meeting=getGroupMeetingState(f);
    if(meeting.muted||!meeting.canSend){
      showToast(meeting.muted?mobT('group.mutedNotice'):(meeting.mode==='disbanded'?'该群聊已解散，无法发送消息':'当前休会肃静，等待主持人上线开会'),true);
      return {ok:false,reason:'group_locked'};
    }
  }
  const mode=opts&&opts.mode==='draft'?'draft':'send';
  pendingNativeSharePayload=null;
  state.pendingShare=null;
  closeModal();
  if(window.CFWEngine&&typeof window.CFWEngine.openChatSession==='function'){
    window.CFWEngine.openChatSession(f.id);
  }else{
    state.chatId=f.id;
    setPage('chat');
  }
  const bridge=nativeMobileBridge();
  const hasFiles=Array.isArray(payload.files)&&payload.files.length>0;
  if(mode==='draft'&&payload.text&&!hasFiles){
    const wsId=state.activeWsId||'local';
    if(typeof window.__cfwSetComposerDraft==='function'){
      window.__cfwSetComposerDraft(wsId,f.id,payload.text);
    }
    const inp=document.getElementById('messageInput');
    if(inp){inp.value=payload.text;try{inp.focus();}catch(_){}}
    try{bridge&&typeof bridge.clearPendingShareFiles==='function'&&bridge.clearPendingShareFiles();}catch(_){}
    showToast(state.uiLang==='en'?'Filled into message box':'已填入输入框，确认后可发送');
    return {ok:true,mode:'draft',chatId:f.id};
  }
  let sentText=false;
  if(payload.text){
    sentText=sendTextToMobileChat(f.id,payload.text);
  }
  let sentFiles=0;
  if(hasFiles&&bridge&&typeof bridge.readSharedFileBase64==='function'){
    for(const fileMeta of payload.files){
      let b64='';
      try{b64=bridge.readSharedFileBase64(fileMeta.fileRef);}catch(_){b64='';}
      if(!b64)continue;
      const fileObj=sharedFileMetaToFile(fileMeta,b64);
      if(f.group&&state.activeWsId!=='local'&&hasActiveMod('cloud-drive')){
        const res=await uploadGroupDriveFile(f.groupId||f.id,fileObj).catch(()=>null);
        if(res&&res.ok)sentFiles++;
      }else{
        addLocalFile(fileObj);
        sentFiles++;
      }
    }
  }
  try{bridge&&typeof bridge.clearPendingShareFiles==='function'&&bridge.clearPendingShareFiles();}catch(_){}
  renderChat();notifyF7('chat');syncMobileKeepAliveStatus();
  if(sentText||sentFiles>0){
    showToast(state.uiLang==='en'?'Shared via E2E encryption':'已通过端到端加密发送分享内容');
  }else if(hasFiles){
    showToast(state.uiLang==='en'?'Failed to read shared file':'读取分享文件失败，请重试',true);
  }
  return {ok:sentText||sentFiles>0,mode:'send',chatId:f.id,sentText,sentFiles};
}
window.__cfwNativeSharePending=function(){return consumePendingMobileShare();};
window.__cfwNativeStatusChanged=function(){notifyF7('native-status');};
window.__cfwNativeUnifiedPushEndpoint=function(){
  _lastUnifiedPushSyncedSig='';
  syncUnifiedPushEndpointToServer(true).catch(()=>{});
  notifyF7('native-status');
};
window.__cfwNativeUnifiedPushStateChanged=function(){notifyF7('native-status');};
window.__cfwNativeUnifiedPushWake=function(){
  try{window.MobileNet&&typeof window.MobileNet.backgroundTick==='function'&&window.MobileNet.backgroundTick();}catch(e){}
  try{
    if(window.MobilePlugins&&typeof window.MobilePlugins.pullOfflineMailbox==='function'){
      Promise.resolve(window.MobilePlugins.pullOfflineMailbox()).catch(()=>{});
    }else if(window.MobilePlugins&&typeof window.MobilePlugins.pull==='function'){
      Promise.resolve(window.MobilePlugins.pull('offline-mailbox')).catch(()=>{});
    }
  }catch(e){}
  try{typeof syncAllActiveGroupLedgers==='function'&&syncAllActiveGroupLedgers().catch(()=>{});}catch(e){}
  try{syncMobileKeepAliveStatus();}catch(e){}
};
let _lastImeInsetsState={height:0,offset:0,visible:false,animating:false};
window.__cfwNativeImeInsets=function(heightPx,offsetPx,visible,animating){
  const h=Math.max(0,Math.min(1200,Math.round(Number(heightPx)||0)));
  const off=Math.max(0,Math.min(1200,Math.round(Number(offsetPx)||0)));
  const vis=!!visible||h>0;
  const anim=!!animating;
  _lastImeInsetsState={height:h,offset:off,visible:vis,animating:anim};
  try{
    const root=typeof document!=='undefined'?document.documentElement:null;
    if(root&&root.style){
      root.style.setProperty('--cfw-ime-height',h+'px');
      root.style.setProperty('--cfw-ime-offset',off+'px');
      if(h>=120){
        const clamped=Math.max(220,Math.min(420,h));
        root.style.setProperty('--cfw-ime-last-height',clamped+'px');
      }
      if(root.classList&&typeof root.classList.toggle==='function'){
        root.classList.toggle('cfw-ime-open',vis);
        root.classList.toggle('cfw-ime-animating',anim);
      }
    }
    if(typeof window.dispatchEvent==='function'&&typeof CustomEvent==='function'){
      window.dispatchEvent(new CustomEvent('cfw:ime',{detail:{height:h,offset:off,visible:vis,animating:anim}}));
    }
  }catch(_){}
  return _lastImeInsetsState;
};
(function initMobileVisualViewportImeFallback(){
  try{
    if(typeof window==='undefined'||!window.visualViewport)return;
    if(window.CfwNative&&typeof window.CfwNative.setUnreadBadgeCount==='function')return;
    let baseHeight=window.innerHeight||window.visualViewport.height||0;
    const onResize=()=>{
      const vv=window.visualViewport;
      if(!vv)return;
      if(window.innerHeight>baseHeight)baseHeight=window.innerHeight;
      const diff=Math.max(0,Math.round((window.innerHeight||baseHeight)-vv.height-(vv.offsetTop||0)));
      const imeH=diff>=110?diff:0;
      window.__cfwNativeImeInsets(imeH,0,imeH>0,false);
    };
    window.visualViewport.addEventListener('resize',onResize,{passive:true});
  }catch(_){}
})();
try{evaluateMobileLaunchChooser();notifyF7('account-chooser');}catch(_){}
setTimeout(()=>{
  syncMobileKeepAliveStatus();
  // 原生隐私屏 / 保活档位偏好：进入主界面后按本机存储的偏好应用一次。
  const bridge=nativeMobileBridge();
  if(bridge){
    if(typeof bridge.setPrivacyScreen==='function'){try{bridge.setPrivacyScreen(getMobilePrivacyScreenPref());}catch(e){}}
    if(typeof bridge.setNotifyPrivacyMode==='function'){try{bridge.setNotifyPrivacyMode(getMobileNotifyPrivacyMode());}catch(e){}}
    if(typeof bridge.setKeepAliveMode==='function'){try{bridge.setKeepAliveMode(getMobileKeepAliveMode());}catch(e){}}
    if(typeof bridge.getUnifiedPushStatusJson==='function'&&getMobileUnifiedPushStatus().enabled){
      syncUnifiedPushEndpointToServer(false).catch(()=>{});
    }
  }
  consumePendingMobileMarkRead();
  consumePendingMobileQuickReply();
  consumePendingMobileShare();
  const pendingLink=consumePendingMobileDeepLink();
  if(pendingLink)handleDeepLinkUrl(pendingLink);
  if(window.CfwNative&&typeof window.CfwNative.consumePendingChatId==='function'){
    const pending=window.CfwNative.consumePendingChatId();
    if(pending)window.__cfwOpenChatFromNotification(pending);
  }
},700);


