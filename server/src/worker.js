// chat for world · Worker 主路由入口（模块化薄路由层，零 node:* 依赖，双运行时同构）
import { RegistryDO, SignalDO, RelayDO, clientAddress, consumeRate, rateLimited, nickKey, validatePushWakeEndpoint } from './dos.js';
import { routingInstanceFor, MAX_SERVER_NUMBER } from './shard.js';
import { AdminDO } from './admin-do.js';
import { NickIndexDO } from './nick-index-do.js';
import { AliasDO } from './alias-do.js';
import { jsonResponse as json, internalHeaders, timingSafeEqualStr } from './runtime/base.js';
import { hasModule, nodeCapabilities, isSystemModEnabled } from './modules.js';
import { handleFederation, listFederationPeers, upsertFederationPeer, expelFederationPeer, getServerClusterDisableImpact, getHealthClusterSummary } from './federation.js';
import { handleTrustWall, runScheduledTrustProbes } from './trust-wall.js';
import { isShellCore, shellCoreBlockedResponse, getPublicAccessSummary, handleAccessChallenge, handlePublicScoreboard, handleScoreboardAnnounce, handleAdminAccessAndScoreboard, probeScoreboardEndpoints } from './access-gate.js';
import { getPublicServerIdentity, handleIdentityProve } from './server-identity.js';
import { handleAdminTopology, handleClusterInternal, maybeForwardClusterDelivery, getHealthTopologySummary, getTopologyDisableImpact } from './cluster-runtime.js';
import { handlePlugins, getEnabledPluginsState, getPublicPluginsManifest, runScheduledModJobs } from './plugin-host.js';
import { CONSOLE_HTML } from './console-html.js';
import { renderLandingHtml } from './landing-html.js';
import { SERVER_VERSION } from './version.js';
import { MAX_RELEASE_MANIFEST_BYTES, detectServerRuntime, verifyReleaseManifest, loadReleaseMirrorState, saveReleaseMirrorState, buildHealthLatestRelease } from './routes-release-mirror.js';
import { edgeRateBuckets, routeForRouter, rebuildRequest, routeForRouterBody, routerTargets, registryInstance, registryAsk, aliasTarget, expiredAliasResponse, edgeGuard, handleSearch, verifyByNick, handleVerify, bootstrapWithLock, unbootstrapAndRelease, routeRegistryRequest, pubMatchesFingerprint, handleLogin } from './routes-registry.js';
import { createAdminOps, recordAdminAudit, requireSessionAuth, responseHeaders, buildAdminDiagnostics } from './routes-admin.js';
import { maxFanoutFor, handleRelayPresence, handleRelayIce, isEphemeralWakeData, dispatchUnifiedPushWake, schedulePushWake, handleFanout, handleResolvePeers, handleMuxWs, handleMetrics } from './routes-relay-mux.js';

export { RegistryDO, SignalDO, RelayDO, AdminDO, NickIndexDO, AliasDO, validatePushWakeEndpoint, dispatchUnifiedPushWake };

function newReqId() {
  try {
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return 'req-' + Date.now().toString(36);
  }
}

function requireExternalAdmin(request, env) {
  const expected = String(env.ADMIN_RESET_TOKEN || '');
  const provided = String(request.headers.get('x-admin-token') || '');
  if (!expected || !provided || !timingSafeEqualStr(provided, expected)) return json({ ok: false, error: 'unauthorized' }, 401);
  return null;
}

