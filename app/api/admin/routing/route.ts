import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminSession } from '@/lib/zeva-auth';
import {
  appendAuditLog,
  getStore,
  persistStore,
  type BrainTaskRouteRecord,
  type ProviderId,
} from '@/lib/zeva-store';
import { PROVIDER_CATALOG } from '@/lib/zeva-vault';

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

  store.taskRouting = store.taskRouting.map((def) => {
    const incoming = updates.find((u) => u && u.task === def.task);
    if (!incoming) return def;
    const primary = VALID_PROVIDERS.has(String(incoming.primaryProvider))
      ? (incoming.primaryProvider as ProviderId)
      : def.primaryProvider;
    const backup =
      incoming.backupProvider === 'none' || VALID_PROVIDERS.has(String(incoming.backupProvider))
        ? (incoming.backupProvider as ProviderId | 'none')
        : def.backupProvider;
    return {
      ...def,
      primaryProvider: primary,
      primaryModel:
        typeof incoming.primaryModel === 'string' && incoming.primaryModel.trim()
          ? incoming.primaryModel.trim().slice(0, 120)
          : def.primaryModel,
      backupProvider: backup,
      backupModel:
        typeof incoming.backupModel === 'string' ? incoming.backupModel.trim().slice(0, 120) : def.backupModel,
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

  persistStore();
  appendAuditLog({
    actor: session.username,
    category: 'routing',
    action: 'task_routing_updated',
    detail: 'Updated 13-task AI brain routing rules.',
  });

  return NextResponse.json({ ok: true, routing: store.taskRouting });
}
