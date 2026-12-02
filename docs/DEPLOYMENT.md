# Self-Hosting & Topology Deployment Guide

This guide walks through deploying **chat for world** in four progressively larger topologies — all from the exact same codebase, with **zero plaintext message storage** on the server:

1. **Single-Core Linux Server** (Docker Compose or bare `systemd`)
2. **Cloudflare Workers Zero-Cost Deployment** (Standalone Center or Multi-Core Leaf)
3. **Multi-Core Server (`多核服务器`)** — Single-operator `1 Center + N Sub-Cores` with Backbone Shared Highway
4. **Server Cluster (`服务器集群`)** — Independent servers interconnecting via 1v1 Peer Handshake & Multi-Upstream Valley-Free Routing

> **Architecture Boundary Reminder**
> - **Multi-Core Server (`多核服务器`)**: Owned by **one** operator (`1 Center + N Worker Sub-Cores`). Managed via `/admin/topology/*` and `/cluster/*`. **No peers internally**; sibling sub-cores never shortcut directly (`allowLeafShortcut: false`).
> - **Server Cluster (`服务器集群`)**: **Independent** servers (single-core servers and multi-core servers acting as unified edge entities) linking their Centers via `/federation/*`. Default mode is silent zero-overhead **Island Mode** until you explicitly add a peer or upstream.

---

## 1. Single-Core Linux Server

The Linux micro-server (`server/node-server.mjs`) runs on **Node.js 22+** with **zero third-party npm runtime dependencies**. It natively serves HTTP, RFC 6455 WebSockets (`/signal/ws`, `/relay/ws`, `/mux/ws`), persistent crash-safe Durable Object storage, the built-in Web Console (`/console`), and live hot-reloadable Linux Mods.

### Option A: Docker Compose (Recommended Turnkey Stack)

#### Step 1: Prepare your environment file

```bash
git clone <your-repo-url> chat-for-world
cd chat-for-world

cp server/cfw.env.example server/cfw.env
chmod 600 server/cfw.env

# 或用项目脚手架一键初始化（自动填入强随机密钥、权限 0600；已存在则拒绝覆盖，--force 替换）：
npm run init:env
```

Generate strong random secrets and fill them into `server/cfw.env`:

```bash
openssl rand -hex 24  # -> ADMIN_RESET_TOKEN
openssl rand -hex 32  # -> SESSION_SECRET
openssl rand -hex 32  # -> CLUSTER_INTERNAL_TOKEN
```

Minimum fields to update in `server/cfw.env`:

```dotenv
CFW_ENV=production
CFW_NODE_ID=my-home-server
CFW_NODE_NAME=My Private Chat Server
CFW_PUBLIC_URL=https://chat.example.com
ADMIN_RESET_TOKEN=<generated-hex-24>
SESSION_SECRET=<generated-hex-32>
CLUSTER_INTERNAL_TOKEN=<generated-hex-32>
```

#### Step 2: Launch the stack

```bash
# Mode 1: Server only (listens on 127.0.0.1:8787 — ideal behind an existing Nginx/Caddy)
docker compose up -d --build

# Mode 2: Server + Automatic HTTPS via Caddy (requires DNS A/AAAA record for CFW_DOMAIN -> your VPS)
CFW_DOMAIN=chat.example.com docker compose --profile https up -d --build

# Mode 0 (recommended): pull the official GHCR prebuilt image and start
#   image defaults to ghcr.io/leleou209/chat-for-world-server:latest (override with CFW_IMAGE)
docker compose pull && docker compose up -d

# Mode 3: Server + Automatic HTTPS + Self-Hosted coturn TURN Relay (for symmetric NAT / 4G CGNAT calls)
CFW_DOMAIN=chat.example.com \
TURN_SECRET=<same-secret-as-in-cfw.env> \
TURN_REALM=turn.example.com \
  docker compose --profile https --profile turn up -d --build

# Mode 4: local source build (dev/self-test). The overlay only replaces the cfw-server
#   image source; ports/volumes/Caddy/TURN profiles still inherit docker-compose.yml.
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
```

