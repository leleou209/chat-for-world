# Chat for World · 发版、签名固定与包校验运维手册（Release Operations Runbook）

> 本文档是 **Chat for World** 发版运维的单一权威操作规范。任何正式发版（`v*` / `mods-v*`）都必须严格按本文档与 `scripts/release-guard.mjs` 执行，彻底杜绝 **debug 包混发导致包名冲突**、**CI 延迟覆盖导致 SHA-256 不一致**、**未验签清单提前曝光** 以及 **未经实机试运行即仓促发版** 等生产事故。

---

## 0. 发版节奏与发布前终端工程组试运行铁律（最高优先级）

1. **禁止随改随发 / 禁止自动更新发版**：
   - 日常开发、修 Bug 与功能迭代只提交并推送到 `master`，**严禁**每改完一个小功能或修完一个问题就自动打 `v*` 标签发新 Release。
   - **每日单一发版窗口**：正式客户端版本 **每天仅在 18:00（晚 6 点）汇总发布 1 次**（除非发生阻断全网的 P0 安全事故并获用户显式放行）。
2. **发版前强制终端工程组多轮测试与试运行闭环**：
   - 任何涉及客户端/服务端/更新器的关键改动，在进入 18:00 发版窗口前，**必须**调度 **终端工程组（Terminal Grid：`小P` + `小C` + 实机/桌面试运行验收）** 执行至少 **2 轮闭环 QA**：
     - **第 1 轮（多路深挖 + 试运行报障）**：服务端/协议审计 + 客户端实机/真实进程试运行（桌面 Electron、移动 WebView/APK、空核评分板、加密核入服、国内网更新检查等），输出结构化 Bug 清单与优化意见；
     - **第 2 轮（定向修复 + 复跑回归 + 再试运行）**：修复全部 P0/P1 运行时 Bug 并落地高价值优化，工程组再次实机试运行并复测 `npm run check`，确认**零已知运行 Bug** 后才允许在 18:00 窗口打标签发版。

---

## 1. 永久固定身份与签名锚点（严禁私自轮换）

所有签名公钥与指纹均以仓库根目录 [`version.json`](../version.json) 为单一事实源，经 `npm run sync` 自动写入 [`shared/version.js`](../shared/version.js)，并由 [`scripts/release-guard.mjs`](../scripts/release-guard.mjs) 与 [`.github/workflows/release.yml`](../.github/workflows/release.yml) 强制校验：

| 锚点项 | 固定值 | 职责与不可变铁律 |
| :--- | :--- | :--- |
| **Android 正式包名（`applicationId`）** | `com.chatforworld.mobile` | 正式版唯一包名。`debug` 变体为 `com.chatforworld.mobile.debug`，**严禁出现在任何 GitHub Release 中** |
| **Android V2/V3 正式签名证书 SHA-256** | `d9c5c4003233a2c6788145a737c487437c9ce1e204b4321d7f53262d03f6f001` | 4096-bit RSA（10,000 天），保障 Android 用户终身无损覆盖升级、不丢本机密钥与聊天记录 |
| **Ed25519 更新清单公钥 ID（`releaseKeyId`）** | `cfw-release-v1` | 客户端内置公钥，用于对 `release-manifest.json` 验签 |
| **Ed25519 公钥（Raw Base64URL `x`）** | `2B-_0QoI7wYrnFaSYkZ9DCP-SgT7UaPcjfolrkT4iaA` | 写入 `version.json` / `shared/version.js`；离线私钥**绝不入库、绝不上云、绝不进 GitHub Secrets** |
| **桌面端应用 ID（`appId`）** | `world.chatfor.app` | 配合 `client/profiles.js` 锁定独立 `userData` 目录，防止升级路径漂移 |

### 密钥存放红线
1. **离线 Ed25519 私钥**：仅保存在发版操作员本机 `~/.cfw/release-signing-key.json`（仓库外）并做离线加密冷备，**禁止写入 Git、禁止上传 GitHub Secrets**。
2. **Android Release Keystore**：本机离线备份于 `~/.cfw/android-release.keystore`（本地 `android/keystore.properties` 已写入 `.gitignore`，**绝不可提交**）；CI 侧仅通过 GitHub Repository Secrets（`RELEASE_KEYSTORE_BASE64`、`RELEASE_KEYSTORE_PASSWORD`、`RELEASE_KEY_ALIAS`、`RELEASE_KEY_PASSWORD`）注入，且设置时必须用 `gh secret set ... --body` 避免 Windows 换行符 `\r\n` 污染。

