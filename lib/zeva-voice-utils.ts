export type DetectedSpokenLang = 'hi' | 'hinglish' | 'en' | 'gu';

export interface SpokenLanguageInfo {
  code: DetectedSpokenLang;
  bcp47: 'hi-IN' | 'en-IN' | 'en-US' | 'gu-IN';
  label: string;
}

const HINGLISH_HINT_RE =
  /\b(kya|hai|hain|hoon|hu|mera|meri|mere|tum|aap|kaise|kaisi|kaho|batao|bataiye|samjhao|samjho|karo|karna|karenge|karungi|kholo|khol|banao|bana|dekho|sun|suno|ruko|chup|band|shuru|nahi|nahin|haan|hanji|achha|accha|theek|thik|bohot|bahut|thoda|abhi|baad|kyun|kyunki|lekin|aur|mein|me|se|ko|ka|ki|ke|pe|par|bhai|dost|yaar|madad|kaam|naam|samay|waqt|ghar|ped|phool|tara|gola|gaadi|chutkula|mazak|sote|so\s+jao|uth\s+jao|gaana|hansi)\b/i;

/**
 * Detects spoken language across Hindi (Devanagari), Gujarati, Hinglish, and English.
 */
export function detectSpokenLanguage(text: string): SpokenLanguageInfo {
  const cleaned = (text || '').trim();
  if (!cleaned) {
    return { code: 'en', bcp47: 'en-IN', label: 'English' };
  }

  // Script-level detection (highest confidence)
  if (/[\u0A80-\u0AFF]/.test(cleaned)) {
    return { code: 'gu', bcp47: 'gu-IN', label: 'Gujarati' };
  }
  if (/[\u0900-\u097F]/.test(cleaned)) {
    return { code: 'hi', bcp47: 'hi-IN', label: 'Hindi' };
  }

  // Token-level detection for Romanized Hindi / Hinglish
  const words = cleaned.toLowerCase().split(/\s+/).filter(Boolean);
  let hinglishHits = 0;
  for (const w of words) {
    const bare = w.replace(/[^a-z]/g, '');
    if (bare && HINGLISH_HINT_RE.test(bare)) hinglishHits += 1;
  }

  if (hinglishHits >= 2 || (words.length <= 4 && hinglishHits >= 1)) {
    return { code: 'hinglish', bcp47: 'hi-IN', label: 'Hinglish' };
  }

  return { code: 'en', bcp47: 'en-IN', label: 'English' };
}

export interface OfflineVoiceCommandMatch {
  matched: boolean;
  action:
    | 'greeting'
    | 'time'
    | 'date'
    | 'identity'
    | 'stop_speaking'
    | 'pause'
    | 'resume'
    | 'sleep'
    | 'wake'
    | 'clear_chat'
    | 'offline_help'
    | 'switch_hindi'
    | 'switch_english';
  reply: string;
  detectedLang: SpokenLanguageInfo;
}

/**
 * Deterministic, zero-AI predefined voice commands that work offline and instantaneously.
 * Honestly scoped to basic commands — never pretends to support open-ended AI chat offline.
 */
