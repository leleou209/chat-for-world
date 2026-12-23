// chat for world · 身份模块（B4）：本地密钥对 + 标记 key 指纹 + safeStorage 加密持久化
// 路由号（code）在 B6 由 RegistryDO 发放后写入；验证码（vc）在自举时写入。
const { app } = require('electron');
const safeStorageCompat = require('./safe-storage');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mlkem768 = require('./renderer/js/ml-kem-768.js');

let cache = null;

function storePath() {
  return path.join(app.getPath('userData'), 'store.json');
}

async function storageOk() {
  return await safeStorageCompat.isAvailable();
}

// 从 JWK 提取原始密钥材料（base64url 字符串）
function rawPair(kp) {
  const pub = kp.publicKey.export({ format: 'jwk' });
  const priv = kp.privateKey.export({ format: 'jwk' });
  return { pub: pub.x, priv: priv.d };
}

function generateMlKem768Pair() {
  const kp = mlkem768.keygen();
  return {
    ek: mlkem768.bytesToB64url(kp.ek),
    dk: mlkem768.bytesToB64url(kp.dk)
  };
}

function generate() {
  const x = crypto.generateKeyPairSync('x25519');   // 会话密钥协商（B9）
  const e = crypto.generateKeyPairSync('ed25519');  // 身份签名（B7 好友请求防伪）
  const pq = generateMlKem768Pair();                // FIPS 203 ML-KEM-768 混合后量子密钥对
  const rawPub = Buffer.from(x.publicKey.export({ format: 'jwk' }).x, 'base64url');
  const fp = crypto.createHash('sha256').update(rawPub).digest('hex')
    .slice(0, 16).toUpperCase().match(/../g).join(':');
  return {
    v: 1,
    createdAt: new Date().toISOString(),
    fp,                                              // 标记 key = X25519 公钥指纹
    deviceId: 'win:' + crypto.randomBytes(12).toString('hex'),
    platform: 'windows',
    deviceLabel: '我的电脑',
    x25519: rawPair(x),
    ed25519: rawPair(e),
    mlkem768: pq,
    code: null,
    nick: null,
    vc: null
  };
}

async function encrypt(obj) {
  const clear = JSON.stringify(obj);
  if (await storageOk()) {
    const encrypted = await safeStorageCompat.encryptString(clear);
    return { enc: true, data: Buffer.from(encrypted).toString('base64') };
  }
  return { enc: false, data: Buffer.from(clear, 'utf8').toString('base64') }; // 无 DPAPI 时仅 base64 回退（开发环境）
}

async function decrypt(raw) {
  const buf = Buffer.from(raw.data, 'base64');
  if (raw.enc && await storageOk()) return await safeStorageCompat.decryptString(buf);
  return buf.toString('utf8');
}

