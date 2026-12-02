# 云端入口限流规范

本规范对应 G4-C02。限流只保护 Cloudflare Worker 和 Durable Object 的注册、发现、信令与中继入口，不改变产品边界：服务器仍不保存文字消息、文件本体或空间正文。

## 状态与范围

当前状态为：**局部验证**。

- 已写入 `server/src/dos.js`：RegistryDO、SignalDO、RelayDO 的入口限流。
- 已写入 `server/src/worker.js`：`/signal/notify-add` 的边缘限流，覆盖外部请求在进入内部 DO 前的来源地址。
- 已在本地 Wrangler 验证：正常身份请求返回 200；同一来源连续触发登录阈值后返回 429，并带 `Retry-After` 秒数。
- 已由 `scripts/test-server-hardening.mjs` 固化为可失败门禁（并接入 `scripts/preflight.ps1`）：限流桶、管理路由可达性、连接槽位抢占三项均有负向断言。2026-09-30 的变异检查确认逐条撤掉修复时对应门禁全部转红。
- 这不是全局 DDoS 防护，也不是跨 Durable Object 实例的精确计费统计。生产环境仍需结合 Cloudflare WAF、Analytics/告警和部署环境分别校准阈值。
- 分片后限流桶的口径会变化：`rateBuckets` 是 DO 实例内存态，一旦按路由号分片，**身份级配额仍然精确**（同一身份永远落在同一分片），但 **IP 级配额会被分片数放大**。因此 IP 级上限应在 Cloudflare 边缘（WAF 速率规则）实现，不要指望 DO 内存桶给出全局答案。

## 当前窗口

窗口为每个 Worker/DO 实例内的固定一分钟窗口。每个桶最多保存 2048 个键；新桶创建时会清理过期项，并在仍超限时淘汰最早的桶，避免恶意输入无限扩大内存。

| 入口 | 默认上限 | 组合维度 |
| --- | ---: | --- |
| `/registry/identity` | 10 次/分钟 | IP、身份指纹（有则加） |
| `/registry/login` | 12 次/分钟 | IP、昵称 |
| `/registry/bootstrap`、`/unbootstrap` | 30 次/分钟 | IP、路由号、昵称（**边缘 Worker 与注册表 DO 两层同数值**，见下方说明） |
| `/registry/heartbeat` | 120 次/分钟 | IP、路由号 |
| `/registry/search` | 60 次/分钟 | IP、完整昵称 |
| `/registry/verify` | 30 次/分钟 | IP、身份指纹 |
| `/signal/notify-add` | 30 次/分钟 | 边缘 IP、发起身份、目标身份 |
| `/signal/ws`、`/relay/ws` Upgrade | 20 次/分钟 | IP、路由号 |
| `/signal/send`、`/relay/send` | 120 次/分钟 | IP、from、to |

组合维度表示任意一个维度达到阈值都会拒绝请求；它不能替代验证码失败次数的永久封禁。管理员 `/admin/*` 由 Secret 认证和生产环境二次确认保护，未纳入普通用户桶。

**`/registry/bootstrap` 与 `/unbootstrap` 是双层限流**（G4-K05 起）：这两条要过昵称唯一性锁，Worker 在**问锁之前**就已经打了数次内部调用（回查账号是否存在、回查老索引、claim/commit/release）。注册表 DO 自己的桶发生在转发之后，管不到这一段，所以 Worker 另设一道同数值的边缘桶（IP + 路由号 + 昵称）把它们挡在前面。数值刻意指同而不是取半：外层的作用只是**消除放大面**，不额外收紧用户能做的事，两层用同一个上限，用户看到的行为仍然由表格里这一行决定。要放宽本项时**必须同时改两处**，只改 DO 那一层会让外层先撞——表现为「文档说 60，实际 30」，而那种不一致比设得低更难查。

## 管理路由的可达性（2026-09-30 建构 104 补）

限流不能保护一条本来就不该对外可达的路由。审计发现 `worker.js` 的公共分发按首段路径（`/registry`、`/signal`、`/relay`）原样转发任意子路径，而 DO 自身带有 `/reset` 与 `/prune` 子路由，于是 `POST /registry/reset` 曾可**在无凭据的情况下清空整个注册表**——`/admin/reset` 上的令牌校验被完全绕过。现分两层封堵：

- Worker 公共分发对 `/(reset|prune)$` 一律返回 404（用 404 而非 401，避免向外部探测者确认管理面存在）。
- DO 侧 `internalAdminGuard` 只接受携带 `x-internal-admin` 且值等于 `ADMIN_RESET_TOKEN` 的内部调用；该值是 Cloudflare Secret，客户端与浏览器永远拿不到。

因此 `/reset`、`/prune` 不在上表中，也不受普通用户桶约束——它们从公共面根本不可达。

## 连接槽位与顶替（2026-09-30 建构 104 补）

`/ws` 的 20 次/分钟桶限制的是**建立频率**。同槽位（`code|deviceId`）的语义是**新连接无条件顶替旧连接**：旧连接收到 Close `1000 replaced`，不返回 `409`——半开旧连接（移动端切网、代理中断、`socket.destroy`）若被 `409` 拒绝，合法重连会在 90 秒 stale 宽限期内一直自锁，所以这里刻意不做抢占拒绝。活性由服务端每 20 秒主动 `ping()`、`pong`/入站消息刷新 `lastSeen` 维持；连续 90 秒无任何活动才由 `sweepStale` 判死并 `close(1000, 'stale')` 清理，空闲但健康的连接不会被误判为死。

> 实现位置：`server/src/dos.js` 的 `RouterDO.attachWebSocket`（顶替 + 重连后 `flushPending`）与 `sweepStale`（20s / 90s 常量）。若将来要改成 `409` 抢占拒绝，必须同时处理半开连接的宽限接管，否则移动端重连会自锁。

这条只是**降低**了无认证连接的危害，不等于认证存在：只要知道他人身份码，仍然可以建立自己的连接并接收定向到该码的信令。真正的密钥持有证明见 `plan.md` G4-C10 与 §14.1。

## 客户端约定

服务端超限返回 HTTP `429`、JSON `error: "rate limited"`、`scope` 和 `retryAfter`，并设置 `Retry-After` 响应头。客户端应按该秒数退避，不能立即循环重试；心跳和 WebSocket 重连还必须遵守本地指数退避，避免自身重连放大云端用量。

## 发布前复核

1. 在 dev、staging、production 分别用脱敏压测触发每个入口，确认阈值和业务峰值不冲突。
2. 将 429、WebSocket Upgrade、内部 DO 调用和管理员操作接入 Analytics，区分客户端重连放大与外部访问。
3. 为生产阈值建立变更记录；调高阈值必须同时检查 Cloudflare 配额和异常流量告警。
4. G4-C02 只有在这些报告和生产规则完成后，才能从“局部验证”提升为“双设备通过”前的云端出口证据；当前不要写成“可发布”。
