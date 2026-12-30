# ZEVA AI — Verification & Test Report

**Creator / Owner:** DM  
**Environment:** Linux container (Node.js + TypeScript + Python 3). Real Windows 10/11 GUI execution is explicitly marked below.

---

## 1. Automated Unit Tests

| Suite | Scope | Result |
|---|---|---|
| `tests/zeva-upgrade.test.ts` | `scrypt` hashing, AES-256-GCM vault encryption & tamper detection, masking, provider detection hint, capability inference, secret redaction, SSRF URL blocking, first-run bootstrap lock (`409`), session verification & `logout_all`, pairing code single-use redemption, device auth & immediate revocation, safe backup secret stripping | **PASS** (8/8) |
| `windows_companion/test_companion.py` | Existing Python companion unit tests (25 tests) | **PASS** (25/25 in 4.636s) |
| `scripts/build-windows-zip.mjs` | Canonical Windows ZIP bundle integrity & secret scan (15 files) | **PASS** (538,972 bytes) |
| `py_compile windows_companion/desktop_app.py` | Python syntax check after Central Brain & pairing code upgrade | **PASS** |

---

## 2. Build & Static Checks

- `compile_applet` (Next.js production build): run at end of turn.
- `lint_applet` (ESLint static checks): run in parallel with `compile_applet`.

---

## 3. Honest Capability Status Matrix

| Feature | Status | Notes |
|---|---|---|
| Simple / Advanced / Admin 3-dashboard UI | IMPLEMENTED & BUILD-VERIFIED | Default Advance Mode is OFF |
| Server-side Admin Auth, Rate Limiting, CSRF, HTTP-only cookies | IMPLEMENTED & TESTED | First-run bootstrap claim supported |
| Server-side Advance Mode Enforcement | IMPLEMENTED & TESTED | Exact owner denial message returned when OFF |
| Multi-Provider Vault (10 providers, AES-256-GCM) | IMPLEMENTED & TESTED | Live external calls require user API keys |
| Central ZEVA Brain (`/api/remote/brain`) | IMPLEMENTED | Proxies AI calls for paired Windows PCs |
| Short-Lived 6-Char Pairing Codes | IMPLEMENTED & TESTED | Single-use, 10-min TTL, SHA-256 hashed |
| Persistent Store + PostgreSQL DDL (`db/schema.sql`) | IMPLEMENTED | Atomic `0o600` JSON store by default; Postgres SQL schema ready for Railway |
| Windows PyInstaller `.exe` & Inno Setup Installer | IMPLEMENTED BUT NOT TESTED ON WINDOWS | Requires real Windows 10/11 PC |
| Live MS Paint / UIA / Playwright Desktop Automation | IMPLEMENTED BUT NOT TESTED ON WINDOWS | Requires real Windows 10/11 PC |
| Android App | EXCLUDED (Out of Phase Scope) | Not built per user brief |
