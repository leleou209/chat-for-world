# history.md — 开发经历

> 按时间倒序记录每次建构的思路、计划与执行结果，最新日期与最新建构置顶；倒带修正时不删除旧条目，标注其被哪次建构替代并另起新条目补记，保证文档与实际一体。
>
> **状态口径（自 B42/G43 起统一）**：历史中的“完成”只说明代码建构或当时的局部验收。产品成熟度必须按 `plan.md` 的四级状态判断：`已写代码`、`局部验证`、`双设备通过`、`可发布`。历史不改写当时事实；如与当前产品状态冲突，以最新活动计划和状态审计为准。
> **归档提示**：本文件只保留 **2026-11-26 之后**的近期开发经历。更早的建构史（**2026-08-30 – 2026-10-21**，含 B1–B42、建构 1–117 与集群前中期设计细节）已迁至 [docs/olddoc/history-2026-08-30-to-2026-10-21.md](docs/olddoc/history-2026-08-30-to-2026-10-21.md)；归档索引见 [docs/olddoc/README.md](docs/olddoc/README.md)。

### 2026-12-02

- **全端日系扁平水彩手绘美术重制 + 12 枚 60fps 真动态泡泡鲸贴纸包（Sprint 8：`37/37` 全绿，桌面/移动端实拍验收）**（局部验证）
  - **统一日系水彩手绘美术资产体系（`client/renderer/img/**`、`mobile/assets/**`）**：
    - 重绘并压缩落盘 6 套日系水彩预设头像（`av-whale` 原版、`av-hat` 毛线帽、`av-kite` 放风筝、`av-scarf` 红围巾、`av-hp` 耳机乐手、`av-sprout` 头顶小芽，单张仅 8–11 KB），彻底替换桌面端旧版扁平藏青色线条鱼，并同步为移动端设置页补齐一键 6 头像快选条（`ModalsLayer.vue` + `mobile/app.js`）。
    - 重绘 3 张分场景空态水彩插画（聊天空态 `empty-ocean-whale.jpg` 泡泡鲸与纸飞机、联系人空态 `empty-contacts.jpg` 双鲸互递爱心信封、文件空态 `empty-files.jpg` 纸船与星星漂流瓶）接入桌面端与移动端三个页面，彻底告别复读同一张静止图。
    - 同步升级首启欢迎页主视觉 `mascot-whale-hero.jpg` / `mascot-bubble-whale.png` / 应用图标及昼/夜双态吉卜力风海面水彩空间封面（`space-cover-day.jpg` / `space-cover-night.jpg`），并补齐 `@media (prefers-reduced-motion: reduce)` 无障碍动效收口。
  - **12 枚 60fps 真动态手绘风贴纸包单一真源化（`shared/stickers.js` + `scripts/sync-shared-clients.mjs`）**：
    - 收敛双端贴纸库至唯一真源 `shared/stickers.js` 并纳管 `npm run sync`；重制 12 枚 60fps 原生 SMIL 动态水彩泡泡鲸贴纸（会眨眼、摆尾、轻柔浮游、挥鳍、吐彩虹泡泡、冒 Zzz、转太阳、跳爱心、冒热气，保留全部旧 ID 并新增干杯/摸鱼喝茶/委屈巴巴/谢谢你 4 枚），通过 Playwright 12 宫格及移动端 6 屏实拍验收并顺手修正 `whale-hi`/`whale-ok` 动效锚点。

- **端侧完整加密迁移包 `cfw-local-backup-v2` 跨端互通 + 桌面/Android 模拟器全链路真机实测与 UI 视觉修缮（Sprint 7：`37/37` 全绿）**（局部验证）
  - **跨端完整迁移包 `cfw-local-backup-v2`（`client/local-backup.js`、`client/renderer/{index.html,js/app.js}`、`mobile/{net,app}.js`、`mobile-ui/src/components/ModalsLayer.vue`、`mobile/ui/f7-ui.{js,css}`、`scripts/{cfw,test-backup-v2}.mjs`）**：
    - 保持 PBKDF2(210000, SHA-256) + AES-256-GCM 字节格式与 `cfw-local-backup-v1` 100% 向后兼容；导出界面新增默认勾选「包含本机聊天记录、群聊名册与黑名单（完整迁移包 v2）」，超大内嵌 media（>256KB）在导出层安全剥离以防内存溢出，导入时自动按 `mid`/`id` 去重合并恢复历史、群名册与黑名单。
    - 新增第 37 项回归门禁 `scripts/test-backup-v2.mjs`（含 Node Crypto ↔ WebCrypto 真跨端双向互解、v1 兼容、错误密码与篡改拒收，共 32 条断言），`npm run check` 扩展至 `37/37` 全绿。
  - **桌面 Electron 与 Android 模拟器 `cfw_api36` 真机终验与视觉修缮（`client/renderer/css/app.css`）**：
    - 通过桌面端实拍发现并立即修复了 `#deskLockOverlay` 锁屏卡片与黑名单条目误用未定义 CSS 变量（`var(--surface)` / `var(--subtle)` / `var(--shadow-lg)`）导致锁屏卡片透明低对比度的视觉缺陷，统一收敛至主题变量 `var(--card)` / `var(--card2)` / `var(--sh-f)` 与暗色适配 `var(--warn-dim)`。
    - 完成最新 Debug APK 构建与 `emulator-5554` 4 屏真机实测：验证 3 行 `<textarea>` 自适应增高不遮挡、单会话静音与去重副标题、黑名单/`FLAG_SECURE` 防截屏开关/省电与高实时两档保活、以及外部系统级 `am start -a ACTION_VIEW -d "cfw://join?server=https://demo.example.com"` 一次唤起并预填服务器地址，`logcat` 零崩溃且模拟器已干净关机。

- **终端体验破局：双端 `cfw://` 系统深链 + 物理隐私屏/锁屏 + 用户级拉黑静音 + 手机多行输入与相机扫码（Sprint 6：`36/36` 全绿）**（局部验证）
  - **桌面端 Electron（`client/{main,preload}.js`、`client/renderer/{index.html,css/app.css,js/app.js}`）**：
    - 注册 OS 级 `cfw://` 协议深链（冷启动 `process.argv` / `second-instance` / `open-url` 捕获与 `consumePendingDeepLink()` 去重消费），支持未建号先缓存、进主页后自动唤起加入云服或加好友预填弹窗。
    - 新增窗口内容保护开关（`win.setContentProtection` 防截屏/录屏）与 `Ctrl+Shift+L` 快速锁屏磨砂遮罩（`#deskLockOverlay`，凭本地密码解锁）；新增 Windows 任务栏未读红点角标（`setOverlayIcon`）与托盘跨工作区总未读提示。
    - 落地纯本地用户级拉黑（`blockedPeers` 静默拦截消息/来电/好友申请，隐私页可解除）与 TOFU 公钥异常变更「新旧指纹并排对比」展开卡。
  - **Android 原生壳（`android/app/src/main/{AndroidManifest.xml,java/com/chatforworld/mobile/{MainActivity,KeepAliveService}.java}`）**：
    - 新增 `cfw://` 系统级 `<intent-filter>`（`singleTask`）与安全转义 `cfw-deep-link` 派发 + `consumePendingDeepLink()` 桥接。
    - 新增持久化 `FLAG_SECURE` 物理隐私屏（`setPrivacyScreen` / `isPrivacyScreenEnabled`，防截屏与多任务明文缩略图）。
    - `KeepAliveService` 升级为两档自适应保活策略：`balanced`（默认省电：5 分钟 `setAndAllowWhileIdle` 自愈 + 60s 息屏心跳）与 `aggressive`（高实时：30s 精确兜底 + 22s 心跳），Gradle Java 编译零错误。
  - **移动端 Vue UI 与回归门禁（`mobile/app.js`、`mobile-ui/src/**`、`mobile/ui/f7-ui.{js,css}`、`scripts/{cfw,test-sprint6-ux-and-privacy}.mjs`）**：
    - 聊天输入栏由单行 `<input>` 升级为 1–5 行自适应 `<textarea>`（含切换会话与草稿自动增高），释放手机端 Markdown 排版；补齐移动端单会话静音、纯本地 `blockedPeers` 拉黑管理、顶部头像跨工作区未读红点与 TOFU 新旧指纹对比。
    - 接入 Android `cfw-deep-link` 消费、隐私屏开关与保活档位选择器；二维码导入页新增原生摄像头实时扫码（`getUserMedia` + `BarcodeDetector` 优雅降级、关闭自动释放视频轨）并重构建 `f7-ui`；新增 `scripts/test-sprint6-ux-and-privacy.mjs` 纳入 `npm run check`（`36/36` 全绿）。

- **开源完成度补齐与自建运维真 Bug 清零（Sprint 5：`35/35` 全绿，`/console` 英文态实拍验收）**（局部验证）
  - **服务端运维真 Bug 修复、可观测性与容器加固（`server/node-server.mjs`、`server/src/worker.js`、`docker-compose.yml`、`docker-compose.dev.yml`、`server/cfw.env.example`、`server/systemd/cfw-server.service`）**：
    - 新增 `CFW_TRUSTED_PROXIES`（支持精确 IP、IPv4 CIDR 与 `::ffff:` 映射，默认仅信任环回地址）并在 `docker-compose.yml` 默认放行 Docker 内网网段，根治 Caddy 反代全服共桶限流隐患。
    - 修复 Linux 启动阶段解析 `CFW_PEERS=...#upstream/#peer` 未剥离片段、未传 `role` 的 Bug，并补首启 `secrets.json` 脱敏引导日志。
    - 新增管理员鉴权的 Prometheus `GET /metrics` 端点（零 `node:*`、零明文泄漏），输出 `cfw_info`、`cfw_mods_enabled_total`、`cfw_shards_total`、`cfw_users_total` 与 Linux 宿主遥测。
    - `docker-compose.yml` 切换为直接拉取 `ghcr.io` 预构建镜像（新增 `docker-compose.dev.yml` 保留本地 build overlay），并加固 `cfw-server.service` 最小权限指令。
  - **`/console` 中英双语与脱敏诊断（`admin-console/index.html` → `npm run sync` → `server/src/console-html.js`）**：
    - 新增 `#btnLangToggle`（84 键中英双语切换，通过 `sessionStorage` 记忆偏好、严守零 `localStorage` 门禁，英文态 5 个导航 Tab 稳排单行）与 `#btnCopyDiag` 一键复制零敏感信息 Markdown 诊断摘要，通过 Playwright 英文态双屏视觉验收。
  - **开源分发、文档去矛盾与外部贡献者 DX（`.github/workflows/release.yml`、`.github/dependabot.yml`、`readme.md`、`README.en.md`、`docs/{protocol-schema,issues,product-scope,MOD_DEVELOPMENT,DEPLOYMENT}.md`、`docs/screenshots/desktop-chat.png`、`CONTRIBUTING.md`、`package.json`、`scripts/{cfw,check-resilience,test-ops-and-metrics}.mjs`）**：
    - 新增 `release.yml`（tag 自动构建推送多架构 GHCR 镜像 + SLSA 溯源 + Win/Linux Electron & Android APK + `SHA256SUMS.txt`）与 `dependabot.yml`；新增 `npm run init:env` 一键强随机密钥与 `deploy:linux`，消除 `npm run doctor` 对外部贡献者报私人 `Host 'sg'` 警告。
    - 升级 `docs/protocol-schema.md` 至 Protocol v2、修正 `docs/issues.md` / `docs/product-scope.md` 过时矛盾段落、归档 `createrlog.md`、清理冗余 `ci.workflow.yml.example`；补齐桌面端实拍图与竞品定位对比表并拉齐中英 README、统一 9 个官方内置 Mod 计数；新增 `scripts/test-ops-and-metrics.mjs` 纳入 `npm run check`（`35/35` 全绿）。

- **`/app` 无痕临时云 App 与 `/console` 统一中心管理台新手体验精修 + 移动端微瑕清理（Sprint 4：`34/34` 全绿，Playwright 桌面+390px 窄屏复拍验收）**（局部验证）
  - **`/app` 无痕临时云 App（`server/src/web-app-html.js`）**：
    - 解除移动端侧栏默认全屏覆盖死锁（移除默认 `open`，新增 `#btnCloseSidebar` 显式关闭、半透明遮罩 `#sidebarBackdrop`、ESC 键退出与 `☰` 未读红点徽标）；修复窄屏 Toast 遮挡底部输入区问题、移除 `maximum-scale=1`、补 `env(safe-area-inset-top)` 与 16px 输入字号。
    - 新增「立即清除会话」二次确认弹窗（`#wipeModal`，默认焦点在「取消」），明确本标签页内存清除与服务器侧保留策略的诚实边界。
    - 重塑首屏为 3 步式引导并折叠技术细节，明确「我的加好友验证码」归属方向与「仅支持 1v1 无痕纯文本」能力边界；补齐 ZH/EN 全量双语与 `humanizeServerError`（含 bootstrap 409 / `nick already in use` 显式人话提示）；新增纯内存 `outbox` 离线补发队列与失败消息重试按钮（保持 `privateJwk`/`sessionToken` 严格仅留 RAM）。
  - **`/console` 统一中心管理台（`admin-console/index.html` → `npm run sync` → `server/src/console-html.js`）**：
    - 新增未鉴权极简连接引导门 `#connectGate`（隐藏空 `—` 面板，明示 `ADMIN_RESET_TOKEN` 来源与 401/403/断网人话提示，保留顶部 `#apiUrl`/`#adminToken`/`#btnConnect` 双向同步）。
    - 收敛 5 个导航 Tab 在宽屏稳定排在单行，窄屏（`<=640px`）改为单行横向滚动并修复 `.mod-grid`/`.cmd-grid`/`.toast` 与长路径 `#modsDirBadge` 溢出；抽取通用 `confirmAction` 覆盖封存分片、移除节点/连边/友邻、停用 L2 Mod、删除远程 Mod 与开启自动扩容等高危操作，拓扑策略切换补保存状态与失败回滚；增加单机单核提示、默认折叠版本发布镜像并中文化状态标签。
  - **移动端微瑕与回归门禁（`mobile-ui/src/components/ModalsLayer.vue`、`mobile/ui/f7-ui.js`、`scripts/{test-web-and-console-ux,cfw}.mjs`）**：
    - 消除移动端群聊「会话设置」顶部副标题重复文案（`端到端加密 · 端到端加密会话` → 单次展示并补英文映射）并重构建 `f7-ui.js`。
    - 新增 `scripts/test-web-and-console-ux.mjs`（14 个门禁项）并入 `npm run check`，扩展至 `34/34` 全绿；通过 Playwright 桌面（`1280×800`）与窄屏（`390×844`）8 屏实拍验收。

- **全端在线保活与假离线治理 + 桌面/移动端新手体验精修 + 服务端共享底座与开源工程化（Sprint 3：`33/33` 全绿，桌面/安卓模拟器/Web 四端视觉验收）**（局部验证）
  - **四层保活与唤醒快连防假离线（`client/main.js`、`client/renderer/js/net.js`、`mobile/net.js`、`server/src/dos.js`、`android/app/src/main/java/com/chatforworld/mobile/{KeepAliveService,NativeWsClient,MainActivity}.java`、`scripts/test-keepalive-and-reconnect.mjs`）**：
    - Electron 禁用后台窗口节流（`backgroundThrottling: false` + 抗节流启动参数）、接入 `powerSaveBlocker` 与 `powerMonitor` 休眠唤醒恢复钩子；桌面/移动端 WS 改为探活确认后再断、响应服务端 JSON `ping`→`pong`、在 `focus`/`visibilitychange` 触发快速重连并补发 `watch` 与 `pull-pending`。
    - 服务端 `dos.js` 将 `ONLINE_MS` 与 `WS_STALE_MS` 放宽至 `150s`、驱逐前先发 JSON ping 探活、并在 `SignalDO` 补齐 `pull-pending` 拉取（继续零 `node:*`、零明文留存）；Android 原生 `dispatchNativeWsEvent` 在 `close`/`error` 时同样唤醒 WebView 计时器，并加固双层 RFC6455+JSON 心跳与前台保活通道。
  - **桌面端与移动端 UX 精修（`client/renderer/{index.html,css/app.css,js/app.js}`、`mobile/app.js`、`mobile-ui/src/{components/{ChatDetailPane,ModalsLayer}.vue,styles/theme.css}`、`mobile/ui/f7-ui.{js,css}`）**：
    - 彻底拆分「本机与通用设置」与「当前云端服务器」标签页（桌面端固定弹窗高度防切页跳动、条件显示自定义壁纸控件、修复错别字与空态图标误放大）；阅后即焚从输入栏迁入独立「会话设置」并与「清空/销毁本会话」清晰隔离。
    - 桌面端修复首屏大留白与示例群首击不可用问题（增设 `[示例]` 徽标、快捷引导卡与「清理示例对话」）、重排工作区侧栏并区分图标、精简「加入服务器」表单与黑话；移动端重构建 `f7-ui` 并齐平中英双语。
  - **服务端底座收敛、开源基建与四端实测（`server/src/runtime/base.js`、`server/src/{alias-do,worker,plugin-host,cluster-runtime,federation}.js`、`Dockerfile`、`docker-compose.yml`、`CONTRIBUTING.md`、`SECURITY.md`、`README.en.md`、`readme.md`、`.github/{PULL_REQUEST_TEMPLATE.md,workflows/ci.yml}`、`scripts/{cfw,test-alias-batch-and-base,test-server-hardening}.mjs`）**：
    - 抽离共享运行时工具 `server/src/runtime/base.js`，新增 `AliasDO /resolve-batch` 批量路由解析，修绿并纳管 `test-server-hardening.mjs`；完善开源许可证/安全边界声明、英文 README、PR 模板与 CI Windows/Docker 验证矩阵；`npm run check` 扩展至 `33/33` 全绿。
    - 完成桌面端 7 屏后台 GUI 截图终审、Android 模拟器 `cfw_api36` Debug APK 全新安装 6 屏验收（`KeepAliveService` 前台保活正常、`logcat` 零致命报错）以及 Playwright 三端 Web（`/app`、`/console`、Mobile Web `390×844`）视觉验收。

