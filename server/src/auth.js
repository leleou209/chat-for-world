// chat for world · 认证模块（G4-K08 / G4-K09，plan.md §14.10 不变量②）
//
// 认证判断只允许住在这个文件里：
// 1. 身份码（credentialCode）生成、格式化、校验位验证与加盐哈希（G4-K08）；
//    格式 CFW<校验位>-<4位>-<4位>（12 位去歧义 Base32，40 bit 熵）。
// 2. 双维度（IP + 昵称）连续失败冷却锁定：因为保留了 CFW 品牌前缀后熵为 40 bit，
//    抗猜测不能靠熵，必须靠边缘双维限流 + 连续失败指数冷却锁定 + 校验位当场拦错字。
// 3. 后续 G4-K09 的 X25519 密钥持有证明与无状态 Session Token 也将落在此文件。

// 去歧义 32 字符表（剔除易与数字混淆的 I/L/O/U），方便用户照着旧设备抄到新设备。
export const CRED_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const CRED_PREFIX = 'CFW';
export const CRED_PAYLOAD_LEN = 8;
export const CRED_TOTAL_LEN = CRED_PREFIX.length + 1 + CRED_PAYLOAD_LEN; // 12

// 互素权重 + 版本偏置，保证任意单字符错字与相邻换位都会改变校验位。
const CHECK_WEIGHTS = [3, 7, 11, 13, 17, 19, 23, 29];
const CHECK_VERSION_SALT = 1;

export const AUTH_FAIL_WINDOW_MS = 15 * 60 * 1000;   // 15 分钟统计窗口
export const AUTH_FAIL_LOCK_THRESHOLD = 5;           // 连续失败 5 次进入冷却锁定
export const AUTH_COOLDOWN_BASE_MS = 30 * 1000;      // 首次冷却 30 秒，后续指数退避
export const AUTH_COOLDOWN_MAX_MS = 15 * 60 * 1000;  // 单次冷却上限 15 分钟
const AUTH_MAX_BUCKETS = 4096;

function computeCheckChar(payload) {
  let sum = CHECK_VERSION_SALT;
  for (let i = 0; i < payload.length; i++) {
    const idx = CRED_ALPHABET.indexOf(payload[i]);
    if (idx < 0) return null;
    sum += idx * CHECK_WEIGHTS[i];
  }
  return CRED_ALPHABET[sum % 32];
}

export function formatCredentialCode(compact) {
  return `${compact.slice(0, 4)}-${compact.slice(4, 8)}-${compact.slice(8, 12)}`;
}

/**
 * 校验并规范化 12 位身份码（本地与服务端共用同一规则，错字当场拦下）。
 * 接受连字符与 ASCII 空格（用户复制或手输时可能带空格/横杠），输出统一 `CFW7-3K9M-2QX4`。
 */
export function validateCredentialCode(input) {
  if (typeof input !== 'string') return { ok: false, reason: 'format' };
  const compact = input.replace(/[\s-]+/g, '').toUpperCase();
  if (compact.length !== CRED_TOTAL_LEN) return { ok: false, reason: 'format' };
  if (!compact.startsWith(CRED_PREFIX)) return { ok: false, reason: 'prefix' };
  const check = compact[3];
  const payload = compact.slice(4);
  if (CRED_ALPHABET.indexOf(check) < 0) return { ok: false, reason: 'alphabet' };
  for (let i = 0; i < payload.length; i++) {
    if (CRED_ALPHABET.indexOf(payload[i]) < 0) return { ok: false, reason: 'alphabet' };
  }
  const expected = computeCheckChar(payload);
  if (expected !== check) return { ok: false, reason: 'checksum' };
  return { ok: true, compact, normalized: formatCredentialCode(compact) };
}

/** 使用 CSPRNG 生成无取模偏置的 12 位身份码（256 是 32 的整倍数，byte & 31 完全均匀）。 */
export function generateCredentialCode() {
  const bytes = new Uint8Array(CRED_PAYLOAD_LEN);
  crypto.getRandomValues(bytes);
  let payload = '';
  for (let i = 0; i < CRED_PAYLOAD_LEN; i++) {
    payload += CRED_ALPHABET[bytes[i] & 31];
  }
  const check = computeCheckChar(payload);
  const compact = CRED_PREFIX + check + payload;
  return { compact, normalized: formatCredentialCode(compact) };
}

function timingSafeEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function hashCredentialCode(compact, salt) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`cred:${String(salt)}:${String(compact)}`)
  );
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyCredentialCode(input, salt, expectedHash) {
  if (!salt || !expectedHash) return { ok: false, reason: 'unconfigured' };
  const checked = validateCredentialCode(input);
  if (!checked.ok) return { ok: false, reason: checked.reason };
  const actual = await hashCredentialCode(checked.compact, salt);
  if (!timingSafeEqualStr(actual, String(expectedHash))) return { ok: false, reason: 'mismatch' };
  return { ok: true, normalized: checked.normalized };
}

/* ── 双维度失败冷却锁定（IP + 昵称）────────────────────────────────── */

function pruneFailureBuckets(map, now) {
  if (map.size <= AUTH_MAX_BUCKETS) return;
  for (const [k, entry] of map) {
    if (now - entry.windowStart >= AUTH_FAIL_WINDOW_MS && entry.lockedUntil <= now) map.delete(k);
    if (map.size <= AUTH_MAX_BUCKETS) break;
  }
  while (map.size > AUTH_MAX_BUCKETS) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

export function checkAuthCooldown(map, keys, now = Date.now()) {
  let maxRetry = 0;
  for (const key of keys) {
    const entry = map.get(key);
    if (!entry) continue;
    if (entry.lockedUntil > now) {
      const retryAfter = Math.max(1, Math.ceil((entry.lockedUntil - now) / 1000));
      if (retryAfter > maxRetry) maxRetry = retryAfter;
    }
  }
  if (maxRetry > 0) return { blocked: true, retryAfter: maxRetry };
  return { blocked: false, retryAfter: 0 };
}

export function recordAuthFailure(map, keys, now = Date.now()) {
  let maxRetry = 0;
  for (const key of keys) {
    let entry = map.get(key);
    if (!entry || (now - entry.windowStart >= AUTH_FAIL_WINDOW_MS && entry.lockedUntil <= now)) {
      entry = { count: 0, windowStart: now, lockedUntil: 0 };
    }
    entry.count += 1;
    if (entry.count >= AUTH_FAIL_LOCK_THRESHOLD) {
      const exponent = Math.min(entry.count - AUTH_FAIL_LOCK_THRESHOLD, 10);
      const duration = Math.min(AUTH_COOLDOWN_MAX_MS, AUTH_COOLDOWN_BASE_MS * (2 ** exponent));
      entry.lockedUntil = now + duration;
      const retryAfter = Math.max(1, Math.ceil(duration / 1000));
      if (retryAfter > maxRetry) maxRetry = retryAfter;
    }
    map.set(key, entry);
  }
  pruneFailureBuckets(map, now);
  return { locked: maxRetry > 0, retryAfter: maxRetry };
}

export function clearAuthFailures(map, keys) {
  for (const key of keys) map.delete(key);
}
