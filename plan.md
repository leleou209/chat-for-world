# plan.md — 开发计划

> 本文件是项目**第四大文件**（agent.md 公约 / readme.md 说明 / history.md 经历 / plan.md 计划）。
> 依据 demo.html 的具象设计制定；demo.html 是永远的 UI 验收基准。
> **执行规则**：每完成一个区块 → 在本文件勾选 `[x]` 并在行尾追加（完成日期 + 提交号）→ 按 agent.md 公约同步 history.md 与 git 提交 → **用 computer use 实操验收** → 才进入下一区块。

## 0. 总体架构与技术选型

- **客户端**：Electron + 原生 HTML/CSS/JS（直接迁移 demo.html 的界面与交互，不引入前端框架）
  - 主进程：窗口 / 托盘 / IPC / 本地加密存储 / 密钥管理
  - 渲染进程：全部 UI + WebRTC（Chromium 原生 API，零额外依赖）
- **服务端**：Cloudflare Workers + Durable Objects（内置默认实例，支持自建）
  - `RegistryDO` 名字注册表：自举发布/取消（昵称+验证码哈希）、精确搜索、在线心跳、身份码发放
  - `SignalDO` 信令：好友请求路由（验证码校验）、WebRTC 握手中转（offer/answer/候选）
  - `RelayDO` 加密中继：打洞失败兜底，WebSocket 只转发密文
- **安全**：端到端加密——X25519 ECDH 派生会话密钥 + AEAD（如 XChaCha20-Poly1305）；标记 key = 公钥指纹，重连时校验；验证码服务器只存加盐哈希；好友建立时以验证码/指纹核对防中间人。**MVP 采用静态 ECDH＋认证（无前向保密），双棘轮列 P4 候选**（已定稿）
- **传输**：WebRTC DataChannel 直连优先（Cloudflare/Google 公共 STUN）→ 打洞失败降级 **RelayDO 纯 Worker 密文中转**（已定稿，不引入 TURN）
- **本地存储**：Electron safeStorage（DPAPI）保护的数据文件；聊天记录/好友档案/空间/收藏
- **UI 基准**：demo.html（建构 14 版）——顶栏无头像、消息旁头像、身份栏底部、资料弹卡、四分栏设置、双主题

## 1. MVP 定义（P0–P3 全部完成 = 最小可用版本）

两台机器：安装 exe → 向导（昵称→服务器→教程）→ 领身份码 → 自举 → 对方精确搜索 → 凭验证码加好友 → 端到端加密文字聊天（直连优先、中转兜底）→ 断开后凭 IP+标记 key 重连（IP 失效回退服务器）→ 个人空间/晒晒本机可见可编辑。**不含**：群聊、文件分块传输（P4）。

## 2. 区块计划（一个区块 ≈ 一次建构提交，可拆可合）

### P0 基建骨架
- [x] **B1 工程结构**（client/ + server/ 目录、.gitignore 扩充、npm 初始化）（2026-08-30，ca4faa0）
  验收：目录清晰，`npm run dev` 能分别启动两端占位
- [x] **B2 Cloudflare Worker 骨架**（wrangler 配置、三个 DO 类骨架、路由占位、本地 miniflare 跑通）（2026-08-30，ca4faa0，随 B1 一并完成）
  验收：`wrangler dev` 本地起服务，HTTP ping 通三个 DO
- [x] **B3 Electron 骨架 + demo 迁移**（主进程窗口/托盘；renderer 拆分 demo.html 为 index.html + css + js 模块；双主题与设置分栏可用）（2026-08-30，建构 19）
  验收：computer use 打开应用，UI 与 demo 一致，主题可切换

### P1 身份与发现（MVP 核心 Ⅰ）
- [x] **B4 客户端身份模块**（本地密钥对生成、标记 key 指纹、身份码领取与本地持久化、safeStorage 加密存储）（2026-08-30，建构 20，05133c6；身份码"领取"机制已备好接口，实际发放联调在 B5/B6）
  验收：重启应用身份不变；密钥文件落盘为密文
