# readme.md — chat for world 项目说明

> 文档五大件：[agent.md](agent.md) 公约 · 本文件 项目说明 · [history.md](history.md) 开发经历 · [plan.md](plan.md) 计划与真实状态 · [appeal.md](appeal.md) 开发诉求（想法流动与总结）；阶段执行细则见 [stage-plan.md](stage-plan.md)；计划一致性检查见 [scripts/check-plan.mjs](scripts/check-plan.mjs)；云端限流规范见 [docs/rate-limits.md](docs/rate-limits.md)；统一构建入口见 [scripts/build-all.ps1](scripts/build-all.ps1)；界面验收基准为 [demo.html](demo.html)。
>
> **状态以 `plan.md` 最新审计为准。** 历史里的“完成”表示当时的代码建构或局部验收，不等于双设备通过，更不等于可发布。

## 1. 当前真实状态（2026-11-26）

| 能力层 | 已写代码 | 已验证证据 | 当前状态 | 尚缺证据/工作 |
| --- | --- | --- | --- | --- |
| Cloudflare Worker / RegistryDO / SignalDO / RelayDO / AliasDO / 移动网关 | 有 | 线上接口、错误码、心跳、网关冒烟；本地限流 429/Retry-After、schema 负向和半年清退模拟；2026-09-30 建构 104 封堵五项 P0（管理面绕过、昵称全表扫描、分页截断、连接抢占 DoS、路由号随机源）并有 6/6 变异检查的可失败门禁；建构 117 落地存量老号被动换号与旧码别名投递（`AliasDO` 256 桶、180 天 TTL、`test-renumber` 9/9）；建构 118 落地 `G4-K06` 搜索/登录按昵称解析与 `G4-K11` 加好友寻址契约（`test-search-verify` 10/10）；建构 119 落地 `G4-K07` 只读/受控管理面与脱敏审计（`test-admin-api` 5/5）；建构 120 落地 `server/src/auth.js` 与 `G4-K08` 12 位 `CFW` 身份码凭证及双维冷却锁定（`test-credential-auth` 5/5、变异检查 86/86） | **局部验证** | 真认证（K09，X25519 密钥持有证明 + Session Token）与桌面端 `/login` 接入、生产压测、配额观测；migration `v2/v3/v4` 与集群链路尚未上真实云端/真机验收 |
| Windows 身份、账号、聊天、通讯录、空间、文件页、托盘 | 有 | 浏览器走查、语法检查、统一构建、单台 ADB 预检；最新桌面 token 已写入 | **局部验证** | 最新双主题/禁用态截图、头像与 Logo 多尺寸、干净安装回归 |
| E2E 文字消息、回执、P2P/Relay | 有 | CDP 驱动真实 Electron 双实例联测 15/15（`output/verification/G5/20260910-desktop-joint/`，含持久化回归）；桌面 Electron↔Android 模拟器 APK 实链路配对 13/13（双向加密消息、验证码加好友、已读回执、空间同步，`output/verification/G5/20260911-emulator-mobile/`） | **局部验证** | 两台真实设备/不同网络最终回归 |
| 图片与文件消息 | 有 | 新消息使用 `fileId` 元数据、桌面加密缓存、Windows 接收分块独立加密落盘、移动 IndexedDB 二进制 `Blob`/`ArrayBuffer` 缓存与分块暂存；恢复发送优先按 Blob slice 读取，网络 envelope 仍在边界编码；图片增加受限缩略图即时预览；桌面/移动端接入本地“我的共享”并发槽位和无产品文件大小上限的资源保护；移动已落盘附件增加 Web Share API 入口并保留下载回退；附件断点续传协商已接线；桌面→模拟器移动端 200KB（5×48000B 分块）中转传输逐字节一致并标记已下载（`output/verification/G5/20260911-emulator-mobile/`）；`scripts/test-attachments.cjs`、`test-attachment-schema.mjs`、`test-attachment-thumbnail.mjs`、`test-attachment-controls.mjs`、`test-share-queue.mjs`、`test-attachment-resource-guards.mjs`、`test-attachment-resume.mjs`、`test-mobile-attachment-binary.mjs`、`test-mobile-file-share.mjs` 覆盖缓存恢复、乱序/重复/缺块、SHA-256、字段拒绝、缩略图边界、本地暂停/继续/取消、并发调度 wiring、资源保护负向路径、续传 wiring、二进制本地缓存、Blob 分块读取和分享 wiring | **局部验证** | 旧消息迁移、10 MB 级双向传输、原图替换、UI 边界仍临时生成 Data URL、断网/重启双设备恢复、远端申请者历史/队列公平性、流式大文件压力和双设备证据；移动缓存 Keystore 加密、真实 Android 分享面板和下载管理仍待 G3 |
| 移动 Web/PWA 与 Android WebView Debug APK | 有 | Playwright 390/320 窄屏长中文截图、真实 Android 安装启动与前后台恢复；模拟器注册冒烟 5/5、桌面↔模拟器配对 13/13、恢复码清身份后 Keystore 密钥完整还原闭环（`output/verification/G5/20260911-emulator-mobile/`） | **局部验证** | 双设备消息/文件、系统字体缩放、后台切换与断网恢复 |
| Android Keystore 身份 bridge / 网络恢复 / 文件选择器 / FCM / Foreground Service | Keystore bridge、网络恢复监听、系统文件选择器有 | bridge 构建、APK 启动、WebView 存储与文件选择器静态回归 | **局部验证**（A01/A05/A07） | Keystore 真实账号迁移；真机选择/打开恢复；后台/锁屏/进程回收矩阵；下载、分享、FCM/前台服务仍待 G3 |
| 面向用户的 Windows/Android 发布 | 有构建产物 | Debug APK 可安装；Windows 包曾生成 | **局部验证（尚不可发布）** | 签名 release APK/AAB、干净机器安装、双设备全链路 |

