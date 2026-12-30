import { NextResponse } from 'next/server';
import { getStore } from '@/lib/zeva-store';
import { getPrimaryProviderKey, getProviderStatusesSummary } from '@/lib/zeva-vault';

export const dynamic = 'force-dynamic';

/**
 * Returns non-secret server voice capability status so the UI can honestly
 * pick the best available STT, TTS, and chat provider independently.
 */
export async function GET() {
  const store = getStore();
  const groqReady = Boolean(getPrimaryProviderKey('groq'));
  const geminiReady = Boolean(getPrimaryProviderKey('gemini'));
  const openaiReady = Boolean(getPrimaryProviderKey('openai'));
  const openrouterReady = Boolean(getPrimaryProviderKey('openrouter'));
  const providers = getProviderStatusesSummary().filter((p) => p.configured);
  const chatRoute = store.taskRouting.find((r) => r.task === 'general_chat');
  const ttsRoute = store.taskRouting.find((r) => r.task === 'speech_output');

  return NextResponse.json({
    ok: true,
    stt: {
      groqWhisper: groqReady,
      openaiWhisper: openaiReady,
      browserWebSpeechFallback: true,
    },
    tts: {
      geminiTts: geminiReady,
      openaiTts: openaiReady,
      browserSpeechSynthesisFallback: true,
      routedProvider: ttsRoute?.primaryProvider || 'gemini',
    },
    live: {
      geminiLiveWs: geminiReady,
    },
    chat: {
      anyConfigured: providers.some((p) => p.defaultCapabilities.text),
      routedProvider: chatRoute?.primaryProvider || 'gemini',
      routedModel: chatRoute?.primaryModel || '',
      groqReady,
      openrouterReady,
      geminiReady,
      openaiReady,
    },
  });
}