- [x] **B5 RegistryDO 实现**（自举/取消、查重提示数据、精确搜索、心跳与在线状态、身份码发放）（2026-08-30，建构 21）
  验收：curl/脚本走通 注册→搜索→取消 全流程
- [x] **B6 客户端对接 Registry**（向导真连服务器领身份码、自举/取消自举、搜索接真数据）（2026-08-30，建构 22）
  验收：computer use 实操向导三页与自举/搜索，demo 全部交互等价替换为真实数据
- [x] **B7 SignalDO + 加好友**（好友请求路由、验证码哈希校验、公钥交换、好友档案落库）（2026-08-30，建构 23；档案落库持久化在 B12）
  验收：computer use 双客户端互加成功，错误验证码被拒

### P2 通信（MVP 核心 Ⅱ）
- [x] **B8 WebRTC 直连**（STUN 打洞、DataChannel 建立、信令走 SignalDO、连接状态徽标）（2026-08-30，建构 23）
  验收：computer use 观察两客户端建立直连，徽标显示 P2P（双端联调在 B20）
- [x] **B9 加密消息协议**（E2E 加密、文本/回执消息格式、送达✓/已读✓✓、typing 指示）（2026-08-31，建构 25 终检；修复 `pub` 对象到 X25519 字符串边界，并在加好友时核对公钥指纹；typing 指示留待体验池）
  验收：抓包/日志确认链路上只有密文；回执状态流转正确（双端联调在 B20）
- [x] **B10 RelayDO 中转兜底**（打洞失败自动降级、仍端到端加密、徽标显示中转）（2026-08-30，建构 23）
  验收：模拟对称 NAT（禁 UDP）后经中继可聊天（双端联调在 B20）
- [x] **B11 重连机制**（本地档案 IP+标记 key 直连 → 失败回退服务器按昵称定位 → key 校验不符拒绝）（2026-08-30，建构 23；实现说明：MVP 的"直连"=信令协商 WebRTC，重连失败自动回退服务器按昵称查询刷新在线态；纯 IP 零信令拨号列为后续增强）
  验收：computer use 实操三种路径：直连成功/IP 失效回退/伪造 key 被拒（伪造 key 拒绝已由 B7 服务器验收覆盖；三路径双端联调在 B20）

### P3 本地能力（MVP 核心 Ⅲ）
- [x] **B12 本地存储**（聊天记录/好友档案/收藏 加密落盘、会话列表与未读、重启恢复）（2026-08-31，建构 25 终检；修复旧存档双重 JSON、恢复态默认字段与会话键迁移；图片/文件本体暂不入盘）
  验收：重启后历史/好友/收藏完整；数据文件为密文（app-state.json enc:true DPAPI）
- [x] **B13 个人空间**（资料编辑、泡泡鲸头像与图片上传、晒晒发布/删除、好友间空间查看 P2P 同步）（2026-08-31，建构 25 终检；修复加密 space/space-req 分发）
  验收：computer use 实操编辑→对方可见（单端逻辑完成，双端联调在 B20）
- [x] **B14 图片与文件传输**（DataChannel 分块、进度、缩略图/文件片，聊天+晒晒配图）（2026-08-31，建构 25 终检；修复分块总数状态保存；本地存档仍不保存附件本体）
  验收：互传 10MB 级文件成功且校验一致（双端联调在 B20）

### P4 体验层（MVP 后第一梯队，顺序届时再排）
- [x] **B15 群聊**（群协议：群验证码拉人、成员密钥管理、消息扇出；UI 已有演示版）（2026-08-31，建构 25；群邀请改为输入验证码后加入，成员变更广播与消息扇出保留）
- [x] **B16 星标收藏完善 + 体验优化池**（已选：星标收藏、撤回、置顶、双主题与缩放；引用/表情回应/免打扰/全文搜索/托盘通知/定时销毁留作后续体验池）（2026-08-31，建构 25）
- [x] **B17 多服务器完善**（多实例切换细节、自建部署文档）（2026-08-31，建构 25；当前服务器地址动态贯穿 Registry/Signal/Relay，身份码按实例保存；自建文档已补）

