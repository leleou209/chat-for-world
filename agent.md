# agent.md — Executable Engineering Contract

> Fast-read operating manual (< 30s) for AI Agents and human contributors. Constraints here are enforced by `npm run check` (`scripts/cfw.mjs`), not prose checklists.

## 1. Single-Command Workflow

Zero root dependencies (plain Node 22+ only):

| Command | Purpose |
| --- | --- |
| `npm run doctor` | 1s environment, toolchain & sync-drift health check |
| `npm run sync` | Sync `shared/*.js` → Desktop/Mobile and `admin-console/index.html` → `server/src/console-html.js` |
| `npm run check:fast` | Static gates (`node --check`, zero `node:*`, zero WebApp storage, sync drift, terminology, resilience) |
| `npm run check` | Full authoritative machine gate (`check:fast` + all E2E suites) — required before commit |
| `npm run ver` / `npm run version:bump -- gen\|feature\|patch\|internal` | Inspect or bump root `version.json` (`0.000`: digit 4 = internal fix iteration, hidden externally) |
| `npm run release -- --notes "..."` | SHA-256 hash built artifacts & sign `release-manifest.json` with offline Ed25519 key |
| `npm run new:mod -- <id> [--external] [--server-only] [--yellow]` | Scaffold ModContract v1 built-in or Linux hot-load mod |
| `npm run new:shared -- <name>` | Scaffold universal UMD helper in `shared/<name>.js` |
| `npm run build:all` | Sync + build Mobile UI (`build:mobile`) + Android debug APK (`build:android`) |
| `npm run deploy:all` | Run `check:fast` safety gate, then deploy CF (`deploy:cf`) & SG (`deploy:sg`) |

## 2. Six Non-Negotiable Architecture Iron Laws

1. **Zero `node:*` imports in `server/src/**`**: server core and built-in mods must run identically on Cloudflare Workers and Linux Node (`npm run check` enforces).
2. **Zero plaintext retention in core**: `RelayDO` / `SignalDO` never retain plaintext chat, files, or keys; cloud persistence belongs strictly in Level 2 Mods with `halfTierNotice` disclosure (and `/app` WebApp forbids `document.cookie` / `localStorage` / `indexedDB`).
3. **Strict multi-core vs cluster separation**: **多核服务器（集群大服）** uses an internal tree where sibling workers never interconnect and `CFW_ROLE=worker` returns `404` on `/console`, `/admin`, `/federation`, and `/app`; **服务器集群** handles external 1v1 peers and multi-upstream Valley-Free routing.
4. **No copy-paste logic between Desktop & Mobile**: every new shared protocol/helper goes into `shared/*.js` and syncs via `npm run sync` — never manually edit synced copies in `client/renderer/js/` or `mobile/`.
5. **Single source of truth for `/console`**: edit `admin-console/index.html`, then run `npm run sync` — never manually edit `server/src/console-html.js`.
6. **Never ship unverified changes**: every commit must pass `npm run check`, commit in small reversible chunks, and state honest four-tier maturity (`已写代码` / `局部验证` / `双设备通过` / `可发布`) — `plan.md` `[x]` only means code landed, never release-ready.

## 3. Directory Quick Map

- `scripts/cfw.mjs` — Unified CLI (`doctor` / `sync` / `check` / `new` / `build` / `deploy`) & machine gates
- `server/src/worker.js` & `server/src/dos.js` — CF Workers + Linux shared IM core (`RegistryDO` / `SignalDO` / `RelayDO` / `AdminDO`)
- `server/node-server.mjs` & `server/node-storage.mjs` — Linux Node.js runtime, atomic JSON storage & hot mod loader
- `server/src/plugin-host.js` & `server/src/mods/` — ModContract v1 host & built-in Level 2 mods (`server/mods-example/` for Linux hot-load)
- `server/src/cluster-topology.js`, `federation.js`, `trust-wall.js` — Multi-core tree, external peer cluster & trust wall
- `admin-console/index.html` — `/console` source of truth (generates `server/src/console-html.js` via `npm run sync`)
- `shared/*.js` — Dual-platform zero-dependency UMD modules (syncs to `client/renderer/js/` & `mobile/`)
- `client/` — Electron Desktop app (`main.js`, `identity.js`, `renderer/js/app.js`, `renderer/js/net.js`)
- `mobile-ui/` & `mobile/` — Vue/Framework7 Mobile UI source (`mobile-ui/`) & synced runtime assets (`mobile/`)
- `android/` — Android WebView APK shell (`MainActivity.java`, Gradle build, `android:allowBackup="false"`)

## 4. Role of the 4 Archive Docs (Not Runtime Coding Checklists)

- [`plan.md`](plan.md) — Product roadmap & milestone audit (activity track G0→G6 + four-tier maturity status)
- [`appeal.md`](appeal.md) — User-idea & requirement intake log (capture raw ideas and adopted conclusions)
- [`history.md`](history.md) — Append-only development changelog (never rewrite past facts on rewind; add superseding entry)
- [`readme.md`](readme.md) — Public landing page, architecture overview & self-host entry point

## 5. Execution & Terminology Discipline

- Default to plan → execute automatically without waiting for step-by-step confirmation (except destructive/irreversible actions).
- Keep commits atomic per verifiable block; update `history.md` on completed milestones and `appeal.md` when user ideas evolve.
- Terminology gate (`scripts/check-terminology.mjs`): strictly distinguish public routing code (`路由号`) from private 12-char login credential (`credentialCode`).
