// chat for world · 管理面运维原语、审计落库与 Session Token 鉴权守卫（零 node:* 依赖）
import { clientAddress } from './dos.js';
import { verifySessionToken, extractSessionToken } from './auth.js';
import { jsonResponse as json, internalHeaders } from './runtime/base.js';
import { releaseNickLock, routerTargets } from './routes-registry.js';

/**
 * 面向内置治理模块（auto-scaler / account-reaper）的受控运维原语，
 * 仅在 Center 内部通过 /admin/mods/action 或 scheduled() 注入，绝不暴露给外部模块。
 */
export function createAdminOps(env) {
  return {
    async getClusterSummary() {
      if (!env || !env.ADMIN) {
        return { ok: false, servers: [], counts: { total: 0, active: 0, sealed: 0, full: 0 }, totalUsers: 0 };
      }
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const res = await admin.fetch(new Request('https://internal/admin/cluster', {
        method: 'GET',
        headers: internalHeaders(env)
      }));
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.ok !== true) {
        return { ok: false, servers: [], counts: { total: 0, active: 0, sealed: 0, full: 0 }, totalUsers: 0 };
      }
      let totalUsers = 0;
      const enriched = await Promise.all((data.servers || []).map(async server => {
        try {
          if (env.REGISTRY) {
            const reg = env.REGISTRY.get(env.REGISTRY.idFromName('user-' + server.rank));
            const reply = await reg.fetch(new Request('https://internal/registry/admin-accounts?summary=1', {
              method: 'GET',
              headers: internalHeaders(env)
            }));
            const summary = await reply.json().catch(() => null);
            if (reply.status === 200 && summary && summary.ok === true && Number.isInteger(summary.used)) {
              totalUsers += summary.used;
              return { ...server, used: summary.used, remaining: summary.remaining, limit: summary.limit };
            }
          }
        } catch { /* single shard unavailable */ }
        const fallbackUsed = Number.isInteger(server.approxUsed) ? server.approxUsed : 0;
        totalUsers += fallbackUsed;
        return { ...server, used: fallbackUsed, remaining: Math.max(0, 100 - fallbackUsed) };
      }));
      return {
        ok: true,
        servers: enriched,
        counts: data.counts || { total: enriched.length, active: 0, sealed: 0, full: 0 },
        totalUsers
      };
    },

    async joinShard(rank) {
      if (!env || !env.ADMIN) return { ok: false, error: 'AdminDO is not bound' };
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const res = await admin.fetch(new Request('https://internal/admin/cluster/join', {
        method: 'POST',
        headers: internalHeaders(env),
        body: JSON.stringify(rank === undefined ? {} : { rank })
      }));
      return await res.json().catch(() => ({ ok: false, error: 'join failed' }));
    },

    async syncShardLoad(updates) {
      if (!env || !env.ADMIN || !Array.isArray(updates) || !updates.length) {
        return { ok: true, synced: 0, reopened: [] };
      }
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const res = await admin.fetch(new Request('https://internal/admin/sync-load', {
        method: 'POST',
        headers: internalHeaders(env),
        body: JSON.stringify({ updates })
      }));
      return await res.json().catch(() => ({ ok: false, synced: 0, reopened: [] }));
    },

    async pruneAllShards({ before, unbootstrappedBefore = null, dryRun = true, namespace = '', protectedCodes = [], protectedFps = [] } = {}) {
      const router = await routerTargets(env);
      const headers = internalHeaders(env);
      const regBody = JSON.stringify({
        before,
        unbootstrappedBefore,
        dryRun: dryRun !== false,
        namespace,
        protectedCodes,
        protectedFps
      });
      const routerBody = JSON.stringify({ before, dryRun: dryRun !== false });

      const perShard = await Promise.all(router.names.map(async name => {
        const rankMatch = /^user-(\d+)$/.exec(name);
        const rank = rankMatch ? Number(rankMatch[1]) : null;
        let regData = null;
        let sigData = null;
        let relData = null;
        try {
          if (env.REGISTRY) {
            const r = await env.REGISTRY.get(env.REGISTRY.idFromName(name)).fetch(
              new Request('https://internal/registry/prune', { method: 'POST', headers, body: regBody })
            );
            regData = await r.json().catch(() => null);
          }
        } catch { /* isolated */ }
        try {
          if (env.SIGNAL) {
            const s = await env.SIGNAL.get(env.SIGNAL.idFromName(name)).fetch(
              new Request('https://internal/signal/prune', { method: 'POST', headers, body: routerBody })
            );
            sigData = await s.json().catch(() => null);
          }
        } catch { /* isolated */ }
        try {
          if (env.RELAY) {
            const rl = await env.RELAY.get(env.RELAY.idFromName(name)).fetch(
              new Request('https://internal/relay/prune', { method: 'POST', headers, body: routerBody })
            );
            relData = await rl.json().catch(() => null);
          }
        } catch { /* isolated */ }
        return {
          instance: name,
          rank,
          ok: Boolean(regData && regData.ok),
          matched: Number((regData && regData.matched) || 0),
          ghostMatched: Number((regData && regData.ghostMatched) || 0),
          dormantMatched: Number((regData && regData.dormantMatched) || 0),
          skippedProtected: Number((regData && regData.skippedProtected) || 0),
          deleted: Number((regData && regData.deleted) || 0),
          ghostDeleted: Number((regData && regData.ghostDeleted) || 0),
          dormantDeleted: Number((regData && regData.dormantDeleted) || 0),
          accounts: regData && Number.isInteger(regData.accounts) ? regData.accounts : null,
          deletedAccounts: Array.isArray(regData && regData.deletedAccounts) ? regData.deletedAccounts : [],
          signalDeleted: Number((sigData && sigData.deleted) || 0),
          relayDeleted: Number((relData && relData.deleted) || 0)
        };
      }));

      return {
        ok: perShard.every(item => item.ok),
        instances: router.names,
        ranksSource: router.source,
        perShard
      };
    },

    async releaseNickLock(nick, code) {
      if (!env || !env.NICKINDEX || !nick || !code) return { ok: true, skipped: true };
      return await releaseNickLock(env, nick, code);
    }
  };
}