> If you enable the `turn` profile, also set `TURN_URLS` and the matching `TURN_SECRET` inside `server/cfw.env`:
> ```dotenv
> TURN_URLS=turn:turn.example.com:3478?transport=udp,turn:turn.example.com:3478?transport=tcp,turns:turn.example.com:5349?transport=tcp
> TURN_SECRET=<same-secret>
> ```

#### Step 3: Verify health & open the Web Console

```bash
curl -sS http://127.0.0.1:8787/health
```

Open `https://chat.example.com/console` in your browser and sign in with `ADMIN_RESET_TOKEN` (stored in `sessionStorage` only, never `localStorage`).

---

### Option B: Bare Linux + `systemd`

1. Install **Node.js 22 LTS** on Ubuntu/Debian/Rocky Linux.
2. Deploy server files into `/opt/cfw-server`:
   ```bash
   sudo useradd --system --home /opt/cfw-server --shell /usr/sbin/nologin cfw
   sudo mkdir -p /opt/cfw-server/data/mods
   sudo cp -r server/package.json server/node-server.mjs server/node-storage.mjs \
              server/node-mod-loader.mjs server/src server/mods-example /opt/cfw-server/
   sudo cp server/cfw.env.example /opt/cfw-server/cfw.env
   sudo chmod 600 /opt/cfw-server/cfw.env
   sudo chown -R cfw:cfw /opt/cfw-server
   ```
3. Edit `/opt/cfw-server/cfw.env` (set `DATA_DIR=/opt/cfw-server/data`, `CFW_MODS_DIR=/opt/cfw-server/data/mods`, `CFW_PUBLIC_URL`, and strong random tokens).
4. Install and start the unit file from `server/systemd/cfw-server.service` (recommended: add `User=cfw` and `Group=cfw` under `[Service]`):
   ```bash
   sudo cp server/systemd/cfw-server.service /etc/systemd/system/cfw-server.service
   sudo systemctl daemon-reload
   sudo systemctl enable --now cfw-server
   sudo journalctl -u cfw-server -f
   ```
5. Put a TLS reverse proxy in front of `127.0.0.1:8787`:
   - **Caddy** (`/etc/caddy/Caddyfile`):
     ```caddyfile
     chat.example.com {
       reverse_proxy 127.0.0.1:8787 {
         flush_interval -1
       }
     }
     ```
   - **Nginx** (ensure WebSocket `Upgrade` / `Connection` headers and long read timeouts are enabled for `/signal/ws`, `/relay/ws`, and `/mux/ws`):
     ```nginx
     location / {
       proxy_pass http://127.0.0.1:8787;
       proxy_http_version 1.1;
       proxy_set_header Upgrade $http_upgrade;
       proxy_set_header Connection "upgrade";
       proxy_set_header Host $host;
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
       proxy_read_timeout 3600s;
     }
     ```
   *(Because the proxy connects from `127.0.0.1`, `node-server.mjs` automatically trusts `X-Forwarded-For` / `X-Real-IP` for accurate rate-limiting.)*

---

## 2. Cloudflare Workers Zero-Cost Deployment

The exact same `server/src/worker.js` and 6 SQLite-backed Durable Objects (`RegistryDO`, `SignalDO`, `RelayDO`, `AdminDO`, `NickIndexDO`, `AliasDO`) deploy natively to Cloudflare Workers free/paid tiers.

### 2.1 Standalone Center Mode (`--env production`)

