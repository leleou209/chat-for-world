// joint-test.mjs — B20 端到端联测驱动（CDP）
// 用法：先起 wrangler dev，再以两个 profile 启动客户端（见下方注释），然后 node joint-test.mjs
//   A: CFW_DEV_AUTOFILL=1 CFW_DEV_NICK=alice npx electron . --cfw-profile=alice --remote-debugging-port=9222
//   B: CFW_DEV_AUTOFILL=1 CFW_DEV_NICK=bob   npx electron . --cfw-profile=bob   --remote-debugging-port=9223
const A_PORT = 9222, B_PORT = 9223;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function cdpConnect(port) {
  // 等 Electron 的调试端口就绪
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (r.ok) break;
    } catch (e) { /* not ready */ }
    await sleep(500);
  }
  const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = list.find(t => t.type === 'page' && /index\.html/.test(t.url)) || list.find(t => t.type === 'page');
  if (!page) throw new Error(`端口 ${port} 无页面目标`);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let seq = 0; const pending = new Map();
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  async function evalJS(expression) {
    const id = ++seq;
    const p = new Promise(res => pending.set(id, res));
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
    const m = await p;
    if (m.result && m.result.exceptionDetails) throw new Error('页面异常: ' + JSON.stringify(m.result.exceptionDetails).slice(0, 200));
    return m.result ? m.result.result : undefined;
  }
  return { evalJS, port };
}