当前最重要的结论：代码覆盖面已经很大，但“**双设备通过**”为 0 个完整产品能力，“**可发布**”为 0 个客户端版本。后续勾选必须服从这个状态口径。

统一构建：在项目根目录执行 `powershell -ExecutionPolicy Bypass -File .\scripts\build-all.ps1`，会依次构建 Windows 安装包/portable/启动器、Android Debug APK 和后台源码包，并在 `release/chat-for-world-<version>/manifest.json` 写入提交号、时间、产物路径、字节数和 SHA-256，同时记录工作区是否有未提交改动（`sourceDirty`）、状态摘要和工具链版本。构建后可执行 `powershell -ExecutionPolicy Bypass -File .\scripts\verify-release.ps1 -AllowDirty` 回算清单；不带 `-AllowDirty` 时，脏工作区产物会被拒绝作为发布包。统一预检 `powershell -ExecutionPolicy Bypass -File .\scripts\preflight.ps1 -OutputRoot output/verification/G5/<日期>` 还会执行计划一致性、服务端负向测试、服务端 P0 加固回归 `scripts/test-server-hardening.mjs`（管理路由可达性、昵称索引去扫描、清退分页、连接抢占封堵、路由号 CSPRNG，配套变异检查确认每条门禁都能被撤掉修复的改动压红）、附件缓存/schema/缩略图/暂停控制/并发调度/资源保护/断点续传回归、Android 文件选择器与移动系统分享 wiring、`scripts/check-brand-assets.ps1` 品牌资源尺寸/透明像素/跨端 SHA-256 同步检查和单台 ADB 安装/恢复检查。建立改造前回滚点可执行 `powershell -ExecutionPolicy Bypass -File .\scripts\create-baseline.ps1`，它会生成源码快照及清单。当前产物未签名，只用于联调。Cloudflare 环境隔离规则见 [server/ENVIRONMENTS.md](server/ENVIRONMENTS.md)。

### 进度快照

按 `plan.md` 的历史基线审计：33 个旧区块已有代码并完成局部验证（23 个基础区块 + 10 个移动试用扩展），0 个区块完成双设备验收，0 个客户端版本可发布。B31 是由 B24 覆盖的历史设计纪要，不重复计数；这个计数不把历史记录中的“完成”直接折算成产品完成率。

下一步顺序已经固定为：先完成加密附件本地缓存、分块进度/断点与 SHA-256；再用两台相互独立的 Android/Windows 设备回归注册、加好友、P2P/Relay、在线态、图片/文件和恢复；随后重打包并做干净环境安装；G3 当前已先写入 Android Keystore 身份 bridge，仍需真机迁移证据，再进入 FCM、前台服务和正式签名发布。

当前活动计划已从旧 B 编号切换为 `plan.md` 的 G0–G6：G0 基线冻结 → G1 体验与附件 → G2 真机可靠性 → G3 Android 正式壳 → G4 云端与安全 → G5 发布工程 → G6 体验增强。旧 B1–B42 只在 `history.md` 中用于追溯。

## 2. 产品边界与核心流程

chat for world 是个人/小圈子的隐私聊天软件：Windows 使用 Electron，手机当前使用复用 `mobile/` 页面的 WebView 试用壳，云端使用同一个 Cloudflare Worker 与 Durable Objects。所谓“安装包自带服务器”是客户端内置官方 Cloudflare 地址并自动连接，不是把 Wrangler/Worker 安装到每台用户电脑。

