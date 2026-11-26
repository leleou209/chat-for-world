# chat for world · 产品化阶段执行计划

> 本文件是 `plan.md` 的执行细则。`plan.md` 负责当前路线、阶段出口和产品边界；本文件负责可执行任务、依赖关系、验收证据、回滚条件和阶段状态。
> 当前产品阶段：**可联机早期 Alpha**。本计划不把“代码存在”写成“产品完成”，不以同机双实例替代真实双设备验收。

## 0. 使用规则

### 0.1 状态定义

| 状态 | 允许表达的事实 | 必备证据 |
| --- | --- | --- |
| **未开始** | 尚未进入实现或验证 | 只有任务描述和依赖 |
| **已写代码** | 代码、配置或文档已经落地 | 文件路径、提交号、变更说明 |
| **局部验证** | 单端、接口、构建、同机隔离或 Playwright 通过 | 命令、日志、截图或报告 |
| **双设备通过** | 两台相互独立的真实设备完成正向、失败和恢复路径 | 设备/网络/时间/日志/结果记录 |
| **可发布** | 双设备通过，干净环境可安装、升级、恢复，且无 P0/P1 | 签名或可复现产物、SHA-256、回滚记录 |

“未开始”是排期状态，不是成熟度等级；任务没有证据时不得写“完成”。任务状态以本文件和 `plan.md` 最新审计为准，历史事实以 `history.md` 为准。

### 0.2 每项任务的完成条件

一个任务只有同时满足以下条件，才可从“已写代码”提升到“局部验证”：

1. 实现已落在规定目录，未把临时产物或密钥加入仓库。
2. 有最小自动检查或手工复现步骤。
3. 有失败路径和错误提示，不只验证成功路径。
4. 更新相关 README、协议或数据迁移说明。
5. 记录证据文件、提交号和已知限制。

从“局部验证”提升到“双设备通过”，还必须使用相互独立的设备和网络；从“双设备通过”提升到“可发布”，还必须完成干净安装、升级、回滚和安全审查。

### 0.3 证据归档格式

每次验收在 `output/verification/<阶段>/<日期>/` 保存：

```text
result.md       任务、环境、步骤、预期/实际结果、结论
devices.json    设备型号、系统版本、应用版本、网络类型
logs/           脱敏日志（不得包含私钥、验证码、消息明文）
screenshots/    页面或设备截图
manifest.json   构建提交号、产物路径、SHA-256
```

截图统一放入 `output/screenshots/` 的对应子目录，构建产物统一放入 `release/chat-for-world-0.1.0/`；`dist/` 和 `build/` 只作为临时构建目录。

### 0.4 开发原则

1. **先边界、后实现**：任何新功能先写入产品范围、协议字段和失败语义；未进入 G0–G6 的任务不得以临时页面或演示数据代替实现。
2. **最小改动、可回滚**：沿用现有模块和数据模型，优先补丁式修复；每次构建保留版本、提交号、源状态和 SHA-256，发现数据损坏、明文上云或错误路由立即停止并回退。
3. **证据先于勾选**：状态只由本文件定义的证据提升；同机双实例、浏览器模拟和单台 ADB 只能记为局部验证，不能替代双设备通过。
4. **本地账本优先**：服务器只负责登记、在线、牵线、信令和短暂密文中继；消息、文件本体和空间内容在设备本地保存，任何服务端缓存都必须注明 TTL、用途和清理方式。
5. **失败路径同等重要**：每项验收至少覆盖成功、拒绝、超时、重连/恢复和数据重复；没有失败证据，任务不得提升状态。
6. **不为类 QQ 而牺牲产品边界**：借鉴 QQ 的信息架构和交互，不复制其品牌资产；不引入文字离线消息、无必要的中心存储或超出当前设备上限的账号模型。
7. **发布链独立于开发链**：Debug/本地脏工作区产物只用于联调；签名、生产配置、管理令牌和测试账号必须在发布前置检查中单独验证。

### 0.5 自动检查

执行 `node scripts/check-plan.mjs` 可检查阶段总表是否覆盖 G0–G6、任务 ID/状态/证据列是否合法、计划中的本地链接是否存在，以及 `history.md` 日期是否倒序。统一构建和 `scripts/preflight.ps1` 会自动执行该检查；失败时不得生成可交付结论。

阶段计划本身也必须通过 `git diff --check`、相关语法/构建测试和文档链接检查；计划项没有证据时不得勾选。

## 1. 阶段总表

| 阶段 | 目标 | 前置 | 当前状态 | 出口 |
| --- | --- | --- | --- | --- |
| G0 | 冻结 Alpha 基线和产品合同 | 无 | 局部验证 | 可回滚、可复现、环境和测试边界固定 |
| G1 | 视觉 P0 与附件传输成品化 | G0 | 局部验证 | 附件双向预览、落盘、恢复、校验和失败恢复 |
| G2 | 真实设备通信可靠性（Alpha 出口） | G1 | 局部验证 | Win↔Win、Win↔Android、Android↔Android 通过 |
| G3 | 两层身份与 Android 正式壳 | G2（身份协议）；壳独立项可提前 | 已写代码 | 身份分离、穿梭、多账户隔离、Keystore、通知、签名构建 |
| G4 | 云端运维和安全边界 | G0；公开 Beta 前必须完成 | 局部验证 | 环境隔离、限流、告警、审计、威胁模型 |
| G5 | 正式构建和发布链 | G2、G3、G4 | 局部验证 | 签名包、升级/回滚、自动报告和发布清单 |
| G6 | 非核心体验增强 | G5 | 暂缓 | 不引入核心通信或发布阻塞 |

G4 可与 G1/G2 并行，但其出口必须在公开 Beta 之前完成；G3 不得以“有 Debug APK”代替正式 Android 壳验收。

## 2. G0 · 基线冻结与产品合同

### 2.1 目标

停止横向扩展，固定 Alpha 的产品边界、账号/设备模型、消息语义、协议版本、环境和发布证据格式。

### 2.2 产品规则任务

| ID | 任务 | 状态 | 验收证据 |
| --- | --- | --- | --- |
| G0-P01 | 固化内部测试版范围：Windows↔Windows、Windows↔Android；Android↔Android列入公开 Beta | 已写代码 | `docs/product-scope.md` §1 |
| G0-P02 | 固化 QQ 功能图谱分级：P0 聊天/联系人/资料卡/右键/未读/账号，P1 空间/群聊/文件中心，P2 体验增强 | 已写代码 | `docs/product-scope.md` §6 |
| G0-P03 | 固化每账号最多 2 台 Windows + 2 台 Android；自有设备自动显示为“我的电脑/我的手机”，无邀请流程 | 已写代码 | `docs/product-scope.md` §2 |
| G0-P04 | 固化消息状态：`✓×` 本地阻塞、`✓` 已收未读、`✓✓` 已读；发送必须在双方网络联通后完成 | 已写代码 | `docs/product-scope.md` §3、`docs/protocol-schema.md` §4 |
| G0-P05 | 固化服务器边界：注册、在线、路由、信令、临时密文中继；不保存文字离线正文、文件本体、空间正文和私钥 | 已写代码 | `docs/product-scope.md` §4、`docs/protocol-schema.md` §3 |
| G0-P06 | 固化管理员清退规则：超过 6 个月未上线的服务端登记/路由/临时元数据可清退；不删除本地账本 | 已写代码 | `docs/product-scope.md` §2 |
| G0-P07 | 固化 FCM 仅用于视频电话等紧急控制请求和安全提醒，不承载文字离线消息 | 已写代码 | `docs/product-scope.md` §5 |

### 2.3 领域模型与协议任务

| ID | 任务 | 状态 | 验收证据 |
| --- | --- | --- | --- |
| G0-D01 | 定义账号、设备、联系人、会话、消息、附件任务、空间、在线状态的稳定 ID | 已写代码 | `docs/protocol-schema.md` §2、§5 |
| G0-D02 | 设计账号身份与设备密钥分层；恢复密码不把私钥交给服务器；支持设备单独撤销 | 已写代码 | `docs/product-scope.md` §2、`docs/protocol-schema.md` §2 |
| G0-D03 | 定义自有设备会话路由和 P2P/Relay 握手，不引入好友邀请或中心消息账号 | 已写代码 | `docs/product-scope.md` §2–§4、`docs/protocol-schema.md` §2 |
| G0-D04 | 为消息和附件增加协议版本、大小校验、序号、超时和错误码 | 已写代码 | `docs/protocol-schema.md` §1、§3–§6 |
| G0-D05 | 定义本地账本、附件缓存和发送阻塞队列的数据版本与迁移策略 | 已写代码 | `docs/protocol-schema.md` §7、`docs/verification-template.md` |

### 2.4 工程基线任务

