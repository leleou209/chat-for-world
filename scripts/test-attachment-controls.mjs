import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const root = decodeURIComponent(new URL('..', import.meta.url).pathname).replace(/^\//, '').replace(/\//g, '\\');
const files = ['client/renderer/js/net.js', 'mobile/net.js'];
const errors = [];

function loadNet(file) {
  const listeners = {};
  const window = { addEventListener(name, fn) { listeners[name] = fn; } };
  const context = {
    window,
    document: { visibilityState: 'visible', addEventListener() {} },
    navigator: { onLine: true },
    crypto: webcrypto,
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ delivered: true }) }),
    WebSocket: { CLOSED: 3, CLOSING: 2 },
    AbortController,
    setTimeout,
    clearTimeout,
    Promise,
    Uint8Array,
    ArrayBuffer,
    TextEncoder,
    TextDecoder,
    atob: value => Buffer.from(String(value), 'base64').toString('binary'),
    btoa: value => Buffer.from(String(value), 'binary').toString('base64'),
    console
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, file), 'utf8'), context, { filename: file });
  return context.window.NET || context.window.MobileNet;
}

function testImplementation(file) {
  const net = loadNet(file);
  const events = [];
  net.hooks = { onAttachmentProgress: (_fp, tx) => events.push(tx.state) };
  const fileId = 'f:control-test-1234';
  net.attachmentTx[fileId] = { fileId, fp: 'AA:BB', totalChunks: 3, sent: 0, state: 'sending', paused: false, cancelled: false };
  if (net.pauseAttachment(fileId) !== true || net.attachmentTx[fileId].state !== 'paused') throw new Error(`${file}: pause failed`);
  if (net.resumeAttachment(fileId) !== true || net.attachmentTx[fileId].state !== 'sending') throw new Error(`${file}: resume failed`);
  if (net.cancelAttachment(fileId) !== true || net.attachmentTx[fileId].state !== 'cancelled' || !net.attachmentTx[fileId].cancelled) throw new Error(`${file}: cancel failed`);
  if (net.pauseAttachment(fileId) !== false || net.resumeAttachment(fileId) !== false || net.cancelAttachment(fileId) !== false) throw new Error(`${file}: terminal state accepted a new control`);
  if (events.join(',') !== 'paused,sending,cancelled') throw new Error(`${file}: progress events mismatch (${events.join(',')})`);
  return { file, states: events, terminal: net.attachmentTx[fileId].state };
}

const results = [];
for (const file of files) {
  try { results.push(testImplementation(file)); } catch (error) { errors.push(error.message); }
}
for (const file of ['client/renderer/js/app.js', 'mobile/app.js']) {
  const source = fs.readFileSync(path.join(root, file), 'utf8');
  const markers = file.startsWith('mobile/') ? ['paused:false', '!task.paused', 'cancel-attachment', 'onMobileAttachmentProgress'] : ['paused:false', '!task.paused', 'data-attachment-action="cancel"', 'netOnAttachmentProgress'];
  for (const marker of markers) {
    if (!source.includes(marker)) errors.push(`${file}: missing ${marker}`);
  }
}
if (errors.length) {
  console.error(JSON.stringify({ ok: false, errors }, null, 2));
  process.exit(1);
}
console.log(JSON.stringify({
  ok: true,
  implementations: results,
  checks: ['暂停/继续状态转换', '取消为终态且不可重复操作', '两端进度回调顺序一致']
}, null, 2));