---

## 2. 三轨资源分离模型

| 资源轨道 | Git 标签规则 | GitHub `Latest` 标记 | 对应流水线 / 脚本 | 产物说明 |
| :--- | :--- | :--- | :--- | :--- |
| **客户端与核心发布轨** | `v0.33`（3 位外部版本号） | **`Latest`（客户端自动更新唯一追踪）** | `.github/workflows/release.yml` + `npm run release:sign-github` | `app-release.apk`、`chat-for-world-setup-*.exe`、`chat-for-world-portable-*.exe`、`Chat.for.World-*-win.zip`、`chat-for-world-linux-*.AppImage`、`chat-for-world-linux-*.deb`、`SHA256SUMS.txt`、`release-manifest.json` |
| **独立 Mod 插件轨** | `mods-v1.0` | `make_latest: false`（**绝不抢占 Latest**） | `.github/workflows/release-mods.yml` + `npm run pack:mods` | 按单个 Mod 独立拆包（`.tar.gz` / `.zip`）、`mods-catalog.json`、`SHA256SUMS.txt` |
| **服务端运行轨** | 随 `v*` 同步发镜像 | GHCR 多架构镜像 + 源码自部署 | `docker-publish`（SLSA 溯源） / `npm run deploy:linux` | 支持完整 IM 核、加密核（`CFW_ACCESS_MODE=encrypted`）、空核挂件/评分板（`CFW_CORE_MODE=shell`） |

---

## 3. 历史事故复盘与结构性封堵

| 曾经踩过的坑 | 真实根因 | 现已落地的结构性防线 |
| :--- | :--- | :--- |
| **用户下载到 `app-debug.apk` 导致包名冲突** | 旧版 `release.yml` 同时构建并上传了 `app-debug.apk`，按字母序排在 `app-release.apk` 之前 | 1. `release.yml` **彻底移除 debug APK 构建与上传**，无正式签名密钥直接红灯阻断；<br>2. `scripts/cfw.mjs` 移除 debug 回退；<br>3. `release-guard.mjs` 一旦发现 `*debug*.apk` / `*unsigned*.apk` 直接失败 |
| **客户端内更新报 `SHA-256 不一致`** | GitHub Actions 故障延迟恢复后，自动把刚构建的新 `app-release.apk` 覆盖上传到了**已发布**的 Release，改变了 APK 字节哈希，而旧 `release-manifest.json` 仍指向此前哈希 | 1. `release.yml` 改为**仅发布 Draft（草稿）Release**（`draft: true`），绝不直接公开未签名版本，也不会偷偷覆盖已公开版本；<br>2. 离线签名命令 `npm run release:sign-github` **直接读取 GitHub 上最终托管资产的实时哈希与实测 APK 字节**来签发 `release-manifest.json` 与 `SHA256SUMS.txt`，再由草稿一次性提升为 `Latest` |
| **误用 Windows ZIP 与 NSIS 资产键错配** | 旧版 `release.yml` 在 Windows 只构建 `.zip`，而桌面更新器默认请求 `win-setup`（`.exe`） | `release.yml` Windows 矩阵显式构建 `--win nsis portable zip`，产物清单完整覆盖 `win-setup` / `win-portable` / `win-zip` |

---

## 4. 标准客户端发版 SOP（不可跳过任何一步）

### 第 1 步：本地全量门禁与版本号推进
```bash
# 1. 确保工作区干净并推进版本号（gen | feature | patch | internal）
npm run version:bump -- patch

# 2. 如有修改 mobile-ui/，重建移动端前端包
npm run build:mobile

# 3. 跑全量权威门禁（静态守卫 + 全部 E2E 套件必须 100% PASS）
npm run check
```

### 第 2 步：提交代码并推送 `v*` 标签触发 CI Draft 构建
```bash
git status --short   # 严查无 keystore.properties、无私钥、无临时文件
git add -A
git commit -m "feat(v0.XX): <release summary>"
git push origin master

git tag -a v0.XX -m "Release v0.XX"
git push origin v0.XX
```