| ID | 任务 | 状态 | 验收证据 |
| --- | --- | --- | --- |
| G0-E01 | 建立 Alpha 基线标签或等价可回滚版本 | 局部验证 | `scripts/create-baseline.ps1`；`release/baselines/chat-for-world-alpha-baseline-0.1.0-20260901-221225.zip` 及同名 JSON，已回算 SHA-256；快照标记 `sourceDirty=true`，尚未形成干净提交标签 |
| G0-E02 | 分离开发/预发布/生产 Worker、DO、Pages 网关和测试账号 | 局部验证 | `server/wrangler.toml`、`server/ENVIRONMENTS.md`、根 `wrangler.jsonc`、网关 `CFW_ORIGIN`；三环境 `--config wrangler.toml --dry-run` 与根网关 dry-run 通过，线上负向访问测试仍待归档 |
| G0-E03 | 固定 Windows、Android、服务器和网关的构建命令与版本 | 局部验证 | `scripts/build-all.ps1`、各层 README；最新 manifest 已记录 Node/npm/PowerShell/声明中的 Wrangler/Gradle 版本 |
| G0-E04 | 为每次构建生成版本、提交号、时间、平台和 SHA-256 manifest | 局部验证 | `scripts/build-all.ps1`、`scripts/verify-release.ps1`、`release/chat-for-world-0.1.0/manifest.json`；含 `sourceDirty` 与状态摘要，当前构建工作区仍为脏 |
| G0-E05 | 建立 P0/P1/P2 问题台账和已知限制清单 | 已写代码 | `docs/issues.md` |
| G0-E06 | 建立测试账号、测试昵称命名空间和服务端可重复清理入口 | 局部验证 | `server/src/worker.js`、`server/src/dos.js`、`scripts/prune-test-data.ps1`；内存存储清理前后对比、dry-run/命名空间/180 天下限测试 |

### 2.5 G0 出口检查

- [ ] 产品范围、QQ 功能分级、账号/设备上限和消息状态机已冻结。
- [ ] 账号、设备、消息、附件任务和本地账本 schema 已有版本号。
- [ ] 开发/预发布/生产不能互相写入，测试数据清理可重复执行。
- [ ] Windows、Android Debug、后台源码包可从同一提交复现。
- [ ] Alpha 基线可回滚，且 `result.md`、`devices.json`、`manifest.json` 格式已试跑。

**G0 出口状态：局部验证。** 产品合同和大部分工程基线已有文档/脚本/快照证据；干净提交标签、环境隔离负向证据和工作区清理尚未闭合，不进入新的横向功能开发。

## 3. G1 · 视觉与附件传输收口

### 3.1 视觉任务

| ID | 任务 | 状态 | 验收证据 |
| --- | --- | --- | --- |
| G1-U01 | 输入框、按钮、弹窗、列表项全部改用主题 token，检查明暗主题和禁用态 | 局部验证 | `mobile/styles.css`、`client/renderer/css/app.css` 已补主题 token、继承色和常见控件状态；`output/playwright/g1-desktop-paper-current.png`、`g1-desktop-deep-current.png`、`g1-desktop-settings-paper-current.png`、`g1-desktop-settings-deep-current.png`、`g1-status-panel-current.png` 与 `g1-mobile-chat-current.png` 覆盖当前桌面/移动主题和开发状态面板；`:disabled` 规则已静态检查，仍需真实 APK 深色/系统字体及低对比逐项清单 |
| G1-U02 | 统一泡泡鲸头像装饰锚点：风筝=手部、围巾=颈部、耳罩=头部 | 已写代码 | `client/renderer/index.html` 与 `demo.html` 已统一同一组锚点：风筝线从右侧手部起、围巾位于颈部、耳罩上移至头部；`output/playwright/g1-avatar-anchors-current.png` 已覆盖六种变体当前渲染；透明背景像素、多尺寸导出和安装后资源检查仍待补 |
| G1-U03 | 修复 Logo 非透明背景、裁切安全区和任务栏/托盘/安装器多尺寸显示 | 已写代码 | 图标资源和构建配置已存在；需补 Windows/Android 安装后图标截图与透明像素检查 |
| G1-U04 | 修复移动端中文气泡最小宽度、换行、字体可读性和底部导航安全区 | 已写代码 | `mobile/styles.css` 已加入气泡最小宽度、横向书写、中文断行和 token 颜色；`output/playwright/g1-mobile-chat-current.png`（390×844）与 `g1-mobile-chat-narrow-current.png`（320×720）证明长中文不再竖排且底栏贴合视口；系统字体缩放、真实 APK 截图仍待补 |
| G1-U05 | 统一桌面/移动端图片消息语义，发送方、接收方和历史恢复使用同一消息模型 | 已写代码 | `client/renderer/js/app.js`、`mobile/app.js` 已统一 `fileId` 附件元数据、`receiving/complete/failed` 状态和图片占位渲染；桌面/移动元数据回调会即时刷新，完成后替换为本地缓存预览；`output/playwright/g1-image-state-current.png` 已验证移动窄屏接收中状态；仍需发送方/接收方/重启恢复的同一消息对照证据 |

### 3.2 附件协议任务

| ID | 任务 | 状态 | 验收证据 |
| --- | --- | --- | --- |
| G1-F01 | 消息只保存 `fileId`、名称、类型、大小、缩略图引用、总块数、SHA-256 等元数据 | 已写代码 | `client/renderer/js/app.js`、`mobile/app.js`、schema；旧数据迁移 |
| G1-F02 | 附件本体进入本地加密缓存，桌面重启不再因 `persistState` 剥离本体而丢失 | 局部验证 | `client/attachments.js`、桌面重启路径、移动 IndexedDB；桌面回归见 `scripts/test-attachments.cjs`；移动端新写入附件与分块使用二进制 `Blob`/`ArrayBuffer`，旧 `dataUrl`/`part` 记录仍可读，浏览器回归见 `scripts/test-mobile-attachment-binary.mjs`、`output/verification/G1/20260902-mobile-binary-cache/result.json`；移动 Keystore 数据库保护和真实 APK 恢复仍待补 |
| G1-F03 | 固定分块已落地；当前补有 DataChannel 背压等待、Relay 10 秒超时、最多 3 次发送重试、接收端 5 分钟超时、完成后 `attachment-ack` 和回退路径资源保护；Windows 接收端每块独立加密落盘并按序合并，移动端 IndexedDB 以二进制块暂存，恢复发送优先按 Blob slice 读取并在 envelope 边界临时编码 Base64；建构 98 已补桌面端 Blob 流式发送（readBlob → sendAttachment 接受 Blob → blob.slice() 逐块），减少大文件 Data URL 内存峰值；数据库级加密尚待 G3 | 局部验证 | `client/attachments.js`、`client/renderer/js/net.js`、`mobile/net.js`、`mobile/app.js`；`scripts/test-attachments.cjs`、`scripts/test-mobile-attachment-binary.mjs` 与 `output/verification/G1/20260902-mobile-indexeddb/result.json`、`output/verification/G1/20260902-mobile-binary-cache/result.json`、`output/verification/G1/20260902-mobile-blob-streaming/result.json` 覆盖桌面/浏览器侧乱序、重复、缺块、刷新恢复、二进制缓存、Blob 分块读取和 SHA-256/完成组装；大文件内存曲线、保护阈值负向测试、失败注入及 ACK 双设备日志仍待补 |
| G1-F04 | 文字消息与附件元数据已进入本地 outbox，具备退避重试、消息 ID 去重、按目标串行发送和 ACK 等待；附件已支持本地暂停、继续、取消、失败重试、节流进度反馈和断点续传协商，未收到回报时兼容回退全量发送 | 局部验证 | `client/renderer/js/app.js`、`mobile/app.js`、`client/renderer/js/net.js`、`mobile/net.js`、`scripts/test-attachment-controls.mjs`、`scripts/test-attachment-resume.mjs`、`output/verification/G1/20260902-attachment-controls/result.json`、`output/verification/G1/20260902-attachment-resume/result.json`；尚无双设备附件队列/ACK、断网/重启恢复和大文件吞吐验收 |
| G1-F05 | 缩略图与原图分离；聊天、文件管理和空间使用同一 `fileId` | 局部验证 | `scripts/test-attachment-thumbnail.mjs`、`output/verification/G1/20260902-attachment-thumbnail/result.json`；桌面/移动端生成有大小上限的 JPEG 缩略图，作为附件元数据即时预览，原图仍以同一 `fileId` 分块传输；建构 97 已补媒体按需拉取（attachment-pull）：图片/视频发送方只传元数据+缩略图，接收方点击后发拉取请求；双端灯箱预览已补齐；真实双设备拉取/灯箱/miss 超时路径仍待实机验收 |
| G1-F06 | 实现上传者在线语义、“我的共享”任务、申请者队列和并发控制 | 局部验证 | `scripts/test-share-queue.mjs`、`output/verification/G1/20260902-share-queue/result.json`；桌面/移动端已接入本地全局附件槽位、可选并发人数和释放路径；远端申请者历史、队列公平性、双设备吞吐与断点续传仍待 G2/G1 后续验收 |
| G1-F07 | 不设置产品层文件大小上限；接收端已加入仅用于资源保护的内存阈值，分块、磁盘和速率保护及超限负向测试仍需补齐 | 局部验证 | `scripts/test-attachment-resource-guards.mjs`、`output/verification/G1/20260902-attachment-resource-guards/result.json`；两端接受安全整数级文件声明与协议最大分块边界，拒绝超大分块并保留无持久化回退路径的内存保护；磁盘/速率压力、流式大文件和双设备证据仍待补 |
| G1-F08 | 落地附件 fileId、块序号、总块数和块大小基础校验；完整类型、文件大小和 schema 负向测试仍需实现 | 局部验证 | `client/renderer/js/net.js`、`mobile/net.js`、`scripts/test-attachment-schema.mjs`、`output/verification/G1/20260902-attachment-schema/result.json`；已覆盖两端元数据字段、分块序号/总块数、Base64 字符与填充、声明块大小及桌面/移动一致性；真实加密 envelope、双设备恶意输入和压力测试仍待补 |
| G1-F09 | 发送方等待队列（2026-09-12 裁决）：接收方拉取请求在发送方离线时不置 `failed`，保持等待态按退避周期重发 `attachment-pull`，发送方上线后自动应答完成拉取；UI 显示「等待对方上线」并可手动取消，语义对齐阻塞消息 `✓×` | 已写代码 | 建构 103：`client/renderer/js/app.js`、`mobile/app.js`（waiting 态 + 退避重试 + 上线即重试 + 取消等待）、`docs/protocol-schema.md` §5.1；`node --check` 双端 0 错误、`scripts/test-attachment-controls.mjs` 回归通过；双设备验收「发送方离线→上线→拉取自动完成」与取消路径待补 |

