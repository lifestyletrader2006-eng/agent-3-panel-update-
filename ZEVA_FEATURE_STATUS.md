# ZEVA AI Agent — Baseline Feature Status Audit (Phase 0)

> Audited directly against the live source code (not solely from prior audit reports).

Status Legend:
- **FULL** — Fully implemented and working in code.
- **PARTIAL** — Implemented in part; needs upgrade/hardening/wiring.
- **UI_ONLY** — UI present without full backend/persistence.
- **BACKEND_ONLY** — Backend route exists without full UI or auth guard.
- **MISSING** — Not yet implemented.
- **WIN_ONLY** — Implemented for Windows 10/11 desktop; cannot execute on Linux cloud host.

## Website & Backend Baseline

| Feature | Status | Verified Location | Audit Notes |
| --- | --- | --- | --- |
| Animated ZEVA vector robot + 15 activities | FULL | `components/zeva/*` | Smooth SVG/motion animations, blink/gaze/mouth sync, sleep/dance/spin/wave tricks. |
| Gemini Live bidirectional voice (`/api/live-ws`) | FULL | `server.ts`, `lib/use-gemini-live.ts` | Supports 16kHz PCM in / 24kHz PCM out, barge-in, tool calls, live latency metrics. |
| Hindi / Gujarati / English TTS (streaming PCM + WAV) | FULL | `app/api/agent/tts/route.ts`, `lib/tts-cache.ts` | LRU cache, AbortController cancel, sentence chunking. |
| Command planning + instant fast-path | FULL | `app/api/agent/command/route.ts`, `lib/fast-command-router.ts` | Supports Hindi, Hinglish, Gujarati, English; routes allowlisted actions safely. |
| Vision single-image analysis | FULL | `app/api/agent/vision/route.ts` | Base64 PNG/JPEG/WebP, password/OTP safety prompt. |
| Computer-Use Vision planner & verifier | FULL | `app/api/agent/computer-use/route.ts` | Structured JSON schema for plan & verify modes. |
| Browser/AI Studio workflows + SSRF preview check | FULL | `app/api/agent/workflows/route.ts` | Bounded 3/3 repair loop, SSRF-safe HTTP check. |
| Document Studio (`.md/.txt/.csv/.svg`) | FULL | `app/api/documents/generate/route.ts` | Script-stripped SVG guard. |
| Knowledge Library ingest & keyword RAG | PARTIAL | `app/api/knowledge/ingest/route.ts`, `lib/knowledge.ts` | Supports PDF/TXT/MD; stored only in `localStorage`. Needs DOCX/CSV/URL support & durable storage. |
| Multi-provider AI status & test | PARTIAL | `lib/ai-providers.ts`, `app/api/providers/route.ts` | Only 7 providers via single `process.env` vars; missing Together AI, Fireworks AI, Cloudflare Workers AI, encrypted multi-key vault, key rotation, capability-aware routing, usage tracking. |
| Remote relay (devices, tasks, sync, SSE stream) | PARTIAL | `lib/remote-relay.ts`, `app/api/remote/*` | **Critical**: In-memory `globalThis` Maps + **unauthenticated** GET/POST/DELETE browser endpoints. Missing pairing codes and Central Brain endpoint. |
| Simple / Advanced / Admin Dashboard split | MISSING | `components/AgentDashboard.tsx` | Single flat 17-tab view; no Advance OFF default gate, no Admin login/console. |
| Admin Authentication & RBAC | MISSING | — | No username/password auth, HTTP-only sessions, rate limiting, CSRF checks, or logout-all. |
| Advance Mode Password Gate | MISSING | — | No server-verified Advance Mode unlock/lock/session state. |
| Persistent Database | MISSING | — | Relies on `globalThis` Maps and browser `localStorage`. |
| Usage & Cost Monitoring + Audit Log | MISSING | — | No per-request provider/model/latency/error telemetry or security audit log. |
| Backup & Restore (secret-safe) | MISSING | — | No config export/import stripping secrets. |
| Railway Health Endpoint (`/api/health`) | MISSING | — | Needed for Railway deployment health checks. |

## Windows Desktop Companion Baseline (`windows_companion/`)

| Feature | Status | Verified Location | Audit Notes |
| --- | --- | --- | --- |
| Canonical single source | FULL | `windows_companion/` | Single source bundled into `public/downloads/MyAIAgent-Windows-Source.zip` (note: `meta/route.ts` `REQUIRED_FILES` is missing `computer_use.py` and `browser_workflows.py`). |
| Floating vector ZEVA robot + motion engine | WIN_ONLY | `windows_companion/zeva_robot.py` | Layered vector canvas, critically damped roaming, never moves OS mouse cursor. |
| Localhost authenticated HTTP bridge (`127.0.0.1:8765`) | FULL | `windows_companion/companion_server.py` | Constant-time Bearer token, Origin allowlist, bounded body drain, rate limiting. |
| Allowlisted actions (Paint, Chrome, Notepad, Calc, Downloads) | WIN_ONLY | `windows_companion/actions.py` | Approval-gated; PyAutoGUI failsafe enabled. |
| Computer-Use framework (UIA, OCR, Office, Chrome) | WIN_ONLY | `windows_companion/computer_use.py` | Honest missing-dependency reporting; Pause/Resume/Cancel/Emergency Stop. |
| Browser Workflows (Playwright + MP4 SHA-256) | WIN_ONLY | `windows_companion/browser_workflows.py` | Strict host allowlist; login/OTP/CAPTCHA manual handoff. |
| Central ZEVA Brain online mode (no local key needed) | MISSING | `windows_companion/desktop_app.py` | Currently requires local Gemini key in Credential Manager for desktop chat. Needs outbound `/api/remote/brain` client. |
| Short-lived pairing code redemption | MISSING | `windows_companion/desktop_app.py` | Currently only pastes raw device token manually. |
| PyInstaller `.exe` & Inno Setup installer | WIN_ONLY | `.github/workflows/build-windows.yml`, `installer.iss`, `build_exe.bat` | Includes SHA-256 checksum & asset checks; requires Windows runner to compile. |
