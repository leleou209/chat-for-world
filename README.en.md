# 🐳 chat for world

> **Ultra-lightweight server → unlimited servers & isolated identities → emergent cross-server cluster protocols & hot-composable Mods.**
>
> A local-first, end-to-end encrypted, hot-pluggable messaging platform: Linux Node 22+ / Cloudflare Workers · Windows / Android / ephemeral Web App.

[![License: AGPL v3](https://img.shields.io/badge/License-AGPLv3-blue.svg)](LICENSE)
[![CI](https://github.com/leleou209/chat-for-world/actions/workflows/ci.yml/badge.svg)](https://github.com/leleou209/chat-for-world/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933.svg)](server/node-server.mjs)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20DO-F38020.svg)](server/wrangler.toml.example)

[中文](readme.md) | **English**

---

## What it is

`chat for world` is a privacy-first instant messaging system built around one idea: **make running a server so cheap that everyone can own one.** A single zero-dependency codebase runs both as a plain Linux Node.js micro-server and on Cloudflare Workers + Durable Objects. Because servers are cheap, users naturally get **one local privacy root identity + N isolated cloud personas** — local direct connections and cloud workspaces stay physically separated.

The same codebase also grows upward: a tree-shaped multi-core server for one operator, 1v1 peer federation between independent servers with valley-free routing, a joint trust wall, and a three-tier hot-composable Mod ecosystem.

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

## Documentation

- **Deployment & operations**: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) · [server/ENVIRONMENTS.md](server/ENVIRONMENTS.md)
- **Mod SDK**: [docs/MOD_DEVELOPMENT.md](docs/MOD_DEVELOPMENT.md)
- **Security & privacy disclosures**: [SECURITY.md](SECURITY.md) · [docs/protocol-schema.md](docs/protocol-schema.md)
- **Contributing**: [CONTRIBUTING.md](CONTRIBUTING.md) · [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)

---

## License & honest boundaries

Licensed under the **[GNU Affero General Public License v3.0 (AGPL-3.0)](LICENSE)**. If you modify the server and offer it as a network service, you must publish the corresponding source.

We disclose current limitations openly instead of implying perfection:

- **No Double Ratchet yet.** `v0.20` uses static X25519 + AES-256-GCM; per-message forward secrecy and post-compromise security are planned for the next crypto milestone.
- **Metadata is visible to your server.** Self-hosted nodes and Workers relays see IPs, routing IDs, timestamps and ciphertext sizes — this is not an anonymity network like Tor.
- **Device revocation is routing-level, not cryptographic key revocation.** Switching devices or a leaked login credential requires moving to a fresh local account or rotating your recovery passphrase.
- **`/app` code is served live by the operator.** A malicious operator could inject JavaScript; treat the web client as operator-trusted.
- **Mobile attachment chunks rely on the OS app sandbox**, not a separate on-disk encryption layer.
- **Linux `mods/` hot-loading is operator-trust, not an OS sandbox.** Only load audited mods.

Details and the full threat model: **[SECURITY.md](SECURITY.md)**.
