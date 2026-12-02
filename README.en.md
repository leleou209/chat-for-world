# 🐳 Chat for World

> **Ultra-lightweight server → unlimited servers & isolated identities → emergent cross-server cluster protocols & hot-composable Mods.**
>
> A local-first, end-to-end encrypted, hot-pluggable messaging platform: Linux Node 22+ / Cloudflare Workers · Windows / Android / ephemeral Web App.

[![License: AGPL v3](https://img.shields.io/badge/License-AGPLv3-blue.svg)](LICENSE)
[![CI](https://github.com/leleou209/chat-for-world/actions/workflows/ci.yml/badge.svg)](https://github.com/leleou209/chat-for-world/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933.svg)](server/node-server.mjs)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20DO-F38020.svg)](server/wrangler.toml.example)

[中文](README.md) | **English**

---

## What it is

`Chat for World` is a privacy-first instant messaging system built around one idea: **make running a server so cheap that everyone can own one.** A single zero-dependency codebase runs both as a plain Linux Node.js micro-server and on Cloudflare Workers + Durable Objects. Because servers are cheap, users naturally get **one local privacy root identity + N isolated cloud personas** — local direct connections and cloud workspaces stay physically separated.

The same codebase also grows upward: a tree-shaped multi-core server for one operator, 1v1 peer federation between independent servers with valley-free routing, a joint trust wall, and a three-tier hot-composable Mod ecosystem.

---

## Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/console-overview.png" alt="Center Web Console (/console)" width="100%" /><br />
      <sub><b>Center console <code>/console</code></b> (multi-core topology · live Mod toggle · Ed25519 release mirrors)</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/web-app-ephemeral.png" alt="Ephemeral Cloud WebApp (/app)" width="100%" /><br />
      <sub><b>Ephemeral cloud web app <code>/app</code></b> (zero Cookie / zero persistence · half-tier notice · destroyed on tab close)</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="100%" colspan="2">
      <img src="docs/screenshots/desktop-chat.png" alt="Windows Desktop Client — E2E Group Chat" width="64%" /><br />
      <sub><b>Windows desktop client</b> (E2E group chat · local ledger · P2P/Relay dual transport)</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/android-mobile.png" alt="Android Client (Local Direct Mode)" width="46%" /><br />
      <sub><b>Android client (dark theme)</b> (local direct account · zero default outbound calls · AndroidKeyStore)</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/android-workspaces.png" alt="Android Multi-Workspace Switcher" width="46%" /><br />
      <sub><b>Strict workspace isolation</b> (1 local identity + N independent cloud workspaces)</sub>
    </td>
  </tr>
</table>

---

## Architecture at a glance

```text
┌─────────────────────────────────────────────────────────────────────────┐
│              Multi-Core Server (single operator)                        │
│  1 Center control plane (/console) + N sub-cores (root / hub / leaf)    │
│  • No internal peers; sibling sub-cores never shortcut directly         │
│  • Cross-core traffic uses a shared backbone highway (private link first)│
│  • Pure worker sub-cores (CFW_ROLE=worker) disable /console /admin /fed │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │ Center edge (one public entity)
         ═══════════════════════════╧═══════════════════════════
                     Server Cluster (decentralized federation)
           • Peers exist only between independent servers;
             default Island Mode = zero background gossip
           • Single-core gray zone converges distance-vector routes
           • Small servers may attach to multiple upstreams (failover)
           • Valley-Free rule: no transit forwarding between big cores
```

- **Level 0 core engine (locked):** `core-im` — registry, signaling, relay and `/mux/ws`.
- **Level 1 protected system mods:** `cluster-topology`, `server-cluster`, `trust-wall` (soft-disable requires a dry-run impact preview).
- **Level 2 hot-composable mods:** Linux `mods/` hot reload, Cloudflare remote-interface mods, and the built-in catalog below.

### Phase-1 Official Mod Pack

| Camp | Mod ID | Visibility / Trust Wall | Core capability |
| :--- | :--- | :--- | :--- |
| Server governance | `auto-scaler` | `server-only` · 🟢 green | Auto-scale shards past 50% usage under cgroup memory / CPU / thermal walls; clients cannot reach it |
| Server governance | `account-reaper` | `server-only` · 🟢 green | Tiered cleanup of ghost/dormant accounts, nick-lock release, shard load sync; never touches local ledgers |
| Access & governance | `quota-guard` | `public` · 🟢 green | Quota monitoring and optional invite-code gate on `/registry/identity` |
| Access & governance | `email-gate` | `public` · 🟡 yellow *(default off)* | Optional email/domain allowlist (salted SHA-256, zero plaintext) + 6-digit OTP + one-email-one-account |
| Dual-runtime user mods | `media-relay` | `public` · 🟢 green | TURN credentials (`coturn` ↔ CF Calls) + short-lived encrypted voice/video burn-on-fetch relay |
| Dual-runtime user mods | `offline-mailbox` | `public` · 🟡 half-tier | Encrypted offline ciphertext mailbox + 24h group ciphertext ledger with member-removal token rotation |
| Dual-runtime user mods | `cloud-drive` | `public` · 🟡 half-tier | Client-side AES-GCM encrypted drive for room files / large media (Linux disk ↔ Cloudflare R2) |
| Dual-runtime user mods | `ai-bot` | `public` · 🟡 half-tier | Explicit `@Bot`/DM assistant only (no passive group listening); Ollama/OpenAI ↔ CF Workers AI |
| Install-free cloud app | `web-app` | `public` · 🟡 half-tier *(default off)* | Ephemeral `/app` web client (zero Cookie, zero `localStorage`, memory-only session) |

---

## Core security architecture

- **End-to-end encryption by default.** Messages, attachments and calls are encrypted client-side with **X25519 ECDH + AES-256-GCM**, with a fresh random IV per message and AAD binding sender/receiver/message ID. Group chats use a PGP-style single-ciphertext, multi-envelope scheme.
- **Zero plaintext at rest in the core.** The transport core (`RelayDO` / `SignalDO`) never retains message bodies, files or private keys. Optional cloud persistence lives only in explicitly disclosed Level 2 Mods (`offline-mailbox`, `cloud-drive`, `ai-bot`) marked with a *half-tier notice* on the trust wall.
- **Local key sovereignty.** Desktop uses the OS credential vault (`safeStorage`); Android uses `AndroidKeyStore`. The ephemeral `/app` web client is statically gated against `document.cookie`, `localStorage` and `indexedDB` — closing the tab destroys the session.
- **No P2P IP leakage from cloud workspaces.** WebRTC P2P and direct media are disabled by default on cloud servers; they are enabled only after you promote a contact to a *local account*.
- **Supply-chain hardening.** Official updates are signed offline with Ed25519 and verified together with SHA-256 artifact checksums before any installer runs. Pure local mode never phones home.

---

## Quick start

### 1. Docker Compose (recommended, ~3 minutes)

```bash
cp server/cfw.env.example server/cfw.env   # optional; first boot auto-generates secrets
docker compose up -d
curl http://127.0.0.1:8787/health
# Center console: http://<your-domain>/console
```

Optional profiles add automatic HTTPS (Caddy) and a self-hosted coturn TURN relay:

```bash
CFW_DOMAIN=chat.example.com docker compose --profile https up -d
TURN_SECRET=<random-secret> TURN_REALM=turn.example.com docker compose --profile turn up -d
```

Full manual (TLS, TURN, multi-core topology, federation): **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)**.

### 2. Plain Node.js 22+ (zero dependencies)

```bash
cd server
node node-server.mjs
# Listens on http://0.0.0.0:8787; strong random secrets are generated into DATA_DIR/secrets.json on first start
```

### 3. Cloudflare Workers

```bash
cp server/wrangler.toml.example server/wrangler.toml
# Configure name/routes, then: wrangler secret put ADMIN_RESET_TOKEN && wrangler secret put SESSION_SECRET
npx wrangler deploy --config server/wrangler.toml --env production
```

---

## Local development & tests

The repo ships a zero-dependency CLI (`scripts/cfw.mjs`); Node.js 22+ is all you need.

```bash
npm run doctor       # ~1s environment, toolchain & sync-drift health check
npm run sync         # sync shared/*.js and admin-console/index.html
npm run check:fast   # ~3s static gates: syntax, zero node:*, zero storage, sync, terminology, resilience
npm run check        # full authoritative gate (check:fast + all E2E suites) — required before commit
```

CI runs `npm run check` on Ubuntu and `npm run check:fast` on Windows, and builds the Docker image on every push/PR.

See **[CONTRIBUTING.md](CONTRIBUTING.md)** and **[docs/MOD_DEVELOPMENT.md](docs/MOD_DEVELOPMENT.md)**.

---

## Competitive positioning

| Dimension | **Chat for World** | Signal | SimpleX Chat | Matrix | Session |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Sign-up barrier | **No phone number, no email** (local root identity; optional email-gate mod) | Phone number required | No phone number | No phone number | No phone number |
| Server form | **Ultra-light micro-server**: Linux VPS / Cloudflare Workers free tier, self-host in ~3 min | Official centralized hosting | Official queue network | Heavy Homeserver | Decentralized node network |
| Identity model | **1 local privacy root + N isolated cloud personas** | Single phone-number identity | Single identity (multiple addresses) | Single Homeserver identity | Single node/on-chain identity |
| Privacy disclosure | Honest tiers: zero-retention core; out-of-E2EE features are **default-off Level 2 mods** with a half-tier notice | Minimal metadata but centralized | Strong anonymous queues | Federated, spread metadata | Strong anonymity |
| Group encryption | PGP-style single ciphertext + per-member key envelopes | Sender Keys | Queue forwarding | Megolm | Multi-recipient sealed messages |
| Forward secrecy | **Double Ratchet not implemented yet** (static X25519 + AES-256-GCM, fresh IV/AAD per message) | Double Ratchet | Periodic key rotation | OLM / Megolm | Implemented |

> The difference is about trade-offs, not perfection: we push server cost toward zero, make cloud capabilities knowingly pluggable, and honestly label the crypto boundaries that are not implemented yet.

---

## Documentation

- **Deployment & operations**: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) · [server/ENVIRONMENTS.md](server/ENVIRONMENTS.md)
- **Mod SDK**: [docs/MOD_DEVELOPMENT.md](docs/MOD_DEVELOPMENT.md)
- **Security & privacy disclosures**: [SECURITY.md](SECURITY.md) · [docs/protocol-schema.md](docs/protocol-schema.md)
- **Contributing**: [CONTRIBUTING.md](CONTRIBUTING.md) · [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)

---

## License & honest boundaries

Licensed under the **[GNU Affero General Public License v3.0 (AGPL-3.0)](LICENSE)**. If you modify the server and offer it as a network service, you must publish the corresponding source.

We disclose current limitations openly instead of implying perfection:

- **No Double Ratchet yet.** `v0.30` uses static X25519 + AES-256-GCM; per-message forward secrecy and post-compromise security are planned for the next crypto milestone.
- **Metadata is visible to your server.** Self-hosted nodes and Workers relays see IPs, routing IDs, timestamps and ciphertext sizes — this is not an anonymity network like Tor.
- **Device revocation is routing-level, not cryptographic key revocation.** Switching devices or a leaked login credential requires moving to a fresh local account or rotating your recovery passphrase.
- **`/app` code is served live by the operator.** A malicious operator could inject JavaScript; treat the web client as operator-trusted.
- **Mobile attachment chunks rely on the OS app sandbox**, not a separate on-disk encryption layer.
- **Linux `mods/` hot-loading is operator-trust, not an OS sandbox.** Only load audited mods.

Details and the full threat model: **[SECURITY.md](SECURITY.md)**.
