import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminSession } from '@/lib/zeva-auth';
import {
  appendAuditLog,
  buildSafeBackup,
  getStorageBackendInfo,
  getStore,
  persistStore,
  restoreSafeBackup,
  type GeneralSettingsRecord,
} from '@/lib/zeva-store';
import { isEncryptionKeyConfigured } from '@/lib/security';
import { getProviderStatusesSummary, listVaultKeysPublic } from '@/lib/zeva-vault';
import { remoteRelay } from '@/lib/remote-relay';

export const dynamic = 'force-dynamic';

/**
 * Unified Admin Console API for all non-vault management sections:
 * settings, permissions, memory, knowledge, chat/task history,
 * audit logs, usage analytics, system diagnostics, and safe backup/restore.
 */
export async function GET(req: NextRequest) {
  const session = verifyAdminSession(req);
  if (!session) {
    return NextResponse.json({ ok: false, error: 'Admin authentication required.' }, { status: 401 });
  }

  const section = req.nextUrl.searchParams.get('section') || 'overview';
  const store = getStore();

  if (section === 'backup') {
    appendAuditLog({
      actor: session.username,
      category: 'backup',
      action: 'backup_exported',
      detail: 'Exported secret-safe ZEVA configuration backup.',
    });
    return NextResponse.json({ ok: true, backup: buildSafeBackup() });
  }

  // Compute real usage summary
  const totalCalls = store.usageLogs.length;
  const okCalls = store.usageLogs.filter((u) => u.ok).length;
  const fallbackCalls = store.usageLogs.filter((u) => u.usedFallback).length;
  const avgLatencyMs =
    totalCalls > 0
      ? Math.round(store.usageLogs.reduce((sum, u) => sum + u.latencyMs, 0) / totalCalls)
      : 0;
  const byProvider: Record<string, { calls: number; errors: number; tokens: number; avgMs: number }> = {};
  for (const u of store.usageLogs) {
    const cur = byProvider[u.providerId] || { calls: 0, errors: 0, tokens: 0, avgMs: 0 };
    const totalMs = cur.avgMs * cur.calls + u.latencyMs;
    cur.calls += 1;
    if (!u.ok) cur.errors += 1;
    cur.tokens += u.estimatedTokens;
    cur.avgMs = Math.round(totalMs / cur.calls);
    byProvider[u.providerId] = cur;
  }

  return NextResponse.json({
    ok: true,
    settings: store.settings,
    providers: getProviderStatusesSummary(),
    keys: listVaultKeysPublic(),
    routing: store.taskRouting,
    devices: remoteRelay.listDevices(),
    tasks: remoteRelay.listTasks(),
    conversations: store.conversations.slice(0, 60),
    memories: store.memories,
    knowledgeDocs: store.knowledgeDocs.map((d) => ({
      id: d.id,
      title: d.title,
      sourceType: d.sourceType,
      sourceUrl: d.sourceUrl,
      license: d.license,
      enabled: d.enabled,
      charCount: d.charCount,
      chunkCount: d.chunks.length,
      addedAt: d.addedAt,
    })),
    searchHistory: store.searchHistory.slice(0, 50),
    auditLogs: store.auditLogs.slice(0, 120),
    usageLogs: store.usageLogs.slice(0, 120),
    usageSummary: {
      totalCalls,
      okCalls,
      errorCalls: totalCalls - okCalls,
      fallbackCalls,
      avgLatencyMs,
      totalEstimatedTokens: store.usageLogs.reduce((s, u) => s + u.estimatedTokens, 0),
      byProvider,
    },
    diagnostics: {
      storage: getStorageBackendInfo(),
      encryptionKeyConfigured: isEncryptionKeyConfigured(),
      uptimeSec: Math.round(process.uptime()),
      nodeVersion: process.version,
      activeSessions: store.sessions.filter((s) => !s.revoked && Date.parse(s.expiresAt) > Date.now()).length,
    },
  });
}

