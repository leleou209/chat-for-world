# chat for world · 移动端 Web/PWA 试用版

这是 `mobile/` 的移动页面单一来源，既可部署为 Web/PWA，也会在 `android/` 构建时打进 WebView Debug APK。当前状态是**已写代码 + 局部验证**，不是最终原生 Android 客户端，也不能替代双设备验收。统一状态“已写代码 / 局部验证 / 双设备通过 / 可发布”的定义见根目录 `plan.md`。

## 本版包含

- 聊天：首次注册后显示本机真实会话；支持消息输入、选择文件加入“我的共享”队列。
- 通讯录：好友/群聊筛选、联系人详情、进入空间和会话文件。
- 空间：自己资料编辑、联系人空间只读查看。
- 文件：全部文件、下载、我的共享、按会话筛选；展示 P2P 在线依赖和排队语义。
- 首次注册：通过 `/registry/identity` 与 `/registry/bootstrap` 申请身份码并绑定唯一昵称；没有注册前不展示聊天和演示联系人。
- 登录恢复：使用昵称 + 恢复密码调用 `/registry/login`，在客户端解密 X25519 私钥恢复包；独立 Web/PWA 运行时使用浏览器存储，Android Debug APK 通过 `CfwNative` bridge 优先放入 Android Keystore，仍未完成原生 X25519 密钥操作和迁移出口验收。
- 添加联系人：搜索结果可输入对方验证码，真实调用 `/registry/verify` 与 `/signal/notify-add`，验证成功后加入本地通讯录并创建会话；身份与好友档案保存在当前浏览器。
- 账号入口：顶部头像进入账号侧栏，可修改昵称/自举、切换服务地址，或清除本机数据重新注册。
- 网络层：已写 X25519/AES-GCM、WebRTC DataChannel、Signal/Relay WebSocket、ICE 合并、断线退避和前后台恢复；目前只完成接口/同机隔离/单机真机层面的局部验证。WebCrypto 不支持 X25519 算法名的老 WebView（如华为 Chromium 88 内核）自动启用 RFC 7748 纯 JS 兜底（`net.js` 内 `X25519-JS` 标记块，输出与 WebCrypto 逐字节互通，回归见 `scripts/test-mobile-x25519.mjs`）。
- 设备与消息：每个账号最多 2 台 Windows + 2 台 Android；自有设备显示为“我的电脑 / 我的手机”，不需要邀请。无服务器文字离线消息，`✓×` 阻塞任务只保存在本地，等对端上线并建立通道后发送。
- 附件边界：新图片和文件以 `fileId` 元数据关联 IndexedDB 本地缓存，经加密 envelope 分块传输，并在接收端校验 SHA-256，完成后回送 `attachment-ack`；文字与附件元数据会进入本地 outbox，按目标串行重试；旧历史仍兼容 Data URL。移动 WebView 新写入的附件与接收分块使用二进制 `Blob`/`ArrayBuffer` 暂存，恢复发送优先按 Blob slice 读取，完成时只在现有 UI 兼容层临时生成 Data URL；Windows 已有原生每块加密落盘路径。移动附件数据库级加密、双设备传输、断点和完整失败恢复尚未完成。
- 服务器设置：默认走 `https://cfw-mobile-gateway.pages.dev`（边缘转发到官方 Worker，适配拦截 `workers.dev` 的移动网络），也可切换到自建 Worker 地址。
- PWA：支持添加到手机主屏，页面外壳可离线打开。

## 本地预览

在项目根目录运行任意静态服务器，然后打开：

```text
http://127.0.0.1:4173/mobile/
```

例如：

```powershell
python -m http.server 4173
```

## Cloudflare Pages 部署

在项目根目录执行：

```powershell
npx wrangler pages deploy mobile --project-name chat-for-world-mobile
```

第一次部署时 Wrangler 会提示创建 Pages 项目。部署后用手机打开 Pages 地址，或在浏览器中选择“添加到主屏幕”。

## 附件与持久化边界

新写入消息不把附件本体放入 `localStorage`，而是保存 `fileId`、类型、大小、块数和 SHA-256；附件本体写入 IndexedDB，分块优先使用二进制 `ArrayBuffer`，完整附件优先使用 `Blob`，旧 Data URL 记录仍可读取。当前 IndexedDB 还没有 Android Keystore 保护，不能将其当作正式安全存储。

## 与原生 Android 的边界

本版已经把浏览器 Web Crypto/WebRTC 链路接到官方 Worker/Pages 网关，但仍没有 Android Keystore、原生多账号、Foreground Service、DownloadManager 或签名 release APK/AAB。FCM 只为未来视频电话等紧急控制请求预留；上述工作现在统一记录在根目录 `plan.md` 的 G3 中；达到“可发布”前必须完成两台 Android + 一台 Windows 的全链路回归。