### 3.3 G1 出口检查

- [ ] Windows 和 Android 均能发送、接收、预览和恢复图片及常见文件。
- [ ] 文件中断、断网、进程重启后可以继续或明确失败，不产生重复或损坏文件。
- [ ] SHA-256 一致，聊天、文件管理和本地历史指向同一个 `fileId`。
- [ ] `✓×` 只表示消息在本地阻塞，不暗示服务器已经保存正文。
- [ ] 视觉 P0 无低对比、竖排中文、错误 Logo 和头像装饰错位。

**G1 出口状态：局部验证。** 未达到上述出口前，不得宣称图片/文件传输完成。

当前新消息已走 `fileId` 元数据 + 本地缓存 + 独立分块路径；Windows 接收端已写入每块独立加密临时文件并在完成时校验合并，移动端新增 IndexedDB 分块暂存、仅在完成阶段组装 Data URL；旧消息兼容仍可能走 Data URL，移动身份 JSON 已有 Keystore bridge 但附件暂未接入数据库级加密，完整背压、断点和双设备恢复证据也尚未闭合，因此 G1 不能因代码已落地而提前提升状态。

## 4. G2 · 真机可靠性（Alpha 出口）

### 4.1 设备矩阵

| 矩阵 | 最低要求 | 结果 |
| --- | --- | --- |
| Windows ↔ Windows | 注册、加好友、P2P/Relay、文字、附件、恢复 | 未开始 |
| Windows ↔ Android | 同上，包含移动前后台 | 部分通过（20260911 实机 TDT-MA01：注册/加好友/文字/回执/附件/恢复/前后台通过；P2P 直连未建立，走 Relay 兜底；见 `output/verification/G5/20260911-real-device/`） |
| Android ↔ Android | 公开 Beta 前必须通过 | 未开始 |
| Wi-Fi ↔ Wi-Fi | 直连和已读回执 | 部分通过（20260911 实机：已读回执 ✓；直连未建立） |
| Wi-Fi ↔ 5G | 直连失败时 Relay 回退 | 未开始 |
| 5G ↔ 5G | 在线态、重连和附件队列 | 未开始 |
| 不同 NAT | 至少一组对称/受限 NAT | 未开始 |

当前已建立 G2-B01 单设备 Android 启动基线：APK 覆盖安装、`MainActivity` 前台存活和最近 logcat 无应用崩溃均通过，证据见 `output/verification/G2/20260902/`。该结果只记为**局部验证**，不提升任何 Windows↔Android 或双设备矩阵状态。

### 4.2 功能场景

- [x] 首启注册、恢复密码登录、昵称唯一、自举、搜索、验证码加好友。（20260911 实机）
- [ ] 同一账号最多 2 台 Windows + 2 台 Android，自有设备会话自动出现，无邀请。（自有设备同步逻辑已实机验证无误报；槽位上限待多设备验证）
- [x] X25519 公钥指纹核对、AES-GCM 文字消息、送达/已读回执。（20260911 实机，via=relay）
- [ ] `✓×` 本地阻塞，等待对端上线后发送；断网时不把正文上传服务器。（阻塞队列语义已在断链场景实证；✓× UI 状态专项待补）
- [x] P2P 建立、Relay 回退、重新上线、离线状态、重复连接和连接超时。（20260911 实机：Relay 回退/重新上线/离线状态 ✓；直连未建立、重复连接与超时未专项验证）
- [x] 锁屏、切后台、进程回收、断网、换网、IP 变化和正常退出下线。（20260911 实机：锁屏/切后台/断网/恢复 ✓；进程回收、IP 变化、正常退出下线待补）
- [x] 图片/文件双向传输、预览、落盘、恢复、取消、重试和校验失败。（20260911 实机：双向原图 complete + 断链自动补传 ✓；取消/重试 UI 路径与原生选择器待人工）
- [x] 覆盖升级后身份、设备槽位、联系人、消息和附件索引可恢复。（20260911 实机：`adb install -r` 重装后登录态/好友/消息完整保留）
- [x] 云端清退后本地身份可重新登记，历史账本和附件不被删除。（20260911 实机：pm clear 后恢复包还原 fp/code；本地账本随清除销毁属预期，云身份自愈 ✓）

### 4.3 G2 证据要求

每个矩阵至少保存一份结果文件，包含：设备型号和系统版本、客户端版本、网络类型、开始/结束时间、双方身份指纹（脱敏）、连接模式、消息状态、附件 SHA-256、失败注入步骤和日志路径。

**G2 出口状态：局部验证。** 只有上述矩阵全部完成且 P0/P1 清零，才可称为“内部测试版”。

20260911 实机进展：设备矩阵 Windows↔Android 与 Wi-Fi↔Wi-Fi 达成部分通过；功能场景 6/9 勾选（残余项已逐条注明）；四项手工验收自动化通过。设备、网络、时间、脚本与日志见 `output/verification/G5/20260911-real-device/result.md`。

## 5. G3 · 两层身份与 Android 正式壳

### 5.1 方向

G3 包含两个相互关联的工作流：

**A. 两层身份模型**（2026-09-11 appeal.md 裁决，2026-09-12 重规划正式立项）：本地身份（自称+密码+密钥对，加密根）与云端身份（云端昵称+身份码+pub，服务器登记马甲）分离；身份码升级为 12 位分组格式登录凭证；支持跨服务器昵称穿梭和「本-云-云-本」交友流程。

**B. Android 正式壳**：保留 `mobile/` 作为页面单一来源，先升级 Android 壳的安全存储、设备管理、通知、生命周期和系统文件能力；不在本阶段同时重写 React Native 或完全原生 UI。

**动工条件**：两层身份协议改造需 G2 真机场景矩阵基本闭环后动工；Android 壳独立项（Keystore、网络恢复、文件选择器、签名）可与 G2 并行。

### 5.2 两层身份模型任务

