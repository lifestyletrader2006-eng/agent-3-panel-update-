import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminSession } from '@/lib/zeva-auth';
import {
  appendAuditLog,
  getStore,
  persistStore,
  type BrainTaskRouteRecord,
  type ProviderId,
} from '@/lib/zeva-store';
import {
  getDefaultModelForProvider,
  getDiscoveredModelsForProvider,
  PROVIDER_CATALOG,
  validateProviderModel,
} from '@/lib/zeva-vault';

export const dynamic = 'force-dynamic';

const VALID_PROVIDERS = new Set<string>(PROVIDER_CATALOG.map((p) => p.id));

export async function GET(req: NextRequest) {
  const session = verifyAdminSession(req);
  if (!session) {
    return NextResponse.json({ ok: false, error: 'Admin authentication required.' }, { status: 401 });
  }
  return NextResponse.json({
    ok: true,
    routing: getStore().taskRouting,
  });
}

export async function PUT(req: NextRequest) {
  const session = verifyAdminSession(req);
  if (!session) {
    return NextResponse.json({ ok: false, error: 'Admin authentication required.' }, { status: 401 });
  }
  let body: { routing?: unknown };
  try {
    body = (await req.json()) as { routing?: unknown };
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON request body.' }, { status: 400 });
  }
  if (!Array.isArray(body.routing)) {
    return NextResponse.json({ ok: false, error: 'routing array is required.' }, { status: 400 });
  }

  const store = getStore();
  const updates = body.routing as Partial<BrainTaskRouteRecord>[];
  const errors: string[] = [];
  const warnings: string[] = [];

  const nextRouting = store.taskRouting.map((def) => {
    const incoming = updates.find((u) => u && u.task === def.task);
    if (!incoming) return def;

    const primary: ProviderId = VALID_PROVIDERS.has(String(incoming.primaryProvider))
      ? (incoming.primaryProvider as ProviderId)
      : def.primaryProvider;

    const rawPrimaryModel =
      typeof incoming.primaryModel === 'string' && incoming.primaryModel.trim()
        ? incoming.primaryModel.trim().slice(0, 120)
        : primary === def.primaryProvider
        ? def.primaryModel
        : getDefaultModelForProvider(primary, {
            preferVision: def.requiredCapabilities.includes('vision'),
            preferReasoning: def.requiredCapabilities.includes('reasoning'),
            preferTts: def.requiredCapabilities.includes('tts'),
            preferLive: def.requiredCapabilities.includes('realtimeVoice'),
          });

    const primaryCheck = validateProviderModel(primary, rawPrimaryModel, {
      allowEmptyDefault: true,
      discoveredModels: getDiscoveredModelsForProvider(primary),
    });
    if (!primaryCheck.ok) {
      errors.push(`${def.label} (Primary): ${primaryCheck.error}`);
    } else if (primaryCheck.warning) {
      warnings.push(`${def.label} (Primary): ${primaryCheck.warning}`);
    }

    const backup: ProviderId | 'none' =
      incoming.backupProvider === 'none' || VALID_PROVIDERS.has(String(incoming.backupProvider))
        ? (incoming.backupProvider as ProviderId | 'none')
        : def.backupProvider;

    let backupModel = '';
    if (backup !== 'none') {
      const rawBackupModel =
        typeof incoming.backupModel === 'string' && incoming.backupModel.trim()
          ? incoming.backupModel.trim().slice(0, 120)
          : backup === def.backupProvider
          ? def.backupModel
          : getDefaultModelForProvider(backup, {
              preferVision: def.requiredCapabilities.includes('vision'),
              preferReasoning: def.requiredCapabilities.includes('reasoning'),
              preferTts: def.requiredCapabilities.includes('tts'),
              preferLive: def.requiredCapabilities.includes('realtimeVoice'),
            });

      const backupCheck = validateProviderModel(backup, rawBackupModel, {
        allowEmptyDefault: true,
        discoveredModels: getDiscoveredModelsForProvider(backup),
      });
      if (!backupCheck.ok) {
        errors.push(`${def.label} (Backup): ${backupCheck.error}`);
      } else if (backupCheck.warning) {
        warnings.push(`${def.label} (Backup): ${backupCheck.warning}`);
      }
      backupModel = backupCheck.model;
    }

    return {
      ...def,
      primaryProvider: primary,
      primaryModel: primaryCheck.model,
      backupProvider: backup,
      backupModel,
      maxRetries:
        typeof incoming.maxRetries === 'number'
          ? Math.max(0, Math.min(3, Math.round(incoming.maxRetries)))
          : def.maxRetries,
      timeoutMs:
        typeof incoming.timeoutMs === 'number'
          ? Math.max(4000, Math.min(60000, Math.round(incoming.timeoutMs)))
          : def.timeoutMs,
      temperature:
        typeof incoming.temperature === 'number'
          ? Math.max(0, Math.min(2, Number(incoming.temperature.toFixed(2))))
          : def.temperature,
      maxTokens:
        typeof incoming.maxTokens === 'number'
          ? Math.max(128, Math.min(8192, Math.round(incoming.maxTokens)))
          : def.maxTokens,
      enabled: typeof incoming.enabled === 'boolean' ? incoming.enabled : def.enabled,
    };
  });

  if (errors.length > 0) {
    return NextResponse.json(
      {
        ok: false,
        error: `Invalid provider/model combination detected:\n- ${errors.join('\n- ')}`,
        errors,
      },
      { status: 400 }
    );
  }

  store.taskRouting = nextRouting;
  persistStore();
  appendAuditLog({
    actor: session.username,
    category: 'routing',
    action: 'task_routing_updated',
    detail: `Updated 13-task AI brain routing rules${warnings.length ? ` (${warnings.length} warnings)` : ''}.`,
  });

  return NextResponse.json({
    ok: true,
    routing: store.taskRouting,
    warnings,
  });
}
