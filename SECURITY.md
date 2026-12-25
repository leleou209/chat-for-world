# Security Policy — Chat for World

> 语言 / Language: 中文为主，附英文安全摘要（English summary included below for international security researchers）.

---

## 1. 安全架构与已实现防线 / Implemented Security Controls

1. **端到端加密（E2EE）**
   - 1v1 支持 **X3DH + Double Ratchet 双棘轮（`shared/double-ratchet.js`、`aad: 3` 信封 + `/registry/prekeys` 原子消费 OPK）** 提供逐条前向保密（PFS）与泄密后自愈（PCS），结合 **X25519 ECDH + NIST FIPS 203 ML-KEM-768 混合后量子密钥封装 + AES-256-GCM**（纯 JS `shared/ml-kem-768.js` 与 OpenSSL 3.5+ 双向互通），并向后兼容老客户端 `v2`/`v1` 信封。
   - 群聊支持 **Sender Keys 对称前向链轮换（踢人/退群自动递增 `senderKeyEpoch` 纪元号重分发）** 与 PGP 单密文多信封方案；服务器盲扇出仅转发密文，绝不接触明文或私钥。
   - 支持 **60 位确定性 Safety Number** 面对面二维码核验与对方长期公钥变更检测告警。
2. **本地密钥与账本保护**
   - **Windows / Linux（Electron）**：使用系统凭据保险库（DPAPI / Secret Service via `safeStorage`）+ 原子落盘与 `.bak` 容灾恢复。
   - **Android**：使用 `AndroidKeyStore` 硬件/系统级 AES-256-GCM 保护私钥与本地密文存储，禁用 `android:allowBackup` 与 WebView `file://` 跨文件读取。
   - **换机本地加密备份**：使用用户自定义恢复口令在本地派生对称密钥加密导出，服务端不存储口令或备份文件。
3. **云端工作区零 P2P IP 隐私红线**
   - 云端服务器工作区默认严格禁止 WebRTC P2P 与音视频直连，防止陌生人通过 ICE 候选地址探测真实公网/局域网 IP；仅当用户显式将好友升入「本地账户」后，才允许建立端到端 P2P 通道。
4. **核心零留存与 Mod 隐私分级披露**
   - IM 传输核（`RelayDO` / `SignalDO`）默认不留存聊天记录与文件本体。
   - 任何涉及云端密文托管或越出 E2EE 域的扩展（如 `offline-mailbox`、`cloud-drive`、`ai-bot`）均隔离为 **Level 2 可选 Mod**，服务端通过 `/health` 与 `/plugins/manifest` 强制声明 **`halfTierNotice`（降半档提醒）**，由用户知情自选。
   - 官方内置 `web-app` 无痕网页客户端经静态门禁强制禁止调用 `document.cookie`、`localStorage` 与 `indexedDB`，关闭标签页即销毁会话态。
5. **防供应链投毒的远程更新校验**
   - 官方发布清单 `release-manifest.json` 由离线 **Ed25519 私钥**签发，客户端二进制只读内置发布公钥。
   - 无论从自建服务器镜像还是 GitHub Releases 拉取更新，客户端必须先通过 **Ed25519 验签**，并在安装包下载完成后严格核对 **SHA-256**，任何不匹配立即删除临时文件并阻断安装。
   - 纯本地模式（未连接服务器）绝不在启动时自动向任何外部域名发起检查更新请求。
6. **自动化安全门禁**
   - 每次提交均须通过 `npm run check`（9 项静态守卫：语法、零 `node:*` 污染、`web-app` 零持久化存储、版本号与双端共享同步一致性、无个人现网地址泄露、术语与韧性校验 + 74 项全量无头 E2E 安全回归，共 83 项 CI 门禁，外加 CI `verify-ui` 真实构建与首屏页面冒烟）。

---

## 2. 威胁模型与已知边界 / Threat Model & Known Limitations

我们选择在开源首日**坦诚公开当前版本的已知安全边界**，请部署者与高敏用户在评估风险时务必知情：