| ID | 任务 | 状态 | 验收证据 |
| --- | --- | --- | --- |
| G3-I01 | 本地身份与云端身份分离：本地=自称+密码+密钥对；云端=云端昵称+12 位身份码凭证+绑定 pub；服务器凭证=云端昵称+12 位身份码凭证，不知任何密码 | 局部验证 | **建构 128 落地**：桌面端 `wzFinish()` 与移动端 `setupAccount()` 注册不再上传 `password`/`recovery`；新增 `client/local-backup.js` 与 `mobile/net.js` 端侧本地密码加密迁移包（`cfw-local-backup-v1`，PBKDF2-SHA256 210k + AES-256-GCM），双端设置/抽屉接入导出与离线导入 UI；`scripts/test-local-backup.mjs` **4/4**（Windows↔Android 互导逐字节一致、错密码/篡改密文拦截、注册零密码静态守卫）。真机离线互导与旧密码迁出回归仍待补 |
| G3-I02 | 12 位身份码凭证升级为登录凭证：12 位分组格式（如 CFW7-3K9M-2QX4），应用内明文可见、可复制、自动保存 | 局部验证 | **建构 120/124/125 落地**：服务端 `server/src/auth.js` 签发 GF(32) 校验 12 位 `CFW` 身份码凭证且仅存加盐哈希；双端自动保存、明文展示与一键复制，桌面端补齐可视化 `/login` 表单（`submitDesktopCredLogin`）；已完成 Windows Electron + Android 16 ↔ Cloudflare Staging 真机 12/12 联测 |
| G3-I03 | 跨服务器昵称穿梭：同一本地身份可在不同服务器以不同云端昵称注册；好友库基于本地 fp 通用 | 局部验证 | **建构 129 落地**：桌面端 `me.localNick` 与 `me.servers[i].cloudNick/code/credentialCode/vc` 解耦、移动端新增 `state.servers` 与 `switchMobileServer()` 跨服穿梭；切服保留本地 `fp`、本地自称与好友库并自动恢复目标服独立云端昵称与凭证；`scripts/test-cross-server-shuttle.mjs` 验证双独立集群 `Alice_A`/`Alice_B` 穿梭与切回续连通过。真机双服务器实测仍待补 |
| G3-I04 | 交友流程「本-云-云-本」：云相识→加好友→确认转 P2P→经服务器中转交换本地身份 | 局部验证 | **建构 130 落地**：双端加好友与建链后自动在加密通道发送 `id-exchange`（携带 `localNick`/`fp`/`cloudNick`/`serverUrl`，严格核验 `obj.fp === fp` 防冒充，单次应答防循环），完成「云相识→加好友→交换本地身份」闭环；`scripts/test-two-layer-friends.mjs` 通过。真机跨端实测仍待补 |
| G3-I05 | 好友档案两层展示：本地身份层（fp+自称）+ 云端绑定层（服务器+云端昵称） | 局部验证 | **建构 130 落地**：桌面端 `renderContactsPage()` 与移动端 `contactDetail()` 均按「本地身份层（本地自称 + `fp` + 交换状态）」与「云端绑定层（云端昵称 + 所属服务器 + 在线状态）」两层渲染；`scripts/test-two-layer-friends.mjs` 通过 |
| G3-I06 | 本地多账户隔离：一机可多本地账户，各账户好友、消息、附件和空间独立存储 | 局部验证 | **建构 131 落地**：桌面端已有独立 `userData` profile 隔离并已修复便携版重启（建构 126）；移动端 `mobile/net.js` 新增 `setAccountScope()` 隔离 Android Keystore 槽位，`mobile/app.js` 按账户隔离 `STATE_KEY`、`FP_KEY` 与 `ATTACH_DB` IndexedDB，升级「本机多账户隔离」弹窗支持新建/无损切换；`scripts/test-multi-account.mjs` 回归通过。真机多账户切换验收仍待补 |

### 5.3 Android 正式壳任务

| ID | 任务 | 状态 | 验收证据 |
| --- | --- | --- | --- |
| G3-A01 | Android Keystore 保存身份私钥，迁移并清理 WebView `localStorage` 敏感密钥 | 局部验证 | 原生 AES-GCM Keystore bridge、迁移/清理和删后重建 key 已在 Debug WebView 直接回归；20260911 实机已验证真实账号注册与 pm clear 后恢复包还原（fp 逐字一致，`output/verification/G5/20260911-real-device/`）；异常回退和发布壳仍待补 |
| G3-A02 | 账号最多 2 台 Android、2 台 Windows，设备槽位可查看、命名、撤销和重新注册 | 局部验证 | `scripts/test-devices.mjs`、`output/verification/G3/20260902/devices-result.json` 已覆盖服务端四槽位、超限拒绝、命名、撤销、槽位复用和设备级 RelayDO 路由；Windows 设置与 Android 账号抽屉已写设备管理 UI；真实三台 Android、真机操作和设备级 P2P 仍待补 |
| G3-A03 | “我的电脑/我的手机”自有设备会话自动创建，不显示邀请流程 | 局部验证 | `client/renderer/js/app.js`、`mobile/app.js`、`client/renderer/js/net.js`、`mobile/net.js` 已加入设备 ID 路由、自有设备会话同步和定向信令/中继字段；`scripts/test-devices.mjs` 已做 RelayDO 定向/排除源的单元证据；20260911 实机验证登录同步无误报并加固 3 次重试（`mobile/app.js`）；真实双设备同账号会话 UI 与消息状态仍待补 |
| G3-A04 | 账号切换、恢复密码、旧数据迁移和设备丢失清除 | 局部验证 | `scripts/test-recovery.mjs`、`output/verification/G3/20260902/recovery-result.json`；服务器登录/密码轮换/恢复包加解密负向测试通过；20260911 实机已验证设备丢失清除（pm clear）后昵称+密码登录完整还原身份；原生多账号隔离与旧数据迁移仍待补 |
| G3-A05 | 前台/后台、锁屏、进程重启、网络变化监听和连接恢复 | 局部验证 | `MainActivity.java` 系统 `NetworkCallback` → WebView 恢复通知；`scripts/preflight.ps1` 已加入 ADB 前后台恢复检查，证据见 `output/verification/G5/20260902-plan-check/result.json`；20260911 实机已验证锁屏/切后台 65s 后信令自动恢复与补收、飞行模式断网恢复；进程回收、换网仍待补 |
| G3-A06 | FCM 仅接入视频电话等紧急控制请求和安全提醒 | 未开始 | 通知白名单、无文字正文负向测试 |
| G3-A07 | 系统分享、相册权限、文件选择器、下载管理和本地附件目录 | 局部验证 | `scripts/test-android-file-chooser.mjs`、`scripts/test-mobile-file-share.mjs`、`output/verification/G3/20260902-android-file-chooser/result.json`、`output/verification/G3/20260902-mobile-file-share/result.json`；原生文件选择器、`content://` 读取授权、取消/替换/销毁回调和已落盘附件的 Web Share API 入口已做静态与构建检查；真实分享面板、下载管理、运行时媒体权限和本地附件目录仍待补 |
| G3-A08 | 生成签名 release APK/AAB，Debug APK 保留为联调产物 | 局部验证 | **建构 133 落地**：本机仓库外生成 2048 位 RSA 正式签名密钥库（`~/.cfw-keys/cfw-release.jks`，`android/keystore.properties` 已入 `.gitignore`），`android/app/build.gradle` 接入 `signingConfigs.release`，`scripts/build-all.ps1` 同步输出 `release/latest/android/chat-for-world-mobile-release.apk` 并纳入 `verify-release.ps1` SHA-256 清单校验。干净真机安装验收仍待补 |

### 5.4 G3 出口检查

**两层身份模型：**
- [ ] 本地身份与云端身份分离，服务器不知任何密码。
- [ ] 身份码为 12 位以上分组格式，应用内明文可见可复制。
- [ ] 同一本地身份可在不同服务器以不同云端昵称穿梭，好友库不丢失。
- [ ] 「本-云-云-本」交友流程端到端通过。
- [ ] 好友档案两层展示正确。
- [ ] 一机多本地账户，各账户数据独立。

**Android 正式壳：**
- [ ] 私钥不再只依赖 WebView `localStorage`。
- [ ] 每账号 2 台 Android 上限、设备撤销和自有设备 P2P 已验证。
- [ ] 无文字离线消息；FCM 不携带消息明文。
- [ ] 后台/锁屏/进程回收后在线态和连接状态可解释、可恢复。
- [ ] 系统文件选择、下载、打开和本地附件索引闭环。
- [ ] release APK/AAB 可以被 G5 的干净安装流程使用。

**G3 出口状态：已写代码。** 两层身份模型刚立项（2026-09-12 重规划），尚未开始实现。Android 壳部分：A01 已有原生 bridge 代码并完成局部验证；A02 已完成服务端槽位规则和设备级路由的内存验收；A03 已补两端设备 ID 路由及自有设备会话同步；A05 已补系统 NetworkCallback；A07 的文件选择器和 Web Share wiring 已完成静态/构建局部验证。两层身份的协议改造、双端 UI、多账户分库、跨服务器穿梭验收，以及 Android 壳的 FCM、前台服务、完整 lifecycle、真实分享面板、下载管理和 release 壳均未闭合。

## 6. G4 · 云端运维与安全

### 6.1 任务

