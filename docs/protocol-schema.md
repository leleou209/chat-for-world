# Chat for World · 协议与数据模型基线

> 版本：Protocol v2 · 2026-12-02
>
> 这是认证、加密与连接槽位语义收口后的可检查基线，与 `SECURITY.md` 的已实现防线一致。示例中的 `protocolVersion` 数值沿用线上实现（当前为 1）；v2 是文档基线收口而非线格式升号。历史 G0 审计问题归档见 `docs/issues.md`，最新安全基线以 `SECURITY.md` 为准。

## 1. 公共约束

- 所有客户端到客户端的正文都在端侧加密；服务器只接触路由字段和密文 envelope。
- `protocolVersion` 必须存在且为正整数；未知版本必须拒绝或走明确的兼容分支。
- `id` 在发送方本地唯一且幂等；重复收到同一 `id` 不得重复落库或重复通知。
- 时间字段使用 Unix 毫秒；服务器时间只用于在线 TTL 和审计，不作为消息正文时间的唯一来源。
- 入站数据必须校验类型、长度、序号、总数、来源指纹和目标设备。
- 破坏性管理子路由（`/reset`、`/prune`）**不属于对外协议面**：Worker 的公共分发对 `/(reset|prune)$` 返回 404，DO 侧只接受带内部令牌的调用。对外只有 `/admin/reset`、`/admin/prune` 两条受 Secret 保护的路径。详见 `docs/rate-limits.md`。
- 同一 `code|deviceId` 的信令/中继 WebSocket 槽位**无条件顶替**：同槽位的新连接直接接管登记位，旧连接收到 Close `1000 replaced`，不再返回 `409`——半开旧连接若占住槽位，会把合法重连挡在 90 秒 stale 宽限期外形成自锁。活性由服务端每 20 秒主动 ping/pong 与入站消息维持，连续 90 秒无活动才判死清理；客户端断线即重连，无需按 `Retry-After` 退避。
- **认证已落地（v2）**：客户端先用 `/registry/auth/challenge` 取随机挑战，再以 X25519 Challenge-Response 证明自己持有与该路由号绑定的私钥；`/registry/auth/verify` 校验通过后签发 **12 小时无状态 Session Token**（HMAC 签名，载荷含 `code`/`fp`/`deviceId`）。`/signal/ws`、`/relay/ws`、`/mux/ws`、`/send` 及多数 `/registry/*` 业务端点必须出示该 Token；`/registry/identity` 铸造与 `/auth/*` 握手本身除外（前者凭 fp/恢复凭证，后者就是取证入口）。Token 不具备密码学吊销能力，设备泄露时走撤销/换本地账号路径。
- **`code` 对客户端始终是不透明字符串**，但服务端自 K04a 起会按它的**长度**决定投到哪个实例：`n+6` 形式的集群码投该台的分片，恰好 6 位的老码投分片前的 `global` 实例。这条**不是**给客户端的分支条件——客户端不许按码长做任何判断，也不存在「老码会被拒然后引导重新注册」这种流程。仅两种对外可见的新增后果：畸形/越界的 `code` 或 `to` 得 `400`（服务端此时不会启动任何 DO 实例），加好友通知的目标码定位不到实例时 Worker 返回 `502`。规则住在 `server/src/shard.js`。
- **`/registry/identity` 新增一个可选请求字段 `code`**（G4-K04b，第八轮裁决）：客户端手里同时有 fp 与路由号（两者存在同一个本地存档里），带上就按它自路由到归属那一台；**不带 `code` 就等于「首次铸造」**，由服务端分配台号并发放 `n+6` 路由号。响应形状不变（多回一个 `rank`）。这是**加法而非破坏**：旧客户端不带 `code` 时行为与今天一致（走铸造），但**旧客户端不会被误当成老账号的找回**——那条路要求它出示自己存过的 `code`。新增对外可见结果：`507 {ok:false, reason:'server-full'}` 只在服务端内部换台过程中出现，Worker 会替你换一台，**正常情况下客户端看不到**；若真收到 507，说明整集群都取不到可用台，应当退避重试而不是提示用户名字被占。
- **新发放的路由号是纯数字 `n+6`（无空格）**，而分片之前的存量码是 `111 222` 这种**内部带空格**的 6 位串。两者在数值空间上不重叠（6 位解析不出服务器号），所以服务端靠长度分流、不需要判别表。对客户端的约束仍然是：`code` 是不透明字符串，**不得按长度做任何判断**，也不得假设显示时自带分组——新码的分组要由渲染层调 `displayRouteId` 得到，双端接入之前界面上是一串没有分组的数字（已登记的易用性欠账）。
- **云端昵称由一把集群级锁守门**（G4-K05 起），`/registry/bootstrap` 与 `/registry/unbootstrap` 的**请求与响应字段一字未改**：成功仍是 `200 {ok, nick, hasVc, online}`，重名仍是 `409 nick already in use`。变的只是「谁说了算」——从注册表自己的本机索引换成全集群的租约锁（claim → 写账号 → commit，失败则 release）。新增的失败都是服务端自身不可用，客户端应当**退避重试而不是提示用户改名**，否则会让人放弃一个其实空闲的名字：
  - `503 nickname lock is not bound` / `nickname lock unavailable`：锁或内部回查口不可达。唯一性检查 fail-closed，**不会**在问不到锁时照样放行注册。
  - `409 nick state changed, retry`：并发抢同一昵称时观察值失效，重试即可。
  - 给自己**已经持有**的显示名再自举一次是合法的（换设备重做验证码），不算重名。
