# Mod Development Handbook (`ModContract v1`)

**Chat for World** runs a unified, dual-base (**Linux Node.js** + **Cloudflare Workers**) modular server host implemented in `server/src/plugin-host.js`. Every module follows **`ModContract v1`** with strict sandboxing, fault isolation, and transparent Trust Wall disclosure.

---

## 1. Three-Tier Module Architecture

All server capabilities are organized into three strict protection tiers:

| Tier | Category | Built-in Modules | Lifecycle & Safety Policy |
| --- | --- | --- | --- |
| **Level 0** | Core Engine (`locked: true`) | `core-im` (`/registry/*`, `/signal/*`, `/relay/*`, `/mux/ws`, `/health`) | **Locked permanently.** Attempting to disable returns `403 core_mod_locked`. |
| **Level 1** | System Kernel (`protected: true`) | `cluster-topology` (Multi-Core Server), `server-cluster` (Server Cluster), `trust-wall` (≥10-Core Trust Wall) | **Protected soft-disable.** Preview blast radius via `POST /admin/mods/impact`; toggling off without `confirm: true` returns `409 confirmation_required`. Soft-disabling preserves all AdminDO snapshots and restores immediately on re-enable. |
| **Level 2** | Business Extensions (`ModContract v1`) | **9 Built-in Mods** + **Linux Local `mods/`** + **Remote Interface Mods** | Hot-toggleable at runtime without restarting the server or dropping live `/mux/ws` WebSocket connections. Isolated by timeout + circuit breaker. |

### Built-in Level 2 Catalog

| Mod ID | Visibility | Trust Level | Purpose |
| --- | --- | --- | --- |
| `quota-guard` | `public` | `green` | Quota status, storage/request guardrails, optional invite-code gate |
| `media-relay` | `public` | `green` | Dynamic TURN credentials (coturn HMAC-SHA1 ↔ Cloudflare Calls) & burn-on-fetch encrypted media clips |
| `offline-mailbox` | `public` | `yellow` | Encrypted offline ciphertext mailbox (explicitly rejects `plaintext`/`text`) |
| `cloud-drive` | `public` | `yellow` | Encrypted room file storage (Linux disk ↔ Cloudflare R2) |
| `ai-bot` | `public` | `yellow` | Explicit `@Bot` / DM assistant (Ollama/OpenAI ↔ CF Workers AI); passive group listening forbidden (`403`) |
| `email-gate` | `public` | `yellow` | Registration email allowlist / 6-digit OTP gate (salted SHA-256 `hashOnly: true` by default) |
| `auto-scaler` | `server-only` | `green` | Shard capacity & host hardware/thermal wall auto-scaler (Center admin only) |
| `account-reaper` | `server-only` | `green` | Tiered ghost/dormant account cleanup, nick-lock release & shard load sync (Center admin only) |
| `web-app` | `public` | `yellow` (default off) | Ephemeral `/app` web client (zero Cookie / zero `localStorage`, in-memory session destroyed on tab close) |

---

## 2. Visibility Contract: `'public'` vs `'server-only'`

`ModContract v1` defines an explicit `visibility` field:

```js
visibility: 'public' | 'server-only' // defaults to 'public'
```

- **`visibility: 'public'`** (default for user-facing built-in mods, all Linux local mods, and all Remote Interface Mods):
  - Listed in `GET /plugins/manifest` and advertised on `GET /health` when enabled.
  - Routable under `/plugins/<modId>/*`.
  - Evaluated by clients and the Trust Wall (`yellowPlugins` / `activeCustomMods`).
- **`visibility: 'server-only'`** (built-in server governance mods such as `auto-scaler` and `account-reaper`):
  - **Completely excluded** from `GET /plugins/manifest` and `GET /health` so internal governance primitives are never exposed to external clients.
  - Any HTTP request to `/plugins/<modId>/*` returns `404 unknown plugin route` (does not leak existence).
  - Managed and invoked exclusively by Center administrators via:
    - `GET /admin/mods` (full snapshot)
    - `POST /admin/mods/toggle`
    - `POST /admin/mods/action` with `{ "id": "<modId>", "action": "<actionName>", "payload": { ... } }`, which dispatches to the mod's `adminAction(action, payload, actionCtx)` handler.