| ID | 任务 | 状态 | 验收证据 |
| --- | --- | --- | --- |
| G4-C01 | 开发、预发布、生产 Worker/DO/Pages 命名空间隔离 | 局部验证 | 环境访问矩阵 |
| G4-C02 | 按 IP、昵称、身份、接口、WebSocket Upgrade 配置限流 | 局部验证 | `docs/rate-limits.md`、`output/verification/G4/20260902/` 本地 429/Retry-After 报告；生产压测与告警待补 |
| G4-C03 | 统计身份领取、搜索、验证、信令、WebSocket、Relay 和管理操作 | 未开始 | Analytics 指标截图/导出 |
| G4-C04 | 50%、75%、90% 配额告警，区分重连放大与外部访问 | 局部验证 | **建构 144 落地**：`server/src/admin-do.js` `quotaView()` 输出 `ratio`、`alertLevel`（`ok`/`warn_50`/`high_75`/`critical_90`/`exhausted`）与 `thresholds: [0.5, 0.75, 0.9]`，并在 `admin-console/index.html` 图形化实时展示；外部推送通知仍待接 |
| G4-C05 | 管理入口强认证、审计日志和令牌隔离 | 局部验证 | **本项原结论为虚（建构 104 纠正）**：此前 `/admin/*` 有 Secret 校验，但 `worker.js` 的公共分发按首段路径原样转发，而 RegistryDO/RouterDO 自带 `/reset`、`/prune` 子路由，所以外部 `POST /registry/reset` 无需凭据即可清空注册表。现由双层封堵：公共分发对 `/(reset\|prune)$` 返回 404，DO 侧 `internalAdminGuard` 只认 `x-internal-admin` 等于 `ADMIN_RESET_TOKEN` 的内部调用。证据见 `scripts/test-server-hardening.mjs` G-01a/b/c、`output/verification/G4/20260930-server-p0-hardening/`。审计事件落库/导出与密钥扫描证据待补 |
| G4-C06 | 入站请求/消息严格 schema、尺寸、频率和资源校验 | 局部验证 | `scripts/test-schema.mjs`、`output/verification/G4/20260902/schema-result.json`；缺字段、非法 JSON 和超大中继信封负向测试通过 |
| G4-C07 | Durable Objects 数据版本、迁移、备份和回滚 | 未开始 | 迁移演练和回滚结果 |
| G4-C08 | 半年未上线清退登记、路由和临时元数据，不触碰本地账本 | 局部验证 | `scripts/test-prune.mjs`、`output/verification/G4/20260902/prune-result.json`；**建构 104 修正**：原 `prune`/`resetAll` 单次 `storage.list` 遍历，DO 默认只回 1000 键，超千账号会在截断结果上报告「已清理全部」；现改游标分页且超 200 页明确抛错。门禁 G-03 用 1200 账号验证 matched/deleted 均为 1200 |
| G4-C09 | 完成威胁建模：冒用、验证码滥用、重放、中继滥用、附件耗尽、设备丢失、两层身份跨服务器 pub 关联、12 位身份码凭证公开与私密性质矛盾 | 局部验证 | **建构 144 落地**：新增 `docs/threat-model.md`，覆盖 8 类威胁面、已落地防线（X25519 Session、GF(32) 12 位身份码凭证、云端禁 P2P 防漏 IP、双维度冷却、硬件 Keystore/DPAPI、生产防误删）与残余边界 |
| G4-C10 | 连接与发送的密钥持有证明：`/ws`、`/send`、`/registry/identity`、`/verify` 均无任何认证，身份码即通行凭证且可由 `search→fp→verify` 公开取得 | 局部验证 | **建构 121 闭合（G4-K09，局部验证）**：落地 X25519 Challenge-Response 密钥持有证明 + 无状态 HMAC-SHA256 Session Token（`server/src/auth.js`），覆盖 `/ws`、`/send`、`/notify-add`、`/heartbeat`、`/bootstrap`、`/unbootstrap`、`/devices*` 及带 `code` 的 `/identity`，防重放、跨账号冒充 403 且零 DO 调用、生产缺密钥 fail-closed 503（`scripts/test-session-auth.mjs` 5/5 + 6 条变异全压红）。桌面端补齐 `loginWithCredential`（解 A-015）与双端自动握手接线；线上部署与双设备真机验收仍待补 |
| G4-C11 | 昵称路径去全表扫描与历史索引重建 | 局部验证 | **建构 104 新增**。`search`/`userByNick`/`userByNickAny`/`login` 已全部改为索引查找，门禁 G-02 断言这些路径 `storage.list` 调用数为 0，并在 1200+ 记录下验证搜索命中、重名被 409 拒绝、取消自举后仍能凭昵称+密码登录（`unbootstrap` 不再删除索引）。遗留：启用索引前创建且无索引条目的历史账号索引法找不到，需 `rebuildNickIndex` 维护路径（分页扫描、管理面触发），当前真实账号约 0 且集群会重排存储，故未做 |
| G4-C12 | 路由号随机源改为 CSPRNG | 局部验证 | **建构 104 新增**。`genCode` 由 `Math.random()` 改为 `crypto.getRandomValues` + 拒绝采样（3 字节、超 16×10^6 重取，每码位等概率无取模偏置）。门禁 G-05（格式、唯一性、手工占位后必须绕开）与 G-06（源码不再出现 `Math.random`）。注：本轮仍是**随机 6 位码**；改为 `<服务器号><6 位用户位>`（总长 `n+6`）由 G4-K02/K04 落地，届时本项的随机源改造为「服务器号由容量分配 + 用户位在本机百万格空间内 CSPRNG 随机取并碰撞重试」，现用的 3 字节拒绝采样会被 6 位十进制空间的取样逻辑取代 |

### 6.1b 服务器集群任务（2026-09-30 设计基线，plan.md §14）

设计已全部裁决，代码按行内状态推进：**K01–K11 全部 11 项已达局部验证**（其中 K01–K09/K11 已过 Cloudflare Staging 实网 10/10 验收，K10 为协议留位）。每行的「验收证据」列写的是**该条自己**的证据，不是整段的。

**实际执行顺序与编号不同（2026-09-30 建构 112 更正）**：`K04a 信令/中继按台分片` 已先于 K04b/K05 完成，因为它们以路由号寻址、不需要目录；而 `K04b 注册表分片` 依赖 `K05 NickIndex`。K01→K02→K03→**K04a**→K05→K04b→K06 是当前的真实拓扑。原编号把 K04 排在 K05 前是**我排序时漏看了寻址方式这个约束**——登录以昵称寻址，没目录就切存储必然断链。

**K04a 的「局部验证」要说清它验到哪、没验到哪**：分片路由这件事本身验过了（20 条门禁 + 9 条变异），但它**没有缓解任何线上容量**。`randomCode()` 至今发 6 位码，存量与新增账号全部被 `shard.js` 的 `routingInstanceFor()` 导流回分片前的 `global` 实例；S-01 那条「所有用户的 WebSocket 挤在一个实例」的天花板，真正开始解钳的时点是 **K04b**（新注册拿到 n+6 码那一天），不是 K04a。理由、代价与收口条件见 plan.md §14.2 与 §14.5.9。

**全局夹具要求（2026-09-30 第六轮，用户选择「直接 3 台一步到位」的连带后果）**：本段所有任务的测试夹具必须覆盖 **≥3 个 rank**。单 rank 夹具下，NickIndex 的跨台唯一性、租约的过期抢占、`shardOf()` 的分片路由**三件事根本没有被检验过**——它们不会因为代码没跑过而失败，只会让绿灯变成假绿灯。K04/K05/K06 的验收均以此为先决条件。