- **服务端协议/持久化加固 + 前端/移动端去卡顿去抽搐 + E2EE 单一真源收敛（Sprint 2：`30/30` 全绿）**（局部验证）
  - **服务端协议健壮性与资源配额（`server/node-storage.mjs`、`server/src/{plugin-host,worker,federation}.js`、`scripts/cfw.mjs`、`scripts/test-server-protocol-and-limits.mjs`）**：
    - Node WS 适配器补齐 RFC 6455 continuation 分片重组、客户端帧强制 `masked` 校验（未掩码 `close(1002)`）、分片期 ping/pong/close 控制帧交错与整条重组消息 512KB 上限（超限 `close(1009)`）。
    - Linux `PersistentDOStorage.flushSync()` 将 `.bak` 整库备份改为 5 分钟 / 50 次 flush 节流，大幅缓解高频心跳写放大，同时保留原子临时文件 + `rename` 与 `.corrupt` 恢复语义。
    - `plugin-host.js` 为 `memBlobFallback` 补齐总字节/单件/条数配额与 LRU 淘汰、为远程 Mod 响应增加 8MB 字节上限，并如实注明本地 Mod 的宿主信任模型；`worker.js` 为 `/mux/ws` `earlyMessages` 超限改为显式 `close(1009)` 并补顶层 `fetch` 统一 JSON 500 + `reqId`；`federation.js` 强校验 `requireSessionAuth` 并为 `userInbox` 增加 14 天 TTL 与全局上限清理；`buildAndroidRelease()` 补齐前置 `buildMobile()` 联动。
  - **多端流畅度、去抽搐与单一真源（`shared/e2ee-envelope.js`、`client/renderer/{index.html,js/{app,net,e2ee-envelope}.js}`、`mobile/{index.html,app.js,net.js,e2ee-envelope.js,ui/f7-ui.js}`、`mobile-ui/src/components/{ChatDetailPane,ChatSessionList}.vue`、`server/src/web-app-html.js`、`scripts/{sync-shared-clients.mjs,test-ui-perf-and-envelope.mjs}`）**：
    - 收敛双端 1v1 E2EE AAD/时间窗/IV 防重放至唯一真源 `shared/e2ee-envelope.js` 并纳入 `sync-shared-clients.mjs` 强制门禁。
    - 桌面端 `renderMessages()` 引入首个可见消息 `mid + offsetTop` 滚动锚点防翻历史漂移、加 Markdown 缓存，群聊账本补录改为整批去重/排序/单次持久化与渲染。
    - 移动端 `persist()` 引入 400ms 防抖与关键路径 `persistNow()` 防同步写盘阻塞；`ChatDetailPane.vue` 默认末 80 条窗口化 + 加载更早 + Markdown 缓存；`ChatSessionList.vue` 搜索加 180ms 防抖；重构建 `mobile/ui/f7-ui.js`。
    - `/app` 阅后即焚倒计时改为原地更新 DOM 文本，不再每秒整表重绘强拉到底；`npm run check` 扩展至 30/30 全绿。

- **安全边界收口与全量门禁补齐（Sprint 1：`28/28` 全绿）**（局部验证）
  - **客户端 E2EE 与隐私加固（`client/renderer/js/{net,app}.js`、`mobile/net.js`、`server/src/web-app-html.js`、`scripts/test-e2ee-hardening.mjs`）**：
    - 1v1 AES-256-GCM 密文信封补齐明文头与 AAD 绑定（收发指纹、`mid`/`ts` 或 nonce），解密侧强制校验期望发送方、接收方、时间戳窗口与 IV 重放，拒绝恶意服务器反射与重放攻击。
    - 音视频通话 SDP/ICE 信令改为密文封装（`call-enc`）传输，不再以明文经过 `SignalDO`。
    - `/app` 无痕临时云端 `privateJwk` 与 `sessionToken` 严格仅留内存，不再写入 `sessionStorage`。
    - 桌面端云盘文件密钥从明文 `localStorage` 迁移至加密安全存储并清理旧键；在线导入本地备份后强制重置 `NET` 密钥缓存并重连认证。
  - **服务端权限与构建/CI 门禁补齐（`server/src/mods/cloud-drive.js`、`server/src/worker.js`、`mobile-gateway/_worker.js`、`scripts/{sync-shared-clients,cfw}.mjs`、`docs/rate-limits.md`、`scripts/test-cloud-drive-auth.mjs`）**：
    - `cloud-drive` `/list` 与 `/download` 增加私有房间上传者校验与全服枚举阻断，最小化公开元数据；`/admin/reset` 与 `/admin/prune` 统一走 `requireExternalAdmin` 常量时间鉴权。
    - 收窄 `mobile-gateway/_worker.js` 公网代理白名单，移除 `federation`/`cluster` 控制面路径；对齐 `docs/rate-limits.md` 与 `dos.js` 的 WS 顶替语义。
    - 将 `ui-schema.js` 纳入桌面同步校验、`buildAndroid()` 联动 `buildMobile()`，并将 6 个核心安全套件与 2 个新增回归测试并入 `npm run check`（28/28 PASS）；新增 `AGENTS.md` / `CLAUDE.md` 引导至 `agent.md`。

### 2026-11-29

- **建构 171 · 入网即激发主动探网（绿色插件自动连网 / 黄色降分插件待大服审批）+ 小服接同伴担保探测 + 跨大网 2 跳公开摘要同步 + 分层 Cron 巡检与老用户高危离线撤离（`v0.1.171`）**（局部验证）
  - **入网探网与担保人机制（`server/src/{trust-wall,federation,worker}.js`、`server/node-server.mjs`、`server/wrangler*.toml`）**：
    - 新增 `probeTargetServer` 主动探网引擎（`/health` 能力与核数验真 + `401/404` 安全底线黑盒探针 + 4 路并发延迟试探 + 黄色降分插件识别 `offline-mailbox / cloud-memory / cloud-storage / history-archive / message-cache`）。
    - 新增 `POST /trust/apply`：纯合规零留存小服探网通过后**自动连入联邦并上墙 `newborn`（本大服作担保人）**；含云端记忆等黄色降分插件的服务器标黄 `warning` 进入稳定性考察与大服管理员审批队列（`POST /admin/trust/approve-join`）；勾选 `skipProbe` 的则以 `unverified` 陌生服维持转发。
    - 新增 `POST /trust/peer-introduce`：小服接入同伴小服时向担保大服报备，触发一次新生探测并记录 `sponsoredBy` + `introducedBy`。
    - 新增跨大网 `public-summary` 限 2 跳同步（仅同步公开已核验/新生摘要，严禁扩散私有服与陌生小服）；落地 30 天黑名单到期自动回落 `warning`（绝不自动变绿）与 `runScheduledTrustProbes` 分层错峰巡检（CF Workers `scheduled()` 每 15 分钟 Cron + Node 大服定时器，新生满 7 天在线率 ≥95% 自动晋升 `verified`）。
  - **双端 UI 与高危撤离（`mobile-ui/src/components/ModalsLayer.vue`、`client/renderer/js/app.js`）**：
    - 评分墙卡片透明展示「担保大服」「引荐同伴」与「黄色降分插件提示」；老用户面对已被 30 天封锁的旧服时，在禁连禁聊前提下提供「离线导出本地备份」与「一键移除高危服」安全撤离通道；[test-trust-wall.mjs](scripts/test-trust-wall.mjs) 扩充至 8/8 全部通过。

- **建构 170 · 大服联合制评分墙插件（`trust-wall`，≥10 核准入）+ 陌生未核验服转发与检索上报 + 高危驱逐与 30 天 IP/分级 DNS 封锁 + 双端服务器搜索器与三禁拦断（`v0.1.170`）**（局部验证）
  - **服务端大服联合评分墙插件（`server/src/{modules,admin-do,trust-wall,federation,worker}.js`、`server/node-server.mjs`）**：
    - `modules.js` 硬执行 `MIN_TRUST_WALL_CORES = 10` 准入门禁（仅 `>= 10` 核宿主机或 `cf-cluster` 可激活 `trust-wall`，低于 10 核自动剥离插件并返回 `403`）。
    - 新增五态评分墙（`verified` 绿 / `newborn` 蓝 / `unverified` 灰陌生 / `warning` 黄预警降档 / `high-risk` 红高危封锁）：已连集群但未申请核验网络结构的小服准确标为 `unverified` 并维持联邦正常转发意愿；支持客户端通过 `POST /trust/sighting` 主动上报检索与加入情况；普通登录用户通过 `POST /trust/report` 仅触发降档预警（`warning`），绝不可直接拉红。
    - 落地 **不对称传播铁律（「变红全网通报，转绿逐服亲证」）**：大服管理者签发 `POST /admin/trust/high-risk` 立即全网广播 `/federation/trust-sync`，将犯规服**驱逐出联邦集群**（`/federation/send` 与 `/federation/forward` 返回 `403`）并写入 **30 天全网黑名单**（同时封锁 IP 与按二级主域整域 / 三级及以上子域精确防连坐的 DNS 规则）；`POST /admin/trust/verify-green` 仅转绿本大服自身视图并同步队友进度背书，绝不自动把其他大服洗绿。
  - **双端服务器搜索器与高危三禁强封锁（`mobile/app.js`、`mobile-ui/src/components/ModalsLayer.vue`、`client/renderer/{index.html,js/app.js,css/app.css}`）**：
    - 双端接入大服评分墙搜索器（展示核数、功能件编排、五态安全级、大服复核进度与普通用户危险预警入口）；加入陌生未核验服弹出单方面风险确认并主动上报检索/加入。
    - 对命中 30 天全网黑名单的高危服务器严格执行三禁：**禁止新用户加入、禁止老用户打开、禁止建连与信息传递**；新增专项运行时协议验收套件 `scripts/test-trust-wall.mjs`（5/5 PASS）。

- **建构 169 · 双向同意转本地 P2P 握手 + TOFU 公钥钉扎防魔改服 MITM + 手机视频通话高清高帧率（480p/720p/1080p/60fps）与 Opus FEC 弱网防丢包引擎（`v0.1.169`）**（局部验证）
  - **双向同意转本地关系协议（`mobile/app.js`、`client/renderer/js/app.js`、`mobile-ui/src/components/{ChatDetailPane,ContactDetailContent}.vue`）**：
    - 废弃单方面硬转提前泄漏 `localNick` 与 ICE 候选的旧逻辑，升级为两阶段协议 `local-promote-req` → `local-promote-ack` / `local-promote-reject`：发起方仅发出申请且绝不提前发送本地昵称或开启 P2P；对方在聊天顶栏或资料卡明确点击「同意」后，双方才同步建立本地 P2P 关系并互换本地昵称；资料卡清晰展示「关系与隐私层」及「结识来源服务器」。
  - **TOFU 公钥钉扎防魔改服 MITM**：
    - 首次添加好友钉扎 `pinnedPub`，后续重加或路由刷新若检测到同 `fp` 公钥异常变更，严禁静默覆盖，立即写入 `pubAlert` 阻断发送并在会话顶栏弹出安全警报，需线下核验指纹后手动信任或拒绝。
  - **手机与桌面视频通话高清高帧率 + 全链路防丢包抗弱网（`mobile/call.js`、`client/renderer/js/call.js`、`mobile-ui/src/components/ModalsLayer.vue`）**：
    - 新增 4 档可切换视频预设（`省流 480p@24`、`高清 720p@30` 默认、`超清 1080p@30`、`高帧 720p@60`），支持设置页预选与通话中点击 `🎞` 实时无断流热切（低端镜头自动降级保通）。
    - 接入 SDP Opus 带内前向纠错（`useinbandfec=1;usedtx=1;maxaveragebitrate=36000`）、优先硬件加速 H264（完整保留 RTX/RED/ULPFEC 重传与纠错载荷）、`degradationPreference: 'maintain-framerate'` 与 `contentHint: 'motion'/'speech'`。
    - 手机端新增每 2 秒 `pc.getStats()` 实时质量遥测胶囊（分辨率/帧率/RTT/丢包率）与弱网防丢包自适应控制器：连续丢包 >8% 或 RTT >450ms 自动降码率+缩放分辨率并加大 `playoutDelayHint` 保护语音和流畅度，网络恢复后自动回升。

- **建构 168 · 双端快速切服防竞态与页内分层报错规范化 + 全安卓多厂商后台白名单与开机保活 + 开源部署模板与安全策略（`v0.1.168`）**（局部验证）
  - **双端切服防竞态与规范化错误体系（`mobile/app.js`、`mobile-ui/src/{store.js,App.vue,components/ChatDetailPane.vue}`、`client/renderer/js/app.js`）**：
    - 为移动端与桌面端分别建立工作区级 `AbortController` 请求作用域（`abortWorkspaceInFlight` / `abortDesktopWorkspaceInFlight`）与 **160ms 切服防抖**：快速连切多个服务器时立即中止旧服全部在途 HTTP/鉴权/重试定时器，仅真正连接最终目标服；彻底修复旧服 `connectServer` 失败后回滚覆盖新服与旧 `syncOwnDeviceSessions` 跨区弹红条的真实 Bug。
    - 严格区分 **切换中断（`WORKSPACE_SWITCHED` / `cfwSuperseded`，完全静默零报错）** 与 **加载超时（8.5s 后转页内「加载超时 · 点击重试」状态条，绝不乱弹红窗/弹窗）**，并引入 **1.6s 切换宽限期**避免切服瞬时闪红。
  - **全安卓多厂商通用后台适配（`android/app/src/main/{AndroidManifest.xml,java/com/chatforworld/mobile/{BootReceiver,MainActivity}.java}`、`mobile-ui/src/components/ModalsLayer.vue`）**：
    - `MainActivity` 新增多厂商后台/自启动设置直达表 `openOemBackgroundSettings()`（覆盖小米/澎湃 OS、OPPO/一加/真我 ColorOS、vivo/iQOO OriginOS、华为/荣耀 HarmonyOS/MagicOS、三星 One UI 及原生 AOSP 兜底），新增可选 `BootReceiver`（默认关闭，用户开启后重启自动恢复 `KeepAliveService`），升级 APK 版本至 `versionCode=168` / `versionName=0.1.168`。
  - **开源前基础设施准备**：新增脱敏部署模板 `server/wrangler.example.toml` 与安全漏洞披露文档 `SECURITY.md`，并将切服防竞态与全安卓保活断言纳入 `scripts/test-call-and-ux.mjs` 永久门禁。

- **建构 167 · 安卓原生后台保活服务（`KeepAliveService`）、高优悬浮通知与点击直达会话、前台新消息横幅/提示音/震动反馈、系统栏日夜同步与一键电池优化白名单**（局部验证）
  - **原生后台生存力与生命周期重构（`android/app/src/main/{AndroidManifest.xml,res/drawable/ic_stat_cfw.xml,java/com/chatforworld/mobile/{KeepAliveService,MainActivity}.java}`）**：
    - 新增 **`KeepAliveService`** 前台服务（Android 14+ 优先 `FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING`，Android 10–13 回退 `DATA_SYNC`，避免 Android 15/16 `dataSync` 6 小时配额限制），并由原生 `Handler` 每 22 秒通过短时 `PARTIAL_WAKE_LOCK`（3.5s）唤醒 `MainActivity.onKeepAliveTick()` → `MobileNet.backgroundTick()` 发送心跳/自愈断连，绕过 Chromium WebView 后台定时器冻结；用户从最近任务划掉卡片时在 `onTaskRemoved` 体面退出。
    - `MainActivity` 升级 `launchMode="singleTask"` + `configChanges` 防切屏/暗色切换销毁 WebView；根页面按系统返回键改为 `moveTaskToBack(true)` 后台保活（不再销毁 Activity 切断连接）；`onStop` 保活态保持 `webView.resumeTimers()`；`onNewIntent` 支持点击通知深链直达指定好友/群会话。
    - 通知通道升级至 `cfw_msg_v2` / `cfw_call_v2`（`IMPORTANCE_HIGH` 悬浮横幅 + 提示音 + 震动 + 角标 + 单色状态栏矢量图标 `ic_stat_cfw.xml` + 按会话聚合 ID + 来电 `setFullScreenIntent`）；新增 `CfwNative` 系统状态查询、一键申请忽略电池优化白名单、原生触感震动 `haptic()` 与跟随 `浅海 · 白昼 / 深海 · 夜航` 动态变色的系统状态栏/导航栏 `setSystemBars()`。
  - **移动端提醒链路与设置中心闭环（`mobile/{net,app,call}.js`、`mobile-ui/src/{store,main,App.vue,components/ModalsLayer.vue,styles/theme.css}`）**：
    - `MobileNet.backgroundTick()` 在后台自动心跳、检测半开僵尸 Socket（>52s 无响应重连）并提前 3 分钟续签会话令牌。
    - 统一私聊、群聊、群邀请、新好友 4 类事件走 `triggerMobileIncomingAlert()`：后台发高优系统通知并刷新保活条未读计数；前台停留在其他页/其他会话时顶部弹出 WeChat/TG 风格悬浮横幅（点击直达）+ Web Audio 双音提示 + 触感震动；来电接听/挂断自动清除来电通知。
    - 设置中心新增「后台保活与消息提醒」面板：可视化展示通知权限、后台常驻保活开关、厂商适配提示（vivo/OriginOS 等）+ 一键电池优化白名单、锁屏隐私摘要开关与提示音/震动开关；全量门禁（`test-call-and-ux`、`check-resilience` 8/8、`check-terminology` 0 违规、`test-p2p-privacy-gate` 4/4）与 Gradle Release/Debug APK 编译全部通过。

### 2026-11-28