export async function PUT(req: NextRequest) {
  const session = verifyAdminSession(req);
  if (!session) {
    return NextResponse.json({ ok: false, error: 'Admin authentication required.' }, { status: 401 });
  }
  let body: { settings?: Partial<GeneralSettingsRecord> };
  try {
    body = (await req.json()) as { settings?: Partial<GeneralSettingsRecord> };
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const store = getStore();
  if (body.settings && typeof body.settings === 'object') {
    const s = body.settings;
    store.settings = {
      ...store.settings,
      assistantName:
        typeof s.assistantName === 'string' && s.assistantName.trim()
          ? s.assistantName.trim().slice(0, 32)
          : store.settings.assistantName,
      ownerName:
        typeof s.ownerName === 'string' && s.ownerName.trim()
          ? s.ownerName.trim().slice(0, 32)
          : store.settings.ownerName,
      welcomeMessageHi:
        typeof s.welcomeMessageHi === 'string'
          ? s.welcomeMessageHi.trim().slice(0, 300)
          : store.settings.welcomeMessageHi,
      welcomeMessageEn:
        typeof s.welcomeMessageEn === 'string'
          ? s.welcomeMessageEn.trim().slice(0, 300)
          : store.settings.welcomeMessageEn,
      defaultLanguage:
        s.defaultLanguage === 'gu-IN' || s.defaultLanguage === 'en-IN' || s.defaultLanguage === 'en-US'
          ? s.defaultLanguage
          : s.defaultLanguage === 'hi-IN'
          ? 'hi-IN'
          : store.settings.defaultLanguage,
      defaultUiLanguage: s.defaultUiLanguage === 'hi' ? 'hi' : s.defaultUiLanguage === 'en' ? 'en' : store.settings.defaultUiLanguage,
      defaultTheme: s.defaultTheme === 'light' ? 'light' : s.defaultTheme === 'dark' ? 'dark' : store.settings.defaultTheme,
      voiceName: typeof s.voiceName === 'string' ? s.voiceName.slice(0, 30) : store.settings.voiceName,
      voiceStyle:
        s.voiceStyle === 'Professional' || s.voiceStyle === 'Relaxed' || s.voiceStyle === 'Friendly'
          ? s.voiceStyle
          : store.settings.voiceStyle,
      speechRate:
        typeof s.speechRate === 'number'
          ? Math.max(0.75, Math.min(1.35, s.speechRate))
          : store.settings.speechRate,
      answerLength: s.answerLength === 'detailed' ? 'detailed' : s.answerLength === 'short' ? 'short' : store.settings.answerLength,
      robotSize: typeof s.robotSize === 'number' ? Math.max(0.75, Math.min(1.35, s.robotSize)) : store.settings.robotSize,
      robotGlow: typeof s.robotGlow === 'number' ? Math.max(0.2, Math.min(1, s.robotGlow)) : store.settings.robotGlow,
      robotEyeColor: s.robotEyeColor || store.settings.robotEyeColor,
      robotAccentColor: s.robotAccentColor || store.settings.robotAccentColor,
      robotMotionMode: s.robotMotionMode || store.settings.robotMotionMode,
      robotPersonality: s.robotPersonality || store.settings.robotPersonality,
      customInstructions:
        typeof s.customInstructions === 'string'
          ? s.customInstructions.slice(0, 1200)
          : store.settings.customInstructions,
      // Advance Mode is ALWAYS OFF by default for safety
      advanceEnabledByDefault: false,
      permissions: {
        ...store.settings.permissions,
        ...(s.permissions || {}),
      },
      maxSessionHours:
        typeof s.maxSessionHours === 'number'
          ? Math.max(1, Math.min(72, Math.round(s.maxSessionHours)))
          : store.settings.maxSessionHours,
    };
    persistStore();
    appendAuditLog({
      actor: session.username,
      category: 'admin',
      action: 'settings_updated',
      detail: 'Updated ZEVA general, voice, robot, or permission settings.',
    });
  }

  return NextResponse.json({ ok: true, settings: store.settings });
}

export async function POST(req: NextRequest) {
  const session = verifyAdminSession(req);
  if (!session) {
    return NextResponse.json({ ok: false, error: 'Admin authentication required.' }, { status: 401 });
  }
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const action = String(body.action || '');
  const store = getStore();

  if (action === 'add_memory') {
    const content = typeof body.content === 'string' ? body.content.trim().slice(0, 400) : '';
    if (!content) return NextResponse.json({ ok: false, error: 'Memory content is required.' }, { status: 400 });
    const now = new Date().toISOString();
    const cat = body.category === 'fact' || body.category === 'instruction' || body.category === 'summary' ? body.category : 'preference';
    const rec = {
      id: `mem_${crypto.randomBytes(5).toString('hex')}`,
      category: cat as 'preference' | 'fact' | 'instruction' | 'summary',
      content,
      approved: body.approved !== false,
      source: 'admin',
      createdAt: now,
      updatedAt: now,
    };
    store.memories.unshift(rec);
    persistStore();
    return NextResponse.json({ ok: true, memory: rec }, { status: 201 });
  }

  if (action === 'delete_memory') {
    const id = String(body.id || '');
    store.memories = store.memories.filter((m) => m.id !== id);
    persistStore();
    return NextResponse.json({ ok: true });
  }

  if (action === 'toggle_knowledge') {
    const id = String(body.id || '');
    const doc = store.knowledgeDocs.find((d) => d.id === id);
    if (!doc) return NextResponse.json({ ok: false, error: 'Document not found.' }, { status: 404 });
    doc.enabled = !doc.enabled;
    persistStore();
    return NextResponse.json({ ok: true, enabled: doc.enabled });
  }

  if (action === 'delete_knowledge') {
    const id = String(body.id || '');
    store.knowledgeDocs = store.knowledgeDocs.filter((d) => d.id !== id);
    persistStore();
    return NextResponse.json({ ok: true });
  }

  if (action === 'clear_conversations') {
    store.conversations = [];
    persistStore();
    appendAuditLog({
      actor: session.username,
      category: 'admin',
      action: 'conversations_cleared',
      detail: 'Cleared server-stored chat history.',
      severity: 'warning',
    });
    return NextResponse.json({ ok: true });
  }

  if (action === 'restore_backup') {
    const backup = body.backup;
    if (!backup || typeof backup !== 'object' || Array.isArray(backup)) {
      return NextResponse.json({ ok: false, error: 'Invalid backup payload.' }, { status: 400 });
    }
    const res = restoreSafeBackup(backup as Record<string, unknown>);
    appendAuditLog({
      actor: session.username,
      category: 'backup',
      action: 'backup_restored',
      detail: `Restored sections: ${res.restoredSections.join(', ') || 'none'}.`,
    });
    return NextResponse.json({ ok: true, ...res });
  }

  return NextResponse.json({ ok: false, error: 'Unsupported admin console action.' }, { status: 400 });
}
