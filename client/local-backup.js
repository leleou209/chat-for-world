// chat for world · G3-I01 端侧本地密码加密迁移包（cfw-local-backup-v1）
// 纯 Node crypto 实现，与 mobile/net.js WebCrypto PBKDF2(210000, SHA-256) + AES-256-GCM 逐字节互通。
// 本地密码永不发往服务器；迁移包用于换机/重装时在端侧离线还原 X25519 私钥、fp 与好友/服务器清单。
'use strict';

const crypto = require('crypto');

const FORMAT = 'cfw-local-backup-v1';
const KDF = 'PBKDF2-SHA256';
const ITERATIONS = 210000;
const CIPHER = 'AES-256-GCM';

function computeFpFromX25519Pub(pubB64url) {
  const rawPub = Buffer.from(String(pubB64url || ''), 'base64url');
  if (rawPub.length !== 32) throw new Error('无效的 X25519 公钥长度');
  return crypto.createHash('sha256').update(rawPub).digest('hex')
    .slice(0, 16).toUpperCase().match(/../g).join(':');
}

function sealLocalBackup({ privateJwk, publicJwk, fp, localNick, friends, servers }, password) {
  if (typeof password !== 'string' || password.length < 8) {
    throw new Error('本地密码至少需要 8 位');
  }
  if (!privateJwk || !publicJwk || publicJwk.crv !== 'X25519' || !publicJwk.x || !privateJwk.d) {
    throw new Error('缺少有效的 X25519 密钥对');
  }
  const derivedFp = computeFpFromX25519Pub(publicJwk.x);
  if (fp && fp !== derivedFp) throw new Error('身份指纹与公钥不匹配');

  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(password, salt, ITERATIONS, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const payload = {
    v: 1,
    privateJwk: { kty: 'OKP', crv: 'X25519', x: publicJwk.x, d: privateJwk.d },
    publicJwk: { kty: 'OKP', crv: 'X25519', x: publicJwk.x },
    fp: derivedFp,
    localNick: typeof localNick === 'string' ? localNick : '',
    friends: Array.isArray(friends) ? friends : [],
    servers: Array.isArray(servers) ? servers : []
  };
  const clear = Buffer.from(JSON.stringify(payload), 'utf8');
  const ct = Buffer.concat([cipher.update(clear), cipher.final(), cipher.getAuthTag()]);

  return {
    format: FORMAT,
    kdf: KDF,
    iterations: ITERATIONS,
    cipher: CIPHER,
    exportedAt: new Date().toISOString(),
    fp: derivedFp,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    ct: ct.toString('base64')
  };
}

function openLocalBackup(backup, password) {
  if (typeof password !== 'string' || password.length < 8) {
    throw new Error('本地密码至少需要 8 位');
  }
  const obj = typeof backup === 'string' ? JSON.parse(backup) : backup;
  if (!obj || obj.format !== FORMAT || !obj.salt || !obj.iv || !obj.ct) {
    throw new Error('不是有效的 chat for world 本地迁移包（cfw-local-backup-v1）');
  }
  const iterations = Number(obj.iterations) || ITERATIONS;
  if (!Number.isInteger(iterations) || iterations < 100000 || iterations > 2000000) {
    throw new Error('迁移包 KDF 参数异常');
  }
  const salt = Buffer.from(obj.salt, 'base64');
  const iv = Buffer.from(obj.iv, 'base64');
  const combined = Buffer.from(obj.ct, 'base64');
  if (salt.length < 8 || iv.length !== 12 || combined.length < 17) {
    throw new Error('迁移包密文格式损坏');
  }
  const tag = combined.subarray(combined.length - 16);
  const ciphertext = combined.subarray(0, combined.length - 16);
  const key = crypto.pbkdf2Sync(password, salt, iterations, 32, 'sha256');
  let parsed;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const clear = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    parsed = JSON.parse(clear.toString('utf8'));
  } catch (e) {
    throw new Error('本地密码不正确或迁移包已被篡改');
  }
  if (!parsed || !parsed.publicJwk || !parsed.privateJwk || parsed.publicJwk.crv !== 'X25519' || !parsed.publicJwk.x || !parsed.privateJwk.d) {
    throw new Error('迁移包内缺少有效的 X25519 密钥对');
  }
  const derivedFp = computeFpFromX25519Pub(parsed.publicJwk.x);
  if ((obj.fp && obj.fp !== derivedFp) || (parsed.fp && parsed.fp !== derivedFp)) {
    throw new Error('迁移包身份指纹校验失败，已拒绝导入');
  }
  return {
    privateJwk: { kty: 'OKP', crv: 'X25519', x: parsed.publicJwk.x, d: parsed.privateJwk.d },
    publicJwk: { kty: 'OKP', crv: 'X25519', x: parsed.publicJwk.x },
    fp: derivedFp,
    localNick: typeof parsed.localNick === 'string' ? parsed.localNick : '',
    friends: Array.isArray(parsed.friends) ? parsed.friends : [],
    servers: Array.isArray(parsed.servers) ? parsed.servers : []
  };
}

module.exports = { FORMAT, ITERATIONS, computeFpFromX25519Pub, sealLocalBackup, openLocalBackup };