- **建构 166 · 双端使用体验专员 16 项高频体感打磨（多行草稿与中文输入法防误发、防抢滚动回底胶囊、断线/离线队列横幅、灯箱缩放手势与安卓返回键修复、录音实时计时取消、通话防吞点击与深海夜航对比度升级）**（局部验证）
  - **2 路体验审计专员 + 2 路体验工程专员并行实施（桌面端 8 项 + 移动端/安卓 8 项，零破坏全部安全/术语/隐私/抗风险门禁）**：
  - **桌面端体验升级（`client/renderer/{index.html,css/app.css,js/{app,call}.js}`）**：
    - `#msgInput` 升级为自适应多行 `<textarea>`（`Enter` 发送、`Shift+Enter` 换行、`isComposing`/`keyCode===229` 彻底根治中文拼音输入法误发），新增分会话草稿持久化与会话列表 `[草稿]` 预览，剪贴板贴图支持 `clipboardData.files` 兜底。
    - 聊天区改为智能保持阅读位置（`scrollMode: 'preserve' | 'bottom' | 'incoming'`）并新增浮动「回到底部 + 未读计数」胶囊 `#scrollBottomBtn`，不再在翻历史时被回执/进度/新消息强拽回底。
    - 新增非侵入式 `#chatStatusBanner`（服务器重连 + 一键立即重连、对方离线 + 本地队列待发条数），`#chromeMeta` 改为更清晰的「已连 · 加密中继」，补全 `#peerBadge`/`.e2e` 悬停解释，暖琥珀色高亮待发送回执 `.receipt.blocked`。
    - 图片灯箱升级支持滚轮/双击/按钮缩放、放大拖拽、左右画廊切图、`保存` 与 `Esc`/点击遮罩关闭（点图不误关，全部 URL 过 `safeMediaUrl()`）；录音新增 `#voiceRecBar` 实时计时、5 柱动态波纹、取消重录与 120s 自动保护。
    - 新增 `Ctrl/Cmd+K` 快速搜会话、`Ctrl/Cmd+F` 搜当前聊天、分层 `Esc` 关闭栈（修复 `#m-prompt` 泄漏）、安全 `<mark class="chat-hit">` 关键词高亮与不销毁 `#fileSearchInput` 的中文 IME 友好搜索。
    - `.mbub { display: flow-root }` 修复文件/语音气泡时间戳掉出底框；宽屏悬浮操作条侧挂防遮挡；同日 >15 分钟插 `.msg-time-gap`；Toast 改为最多 3 条堆叠去重；优化深海夜航 WCAG 对比度；修复 `call.js` 每秒重写 `#cfwCallBar.innerHTML` 导致跨秒点击失效的真实 Bug。
  - **移动端 / 安卓体验升级（`mobile-ui/src/{store.js,App.vue,components/{ChatDetailPane,ChatSessionList,ModalsLayer,SpaceView}.vue,styles/theme.css}`、`mobile/{app,call}.js`）**：
    - 聊天区新增智能回底浮动按钮 `.cfw-scroll-bottom-fab`（带未读徽标）与 `ResizeObserver` 软键盘/表情抽屉贴底保持，翻历史不再被新消息强拽。
    - 新增 `uiStore.drafts` 分会话草稿持久化、返回/切会话自动重置搜索与抽屉状态、列表 `[草稿]` 与 `正在输入…` 实时预览、点输入栏/空白区自动收起表情抽屉（保留连续点选多表情）。
    - 新增录音实时 `mm:ss` 计时脉冲条与一键 `取消`（`cancelMobileVoiceRecord`）；顶栏与聊天页内均新增 1-tap 断网重连条 `.cfw-net-strip` 及待发队列 `.cfw-outbox-strip`（带「重试」）。
    - 图片灯箱补全双指缩放（`1–4x`）、单指平移、下拉关闭、双击缩放与 `44px` 关闭键，并修复 `id="imgLightbox"` 与 `closeMobileImageLightbox` 同步，彻底修复安卓实体返回键无法关闭大图的 Bug。
    - 修复 `mobile/call.js` 每秒重写按钮栏吞点击 Bug 并增加前置镜头自拍镜像与按压反馈；全量热区扩展至 `>=44px`、对齐日/夜气泡尾巴色缝、提升深海夜航对比度与暗色文件胶囊可读性、仅对最新一条气泡播放入场弹性动画并补齐气泡按压反馈、在线绿点与空态快捷刷新。

- **建构 165 · 全栈抗风险与工程健壮性加固 + 自动化抗风险门禁（`scripts/check-resilience.mjs` 接入统一构建链 + 双线上服热更 + 新加坡 `coturn` 证书自动续签）**（局部验证）
  - **4 路独立子 Agent 交叉抗风险审计落盘落地**：针对安全红队、网络混沌/SRE、数据完整性/灾备、逆向架构与隐私边界 4 路审查发现的全部 P0/P1 工程健壮性隐患，一次性闭环并固化为可自动回归的构建门禁。
  - **服务端健壮性与安全防线（`server/src/{auth,dos,worker,federation}.js`、`server/node-server.mjs`、`server/node-storage.mjs`、`mobile-gateway/_worker.js`）**：
    - **封堵账号接管与公钥覆写**：无 `code` 新建注册（`x-cfw-new-registration: 1`）命中已存在 `fp` 直接返回 `409`；任何路径均禁止用不同公钥覆写已绑定的 `existed.pub.x25519`。
    - **联邦面全线鉴权与防挂死**：`/federation/routes` 需外部管理令牌，`/federation/user-inbox` 与 `/federation/send` 强制 `requireSessionAuth`，`/federation/gossip` 与 `/federation/forward` 强制常量时间校验 `x-federation-token` 并为出站 `fetch` 增加 5 秒 `AbortController` 超时。
    - **防远程 OOM 与损库静默清空**：`node-server.mjs` 增加 `512KB` HTTP body 上限（超限 `413`）、`requestTimeout=15s`、仅信任回环代理 `X-Forwarded-For` 与 `uncaughtException` 刷盘退出；`node-storage.mjs` 增加 `512KB` WS 帧上限（超限关 `1009`）、`fsyncSync` + `.bak` 原子轮转（改名成功后再清 `_dirty`），主库 JSON 损坏时隔离 `.corrupt.<ts>` 并自动从 `.bak` 恢复。
    - **分片自愈、常量时间与 TURN 脱敏**：修复 `worker.js` `handleResolvePeers` 误调 `/admin/status` → `/admin/cluster`（修复 `user-4+` 路由自愈）；内外管理令牌比对改为常量时间 `timingSafeEqualStr`；TURN 用户名改单向哈希脱敏 Tag 且 TTL 收紧至 `3600s`；`mobile-gateway` CORS 放行 `authorization`；新加坡部署 `cfw-coturn-cert-sync.timer` 每周自动同步 Caddy Let's Encrypt 证书防 90 天过期。
  - **客户端数据不丢、防消息黑洞、XSS/CSP 与隐私硬隔离（`client/{identity,appstore,main}.js`、`client/renderer/{index.html,js/{app,net}.js}`、`mobile/{index.html,app.js,net.js}`、`MainActivity.java`）**：
    - **永不静默覆写私钥或删库**：桌面 `identity.js` / `appstore.js` 全量改 `fsyncSync` + `.bak` 原子写并在损坏时隔离 `.corrupt.<ts>` 回退 `.bak`（拒绝静默生成新密钥）；移动端 `loadPersisted` 遇错不再 `mobileVaultDelete(STATE_KEY)`、`importMobileLocalBackup` 保留既有云端工作区、`mobileVaultWrite` 在 `CfwNative.vaultSet` 成功后清除明文 `localStorage` 副本；双端 `stripHeavyMedia` 保留未拉取原图的 `thumbnail.dataUrl`。
    - **防跨区丢消息、大文件超时与切网风暴**：双端 `outbox` 绑定 `wsId` 按工作区隔离（切区 flush 不再误删其他工作区排队消息）；`waitForAttachmentAck(30000)` 移至分块发送循环之后启动并为中继分块加 `180ms` 节流；双端 WS 重连退避增加随机抖动（Jitter），桌面 `NET.authenticate()` 补齐 `_authInFlight` 单飞去重；安卓 `MainActivity` 对 `onCapabilitiesChanged` 按 `online`/`transport` 去重过滤蜂窝信号格回调风暴。
    - **XSS / WebView / P2P 隐私边界与加密卫生**：桌面 `esc()` 补全 `[&<>"']`，双端新增 `safeMediaUrl()` / `safeDownloadUrl()` 拦断 `javascript:` 与外链 `http(s)://` IP 探针；双端 `index.html` 加严格 CSP；Electron 增加 `will-navigate` / `setWindowOpenHandler` 与 `file://` 权限校验；Android 禁 `setAllowFileAccess(false)` 并加 `shouldOverrideUrlLoading` 锁死 `APP_ASSET_HOST`；云端工作区严格禁 P2P（移除 `inLocal` 越权）、桌面 `netOnFriendAdd` 严禁落入 `local` 工作区；拒绝全零 X25519 共享密钥、限制迁移包迭代次数范围 `100,000–2,000,000` 并补全 `g-members`/`g-join` 群主与身份校验。
  - **自动化抗风险门禁（`scripts/check-resilience.mjs`，已接入 `scripts/build-all.ps1`）**：8/8 全绿（覆盖运行时账号接管 409、联邦 401、损库 `.bak` 恢复、XSS/外链拦截与静态安全/数据/隔离门禁），全仓 9 套回归测试（含 `check-plan`、`check-terminology`、`test-p2p-privacy-gate`、`test-devices`、`test-recovery`、`test-credential-auth`、`test-admin-api`、`test-local-backup`）100% 通过。

- **建构 164 · 4G/5G 蜂窝切网断连根治、半开 P2P 通道黑洞清零、国内 STUN + 服务端动态 HMAC TURN（`GET /relay/ice` + 新加坡 `coturn`）与通话真实 ICE Restart 实机验收**（双设备通过）
  - **实机取证定位 4G 流量下「已断开 + P2P/通话中断」四大根因（vivo V2339FA 中国电信 4G+ ↔ Windows Desktop Wi-Fi）**：
    1. **移动端切网死锁**：`startMobileNetwork()` 在 Wi-Fi → 4G 切换瞬时失败后置 `window.__mobileNetError = true` 且未执行 `MobileNet.init()`（`MobileNet.started === false`），导致 4G 恢复后 `MobileNet.resume()` 与「重新连接」按钮均空转，顶部永久锁死「已断开」（连接诊断显示信令/中转均「未启动」）；此外 `connectSocket()` 吞掉 `ensureAuthReady()` 异常未调度退避重试，且 `onclose` 在 `hidden` 态跳过重连。
    2. **Wi-Fi → 4G 切网半开 DataChannel 黑洞**：手机从同局域网 Wi-Fi 切到 4G 后，手机侧断开 P2P，但桌面侧旧局域网 `dc.readyState` 在 SCTP 超时前仍保持 `'open'`，导致切网初期发出的消息被投入死通道丢失。
    3. **双对称 NAT（4G CGNAT）+ 失效 STUN + 无动态 TURN**：实测原配置 `stun.miwifi.com:3478`、`stun.qq.com:3478` 均超时；WebRTC `getStats()` 证实中国电信 4G（`124.127.73.124` 为 4 个目标分配 4 个不同外网端口 `20837-20840`）与桌面端为**双对称 NAT**，仅靠 STUN 数学上无法打洞，必须经 TURN 中继；且旧版通话/P2P 仅调 `pc.restartIce()` 未发 `createOffer({ iceRestart: true })` 重协商 SDP。
    4. **旧版本地升入好友缺失来源信令字段**：历史升入本地账户的好友缺少 `originServerUrl` / `originCode`，切入本地工作区时误停信令连接。
  - **全栈修复与部署（`server/src/worker.js`、`server/node-server.mjs`、`mobile/{net,app,call}.js`、`mobile-ui/src/components/ModalsLayer.vue`、`client/renderer/js/{net,app,call}.js`）**：
    - **服务端动态 ICE/TURN**：新增认证接口 `GET /relay/ice`（校验 Session Token），默认下发国内实测可用 STUN（`stun.chat.bilibili.com:3478`、`stun.hitv.com:3478`、`stun.cloudflare.com:3478`、`stun.l.google.com:19302`），并在配置 `TURN_URLS` + `TURN_SECRET` 时生成 12 小时 RFC HMAC-SHA1 动态 TURN 凭证；新加坡节点已安装并启用 `coturn`（`3478 UDP/TCP` + `5349 TLS` 复用 Caddy Let's Encrypt 证书，阿里云安全组放行 `3478`/`5349` 后即可立启 4G 对称 NAT 全量 TURN 穿透），同步热更至新加坡 3 核与 Cloudflare Workers 正式服（Version `8436f222-2d97-474b-81ce-f553010875a2`）。
    - **移动端 4G 切网自愈 & 半开通道清零**：`startMobileNetwork()` 失败自动指数退避重试；`onMobileNetwork()` 与 `reconnectMobileNetwork()` 在 `!MobileNet.started || __mobileNetError` 时完整重启初始化；`onNativeNetworkChanged` 感知 `wifi <-> cellular` 切换后强制关闭旧网卡假死/卡死 `CONNECTING` 套接字、置 `_pendingP2PReset = true` 并在 `signalWs` 恢复瞬间向对端广播 `p2p-ready { reset: true }`；双端收到 `reset: true` 立即拆除陈旧半开 `dc`/`pc` 并优雅降级为加密中继（`sendRaw`/`sendEnvelope` 同步校验 `iceConnectionState`/`connectionState` 健康态，杜绝黑洞与假离线）。
    - **真实 ICE Restart & 本地工作区自动回填**：双端 `call.js` 与 `net.js` 接入 `GET /relay/ice` 动态配置并实现真正带 `iceRestart: true` SDP Offer/Answer 重协商（含 glare `rollback` 与 15s 切网宽限期）；桌面与移动端切入本地工作区自动从对应云端工作区回填旧好友缺失的 `originServerUrl` / `originCode` / 最新路由号。
  - **实机验证结果（Build 164 APK 安装至 vivo V2339FA 电信 4G+ ↔ Build 164 Windows Electron）**：
    - 纯 4G+ 启动自动连上 **`新加坡 3 核 · 已连`**（绿灯），桌面 Wi-Fi → vivo 4G+ 云端加密消息 **`185 ms`** 送达；
    - 实机 **Wi-Fi P2P 直连（`direct`）→ 实时关闭 Wi-Fi 切 4G+** 后，vivo 自动恢复绿灯并派发 `reset: true`，桌面瞬间拆除半开局域网通道切加密中继，**`239 ms`** 必达 `4G切网必达_17151` 至 vivo 4G+ 屏幕（0 丢包、0 卡死「已断开」）；
    - 本地工作区自动回填 `originServerUrl`/`originCode` 并成功拉取 `GET /relay/ice` 动态 STUN+TURN 凭证，消息经端到端加密中继正常送达。

- **建构 163 · 实机联测发现并根治「好友旧路由号僵死导致双端均在线却互报离线」（新增零信任免绕过验证码的 `POST /registry/resolve-peers` 自动自愈 + 双云线上服实装 + 真机实测全通）**（双设备通过）
  - **真机实测揪出真实线上根因（Windows 桌面 `ber` ↔ vivo V2339FA `bum` · 新加坡线上服）**：实机联测时发现 `ber` 与 `bum` 均已绿灯在线，却仍互显离线——排查新加坡线上注册表证实双方因历史重登换号，各自本地仍存着对方的旧死路由号（`1157549` vs 现号 `2743956`；`1185662` vs 现号 `1456740`），且旧版无自动按已信任公钥自愈路由机制。
  - **零绕过验证码的安全自动自愈方案（`server/src/dos.js`、`worker.js`、`client/renderer/js/{net,app}.js`、`mobile/{net,app}.js`）**：
    - 服务端新增认证接口 `POST /registry/resolve-peers`（跨全部分片扇出 + 关联 `RelayDO` 实时在线态），严格校验请求方持有的 **256 位 X25519 公钥 `pub.x25519` 与 `fp` 完全匹配**（该公钥仅在通过对方验证码加好友后才可获得，陌生人无法绕过验证码反查路由号），命中即返回最新 `code` 与真实 Socket 在线态。
    - 桌面端与移动端在心跳/在线轮询（收紧至 **6 秒** 兼顾跨分片 `user-1 ↔ user-2` 秒级下线感知）及 `TARGET_OFFLINE` 触发时自动调用 `resolvePeers`：一旦发现已信任好友路由号变更，静默无损更新本地与云端 `code`、重挂 `watch` 订阅并强制 FIFO 补发积压消息。
    - 顺手修复桌面端 `openSession()` 已读清零后未调用 `renderWorkspaceRail()` 导致左侧工作区轨红点未即时消除的视觉细节。
  - **双线上服热更与真机实机验收**：
    - **新加坡 3 核线上服**（`https://cfw-sg.47.79.233.21.sslip.io:5076`）与 **Cloudflare Workers 正式服**（`https://chat-for-world-server.leleou209.workers.dev`，Version `7feb5b8f-37f4-4616-8411-ce3e73002850`）均已部署生效。
    - **真机 vivo V2339FA ↔ 真实 Windows Electron 跨公网实测**：开机后桌面端 `bum` 路由号自动从旧死号 `1157549` 自愈为 `2743956` 并瞬间转绿在线，历史卡在 `15:57`/`18:30` 的图片/表情/`?` 积压消息全部自动补发并变双勾已读（`✓✓`）；电脑 → vivo 实时文本+贴纸 **`767 ms`** 送达，vivo 实机输入回复 → 电脑 **`638 ms`** 送达，全流程 0 手工干预。