---

## 3. `ModContract v1` Specification

### Metadata Schema

| Field | Type | Constraints / Notes |
| --- | --- | --- |
| `contractVersion` | `number` | Must be `1`. |
| `id` | `string` | Must match `/^[a-z0-9][a-z0-9-]{1,47}$/`. Cannot collide with reserved Level 0/1/2 IDs. |
| `name` | `string` | Human-readable display name (max 80 chars). |
| `version` | `string` | SemVer string (e.g. `"1.0.0"`, max 32 chars). |
| `entry` | `string` | *(Linux `mod.json` only)* Relative entrypoint path inside the mod folder (default `"index.mjs"`). No `..`, no absolute paths, no symlinks escaping `modsDir`. |
| `category` | `string` | Category label (e.g. `"custom"`, `"governance"`, `"assistant"`). |
| `visibility` | `'public' \| 'server-only'` | Defaults to `'public'`. External local/remote mods are always `'public'`. |
| `trustLevel` | `'green' \| 'yellow'` | Defaults to `'yellow'` for external mods unless explicitly audited as `'green'`. |
| `yellowReason` | `string \| null` | Required explanation when `trustLevel === 'yellow'` (max 200 chars). Shown to clients and Trust Wall auditors. |
| `description` | `string` | Concise summary (max 300 chars). |
| `routes` | `string[]` | Declared route prefixes under `/plugins/<id>/*` (normalized automatically; max 32 routes). |
| `timeoutMs` | `number` | Optional per-request execution timeout clamped to `500..15000` ms (default `8000`). |

### Export Contract

An entrypoint module exports a default object (or named `handle` function) implementing:

```js
export default {
  contractVersion: 1,
  async handle(request, ctx) {
    // Must return a standard Web Fetch `Response` (e.g., via `ctx.json(...)`)
    return ctx.json({ ok: true }, 200);
  }
};
```

> **Cloudflare Compatibility Rule (Built-in Mods Only):** Modules inside `server/src/mods/*.js` MUST have **zero `node:*` imports** so Wrangler can bundle them directly for Cloudflare Workers.

---

## 4. Scoped `ModContext` API & Sandbox Isolation

When a Linux local mod executes `handle(request, ctx)`, the host passes a **deeply frozen, sandboxed `ctx`** (`createSandboxedModContext` in `server/src/plugin-host.js`).

### Available Properties on Sandboxed `ctx`

