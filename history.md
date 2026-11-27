# history.md — 开发经历

> 按时间倒序记录每次建构的思路、计划与执行结果，最新日期与最新建构置顶；倒带修正时不删除旧条目，标注其被哪次建构替代并另起新条目补记，保证文档与实际一体。
>
> **状态口径（自 B42/G43 起统一）**：历史中的“完成”只说明代码建构或当时的局部验收。产品成熟度必须按 `plan.md` 的四级状态判断：`已写代码`、`局部验证`、`双设备通过`、`可发布`。历史不改写当时事实；如与当前产品状态冲突，以最新活动计划和状态审计为准。

### 2026-11-28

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

### 2026-10-21

- **建构 117 · G4-K04c 存量老号被动换号：旧号不是垃圾，是必须继续投递的地址**（局部验证）
  - 前置裁决（第七轮，appeal.md）：存量 6 位码账号下次登录时被动换成 `n+6` 集群码；旧号在 180 天内继续可投递，到期失败必须点名原因。K05 的租约机件与 K04b 的按台容量就位后，本轮把这条路径接成真实实现。
  - 新机件 `server/src/alias-do.js`：独立 `AliasDO`，不并入 `NickIndexDO`（一个是显示名唯一性锁，一个是旧地址投递目录，混在一起会让两种租约语义互相污染）。按旧码规范形哈希到 256 个 `alias-<bucket>`；状态 `leased`→`bound`，`claim` 不自动抢占，`preempt` 带观察值 CAS，`commit` 只认持有者，`ALIAS_TTL_MS` 固定 180 天。错桶、无内部令牌、非集群目标一律拒收。
  - 换号编排与补偿：`global` 导出旧账号 → 目标台 `adopt`（按 `fp+importedFrom` 幂等，容量内才收）→ `alias claim` → 昵称 `rekey` 旧码→新码 → 旧记录写 `renumberedTo` 墓碑 → `alias commit`。adopt 失败保留旧账号；claim 冲突读取赢家并 `discard` 自己多铸的账号；rekey/retire 失败回滚 rekey、release 别名、discard 新账号；commit 失败可留 leased，后续 `resolve` 自愈。R-04 用注入的 claim 失败专门验补偿，R-06 验两路并发最终只有一个新账号、一个别名；R-08 专验 claim 后崩溃留下的 leased 别名——旧记录未退役时投递不得抢先 commit，本人旧码 identity 必须先补 rekey/retire 再放行，否则旧账号会与新账号同时活着。
  - 旧码解析不只在投递口：`/signal/ws`、`/signal/send`、`/relay/ws`、`/relay/send`、notify-add 以及 `/registry/heartbeat|bootstrap|unbootstrap|devices*` 都先过别名，再把请求里的 `code`/`to` **改写成新码**后转发。不改写的话，socket key 仍是旧码，新台按新号发来的消息永远投不进这个连接——这是本轮设计时最容易漏的一处，R-01 的 ws 断言与 R-07 的管理路径断言分别钉住。
  - 失败口径写死：`ALIAS` 未绑定视为「换号不可能发生」，旧码继续走 `global`（fail-open，存量账号不能被新功能锁死）；目录存在但查询报错返回 503，不静默丢消息；别名过期返回 410 `recipient-renumbered` + `state:'expired'`，且本人拿旧码仍可凭墓碑 hint 被引导到新台。`aliasTarget.previousCode` 回传调用方**原始字符串**（如 `588 459`），不是规范形，否则 UI 与断言会错位。
  - 双端收敛：桌面 `applyRouteIdChange` 与移动 `applyMobileRouteChange` 同时更新 `me.code`/当前服务器条目/本地身份存储，重连网络层，并自动复制新号、提示旧号仍可投递 180 天。桌面所有 `/identity` 调用补 `code`；移动登录后先用 `/login` 返回的新码调 `/identity`，不再按 fp 在新台重复开户——这是 K04b 留下的真实缺陷，R-02 与移动登录路径一起修掉。
  - 两条门禁自身的教训：①Worker 改写请求后，上一轮的 routing 变异锚点（`routingInstanceFor(to)` 等）全部过期，变异检查的开工前置检查直接列出文件与锚点，避免把「锚点过期」误读成「实现有 bug」；②新增的 `adopt` 容量判断与注册容量判断文本相同，`capacity：不再判容量上限` 的锚点被首次替换抢到 adopt 分支，门禁一度空转——给锚点补上后一行 `const u = {` 让它唯一后恢复转红。
  - 验证：`scripts/test-renumber.mjs` **9/9**（A-00、R-01…R-08）；回归 `test-user-sharding` 10/10、`test-nick-index` 16/16、`test-shard-routing` 21/21；变异检查 **70/70 可检出全部压红** + 3 条等价体，`restoredByteIdentical:true`；`node --check` 全部服务端文件通过；`preflight` 除 ADB 安装被设备端拒绝（`INSTALL_FAILED_ABORTED: User rejected permissions`）外，代码与服务端门禁全绿。`wrangler.toml` 四处环境均加 `ALIAS` 绑定并新增 `v4` 迁移。
  - 边界：内存级验收，未部署、未上真机，**没有双设备通过**；`login`/`search`/`verify` 仍只读旧实例，K06 才接昵称目录；`/admin/prune` 不做 alias 256 桶扇出，依赖 TTL 惰性过期；migration `v4` 须人工 `wrangler migration apply`，未跑时 alias 路径刻意 fail-closed。


### 2026-10-01

- **建构 116 · G4-K04b 账号存储按台分片：原文那句「DO 单线程所以判定原子」是错的**（局部验证）
  - 前置裁决（第八轮，已入 appeal.md）：分片后 `/registry/identity` 按 fp 寻址、而 fp 里没有台号，是 §14.6 那张表唯一没列进去的路径。用户选「让 identity 带上 code」（客户端手里 fp 与 code 本来就存在同一个本地存档里），确认**不建**第五根 FpIndex 轴；我列的另两条（建 FpIndex、本块不分片只打通码发放）都被否——后者尤其看着稳妥，实际会把容量真值推到第二处计数器上，正是 §14.3 禁止的形状。
  - 实现：`RegistryDO` 改成**台号感知**的账号存储（同一个类既服务分片前的 `global`，也服务每一台 `user-<rank>`），没有另写 UserDO 类——登录/验证码/设备槽/清退若有第二份实现，就是建构 104 一路在防的「第二处谁能绕过的接缝」在数据层翻版。`AdminDO.allocate()` 给候选、Worker 编排铸造、`/registry/*` 按 code 自路由（旧 6 位码经 K04a 的导流自动落回 `global`）。新增 `scripts/test-user-sharding.mjs` 10 条与 `scripts/lib/server-doubles.mjs`（替身只许一份：两个测试各写一份内存 DO/namespace 就是下一轮的崩溃源）。
  - **本轮最重要的一条：设计文档里那句「DO 单线程，所以『满 100 就拒』由分片自己原子判定」是错的。** DO 是单 isolate，但**不是单请求**——请求在 `await` 处会让位，所以「读计数 → 铸号 → 落库 → 写计数」整段并不原子，两路并发能同时读到 99 再一起写进去，把产品硬上限冲成 101。改成①整段走实例内串行链 `withCreationLock`，②计数写临界区内读到的**绝对值** `used + 1`。U-02 用「预置 95 → 12 路并发」压它：恰 5 胜、7 路 507、库里恰好 100 条；U-00 先自证这套夹具确实会在 `await` 处交错（不自证的话 U-02 是一条永绿的假门禁，这正是它最容易变成的样子）。
  - 第二条被自己的新断言抓出来的错：计数键**首次**创建走的是「缺失 → 全量清点 → +1」，而清点发生在账号已落库之后，于是计数永久偏大一格——100 人的上限实际只有 99，且这种偏差永远不会报错，只会在某天被问「这台为什么这么早就满」时解释不了。是「计数必须等于实际条数」这条顺手加上去的断言当场抓的（U-01/U-02 各一次）。
  - 候选轮转与 `full` 状态：`allocate()` 原来固定返回最小 active 台号，那台住满后每次注册都要先撞一次 507 才换台，等于把容量分片退化成「一台带备用机」。现在按游标轮转（A-03c 钉住），Worker 收到 `reason:'server-full'` 转达 `report-full` 把该台标成 `full` 再取候选，全部不可用时追加新台（U-05）。成员表把 `full` 与人工 `sealed` **分开计**（自然住满和人工摘除是两种运维事实，混成一个数就看不出该加新台还是该查故障）；代价如实写进 §14.3：`full` 是单向的，该台清退到 100 以下时 AdminDO 不会自动知道，解除只能人工改回——宁可少用一台，不可超卖一格。
  - **旧实例不再发放任何新路由号**（fail-closed 到 503）：它没有台号，发出去的号无法归属任何一台，100 人/台就没有执行者。G-05 与 U-01 分别钉住「旧实例铸号必须抛错」和「旧实例接新注册必须 503」。
  - 夹具自己失去威力的一次（本轮最值得记的门禁教训）：我把 `test-nick-index` 的种子数据改成「按路由号写进归属那一台」之后，N-06/N-07 里「本人给自己已持有的名字重自举」这条分支**不再被走到**——因为 Worker 的首触迁移只问 `global` 的旧索引，而账号被种到了分片上。变异检查把这条误拒注回实现里时**压不红任何用例**才发现；修法是把这两条用例改用存量 6 位码形状，并在注释里写明为什么必须用旧形状。同源的第二条：`prune 退回单页遍历` 的锚点被 `accountCount()` 里同一段文本抢走了首次替换，于是它改了不该改的地方、红在 G-06 上——多条跨行锚点撞上同一段源码时，必须带上下文让它唯一。
  - 另有 4 条既有锚点（`allocate` 的旧写法、状态响应的 servers 映射、reset/prune 的 targets 初始化）被我本轮改动改旧，变异检查的**开工前置检查**在循环之前就报出来并列出文件与锚点；这次它是按「用例过期」而不是「残留变异体」起作用，正是当初加它时想要的两种用途之一。
  - 验证：`test-user-sharding` **10/10**、`test-nick-index` 16/16、`test-shard-routing` 21/21（新增 R-06 集群码/旧码各自落台与 R-06c「三条昵称或 fp 路仍只查旧实例」的显式断言）、`test-server-hardening` 8/8（G-01b/G-01c 改成按**路径清单**断两跳与扇出序列，不再只数条数；G-02 夹具改到旧实例并改用例自己没写 `fp:` 反向键的错补上；G-05 换成 n+6 形状断言并加极差自检）、`test-cluster-admin` 16/16（新增 A-03c 轮转、A-03d report-full 三态）、`test-shard` 17/17；**22 个 node 脚本全绿**；变异检查 **64/64 可检出全部压红 + 3 条如实登记的等价体**（其中「铸出的号必须回指本台」的内部自检与外部断言重复，按等价体登记而不是删条目），`restoredByteIdentical: true`；`preflight -SkipDevice` 63 项，唯一未过项为有意跳过的 ADB。
  - 未闭合（写明而不是留白）：①`login`/`search`/`verify` 仍只查旧实例，**新账号在这三条路上查不到**，要 K06 接昵称目录才闭合——R-06c 把这条现状钉成断言，免得下一个人以为已经切完；②发放器改纯数字 `n+6` 后，双端在接入 `displayRouteId` 之前会把新号显示成一串没有分组的数字（比旧账号更难读），已登记为易用性欠账；③`scripts/lib/server-doubles.mjs` 目前只被 `test-user-sharding` 使用，`test-nick-index` 里那份同形替身还没并过来——这是一份**已知的第二副本**，合并是下一块的第一个小任务；④`AdminDO` 的 `v2` 与 `NickIndexDO` 的 `v3` 两条 migration 仍须人工 `wrangler migration apply`，且 v3 没跑就部署会让注册整条 503（刻意的 fail-closed，但部署顺序错了就是停机）。


- **建构 115 · G4-K05 昵称唯一性锁落地，实现时堵掉我自己设计里的一处洞**（局部验证）
  - 范围：`server/src/nick-index-do.js`（新 DO 类）+ Worker 对 `/registry/bootstrap`、`/registry/unbootstrap` 的锁编排 + `server/src/dos.js` 两条内部回查口（`GET /registry/account`、`GET /registry/nick-owner`）+ `scripts/test-nick-index.mjs` 16 条 + `wrangler.toml` 第五个绑定与 `v3` 迁移。它**不是待接线地基**：注册路径当场就用它，所以没有再攒「写完等下轮接」的债。
  - **先说被实现推翻的那条设计**：`plan.md §14.4` 原文写「`claim` 命中已有条目时先回查该 routeId 是否真实存在；**不存在或租约过期** → 抢占槽位继续」。这两个条件并列是错的。租约过期只意味着**上一次注册没走完 commit**，不意味着那个账号不存在——而这条路径在真实序列里会发生：账号写成功、Worker 在 commit 之前被回收 ⇒ 条目停在 `leased` 而人活着。照原文实现，60 秒后陌生人就能占走一个活人的显示名，两边都认为自己有名字，且没有任何一侧会报错。改法：`claim` **从不自动抢占**，一律 409 并把持有者与 `live` 交回调用方；抢占只走 `preempt`，且必须带上「我观察到的持有者 + 状态」做 **CAS**（不带 CAS 的话两个并发注册者会互相覆盖：后写的把前一个刚抢成功的新条目当成僵尸抹掉，那是丢更新且不红）。Worker 在「过期但人活着」那条路上还把条目顺手修成 `bound`，否则原主以后每次注册都会被自己的僵尸租约绊住。
  - 第二条只有实现才能发现的问题：**本人给自己已经持有的名字重自举会被判成重名**。老索引说这名字有主（就是他），我最初的编排据此直接 409——可「换设备后重做验证码」正是这条路径。现在 owner 是本人时先 adopt 成 bound 再继续走完 claim/commit。
  - 编排口径与建构 104 **逐字对齐**的三处（不一致就会两边各说一套）：①`nick-owner` 只看 `listed` 的账号，与 `bootstrap` 自己的重名检查同口径；②取消自举释放名字（旧口径是「让出显示名但仍可凭昵称+密码找回」），所以 `unbootstrap` 必须同时 release 锁条目，否则出现「账号侧说空闲、锁侧说不空闲」的死名；③改名要 release 旧名，而旧名此刻可能已被别人合法占住——那种释放失败不是错误，跳过即可。
  - 老名字的迁移没有用一次性批处理，而是**首次触碰即迁**：锁里查不到该昵称时回查建构 104 那份本机索引，命中就 adopt。于是不需要「停下来跑全量」的窗口，也不需要给注册表加一个会漏跑的迁移开关。
  - fail-closed 两层：`bootstrapWithLock` 入口查绑定，`nickShardCall` 每次调用再查。写变异时只撤其中一层——**门禁仍全绿**，因为另一层还兜着。这不是空转，是分层防御的等价变异：按建构 108 的口径如实登记（`lock：绑定缺失时编排静默放行（只撤 nickShardCall 那层）`），并另加一条**两层全撤**的可检出变异（N-00 转红）来证明这组防御整体可失败。为此给变异检查加了「一条变异可改多处」的能力。
  - **一次差点又误读成实现 bug 的事故**：本轮跑变异检查时 13 条锚点集体「未命中」，包括上一轮还好好的 G-01a。真因是我为了改 K01 的提交说明做了一次 rebase，`core.autocrlf=true` 让 git 把**工作树**重写成 CRLF，而那些锚点是跨行的 LF 字符串。上一轮加的锚点前置检查把这件事**响亮地拦在了循环之前**（没有像建构 112 那样让残留污染整轮判定），但它给的解释「可能残留变异体」这次也不对——所以判据红的时候仍然要按第 58 条先让它自诊断：`grep -c "\r"` 一眼就看出行尾。处置是给 `needleIn()` 让锚点两种行尾都能命中，**而不是把用户文件改回 LF**（那是让测试工具反过来绑架工作树）。
  - 夹具自己的两处错（都不是实现错）：①我用了同步 `storage.set()` 和没 `await` 的 `storage.get()`，于是断言拿 Promise 去比字段，报出「CAS 失败但仍然改了条目」「占住名字的僵尸锁」这种**听起来像实现有 bug**的假警报——统一改成助手 `entryOf/userOf/expireLease` 并写明理由；②跨昵称复用同一个桶实例去 claim，被自己的分片守卫拒成 409，那条守卫（条目写进错误桶一律拒）本来就是 N-09 要验的东西，夹具拿错实例等于误伤。
  - 补偿路径需要故障注入才能验：`bootstrap` 在**占位之后**才失败，前面的 400/404 全在占位之前被拦下，走不到 release 那一支。所以给夹具加了「让注册表在 bootstrap 这一调用上返回 500」的注入点（N-13 的后半），否则「注册表失败后必须放掉租约」是一条写在文档上而没人证的承诺。
  - 验证：`test-nick-index.mjs` **16/16**（N-00 先自证这套真 DO 桩能分辨「问了锁」与「没问锁」，并含缺绑定退 503 的镜像；N-02 是 stage-plan 点名的「claim 后故意不 commit ⇒ 第二次注册必须成功」，N-03 是它的对偶「过期但人活着 ⇒ 不得让名」；N-05 用 `Promise.all` 验并发抢占恰一胜一败；N-10/N-11 钉认证面且各配「带令牌必须放行」的镜像；N-14 断「超限之后内部调用次数不再增长」；N-15 递归扫响应键名，禁在线态与凭证字段，带植入式自检）；`test-shard` 17/17、`test-shard-routing` 20/20、`test-server-hardening` 8/8、`test-cluster-admin` 14/14；变异检查 **54/54 可检出全部压红** + 2 条如实登记的等价体，`restoredByteIdentical: true`；21 个 node 脚本全绿；`check-plan` ok、`check-terminology` 29 个现状文件违规 0（两个新文件同轮入清单，27→29）；`preflight -SkipDevice` 60 项，唯一未过项为有意跳过的 ADB。
  - 边界：内存级验收，未部署、未上真机。**部署前置**：`NickIndexDO` 是新 DO 类，须先人工 `wrangler migration apply`（`v3` tag 另开，未追加进已应用的 `v1`/`v2`）；这条迁移没跑就部署会让注册整条 503——那是刻意的 fail-closed，不是缺陷，但也意味着**部署顺序错了就是停机**。搜索与 verify 仍读建构 104 那份本机索引（K06 才改走目录），注册表本身仍是单实例（K04b）。
  - 编号说明：本条最初按「建构 114」起草，因为同日先入了建构 113（第七轮裁决）而顺延编号为 115，**114 未使用**；当时 plan.md 与 stage-plan 里指向本条的 3 处引用仍写着 114，已在建构 116 这一轮统一校正。留这句话是为了让下一个找 114 的人不必以为丢了条目。

- **建构 113 · 第七轮裁决：存量老账号「登录时被动换号」，并因此长出一个新机件**（裁决入档，未动代码）
  - 本条**替代建构 112 末句**「老码收口登记为 §14.5.9 待用户裁决」——那条登记已在同日由用户裁定，原文按倒带纪律不改写。
  - 事例（按用户要求以具体事例征求）：小鲸存档里是 `588 459`、好友阿鲸存的也是这串；K04a 已能把老码导回 `global` 让她照常收发，但不换号她就永远和全部老账号挤在同一个实例，100 人/台的上限对她这一批不起作用。三选项中用户选 **①登录时被动换号**，否掉我列的「永久导流」与「自然消退」。他这一选的实质理由是：后两条等于承认容量规则对存量人口永久失效——这是我没写进选项说明、但答案本身点明的取向。
  - 我先把代价摊开再入档，因为这条裁决**不是「重发一个号」那么轻**：
    1. **旧号换号之后并没有失效，它是投递地址。** 旧 6 位码里没有服务器号，`routingInstanceFor` 只能把它导回 `global`，做不到「按旧号找到新那台」⇒ 必须新增一份 `hash(旧码) → 新路由号` 的**别名解析目录**。形状与 K05 的 `NickIndexDO` 相同（单值、按哈希分片、一次查询），所以它**天然排在 K05 之后**——§14.10 结构图已补这一行，任务落成 **G4-K04c**。
    2. **它与 §14.7 那条红利正面冲突**：原文写的是「分片身份被做成用户可见的**稳定实体**，实体稳定才谈得上不需要迁移」。本轮第一次动这个稳定实体，所以把不变量收紧成一句可执行的话：**台号永不复用，用户路由号仅此一例可被替换**。不写死这句，下一个人就会把「既然换过一次，那以后也能换」当默认许可——这才是本次入档真正的价值所在，不是一个选项名。
    3. **过渡期必须有终**：挂既有的 180 天清退口径，不另立时限；到期后旧号解析失败要给发起方**点名原因**（「对方已更换路由号」），**不得静默丢弃**消息。
    4. **换号是三边动作**：服务端存档 `code`、本机存档 `me.code`、好友侧显示的旧号必须一起收敛，UI 要让用户看见变更并能一键把新号发给好友；建构 102 的档案迁移路径是硬依赖。否则换号等于把熟人群体集体引到一个查无此人的地址。
  - 落点：`appeal.md` §4 新增第七轮（表达/分析/处置，按既有格式）；`plan.md` §14.5 标题改为「第六轮 + 第七轮裁决」，§14.5.9 从开放项改写为已裁决并列出四条代价（**编号保留**，否则 §14.2、stage-plan、建构 112 里对它的引用会落空）；§14.2 的「收口条件」补上关键推论（别名目录）；§14.7 加「稳定实体的唯一例外」；§14.10 结构图加 alias 目录一行；§11 第 4、7 条与 stage-plan 的 K04b/K04a 行同步，并新增 **G4-K04c** 行（含四条验收硬项，其中「换号中途失败不得让两个陌生账号共用一个旧号」沿用 K05 的租约口径单独验一次）。
  - 验证（本轮只改文档，所以验的是文档面）：`check-plan` `ok=true`（含章节引用检查——`§14.5.9`/`§14.7`/`§14.10` 这类引用必须真指得到东西）、`check-terminology` 27 个现状文件违规 0 且两条阳性自检成立、`mutation-check-docs` 三条自检成立、20 个 node 门禁与测试全绿（代码一字未动，复跑只为确认没有把实现说明改坏）。
  - 边界：本轮**没有任何实现**。K04c 排在 K05 与 K04b 之后，S-01 的天花板在这三块全部落地前不会有任何缓解。

### 2026-09-30

