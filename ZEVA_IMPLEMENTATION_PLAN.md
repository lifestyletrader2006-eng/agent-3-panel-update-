# ZEVA AI Agent — Implementation Plan

> Creator & Owner: **DM** · Scope: **Website + Windows Desktop Companion** (Android excluded from this phase)

## 1. Phase 0 Audit Findings (Verified Against Source Code)

After inspecting the full Website (`app/`, `components/`, `lib/`, `server.ts`) and canonical Windows Companion (`windows_companion/`):

### Critical Issues Found & To Fix
1. **Unauthenticated Remote Device & Provider APIs (High Security Risk)**
   - `/api/remote/devices`, `/api/remote/devices/[id]`, `/api/remote/tasks`, `/api/remote/tasks/[id]/cancel`, `/api/remote/sync` (GET), `/api/remote/stream` (GET), and `/api/providers` (GET/PUT/POST) currently accept unauthenticated requests.
   - Any visitor can list devices, create pairing tokens, revoke devices, enqueue/cancel tasks, read live event streams, or change AI provider routing.
2. **In-Memory Data Stores**
   - `lib/remote-relay.ts` uses `globalThis` Maps (`devices`, `tasks`, `sharedMessages`, `sharedEvents`).
   - `lib/ai-providers.ts` uses `globalThis.__zevaTaskRouting`.
   - Conversations, memory, and task history live only in browser `localStorage`.
   - All of these reset on server restart and cannot sync securely across devices.
3. **Missing Multi-Dashboard Split & Advance Mode Security Gate**
   - Current UI (`components/AgentDashboard.tsx`) mixes simple companion chat, advanced Windows tools, diagnostics, and AI model settings into one flat 17-tab sidebar.
   - There is no separate **Simple Dashboard** (Advance OFF by default), **Advanced Dashboard** (server-verified Advance Password gate + real device control), or **Admin Dashboard** (server-authenticated owner console).
4. **Missing Encrypted Multi-Key Vault & Automatic Key Rotation**
   - `lib/ai-providers.ts` only checks single `process.env.*` variables (Gemini, OpenAI, Anthropic, Groq, OpenRouter, Ollama, custom).
   - Missing providers requested: **Together AI**, **Fireworks AI**, **Cloudflare Workers AI**.
   - No encrypted multi-key storage per provider, no Retry-After/backoff key rotation, no capability-aware routing enforcement, no per-call usage/latency/error telemetry table, and no automated provider/model detection flow.
5. **Missing Centralized Auth, Admin Settings, Audit Log & Health Endpoint**
   - No Admin login (username/password with `scrypt` hashing, HTTP-only session cookies, CSRF origin validation, login rate limiting, logout all sessions, password change, first-run bootstrap setup claim).
   - No Advance Mode password gate enforced server-side.
   - No `/api/health` endpoint for Railway deployment monitoring.
6. **Canonical Windows Companion Check**
   - Only one Windows source exists inside the repo (`/windows_companion/`), packaged into `/public/downloads/MyAIAgent-Windows-Source.zip` by `scripts/build-windows-zip.mjs`.
   - `app/api/companion/meta/route.ts` `REQUIRED_FILES` is missing `computer_use.py` and `browser_workflows.py` (out of sync with `download/route.ts` and `build-windows-zip.mjs`).
   - `windows_companion/desktop_app.py` still assumes a local Gemini key in Windows Credential Manager for normal online chat — needs a **Central ZEVA Brain** mode (`POST /api/remote/brain` authenticated by device Bearer token) so Windows does NOT need its own Gemini API key for online operation, keeping local offline AI strictly optional.
   - `windows_companion/config.example.json` and `desktop_app.py` need short-lived pairing code redemption support in addition to device tokens.

---

## 2. Target Architecture

```
┌─────────────────────────────────────────────────────────────────────────┐
│                          ZEVA Website (Next.js)                         │
│   ┌───────────────────┐  ┌─────────────────────┐  ┌─────────────────┐  │
│   │  Simple Dashboard │  │  Advanced Dashboard │  │ Admin Dashboard │  │
│   │  (Advance OFF by  │  │  (Advance Password  │  │ (Owner Session  │  │
│   │   default)        │  │   Gate + Live PCs)  │  │  + Key Vault)   │  │
│   └─────────┬─────────┘  └──────────┬──────────┘  └────────┬────────┘  │
└─────────────┼───────────────────────┼──────────────────────┼───────────┘
              │                       │                      │
              ▼                       ▼                      ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    Centralized ZEVA Backend (API + WS)                  │
│  • Auth & RBAC (Admin sessions, Advance Mode tokens, Device tokens)     │
│  • Encrypted API Key Vault (AES-256-GCM via server ENCRYPTION_KEY)      │
│  • Capability-Aware Multi-Provider AI Orchestrator + Key Rotation       │
│  • Knowledge Library / RAG Engine + Web Research Citations              │
│  • Authenticated Remote Device Relay (HTTPS Outbound + SSE Stream)      │
│  • Audit Logging, Rate Limiting, Input Validation & SSRF Guards         │
└─────────────────────────────┬────────────────────┬──────────────────────┘
                              │                    │
                   Persistent Cloud DB    Outbound HTTPS (Device Token)
                              │                    │
                              ▼                    ▼
                  ┌───────────────────┐  ┌──────────────────────────────┐
                  │ Persistent Store  │  │ Windows Desktop Companion    │
                  │ (Admin, Vault,    │  │ • Floating ZEVA Vector Robot │
                  │  Routing, Memory, │  │ • Central Brain Client       │
                  │  Devices, Tasks,  │  │ • Computer Use & Approval    │
                  │  Audit, Usage)    │  │ • Browser Workflows & OCR    │
                  └───────────────────┘  └──────────────────────────────┘
```

