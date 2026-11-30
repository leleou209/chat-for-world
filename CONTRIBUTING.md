# Contributing to chat for world / 贡献指南

感谢你对 **chat for world** 的兴趣！本项目以 **GNU AGPL-3.0** 协议开源，致力于提供端到端加密、可自建、双底座（Linux Node.js + Cloudflare Workers）兼容的隐私通信基础设施。

Thank you for your interest in contributing to **chat for world**! This project is open-sourced under **GNU AGPL-3.0**, building an end-to-end encrypted, self-hostable messaging platform that runs identically on both **Linux Node.js** and **Cloudflare Workers**.

---

## 1. 核心架构红线 / Core Architecture Invariants

在提交任何 PR 之前，请务必熟悉并遵守以下架构硬约束（CI 门禁会自动校验）：

Before opening a pull request, please ensure your changes strictly preserve these invariants (enforced by CI):

### 1.1 术语与拓扑边界：`多核服务器` vs `服务器集群` / Multi-Core Server vs Server Cluster

| 概念 / Concept | 架构定位 / Role | 边界红线 / Hard Rules |
| --- | --- | --- |
| **多核服务器（集群大服）**<br>Multi-Core Server | 单一运营者的 `1 Center + N 子核`（`root` / `hub` / `leaf`），经由 `/admin/topology/*` 与 `/cluster/*` 内部纳管 | • 内部**没有友邻（peer）**<br>• 同级子核互不直连（`allowLeafShortcut: false`），跨核统一走骨干共用高速路（Backbone Shared Highway）<br>• 子核（`CFW_ROLE=worker`）严禁暴露 `/admin/*`、`/console`、`/federation/*`（恒返回 `404`） |
| **服务器集群**<br>Server Cluster | 多个独立服务器（单核服 + 作为统一外联实体的多核大服）通过各自 Center 边界出口经 `/federation/*` 互联 | • 1v1 友邻（`peer`）与多上联大服（`upstream`）仅存在于此<br>• 0 活跃友邻时默认静默孤岛模式（`island`，零 gossip、零开销）<br>• 严格遵守 **Valley-Free 无中转铁律**：控制面绝不把上联 A 的路由宣告给上联 B；数据面拒绝从上联到上联的过路转发（`403 valley-free-no-transit`） |

> 术语门禁提醒：`路由号`（6→n+6 位公开路由地址）与 `身份码`（12 位私密登录凭证 `CFW…`）在文档与代码中严格区分，提交前必须通过 `node scripts/check-terminology.mjs`。

### 1.2 服务端零明文铁律 / Zero-Plaintext Server Invariant

- 消息、附件与通话内容在客户端使用 **X25519 + AES-256-GCM** 端到端加密；服务器仅接触密文信封、路由元数据与加盐哈希。
- 严禁在服务端记录或持久化用户私钥、恢复密码、登录凭证（`credentialCode`）或聊天明文。
- `offline-mailbox` 必须拒绝携带 `plaintext`/`text` 的请求；`ai-bot` 在群聊中必须强制显式 `@Bot` 触发（`explicitTrigger: true`），严禁静默旁听。
- 云端工作区严格保持**零 P2P IP 泄露红线**（参见 [SECURITY.md](SECURITY.md)）。

### 1.3 双底座零 `node:` 静态依赖 / Zero `node:` Imports in `server/src/*`

- **`server/src/*.js` 与 `server/src/mods/*.js` 严禁出现任何 `node:*` 导入（如 `node:fs`、`node:crypto`、`node:http`）**。
- 所有共享服务端核心与内置模块必须只依赖 Web Standard API（`Request` / `Response` / `Headers` / `URL` / Web Crypto `crypto.subtle`），确保能直接被 Cloudflare Wrangler 打包运行。
- Linux 专属能力（持久化文件存储、本地磁盘加密 Blob、RFC 6455 WebSocket 升级、本地 `mods/` 目录热重载）只能编写在 `server/node-*.mjs` 中，并通过 `env` 适配器注入。

### 1.4 内置控制台同步 / Built-in Console Sync

- 内置中心 Web 控制台源码位于 `admin-console/index.html`。
- 修改控制台后，必须运行 `node scripts/sync-console-html.mjs` 生成 `server/src/console-html.js`。
- 控制台严禁硬编码测试令牌，且只能使用 `sessionStorage`（禁止 `localStorage` 持久化管理员令牌）。

---

## 2. 本地开发与验证命令 / Local Development & Verification

需要 **Node.js 22+**（服务端运行与自动化测试均零第三方运行时依赖）。

Requires **Node.js 22+** (zero third-party runtime dependencies for the Linux server and core test matrix).