| Property / Method | Signature / Behavior |
| --- | --- |
| `ctx.modId` | Normalized lowercase mod ID string. |
| `ctx.subPath` | Sub-path after `/plugins/<modId>` (e.g., `/ping`, `/counter`). |
| `ctx.method` | HTTP method (`GET`, `POST`, etc.). |
| `ctx.url` | Cloned standard `URL` object for the incoming request. |
| `ctx.platform` | `'linux-node'` or `'cloudflare-worker'`. |
| `ctx.config` | Cloned admin-configured JSON object from `/admin/mods/toggle` (`config` field). |
| `ctx.kv.get(key)` | Reads JSON-safe value from strictly scoped key `extmod:${modId}:${key}`. `key` must match `/^[a-z0-9._-]{1,32}$/i`. |
| `ctx.kv.put(key, val)` | Persists JSON-cloned value into the mod's isolated KV bucket (`xm.<modId>`). |
| `ctx.kv.delete(key)` | Deletes key from the mod's isolated KV bucket; returns boolean. |
| `ctx.blob.backend` | Active blob backend (`'linux-disk'`, `'cloudflare-r2'`, or `'memory-do-fallback'`). |
| `ctx.blob.put(key, dataB64, meta?)` | Stores Base64 blob under `extmod/${modId}/${key}`. Keys containing `..`, `\`, `\0`, leading `/`, or >128 chars throw `invalid blob key`. |
| `ctx.blob.get(key)` | Returns `{ dataB64, meta } \| null`. |
| `ctx.blob.delete(key)` | Deletes blob; returns boolean. |
| `ctx.requireSessionAuth(opts?)` | Verifies the caller's X25519 Session Token. Accepts `{ expectCode?, expectSender? }`. Returns `{ ok, session: { code, fp, deviceId } \| null, error: Response \| null }`. |
| `ctx.json(data, status = 200)` | Helper returning a CORS-enabled JSON `Response`. |

*(Built-in mods inside `server/src/mods/*.js` additionally receive internal platform adapters such as `ai`, `turnBackend`, `sendEmail`, `handleRelayIce`, and `generateCfCallsTurn`.)*

### Security & Fault Isolation Guarantees

1. **Zero Secret Leakage:** External mods **never** receive raw `env`, `ADMIN_RESET_TOKEN`, `SESSION_SECRET`, `CLUSTER_INTERNAL_TOKEN`, `FEDERATION_SECRET`, or Durable Object stubs.
2. **Namespace Isolation:** Attempts to traverse KV (`../registry`) or Blob (`../cloud-drive/secret`) throw immediately.
3. **Timeout & Circuit Breaker (`runModWithIsolation`):**
   - Every invocation runs inside `Promise.race` with a `500..15000ms` timeout (default `8000ms`) and `try/catch`.
   - Any uncaught throw, timeout, or non-`Response` return is caught and translated into `HTTP 502 { "ok": false, "error": "mod_runtime_error", "modId": "..." }` — **never** crashing the server or dropping `/mux/ws` connections.
   - **5 consecutive errors** open the mod's circuit breaker for **15 seconds**, returning `HTTP 503 { "ok": false, "error": "mod_circuit_open", "retryAfterMs": ... }`. Re-enabling or hot-reloading resets the circuit immediately.

---

## 5. Linux `mods/` Hot-Reload Workflow (`hello-mod`)

On Linux (`server/node-server.mjs`), `server/node-mod-loader.mjs` scans `CFW_MODS_DIR` (default `$DATA_DIR/mods`) on startup and whenever an admin calls `POST /admin/mods/reload`.

### Reference Example: `server/mods-example/hello-mod`

`server/mods-example/hello-mod/mod.json`:
```json
{
  "contractVersion": 1,
  "id": "hello-mod",
  "name": "Hello 示例热载模块",
  "version": "1.0.0",
  "entry": "index.mjs",
  "category": "example",
  "trustLevel": "yellow",
  "yellowReason": "示例外部扩展模块（用于演示 Linux 热加载与隔离 KV 沙箱）",
  "description": "ModContract v1 示例模块，提供 /ping 健康响应与基于隔离 ctx.kv 的 /counter 持久化计数器。",
  "routes": [
    "/plugins/hello-mod/ping",
    "/plugins/hello-mod/counter"
  ]
}
```

### Step-by-Step Zero-Downtime Hot-Reload

```bash
# 1. Copy the example mod into your running server's CFW_MODS_DIR
cp -r server/mods-example/hello-mod ./server/data/mods/hello-mod

# 2. Trigger live hot-scan (does NOT restart Node or drop active /mux/ws sockets!)
curl -sS -X POST http://127.0.0.1:8787/admin/mods/reload \
  -H "x-admin-token: $ADMIN_RESET_TOKEN" \
  -H "content-type: application/json" \
  -d '{}'

# 3. Safety Iron Law: newly discovered local mods ALWAYS default to enabled: false!
#    Calling /plugins/hello-mod/ping before enabling returns 403.
#    Explicitly enable (and optionally inject config):
curl -sS -X POST http://127.0.0.1:8787/admin/mods/toggle \
  -H "x-admin-token: $ADMIN_RESET_TOKEN" \
  -H "content-type: application/json" \
  -d '{"id":"hello-mod","enabled":true,"config":{"greeting":"Hi from live hot-reload!"}}'

# 4. Call the live mod endpoints
curl -sS http://127.0.0.1:8787/plugins/hello-mod/ping
curl -sS -X POST http://127.0.0.1:8787/plugins/hello-mod/counter \
  -H "content-type: application/json" \
  -d '{"step":1}'

# 5. Edit index.mjs on disk and call POST /admin/mods/reload again:
#    The loader computes SHA-256(mod.json + "\n" + entry) + mtimeMs, cache-busts
#    the ESM import URL, hot-swaps the handler in place, and preserves all KV data!
```

### Loader Safety Protections

- **Realpath Sandbox:** Both the mod folder, `mod.json`, and `entry` file are verified via `fs.realpathSync` to remain strictly inside `CFW_MODS_DIR` (blocks symlinks & `..` traversal).
- **Syntax Error Isolation:** A broken mod is recorded under `loader.errors` in `GET /admin/mods` and the reload response without affecting any other mod or core IM traffic.
- **Default Disabled:** Newly discovered local mods remain disabled (`403`) until an admin explicitly flips `enabled: true` via `/console` or `POST /admin/mods/toggle`.

---

## 6. Cloudflare Zero-Redeploy Remote Interface Mods (HMAC-SHA256)

Cloudflare Workers cannot load arbitrary JavaScript from a local filesystem at runtime. Instead, **both Cloudflare Workers and Linux Node** natively support **Remote Interface Mods** — external HTTP microservices registered live in `AdminDO` with **zero Worker redeploy**.

### 6.1 Registering / Updating / Removing a Remote Mod

> **Production Transport Rule:** When `CFW_ENV=production`, `endpoint` **must** use `https://` and must never embed URL credentials (`user:pass@`). Outside production, `http://127.0.0.1` and `http://localhost` are also permitted for local testing.

```bash
# Register or update a Remote Interface Mod (no Worker redeploy required!)
curl -sS -X POST https://chat.example.com/admin/mods/remote \
  -H "x-admin-token: $ADMIN_RESET_TOKEN" \
  -H "content-type: application/json" \
  -d '{
    "action": "upsert",
    "id": "weather-bot",
    "name": "Weather Lookup Mod",
    "version": "1.0.0",
    "endpoint": "https://weather-mod.example.org",
    "secret": "replace-with-shared-hmac-secret",
    "trustLevel": "yellow",
    "yellowReason": "Forwards explicit lookup requests to external weather-mod service",
    "description": "Zero-redeploy remote mod verified with HMAC-SHA256",
    "routes": ["/plugins/weather-bot/ping", "/plugins/weather-bot/forecast"],
    "timeoutMs": 8000,
    "enabled": true
  }'

# Remove a Remote Interface Mod
curl -sS -X POST https://chat.example.com/admin/mods/remote \
  -H "x-admin-token: $ADMIN_RESET_TOKEN" \
  -H "content-type: application/json" \
  -d '{"action": "remove", "id": "weather-bot"}'
```

*(The raw `secret` is stored only inside `AdminDO` and is **never** returned in API responses; responses expose only `hasSecret: true`.)*

### 6.2 Outgoing Request Signing & Identity Forwarding Protocol

When a client calls `/plugins/<modId><subPath>?<query>`, `invokeRemoteMod()` forwards the request to `<endpoint><subPath>?<sanitizedQuery>` with:

| Header | Description |
| --- | --- |
| `X-CFW-Mod-Id` | Registered `modId` (e.g. `weather-bot`). |
| `X-CFW-Mod-Timestamp` | Unix epoch milliseconds string (`String(Date.now())`). |
| `X-CFW-Mod-Signature` | Lowercase hex **HMAC-SHA256** digest (present whenever `secret` is configured). |
| `X-CFW-User-Code` | *(Optional)* Verified user routing code, attached **only** when the caller presented a valid Session Token. |
| `X-CFW-User-Fp` | *(Optional)* Verified user X25519 fingerprint, attached **only** when the caller presented a valid Session Token. |

**Critical Privacy Protection:**
- The caller's raw `Authorization: Bearer <token>` header and any `?token=` query parameter are **stripped** and **never** forwarded to the remote mod!

### 6.3 Exact HMAC-SHA256 Signing String

```text
signingInput = `${timestamp}.${METHOD}.${subPath}${sanitizedQuery}.${rawBody}`
signature    = hex(HMAC-SHA256(secret, signingInput))
```

Where:
- `timestamp` is the exact `X-CFW-Mod-Timestamp` header string.
- `METHOD` is uppercase (`GET`, `POST`, etc.).
- `subPath` starts with `/` (e.g. `/ping`).
- `sanitizedQuery` is the query string including leading `?` (with `token` removed), or `""` if empty.
- `rawBody` is the exact UTF-8 request body string (`""` for `GET`/`HEAD`).

**Receiver Verification Checklist:**
1. Reject if `|Date.now() - Number(timestamp)| > 300_000` (5-minute replay window).
2. Recompute `expected = HMAC-SHA256(secret, signingInput)` in lowercase hex.
3. Compare `signature` and `expected` using a **constant-time** function (`crypto.timingSafeEqual` / `hmac.compare_digest`).
4. Return `2xx`–`4xx` JSON responses directly (upstream `5xx` responses are treated as mod faults by the host, mapped to `502 mod_runtime_error`, and increment the circuit breaker).

### 6.4 Runnable Verification Snippet — Node.js (Zero Dependencies)

Save as `remote-mod-node.mjs` and run with `MOD_SECRET="my-shared-secret" node remote-mod-node.mjs`:

```javascript
import http from 'node:http';
import crypto from 'node:crypto';

const PORT = Number(process.env.PORT || 9100);
const MOD_SECRET = process.env.MOD_SECRET || 'replace-with-shared-hmac-secret';
const MAX_SKEW_MS = 5 * 60 * 1000; // 5-minute replay window

function verifyCfwSignature(req, rawBody) {
  const ts = String(req.headers['x-cfw-mod-timestamp'] || '');
  const sig = String(req.headers['x-cfw-mod-signature'] || '');
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum) || Math.abs(Date.now() - tsNum) > MAX_SKEW_MS) {
    return { ok: false, error: 'timestamp_expired' };
  }
  const u = new URL(req.url || '/', 'http://localhost');
  const method = String(req.method || 'GET').toUpperCase();
  const signingInput = `${ts}.${method}.${u.pathname}${u.search}.${rawBody}`;
  const expectedHex = crypto.createHmac('sha256', MOD_SECRET).update(signingInput).digest('hex');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedHex, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { ok: false, error: 'invalid_signature' };
  }
  return { ok: true, url: u };
}

const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const rawBody = Buffer.concat(chunks).toString('utf8');

  const check = verifyCfwSignature(req, rawBody);
  if (!check.ok) {
    res.writeHead(401, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: check.error }));
    return;
  }

  const modId = req.headers['x-cfw-mod-id'] || 'unknown';
  const userCode = req.headers['x-cfw-user-code'] || null;
  const userFp = req.headers['x-cfw-user-fp'] || null;

  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({
    ok: true,
    modId,
    path: check.url.pathname,
    query: check.url.search,
    userCode,
    userFp,
    receivedBytes: Buffer.byteLength(rawBody, 'utf8')
  }));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Remote Interface Mod listening on http://127.0.0.1:${PORT}`);
});
```

### 6.5 Runnable Verification Snippet — Python 3 (Standard Library Only)

Save as `remote_mod_server.py` and run with `MOD_SECRET="my-shared-secret" python3 remote_mod_server.py`:

```python
import hashlib
import hmac
import json
import os
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("PORT", "9101"))
MOD_SECRET = os.environ.get("MOD_SECRET", "replace-with-shared-hmac-secret")
MAX_SKEW_MS = 5 * 60 * 1000  # 5-minute replay window


def verify_cfw_signature(method: str, path_and_query: str, raw_body: str, ts: str, sig: str):
    try:
        ts_ms = int(ts)
    except (TypeError, ValueError):
        return False, "invalid_timestamp"

    now_ms = int(time.time() * 1000)
    if abs(now_ms - ts_ms) > MAX_SKEW_MS:
        return False, "timestamp_expired"

    signing_input = f"{ts}.{method.upper()}.{path_and_query}.{raw_body}"
    expected = hmac.new(
        MOD_SECRET.encode("utf-8"),
        signing_input.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()

    if not hmac.compare_digest(sig or "", expected):
        return False, "invalid_signature"
    return True, None


class RemoteModHandler(BaseHTTPRequestHandler):
    def _handle(self):
        length = int(self.headers.get("Content-Length", "0") or "0")
        raw_body = self.rfile.read(length).decode("utf-8") if length > 0 else ""

        ts = self.headers.get("X-CFW-Mod-Timestamp", "")
        sig = self.headers.get("X-CFW-Mod-Signature", "")
        ok, err = verify_cfw_signature(self.command, self.path, raw_body, ts, sig)

        if not ok:
            self._send_json(401, {"ok": False, "error": err})
            return

        self._send_json(200, {
            "ok": True,
            "modId": self.headers.get("X-CFW-Mod-Id"),
            "path": self.path,
            "userCode": self.headers.get("X-CFW-User-Code"),
            "userFp": self.headers.get("X-CFW-User-Fp"),
            "receivedBytes": len(raw_body.encode("utf-8")),
        })

    def do_GET(self):
        self._handle()

    def do_POST(self):
        self._handle()

    def _send_json(self, status: int, payload: dict):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    httpd = ThreadingHTTPServer(("127.0.0.1", PORT), RemoteModHandler)
    print(f"Python Remote Interface Mod listening on http://127.0.0.1:{PORT}")
    httpd.serve_forever()
```

---

## 7. Trust Wall Transparency & Disclosure Rules

**Chat for World** enforces transparent capability disclosure so end-users and federated ≥10-core Trust Wall authorities can always inspect what extensions a server runs:

1. **Mandatory Public Disclosure (`GET /health` & `GET /plugins/manifest`):**
   - `yellowPlugins`: Lists every active `public` mod marked `trustLevel: 'yellow'`.
   - `activeCustomMods`: Lists every active `linux-local` and `remote-interface` mod, including `id`, `name`, `version`, `source`, `trustLevel`, `routes`, and for `linux-local` mods, the exact **`sha256`** digest of `mod.json` + entrypoint source code.
   - `disabledSystemMods`: Discloses any soft-disabled Level 1 system modules (`cluster-topology`, `server-cluster`, `trust-wall`).
2. **When Must a Mod Be Marked `trustLevel: 'yellow'`?**
   - It persists user ciphertext, attachment blobs, or communication metadata on the server (e.g., `offline-mailbox`, `cloud-drive`).
   - It sends user-submitted content outside the E2EE boundary to an external model/service (e.g., `ai-bot`, or external Remote Interface Mods).
   - It collects or verifies external identity signals at registration time (e.g., `email-gate`).
   - Any unaudited local/remote third-party extension defaults to `'yellow'` unless explicitly reviewed.
3. **Trust Wall Scoring Impact (`server/src/trust-wall.js`):**
   - Servers enabling sensitive yellow plugins (`offline-mailbox`, `cloud-drive`, `ai-bot`, etc.) **cannot bypass manual review** for automatic green verification on a ≥10-core Trust Wall; they must pass stability probes and explicit authority approval.
   - Misrepresenting a data-collecting mod as `green`, attempting passive group eavesdropping, or violating user privacy can result in a ≥10-core authority issuing a **High-Risk (`high-risk`)** broadcast with a **30-day IP + scoped DNS blacklist** across the federated Trust Wall (`变红全网通报，转绿逐服亲证`).
4. **Zero-Plaintext Design Rule:**
   - Wherever possible, encrypt payloads on the client before calling a mod (following `offline-mailbox`, which actively rejects `plaintext`/`text` fields, and `cloud-drive`, which only handles `cipherB64` + `iv` + `sha256`).