- **首启与登录**：首启填写昵称和至少 8 位恢复密码，客户端生成 X25519 身份；密码只用于加密恢复包，服务器不保存明文密码。已有账号可用“昵称 + 密码”恢复，但旧账号必须先在仍登录的设备补设恢复密码。
- **自举与发现**：自举把昵称发布到当前服务器；同一集群内昵称唯一。搜索只接受完整昵称，路由号不要求交给好友；加好友时才输入对方在自举时设置的验证码。
- **在线状态**：桌面与移动前台心跳约 45 秒，服务端 65 秒无心跳后判离线；正常退出会发送取消自举，崩溃/断电依赖 TTL。Android 壳已监听系统网络变化并通知 WebView 恢复信令/P2P，但后台 WebView 仍不承诺永久在线，原生 FCM/前台服务仍未实现。
- **设备与消息接受**：每个账号最多 2 台 Windows + 2 台 Android；自有设备自动显示为“我的电脑 / 我的手机”，无需邀请。发送必须在双方网络联通并建立 P2P/Relay 后完成；`✓×` 是本地阻塞队列，`✓` 是对方已收未读，`✓✓` 是已读。服务器不保存文字离线消息。
- **消息链路**：WebRTC DataChannel 优先，失败后经 RelayDO 转发密文；X25519 + AES-GCM 端到端加密。当前 P2P 代码已写并做过同机隔离联调，尚未完成两台真实设备验收。
- **网络环境**：桌面默认官方地址为 `*.workers.dev`；在 DNS 污染/拦截该域的网络（已实测部分大陆网络解析到无关 IP 导致连接超时）不可达。移动端 Pages 网关 `cfw-mobile-gateway.pages.dev` 边缘转发到同一官方 Worker/RegistryDO（实测 registry API 与 WebSocket 升级均正常），受影响网络的桌面用户可在首启向导选「自定义服务器」填该网关地址，与移动端默认网关同源互通。
- **附件边界**：新发送的图片/文件以 `fileId` 元数据消息关联独立的本地缓存，再经加密 envelope 按约 48 KB 字符分块传输；桌面缓存使用 `safeStorage` 包装文件密钥，Windows 接收端已经按块独立加密落盘并在完成时按序合并，移动试用壳新增 IndexedDB 分块暂存，仅在完成阶段组装 Data URL。当前已有直连背压、Relay 超时/有限重试、接收超时、SHA-256 校验、本地传输队列、接收端 `attachment-ack`、本地暂停/继续/取消和回退路径资源保护；附件正文不进入消息存档，任务按目标串行重试。旧历史和兼容输入仍可能包含 Data URL，移动数据库级加密、断点续传、完整失败恢复和双设备验收尚未闭合，因此不能标为产品完成。
- **本地化与多账号**：聊天、好友、空间和文件元数据优先本地保存；Windows 已有 DPAPI 加密存档和账号目录，移动身份 JSON 已有 Android Keystore bridge，原生多账号隔离仍未实现。
- **服务器保留**：用户通常不主动注销或清除本地账本；管理员可定期清退超过 6 个月未上线的服务器登记、路由和临时元数据，不删除设备本地聊天、空间或附件。
- **旧路由号与换号**：存量 6 位码账号下次登录时由服务端被动换成集群码，旧号在 180 天内仍是有效投递地址（`AliasDO` 解析后改写路由）。双端会同步本机存档并提示新号、自动复制；旧号到期后投递明确返回「对方已更换路由号」，不静默丢弃。
- **FCM 边界**：仅用于未来视频电话等紧急控制请求和安全提醒，不用于文字离线消息，也不承载消息明文。
- **桌面导航**：顶栏为聊天、通讯录、空间、文件管理；左侧是对应二级列表，右侧是选中项三级详情；飞页用于添加联系人、资料卡、设置和账号切换。

## 3. 分层拓扑

```text
┌────────────── 客户端 ──────────────┐
│ UI：聊天 / 通讯录 / 空间 / 文件管理 │
│ 应用：身份、账号、好友、消息、本地存档 │
│ 传输：WebRTC DataChannel → RelayDO  │
│ 信令：SignalDO；发现：RegistryDO    │
└────────────────┬──────────────────┘
                 │ HTTPS / WSS（服务器只见密文）
┌────────────────▼──────────────────┐
│ Cloudflare Worker + Durable Objects │
│ Registry / Signal / Relay + Pages 网关 │
└────────────────────────────────────┘
```

服务器可见昵称、路由号、公钥、在线状态、握手元数据和过路密文；服务器不可见消息内容、聊天记录、空间正文和私钥。

## 4. 稳定开发环境与产物

仓库根目录只放源码和五大文档；截图归档到 `output/screenshots/`；构建目录是临时产物。

```text
client/                 Electron Windows 客户端源码
server/                 Cloudflare Worker + Durable Objects 源码
mobile/                 移动 Web/PWA 与 WebView 单一页面来源
android/                Android WebView Debug 工程（非原生客户端）
mobile-gateway/         移动端 Pages HTTP/WebSocket 网关
release/chat-for-world-0.1.0/
  windows/              安装包、便携版、启动器
  android/              Debug APK
  backend/              Cloudflare 后台源码包
output/screenshots/     验收截图
```

常用命令：

```powershell
cd server; .\deploy.ps1
cd client; npm run dist
cd android; .\gradlew.bat assembleDebug
```

交付只从 `release/chat-for-world-0.1.0/` 取包，并记录 SHA-256。Debug APK 只能用于开发联调，不能作为正式发布版本。
