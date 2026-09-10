# 云端入口限流规范

本规范对应 G4-C02。限流只保护 Cloudflare Worker 和 Durable Object 的注册、发现、信令与中继入口，不改变产品边界：服务器仍不保存文字消息、文件本体或空间正文。

## 状态与范围

当前状态为：**局部验证**。

- 已写入 `server/src/dos.js`：RegistryDO、SignalDO、RelayDO 的入口限流。
- 已写入 `server/src/worker.js`：`/signal/notify-add` 的边缘限流，覆盖外部请求在进入内部 DO 前的来源地址。
- 已在本地 Wrangler 验证：正常身份请求返回 200；同一来源连续触发登录阈值后返回 429，并带 `Retry-After` 秒数。
- 这不是全局 DDoS 防护，也不是跨 Durable Object 实例的精确计费统计。生产环境仍需结合 Cloudflare WAF、Analytics/告警和部署环境分别校准阈值。

## 当前窗口

窗口为每个 Worker/DO 实例内的固定一分钟窗口。每个桶最多保存 2048 个键；新桶创建时会清理过期项，并在仍超限时淘汰最早的桶，避免恶意输入无限扩大内存。

| 入口 | 默认上限 | 组合维度 |
| --- | ---: | --- |
| `/registry/identity` | 10 次/分钟 | IP、身份指纹（有则加） |
| `/registry/login` | 12 次/分钟 | IP、昵称 |
| `/registry/bootstrap`、`/unbootstrap` | 30 次/分钟 | IP、身份码、昵称 |
| `/registry/heartbeat` | 120 次/分钟 | IP、身份码 |
| `/registry/search` | 60 次/分钟 | IP、完整昵称 |
| `/registry/verify` | 30 次/分钟 | IP、身份指纹 |
| `/signal/notify-add` | 30 次/分钟 | 边缘 IP、发起身份、目标身份 |
| `/signal/ws`、`/relay/ws` Upgrade | 20 次/分钟 | IP、身份码 |
| `/signal/send`、`/relay/send` | 120 次/分钟 | IP、from、to |

组合维度表示任意一个维度达到阈值都会拒绝请求；它不能替代验证码失败次数的永久封禁。管理员 `/admin/*` 仍由 Secret 认证和生产环境二次确认保护，未纳入普通用户桶。

## 客户端约定

服务端超限返回 HTTP `429`、JSON `error: "rate limited"`、`scope` 和 `retryAfter`，并设置 `Retry-After` 响应头。客户端应按该秒数退避，不能立即循环重试；心跳和 WebSocket 重连还必须遵守本地指数退避，避免自身重连放大云端用量。

## 发布前复核

1. 在 dev、staging、production 分别用脱敏压测触发每个入口，确认阈值和业务峰值不冲突。
2. 将 429、WebSocket Upgrade、内部 DO 调用和管理员操作接入 Analytics，区分客户端重连放大与外部访问。
3. 为生产阈值建立变更记录；调高阈值必须同时检查 Cloudflare 配额和异常流量告警。
4. G4-C02 只有在这些报告和生产规则完成后，才能从“局部验证”提升为“双设备通过”前的云端出口证据；当前不要写成“可发布”。
