# 自建服务器部署指南

chat for world 的服务端是 Cloudflare Workers + 三个 Durable Objects（名字注册表 / 信令 / 加密中继）。任何人都可以部署自己的实例——客户端内置官方默认地址，也可以在「设置 → 服务器」里填入自建地址。

## 前置条件

- 一个 Cloudflare 账号（免费版即可，Workers 免费额度对个人/小圈子绰绰有余）
- Node.js 18+

## 部署步骤

```bash
# 1. 进入服务端目录，安装依赖
cd server
npm install

# 2. 登录 Cloudflare（IPv4 回调，避免 Windows localhost IPv6 问题）
npm run login

# 3. 部署（首次会自动创建 Durable Objects）
npx wrangler deploy
```

项目脚本会把 Wrangler 授权缓存放在 `server/.wrangler-auth/`，不会读取旧的全局 OAuth 缓存。若 CLI 仍无法打开 OAuth 页面，也可以在本机 PowerShell 会话中临时设置 Cloudflare API Token（不要写入脚本、仓库或聊天记录），再执行 `./deploy.ps1`：

```powershell
$env:CLOUDFLARE_API_TOKEN = '<在本机粘贴令牌>'
./deploy.ps1
Remove-Item Env:CLOUDFLARE_API_TOKEN
```

部署完成后 wrangler 会输出实例地址，形如：

```
https://chat-for-world-server.<你的子域>.workers.dev
```

## 客户端接入自建实例

打开客户端 → 底部身份栏齿轮「设置 → 服务器 → 添加」→ 填入 `wss://chat-for-world-server.<你的子域>.workers.dev` → 点「连接」。

注意事项：

- 切换服务器后需要在**新服务器上重新自举**（每个服务器的名字注册表相互独立）
- 你的身份（昵称/验证码/标记 key/聊天记录/空间）都在本地，不随服务器切换改变
- 消息在服务器之间不漫游——好友必须与你接入同一个服务器才能互相搜索到

## 服务器能看到什么

| 可见 | 不可见 |
|---|---|
| 昵称、公钥、在线状态、握手元数据 | 消息内容（端到端加密） |
| 验证码的加盐哈希（非明文） | 聊天记录、个人空间内容 |
| 过路密文（中继兜底时） | 私钥、验证码明文 |

## 运维备忘

- 本地开发：`npm run dev`（wrangler dev，http://127.0.0.1:8787）
- Windows 下停止 wrangler 后 workerd 子进程可能残留占用端口——`taskkill /F /IM workerd.exe` 或按 netstat 找 PID 清理
- 数据保留：Durable Objects 的 KV 随实例存在；删除实例即删除全部注册数据

## 升级

```bash
cd server && git pull && npm install && npx wrangler deploy
```

客户端与服务器协议版本独立演进；破坏性变更会在 release note 中标注最低客户端版本。