- **建构 162 · 全链路在线状态稳定化、零 409 瞬时重连、语音/空间 `big-json`/互存本地 P2P 与音视频通话稳定性根治（双端连续互联压测 8/8 连续两轮全绿）**（局部验证）
  - **2 路底层取证子 Agent + 3 路工程修复子 Agent + 双端连续互联压测子 Agent 协同攻坚**：彻底根治真实跨端联测暴露的「双方在线判断抖动」「对方在线发消息仍报双方不在线」「下线感知滞后」「空间多图 413」「互存本地 50% P2P 死锁」「桌面语音重载丢失」「通话远端无声与离线幽灵振铃」全部底层缺陷。
  - **服务端传输与真实在线引擎（`server/src/dos.js`、`worker.js`、`node-server.mjs`、`node-storage.mjs`）**：
    - **彻底根除 90 秒 HTTP 409 自我锁死与死连接假 `delivered`**：认证 `/ws` 重连改为原子替换旧连接（优雅关闭旧 socket，零 409 锁死）；移除 `RouterDO.deliver()` 在出站写数据时误调 `this.touch(entry)` 导致半开死连接永不过期的缺陷；将 WS 保活收紧至 `WS_PING_MS = 15s / WS_STALE_MS = 45s`，并对客户端 `{"t":"ping"}` 即时回复 `{"t":"pong"}`。
    - **新增真实 Socket 级在线态体系**：`RouterDO` 实现 WS `watch` 订阅与 `presence` / `presence-batch` 上下线秒级推送，并在 `worker.js` 新增跨分片认证接口 `POST /relay/presence`；`/registry/identity` 重登即时刷新 `lastSeen`。
    - **Linux Node 微服务器底层加固**：`NodeSocketWebSocket` 补齐 RFC 6455 `ping()`（`0x9`）、`pong`（`0xA`）与单次必达 `close` 事件派发；`node-server.mjs` 用 `AsyncLocalStorage` 替换全局 `activeUpgradeSocket` 消除并发升级 `/signal/ws` + `/relay/ws` 竞态。
    - **实时信令零幽灵留存 & 限流调优**：禁止 `SignalDO` 离线暂存临时信令（`call-*`、`sdp`、`sdp-a`、`ice`、`ice-batch`、`p2p-ready`），放宽共享 IP/NAT 下 `/send` 限流至 `600/min`（每发送/接收方 `360/min`）保障多图分片与高频聊天顺畅。
  - **桌面端与移动端/安卓原生壳协同加固（`client/main.js`、`client/attachments.js`、`client/renderer/js/{net,call,app}.js`、`mobile/{net,call,app}.js`、`mobile-ui/src/components/ChatDetailPane.vue`、`MainActivity.java`）**：
    - **杜绝假绿与僵尸连接**：移除 `connectPeer()` 对云端好友无条件伪造 `'relay'` 假绿状态；`TARGET_OFFLINE` 即时翻离线；双端接入 15s `ping/pong` 28s 断线看门狗与前后台恢复 3.5s 探测；`setApi` 切服清旧 token，`/relay/send`、`/signal/send`、`/relay/presence` 全部支持 401 自动重签重试；桌面端永不因离线锁死输入框；`flushOutbox` / `flushMobileOutbox` 收到在线/来信信号时强刷 `nextAt = 0` 按 FIFO 顺序秒发；桌面退出 `notifyOffline()` 改为优雅 `NET.stop()` 不再误调无鉴权 `/registry/unbootstrap`。
    - **空间多图 `big-json` 分片 & 语音/表情持久化**：修复 `sendTo()` 未对嵌套对象 `obj.space` 分片导致 >128KB 触发 HTTP 413 的缺陷（新增 `big-json` 全量分片 + 乱序提前分片缓存与 2 分钟 GC）；修复 `client/attachments.js` 正则拒绝 `data:audio/webm;codecs=opus;base64,...`；桌面端补齐语音收发落盘与重载水合、双端补齐自定义表情发件人缓存及 24kbps Opus 录音优化。
    - **互存本地 P2P 与音视频通话稳定性**：修复本地工作区冷启动零信令与跨工作区放行校验；用确定性 Offerer/Answerer + 防抖 `p2p-ready` + 陈旧 PC 自动替换 + `direct` 连通自动 `id-exchange` 根除 50% 死锁；替换国内阻断的 Google STUN 为 Cloudflare/MiWiFi/QQ；通话增设独立 `<audio id="cfwCallRemoteAudio">` 并在 `ontrack` 显式 `.play()`、离线 `call-invite` 秒拒且拒绝 >30s 陈旧来电、`call-ice-batch` 100ms 批量合发、修复翻转镜头双占麦；桌面 `client/main.js` 注册 `setDisplayMediaRequestHandler` 与媒体权限句柄；安卓 `MainActivity.java` 新增 `setCallActive`（常亮屏 + `MODE_IN_COMMUNICATION` + 扬声器切换）与独立音频授权。
  - **双端连续互联实测数据（2 轮连续 8/8 全绿，0 未捕获异常，0 控制台错误）**：
    - 在线稳定 3 秒 0 抖动；20 条密集互发消息 **20/20 送达（0 次 `TARGET_OFFLINE`，平均 RTT 194–268 ms）**；断网下线感知延迟 **`5–8 ms`**，零 409 重连恢复 **`57–64 ms`**，3 条离线消息 FIFO 补发 **`164–227 ms`**；空间文字同步 **`42–44 ms`**，4 大图 309 KB `big-json` 同步 **`64–125 ms`**（0 次 413）；互存本地真 WebRTC P2P 直连建立 **`268–304 ms`**，直连消息 **`110–137 ms`**；真 WebRTC 语音/视频通话分别 **`919–1109 ms` / `391–459 ms`** 连通且稳定保持，离线呼叫 **`105–121 ms`** 秒拒且零幽灵来电；桌面重载语音与自定义表情 100% 完整保留。

- **建构 161 · 双端导航拓扑重构、菜单化/配置化统一架构与全部 P0–P2 串节点/死链清零（对标 Telegram & QQ NT 梯度展现体系）**（局部验证）
  - **多子 Agent 标杆调研与源码实证审计**：先由「Telegram & QQ NT 标杆研究员」「移动端导航审计官」「桌面端导航审计官」3 路独立子 Agent 交叉排查，实证定位移动端 11 组重复入口与 10 处串节点、桌面端 5 处 P0 死链/遮挡/冒泡误关，再抽离双端共享声明式 UI 架构配置层（`shared/ui-schema.js` → `mobile-ui/src/config/uiSchema.js` & `client/renderer/js/ui-schema.js`），由双端架构工程师并行落地并经双端 QA 与视觉复检子 Agent 集群验收。
  - **桌面端全部 5 项 P0 死链/串节点清零与 P1 梯度重塑（`client/renderer/`）**：
    - 顶栏左 `#chromeAcctBtn` 升级为由 `CFWUiSchema` 驱动的三域结构化下拉菜单（`#chromeAcctMenu`），正式找回此前被 CSS 隐藏失联的 **本机多账号切换、星标收藏、创建加密群聊、查看/复制本人公钥指纹（`fp`）** 4 项核心能力；首启向导期自动隐藏顶栏设置按钮防 `TypeError`。
    - 提升 `.modal { z-index: 220 }` 高于 `#wizard { z-index: 150 }` 根治首启「离线导入迁移包」弹窗被压在背面；修复全局 `document` 点击监听冒泡误杀聊天顶栏头像 `#peerHeadAv`、右键「查看资料卡」及弹卡「邀请入群」；修复 `importDesktopLocalBackup()` 严格写入 `local` 工作区绝不污染云端；修复纯本地态 `#sp-id` 清理 `deviceCache` 并展示 `#setFp`、修复本地文件总视图跨工作区定位/拉取、废除无服务器选择的 `#m-cred-login` 并统一归口 `#m-cloud-join`、移除云端好友违规「重连 P2P」按钮与遗留死弹窗 `#m-space`。
    - **空间三态单位弹窗化 & 联系人 `⋯` 菜单化**：`#space-page` 移除内联发动态框与内联编辑抽屉，海洋封面置入轻图标 `编辑资料`（`#m-space-profile`）与主按钮 `＋ 发动态`（`#m-space-compose`）；`#contacts-page` 详情精简为最多 3 颗主操作 + `#contactMoreBtn`（`⋯` 溢出菜单含会话文件/刷新状态/确认移除），两层身份参数收进折叠区，以单行入口替代重复动态流。
  - **移动端 & 平板端全量 P0–P2 重构（`mobile-ui/src/`、`mobile/app.js` → `mobile/ui/f7-ui.css` 39.9 KB / `f7-ui.js` 249.0 KB）**：
    - **单一权威设置中枢（消灭 11 组重复入口）**：`AccountDrawer` 收敛为工作区切换 + 顶角即时日夜快切 + 底部唯一「设置中心」；`SettingsHub` 分为「云端服务器管理 / 本地数据与安全 / 外观与通用」三域，点击云服卡片进入独立 `server-detail` 页（脱敏 12 位身份码凭证、马甲自举、设备、中文连接诊断、危险移除），彻底取消静默强切全局工作区；修复欢迎页「离线导入」直落导入 Tab、修复 `cloud-join` 按来源栈返回、修复 `chat-info` 看资料不销毁 `chatId`。
    - **空间三态 + 单封面好友空间 + 独立联系人子页 + 文件 2 行头栏**：`SpaceView` 剥离发动态（`space-compose`）与编辑资料（`space-profile`）为独立弹窗、动态删除收进 `⋯` 菜单、修复好友空间「双封面叠罗汉」；`ContactsView` 在手机端（`<780px`）改为独立联系人详情子页 + 3 瓦片 + `⋯` 菜单 + 折叠双层技术区；`FilesView` 头部 4 层压为 2 层、单行最多 2 按钮（主动作 + `⋯` 菜单）；聊天列表顶栏升级为真本地搜索 `#chatSessionSearch` + 统一 `+` 快捷菜单；抽离共享 `TopBar.vue`/`BottomTabBar.vue`；引入非阻塞内嵌 `Confirm`/`Prompt` Bottom Sheet 替代原生阻塞弹窗。
    - **QA 现场拦截并修复 3 处隐蔽缺陷**：修复弹窗关闭后 `<Transition>` 在 `v-show` 下残留 DOM、`FilesView` 已完成上传误显示暂停图标、390px 屏折叠栏标题尾部单字换行。
  - **全量回归与视觉复检**：仓内全部 9 项规范/单测/E2E（`check-plan`、`check-terminology` 0 违规、`test-workspaces`、`test-p2p-privacy-gate`、`test-two-layer-friends`、`test-call-and-ux`、`test-desktop-ui-e2e`、`test-mobile-contacts-local`、`test-mobile-polish-local`）+ 深度功能事件 QA 集群 **94 / 94 全绿（桌面 41/41 + 移动/平板 53/53，0 未捕获异常）** + 11 张桌面/手机实拍截图逐帧过检，同步编译最新 Release APK。

- **建构 160 · 全端 Harness 风格厂商卡片中枢与渐进式弹窗表单重构（告别页面大面积裸露表单）**（局部验证）
  - **交互范式升级（对标 Harness Connector / Provider Card 渐进式披露模式）**：彻底重构手机/平板端与桌面端所有容易在首屏直接堆叠大面积表单的页面，将用户心智路径统一为「先看已有厂商卡片管理中枢 → 卡片上直接操作管理 → 点击增加按钮弹出聚焦表单弹窗 → 高级选项默认折叠」。
  - **移动端 & 平板端重构（`mobile-ui/src/components/ModalsLayer.vue`、`AccountDrawer.vue`、`mobile-ui/src/styles/theme.css`、`mobile/app.js` → `mobile/ui/f7-ui.css` 37.9 KB / `f7-ui.js` 221.2 KB）**：
    - **服务器与全局设置（`settings`）**：移除直接裸露的 `<form id="settingsForm">` 4 输入框墙，升级为 Harness 风格厂商卡片中枢（`.cfw-provider-grid` / `.cfw-provider-card`），每张已接入云服卡片内置直达操作（`切换`、`马甲`、`设备`、`诊断`、`移除`），底部置入醒目主按钮「`＋ 增加云服务器`」（`data-action="open-cloud-join"`）。
    - **独立新增云服弹窗（`cloud-join`）**：点击「增加云服务器」或抽屉入口后弹出独立聚焦表单（带 `←` 返回中枢与预设节点快填），首屏仅呈现核心必填项（服务器地址 + 严格空白的本服独立云端昵称，坚守铁律 3），将「加好友验证码 / 12 位身份码凭证登录」收纳进默认折叠的 `<details class="cfw-adv-disclosure">` 高级选项区。
    - **本地密码迁移包（`local-backup`）**：将原先上下堆叠的导出 + 导入双大表单升级为「导出迁移包 / 离线导入迁移包」双分段切换器，每次仅展示用户选中的单一任务表单；顺手将抽屉与本地查找遗留的旧版 PNG 图标统一替换为 3D 泡泡鲸主视觉（`assets/mascot-whale-hero.jpg`）。
  - **桌面端同步重构（`client/renderer/index.html`、`client/renderer/css/app.css`、`client/renderer/js/app.js`）**：
    - **设置 · 服务器分栏（`#sp-srv`）**：升级为 `.provider-grid` 厂商卡片中枢（支持卡片上直接 `切换连接`、`管理马甲`、`设备`、`移除`），点击「`＋ 增加云端服务器`」弹出 `#m-cloud-join` 独立表单，其验证码与 12 位身份码凭证项同步收进默认折叠的 `.adv-disclosure` 高级选项区。
    - **设置 · 身份与数据分栏（`#sp-id`、`#sp-data`）**：将原先内联裸露的「12 位身份码凭证登录表单」与「导出 / 导入迁移包双表单」重构为清晰的功能触发卡片（`.action-card-grid`），点击后分别呼出独立弹窗 `#m-cred-login`、`#m-backup-export`、`#m-backup-import`，操作成功后自动关闭弹窗。
    - **个人空间（`renderMySpacePage`）**：默认收起大面积头像选择器 + 昵称 + 签名表单，将其折叠至海洋封面右上角「编辑资料」按钮（`.space-cover-edit-btn` → `.space-edit-drawer`），保存或切工作区后自动收起，与移动端空间体验 100% 对齐。
  - **全量回归与真机视觉验收**：同步升级 3 套仓内 E2E（`test-mobile-contacts-local.mjs`、`test-mobile-polish-local.mjs`、`test-mobile-ui-e2e.mjs`）及 90 项双端功能事件 QA 集群，新增对「中枢不裸露表单 / 高级区默认折叠 / 空间资料默认收起 / 迁移包弹窗闭环」的强断言；全部 9 项仓内校验/单测/E2E + 90 项深度功能事件 QA（桌面 40/40 + 移动/平板 50/50，0 异常）+ 6 张新弹窗实拍截图全绿，并同步重打包安装最新 Release APK 至真机 `vivo V2339FA`。

- **建构 159 · 双端 90 项全功能事件链 QA 子 Agent 集群深测与 10 处真实缺陷全清零（桌面 40/40 + 移动/平板 50/50 全绿）**（局部验证）
  - **双端全功能事件链 QA 子 Agent 集群**：派出「桌面端功能事件 QA」与「移动端/平板功能事件 QA」两位独立子 Agent，基于本地真实 `server/node-server.mjs` + 双角色无头浏览器（桌面双端 + 390×844 手机 × 1024×768 平板），逐项跑通首启恢复、空白表入云与零串号隔离、自举/搜索/验证码加好友、全套 E2E 消息交互、群聊创建与邀请扇出、空间图文同步、文件/文件夹与铁律 6、通讯录两层与升入本地、设置/主题/诊断/设备/迁移包共 9 大模块 **90 项真实端到端事件链**，在装机前拦截并彻底修复 **10 处真问题**。
  - **移动端 & 平板 3 项关键修复与群聊闭环补齐（`mobile/sw.js`、`mobile/app.js`、`mobile-ui/src/components/ContactsView.vue`、`ModalsLayer.vue`、`ChatDetailPane.vue`）**：
    - **[P0] 根治 Service Worker 永久缓存动态接口 Bug（`mobile/sw.js` 升级至 `v9`）**：原 `sw.js` 拦截了跨源 `GET /registry/search`、`GET /registry/devices` 与 `/health` 并永久 cache-first 返回旧数据（导致好友上线搜不到、设备改名不刷新），现严格限定仅缓存同源静态外壳资产，彻底放行所有跨源及 `/registry/*`、`/signal/*`、`/relay/*`、`/health` 接口。
    - **[P1] 修复并发多文件发送队列卡死（`mobile/app.js` `flushMobileOutbox` & 桌面 `flushOutbox`）**：新增 `mobileOutboxReflush` / `outboxReflush` 锁释放后再排空守卫，彻底解决多选文件（`#mobileFileInput[multiple]`）时第 2 个附件滞留 `outbox` 的问题。
    - **[P1] 补齐移动端/平板完整加密群聊闭环**：新增 `createMobileGroup`、`acceptMobileGroupInvite`、`dismissMobileGroupInvite`、`g-invite`/`g-join`/`g-members`/`gmsg` 协议处理与 `sendMessage` 群成员加密扇出（与桌面端完全互通且严格使用当前工作区昵称防 `localNick` 泄漏），并在通讯录顶栏及添加面板补齐「创建加密群聊」与「群验证码入群」弹窗。
  - **桌面端 7 项事件链缺陷全清零（`client/renderer/js/app.js`）**：
    - 修复右键「设置免打扰」未调 `renderSessions()` 导致会话列表不显示静音图标；修复点击「加入本地账户」未即时重绘通讯录按钮为「已在本地 ✓ · 去直连」；修复 `netOnFriendAdd` 重连分支调用未定义 `isLocalWorkspace()` 的潜在 `ReferenceError`。
    - 修复云端群聊全链路：群名与 `g-join`/`gmsg` 改用 `currentDisplayNick()` 彻底杜绝 `localNick` 泄漏；资料卡「邀请入群」传原始 `fp` 修复「缺少对方 X25519 公钥」失败；群主登记并广播 `memberFps` 使群消息 100% 稳定送达成员。
    - 修复好友空间实时同步 `netOnSpace` 未重绘页面且避免 `renderOtherSpacePage({ fetchRemote: false })` 触发 `space-req` 乒乓死循环。
  - **最终复测**：桌面端 40 项全功能事件 **40/40 PASS**，移动端/平板 50 项全功能事件 **50/50 PASS**（0 未捕获异常，0 控制台错误），`check-plan`、`check-terminology`（0 违规）及全部核心隐私/隔离单测全绿，已具备安卓真机打包安装条件。

