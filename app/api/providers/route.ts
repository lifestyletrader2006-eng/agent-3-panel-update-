import { NextRequest, NextResponse } from 'next/server';
import { getConfiguredModels } from '@/lib/model-config';
import { verifyAdminSession } from '@/lib/zeva-auth';
import {
  getCandidateKeysForProvider,
  getDefaultModelForProvider,
  getProviderStatusesSummary,
  PROVIDER_CATALOG,
  testProviderCredential,
  validateProviderModel,
} from '@/lib/zeva-vault';
import { getStore, persistStore, type ProviderId } from '@/lib/zeva-store';

export const dynamic = 'force-dynamic';

const VALID_PROVIDERS = new Set<string>(PROVIDER_CATALOG.map((p) => p.id));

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
  const openaiReady = providers.some((p) => p.id === 'openai' && p.configured);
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
      { id: 'voice_live', label: 'Live Voice (Gemini Live)', ready: geminiReady },
      { id: 'tts_speech', label: 'Server TTS (Gemini/OpenAI)', ready: geminiReady || openaiReady },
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
  const updates = body.routing as Array<Record<string, unknown>>;
  const errors: string[] = [];

  const nextRouting = store.taskRouting.map((def) => {
    const incoming = updates.find((u) => u && u.task === def.task);
    if (!incoming) return def;

    const primaryRaw = String(incoming.primaryProvider || def.primaryProvider);
    const primary: ProviderId = VALID_PROVIDERS.has(primaryRaw) ? (primaryRaw as ProviderId) : def.primaryProvider;

    const rawModel =
      typeof incoming.primaryModel === 'string' && incoming.primaryModel.trim()
        ? incoming.primaryModel.trim()
        : typeof incoming.selectedModel === 'string' && incoming.selectedModel.trim()
        ? incoming.selectedModel.trim()
        : primary === def.primaryProvider
        ? def.primaryModel
        : getDefaultModelForProvider(primary);

    const check = validateProviderModel(primary, rawModel);
    if (!check.ok) {
      errors.push(`${def.label}: ${check.error}`);
    }

    const backupRaw = String(incoming.backupProvider ?? incoming.fallbackProvider ?? def.backupProvider);
    const backup: ProviderId | 'none' =
      backupRaw === 'none' || VALID_PROVIDERS.has(backupRaw)
        ? (backupRaw as ProviderId | 'none')
        : def.backupProvider;

    let backupModel = '';
    if (backup !== 'none') {
      const rawBackup =
        typeof incoming.backupModel === 'string' && incoming.backupModel.trim()
          ? incoming.backupModel.trim()
          : backup === def.backupProvider
          ? def.backupModel
          : getDefaultModelForProvider(backup);
      const bCheck = validateProviderModel(backup, rawBackup);
      if (!bCheck.ok) errors.push(`${def.label} (Backup): ${bCheck.error}`);
      backupModel = bCheck.model;
    }

    return {
      ...def,
      primaryProvider: primary,
      primaryModel: check.model,
      backupProvider: backup,
      backupModel,
    };
  });

  if (errors.length > 0) {
    return NextResponse.json({ ok: false, error: errors.join('; '), errors }, { status: 400 });
  }

  store.taskRouting = nextRouting;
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
