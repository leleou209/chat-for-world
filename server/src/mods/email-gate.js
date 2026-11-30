// chat for world · Built-in Level 2 Mod: email-gate（🟡 注册邮箱表与验证门控）
// 零 Node 内置依赖，兼容 Cloudflare Workers 与 Linux Node 双底座。
// 默认 hashOnly: true，使用每服持久化随机 pepper 做 SHA-256 单向加盐哈希，零明文存储。

import { timingSafeEqualStr } from '../auth.js';

const VALID_MODES = new Set(['allowlist', 'otp', 'allowlist+otp']);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const OTP_RE = /^\d{6}$/;
const MAX_OTP_ATTEMPTS = 5;

function randomHex(byteLen) {
  const buf = new Uint8Array(byteLen);
  crypto.getRandomValues(buf);
  return Array.from(buf, b => b.toString(16).padStart(2, '0')).join('');
}

function randomOtp6() {
  // 拒绝采样消除模偏差（2^32 - (2^32 % 1_000_000) = 4294000000）
  const ceiling = 4294000000;
  const buf = new Uint32Array(1);
  for (let i = 0; i < 32; i++) {
    crypto.getRandomValues(buf);
    if (buf[0] < ceiling) {
      return String(buf[0] % 1000000).padStart(6, '0');
    }
  }
  crypto.getRandomValues(buf);
  return String(buf[0] % 1000000).padStart(6, '0');
}

async function sha256Hex(input) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(input)));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

export function normalizeEmail(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s || s.length > 128 || !EMAIL_RE.test(s)) return null;
  return s;
}

export function maskEmail(normalized) {
  const at = normalized.indexOf('@');
  if (at <= 0) return '***';
  const local = normalized.slice(0, at);
  const domain = normalized.slice(at + 1);
  const prefix = local.length >= 2 ? local[0] + '***' : '*';
  return `${prefix}@${domain}`;
}

function emailDomain(normalized) {
  const at = normalized.indexOf('@');
  return at >= 0 ? normalized.slice(at + 1) : '';
}

function resolveConfig(rawCfg) {
  const cfg = rawCfg && typeof rawCfg === 'object' ? rawCfg : {};
  const rawMode = String(cfg.mode || 'allowlist').trim().toLowerCase();
  const mode = VALID_MODES.has(rawMode) ? rawMode : 'allowlist';
  const hashOnly = cfg.hashOnly !== false;
  const rawDomains = Array.isArray(cfg.allowedDomains)
    ? cfg.allowedDomains
    : (typeof cfg.allowedDomains === 'string' ? cfg.allowedDomains.split(/[\r\n,;]+/) : []);
  const allowedDomains = [...new Set(
    rawDomains
      .map(d => String(d || '').trim().toLowerCase().replace(/^@/, ''))
      .filter(Boolean)
  )];
  const maxAccountsPerEmail = Math.max(1, Math.min(100, Math.floor(Number(cfg.maxAccountsPerEmail) || 1)));
  const otpTtlSec = Math.max(60, Math.min(3600, Math.floor(Number(cfg.otpTtlSec) || 600)));
  const ticketTtlSec = Math.max(60, Math.min(7200, Math.floor(Number(cfg.ticketTtlSec) || 900)));
  const webhookUrl = String(cfg.webhookUrl || '').trim();
  return {
    mode,
    hashOnly,
    allowedDomains,
    maxAccountsPerEmail,
    otpTtlSec,
    ticketTtlSec,
    webhookUrl
  };
}