### P5 发布
- [x] **B18 打包分发**（electron-builder：NSIS 安装包 + 便携 exe、应用图标/版本信息）（2026-08-31，建构 25；生成 `client/build/icon.ico`，NSIS/portable 构建成功）
  验收：干净机器安装→完整 MVP 流程
- [x] **B19 官方服务部署**（部署 Worker/DO 到 Cloudflare、客户端内置地址写死、自建部署文档）（2026-09-01，Worker/DO 已发布；客户端默认地址回填；部署脚本可复用有效授权并修复 Windows IPv4 OAuth 回调）
  验收：线上实例冒烟通过（CORS、身份领取、自举、精确搜索、验证码拒绝/通过、取消自举）；地址 `https://chat-for-world-server.leleou209.workers.dev`
- [ ] **B20 端到端真机联调**（A→B 全场景回归 + computer use 全流程验收）
  当前证据：线上 Worker + 两个发布包 portable 实例核心链路 15/15 通过（身份、验证码拒绝/通过、好友通知、E2E 消息、中转、已读、回复、空间同步、撤回、加密存档）；computer-use 已完成发布包设置→服务器列表→官方服务连接，旧存档官方地址迁移也已验证。仍需两台真实机器最终回归。
  验收：MVP 定义逐条打勾
- [x] **B21 桌面常驻与交付包**（主程序托盘后台保活/单实例/异常重启、Windows 启动器 EXE、Cloudflare 后台源码 ZIP）（2026-09-01）
  验收：关闭主窗口后进程继续保活；托盘“退出并下线”结束进程；启动器可拉起便携版并等待异常退出；后台包不含依赖与授权缓存。
- [x] **B22 自定义窗口标题栏**（无边框 Electron 窗口、应用内标签栏、拖拽区与最小化/最大化/关闭控制）（2026-09-01）
  验收：原生深色标题栏与 Electron 图标隐藏；自定义品牌/标签/连接状态与页面 Token 一致；按钮 IPC 可用，关闭按钮遵循托盘保活语义。

## 3. 执行纪要（随进度追加）