- **建构 158 · 全端旗舰美术视觉跃升与 Telegram 级流光微动效体系（定制 3D 泡泡鲸主视觉/双主题海洋头图/空状态插画 + 3D 质感矢量贴纸 + 零延迟 GPU 动效）**（局部验证）
  - **定制全套「泡泡鲸 · 浅海/深海」旗舰美术资产（4 套总计仅 88.3 KB，零包体积负担）**：
    - 同步部署至桌面端（`client/renderer/img/`）与移动端/安卓 WebView（`mobile/assets/`，`mobile/sw.js` 升级至 `v8` 离线预缓存）：3D 软陶磨砂玻璃「泡泡鲸」主视觉（`mascot-whale-hero.jpg`，17.9 KB）、浅海白昼晶体波纹头图（`space-cover-day.jpg`，29.6 KB）、深海夜航极光气泡头图（`space-cover-night.jpg`，25.8 KB）与漂浮气泡空状态插画（`empty-ocean-whale.jpg`，15.0 KB）。
    - **全端贴纸包美术升维（`client/renderer/js/stickers.js`、`mobile/stickers.js`）**：为 8 枚原生「泡泡鲸」贴纸全面升级 3D 径向高光着色、立体投影、折射气泡与磨砂标签胶囊，保持双端完全离线秒开与协议互通。
  - **全场景视觉氛围与 GPU 加速微动效（`client/renderer/` & `mobile-ui/` → `mobile/ui/f7-ui.css` 34.7 KB + `f7-ui.js` 211.8 KB）**：
    - **桌面端与移动端开屏/向导**：新增海洋封面头图、缓慢升腾的半透明海洋气泡粒子层与悬浮发光 3D 泡泡鲸徽章。
    - **个人空间与好友空间**：新增随「浅海 · 白昼 / 深海 · 夜航」自动切换的宽幅海洋封面头图，配 18 秒缓动视差漂移（`coverDrift`）、重叠圆形头像与磨砂隔离范围胶囊。
    - **空状态与全站微交互**：桌面端空聊天页与移动端/平板空态统一升级为发光磨砂相框 + 双重水波扩散涟漪动画；新增零阻塞页面切入动效（桌面端 `pageReveal` + 移动端 `cfwPageIn`/`cfwSlideIn`）、新消息方向性弹簧入场、贴纸悬停/点击弹性回弹、底部导航图标弹跳、工作区激活光环脉冲、按钮触感按压回弹与顶栏三点波浪「正在输入」动效，并完整适配 `prefers-reduced-motion`。
  - **全本地回归与双端视觉复核**：`node --check`、`check-plan`、`check-terminology`（0 违规）、4 组核心隐私/隔离单测、`test-mobile-polish-local.mjs`（5/5）、`test-mobile-contacts-local.mjs`（5/5）、`test-desktop-ui-e2e.mjs`（5/5）全绿，9 张桌面/移动日夜实拍截图（0 控制台异常）逐帧核验通过。

- **建构 157 · 桌面端 Telegram Desktop 视觉体系全面重构、Bug 修复与全端功能对齐**（局部验证）
  - **双子 Agent 桌面端交叉审查与 P0 缺陷收口**：
    - 组建「Telegram Desktop 视觉审美评审官」与「桌面端功能对齐/UX 审查官」深度审查 `client/renderer/`（`index.html`、`css/app.css`、`js/app.js`），将建构 154–156 在移动端验证成熟的 Telegram 视觉系统、矢量图标体系与文件/空间功能完整同步至 Windows Electron 桌面端。
    - **修复 P0 崩溃缺陷与暗色硬编码漏洞**：修复 `sendDesktopSticker` / `sendDesktopCustomSticker` 误调不存在的 `curFriend()` / `queueOutboxMessage(...)` 导致真实联系人发贴纸崩溃的问题（改为 `friend(current)` + `outboxMessage(...)` + `flushOutbox(...)`）；清除 `#chatSearchBar`、`#replyStrip`、录音按钮与 `.ws-btn.local-anchor` 的硬编码浅色内联样式及 6 处未定义 CSS 变量；为吉祥物 `<img>` 增加 `#i-whale` SVG `onerror` 兜底。
  - **Telegram Desktop 无缝视觉系统与零 Emoji 控件化（`client/renderer/index.html`、`css/app.css`、`js/app.js`）**：
    - 对齐「浅海 · 白昼」（海洋柔和渐变 + 离线 SVG 波纹底纹）与「深海 · 夜航」（`#0e1621` / `#17212b` / `#242f3d` / `#182533` / `#2b5278`）双主题阶梯；重构主界面为 Telegram Desktop 无缝 Edge-to-Edge 分栏（64px 左侧工作区轨道含 3.5px 激活指示条 + 312px 侧栏 + 独立主工作区），顶部导航改为紧凑胶囊，全局滚动条收窄至 5px，底部 Toast 升级为磨砂单条替换胶囊。
    - 新增 16 枚线性 SVG `<symbol>` 彻底替换通话、搜索、表情、录音、回执（`#i-clock`/`#i-check`/`#i-checks`）、回复/点赞/编辑/撤回、贴纸分页与传输控制等全站残留 Emoji/字符按钮；会话列表新增实时搜索框、48px 圆形确定性六色渐变头像、头像右下角在线绿点、免打扰图标与 Telegram 蓝色未读胶囊（`99+`）。
    - **Telegram 级聊天画布与气泡交互**：新增自然日期吸顶分割线（`今天`/`昨天`/`M月D日`）、180 秒连续消息分组动态圆角 + 9×16px SVG 贝塞尔尾巴、1v1 隐藏冗余头像（群聊仅组末显示圆形头像）、右下角内嵌时间戳与 SVG 双勾（贴纸/图片改为深色毛玻璃浮层胶囊）、气泡外悬浮操作栏（`.msg-hover-bar`）、主题化引用块/点赞胶囊、未缓存语音降级提示以及实时 `typing` 收发指示（2.5s 节流发送 / 3.5s 顶栏「正在输入…」）。
  - **文件管理、空间与通讯录多端对齐（严格遵守 6 条设计铁律）**：
    - **文件与自定义文件夹管理**：桌面端文件页补齐文件名/会话搜索（保留焦点）、图片/视频/文档分类、列表/网格相册视图切换、缩略图预览、Electron 安全自定义文件夹（新建/归类/删除，`localStorage` 持久化）、来源工作区与文件夹彩色标签，并显式标示「本地全局文件库（跨全部账户）」与「当前云端文件库（严格隔离）」范围横幅，完整保留并发数设置与暂停/继续/重试/取消传输控制。
    - **空间与通讯录增强**：空间动态配图自动生成缩略图 `thumb` 持久化（不再被 `saveNow()` 剔除）并在发布/删除后即时落盘并 `broadcastSpace()` 同步好友；修复发布按钮换行并补齐 `#spacePageKicker` / `#spacePageSub`；通讯录页新增「已在本地 ✓ · 去直连」重复引入防护、显式「刷新路由 / 重连 P2P」与「移除联系人」按钮。
  - **全本地回归与视觉验收**：`node --check`、`check-plan`、`check-terminology`（0 违规）、`test-workspaces`、`test-p2p-privacy-gate`、`test-two-layer-friends`、`test-call-and-ux`、`test-attachment-controls`、`test-desktop-ui-e2e`（5/5 真实浏览器全绿）全部通过，7 张桌面端日/夜/贴纸/通讯录/空间/文件列表与网格截图（0 控制台异常）逐帧复核通过。

- **建构 156 · 三人子 Agent 审查团交叉检验与 Telegram 级移动端视觉/架构/隐私全面精修（包体积削减 85.2% + Telegram 气泡/壁纸/双栏美学 + 遗漏功能全回归）**（局部验证）
  - **三人子 Agent 交叉审查团**：组建「Telegram 视觉审美首席评审官」「移动端交互与暗色 QA 审查官」「前端架构/包体积与 6 条设计铁律审查官」，对照 Telegram iOS / Web A 规范与 11 张日/夜/平板实拍截图输出联合 P0/P1/P2 改造清单并逐项收口。
  - **Telegram 级视觉与交互精修（`mobile-ui/src/styles/theme.css`、`App.vue`、`ChatDetailPane.vue`、`ChatSessionList.vue`、`ChatView.vue`、`WelcomeView.vue`）**：
    - **根治手机聊天双重顶栏与平板双栏错位**：手机进入单聊与登录欢迎页隐藏全局顶栏，单层 54px 磨砂聊天顶栏含 `< 未读数` 返回角标与透明 Ghost 图标；平板 `>=820px` 升级为全屏真双栏（左栏自含 54px 顶栏 + 会话列表 + 独立底栏，右栏 54px 顶栏完美齐平且输入栏贴底）。
    - **Telegram 气泡与画布灵魂**：时间戳与 SVG 双勾（`CheckCheck`/`Check`/`Clock`）内嵌气泡右下角（贴纸与媒体改为毛玻璃深色胶囊），彻底移除常驻 `···`；新增连续消息分组动态圆角 + 9×16px 贝塞尔气泡尾巴 + 1v1 隐藏冗余头像；日间采用柔和海洋渐变 + 离线 SVG 矢量底纹，深海夜航严格对齐 Telegram Classic Dark 表面阶梯（`#0e1621` 画布 / `#17212b` 导航与列表 / `#182533` 接收气泡 / `#2b5278` 发出气泡），深色主按钮与分段控件全部达标高对比度。
    - **全宽会话列表 + 智能输入栏 + 底部单条 Toast**：升级为全宽 52px 六色确定性渐变头像会话列表，支持左滑置顶/清空（`ChatSessionList.vue`）；输入框重构为 Telegram 悬浮胶囊（左回形针 + 内嵌笑脸 + 右侧语音/发送智能切换）；Toast 移至底部安全区且单条替换绝不遮挡顶栏与抽屉；全站消除残留 Emoji/Unicode 控件，统一为 Lucide 矢量图标并配齐 Vue Transition 进退场动效。
  - **85.2% 极限打包瘦身与架构/功能回归补齐（`mobile-ui/src/main.js`、`vite.config.js`、`mobile/app.js`、`mobile/call.js`、`mobile/sw.js`）**：
    - 移除未使用的全量 Framework7 打包冗余，产物体积从 **1,610 KB 降至 239 KB**（`f7-ui.css` 546 KB → **28.1 KB**，`f7-ui.js` 1,063 KB → **210.8 KB**，gzip 合计仅 **72 KB**），彻底消除全局 `button { width: 100% }` 对 `mobile/call.js` 通话浮层的样式污染，并将来电浮层提至 `z-index: 14000`。
    - 补齐 4 项遗漏旧功能与 2 处铁律边界隐患：恢复文件页传输进度条与暂停/继续/重试/取消控件及网格视图完整动作；恢复图片灯箱「保存图片」与双击缩放并提至 `z-index: 13500`；补齐连接诊断联系人列表、设备详情字段、语音未缓存降级与录音态复位；切工作区强制重置 `state.spaceId = 'me'` 与 `state.fileFilter = 'all'`，空间资料编辑改为默认折叠 + `:key="activeWsId"` 受控 `ref` 彻底杜绝脏输入跨区泄漏与后台心跳覆写；升级 `sw.js` 缓存至 `v7`。
  - **全量本地回归与视觉复核**：`check-plan`、`check-terminology`（0 违规）、4 组核心单测、`test-mobile-contacts-local.mjs`（5/5）、`test-mobile-polish-local.mjs`（5/5）全绿，11 张日/夜/平板/弹窗截图逐帧复核通过。

### 2026-11-27

- **建构 155 · 移动端 UI 框架全面重构：Framework7 v8 + Vue 3 + Lucide 矢量图标体系（零侵入复用 E2E 底层与工作区隔离，手机/平板成品级 iOS/Telegram 质感）**（局部验证）
  - **独立前端工程与离线静态打包（`mobile-ui/` → `mobile/ui/f7-ui.js`、`mobile/ui/f7-ui.css`）**：
    - 新建 `mobile-ui/`（Vue 3.5 + Framework7 v8 + `framework7-vue` + `lucide-vue-next` + Vite 6），离线打包成零外部 CDN 依赖的单文件产物输出至 `mobile/ui/`，自动随 `android/app/build.gradle` `assets.srcDirs` 打入 Android WebView APK，并同步更新 `mobile/index.html` 与 `mobile/sw.js`（`v6`）。
  - **零复制引擎桥接（`mobile/app.js`、`mobile-ui/src/store.js`）**：
    - 100% 复用既有 `mobile/net.js`、`mobile/call.js`、`mobile/stickers.js` 及 `mobile/app.js` 的 X25519+AES-256-GCM 加密、WebRTC P2P 隐私闸门、工作区隔离、IndexedDB 附件缓存与 Keystore Vault 逻辑；通过 `window.CFWEngine` 与 `window.__cfwF7Sync` 响应式桥接，彻底告别手写 HTML 字符串拼接。
  - **全套 Framework7 + Vue 3 成品级页面组件（`mobile-ui/src/components/`）**：
    - 统一替换零散 Emoji 控件为高一致度 Lucide 矢量图标，重构顶部磨砂导航栏、底部 iOS Tabbar（含红点未读聚合）、左侧账户切换抽屉（`AccountDrawer.vue`）、全量底部弹窗/ActionSheet/灯箱（`ModalsLayer.vue`），以及 5 大核心页面：`WelcomeView.vue`、`ChatView.vue`（手机全屏推入 + 平板 `>=820px` 真双栏主从分屏、Telegram 气泡、实时 `typing`、日期分组线、会话搜索、表情包抽屉）、`ContactsView.vue`（iOS 分段控件 + 两层身份档案 + 平板双栏）、`SpaceView.vue`（空间资料 + 图文动态编辑器与隔离同步）、`FilesView.vue`（文件名搜索 + 列表/网格切换 + 自定义文件夹管理 + 铁律 6 跨工作区汇总）。
    - 针对 Framework7 全局样式与 Vue 3.5 计算属性缓存完成首轮视觉/交互精修：消除 `button { width: 100% }` 拉伸、修复 `.view` 层级遮挡 Toast 与文件行 `box-sizing` 裁切、修复 `activeFriend` / `selected` 原地变更响应。
  - **全本地端到端与多视口视觉验收**：
    - `check-plan`、`check-terminology`（0 违规）、全部 4 组单元/协议单测、`scripts/test-mobile-contacts-local.mjs`（5/5）及 `scripts/test-mobile-polish-local.mjs`（5/5）在全新 Framework7 界面上 100% 全绿通过，6 张手机/平板多视口截图逐帧视觉复核达标。

- **建构 154 · 本地打磨第二轮：移动端聊天增强 + 双端互通表情包系统 + 空间发图文动态与隔离同步 + 文件/文件夹管理器**（局部验证）
  - **移动端聊天增强 & 平板双栏聊天（`mobile/app.js`、`mobile/styles.css`、`mobile/index.html`）**：
    - 新增会话内关键词搜索条（`🔍` 按钮，实时过滤并显示匹配条数）、实时输入状态收发（`typing` → 顶栏展示「正在输入…」）、按自然日自动插入日期分组线（`今天`/`昨天`/`M月D日`）与多文件批量选取（`multiple`）。
    - 平板宽屏（`>=820px`）自动切换为真双栏聊天布局（`.chat-split`：左侧会话列表 + 右侧实时对话详情），保持顶栏与底栏常驻；手机端聊天详情改为视口全高弹性布局，展开表情面板时消息流平滑收缩不裁切底部。
  - **双端互通表情包与 Emoji 系统（`mobile/stickers.js`、`client/renderer/js/stickers.js`、`mobile/app.js`、`client/renderer/js/app.js`、`client/renderer/css/app.css`、`client/renderer/index.html`）**：
    - 移动端与 Windows 桌面端共享统一 `CFWStickers` 表情包引擎：内置 **8 款泡泡鲸矢量表情包**（`哈喽早安`/`收到！`/`太赞了`/`开心冒泡`/`加油冲鸭`/`思考一下`/`晚安好梦`/`给你抱抱`）、**48 枚常用 Emoji** 以及 **「我的收藏」自定义图片表情**（Canvas 自动压缩至 ≤240px 存本机 `localStorage`）。
    - 表情包在聊天中以无框阴影大图（`.sticker-only` / `.sticker-img`）渲染，双端 E2E 加密互通且自定义表情包不污染双方文件管理库。
  - **空间图文动态与工作区隔离同步（`mobile/app.js`、`mobile/styles.css`、`mobile/index.html`）**：
    - 移动端「空间」页新增「发动态」编辑器（支持最多 280 字正文 + 可选配图缩略图 `#mobileSpaceImgInput`）与「我的动态」管理（删除/查看大图）；发布或修改签名后实时 E2E 广播给当前工作区在线好友，点开好友空间自动发起 `space-req` 拉取最新动态。
    - 严格遵守铁律 1：本地空间动态与云端工作区动态彻底隔离，本地动态绝不向云端工作区或云端好友泄漏。
  - **文件与自定义文件夹管理器（`mobile/app.js`、`mobile/styles.css`）**：
    - 升级文件页为带「文件名搜索 + 列表（`☰`）/ 网格（`⊞`）视图切换 + 类型筛选（全部/图片/视频/文档/下载/我的共享）+ 自定义文件夹条（`＋ 新建文件夹`/`删除此文件夹`/`📁 移至文件夹`）」的完整文件管理器；删除文件夹时仅解除归类，保留全部文件。
    - 严格遵守铁律 6：云端工作区仅展示本云端文件；本地账户汇总本机全部工作区文件并展示来源工作区标签（`.file-ws-tag`）与所属文件夹标签（`.file-folder-tag`）。
  - **全本地端到端与多视口视觉验收（`scripts/test-mobile-polish-local.mjs`）**：
    - 新增 100% 离线本地双端 E2E 测试脚本（零触碰公网服），验证 5 步全链路全绿（`ALL_LOCAL_B154_POLISH_TESTS_PASSED`，0 未捕获异常），并完成手机/平板 5 张多视口截图逐帧巡检与 3 处排版细节精修。