```bash
cd server
npm install

# 1. Create your local config from the clean open-source template (do NOT commit personal URLs!)
cp wrangler.toml.example wrangler.toml
# Edit [env.production] name, CFW_NODE_ID, and CFW_PUBLIC_URL in wrangler.toml

# 2. Authenticate Wrangler with your own Cloudflare account
npx wrangler login
# (On Windows with IPv6 localhost callback issues, use: npm run login)

# 3. Inject required secrets (stored encrypted in Cloudflare, never in wrangler.toml)
npx wrangler secret put SESSION_SECRET    --config wrangler.toml --env production
npx wrangler secret put ADMIN_RESET_TOKEN --config wrangler.toml --env production

# Optional secrets (only if using Multi-Core, Federation, TURN, AI, or Email Gate):
# npx wrangler secret put CLUSTER_INTERNAL_TOKEN --config wrangler.toml --env production
# npx wrangler secret put FEDERATION_SECRET      --config wrangler.toml --env production
# npx wrangler secret put CF_CALLS_TURN_TOKEN_ID  --config wrangler.toml --env production
# npx wrangler secret put CF_CALLS_TURN_API_TOKEN --config wrangler.toml --env production

# 4. Deploy Worker + apply v1..v4 SQLite Durable Object migrations
npx wrangler deploy --config wrangler.toml --env production
```

Verify your live deployment:

```bash
curl -sS https://chat-for-world-server.<your-subdomain>.workers.dev/health
```

- Open `https://chat-for-world-server.<your-subdomain>.workers.dev/console` to manage shards, built-in plugins, and zero-redeploy Remote Interface Mods.
- **Optional R2 & Workers AI:** Uncomment `[[env.production.r2_buckets]]` (`CLOUD_DRIVE_R2`) and `[env.production.ai]` (`AI`) in `server/wrangler.toml` to back `cloud-drive` and `ai-bot` natively on Cloudflare.
- **Optional Cloudflare Calls TURN:** Inject `CF_CALLS_TURN_TOKEN_ID` and `CF_CALLS_TURN_API_TOKEN` so `media-relay` issues short-lived global TURN credentials automatically.

### 2.2 Multi-Core Leaf Worker Mode (`--env leaf`)

You can attach a zero-cost Cloudflare Worker as a global edge **Leaf Sub-Core** (`CFW_ROLE="worker"`) under a Linux or Cloudflare Center node:

1. In `server/wrangler.toml`, configure `[env.leaf.vars]`:
   - `CFW_ROLE = "worker"`
   - `CFW_TIER = "leaf"`
   - `CFW_SELF_RANK = "2"` (unique rank inside your Multi-Core Server)
   - `CFW_PARENT_RANK = "1"`
   - `CFW_PARENT_URL = "https://center.example.com"`
   - `CFW_MODULES = ""`
2. Inject the **same** `SESSION_SECRET` and `CLUSTER_INTERNAL_TOKEN` as your Center:
   ```bash
   npx wrangler secret put SESSION_SECRET         --config wrangler.toml --env leaf
   npx wrangler secret put CLUSTER_INTERNAL_TOKEN --config wrangler.toml --env leaf
   npx wrangler deploy --config wrangler.toml --env leaf
   ```
3. Confirm strict Worker isolation:
   - `GET /health` returns `"role": "worker"`, `"serverRoleType": "multi-core-subcore"`.
   - `GET /console`, `GET /admin/mods`, and `GET /federation/peers` **all return `404`**.

---

## 3. Multi-Core Server (`多核服务器`) & Backbone Shared Highway Setup

A **Multi-Core Server** scales one logical chat server across multiple Linux machines and/or Cloudflare Workers under a single administrator, using a strict tree-first **Backbone Shared Highway**.

```text
                ┌──────────────────────────┐
                │ Rank 1 · Root Center     │  CFW_ROLE=center, CFW_TIER=root
                │ (sg-center.example.com)  │  /console, /admin/topology/*, /federation/*
                └───────┬──────────┬───────┘
        vpc-internal /  │          │  \ bgp-express (internalEndpoint preferred,
        backbone edge   │          │   \ auto-fallback to publicEndpoint)
          ┌─────────────▼──┐    ┌──▼─────────────┐
          │ Rank 2 · Hub   │    │ Rank 3 · Leaf  │  CFW_ROLE=worker
          │ (eu-hub)       │    │ (cf-edge-leaf) │  /admin/* & /federation/* = 404
          └───────┬────────┘    └────────────────┘
                  │ tree edge (NO leaf-to-leaf shortcut!)
          ┌───────▼────────┐
          │ Rank 4 · Leaf  │  CFW_ROLE=worker, parentRank=2
          │ (uk-leaf)      │
          └────────────────┘
```