- **建构 112 · G4-K04a 信令/中继按台分片，以及我差点发出去的一次全站断连**（局部验证）
  - 顺序先被更正了一次：用户说「开始实现 K04」，我照 stage-plan 的 K04→K05 顺序动手前才发现**排错了**。注册表的 `login`/`search`/`verify` 以昵称或 fp 寻址，而 fp 里不含任何路由信息——没有 NickIndex 目录就切注册表存储，会留下「注册写进分片、登录仍查全局」的断链。于是把 K04 拆成 **K04a（信令/中继，天然按路由号寻址，不需要目录）**与 **K04b（注册表，被 K05 阻塞）**。这是「按原计划执行」和「按原计划的目的执行」的差别，记在这里是为了下次先检查依赖方向。
  - 实现：`worker.js` 的 `/signal/`、`/relay/` 分发改为按路由号取实例（`/ws?code=`、`/send{to}`、加好友 notify 的目标码三条路），**拒绝时一次 DO 都不碰**（避免无效码冷启动实例）；`/admin/reset`、`/admin/prune` 的清理扇出从「只打 global」改成按实例清单打，回执带 `instances`/`ranksSource`/`authoritativeRanks`；注册表显式留在 `global` 并写明原因。
  - **本轮真正的收获：我差点把现网每个账号的通信层打死，而且是我的门禁把这场故障写成了期望值。** K04a 初版用 `shardIdFor()` 解析实例，7 位以上才合法，而 `server/src/dos.js` 的 `randomCode()` **到今天仍在发 6 位码**——`/ws` 变 400、`/send` 变 400、加好友 notify 变 502，等于部署即断连。根因不是手滑，是 `plan.md §14.2` 里我自己写下的一句推论：「新旧码数值空间不重叠 ⇒ **不需要任何判别或双轨兼容逻辑**，旧码会被直接拒为无效并触发重新注册」。前半句成立，后半句是凭空加的：**客户端把 `code` 当不透明字符串，WS 握手失败只会重连，没有任何一条路径会把用户带到注册页**，「被拒」不等于「重新注册」。
    - 更值得记的是**为什么 14 条门禁全绿**：夹具里的码全是我自己合成的 7 位以上数字，`R-03` 甚至把 `'588459'` 这个真实老码断言成「应当返回 400」——用例把故障固化成了期望行为，绿灯只是我在给自己判卷。修复不是补一条用例，而是**换掉真相来源**：新增 `shard.js` 的 `routingInstanceFor()`（集群码→`user-<台号>`，恰好 6 位→`LEGACY_INSTANCE='global'`，其余→不可路由；老码的 `000000`/`999999` 不受保留位规则约束，因为旧生成器根本没有保留位概念），并让 `R-08` **直接调用 `randomCode()` 取样 300 个真实发放形状的码**去压三条路径——生成器与路由器从此共用同一个真相，生成器一改而路由器没跟上就立刻红。为此把 `randomCode` 从 `dos.js` 导出，导出理由写在文件里。
    - 顺带发现并修掉一个我自己的假警报：`R-08` 初版还断言「300 个码互不相同」。6 位空间 10^6，300 个样本撞上重复的概率约 **4.5%**——一条每二十来次就自己红一次的门禁，下次红的时候没人会去看实现，它换来的假警报比它防住的漏检更贵。所以删掉该断言并在注释里写清概率，只保留「形状」与「条数」这两个用例真正依赖的前提。
  - **第二个收获关于工具本身**：`mutation-check-server.mjs` 会把突变写进**真实源码**。我用 `node … | grep … | head -30` 看汇总，`head` 提前关管道 ⇒ SIGPIPE 掐死生产者 ⇒ 没走到还原，`const id = 'user-global';` 这个变异体在 `worker.js` 里躺了一整轮。下一轮跑出来的「干净态未全绿 + 三条 routing 用例红」看起来完全像实现有 bug——我当时也确实顺着去查实现了，是失败信息「`routingInstanceFor(code)` 锚点未命中」不对劲才回头 `grep` 源码发现的。三重加固：**开工前置检查**（每条变异的锚点都必须在未突变源码里找得到，找不到直接 abort 并列出文件与 git 命令，不再往下跑）、**任何退出路径都还原**（`exit` + `SIGINT/SIGTERM/SIGBREAK/SIGHUP` 处理器）、**写入带校验与重试**（Windows 上实测会被杀软/索引器瞬时锁住，`errno -4094 UNKNOWN`，写 8 次每次校验字节，仍失败就吵出来而不是安静继续）。自检按纪律做了实的：手工植入一个可控残留变异体 → 确认检查以 `anchor_preflight` 拒绝开跑 → 还原并 `cmp` 逐字节一致 → 再跑真实全量。
  - 管理面的一条诚实性收紧：成员表在 K04b 之前**必然为空**（`allocate()` 还没有生产调用方），把空表读成「集群只有一台」就是假清空。现在 `global` 永远在覆盖清单里，来源以 `ranksSource ∈ admin/admin-empty/admin-unbound/admin-error` 原样写进回执，`authoritativeRanks` 由来源推导；`reset` 与 `prune` 的声明口径由 `R-05f` 钉成一致。
  - 验证：`test-shard-routing.mjs` **20/20**（R-00 夹具自证能分辨分片与不分片；R-08 带「集群码仍必须落 `user-7`」的镜像断言，防止整条退化成全投 global；连跑 5 次结果一致）；`test-shard.mjs` **17/17**（新增 S-09/S-09b/S-09c/S-09d：老码可路由、畸形仍拒、保留位只约束集群码、连接与投递同实例）；变异检查 **36/36 可检出变异全部压红** + 1 条如实记录的等价体，`restoredByteIdentical: true`，其中「删掉老码导流」这条就是把本轮事故本身放进变异集，证明它真的会被抓住；20 个 node 测试/检查脚本全绿、`check-plan` ok、`check-terminology` 违规 0、`test-server-hardening` 8/8。
  - 边界（不粉饰）：**K04a 没有解开 S-01 的 WebSocket 天花板**——它只是让路由**能够**分片，现网账号仍全在 `global` 一个实例上；天花板要等 K04b 让新注册拿到 n+6 码才开始下降。我一度在 plan.md §11 把它写成「天花板已解开」，已改回。注册表仍是 `global`（等 K05 目录），老码收口登记为 §14.5.9 待用户裁决。仍未部署、未上真机。