- **建构 153 · 本地打磨第一轮：多端体验对齐（移动深海夜航主题 + 气泡底部操作面板 + 会话置顶/红点未读 + 平板双栏主从通讯录 + 桌面主题持久化与悬停精修）**（局部验证）
  - **移动端 & 平板端核心体验升级（`mobile/styles.css`、`mobile/app.js`）**：
    - **全套「深海 · 夜航」深色主题**：与桌面端深海 Token 完全对齐（含 `<meta name="theme-color">` 状态栏色联动），在全局设置与左侧账户抽屉均提供一键切换并持久化至 `localStorage`。
    - **干净消息时间线 + 底部消息操作面板**：取消每条消息下方堆叠按钮，点击气泡或 `···` 呼出底部操作面板，支持 **6 种表情回应**（`👍 ❤️ 😂 😮 🔥 🎉`）、**引用回复**、**复制文字**、**端到端同步编辑（`msg-edit`）** 与 **撤回**；点选聊天顶栏名称可呼出会话管理（查看档案、置顶/取消置顶、清空本机记录）。
    - **置顶会话与全链路未读角标**：会话列表按「置顶优先 + 最新时间」排序并展示「置顶」标签；底部导航「聊天」Tab 实时聚合红点未读数，左侧账户抽屉同步展示其它工作区未读角标；聊天列表/顶栏严格按工作区区分展示 `localNick` 与 `cloudNick`。
    - **平板双栏主从通讯录（`>=780px`）**：通讯录在平板端自动切换为左列表（`270–320px`）+ 右侧悬浮吸顶档案卡的真双栏布局，彻底告别手机拉宽感。
  - **Windows 桌面端对齐优化（`client/renderer/js/app.js`、`client/renderer/css/app.css`）**：
    - 修复主题（`cfw-theme`）与界面缩放（`cfw-zoom`）重启丢失问题；消息快捷操作改为悬停显露并补齐「复制文字（📋）」快捷按钮；独立图片气泡同步升级为紧凑圆角样式。
  - **纯本地回归验证**：全部单测、规范门禁与 `scripts/test-mobile-contacts-local.mjs`（零触碰公网服）全绿，本地多视口截图（手机日/夜、消息操作面板、平板日/夜双栏通讯录）复核通过。

- **建构 152 · 移动端联系人全量缺陷清剿与本地化双端 E2E 测试落地（旧路由号无损刷新 + 筛选无残留 + 一键移除/去本地直连 + 本地查找实时过滤）**（局部验证）
  - **9 项移动端联系人核心缺陷修复（`mobile/app.js`、`mobile/styles.css`、`client/renderer/js/app.js`）**：
    - **根治好友旧路由号死锁与消息清零**：`onMobileFriendAdd()`（与桌面端 `netOnFriendAdd()`）遇到同 `fp` 好友重加时不再静默丢弃，改为无损刷新 `code`/`pub`/昵称并立即冲刷本地待发队列（保留全部历史聊天记录）；云端搜索对已添加好友提供可点击的「刷新路由」按钮（替代原禁用态「已添加」），并在资料页新增「刷新路由 / 重连 P2P」入口，解决服务端重置或好友换号后双方永久失联问题。
    - **修复筛选残留与弹窗不关**：`renderContacts()` 改为仅在当前筛选子集 `list` 中选取 `selected`，彻底消除切至「群聊 0」仍残留好友详情卡的错位；修复本地查找弹窗点击联系人后因 `data-chat` 早返回未调用 `closeModal()` 导致的弹窗遮挡，并新增 `#localSearchFilter` 本地实时过滤输入框。
    - **补齐联系人全生命周期操作与两层档案精度**：新增「移除联系人」（仅清理当前工作区，绝不误伤本地账户已放行好友）；「发消息」按钮不再因会话未初始化而消失；「加入本地账户」后即时重渲染翻转为「已在本地 ✓ · 去直连」支持一键直跳本地 P2P 会话；未完成本地身份交换前「本地自称」如实显示「未交换（加入本地账户后交换）」，「所属服务器」改为友好名称显示，指纹支持一键点击复制；点选联系人自动平滑滚动定位至档案卡。
  - **全本地离线双客户端测试链（`scripts/test-mobile-contacts-local.mjs`）**：启动独立本地微服务器（`server/node-server.mjs`）+ 双无头移动端（Alice & Bob），零触碰公网生产服完成 5 步全链路回归全绿，配合语法检查、`check-plan`、`check-terminology`（0 违规）及全套单测全绿。

- **建构 151 · 跨服务器双向联邦连通根治（Cloudflare ↔ 新加坡 `AdminDO` 跨 PoP 持久化联邦）+ 服务端重置后客户端旧号自愈 + 手机/平板/桌面三端视觉美化精修**（局部验证）
  - **服务器间双向连通根治（`server/wrangler.toml`、`server/src/admin-do.js`、`server/src/federation.js`）**：
    - 定位并修复 Cloudflare 官方集群缺失 `federation` 模块（此前 `/federation/*` 全量 404、`nodeId: "local-unit"`）且原有 `WeakMap` 内存状态无法在 Cloudflare 多 PoP Isolate 间持久化的根因：`AdminDO` 新增内部 `/admin/federation/state` KV 持久化端点（复用已迁移的 `v2` DO，零新增迁移），`federation.js` 支持 `CFW_PEERS` 环境变量种子邻居 + `AdminDO` 读写持久化 + `sync-routes` 返回逐节点 RTT 与状态诊断；生产配置 `[env.production.vars]` 正式启用 `CFW_NODE_ID=cf-official`、`CFW_MODULES=center,federation`、`CFW_PEERS=sg-edge=https://cfw-sg.47.79.233.21.sslip.io:5076` 并完成线上发布（Version `973257f6-99e8-4efb-bd28-44a35c3b39d7`）。
    - 公网实测 Cloudflare (`cf-official`) ↔ 新加坡 Linux 3 核 (`sg-edge`) 双向 Gossip 路由同步与端到端 X25519+AES-256-GCM 跨服加密投递双通（`CF→SG` 543ms、`SG→CF` 1801ms，`errors: 0`，端侧解密逐字一致）。
  - **客户端旧号自愈与语音持久化（`mobile/net.js`、`mobile/app.js`、`client/renderer/js/net.js`、`client/renderer/js/app.js`）**：
    - `authenticate()` 记录 `lastAuthStatus`；当服务器重置/清退导致本地留存 `code` 返回 `404 unknown code` 时，双端自动无旧 `code` 重新注册、完成 X25519 鉴权并按原云端马甲自动重自举，彻底消除重启后卡死「连接中…」与 `session authentication required`；移除移动端 1500ms 覆盖顶栏状态的定时器，改为仅在 WS 真实连通时拼接真实延迟；语音消息（`audio/webm`）落盘 IndexedDB 附件库避免重启退化为纯文本 `[语音]`。
  - **三端视觉美化与平板响应精修（`mobile/styles.css`、`mobile/app.js`、`client/renderer/css/app.css`）**：
    - **手机 & 平板**：修复自己发出的气泡底部 `↩`/`👍`/`撤回` 胶囊浅灰隐身问题（改为高对比白色描边胶囊 + 红色撤回）；图片/视频独立气泡改用无框阴影圆角（消除粗黑框）；升级通话/录音/发送控件为统一矢量 SVG、渐变深海气泡、高对比引用块与无重复卡片的「空间」编辑页；新增 `>=700px` 平板居中最大 `760px` 版心约束，消除平板端超宽白条与空态荒原感。
    - **Windows 桌面端**：修复「空间」页内层滚动条悬空与底部裁切问题（滚动容器全宽 + 内容区 `720px` + `48px` 底距）；精修侧栏/聊天窗描边、渐变发送气泡与输入框聚焦光环。
  - **全量回归**：语法检查、`check-plan`、`check-terminology`（0 违规）、全部 6 组单元/协议单测及真实无头浏览器移动/桌面 E2E 全绿。

- **建构 150 · 三端真实联机实操（vivo 手机 + vivo 平板 + Windows Electron 真实窗口）全量跨端协议与 UI 问题收口**（局部验证）
  - **跨端 P0 协议级根治（`client/renderer/js/net.js`、`mobile/net.js`、`workspaces.js`、`app.js`）**：
    - **根治 90s WS `stale` 断线与 30s 退避死锁**：双端 `net.js` 新增 30s 应用层 `{"t":"ping"}` 保活心跳（触发服务端 `message` 事件刷新 `lastSeen`，彻底消除 Linux+Caddy 节点 90s 踢线与重连闪烁），并修正 `onopen` 未重置闭包重连计数 `attempt = 0` 的退避死锁。
    - **根治云端→本地放行 P2P 握手断链**：`promoteToLocal` / `promoteMobileFriendToLocal` 不再假标 `localExchanged: true`，改为保存来源信令信息并趁信令在线立刻开启 `allowP2P: true` + `connectPeer(fp)` + `id-exchange`；切至 `local` 工作区时保留已连通的 P2P DataChannel，若本地账户存在放行好友则保留底层信令引导完成 P2P 握手（不发云端心跳不自举）。
    - **根治重连/复登旧服 `session authentication required`**：`startMobileNetwork` / `joinMobileCloudServer` / `submitCloudJoin` / `connectServer` 携带旧 `code` 调用 `/registry/identity` 前先做 X25519 鉴权，旧号失效时自动走无 `code` 新注册路径。
  - **三端（手机 + 平板 + 桌面）视觉与交互全量修复（`mobile/styles.css`、`mobile/app.js`、`client/renderer/css/app.css`、`index.html`）**：
    - **手机 & 平板**：修复平板宽屏左上账号胶囊被锁死 `148px` 截断连接状态的问题；进入聊天详情页时自动隐藏底部 4 Tab 导航栏（解决软键盘把底栏顶到输入框下方的误触痛点）；移除云端账号时同步清空 `state.chatId` 消除残留幽灵会话页；放大气泡 `↩`/`👍`/`撤回` 触控胶囊、弹窗居中适配平板（`>=600px`）、补齐堆叠按钮间距并按最新消息时间戳排序会话列表。
    - **Windows 桌面端**：修复首启向导页顶栏窗口控制按钮居中漂移；`--serif` 字体栈改为微软雅黑/系统无衬线消除去 Google Fonts 后的细宋体回退；修复空间页「发布」按钮竖折成两行；修复撤回末条消息后会话预览空 `我:`；替换 Windows 下裁切的 `📹` emoji 为 SVG 图标，云端会话弱化通话按钮并提升暗色气泡操作图标对比度。

- **建构 149 · 桌面端同源加固（去 Google Fonts 阻塞外链 + 事务化云服接入 + 12 秒超时与国内网络提示 + 真实 WS 连接灯 + 跨服断链）**（局部验证）
  - 桌面端（`client/renderer/index.html`、`client/renderer/css/app.css`、`client/renderer/js/net.js`、`client/renderer/js/app.js`）：移除国内网络下阻塞首屏渲染的 Google Fonts 外链；接入云服弹窗将「新加坡 3核（国内直连）」置首；为 `api()` 与 `NET.authenticate()` 增加 12 秒 `AbortController` 超时与国内 `*.workers.dev` 阻断提示；重写 `submitCloudJoin()` 为事务化提交（失败自动回滚 `API`/`NET` 状态、保留弹窗、零僵尸工作区）；新增 `NET.hooks.onServerState` 驱动顶栏 `.chrome-status-dot` 真实反映双 WS 连通态；修复 `exportDesktopLocalBackup()` 严格导出本地身份、本地好友与完整服务器清单。

- **建构 148 · 真机实操核查（vivo `V2339FA`）全量 15 项 P0/P1/P2 缺陷修复（事务化云服接入 + 国内直连节点优先 + 零僵尸工作区 + 真实连接灯 + 原生对话框去域名泄漏）**（局部验证）
  - **P0 阻塞级修复（`mobile/app.js`、`mobile/net.js`）**：
    - 确认国内移动网络直连 `*.workers.dev` 存在 DNS 污染超时（`118.193.202.219` 丢包 100%），新加坡 Linux 3 核（`cfw-sg.47.79.233.21.sslip.io:5076`）国内直连稳定可用；将「新加坡 3核（国内直连）」置为首个推荐预设，全部网络请求与鉴权加入 12 秒 `AbortController` 超时并输出明确网络指引。
    - 彻底重写 `joinMobileCloudServer()` 为**事务化接入**：先向目标地址完成 `/registry/identity` → `authenticate` → `/registry/bootstrap`（或 `/registry/login`）并严格校验 `boot.ok`，任一步失败即保留原工作区与弹窗、零僵尸 `code: null` 工作区、绝不弹出假成功提示。
    - 修复 `switchMobileWorkspace()` 切换任意工作区前未关闭上一个服务器 WebSocket 与心跳导致的跨服重连串线；新增 `MobileNet.hooks.onServerState` 使顶栏状态灯真实反映 `signalWs`/`relayWs` 连接态，不再硬编码假绿灯。
  - **P1/P2 真机体验与原生壳修复（`AndroidManifest.xml`、`MainActivity.java`、`mobile/styles.css`、`mobile/app.js`）**：
    - `AndroidManifest.xml` 显式启用 `adjustResize`，点击服务器预设按钮后自动聚焦云端昵称框并滚动居中，避免软键盘遮挡提交按钮或误把昵称拼进 URL；安卓正式版接入非 `https://` 地址前主动提示。
    - 本地账户模式下隔离云端 `搜索`/`自举` 弹窗（仅本地查找与云端引导）；修复 `本地密码迁移包` 始终导出 `localNick`、本地信任好友与完整服务器列表并在导入时恢复；修复云端搜索硬编码 `"Cloudflare 服务"`、覆写顶栏文字及允许添加自己的问题；云端空间改昵称同步校验 `/registry/bootstrap`。
    - `MainActivity.java` 重写 `onJsConfirm`/`onJsPrompt` 为原生 `AlertDialog`（标题统一 `"chat for world"`，消除 `https://appassets.androidplatform.net` 内部虚拟域名泄漏）；修复设备管理当前设备「重命名」误标红、顶栏长域名截断（统一 `friendlyServerLabel`）与 Toast 居中顶部折行展示。
  - **真机回归守卫**：`scripts/test-mobile-ui-e2e.mjs` 新增「Step 3.5 无效域名事务回滚」用例并在真实无头 Chromium 全绿，全部单测与规范门禁全绿。

- **建构 147 · 设计根源大重构（本地→云端零串流隔离 + 双端纯本地首启 + 独立空白云端马甲表单 + 42 项全量隐患清剿 + 双端无头浏览器真实 E2E 全绿）**（局部验证）
  - **6 条架构宪法落地（`appeal.md`、`client/renderer/js/workspaces.js`、`mobile/app.js`、`client/renderer/js/app.js`、`client/renderer/index.html`）**：
    - 彻底斩断所有本地→云端资料串流路径（严禁 `cloudNick || localNick` 回退、严禁云端自举/空间/引用回复带出本地昵称与本地空间、移除遗留明文密码上云入口）。
    - 双端首启统一改为「纯本地账户创建 + 离线迁移包导入」，零云端请求、不预挂官方服、绝不静默注册 `/registry/identity`。
    - 新增/接入云端服务器统一使用独立空白表单（支持官方 Cloudflare / 新加坡 3 核预设、独立云端昵称、可选加好友验证码，或输入云端昵称 + 12 位身份码凭证登录已有号），且每次打开云端昵称输入框强制空白。
    - 严格落实现有单向放行门禁：云端好友默认 `allowP2P: false` 仅走加密中继、绝不自动发送 `id-exchange`；仅用户显式执行「加入本地账户」后才发送 `id-exchange` 并在本地工作区启用 P2P 直连与 P2P 音视频通话。
    - 双端全量持久化 `workspaces`（`local` + `cloud:*`）与 `activeWsId`/`activeId`（`version: 4`），并修复 `client/main.js` 与桌面启动恢复逻辑使纯本地账户重启永不退回向导；落实文件管理例外规则（云端只看本工作区文件，本地查看本机全部工作区文件）。
  - **安卓原生壳、P2P 通话与安全/运行时缺陷清剿（`MainActivity.java`、`mobile/styles.css`、`net.js`、`call.js`、`app.js`）**：
    - `MainActivity.java` 拆分独立 Keystore 别名 `cfw.vault.v1`（防 `removeSecret` 误毁全量本地库）、`vaultSet` 原子 `.tmp`+`.bak`+`fsync` 写入、`onRequestPermissionsResult` 防竞态异常、返回键优先挂断通话浮层；`mobile/styles.css` 补全 `--surface` 并修复 420px 窄屏齿轮图标隐藏。
    - 双端 `net.js` 升级为 `NET.isP2PAllowed(fp)` + `NET.knownOwnDevices` 防伪造 `self:` 前缀绕过 P2P 隐私闸门，新增 `NET.clearPeers()` 防切工作区残留旧 peer，`mobile/net.js` `/relay/send` 补齐 `authHeaders()`。
    - 双端 `call.js` 修复铃声无限循环、补齐 45s 响铃超时与 `accept-audio` 停止视频轨；修复桌面端 `onCallLog` 崩溃、心跳 `render()` 崩溃、以应用内弹窗 `#m-prompt` 替代 Electron 不支持的 `window.prompt()`、修复 `msg-react` XSS 与按需拉取媒体 MIME 覆盖。
  - **双端真实无头浏览器 E2E 与全量回归**：`scripts/test-mobile-ui-e2e.mjs` 与 `scripts/test-desktop-ui-e2e.mjs` 在真实 Edge/Chrome Headless + 公网新加坡 3 核 / Cloudflare 节点完成「纯本地首启 → 刷新恢复 → 断言空白云端表单 → X25519 鉴权注册独立马甲 → 切换多服与本地 → 刷新全量持久化 → 文件管理例外校验 → 清理恢复零用户」全绿，且全部 10 组单测与规范门禁全绿。

