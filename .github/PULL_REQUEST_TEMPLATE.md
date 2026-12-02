## 概述 / Summary
<!-- 一两句话说明这个 PR 做了什么、为什么需要它。 -->
<!-- One or two sentences: what this PR does and why it is needed. -->

## 变更类型 / Change Type
- [ ] 新功能 / Feature
- [ ] 缺陷修复 / Bug fix
- [ ] 文档 / Documentation
- [ ] 重构 / Refactor
- [ ] Mod 或双端共享模块 / Mod or shared module

## 验证 / Verification
- [ ] 本地已通过 `npm run check`（紧急修复至少通过 `npm run check:fast`）
- [ ] 已在真实端到端场景验证，并附截图或可复现步骤说明
- [ ] 未破坏双底座红线：`server/src/**` 零 `node:*` 导入，Linux Node 与 Cloudflare Workers 行为一致
- [ ] 未破坏零明文/零持久化边界：服务端不留存聊天明文、文件与私钥；`/app` 未使用 `document.cookie` / `localStorage` / `indexedDB`
- [ ] 若修改 `admin-console/index.html`，已运行 `npm run sync` 并一并提交 `server/src/console-html.js`
- [ ] 若修改 `shared/*.js`，已运行 `npm run sync`，未手改任何同步副本
- [ ] 无个人现网 IP、账号 ID、私有域名、密钥或本机绝对路径泄露

## 架构边界确认 / Architecture Boundaries
- [ ] 遵守 `多核服务器` vs `服务器集群` 边界（`CFW_ROLE=worker` 子核恒对 `/console`、`/admin`、`/federation` 返回 `404`）
- [ ] 术语一致：公开 `路由号` 与私密 `credentialCode` 未混用（`node scripts/check-terminology.mjs` 通过）

## 备注 / Notes
<!-- 依赖、迁移步骤、已知残留问题或需要 reviewer 重点关注的地方。 -->
