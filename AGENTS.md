# AGENTS.md — Executable Engineering Contract

> Concise contributor & AI agent operating guide for **Chat for World**. Constraints here are enforced by `npm run check` (`scripts/cfw.mjs`).

## 1. Commands (Node 22+, Zero Root Dependencies)

| Command | Purpose |
| --- | --- |
| `npm run doctor` | Environment, toolchain & sync-drift check |
| `npm run sync` | Sync `version.json`, `shared/*.js` → Desktop/Mobile, and `admin-console/index.html` → `server/src/console-html.js` |
| `npm run check:fast` | Static gates (`node --check`, zero `node:*`, zero WebApp storage, zero personal leaks, sync drift, terminology, resilience) |
| `npm run check` | Full authoritative machine gate (`check:fast` + all E2E suites in `tests/`) — required before commit |
| `npm run ver` / `npm run version:bump -- gen\|feature\|patch\|internal` | Inspect or bump `version.json` (`0.000` scheme) |
| `npm run release -- --notes "..."` | Generate local `release-manifest.json` & `SHA256SUMS.txt` with offline Ed25519 key (never accepts debug APK) |
| `npm run release:sign-github -- --tag vX.XX --publish` | Sign live/draft GitHub Release assets with offline Ed25519 key, verify APK cert, publish & audit |
| `npm run release:verify -- --tag vX.XX` | Mandatory post-release audit: zero debug APK, Ed25519 signature, SHA-256 parity, APK cert & live updater check |
| `npm run build:all` | Sync + build Mobile UI (`build:mobile`) + Android APK (`build:android`) |
| `npm run init:env` / `npm run deploy:linux` | Generate `server/cfw.env` or deploy to Linux host (`CFW_SSH_HOST`) |

## 2. Six Non-Negotiable Architecture Iron Laws

1. **Zero `node:*` imports in `server/src/**`**: server core and built-in mods must run identically on Cloudflare Workers and Linux Node.
2. **Zero plaintext retention in core**: `RelayDO` / `SignalDO` never retain plaintext chat, files, or keys; cloud persistence belongs strictly in Level 2 Mods with `halfTierNotice` disclosure, and `/app` WebApp forbids `document.cookie` / `localStorage` / `indexedDB`.
3. **Strict multi-core vs cluster separation**: multi-core workers (`CFW_ROLE=worker`) form an internal tree (siblings never interconnect) and return `404` on `/console`, `/admin`, `/federation`, and `/app`; external server clusters handle 1v1 peers and Valley-Free multi-upstream routing.
4. **Shared client single source of truth**: edit `shared/*.js` and run `npm run sync`; never hand-edit synced copies in `client/renderer/js/` or `mobile/`.
5. **`/console` single source of truth**: edit `admin-console/index.html` and run `npm run sync`; never hand-edit `server/src/console-html.js`.
6. **Verify before commit**: pass `npm run check` and enforce terminology (`路由号` vs 12-char `credentialCode` per `docs/protocol-schema.md` §1.1).
7. **Daily 18:00 single release window & mandatory pre-release trial-run QA**: NEVER auto-publish a new `v*` GitHub Release on every commit/fix. Releases are batched to **once per day at 18:00 local time** ONLY after the **Terminal Grid engineering team** (`小P` / `小C` + trial-run & bug-hunt rounds) completes real runtime testing, reports bugs & optimization feedback across rounds, and confirms zero open bugs (`docs/release-ops.md` §0).

## 3. Repository Layout

- `server/` — Dual-runtime Cloudflare Workers + Linux Node.js server (`src/`, `node-*.mjs`, `mods-example/`, `systemd/`)
- `shared/` — Cross-platform zero-dependency UMD modules synced to Desktop & Mobile
- `admin-console/` — `/console` web UI source (`index.html`)
- `client/` — Electron Desktop app
- `mobile-ui/` & `mobile/` — Vue 3 / Framework7 mobile source & runtime assets
- `android/` — Android WebView APK shell (`Gradle`)
- `mobile-gateway/` — Optional Cloudflare Pages gateway (`_worker.js`, `wrangler.jsonc`)
- `scripts/` — Core CLI (`cfw.mjs`), sync scripts, and machine gates (`scripts/dev/` for local lab tools)
- `tests/` — Automated E2E & regression test suites (`tests/lib/` for test doubles)
- `docs/` — Public deployment, mod development, protocol schema, and rate-limit documentation