| ID | 任务 | 状态 | 验收证据 |
| --- | --- | --- | --- |
| G4-K01 | 命名清理：现有 6 位（今后 `n+6` 位）标识改称**路由号 routeId**，把「身份码」一词腾给即将引入的私密 **credentialCode**。落点是文档、代码注释、错误消息与 UI 文案；**协议字段名 `code` 保持不变**（声明式映射，理由见 `docs/protocol-schema.md` §1.1） | 局部验证 | `docs/protocol-schema.md` §1.1 术语表为权威映射；`scripts/check-terminology.mjs` 扫描 26 个现状文件，本轮改写 78 行 + 豁免标注 1 行，重扫归零；两条阳性自检（植入误称必须报出、凭证语境不得误报）均通过。**验收口径修订**：原写「全仓 grep 不再存在」，与项目「历史条目不改写」的倒带纪律冲突，故 `history.md` 与 `chat for world - 副本/` 明确排除在外，由 §1.1「读旧文档的规矩」承担映射；`plan.md` 中描述该误称本身的一句用 `术语豁免` 标注保留。17 个 node 测试、`check-plan`、两套变异检查全部通过。**未做**：双端 UI 文案改了但尚未重建产物，真机看不到；「无定语的『服务器』」这一更宽的清理只做在 flagged 行上，剩余散落处未扫 |
| G4-K02 | `shard.js`：路由号 ⇄（服务器号，用户位）编解码。规则：用户位固定 6 位，`服务器号 = floor(routeId / 10^6)`，`用户位 = routeId mod 10^6`，纯数字无分隔符、总长 `n+6` 可变；服务器号从 1 起、不允许前导零；用户位 `000000` 与 `999999` 保留不发放 | 局部验证 | `server/src/shard.js`、`scripts/test-shard.mjs` 10/10（夹具覆盖 9 个 rank 含 1/14/999999，满足 §6.1b 的 ≥3 rank 硬要求）。覆盖：用户给的两个原始例子逐字对上、多 rank 与 1000 次随机往返全等、19 项坏输入拒绝**并配 7 项好输入镜像接受**（否则「无条件拒绝」也能全绿）、用户位 >100 必须合法（容量不是编解码职责）、长度护栏、分片键稳定性、昵称桶分布。`scripts/mutation-check-server.mjs` 已并入本模块：**12/12 可检出变异全部把对应用例压红**，另有 1 条如实记录的等价变异体。仍只是内存级验收，未部署、未上真机 |
| G4-K03 | `AdminDO`（唯一单全局实例）：集群成员表、轮转游标、注册锁定开关、黑名单、全局注册配额 | 局部验证 | `server/src/admin-do.js` + `scripts/test-cluster-admin.mjs` 14/14。钉住四条性质：①整个管理面无例外要内部令牌，**未配 `ADMIN_RESET_TOKEN` 时默认拒绝而非默认放开**，并配「带令牌必须放行」的镜像用例防无条件拒绝假绿；②台号只追加不复用，`allocate` 覆盖 3 个 rank（满足 §6.1b），封一台后游标前移、封号不删成员表也不丢 `createdAt`；③注册锁定返回 423、全局每日配额用尽返回 429 且与 `allocate` 联动、跨日自动重置、**未设配额=null（不限量）而不是 0**；④`§14.9 约束①` 做成可执行断言——递归扫状态响应的全部键名，出现 `credentialCode`/`recovery`/`vcHash`/`passwordHash` 等任一即红，并含「植入一个必须被抓到」的阳性自检。外部可达面只开了只读 `GET /admin/cluster`（经 Worker 出示内部令牌），写侧六个端点验证过不从公共分发外溢、缺绑定时 503 而非崩溃。`preflight` 新增服务端打包检查须四个 DO 绑定齐全。**部署前置**：`AdminDO` 是新 DO 类，须先跑 `wrangler migration apply`（本文件已另开 `v2` tag，不塞进已应用的 `v1`），该生产步骤由人工执行 |
| G4-K04a | **信令与中继按台分片**（Worker 侧路由切换）：`/ws` 按 `code`、`/send` 按 `to`、`notify-add` 按 verify 解析出的目标路由号定位实例；无效或不可路由的码直接 400 且**一次 DO 都不碰**；`/admin/reset`、`/admin/prune` 按**实例清单**扇出（分片台 + 分片前的 `global`）并汇总，回执自带 `instances`/`ranksSource`/`authoritativeRanks` 声明这次覆盖权不权威 | 局部验证 | `scripts/test-shard-routing.mjs` **20/20**（夹具 3 个 rank + **300 个由 `randomCode()` 真实发放的 6 位码**；R-00 先自证这套桩能分辨「分片」与「永远 global」，R-08 带「集群码仍须落 `user-7`」的镜像断言，防整条退化成全投 global）。**为何先切这两个 namespace**：它们每个对外端点都以路由号寻址，不需要目录；而注册表的 login/search/verify 以昵称或 fp 寻址、fp 不含路由信息，故 K04b 必须等 K05。类未变只换实例 id，**本步不需要 migration**。转发前必须重建 Request——读过 body 算完分片键后原流已耗尽，不重建会让 `/send` 全部静默失败且不抛异常，R-02 专钉这条。**本块最大的一条不是功能而是差点发出去的断连**：初版按 §14.2「旧 6 位码天然非法、不需要双轨兼容」那句推论实现，会把现网每个账号的 `/ws`、`/send`、加好友打成 400/502——因为 `randomCode()` 至今仍发 6 位码，而「被拒」并不存在任何通往重新注册的路径。已改为 `shard.js` 的 `routingInstanceFor()` 单点分流（老码→`LEGACY_INSTANCE`，保留位规则只约束集群码），并把 `plan.md §14.2` 那句推论更正。**为什么 14 条门禁当时全绿**：夹具里的码全是我自合成的 7 位以上数字，`R-03` 还把真实老码 `'588459'` 断言成「应 400」，等于把故障写成期望值；教训落成「真相来源换成生成器本身」。**边界（不粉饰）**：本步只接上分片**能力**，S-01 的 WS 天花板**尚未缓解**，账号仍全在 `global` 一个实例；解钳等 K04b。配套：变异检查新增 9 条 routing/shard 用例（含「删掉老码导流」这条本轮事故自身），**36/36 全部压红** + 1 条等价体，还原逐字节一致；`mutation-check-server.mjs` 补上锚点前置检查、信号处理器与带校验的重试写入（起因是本机用 `| head` 掐死过生产者，把变异体留在源码里躺了一轮）。**部署前置**：`AdminDO` 是新 DO 类，须先人工跑 `wrangler migration apply`；老码收口路径已在同轮第七裁决定为「登录时被动换号」（§14.5.9），对应任务 G4-K04c |
| G4-K04b | `UserDO` 按服务器号分片：每片 ≤100 账号，满员由该分片**原子拒绝**；注册路径改为 Worker 取候选服务器号 → 目标分片判定 | 局部验证 | **原阻塞于 K05，现已解除**（建构 115 落地）：`/registry/login`、`/search`、`/verify` 以昵称或 fp 寻址，需要 NickIndex 才能跨台解析——目录机件已经在了。剩下的硬依赖是把 `AdminDO.allocate()` 与 `routingInstanceFor()` 两条口径收敛成一条：K04a 的实例名来自路由号本身，而新注册尚未真正被分配过台号。**另有一条本轮定下的前置：§14.5.9 已裁决为「老账号登录时被动换号」**——K04b 让新注册拿到 n+6 码之后，紧接着要做的是把老账号在下一次登录时换成集群码（G4-K04c），否则 S-01 的天花板对存量人口永久无效。**用户位必须在本机 `000001`–`999998` 空间内 CSPRNG 随机取 + 碰撞重试，禁止从 `000001` 连号发放**——万分之一的猜中密度完全靠「散」成立，连号会让试前 100 个号即 100% 命中。验收要求含：并发注册抢最后一个槽位时不超卖；连续发放 100 个号后其极差远大于 100（阳性自检，用以证明没有退化成连号）；老账号在换号后仍能收发消息（这条只有在 §14.5.9 定了路径才可能写出门禁）；**路径已定（被动换号），对应验收拆到 G4-K04c**。**建构 116 落地情况**：账号存储由台号感知的 `RegistryDO` 承担（同一个类既服务分片前的 `global` 也服务每一台 `user-<rank>`，不另写第二份注册表实现），新注册经 `AdminDO.allocate()` 取候选、由该台原子判容量；`scripts/test-user-sharding.mjs` **10/10**。三条最难守的性质：①**并发不超卖**——原文「DO 单线程 ⇒ 原子」是错的，请求会在 `await` 处交错，所以整段「查容量→铸号→落库→计数」走实例内串行链，U-02 用 12 路并发抢 5 个空位压它「恰 5 胜 7 拒、库里恰好 100 条」，U-00 还先自证夹具确实会交错（不自证的话 U-02 是永绿的假门禁）；②**计数不许漂**——写的是临界区内读到的绝对值而不是增量，且键丢失时走全量清点而非当成 0（U-06：住满的机器不会因为丢键再收 100 个；镜像：删掉 2 个后必须真能再注册 2 个）；U-07 验清退后重算、U-08 验 reset 归零；③**满台要换台且不谎报**——`reason:'server-full'` 是机器可读信号，Worker 转达 `report-full` 再取候选，全部不可用时追加新台（U-05），成员表把 `full` 与人工 `sealed` 分开计（A-03d），代价如实写明：`full` 单向，解除只能人工。**旧实例不再发放任何新路由号**（fail-closed 503，G-05 与 U-01 各守一侧）。用户位发放改为 CSPRNG 散布在 1..999998 + 碰撞重试，U-03 断 100 个号的极差 >10,000 且相邻连号 <12 对（阳性自检，证明没退化成排号）。第八轮裁决补上 `identity` 带可选 `code`（§14.6），故不需要 FpIndex。**未闭合且不是遗漏**：`login`/`search`/`verify` 仍只查旧实例，新账号在里面查不到——K06 才接上昵称目录解析，`R-06c` 把这条现状钉成显式断言（免得将来有人以为已经切完了）。路由号发放器改纯数字 n+6 后，双端界面在接入 `displayRouteId` 之前会显示无分组的 7 位以上数字，属已知易用性欠账 |
| G4-K04c | **存量老账号登录时被动换号 + 旧号别名投递**（2026-10-01 第七轮裁决 §14.5.9 带出的新任务）：老账号下次登录时由服务端发一个新 `n+6` 路由号，写入 `hash(旧 6 位码) → 新路由号` 的别名条目，并明确告知用户「你的路由号已变」；此后按旧号来的投递须经别名目录解析后再按新路由号选实例，最终投到 `user-<新台号>` | 局部验证 | **建构 117 落地**。`server/src/alias-do.js` 新增独立 `AliasDO`（256 个 `alias-<bucket>`，`ALIAS_TTL_MS=180d`，`claim/commit/preempt/release/resolve` 全走内部令牌与错桶守卫）；`RegistryDO` 新增 `export/adopt/discard/retire/restore/login-by-code`，旧记录留 `renumberedTo` 墓碑；Worker 编排「导出→adopt→claim→rekey→retire→commit」并逐段补偿，旧码的 `/send`、`/ws`、notify-add、heartbeat/devices/bootstrap 都在入口改写为新码再转发。`scripts/test-renumber.mjs` **9/9**（A-00 状态机与错桶/令牌、R-01 首登换号与旧码 send/ws、R-02 换号后登录改密、R-03 180 天过期 410 点名、R-04 claim 失败补偿、R-05 未绑目录 fail-open、R-06 并发换号不重复、R-07 旧码管理路径改写、R-08 claim 后崩溃时投递不抢先 commit 且旧码 identity 先补 rekey/retire）；变异检查新增 6 条（不触发换号、send 不查别名、commit 不校验持有者、rekey 不校验 from、leased 不看墓碑直接 commit、恢复路径跳过 retire/rekey）**70/70 全部压红**且逐字节还原；`preflight` 接入新门禁并要求六个 DO 绑定齐全。**未闭合**：`login`/`search`/`verify` 仍读旧实例（K06）；未部署、未上真机，migration `v4` 须人工 `wrangler migration apply`；`/admin/prune` 不做 alias 256 桶扇出，依赖 TTL 惰性过期。 依据 appeal.md 第七轮与 plan.md §14.5.9 四条代价。**依赖**：K05（`hash → 单值` 的目录机件与租约）与 K04b（`AdminDO.allocate()` + 该台容量原子接纳）；旧码里没有服务器号，所以**没有目录就没有这条路**，这正是它排在两者之后的原因。**四条验收硬项**：①旧号仍能送达（阳性用例：换号后好友继续用 `588 459` 发消息，须抵达新实例）；②换号必须**原子**——旧号写入别名与新号写入 `UserDO` 之间任何一步失败都不能出现「两个陌生账号共用一个旧号」，跨 DO 无事务 ⇒ 沿用 K05 的租约口径并单独验一次中途失败；③过渡期终点挂 180 天清退，到期后旧号解析失败要给发起方**点名原因**（「对方已更换路由号」），**不得静默丢弃**；④双端引导：本机 `me.code`、服务端存档、好友侧显示三处一起收敛，UI 须让用户看见变更并有一键把新号发给好友的路径（建构 102 的档案迁移是硬依赖）。**与 §14.7 的张力已在文档里就地写明**：台号永不复用，用户路由号仅此一例可被替换，不得成为常规操作 |
| G4-K05 | `NickIndexDO` 按 `hash(昵称)` 分片，存**单值** `{routeId, fp, state}`；它是全集群**唯一性锁**，不是查询目录。实现带租约三步：`claim(nick→routeId, state=leased, ttl=60s)` → 写账号 → `commit(state=bound)`；`claim` **从不自动抢占**别人的条目，一律回 `409` 并把当前持有者与 `live` 交回调用方，抢占只走带观察值的 `preempt`（CAS） | 局部验证 | `server/src/nick-index-do.js` + `scripts/test-nick-index.mjs` **16/16**（夹具：3 个 rank + 一个存量 6 位码形状，真 `RegistryDO` 与真 `NickIndexDO` 组合，不用打桩——打桩会让「条目写进错误的桶」这类失效根本没机会发生）。**已接进真实路径**：`/registry/bootstrap` 与 `/unbootstrap` 都过锁（Worker 编排，DO 之间没有可用 `.fetch`），所以它不是待接线地基。stage-plan 点名的「claim 后故意不 commit，第二次注册必须成功」= N-02，并配了对偶的 N-03「租约过期但账号确实存在 ⇒ 不得让名」。**落地时改掉的两处设计漏洞**：①原方案把「不存在**或租约过期」**并列成可抢占条件，但过期只意味着上次注册没走完 commit，不等于账号不存在——照原文实现会把活人的显示名让给陌生人；现在过期与否只是 `live` 字段，抢占必须带观察值走 CAS，且 Worker 在该路径上顺手把条目修成 `bound`（否则原主以后每次注册都被自己的僵尸租约绊住）。②本人给自己**已经持有**的名字重自举会被老索引误判成重名（换设备重做验证码是正常路径），须放行而不是 409。其余钉住的性质：老索引「首次触碰即迁」（不需要一次性批处理）、改名与取消自举必须释放旧名（口径与建构 104 逐字一致）、`commit`/`release`/`adopt` 只认持有者、锁全部端点与两条内部回查口（`GET /registry/account`、`/nick-owner`）都要内部令牌且配「带令牌必须放行」的镜像、缺绑定时 fail-closed 返回 503 而不是跳过唯一性检查、编排前设边缘限流（N-14 断「超限后内部调用次数不再增长」）、响应面无在线态与凭证字段（含植入式阳性自检）。`preempt` 的并发 CAS 用 `Promise.all` 两名注册者抢同一僵尸验「恰一胜一败」。**部署前置**：`NickIndexDO` 是新 DO 类，须先人工跑 `wrangler migration apply`（`wrangler.toml` 另开 `v3` tag，未塞进已应用的 `v1`/`v2`）；**迁移没跑就部署会让注册整条 503**——这是刻意的 fail-closed，不是缺陷。变异检查新增 19 条（其中「只撤一层 fail-closed」如实登记为等价变异，另配「两层全撤」那条可检出的），现 **54/54 可检出全部压红** + 2 条等价体，逐字节还原；`preflight` 已接入本门禁并要求打包产物里五个 DO 绑定齐全 |
| G4-K06 | 搜索改为按昵称解析：Worker → `NickIndexDO` 一次查询得唯一 routeId → 一次回查目标分片取 `lastSeen` → 返回结果。**集群内恒为 1 路，无扇出**；`matches[]` 仍保留数组形状，以便将来跨集群互联时返回多来源 | 局部验证 | **建构 118 落地**。`server/src/worker.js` 新增 `resolveNickTarget`/`handleSearch` 并升级 `handleLogin`（优先查 `NickIndexDO`，集群新账号直达目标台 `/login-by-code` 且不再误标 `renumbered:true`）；`server/src/dos.js` 导出 `ONLINE_MS` 并在内部 `/account`、`/nick-owner` 回传 `lastSeen`。`scripts/test-search-verify.mjs` **K-00..K-05**（3 个 rank + 存量老码）验证：跨 3 台搜索恒为 1 路无扇出、不存在/超短返回 200 空数组、目标分片已删除账号时自愈清掉 `NickIndexDO` 死条目、存量老账号首触迁移进 `NickIndexDO`。变异检查新增 3 条搜索/登录变异全部压红。未部署、未上真机 |
| G4-K07 | 只读管理面：`GET /admin/cluster`（成员表与占用）、`GET /admin/server/:rank`（账号列表）、`GET /admin/quota`、`GET /admin/audit`；写侧 `POST /admin/cluster`、`/admin/lock`、`/admin/quota` | 局部验证 | **建构 119 落地**。`server/src/admin-do.js` 新增 `GET /admin/quota`、`GET /admin/audit`（cursor 分页、上限 500 条裁剪）、`POST /admin/audit/record`（白名单字段）与 `POST /admin/quota` 支持 `daily:null` 重置不限量；`server/src/dos.js` 新增内部受控 `GET /registry/admin-accounts`（仅投影 `routeId/nick/fp/listed/lastSeen/created/deviceCount/renumberedTo`）；`server/src/worker.js` 挂齐 7 条 `/admin/*` 外部路由，统一经 `requireExternalAdmin` + 内部令牌 + SHA-256 脱敏 `ipHash` 审计落库，并封堵 `/registry/admin-accounts` 公共外溢。`scripts/test-admin-api.mjs` **5/5**（M-01..M-05，3 台 rank 1/2/3）与 `test-cluster-admin.mjs` 16/16 全绿，递归扫描全响应零凭证字段，校验审计不含令牌明文与完整 IP；变异检查新增 5 条全部压红（81/81）；`preflight.ps1` 已接入。未部署、未上真机 |
| G4-K08 | 身份码（credentialCode）**由服务器发放**，格式 `CFW7-3K9M-2QX4`：`CFW` 为品牌前缀、第 4 位作校验/版本位，随机部分 8 位 base32 ≈ **40 bit**；服务器端凭证 = 云端昵称 + 身份码 | 局部验证 | **建构 120 落地（服务端）**。新增 `server/src/auth.js`（落实 `plan.md §14.10` 不变量②）：去歧义 32 字符表 + 互素加权校验位（100% 拦单字符错字与相邻换位）、CSPRNG 无偏生成、加盐哈希与常量时间比对、以及 IP + 昵称双维度连续失败 5 次指数冷却锁定（成功只清昵称计数不清 IP 计数）。`RegistryDO.identity()` 支持无密码注册直接签发 12 位身份码且仅存 `credSalt`/`credHash`；`login`/`loginByCode` 支持 `{ nick, credentialCode }` 主路径并兼容旧密码自动补发身份码。`scripts/test-credential-auth.mjs` **5/5**（C-01..C-05，3 台 rank 1/2/7），变异检查新增 5 条全部压红（86/86）；`preflight.ps1` 已接入。遗留：桌面端 `/login` 与双端展示/保存身份码 UI 随 K09 一起接入；未部署、未上真机 |
| G4-K09 | 真认证：`/ws`、`/send`、`/registry/identity` 要求密钥持有证明或凭证校验 | 局部验证 | **建构 121 落地**。`server/src/auth.js` 实现 X25519 Challenge-Response（`SHA-256(X25519)` 与桌面 `crypto:shared`/移动 RFC 7748 逐字节一致）+ 12 小时无状态 HMAC-SHA256 Session Token；`RegistryDO` 新增 `/auth/challenge`（60s 内存态）与 `/auth/verify`（严格单次消费防重放）；`Worker` 在 `/ws`、`/send`、`/notify-add`、`/bootstrap`、`/unbootstrap`、`/heartbeat`、`/devices*` 与带 `code` 的 `/identity` 入口强制验签并核对归属（缺/篡改/过期 401、跨账号冒充 403、生产缺 `SESSION_SECRET` fail-closed 503，均零 DO 调用）。双端网络层与桌面 `loginWithCredential`（解 A-015）已接线。`scripts/test-session-auth.mjs` **5/5**，变异检查 **92/92 全部压红**；已通过本地真实端到端实验（`scripts/experiment-cluster-e2e.mjs`）。未部署上云、未上真机 |
| G4-K10 | 服务器网络（烫手山芋/多跳不保留）：`/relay/forward` 端点签名预留、`hopLimit` 递减、跨集群路径禁用 `stash()` | 局部验证 | **建构 123 落地（协议留位）**。`server/src/dos.js`（`RelayDO`）与 `server/src/worker.js` 预留 `POST /relay/forward`（`cfw-forward-v1`）：强校验 `nextHop`/`hopLimit (1..8)`/`payload (<=128KB)`，回传递减后的 `nextHopLimit` 与 `persisted:false` 并返回 `501` 未启用；严禁写入任何 DO 存储或调用 `stash()`，且 `/signal/forward` 直接 400 拒绝。`scripts/test-relay-forward.mjs` **3/3**，变异检查新增 2 条（94/94 全部压红）；`preflight.ps1` 已接入。跨集群真正实现排在公开 Beta 之后 |
| G4-K11 | 加好友寻址契约：`/registry/verify` 与 `/signal/notify-add` 以**昵称 + 验证码**为入口，由 Worker 查 `NickIndexDO` 解析出唯一 routeId 后路由到目标那台；**不接受裸 fp 或裸 routeId 直接试码**，也不要求客户端提供 routeId | 局部验证 | **建构 118 落地**。`server/src/worker.js` 新增 `verifyByNick`/`handleVerify` 并改写 `/signal/notify-add` 入口为 `toNick + vc`；`server/src/dos.js` 的 `verify()` 改以 `nick` 为必填入口并回传 `fp` 供防自加检查；双端同步改用昵称入口（`client/renderer/js/app.js`、`client/renderer/js/net.js`、`mobile/app.js`）。`scripts/test-search-verify.mjs` **K-06..K-09** 与 `test-shard-routing.mjs` R-04/R-06c/R-08b 验证：裸 `fp`/裸 `routeId`/裸 `toFp` 一律 400 且零 DO 调用、按昵称精准投到目标台、试码 30 次/分预算落在目标那一台互不影响、命中死条目 404 并自愈清理。变异检查新增 3 条 verify/notify-add 变异全部压红（76/76）。未部署、双端产物未重建上真机 |

