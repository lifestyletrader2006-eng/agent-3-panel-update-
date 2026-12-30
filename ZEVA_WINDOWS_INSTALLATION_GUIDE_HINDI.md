# ZEVA Windows Companion — Installation & Pairing Guide (Hindi / Hinglish)

**Owner:** DM  
**Canonical Source:** `windows_companion/` (packaged as `MyAIAgent-Windows-Source.zip`)

> **Honest Status Note:** Windows `.exe` compilation (PyInstaller), Inno Setup installer (`installer.iss`), live MS Paint drawing, UI Automation, aur Playwright browser automation ko real Windows 10/11 PC par test karna zaroori hai. Ye Linux build environment mein compile/run nahi kiye ja sakte.

---

## 1. Windows Source Download Karein

1. ZEVA Website open karein → **Advanced → Downloads** par jayein (ya `/api/companion/download`).
2. `MyAIAgent-Windows-Source.zip` download karke extract karein (e.g. `C:\ZEVA-Companion\`).

---

## 2. Quick Start (Python se chalayein)

1. Python 3.10+ install karein (**Add Python to PATH** tick rakhein).
2. Extracted folder mein `start.bat` double-click karein.
3. Pehli baar ye `requirements.txt` install karega aur desktop companion launch kar dega.

---

## 3. Central ZEVA Brain Se Secure Pairing (No Local Gemini Key Needed!)

Ab Windows PC par alag se Gemini API key dalna zaroori **nahi** hai!

1. ZEVA Website → **Advanced** tab open karein (Advance Password se unlock karein) → **Connected Devices** par jayein.
2. Apne PC ka naam likhein aur **Pairing Code** button dabayein → aapko **6-character code** milega (10 minute ke liye valid).
3. Windows Companion App → **Settings → Remote Task Relay** open karein:
   - **Use Central ZEVA Brain** switch ko **ON** rakhein.
   - Website HTTPS URL dalein (e.g. `https://your-zeva-site.up.railway.app`).
   - 6-char Pairing Code paste karein aur **Pair Code** click karein.
4. Scoped device token automatically **Windows Credential Manager (`keyring`)** mein safely save ho jayega — plain JSON config mein kabhi nahi!
5. **Save Settings** click karein.

---

## 4. Optional Offline Local Mode

Agar internet na ho, to aap Settings mein optional local Gemini key ya local Ollama endpoint configure kar sakte hain.

---

## 5. EXE / Installer Banana (Optional — Real Windows PC par)

- `build_exe.bat` run karke PyInstaller `.exe` build karein.
- Inno Setup ke saath `installer.iss` compile karke `MyAIAgentSetup.exe` banayein.