---

## 3. Phased Upgrade Roadmap

1. **Phase A — Persistence Layer & Security Core**
   - Provision persistent database storage and wire server-side data layer (with clean repository abstraction so deployments can persist durably across restarts and Railway).
   - Implement `lib/security.ts`: AES-256-GCM key vault encryption (keyed strictly by `ZEVA_ENCRYPTION_KEY` env var with safe ephemeral fallback warning), `scrypt` password hashing, constant-time compare, signed HTTP-only session cookies (`HttpOnly; Secure; SameSite=None; Partitioned` + Origin CSRF guard), login rate limiting, SSRF host validation, secret redaction.
   - Implement Admin Auth (`/api/admin/auth/status`, `/bootstrap`, `/login`, `/logout`, `/logout-all`, `/password`) and Advance Mode Gate (`/api/advance/unlock`, `/status`, `/lock`).
2. **Phase B — Multi-API Key Vault & Capability-Aware ZEVA Brain**
   - Expand `lib/ai-providers.ts` with all 10 providers: Google Gemini, OpenAI, Anthropic, Groq, OpenRouter, Together AI, Fireworks AI, Cloudflare Workers AI, Ollama, and Custom OpenAI-compatible APIs.
   - Build `lib/zeva-vault.ts` (encrypted multi-key CRUD, masked previews, primary/backup priority, health/error tracking, revoke/delete, export-safe backup stripping secrets).
   - Build `lib/zeva-orchestrator.ts` (13 task categories, capability checks so images never go to text-only models and tool tasks never go to non-tool models, key rotation respecting `Retry-After` and bounded exponential backoff, real latency/provider/model usage recording).
   - Build Admin API routes (`/api/admin/settings`, `/api/admin/vault`, `/api/admin/vault/test`, `/api/admin/routing`, `/api/admin/audit`, `/api/admin/usage`, `/api/admin/backup`, `/api/admin/memory`, `/api/admin/devices`).
   - Add `/api/health` for Railway.
3. **Phase C — Remote Device Pairing Security & Central Brain Endpoint**
   - Protect `/api/remote/*` endpoints: browser reads/mutations require authenticated Admin OR unlocked Advance Mode session; Windows PC endpoints require valid hashed Device Bearer token.
   - Add short-lived pairing code flow (`/api/remote/pairing-code` → `/api/remote/devices/pair`), token rotation, immediate revocation, and `POST /api/remote/brain` so the Windows PC uses the central ZEVA Brain without storing its own Gemini API key.
   - Enforce Advance Mode server-side: when Advance is OFF, computer-control intents return the required message: `"My owner has not granted computer-control permission. Please enable Advance Mode."`
4. **Phase D — Three Professional Dashboards**
   - Clean, domain-native dark/light UI with three dedicated views switched cleanly from the workspace:
     - **Simple Dashboard** (Default): Animated ZEVA robot centerpiece, Start/Stop Bot, Advance ON/OFF switch (defaults OFF), friendly Welcome message, Text & Voice chat, Chat history + Clear conversation, real connection status, Hindi/Hinglish/English/Gujarati selector.
     - **Advanced Dashboard**: Password-gated via server Advance Password verification; shows real connected Windows devices, active window, running task, Computer Use controls, Browser workflows, File/Doc studio, Screen inspection, Task timeline & approval, Pause/Resume/Cancel/Emergency Stop, Pairing/Revocation, Diagnostics & Voice Diagnostics.
     - **Admin Dashboard**: Secure username/password login (with first-run owner claim setup if unconfigured); all 15 requested sections (General, AI Providers, API Key Vault, Model Manager, Task-wise Routing, Voice Settings, Robot Appearance & Personality, Device Manager, Permissions & Security, Memory & Knowledge, Chat History, Task History, System Diagnostics, Usage & Cost Monitoring, Backup & Restore).
5. **Phase E — Windows Companion Upgrade & Installer Sync**
   - Sync `app/api/companion/meta/route.ts` `REQUIRED_FILES` with `download/route.ts` and `scripts/build-windows-zip.mjs`.
   - Upgrade `windows_companion/desktop_app.py` to support **Central ZEVA Brain** mode (remote HTTPS `/api/remote/brain` with device token, zero local Gemini key needed online, optional local AI fallback) and pairing code redemption.
   - Verify SHA-256 checksum & GitHub Actions workflow `.github/workflows/build-windows.yml`, rebuild `MyAIAgent-Windows-Source.zip`.
6. **Phase F — Testing, Build Verification & Complete Documentation**
   - Add automated tests covering Admin auth, bootstrap lock, encryption vault, provider detection, routing & capability guards, key rotation/fallback, pairing codes, device auth/revocation, Advance OFF blocking, secret redaction, and backup sanitization.
   - Run full TS + Python tests, `compile_applet`, and `lint_applet`.
   - Deliver all 7 required reports/guides in English and Hindi:
     1. `ZEVA_IMPLEMENTATION_PLAN.md`
     2. `ZEVA_FEATURE_STATUS.md`
     3. `ZEVA_SECURITY_REPORT.md`
     4. `ZEVA_DEPLOYMENT_GUIDE_HINDI.md`
     5. `ZEVA_WINDOWS_INSTALLATION_GUIDE_HINDI.md`
     6. `ZEVA_API_CONFIGURATION_GUIDE_HINDI.md`
     7. `ZEVA_TEST_REPORT.md`