- **建构 111 · G4-K03 AdminDO 落地，并发现我自己引用过三次的验证是无效的**（局部验证）
  - 范围调整：原计划 K03 只建 `AdminDO`。但我连续建两个「无生产消费方」的模块（`shard.js` 已是一个）会攒下一堆待接线代码，所以让 K03 以一条**真实可达的路径**收尾——`AdminDO` + Worker 上挂只读 `GET /admin/cluster`，当场就有消费方、能端到端验；写侧六个端点实现并单测，等 K04/K07 接线。
  - 实现：`server/src/admin-do.js`（成员表 / 轮转游标 / 注册锁定 423 / 全局每日配额 429 且与 allocate 联动、跨日重置、**未设配额=null 不限量而不是 0** / 黑名单）。台号只追加、永不复用；封一台只停接受新注册，不删成员表也不丢 `createdAt`（plan.md §14.7）。`MAX_SERVER_NUMBER` 从 `shard.js` 的位宽**推导**而非另写常数，否则放宽总长时护栏与容量规划会静默不一致。
  - 两条刻意的接缝收敛：①令牌校验只留一个实现，分「按子路径判定」与「无条件判定」两种口径——我最初在 AdminDO 里复用了 `internalAdminGuard`，而它只认 `/reset`、`/prune`，等于让 AdminDO 全部端点免认证，是 §14.10 明令禁止的「第二处能绕过的接缝」，被自己的门禁用例 A-01a 抓住后改为 `requireInternalAdmin`。②`listAll`、`j`、令牌守卫一律从 `dos.js` 导出复用，不另写一份分页遍历。
  - §14.9 约束①落成可执行断言：递归扫状态响应的全部键名，出现 `credentialCode`/`recovery`/`vcHash`/`vcSalt`/`passwordHash`/`passwordSalt`/`x25519`/`ed25519`/`priv`/`token` 任一即红，并带「植入一个必须抓到」的阳性自检，防止扫描器本身写成空转。
  - **本轮最重要的发现不是功能，是一条被引用三次的验证其实无效**：我在建构 104/108/110 都写了「`wrangler deploy --dry-run` 打包通过（20.69 KiB）」，实际那条命令**没加 `-c`**，而 `mobile-gateway/` 自己没有配置文件（网关就是仓库根的 `wrangler.jsonc`），从 `server/` 跑 wrangler 会向上找到根配置——**打的是 `cfw-mobile-gateway` 的包，产物里 DO 类数量为 0**。所以「20.69 KiB 与改动前一致」曾被我说成「shard.js 无消费方的证据」，其实是根本没在服务端跑。正确命令 `wrangler deploy -c server/wrangler.toml --dry-run` 实测 47.17 KiB / gzip 11.85 KiB，绑定表列出 RegistryDO/SignalDO/RelayDO/**AdminDO** 四个 DO。
    - 影响核实：`server/deploy.ps1:52` 一直显式传 `--config`，**真实部署从未受影响**；被坑到的只有我的临时验证命令和引用它们的记录。两处证据文件已加勘误（不改写原文，按倒带纪律另立段）。
    - 防回退：把正确命令固化进 `preflight.ps1`，且**要求四个 DO 绑定名全部出现才判通过**——这条检查本身可自证，不可能再悄悄验错对象。顺带发现 root 与 `server/` 的 `npx wrangler` 解析到不同版本（4.85.0 vs 3.114.17），已在检查里固定用 `-c`。
  - 部署前置（须人工执行）：新增 DO 类必须另开 migration tag。我在 `wrangler.toml` 加了 `v2 = new_classes:["AdminDO"]` 而**没有**塞进已应用的 `v1`——追加进 v1 不会生效却看起来配好了，是典型的静默失败。上线需跑 `wrangler migration apply`。
  - 验证：`test-cluster-admin.mjs` 14/14；**变异检查扩到 23 条可检出变异全部压红**（管理面去守卫、allocate 不看 sealed、复用封台、锁定失效、配额不跨日重置、未设配额当 0、状态里塞 credentialCode、接受超位宽台号、写侧从公共分发外溢、缺绑定崩溃），1 条等价体如实记录，跑完逐字节还原；18 个 node 测试、`check-plan`、`check-terminology`、`test-shard`、`test-server-hardening`、docs 自检全过；`preflight -SkipDevice` 52/53（唯一未过项为有意跳过的 ADB）。
  - 边界：`AdminDO` 的写侧尚无生产调用方（K04 接线 allocate、K07 接线管理面），只读路径已通。仍未部署、未上真机。

- **建构 110 · G4-K01 命名清理：「身份码」一词腾给登录凭证，路由号归位**（局部验证）
  - 思路：先建门禁再动手。理由是这个清理的性质是「语义判断」而非字符串替换，若我先改再补检查，就等于自己给自己判卷。
  - 口径演进（这一步才是真收获）：第一版检查用**开放集启发式**（同一行有「6 位」「588 459」等线索才算误称），跑出 14 条。但我抽样复核发现它**漏得厉害**——`readme`「身份码不要求交给好友」、`product-scope`「服务器允许看到：昵称、身份码」、`client/net.js:11` 注释 `fp -> 对方身份码（路由用）` 全都没有任何数字线索却都是误称，其中一条甚至自己写了「路由用」。于是改成**闭集**：现状文件里出现「身份码」即违规，除非命中凭证语境白名单或显式 `术语豁免` 标注。闭集口径下真实数字是 **79 处**，是开放集的 5.6 倍。这个差值就是「靠启发式求省事」的代价，也说明为什么闭集 + 人工白名单才对：它把「还有哪些地方在说旧词」变成一份必须逐条确认的清单，而不是一份看起来已经干净的报告。
  - 三条判断（都写进文档，不是默默决定）：①**协议字段 `code` 不改名**。第六轮裁决是「换骨架、留词汇」，把 `code` 改成 `routeId` 要动双端约 190 处、服务端 65 处，还要迁移存档 `me.code` 与全部真机联测脚本，换来的只是名字好看。改为在 `docs/protocol-schema.md` §1.1 立**权威术语表**做声明式映射，K08 引入凭证时新增独立 `credentialCode` 字段，届时两个标识同报文并存，冲突自然消解。②**`history.md` 排除在外**：我上轮给 K01 写的验收是「全仓 grep 不再存在把 6 位码称作『身份码』的文档」，这与项目「历史条目不改写当时事实」的倒带纪律正面冲突（history 有 28 处）。收窄为「现状文件」，旧记录由 §1.1「读旧文档的规矩」承担映射——**是我写的验收条件有病，不是历史有病**。③ `plan.md` 有一句是在**描述**这个误称本身，替换掉会让那句话失去意义，给它加 `术语豁免` 标注保留原文，而不是让它过或让它红。
  - 影响面：19 文件、78 行改写 + 1 行豁免标注，涵盖文档、代码注释、服务端 throw 消息、双端 UI 文案与 `demo.html`（界面验收基准须与 client 同步，否则基线说的和做的不是一个词）。**注意：约 26 处是用户可见文案**（向导步骤、toast、抽屉里的「身份码已保存」、设置页标签），改了但**尚未重建产物，所以真机上还看不到**；而且「路由号」是不是给终端用户看的最佳用词，属于产品命名决定，我按「更准确」推进，你要换成「服务器编号」「接入号」之类随时说，纯文案可逆。
  - 验证：`node --check` 13 个文件全过；17 个 node 测试全过（**包括那些断言服务端错误消息与门禁名的用例**——替换动到过 `throw` 文案，所以必须全跑而不是只看语法）；`check-plan` ok、`test-shard` 13/13、`test-server-hardening` 8/8、变异检查 13/13 + docs 三条自检全过；`check-terminology` 违规 0 且两条自检仍成立（植入误称能报出、凭证语境不误报）。已接入 `preflight.ps1`。
  - 未闭合：「无定语的『服务器』」这一更宽的歧义只清了 flagged 行，散落处未扫；`chat for world - 副本/` 与 `server/dist/`、`android/app/build/` 里的旧文案按 gitignore 范围不处理。

- **建构 109 · 清掉副本 gitlink，并定下路由号的显示分组**（局部验证）
  - 起因：本轮第三次提出、用户裁定「先处理那两个待定的事项」。
  - **动手前先验唯一性**：`chat for world - 副本` 是 1.8GB 全量拷贝，我不能把可能是唯一副本的东西当垃圾清掉。查得①其 4 个 HEAD 提交全部存在于主仓对象库；②其工作树有 10 个未提交文件，逐个取 blob 与主仓全历史比对，**10/10 都能在某个主仓提交里找到同一份内容**（例如 `mobile/app.js` == `30e13d7`、`client/renderer/js/net.js` == `cfd2d0a`）。结论：无独有内容，可安全摘除。
  - 处置：**只摘索引条目，不动目录**——`git rm --cached "chat for world - 副本"` + `.gitignore` 加规则并写明原因（曾被 `4f0dff9` 以 mode 160000 扫进树、仓库无 `.gitmodules`、clone 方只得空目录）。目录 1.8GB 原封保留在磁盘上；`git status` 从此干净。这是「非破坏性收口」：本体不动，改造是加法。
  - 显示分组定为 `服务器号␣用户位前3␣用户位后3`（`1 111 111`、`14 121 212`）。三条理由写进 §14.2：可逆（`parseRouteId` 去掉 ASCII 空格，从界面连空格一起复制粘回来还是同一个号，分组不该要求用户自己删空格）；第一个空格就是 `n+6` 的分界，读的人不必数位数；用户位必须重新补齐 6 位。**前导零那条是这类代码最经典的错**，`1 000 001` 变成 `1 1` 一旦落地就会被存进存档、被双端各自解析成不同账号，所以专门加了 `S-08b`（前导零与固定两空格）与 `S-08c`（显示串粘回必须解析回同一个号，含旧 6 位码与保留用户位须返回 null）。存储与传输仍是无空格纯数字，分组只活在渲染层。
  - 验证：`test-shard.mjs` 13/13；变异检查新增「显示分组丢掉 padStart 补齐」一条后 **13/13 可检出变异全部压红**、1 条等价体如实记录、逐字节还原一致；`check-plan` ok=true。证据并入 `output/verification/G4/20260930-k02-shard/`。
  - 边界：`displayRouteId` 同样还没有消费方（双端 UI 尚未接入，属 K01 改名的范围）。显示分组属于**可逆决定**——它只影响渲染，改主意时不需要迁移任何已存数据，这是我敢先实现再请用户确认的原因。

- **建构 108 · G4-K02 路由号编解码落地，门禁连抓出我自己的三处错**（局部验证）
  - 依据：第六轮裁决「换骨架、留词汇 + 起步直接 3 台」，plan.md §14.10 定了目标结构。本块纯新增，不动 `dos.js`/`worker.js` 任何现有行为。
  - 产出：`server/src/shard.js`（`parseRouteId` / `formatRouteId` / `shardOf` / `shardIdFor` / `isValidRouteId` / `nickShardOf`，落实 §14.10 不变量③「分片键只许住在一个文件里」）+ `scripts/test-shard.mjs` 十条用例；`scripts/mutation-check-server.mjs` 扩成同时覆盖加固门禁与编解码门禁，并把 test-shard 接入 `preflight.ps1`。
  - 分工边界特意写进注释：**每台 100 人的容量上限不在编解码里校验**。用户位是散布在 000001–999998 的槽位号不是人数计数，把「100」误写进 codec 会砍掉 99.99% 的码空间，所以专门加了一条 `S-04c 用户位大于 100 必须合法` 的正向断言，并在变异检查里放了「把 100 写进编解码」这条变异来证明它真的在守。
  - **门禁抓出的三处我自己的错**（都不是被人工review发现的）：① `nickShardOf` 最初按 UTF-16 码元 `& 0xff` 取低字节——昵称是用户可控的中文，这会大幅碰撞且与注释里「跨语言一致」的声称相反，改为 UTF-8 后再哈希；② S-07 的分布检查最初用 ASCII 数字做变体，恰好对「只取低字节」这种失效**不敏感**，补了一批**只有高位字节不同**的汉字夹具（并在断言前先自证这批字符低位确实全为 0）才真正测到；③ S-02 的夹具自检本身写错——拿服务器号去调 `shardOf()`（它要的是完整路由号）得到一串 null，于是「夹具须覆盖 ≥3 rank」这条守卫以正确的理由把我的错误报了出来。
  - **一条等价变异体的价值**：`shard：改回 Number 拆分` 怎么都压不红。查因后确认不是门禁空转，而是 12 位数字远小于 `Number.MAX_SAFE_INTEGER`，两种实现在此长度内**行为完全相同**。真实防线是 `MAX_TOTAL_DIGITS` 那条长度护栏，而我原先的注释把字符串拆分写成了关键安全属性——**是空头支票**。据此改正注释、把该变异如实登记为等价体（并注明：若将来放宽位宽使它转红，说明行为真正分叉，必须补能区分的用例），同时新增「移除长度护栏」这条**可检出**变异替代其位置。
  - 验证：`test-shard.mjs` 10/10；变异检查 12/12 可检出变异全部把预期那条用例压红、1 条等价体如实记录、跑完逐字节还原一致；`test-server-hardening.mjs` 仍 8/8；`check-plan` ok=true。全部接入 `preflight.ps1`（语法检查 + 执行两条）。
  - 边界与未闭合：全部为内存级验收，**未部署、未上真机**，按铁律只记局部验证。`shard.js` 目前还没有生产消费方——第一个消费者是 K04 的 `UserDO` 分片改造，在那之前它是待接线的地基，不是已生效的行为变更。下一步 K01（路由号改名的文档与协议措辞）或 K03（AdminDO），二者都可用 shard.js 的键。

- **建构 107 · 第六轮裁决：穿梭概念取消，重写边界与起步定下，集群进入实施**（文档建构）
  - 依据：用户对四个事例的回答。最有价值的一条是否掉前提而非选边——我问「同一本地身份在 1 号台叫阿鲸、2 号台叫深潜者算穿梭吗」，选项给的是「穿梭=跨集群」与「穿梭=同集群跳台」，用户答**「这算两个身份，也就是两个用户」**。所以我第五轮那个推断连问题都问错了：答案不是穿梭发生在哪一层，而是**根本没有穿梭**。G3-I 的一条机制就此降级为一条数据模型：一个本地身份可登记 N 个云端身份，服务器视角下它们本就是互不相干的用户，本地视角下共用一个建在 fp 上的好友库。
  - 同轮另定三项：身份码**由服务器发放并保留 `CFW` 品牌前缀**（随机部分只剩 8 位 base32 ≈ 40 bit，故抗猜测不再靠熵，改为按 IP + 按昵称双维度限流、连续失败冷却锁定、校验位当场拦错字——用户要看着旧设备抄到新设备，错字是常态不是例外）；重写边界取**换骨架、留词汇**；起步**直接 3 台一步到位**。
  - 最后一条否掉了我基于 §14.7 冷启动红利提的建议（只有 1 台时行为与今天几乎一致，可先跑单台并入 G2）。我按用户裁决执行，同时把它的两个后果写成纪律：①G2 真机矩阵继续推后，K02–K06 完成前不会有任何真机证据；②**集群测试夹具必须覆盖 ≥3 个 rank**——单 rank 夹具下「跨台唯一性、租约过期抢占、分片路由」三件事从未被检验却依然会全绿，这种绿灯最危险。已把该要求写进 stage-plan §6.1b 作为本段所有任务的先决条件。
  - 变更：plan.md §14.5 由「开放项」改写为「第六轮裁决 + 仅剩 4 项开放」、新增 §14.10 目标分层结构（`shard.js`/`auth.js`/`ratelimit.js`/`store.js`/`dos/*`，配三条不变量：全表遍历只许住在 `store.js`、认证判断只许住在 `auth.js`、分片键计算只许住在 `shard.js`）、§1.4/§2 总表/§6.1/§11 同步改词（三处「跨服务器穿梭」→「多云端身份登记」）；stage-plan §6.1b 加全局夹具要求、K08 验收改为限流/冷却/校验位三条具体项；appeal.md §3 第 12 条标注被否、新增第 13 条、§4 本条留痕。
  - 门禁自查一次：我在新写的 §14.5 里引用了一个当时并不存在的小节编号（14.11），而文档只到 §14.9——**若上一轮刚建的章节断链检查没有落地，这条就会静默留在文档里**。检查当场报出，我改为 §14.10 并真的把那一节补了出来（一处引用错误反而逼出了缺章）。另外本条叙述最初写的是那个坏编号的原文（带节号前缀），被同一条检查判成断链——改写措辞而非给规则加豁免。
  - 验证：`check-plan` 77 任务 `ok=true` 无告警；`mutation-check-docs` 三条用例各自归因通过、跑完逐字节还原；`preflight -SkipDevice` 45/46（唯一未过项为有意跳过的 ADB）。
  - 状态：本建构仍为纯文档。下一步进入实施，从 K02 `shard.js` 起手。

- **建构 106 · 集群运转机制设计，第五轮纠正「服务器」术语踩空**（文档建构）
  - 思路：用户「开工集群，优先讨论如何设计」→ 先落 §14.6–§14.9 四块运转机制（跨服务器寻址、集群生命周期、搜索扇出预算、管理面接口形状），再以具体事例提问。第四问回来的是纠正而非答案。
  - **我的术语踩空（本轮主要教训）**：本项目「服务器」一词同时指**逻辑大集体（集群）**与**集群内的一台（rank）**。readme §2「同一服务器昵称唯一」、appeal.md 2026-09-11「云端昵称在服务器内独特」都用前者，我第三轮按后者读成「每服务器内唯一」，于是凭空造出「集群内可以重名」，并据此整节写了搜索扇出预算（最坏 999 路回查）与 20 台回查上限。用户第五轮一句话把前提抽掉：「联合在一起的服务器整个是一个大集体，他们的昵称之前也不会冲突」。**净效果是简化**：搜索与加好友的入口都回到昵称这一个键，NickIndex 一次查询即得唯一目标，我提的「服务器代猜」退化成一次精确路由，客户端也不再需要携带 routeId。已把两个术语的区分写进 §14.3，避免下一个人重新踩。
  - 新出现的真问题：`NickIndex` 由查询目录升级为**唯一性锁**，而占位在 NickIndex、账号记录在 `UserDO`，**两个 DO 之间没有事务**；最坏失败是占位成功、写账号失败 ⇒ 昵称被永久占住查无此人。解法写入 §14.4：带 owner + TTL 的三步租约 `claim(nick→routeId, leased, 60s) → 写 UserDO → commit(bound)`，`claim` 命中已有条目时必须先回查该 routeId 在目标分片是否真实存在，不存在或过期才抢占。配套门禁（K05）：**claim 后故意不 commit，第二次注册必须成功**——缺这条时唯一性锁就是死锁制造机，而正常路径测试永远发现不了。
  - 四块机制的结论：①**寻址（§14.6）**——先划掉不用设计的：`/signal/send`、`/ws`、心跳、设备管理、自有设备的目标键本来就是 routeId，分片后自动正确，离线暂存天然落在目标自己那台；唯一断裂点是加好友只带 `toFp` 而 fp 不含路由信息。裁决不引入第五根 `FpIndex` 轴，改由 Worker 按昵称查 NickIndex 解析 routeId。②**生命周期（§14.7）**——排号单调追加、永不合并/复用；用户并给出产品规则「只建议往集群加新服务器，不建议把老服务器往上合并，那类需求走服务器网络」，于是这条从我的工程推断升级为产品边界。③**扇出预算（§14.8）**——集群内恒 1 路，扇出只在跨集群互联时回来（每集群 1 路、上限待拍）；但 NickIndex 作为集中式全集群权威目录这一新暴露面仍须单独进 G4-C09 威胁建模，不因简化而免除。④**管理面（§14.9）**——七条接口 + 三条不可商量约束（列表不得含 credentialCode/recovery/vcHash/passwordHash 且须做成门禁断言；只读接口也要认证且不得挂在 `/registry/*` 公共支路上，这正是建构 104 的教训；审计不落令牌明文与完整 IP）。
  - 自我删改一条：我在 K11 先写了「昵称不存在须与验证码错误返回不可区分的错误」，随即判定其无价值并删除——`/registry/search` 本来就是公开的存在性探针，在 verify 上遮掩买不到任何安全性，只会牺牲「找不到这个人」这个正当提示。理由写进 K11 证据列。
  - 变更文件：plan.md §1.4、§11、§14 引言、§14.3、§14.4、§14.5（开放项 5→9 条）、§14.6、§14.7、§14.8；stage-plan.md G4-K05/K06/K11 验收条件重写；appeal.md §3 第 10 条③标注替代、新增第 12 条、§3 条目顺序按数字重排（此前被我插成 8,10,11,9）、§4 追加第五轮条目。`node scripts/check-plan.mjs` `ok=true`、77 任务、无告警；`test-server-hardening.mjs` 仍 8/8（确认文档改动未误伤代码）。
  - 顺带补一条门禁基建：我在 §14.7 里引用过一个当时根本不存在的小节编号（14.10），而 `check-plan.mjs` 抓不到——它只验文件链接，不验章节引用。于是给 check-plan 加了「章节引用断链」检查，口径是**不带文档名前缀的引用在文档集任意一处存在即通过**（本项目习惯在 stage-plan/history 里直接写 plan 的小节号，按当前文件判会产出 59 条误报），带前缀的（如 `readme §2`）才严格查那一份。新加的 `scripts/mutation-check-docs.mjs` 常驻验证这条规则自身可失败，已接入 preflight。**它自己连踩两坑**：① 第一版把「无前置」和「跳过 createrlog」用同一个 `null` 表示，导致 union 分支被短路成死代码，注入一个不存在的编号后仍然全绿——是靠阳性自检发现的；② 第二版用例之间不还原文件，第三条用例的归属判定被上一条遗留在 plan.md 里的注入满足了，即「为错误的理由亮绿灯」。现版要求失败消息必须点名本次注入的编号、出现在被改的那个文件里，且不得引入其他失败，三条用例各自归因通过。本条叙述最初也写着那两个坏编号的原文，被新门禁当场判成断链——改写措辞而非给规则加豁免，因为开口子等于留个谁都能钻的洞。
  - 状态：纯文档建构，无代码改动；集群实施仍未开工。待用户确认的连带推论（穿梭＝跨集群）登记在 §14.5.3，未写入 §6.1。

- **建构 105 · 服务器集群设计基线入档，路由号改判为 `n+6` 变长结构**（文档建构）
  - 思路：用户裁决「开工集群，先讨论如何设计」。讨论分四轮收敛，前三轮定下容量驱动落位、每服务器内昵称唯一、双标识、在线态回查四项；第四轮用户**否决了我提出的 3+3 固定码长方案**。
  - 我的两处算术更正：①第三轮我写下「总人数 × 猜中密度 ≡ 10^6，只能互换」并据此把 3+3（十分之一密度、10 万人）当作优于用户 10 万码位/台（千分之一密度、1000 人）的方案——**这个守恒只在总码长固定为 6 位时成立**，`n+6` 变长结构直接取消了该前提：用户位恒 6 位，密度固定在万分之一，扩集群只加长码不加密格子。②我曾把「身份码既是公开路由地址又是私密凭证」报成必须二选一的矛盾；回读 appeal.md 2026-09-11 第④条，用户要的凭证格式本来就是 12 位分组，与该标识是两个东西，拆成双标识即消解，无需推翻任何既有裁决。
  - 基线：路由号 `= 服务器号 × 10^6 + 用户位`，服务器号从 1 起编且不允许前导零，用户位 `000000`/`999999` 保留（每台 999,998 格、装 100 人）；解析取末 6 位，`1111111`→(1,111111)、`14121212`→(14,121212)。四根分片轴 `UserDO`/`NickIndexDO`/`Signal·RelayDO`/`AdminDO`，其中容量真值放 `UserDO`（DO 单线程原子判满员）而非 `AdminDO`，绕开分布式计数一致性。
  - 两条被写进验收条件的实现要求：①**用户位必须 CSPRNG 随机散布、禁止从 `000001` 连号发放**——万分之一的密度完全靠「散」成立，连号会让试前 100 个号即 100% 命中；②任何地方不得假设码长为 6。核查结果：双端与三个 DO 都把 `code` 当不透明字符串，唯一格式化点是 `server/src/dos.js:128-129`，改动面远小于预期。附带好处：旧 6 位码按新规则解析必然得到空服务器号 → 天然非法，新旧码值空间不重叠，**不需要双轨兼容逻辑**。
  - 变更文件：plan.md §1.4 产品规则、§11 执行顺序、§14 全节（新增 §14.1–§14.5，本轮重写 §14.2 为「路由号结构与容量」）；stage-plan.md 新增 G4-K01～K10 十段任务并清改 G4-C12 的过时说明；appeal.md §3 第 10 条①标注被替代、新增第 11 条、§4 追加第三与第四轮条目。`node scripts/check-plan.mjs` 由 66 任务增至 76、`ok=true` 无告警。
  - 状态：本建构只动文档，不产生代码；集群实施尚未开工，下一步建议从 G4-K02（`shard.js`，纯新增、不动现有行为、可独立验收）起手。
  - 另记一条本轮无关但已发现的仓库卫生问题：用户 16:17 的提交 `4f0dff9` 把 `chat for world - 副本/`（1.8GB 陈旧全量副本）以 **gitlink（mode 160000）** 形式扫进了树，而仓库无 `.gitmodules` → clone 方得到空目录、`git submodule` 无法还原、`git status` 永久带噪音。尚未处理，等用户裁决是否 `git rm --cached` + 加 ignore。

- **建构 104 · 服务端 P0 加固：管理面绕过封堵 + 昵称路径去扫描 + 连接抢占修复**（局部验证）
  - 依据：用户裁决「先修 p0 问题，然后我们商议升级」，且服务端强化立刻插入、先于 G2 收口（见 appeal.md 2026-09-30 条目）。本轮只动服务端，协议与双端客户端零改动。
  - 实施前新发现的 P0（比原清单更严重）：`worker.js` 的公共分发只看首段路径（`path.split('/')[1]`），而 `RegistryDO.fetch` 自带 `/reset`、`/prune` 子路由，令牌校验只写在 worker 的 `/admin/reset`、`/admin/prune` 支路上。于是任何人 `POST /registry/reset` 即可清空整个注册表，`/registry/prune {before: now, dryRun:false}` 可删掉全部账号，`/signal/reset`、`/relay/reset` 同理。这条不在原文档任何清单里，是读代码时发现的。
  - 改动：①`server/src/dos.js` 新增 `internalAdminGuard`，`/reset`、`/prune` 只认 `x-internal-admin` 等于 `ADMIN_RESET_TOKEN`（Cloudflare Secret，客户端拿不到）的内部调用，RegistryDO 与 RouterDO 两条 fetch 入口都挂；`server/src/worker.js` 公共分发对 `/(reset|prune)$` 直接返回 404（用 404 而非 401，不向外部探测者暴露管理面存在性），两条 admin 支路转发时补上内部令牌。②`RegistryDO` 昵称索引改为唯一真值源并支持多码列表形态（同时兼容旧的裸标量索引，不改库）：`search`、`userByNick`、`userByNickAny`、`login` 全部不再 `storage.list({prefix:'user:'})` 全表扫描；`unbootstrap` 不再删除索引（只置 `listed=false`），因为 DO 的 `list` 默认只回 1000 键，旧写法一旦表超千条就会让取消自举的账号**永远无法凭昵称+密码找回**。`login` 改为在同名候选中逐个比对密码，保住 404/409/403 三种既有失败语义。③新增 `listAll(storage, prefix)` 游标分页助手，替换 `prune`/`resetAll` 四处不分页遍历；超过 200 页明确抛错，绝不在截断结果上给出「已清理全部」的结论。④`RouterDO.sockets` 值改为 `{ws, lastSeen}`，同 `code|deviceId` 在存活连接期间返回 409 而非无条件 `close(1000,'replaced')`——此前只要知道他人身份码就能反复把其踢下线；配合服务端 `ping()`/`pong` 活性维持 90 秒 stale 判定，空闲但健康的连接不会被误判，崩溃后的合法重连窗口照旧打开。⑤`genCode` 的 `Math.random()` 换成 `crypto.getRandomValues` + 拒绝采样（3 字节、超出 16×10^6 重取，保证每个码位等概率无取模偏置）。
  - 过程中被门禁抓到的自引入缺陷：`resetAll` 把 `entries` 从 Map 换成数组后循环仍写 `entries.keys()`，于是删除的是数组下标而非键名——清理变成空转。`scripts/test-server-hardening.mjs` 的 G-01a「带令牌的放行路径必须真的删掉」断言把它压红后才修好。
  - 验证：`scripts/test-server-hardening.mjs` 8/8 通过；全量 16 个 node 测试 + `scripts/check-plan.mjs` 通过；`wrangler deploy --dry-run` 打包通过（20.69 KiB）。**变异检查 6/6**（`node scripts/mutation-check-server.mjs`，可重复执行、跑完自动还原并逐字节校验）：逐条撤掉本轮修复，对应门禁全部转红（RegistryDO 守卫→G-01a、Worker 分发→G-01b、昵称改回扫描→G-02、prune 退回单页→G-03、无条件顶替→G-04、非 CSPRNG→G-06），且跑完源码逐字节还原一致。证据见 `output/verification/G4/20260930-server-p0-hardening/`（result.md、gate-output.txt、mutation-report.json）。新门禁与变异检查均已接入 `scripts/preflight.ps1`。
  - 边界与未闭合：本轮全部为内存级/夹具级证据，按铁律只记**局部验证**；未上真机、未连线上 Worker。仍未修的 P0：`/ws` 与 `/send` 没有任何**密钥持有证明**（`from` 由调用方自称、身份码即通行凭证），以及 `/registry/identity{fp}` 对只知 fp 者回吐身份码（fp 由 X25519 公钥公开推导，故不是秘密）。这两条不能在本轮单独修：桌面端 `connectServer()`（`client/renderer/js/app.js:1521`）完全依赖 `/identity{fp}` 回吐已有码，且**桌面端没有 `/login` 路径**（只有移动端有，`mobile/app.js:822`），appeal.md 2026-09-11 裁决的「双端统一昵称+密码登录」在桌面端尚未落地。真认证需要双端签名握手，而它必须等身份模型定稿——见下条矛盾。
  - 发现的架构矛盾（须在升级商议中裁决）：appeal.md 已裁决「身份码升级为服务器登录凭证」，但现有实现里身份码**必须**公开可取得（加好友流程 `client/renderer/js/app.js:1069` 要拿到对方 code 才能路由信令，SignalDO 的 socket 键就是 code）。一个标识不能同时是「公开路由地址」和「私密登录凭证」。要么改信令路由为按 fp，要么推翻身份码即凭证的设定——这决定 G3-I 两层身份的协议形状。

### 2026-09-12

- **建构 103 · 发送方等待队列（媒体拉取等待态）双端补全**（已写代码）
  - 依据：createrlog 2026-09-12 裁决——发送方离线时拉取请求不判失败，保持等待态等对端上线自动完成；已登记 plan.md §1.4/§4.2、stage-plan G1-F09、§11 执行顺序第 3 项。
  - 改动：`transferState` 新增 `waiting` 态；接收方发送 `attachment-pull` 失败或 20s 静默时进入等待态，按 30s/60s/120s/300s 退避重发，好友上线（direct/relay 事件）立即重试；UI 显示「等待对方上线后自动下载 · 点击立即重试」，附「取消等待」链接（取消回 `failed` 可再拉取）；`attachment-pull-miss`（对端明确无缓存）仍直接判失败。桌面 `client/renderer/js/app.js`（requestAttachmentPull 增 attempt 参数、retryWaitingPullsFor 挂 netOnStatus、waitCancel 渲染）；移动 `mobile/app.js`（同名镜像 + cancel-pull-attachment 动作分发）；协议 §5.1 补等待态语义。
  - 验证：`node --check` 双端 0 错误（修复移动端图片占位符一处多余括号）；`scripts/test-attachment-controls.mjs` 回归通过。待双设备实机验收「发送方离线→上线→拉取自动完成」与取消路径后升级状态；当前部署的便携版不含本改动，随下次重建一并发布。

- **建构 102 · 实机部署排查：旧档案官方服务器迁移到 Pages 网关**（局部验证）
  - 现象：桌面便携版「自举失败」且搜索不到手机端账号；同网络手机端自举正常（均应走官方服务器）。
  - 排查：dev 源码 + 干净 QA 档案向导冒烟 9/9 通过、便携包 + 干净档案领码 2/2 通过（排除代码与打包问题）→ 定位到默认档案恢复路径：存档 `me.servers` 仍是旧官方地址 `chat-for-world-server.leleou209.workers.dev`（本网络 DNS 污染不可达，registry fetch 全部 Failed to fetch；WS 却可能显示 open，具迷惑性）。桌面默认档案为 2026-09-01 旧身份，跨过了 09-11 的网关切换，故新装包也复现。
  - 修复：app.js 恢复存档迁移扩展 B19 规则——「官方服务」名下 `*.workers.dev`（及旧 localhost:8787）地址一律改写为 `https://cfw-mobile-gateway.pages.dev` 并重置该条目 code/bootstrapped；对运行实例现场执行 connectServer(0)：niki 身份与身份码 588 459 保留，/registry/devices 200，signal/relay 双 WS OPEN。
  - 证据：`output/verification/G5/20260912-desktop-diag/`（diag-desktop-bootstrap / diag-portable-wizard / diag-attach-state / fix-archive-server 四脚本及输出）；便携包重建含迁移。

- **建构 101 · 产品化计划重规划：两层身份模型正式立项**（文档建构）
  - 思路：对照 appeal.md 最新诉求审计，发现 2026-09-11 裁决的两层身份模型只存在于 appeal.md，从未落入 plan.md/stage-plan.md（违反 appeal.md 自己的规则"诉求要进入执行，必须先落入 plan.md"）；加上建构 97–100 的新代码也不在 G1 任务列表中，plan.md 已与 appeal.md 脱节。
  - 变更：①plan.md 基线日期更新至 2026-09-12，§1.4 新增两层身份模型为已确认产品规则；②G3 从"Android 正式壳"扩展为"两层身份与 Android 正式壳"，新增 G3-I01～I06 六个两层身份任务（身份分离、身份码格式、跨服务器穿梭、本-云-云-本交友、好友档案两层展示、本地多账户隔离），全部"未开始"；③G1 任务证据纳入建构 97–100（媒体拉取、Blob 流式、进度条、聊天百分比）；④G2 残余出口项按 20260911 实机结果更新；⑤G4-C09 威胁模型增加两层身份跨服务器 pub 关联风险；⑥§11 执行顺序明确 G3-A 可与 G2 并行、G3-I 需 G2 基本闭环后动工。
  - 验收：`node scripts/check-plan.mjs` 通过（62 个任务，0 failures）。
  - 边界：本次只做计划文档重规划，未改动任何功能代码；两层身份模型的实现工作尚未开始。

- **建构 100 · 聊天消息附件状态文案补百分比**（已写代码）
  - 思路：文件页已有进度条（建构 99），但聊天气泡里附件状态仍是纯文字（"图片发送中…""原图接收中…"），用户在聊天界面看不到具体进度。
  - 改动：桌面 `client/renderer/js/app.js` 与移动 `mobile/app.js` 的消息渲染中，当 `transferState` 为 `sending`/`receiving`/`pulling`/`paused` 且 `attachment.progress` 有值时，在状态文案后追加百分比（如"原图发送中 45%…""文件接收中 78%"）。覆盖图片、视频、文件三类附件的 tooltip、占位符和文件 chip 状态。
  - 验收：`node --check` 双端通过。状态=已写代码，待实机截图验收。

- **建构 99 · 双端文件页可视化进度条**（已写代码）
  - 思路：文件管理页此前只有文字百分比（如"共享中 · 45%"），没有可视化进度反馈；补上进度条让用户直观看到传输进度。
  - 改动：桌面 `client/renderer/css/app.css` 新增 `.file-progress` / `.bar` 样式（3px 高度圆角条，`--accent` 主色，暂停/失败分别用 `--warn` / `--danger`）；`client/renderer/js/app.js` 新增 `fileProgressBar(r)` 辅助函数，在 `renderFilesPage` 的 `.meta` 区域内插入进度条；移动端 `mobile/styles.css` 对应样式与 `mobileFileProgressBar(f)` 辅助函数，在 `renderFiles` 的 file-card 内插入。进度条仅在传输中/暂停/排队/失败时显示，完成和空闲状态不渲染。
  - 验收：`node --check` 双端通过；CSS 变量 `--accent` / `--warn` / `--danger` 在明暗主题均已定义。
  - 边界：进度百分比数据来自现有 `r.progress` / `f.progress` 字段（由 `onAttachmentProgress` 回调更新），未改变传输协议或调度逻辑。状态=已写代码，待实机截图验收。

- **建构 98 · 桌面端附件 Blob 流式发送**（已写代码）
  - 思路：桌面端 `sendAttachment` 此前只接受 Data URL 字符串，`readAttachmentForTask` 每次发送都从加密缓存读出完整 Data URL（base64 全量常驻内存）；移动端已支持 Blob 源（`blob.slice()` 分块），桌面端应对齐，降低大文件传输的内存峰值。
  - 改动：`client/attachments.js` 新增 `readBlob(fileId)` 返回解密后的 `ArrayBuffer`；`client/main.js` / `preload.js` 暴露 `attachments:read-blob` IPC；`client/renderer/js/net.js` 的 `sendAttachment` 接受 Blob 源（与移动端一致，`byteChunkSize = floor(chunkSize*3/4)`，`blob.slice()` 逐块读取并 Base64 编码）；`client/renderer/js/app.js` 的 `readAttachmentForTask` 优先走 `readBlob` 构造 Blob，失败时回退 Data URL 路径。
  - 验收：`node --check` 全部通过；`scripts/test-attachments.cjs` 7 项通过；`scripts/test-attachment-schema.mjs` 双端一致性通过；`scripts/test-attachment-resume.mjs` 通过。
  - 边界：`readBlob` 内部仍一次性解密完整文件（AES-GCM 无法部分解密），Blob 构造后由 `slice()` 流式发送；真正的零拷贝流式需要重构缓存为分块加密存储，留待后续。当前改动减少的是发送阶段的 Data URL 常驻和 base64 切片开销，不改变协议语义。状态=已写代码，待实机大文件传输验证后升级。

### 2026-09-11

- **建构 97 · 媒体按需拉取（attachment-pull）与图片灯箱预览双端补全**（已写代码）
  - 思路：下载限制只应作用于普通大文件；图片/视频改为「自动收缩略图、点击才拉原图」，同时补齐图片点击后的预览能力（此前双端点击图片均无预览反应：桌面灯箱 JS 已写但漏配 CSS 导致不可见，移动端完全没有预览逻辑）。
  - 协议：`docs/protocol-schema.md` 新增 §5.1 attachment-pull / attachment-pull-miss（只带 fileId，不经服务器存储）；附件 kind 白名单增加 `video`（双端 net.js）。
  - 桌面端（`client/renderer/js/`）：发送方媒体消息只传元数据+缩略图（transferState='ready'）不再主动推分块；接收方点击缩略图发 attachment-pull，收到 miss 置 failed、对端静默以本地超时兜底；新增 createVideoThumbnail 抓首帧；灯箱 showImageLightbox/openImagePreview + `.img-lightbox` 样式（本轮补齐），发送方 ready 态可点击预览。
  - 移动端（`mobile/`）：addLocalFile 媒体分支、requestMobileAttachmentPull、按 transferState 状态化渲染、createMobileVideoThumbnail；本轮新增 showMobileImageLightbox 灯箱、全图 `data-action="preview-image"` 点击预览、`.img-lightbox` 样式，补齐后双端行为一致（缩略图点击=拉原图，原图点击=灯箱预览）。
  - 修复：发送端媒体 ready 态被误显为传输中（imgInFlight 排除 me+ready）；媒体消息预登记 5 分钟接收超时误判；视频占位符 HTML 括号嵌套错误。
  - 证据：`node --check` 通过（client app.js/net.js、mobile app.js/net.js）；状态=已写代码，待 Win↔Android 实机联测（图片点击拉取、视频缩略图首帧、miss/超时失败路径）后升级。

- **建构 94 · B20 桌面双实例联测达成 15/15 并重建发布产物**（局部验证）（119b995）
  - 阶段：G2/B20；CDP 驱动双 Electron 实例对本地 wrangler dev 联测。
  - 根因一：pushMsg 的 me 消息 mid 用本地自增序号，双端各自 mid=1 时接收端去重把新消息误判为已存在（回 delivered+read 后丢弃）——修复为「指纹去冒号:序号」全局唯一 ID（移动端本用时间戳+随机数，无需改）。
  - 根因二：联测 waitFor 把占位符「（对方未设置）」当真值首轮通过——改为精确匹配签名内容；插桩时间线证明 space 广播 2.1s 内正常应用。
  - 证据：`output/verification/G5/20260910-desktop-joint/` 15/15；probe-b2/probe-space/probe-relay-timing 毫秒时间线插桩。
  - 经验：wrangler dev 的 DO 状态持久化在 `server/.wrangler/state`，重置需删目录；CFW_DEV_AUTOFILL 与手工跑向导并发会产生迟到 enterApp→seed() 清空 friends 的竞态，联测不设 AUTOFILL。
  - 产物：build-all 重建，manifest sourceCommit=119b995、sourceDirty=false。

- **建构 95 · 持久化补漏：空间同步/已读回执/撤回状态落盘 + 关窗 flush**（局部验证）（f429d47）
  - 勘误：此前「netOnFriendAdd 不落盘」结论有误（经 renderSessions→persistState 已落盘）；真实缺口是 netOnSpace 完全不落盘、netOnMessage 的 read/recall 分支不落盘、beforeunload 不 flush 600ms 防抖存档。
  - 修复：三处补 persistState；persistState 防抖体抽为 saveNow，beforeunload 时 clearTimeout+saveNow()。
  - 证据：联测回归 15/15；新增 `verify-persist.mjs` 五项断言全过（B 重载空间签名存留、A 侧 read 回执存留、A 重载撤回状态存留、防抖窗口内改签名立即重载不丢）。
  - 经验：联测前须同清 `server/.wrangler/state`（DO 状态）与客户端 app 级文件（`%APPDATA%\chat-for-world-client-*` 的 store/app-state/profile），否则旧 app-state 迟到恢复预填好友列表造成「错码拒绝」假阴性；移动端 onMobileFriendAdd/onMobileSpace/read/delivered 均同步 persist() 无防抖缺口；移动端无 recall 处理属 plan/stage-plan 范围外差异，实机按已知差异记录。

- **建构 96 · Android 模拟器联调支持与桌面↔模拟器移动端配对联测**（局部验证）（6b7772b + 文档同步）
  - 阶段：G2/G5-R04；按「先电脑端、后手机端」交错推进，用桌面联测经验驱动移动端验证。
  - 代码：MainActivity 仅 debug 构建开启 WebView 远程调试与 MIXED_CONTENT_ALWAYS_ALLOW（release 运行时判定不变）；新增 `android/app/src/debug/AndroidManifest.xml`（usesCleartextTraffic=true + tools:replace，仅 debug 合并生效）。
  - 冒烟 5/5：应用加载、API 指向 10.0.2.2:8787、ensureIdentity 预热（Keystore 初始化窗口期）、注册领码、双 WS；排错沉淀：昵称 ≤16 字符（服务端上限）、CDP fill+submit 须同一原子 eval、WebView devtools socket 随重启换 PID 需重建转发。
  - 配对联测 13/13：双端自举、验证码加好友、双向加密消息（via=relay）、已读回执、空间同步——移动端消息路径首次与真实对端实链路打通。
  - 扩展 6/6：桌面→模拟器 200KB（5×48000B 分块）附件逐字节一致落盘（transfer=complete、persist=true）；恢复码清身份（localStorage+原生 Keystore）后昵称+密码登录完整还原 fp/pub/code 并重连 WS。实测发现（符合协议设计）：恢复资料仅含身份密钥，清数据+恢复登记新设备槽（android 限 2），多轮恢复需在设备管理撤销旧槽。
  - 网络实测：桌面默认 `*.workers.dev` 被当前网络 DNS 污染不可达（解析至无关 IP 段）；`cfw-mobile-gateway.pages.dev` 正常（registry API 200、WS 升级 101）且边缘转发同一官方 Worker/RegistryDO——实机测试桌面端在向导用该网关作自定义服务器。
  - 证据：`output/verification/G5/20260911-emulator-mobile/`（result.md、drive-mobile-smoke/joint-mobile-desktop/joint-attach-recovery 三脚本及输出日志）。
  - 文档同步：plan.md G5-R04 证据、stage-plan.md G5-R04 证据、readme 状态表刷新至 2026-09-11 并补「网络环境」条目；状态层级不变，同机双实例/模拟器按铁律只记局部验证。
  - 边界：真机报告与双设备通过仍待实机；工作区随本条目提交保持干净。

### 2026-09-10

- **建构 92 · 视觉 P0 修复、移动端主题对齐与统一检测**（局部验证）
  - 阶段：G1 视觉/品牌；按“先电脑端、后手机端、最后统一检测”交错推进。
  - 桌面端：主题 token 统一（收藏图标、主题开关描边不再写死白色/低对比）；泡泡鲸头像变体锚点归位（风筝-手部、围巾-颈部、耳罩-头部）；Logo 去光晕重建干净圆角徽章，输出 Windows 多尺寸 ico、Android mipmap+自适应图标、PWA 512/maskable（`scripts/build-brand-icons.py`）。
  - 双端：图片消息结构统一——传输中两端均按 `transferState` 显示暗化缩略预览与“发送中/接收中/已暂停”文案，完成态由原图替换，失败态明确提示。
  - 移动端：token 断链清零（`--card2`→`--card-soft`、`--text`→`--ink`），气泡中文严格断行（`line-break: strict`），390/320 双宽度最小气泡宽度达标。
  - 证据：`output/verification/G1/20260910-visual-p0/`（桌面 3 张 + 移动 390/320 截图、result.json，minOk 通过、无页面错误）。
  - 统一检测：build-all 重新生成 Windows 安装/便携/启动器、Android Debug APK、后台包与统一 release；preflight 27 项检查全绿（Node 语法、协议负向、附件回归、品牌资源透明度、plan/history 一致性、发布清单）。
  - 边界：本轮为源码级与浏览器级验证；真实双设备视觉一致性、传输吞吐仍按 plan.md 四级状态推进，不因本轮提升。

- **建构 93 · 基线分块提交决策执行**（文档建构，无新增功能代码）
  - 思路：工作区自 `6c62a50` 起 sourceDirty（建构 86-90 波次积压），history.md 建构 90 明确“等待基线清理决策”；本轮实机测试前需要干净基线，故执行分块入库。
  - 执行：按块提交 5 笔——移动端壳与网关（android/mobile-gateway/mobile 页面）、服务端（worker/部署配置/wrangler）、桌面客户端（附件缓存/Profile/身份/构建配置）、脚本套件（build-all/preflight/发布校验/回归测试）、文档与规划（五大文档 + docs/ + stage-plan）；同时清除 2026-09-02 误生成的垃圾文件 `true)`（Playwright eval 报错被 shell 重定向产生）。
  - 验收：`git status` 干净，后续构建产物 manifest 不再带 sourceDirty 标记；成熟度口径不变，以 plan.md 审计为准。

### 2026-09-02

- **建构 90 · 第五文档 appeal.md（开发诉求）建立**（文档建构，无新增功能代码）
  - 思路：用户在讨论四大件如何复现到其他项目时提出，项目还缺一个专门保留“想法流动”的位置——很多表达以“可不可以 / 要不要重构”出现，完整想象一开始说不清且会随过程流动，只记结果的文档会丢掉动机与演变。
  - 计划：新增 `appeal.md`，核心块为总体建构目的、想要实现的具体情景、当前用户表达的核心想法（基于历史与当前诉求的综合判断）、用户需求和表达的历史；同步 agent.md 公约（随做随记指向 appeal.md）、readme / plan 互链、根目录“五大文档”口径。
  - 边界口径：appeal.md 只记录与总结诉求，不是排期承诺；进入执行必须先落入 plan.md / stage-plan.md，成熟度仍以 plan.md 审计为准。
  - 验收：五份文档互链一致，appeal.md 四个核心块齐全；`node scripts/check-plan.mjs` 通过。
  - 文档同步：本次即文档变更本体；未单独提交（工作区自 `6c62a50` 起 sourceDirty，等待基线清理决策，见建构 50 / 52 边界）。

- **建构 89 · 二进制缓存进入统一构建与真机预检**（局部验证）
  - 阶段：G1-F02/G1-F03、G5-R04。
  - 统一构建重新生成 Windows 安装包、便携包、启动器、Android Debug APK 和后台包；新测试脚本已纳入构建/预检，所有 Node 语法、协议负向、附件回归、品牌资源和发布清单检查通过。
  - 使用真实 Android 设备 `EVED522831006340` 完成 Debug APK 覆盖安装、启动、前后台恢复与最近 logcat 检查；证据见 `output/verification/G5/20260902-mobile-blob-streaming-final/result.json`。
  - 产物 manifest 已更新 SHA-256；由于工作区仍有未提交变更，产物继续标记为 `sourceDirty=true`，只能用于联调。

- **建构 88 · 移动附件二进制本地缓存与重组峰值收口**（局部验证）
  - 阶段：G1-F02/G1-F03。
  - 移动 IndexedDB 新写入的附件本体改存 `Blob`，接收分块改存 `ArrayBuffer` 与真实字节长度，不再把 Base64 `part` 或完整 Data URL 作为本地持久化主格式；旧记录仍可读取，Blob 不可用时保留显式回退。
  - 完成任务先以 Blob 组装，再在现有聊天/文件/分享 UI 边界临时生成 Data URL，保持现有调用方兼容；网络 envelope 仍维持 Base64，避免本次局部优化扩大协议变更范围。
  - 新增 `scripts/test-mobile-attachment-binary.mjs` 并接入 `build-all.ps1` / `preflight.ps1`；源码检查与 Chromium IndexedDB 实际写入回归通过，证据见 `output/verification/G1/20260902-mobile-binary-cache/result.json` 与 `result.md`。
  - 边界：Android WebView 存储配额、Keystore 数据库加密、进程回收恢复、低内存曲线、双设备传输与 ACK 仍未通过，G1/G2/G3 不提升为双设备或可发布。

- **建构 87 · 附件断点续传协商与重复消息恢复上下文**（局部验证）
  - 阶段：G1-F04。
  - 桌面/移动接收端在附件头到达后回报已落盘的分块序号；发送端按序跳过已确认分块，等待回报超时则兼容回退全量发送，服务器仍只转发密文。
  - 修复重复消息短路先于 `noteAttachmentMeta` 的问题，保证发送端重试时接收端仍能重新打开持久化分块任务。
  - 新增 `scripts/test-attachment-resume.mjs`，接入统一构建和预检；局部证据见 `output/verification/G1/20260902-attachment-resume/result.json` 与 `result.md`。
  - 边界：断网/重启后的真实双设备续传、Android 真机恢复、吞吐与大文件压力仍未通过，不提升 G1/G2 为双设备通过。

- **建构 86 · Android 已落盘附件的系统分享入口**（局部验证）
  - 阶段：G3-A07。
  - 移动文件管理页对已完整落盘的附件增加 Web Share API 文件分享按钮；系统不支持文件分享、附件尚未落盘或用户取消时均给出明确回退/提示，不影响本地账本和 P2P 传输状态。
  - 新增 `scripts/test-mobile-file-share.mjs` 并纳入统一构建/预检；证据见 `output/verification/G3/20260902-mobile-file-share/result.json` 与 `result.md`。
  - 边界：本次只证明页面和 API wiring，不代表真实 Android 分享面板、DownloadManager、运行时媒体权限、本地附件目录或大文件内存行为已通过。

- **建构 85 · 附件资源保护边界负向回归**（局部验证）
  - 阶段：G1-F07。
  - 明确产品不设置文件大小上限：桌面/移动端可接受安全整数级文件声明和协议最大分块边界；超出单块协议边界的输入会被拒绝。
  - 两端保留仅用于无持久化回退路径的接收内存保护，避免把资源阈值误写成产品文件大小限制；流式落盘、速率压力和大文件性能仍需真实设备验证。
  - 验收：新增 `scripts/test-attachment-resource-guards.mjs`，验证两端校验器和源码保护路径；证据见 `output/verification/G1/20260902-attachment-resource-guards/result.json` 与 `result.md`。
  - 边界：本次只提升 G1-F07 到“局部验证”，不代表双设备、大文件或断点续传通过。

- **建构 84 · “我的共享”本地并发调度 wiring**（局部验证）
  - 阶段：G1-F06。
  - 桌面端与移动端新增全局附件槽位调度器，文件管理页提供本机并发人数选择；任务完成、失败、取消、暂停等待都会释放槽位并继续后续任务。
  - 发送仍遵守上传者在线和本地阻塞队列语义；服务器不保存文件本体，也没有把并发入口解释成服务端吞吐上限。
  - 验收：新增 `scripts/test-share-queue.mjs`，并纳入 `build-all.ps1` / `preflight.ps1`；结果见 `output/verification/G1/20260902-share-queue/result.json` 与 `result.md`。
  - 边界：尚未证明双设备吞吐、远端申请者历史、队列公平性、断点续传或大文件性能，G1 仍保持局部验证。

- **建构 83 · 图片缩略图与原图分离的首版 wiring**（局部验证）
  - 阶段：G1-F05。
  - 桌面/移动端选图后生成最多 256px、180000 字符以内的 JPEG 缩略图；缩略图仅随附件元数据发送，接收端先显示预览，原图完成后继续覆盖为本地缓存内容。
  - 两端网络层新增缩略图 MIME、Data URL、大小和 SHA-256 校验；预览地址统一转义，避免把远端元数据直接拼入 HTML。
  - 验收：`scripts/test-attachment-thumbnail.mjs` 与 `scripts/test-attachment-schema.mjs` 通过，证据见 `output/verification/G1/20260902-attachment-thumbnail/result.json`。
  - 构建复核：`scripts/build-all.ps1` 和 `scripts/preflight.ps1 -OutputRoot output/verification/G5/20260902-g1-thumbnail-final` 通过；最新联调产物清单为 `release/chat-for-world-0.1.0/manifest.json`，单台 ADB 设备安装/启动/前后台恢复/logcat 通过。
  - 边界：仍未证明双设备缩略图到达、原图替换、重启恢复或三页面 `fileId` 索引一致；G1 保持局部验证。

- **建构 82 · Android 系统文件选择器回调收口**（局部验证）
  - 阶段：G3-A07。
  - `MainActivity` 已将 WebView 文件选择请求交给系统 picker，显式追加单次 `FLAG_GRANT_READ_URI_PERMISSION`，允许 WebView 读取 picker 返回的 `content://` URI。
  - 选择器被替换、用户取消、启动失败或 Activity 销毁时都会释放并回调 `ValueCallback`，避免文件输入永久卡在等待状态。
  - 新增 `scripts/test-android-file-chooser.mjs`，并纳入 `build-all.ps1` / `preflight.ps1` 的语法和静态回归；证据见 `output/verification/G3/20260902-android-file-chooser/result.json`。
  - 统一构建与预检：`scripts/build-all.ps1` 和 `scripts/preflight.ps1 -OutputRoot output/verification/G5/20260902-g3-a07-final2` 通过；Android Debug APK 已重新编译并在单台 ADB 设备上安装/启动/前后台恢复通过，最新产物清单为 `release/chat-for-world-0.1.0/manifest.json`。
  - 边界：证据只覆盖原生 wiring、清理路径和构建可检查性，不代表真实设备已完成选择、打开、下载或分享；下载管理、系统分享、运行时媒体权限、本地附件目录以及双设备附件恢复仍未闭合。
  - 下一步：获得第二台独立 Android 后，将 picker 选择、图片/文件打开、重启恢复纳入 G2 真机矩阵；之后单独实现下载/分享能力。

- **建构 81 · 附件本地暂停/继续/取消与失败重试控制**（局部验证）
  - 修补：桌面与移动网络层为活动附件发送任务增加 `paused`、`cancelled` 控制，发送循环在公告和每个分块前检查暂停/取消；取消进入终态并拒绝重复控制，不把取消误报为成功。
  - 修补：桌面/移动 outbox 持久化暂停状态，文件管理页提供暂停、继续、取消按钮，失败任务提供重试；发送分块进度写回统一附件状态并按 250ms 节流刷新聊天/文件页；不改变服务器边界，附件正文仍只从本地缓存读取。
  - 验收：新增 `scripts/test-attachment-controls.mjs`，隔离 VM 分别加载两端 `net.js`，验证 `sending → paused → sending → cancelled` 和终态拒绝；结果见 `output/verification/G1/20260902-attachment-controls/result.json` 与 `result.md`。
  - 构建复核：`scripts/build-all.ps1`、`verify-release.ps1 -AllowDirty` 和 `scripts/preflight.ps1 -OutputRoot output/verification/G5/20260902-g1-controls-final3` 全部通过；15 项自动检查及单台 Android `EVED522831006340` 安装/启动/前后台恢复/logcat 通过，manifest 仍为 `sourceDirty=true`、未签名联调产物。
  - 边界：本次不等于断网/重启断点续传、远端取消协议或双设备附件 ACK 验收，G1-F04 仍为“局部验证”。

- **建构 80 · 附件 envelope/schema 负向回归**（局部验证）
  - 修补：桌面与移动网络层增加一致的附件元数据/分块校验，拒绝非法 `fileId`、类型、名称、MIME、大小、分块数量/大小、SHA-256、时间、序号、总块数、Base64 字符/填充和超出声明块大小的输入；校验失败统一进入附件错误回调，不创建接收任务。
  - 验收：新增 `scripts/test-attachment-schema.mjs`，在隔离 VM 中加载两端 `net.js`，合法元数据/图片通配 MIME/分块通过，15 类非法样例均拒绝，桌面与移动返回结果一致；证据见 `output/verification/G1/20260902-attachment-schema/result.json` 与 `result.md`。
  - 构建复核：`scripts/build-all.ps1`、`verify-release.ps1 -AllowDirty` 和 `scripts/preflight.ps1 -OutputRoot output/verification/G5/20260902-g1-schema-final` 已纳入 schema 脚本；14 项自动检查及单台 Android `EVED522831006340` 安装/启动/前后台恢复/logcat 通过。
  - 边界：这是 schema 层局部证据，不覆盖真实加密 envelope 解密、双设备恶意输入、断线恢复或大文件压力；G1-F08 提升为“局部验证”，G1 仍保持“局部验证”。

- **建构 79 · 移动 IndexedDB 分块刷新恢复回归**（局部验证）
  - 验收：使用 Chromium via Playwright 打开 `mobile/index.html`，清空 `cfw-mobile-attachments-v1` 后建立 3 块脱敏附件任务，按乱序写入 seq=1/0、重复 seq=1，刷新页面后重新开始任务，补写 seq=2 并完成组装；结果见 `output/verification/G1/20260902-mobile-indexeddb/result.json` 与 `result.md`。
  - 结果：乱序块可持久化，重复块幂等，刷新后恢复 seq=0/1，补齐缺块后 `finish` 成功，返回 Data URL（长度 62）。
  - 构建复核：文档更新后重新执行 `scripts/build-all.ps1`、`verify-release.ps1 -AllowDirty` 和 `scripts/preflight.ps1 -OutputRoot output/verification/G5/20260902-g1-indexeddb-final2`，14 项自动检查及单台 Android `EVED522831006340` 安装/启动/前后台恢复/logcat 均通过；当前 manifest 仍为 `sourceDirty=true`、未签名联调产物。
  - 边界：这只证明浏览器 IndexedDB 暂存路径，不等于真实 APK 双设备传输、设备级加密、`attachment-ack`、断线恢复或大文件性能；G1-F02/G1-F03 仍为“已写代码”，G1 仍为“局部验证”。

- **建构 78 · 桌面双主题与运行时颜色 token 复核**（局部验证）
  - 修补：移动端本人头像背景改为 `var(--accent-soft)`，桌面已读回执颜色抽为 `--receipt-read`，避免控件在深色主题下脱离统一语义色。
  - 验收：Playwright 进入当前桌面主界面并打开设置飞页，分别保存纸白与深海主题截图 `output/playwright/g1-desktop-paper-current.png`、`g1-desktop-deep-current.png`、`g1-desktop-settings-paper-current.png`、`g1-desktop-settings-deep-current.png`，并保存开发状态面板 `output/playwright/g1-status-panel-current.png`；截图确认背景、输入控件、主题卡、缩放按钮和附件状态标记随主题/状态切换，`input:disabled`、`.btn-send:disabled` 与 `.btn-primary:disabled` 规则已静态存在。
  - 构建：随后重新执行 `scripts/build-all.ps1`，`verify-release.ps1 -AllowDirty` 与 `scripts/preflight.ps1 -OutputRoot output/verification/G5/20260902-g1-status-final` 全部通过；清单见 `release/chat-for-world-0.1.0/manifest.json`，单台 Android `EVED522831006340` 安装/启动/前后台恢复/logcat 通过。
  - 边界：本次仅是桌面浏览器与源码 token 层证据，未覆盖真实 APK 深色/系统字体、安装后 Logo 或双设备附件；产物 `sourceDirty=true`、未签名，仅供联调，G1 仍为“局部验证”。

- **建构 77 · 图片附件状态修补后的联调产物与移动视觉回归**（局部验证）
  - 构建：重新执行 `scripts/build-all.ps1`，生成更新后的 Windows NSIS/portable/launcher、Android Debug APK 和后台源码包；`verify-release.ps1 -AllowDirty` 回算清单通过，最新清单见 `release/chat-for-world-0.1.0/manifest.json`。
  - 验收：`scripts/preflight.ps1 -OutputRoot output/verification/G5/20260902-g1-image-state` 全部通过，包含 14 项 Node/服务端/附件/品牌/计划检查、单台 Android `EVED522831006340` 安装/启动/前后台恢复/logcat；Playwright 390×844 静态回归见 `output/playwright/g1-image-state-current.png`，确认图片接收中占位、横向中文和底栏布局正常。
  - 边界：本次不等于真实双设备图片预览或重启恢复；产物 `sourceDirty=true`、未签名，仅供联调，G1 仍为“局部验证”。

- **建构 76 · 图片附件接收状态与跨端渲染语义统一**（已写代码）
  - 修补：桌面和移动端收到附件元数据后统一进入 `receiving` 状态；图片正文未完成时显示明确的“图片接收中…”，失败时显示“图片传输失败”，不再出现桌面空气泡或两端含义不同的 `[图片]` 标签。
  - 修补：附件完成后显式写入 `transferState=complete`，并继续从本地缓存设置 `img/fileData`；远端图片消息统一保留 `[图片]` 兼容文本，仅在没有预览时显示占位，避免重复显示标签。
  - 修补：增加桌面 `onAttachmentMeta` 与移动 `onMobileAttachmentMeta` 即时刷新回调，元数据到达、正文完成和失败路径均更新聊天与文件管理页面。
  - 验收：桌面、移动、网络层 `node --check` 通过；该修补尚需真实 Windows↔Android 双设备图片传输、重启恢复和预览截图验收，G1-U05 仍为“已写代码”，G1 仍为“局部验证”。

- **建构 75 · 品牌资源透明度与跨端一致性检查**（已写代码 / 局部验证）
  - 修补：新增 `scripts/check-brand-assets.ps1`，对桌面/移动端 11 个品牌资源执行预期尺寸、角点 Alpha、透明像素和跨端 SHA-256 一致性检查，覆盖启动图标、任务栏/托盘尺寸、泡泡鲸吉祥物和 ICO 资源；用于发现截图中“非透明背景遮挡物”和下底盘 Logo 缺失的资源级问题。
  - 验收：品牌资源检查通过；`scripts/preflight.ps1 -OutputRoot output/verification/G5/20260902-g1-brand-final2` 全部检查通过，报告见该目录 `result.json` 与 `result.md`。该报告同时包含 13 项 Node 语法、服务端清退/schema/恢复/设备槽位、附件缓存回归、计划一致性、产物清单和单台 ADB 安装/启动/前后台恢复/logcat。
  - 边界：资源检查只证明文件层透明度、尺寸和跨端同步，不替代 Windows/Android 安装后的任务栏、托盘、启动器多尺寸截图；G1-U03 仍为“已写代码”，G1 仍为“局部验证”，产物 `sourceDirty=true` 且未签名，仅供联调。

- **建构 74 · 头像源同步后的全量产物复核**（局部验证）
  - 验收：头像 SVG 修补后重新执行 `scripts/build-all.ps1`，再由 `verify-release.ps1 -AllowDirty` 回算 Windows NSIS/portable/launcher、Android Debug APK 和后台源码包；清单见 `release/chat-for-world-0.1.0/manifest.json`。
  - 预检：`scripts/preflight.ps1 -OutputRoot output/verification/G5/20260902-g1-final` 全部通过，含 13 项 Node 语法、服务端清退/schema/恢复/设备槽位、附件缓存回归、计划一致性、SHA-256 清单和设备 `EVED522831006340` 的安装/启动/前后台恢复/logcat。
  - 边界：产物仍记录 `sourceDirty=true`，未签名，仅供联调；Playwright 视觉截图与单台 ADB 不能替代 G2 双设备矩阵，也不能提升 G1 为“双设备通过”。

- **建构 73 · 泡泡鲸头像变体锚点统一**（已写代码 / 局部验证）
  - 修补：同步 `client/renderer/index.html` 与 `demo.html` 的头像变体 SVG；风筝线改从右侧手部起点连接，增加可见手部锚点，避免穿过眼睛；围巾改为颈部窄带并从右侧垂落，耳罩上移到头部两侧，保持所有变体共用同一 `av-base` 坐标系。
  - 验收：静态渲染当前六种变体并截图 `output/playwright/g1-avatar-anchors-current.png`；截图确认风筝、围巾和耳罩不再落在脸部/腹部错误位置。该截图是源文件渲染证据，不代表 Windows/Android 安装器多尺寸资源已验收。
  - 边界：头像透明背景像素、裁切安全区、16/32/128/256/1024 多尺寸和任务栏/托盘/Android 启动器显示仍待 G1-U03 逐项检查；G1 继续保持“局部验证”，未提升为双设备或可发布。

- **建构 72 · G1 附件缓存回归纳入统一预检**（已写代码 / 局部验证）
  - 修补：新增 `scripts/test-attachments.cjs`，使用隔离临时目录和 Electron mock，不触碰真实 userData；覆盖本地缓存读写、接收任务重启恢复、乱序分块、重复分块幂等、SHA-256/大小校验、缺块、取消和非法输入。
  - 验收：`node scripts/test-attachments.cjs` 通过（55 字节、3 块）；`scripts/preflight.ps1 -OutputRoot output/verification/G5/20260902-g1-visual-attachment` 全部检查通过，包含 Node 语法、服务端清退/schema/恢复/设备槽位、计划一致性、发布清单、单台 ADB 安装/启动/前后台恢复/logcat；报告见该目录 `result.json` 与 `result.md`。
  - 边界：该回归证明桌面本地缓存和协议基础行为可重复，不代表移动端数据库级加密、真实双设备附件传输、断点续传、暂停/取消或可发布签名包；G1 仍为“局部验证”，manifest `sourceDirty=true`。

- **建构 71 · G1 视觉 token 与移动中文排版局部收口**（已写代码 / 局部验证）
  - 修补：桌面 `client/renderer/css/app.css` 与移动 `mobile/styles.css` 统一补充主题 token，移除按钮/输入框/弹窗/消息状态的关键硬编码颜色；补充禁用、离线、已读/未读、危险态和深色 scrim 的语义色，避免控件脱离环境背景。
  - 修补：移动消息气泡改为 `width: fit-content`、最小宽度、`white-space: pre-wrap`、`writing-mode: horizontal-tb` 与可控断行，解决中文单字竖排和长文本不可读；页面主体、底部导航和按钮继承主题文字色。
  - 验收：Playwright 本地静态页在 390×844 与 320×720 视口注入隔离测试账本，长中文消息均保持横向排版并正常换行，气泡宽高合理，底部导航贴合视口，颜色读取为主题 token；截图见 `output/playwright/g1-mobile-chat-current.png`、`output/playwright/g1-mobile-chat-narrow-current.png`。JS 语法、`git diff --check`、计划检查、统一构建和 `preflight.ps1 -OutputRoot output/verification/G5/20260902-g1-visual` 均通过。
  - 边界：这是局部浏览器/单台 ADB 证据，不代表桌面双主题与禁用态逐项通过，也不代表头像装饰、Logo 多尺寸、系统字体缩放、真实 APK 图片消息或 G1 附件协议已完成；G1 继续保持“局部验证”，`sourceDirty=true`，当前产物仅供联调。

- **建构 70 · 产品化阶段计划状态再审计（G0–G6）**（已写代码 / 局部验证）
  - 修订：复核 `stage-plan.md` 中 56 个任务的状态和证据，视觉五项（G1-U01–U05）从“局部验证”降回“已写代码”，因为当前没有与最新源码对应的双主题、头像、Logo、窄屏和图片消息逐项验收证据；避免把历史截图或代码存在误当成当前产品成熟度。
  - 修订：Android Keystore bridge（G3-A01）和统一预检入口（G5-R04）提升为“局部验证”，但把验证范围限定为 Debug WebView/单台 ADB/自动脚本；真实账号迁移、双设备和发布壳仍未通过。
  - 验收：`node scripts/check-plan.mjs` 通过，阶段状态仍为 G0/G1/G2/G4/G5“局部验证”、G3“已写代码”、G6“暂缓”；任务数 56，`history.md` 日期保持倒序。
  - 边界：本次只修正文档状态与证据口径，不宣称任何双设备通过或可发布；G2 真机矩阵仍是当前唯一主门槛。

- **建构 69 · Windows/Android 设备管理入口与全量产物回归（G3-A02/A03）**（已写代码 / 局部验证）
  - 修补：Windows 设置 → 身份增加设备列表、当前设备标识、重命名和撤销入口；Android 账号抽屉增加设备管理飞页，当前设备不可误撤销，其他设备支持重命名/撤销。
  - 修补：设备管理操作只改服务器登记和自有设备会话状态，不删除本地聊天、空间或附件账本；撤销后自有设备会话保留为离线，重新登记可复用槽位。
  - 验收：`node --check`（桌面/移动/服务端）、`npm --prefix server run test:devices`、统一 `build-all.ps1`、`preflight.ps1 -OutputRoot output/verification/G5/20260902-device-management` 均通过；单台 ADB `EVED522831006340` 安装、启动、前后台恢复和 logcat 通过。最新产物清单见 `release/chat-for-world-0.1.0/manifest.json`。
  - 边界：`sourceDirty=true`，Windows 未签名、Android 仍为 Debug；设备管理尚无双真机操作证据，G3-A02/A03 不能提升为“双设备通过”，G2 仍是当前主门槛。

- **建构 68 · 自有设备会话与设备级中继路由代码接通（G3-A03 开始）**（已写代码 / 局部验证）
  - 修补：Windows 与 Android 网络层在信令/中继请求中携带 `fromDeviceId`、`toDeviceId`；服务端 `RouterDO` 按 `code|deviceId` 管理 WebSocket，支持定向投递和排除发送源的同账号设备广播，避免“我的电脑/我的手机”误投到错误设备。
  - 修补：移动端补齐 `MobileNet.init` 的设备参数，并根据 `/registry/devices` 自动创建“我的电脑/我的手机”自有设备会话；会话使用 `self:<deviceId>` 稳定键、复用本地账本，撤销或超时设备只标记离线，不删除本地记录。
  - 验收：`scripts/test-devices.mjs` 增加 RelayDO 定向路由、同账号广播排除发送源的内存测试；服务端槽位、路由、旧客户端兼容测试通过。该证据不等于真实双设备 P2P 或附件/消息双向验收。
  - 边界：G3-A03 仍为“已写代码”；需要真实 Windows↔Android、Android↔Android 设备连接日志和消息回执后，才可提升为“局部验证”。

- **建构 67 · 账号设备槽位与管理接口局部验收（G3-A02 开始）**（已写代码 / 局部验证）
  - 修补：RegistryDO 现在按 `deviceId/platform/deviceLabel` 登记设备；每个账号最多 2 台 Windows 和 2 台 Android，注册/登录/心跳重复登记会更新在线时间，超限返回 409；旧客户端不携带设备字段仍兼容。
  - 修补：增加 `GET /registry/devices`、`POST /registry/devices/rename`、`POST /registry/devices/revoke`，撤销后槽位可重新登记；接口只返回设备元数据，不暴露私钥、恢复包或消息正文。
  - 修补：Windows 身份和 Android WebView 身份生成稳定的安装级 `deviceId`，注册与心跳携带平台/默认“我的电脑”“我的手机”标签；移动端密码登录恢复身份后会重新登记当前设备槽位。
  - 验收：`npm run test:devices` 通过，覆盖四槽位上限、第三台拒绝、列表、重命名、撤销、槽位复用、登录登记和旧客户端兼容；报告见 `output/verification/G3/20260902/devices-result.json`。
  - 边界：这只是服务端槽位与客户端登记的局部验证；设备级 WebSocket 路由、“我的电脑/我的手机”自聊天、三台真实设备限制和 Android 设备管理页面仍未完成，G3 整体仍为“已写代码”。

- **建构 66 · Android 前后台恢复自动验收（G3-A05 局部收口）**（已写代码 / 局部验证）
  - 修补：`scripts/preflight.ps1` 在 ADB 安装/启动后增加 `HOME → 重新拉起 → dumpsys activity` 检查，确认 WebView 壳回到前台仍由 `MainActivity` 承载，并继续筛查 logcat。
  - 验收：预检报告中的 `ADB background/foreground resume`、安装、启动、语法、服务端清退/schema/恢复测试和 manifest 校验均通过；证据见 `output/verification/G5/20260902-plan-check/result.json`。
  - 边界：这只是单台 Android 的前后台局部证据，不代表锁屏、进程回收、换网、前台服务或双设备连接恢复通过；G3 整体仍为“已写代码”。

- **建构 65 · 账号恢复往返与密码轮换局部验收（G3-A04 开始）**（已写代码 / 局部验证）
  - 修补：新增 `scripts/test-recovery.mjs`，以 Node WebCrypto 复现移动端 PBKDF2 + AES-GCM 恢复包；覆盖身份创建、自举、正确登录、恢复解密、错误密码、未知账号、未设置恢复密码和密码轮换。
  - 验收：`npm run test:recovery` 通过，服务器只比较恢复密码哈希并返回密文恢复资料，测试报告不写入私钥或真实身份指纹；预检会自动更新 `output/verification/G3/20260902/recovery-result.json`。
  - 边界：原生多账号隔离、账号切换、真实设备迁移和设备丢失清除仍未完成，G3 继续保持“已写代码”，G2 双设备矩阵不受此测试替代。

- **建构 64 · 阶段计划规范化与自动一致性检查（G0 文档基线补强）**（已写代码 / 局部验证）
  - 修补：在 `stage-plan.md` 增加开发原则、证据先于勾选、失败路径、服务器边界和发布链隔离规则；明确 G0–G6 的阶段出口、依赖、回退条件和交付模板。
  - 修补：新增 `scripts/check-plan.mjs`，自动检查 G0–G6 阶段总表、56 个任务 ID、状态值、证据列、本地文档链接，以及 `history.md` 日期倒序；`scripts/build-all.ps1` 和 `scripts/preflight.ps1` 已接入该检查。
  - 验收：`node scripts/check-plan.mjs` 与 `scripts/preflight.ps1 -OutputRoot output/verification/G5/20260902-plan-check` 通过；证据见 `output/verification/G5/20260902-plan-check/result.json`。当前阶段状态仍以 `stage-plan.md` 为准，未提升任何产品出口。
  - 边界：本次只强化计划与检查基础设施，没有把单台 ADB 启动或文档检查误记为双设备通过；当前联调产物仍 `sourceDirty=true`，不可发布。

- **建构 63 · 统一发布前自动预检入口（G5-R04 开始）**（已写代码 / 局部验证）
  - 修补：新增 `scripts/preflight.ps1`，统一执行桌面/移动/服务端 JS 语法检查、G4 清退与 schema 负向测试、当前产物清单校验，并在发现 ADB 设备时自动覆盖安装、启动 Android Debug APK、确认 `MainActivity` 前台状态和筛查最近 logcat。
  - 验收：在设备 `EVED522831006340` 上完成 ADB 安装/启动/logcat，全部自动检查通过；报告见 `output/verification/G5/20260902-082724/result.json` 与 `result.md`。
  - 边界：脚本明确记录单台设备不等于双设备通过，Playwright 页面回归和 `client/joint-test.mjs` 双实例联测仍需独立运行；当前产物 `sourceDirty=true`，不可发布。
  - 当前联调产物沿用 `release/chat-for-world-0.1.0/manifest.json`：Windows NSIS `75FF607E22BD6206612A70040D3F7218F11938EF73BB93C37889D125532C42B5`，portable `EF1F289DEFE5548E59D73C87801E95A14EC1946F21899F2AED9D41A57B885C78`，启动器 `F038426E1718719EA735C3D0A9EF5C8B70D49DE319855725E5228D8026DD2AA1`，Android Debug APK `579290AC6E04EDB5723D5C0467808D54CAD4A9AB131182F3E0EA5BCC1C1151F4`，后台源码包 `223130429F31F77B2B9E6F05994F906E93FEFF7AC0345C67F68F507A9A78F6B4`。

- **建构 62 · 服务端入口负向 schema 验收（G4-C06 局部收口）**（已写代码 / 局部验证）
  - 修补：新增 `scripts/test-schema.mjs` 与 `server` 的 `test:schema` 入口；把构建前语法检查扩展到清退和 schema 验收脚本，防止只验证业务源码而漏掉运维测试。
  - 验收：Registry 缺少指纹、非法昵称、缺少搜索参数；Signal/Relay 缺少 `to/from/data`、超大信封；非法 JSON 等负向请求均得到预期 400/413；证据见 `output/verification/G4/20260902/schema-result.json`。
  - 边界：这是内存 DO 的入口校验局部证据，不等于线上 WAF、附件恶意输入、跨实例压测或 schema 版本迁移完成。
  - 最新联调产物（`release/chat-for-world-0.1.0/manifest.json`）：Windows 安装包 `75FF607E22BD6206612A70040D3F7218F11938EF73BB93C37889D125532C42B5`，portable `EF1F289DEFE5548E59D73C87801E95A14EC1946F21899F2AED9D41A57B885C78`，启动器 `F038426E1718719EA735C3D0A9EF5C8B70D49DE319855725E5228D8026DD2AA1`，Android Debug APK `579290AC6E04EDB5723D5C0467808D54CAD4A9AB131182F3E0EA5BCC1C1151F4`，后台源码包 `223130429F31F77B2B9E6F05994F906E93FEFF7AC0345C67F68F507A9A78F6B4`；`sourceDirty=true`，仅供联调。

- **建构 61 · 半年未上线清退边界与可重复验收（G4-C08 局部收口）**（已写代码 / 局部验证）
  - 修补：新增 `scripts/test-prune.mjs` 内存验收脚本，并加入 `server` 的 `test:prune` 入口；脚本覆盖 Registry 清退的 dry-run/apply、用户/指纹/昵称索引一致性、清退后同一指纹重新登记，以及 Signal/Relay 过期临时元数据清理。
  - 边界：验证明确不接触客户端本地账本；服务端 `/admin/prune` 仍保留至少 180 天门槛、非生产命名空间保护和生产二次确认，真实 Cloudflare 环境演练尚未进行。
  - 验收：`npm run test:prune`、Node 语法检查、`git diff --check`、Android Gradle Debug 构建、统一构建和 `verify-release.ps1 -AllowDirty` 通过；证据见 `output/verification/G4/20260902/prune-result.json`。
  - 最新联调产物（`release/chat-for-world-0.1.0/manifest.json`）：Windows 安装包 `DEBE2E1F2C8F8006AF94FC46E99A417B38520FE8649EED92FDF72111CE7EA27D`，portable `0C3632539FC36A242700B5454A8ACE0319797591E6DC24A1EDF62C0F90DE4174`，启动器 `43B4432883B1F434514A87D368D0BF07B264A5A794F145F1240DBBF53947B47E`，Android Debug APK `579290AC6E04EDB5723D5C0467808D54CAD4A9AB131182F3E0EA5BCC1C1151F4`，后台源码包 `011A21462E1265901A118401C44F8C26ED03A676966FAE68AA92B3541C9647BC`；`sourceDirty=true`，仅供联调。

- **建构 60 · Android 系统网络变化监听与 WebView 恢复通知（G3-A05 局部收口）**（已写代码 / 局部验证）
  - 修补：Android 壳申请 `ACCESS_NETWORK_STATE`，注册系统 `ConnectivityManager.NetworkCallback`，把当前在线状态和 Wi-Fi/蜂窝/以太网/VPN 传给 WebView；页面收到网络恢复后主动恢复信令 WebSocket 与联系人连接。
  - 验收：Java/Gradle Debug 构建、统一构建、`verify-release.ps1 -AllowDirty`、ADB 覆盖安装和 `MainActivity` 前台启动通过；Debug WebView DevTools 验证 `MobileNet.onNativeNetworkChanged` 能更新 transport 并保留 `resume` 入口，最近 logcat 未发现应用级脚本异常。
  - 最新联调产物（`release/chat-for-world-0.1.0/manifest.json`）：Windows 安装包 `8E980F32EE1D4AEB1C09FE9C69F77EDF97D3E35E61B7940EF988C63A6E363553`，portable `DCE0C1C516226A1184854C0A0D8EA18C7706CED9E34C055D569C2AC98D207D9A`，启动器 `6EFF2C8BE410D965B1143B68BE7BC290D4810FEF5F506EDF242B7C28003FAF65`，Android Debug APK `579290AC6E04EDB5723D5C0467808D54CAD4A9AB131182F3E0EA5BCC1C1151F4`，后台源码包 `6F1CC9E010696EF81D8292B00534E9B50BC070FA295B6C2D9CB32FE9CD8C68AF`；`sourceDirty=true`，仅供联调。
  - 未闭合：后台/锁屏/进程回收/断网换网真机矩阵、前台服务、FCM、多设备槽位和 G3 出口仍未完成。

- **建构 59 · 移动 WebView 分块 IndexedDB 暂存（G1-F03 边界补齐）**（已写代码 / 局部验证）
  - 修补：移动接收端新增 `receiving` 与 `chunks` 两类 IndexedDB 对象，按 `fileId`/`seq` 暂存接收分块、记录进度并支持任务超时/取消清理；网络层优先走该存储，只有 IndexedDB 不可用时才使用既有内存保护回退。
  - 修补：完成阶段从持久化分块按序组装 Data URL，再沿用大小、SHA-256、附件落盘和 `attachment-ack` 流程；保存成功后清理接收临时任务，保存失败时保留任务供后续处理。
  - 修补：元数据到达后会等待接收存储初始化再尝试完成，避免应用重启后“所有分块已在本地但没有新的分块”时停在接收状态；桌面原生缓存路径同步补上同一触发。
  - 验收：`node --check mobile/net.js mobile/app.js`、统一构建和 `verify-release.ps1 -AllowDirty` 通过；新 APK 安装到 `EVED522831006340` 后，经 Debug WebView DevTools 对 `MobileAttachmentStore` 进行两块乱序写入、完成组装和清理回归，并在重启 APK 后确认已收分块可恢复。尚未注入真实加密 envelope 或进行大文件曲线，IndexedDB 尚未接入 Android Keystore 加密。
  - 最新联调产物（`release/chat-for-world-0.1.0/manifest.json`）：Windows 安装包 `17CAAE0248E978E75E614D841771F058E2C5438292996B934525A03A3C0A27AD`，portable `0CEC0DDC9828D6DA1739556E14A32C4D4FBC048398348FA279291571875CBAB4`，启动器 `D2DFE61BE3F17D13F594B49CA2E5573FC2BF045B3B40282EA1ACAC7568257BB8`，Android Debug APK `3DB2CAC2D47AFFC2C9D0AA49AF8937416658F7FC210BED9DAB6A8F4FD3252CB1`，后台源码包 `6F1CC9E010696EF81D8292B00534E9B50BC070FA295B6C2D9CB32FE9CD8C68AF`；`sourceDirty=true`，仅供联调。
  - 边界：这不是移动附件成品化完成；完成阶段仍会生成完整 Data URL，跨重启续传、断点/缺块协议、数据库级加密和双设备附件证据继续未闭合。

- **建构 58 · 当前联调 APK 单设备启动基线（G2-B01 局部验证）**（局部验证）
  - 验收：使用附件接收改动后的统一 APK 覆盖安装到 TDTech TDT-MA01（Android 10 / API 29，`EVED522831006340`），强制停止后重新启动 `com.chatforworld.mobile.debug`；`MainActivity` 保持前台，最近 logcat 未发现应用崩溃、脚本异常或原生桥异常。
  - 产物：APK SHA-256 `0BB8605F0619FC4A282EA153B05201CF48E8760D6DF942EC547ECDBBFD26900C`；证据在 `output/verification/G2/20260902/`。
  - 边界：仅证明单设备安装/启动基线；双设备注册、P2P/Relay、阻塞消息、附件和网络矩阵仍未开始，不能替代 G2 真机联机出口。

- **建构 57 · Windows 附件分块加密落盘与缓存读取修复（G1-F03 局部收口）**（已写代码 / 局部验证）
  - 修补：桌面接收端不再把所有分块正文保存在 `parts[]`；每个分块使用独立 AES-GCM 密钥派生上下文加密写入 `attachments/incoming`，进度索引记录已收序号，完成后按序解密、计算文件级 SHA-256、写入正式本地加密缓存并清理临时块。支持乱序块、重复块和进程中断后的已写块恢复。
  - 修补：修复 `client/attachments.js` 读取缓存时将整个索引项传给 `unwrapKey` 的错误，改为读取索引项的 `key` 字段；已落盘图片/文件现在可被重新读回。
  - 修补：新增 preload/主进程接收 API（begin/chunk/progress/finish/abort），渲染网络层优先使用 Windows 原生分块缓存；没有该桥时保留移动/浏览器内存回退，并在元数据晚到时迁移已收内存块。
  - 验收：Node 模拟 Electron 的乱序两块、SHA-256 读回、取消清理通过；Electron Debug 实例经 CDP 调用 preload API，`encrypted:true` 且读回内容一致；相关 JS 语法检查和 `git diff --check` 通过。证据在 `output/verification/G1/20260902/`。
  - 未闭合：移动端流式持久化、跨设备传输、缺块清单/断点续传、暂停/取消 UI 和 G2 真机附件矩阵仍未完成，G1 继续保持局部验证。

- **建构 56 · 云端入口限流第一版（G4-C02 局部收口）**（已写代码 / 局部验证）
  - 修补：RegistryDO 按 IP、身份指纹和昵称对身份领取、登录、自举、取消自举、心跳、精确搜索和验证码校验建立一分钟窗口；SignalDO/RelayDO 对 WebSocket Upgrade、加密信令发送建立 IP、身份码、from/to 组合桶；Worker 编排层在好友通知进入内部 DO 前再做边缘限流。
  - 修补：超限统一返回 HTTP 429、`Retry-After` 和 `retryAfter`，并通过 CORS 暴露 `retry-after` 供客户端退避；桶数量有 2048 上限并清理过期/最早项，避免异常请求把内存键无限放大；管理员重置/清退仍使用独立强认证入口。
  - 验收：本地 Wrangler dev 启动成功；`/registry/identity` 正常请求返回 200；同一来源连续登录触发第 13 次请求返回 429，响应包含 `Retry-After`；`node --check server/src/dos.js server/src/worker.js` 与 `git diff --check` 通过。
  - 证据：`docs/rate-limits.md` 记录入口、阈值、组合维度、客户端退避和生产复核要求；当前只能标记 G4-C02 为局部验证，尚无跨实例全局限流、Analytics 配额指标、告警和异常封禁证据。
  - 统一构建：`build-all.ps1` 与 `verify-release.ps1 -AllowDirty` 通过；本次附件改动后的最新联调产物 SHA-256 为 Windows NSIS `8D705DFFD0BC6DBB76D7119BDCC3DB4B89CAB495FA96ED0F8FF0AD94CD2840C8`、portable `CC97BBD264C6933D802099563283B759026A34F7044F3A9D352484D7F43AFD6B`、启动器 `282D483D3DF3C625767653277EB9FB6298AEE8D39EA0B72D745543703C9AD811`、Android Debug APK `0BB8605F0619FC4A282EA153B05201CF48E8760D6DF942EC547ECDBBFD26900C`、后台包 `6F1CC9E010696EF81D8292B00534E9B50BC070FA295B6C2D9CB32FE9CD8C68AF`；`manifest.json` 标记 `sourceDirty=true`，仍不可作为发布包。

- **建构 55 · Android Keystore 身份存储 bridge（G3-A01 开始）**（已写代码 / 局部验证）
  - 修补：Android WebView 壳新增 `CfwNative` 同步桥，使用 Android Keystore AES-GCM 加密保存移动端身份 JSON；移动网络层启动时优先读取原生存储，首次发现旧 `localStorage` 身份会尝试迁移并清理旧副本，桥不可用时保留兼容回退。
  - 修补：移动端“清除本机数据”现在同时删除 Keystore bridge 中的身份密文和旧 WebView 存储，避免测试重置后残留身份；桥接层不记录私钥、密码或消息明文。
  - 验收：`node --check`（移动端与 Worker/DO）、`git diff --check`、Android Gradle Debug 构建、统一全平台构建、`verify-release.ps1 -AllowDirty` 均通过；测试机 `EVED522831006340` 安装并启动新 APK，启动后 `logcat` 未发现崩溃、脚本异常、网络错误或原生桥异常。
  - 证据：`output/verification/G3/20260902/result.md`、`devices.json` 与对应 `manifest.json` 已归档；记录了 bridge 保存/读取/删除/删后重建 key 的直接回归，并明确区分“原生桥可用”和“应用身份迁移流程尚待验收”。
  - 最新联调产物（`release/chat-for-world-0.1.0/manifest.json`）：Windows 安装包 `E3FE94C37738592ACB3114DAD2F2278B60D1566A59EEFC38A8A5701D158C34C2`，portable `3F25D4380D9DECFEF56B7292F6DC21E259ED557EDDE84E9A4168F77CCA2FC121`，启动器 `D4FA92F5566BA282A71F43F074EFF57B816BA889C4979FD44D55A1B073AFD39C`，Android Debug APK `9A8CA9C6DFFD6099D501C708746A729E62A3CE70F20B8A06718EDB7CB9E89AA6`，后台源码包 `47638620CF36A1257942DA8BE9B13B88BABBAA70F8FB3235A0D08E45574F1922`。manifest 标记 `sourceDirty=true`，均为未签名联调产物。
  - 未闭合：Keystore bridge 的原生保存/读取/删除、删后 key 重建及旧身份迁移已在 Debug WebView 直接验证，但真实账号首次注册、密码恢复、清理后重新登录及双设备设备槽位尚未通过；原生 X25519、Android 多账号隔离、FCM、前台服务、附件数据库加密和 G3 出口仍未完成。

- **建构 54 · 附件完成确认与测试机启动回归**（已写代码 / 局部验证）
  - 修补：桌面与移动网络层新增 `attachment-ack`。接收端完成本地缓存写入、大小和 SHA-256 校验后回 ACK；发送端在 ACK 到达前保持 `sending`，确认超时或失败回到本地任务重试。
  - 修补：补齐 ACK 等待被提前中断时的 rejection 清理，避免元数据发送失败造成未处理 Promise；协议文档、阶段计划和 README 同步改为“协议已写代码、双设备证据待补”。
  - 验收：两端 JS 语法检查、`git diff --check`、统一构建和产物清单校验通过；ADB 识别测试设备 `EVED522831006340`，新 APK 安装成功并启动 `com.chatforworld.mobile.debug/com.chatforworld.mobile.MainActivity`，启动后 `logcat` 未发现崩溃、脚本异常或网络错误。
  - 最新联调产物（`release/chat-for-world-0.1.0/manifest.json`）：Windows 安装包 `12851EA0AD01DC193559BF20C83D9C6484D657EB337B07BA09D00DB2D426657D`，portable `F21FCF979148E772CE2E18488930DC4AE985A989A9E02FF4BEA0435E9DE205B7`，启动器 `D61200825231893883ABFFB37E1C4232034BB828ED04777E2658F8063A276DF1`，Android Debug APK `8504A5752124ABCF34F1A73E6D7FAB96D22DF40129293F09C02304ECB2CF3E6C`，后台源码包 `47638620CF36A1257942DA8BE9B13B88BABBAA70F8FB3235A0D08E45574F1922`。manifest 标记 `sourceDirty=true`，均为未签名联调产物。
  - 未闭合：附件接收仍是内存分块数组（已有资源保护阈值），暂停/取消/断点续传、真实双设备 ACK/恢复和 G2 矩阵尚未完成。

- **建构 53 · 文字与附件本地传输队列（G1-F04 局部收口）**（已写代码 / 局部验证）
  - 修补：桌面与移动端的文字消息继续使用本地 outbox，新增附件元数据任务；队列只保存 `fileId`、目标指纹、会话/消息 ID、元数据和重试时间，附件正文仍从本地加密缓存读取，不进入消息 JSON。
  - 修补：按目标串行发送附件，沿用 DataChannel 背压、Relay 超时和退避重试；任务在进程重启后可恢复，成功后更新附件状态并移出队列，避免离线时直接丢失上传任务。
  - 修补：桌面与移动端读取旧存档时兼容文字任务和附件任务，未知任务类型会过滤；接收端消息 ID 去重保持不变。
  - 验收：桌面/移动/服务端 JS 语法检查、`git diff --check`、全量统一构建、`verify-release.ps1 -AllowDirty`、根网关及服务端 dev/staging/production Wrangler dry-run 通过；Playwright 窄屏运行时无页面错误，并验证移动文字任务离线时持久化为 `✓×`、设置重试时间，恢复连接后移出队列并变为 `✓`；另验证附件任务读取本地缓存后完成 `queued → sending → complete` 并移出队列。尚未完成真实双设备附件队列、暂停/取消/断点和接收端确认验收。
  - 最新联调产物（`release/chat-for-world-0.1.0/manifest.json`）：Windows 安装包 `E8024FE132FECA043F979188E3EB5E190E7EB09A63D79F7EE194288D9393EBA0`，portable `01D812E4457D5136FAF10A25AFE7F640FF1D48AFDB83B812CF1A12CAC4A88291`，启动器 `DA44BC737E80C50B1789BA3A61B8AF2D23BA5EB8A18FE9A761C2278DCA3910E5`，Android Debug APK `21EFDC6E89D61EB9505FBD27C48AD2770851BB1C5CA59FB1DE08CA9498EB172F`，后台源码包 `47638620CF36A1257942DA8BE9B13B88BABBAA70F8FB3235A0D08E45574F1922`。manifest 标记 `sourceDirty=true`，均为未签名联调产物。
  - 文档同步：`plan.md`、`stage-plan.md`、`readme.md` 与 `docs/protocol-schema.md` 已将“本地队列已写入代码”和“附件断点/接收确认未验收”分开记录。

- **建构 52 · Alpha 基线快照与回滚证据**（已写代码 / 局部验证）
  - 修补：新增 `scripts/create-baseline.ps1`，从当前工作区封存源码、协议、计划、历史和构建脚本，排除依赖、缓存、构建产物及本机 SDK 路径，并生成同版本 JSON 清单。
  - 验收：快照内容检查通过，确认保留 `client/build` 品牌资源且不包含 `node_modules`、Android 构建目录、`.wrangler` 或 `local.properties`；快照 SHA-256 为 `C473A8E3726E1AED65BD50FFC17297061BE1809B06BDF35B848A8A53CFF50454`，文件数 85。
  - 边界：快照记录 `sourceCommit=6c62a501c595ebc3ba5f8b40d405a14406c24a65` 与 `sourceDirty=true`，因此 G0-E01 只能提升为“局部验证”，仍需用户确认后在干净工作区建立正式 Alpha 标签。

- **建构 51 · 移动网关 Wrangler 项目名规范化**（已写代码 / 局部验证）
  - 定位：根目录网关配置的项目名为 `chat for world`，不符合 Wrangler 仅允许小写字母、数字和短横线的约束；直接运行 Wrangler 会在配置解析阶段失败。
  - 修补：将根配置项目名改为合法且与已部署 Pages 项目一致的 `cfw-mobile-gateway`；服务端仍强制使用 `server/wrangler.toml`，不与网关配置混用。
  - 验收：根配置 `wrangler deploy --dry-run` 成功读取移动静态资源；三套服务端环境显式配置 dry-run 仍通过。该修补不改变账号、消息或附件协议。

- **建构 50 · 统一产物来源标记补强**（已写代码 / 局部验证）
  - 修补：统一构建 manifest 现在除 `sourceCommit` 外，记录工作区是否存在未提交改动、状态摘要 SHA-256 和 Node/npm/PowerShell/声明中的 Wrangler/Gradle 工具链版本；当源码来自脏工作区时，产物不再伪装成干净提交构建。
  - 修补：新增 `scripts/verify-release.ps1`，逐项回算 manifest 中的路径、字节数和 SHA-256；默认拒绝脏工作区，只有显式 `-AllowDirty` 才允许验证联调包。
  - 验收：PowerShell 脚本解析、桌面/移动/服务端 JS 语法检查、`git diff --check`、三环境 Wrangler dry-run 和全量统一构建通过。当前 manifest 明确标记 `sourceDirty=true`，因此本轮产物只作为联调包，不构成 Alpha 基线或可发布版本。
  - 最新联调产物（`release/chat-for-world-0.1.0/manifest.json`）：Windows 安装包 `1440712B00E37561C18C5BD9FB721FBABE2D4FA52733E4D5D1FC40C0A4DEFA38`，portable `D692115791DC30C5F1CDEC2E0AF84C247C995A92C0247C148AF90E70C8AB0E4F`，启动器 `B5F27A9711FDAB1090844514C51C636DE44DC71C2F407FA37E467095EC8975F0`，Android Debug APK `210F825914D866475BBAD6BCA97CFB881D6AB6B0DB01F29A7A7D4649821D0F05`，后台源码包 `47638620CF36A1257942DA8BE9B13B88BABBAA70F8FB3235A0D08E45574F1922`。
  - 未闭合：G0-E01 基线标签、环境线上负向测试、双设备矩阵、Android Keystore 和正式签名仍未完成；工作区清理必须由用户确认后再做，不能用删除方式伪造基线。

- **建构 49 · Wrangler 配置选择固定与三环境复核**（已写代码 / 局部验证）
  - 定位：仓库根目录的移动网关 `wrangler.jsonc` 会被 Wrangler 向上搜索误选，服务端从 `server/` 部署时可能读取到错误项目并报环境不存在。
  - 修补：服务端 `dev`、`deploy:dev`、`deploy:staging`、`deploy:production` 和 `deploy.ps1` 均显式指定 `server/wrangler.toml`；三环境 dry-run 均确认 `REGISTRY/SIGNAL/RELAY` 绑定和 `CFW_ENV` 正确。
  - 验收：语法检查、差异检查、三环境配置 dry-run、后台压缩包内容检查和全量统一构建通过；仍未进行真实线上权限负向测试和双设备联机验收。
  - 最新联调产物（`release/chat-for-world-0.1.0/manifest.json`）：Windows 安装包 `5BCC81DE9499C8ADF747F4066C630A63377BC4B45EF232F680A083ECF0EC50E3`，portable `97217BC870F64DFC54D7B4C0B1FC5860CDB69F9CC8C5A164EC52A830F60D6B85`，启动器 `AE84C90CA48CBF7A7986EDF346AF1F07F5CD84C74A36047B83C40EE70EDA538E`，Android Debug APK `210F825914D866475BBAD6BCA97CFB881D6AB6B0DB01F29A7A7D4649821D0F05`，后台源码包 `47638620CF36A1257942DA8BE9B13B88BABBAA70F8FB3235A0D08E45574F1922`。均为未签名联调产物。

- **建构 48 · 入站边界与发布包一致性**（已写代码 / 局部验证）
  - 安全边界：服务端 `/signal/send` 与 `/relay/send` 现在校验 `to/from/data` 类型和 128 KB 信令包上限；桌面/移动端拒绝超长或形状错误的加密 envelope，继续由附件分块校验限制资源。
  - 运维边界：生产环境全量 `/admin/reset` 必须携带 `x-admin-confirm: reset-production`；后台压缩包按 `server/package.json` 动态取版本，并包含 `ENVIRONMENTS.md`，构建脚本不再依赖固定后台版本号。
  - 验收：三套 Wrangler dry-run、服务端内存清退测试、桌面/移动/服务端 JS 语法检查、`git diff --check`、Playwright 移动状态符号冒烟（本地阻塞消息显示 `✓×`）和全量统一构建通过；仍未替代线上权限负向测试或双设备矩阵。
  - 最新联调产物（`release/chat-for-world-0.1.0/manifest.json`）：Windows 安装包 `FF3CAF6BE38B0F951685538A62460E111D852930D8C8231797C17D48C22EF91A`，portable `13298B822C6BFCC45F6D3ABE88DCC24BF7FCDBE1F1DF2D60CD441BBF0D6C8A01`，启动器 `EF9238BCCF53B03E244B0235EFDDE4B6B179BEF23A76DC843C5987B5E812BD31`，Android Debug APK `210F825914D866475BBAD6BCA97CFB881D6AB6B0DB01F29A7A7D4649821D0F05`，后台源码包 `9E19ACE718AE03535A88999FC148ADF034EFB8BBCE7A2FD18E94BF033B73A908`。均为未签名联调产物。

- **建构 47 · 附件发送背压与在线语义收口**（已写代码 / 局部验证）
  - 修补：桌面与移动端的直连 DataChannel 在缓冲量超过阈值时等待 drain；Relay 请求增加 10 秒超时，针对可重试错误最多重试 3 次，明确收到 `delivered:false` 时报告“对方未在线，消息已保持本地阻塞”，避免把未接收误记成发送成功。
  - 修补：附件发送任务记录 `fileId`、总块数、已发送块数和状态，向 UI 提供可选进度钩子；接收端按 `fileId` 设置 5 分钟超时、校验总块数一致性和文件字节数，超时/大小错误进入失败回调。
  - 边界：当前仍是内存分块数组和 Data URL 读入，未实现流式磁盘写入、对端接收确认、跨进程/跨重启断点续传、暂停/取消和“我的共享”队列；这些继续留在 G1，不把本轮代码写成附件成品。
  - 验收：桌面/移动/服务端 JS 语法检查与 `git diff --check` 通过；Playwright 移动欢迎页冒烟通过；统一构建入口重新生成带 SHA-256 的版本目录。此前联调产物为 Windows 安装包 `27CFDA4DF3AD7F5D866484273B7B3D8B2ABDEDC39064706EA85FA48A3816B386`、portable `8E958A6FEFA5775DAA375498AF9C94BFC4EF7385485CC01293ECC190807D80D9`、启动器 `0AE317E1ADBE1BA99C00FE55DC7C1BFE39DDCA611155AAFA2D46D7A83724E3AA`、Android Debug APK `C04D47457D71F0C041557D979168BDD36013AC9D7C858D4B0F0093C9DDA170F8`、后台源码包 `7C33CF3DED967ADD2A8DD2317A78D9B7871155AFDBC8B3682E54D12A54370351`；尚未进行 Windows↔Android 双设备附件失败注入，G1 仍为“局部验证”。

- **建构 46 · 环境隔离、统一构建与测试数据清退边界**（已写代码 / 局部验证）
  - 工程：新增 `scripts/build-all.ps1` 作为 Windows、Android、后台源码包的统一构建入口，按版本目录输出并生成 `manifest.json`（提交号、UTC 时间、平台、类型、字节数和 SHA-256）；本轮构建源提交号为 `6c62a501c595ebc3ba5f8b40d405a14406c24a65`。
  - 工程：后台压缩包改为从 `server/package.json` 读取版本号，并随包携带 `ENVIRONMENTS.md`，避免客户端版本升级后仍输出固定的 `0.1.0` 后台文件名。
  - 环境：`server/wrangler.toml`、`server/deploy.ps1` 和 `server/ENVIRONMENTS.md` 固化 dev/staging/production 三套 Worker 名称与 Durable Object 命名空间；三套环境显式声明 DO 绑定并通过 Wrangler dry-run 验证；移动网关通过 `CFW_ORIGIN` 指向对应环境，默认部署不再误写生产客户端地址。
  - 运维：新增受保护的 `/admin/prune`。默认 dry-run，只接受至少 180 天以前的截止时间；注册表按 `lastSeen` 清理服务端身份/昵称索引，信令/路由仅清理带排队时间的临时元数据；dev/staging 实际执行要求 `e2e-` 等命名空间或显式管理确认。生产全量 `/admin/reset` 另需 `reset-production` 明确确认。`scripts/prune-test-data.ps1` 提供预览与执行入口，不触碰客户端本地账本。
  - 验收：`node --check`（Worker/DO）、注册表与信令清退逻辑的内存存储测试、三套环境 Wrangler dry-run、`git diff --check`、Android Debug 构建、Windows NSIS/portable/启动器构建和后台压缩包构建通过；页面 Playwright 冒烟保持通过。该结果仍是“局部验证”，未替代真实 Cloudflare 三环境和双设备证据。
  - 统一产物（环境隔离复核构建，`release/chat-for-world-0.1.0/manifest.json`）：Windows 安装包 `4960A2A4FACE6F8E643163B6840067510609E3532D9F20A4E1A3994404A6C4FB`，portable `C3FF1C191BB844B3BFD34A325B21919BCC30DC9A90534254C9A69A0B473F2F4B`，启动器 `F9F7AAEA71AE3ACDE775953A2AF1E837943D7670ED700E56C5A90D29B25713FF`，Android Debug APK `3680EA204EF60F07F72B09CA1D1C8A6FAA93C16AEABC5916C688ABE78E33A98F`，后台源码包 `7C33CF3DED967ADD2A8DD2317A78D9B7871155AFDBC8B3682E54D12A54370351`。均为未签名联调产物。
  - 未闭合：G0-E01 基线标签、三环境线上负向访问测试和设备证据仍未完成；`/admin/reset` 仍是仅限演示环境的全量清空，不作为生产日常清理；G1 附件传输的流式背压、超时重试、断点续传和任务队列继续保持局部验证。

- **建构 45 · 附件元数据与本地缓存第一版**（已写代码 / 局部验证）
  - 修补：桌面新附件消息改为发送 `fileId`、名称、类型、大小、块数等元数据，附件本体写入 Electron `safeStorage` 包装密钥的本地加密缓存；持久化聊天记录只保留可恢复的引用。
  - 修补：移动试用壳增加 IndexedDB 附件缓存，消息历史只保留附件元数据；收到独立附件分块后再补齐图片预览或文件记录。
  - 修补：桌面与移动端增加 `attachment` / `attachment-chunk` 加密协议处理，按约 48 KB 字符分块，校验文件标识、总块数、序号和块大小；保留旧 `img/fileData/big` 兼容输入。
  - 精修：接收端在重组后计算 SHA-256，校验失败进入明确的“传输失败”状态；消息元数据采用白名单，禁止 `dataUrl`、缓存密钥和内部字段回写本地账本；发送消息到达时会把附件元数据登记到接收分块器，避免为省请求而重复发送头包。
  - 安全边界：接收附件 MIME 做白名单归一化，图片只允许常见位图格式，HTML/SVG/脚本类文件降级为 `application/octet-stream`，避免把远端元数据直接变成可执行的 Data URL。
  - 验收：桌面/移动 JS 语法检查、Android Debug 构建、Windows Electron 构建和 Playwright 页面冒烟通过；本轮最终 Windows 安装包 SHA-256 为 `2A8A37441EA560DD917C813F1A3AE57C53753778C9E96ACBD58E3EA71898CBBF`，portable 为 `A63601D2281E49FFB3F70C6F6A49E6AD84BA23E261F5B44B5C1FCD9E7761AD96`，Android Debug APK 为 `6266E708DDCC9D4DDD9BB8BD19EF4DC539516B650F96A83C05E60CDB86FF0A44`；此前构建 hash 仍保留在旧历史条目中。这只能证明代码、构建和单端页面路径。
  - 未闭合：移动缓存尚未进入 Android Keystore，旧历史迁移、流式背压、SHA-256 完整校验、断点/失败恢复、上传队列和 Windows↔Android 双设备附件证据仍未完成；G1 继续保持“局部验证”。
  - 文档同步：`readme.md`、`plan.md`、`stage-plan.md`、`docs/issues.md`、`docs/protocol-schema.md` 和 `demo.html` 已改为区分新路径与旧兼容路径，不再把附件标为完成。

- **建构 44 · 产品化阶段执行计划**（计划文档，无新增功能代码）
  - 将 `plan.md` 保持为 G0–G6 的路线、边界和阶段出口，新增 `stage-plan.md` 作为执行层，按任务 ID 拆分依赖、状态、证据、验收和回滚条件。
  - 明确五种排期/成熟度表达：未开始、已写代码、局部验证、双设备通过、可发布；任何 `[x]` 或构建成功都不能替代真实设备证据。
  - 固化证据归档结构：`output/verification/<阶段>/<日期>/` 下记录结果、设备网络、脱敏日志、截图和构建 manifest；正式产物按版本目录隔离。
  - 将 G0–G5 的出口改为可检查清单，并把 Win↔Win、Win↔Android、Android↔Android、异常恢复、附件校验、云端运维和签名发布纳入明确门槛；G6 继续暂缓。
  - 当前判断不变：G0 未开始；G1/G2/G4/G5 仍为局部验证；G3 未开始；G6 暂缓；没有阶段达到“双设备通过”或“可发布”。
  - 本次仅更新计划与索引，没有宣称新增功能已完成；下一阶段入口为 G0 基线冻结。

- **建构 43 · Alpha 产品化重规划**（计划重制，无新增功能代码）
  - 结论：项目已经跨过概念原型，进入“可联机早期 Alpha”；核心路线（Windows、Android WebView、Cloudflare、账号恢复、搜索、好友验证、P2P/Relay、加密文字消息）成立，但距离普通用户长期使用仍有明显差距。
  - 基线评估：产品/架构 75%、Windows 65%、Android 40%、云端 60%、UI 45%、测试与发布 35%、安全 50%；这些百分比只用于排期和风险沟通，不作为验收标准。
  - 决策：活动计划从旧 B 编号切换为 G0–G6——G0 基线冻结、G1 体验与附件、G2 真机可靠性、G3 Android 正式壳、G4 云端与安全、G5 发布工程、G6 体验增强。旧 B1–B42 只保留作历史追溯。
  - 排序：冻结功能 → 完成附件本地缓存/分块/校验/恢复 → 关闭 B20 真机矩阵 → 将 WebView 试用壳升级为 Keystore/通知/后台完整的正式 Android 壳 → 补云端运维和正式发布链 → 最后扩展非核心体验。
  - 范围决策：Android v1 暂保留 `mobile/` 共享页面，不立即重写 React Native；公开 Beta 至少要求两台 Android + 一台 Windows 完成 Win↔Win、Win↔Android、Android↔Android 和异常恢复矩阵。
  - 产品规则补充：每个账号最多 2 台 Windows + 2 台 Android；自有设备自动显示为“我的电脑 / 我的手机”，无需邀请。文字消息必须在双方联通后发送，`✓×` 为本地阻塞队列、`✓` 为已收未读、`✓✓` 为已读；服务器不保存离线正文。
  - 数据规则补充：用户通常不主动注销或清除本地账本；管理员可清退超过 6 个月未上线的服务器登记、路由和临时元数据，但不删除本地聊天、空间或附件。FCM 仅预留给视频电话等紧急控制请求和安全提醒。
  - 产物：`plan.md` 重制为当前 G0–G6 活动路线，旧 B1–B42 详情不再在计划中重复维护；四级状态口径继续有效。

- **建构 42 · 全局文档状态审计**（文档修订，无新增功能代码）
  - 发现：`plan.md` 曾把 B14 图片/文件传输勾选为完成，但桌面 `persistState()` 会剥离 `img/fileData`，附件仍以 Data URL 临时携带，历史恢复与跨设备预览没有闭环。
  - 发现：`readme.md` 对移动端身份和消息链路的表述过于接近正式产品；实际 `android/` 是复用 `mobile/` 的 WebView Debug 试用壳，原生 Keystore、FCM、后台保活、系统文件下载和签名发布均未开始。
  - 修订：四大文档统一使用四级状态；区块 `[x]` 只代表代码已写，B1–B19、B21–B24 和 B32–B41 的当前最高证据统一标为“局部验证”，B20 保持未完成，B25/A0–A5 标为原生未开始。
  - 当前证据：`node --check`（桌面/移动 JS）、`git diff --check`、Gradle `assembleDebug`、Playwright 移动聊天消息 DOM 检查均通过；Debug APK `30B9DF105DA5A492E807B1B3FBB8C95AF6AB259640CD0B3663FC20598BD140E6` 已安装到 Vivo 测试机并启动 `MainActivity`。这仍属于局部验证。
  - 进度快照：当前计划审计区块 33 个已有代码并完成局部验证（23 个基础区块 + 10 个移动试用扩展；B31 为由 B24 覆盖的历史设计纪要，不重复计数），0 个区块达到“双设备通过”，0 个客户端版本达到“可发布”；B20 未完成，B25/A0–A5 原生 Android 未开始。
  - 结论：当前没有任何完整产品能力达到“双设备通过”，没有客户端版本达到“可发布”；下一步先闭合附件本地缓存/校验和真实双设备回归。

- **建构 41 · 低消耗网络策略**（已写代码 / 局部验证）
  - 修补：移动端页面隐藏时不为已失败的 WebSocket 槽位启动新重连，回前台自动补建；已建立的连接保持，避免当前无推送机制时漏收消息；桌面/移动在线心跳统一从 30 秒调整为 45 秒。
  - 优化：WebRTC ICE 候选在 120 毫秒窗口内合并为 `ice-batch`，接收端兼容旧的单条 `ice`，减少握手阶段的 `/signal/send` 请求。
  - 边界：桌面端仍保持托盘常驻长连接；外部请求防护继续由 Cloudflare Analytics 与限流规则负责。
  - 验收：Windows 安装包已重建，SHA-256：`F38F1D7E669D5F6D004C05CF51E6C48E79CA644F18847A1FB07BFB642A6981AE`；Android Debug APK 已重建，SHA-256：`2CEA7A380ADF8C272D10472A74932EA763AD2BF680C24E6F27E3058E0E20492B`；Playwright 已通过移动端聊天/通讯录/空间/文件四页导航。portable 仍被当前运行实例占用，暂保留旧文件；真机前后台恢复与 P2P 回归待执行。

- **建构 40 · 配额异常与客户端重连退避**（已写代码 / 局部验证）
  - 定位：Windows 取消自举时，云端已清理的旧身份码会返回 `unknown code`；旧版桌面/移动 WebSocket 在失败时固定 2.5–3 秒重连，可能把免费 Workers 日请求配额迅速放大。
  - 修补：取消自举遇到旧码先用本机 X25519 身份重新领取新码并提示重新自举；桌面与移动端 WebSocket 改为指数退避（上限 30 秒），隐藏页面暂停，前台/联网恢复再连接，并清理旧连接槽位。
  - 安全核对：仓库未发现 Cloudflare/API 管理令牌明文；90% 配额更符合请求放大假设，是否存在外部访问需由 Cloudflare Analytics 与令牌审计确认。
  - 验收：桌面/移动 JS 语法检查与差异检查通过；Windows 安装包已重建，SHA-256：`EE15E95AFF7FB07BE9413E75F652660E118158C33450587CA9EBD24A9EF23269`；Android Debug APK 已重建，SHA-256：`9051D4854FF50964030FBD92E9BEECB3E18EB8E10A0E66C3B5228DE24D0CE3F2`。portable 旧文件因当前运行中的实例占用，待退出后覆盖更新。

- **建构 39 · 云端清理后的旧身份码自愈**（已写代码 / 局部验证）
  - 定位：全量清理云端演示注册表后，Windows 本地存档仍显示旧身份；Android 按昵称查询云端自然返回无此账号。
  - 修补：Windows 心跳收到 `unknown code` 时，使用现有本机密钥重新领取身份码，保留本地数据并要求重新自举；移动登录页区分“服务器无此昵称”和密码错误。
  - 验收：移动/桌面 JS 语法检查通过；架构确认两端共享同一 Worker/DO，Pages 仅为移动兼容入口。

- **建构 38 · Android 试用端前后台恢复与连接诊断**（已写代码 / 局部验证）
  - 修补：移动端网络层增加 WebSocket 槽位恢复、在线事件和页面回前台重连；失败/关闭的 PeerConnection 会重新创建；Android Activity `onResume` 主动触发恢复，销毁前停止网络。
  - 体验：账号侧栏新增“连接诊断”，展示信令、中转、网络与联系人 P2P 状态，提供手动重新连接，不暴露身份密钥、验证码或消息。
  - 验收：Android Debug APK 构建成功；移动 JS 语法、Java 编译、`git diff --check` 通过。APK SHA-256：`95ADCB77F821912A21014002D08F4D9997E66BEDE73A3F3D8ADD78C97D4894C6`。

- **建构 37 · 网络链路、登录恢复与交付环境收口**（已写代码 / 局部验证）
  - 定位：Pages 网关把 WebSocket 的 101 响应重新包装成普通 Response，线上返回 1101/500；手机因此没有信令/中继连接，桌面端出现“公钥已交换但一直连接中”。
  - 修补：网关对 101 直接透传；桌面/移动端统一单向 offer 规则并增加一次幂等重发；移动端当前聊天会刷新 P2P/中继状态。两套无缓存独立浏览器会话真实完成注册、加好友，双方 `connectionState=connected`、DataChannel=`open`，并完成双向加密消息。
  - 账号：新增 `/registry/login` 和 PBKDF2 + AES-GCM 加密恢复包；移动端首启设置密码、登录页恢复身份，账号侧栏可为旧账号补设恢复密码。服务器不保存明文密码或私钥。
  - UI：通讯录详情移除置顶/免打扰，空间联系人和文件会话接入统一右键菜单；桌面飞页去除 backdrop blur，改为轻量合成动画。
  - 环境：设备截图归档到 `output/screenshots/device/`；交付包整理为 `release/chat-for-world-0.1.0/windows|android|backend`，旧 ZIP 放入 `release/archive/`；README 补充稳定目录与构建约定。
  - 验收：Worker/Pages 网关部署成功，回归账号已清除；桌面 NSIS/portable 和 Android Debug APK 重建，APK SHA-256：`DD2B3C5C50048770F4BF7CB230A0EBBCA0398298754309BBBF2CAACDBACAA85A`。

### 2026-09-01

- **建构 36 · 演示环境清零与移动端首启收口**（代码建构完成；当前：局部验证）
  - 定位：手机端仍显示 `niki`、同名和测试群，底部导航退化为四个无样式字符按钮；桌面端旧存档/种子也会让未登录状态看起来像已登录。
  - 修补：移动端移除全部运行时演示数据，新增真实首启注册页（身份码申请 + 唯一昵称自举）；新增顶部账号侧栏、设置/修改自举/重注册入口，底部导航改为 SVG 图标与安全区布局。
  - 桌面端正式包关闭自动种子，旧存档恢复过滤非真实联系人；本机清理按钮现在删除加密 app-state 并重置身份。
  - 服务端新增 Secret 保护的 `/admin/reset`，覆盖 Registry/Signal/Relay 三个 Durable Object；已执行一次性全量清理，结果 `registry=0, signal=1, relay=0`（信令残留 1 条已删除）。
  - 验收：JS 语法检查通过，Android Debug APK 构建成功，线上重置接口返回 200；管理令牌仅在本机进程中使用。

- **建构 35 · 移动端加好友链路**（代码建构完成；当前：局部验证）
  - 定位：移动端搜索结果此前只是静态卡片，没有“添加好友”入口；Pages 网关仅代理 `/registry/search`，好友验证 POST 无法到达 Worker。
  - 修补：搜索结果增加添加按钮和验证码飞页；通过 `/registry/verify` 校验后调用 `/signal/notify-add`，成功后写入本地真实联系人并创建会话，联系人档案可持久化。
  - 网关：统一代理 `/registry`、`/signal`、`/relay` 的 GET/POST/OPTIONS；服务端允许未设置验证码的公开自举成员直接通过验证，并保留带验证码成员的哈希校验。
  - 验收：线上临时账号完成身份创建、自举、搜索、无验证码验证、好友通知（离线暂存）和取消自举回归；Android Debug APK 构建通过。实机当前处于锁屏，待解锁后覆盖安装确认 UI。

- **建构 34 · 移动网络网关与搜索修补**（代码建构完成；当前：局部验证）
  - 定位：真实测试机将 `chat-for-world-server.leleou209.workers.dev` 解析到不可用地址，Chrome 直开同样返回 `ERR_CONNECTION_TIMED_OUT`；主机访问 Worker 正常，因此不是 Registry 搜索逻辑或空结果。
  - 修补：新增 `mobile-gateway/_worker.js`，部署 Pages 项目 `cfw-mobile-gateway`，生产地址 `https://cfw-mobile-gateway.pages.dev`，边缘转发仍落到原官方 Worker/RegistryDO；移动端默认 API 改为该网关。
  - 兼容：保留移动端自定义服务地址；将 Service Worker 缓存升级为 v2，避免更新 APK 后继续加载旧 `app.js`。
  - 验收：主机、Vivo V2339FA 实机均能从网关返回 `niki` 的在线注册记录；APK 重新构建通过。

- **建构 33 · Android Debug APK 试用壳**（代码建构完成；当前：局部验证）
  - 新增独立 `android/` Gradle 工程，使用原生 Java Activity + WebView 直接承载 `mobile/` 页面资源，补充返回键、系统文件选择器、泡泡鲸应用图标和网络权限。
  - Debug APK：`android/app/build/outputs/apk/debug/app-debug.apk`，包名 `com.chatforworld.mobile.debug`；保留官方/自定义 Cloudflare Worker 搜索入口。
  - 验收：Gradle 构建成功；本机 Android 16 模拟器安装、启动成功；日志未发现 `FATAL EXCEPTION`。正式 Android 身份、WebRTC、FCM、后台保活仍留在 B25。

- **建构 32 · 移动端轻量 Web/PWA 试用版**（代码建构完成；当前：局部验证）
  - 新增 `mobile/` 静态前端，提供聊天、通讯录、空间、文件管理四页，底部导航、联系人详情、空间资料编辑、文件分类和“添加联系人”飞页。
  - 搜索成员真实请求当前 Cloudflare Worker `/registry/search`；服务器地址支持在移动端设置中切换；本地演示消息和“我的共享”队列可用于部署试用。
  - 增加 PWA manifest、Service Worker 和泡泡鲸图标；明确不伪造正式身份密钥，原生 Android/WebRTC/FCM/后台保活仍留在 B25。
  - 验收：Playwright 390×844 检查聊天发送、四页切换、空间选择、通讯录详情；静态资源加载正常，无横向溢出。

- **建构 31 · Windows 信息架构精修 + Android 工具链配置**（代码建构完成；当前：局部验证）
  - Windows：一级导航固定为聊天/通讯录/空间/文件管理；二级左栏按一级页面切换；三级右侧分别承载联系人资料、对象空间和会话文件详情；“添加联系人”飞页统一自举/搜索；文件分类改为“下载/我的共享”，补充 P2P 上传者在线依赖、排队与共享并发人数入口。
  - 验收：Playwright 已通过通讯录、空间、文件页面切换，联系人右键菜单，添加联系人→自举/搜索飞页，文件会话列表包含群聊，以及 390px 无横向溢出。
  - Android：确认 Java 17、Android SDK/Emulator/Command-line Tools 已安装；用户级 `ANDROID_HOME` / `ANDROID_SDK_ROOT` 与常用 SDK 路径已配置，`adb` 和模拟器版本检查通过；暂不创建 `mobile/` 工程。
  - 交付：NSIS 安装包、portable 包与泡泡鲸图标启动器均已按本轮界面精修重新生成。

- **B25 安卓端计划更新**
  - 结果：已在 `plan.md` 置顶新增 Android A0–A5 设计计划，暂定 React Native CLI + TypeScript，覆盖身份与本地数据、聊天/通讯录/空间/文件管理、在线态与推送、文件传输、安全测试和 APK/AAB 发布。
  - 当前状态：A0–A5 尚未开工；桌面 renderer 仅作为 390px 响应式视觉基线，尚未生成 Android 安装包。

- **建构 29 · B24 桌面导航与资料管理收口**
  - 结果：顶栏新增聊天/通讯录/我的空间/文件管理四主页面；移除身份栏重复的“我的空间”；新增会话文件索引（全部文件、正在下载、我的上传、按会话筛选）；聊天列表与通讯录共用联系人右键菜单；应用窗口、托盘和 Windows 构建图标切换为泡泡鲸。
  - 验收：Playwright 已通过四页切换、右键菜单和 390px 响应式无横向溢出检查；NSIS/portable 已重新打包。

- **B19/B20 线上发布验收**
  - 使用有效 Cloudflare OAuth 授权部署 `chat-for-world-server`，线上地址为 `https://chat-for-world-server.leleou209.workers.dev`；Worker/Registry/Signal/Relay 与 CORS 均已验证。
  - 重新打包 NSIS 与 portable 客户端；两份 portable 实例连接线上服务完成 B20 联测，15/15 通过，覆盖好友、E2E 消息/回执、中继、空间同步、撤回与 `enc:true` 本地存档。
  - B20 仍保留未勾选：当前双实例运行在同一台主机，待两台真实机器及 Windows computer-use 防火墙确认完成最终验收。
  - 追加修复：发布包启动旧存档时自动把 localhost 官方服务迁移到线上 Worker，并在设置→服务器→官方服务连接窗口验证迁移结果。

- **Presence 在线态修补**（客户端 `app.js`）
  - 问题：Cloudflare Durable Object 不会感知 Electron 进程是否正常退出；原实现只依赖 30 秒心跳，因此正常关窗后最多保留一个 65 秒窗口，且启动恢复时要等下一轮心跳。
  - 修补：增加 `pagehide/beforeunload` 的 Beacon 立即取消自举；恢复存档进入主界面时立即续租；心跳使用当前服务器记录的身份码。异常退出仍由服务端 TTL 兜底。
  - 验收：线上 Worker 注册后 70 秒不发心跳返回 `online:false`；显式取消自举后搜索结果立即为空；客户端语法检查与 Windows NSIS/portable 重新打包通过。

- **B21 桌面常驻与交付包**
  - 计划：提供 QQ/Codex 风格托盘后台进程、单实例、异常退出重启入口，以及可独立部署的 Cloudflare 后台包。
  - 结果：Electron 主程序关闭窗口只隐藏并继续保活；托盘菜单“退出并下线”结束进程；`--background` 支持静默启动；新增 Windows 启动器 EXE 与 `server` 后台源码 ZIP。启动器拉起便携版验证通过。

- **B22 自定义窗口标题栏**
  - 计划：隐藏 Electron 原生深色标题栏与默认图标，按页面视觉 Token 自定义品牌、标签和窗口控制。
  - 结果：无边框窗口 + 应用内拖拽标题栏完成；“聊天 / 我的空间”标签、连接状态和最小化/最大化/关闭按钮均可用。真实窗口截图确认主界面从标题栏下方正确布局。

- **B23 本地账号与昵称身份收口**
  - 计划：回应“未登录却能看到聊天”“我的空间应独立成页”“本地多账号切换/改名”“身份码不便外发”四项体验问题。
  - 结果：首启向导期间隐藏聊天导航，已有本机账号仅在本地存档恢复后进入会话；“我的空间”改为主导航独立页面；新增本地账号目录、账号列表、新建并重启切换，账号之间隔离身份密钥/好友/聊天记录；昵称改名时同步当前服务器。RegistryDO 增加昵称唯一索引与冲突 409，旧昵称改名后释放；搜索结果不再展示身份码或标记 key，好友仍通过验证码确认，身份码仅留在客户端与服务器内部。完成 Local Worker 端点回归、Playwright 页面交互和 NSIS/portable 重打包。

### 2026-08-31

- **B19 OAuth 回调修复**
  - 定位 Windows 全局 Wrangler 将 OAuth 回调绑定到 `::1:8976`、浏览器访问 `localhost` 失败，以及旧全局刷新令牌导致登录卡住的问题。
  - 增加项目内 `npm run login`：使用 IPv4 优先、项目独立授权缓存和关闭非必要 metrics；部署脚本复用同一入口。
  - 已验证 `127.0.0.1:8976` 可建立回调连接；线上部署仍需用户完成 Cloudflare 授权。

- **建构 25 续 · B19 授权路径补强**
  - 结果：发现过期 OAuth 会话会让 Wrangler 在 `whoami` 阶段长时间等待；部署脚本改为直接进入 OAuth，或优先使用当前 PowerShell 会话的 `CLOUDFLARE_API_TOKEN`，并在自建文档补充临时令牌用法。令牌不写入仓库；线上部署仍待有效授权。

- **建构 25 续 · 通信层健壮性补丁**
  - 修补：ICE 候选在远端 SDP 到达前进入队列并在设置远端描述后冲刷；Signal/Relay HTTP 非 2xx 现在会显式失败；DataChannel 非法 JSON 会被安全丢弃。
  - 验收：语法检查通过，正式 NSIS/portable 包重新构建成功；此前双实例直连/中继回归作为基线保留。

- **建构 25 续 · 发布包冒烟验收**
  - 结果：重新执行 `npm run dist -- --publish never`，NSIS 与 portable 均成功生成；从 portable 包启动并确认正式包默认停留在首启向导，不再执行开发自动填充。

- **建构 25 续 · 双实例回归与身份状态修补**
  - 修补：`NET.init` 保留 `setMe` 登记的本机昵称/公钥，避免好友通知缺失公钥导致 ECDH 失败。
  - 验收：最新代码双实例完成首启领码、自举、搜索、错误/正确验证码加好友、公钥指纹核对、WebRTC 直连、AES-GCM 消息/回执、100KB 分块、空间同步与 Relay 回退。

- **建构 25 续 · B19 部署可用性收口**
  - 结果：Worker/DO 响应补齐 CORS 与 OPTIONS；Windows 部署脚本改为固定使用 `server/node_modules/.bin/wrangler.cmd`，部署成功后自动解析 workers.dev 地址并回填客户端默认 API。未执行线上部署（当前环境未登录 Cloudflare）。

- **建构 25 · B12–B18 终检修补与打包**
  - 思路：承接既有实现，先修复会导致 MVP 失效的边界断点，再收口多服务器、自建文档和 Windows 分发。
  - 修补：修复 app-state 双重 JSON 与旧存档迁移；恢复服务器/当前实例字段；为好友/群会话引入稳定 sid 以支持同名；服务器地址动态贯穿 Registry/Signal/Relay；加密空间消息正确分发；附件分块保存 total；群邀请加入前校验群验证码。
  - B16 选定本阶段体验项：星标、撤回、置顶、双主题/缩放；其余体验池仍未实现。
  - 验收：`node --check` 全部通过；本地 Worker 身份/自举/搜索/验证码流程通过；Signal 在线/离线暂存与 Relay 转发通过；Electron 实例实际验证旧存档迁移、服务器切换、同名会话隔离；electron-builder NSIS 与 portable 构建成功。
  - 终检追加：修正完整 `pub` 对象与 X25519 字符串的边界，双端 ECDH/AES-GCM 首条消息、100KB 分块、空间同步、Relay 回退、群验证码邀请与真实搜索加好友均通过；首启自动填充改为仅 `CFW_DEV_AUTOFILL=1` 开发开关，正式包不再自动代填。
  - 安全追加：验证码哈希改为随机盐格式并在重新自举时清除旧码；客户端加好友流程按 X25519 公钥重算并核对标记 key。
  - 遗留：B19 实际 Cloudflare 部署需要用户 `wrangler login` 授权；B20 双机真联调尚未完成。

### 2026-08-30

> 早期建构的完整原始详情按依赖顺序保留；需要查看最新进度时，以本文件顶部的日期分组和 `plan.md` 的最新设计计划为准。

- **建构 1 · 仓库初始化与开发公约**（`55f4bbb`）
  - 思路：动工前先立规矩，让后续每一步都可单独回滚修正。
  - 计划：git init；编写 agent.md（拓扑与实例问题留空待讨论，公约即刻生效）；附最小 .gitignore。
  - 结果：完成，首次提交落库；提交身份沿用全局配置（leleou209）。

- **建构 2 · 回填"实例问题"**（`6789fec`）
  - 思路：用户口述的使用流程是需求的唯一来源，先原样固化，作为拓扑设计的输入。
  - 计划：按"Telegram 传 exe → 自举（名字+验证码）→ 按名搜索、填码加好友 → 聊后凭 IP+标记 key 直连"如实记录，并注明 Cloudflare 部署、小规模负载的前提。
  - 结果：完成。

- **建构 3 · 回填"逻辑拓扑"**（`cad4026`）
  - 思路：两轮问卷定下关键决策（Electron、打洞失败中转兜底、邀请码制、仅精确搜索、本地加密记录、内置默认服务器、MVP 文字聊天），拓扑抽象为客户端四层 + 服务端三个 Durable Object。
  - 计划：分层拓扑图 + 自举 / 加好友 / 重连三条核心流程 + 信任边界。
  - 结果：完成。遗留三个实现期小决策：名字保留期、密钥轮换细节、中继选型（TURN 或纯 Worker 中转）。

- **建构 4 · 增设"开发经历"节**（`d07d454`）
  - 思路：需要一份随代码走的构建史，倒带时能知道"当时为什么这么做"。
  - 计划：在 agent.md 增设第 4 节；公约补"随做随记"一条；回填建构 1–3。
  - 结果：完成，前三条建构已补记。

- **建构 5 · 文档三分**（本次提交）
  - 思路：agent.md 每个会话都会整体载入，高频追加的开发经历放在里面会使命不中提示缓存；项目说明与构建史变更频率不同，应分档存放。
  - 计划：拆为三份——agent.md 只留公约（稳定、面向使用规则，开头留指路链接）；readme.md 收实例问题与逻辑拓扑；history.md 收开发经历。
  - 结果：三文件就位，本条为 history.md 首条。建构 1–4 条目中的"agent.md 第 X 节"均指拆分前的旧单文件结构。

- **建构 6 · demo.html 功能演示**（本次提交）
  - 思路：正式动工前先做可点击原型，把 MVP 全部功能落到界面上，作为开发的验收样例与沟通底稿。
  - 计划：单文件、纯前端、零依赖，双击即开；预填模拟注册表（5 个名字）与好友数据；覆盖自举查重、验证码生成/更换、精确搜索加好友（验证码+指纹校验）、E2E 文字聊天、直连/中转状态徽标、凭 IP+key 直连重连及 IP 失效回退服务器演示、好友档案、服务器地址可换、右下角"开发标注"面板（功能→拓扑层映射 + MVP 清单）。
  - 结果：完成。进入正式开发后，此页作为各功能的 UI 参照与验收基准。

- **建构 7 · 按新流程重构 demo 并同步文档**（本次提交）
  - 思路：用户纠正了核心流程——自举≠登录；首启是无账号的三页向导（昵称→服务器可跳过→教程），身份码由服务器发放并与聊天记录一起本地持久化；自举与搜索是进入主界面后的两个可选动作；新增个人空间（本地化、朋友连接后可查看）与多服务器接入（身份/空间本地不变）。
  - 计划：demo.html 重构为向导式首启；身份码替代原"自举生成验证码"的设计；搜索结果支持同名消歧（预置两位同名"小舟"）；新增空间页与服务器列表；readme.md 实例问题与拓扑同步修订。
  - 结果：完成。三个解释点待用户确认：① 身份码＝原描述中的"验证码"（已合并）；② 昵称允许重名、靠身份码消歧；③ 身份码由首个连接的服务器发放、接入其他服务器时沿用同一码。

- **建构 8 · 灵动幻影风格重绘 + 图片头像**（本次提交）
  - 思路：用户反馈界面太难看，提供「灵动幻影页面风格包」重绘；头像应支持图片载入而非仅 emoji；并按批注在公约中补充"及时补全诉求结论、及时清改过时内容"。
  - 计划：按风格包工作流执行——P1 定性"深海·轻盈灵动·可信"（拨盘 V4/M4/D3）；P2 Token 收口 CSS 变量（深海 palette + Noto Serif SC 衬线标题 + soft 圆角阴影）；P3 动效收口 3 时长（150/280/520ms）+ 2 缓动：悬浮微抬、入场浮入、气泡弹出、在线脉冲、抽屉滑入、动态下划线，prefers-reduced-motion 归零；P5 元组：T1 向导居中叙事+主界面两栏、T2 深海+B+soft、T4 Float Card+动态下划线；头像支持本地上传图片（FileReader→dataURL，仅存本机）；confirm() 换行内二次确认（表单禁制）；服务器地址校验改行内报错。
  - 结果：完成。视觉基准确立，正式客户端 UI 按此风格实现。

- **建构 9 · 验证码/身份码分离 + 去emoji化 + 晒晒与已读回执**（本次提交）
  - 思路：用户指出关键安全漏洞——身份码若随好友外泄，陌生人即可骚扰，且自举不可撤销；故把「加好友验证码」从身份码中独立：验证码每次自举选填（本地保存、默认沿用、随时可换、旧码作废），身份码仅面向服务器。另要求：UI 去 emoji 化（功能按钮改 logo 样式图标），设计应用 logo 与吉祥物；个人空间支持「晒晒」动态；消息带送达/已读标识。
  - 计划：自举改为弹窗流程（昵称+验证码选填，支持"重新自举/换码"）；身份卡与设置区分三码（验证码/身份码/标记key）并标注用途；15 个 SVG 线性图标（自举=广播、搜索、空间、设置、发送、回执勾、相机、删除等）+ chat-globe logo 徽标（入 favicon）+ 吉祥物「泡泡鲸」（深海鲸，喷出的水柱为聊天气泡，置于空态页）；空间增加动态发布/删除，预填好友动态；消息渲染 ✓ 已送达 / ✓✓ 已读（对方回复即置已读）；readme 同步修订决策与信任边界。
  - 结果：完成。logo 与吉祥物为 SVG 初稿，正式版多尺寸/三视图待设计定稿。

- **建构 10 · 默认头像改为泡泡鲸变体系列**（本次提交）
  - 思路：用户指定默认头像弃用 emoji，改为自制的吉祥物变体（戴帽子、放风筝等），让默认头像也承载品牌。
  - 计划：抽取泡泡鲸半身像为共享基座（SVG g#av-base），衍生 6 款变体 symbol——原版/帽帽（毛线帽）/风筝（鲸口衔线）/围巾/乐手（耳机）/小芽；空间内网格选择器选用（点击即换、高亮当前），上传图片仍优先；预置好友分配不同变体，全面替换 emoji 头像。
  - 结果：完成。变体系列可继续扩充；正式版做三视图与多尺寸导出。

- **建构 11 · 自举可取消 + 验证码去公示 + 设置去重**（本次提交）
  - 思路：用户截图反馈三问题——① 自举仍无法解除，应"再次点击＝取消自举，重新自举＝再次填入"；② 验证码不该公示在身份卡上，它只在单次自举内使用；③ 设置里的验证码/更改自举板块与自举弹窗构成重复渠道，完全多余。
  - 计划：自举按钮改双态（自举→发布弹窗；已自举→点击即取消）；身份卡移除验证码行，验证码只存在于自举弹窗（预填上次值便于沿用）；设置删除验证码板块，只留服务器列表/身份码/本地数据；向导教程与功能清单同步改写。
  - 结果：完成。自举全流程只剩侧栏一个入口，验证码回归"用完即隐"。

- **建构 12 · 布局范式升级（TG身份栏+QQ资料卡）· 附件 · 星标 · 群聊预演**（本次提交）
  - 思路：用户参照 Telegram/QQ 提出布局范式——设置与身份移到侧栏底部（头像+昵称+齿轮），身份码/标记key/空间收进点击头像弹出的个人卡；好友同理，聊天顶栏只留头像+昵称+在线状态，点对方头像弹 QQ 式资料卡；另要求附件（图片/文件，覆盖单聊群聊晒晒）、群聊功能与"星标"方向的体验优化项。
  - 计划：侧栏底部身份栏+个人卡菜单（空间/收藏/身份码/标记key/设置）；好友资料弹卡（key/IP/在线/晒晒预览/直连）与群资料卡（成员/群验证码）；聊天顶栏精简；composer 加图片/文件按钮（缩略图与文件片渲染），晒晒支持配图；消息星标+收藏弹窗；预置群聊演示会话（成员署名）。
  - 结果：完成。体验优化池（撤回/引用/回应/置顶免打扰/本地搜索/双主题缩放/托盘通知/定时销毁）已登记待排期。

- **建构 13 · QQ式消息头像 + 顶栏签名 + 资料卡锚定 + 设置去噪**（本次提交）
  - 思路：用户截图反馈三问题——① 个人卡里的「设置」与旁边齿轮重复且距离过近，意义不明；② 资料卡在右侧弹出但头像在左侧很怪，且聊天消息完全没有头像，QQ 的做法是顶栏放状态/签名/昵称、每条消息旁都带头像；③ 设置里混入大量无用的解释性明文标注。
  - 计划：个人卡移除「设置」行（齿轮唯一入口）；每条消息两侧加 30px 头像（对方左/我方右，群聊按发送者取头像），气泡改为内层 .mbub；顶栏加对方签名（截断显示）；资料卡改锚定在左上头像下方；设置弹窗删除冗余 sub/提示/页脚，仅保留 服务器/身份码/本地数据 三个功能块。
  - 结果：完成。明文标注清理干净，界面信息密度回归正常。

- **建构 14 · 顶栏去头像 + 成员个人窗页 + 设置分栏与双主题**（本次提交）
  - 思路：用户反馈——① 顶栏不需要头像，仅名字；② 群聊里点击消息旁成员的头像应打开其个人窗页；③ 设置需要分栏，切换 UI 色调等外观项纳入其中，分栏内容按已设想功能规划。
  - 计划：顶栏移除头像（仅 昵称+状态+签名）；消息旁头像可点击——对方/群成员头像弹其个人资料卡（非好友成员从注册表构造），我的头像点开自己空间；群资料卡成员行可点击；设置改为四分栏——外观（双主题「纸白·日间/深海·夜航」真实切换 + 界面缩放 90–125%）、服务器、身份、数据。
  - 结果：完成。深色主题经 CSS 变量整体切换，资料卡体系支持任意注册表用户。

- **建构 15 · plan.md 开发计划 + 公约第五条（实操验收）**（本次提交）
  - 思路：demo 需求已具象、架构讨论收敛，进入开发前把计划落为第四大文件 plan.md（区块化、MVP 优先、勾选追踪），并把"computer use 实操验收"固化为公约第五条。
  - 计划：plan.md 含总体架构选型、MVP 定义、P0–P5 共 20 个区块（基建→身份发现→通信→本地能力→体验层→发布），每块带验收标准；agent.md 增加第五条公约；三个待确认技术问题（中继形态/前向保密/部署账号）列于 plan.md §4 并向用户问询。
  - 结果：完成（待技术问题答复后回填定稿）。

- **建构 16 · plan.md 技术选型定稿**（本次提交）
  - 思路：用户确认三项技术决策——中继兜底用 RelayDO 纯 Worker 中转（不引入 TURN）；MVP 加密用静态 ECDH＋认证（双棘轮列 P4）；部署用用户自己的 Cloudflare 账号（B19 时 wrangler 授权）。
  - 计划：回填 plan.md §0 传输/安全表述，§4 由"待确认"改为"决策定稿"，执行纪要标注下一步 B1。
  - 结果：完成。计划全部就绪，随时可从 B1 工程结构开始（每块完成后 computer use 实操验收）。

- **建构 17 · 四大文件对齐统一**（本次提交）
  - 思路：进入按序建构前，把 agent/readme/history/plan 四大件互相引用与进度标记对齐，避免计划与公约脱节。
  - 计划：agent.md 头部补 plan.md 链接、"拓扑分块"规则改为引用 plan.md 区块顺序；readme.md 顶部加文档导航、决策标注更新至建构 16；plan.md 已带四大件声明。
  - 结果：完成。四文件自洽，开始 B1。

- **建构 18 · B1+B2 工程结构与两端骨架**（ca4faa0）
  - 思路：按 plan.md 进入开发，B2 的 Worker 骨架与 B1 结构一体完成，一次验收。
  - 计划：client/（Electron 主进程窗口 + preload contextBridge 占位 + renderer 占位页）与 server/（wrangler.toml 三 DO 绑定 + worker.js 路由 + dos.js 回声占位）；.gitignore 扩充 node_modules/dist/.wrangler。
  - 结果：完成。依赖安装就绪（electron 33 / wrangler 3）；computer use 实操验收通过——Electron 窗口截图正常（标题/Logo/preload 桥版本 0.1.0-skeleton·win32），`wrangler dev` 三路由 /registry /signal /relay 回声正常、未知路由 404。下一步：B4 客户端身份模块。

- **建构 19 · B3 demo UI 迁移进 Electron**（renderer 三文件 + 双主题验收）
  - 思路：用脚本把 demo.html 机械拆分为 renderer/index.html + css/app.css + js/app.js，避免手工转录出错；UI 基准与产品代码从此同源。
  - 计划：正则抽取 style/script/body 与 head 内 link；favicon 重写为完全 URL 编码的 data URI（首次生成时 `<link[^>]+>` 正则在 favicon 内嵌 `<svg>` 的 `>` 处截断、引号未闭合吞掉了 CSS link，导致整页裸奔——已定位并修复）。
  - 结果：完成。computer use 实操验收：向导四步（昵称 nik→官方服务→教程→领身份码 344 671→进入聊天）、主界面（侧栏/会话/群聊/未读点/底部身份栏）、设置外观栏切换「深海·夜航」全深色生效，均与 demo 一致。修复记录：data URI 必须编码后内嵌，raw `<>` 会被 HTML 解析器吞标签。

- **建构 20 · B4 客户端身份模块**（05133c6）
  - 思路：身份是安全体系地基——先于一切联网功能落地：双密钥对（X25519 会话协商 + Ed25519 身份签名）、标记 key = SHA256(X25519 公钥) 前 16 hex 冒号分组、整包身份经 safeStorage（Windows DPAPI）加密为 store.json。
  - 计划：client/identity.js（generate/encrypt/decrypt/persist/publicInfo）+ main.js IPC（identity:get/reset）+ preload 桥 + dev 面板顶部显示本机指纹与加密状态。
  - 结果：完成。实操验收：首次运行生成指纹 C7:45:2E:CE:0E:1D:4B:3E 并落盘（enc:true DPAPI 密文，grep 无明文字段）；重启后指纹不变。修复记录：safeStorage.encryptString 参数是字符串不是 Buffer。下一步：B5 RegistryDO。

- **建构 21 · B5 RegistryDO 真实逻辑**（server/src/dos.js）
  - 思路：注册表是发现体系的中枢——身份码凭 fp 幂等发放（同安装同码）、自举只存验证码哈希（服务器永远不见明文）、搜索只回指纹与在线态（身份码不出服务器）。
  - 计划：五个端点 /identity /bootstrap /unbootstrap /heartbeat /search；KV 存储 user:<code> + fp:<fp> 双索引；在线=心跳 65s 窗口；同名消歧返回多条。
  - 结果：完成。curl 验收 8 项全绿（发码 007 120、幂等重领、自举 hasVc、搜索、心跳、取消自举后搜索为空、换码重发+同名两人两条匹配、未知码 404）。运维坑：TaskStop 只杀 npm 包装层，workerd 子进程残留占端口导致请求挂起，需 taskkill 残留 PID——已记入 plan.md 纪要。下一步：B6 客户端对接 Registry。

- **建构 22 · B6 客户端对接 Registry（第一块真实联网功能）**（server /verify + client 六处改造）
  - 思路：把向导领码、自举/取消、搜索、验码加好友从 mock 换成真实 HTTP 调用——昵称与密钥用主进程真实身份（不再随机生成），验证码校验交服务器哈希比对（B7 再升级为 SignalDO 完整握手）。
  - 计划：RegistryDO 增 /verify；app.js 增 API 常量与 api() 助手，wzFinish 真实领码并经 identity.set 持久化，doBootstrap/onBootClick 走 /bootstrap //unbootstrap，doSearch 走 /search（过滤自己、构造可展示对象），verifyPick 走 /verify，30s 心跳；identity.js 暴露 pub 与 setFields。
  - 结果：完成。computer use 全流程验收：向导领真码 560 397（curl 同 fp 幂等返回 existed:true，另一实例中用户操作产生的领码也被证实为真实服务器记录）→ 自举填码 777 001 后侧栏「已自举」且 curl search 确认服务器收录 niki online → 搜索 TestFriend 命中真实记录 → 错码 000 000 服务器 403 拒绝（界面红字）→ 正码 111 222 加好友成功入会话列表（离线态、输入框禁用、顶栏签名"（对方未设置）"）。下一步：B7 SignalDO + 加好友完整握手。

- **建构 23 · B7+B8+B9+B10+B11 网络层与加密通信**（server dos.js/worker.js + client net.js）
  - 思路：一次落成通信底座——SignalDO（WS 按身份码路由、friend-add 离线暂存上线投递）、RelayDO（密文中转兜底）、net.js 客户端（双 WS 断线重连、WebRTC STUN 打洞 DataChannel、主进程 ECDH 派生密钥 + 渲染层 AES-GCM、直连优先中继兜底）；B11 真实重连 = connectPeer 协商 + 9s 超时回退服务器查询。
  - 计划：dos.js 重构出 RouterDO 基类（ws/send/deliver/stash/flush）；worker.js 编排 notify-add（Registry 校验→Signal 路由）；net.js 消息协议 {t:'msg'/'read'/'space'...}；app.js 钩子（onMessage/onStatus/onFriendAdd/onSpace）接入 send()/verifyPick()/directConnect()。
  - 结果：完成。Node WS 脚本五项验收全绿（双方连接、在线路由 delivered:true、通知含 fp+code+pub、错误验证码 403、离线暂存上线投递 1 条）。踩坑记录：①wrangler v3 DO 内部 env 绑定无 .fetch——跨 DO 编排移到 worker 层；②Node 退出时 WS 未清理由 libuv 断言噪音，不影响验收。诚实标注：纯 IP 零信令拨号未实现（MVP 用信令协商直连+服务器查询回退替代），列后续增强。下一步：B12 本地持久化。

- **建构 24 · B12–B16 本地能力与体验层**（appstore.js + net.js 分块 + app.js 13 处补丁）
  - 思路：本地优先——数据永远在本机加密落盘，网络只做同步与传输；群聊先做"邀请码+成员扇出"最小协议，协议深化留待 B15 后续。
  - 计划：appstore.js（B12）；space/space-req 消息（B13）；net.js big/chunk 分块重组 + 附件接加密通道（B14）；g-invite/g-join/g-members/gmsg 扇出协议（B15）；recall/pinned（B16）。补丁脚本 patch-app.mjs 以锚点校验方式改 app.js（13 处全中）。
  - 结果：完成。B12 验收：向导→主界面→app-state.json（enc:true DPAPI 密文）→重启循环可用。踩坑记录：①窗口被遮挡时首帧不绘制造成"白屏"假象（CSS 动画 both 填充加剧，已移除填充模式；最大化触发重绘即恢复）；②双 Electron 实例并发会锁坏 userData 缓存（清缓存目录解决）；③a11y 树时有时无时用主进程 executeJavaScript 驱动真实函数作为验收脚手架。下一步：B17 自建文档 → B18 打包。