### Step 1: Provision Center + Worker Sub-Cores with Shared Secrets

- **All cores** in the same Multi-Core Server MUST share the same `SESSION_SECRET` and `CLUSTER_INTERNAL_TOKEN`.
- Only **Rank 1 (Center)** runs `CFW_ROLE=center`. Every sub-core runs `CFW_ROLE=worker` with a distinct `CFW_SELF_RANK` (`2`, `3`, `4`, …).

### Step 2: Register Nodes & Backbone Links on Center

You can perform all steps visually in **`https://center.example.com/console` → Topology tab**, or via API:

```bash
CENTER="https://center.example.com"
ADMIN_HDR="x-admin-token: $ADMIN_RESET_TOKEN"

# 1. Register Root Center (Rank 1)
curl -sS -X POST "$CENTER/admin/topology/node" \
  -H "$ADMIN_HDR" -H "content-type: application/json" \
  -d '{
    "rank": 1,
    "nodeId": "sg-root",
    "label": "SG Root Center",
    "kind": "local",
    "tier": "root",
    "region": "sg",
    "publicEndpoint": "https://center.example.com",
    "internalEndpoint": "http://10.0.1.10:8787"
  }'

# 2. Mount Regional Hub Sub-Core (Rank 2, remote Linux node with VPC internal link)
curl -sS -X POST "$CENTER/admin/topology/node" \
  -H "$ADMIN_HDR" -H "content-type: application/json" \
  -d '{
    "rank": 2,
    "nodeId": "eu-hub",
    "label": "EU Backbone Hub",
    "kind": "remote",
    "tier": "hub",
    "region": "eu",
    "parentRank": 1,
    "publicEndpoint": "https://eu-hub.example.com",
    "internalEndpoint": "http://10.0.2.20:8787"
  }'

# 3. Mount Leaf Sub-Core (Rank 3, e.g. Cloudflare Worker Leaf under Root)
curl -sS -X POST "$CENTER/admin/topology/node" \
  -H "$ADMIN_HDR" -H "content-type: application/json" \
  -d '{
    "rank": 3,
    "nodeId": "cf-leaf-3",
    "label": "CF Global Leaf",
    "kind": "remote",
    "tier": "leaf",
    "region": "cf-global",
    "parentRank": 1,
    "publicEndpoint": "https://chat-for-world-leaf-3.your-subdomain.workers.dev"
  }'

# 4. Declare explicit Backbone Highway edge between Root (1) and Hub (2)
curl -sS -X POST "$CENTER/admin/topology/edge" \
  -H "$ADMIN_HDR" -H "content-type: application/json" \
  -d '{"from": 1, "to": 2, "kind": "vpc-internal", "bidirectional": true}'
```

### Step 3: Enforce Policy, Probe & Sync Routing Tables

```bash
# Confirm default strict tree-first & no-leaf-shortcut policy
curl -sS -X POST "$CENTER/admin/topology/policy" \
  -H "$ADMIN_HDR" -H "content-type: application/json" \
  -d '{
    "mode": "tree-first",
    "strictTopology": true,
    "allowLeafShortcut": false,
    "preferInternalLink": true
  }'

# Probe all remote sub-cores (/cluster/ping) and push compiled next-hop tables (/cluster/topology/sync)
curl -sS -X POST "$CENTER/admin/topology/probe" \
  -H "$ADMIN_HDR" -H "content-type: application/json" \
  -d '{}'

# Preview the exact computed highway path between any two ranks
curl -sS -X POST "$CENTER/admin/topology/route-preview" \
  -H "$ADMIN_HDR" -H "content-type: application/json" \
  -d '{"fromRank": 3, "toRank": 2}'
```

- **Dual-Link Failover:** Cross-core hops try `internalEndpoint` first (VPC/BGP private link) and automatically fall back to the same hop's `publicEndpoint` without breaking topology hop order.
- **≥10-Core Trust Wall Eligibility:** Once `CFW_CORES >= 10` (or `effectiveCores >= 10` / `CFW_UNIT_TYPE=cf-cluster`), you may add `trust-wall` to `CFW_MODULES` to operate as a federated Trust Wall authority.