function atomicWriteJson(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = filePath + '.tmp';
  const bak = filePath + '.bak';
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    fs.writeFileSync(fd, content, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  if (fs.existsSync(filePath)) {
    try { fs.copyFileSync(filePath, bak); } catch (e) {}
  }
  fs.renameSync(tmp, filePath);
}

async function persist() {
  atomicWriteJson(storePath(), JSON.stringify(await encrypt(cache), null, 2));
}

async function loadStoreFile(p) {
  const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
  const parsed = JSON.parse(await decrypt(raw));
  if (!parsed || !parsed.fp || !parsed.x25519 || !parsed.x25519.priv) {
    throw new Error('incomplete identity store');
  }
  return parsed;
}

async function init() {
  const mainPath = storePath();
  const bakPath = mainPath + '.bak';
  if (fs.existsSync(mainPath)) {
    try {
      cache = await loadStoreFile(mainPath);
    } catch (primaryErr) {
      // 主身份文件损坏或 DPAPI 暂不可用：先隔离副本并尝试 .bak，绝不静默生成新密钥覆盖老身份
      try { fs.copyFileSync(mainPath, `${mainPath}.corrupt.${Date.now()}`); } catch (e) {}
      if (fs.existsSync(bakPath)) {
        try {
          cache = await loadStoreFile(bakPath);
          await persist();
        } catch (bakErr) {
          throw new Error('身份密钥文件解密失败（已保留 .corrupt 备份，请检查系统凭据保护或导入本地迁移包）：' + (primaryErr && primaryErr.message || primaryErr));
        }
      } else {
        throw new Error('身份密钥文件解密失败（已保留 .corrupt 备份，请检查系统凭据保护或导入本地迁移包）：' + (primaryErr && primaryErr.message || primaryErr));
      }
    }
  } else if (fs.existsSync(bakPath)) {
    cache = await loadStoreFile(bakPath);
    await persist();
  } else {
    cache = generate();
    await persist();
  }
  let migrated = false;
  if (!cache.deviceId) {
    cache.deviceId = 'win:' + crypto.randomBytes(12).toString('hex');
    cache.platform = 'windows';
    cache.deviceLabel = '我的电脑';
    migrated = true;
  }
  if (!cache.mlkem768 || !cache.mlkem768.ek || !cache.mlkem768.dk) {
    cache.mlkem768 = generateMlKem768Pair();
    migrated = true;
  }
  if (migrated) await persist();
  return cache;
}

function get() {
  if (!cache) throw new Error('identity store not initialized');
  return cache;
}
async function reset() { cache = generate(); await persist(); return cache; }

async function publicInfo() {
  const id = get();
  return {
    fp: id.fp,
    deviceId: id.deviceId,
    platform: id.platform || 'windows',
    deviceLabel: id.deviceLabel || '我的电脑',
    code: id.code,
    credentialCode: id.credentialCode || null,
    nick: id.nick,
    createdAt: id.createdAt,
    pub: {
      x25519: id.x25519.pub,
      ed25519: id.ed25519.pub,
      mlkem768: id.mlkem768 && id.mlkem768.ek ? id.mlkem768.ek : null
    }, // 供服务器登记（B6 + Hybrid PQC）
    encrypted: await storageOk(),
    storePath: storePath()
  };
}

// 渲染层回写字段（B6：路由号/昵称/验证码 由向导与自举流程写入）
async function setFields(patch) {
  const id = get();
  ['code', 'nick', 'vc', 'deviceLabel', 'credentialCode'].forEach(k => { if (patch && k in patch) id[k] = patch[k]; });
  await persist();
  return await publicInfo();
}

// G3-I01：从端侧本地密码迁移包还原 X25519 密钥对与指纹（私钥不出主进程）
async function restoreFromX25519({ x, d, nick, mlkem768: restoredPq }) {
  const rawPub = Buffer.from(String(x || ''), 'base64url');
  if (rawPub.length !== 32 || !d) throw new Error('无效的 X25519 密钥材料');
  const fp = crypto.createHash('sha256').update(rawPub).digest('hex')
    .slice(0, 16).toUpperCase().match(/../g).join(':');
  const cur = get();
  const e = cur.ed25519 && cur.ed25519.pub && cur.ed25519.priv ? cur.ed25519 : rawPair(crypto.generateKeyPairSync('ed25519'));
  const pq = (restoredPq && restoredPq.ek && restoredPq.dk && mlkem768.isValidEkB64(restoredPq.ek))
    ? { ek: restoredPq.ek, dk: restoredPq.dk }
    : generateMlKem768Pair();
  cache = {
    v: 1,
    createdAt: cur.createdAt || new Date().toISOString(),
    fp,
    deviceId: cur.deviceId || ('win:' + crypto.randomBytes(12).toString('hex')),
    platform: 'windows',
    deviceLabel: cur.deviceLabel || '我的电脑',
    x25519: { pub: x, priv: d },
    ed25519: e,
    mlkem768: pq,
    code: null,
    credentialCode: null,
    nick: nick || cur.nick || null,
    vc: null
  };
  await persist();
  return await publicInfo();
}

module.exports = { init, get, reset, publicInfo, setFields, restoreFromX25519, storePath };