export default {
  async fetch(request, env, ctx) {
    const reqId = newReqId();
    try {
    const path = new URL(request.url).pathname;
    if (request.method === 'OPTIONS') return new Response(null, {
      status: 204,
      headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
        'access-control-allow-headers': 'content-type,authorization,x-admin-token,x-admin-confirm,x-peer-from,x-cluster-token,x-federation-token,x-cfw-region,x-cfw-invite-code,x-cfw-email-ticket,x-group-token',
        'access-control-expose-headers': 'retry-after,x-cfw-cluster-path'
      }
    });

    // 标准 Prometheus 指标端点（强制管理员/METRICS_TOKEN 鉴权，绝不外泄用户标识）
    if (path === '/metrics' && request.method === 'GET') {
      return await handleMetrics(request, env);
    }

    // 中心服务器内置产品介绍官网与节点名片（仅 center 节点开放；CFW_ROLE=worker 纯运作器严格返回 404）
    if (path === '/' && (request.method === 'GET' || request.method === 'HEAD')) {
      if (!hasModule(env, 'center')) {
        return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
      }
      const caps = nodeCapabilities(env);
      const accessSummary = await getPublicAccessSummary(env).catch(() => ({
        coreMode: isShellCore(env) ? 'shell' : 'full',
        accessMode: 'open',
        encryptedGate: false
      }));
      const html = renderLandingHtml({
        nodeId: caps.nodeId,
        nodeName: (env && env.CFW_NODE_NAME) || caps.nodeId || 'Chat for World',
        serverVersion: SERVER_VERSION.external,
        protocolVersion: SERVER_VERSION.protocol,
        repo: SERVER_VERSION.repo,
        coreMode: accessSummary.coreMode,
        encryptedGate: Boolean(accessSummary.encryptedGate)
      });
      return new Response(request.method === 'HEAD' ? null : html, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-cache',
          'x-content-type-options': 'nosniff',
          'x-frame-options': 'DENY',
          'referrer-policy': 'no-referrer',
          'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
        }
      });
    }

    // 中心服务器内置 Web 控制台（仅 center 节点开放；CFW_ROLE=worker 纯运作器严格返回 404）
    if ((path === '/console' || path === '/console/') && request.method === 'GET') {
      if (!hasModule(env, 'center')) {
        return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
      }
      return new Response(CONSOLE_HTML, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'x-frame-options': 'DENY',
          'referrer-policy': 'no-referrer',
          'content-security-policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src *"
        }
      });
    }

    // 无痕临时云 App 快捷入口别名（仅 center 节点、非空核且 web-app Mod 启用时开放；worker 或未启用严格返 404）
    if ((path === '/app' || path === '/app/') && request.method === 'GET') {
      if (!hasModule(env, 'center')) {
        return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
      }
      if (isShellCore(env)) {
        return shellCoreBlockedResponse();
      }
      const pluginState = await getEnabledPluginsState(env);
      if (!pluginState.enabled.includes('web-app')) {
        return json({ ok: false, error: 'web-app mod is not enabled on this server' }, 404);
      }
      const appUrl = new URL(request.url);
      appUrl.pathname = '/plugins/web-app/';
      const delegated = new Request(appUrl.toString(), { method: 'GET', headers: request.headers });
      return await handlePlugins(delegated, env, {
        requireSessionAuth,
        requireExternalAdmin,
        recordAdminAudit,
        handleRelayIce,
        adminOps: createAdminOps(env),
        computeSystemModImpact: async (modId, envRef) => {
          if (modId === 'cluster-topology') return await getTopologyDisableImpact(envRef);
          if (modId === 'server-cluster') return await getServerClusterDisableImpact(envRef);
          return null;
        }
      });
    }

    // 节点能力自报：声明角色（center/worker）、外挂块、三级 Mod 清单、多核拓扑与服务器集群摘要（向后兼容老客户端）。
    if (path === '/health' && request.method === 'GET') {
      const caps = nodeCapabilities(env);
      caps.serverVersion = SERVER_VERSION.external;
      caps.protocolVersion = SERVER_VERSION.protocol;
      caps.minClientVersion = SERVER_VERSION.minClientVersion;
      caps.releaseChannel = SERVER_VERSION.channel;
      caps.capabilities = {
        ...(caps.capabilities && typeof caps.capabilities === 'object' ? caps.capabilities : {}),
        muxWs: Boolean(env && env.NODE_MUX_SUPPORTED === '1'),
        console: hasModule(env, 'center'),
        fanout: true,
        maxFanoutTargets: maxFanoutFor(env)
      };
      const [topoSummary, pluginManifest, clusterSummary, releaseMirror, accessSummary, serverIdentity] = await Promise.all([
        getHealthTopologySummary(env).catch(() => null),
        getPublicPluginsManifest(env).catch(() => null),
        hasModule(env, 'federation') ? getHealthClusterSummary(env).catch(() => null) : Promise.resolve(null),
        loadReleaseMirrorState(env).catch(() => ({ manifest: null, mirrorUpdatedAt: null })),
        getPublicAccessSummary(env).catch(() => ({ coreMode: 'full', accessMode: 'open', encryptedGate: false, scoreboardEnabled: true })),
        hasModule(env, 'center') ? getPublicServerIdentity(env).catch(() => null) : Promise.resolve(null)
      ]);
      caps.coreMode = accessSummary.coreMode;
      caps.accessMode = accessSummary.accessMode;
      caps.encryptedGate = Boolean(accessSummary.encryptedGate);
      caps.scoreboardEnabled = Boolean(accessSummary.scoreboardEnabled);
      if (serverIdentity && serverIdentity.serverPubKey) {
        caps.serverPubKey = serverIdentity.serverPubKey;
        caps.serverFp = serverIdentity.serverFp;
        if (Array.isArray(serverIdentity.endpoints) && serverIdentity.endpoints.length) {
          caps.endpoints = serverIdentity.endpoints;
        }
      }
      caps.capabilities.im = accessSummary.coreMode !== 'shell';
      caps.capabilities.scoreboard = true;
      caps.capabilities.encryptedAccess = Boolean(accessSummary.encryptedGate);
      caps.capabilities.serverIdentity = Boolean(serverIdentity && serverIdentity.serverPubKey);
      caps.capabilities.hybridPqc = 'X25519+ML-KEM-768';
      caps.capabilities.unifiedPushWake = true;
      caps.latestRelease = buildHealthLatestRelease(releaseMirror && releaseMirror.manifest);
      if (topoSummary) {
        caps.topology = topoSummary;
        if (Number(topoSummary.effectiveCores) > Number(caps.cores || 1)) {
          caps.effectiveCores = topoSummary.effectiveCores;
        }
      }
      if (clusterSummary) {
        caps.cluster = clusterSummary;
      }
      if (pluginManifest && pluginManifest.ok) {
        caps.platform = pluginManifest.platform;
        caps.plugins = pluginManifest.enabledIds;
        caps.yellowPlugins = pluginManifest.yellowPlugins;
        if (pluginManifest.halfTierNotice) caps.halfTierNotice = pluginManifest.halfTierNotice;
        caps.adapters = pluginManifest.adapters;
        caps.activeCustomMods = pluginManifest.activeCustomMods || [];
        caps.disabledSystemMods = pluginManifest.disabledSystemMods || [];
        caps.modules = [...new Set([...(caps.modules || []), ...(pluginManifest.enabledIds || [])])];
      }
      return json(caps, 200);
    }

    // 公开版本与签名发布清单镜像端点（仅暴露 3 位外部版本号，供客户端双源更新检查使用）。
    if (path === '/version' && request.method === 'GET') {
      const caps = nodeCapabilities(env);
      const releaseMirror = await loadReleaseMirrorState(env).catch(() => ({ manifest: null, mirrorUpdatedAt: null }));
      return json({
        ok: true,
        version: SERVER_VERSION.external,
        semver: SERVER_VERSION.semver,
        protocol: SERVER_VERSION.protocol,
        minClientVersion: SERVER_VERSION.minClientVersion,
        channel: SERVER_VERSION.channel,
        repo: SERVER_VERSION.repo,
        nodeId: caps.nodeId,
        runtime: detectServerRuntime(env),
        releaseManifest: releaseMirror && releaseMirror.manifest ? releaseMirror.manifest : null,
        mirrorUpdatedAt: releaseMirror && releaseMirror.mirrorUpdatedAt ? releaseMirror.mirrorUpdatedAt : null
      }, 200);
    }

    // 服务器永久身份 Ed25519 实时防伪挑战证明（一服一码，防止假服抄码；纯 worker 节点严格返回 404）
    if (path === '/identity/prove' && (request.method === 'GET' || request.method === 'POST')) {
      if (!hasModule(env, 'center')) {
        return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
      }
      const accessSummary = await getPublicAccessSummary(env).catch(() => ({
        coreMode: isShellCore(env) ? 'shell' : 'full',
        accessMode: 'open',
        encryptedGate: false
      }));
      return await handleIdentityProve(request, env, accessSummary);
    }

    // 加密核入服挑战端点（零明文 HMAC-SHA256 挑战；纯 worker 节点也允许客户端查询状态）
    if (path === '/access/challenge' && request.method === 'GET') {
      return await handleAccessChallenge(env, request);
    }

    // 官方公共评分板（空核挂件/中心节点公开展示已接入官方评分的服务器列表及是否加密核）
    if ((path === '/scoreboard' || path === '/trust-wall/scoreboard') && request.method === 'GET') {
      if (!hasModule(env, 'center')) {
        return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
      }
      return await handlePublicScoreboard(env);
    }
    if (path === '/scoreboard/announce' && request.method === 'POST') {
      if (!hasModule(env, 'center')) {
        return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
      }
      return await handleScoreboardAnnounce(request, env, { requireExternalAdmin });
    }

    // 统一双底座三级 Mod 与功能插件入口（/plugins/* 业务件 + /admin/plugins* + /admin/mods* 中心热装卸台）
    if (
      path.startsWith('/plugins/')
      || path === '/admin/plugins'
      || path.startsWith('/admin/plugins/')
      || path === '/admin/mods'
      || path.startsWith('/admin/mods/')
    ) {
      return await handlePlugins(request, env, {
        requireSessionAuth,
        requireExternalAdmin,
        recordAdminAudit,
        handleRelayIce,
        adminOps: createAdminOps(env),
        onOfflineDeposit: (toCode, fromDeviceId) => schedulePushWake(ctx, env, {
          targetCode: toCode,
          sourceDeviceId: fromDeviceId || null
        }),
        computeSystemModImpact: async (modId, envRef) => {
          if (modId === 'cluster-topology') return await getTopologyDisableImpact(envRef);
          if (modId === 'server-cluster') return await getServerClusterDisableImpact(envRef);
          return null;
        }
      });
    }

    // 多核服务器内部控制与跨核骨干共用高速路入口（Center 与纯 Worker 运作器均支持，严格 x-cluster-token 鉴权）
    if (path.startsWith('/cluster/')) {
      return await handleClusterInternal(request, env);
    }

    // 外挂块隔离守卫：纯运作器（CFW_ROLE=worker，未挂 center 块）彻底关闭 /admin/*，返回 404。
    if (path.startsWith('/admin/') && !hasModule(env, 'center')) {
      return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
    }

    // 加密核准入配置、入服票据签发/吊销与官方评分板管理面（仅 center 节点）
    if (
      path === '/admin/access'
      || path.startsWith('/admin/access/')
      || path === '/admin/scoreboard'
      || path.startsWith('/admin/scoreboard/')
    ) {
      return await handleAdminAccessAndScoreboard(request, env, path, { requireExternalAdmin, recordAdminAudit });
    }

    // 签名发布清单镜像管理面（仅 center 节点开放；强制 Ed25519 验签，拒绝篡改/未签名清单）
    if (path === '/admin/release-manifest' && request.method === 'POST') {
      const denied = requireExternalAdmin(request, env);
      if (denied) return denied;
      const raw = await request.text();
      if (new TextEncoder().encode(raw).byteLength > MAX_RELEASE_MANIFEST_BYTES) {
        await recordAdminAudit(env, request, { action: 'release_manifest.write', status: 413, ok: false });
        return json({ ok: false, error: 'manifest_too_large', maxBytes: MAX_RELEASE_MANIFEST_BYTES }, 413);
      }
      let manifest = null;
      try { manifest = JSON.parse(raw); } catch {
        await recordAdminAudit(env, request, { action: 'release_manifest.write', status: 400, ok: false });
        return json({ ok: false, error: 'invalid_json' }, 400);
      }
      const verification = await verifyReleaseManifest(manifest);
      if (!verification.verified) {
        await recordAdminAudit(env, request, { action: 'release_manifest.write', status: 400, ok: false });
        return json({ ok: false, error: 'invalid_manifest_signature', reason: verification.reason }, 400);
      }
      const mirrorUpdatedAt = Date.now();
      try {
        await saveReleaseMirrorState(env, { manifest, mirrorUpdatedAt });
      } catch (err) {
        await recordAdminAudit(env, request, { action: 'release_manifest.write', status: 500, ok: false });
        return json({ ok: false, error: 'manifest_persist_failed', detail: String((err && err.message) || err) }, 500);
      }
      await recordAdminAudit(env, request, { action: 'release_manifest.write', status: 200, ok: true });
      return json({
        ok: true,
        version: manifest.version,
        keyId: verification.keyId || manifest.keyId || SERVER_VERSION.releaseKeyId,
        mirrorUpdatedAt
      }, 200);
    }

    if (path === '/admin/release-manifest' && request.method === 'DELETE') {
      const denied = requireExternalAdmin(request, env);
      if (denied) return denied;
      try {
        await saveReleaseMirrorState(env, { manifest: null, mirrorUpdatedAt: null });
      } catch (err) {
        await recordAdminAudit(env, request, { action: 'release_manifest.clear', status: 500, ok: false });
        return json({ ok: false, error: 'manifest_clear_failed', detail: String((err && err.message) || err) }, 500);
      }
      await recordAdminAudit(env, request, { action: 'release_manifest.clear', status: 200, ok: true });
      return json({ ok: true, cleared: true }, 200);
    }

    // 多核服务器可调图拓扑管理面（仅 center 节点开放）
    if (path === '/admin/topology' || path.startsWith('/admin/topology/')) {
      return await handleAdminTopology(request, env, { requireExternalAdmin, recordAdminAudit });
    }

    // Level 1 系统件：trust-wall（>=10核大服联合制评分墙、普通用户预警降档、高危全网广播与30天黑名单、逐服复核转绿）
    if (path.startsWith('/trust/') || path.startsWith('/admin/trust/') || path === '/federation/trust-sync') {
      if (hasModule(env, 'trust-wall') && !(await isSystemModEnabled(env, 'trust-wall'))) {
        return json({ ok: false, error: 'trust-wall-mod-disabled', snapshotPreserved: true }, 503);
      }
      return await handleTrustWall(request, env, {
        requireExternalAdmin,
        requireSessionAuth,
        listFederationPeers,
        upsertFederationPeer,
        expelFederationPeer
      });
    }

    // 底层核心能力 / Level 1 系统件：服务器集群（1v1 友邻直连、灰色地带距离矢量、多大核上联与 Valley-Free 转发）
    // 严格隔离：多核服务器内部子核（CFW_ROLE=worker）彻底关闭 /federation/*（返回 404），友邻仅存在于服务器集群！
    if (path.startsWith('/federation/')) {
      if (!hasModule(env, 'federation')) {
        return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
      }
      return await handleFederation(request, env, { requireExternalAdmin, requireSessionAuth });
    }

    // B7 / G4-K11：加好友通知——以昵称+验证码为入口，经 NickIndexDO 解析到目标那一台校验验证码，再转发目标 SignalDO
    if (path === '/signal/notify-add' && request.method === 'POST') {
      const edgeLimit = consumeRate(edgeRateBuckets, `ip:${clientAddress(request)}|notify-add`, 30);
      if (!edgeLimit.ok) return rateLimited('/notify-add', edgeLimit.retryAfter);
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const toNick = String(body && body.toNick || '').trim();
      if (!body || !body.fromFp || !toNick) return json({ ok: false, error: 'fromFp/toNick required; bare toFp is not accepted' }, 400);
      const notifyAuth = await requireSessionAuth(request, env, { expectSender: body.fromFp });
      if (notifyAuth.error) return notifyAuth.error;
      for (const key of [`from:${body.fromFp}|notify-add`, `toNick:${nickKey(toNick)}|notify-add`]) {
        const identityLimit = consumeRate(edgeRateBuckets, key, 30);
        if (!identityLimit.ok) return rateLimited('/notify-add', identityLimit.retryAfter);
      }
      const verified = await verifyByNick(request, env, toNick, body.vc);
      if (verified.expired) return expiredAliasResponse(verified.previousCode);
      const vj = verified.body || {};
      if (!vj.ok) {
        const errStatus = verified.status === 429 || verified.status === 404 || verified.status === 400 || verified.status === 503 || verified.status === 502
          ? verified.status : 403;
        const resp = json({ ok: false, error: vj.error || 'verify failed' }, errStatus);
        if (verified.retryAfter) resp.headers.set('retry-after', verified.retryAfter);
        return resp;
      }
      if (vj.fp && vj.fp === body.fromFp) return json({ ok: false, error: 'cannot add self' }, 400);
      // 加好友通知要投到**目标所在那台**：路由键是 verify 解析出的对方路由号，不是发起方。
      // 好友的验证码可能在换号前缓存在客户端，所以这里同样要过一遍别名。
      const target = await aliasTarget(env, vj.code);
      if (target.expired) return expiredAliasResponse(vj.code);
      if (target.error) return json({ ok: false, error: target.error }, 503);
      const targetShard = routingInstanceFor(target.code);
      if (targetShard === null) return json({ ok: false, error: 'verified code is not routable' }, 502);
      let fromFp = body.fromFp;
      let fromCode = body.fromCode;
      let fromNick = body.fromNick;
      let fromPub = body.fromPub;
      if (notifyAuth.session && notifyAuth.session.code) {
        fromCode = notifyAuth.session.code;
        fromFp = notifyAuth.session.fp || body.fromFp;
        if (vj.fp && vj.fp === fromFp) return json({ ok: false, error: 'cannot add self' }, 400);
        const caller = await registryAsk(env, '/account?code=' + encodeURIComponent(fromCode), fromCode);
        const callerRecord = caller && caller.body && caller.body.ok && caller.body.exists ? caller.body : null;
        if (callerRecord && callerRecord.pub && callerRecord.pub.x25519) {
          fromPub = callerRecord.pub;
        } else if (body.fromPub && await pubMatchesFingerprint(body.fromPub, fromFp)) {
          fromPub = body.fromPub;
        } else {
          fromPub = null;
        }
        if (!fromNick && callerRecord && callerRecord.nick) {
          fromNick = callerRecord.nick;
        }
      }
      const notifyPayload = { fromFp, fromCode, fromNick, fromPub, toCode: target.code };
      const forwardedNotify = await maybeForwardClusterDelivery(env, {
        kind: 'signal',
        subPath: '/notify-add',
        targetCode: target.code,
        payload: notifyPayload
      });
      if (forwardedNotify) return forwardedNotify;
      const sig = env.SIGNAL.get(env.SIGNAL.idFromName(targetShard));
      const notifyRes = await sig.fetch(new Request('https://internal/signal/notify-add', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(notifyPayload)
      }));
      if (notifyRes.status === 200) {
        const notifyText = await notifyRes.text();
        let notifyJson = null;
        try { notifyJson = JSON.parse(notifyText); } catch { /* ignore */ }
        if (notifyJson && notifyJson.ok !== false && notifyJson.delivered === false && notifyJson.stashed === true) {
          schedulePushWake(ctx, env, { targetCode: target.code });
        }
        return new Response(notifyText, { status: notifyRes.status, headers: notifyRes.headers });
      }
      return notifyRes;
    }

    // 管理面只接受 Cloudflare Secret 里的令牌，绝不把令牌写进客户端或仓库。
    if (path === '/admin/reset' && request.method === 'POST') {
      // 与全文件其余管理面同一条常量时间校验（requireExternalAdmin），不再本地写第二份比较。
      const denied = requireExternalAdmin(request, env);
      if (denied) return denied;
      const expected = String(env.ADMIN_RESET_TOKEN || '');
      if (String(env.CFW_ENV || 'dev') === 'production' && String(request.headers.get('x-admin-confirm') || '') !== 'reset-production') {
        return json({ ok: false, error: 'production reset requires x-admin-confirm: reset-production' }, 403);
      }
      const internal = { 'x-internal-admin': expected };
      // 清理/重置必须覆盖**全部会被写到的实例**（分片台 + 分片前的 global），
      // 否则数据原地留着而响应照样报成功。
      const router = await routerTargets(env);
      // K04b 之后注册表也是多实例的，所以三个 namespace 一律按同一份实例清单扇出。
      // 只清 global 会留下每台分片上的账号原地不动，而回执照样报成功。
      const targets = [];
      for (const name of router.names) {
        targets.push({ kind: 'registry', promise: env.REGISTRY.get(env.REGISTRY.idFromName(name)).fetch(new Request('https://internal/registry/reset', { method: 'POST', headers: internal })) });
        targets.push({ kind: 'signal', promise: env.SIGNAL.get(env.SIGNAL.idFromName(name)).fetch(new Request('https://internal/signal/reset', { method: 'POST', headers: internal })) });
        targets.push({ kind: 'relay', promise: env.RELAY.get(env.RELAY.idFromName(name)).fetch(new Request('https://internal/relay/reset', { method: 'POST', headers: internal })) });
      }
      // 别名目录按 256 个哈希桶分片，实例名不由成员表枚举；重置必须显式扇出全部桶，
      // 否则换号记录原地留着，而回执照样报「已清空」。
      if (env.ALIAS) {
        for (let bucket = 0; bucket < 256; bucket++) {
          targets.push({ kind: 'alias', promise: env.ALIAS.get(env.ALIAS.idFromName('alias-' + bucket)).fetch(new Request('https://internal/alias/reset', { method: 'POST', headers: internal })) });
        }
      }
      const payload = await Promise.all(targets.map(async target => ({ kind: target.kind, data: await (await target.promise).json() })));
      const deleted = { registry: 0, signal: 0, relay: 0, alias: 0 };
      for (const item of payload) deleted[item.kind] += Number(item.data.deleted || 0);
      const outcome = payload.map(item => ({ kind: item.kind, ok: !!item.data.ok, deleted: Number(item.data.deleted || 0), error: item.data.error || null }));
      return json({
        ok: outcome.every(item => item.ok),
        deleted,
        shards: { registry: router.names.length, signal: router.names.length, relay: router.names.length, alias: env.ALIAS ? 256 : 0 },
        instances: router.names, ranksSource: router.source, authoritativeRanks: router.source === 'admin',
        results: outcome
      });
    }

    // 仅清理服务端登记、排队信令和临时路由元数据；默认 dry-run，且至少要求六个月以前。
    if (path === '/admin/prune' && request.method === 'POST') {
      // 同上：常量时间校验只保留 requireExternalAdmin 一份实现。
      const denied = requireExternalAdmin(request, env);
      if (denied) return denied;
      const expected = String(env.ADMIN_RESET_TOKEN || '');
      let body;
      try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'invalid json' }, 400); }
      const cutoff = Number(body && body.before);
      const minimumAge = 180 * 24 * 60 * 60 * 1000;
      if (!Number.isFinite(cutoff) || cutoff > Date.now() - minimumAge) {
        return json({ ok: false, error: 'before must be at least 180 days ago' }, 400);
      }
      const environment = String(env.CFW_ENV || 'dev');
      const namespace = String(body && body.namespace || '').trim();
      const applyAll = String(request.headers.get('x-admin-confirm') || '') === 'prune-all';
      if (environment !== 'production' && !namespace && body && body.dryRun === false && !applyAll) {
        return json({ ok: false, error: 'namespace required for non-production apply; use x-admin-confirm: prune-all to override' }, 400);
      }
      const payload = JSON.stringify({ before: cutoff, dryRun: body && body.dryRun !== false, namespace });
      const headers = { 'content-type': 'application/json', 'x-internal-admin': expected };
      // 同 /admin/reset：三个 namespace 都按实例清单扇出，否则分片上的暂存永远留着而响应报成功。
      const router = await routerTargets(env);
      const targets = [];
      for (const name of router.names) {
        targets.push({ kind: 'registry', promise: env.REGISTRY.get(env.REGISTRY.idFromName(name)).fetch(new Request('https://internal/registry/prune', { method: 'POST', headers, body: payload })) });
        targets.push({ kind: 'signal', promise: env.SIGNAL.get(env.SIGNAL.idFromName(name)).fetch(new Request('https://internal/signal/prune', { method: 'POST', headers, body: payload })) });
        targets.push({ kind: 'relay', promise: env.RELAY.get(env.RELAY.idFromName(name)).fetch(new Request('https://internal/relay/prune', { method: 'POST', headers, body: payload })) });
      }
      const detail = await Promise.all(targets.map(async target => ({ kind: target.kind, data: await (await target.promise).json() })));
      const totals = { registry: 0, signal: 0, relay: 0 };
      for (const item of detail) totals[item.kind] += Number(item.data.deleted || 0);
      return json({
        ok: detail.every(item => item.data && item.data.ok),
        environment, cutoff, namespace: namespace || null,
        dryRun: body && body.dryRun !== false,
        deleted: totals,
        shards: { registry: router.names.length, signal: router.names.length, relay: router.names.length },
        instances: router.names, ranksSource: router.source, authoritativeRanks: router.source === 'admin',
        results: detail.map(item => ({ kind: item.kind, ...item.data }))
      });
    }

    // 只读与受控管理面（G4-K03 / G4-K07）。
    // 全部 /admin/* 端点一律过 x-admin-token + 内部令牌，不挂在 /registry/* 公共分发支路上，
    // 且每次管理调用落一条不含令牌明文与完整 IP 的审计事件。
    if (path === '/admin/cluster' && request.method === 'GET') {
      const denied = requireExternalAdmin(request, env);
      if (denied) return denied;
      if (!env.ADMIN) return json({ ok: false, error: 'AdminDO is not bound in this deployment' }, 503);
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const upstream = await admin.fetch(new Request('https://internal/admin/cluster', {
        method: 'GET',
        headers: internalHeaders(env)
      }));
      const data = await upstream.json().catch(() => null);
      if (upstream.status !== 200 || !data || data.ok !== true) {
        await recordAdminAudit(env, request, { action: 'cluster.read', status: upstream.status, ok: false });
        return json(data || { ok: false, error: 'cluster status unavailable' }, upstream.status);
      }
      // 补齐每台实际占用与余量（从各台 RegistryDO 取摘要，容错降级为 null）
      let totalUsers = 0;
      let countsAvailable = true;
      const enriched = await Promise.all((data.servers || []).map(async server => {
        try {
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
        } catch { /* 单台不可达不拖垮整个集群视图 */ }
        countsAvailable = false;
        return { ...server, used: null, remaining: null };
      }));
      data.servers = enriched;
      data.totalUsers = countsAvailable ? totalUsers : null;
      // 顺路把各分片真实人数同步回中心池化器，并触发低水位 full 分片自动回池。
      const loadUpdates = enriched
        .filter(s => Number.isInteger(s.used))
        .map(s => ({ rank: s.rank, used: s.used }));
      if (loadUpdates.length) {
        const syncRes = await admin.fetch(new Request('https://internal/admin/sync-load', {
          method: 'POST',
          headers: internalHeaders(env),
          body: JSON.stringify({ updates: loadUpdates })
        }));
        const syncData = await syncRes.json().catch(() => null);
        if (syncData && Array.isArray(syncData.reopened) && syncData.reopened.length) {
          for (const s of data.servers) {
            if (syncData.reopened.includes(s.rank)) {
              s.status = 'active';
              s.fullAt = null;
            }
          }
          data.reopenedRanks = syncData.reopened;
        }
      }
      await recordAdminAudit(env, request, { action: 'cluster.read', status: 200, ok: true });
      return json(data, 200);
    }

    if (path === '/admin/cluster' && request.method === 'POST') {
      const denied = requireExternalAdmin(request, env);
      if (denied) return denied;
      if (!env.ADMIN) return json({ ok: false, error: 'AdminDO is not bound in this deployment' }, 503);
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const action = String(body && body.action || '').trim();
      if (action !== 'join' && action !== 'seal') {
        await recordAdminAudit(env, request, { action: 'cluster.write', status: 400, ok: false });
        return json({ ok: false, error: 'action must be join or seal' }, 400);
      }
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const upstream = await admin.fetch(new Request(`https://internal/admin/cluster/${action}`, {
        method: 'POST',
        headers: internalHeaders(env),
        body: JSON.stringify(body.rank === undefined ? {} : { rank: body.rank })
      }));
      const data = await upstream.json().catch(() => ({ ok: false, error: 'cluster update failed' }));
      await recordAdminAudit(env, request, {
        action: `cluster.${action}`,
        targetRank: (data && data.rank) || body.rank || null,
        status: upstream.status,
        ok: upstream.status === 200 && !!data.ok
      });
      return json(data, upstream.status);
    }

    if (path.startsWith('/admin/server/') && request.method === 'GET') {
      const denied = requireExternalAdmin(request, env);
      if (denied) return denied;
      const rawRank = path.slice('/admin/server/'.length);
      if (!/^[1-9]\d*$/.test(rawRank)) return json({ ok: false, error: 'rank must be a positive integer' }, 400);
      const rank = Number(rawRank);
      if (!Number.isInteger(rank) || rank > MAX_SERVER_NUMBER) {
        return json({ ok: false, error: 'rank exceeds the current route-id width', rank, max: MAX_SERVER_NUMBER }, 400);
      }
      const reg = env.REGISTRY.get(env.REGISTRY.idFromName('user-' + rank));
      const upstream = await reg.fetch(new Request('https://internal/registry/admin-accounts', {
        method: 'GET',
        headers: internalHeaders(env)
      }));
      const data = await upstream.json().catch(() => ({ ok: false, error: 'server accounts unavailable' }));
      await recordAdminAudit(env, request, {
        action: 'server.accounts',
        targetRank: rank,
        status: upstream.status,
        ok: upstream.status === 200 && !!data.ok
      });
      return json(data, upstream.status);
    }

    if (path === '/admin/quota' && request.method === 'GET') {
      const denied = requireExternalAdmin(request, env);
      if (denied) return denied;
      if (!env.ADMIN) return json({ ok: false, error: 'AdminDO is not bound in this deployment' }, 503);
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const upstream = await admin.fetch(new Request('https://internal/admin/quota', {
        method: 'GET',
        headers: internalHeaders(env)
      }));
      const data = await upstream.json().catch(() => ({ ok: false, error: 'quota unavailable' }));
      await recordAdminAudit(env, request, { action: 'quota.read', status: upstream.status, ok: upstream.status === 200 && !!data.ok });
      return json(data, upstream.status);
    }

    if (path === '/admin/quota' && request.method === 'POST') {
      const denied = requireExternalAdmin(request, env);
      if (denied) return denied;
      if (!env.ADMIN) return json({ ok: false, error: 'AdminDO is not bound in this deployment' }, 503);
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const upstream = await admin.fetch(new Request('https://internal/admin/quota', {
        method: 'POST',
        headers: internalHeaders(env),
        body: JSON.stringify(body || {})
      }));
      const data = await upstream.json().catch(() => ({ ok: false, error: 'quota update failed' }));
      await recordAdminAudit(env, request, { action: 'quota.write', status: upstream.status, ok: upstream.status === 200 && !!data.ok });
      return json(data, upstream.status);
    }

    if (path === '/admin/lock' && request.method === 'POST') {
      const denied = requireExternalAdmin(request, env);
      if (denied) return denied;
      if (!env.ADMIN) return json({ ok: false, error: 'AdminDO is not bound in this deployment' }, 503);
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const upstream = await admin.fetch(new Request('https://internal/admin/lock', {
        method: 'POST',
        headers: internalHeaders(env),
        body: JSON.stringify(body || {})
      }));
      const data = await upstream.json().catch(() => ({ ok: false, error: 'lock update failed' }));
      await recordAdminAudit(env, request, { action: 'lock.write', status: upstream.status, ok: upstream.status === 200 && !!data.ok });
      return json(data, upstream.status);
    }

    if (path === '/admin/diagnostics' && request.method === 'GET') {
      const denied = requireExternalAdmin(request, env);
      if (denied) return denied;
      const modsState = await getEnabledPluginsState(env).catch(() => ({}));
      const report = await buildAdminDiagnostics(env, {
        runtime: detectServerRuntime(env),
        version: SERVER_VERSION,
        modsState
      });
      await recordAdminAudit(env, request, { action: 'admin.diagnostics', status: 200, ok: true });
      return json(report, 200);
    }

    if (path === '/admin/audit' && request.method === 'GET') {
      const denied = requireExternalAdmin(request, env);
      if (denied) return denied;
      if (!env.ADMIN) return json({ ok: false, error: 'AdminDO is not bound in this deployment' }, 503);
      const url = new URL(request.url);
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const upstream = await admin.fetch(new Request('https://internal/admin/audit' + url.search, {
        method: 'GET',
        headers: internalHeaders(env)
      }));
      const data = await upstream.json().catch(() => ({ ok: false, error: 'audit unavailable' }));
      return json(data, upstream.status);
    }

    // 破坏性管理子路由不走公共分发。此前 /registry、/signal、/relay 的首段分发会把任意子路径
    // 原样转给 DO，于是 POST /registry/reset 无需令牌就能清空整个注册表（/admin/* 的校验被完全绕过）。
    // 用 404 而不是 401，避免把管理面的存在性告诉外部探测者。
    if (/\/(reset|prune)$/.test(path)) {
      return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
    }
    if (/\/(admin-accounts|push-wake-targets)$/.test(path)) {
      return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
    }
    if (/\/kick$/.test(path)) {
      return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
    }

    // 空核挂件模式守卫（CFW_CORE_MODE=shell）：不提供会话/聊天/注册/信令/中继，仅维持框架、评分板与挂件运行。
    if (
      isShellCore(env)
      && (path.startsWith('/registry/') || path.startsWith('/signal/') || path.startsWith('/relay/') || path === '/mux/ws')
    ) {
      return shellCoreBlockedResponse();
    }

    // 真实套接字在线态批量查询（跨分片按 routingInstanceFor 扇出至对应 RelayDO）
    if (path === '/relay/presence' && request.method === 'POST') {
      return await handleRelayPresence(request, env);
    }

    // 鉴权后的动态 ICE / TURN 凭证下发（支持 4G/5G 对称 NAT 穿透）
    if (path === '/relay/ice' && request.method === 'GET') {
      return await handleRelayIce(request, env);
    }

    // 核心无状态盲扇出（POST /relay/fanout & POST /signal/fanout，在通用路由器前精确拦截）
    if ((path === '/relay/fanout' || path === '/signal/fanout') && request.method === 'POST') {
      const kind = path.startsWith('/signal/') ? 'signal' : 'relay';
      return await handleFanout(kind, request, env, ctx);
    }

    // 单连接双通道复用 WebSocket（Linux Node 专属，Cloudflare Workers 自动返回 501 触发客户端回退）
    if (path === '/mux/ws') {
      return await handleMuxWs(request, env);
    }

    // 信令与中继按台分片（K04a）。注册表仍以昵称/fp 寻址的入口尚未切换，详见 docs/protocol-schema.md。
    if (path.startsWith('/signal/') || path.startsWith('/relay/')) {
      const kind = path.split('/')[1];
      const ns = kind === 'signal' ? env.SIGNAL : env.RELAY;
      const route = await routeForRouter(kind, request, env);
      if (route.response) return route.response;
      if (route.error) {
        if (route.reason === 'recipient-renumbered') return expiredAliasResponse(route.previousCode);
        return json({ ok: false, error: route.error, kind }, route.status || 400);
      }
      if (route.needsBody) {
        const withBody = await routeForRouterBody(kind, request, route.sub, env);
        if (withBody.response) return withBody.response;
        if (withBody.error) {
          if (withBody.reason === 'recipient-renumbered') return expiredAliasResponse(withBody.previousCode);
          return json({ ok: false, error: withBody.error, kind }, withBody.status || 400);
        }
        if (route.sub === '/send' && withBody.targetCode && withBody.payload) {
          const forwarded = await maybeForwardClusterDelivery(env, {
            kind,
            subPath: route.sub,
            targetCode: withBody.targetCode,
            payload: withBody.payload
          });
          const upstream = forwarded || await ns.get(ns.idFromName(withBody.id)).fetch(withBody.request);
          if (upstream.status === 200 && !isEphemeralWakeData(withBody.payload.data)) {
            const text = await upstream.text();
            let resJson = null;
            try { resJson = JSON.parse(text); } catch { /* ignore */ }
            if (resJson && resJson.ok !== false && resJson.delivered === false && (kind === 'relay' || resJson.stashed === true)) {
              schedulePushWake(ctx, env, {
                targetCode: withBody.targetCode,
                targetDeviceId: withBody.payload.toDeviceId || null,
                sourceDeviceId: withBody.payload.fromDeviceId || null
              });
            }
            return new Response(text, { status: upstream.status, headers: upstream.headers });
          }
          return upstream;
        }
        return ns.get(ns.idFromName(withBody.id)).fetch(withBody.request);
      }
      return ns.get(ns.idFromName(route.id)).fetch(route.request || request);
    }

    if (path.split('/')[1] !== 'registry') {
      return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
    }
    // 取云端昵称与取消自举必须过昵称锁（G4-K05）。这两条是集群里唯一能回答
    // 「这个名字有没有主」的地方，所以不走下面的公共转发——绕过锁就等于没有锁。
    if (path === '/registry/bootstrap' && request.method === 'POST') return await bootstrapWithLock(request, env);
    if (path === '/registry/unbootstrap' && request.method === 'POST') return await unbootstrapAndRelease(request, env);

    // 注册表按台分片（G4-K04b）：按 code 的路由在上面两条编排里已经做过，这里覆盖其余路径。
    // login/search/verify 仍按昵称或 fp 寻址，只能先留给旧实例——它们是 K06 的内容，
    // 现在改会把「查不到新账号」伪装成「账号不存在」。
    return await routeRegistryRequest(request, env);
    } catch (err) {
      // 顶层兜底：未预期异常统一成 JSON 500 + 短 reqId，不泄露堆栈/敏感信息给客户端。
      try { console.error('[cfw] unhandled request error', reqId, err && err.message); } catch { /* ignore */ }
      return json({ ok: false, error: 'internal_error', reqId }, 500);
    }
  },

  async scheduled(event, env, ctx) {
    const task = (async () => {
      const out = { trustProbes: null, scoreboardProbes: null, modJobs: null };
      try {
        if (!(hasModule(env, 'trust-wall') && !(await isSystemModEnabled(env, 'trust-wall')))) {
          out.trustProbes = await runScheduledTrustProbes(env);
        }
      } catch { /* isolated */ }
      try {
        if (hasModule(env, 'center')) {
          out.scoreboardProbes = await probeScoreboardEndpoints(env);
        }
      } catch { /* isolated */ }
      try {
        out.modJobs = await runScheduledModJobs(env, { adminOps: createAdminOps(env) });
      } catch { /* isolated */ }
      return out;
    })().catch(() => null);
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(task);
    else await task;
  }
};