---

## 4. Server Cluster (`服务器集群`): 1v1 Peer Handshake & Multi-Upstream Valley-Free Setup

By default, every Center server starts in **Silent Island Mode** (`cluster.mode: "island"`, `peerCount: 0`, zero background gossip). You can connect independent servers into a **Server Cluster** at any time without restarting.

### 4.1 Direct 1v1 Peer-to-Peer Handshake (Gray-Zone Mesh)

Any two independent servers (even single-core servers with **zero** big servers) can form a mutual 1v1 peer link:

```bash
# On Server A (Center), initiate a 1v1 mutual handshake with Server B:
curl -sS -X POST https://server-a.example.com/federation/handshake/request \
  -H "x-admin-token: $SERVER_A_ADMIN_TOKEN" \
  -H "content-type: application/json" \
  -d '{
    "peerId": "server-b",
    "endpoint": "https://server-b.example.org",
    "role": "peer",
    "myEndpoint": "https://server-a.example.com"
  }'
```

- Both servers must agree on the federation token (`FEDERATION_SECRET`, or fallback `ADMIN_RESET_TOKEN` if unset).
- If Server B sets `CFW_AUTO_ACCEPT_HANDSHAKE=0`, the incoming request returns `202 pending` until Server B's admin explicitly approves it via `POST /federation/peers` (`enabled: true`).
- Trigger distance-vector route exchange across neighbors:
  ```bash
  curl -sS -X POST https://server-a.example.com/federation/sync-routes \
    -H "x-admin-token: $SERVER_A_ADMIN_TOKEN" -H "content-type: application/json" -d '{}'
  ```
- Inspect reachability & next hop:
  ```bash
  curl -sS "https://server-a.example.com/federation/routes?target=server-c" \
    -H "x-admin-token: $SERVER_A_ADMIN_TOKEN"
  ```

*(Cross-server messages sent via `POST /federation/send` remain end-to-end encrypted ciphertext across every intermediate hop.)*

### 4.2 Multi-Upstream Big-Core Attachment & Valley-Free Iron Law

A small server (e.g. a 1-core home node) can attach to **two or more** large multi-core servers simultaneously as `role: "upstream"` for high availability and automatic failover:

```bash
# Option A: Live registration via API (or /console -> Server Cluster tab)
curl -sS -X POST https://my-small-node.example.com/federation/peers \
  -H "x-admin-token: $ADMIN_RESET_TOKEN" -H "content-type: application/json" \
  -d '{"action":"upsert","peerId":"big-core-a","endpoint":"https://big-a.example.net","role":"upstream"}'

curl -sS -X POST https://my-small-node.example.com/federation/peers \
  -H "x-admin-token: $ADMIN_RESET_TOKEN" -H "content-type: application/json" \
  -d '{"action":"upsert","peerId":"big-core-b","endpoint":"https://big-b.example.net","role":"upstream"}'

# Option B: Declarative seed peers via CFW_PEERS environment variable
# CFW_PEERS=big-core-a=https://big-a.example.net#upstream,big-core-b=https://big-b.example.net#upstream
```

Once 2+ upstreams are active, `GET /health` reports `cluster.mode: "multi-upstream"` and `cluster.valleyFree: true`:

1. **Automatic Failover:** If `big-core-a` becomes unreachable, outbound cross-server messages automatically fail over to the backup next-hop via `big-core-b`.
2. **Valley-Free Control Plane:** Your small node **never** re-advertises routes learned from `big-core-a` to `big-core-b` (preventing your home bandwidth from turning into a transit bridge between big servers).
3. **Valley-Free Data Plane:** Even if an upstream attempts to force transit traffic from `big-core-a` → your node → `big-core-b`, `/federation/forward` rejects it with **`HTTP 403 valley-free-no-transit`** and increments `stats.droppedValleyFree`.

---