- **建构 146 · 双端 P2P 端到端加密语音/视频通话 + QQ/Telegram 高频消息交互 + 安卓原生 Keystore 加密持久化底座与本地通知**（局部验证）
  - **安卓原生壳加固（`android/app/src/main/AndroidManifest.xml`、`MainActivity.java`）**：新增硬件级 Keystore AES-256-GCM 加密文件库 `CfwNative.vaultSet/vaultGet/vaultDelete`（落盘 `filesDir/cfw-vault/`，彻底脱离易被系统驱逐的 WebView `localStorage`），新增 WebRTC 摄像头/麦克风运行时权限桥接（`onPermissionRequest` + `setMediaPlaybackRequiresUserGesture(false)`）与原生系统通知栏（`CfwNative.notify`，含消息与来电双通道，不依赖谷歌 FCM）。
  - **双端 P2P 流式语音/视频通话（`client/renderer/js/call.js`、`mobile/call.js`、`net.js`）**：独立 `RTCPeerConnection` 承载 DTLS-SRTP 加密音视频轨，严格遵守本地信任好友与自有设备 P2P 隐私硬闸门；桌面端支持静音/开关摄像头/屏幕共享，移动端支持静音/开关摄像头/前后镜头翻转，挂断自动写入通话摘要记录。
  - **双端 QQ/Telegram 高频消息交互与能力对齐（`client/renderer/js/app.js`、`mobile/app.js`）**：补齐引用回复（`replyTo`）、端到端同步撤回（`msg-recall`）、消息编辑（`msg-edit`）、表情回应（`msg-react`）、语音消息录制播放（`audio/webm`）、桌面 `Ctrl+V` 贴图发送与当前会话搜索、移动端左边缘右滑手势与服务器 `/health` 能力/延迟/零留存信任探测。
  - **Linux 独立微服务器与新加坡 HTTPS 节点（`server/node-server.mjs`、`server/node-storage.mjs`、`scripts/test-stability-live.mjs`）**：零第三方依赖 Linux 微服务器运行时（JSON 原子落盘 + RFC 6455 WebSocket + Node `status:101` 兼容修复），完成 Cloudflare + 新加坡 Linux 3 核 HTTPS (`:5076`) 5 维度公网稳定性压测全通；`scripts/test-call-and-ux.mjs` 及全部 9 组回归与规范门禁全绿。

- **建构 144–145 · G4-C04 配额 50%/75%/90% 分级告警 + G4-C09 威胁模型 + 图形化集群管理台与本地集群实验室**（局部验证）
  - 服务端（`server/src/admin-do.js`）：`quotaView()` 增加 `ratio`、`alertLevel`（`ok`/`warn_50`/`high_75`/`critical_90`/`exhausted`）与 `thresholds: [0.5, 0.75, 0.9]`，`/admin/quota` 与 `/admin/cluster` 实时回传告警水位。
  - 威胁模型（`docs/threat-model.md`）：完整沉淀 8 类威胁面与已落地防线对照表。
  - 图形化管理台与本地集群实验室（`admin-console/index.html`、`scripts/local-cluster-lab.mjs`）：提供分片小台拓扑卡片（容量进度条、一键扩容、封存、紧急锁库）、单台脱敏成员查看、配额告警水位调节、审计日志流与本地模拟批量注册测试（直连真实 `worker.js` + 6 个 DO）。

- **建构 143 · 修复桌面端 B-v3 顶栏右对齐错位并隐藏冗余底栏与开发标注按钮**（局部验证）
  - `client/renderer/css/app.css`：修复 `#window-chrome` 使用 `left: 64px; right: 0;` 与 `.chrome-tabs { margin-left: auto; }` 让 4 导航菜单与右上角全局设置/窗口控制按钮贴齐右缘；隐藏侧栏底部重复的 `.side-me` 区块与右下角 `#devToggle` 开发标注按钮。

- **建构 142 · 参考 QQ 进行双端界面“去废话”与扁平高密度列表重构**（局部验证）
  - 移动端（`mobile/app.js`、`mobile/styles.css`）：移除聊天/通讯录/空间页冗余的大标题说明段，改为 QQ 式单行搜索栏 + 下划线标签 + 全宽扁平分隔线列表（44px 圆形头像 + 右侧时间/未读）+ 居中淡灰剪影空态。
  - 桌面端（`client/renderer/index.html`）：清理聊天空态、空间、通讯录、文件页冗余说明文字，空态改为柔和居中泡泡鲸剪影水印。

- **建构 141 · 移动端 B-v3 布局重构（左上头像进左侧边栏 + 顶卡进当前账号设置 + 下方其它账号切换 + 右上全局设置齿轮）**（局部验证）
  - 按用户手绘图重构 `mobile/index.html`、`mobile/styles.css`、`mobile/app.js`：顶栏左侧大圆头像+名称+状态（点头像呼出左侧滑出边栏），右上角齿轮为全局设置入口（不论账号）；左侧边栏顶部固定「当前账号」卡（点击进当前账号专属设置），下方列出「其它账号」点击秒切。

- **建构 140 · 桌面端 B-v3 布局重构（全高左侧账户轨 + 嵌套账户顶栏 + 账户/全局设置分离）**（局部验证）
  - 按用户手绘架构图重构 `client/renderer/index.html`、`client/renderer/css/app.css`、`client/renderer/js/app.js`：最左侧 `64px` 账户轨贯穿窗口全高（上方云端圆图标 + `＋`，底部固定本地账户头像方块），右侧顶栏完全嵌套于左侧轨之内（左为当前账户头像+名称+状态胶囊，点头像进当前账户设置；中右为 4 导航菜单；最右上角齿轮按钮为全局设置入口，不论账号）。

- **建构 139 · P2P 隐私硬边界（云端严格禁 P2P 防漏 IP，仅本地信任好友启用 P2P）+ 首启 Local-First 入口**（局部验证）
  - 网络层（`client/renderer/js/net.js`、`mobile/net.js`）：新增 `peerAllowP2P` 与 `setPeerP2PAllowed()`，云端联系人默认禁止创建 `RTCPeerConnection` 与收集 ICE，且 `handleSignal()` 直接丢弃非本地授权联系人的 SDP/ICE；仅当好友升入「本地账户」（`promoteFriendToLocal` / `promoteMobileFriendToLocal`）或自有设备时才开放 P2P 直连。
  - 首启向导（`client/renderer/index.html`）：第一步提供「仅建本地身份（暂不连云端）」直入本地账户，不强制注册远端服务器。
  - 验证：`scripts/test-p2p-privacy-gate.mjs` 在桌面与移动双端均通过，`node --check`、`check-plan`、`check-terminology` 全绿。

### 2026-11-26

- **建构 138 · 双端 `(1 本地 + n 云端)` 账户快速切换 UI 与「云 → 本」升级入口**（局部验证）
  - 桌面端（`client/renderer/index.html`、`client/renderer/css/app.css`、`client/renderer/js/app.js`）：主界面最左侧新增 `58px` 账户工作区切换轨（`#wsRail`），顶部固定「本（本地账户）」，下方依次排列各云端服务器账户（含独立未读角标与 `＋` 快捷加服），窗口内毫秒级切换无需重启；云端联系人详情新增「加入本地账户（本地直连）」按钮。
  - 移动端（`mobile/index.html`、`mobile/styles.css`、`mobile/app.js`）：顶栏下方新增横向账户切换条（`#mobileWsBar`），支持「本 · 本地直连 / 云 · 各服务器」一键切换与「加入本地账户」。

- **建构 137 · 网络层解耦：独立本地 P2P 直连层（切服不断 P2P）+ 多云端账户连接池（`serverConns`）**（局部验证）
  - 双端网络层（`client/renderer/js/net.js`、`mobile/net.js`）：拆分 `stopServerOnly()` 与 `switchServerTransport()`，切服务器仅重建云端 WS，完整保留已建立的本地 P2P `peers`；新增 `connectCloudWorkspace()` / `disconnectCloudWorkspace()` / `listCloudConnections()` 多云端账户并发连接池（各自维护独立 `api`/`code`/`sessionToken`/`signalWs`/`relayWs`）；桌面端 `connectServer()` 改走 `switchServerTransport()`。
  - 验证：`scripts/test-multi-server-pool.mjs` 在桌面与移动双端均通过（切服不断 P2P、多云端独立连接与独立断开），`node --check`、`check-plan`、`check-terminology` 全绿。

- **建构 136 · `(1 本地 + n 云端)` 同构账户工作区状态模型与本地全局文件视图**（局部验证）
  - 固化裁决（`appeal.md`）：记录用户手绘架构——`1 本地账户 1:n 对应 n 云端服务器账户`，所有账户各自拥有独立的 `空间 + 联系人 + 会话记录`；文件管理由本地账户统一总览本机全部账户文件，云端账户仅看各自文件。
  - 新增 `client/renderer/js/workspaces.js`（并在 `client/renderer/index.html` 引入）：提供同构工作区存储、无损迁移、`switchWorkspace()`、`promoteToLocal()`（云→本升级不混聊天记录）、`visibleFiles()`（本地全量 / 云端隔离）与未读统计。
  - 验证：`scripts/test-workspaces.mjs` 全部断言通过，`check-plan`、`check-terminology` 全绿。

- **建构 135 · 切换双端默认官方服务地址至正式集群 Worker（`chat-for-world-server.leleou209.workers.dev`）并修复移动端旧地址反写**（局部验证）
  - 根因：`cfw-mobile-gateway.pages.dev` 在当前网络下直连超时（`UND_ERR_CONNECT_TIMEOUT`），且 `mobile/app.js` 遗留 `if (API === LEGACY_API)` 将 `chat-for-world-server.leleou209.workers.dev` 强制改回 `pages.dev`，导致手机端注册与登录卡死/超时。
  - 修复：将 `client/renderer/js/app.js`、`client/renderer/js/net.js`、`mobile/app.js`、`mobile/net.js` 的默认 `DEFAULT_API` 统一指向已上线的正式集群 Worker `https://chat-for-world-server.leleou209.workers.dev`，并反转 `mobile/app.js` 迁移逻辑将旧 `cfw-mobile-gateway.pages.dev` 自动迁至正式 Worker；重编正式签名版 APK 同步至 `release/latest/android/chat-for-world-mobile-release.apk`。

- **建构 134 · 修复 Windows 打包清单漏列 `local-backup.js` 导致主进程启动报 `Cannot find module './local-backup'`**（局部验证）
  - 在 `client/package.json` 的 `build.files` 补入 `"local-backup.js"`，重新打包 `release/latest/windows/chat-for-world-portable.exe` 与 `chat-for-world-setup.exe` 并更新 `manifest.json` 校验通过。

- **建构 133 · G3-A08 Android 正式签名 Release APK + Cloudflare `production` 集群上线与实网 10/10 验收**（局部验证）
  - Android 签名发布链（`G3-A08`）：仓库外生成 2048 位 RSA 正式签名密钥库（`~/.cfw-keys/cfw-release.jks`），`.gitignore` 屏蔽 `android/keystore.properties` 与 `*.jks`/`*.keystore`；`android/app/build.gradle` 接入条件签名配置；`scripts/build-all.ps1` 自动构建并输出签名版 `release/latest/android/chat-for-world-mobile-release.apk`。
  - Cloudflare `production` 集群上线：`chat-for-world-server`（`https://chat-for-world-server.leleou209.workers.dev`，Version `7aa0d443-5b80-495f-89d8-b2898b24a6e9`）已完成 6 个 SQLite DO 迁移（`v1–v4`）并配置 `SESSION_SECRET` 与 `ADMIN_RESET_TOKEN`；实网通过 `LIVE-01..LIVE-09` 全链路验收（3 台分片 rank 1/2/3、无密码注册与 12 位身份码凭证、X25519 Session Token 401/403 门禁、1 路昵称搜索与 `notify-add`、第二台设备登录、脱敏审计零泄露）并实测验证生产防误删守卫（`x-admin-confirm: reset-production`），验后清理 2 个测试账号并保留 rank 1/2/3 生产就绪态。
  - 统一产物：`release/latest/` 重新构建全部 6 个产物（Windows Setup/Portable/Launcher + Android Debug/Release APK + Backend ZIP）并通过 `verify-release.ps1` 全量 SHA-256 校验（`sourceDirty: false`）。

- **建构 132 · G3-A07 Android 原生下载落盘桥接（`MediaStore.Downloads`）与多账户 Keystore 槽位命名对齐**（局部验证）
  - Android 壳（`MainActivity.java`）：`CfwNative` 新增 `saveDownload(filename, mimeType, base64)`，在 Android 10–16（API 29+）通过 `MediaStore.Downloads` 免危险权限直接落盘至 `Downloads/chat-for-world/`（旧系统回退应用私有下载目录）；移动端导出 `.cfwbackup.json` 本地迁移包优先走原生落盘。
  - Keystore 槽位对齐：`mobile/net.js` 多账户槽位分隔符由 `::` 改为 `.`（`cfw-mobile-identity-v1.<id>`），严格匹配 `MainActivity.validName([A-Za-z0-9._-]{1,64})`；`scripts/test-multi-account.mjs` 增加正则断言。

- **建构 131 · G3-I06 双端本地多账户隔离（移动端独立 Keystore 槽位/状态库/IndexedDB 附件库）**（局部验证）
  - 移动端：`mobile/net.js` 新增 `setAccountScope(scopeId)` 动态隔离 `ID_KEY`（兼容默认账户老槽位，新账户自动使用 `cfw-mobile-identity-v1::<id>`，同时隔离 `CfwNative` Keystore 与 `localStorage`）；`mobile/app.js` 落地 `cfw-mobile-accounts-v1` 账户注册表，按账户隔离 `STATE_KEY`、`FP_KEY` 与 `ATTACH_DB` IndexedDB，升级「切换账号」弹窗支持新建独立本地账户与无损切换。
  - 验证：`scripts/test-multi-account.mjs` 验证双账户生成独立 X25519 密钥对与 `fp`、切回原账户完整还原、Keystore 槽位与状态/附件库隔离及桌面便携版重启守卫全绿；`node --check`、`check-plan`、`check-terminology` 全绿。

- **建构 130 · G3-I04 & G3-I05 「本-云-云-本」本地身份交换协议与好友档案两层展示**（局部验证）
  - 协议与逻辑：桌面端（`client/renderer/js/app.js`）与移动端（`mobile/app.js`）在加好友与建链后自动在 E2E 加密通道发送 `id-exchange`（核验 `obj.fp === fp`、单次应答防循环），落盘对方的 `localNick`/`cloudNick`/`serverUrl`/`localExchanged`。
  - UI 两层展示：双端联系人详情页均拆分渲染「本地身份层（本地自称 + 本地指纹 `fp` + 交换状态）」与「云端绑定层（云端昵称 + 所属服务器 + 在线状态）」。
  - 验证：`scripts/test-two-layer-friends.mjs` **2/2**、`node --check`、`check-plan`、`check-terminology` 全绿。

- **建构 129 · G3-I03 跨服务器昵称穿梭（同 `fp` 多服独立云端昵称与好友保留）**（局部验证）
  - 桌面端（`client/renderer/js/app.js`）：分离 `me.localNick` 与各服务器自有的 `s.cloudNick`/`s.code`/`s.credentialCode`/`s.vc`；自举弹窗与服务器列表按目标服读写各自云端昵称，切服时不再覆盖本地自称，也不丢失以 `fp` 为主键的本地好友库。
  - 移动端（`mobile/app.js`）：新增 `state.servers` 持久化与 `switchMobileServer()`，设置弹窗展示已接入服务器列表与各自云端昵称，支持一键跨服穿梭并保留好友库。
  - 验证：`scripts/test-cross-server-shuttle.mjs` 在两套独立集群实例上验证同一本地 `fp` 分别以 `Alice_A` / `Alice_B` 注册、签发独立 12 位身份码凭证、互不串名且切回原服无缝续连；`node --check`、`check-plan`、`check-terminology` 全绿。

- **建构 128 · G3-I01 本地身份与云端身份彻底分离 + 跨端本地密码加密迁移包（`cfw-local-backup-v1`）**（局部验证）
  - 剥离密码上云：桌面端（`client/renderer/js/app.js` `wzFinish()`）与移动端（`mobile/app.js` `setupAccount()`）新注册不再调用 `createRecovery` 也不再向 `/registry/identity` 发送 `password`/`recovery`，服务器仅收公钥与设备信息并签发路由号 + 12 位 `CFW` 身份码凭证。
  - 跨端离线迁移包：新增 `client/local-backup.js`（Node crypto）并在 `client/identity.js`、`client/main.js`、`client/preload.js` 与 `mobile/net.js`（WebCrypto）落地统一 `cfw-local-backup-v1` 格式（PBKDF2-SHA256 210,000 次 + AES-256-GCM，私钥不出主进程/端侧），支持 Windows ↔ Android 离线导出与导入还原 X25519 私钥、`fp`、本地昵称、好友与服务器清单。
  - UI 接线：桌面端设置「数据」页与移动端账号抽屉新增「本地密码迁移包」导出/导入入口。
  - 验证：`scripts/test-local-backup.mjs` **4/4**（B-01..B-04：Win→Mob / Mob→Win 双向逐字节还原、错密码与篡改密文 GCM 拦截、双端注册零密码静态守卫）；`check-plan`、`check-terminology` 全绿。

