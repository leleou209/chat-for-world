# Chat for World · Android WebView APK

## 定位与状态

本目录是 `mobile/` 移动 Web/PWA 的 Android WebView 封装，用于开发联调和真机试用；它**不是最终原生 Android 客户端**。页面资源在构建时从仓库根目录复制到 APK，修改 `mobile/` 后必须重新构建。

本目录为 **Chat for World** 的 Android WebView 原生封装壳（含 `AndroidKeyStore` 硬件加密存储、`KeepAliveService` 后台保活、`cfw://` 深度链接与 `UpdateFileProvider` 验签安装）。

- 已有：首启注册/密码恢复、Cloudflare 搜索与加好友、聊天/通讯录/空间/文件四页、X25519/AES-GCM Web Crypto、WebRTC/Relay 信令代码、图片/文件消息的 `fileId` 元数据、IndexedDB 本地附件缓存、加密 envelope 与分块代码、前后台生命周期恢复、连接诊断。
- 已定规则：每个账号最多 2 台 Windows + 2 台 Android；自有设备自动显示为“我的电脑 / 我的手机”，无邀请流程；文字离线消息不进服务器，`✓×` 阻塞任务只在本地等待对端上线。
- 已验证：Gradle Debug 构建、模拟器安装启动、Vivo 真机安装启动、Playwright 窄屏四页和聊天消息渲染。
- 未验证：两台真实 Android 与 Windows 的互加好友、P2P/Relay 双向消息、图片/文件双向传输和 SHA-256 校验、锁屏/进程被回收后的在线态。
- 已写代码但尚未闭环：Android Keystore 身份存储 bridge（WebView 身份 JSON 以 Android Keystore AES-GCM 加密，首次读写、迁移和清理仍待真机证据）。
- 明确未实现：原生 X25519 密钥操作、原生多账号隔离、FCM 推送、Foreground Service、DownloadManager、签名 release APK/AAB。

## 已包含的页面能力

- 聊天、通讯录、空间、文件管理四页及底部导航。
- 首次注册、昵称唯一、自举/取消自举、精确搜索、验证码加好友。
- 登录密码恢复（密码在客户端派生 AES-GCM 密钥，服务器只保存摘要和加密恢复包）。
- 图片/文件选择与预览；图片先生成最多 256px、180000 字符以内的 JPEG 缩略图随元数据到达，原图仍使用 `fileId` 关联 IndexedDB 本地缓存，经端到端加密并按约 48 KB 字符分块传输，接收完成后回送 `attachment-ack`；移动 WebView 当前将接收分块暂存到 IndexedDB、完成时组装 Data URL，Windows 已有原生每块加密落盘路径；文字与附件元数据会进入本地 outbox，按目标串行重试；旧历史仍保留 Data URL 兼容路径。
- 文件管理页提供本地“我的共享”并发人数入口；该入口只控制本机同时执行的附件任务，不代表服务端队列或双设备吞吐已经验收。
- Android 返回键关闭飞页、系统文件选择器、泡泡鲸应用图标、网络权限和系统网络变化通知；文件选择器通过原生 `onShowFileChooser` 接收 `content://` URI，并覆盖取消/替换/销毁回调清理；已完整落盘的附件可通过 Web Share API 调用系统分享面板，不支持时保留下载回退；网络恢复时 WebView 会主动请求恢复信令/P2P。DownloadManager、运行时媒体权限和本地附件目录仍未接入。

## 构建 Debug APK

在 `android/` 目录执行：

```powershell
.\gradlew.bat assembleDebug
```

构建结果：

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

当前 Debug 包信息（2026-09-02）：

```text
applicationId: com.chatforworld.mobile.debug
versionName: 0.1.0-debug
```

## ADB 安装与启动

```powershell
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n com.chatforworld.mobile.debug/com.chatforworld.mobile.MainActivity
```

Debug 构建仅为真机联调开启 WebView DevTools，release 构建不会开启；它用于验证原生 bridge 和页面错误，不代表正式包开放调试端口。

清除试用包本地演示数据（会删除本机账号、联系人、会话和文件记录）：

```powershell
adb shell pm clear com.chatforworld.mobile.debug
```

卸载测试包：

```powershell
adb uninstall com.chatforworld.mobile.debug
```

## 附件与持久化边界

移动试用壳目前把附件本体放进 IndexedDB，消息记录只保存 `fileId`、元数据、分块状态和校验值；待发送文字或附件任务只保存本地 outbox 元数据；桌面端使用 Electron `safeStorage` 包装文件密钥。Android Keystore bridge 当前只保护身份 JSON，附件 IndexedDB 尚未接入 Keystore；旧历史迁移、断点续传和双设备验收仍未完成，因此本版仍是局部验证。

## 发布判定

Debug APK 只能用于开发联调。正式发版必须使用签名 Release APK，并通过 `npm run check`、`npm run release:verify` 及真机全链路回归（后台/锁屏/断网恢复、附件传输 SHA-256 校验、证书指纹固定）。发版门禁详见 [docs/release-ops.md](../docs/release-ops.md)。
