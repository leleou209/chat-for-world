# 🐳 Chat for World

> 语言 / Language: [中文](README.md) | [English](README.en.md)

> **极轻服务器 → 无限服务器与无限身份 → 自然长出跨服集群规范与热组合 Mods**
>
> *Ultra-lightweight server → Unlimited servers & isolated identities → Emergent cross-server cluster protocols & hot-composable Mods.*
>
> 本地优先、端到端加密、可热插拔 Mod 的隐私即时通讯与联邦微服务器体系（Linux Node 22+ / Cloudflare Workers · Windows / Android / 无痕 Web App）。

[![License: AGPL v3](https://img.shields.io/badge/License-AGPLv3-blue.svg)](LICENSE)
[![CI](https://github.com/leleou209/chat-for-world/actions/workflows/ci.yml/badge.svg)](https://github.com/leleou209/chat-for-world/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933.svg)](server/node-server.mjs)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20DO-F38020.svg)](server/wrangler.toml.example)

---

## 📦 快速下载与安装 / Download & Install

> **最新版本统一入口**：[**GitHub Releases (Latest)**](https://github.com/leleou209/chat-for-world/releases/latest) · 独立插件包：[**Mod Pack (`mods-v*`)**](https://github.com/leleou209/chat-for-world/releases?q=mods-v) · 服务端部署：[**部署指南**](docs/DEPLOYMENT.md) · 发版与校验运维手册：[**`docs/release-ops.md`**](docs/release-ops.md)

| 平台 / 资源类型 | 应该下载哪个文件 | 说明与校验要点 |
| :--- | :--- | :--- |
| **Android 手机端** | **`app-release.apk`** | 正式签名包（包名 `com.chatforworld.mobile`，永久证书 SHA-256 `d9c5c4...03f6f001`），后续版本可直接覆盖升级保留全部本地密钥与聊天记录 |
| **Windows 桌面端** | **`chat-for-world-setup-<ver>.exe`** 或 **`chat-for-world-portable-<ver>.exe`**（备选 `Chat.for.World-<ver>-win.zip`） | NSIS 一键安装版 / 免安装便携版；支持多本地账号启动选择与旧版目录自动迁移 |
| **Linux 桌面端** | **`chat-for-world-linux-<ver>.AppImage`** 或 **`chat-for-world-linux-<ver>.deb`** | x86_64 通用 AppImage / Debian & Ubuntu 安装包 |
| **独立服务端 Mods** | [**`mods-v*` 独立发行页**](https://github.com/leleou209/chat-for-world/releases?q=mods-v) | 按单个 Mod 拆包（`.tar.gz` / `.zip` + `mods-catalog.json`），按需下载放入服务端 `mods/` 目录热加载，不干扰客户端版本更新 |
| **自建服务器（三轨独立）** | [Linux 独立部署 / Docker / Cloudflare Workers](#快速部署--quick-start) | 支持完整 IM 核、加密核（`CFW_ACCESS_MODE=encrypted`）与空核挂件/评分板（`CFW_CORE_MODE=shell`） |

> [!WARNING]
> **Android 安装必读（避免包名冲突与 SHA-256 校验失败）**：
> - 请**只下载正式包 `app-release.apk`**，切勿使用旧测试构建的 `app-debug.apk`（debug 包名为 `com.chatforworld.mobile.debug`，与正式包 `com.chatforworld.mobile` 签名和包名不同，无法覆盖升级）。
> - **如你之前误装了 `debug` 版**：先在旧 App 内「设置 → 本地加密迁移包」导出 `.cfwbackup.json` → 卸载 `debug` 版 → 安装最新正式版 **`app-release.apk`** → 启动时选择「离线导入迁移包」，即可无损保留所有私钥、联系人与聊天记录。
> - **校验与安全**：正式版所有安装包均记录在经过离线 Ed25519 签名的 `release-manifest.json` 与 `SHA256SUMS.txt` 中，应用内「关于与更新」升级会自动执行 **Ed25519 签名 + SHA-256 逐字节双重校验**（详见 [docs/release-ops.md](docs/release-ops.md)）。

---

### 第一性原理 / First Principles

传统的即时通讯把所有用户塞进一座中心化巨塔，结果必然演变成「实名绑手机号 + 云端永久留存 + 单点审查与高昂运维成本」。`Chat for World` 从另一条起点出发：

1. **极轻服务器**：一套零依赖代码同时跑在 Cloudflare Workers 免费额度与低配 Linux VPS，人人都能 3 分钟拉起一台只管路由、不存明文的微服务器；
2. **无限服务器与无限身份**：建服成本趋近于零后，用户天然拥有 `1 个本地隐私根身份 + N 个互不串联的云端服务器马甲`，本地直连与云端工作区物理隔离；
3. **长出跨服集群规范与热组合 Mods**：海量独立微服务器自然需要互联与治理——由此长出「多核大服树状骨干 + 服务器集群 1v1 防绕流路由 + 联合评分墙」，以及按需装卸、对隐私边界诚实降半档披露的三级热组合 Mod 生态。

---

## 核心理念 / Why Chat for World?

1. **端到端加密与本地主权（Privacy & Local-First）**
   - 客户端采用 **X25519 + NIST FIPS 203 ML-KEM-768 混合后量子加密 + AES-256-GCM** 端到端加密，默认**不收集手机号、不收集邮箱**；
   - 服务器核心只处理路由元数据、信令与过路密文，**绝不留存聊天正文、文件本体、私钥与明文密码**；
   - 本地账户与多个云端服务器工作区严格隔离（`人 → 设备 → 1 个本地账户 + n 个云端马甲`），本地资料绝不自动串流到云端；
   - 支持 **Windows（Electron）**、**Android（Native WebSocket/HTTP Bridge + Keystore）** 与 **PWA** 多端协同。

2. **一套代码，双底座零成本部署（One Server, Two Runtimes）**
   - **Linux 独立微服务器**（[server/node-server.mjs](server/node-server.mjs)）：零第三方 npm 运行时依赖，原生持久化存储、`/mux/ws` 单连接双通道复用、`mods/` 文件夹毫秒级热重载、cgroup 内存墙/负载墙真实遥测；
   - **Cloudflare Workers + Durable Objects**（[server/src/worker.js](server/src/worker.js)）：零 Node 内置依赖，全球边缘低延迟部署，无缝适配 R2、Calls TURN、Workers AI 与零重部署远程接口 Mod。

3. **清晰的两层网络架构（Multi-Core Server vs Server Cluster）**

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                    多核服务器（集群大服 / Multi-Core Server）             │
│  单一运营者：1 个中心控制面 (/console) + N 个小核 (root / hub / leaf)     │
│  • 内部绝无友邻；小核间仅上下级与同级关系，同级严禁直连防串内容           │
│  • 跨核流量统一走骨干共用高速路（优先内网专线，自动降级公网且不改跳序）   │
│  • 纯运作器子核 (CFW_ROLE=worker) 严格关闭 /console /admin /federation    │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │ Center 边界出口 (对外呈单一实体)
         ═══════════════════════════╧═══════════════════════════
                     服务器集群（去中心化互联 / Server Cluster）
           • 友邻仅存在于独立服务器之间；默认 0 友邻「孤岛静默」零开销
           • 纯单核「灰色地带」可凭 1v1 互认友邻 (peer) 自动收敛距离矢量路由
           • 小服可同时上联多个多核大服 (upstream) 实现自动故障切换冗余
           • Valley-Free 铁律：严禁多上联小服帮大核 A↔B 过境转发流量
```

4. **接口式全热组合三级 Mod 体系 + 内置中心 Web 控制台（`/console`）**
   - 中心服务器原生内嵌安全加固（CSP / 无硬编码令牌）的 **`/console`** 图形化控制台；
   - **Level 0 核心引擎（锁定不可卸）**：`core-im`（通信与底层友邻核心）；
   - **Level 1 受保护系统件（停用前强制干跑影响预览 + 二次确认，软停用保留 `AdminDO` 快照）**：`cluster-topology`、`server-cluster`、`trust-wall`（≥10 核大服联合评分墙）；
   - **Level 2 热组合业务与治理 Mods**：支持 Linux 本地 `mods/` 文件夹热发现/热更新（不重启、不断 WebSocket）与 Cloudflare 零重部署 HTTPS + HMAC-SHA256 远程接口 Mod，严隔离 `ModContext` 沙箱与异常熔断。

---

## 界面一览 / Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/console-overview.png" alt="Center Web Console (/console)" width="100%" /><br />
      <sub><b>中心管理台 <code>/console</code></b>（多核拓扑 · Mod 热装卸 · 版本与 Ed25519 发布镜像）</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/web-app-ephemeral.png" alt="Ephemeral Cloud WebApp (/app)" width="100%" /><br />
      <sub><b>无痕临时云 App <code>/app</code></b>（零 Cookie / 零持久化 · 降半档披露 · 关窗即毁）</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/android-mobile.png" alt="Android Client (Local Direct Mode)" width="46%" /><br />
      <sub><b>Android 客户端（深海暗色）</b>（本地直连账户 · 零默认外联 · AndroidKeyStore）</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/android-workspaces.png" alt="Android Multi-Workspace Switcher" width="46%" /><br />
      <sub><b>多工作区严格隔离</b>（1 本地身份 + N 个独立云服工作区 · 本地指纹隔离）</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="100%" colspan="2">
      <img src="docs/screenshots/desktop-chat.png" alt="Windows Desktop Client — E2E Group Chat" width="64%" /><br />
      <sub><b>Windows 桌面客户端</b>（端到端加密群聊 · 本地账本 · P2P/Relay 双通道）</sub>
    </td>
  </tr>
</table>

---

## 诚实安全边界 / Honest Security Boundaries

我们选择公开当前限制，而不是暗示无懈可击：

- **已落地 X3DH + Double Ratchet、Sender Keys 与 60 位 Safety Number（尚未经第三方审计）**：1v1 支持逐条前向保密（PFS）与泄密后自愈（PCS），群聊支持踢人纪元轮换；老客户端自动兼容降级，项目尚未经过独立第三方密码学审计。
- **服务端可见元数据**：自托管节点与中继能看到 IP、路由号、在线时间戳、密文包大小与群扇出数量；这不是 Tor 式的匿名网络。
- **设备撤销与长期私钥边界**：踢下线会立即使被踢设备的 Session Token 失效（`403 device_revoked`）并触发棘轮强制步进；若操作系统本身沦陷导致长期私钥离线泄露，仍需更换本地账户。
- **`/app` 网页端代码由服主实时下发**：恶意服主可注入 JS，请把它当作「服主可信」模型；高敏用户优先使用官方桌面/Android 客户端。
- **移动端附件分块依赖应用沙箱**，而非独立落盘加密层；已禁用 `android:allowBackup`。
- **Linux `mods/` 热加载是管理员信任模型**，不是 OS/V8 沙箱，只应加载经审计的可信源码。

完整威胁模型与已实现防线见 **[SECURITY.md](SECURITY.md)**。

---

## 第一期官方 Mod 清单 / Phase-1 Official Mod Pack

| 阵营 | Mod ID | 可见性 / 评分墙 | 核心能力 |
| :--- | :--- | :--- | :--- |
| **服务器独有治理** | `auto-scaler` | `server-only` · 🟢 绿件 | 活跃分片占用 > 50% 自动扩张 10%，受 Linux cgroup 内存墙 / CPU 负载与温度墙（CF 预算墙）硬保护，客户端不可访问 |
| **服务器独有治理** | `account-reaper` | `server-only` · 🟢 绿件 | 幽灵未自举号 / 长期休眠号分层清理 + 白名单豁免 + 释放 `NickIndex` 锁 + 满载分片自动回池，永不动用户本地账本 |
| **准入与治理** | `quota-guard` | `public` · 🟢 绿件 | 配额水位监控与真实 `/registry/identity` 邀请码门控 |
| **准入与治理** | `email-gate` | `public` · 🟡 黄件 *(默认关闭)* | 可选邮箱/域名白名单表（默认加盐 SHA-256 零明文存储）+ 6 位邮箱 OTP 验证码 + 一邮限号，启用即向评分墙透明披露 |
| **双底座用户件** | `media-relay` | `public` · 🟢 绿件 | TURN 穿透凭证（`coturn` ↔ CF Calls）+ 短时密文语音/视频阅后即焚中转 |
| **双底座用户件** | `offline-mailbox` | `public` · 🟡 降半档提醒 | 云端端到端密文离线托管 + **24h 群密文账本**（带 `ledgerToken` 踢人轮换、严拒明文） |
| **双底座用户件** | `cloud-drive` | `public` · 🟡 降半档提醒 | 群文件/大媒体客户端 AES-GCM 加密云盘（Linux 本地盘 ↔ Cloudflare R2） |
| **双底座用户件** | `ai-bot` | `public` · 🟡 降半档提醒 | 仅显式 `@Bot`/私聊触发的隐私边界 AI 助手（严禁全群旁听，Ollama/OpenAI ↔ CF Workers AI） |
| **免安装云 App** | `web-app` | `public` · 🟡 降半档提醒 *(默认关闭)* | 浏览器 `/app` 无痕临时云 App（零 Cookie、零 `localStorage`、仅内存 + `sessionStorage`，关窗即毁） |

> **双轨独立发布（Client `v*` 与 Mod `mods-v*` 完全解耦）**：客户端/核心更新走 `v*` Release（GitHub `Latest`），而所有官方与热加载 Mod 单独走 **`mods-v*` Release**（每个 Mod 展开为独立 `.tar.gz` / `.zip` 压缩包 + `mods-catalog.json` + `SHA256SUMS.txt`），服主想要哪一个就下载哪一个，且不会误触发客户端升级弹窗。本地打包命令：`npm run pack:mods -- --tag mods-v1.0`。

### 关键客户端特性 / Key Client Capabilities
- **梁山会议 + 云端账本双档加密群聊**：不可变 `groupId`、PGP 式单密文多信封（非好友群友互通、防坏主持篡改）、1 群主 / ≤3 管理员 / 不限人数主持人多方差集收敛与账本补录流光滑入动效；接入服务端核心盲扇出 `POST /relay/fanout`。
- **二维码 & `cfw://` 一键拉新**：内置零依赖 ISO 标准二维码生成器与扫码/粘贴解析（`cfw://join` / `cfw://friend` / `cfw://group`）。
- **阅后即焚、编辑消息与双语界面**：端到端定时自毁倒计时与永久抹除、双端消息对称编辑、桌面长会话 80 条窗口化分页、中英双语（`中文 / English`）与白话化引导。

---

## 快速自建部署 / Quick Start

### 1. Docker Compose（Linux 一键部署，推荐）

```bash
cp server/cfw.env.example server/cfw.env
# 编辑 server/cfw.env，填入你的 CFW_NODE_ID、CFW_PUBLIC_URL 与随机密钥
docker compose up -d
# 验证运行状态并打开中心 Web 控制台：
curl http://127.0.0.1:8787/health
# 浏览器访问 http://<your-domain>/console
```

### 2. Node.js 22+ 原生运行（零依赖）

```bash
cd server
node node-server.mjs
# 默认监听 http://0.0.0.0:8787，首次启动自动在 DATA_DIR/secrets.json 生成强随机密钥
```

### 3. Cloudflare Workers 零成本部署

```bash
cp server/wrangler.toml.example server/wrangler.toml
# 按注释配置你的 name / 路由，并通过 wrangler secret put 写入 ADMIN_RESET_TOKEN 与 SESSION_SECRET
npx wrangler deploy --config server/wrangler.toml --env production
```

完整自托管手册（含 Caddy 自动 HTTPS、`coturn` 穿透、多核服务器骨干拓扑与服务器集群 1v1 友邻配置）见 **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)**。

---

## 开发与验证 / Development & Verification

根目录内置零依赖开发者 CLI 脚手架（`scripts/cfw.mjs`），仅需 Node.js 22+ 即可一站式体检、同步、生成骨架、全套验证与构建：

```bash
# 1. 环境体检（Node / pnpm / wrangler / Java / Gradle / adb / ssh / 同步状态）
npm run doctor

# 2. 同步 shared/ 双端共享 SDK 与 admin-console 嵌入式 HTML
npm run sync

# 3. 极速静态守卫（~3 秒：语法 / 零 node:* / 零存储 / 同步 / 术语 / 韧性）
npm run check:fast

# 4. 完整验证门禁（9 项静态守卫 + 74 项无头 E2E 回归 = 83/83，与 CI 完全一致；另含 CI verify-ui 真实构建冒烟；交互式浏览器/现网脚本独立归档在 tests/manual/）
npm run check

# 5. 版本管理（0.000 四位规则：前 3 位对外展示如 v0.48，第 4 位仅内部迭代）与 Ed25519 签名发布
npm run ver
npm run version:bump -- internal   # gen | feature | patch | internal
npm run release -- --notes "更新说明"

# 6. 一键生成新 Mod 或新双端共享模块骨架（自动校验命名并接入同步表）
npm run new:mod -- my-feature
npm run new:shared -- my-helper

# 7. 构建移动端 Vue 包 / Android Debug APK
npm run build:mobile
npm run build:android
```

### 仓库结构 / Repository Layout

```text
package.json            根目录零依赖开发入口（npm run doctor/sync/check/new:mod/build/deploy）
shared/                 双端共享纯 JS SDK（群协议 / Mod 插座 / 邀请链接 / 二维码 / i18n / Markdown 高亮）
server/                 双底座微服务器（src/ 为零 Node 依赖通用核，node-server.mjs 为 Linux 运行时）
  src/mods/             9 大官方内置 Mod（ModContract v1，含无痕网页云应用 web-app）
  mods-example/         Linux 本地热加载 Mod 示例（hello-mod）
admin-console/          中心服务器 Web 控制台源码（同步生成 server/src/console-html.js）
client/                 Windows 桌面客户端（Electron）
mobile-ui/              移动端 Vue 3 + Vite UI 源码（构建输出至 mobile/ui/）
mobile/                 移动 Web/PWA 与 WebView 核心运行时
android/                Android 正式壳工程（原生 WebSocket/HTTP 桥、Keystore、保活唤醒）
mobile-gateway/         Cloudflare Pages 边缘转发网关
docs/                   部署指南、Mod SDK 手册、协议规范与工程归档
scripts/                统一 CLI 脚手架（cfw.mjs）与全套自动化验收测试/回归门禁
```

---

## 文档导航 / Documentation

- **部署与运维**：[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) · [docs/release-ops.md](docs/release-ops.md)（发版签名、固定校验与故障恢复手册） · [server/ENVIRONMENTS.md](server/ENVIRONMENTS.md)
- **Mod 插件开发 SDK**：[docs/MOD_DEVELOPMENT.md](docs/MOD_DEVELOPMENT.md) · [server/mods-example/hello-mod](server/mods-example/hello-mod/index.mjs)
- **安全与隐私披露**：[SECURITY.md](SECURITY.md) · [docs/protocol-schema.md](docs/protocol-schema.md) · [docs/rate-limits.md](docs/rate-limits.md)
- **开源贡献指南**：[CONTRIBUTING.md](CONTRIBUTING.md) · [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
- **工程规范与自动化门禁**：[AGENTS.md](AGENTS.md) · [docs/ENVIRONMENTS.md](docs/ENVIRONMENTS.md)

---

## 开源协议 / License

本项目采用 **[GNU Affero General Public License v3.0 (AGPL-3.0)](LICENSE)** 协议开源。任何基于本服务端代码修改并对外提供网络服务的部署，均须同步公开对应源码，以保障端到端隐私聊天生态的透明与可验证性。
