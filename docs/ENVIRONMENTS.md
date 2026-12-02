# Cloudflare 环境边界

项目使用三个独立 Worker 名称隔离 Durable Object 命名空间：

| 环境 | Wrangler 参数 | Worker 名称 | 用途 |
| --- | --- | --- | --- |
| dev | `--env dev` | `chat-for-world-server-dev` | 本机与开发联调 |
| staging | `--env staging` | `chat-for-world-server-staging` | 发布前验收与双设备测试 |
| production | `--env production` | `chat-for-world-server` | 正式服务 |

## 部署规则

- `npm run deploy` 和 `npm run deploy:dev` 只部署 dev，并显式使用 `server/wrangler.toml`（仓库根目录的移动网关 `wrangler.jsonc` 不会被误读）。
- 预发布使用 `npm run deploy:staging`；正式环境必须显式执行 `npm run deploy:production`。
- Windows 部署脚本默认 `-Environment dev`，只有显式指定 `-Environment production -WriteClientDefaults` 才允许回填客户端默认地址。
- Pages 移动网关必须为开发、预发布、正式项目分别设置 `CFW_ORIGIN`，不能把不同环境指向同一个 Worker。
- 账号、昵称和测试数据不得跨环境复用；清理操作只允许在明确的 dev/staging 命名空间执行。
- `/admin/reset` 仅用于开发/演示环境的全量清空，调用前必须确认当前 Worker 环境；生产环境不要把它当作日常清理入口。
- `/admin/prune` 默认 `dryRun`，只接受至少 180 天以前的 `before`，按 `lastSeen` 清理服务端登记和过期排队元数据；非生产环境实际执行必须带命名空间，或额外提供 `x-admin-confirm: prune-all`。
- 可用 `scripts/prune-test-data.ps1 -Api <地址> -AdminToken <令牌>` 先预览；加入 `-Apply` 才会执行。该脚本不接触任何客户端本地账本。

## 测试命名空间

端到端测试账号的昵称建议使用 `e2e-` 前缀，并在 dev/staging 环境执行命名空间清理。生产环境的长期账号不应复用测试昵称，也不应使用全量 reset。

Worker 代码和 Durable Object 类共享同一套源码，但每个环境的 Worker 名称不同，因此注册表、信令和中继状态不会互相读取。环境隔离不是权限边界的替代品，生产管理仍需单独的 Cloudflare 权限与审计。