export function matchOfflineVoiceCommand(text: string): OfflineVoiceCommandMatch | null {
  const cleaned = (text || '').trim();
  if (!cleaned || cleaned.length > 90) return null;
  const low = cleaned
    .toLowerCase()
    .replace(/^(?:hey|hi|hello|हे)\s+(?:zeva|zeba|jeva|zeeva|ज़ेवा|जेवा)[,:\s-]*/i, '')
    .trim();
  const lang = detectSpokenLanguage(cleaned);

  // Stop / Interrupt speaking
  if (/^(stop|stop speaking|ruko|ruk jao|chup|chup ho jao|quiet|bas|band karo|रुको|चुप हो जाओ|चुप|बंद करो)[.!?]?$/i.test(low)) {
    return {
      matched: true,
      action: 'stop_speaking',
      detectedLang: lang,
      reply:
        lang.code === 'hi'
          ? 'ठीक है, मैं रुक गई।'
          : lang.code === 'hinglish'
          ? 'Theek hai, main ruk gayi.'
          : 'Okay, stopped.',
    };
  }

  if (/^(pause|wait|hold on|ek second|रुको एक सेकंड|ठहरो)[.!?]?$/i.test(low)) {
    return {
      matched: true,
      action: 'pause',
      detectedLang: lang,
      reply:
        lang.code === 'hi'
          ? 'ठीक है, मैंने पॉज़ कर दिया है।'
          : lang.code === 'hinglish'
          ? 'Theek hai, pause kar diya hai.'
          : 'Paused. Say resume whenever you are ready.',
    };
  }

  if (/^(resume|continue|start again|wapas shuru|phir se shuru|फिर से शुरू|जारी रखो)[.!?]?$/i.test(low)) {
    return {
      matched: true,
      action: 'resume',
      detectedLang: lang,
      reply:
        lang.code === 'hi'
          ? 'जी, मैं फिर से सुन रही हूँ।'
          : lang.code === 'hinglish'
          ? 'Haanji, main phir se sun rahi hoon.'
          : 'I am listening again.',
    };
  }

  if (/^(sleep|so jao|go to sleep|sleep mode|सो जाओ)[.!?]?$/i.test(low)) {
    return {
      matched: true,
      action: 'sleep',
      detectedLang: lang,
      reply:
        lang.code === 'hi'
          ? 'ठीक है, आराम कर रही हूँ। बुलाने के लिए "Hey ZEVA" कहें।'
          : lang.code === 'hinglish'
          ? 'Theek hai, so rahi hoon. Bulane ke liye "Hey ZEVA" boliye.'
          : 'Going to sleep. Say "Hey ZEVA" to wake me.',
    };
  }

  if (/^(wake up|uth jao|jaago|उठ जाओ|जागो)[.!?]?$/i.test(low)) {
    return {
      matched: true,
      action: 'wake',
      detectedLang: lang,
      reply:
        lang.code === 'hi'
          ? 'मैं जाग गई हूँ! बोलिए क्या मदद करूँ?'
          : lang.code === 'hinglish'
          ? 'Main jaag gayi hoon! Bolo kya help karoon?'
          : 'I am awake and listening!',
    };
  }

  if (/^(clear chat|clear conversation|chat saaf karo|चैट साफ़ करो)[.!?]?$/i.test(low)) {
    return {
      matched: true,
      action: 'clear_chat',
      detectedLang: lang,
      reply:
        lang.code === 'hi'
          ? 'चैट साफ़ कर दी गई है।'
          : lang.code === 'hinglish'
          ? 'Chat clear kar di gayi hai.'
          : 'Conversation cleared.',
    };
  }

  if (/^(switch to hindi|speak hindi|hindi mein bolo|हिंदी में बोलो)[.!?]?$/i.test(low)) {
    return {
      matched: true,
      action: 'switch_hindi',
      detectedLang: { code: 'hi', bcp47: 'hi-IN', label: 'Hindi' },
      reply: 'ठीक है, अब मैं हिंदी में बात करूँगी।',
    };
  }

  if (/^(switch to english|speak english|english mein bolo|अंग्रेजी में बोलो)[.!?]?$/i.test(low)) {
    return {
      matched: true,
      action: 'switch_english',
      detectedLang: { code: 'en', bcp47: 'en-IN', label: 'English' },
      reply: 'Sure, I will speak in English now.',
    };
  }

  // Time
  if (/\b(what(?:'s| is)? the time|current time|time kya hai|kitne baje|samay kya)\b|समय क्या|कितने बजे|टाइम क्या/i.test(low)) {
    const now = new Date();
    const formatted = now.toLocaleTimeString(lang.code === 'hi' ? 'hi-IN' : 'en-IN', {
      hour: '2-digit',
      minute: '2-digit',
    });
    return {
      matched: true,
      action: 'time',
      detectedLang: lang,
      reply:
        lang.code === 'hi'
          ? `अभी समय है ${formatted}।`
          : lang.code === 'hinglish'
          ? `Abhi time ${formatted} hua hai.`
          : `It is currently ${formatted}.`,
    };
  }

  // Date
  if (/\b(what(?:'s| is)? (?:the )?date|today(?:'?s)? date|aaj ki date|aaj kaun sa din|tareekh)\b|आज की तारीख|आज क्या तारीख/i.test(low)) {
    const now = new Date();
    const formatted = now.toLocaleDateString(lang.code === 'hi' ? 'hi-IN' : 'en-IN', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    return {
      matched: true,
      action: 'date',
      detectedLang: lang,
      reply:
        lang.code === 'hi'
          ? `आज ${formatted} है।`
          : lang.code === 'hinglish'
          ? `Aaj ${formatted} hai.`
          : `Today is ${formatted}.`,
    };
  }

  // Identity
  if (/^(who are you|what is your name|tum kaun ho|aap kaun ho|mera assistant kaun|तुम कौन हो|आपका नाम क्या है)[.!?]?$/i.test(low)) {
    return {
      matched: true,
      action: 'identity',
      detectedLang: lang,
      reply:
        lang.code === 'hi'
          ? 'मैं ज़ेवा हूँ, DM की पर्सनल AI असिस्टेंट!'
          : lang.code === 'hinglish'
          ? 'Main ZEVA hoon, DM ki personal AI assistant!'
          : "I'm ZEVA, DM's personal AI assistant!",
    };
  }

  // Offline / Help
  if (/^(offline help|what can you do offline|offline commands|help|मदद|ऑफलाइन कमांड)[.!?]?$/i.test(low)) {
    return {
      matched: true,
      action: 'offline_help',
      detectedLang: lang,
      reply:
        lang.code === 'hi'
          ? 'ऑफलाइन मोड में मैं केवल बेसिक कमांड कर सकती हूँ: समय, तारीख, रुको, पॉज़, सो जाओ, उठ जाओ, और चैट साफ़ करना। बड़े सवालों के लिए इंटरनेट व AI प्रोवाइडर ज़रूरी है।'
          : lang.code === 'hinglish'
          ? 'Offline mode mein sirf basic commands chalti hain: time, date, stop, pause, sleep, wake, aur clear chat. Smart conversation ke liye internet aur AI provider chahiye.'
          : 'Offline mode supports only basic local commands: time, date, stop, pause, sleep, wake, switch language, and clear chat. Full AI conversation requires internet and a configured AI provider.',
    };
  }

  // Pure greeting
  if (/^(hi|hello|hey|namaste|namaskar|good morning|good afternoon|good evening|नमस्ते|हाय|हैलो)[.!?]?$/i.test(low)) {
    return {
      matched: true,
      action: 'greeting',
      detectedLang: lang,
      reply:
        lang.code === 'hi'
          ? 'नमस्ते! मैं ज़ेवा हूँ। बताइए, आज क्या बात करें?'
          : lang.code === 'hinglish'
          ? 'Hey! Main ZEVA hoon. Bolo aaj kya help karoon?'
          : 'Hello! I am ZEVA. What would you like to talk about?',
    };
  }

  return null;
}

/**
 * Picks the best natural SpeechSynthesis voice available on the user's device
 * matching the target language (Hindi, Hinglish/Indian English, Gujarati, English).
 */
export function selectBestBrowserVoice(
  voices: SpeechSynthesisVoice[],
  bcp47: 'hi-IN' | 'en-IN' | 'en-US' | 'gu-IN'
): SpeechSynthesisVoice | null {
  if (!voices || voices.length === 0) return null;

  const targetLower = bcp47.toLowerCase();
  const langPrefix = targetLower.split('-')[0];

  const scoreVoice = (v: SpeechSynthesisVoice): number => {
    const vLang = (v.lang || '').toLowerCase();
    const name = (v.name || '').toLowerCase();
    let score = 0;

    if (vLang === targetLower) score += 50;
    else if (vLang.startsWith(`${langPrefix}-`) || vLang === langPrefix) score += 35;
    else if (langPrefix === 'hi' && vLang === 'en-in') score += 10;

    // Prefer natural / neural / Google / Microsoft Online voices
    if (name.includes('natural') || name.includes('neural')) score += 25;
    if (name.includes('google')) score += 15;
    if (name.includes('microsoft')) score += 12;
    if (name.includes('swara') || name.includes('neerja') || name.includes('heera') || name.includes('kalpana') || name.includes('aria') || name.includes('jenny') || name.includes('samantha')) {
      score += 10;
    }
    return score;
  };

  let best: SpeechSynthesisVoice | null = null;
  let bestScore = 0;
  for (const v of voices) {
    const s = scoreVoice(v);
    if (s > bestScore) {
      bestScore = s;
      best = v;
    }
  }
  return best || voices[0];
}