**G4 出口状态：局部验证。** 线上接口和错误码已有冒烟；管理面绕过、昵称全表扫描、分页截断、连接抢占与路由号随机源五项 P0 已封堵并配有可失败门禁（`scripts/test-server-hardening.mjs`，6/6 变异检查全部能把对应门禁压红）。真认证（C10）、限流跨分片一致性、配额观测、审计、迁移和威胁模型尚未闭合。按 2026-09-30 裁决，本阶段**先于 G2 收口**推进。

## 7. G5 · 正式构建与发布

### 7.1 任务

| ID | 任务 | 状态 | 验收证据 |
| --- | --- | --- | --- |
| G5-R01 | Windows 代码签名、安装器元数据、托盘/任务栏图标干净环境验收 | 未开始 | 安装截图、签名检查 |
| G5-R02 | Android release keystore、APK/AAB、`versionCode` 自动递增 | 未开始 | 构建 manifest、签名校验 |
| G5-R03 | 一条命令构建 Windows、Android、后台包和 SHA-256 清单 | 局部验证 | `scripts/build-all.ps1`、构建日志和 `manifest.json` |
| G5-R04 | 自动运行 Playwright、协议测试、ADB 安装/启动/抓日志/截图 | 局部验证 | `scripts/preflight.ps1`、`scripts/check-brand-assets.ps1`、`output/verification/G5/20260902-mobile-blob-streaming-final/result.json`；语法、服务端负向测试、附件缓存与 envelope/schema/控制/缩略图/共享并发/资源保护/续传/移动二进制缓存回归、Android 文件选择器与移动系统分享 wiring、品牌资源透明度/跨端 SHA-256 同步、产物校验、单台 ADB 安装/启动/前后台恢复/logcat 已自动执行；Playwright 页面截图与双实例联测已独立运行——桌面双实例 15/15（`output/verification/G5/20260910-desktop-joint/`）、桌面↔Android 模拟器移动端配对 13/13 及附件/恢复码扩展 6/6（`output/verification/G5/20260911-emulator-mobile/`，CDP 驱动真实 Electron 与模拟器 APK 实链路互通，按铁律记局部验证）；真机报告仍待实机 |
| G5-R05 | 覆盖升级、卸载保留数据、重装恢复、失败升级回滚 | 未开始 | 升级矩阵和回滚记录 |
| G5-R06 | 发布包、后台包、配置和签名材料分离 | 局部验证 | 包内容扫描、密钥扫描 |
| G5-R07 | 崩溃收集脱敏，不上传消息明文、私钥、验证码和完整联系人数据 | 未开始 | 脱敏样本和负向测试 |
| G5-R08 | 生成发布说明、已知问题、回滚手册和用户数据迁移说明 | 未开始 | release notes、runbook |

