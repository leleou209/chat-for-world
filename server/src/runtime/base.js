// chat for world · 服务端公共基础工具（双底座安全：零 node:* 静态导入）
//
// 这是下列横切逻辑在全仓的**唯一实现**，任何文件不得再写本地副本（避免「第二处能绕过的接缝」）：
//   - jsonResponse：统一 JSON 响应与 CORS 头；各调用方原有的头差异固化为 JSON_CORS 预设，行为逐字节兼容；
//   - internalHeaders：内部 DO 调用头（content-type + x-internal-admin）；
//   - fetchWithTimeout：带 AbortController 的超时 fetch；
//   - randomHex / timingSafeEqualStr：CSPRNG 十六进制串与常量时间字符串比较。
//
// 使用约定：调用方按自己的预设名复用（core/plugin/cluster/federation），新增预设必须显式登记，
// 不要在同文件内联一套头——那正是本文件要消灭的东西。

export const JSON_CORS = Object.freeze({
  // worker.js 公共面：允许 DELETE，暴露 retry-after
  core: Object.freeze({
    allowMethods: 'GET,POST,DELETE,OPTIONS',
    allowHeaders: 'content-type,authorization,x-admin-token',
    exposeHeaders: 'retry-after'
  }),
  // plugin-host.js：模块面，额外允许集群/邀请/邮箱/群组令牌头
  plugin: Object.freeze({
    allowMethods: 'GET,POST,OPTIONS',
    allowHeaders: 'content-type,authorization,x-admin-token,x-cluster-token,x-cfw-invite-code,x-cfw-email-ticket,x-group-token',
    exposeHeaders: 'retry-after'
  }),
  // cluster-runtime.js：跨核高速路，额外暴露 x-cfw-cluster-path
  cluster: Object.freeze({
    allowMethods: 'GET,POST,OPTIONS',
    allowHeaders: 'content-type,authorization,x-admin-token,x-cluster-token',
    exposeHeaders: 'retry-after,x-cfw-cluster-path'
  }),
  // federation.js：友邻面，无 expose 头
  federation: Object.freeze({
    allowMethods: 'GET,POST,OPTIONS',
    allowHeaders: 'content-type,authorization,x-admin-token,x-peer-from,x-federation-token',
    exposeHeaders: ''
  })
});

/**
 * 统一 JSON 响应。`cors` 传 JSON_CORS 的预设名，`extraHeaders` 覆盖/追加响应头。
 * 未列出的 CORS 键（如 federation 的 expose）保持缺失，和拆分前完全一致。
 */
export function jsonResponse(obj, status = 200, cors = 'core', extraHeaders = {}) {
  const preset = JSON_CORS[cors] || JSON_CORS.core;
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'access-control-allow-methods': preset.allowMethods,
    'access-control-allow-headers': preset.allowHeaders,
    ...extraHeaders
  };
  if (preset.exposeHeaders) headers['access-control-expose-headers'] = preset.exposeHeaders;
  return new Response(JSON.stringify(obj), { status, headers });
}

/** 内部 DO 调用头：只能携带内部管理令牌，客户端永远拿不到它。 */
export function internalHeaders(env) {
  return {
    'content-type': 'application/json; charset=utf-8',
    'x-internal-admin': String((env && env.ADMIN_RESET_TOKEN) || '')
  };
}

/** 带超时的 fetch；不支持 AbortController 的宿主退化为普通 fetch。 */
export async function fetchWithTimeout(url, init = {}, timeoutMs = 5000) {
  if (typeof AbortController !== 'function') return fetch(url, init);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** CSPRNG 十六进制串（默认 4 字节）。 */
export function randomHex(byteLen = 4) {
  const buf = new Uint8Array(byteLen);
  crypto.getRandomValues(buf);
  return [...buf].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** 常量时间字符串比较：长度不等直接 false，避免计时侧信道。 */
export function timingSafeEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