- **建构 127 · 固定统一产物出口 `release/latest/` 与工作区整理**（局部验证）
  - 更新 `scripts/build-all.ps1`：每次统一构建除输出带版本号的 `release/chat-for-world-<version>/` 外，自动同步到固定无版本号出口 `release/latest/`（`windows/chat-for-world-portable.exe`、`windows/chat-for-world-setup.exe`、`windows/chat-for-world-launcher.exe`、`android/chat-for-world-mobile-debug.apk`、`backend/chat-for-world-backend.zip`、`manifest.json`），消除在 `client/dist`、`android/app/build` 与版本号目录间找包的问题。
  - 整理工作区：恢复 `scripts/preflight.ps1` 意外 BOM 差异，清理联测产生的临时 `--cfw-profile=staging-*` 目录，并重新执行全平台统一打包（`sourceDirty: false`）。

- **建构 126 · 修复桌面端切服 401（旧服路由号串服）与便携版切换账户重启崩溃**（局部验证）
  - 切服 401（`client/renderer/js/app.js` `connectServer()`）：从旧服务器切到新服务器（如 Staging）时误把旧服 `me.code` 带给新服 `/identity`，触发新服 `requireSessionAuth` 401；修复为仅传递目标服务器自有的 `s.code || undefined`，切服前清空旧 `NET.sessionToken`，注册后持久化 `s.credentialCode` 并在 `/heartbeat` 前完成新服 X25519 握手。
  - 便携版切账号退出不重启（`client/main.js` `profile:switch`）：`electron-builder` 便携版在 `%TEMP%` 临时解压运行，`app.relaunch()` 默认重启 `process.execPath` 会在退出后被便携壳清理导致直接退死；修复为检测到 `process.env.PORTABLE_EXECUTABLE_FILE` 时显式指定 `execPath` 重启外层便携版 exe。

- **建构 125 · 真机双端联测（Windows Electron + Android 16 ↔ Cloudflare Staging）暴露并修复移动端 2 处鉴权接线缺陷**（双设备通过 · 联调验证）
  - 问题定位（真机实测暴露）：
    1. `mobile/app.js` 在首启/切换自定义服务地址时未同步调用 `MobileNet.setApi(API)`，导致注册阶段的 `MobileNet.authenticate(true)` 误打向官方默认网关而非目标 Staging 服务；
    2. `mobile/app.js` 内 `startMobileNetwork()`（带 `code` 的 `/registry/identity`）、`/registry/heartbeat`、`/registry/devices*`、`/signal/notify-add`、`/registry/bootstrap`、`/registry/unbootstrap`、`saveRecovery` 共 9 处 `fetch()` 未携带 X25519 Session `Authorization: Bearer` 头，在开启 `SESSION_SECRET` 的真实 Cloudflare Staging 上触发 401。
  - 修复：在 `mobile/app.js` 落地统一鉴权请求封装 `mobFetch()`（自动同步 `MobileNet.setApi(API)`、附加 `MobileNet.authHeaders()`、遇到 401 自动触发 `MobileNet.authenticate(true)` 重试一次）并覆盖全部 9 处受保护端点。
  - 真机双端实测（Windows Electron `--cfw-profile` + 已连接 Android 16 真机 `iPA2575` WebView ↔ 线上 `chat-for-world-server-staging.leleou209.workers.dev`，**12/12 全通过**）：双端注册与分组路由号/`12 位 CFW 身份码凭证`展示、X25519 握手签发 Session Token、4 条 WebSocket（双端 Signal + Relay）同时在线、昵称+验证码加好友（G4-K11）实时推送、双向 E2E 加密消息中继收发、**WebRTC P2P DataChannel 直连建立（`status: direct`, `ice: connected`, `dc: open`）与 P2P 直连 E2E 消息送达**、桌面端可视化 `/login`（`submitDesktopCredLogin`）拦截错字 12 位身份码凭证并成功以正确 12 位身份码凭证接入移动端账号。
  - 边界：Android 设备弹出系统 USB 安装拦截窗未自动覆写已装 APK，联测过程在真机 WebView 会话内以等效 `mobFetch` 拦截验证，修复代码已落盘并重建 Debug APK；Staging 仅用于联测，未动 `production`。

- **建构 124 · 双端 12 位身份码凭证 UI、桌面端可视化 `/login` 表单与 `displayRouteId` 分组接入**（局部验证）
  - 桌面端（`client/renderer/index.html`、`client/renderer/js/app.js`）：设置页「身份与设备」新增 12 位 `CFW` 身份码凭证只读框 + 一键复制、可视化「使用 12 位身份码凭证接入已有云端身份」表单（`submitDesktopCredLogin`，彻底补齐 `A-015` UI 入口）；首启向导与设置页路由号统一走 `displayRouteId()` 按 `服务器号 3+3` 分组渲染，并持久化服务端签发的 `credentialCode`。
  - 移动端（`mobile/app.js`）：账号抽屉展示分组后的路由号与「12 位身份码凭证」一键复制项；注册链路在 `/identity` 之后自动完成 `MobileNet.authenticate()` 握手并带 Bearer Token 调 `/bootstrap`，适配开启 `SESSION_SECRET` 的 Staging/Production 集群。
  - 验证：双端 `node --check` 0 错误、`check-plan` 与 `check-terminology`（0 违规）全绿。下一步执行统一打包（`scripts/build-all.ps1`）并连 Staging 跑双设备真机联测。

- **建构 123 · G4-K10 服务器网络多跳中继协议留位（`/relay/forward`）**：`G4-K01–K11` 全部收官（局部验证）
  - 实现：`server/src/dos.js`（`RelayDO`）与 `server/src/worker.js` 落地 `POST /relay/forward` 协议留位（`cfw-forward-v1`）：校验 `nextHop`、`hopLimit`（1..8 正整数）、`payload`（≤128KB），计算递减 `nextHopLimit = hopLimit - 1` 并返回 `501 { persisted: false }`，严禁调用 `stash()` 或写入任何存储；`/signal/forward` 直接 `400` 拒绝（防止混入离线暂存语义）。
  - 验证：`scripts/test-relay-forward.mjs` **3/3**（F-01..F-03）；变异检查新增 2 条（94/94）；`check-plan` 与 `check-terminology` 全绿；`preflight.ps1` 已接入。
  - 边界：仅协议留位，不实现跨集群多跳转发；接下来切回双端 UI 补齐身份码展示/桌面登录表单并准备连 Staging 真机验收。

- **建构 122 · Cloudflare Staging 实网上云验收（10/10）与两项真实云端缺陷修复**（局部验证）
  - 起因：Wrangler 已登录，将建构 104–121 累积的全部集群与安全改造首次部署至隔离的 Cloudflare `staging` 环境（`chat-for-world-server-staging.leleou209.workers.dev`），执行真实云端 10 项全链路验收。
  - **实网抓出的两项内存单测无法暴露的缺陷**：
    1. `server/wrangler.toml` 的 `v2/v3/v4`（`AdminDO`/`NickIndexDO`/`AliasDO`）原写 `new_classes`，在 Cloudflare Free Plan 报 `code 10097`；已全部改为 `new_sqlite_classes` 并成功应用迁移。
    2. **最关键一击**：真实 Cloudflare Workers 上 `idFromName('user-1')` 的 `state.id.toString()` 是 64 位 hex 哈希，原始实例名位于 `state.id.name`；原代码直接 `String(this.state.id)` 导致 `RegistryDO.serverRank()`、`NickIndexDO.shardBucket()`、`AliasDO.shardBucket()` 在实网全部误判为空，注册当场报 `503`。已修复三处 DO 优先读取 `this.state.id.name` 并兼容字符串回退。
  - 验证：写入随机 `ADMIN_RESET_TOKEN` 与 `SESSION_SECRET` 后运行 `scripts/verify-live-staging.mjs` **10/10 全绿**（管理面无令牌 401、3 台分片建台、无密码注册落不同 rank、无 Token 401、真实 X25519 握手换 Token、自举/搜索/裸 fp 400/加好友 200、跨账号冒充 403 与认证投递 200、12 位身份码 GF(32) 错字 400 与第二台设备无密码登录 200、管理面与脱敏审计零凭证泄露、staging 清理归零），证据归档于 `output/verification/G4/20261126-staging-live/result.md`。
  - 边界：仅部署并验证了隔离的 `staging` 环境，未触碰 `production`；双端客户端尚未重建上真机验收。

- **建构 121 · G4-K09 X25519 密钥持有证明 + 无状态 Session Token 与端到端实景实验**（局部验证）
  - 起因：封堵最后一项服务端 P0（`A-009`：公开路由号即可冒充连接/发消息/改资料），并补齐桌面/移动端自动握手与 12 位身份码接入。
  - 实现：`server/src/auth.js` 新增 X25519 临时密钥对生成、与桌面 `crypto:shared` / 移动 RFC 7748 逐字节一致的 `SHA-256(X25519)` 共享密钥派生、`HMAC-SHA256` 证明校验、以及 12 小时无状态 `v1.<payload>.<sig>` Session Token 签发/验签；`server/src/dos.js` 新增 `POST /registry/auth/challenge`（60s 内存态）与 `POST /registry/auth/verify`（严格单次消费防重放）；`server/src/worker.js` 在 `/ws`、`/send`、`/notify-add`、`/bootstrap`、`/unbootstrap`、`/heartbeat`、`/devices*` 与带 `code` 的 `/identity` 入口强制验签并校验路由号/发送方归属（生产环境缺 `SESSION_SECRET` fail-closed 503，均零 DO 调用）；桌面端（`client/identity.js`、`client/renderer/js/net.js`、`client/renderer/js/app.js`）与移动端（`mobile/net.js`、`mobile/app.js`）接入自动 X25519 握手、Bearer/`?token=` 附带、12 位身份码持久化与桌面 `loginWithCredential`（解 A-015）/`displayRouteId`。
  - 验证：`scripts/test-session-auth.mjs` **5/5**（X-01..X-05，3 台 rank 1/2/7 + 真实 X25519 密钥对）；变异检查新增 6 条（共 **92/92 可检出全部压红** + 3 条等价体，`restoredByteIdentical:true`）；`scripts/experiment-cluster-e2e.mjs` 实景演练全链路（3 台集群注册→12 位身份码→X25519 握手→自举→搜索→加好友→跨台加密投递→第二台设备身份码登录→冒充与错字/暴力拦截→只读管理面与脱敏审计）全部通过；`preflight.ps1 -SkipDevice` 与 `wrangler deploy -c server/wrangler.toml --dry-run` 全绿。
  - 边界：服务端集群 K01–K09/K11 均已达成内存级局部验证，但尚未在真实 Cloudflare 预发布环境跑 `v2/v3/v4` migration 与双端真机联调。

- **建构 120 · G4-K08 身份码凭证（`server/src/auth.js`）与双维度失败冷却锁定落地**（局部验证）
  - 前置裁决（2026-11-26 入档 `appeal.md`）：明确「本地密码管人记与端侧迁移（永不上云）、12 位 `CFW` 身份码管设备与服务器认领/握手、路由号 `n+6` 仅作公开分片地址」。
  - 实现：新建 `server/src/auth.js`（落实 `plan.md §14.10` 不变量②），包含去歧义 32 字符表（剔除 `I/L/O/U`）、互素加权校验位（100% 拦截单字符错字与相邻换位）、CSPRNG 无偏 12 位 `CFW` 身份码生成、加盐 SHA-256 哈希与常量时间比对，以及按 IP + 按昵称双维度连续失败 5 次指数冷却锁定（30s 起步倍增至 15min，登录成功只清昵称计数不清 IP 计数防绕过）。`server/src/dos.js` 在新账号创建时无须密码即签发 12 位身份码且仅存 `credSalt`/`credHash`（明文绝不落库），`login`/`loginByCode` 切到 `{ nick, credentialCode }` 主路径并兼容存量旧密码自动补发身份码。`server/src/worker.js` 在 `/registry/login` 入口先验校验位（错字直接 400 且零 DO 调用）、再查双维冷却与边缘限流（冷却期间直接 429 且零 DO 调用）。
  - 验证：`scripts/test-credential-auth.mjs` **5/5**（C-01..C-05，3 台 rank 1/2/7）；`test-admin-api.mjs` 增补 `credHash`/`credSalt` 禁泄扫描全绿；变异检查新增 5 条（共 **86/86 可检出全部压红** + 3 条等价体，`restoredByteIdentical:true`）；`check-plan` 与 `check-terminology` 全绿；`preflight.ps1` 已接入 `test-credential-auth.mjs`。
  - 边界：服务端内存级局部验证，未部署、未上真机；客户端（桌面 `/login`、身份码明文展示/保存、以及 K09 X25519 真认证）将在下一步一并收口。

- **建构 119 · G4-K07 只读与受控管理面 + 脱敏审计日志落地**（局部验证）
  - 起因：此前管理面只有 `/admin/reset`、`/admin/prune` 两个破坏性操作和基础 `/admin/cluster`，无法查看单台账号、配额、锁定状态，也无操作审计。本轮按 `plan.md §14.9` 补齐全部 7 条 `/admin/*` 接口并落地三条硬约束。
  - 实现：`server/src/admin-do.js` 新增 `GET /admin/quota`、`GET /admin/audit`（cursor 分页，上限 500 条自动裁剪）、`POST /admin/audit/record`（仅白名单安全字段）以及 `POST /admin/quota` 支持 `daily: null` 重置不限量；`server/src/dos.js` 新增内部受控 `GET /registry/admin-accounts`（支持 `?summary=1` 摘要与完整列表，严格投影 `routeId/nick/fp/listed/lastSeen/created/deviceCount/renumberedTo`，零凭证/哈希字段）；`server/src/worker.js` 挂齐 `GET /admin/cluster`（聚合每台占用/余量/总人数）、`GET /admin/server/:rank`、`GET /admin/quota`、`GET /admin/audit`、`POST /admin/cluster`（join/seal）、`POST /admin/lock`、`POST /admin/quota`，全部走 `requireExternalAdmin` + 内部令牌 + SHA-256 截断 `ipHash` 审计落库，并在公共分发封堵 `/registry/admin-accounts`（404）。
  - 验证：`scripts/test-admin-api.mjs` **5/5**（M-01..M-05，3 台 rank 1/2/3，覆盖全端点 401/零 DO 调用、`/registry/admin-accounts` 隔离、成员表增删与占用聚合、全响应递归扫描零凭证字段、配额与注册锁定联动、审计分页且绝不含令牌明文与完整 IP）；`test-cluster-admin.mjs` 16/16 全绿；变异检查新增 5 条（共 **81/81 可检出全部压红** + 3 条等价体，`restoredByteIdentical:true`）；`check-plan` 与 `check-terminology` 全绿；`preflight.ps1` 已接入 `test-admin-api.mjs`。
  - 边界：内存级局部验证，未部署、未上真机。下一步进入桌面端 `/login`（解 A-015）与 G4-K08/K09（12 位身份码凭证 + X25519 真认证）。

- **建构 118 · G4-K06 搜索与登录按昵称解析 + G4-K11 加好友寻址契约：集群读写正式闭合**（局部验证）
  - 起因：K04b/K04c 落地后新注册与换号账号已落入 `user-<rank>` 分片，但 `search`/`login`/`verify` 仍只读旧 `global` 实例，形成「写进分片却搜不到、加不了好友」的断链。本轮一并完成 G4-K06 与 G4-K11，把全部按昵称寻址的读/校验路径切上 `NickIndexDO`。
  - G4-K06 实现：`server/src/worker.js` 新增共享解析器 `resolveNickTarget`（一次 `NickIndexDO /lookup` 得唯一 `routeId`；仅未命中时回查一次 `global /nick-owner` 做存量老账号首触迁移并 `adopt` 进锁）、`handleSearch`（查锁 → 回查目标分片 `/account` 取在线态与 `lastSeen`，集群内恒为 1 路无扇出；目标分片已无此人或已改名时自动 `releaseNickLock` 自愈并返回空数组）、并升级 `handleLogin`（优先查 `NickIndexDO`，集群新账号直达目标分片 `/login-by-code` 不必先打 `global`）；`server/src/dos.js` 导出 `ONLINE_MS`，在内部 `/account`、`/nick-owner` 回传 `lastSeen`，并修复 `loginByCode` 不再对全新集群账号误标 `renumbered:true`（仅 `u.importedFrom` 存在时才标）。
  - G4-K11 实现：`server/src/worker.js` 新增 `verifyByNick`/`handleVerify` 并改写 `/signal/notify-add` 入口为 `toNick + vc`；`server/src/dos.js` 的 `verify()` 改为强制要求 `nick` 并回传 `fp` 供防自加校验。裸 `fp`、裸路由号、裸 `toFp` 在 Worker 入口直接 `400` 拒绝且**零 DO 调用**；试码 30 次/分预算经转发客户端 IP 头落在目标那一台 `RegistryDO` 上，互不放大、互不串台；命中死条目返回 `404` 并自愈清锁。双端同步切换：`client/renderer/js/app.js`、`client/renderer/js/net.js`、`mobile/app.js` 的 `/verify` 与 `/signal/notify-add` 均改传昵称。
  - 验证：`scripts/test-search-verify.mjs` **10/10**（K-00..K-09，3 个 rank 1/2/7 + 存量 6 位老码，覆盖 1 路无扇出、空数组、死条目自愈、老号首触迁移、新号直达登录、裸 fp/routeId 零 DO 拒收、按目标台 30 次/分限流隔离）；回归 `test-shard-routing` 21/21、`test-renumber` 9/9、`test-user-sharding` 10/10、`test-nick-index` 16/16；变异检查新增 6 条（共 **76/76 可检出全部压红** + 3 条等价体，`restoredByteIdentical:true`）；`check-plan` 与 `check-terminology` 全绿；`preflight.ps1` 已接入 `test-search-verify.mjs`。
  - 边界：内存级验收，未部署、未上真机；双端客户端尚未重建打包。下一步进入 G4-K07（只读管理面与审计）。

