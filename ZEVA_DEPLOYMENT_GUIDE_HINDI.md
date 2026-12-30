# ZEVA AI — Deployment Guide (Hindi / Hinglish)

**Owner:** DM  
**Platform:** Railway (Recommended) — Website + Central ZEVA Brain Backend.

---

## 1. Zaroori Environment Variables (Railway → Variables)

Deployment se pehle Railway service ke **Variables** tab mein ye secrets add karein:

```env
# Server & Data Persistence
ZEVA_DATA_DIR="/data/zeva"
ZEVA_ENCRYPTION_KEY="<64-hex-character-random-key>"

# Owner Admin & Advance Mode Security (Zero hardcoded passwords!)
ZEVA_ADMIN_USERNAME="DM"
ZEVA_ADMIN_PASSWORD="<strong-password-min-8-chars>"
ZEVA_ADVANCE_PASSWORD="<separate-password-min-6-chars>"

# Default Built-in AI Provider (Optional: baaki keys Admin Vault se add ho sakti hain)
GEMINI_API_KEY="<your-gemini-api-key>"

# Optional PostgreSQL (Agar aap db/schema.sql use karna chahein)
# DATABASE_URL="postgresql://..."
```

> **`ZEVA_ENCRYPTION_KEY` kaise banayein?**  
> Apne PC terminal mein run karein:  
> `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`

---

## 2. Railway Volume Setup (Data Restart Mein Safe Rakhne Ke Liye)

1. Railway project open karein → apni service par click karein.
2. **Volumes → Add Volume** par jayein.
3. Mount path set karein: `/data/zeva`
4. `ZEVA_DATA_DIR="/data/zeva"` set karein.

Isse aapke Admin settings, encrypted API Key Vault, conversations, memories, pairing codes, aur audit logs container restart ke baad bhi safe rahenge.

---

## 3. PostgreSQL Migration (Optional Production Scale)

Agar aap future mein managed PostgreSQL use karna chahein to repository ke `/db/schema.sql` file mein complete 18-table schema ready diya gaya hai. Isse Railway Postgres par directly run kiya ja sakta hai.

---

## 4. Build & Start Commands

- **Build Command:** `npm run build`
- **Start Command:** `node server.ts`
- **Health Check Path:** `/api/health`

Deployment ke baad `https://<your-railway-domain>/api/health` kholkar check karein:
- `ok: true`
- `storageBackend: "file"` (volume connected)
- `encryptionKeyConfigured: true`

---

## 5. First-Time Login

1. Apni live ZEVA website open karein.
2. Top bar mein **Admin** tab par click karein.
3. Agar `ZEVA_ADMIN_PASSWORD` env var set hai to usse sign in karein.
4. Agar env var unset hai to one-time **First-Run Owner Setup** form se apna username (`DM`), Admin password, aur Advance password set karein.