- **内部专用、外部一律 401 或 404**：`/nick/*`（整把锁）在 Worker 公共分发上不可达（404），且 DO 自身每个端点都要内部令牌；`GET /registry/account` 与 `GET /registry/nick-owner` 是锁用来回查「这个路由号是否真的存在」「昵称在旧索引里归谁」的两条口，它们按 `code` 或昵称回 `nick`+`fp`，比公开面更宽，所以不靠公共分发兜底而在 DO 内**单独**再要一次内部令牌。

### 1.1 术语表（G4-K01，2026-09-30）

本项目「身份码」一词曾同时指两个不同的东西，是集群与认证设计反复出错的根源。本表是**权威映射**，其余文档与代码注释一律以此为准。

| 中文术语 | 标识符 | 形态 | 性质 | 承载它的协议字段 |
| --- | --- | --- | --- | --- |
| **路由号** | `routeId` | `<服务器号><6 位用户位>`，总长 `n+6`，如 `1 111 111` | **公开**路由地址，可交给任何人 | **`code` / `serverCode`（沿用旧字段名，见下）** |
| **身份码** | `credentialCode` | 12 位分组，如 `CFW7-3K9M-2QX4` | **私密**服务器登录凭证，服务器端凭证 = 云端昵称 + 身份码 | `credentialCode`（K08 新增，尚未实现） |
| **集群 / 逻辑服务器** | `cluster` | — | 一个逻辑大集体，昵称在此范围内全局唯一 | — |
| **台 / 服务器号 / rank** | `server` | 路由号高位 | 集群内的一个容量分片，硬上限 100 账号 | — |

**两个易混词必须分开读**：过去所有文档里「同一服务器昵称唯一」的「服务器」指**集群**；而「一台服务器最多 100 人」的「服务器」指**台**。凡新写文档应直接写「集群」或「台」，不再单独使用无定语的「服务器」。

**为什么协议字段还叫 `code`**：本项裁决是「换骨架、留词汇」。把 `code` 改名成 `routeId` 会同时波及双端约 190 处、服务端 65 处，还要迁移已存档的 `me.code` 与全部真机联测脚本——而它换来的只是名字好看，不解决任何行为问题。所以本表采取**声明式映射**：字段名 `code` 不变，其**语义**明确为路由号。K08 引入凭证时新增独立的 `credentialCode` 字段，届时两个标识在同一条报文里并存，名字冲突自然消解；是否在那一刻把 `code` 一并改名为 `routeId`，届时按真正的协议变更窗口一起做，不在本轮偷偷改。

**读旧文档的规矩**：`history.md` 及其早期归档 `docs/olddoc/history-2026-08-30-to-2026-10-21.md` 里 2026-09-30 之前凡写「身份码」处，指的均是今天的**路由号**。按项目倒带纪律，那些条目**不改写**——历史不改写当时事实，映射由本表承担。

## 2. 身份、设备与会话

```json
{
  "accountId": "sha256:<stable-local-account-id>",
  "deviceId": "win:<random-id> | android:<random-id>",
  "platform": "windows | android",
  "deviceLabel": "我的电脑 | 我的手机 | 用户自定义名称",
  "identityFp": "XX:XX:...",
  "x25519Pub": "base64url",
  "serverCode": "123 456",
  "protocolVersion": 1
}
```

同一 `accountId` 的设备槽位由服务端登记、客户端展示；每个平台最多两个槽位。注册、登录或心跳可以携带 `deviceId/platform/deviceLabel`，服务端提供 `GET /registry/devices?code=...`、`POST /registry/devices/rename` 和 `POST /registry/devices/revoke` 管理槽位。旧客户端不携带设备字段时仍按单身份兼容运行。认证经 `/registry/auth/challenge` + `/registry/auth/verify` 完成 X25519 Challenge-Response，签发 12 小时无状态 Session Token（绑定 `code`/`fp`/`deviceId`）；`/signal/ws`、`/relay/ws`、`/mux/ws`、`/send` 与多数 `/registry/*` 业务端点必须出示该 Token。Token 不具备密码学吊销能力，设备泄露走撤销/换本地账号路径。

