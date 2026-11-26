# chat for world · 威胁模型与安全防线清单（G4-C09）

> 本文档对应 `stage-plan.md` 任务 `G4-C09`，对照当前已上线代码（截至建构 145）逐项列明攻击面、已落地防线与残余边界。

| 威胁类别 | 典型攻击路径 | 已落地防线（代码位置） | 残余风险与后续对策 |
|---|---|---|---|
| **1. 身份冒用与越权发送** | 攻击者拿到他人路由号，伪造 `/ws`、`/send`、`/notify-add`、`/bootstrap` | `server/src/auth.js` + `worker.js`：`X25519 Challenge-Response` 密钥持有证明 + 12h 无状态 HMAC-SHA256 Session Token；跨账号冒充 403 且零 DO 调用；生产缺 `SESSION_SECRET` fail-closed 503 | 需定期轮换 `SESSION_SECRET`（轮换后客户端自动重新握手无感恢复） |
| **2. 重放攻击** | 截获 `/auth/verify` 证明或历史信令重放 | `RegistryDO` 挑战 60s 过期且严格单次消费（重放 401）；E2E 消息使用随机 12B IV AES-256-GCM | 应用层消息可按需追加滑动窗口序号防重放 |
| **3. 12 位身份码凭证与验证码爆破** | 枚举加好友验证码或 12 位 `CFW` 身份码凭证 | `server/src/auth.js`：GF(32) 校验位在边缘 400 零 DO 调用拦截错字；IP + 昵称双维度连续失败 5 次指数冷却锁定（成功只清昵称不清 IP）；`/verify` 与 `/notify-add` 强制昵称入口（裸 `fp`/路由号 400 零 DO 调用）+ 目标台 30 次/分限流 | 分布式代理池低速扫描需结合 Cloudflare WAF 规则 |
| **4. P2P 暴露真实 IP（隐私泄露）** | 陌生人在云端加好友后通过 WebRTC ICE 探测对方真实 IP | 建构 139 `peerAllowP2P` 硬门禁：云端联系人默认严格禁 P2P（不建 `RTCPeerConnection`、不收集 ICE、丢弃非本地授权 SDP/ICE），仅升入「本地账户」的信任好友启用 P2P 直连 | 需在真机多场景持续回归确认零 ICE 泄漏 |
| **5. 中继与附件资源耗尽** | 恶意大包或海量连接耗尽免费 Worker/DO 配额 | `RelayDO` 单帧限长、离线暂存上限与 TTL 清理；`AdminDO` 每日注册配额 + 50%/75%/90% 分级告警（`G4-C04`）+ 紧急锁库（`/admin/lock`）；跨集群 `/relay/forward` 严禁 `stash()` | 公开 Beta 后接入 Cloudflare Analytics 自动化告警推送 |
| **6. 管理面泄露与误删** | 外部调用 `/reset`、`/prune` 或读取用户凭证明文 | 公共分发封堵 `/(reset\|prune)$`（404）；管理面需 `x-admin-token`；生产重置需显式 `x-admin-confirm: reset-production`；服务端仅存加盐哈希不存明文凭证；审计日志仅落截断 SHA-256 `ipHash` | `ADMIN_RESET_TOKEN` 仅存于仓库外 `~/.cfw-keys/` |
| **7. 设备丢失与本地数据泄露** | 手机/电脑遗失导致私钥或历史消息暴露 | Windows 使用 Electron `safeStorage`（DPAPI）加密；Android 使用 `AndroidKeyStore` AES-GCM 硬件密钥槽；本地密码永不上传服务器，离线迁移包采用 PBKDF2-SHA256 (210k) + AES-256-GCM；支持远程撤销设备槽位（2+2 上限） | 设备未设系统锁屏时存在物理接触风险，依赖 OS 级锁屏 |
| **8. 跨服务器 `pub` 关联** | 两个共谋服务器比对同一用户的 X25519 `pub` 关联马甲 | 当前同一本地身份跨服共享 X25519 `pub`（便于统一好友 `fp`）；不同服务器使用独立云端昵称、路由号与 12 位身份码凭证 | 高隐私需求用户可通过 `G3-I06` 本机多本地账户生成完全独立的密钥对与 `fp` 彻底隔离 |
