import fs from 'fs';
const P = 'C:/Users/zongy/Desktop/table work/chat for world/client/renderer/js/app.js';
let s = fs.readFileSync(P, 'utf8');
const pairs = [];
function rep(find, repl) { pairs.push([find, repl]); }

// 1. B4 IIFE 追加 B12 恢复逻辑
rep(`      ' · 加密存储：' + (info.encrypted ? 'safeStorage ✓' : '明文回退（无 DPAPI）') + '</div>';
  } catch (e) { /* 主进程不可用时静默 */ }
})();`,
`      ' · 加密存储：' + (info.encrypted ? 'safeStorage ✓' : '明文回退（无 DPAPI）') + '</div>';
    // B12：恢复应用数据（好友/会话/收藏/空间）——有存档则跳过向导直接进主界面
    if (window.cfw.appstore && info.code) {
      const st = await window.cfw.appstore.load();
      if (st.data && st.data.me && st.data.me.code) {
        me = Object.assign({ space: { avatar: 'whale', sign: '', posts: [] } }, st.data.me);
        me.space.avatarImg = null;
        friends = st.data.friends || [];
        sessions = st.data.sessions || {};
        MIDSEQ = st.data.midSeq || 0;
        window.__restored = true;
        enterApp();
      }
    }
  } catch (e) { /* 主进程不可用时静默 */ }
})();`);

// 2. enterApp seed 条件化
rep(`  renderIdentity();renderServers();seed();`,
`  renderIdentity();renderServers();
  if(!window.__restored)seed(); // B12：有存档则不注入演示种子`);

// 3. saveSpace 广播空间
rep(`  closeModal('m-space');renderIdentity();
  toast('空间已保存到本机','ok');`,
`  closeModal('m-space');renderIdentity();persistState();
  broadcastSpace();
  toast('空间已保存到本机','ok');`);

// 4. openSpace 真实好友请求最新空间
rep(`    const p=personByName(who);if(!p)return;
    const sp=p.space||{avatar:p.avatar,sign:'（对方未设置）',since:'—',posts:[]};`,
`    const p=personByName(who);if(!p)return;
    window.__spaceWho=who;
    if(p.real&&window.NET)NET.sendTo(p.fp,{t:'space-req'}).catch(()=>{}); // B13：请求最新空间
    const sp=p.space||{avatar:p.avatar,sign:'（对方未设置）',since:'—',posts:[]};`);

// 5. attachImg 真实好友走加密通道
rep(`function attachImg(inp){
  const f=inp.files&&inp.files[0];if(!f||!current)return;
  const rd=new FileReader();
  rd.onload=e=>{pushMsg(current,'me','',null,{img:e.target.result});botReply(current,'img')};
  rd.readAsDataURL(f);inp.value='';
}`,
`function attachImg(inp){
  const f=inp.files&&inp.files[0];if(!f||!current)return;
  const rf=friend(current);
  const rd=new FileReader();
  rd.onload=e=>{
    if(rf&&rf.real&&window.NET){ // B14：真实好友加密分块发送
      const m=pushMsg(current,'me','[图片]',null,{img:e.target.result});
      NET.sendTo(rf.fp,{t:'msg',kind:'img',id:m.mid,img:e.target.result,ts:Date.now()})
        .then(via=>{rf.mode=via==='relay'?'relay':'direct';rf.online=true;if(current===rf.name)renderBadge();})
        .catch(err=>toast('发送失败：'+err.message,'err'));
    }else{botReply(current,'img')}
  };
  rd.readAsDataURL(f);inp.value='';
}`);

// 6. attachFile 真实好友走加密通道
rep(`function attachFile(inp){
  const f=inp.files&&inp.files[0];if(!f||!current)return;
  pushMsg(current,'me','',null,{file:{name:f.name,size:fmtSize(f.size)}});
  botReply(current,'file');inp.value='';
}`,
`function attachFile(inp){
  const f=inp.files&&inp.files[0];if(!f||!current)return;
  const rf=friend(current);
  const rd=new FileReader();
  rd.onload=e=>{
    if(rf&&rf.real&&window.NET){ // B14：文件=元数据+dataURL 分块
      const m=pushMsg(current,'me','',null,{file:{name:f.name,size:fmtSize(f.size)},fileData:e.target.result});
      NET.sendTo(rf.fp,{t:'msg',kind:'file',id:m.mid,file:{name:f.name,size:fmtSize(f.size)},fileData:e.target.result,ts:Date.now()})
        .then(()=>{rf.online=true;if(current===rf.name)renderBadge();})
        .catch(err=>toast('发送失败：'+err.message,'err'));
    }else{botReply(current,'file')}
  };
  rd.readAsDataURL(f);inp.value='';
}`);