- 建构 16：技术选型定稿（中继=RelayDO 纯 Worker 中转；MVP 加密=静态 ECDH＋认证；部署=用户 CF 账号）。下一步：B1 工程结构。
- 建构 18：B1+B2 完成——client（Electron 窗口+preload 桥+占位页）与 server（wrangler+三 DO 路由）本地跑通；computer use 实操验收通过（窗口截图 + 三路由 curl）。下一步：B4 客户端身份模块。
- 建构 19：B3 完成——demo.html 拆分为 renderer/index.html + css/app.css + js/app.js；修复 data-URI favicon 正则截断导致的样式丢失；computer use 实操验收：向导四步全流程（nik→官方服务→教程→领身份码 344 671→进入主界面）+ 主界面/侧栏/群会话渲染正常 + 设置外观栏切换「深海·夜航」全深色生效。下一步：B4 客户端身份模块。
- 建构 20：B4 完成——identity.js（X25519+Ed25519 双密钥对、指纹=SHA256(X25519公钥) 前 16 hex、safeStorage/DPAPI 加密 store.json、IPC identity:get/reset、dev 面板显示本机身份）。验收：重启指纹 C7:45:2E:CE:0E:1D:4B:3E 不变；store.json 为 enc:true DPAPI 密文无明文。修复记录：safeStorage.encryptString 收字符串而非 Buffer。下一步：B5 RegistryDO。
- 建构 21：B5 完成——RegistryDO 真实逻辑（/identity 幂等发码、/bootstrap 昵称+验证码哈希、/unbootstrap、/heartbeat、/search 精确昵称只回指纹与在线态）。curl 验收 8 项全绿：发码 007 120/幂等/自举 hasVc/搜索/心跳/取消后搜索为空/换码重发+同名两人消歧/未知码 404。运维坑：TaskStop 只杀 npm 包装层，workerd 子进程会残留占 8787 端口导致请求挂起——重启前需 taskkill 残留 PID。下一步：B6 客户端对接 Registry。
- 建构 22：B6 完成——RegistryDO 增 /verify（fp 定位+验证码哈希比对）；客户端 app.js 六处接真数据（向导领真码用本机真实指纹、自举/取消调服务器、心跳 30s、搜索 fetch、验码走 /verify）；identity.js 暴露公钥与 set 回写。computer use 验收全流程：向导领真码 560 397（幂等：curl 同 fp 返回同码 existed:true）→ 自举填码 777 001 → curl search 确认服务器已收录 niki online → 搜索 TestFriend 命中真实记录 → 错码 000 000 被服务器 403 拒绝（红字提示）→ 正码 111 222 加好友成功入会话列表。下一步：B7 SignalDO + 加好友完整握手。
- 建构 23：B7/B8/B9/B10/B11 完成——①SignalDO：WS 按身份码路由 + /send 转发 + friend-add 离线暂存上线投递；跨 DO 调用改在 worker 层编排（wrangler v3 DO 内部 env 绑定无 .fetch，坑已记录）。②net.js 客户端网络层：双 WS（信令/中继）断线重连、WebRTC（STUN Cloudflare/Google）DataChannel、E2E（主进程 ECDH+SHA256 → 渲染层 AES-GCM）。③B11 真实重连：connectPeer 协商直连，9s 超时回退服务器按昵称查询刷新在线态（纯 IP 零信令拨号列为后续增强，已如实标注）。验收：Node WS 脚本五项全绿（双连/在线路由 delivered/通知含 fp+code+pub/错码 403 拒绝/离线暂存上线投递 1 条）。下一步：B12 本地持久化。
- 建构 24：B12–B16 完成——①B12 appstore.js（safeStorage 加密 app-state.json，防抖全量保存，重启恢复分支跳过向导）；②B13 空间同步（space/space-req 消息 + 保存时 broadcastSpace）；③B14 传输（net.js 48KB 分块重组 + 图片/文件走加密通道 + 接收方下载链接）；④B15 群聊协议（g-invite/g-join/g-members/gmsg 扇出，身份栏「创建群聊」+资料卡「邀请入群」）；⑤B16 撤回（recall 消息 + 垃圾桶按钮）与置顶（pinned 排序 + 图标）。运维坑：被遮挡窗口首帧不绘制致"白屏"假象（CSS 动画 both 填充加剧，已移除）；双实例并发会锁坏 userData 缓存需清理。验收：存档 enc:true 生成、向导→主界面→存档→重启循环可用。下一步：B17 自建文档 → B18 打包。
- 建构 26：B21 完成——主进程改为托盘常驻（关闭窗口隐藏、单实例锁、`--background` 启动、异常退出重启入口），补 Windows 启动器源码与 EXE，整理 Cloudflare Worker/DO 独立部署 ZIP。双包构建与启动器拉起验证通过；托盘退出路径保留在线态即时下线 Beacon。
- 建构 27：B22 完成——BrowserWindow 改为 `frame:false`，渲染层新增品牌/标签/连接状态/窗口控制栏，preload 暴露窗口 IPC；截图与按钮级验收通过，NSIS/portable 重新打包。

## 4. 技术决策定稿（2026-08-30 问询确认）

1. **中继兜底**：RelayDO 纯 Worker 中转（不引入 TURN；后续流量大了再评估）
2. **MVP 加密**：静态 ECDH＋认证（X25519 派生 + AEAD；前向保密双棘轮列 P4 候选）
3. **部署账号**：用户自己的 Cloudflare 账号（B19 时 wrangler login 浏览器授权部署官方实例）