```bash
# 1. 服务端语法检查 / Syntax checks
node --check server/node-server.mjs
node --check server/node-storage.mjs
node --check server/node-mod-loader.mjs
for f in server/src/*.js server/src/mods/*.js server/mods-example/hello-mod/index.mjs; do
  node --check "$f"
done

# 2. 检查控制台是否与 console-html.js 同步 / Verify built-in console sync
node scripts/sync-console-html.mjs --check

# 3. 检查 server/src 零 node: 导入 / Verify zero node: imports in CF-shared source
node -e "
  const fs = require('node:fs'), path = require('node:path');
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? walk(path.join(d, e.name)) : (e.name.endsWith('.js') ? [path.join(d, e.name)] : [])
  );
  const bad = [];
  for (const f of walk('server/src')) {
    const src = fs.readFileSync(f, 'utf8');
    if (/(?:from\s+|import\s*\(\s*|require\s*\(\s*)['\"]node:|^\s*import\s+['\"]node:/m.test(src)) bad.push(f);
  }
  if (bad.length) { console.error('Forbidden node: imports in:', bad); process.exit(1); }
  console.log('OK: zero node: imports in server/src/**');
"

# 4. 运行核心自动化测试矩阵 / Run the automated test matrix
node scripts/test-mod-platform-and-routing.mjs
node scripts/test-plugins-e2e.mjs
node scripts/test-cluster-topology.mjs
node scripts/test-trust-wall.mjs
node scripts/check-resilience.mjs
node scripts/check-terminology.mjs
node scripts/test-mux-transport.mjs
node scripts/test-symmetric-protocol.mjs
# 若存在 Phase 1 Mod 测试套件 / If Phase 1 mod test suite is present:
test -f scripts/test-phase1-mods.mjs && node scripts/test-phase1-mods.mjs
```

本地启动一台单核开发服 / Start a local standalone Linux server:

```bash
cp server/cfw.env.example server/cfw.env
# 按需编辑 server/cfw.env（首次启动若未填密钥会自动生成并写入 DATA_DIR/secrets.json）
node server/node-server.mjs
# 健康检查：curl http://127.0.0.1:8787/health
# 管理控制台：http://127.0.0.1:8787/console
```

---

## 3. 编写与贡献 Mod / Mod Contribution Guide

如果你想为 **chat for world** 开发新的扩展模块（内置 Level 2 Mod、Linux 本地热重载 Mod 或 Cloudflare 零重部署 Remote Interface Mod），请先完整阅读：

- **[Mod 开发手册 / Mod Development Guide](docs/MOD_DEVELOPMENT.md)**

贡献 Mod 的基本原则 / Guidelines for Mod PRs:

1. 遵循 `ModContract v1`（`contractVersion: 1`，规范的 `id`、`visibility: 'public' | 'server-only'`、`trustLevel: 'green' | 'yellow'` 及清晰的 `yellowReason`）。
2. 内置模块（`server/src/mods/*.js`）严禁导入 `node:*`，且必须通过沙箱化的 `ctx` API 读写状态。
3. 任何会接触用户离开端到端加密域的数据、在服务端持久化密文/元数据、或转发外部端点的模块，必须如实标注 `trustLevel: 'yellow'` 并说明原因，接受大服评分墙（Trust Wall）透明披露。
4. 为你的 Mod 补充自动化测试（覆盖正常路径、越权/非法输入负向路径与故障隔离）。

---

## 4. Pull Request 检查清单 / PR Checklist

提交 PR 前请确认以下条目 / Please verify before submitting a PR:

- [ ] **隐私与密钥零泄露**：不包含真实服务器 IP、个人 Cloudflare `account_id`、私有子域、密钥/令牌或本机绝对路径。
- [ ] **架构红线未破坏**：遵守 `多核服务器` vs `服务器集群` 边界、零明文服务端铁律与 `server/src/**` 零 `node:` 导入。
- [ ] **控制台已同步**：若修改了 `admin-console/index.html`，已运行 `node scripts/sync-console-html.mjs` 并一并提交 `server/src/console-html.js`。
- [ ] **自动化测试全绿**：上述 CI 矩阵与术语门禁（`scripts/check-terminology.mjs`）全部通过。
- [ ] **文档已同步**：如新增环境变量、路由或 Mod 字段，已同步更新 `server/cfw.env.example`、`server/wrangler.toml.example` 或 `docs/`。
- [ ] **协议同意**：你的贡献将以本仓库相同的 **GNU AGPL-3.0** 协议发布，并遵守 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。

---

## 5. 安全漏洞报告 / Reporting Security Issues

请勿通过公开 Issue 或 PR 披露未修复的安全漏洞。请遵循 [SECURITY.md](SECURITY.md) 通过 GitHub Security Advisories 进行私密报告。