## 3. 加密 envelope

```json
{
  "protocolVersion": 1,
  "id": "msg-or-transfer-id",
  "fromFp": "sender-fingerprint",
  "toFp": "receiver-fingerprint",
  "kind": "msg | chunk | control",
  "iv": "base64",
  "ct": "base64",
  "createdAt": 0
}
```

`iv` 只用于该 envelope 的 AES-GCM 随机 nonce；`ct` 包括认证标签。服务器不得解密、改写或持久化解密后的对象。

v2 起 1v1 消息、附件与音视频 call 信令共用 `shared/e2ee-envelope.js`：AAD 绑定发方/收方指纹、消息 ID 与时间戳（call 绑定 `callId`），对同一 IV 做 10 分钟重放窗口去重，离线补投允许 30 天时间窗与 15 分钟未来时钟漂移。群聊采用 PGP 风格单密文多信封（每成员独立密钥头），服务器只盲扇出密文；音视频信令以 `call-enc` 密文承载，不暴露明文 SDP/ICE。

## 4. 文字消息对象

```json
{
  "t": "msg",
  "id": "m:<sender-device-id>:<monotonic-seq>",
  "sessionId": "session-id",
  "text": "端侧明文，进入 envelope 前加密",
  "createdAt": 0,
  "receipt": "blocked | delivered | read"
}
```

UI 映射：`blocked` = `✓×`，`delivered` = `✓`，`read` = `✓✓`。服务端只可以暂存信令/好友通知的最小元数据，不可以替客户端保存 `text`。

## 5. 附件对象

```json
{
  "t": "attachment",
  "fileId": "f:<random-id>",
  "name": "example.png",
  "mime": "image/png",
  "size": 0,
  "thumbnail": { "mime": "image/jpeg", "size": 0, "sha256": "hex", "dataUrl": "data:image/jpeg;base64,…" },
  "totalChunks": 1,
  "chunkSize": 49152,
  "sha256": "hex",
  "createdAt": 0
}
```

`thumbnail.dataUrl` 是可选的、最多 180000 个字符的 JPEG/PNG 小图（优先使用约 24px / `< 1.5KB` 的极小占位图 `thumbDataUrl` 零延迟先显并附带可选原始宽高 `width` / `height` 与 `tiny: true` 以防布局塌陷），仅用于元数据到达后的即时预览；原图本体不放入普通消息历史。发送方和接收方通过 `fileId` 关联本地加密缓存。`chunk` 对象只能引用一个 `fileId`：

```json
{
  "t": "chunk",
  "fileId": "f:<random-id>",
  "seq": 0,
  "totalChunks": 1,
  "part": "base64"
}
```

普通消息中的 `id` 仍作为消息 ID 关联附件；附件头和每个分块使用 `fileId` 关联。接收端必须先校验 `0 <= seq < totalChunks`、块大小和总块数，再幂等写入；当前实现完成后重新计算文件级 SHA-256，块级 hash 仍是后续增强项。

接收端在收到同一附件头时，可以回报已经持久化的分块序号，帮助发送端在断线重试后跳过重复传输：

```json
{ "t": "attachment-resume", "fileId": "f:<random-id>", "totalChunks": 3, "received": [0, 2] }
```

`received` 只允许是 `0 <= seq < totalChunks` 的整数集合；发送端收到不匹配或非法回报时必须忽略并回退为全量发送。旧客户端不发送该控制对象时，发送端等待短超时后同样回退，不改变兼容性。该协商只传递分块序号，不传递附件正文，也不代表服务器保存了任何分块。

接收端完成本地缓存写入、文件大小和 SHA-256 校验后，必须向发送端回送一次确认：

```json
{ "t": "attachment-ack", "fileId": "f:<random-id>", "state": "complete", "sha256": "hex" }
```

发送端在收到该确认前保持任务为 `sending`；确认超时或收到失败状态时，任务回到本地队列并按退避策略重试。确认本身只证明对端已完成本地接收，不代表服务器保存了附件。

### 5.1 媒体按需拉取（attachment-pull）

附件 `kind` 取值为 `img | video | file`。`img` 和 `video` 属于媒体：发送方只在普通消息里附带元数据（含 `thumbnail` 缩略图），不主动推送分块；接收方自动接受缩略图并展示，点击缩略图后发送拉取请求，发送方收到后才把完整媒体按分块推送：

```json
{ "t": "attachment-pull", "fileId": "f:<random-id>" }
```