### 第 3 步：等待 GitHub Actions `Release` 全绿生成 Draft Release
- CI 会依次完成：
  1. `docker-publish`（amd64 + arm64 + SLSA）
  2. `build-android`（**仅构建 `app-release.apk`**，并在 CI 内执行 `node scripts/release-guard.mjs verify-apk` 校验永久证书 `d9c5c4...03f6f001` 与包名 `com.chatforworld.mobile`）
  3. `build-desktop`（Windows NSIS/Portable/ZIP + Linux AppImage/DEB）
  4. `publish-release`（拦截任何 debug APK → 生成 `SHA256SUMS.txt` → 创建 **Draft Release**，此时用户不可见）

### 第 4 步：离线签发 Ed25519 清单并原子发布（固定包校验）
在保存有 `~/.cfw/release-signing-key.json` 的离线签名机执行：
```bash
npm run release:sign-github -- --tag v0.XX --publish \
  --notes "Chat for World v0.XX 中文更新说明" \
  --notes-en "Chat for World v0.XX English release notes"
```
该命令会自动完成以下 **固定校验活动**（任意一项失败立即中止且不会公开草稿）：
1. 校验 Release 资产列表 **零 `app-debug.apk` / 未签名 APK**；
2. 真实下载 Release 中的 `app-release.apk`，核验实际字节 SHA-256、使用 `apksigner` 核验永久证书 `d9c5c4...03f6f001`、使用 `aapt2` 核验包名 `com.chatforworld.mobile`；
3. 按 GitHub 实时托管资产生成统一的 `SHA256SUMS.txt` 与离线 Ed25519 签名的 `release-manifest.json` 并自验签；
4. 上传 `release-manifest.json` + `SHA256SUMS.txt`，将 Draft Release 一次性提升为公开 **`Latest`**；
5. 自动执行第 5 步的公开端到端审计。

### 第 5 步：发布后独立核验（随时可复跑）
```bash
# 标准 5 项固定核验（含真实下载 app-release.apk + 模拟老客户端无鉴权在线更新）
npm run release:verify -- --tag v0.XX

# 极端严格模式：把所有平台大安装包全部重新下载核对 SHA-256
npm run release:verify -- --tag v0.XX --download-all
```
**必须全部出现 `5/5 passed | 0 failed`**，才算正式发版完成：
1. `Zero debug/unsigned APK in release assets`
2. `release-manifest.json Ed25519 signature (pinned public key)`
3. `SHA256SUMS.txt <-> release-manifest.json <-> GitHub live digest parity`
4. `Real download byte verification & Android permanent signing cert pin`
5. `Live unauthenticated CFWUpdater.checkForUpdates() simulation`（覆盖 `android-apk`、`win-setup`、`linux-appimage`）

---

## 5. 独立 Mod 发版 SOP（`mods-v*`）

仅更新服务端 Mod 时，**不要推进客户端 `v*` 标签**，直接走独立 Mod 轨：
```bash
npm run check
npm run pack:mods -- --tag mods-v1.1
git tag -a mods-v1.1 -m "Mod Pack mods-v1.1"
git push origin mods-v1.1
```
`release-mods.yml` 固定 `make_latest: "false"`，不会影响客户端 `releases/latest` 的更新判断。

---

## 6. 故障应急预案（Playbook）

### 场景 A：GitHub Actions 出现全局故障（`githubstatus.com` 报 `Actions: major_outage`）
- **铁律：严禁「先本地发一个公开 Release，同时留着未执行的 CI 排队以后去覆盖同名 tag」！**
- 正确做法：
  1. 若必须应急发版，先取消/确认无排队中的同名 tag CI 运行，或在 GitHub Actions 恢复后**重新执行一次** `npm run release:sign-github -- --tag v0.XX --prune-debug`；
  2. 每次对 Release 做过任何资产增删或重传后，**必须立即重跑 `npm run release:sign-github -- --tag v0.XX`** 重新对齐 `release-manifest.json` + `SHA256SUMS.txt`，再跑 `npm run release:verify -- --tag v0.XX` 确认 `5/5 PASS`。

### 场景 B：用户反馈 Android 安装失败 / 签名冲突 / SHA-256 不一致
1. 先跑 `npm run release:verify -- --tag v<latest>`：
   - 若脚本报错，立即按场景 A 执行 `npm run release:sign-github -- --tag v<latest> --prune-debug` 修复线上清单。
   - 若脚本 `5/5 PASS`，则 99% 是用户此前安装了旧 `app-debug.apk`（`com.chatforworld.mobile.debug`）或 `v0.31` 及更早的临时调试签名包：引导用户在旧版内导出 `.cfwbackup.json` → 卸载旧包 → 安装最新 `app-release.apk` → 导入迁移包即可无损恢复。