| 维度 | 当前实现现状（v0.52 预备 / 15 天安全里程碑收官） | 已知限制 / 非覆盖范围 | 后续演进路线 |
| --- | --- | --- | --- |
| **密钥协商与前向保密** | **X3DH + Double Ratchet（`aad: 3`）+ X25519 + NIST FIPS 203 ML-KEM-768** 混合后量子加密 + 60 位 Safety Number 面对面核验 | 尚未经过独立第三方密码学审计；对未上报预密钥的老客户端会自动降级至静态 `v2`/`v1` 兼容模式 | 邀请社区与第三方独立密码学审计，逐步推动存量客户端全面升级至 `aad: 3` |
| **群聊规模与成员变更** | **Sender Keys 前向链轮换**（踢人/退群自动递增 `senderKeyEpoch` 纪元号重分发）+ PGP 单密文多信封 | 适合私密小中型群组（建议 ≤ 100 人）；可阻止被踢成员解密新纪元后续消息，但无法阻止已离线保存旧密文的前成员解密其仍在群内期间的历史消息 | 视超大群社区需求评估标准 MLS（RFC 9420）扩展 |
| **服务端元数据边界** | 服务端不保存明文内容与私钥 | 服务端仍可见**网络与路由元数据**（连接 IP、路由号、在线时间戳、密文包大小、群盲扇出目标数量）；请勿将其等同于洋葱路由/匿名网络（如 Tor） | 鼓励高敏用户结合自托管节点、私有网络或代理隧道使用 |
| **Linux 本地热加载 `mods/`** | 服务端支持 `server/mods/` 本地 ESM 热加载 | **服主信任模型（Operator-Trust Model），非 OS/V8 强隔离沙箱**；第三方热加载 Mod 与主 Node 进程共享权限，服主只应安装经审计的可信源码 | 未来面向第三方不可信插件时评估 Worker Threads / 独立进程 / WASM 沙箱 |
| **设备撤销边界**<br>Device Revocation Boundary | 设备撤销时在服务端立即记录设备级撤销水位（被踢设备既有 Session Token 即刻 `403 device_revoked` 失效），路由槽位断开，并触发活跃 1v1 棘轮强制 DH 步进与群纪元轮换 | 服务端内存吊销水位在无共享持久存储的冷启节点上需配合 `RegistryDO.revokedDevices` 与换密流程；若设备长期私钥已离线落盘被盗，仍建议同时更换本地身份 | 持续完善跨重启持久吊销同步与多设备主密钥分离 |
| **`/app` 无痕网页端代码来源**<br>Ephemeral Web Client Code Origin | 浏览器打开 `/app` 时由服主服务器实时下发页面代码，关闭标签页即销毁会话态 | 无法防御恶意服主向 `/app` 注入 JS——网页端本质是「服主可信」模型；高敏用户应优先使用官方 Desktop/Android 客户端或自审自建节点 | 评估 Subresource Integrity、独立静态托管或社区审计构建产物 |
| **移动端本地附件分块**<br>Mobile Local Attachment Chunks | Android 本地附件以分块形式缓存在应用沙箱内 | 依赖 **Android / iOS 应用沙箱**隔离，而非独立的落盘加密层；root / 越狱设备或系统级备份读取可绕过该保护（已禁用 `android:allowBackup`） | 评估先按文件信封加密后再落盘 |
| **客户端运行环境** | Electron Desktop + Android WebView（严格 CSP + 禁 `file://`） | 若用户操作系统已被 rootkit / 恶意软件 / 恶意调试器攻破，任何应用层 E2E 均无法防御本机内存/截屏窃取 | 持续收紧 CSP、保持依赖精简与可复现构建校验 |

### English Summary (Known Limitations)
- **Cryptography**: Supports **X3DH + Double Ratchet (`aad: 3`, `/registry/prekeys`)** for per-message Forward Secrecy (PFS) and Post-Compromise Security (PCS), hybrid **X25519 ECDH + NIST FIPS 203 ML-KEM-768** (verified against OpenSSL 3.5+), **Group Sender Keys** with automatic epoch rotation on member removal, and **60-digit Safety Numbers**. No independent third-party security audit has been completed yet; legacy peers without prekeys automatically fall back to static `v2`/`v1` envelopes.
- **Metadata**: Self-hosted servers and Cloudflare Workers relays never see message plaintext or private keys, but they do observe transport metadata (source IPs, routing IDs, timestamps, ciphertext sizes, fanout counts).
- **Linux Local Mods (`mods/`)**: Hot-loaded Linux mods run under an **operator-trust model** in the Node.js host process—not an OS-level sandbox. Server operators must only load audited mods.
- **Updates**: Official updates are verified via **offline Ed25519 signed manifests + SHA-256 artifact checksums** before launching OS installers, preventing compromised mirrors from serving trojanized binaries. Pure local mode never phones home automatically.
- **Device revocation**: Revoking a device immediately invalidates its active Session Token (`403 device_revoked`), drops its router sockets, triggers forced Double Ratchet DH rotation, and increments group Sender Key epochs. If a long-term identity private key itself was exfiltrated from a compromised OS, migrate to a fresh local account.
- **`/app` ephemeral web client**: Its page code is served live by the server operator, so a malicious operator can inject JavaScript into `/app`. Treat the web client as operator-trusted; high-sensitivity users should prefer the official Desktop/Android clients or self-audit their own node.
- **Mobile local attachments**: Attachment chunks rely on the **Android / iOS application sandbox** rather than an independent on-disk encryption layer. Rooted/jailbroken devices or OS-level backup extraction can bypass this protection (`android:allowBackup` is disabled).

---

## 3. 漏洞披露 / Reporting a Vulnerability

如果你发现安全隐患（包括但不限于密码学实现缺陷、身份鉴权绕过、跨工作区数据越界、WebView/Electron XSS 或沙箱逃逸、更新验签绕过、服务端 DoS 路径）：

- **请勿在公开 Issue 或 PR 中直接披露未修复的完整利用细节**；
- 请通过 GitHub 仓库的 **Security Advisories（Private Vulnerability Reporting）** 提交：
  1. 影响版本（如 `v0.48`）与受影响组件（Server / Desktop / Android / Mod）；
  2. 最小复现步骤或 PoC；
  3. 影响评估与建议修补方向（如方便提供）。
- **响应承诺**：我们会在 **72 小时内** 确认收到，在验证后优先发布安全补丁、更新回归门禁并在修复发布后致谢报告者（尊重匿名意愿）。