## 5. Production Operations & Security Checklist

- **Never commit secrets:** Keep `server/cfw.env`, `server/wrangler.toml`, and `DATA_DIR/secrets.json` outside Git.
- **Verify `CFW_ENV=production`:** Enforces mandatory `SESSION_SECRET`, HTTPS-only Remote Interface Mods, and the `x-admin-confirm: reset-production` guard on `/admin/reset`.
- **Firewall hygiene:**
  - Single-core / Center behind Caddy/Nginx: expose only TCP `80`/`443` publicly; keep `8787` bound to `127.0.0.1` (or internal VPC interface for Multi-Core `internalEndpoint`).
  - With coturn: open `3478/udp`, `3478/tcp`, `5349/tcp`, and your configured UDP relay port range (`49152–49200/udp`).
- **Routine hygiene & auditing:**
  - Inspect recent admin actions via `GET /admin/audit` (IPs are stored as truncated SHA-256 hashes only).
  - Preview and clean stale registrations (>180 days inactive) via `POST /admin/prune` (`dryRun: true` first) or enable the built-in `account-reaper` (`server-only`) Mod in `/console`.
  - Back up `$DATA_DIR` (Linux) regularly; `PersistentDOStorage` writes atomic `.bak` snapshots automatically on every flush and graceful `SIGTERM`.

### 5.1 Docker Backup / Verify / Rollback (copy-paste)

```bash
# Backup the data volume (compose project name defaults to the repo dir: chat-for-world)
docker compose stop cfw-server
docker run --rm -v chat-for-world_cfw_data:/data -v "$PWD/backup:/backup" alpine:3 \
  tar czf "/backup/cfw-data-$(date +%Y%m%d-%H%M%S).tar.gz" -C /data .
docker compose start cfw-server

# Verify archive integrity
sha256sum backup/cfw-data-*.tar.gz | tee backup/SHA256SUMS

# Rollback: stop the stack, restore the chosen archive, then start again
docker compose down
docker run --rm -v chat-for-world_cfw_data:/data -v "$PWD/backup:/backup" alpine:3 \
  sh -c 'rm -rf /data/* && tar xzf /backup/cfw-data-<timestamp>.tar.gz -C /data'
docker compose up -d
```

For bare **systemd**, swap the volume for a host directory (`DATA_DIR`, default `/opt/cfw-server/data`):

```bash
sudo systemctl stop cfw-server
sudo tar czf "/var/backups/cfw-data-$(date +%Y%m%d-%H%M%S).tar.gz" -C /opt/cfw-server/data .
sha256sum /var/backups/cfw-data-*.tar.gz | sudo tee /var/backups/SHA256SUMS
# Rollback: sudo systemctl stop cfw-server && rm -rf /opt/cfw-server/data/* \
#   && sudo tar xzf /var/backups/cfw-data-<timestamp>.tar.gz -C /opt/cfw-server/data \
#   && sudo systemctl start cfw-server
```

### 5.2 Reverse Proxy & Trusted Proxies (`CFW_TRUSTED_PROXIES`)

By default `server/node-server.mjs` trusts `X-Forwarded-For` / `X-Real-IP` only from loopback. Add your reverse-proxy egress networks so rate limiting and audit see real client IPs instead of the proxy IP:

```dotenv
# server/cfw.env or docker-compose environment
CFW_TRUSTED_PROXIES=127.0.0.1,::1,172.16.0.0/12,10.0.0.0/8
```

Keep the public listener bound to `127.0.0.1` (`CFW_BIND_HOST`) and terminate TLS at Caddy/Nginx as shown in Option B.

### 5.3 Prometheus Metrics Scrape

`GET /metrics` requires `METRICS_TOKEN` (falls back to `ADMIN_RESET_TOKEN`) via `Authorization: Bearer` or `x-admin-token`, and never exposes user privacy fields:

```yaml
scrape_configs:
  - job_name: chat-for-world
    static_configs:
      - targets: ['chat.example.com']
    metrics_path: /metrics
    authorization:
      credentials: <METRICS_TOKEN>
```