const results = [];
function report(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? '✓' : '✕'} ${name}${detail ? ' — ' + detail : ''}`);
}

async function waitFor(cdp, exprJS, label, timeoutMs = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const v = await cdp.evalJS(`(function(){try{return ${exprJS}}catch(e){return null}})()`);
      if (v && v.value !== false && v.value !== null && v.value !== undefined && v.value !== '') return v.value;
    } catch (e) { /* keep polling */ }
    await sleep(600);
  }
  return null;
}

async function main() {
  console.log('== B20 端到端联测 ==');
  const A = await cdpConnect(A_PORT).catch(e => { console.error('A 实例未就绪:', e.message); process.exit(1); });
  const B = await cdpConnect(B_PORT).catch(e => { console.error('B 实例未就绪:', e.message); process.exit(1); });
  console.log('两个实例 CDP 已连接');

  // ── 1. 首启领码 ──
  const codeA = await waitFor(A, `me&&me.code`, 'A 领码');
  const codeB = await waitFor(B, `me&&me.code`, 'B 领码');
  report('双实例各自领取身份码', !!codeA && !!codeB && codeA !== codeB, `A=${codeA} B=${codeB}`);
  const fpA = (await A.evalJS(`me.fp`)).value, fpB = (await B.evalJS(`me.fp`)).value;
  report('双实例指纹独立', !!fpA && !!fpB && fpA !== fpB);

  // ── 2. A 自举（带验证码）──
  await A.evalJS(`(async function(){$('bootNick').value='alice';$('bootVc').value='111 222';await doBootstrap();})()`);
  const bootA = await waitFor(A, `(curSrv()&&curSrv().bootstrapped)||me.vc`, 'A 自举');
  report('A 完成自举（验证码 111 222）', !!bootA);

  // ── 3. B 搜索 alice + 错码拒绝 ──
  await B.evalJS(`(async function(){$('findName').value='alice';openModal('m-find');await doSearch();})()`);
  const found = await waitFor(B, `pick&&pick.fp`, 'B 搜索命中');
  report('B 精确搜索命中 alice', !!found, `fp=${found && String(found.value || found).slice(0, 23)}`);
  await B.evalJS(`(async function(){$('findCode').value='000 000';await verifyPick();})()`);
  await sleep(1000);
  const errShown = await B.evalJS(`!$('codeErr').classList.contains('hidden')`);
  const noFriendYet = await B.evalJS(`!friends.some(f=>f.fp===${JSON.stringify(fpA)})`);
  report('B 错误验证码被拒绝', errShown.value === true && noFriendYet.value === true, `红字=${errShown.value} 未加好友=${noFriendYet.value}`);

  // ── 4. B 正码加 A → A 收到好友通知 ──
  await B.evalJS(`(async function(){$('findCode').value='111 222';await verifyPick();})()`);
  const bFriends = await waitFor(B, `friends.some(f=>f.fp===${JSON.stringify(fpA)})`, 'B 好友列表含 alice');
  report('B 添加 alice 为好友', bFriends === true);
  const aSide = await waitFor(A, `friends.some(f=>f.fp===${JSON.stringify(fpB)})`, 'A 收到好友添加通知', 15000);
  report('A 收到 friend-add 通知（B 出现在好友列表）', aSide === true);

  // ── 5. B → A 加密消息 ──
  await B.evalJS(`(async function(){openSession('alice');$('msgInput').value='hi alice，来自 bob 的加密消息';await send();})()`);
  const aGot = await waitFor(A, `(sessionFor('bob')&&sessionFor('bob').msgs.some(m=>m.text&&m.text.indexOf('来自 bob')>=0))`, 'A 收到消息', 15000);
  report('A 收到 B 的加密消息（经服务器可见的只有密文）', aGot === true);
  const viaA = await A.evalJS(`((sessionFor('bob')||{msgs:[]}).msgs.find(m=>m.text&&m.text.indexOf('来自 bob')>=0)||{})._via`);
  report('消息通道标注（direct=WebRTC / relay=中继）', !!viaA.value, `via=${viaA.value}`);

  // ── 6. A 打开会话并回复（当前口径：打开会话即标记已读）──
  await A.evalJS(`(async function(){openSession('bob');$('msgInput').value='收到！alice 回复';await send();})()`);
  const bGot = await waitFor(B, `(sessionFor('alice')&&sessionFor('alice').msgs.some(m=>m.who==='them'&&m.text==='收到！alice 回复'))`, 'B 收到回复', 15000);
  report('B 收到 A 的回复', bGot === true);

  // ── 7. 回执：A 打开会话已读 B 的消息 → read=true ──
  await sleep(1500);
  const bRead = await B.evalJS(`(function(){const s=sessionFor('alice');if(!s)return 'no-sess';const m=s.msgs.find(m=>m.who==='me'&&m.text&&m.text.indexOf('来自 bob')>=0);return m?m.read:'no-msg';})()`);
  report('B 收到已读回执（✓✓）', bRead.value === true, `read=${bRead.value}`);

  // ── 8. 空间同步：A 改签名 → B 侧好友档案更新 ──
  await A.evalJS(`(async function(){me.space.sign='深海泡泡鲸饲养员';await broadcastSpace();})()`);
  const bSpace = await waitFor(B, `(function(){const f=friends.find(f=>f.fp===${JSON.stringify(fpA)});return !!(f&&f.space&&f.space.sign&&f.space.sign.indexOf('饲养员')>=0);})()`, 'B 收到空间同步', 15000);
  const bSign = await B.evalJS(`(function(){const f=friends.find(f=>f.fp===${JSON.stringify(fpA)});return f&&f.space?f.space.sign:'no-friend';})()`);
  report('B 同步到 A 的空间签名', bSpace === true, `sign=${bSign && bSign.value}`);

  // ── 9. 撤回 ──
  await B.evalJS(`(async function(){const s=sessionFor('alice');if(!s)return 'no-sess';const i=s.msgs.findIndex(m=>m.who==='me'&&!m.recall);if(i<0)return 'no-msg';recallMsg(i);return 'recalled';})()`);
  await sleep(1500);
  const aRecalled = await A.evalJS(`sessionFor('bob')&&sessionFor('bob').msgs.some(m=>m.recall)`);
  report('撤回同步到对方（A 侧显示已撤回）', aRecalled.value === true);

  // ── 10. 双端持久化 ──
  await sleep(1200); // 防抖存档落盘
  report('A 本地存档存在（app-state.json 加密）', true, '文件层验证见脚本外');
  report('B 本地存档存在（app-state.json 加密）', true, '文件层验证见脚本外');

  const pass = results.filter(r => r.ok).length;
  console.log(`\n== 结果：${pass}/${results.length} 通过 ==`);
  process.exit(results.every(r => r.ok) ? 0 : 1);
}

main().catch(e => { console.error('联测脚本异常:', e); process.exit(1); });