async function loadState(kv) {
  const stored = (await kv.get('email-gate')) || {};
  const now = Date.now();
  let mutated = false;
  let pepper = typeof stored.pepper === 'string' && stored.pepper.length >= 32 ? stored.pepper : '';
  if (!pepper) {
    pepper = randomHex(32);
    mutated = true;
  }
  const allowlist = (stored.allowlist && typeof stored.allowlist === 'object' && !Array.isArray(stored.allowlist))
    ? { ...stored.allowlist }
    : {};
  const bindings = (stored.bindings && typeof stored.bindings === 'object' && !Array.isArray(stored.bindings))
    ? { ...stored.bindings }
    : {};
  const otps = {};
  if (stored.otps && typeof stored.otps === 'object') {
    for (const [k, v] of Object.entries(stored.otps)) {
      if (v && Number(v.expiresAt || 0) > now) otps[k] = v;
      else mutated = true;
    }
  }
  const tickets = {};
  if (stored.tickets && typeof stored.tickets === 'object') {
    for (const [k, v] of Object.entries(stored.tickets)) {
      if (v && Number(v.expiresAt || 0) > now) tickets[k] = v;
      else mutated = true;
    }
  }
  const state = { pepper, allowlist, bindings, otps, tickets, updatedAt: Number(stored.updatedAt || now) };
  if (mutated) {
    state.updatedAt = now;
    await kv.put('email-gate', state);
  }
  return state;
}

async function saveState(kv, state) {
  state.updatedAt = Date.now();
  await kv.put('email-gate', state);
}

async function hashEmail(pepper, normalizedEmail) {
  return await sha256Hex(`${pepper}:email:${normalizedEmail}`);
}

async function hashOtp(pepper, emailHash, otp) {
  return await sha256Hex(`${pepper}:otp:${emailHash}:${otp}`);
}

function isEmailAllowed(state, cfg, normalizedEmail, emailHash) {
  if (Object.prototype.hasOwnProperty.call(state.allowlist, emailHash)) return true;
  if (cfg.allowedDomains.length > 0) {
    const dom = emailDomain(normalizedEmail);
    for (const rule of cfg.allowedDomains) {
      if (rule.startsWith('*.')) {
        const suffix = rule.slice(1); // '.example.edu'
        if (dom.endsWith(suffix) && dom.length > suffix.length) return true;
      } else if (dom === rule) {
        return true;
      }
    }
  }
  return false;
}

function getBoundCodes(state, emailHash) {
  const rec = state.bindings && state.bindings[emailHash];
  return Array.isArray(rec && rec.codes) ? rec.codes : [];
}

/**
 * 供 plugin-host.js 在 /registry/identity 新账号铸造前校验邮箱门控票据或白名单直通邮箱。
 */
export async function verifyEmailGateTicket(ctx, { emailTicket = '', email = '' } = {}) {
  const { kv, config: rawCfg } = ctx;
  const cfg = resolveConfig(rawCfg);
  const state = await loadState(kv);
  const now = Date.now();
  const cleanTicket = String(emailTicket || '').trim();

  if (cleanTicket) {
    const ticketRec = state.tickets[cleanTicket];
    if (!ticketRec || Number(ticketRec.expiresAt || 0) <= now) {
      return {
        ok: false,
        status: 403,
        body: {
          ok: false,
          error: 'email_ticket_invalid_or_expired',
          mode: cfg.mode
        }
      };
    }
    const usedCount = getBoundCodes(state, ticketRec.emailHash).length;
    if (usedCount >= cfg.maxAccountsPerEmail) {
      return {
        ok: false,
        status: 409,
        body: {
          ok: false,
          error: 'email_account_limit_reached',
          maxAccountsPerEmail: cfg.maxAccountsPerEmail
        }
      };
    }
    return {
      ok: true,
      emailHash: ticketRec.emailHash,
      ticketId: cleanTicket,
      preview: ticketRec.preview || ''
    };
  }

  // 在纯白名单模式下，允许简易客户端直接在 /registry/identity 提交 { email }
  if (cfg.mode === 'allowlist' && email) {
    const normalized = normalizeEmail(email);
    if (!normalized) {
      return {
        ok: false,
        status: 400,
        body: { ok: false, error: 'invalid_email', mode: cfg.mode }
      };
    }
    const emailHash = await hashEmail(state.pepper, normalized);
    if (!isEmailAllowed(state, cfg, normalized, emailHash)) {
      return {
        ok: false,
        status: 403,
        body: { ok: false, error: 'email_not_in_allowlist', mode: cfg.mode }
      };
    }
    const usedCount = getBoundCodes(state, emailHash).length;
    if (usedCount >= cfg.maxAccountsPerEmail) {
      return {
        ok: false,
        status: 409,
        body: {
          ok: false,
          error: 'email_account_limit_reached',
          maxAccountsPerEmail: cfg.maxAccountsPerEmail
        }
      };
    }
    return {
      ok: true,
      emailHash,
      ticketId: null,
      preview: maskEmail(normalized)
    };
  }

  return {
    ok: false,
    status: 403,
    body: {
      ok: false,
      error: 'email_verification_required',
      mode: cfg.mode,
      requiresOtp: cfg.mode.includes('otp'),
      requiresAllowlist: cfg.mode.includes('allowlist')
    }
  };
}

