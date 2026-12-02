# AGENTS.md

本项目唯一的工程约束与命令入口请阅读根目录 [`agent.md`](./agent.md)（30 秒速读）。

开工前务必遵守其中 6 条铁律：
1. `server/src/**` 严禁静态导入 `node:*`；
2. 服务端核心严禁留存明文聊天/文件/私钥；
3. 严守多核服务器与服务器集群边界；
4. 跨端共享逻辑统一改 `shared/*.js` 后运行 `npm run sync`，严禁手改副本；
5. `/console` 唯一真源为 `admin-console/index.html`，修改后运行 `npm run sync`，严禁手改 `server/src/console-html.js`；
6. 提交前必须通过 `npm run check`。