// 7. renderMessages：撤回渲染 + 文件下载链接 + 撤回按钮
rep(`    let inner='';
    if(m.from&&m.who==='them')inner+='<span class="from">'+esc(m.from)+'</span>';
    if(m.img)inner+='<img class="msg-img" src="'+m.img+'" onclick="toast(\\'演示：图片经 P2P 通道加密传输\\')">';
    if(m.file)inner+='<span class="fchip"><svg class="ic"><use href="#i-clip"/></svg><span>'+esc(m.file.name)+'</span><i>'+m.file.size+'</i></span>';
    if(m.text)inner+=esc(m.text);
    inner+='<span class="t">'+(m.t!=='—'?m.t:'')+(m.who==='me'?rcpt(m):'')+'<svg class="ic st '+(m.star?'on':'')+'" title="星标收藏" onclick="event.stopPropagation();toggleStar('+i+')"><use href="#i-star"/></svg></span>';`,
`    let inner='';
    if(m.recall){inner+='<i style="opacity:.6">此消息已撤回</i>';}
    else{
      if(m.from&&m.who==='them')inner+='<span class="from">'+esc(m.from)+'</span>';
      if(m.img)inner+='<img class="msg-img" src="'+m.img+'" onclick="toast(\\'图片经 P2P 通道加密传输\\')">';
      if(m.file)inner+=(m.fileData?'<a class="fchip" href="'+m.fileData+'" download="'+esc(m.file.name)+'" style="text-decoration:none;color:inherit">':'<span class="fchip">')+'<svg class="ic"><use href="#i-clip"/></svg><span>'+esc(m.file.name)+'</span><i>'+m.file.size+(m.fileData?'':' · 接收中')+'</i>'+(m.fileData?'</a>':'</span>');
      if(m.text)inner+=esc(m.text);
    }
    inner+='<span class="t">'+(m.t!=='—'?m.t:'')+(m.who==='me'?rcpt(m)+(m.recall?'':'<svg class="ic st" title="撤回" onclick="event.stopPropagation();recallMsg('+i+')"><use href="#i-trash"/></svg>'):'')+'<svg class="ic st '+(m.star?'on':'')+'" title="星标收藏" onclick="event.stopPropagation();toggleStar('+i+')"><use href="#i-star"/></svg></span>';`);

// 9. renderSessions：置顶排序 + 置顶标记
rep(`  Object.keys(sessions).sort((a,b)=>sessions[b].lastT-sessions[a].lastT).forEach(n=>{`,
`  Object.keys(sessions).sort((a,b)=>((sessions[b].pinned?1:0)-(sessions[a].pinned?1:0))||(sessions[b].lastT-sessions[a].lastT)).forEach(n=>{`);
rep(`      <span class="dot \${f&&f.online?'on':''}"></span>
      \${s.unread?'<span class="unread">'+s.unread+'</span>':''}\`;
    d.onclick=()=>openSession(n);`,
`      \${s.pinned?'<svg class="ic" style="width:11px;color:var(--accent-ink)"><use href="#i-pin"/></svg>':''}
      <span class="dot \${f&&f.online?'on':''}"></span>
      \${s.unread?'<span class="unread">'+s.unread+'</span>':''}\`;
    d.onclick=()=>openSession(n);`);

// 10. send() 群聊扇出分支
rep(`  const m=pushMsg(current,'me',v);
  // B7/B8/B9/B10：真实好友走加密通道（直连优先、中继兜底）；演示种子好友仍走本地模拟
  if(f&&f.real&&window.NET){`,
`  const m=pushMsg(current,'me',v);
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
  if(f&&f.real&&window.NET){`);

// 11. friendCardHTML：置顶 + 邀请入群按钮
rep(`    <button class="btn-mini acc" style="flex:1;justify-content:center" onclick="openSpace(cardPerson)"><svg class="ic"><use href="#i-card"/></svg>查看空间</button>`,
`    <button class="btn-mini acc" style="flex:1;justify-content:center" onclick="togglePin(cardPerson)"><svg class="ic"><use href="#i-pin"/></svg>\${sessions[f.name]&&sessions[f.name].pinned?'取消置顶':'置顶会话'}</button>
    \${(canChat&&!f.group)?'<button class="btn-mini acc" style="flex:1;justify-content:center" onclick="inviteUI(cardPerson)"><svg class="ic"><use href="#i-radio"/></svg>邀请入群</button>':''}
    <button class="btn-mini acc" style="flex:1;justify-content:center" onclick="openSpace(cardPerson)"><svg class="ic"><use href="#i-card"/></svg>查看空间</button>`);

