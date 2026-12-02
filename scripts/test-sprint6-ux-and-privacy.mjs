#!/usr/bin/env node
// chat for world · Sprint 6 桌面 / 移动端 / Android 体验与隐私防线回归门禁（Cell 4）
//
// 纯 Node 22+ 原生、零第三方依赖，仅做源码契约与静态回归断言：
//   S6-01 桌面端 Deep Link、隐私保护与托盘红点
//   S6-02 Android 原生 Deep Link、FLAG_SECURE 与自适应保活
//   S6-03 移动端多行输入、静音/拉黑、跨区红点与相机扫码
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const gates = [];
async function gate(name, fn) {
  try {
    await fn();
    gates.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    gates.push({ name, ok: false, error: err && err.message ? err.message : String(err) });
    console.log(`FAIL  ${name}\n      ${String((err && err.stack) || err).split('\n').slice(0, 5).join('\n      ')}`);
  }
}

function requireAll(src, tokens, label) {
  for (const token of tokens) {
    assert.ok(src.includes(token), `${label} 缺少关键标记 ${token}`);
  }
}

/* ── S6-01 桌面端 Deep Link、隐私保护与托盘红点 ── */
await gate('S6-01 桌面端 Deep Link / 内容保护 / 托盘未读红点契约', async () => {
  const main = read('client/main.js');
  requireAll(main, [
    'setAsDefaultProtocolClient',
    'cfw:deep-link',
    'setContentProtection',
    'setOverlayIcon'
  ], 'client/main.js');

  const preload = read('client/preload.js');
  requireAll(preload, [
    'onDeepLink',
    'consumePendingDeepLink',
    'setContentProtection',
    'setUnreadBadge'
  ], 'client/preload.js');

  const app = read('client/renderer/js/app.js');
  assert.match(app, /blockedPeers/, 'client/renderer/js/app.js 必须包含本地拉黑 blockedPeers');
  assert.match(app, /setContentProtection/, 'app.js 必须调用锁屏内容保护 setContentProtection');
  assert.match(app, /setUnreadBadge/, 'app.js 必须调用托盘/徽章未读汇总 setUnreadBadge');
});

/* ── S6-02 Android 原生 Deep Link、FLAG_SECURE 与自适应保活 ── */
await gate('S6-02 Android Deep Link / FLAG_SECURE / 自适应保活契约', async () => {
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /android:scheme\s*=\s*"cfw"/, 'AndroidManifest 必须声明 android:scheme="cfw"');
  assert.match(manifest, /singleTask/, 'AndroidManifest 必须使用 singleTask 启动模式');

  const activity = read('android/app/src/main/java/com/chatforworld/mobile/MainActivity.java');
  requireAll(activity, [
    'FLAG_SECURE',
    'cfw-deep-link',
    'consumePendingDeepLink',
    'setPrivacyScreen',
    'setKeepAliveMode'
  ], 'MainActivity.java');

  const keepAlive = read('android/app/src/main/java/com/chatforworld/mobile/KeepAliveService.java');
  assert.match(keepAlive, /balanced/, 'KeepAliveService 必须包含 balanced 档位');
  assert.match(keepAlive, /aggressive/, 'KeepAliveService 必须包含 aggressive 档位');
});

/* ── S6-03 移动端多行输入、静音/拉黑、跨区红点与相机扫码 ── */
await gate('S6-03 移动端多行输入 / TOFU 指纹对比 / 静音拉黑 / 相机扫码契约', async () => {
  const chat = read('mobile-ui/src/components/ChatDetailPane.vue');
  assert.match(chat, /<textarea\b/, '聊天输入必须是多行 <textarea>');
  assert.match(chat, /id\s*=\s*"messageInput"/, '必须保留 id="messageInput" 自动化钩子');
  assert.match(chat, /TOFU|tofu/i, '必须包含 TOFU 信任链展示');
  assert.match(chat, /指纹|fingerprint/i, '必须展示新旧指纹对比信息');

  const modals = read('mobile-ui/src/components/ModalsLayer.vue');
  assert.match(modals, /静音|mute/i, '必须提供单会话静音入口');
  assert.match(modals, /拉黑|block/i, '必须提供拉黑入口');
  assert.match(modals, /getUserMedia/, '必须支持摄像头扫码 getUserMedia');
  assert.match(modals, /\.stop\s*\(\s*\)/, '关闭扫码时必须释放视频轨 stop()');

  const mobileApp = read('mobile/app.js');
  assert.match(mobileApp, /blockedPeers/, 'mobile/app.js 必须包含纯本地拉黑 blockedPeers');
  assert.match(mobileApp, /cfw-deep-link/, 'mobile/app.js 必须监听 cfw-deep-link');
  assert.match(mobileApp, /unread/i, 'mobile/app.js 必须汇总未读');
  assert.match(mobileApp, /reduce|汇总|合计/, 'mobile/app.js 必须实现跨工作区未读汇总');
});

const failed = gates.filter(g => !g.ok);
console.log(`\nsprint6-ux-and-privacy: ${gates.length - failed.length}/${gates.length} passed`);
process.exit(failed.length ? 1 : 0);