发送方本机没有该 `fileId` 的缓存时回送 `{ "t": "attachment-pull-miss", "fileId": "f:<random-id>" }`，接收方据此把消息标记为传输失败；发送方静默（离线或找不到消息）时，接收方以本地超时兜底并进入「等待态」：任务标记 `transferState: 'waiting'`，按 30s/60s/120s/300s 退避周期重发 `attachment-pull`，发送方上线（direct/relay 建立）后接收方立即重试，发送方应答即完成拉取。等待态在 UI 显示「等待对方上线后自动下载」，可手动取消（取消后回 `failed`，可再次点击重试）。`file`（普通大文件）不适用拉取语义，保持发送方直接分块推送。`attachment-pull` / `attachment-pull-miss` 只携带 `fileId`，不承载任何正文，也不经过服务器存储。

当前实现使用约 48 KB 字符块：直连发送在 DataChannel `bufferedAmount` 超过阈值时等待 drain，Relay 请求设置 10 秒超时并对可重试错误最多重试 3 次；移动恢复发送优先从本地 `Blob.slice()` 按块读取，只有在现有加密 envelope 边界编码为 Base64，旧 Data URL 源仍兼容。Windows 接收端已将每块以独立 AES-GCM 临时文件落盘，完成后按序解密合并到本地加密缓存，再校验大小和文件级 SHA-256；移动 WebView 新写入的附件分块已在 IndexedDB 使用二进制 `ArrayBuffer`，完成时以 `Blob` 组装并只在现有 UI 边界临时转换为 Data URL，旧 `part`/`dataUrl` 记录保持兼容，数据库级加密尚待 G3。桌面与移动网络层在创建接收任务前统一校验附件类型、名称、MIME、大小、分块参数、SHA-256、序号和 Base64 编码，拒绝不合规输入并进入错误回调；证据见 `scripts/test-attachment-schema.mjs` 和 `scripts/test-mobile-attachment-binary.mjs`。接收端在 5 分钟内未收齐分块会清理任务并报告超时，同时有仅用于无持久化回退路径的资源保护阈值（不构成产品层文件大小上限），收到附件头后会回送已落盘序号，完整缓存后回送 `attachment-ack`。断点续传协商已完成源码 wiring 局部验证，但断网/重启后的双设备恢复、流式大文件和移动端数据库加密仍属于 G1/G3 未闭合项。

## 6. 控制与回执

```json
{ "t": "receipt", "messageId": "...", "state": "delivered | read", "at": 0 }
{ "t": "transfer", "fileId": "...", "state": "queued | sending | receiving | paused | failed | complete", "seq": 0 }
```

`queued` 只存在本地，代表 `✓×`；`delivered/read` 由对端端侧回执确认。任何超时、重放、哈希不一致或目标设备不匹配都必须进入 `failed`，不得静默标记完成。

文字消息和附件元数据在发送端进入本地 outbox 后才尝试投递：队列项包含任务 `id`、类型、目标指纹、会话 ID、消息 ID、发送次数和下次尝试时间；直连或中继确认成功后删除队列项，失败则按退避时间重试，最长间隔 5 分钟。附件任务只保存 `fileId` 和元数据，附件本体继续留在本地加密缓存；同一目标默认串行发送，同时受“我的共享”本机全局槽位控制，用户可选择本机并发人数。该并发入口只调度本地任务，不代表服务器保存文件、远端队列公平性或双设备吞吐已经完成。outbox 不上传服务器，也不改变服务器“不保存文字离线正文”的边界。接收端按消息 `id` 去重，允许发送端在进程崩溃或重试后安全重发；附件分块接收确认与跨重启续传仍属于后续闭合项。

## 7. 版本与迁移

当前 B14 的 `img`、`fileData` 和大字段 `big` 只属于临时兼容格式；新消息路径已写入 `attachment` 元数据并通过独立分块发送。G1 迁移目标：

1. 读取旧消息时生成确定性的 `fileId`，不修改原消息正文。
2. 将仍存在的 Data URL 一次性写入本地附件缓存并记录 hash。
3. 新写入消息只保存附件元数据，历史 UI 通过 `fileId` 查询缓存。
4. 迁移失败保留原消息并显示“附件待恢复”，禁止静默丢弃。

本轮本地账本新增 `outbox` 字段（移动端存档版本由 2 升至 3，读取仍兼容版本 2）；outbox 保存待发送文字消息或附件任务的最小信息，附件正文不进入 JSON 存档，清退服务器登记不会删除本地队列。旧版本只含文字任务时可直接读取；未知任务类型必须丢弃，避免迁移出错。附件任务现在支持本地 `paused` 状态、继续、取消、失败重试和按块数节流进度反馈；取消是终态且不报送成功。断点续传协商已写入两端网络层，未收到对端回报时兼容回退全量发送；远端取消协议、断网/重启双设备证据和接收确认仍待 G1-F04/G2 验收。

发布清单 `release-manifest.json` 由离线 Ed25519 私钥签发，客户端内置发布公钥先验签、再对安装包做 SHA-256 校验，任何不匹配立即删除临时文件并阻断安装；纯本地模式不在启动时自动检查更新。
