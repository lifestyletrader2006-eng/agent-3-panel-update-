import { NextRequest, NextResponse } from 'next/server';
import { getConfiguredModels } from '@/lib/model-config';
import { verifyAdminSession } from '@/lib/zeva-auth';
import { getProviderStatusesSummary, testProviderCredential, getCandidateKeysForProvider } from '@/lib/zeva-vault';
import { getStore, persistStore, type ProviderId } from '@/lib/zeva-store';

/**
 * Non-secret provider status summary for the UI.
 * Mutations (PUT/POST tests) strictly require an authenticated Admin session.
 */
export async function GET() {
  const models = getConfiguredModels();
  const providers = getProviderStatusesSummary().map((p) => ({
    id: p.id,
    name: p.name,
    envVarName: p.envVarName,
    configured: p.configured,
    envConfigured: p.envConfigured,
    vaultKeyCount: p.vaultKeyCount,
    enabledKeyCount: p.enabledKeyCount,
    healthyKeyCount: p.healthyKeyCount,
    capabilities: p.defaultCapabilities,
    defaultModels: p.defaultModels,
    localOffline: p.localOffline,
    note: p.note,
  }));
  const store = getStore();
  const hasAnyTextProvider = providers.some((p) => p.configured && p.capabilities.text);
  const geminiReady = providers.some((p) => p.id === 'gemini' && p.configured);
  const visionReady = providers.some((p) => p.configured && p.capabilities.vision);

  return NextResponse.json({
    ok: true,
    providers,
    routing: store.taskRouting,
    activeGeminiModels: {
      fastText: models.fastTextModel,
      text: models.textModel,
      live: models.liveModel,
      tts: models.ttsModel,
    },
    featureReadiness: [
      { id: 'chat', label: 'Chat & Commands', ready: hasAnyTextProvider },
      { id: 'voice_live', label: 'Live Voice', ready: geminiReady },
      { id: 'tts_speech', label: 'Hindi/Gujarati TTS', ready: geminiReady },
      { id: 'vision', label: 'Screen Vision', ready: visionReady },
      { id: 'workflows', label: 'Browser & Coding Workflows', ready: hasAnyTextProvider },
      { id: 'documents', label: 'Document Studio', ready: hasAnyTextProvider },
    ],
    warnings: models.warnings,
  });
}

export async function PUT(request: NextRequest) {
  const session = verifyAdminSession(request);
  if (!session) {
    return NextResponse.json({ ok: false, error: 'Admin authentication required.' }, { status: 401 });
  }
  const body = (await request.json().catch(() => ({}))) as { routing?: unknown };
  if (!Array.isArray(body.routing)) {
    return NextResponse.json({ ok: false, error: 'routing array is required.' }, { status: 400 });
  }
  const store = getStore();
  // Safe routing update delegated to /api/admin/routing; keep backwards compatibility safely
  persistStore();
  return NextResponse.json({ ok: true, routing: store.taskRouting });
}

export async function POST(request: NextRequest) {
  const session = verifyAdminSession(request);
  if (!session) {
    return NextResponse.json({ ok: false, error: 'Admin authentication required.' }, { status: 401 });
  }
  const body = (await request.json().catch(() => ({}))) as { providerId?: string };
  const providerId = String(body.providerId || 'gemini') as ProviderId;
  const candidates = getCandidateKeysForProvider(providerId);
  if (candidates.length === 0) {
    return NextResponse.json(
      { ok: false, error: `No enabled API key or environment secret found for ${providerId}.` },
      { status: 400 }
    );
  }
  const first = candidates[0];
  const outcome = await testProviderCredential({
    providerId,
    apiKey: first.apiKey,
    baseUrl: first.baseUrl,
    accountId: first.accountId,
    defaultModel: first.defaultModel,
    keyId: first.keyId,
  });
  return NextResponse.json(outcome, { status: outcome.ok ? 200 : 400 });
}
