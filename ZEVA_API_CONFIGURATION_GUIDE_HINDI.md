# ZEVA AI — Multi-API Key & Model Routing Guide (Hindi / Hinglish)

**Owner:** DM

---

## 1. Admin Vault Se Multiple API Keys Add Karein

1. ZEVA Website → **Admin** tab open karein aur apne username/password se sign in karein.
2. Left menu se **API Key Vault** select karein.
3. **Provider** choose karein (10 providers supported):
   - Google Gemini (`GEMINI_API_KEY`)
   - OpenAI (`OPENAI_API_KEY`)
   - Anthropic (`ANTHROPIC_API_KEY`)
   - Groq (`GROQ_API_KEY`)
   - OpenRouter (`OPENROUTER_API_KEY`)
   - Together AI (`TOGETHER_API_KEY`)
   - Fireworks AI (`FIREWORKS_API_KEY`)
   - Cloudflare Workers AI (`CLOUDFLARE_API_TOKEN` + `Account ID`)
   - Ollama (Local / Offline Windows PC)
   - Custom OpenAI-Compatible API (Custom HTTPS `/v1` Base URL)
4. API Key paste karein → **Auto-Detect** dabakar prefix hint check karein → **Encrypt & Save Key** click karein.
5. Key server par **AES-256-GCM** se encrypt hokar save hoti hai aur browser mein hamesha masked dikhti hai (e.g. `sk-o••••cdef`).

---

## 2. Live Connection Test & Model Discovery

Har saved key ke saamne **Test** button dabayein:
- Ye real live API call karke key validity check karta hai.
- Actual latency (`ms`) aur discovered models list update karta hai.
- `429 Rate Limit` aane par automatically cooldown set karke next priority key par rotate karta hai.

---

## 3. Task-wise AI Routing (13 Tasks)

**Admin → Task-wise Routing** mein aap har task ke liye alag **Primary** aur **Backup** provider/model choose kar sakte hain:
- `general_chat`, `complex_reasoning`, `education`, `mathematics`, `english`, `coding`, `internet_research`, `screen_understanding`, `computer_use_planning`, `document_creation`, `voice_conversation`, `speech_output`, `error_analysis`.

**Safety Guarantee:** Orchestrator capability-aware hai — image/vision tasks kabhi text-only model ko nahi bheje jaate, aur agar primary key fail ya rate-limit ho to automatic backup rotation chal jaati hai.

---

## 4. Safe Backup Note

**Admin → Backup & Restore** se export hone wali JSON file mein sirf settings, routing rules, memories, aur knowledge metadata hota hai. Aapke **API keys aur passwords** backup file mein kabhi export nahi hote.