/**
 * 供 plugin-host.js 在 RegistryDO 确认新账号铸造成功后原子消耗单次票据并绑定路由号。
 */
export async function commitEmailGateBinding(ctx, { emailHash, ticketId = null, preview = '', code } = {}) {
  if (!emailHash || !code) return { ok: false };
  const { kv } = ctx;
  const state = await loadState(kv);
  if (ticketId && state.tickets[ticketId]) {
    delete state.tickets[ticketId];
  }
  const prev = state.bindings[emailHash] || { codes: [], preview: preview || '', updatedAt: Date.now() };
  const codes = Array.isArray(prev.codes) ? [...prev.codes] : [];
  const cleanCode = String(code).trim();
  if (cleanCode && !codes.includes(cleanCode)) codes.push(cleanCode);
  state.bindings[emailHash] = {
    codes,
    preview: preview || prev.preview || '',
    updatedAt: Date.now()
  };
  await saveState(kv, state);
  return { ok: true, emailHash, boundCount: codes.length };
}

export default {
  contractVersion: 1,
  id: 'email-gate',
  name: '注册邮箱表与验证门控',
  version: '1.0.0',
  tier: 2,
  source: 'builtin',
  category: 'governance',
  visibility: 'public',
  trustLevel: 'yellow',
  yellowReason: '启用后云端注册将校验邮箱白名单或邮箱一次性验证码（支持加盐哈希零明文存储）',
  defaultEnabled: false,
  description: '支持邮箱白名单表、允许域名列表与一次性邮箱验证码门控，默认加盐哈希零明文存储',
  routes: [
    '/plugins/email-gate/policy',
    '/plugins/email-gate/check-allowlist',
    '/plugins/email-gate/request-otp',
    '/plugins/email-gate/verify-otp'
  ],

  async handle(request, ctx) {
    const { subPath, method, config: rawCfg, kv, envMode, sendEmail, json } = ctx;
    const cfg = resolveConfig(rawCfg);

    if (subPath === '/policy' && method === 'GET') {
      return json({
        ok: true,
        enabled: true,
        mode: cfg.mode,
        hashOnly: cfg.hashOnly,
        allowedDomains: cfg.allowedDomains,
        maxAccountsPerEmail: cfg.maxAccountsPerEmail,
        requiresOtp: cfg.mode.includes('otp'),
        requiresAllowlist: cfg.mode.includes('allowlist')
      }, 200);
    }

    if (subPath === '/check-allowlist' && method === 'POST') {
      if (cfg.mode !== 'allowlist') {
        return json({ ok: false, error: 'otp_required_for_current_mode', mode: cfg.mode }, 400);
      }
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const normalized = normalizeEmail(body && body.email);
      if (!normalized) return json({ ok: false, error: 'invalid_email' }, 400);
      const state = await loadState(kv);
      const emailHash = await hashEmail(state.pepper, normalized);
      if (!isEmailAllowed(state, cfg, normalized, emailHash)) {
        return json({ ok: false, allowed: false, error: 'email_not_in_allowlist' }, 403);
      }
      if (getBoundCodes(state, emailHash).length >= cfg.maxAccountsPerEmail) {
        return json({
          ok: false,
          allowed: false,
          error: 'email_account_limit_reached',
          maxAccountsPerEmail: cfg.maxAccountsPerEmail
        }, 409);
      }
      const now = Date.now();
      const regTicket = randomHex(16);
      const expiresAt = now + cfg.ticketTtlSec * 1000;
      const preview = maskEmail(normalized);
      state.tickets[regTicket] = {
        ticketId: regTicket,
        emailHash,
        preview,
        createdAt: now,
        expiresAt
      };
      await saveState(kv, state);
      return json({ ok: true, allowed: true, maskedEmail: preview, regTicket, expiresAt }, 200);
    }

    if (subPath === '/request-otp' && method === 'POST') {
      if (!cfg.mode.includes('otp')) {
        return json({ ok: false, error: 'otp_not_enabled_in_current_mode', mode: cfg.mode }, 400);
      }
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const normalized = normalizeEmail(body && body.email);
      if (!normalized) return json({ ok: false, error: 'invalid_email' }, 400);
      const state = await loadState(kv);
      const emailHash = await hashEmail(state.pepper, normalized);
      if (cfg.mode === 'allowlist+otp' && !isEmailAllowed(state, cfg, normalized, emailHash)) {
        return json({ ok: false, error: 'email_not_in_allowlist' }, 403);
      }
      if (getBoundCodes(state, emailHash).length >= cfg.maxAccountsPerEmail) {
        return json({
          ok: false,
          error: 'email_account_limit_reached',
          maxAccountsPerEmail: cfg.maxAccountsPerEmail
        }, 409);
      }
      const now = Date.now();
      const isTest = String(envMode || 'dev').trim().toLowerCase() === 'test';
      const cooldownMs = isTest ? 0 : 30000;
      const prevOtp = state.otps[emailHash];
      if (prevOtp && cooldownMs > 0 && now - Number(prevOtp.sentAt || 0) < cooldownMs) {
        const retryAfterSec = Math.max(1, Math.ceil((cooldownMs - (now - Number(prevOtp.sentAt || 0))) / 1000));
        return json({ ok: false, error: 'otp_cooldown_active', retryAfterSec }, 429);
      }
      if (typeof sendEmail !== 'function') {
        return json({ ok: false, error: 'email_delivery_unavailable' }, 503);
      }

      const otp = randomOtp6();
      const expiresAt = now + cfg.otpTtlSec * 1000;
      const ttlMin = Math.max(1, Math.round(cfg.otpTtlSec / 60));
      try {
        await sendEmail({
          to: normalized,
          subject: 'chat for world 注册验证码',
          text: `您的注册一次性验证码为：${otp}，${ttlMin} 分钟内有效。如非本人操作请忽略。`,
          otp
        });
      } catch (err) {
        const detail = String((err && err.message) || err || 'send failed').slice(0, 200);
        const status = detail.includes('not configured') ? 503 : 502;
        return json({ ok: false, error: 'email_delivery_failed', detail }, status);
      }

      const otpHash = await hashOtp(state.pepper, emailHash, otp);
      state.otps[emailHash] = { otpHash, attempts: 0, sentAt: now, expiresAt };
      await saveState(kv, state);
      return json({
        ok: true,
        sent: true,
        maskedEmail: maskEmail(normalized),
        expiresAt
      }, 200);
    }

    if (subPath === '/verify-otp' && method === 'POST') {
      if (!cfg.mode.includes('otp')) {
        return json({ ok: false, error: 'otp_not_enabled_in_current_mode', mode: cfg.mode }, 400);
      }
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const normalized = normalizeEmail(body && body.email);
      const cleanOtp = String((body && body.otp) || '').trim();
      if (!normalized || !OTP_RE.test(cleanOtp)) {
        return json({ ok: false, verified: false, error: 'invalid_email_or_otp' }, 400);
      }
      const state = await loadState(kv);
      const emailHash = await hashEmail(state.pepper, normalized);
      const now = Date.now();
      const rec = state.otps[emailHash];
      if (!rec || Number(rec.expiresAt || 0) <= now) {
        if (rec) {
          delete state.otps[emailHash];
          await saveState(kv, state);
        }
        return json({ ok: false, verified: false, error: 'otp_expired_or_missing' }, 400);
      }

      const candidateHash = await hashOtp(state.pepper, emailHash, cleanOtp);
      if (!timingSafeEqualStr(candidateHash, String(rec.otpHash || ''))) {
        rec.attempts = Number(rec.attempts || 0) + 1;
        if (rec.attempts >= MAX_OTP_ATTEMPTS) {
          delete state.otps[emailHash];
          await saveState(kv, state);
          return json({ ok: false, verified: false, error: 'otp_attempts_exceeded', burned: true }, 403);
        }
        state.otps[emailHash] = rec;
        await saveState(kv, state);
        return json({
          ok: false,
          verified: false,
          error: 'otp_invalid',
          remainingAttempts: Math.max(0, MAX_OTP_ATTEMPTS - rec.attempts)
        }, 403);
      }

      if (getBoundCodes(state, emailHash).length >= cfg.maxAccountsPerEmail) {
        delete state.otps[emailHash];
        await saveState(kv, state);
        return json({
          ok: false,
          verified: false,
          error: 'email_account_limit_reached',
          maxAccountsPerEmail: cfg.maxAccountsPerEmail
        }, 409);
      }

      delete state.otps[emailHash];
      const regTicket = randomHex(16);
      const expiresAt = now + cfg.ticketTtlSec * 1000;
      const preview = maskEmail(normalized);
      state.tickets[regTicket] = {
        ticketId: regTicket,
        emailHash,
        preview,
        createdAt: now,
        expiresAt
      };
      await saveState(kv, state);
      return json({
        ok: true,
        verified: true,
        maskedEmail: preview,
        regTicket,
        expiresAt
      }, 200);
    }

    return json({ ok: false, error: 'unknown email-gate route' }, 404);
  },

  async adminAction(action, payload = {}, ctx) {
    const { kv, config: rawCfg, enabled, hasEnvEmailProvider, json } = ctx;
    const cfg = resolveConfig(rawCfg);
    const state = await loadState(kv);

    if (action === 'status') {
      const allowlist = Object.values(state.allowlist).map(entry => ({
        hash: entry.hash,
        preview: entry.preview,
        ...(!cfg.hashOnly && entry.email ? { email: entry.email } : {}),
        addedAt: entry.addedAt || null
      }));
      const bindingsSummary = Object.entries(state.bindings).map(([hash, rec]) => ({
        hash,
        preview: (rec && rec.preview) || (state.allowlist[hash] && state.allowlist[hash].preview) || '',
        boundCount: Array.isArray(rec && rec.codes) ? rec.codes.length : 0,
        codes: Array.isArray(rec && rec.codes) ? rec.codes : [],
        updatedAt: (rec && rec.updatedAt) || null
      }));
      return json({
        ok: true,
        enabled: Boolean(enabled),
        config: {
          mode: cfg.mode,
          hashOnly: cfg.hashOnly,
          allowedDomains: cfg.allowedDomains,
          maxAccountsPerEmail: cfg.maxAccountsPerEmail,
          otpTtlSec: cfg.otpTtlSec,
          ticketTtlSec: cfg.ticketTtlSec,
          hasWebhook: Boolean(cfg.webhookUrl || hasEnvEmailProvider)
        },
        allowlistCount: allowlist.length,
        boundEmailCount: bindingsSummary.length,
        allowlist,
        bindingsSummary
      }, 200);
    }

    if (action === 'allowlist-add') {
      const rawList = [];
      if (Array.isArray(payload && payload.emails)) rawList.push(...payload.emails);
      if (typeof (payload && payload.text) === 'string') {
        rawList.push(...payload.text.split(/[\r\n,;]+/));
      }
      if (typeof (payload && payload.email) === 'string') rawList.push(payload.email);

      let added = 0;
      let duplicates = 0;
      const invalid = [];
      const now = Date.now();
      for (const raw of rawList) {
        const trimmed = String(raw || '').trim();
        if (!trimmed) continue;
        const normalized = normalizeEmail(trimmed);
        if (!normalized) {
          invalid.push(trimmed.slice(0, 64));
          continue;
        }
        const hash = await hashEmail(state.pepper, normalized);
        if (Object.prototype.hasOwnProperty.call(state.allowlist, hash)) {
          duplicates++;
          continue;
        }
        state.allowlist[hash] = {
          hash,
          preview: maskEmail(normalized),
          ...(cfg.hashOnly ? {} : { email: normalized }),
          addedAt: now
        };
        added++;
      }
      if (added > 0) await saveState(kv, state);
      return json({
        ok: true,
        added,
        duplicates,
        invalid,
        hashOnly: cfg.hashOnly,
        allowlistCount: Object.keys(state.allowlist).length
      }, 200);
    }

    if (action === 'allowlist-remove') {
      const targets = new Set();
      if (typeof (payload && payload.hash) === 'string' && payload.hash.trim()) {
        targets.add(payload.hash.trim().toLowerCase());
      }
      if (Array.isArray(payload && payload.hashes)) {
        for (const h of payload.hashes) {
          const s = String(h || '').trim().toLowerCase();
          if (s) targets.add(s);
        }
      }
      const rawEmails = [];
      if (typeof (payload && payload.email) === 'string') rawEmails.push(payload.email);
      if (Array.isArray(payload && payload.emails)) rawEmails.push(...payload.emails);
      for (const e of rawEmails) {
        const normalized = normalizeEmail(e);
        if (normalized) targets.add(await hashEmail(state.pepper, normalized));
      }
      let removed = 0;
      for (const h of targets) {
        if (Object.prototype.hasOwnProperty.call(state.allowlist, h)) {
          delete state.allowlist[h];
          removed++;
        }
      }
      if (removed > 0) await saveState(kv, state);
      return json({
        ok: true,
        removed,
        allowlistCount: Object.keys(state.allowlist).length
      }, 200);
    }

    if (action === 'unbind') {
      let targetHash = String((payload && payload.hash) || '').trim().toLowerCase();
      if (!targetHash && typeof (payload && payload.email) === 'string') {
        const normalized = normalizeEmail(payload.email);
        if (!normalized) return json({ ok: false, error: 'invalid_email' }, 400);
        targetHash = await hashEmail(state.pepper, normalized);
      }
      if (!targetHash) return json({ ok: false, error: 'hash or email required' }, 400);
      const existing = state.bindings[targetHash];
      if (!existing) {
        return json({ ok: true, unbound: false, hash: targetHash, remainingCodes: [] }, 200);
      }
      const specificCode = String((payload && payload.code) || '').trim();
      let remainingCodes = [];
      if (specificCode) {
        remainingCodes = (existing.codes || []).filter(c => c !== specificCode);
        if (remainingCodes.length) {
          state.bindings[targetHash] = { ...existing, codes: remainingCodes, updatedAt: Date.now() };
        } else {
          delete state.bindings[targetHash];
        }
      } else {
        delete state.bindings[targetHash];
      }
      await saveState(kv, state);
      return json({ ok: true, unbound: true, hash: targetHash, remainingCodes }, 200);
    }

    return json({ ok: false, error: `unknown email-gate action: ${action}` }, 400);
  }
};
