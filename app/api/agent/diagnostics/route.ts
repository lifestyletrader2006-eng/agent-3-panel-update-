import { NextResponse } from 'next/server';
import { getConfiguredModels } from '@/lib/model-config';
import { runBrainTask } from '@/lib/zeva-orchestrator';
import { getStore } from '@/lib/zeva-store';
import { getCandidateKeysForProvider, getProviderStatusesSummary } from '@/lib/zeva-vault';

export const dynamic = 'force-dynamic';

export async function GET() {
  const models = getConfiguredModels();
  const statuses = getProviderStatusesSummary();
  const configuredProviders = statuses.filter((p) => p.configured);
  const hasAnyTextProvider = configuredProviders.some((p) => p.defaultCapabilities.text);
  const hasGeminiKey = getCandidateKeysForProvider('gemini').length > 0;
  const hasOpenAiKey = getCandidateKeysForProvider('openai').length > 0;
  const store = getStore();
  const chatRoute = store.taskRouting.find((r) => r.task === 'general_chat');

  if (!hasAnyTextProvider) {
    return NextResponse.json(
      {
        ok: false,
        keyConfigured: false,
        configuredProviders: [],
        textModel: {
          id: chatRoute ? `${chatRoute.primaryProvider}:${chatRoute.primaryModel}` : models.textModel,
          available: false,
          latencyMs: null,
        },
        liveModel: { id: models.liveModel, ready: false },
        ttsModel: { id: models.ttsModel, ready: false },
        modelWarnings: models.warnings,
        error:
          'No AI provider is configured. Add OpenRouter, Groq, OpenAI, Anthropic, or Gemini in Admin Dashboard -> API Key Vault or server environment variables.',
      },
      { status: 503 }
    );
  }

  const start = Date.now();
  const res = await runBrainTask({
    task: 'general_chat',
    systemInstruction: 'Reply with exactly: OK',
    userPrompt: 'OK',
    maxTokensOverride: 24,
  });
  const latencyMs = Date.now() - start;

  return NextResponse.json(
    {
      ok: res.ok,
      keyConfigured: true,
      configuredProviders: configuredProviders.map((p) => p.id),
      attempts: res.attempts,
      usedFallback: res.usedFallback,
      modelWarnings: models.warnings,
      textModel: {
        id: `${res.providerId}:${res.model}`,
        providerId: res.providerId,
        model: res.model,
        available: res.ok,
        latencyMs,
        reply: res.text.slice(0, 40),
      },
      liveModel: {
        id: models.liveModel,
        ready: hasGeminiKey,
        endpoint: '/api/live-ws',
        note: hasGeminiKey
          ? 'Ready via Gemini Live API.'
          : 'Live bidirectional audio requires a Gemini key (Vault or GEMINI_API_KEY). Text/chat routing remains active via configured providers.',
      },
      ttsModel: {
        id: hasGeminiKey ? models.ttsModel : hasOpenAiKey ? 'openai:gpt-4o-mini-tts' : 'browser-speech-synthesis',
        ready: hasGeminiKey || hasOpenAiKey,
        note: hasGeminiKey
          ? 'Ready via Gemini TTS.'
          : hasOpenAiKey
          ? 'Ready via OpenAI TTS.'
          : 'Server TTS requires a Gemini or OpenAI key; browser SpeechSynthesis remains available client-side.',
      },
      error: res.ok ? undefined : res.error,
      checkedAt: new Date().toISOString(),
    },
    { status: res.ok ? 200 : 502 }
  );
}
