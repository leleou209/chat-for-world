# Security Policy — chat for world

## 安全架构边界

1. **端到端加密（E2EE）**：消息、附件与语音在客户端本地使用 X25519 + AES-256-GCM 加密，中继服务器仅路由密文信封，不保存明文聊天记录，也不接触用户本地私钥或本地备份密码。
2. **本地密钥保护**：
   - **Windows / Linux（Electron）**：使用系统凭据存储（DPAPI / Secret Service via `safeStorage`）+ 原子落盘与 `.bak` 容灾恢复。
   - **Android**：使用 `AndroidKeyStore` 硬件/系统级 AES-256-GCM 保护私钥与本地密文账本，禁用 `android:allowBackup` 与 WebView `file://` 访问。
3. **云端工作区零 P2P IP 隐私红线**：云端服务器工作区默认严格禁止 WebRTC P2P 与音视频直连，避免陌生人通过 ICE 候选探测真实 IP；仅在用户显式将好友加入「本地账户」后才允许建立端到端 P2P 通道。
4. **自动化安全与抗风险门禁**：每次构建都会运行 `scripts/check-resilience.mjs`、`scripts/test-p2p-privacy-gate.mjs` 与 `scripts/test-call-and-ux.mjs` 验证关键不变量。

## 漏洞披露

如果你发现安全隐患（包括但不限于协议实现缺陷、身份鉴权绕过、跨工作区数据越界、WebView/Electron 沙箱逃逸或服务端 DoS 路径）：

- 请勿在公开 Issue 中直接披露未修复的完整利用细节；
- 请通过仓库安全通告（GitHub Security Advisories / Private Vulnerability Reporting）提交复现步骤、影响版本与建议修补方案；
- 我们会在确认后尽快评估并发布修复版本与回归测试门禁。
