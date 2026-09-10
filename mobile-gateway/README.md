# 移动端网关

`_worker.js` 是移动端访问官方 Cloudflare Worker 的 Pages 边缘网关。它代理 `/registry`、`/signal` 和 `/relay` 的 HTTP 请求，并对 WebSocket 升级响应（HTTP 101）直接透传，不能把该响应包装成普通 `Response`。

> 当前状态：**已写代码 + 局部验证**（已部署）。网关只解决移动网络入口兼容，不产生第二套账号或数据；“已写代码 / 局部验证 / 双设备通过 / 可发布”的统一定义见根目录 `plan.md`。双设备消息、文件和后台恢复仍由客户端 G2/G3 验收。

部署（需已完成 Wrangler 登录）：

```text
npx wrangler pages deploy . --project-name cfw-mobile-gateway --branch main
```

网关默认转发到正式 Worker。开发或预发布 Pages 项目必须设置 `CFW_ORIGIN` 环境变量，分别指向 `chat-for-world-server-dev` 或 `chat-for-world-server-staging` 的 workers.dev 地址，禁止用同一个网关混写三套数据。

生产地址：`https://cfw-mobile-gateway.pages.dev`
