# ZEVA AI — Security Report

**Creator / Owner:** DM  
**Scope:** ZEVA Website (Next.js / Express / TypeScript) + Canonical Windows Desktop Companion (`windows_companion/`, Python). Android App excluded from this phase.

---

## 1. Security Hardening Summary

| Area | Control Implemented | Status |
|---|---|---|
| Admin Authentication | Username + password hashed with `scrypt` (random salt), constant-time verification (`crypto.timingSafeEqual`). Zero hardcoded passwords. | Verified |
| First-Run Setup Claim | One-time bootstrap claim (`/api/admin/auth` `action: "bootstrap"`). Automatically locked (`409`) once claimed or when `ZEVA_ADMIN_PASSWORD` is configured. | Verified |
| Session Management | Opaque random tokens stored ONLY as SHA-256 hashes. Cookies emitted with `HttpOnly; Secure; SameSite=None; Partitioned; Path=/`. Session expiry + `logout_all` instant revocation. | Verified |
| Rate Limiting | Sliding-window rate limiter on Admin login, Advance unlock, pairing code redemption, and device Central Brain requests (`429` + `Retry-After`). | Verified |
| CSRF Protection | `verifyOriginForCsrf` checks `Origin`/`Referer` and `X-Requested-With: ZEVA-UI` header on cookie-authenticated mutations. | Verified |
| Advance Mode Enforcement | Default **OFF**. Server verifies Advance/Admin session before returning or dispatching Windows computer-control actions (`open_app`, `paint_draw`, `open_downloads_video`, `read_screen`). Exact denial message: `"My owner has not granted computer-control permission. Please enable Advance Mode."` | Verified |
| Multi-API Key Vault | All saved API keys encrypted immediately with **AES-256-GCM** (random IV + auth tag). Raw keys never returned to React, never stored in `localStorage`, and masked in UI (`sk-o••••cdef`). | Verified |
| Secret Redaction | `redactSecrets()` scrubs `AIza…`, `sk-…`, `gsk_…`, `zadm_…`, `zadv_…`, `maia_…`, and Bearer tokens from audit logs, task results, sync messages, and error outputs. | Verified |
| SSRF Protection | `validateExternalUrl()` blocks private IPv4/IPv6 ranges, link-local, and cloud metadata endpoints (`169.254.169.254`). Loopback HTTP is strictly restricted to optional local Ollama/custom endpoints. | Verified |
| Remote Device Auth | Every `/api/remote/*` browser endpoint (devices GET/POST/PATCH/DELETE, tasks GET/POST/cancel, sync GET, SSE stream GET) requires a verified Advance or Admin session. | Verified |
| Pairing & Device Tokens | Short-lived 6-character pairing codes (10-min TTL, SHA-256 hashed, single-use) exchanged for scoped device tokens (SHA-256 hashed). Token rotation & immediate revocation supported. | Verified |
| Safe Backups | `buildSafeBackup()` strictly excludes `encryptedApiKey`, `passwordHash`, `advancePasswordHash`, `tokenHash`, and active session records. | Verified |

---

## 2. Critical Fixes Applied vs Original Codebase

1. **Closed open `/api/remote/*` endpoints**: Previously, any unauthenticated caller could list/register/delete devices, enqueue remote tasks, read synced conversations, and subscribe to the SSE stream. All are now protected server-side.
2. **Closed open `/api/providers` mutations**: `PUT`/`POST` now strictly require an Admin session. Public `GET` returns only non-secret capability/readiness summaries.
3. **Eliminated plaintext secrets on Windows**: Windows Companion uses `keyring` (Windows Credential Manager) for device tokens and optional local keys. Pairing uses short-lived 6-char codes.
4. **Centralized AI Brain**: Windows PCs call `POST /api/remote/brain` using their scoped device token; no separate Gemini API key is required on Windows for normal online operation.

---

## 3. Required Production Secrets (Railway / Host)

Set these **server environment variables** before deploying to production:

- `ZEVA_ENCRYPTION_KEY`: 64 hex chars (32 bytes) used for AES-256-GCM API Key Vault encryption. **Required** so encrypted keys survive restarts.
- `ZEVA_ADMIN_USERNAME`: Owner username (e.g. `DM`).
- `ZEVA_ADMIN_PASSWORD`: Strong Admin password (min 8 chars).
- `ZEVA_ADVANCE_PASSWORD`: Separate Advance Mode password (min 6 chars).
- `ZEVA_DATA_DIR`: Persistent volume path (e.g. `/data/zeva`).
- `GEMINI_API_KEY` (and optional provider keys): Default server AI provider secret(s).
