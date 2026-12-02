// test-mobile-x25519.mjs — 验证 mobile/net.js 的纯 JS X25519 兜底实现
// 从 net.js 提取 X25519-JS-BEGIN/END 标记之间的实现，在 Node 内验证：
//   1) RFC 7748 官方测试向量（单次标量乘 ×2、Diffie-Hellman 公钥与共享秘密）
//   2) 与 Node WebCrypto X25519 双向互通（JS 私钥→WebCrypto 派生；WebCrypto 密钥→JS 派生），逐字节一致
// 该兜底用于老 WebView（如华为 Chromium 88）不支持 WebCrypto X25519 的场景。
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const source = readFileSync(path.join(root, 'mobile', 'net.js'), 'utf8');
const match = source.match(/\/\* X25519-JS-BEGIN[\s\S]*?X25519-JS-END \*\//);
if (!match) { console.error('✕ 未在 mobile/net.js 找到 X25519-JS 代码块'); process.exit(1); }
const { xjsScalarMult } = new Function(match[0] + '; return { xjsScalarMult };')();

const subtle = webcrypto.subtle;
const results = [];
const report = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? '✓' : '✕'} ${name}${detail ? ' — ' + detail : ''}`); };
const hexToBytes = hex => Uint8Array.from(hex.match(/../g).map(h => parseInt(h, 16)));
const bytesToHex = bytes => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
const b64u = bytes => Buffer.from(bytes).toString('base64url');
const BASE9 = (() => { const b = new Uint8Array(32); b[0] = 9; return b; })();

// ── 1. RFC 7748 测试向量 ──
const v1 = xjsScalarMult(
  hexToBytes('a546e36bf0527c9d3b16154b82465edd62144c0ac1fc5a18506a2244ba449ac4'),
  hexToBytes('e6db6867583030db3594c1a424b15f7c726624ec26b3353b10a903a6d0ab1c4c'));
report('RFC 7748 向量 1（单次标量乘）', bytesToHex(v1) === 'c3da55379de9c6908e94ea4df28d084f32eccf03491c71f754b4075577a28552', bytesToHex(v1).slice(0, 16) + '…');

const v2 = xjsScalarMult(
  hexToBytes('4b66e9d4d1b4673c5ad22691957d6af5c11b6421e0ea01d42ca4169e7918ba0d'),
  hexToBytes('e5210f12786811d3f4b7959d0538ae2c31dbe7106fc03c3efc4cd549c715a493'));
report('RFC 7748 向量 2（单次标量乘）', bytesToHex(v2) === '95cbde9476e8907d7aade45cb4b873f88b595a68799fa152e6f8f7647aac7957', bytesToHex(v2).slice(0, 16) + '…');

const alicePriv = hexToBytes('77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a');
const bobPriv = hexToBytes('5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb');
const alicePub = xjsScalarMult(alicePriv, BASE9);
const bobPub = xjsScalarMult(bobPriv, BASE9);
report('RFC 7748 DH：Alice 公钥', bytesToHex(alicePub) === '8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a');
report('RFC 7748 DH：Bob 公钥', bytesToHex(bobPub) === 'de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f');
const dhA = xjsScalarMult(alicePriv, bobPub);
const dhB = xjsScalarMult(bobPriv, alicePub);
report('RFC 7748 DH：共享秘密双向一致', bytesToHex(dhA) === '4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742' && bytesToHex(dhA) === bytesToHex(dhB));

// ── 2. 与 Node WebCrypto X25519 双向互通 ──
// 2a. JS 生成的密钥对交给 WebCrypto 派生，结果必须与 JS 派生一致（模拟：手机 JS 生成 ↔ 桌面 WebCrypto 接收）
const jsPriv = webcrypto.getRandomValues(new Uint8Array(32));
jsPriv[0] &= 248; jsPriv[31] &= 127; jsPriv[31] |= 64;
const jsPub = xjsScalarMult(jsPriv, BASE9);
const importedPriv = await subtle.importKey('jwk', { kty: 'OKP', crv: 'X25519', x: b64u(jsPub), d: b64u(jsPriv) }, { name: 'X25519' }, false, ['deriveBits']);
const importedPub = await subtle.importKey('jwk', { kty: 'OKP', crv: 'X25519', x: b64u(jsPub) }, { name: 'X25519' }, false, []);
const subtleOnJsKeys = new Uint8Array(await subtle.deriveBits({ name: 'X25519', public: importedPub }, importedPriv, 256));
const jsOnJsKeys = xjsScalarMult(jsPriv, jsPub);
report('JS 生成密钥对 → WebCrypto 派生一致', bytesToHex(subtleOnJsKeys) === bytesToHex(jsOnJsKeys), bytesToHex(subtleOnJsKeys).slice(0, 16) + '…');

// 2b. WebCrypto 生成的密钥对交给 JS 派生，结果必须与 WebCrypto 派生一致（模拟：桌面 WebCrypto ↔ 手机 JS 接收）
const kp = await subtle.generateKey({ name: 'X25519' }, true, ['deriveBits']);
const aJwk = await subtle.exportKey('jwk', kp.privateKey);
const bJwk = await subtle.exportKey('jwk', kp.publicKey);
const subtleShared = new Uint8Array(await subtle.deriveBits(
  { name: 'X25519', public: await subtle.importKey('jwk', bJwk, { name: 'X25519' }, false, []) },
  await subtle.importKey('jwk', aJwk, { name: 'X25519' }, false, ['deriveBits']), 256));
const jsShared = xjsScalarMult(Buffer.from(aJwk.d, 'base64url'), Buffer.from(bJwk.x, 'base64url'));
report('WebCrypto 生成密钥对 → JS 派生一致', bytesToHex(subtleShared) === bytesToHex(jsShared), bytesToHex(subtleShared).slice(0, 16) + '…');

const pass = results.filter(Boolean).length;
console.log(`\n== 纯 JS X25519 兜底验证：${pass}/${results.length} 通过 ==`);
process.exit(pass === results.length ? 0 : 1);