// 12. netOnMessage：g-invite/g-join/g-members/gmsg/recall
rep(`  }else if(obj.t==='typing'){ /* 可扩展：输入中指示 */ }`,
`  }else if(obj.t==='typing'){ /* 可扩展：输入中指示 */ }
  else if(obj.t==='g-invite'){ // B15：收到群邀请
    if(!friends.find(x=>x.name===obj.group.name)){
      friends.push({name:obj.group.name,group:true,fp:'g:'+Date.now(),ip:'—',lastSeen:'现在在线',online:true,mode:'relay',avatar:'whale',members:[fpToName(fp)||'群主'],vc:obj.group.vc});
      sessions[obj.group.name]={unread:0,lastT:Date.now(),msgs:[]};
      renderSessions();persistState();
      toast('收到群邀请：已加入「'+obj.group.name+'」','ok');
      NET.sendTo(fp,{t:'g-join',gid:obj.group.name,member:me.nick}).catch(()=>{});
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
    if(sessions[obj.gid]){pushMsg(obj.gid,'them',obj.text,obj.from);}
  }
  else if(obj.t==='recall'){ // B16：对方撤回
    const name=fpToName(fp);const s=sessions[name];if(!s)return;
    let hit=false;
    s.msgs.forEach(m=>{if(m.who==='them'&&obj.mids&&obj.mids.includes(m.mid)){m.recall=true;hit=true;}});
    if(hit&&current===name)renderMessages();
  }`);

// 13. 尾部追加：persistState/broadcastSpace/createGroup/invite/recall/pin
rep(`/* ===== B6：在线心跳（已自举时每 30s 续期） ===== */`,
`/* ===== B12：本地加密持久化（防抖全量保存；图片/文件本体不入盘，正式版分块落盘） ===== */
let saveTimer=null;
function persistState(){
  if(!me||!(window.cfw&&window.cfw.appstore))return;
  clearTimeout(saveTimer);
  saveTimer=setTimeout(()=>{
    try{
      const strip=s=>JSON.parse(JSON.stringify(s,(k,v)=>(k==='img'||k==='fileData'||k==='avatarImg')?undefined:v));
      const slim={
        me:{nick:me.nick,code:me.code,vc:me.vc,fp:me.fp,pub:me.pub,space:{avatar:me.space.avatar,sign:me.space.sign,posts:me.space.posts||[]}},
        friends:friends.filter(f=>f.real||f.group),
        sessions:strip(sessions), midSeq:MIDSEQ
      };
      window.cfw.appstore.save(JSON.stringify(slim)).catch(()=>{});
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
  friends.push({name,group:true,fp:'g:'+Date.now(),ip:'—',lastSeen:'现在在线',online:true,mode:'relay',avatar:'whale',members:[],vc,owner:true});
  sessions[name]={unread:0,lastT:Date.now(),msgs:[{who:'them',from:'群助手',text:'群已创建。通过好友资料卡「邀请入群」把群发给朋友。',t:nowT(),read:true}]};
  renderSessions();openSession(name);persistState();
  toast('群聊已创建：'+name,'ok');
}
function inviteUI(fp){ // 资料卡内列出可邀请的群
  const groups=friends.filter(x=>x.group);
  const el=$('peerCard');if(!el)return;
  if(!groups.length){toast('请先在身份栏「创建群聊」','err');return}
  el.innerHTML='<button class="pc-x" onclick="hidePeerCard()"><svg class="ic"><use href="#i-x"/></svg></button>'+
    '<div class="pc-n" style="margin-bottom:10px">邀请入群</div>'+
    groups.map(g=>'<div class="pc-m" style="cursor:pointer;margin-bottom:6px" onclick="sendInvite(\\''+fp+'\\',\\''+esc(g.name)+'\\')"><span>'+esc(g.name)+'</span><span style="margin-left:auto;font-size:10.5px;color:var(--muted)">验证码 '+g.vc+'</span></div>').join('');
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
  const s=sessions[name];if(!s)return;
  s.pinned=!s.pinned;renderSessions();persistState();
  toast(s.pinned?'已置顶「'+name+'」':'已取消置顶');
}

/* ===== B6：在线心跳（已自举时每 30s 续期） ===== */`);

// 应用补丁
let fail = 0;
for (const [find, repl] of pairs) {
  if (!s.includes(find)) { console.error('✕ 锚点未命中：', find.slice(0, 60).replace(/\n/g, '⏎')); fail++; continue; }
  if (s.split(find).length > 2) { console.error('✕ 锚点不唯一：', find.slice(0, 60).replace(/\n/g, '⏎')); fail++; continue; }
  s = s.replace(find, repl);
}
if (fail) process.exit(1);
fs.writeFileSync(P, s);
console.log('app.js B12–B16 补丁完成（' + pairs.length + ' 处）');