### 7.2 G5 出口检查

- [ ] G2 真机矩阵、G3 Android 正式壳和 G4 云端安全出口均已通过。
- [ ] Windows 安装包和 Android APK/AAB 可从干净环境安装。
- [ ] 覆盖升级、卸载、重装、回滚和数据恢复无 P0/P1。
- [ ] 所有产物有版本、提交号、构建时间和 SHA-256。
- [ ] 发布包不包含 API 管理令牌、授权缓存、私钥或测试账号。

**G5 出口状态：局部验证。** 当前构建产物只能用于联调，不得标记为公开发布。

## 8. G6 · 体验增强（核心稳定后）

以下项目只有在 G5 通过后才可进入排期：

- [ ] 群聊体验增强、引用、表情回应和更完整的联系人分组。
- [ ] 本地全文搜索、消息筛选、历史索引优化。
- [ ] 托盘通知、更多账号管理、设备管理体验。
- [ ] 文件任务中心、带宽策略和共享任务可视化。
- [ ] 双棘轮、前向保密和更细粒度的密钥轮换。

**G6 出口状态：暂缓。** 任何 G6 任务不得以降低 G2/G3/G4/G5 的验收标准为代价提前合并。

## 9. 发布门槛与停止规则

### 9.1 内部测试版

必须满足：

- G0、G1、G2 出口通过。
- Windows↔Windows、Windows↔Android 真实设备通过。
- 图片/文件双向预览、落盘、恢复和 SHA-256 通过。
- `✓×`/`✓`/`✓✓` 语义在聊天列表和详情页一致。
- 无 P0/P1 阻塞，已知 P2 有明确规避说明。

### 9.2 公开 Beta

在内部测试版基础上，还必须满足：

- 两台 Android + 一台 Windows 通过核心矩阵，包含 Android↔Android。
- G3、G4、G5 出口通过。
- 签名包可干净安装、升级、回滚和恢复。
- 云端具备限流、配额告警、管理员审计和半年清退演练。

### 9.3 停止/回退规则

- 出现数据丢失、私钥泄露、消息明文上云、错误设备路由或附件校验不一致，立即停止当前阶段并回退。
- 出现 P0/P1 时冻结 G6 和新功能合并，只允许修复、测试和文档更新。
- 构建产物与提交号、manifest 或 SHA-256 不一致时，不得交付测试设备。
- 任何未经脱敏的日志、截图或测试账号进入发布包，必须重新构建并重新审查。

## 10. 每阶段交付模板

每完成一个阶段，在 `history.md` 追加一条记录，至少包含：

```text
阶段：Gx
范围：完成了什么，明确没做什么
状态：未开始 / 已写代码 / 局部验证 / 双设备通过 / 可发布
证据：命令、设备、网络、日志、截图、manifest
遗留：P0/P1/P2、已知限制、回滚点
下一步：唯一下一阶段入口
```
