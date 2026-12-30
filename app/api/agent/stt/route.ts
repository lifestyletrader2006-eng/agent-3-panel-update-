import { NextRequest, NextResponse } from 'next/server';
import { getPrimaryProviderKey } from '@/lib/zeva-vault';

export const dynamic = 'force-dynamic';

const MAX_AUDIO_BYTES = 6 * 1024 * 1024; // 6 MB cap

/**
 * Independent Speech-to-Text (STT) route.
 * - Prefers Groq Whisper (`whisper-large-v3-turbo`) when GROQ_API_KEY (Vault or env) is configured.
 * - Falls back to OpenAI Whisper (`whisper-1`) if OPENAI_API_KEY is configured and user permits it.
 * - Never forces Gemini and never silently calls paid services.
 * - If no server STT key is configured, returns 503 with `fallback: 'browser_speech_recognition'`
 *   so the client smoothly uses the free browser Web Speech API without fake errors.
 */
export async function POST(req: NextRequest) {
  const groqKey = getPrimaryProviderKey('groq');
  const openaiKey = getPrimaryProviderKey('openai');

  if (!groqKey && !openaiKey) {
    return NextResponse.json(
      {
        ok: false,
        error:
          'No server Speech-to-Text provider is configured (Groq or OpenAI key). Use browser Web Speech API recognition or text input.',
        fallback: 'browser_speech_recognition',
      },
      { status: 503 }
    );
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ ok: false, error: 'Expected multipart form-data with audio file.' }, { status: 400 });
  }

  const file = formData.get('audio');
  if (!(file instanceof File) || file.size <= 0) {
    return NextResponse.json({ ok: false, error: 'Audio recording is missing or empty.' }, { status: 400 });
  }
  if (file.size > MAX_AUDIO_BYTES) {
    return NextResponse.json({ ok: false, error: 'Audio clip exceeds the 6 MB limit.' }, { status: 400 });
  }

  const langHintRaw = String(formData.get('language') || '').trim().toLowerCase();
  // Map BCP-47 hints to ISO-639-1 for Whisper (omit for auto-detect)
  const whisperLang =
    langHintRaw === 'hi' || langHintRaw === 'hi-in'
      ? 'hi'
      : langHintRaw === 'en' || langHintRaw === 'en-in' || langHintRaw === 'en-us'
      ? 'en'
      : langHintRaw === 'gu' || langHintRaw === 'gu-in'
      ? 'gu'
      : '';

  // Allow caller to forbid paid OpenAI fallback (default: strict free-first — only use Groq unless OpenAI explicitly requested)
  const allowPaidOpenAi = String(formData.get('allowOpenAi') || 'false') === 'true';

  if (groqKey) {
    try {
      const upstream = new FormData();
      upstream.append('file', file, file.name || 'speech.webm');
      upstream.append('model', 'whisper-large-v3-turbo');
      upstream.append('response_format', 'verbose_json');
      if (whisperLang) upstream.append('language', whisperLang);

      const res = await fetch(`${groqKey.baseUrl}/audio/transcriptions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${groqKey.apiKey}`,
          ...groqKey.customHeaders,
        },
        body: upstream,
      });

      const data = (await res.json().catch(() => ({}))) as {
        text?: string;
        language?: string;
        error?: { message?: string };
      };

      if (!res.ok) {
        return NextResponse.json(
          {
            ok: false,
            error: data.error?.message || `Groq Whisper returned HTTP ${res.status}.`,
            fallback: 'browser_speech_recognition',
          },
          { status: res.status === 429 ? 429 : 502 }
        );
      }

      const transcript = (data.text || '').trim();
      return NextResponse.json(
        {
          ok: true,
          text: transcript,
          detectedLanguage: data.language || whisperLang || 'auto',
          providerId: 'groq',
          model: 'whisper-large-v3-turbo',
        },
        { headers: { 'X-Zeva-Stt': 'groq:whisper-large-v3-turbo' } }
      );
    } catch (err) {
      return NextResponse.json(
        {
          ok: false,
          error: err instanceof Error ? err.message.slice(0, 180) : 'Groq STT failed.',
          fallback: 'browser_speech_recognition',
        },
        { status: 502 }
      );
    }
  }

  if (openaiKey && allowPaidOpenAi) {
    try {
      const upstream = new FormData();
      upstream.append('file', file, file.name || 'speech.webm');
      upstream.append('model', 'whisper-1');
      if (whisperLang) upstream.append('language', whisperLang);

      const res = await fetch(`${openaiKey.baseUrl}/audio/transcriptions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${openaiKey.apiKey}`,
          ...openaiKey.customHeaders,
        },
        body: upstream,
      });

      const data = (await res.json().catch(() => ({}))) as {
        text?: string;
        error?: { message?: string };
      };

      if (!res.ok) {
        return NextResponse.json(
          {
            ok: false,
            error: data.error?.message || `OpenAI Whisper returned HTTP ${res.status}.`,
            fallback: 'browser_speech_recognition',
          },
          { status: res.status === 429 ? 429 : 502 }
        );
      }

      return NextResponse.json(
        {
          ok: true,
          text: (data.text || '').trim(),
          detectedLanguage: whisperLang || 'auto',
          providerId: 'openai',
          model: 'whisper-1',
        },
        { headers: { 'X-Zeva-Stt': 'openai:whisper-1' } }
      );
    } catch (err) {
      return NextResponse.json(
        {
          ok: false,
          error: err instanceof Error ? err.message.slice(0, 180) : 'OpenAI STT failed.',
          fallback: 'browser_speech_recognition',
        },
        { status: 502 }
      );
    }
  }

  return NextResponse.json(
    {
      ok: false,
      error:
        'Groq Whisper is not configured, and paid OpenAI STT is disabled unless explicitly enabled. Falling back to browser speech recognition.',
      fallback: 'browser_speech_recognition',
    },
    { status: 503 }
  );
}