export async function hashAuditIp(request) {
  const raw = clientAddress(request);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('cfw-audit:' + raw));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
}

export async function recordAdminAudit(env, request, { action, targetRank = null, status = 200, ok = true }) {
  if (!env.ADMIN) return;
  try {
    const ipHash = await hashAuditIp(request);
    const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
    await admin.fetch(new Request('https://internal/admin/audit/record', {
      method: 'POST',
      headers: internalHeaders(env),
      body: JSON.stringify({ action, targetRank, status, ok, ipHash })
    }));
  } catch { /* 审计落库失败不掩盖主响应 */ }
}

/**
 * G4-K09：无状态 Session Token 守卫（封堵 A-009 P0）。
 * - 配置了 `SESSION_SECRET` 时严格验签、验过期，并校验令牌归属（路由号或发送方 fp）；
 * - 生产环境（`CFW_ENV === 'production'`）未配密钥时 fail-closed 返回 503，绝不静默降级；
 * - 非生产单测未配密钥时显式跳过，避免破坏不测试认证的正交单测夹具。
 */
const revokedDeviceTokens = new Map(); // "code|deviceId" -> revokedAtMs (in-memory cryptographic revocation watermark)
const MAX_REVOKED_CACHE = 4096;

export function markDeviceTokenRevoked(code, deviceId, revokedAtMs = Date.now()) {
  const c = String(code || '').trim();
  const d = String(deviceId || '').trim();
  if (!c || !d) return;
  const key = `${c}|${d}`;
  revokedDeviceTokens.set(key, Number(revokedAtMs) || Date.now());
  if (revokedDeviceTokens.size > MAX_REVOKED_CACHE) {
    const oldest = revokedDeviceTokens.keys().next().value;
    revokedDeviceTokens.delete(oldest);
  }
}

export function clearDeviceTokenRevoked(code, deviceId) {
  if (!code || !deviceId) return;
  revokedDeviceTokens.delete(`${String(code).trim()}|${String(deviceId).trim()}`);
}

export function getDeviceRevokedAt(code, deviceId) {
  if (!code || !deviceId) return 0;
  return revokedDeviceTokens.get(`${String(code).trim()}|${String(deviceId).trim()}`) || 0;
}

export async function requireSessionAuth(request, env, { expectCode = null, expectSender = null } = {}) {
  const secret = String(env && env.SESSION_SECRET || '');
  if (!secret) {
    if (String(env && env.CFW_ENV || 'dev') === 'production') {
      return { error: json({ ok: false, error: 'session auth secret is not configured' }, 503) };
    }
    return { ok: true, skipped: true, session: null };
  }
  const token = extractSessionToken(request);
  const verified = await verifySessionToken(token, secret);
  if (!verified.ok) {
    return { error: json({ ok: false, error: 'session authentication required', reason: verified.reason }, 401) };
  }
  const session = verified.session;
  if (expectCode !== null && session.code !== String(expectCode)) {
    return { error: json({ ok: false, error: 'session does not own this route id' }, 403) };
  }
  if (expectSender !== null && session.fp !== String(expectSender) && session.code !== String(expectSender)) {
    return { error: json({ ok: false, error: 'session cannot spoof another sender' }, 403) };
  }
  if (session.deviceId) {
    const revokedAt = getDeviceRevokedAt(session.code, session.deviceId);
    const rawIat = Number(session.iat || 0);
    const issuedMs = rawIat > 1e12 ? rawIat : rawIat * 1000;
    if (revokedAt > 0 && (!issuedMs || issuedMs <= revokedAt)) {
      return { error: json({ ok: false, error: 'device_revoked', reason: 'device_revoked' }, 403) };
    }
  }
  return { ok: true, skipped: false, session };
}

export function responseHeaders(upstream) {
  return {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-expose-headers': 'retry-after'
  };
}

/**
 * S3：服主自助诊断台只读接口（GET /admin/diagnostics）。
 * 严格返回布尔配置检查与聚合水位，绝不输出任何明文 Secret、用户标识或完整 IP。
 */
export async function buildAdminDiagnostics(env, { runtime = 'unknown', version = '0.00', modsState = null } = {}) {
  const ops = createAdminOps(env);
  const cluster = await ops.getClusterSummary().catch(() => ({
    ok: false, servers: [], counts: { total: 0, active: 0, sealed: 0, full: 0 }, totalUsers: 0
  }));
  const turnSources = [];
  if (env && env.CF_CALLS_TURN_TOKEN_ID && env.CF_CALLS_TURN_API_TOKEN) turnSources.push('cloudflare-calls');
  if (env && env.TURN_URLS && env.TURN_SECRET) turnSources.push('coturn');
  if (env && env.TURN_ICE_JSON) turnSources.push('static-json');

  const configChecks = {
    sessionSecretSet: Boolean(env && env.SESSION_SECRET),
    adminTokenSet: Boolean(env && env.ADMIN_RESET_TOKEN),
    turnConfigured: turnSources.length > 0,
    turnSources,
    muxWsSupported: Boolean(env && env.NODE_MUX_SUPPORTED === '1'),
    trustedProxiesConfigured: Boolean(env && env.CFW_TRUSTED_PROXIES),
    productionMode: String((env && env.CFW_ENV) || 'dev') === 'production'
  };

  const warnings = [];
  if (configChecks.productionMode && !configChecks.sessionSecretSet) {
    warnings.push({ code: 'missing_session_secret', level: 'critical', message: 'SESSION_SECRET is missing in production mode' });
  }
  if (!configChecks.turnConfigured) {
    warnings.push({ code: 'turn_not_configured', level: 'info', message: 'TURN relay not configured (symmetric NAT calls may rely on relay fallback)' });
  }
  const activeCount = Number(cluster && cluster.counts && cluster.counts.active) || 0;
  const totalCount = Number(cluster && cluster.counts && cluster.counts.total) || 0;
  const fullCount = Number(cluster && cluster.counts && cluster.counts.full) || 0;
  if (totalCount > 0 && fullCount / totalCount >= 0.8) {
    warnings.push({ code: 'shard_saturation_high', level: 'warn', message: `Shard saturation high (${fullCount}/${totalCount} full)` });
  }

  const enabledModIds = modsState && typeof modsState === 'object'
    ? Object.entries(modsState).filter(([, v]) => Boolean(v && (v === true || v.enabled))).map(([k]) => k)
    : [];

  return {
    ok: true,
    ts: Date.now(),
    status: warnings.some(w => w.level === 'critical') ? 'critical' : (warnings.some(w => w.level === 'warn') ? 'warn' : 'healthy'),
    runtime,
    version,
    role: String((env && env.CFW_ROLE) || 'center'),
    coreMode: String((env && env.CFW_CORE_MODE) || 'full'),
    configChecks,
    cluster: {
      ok: Boolean(cluster && cluster.ok),
      counts: cluster && cluster.counts ? cluster.counts : { total: 0, active: activeCount, sealed: 0, full: fullCount },
      totalUsers: Number(cluster && cluster.totalUsers) || 0
    },
    mods: {
      enabledCount: enabledModIds.length,
      enabledIds: enabledModIds
    },
    warnings
  };
}
