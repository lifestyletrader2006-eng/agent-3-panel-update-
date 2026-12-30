import { NextRequest, NextResponse } from 'next/server';
import { isEncryptionKeyConfigured } from '@/lib/security';
import { verifyAdminSession } from '@/lib/zeva-auth';
import type { ProviderId } from '@/lib/zeva-store';
import {
  addVaultKey,
  deleteVaultKey,
  detectProviderHint,
  getProviderStatusesSummary,
  listVaultKeysPublic,
  revokeVaultKey,
  updateVaultKey,
} from '@/lib/zeva-vault';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = verifyAdminSession(req);
  if (!session) {
    return NextResponse.json({ ok: false, error: 'Admin authentication required.' }, { status: 401 });
  }
  return NextResponse.json({
    ok: true,
    encryptionKeyConfigured: isEncryptionKeyConfigured(),
    providers: getProviderStatusesSummary(),
    keys: listVaultKeysPublic(),
  });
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

  if (body.mode === 'detect') {
    const hint = detectProviderHint(
      typeof body.apiKey === 'string' ? body.apiKey : '',
      typeof body.baseUrl === 'string' ? body.baseUrl : ''
    );
    return NextResponse.json({ ok: true, ...hint });
  }

  const res = addVaultKey(
    {
      providerId: String(body.providerId || '') as ProviderId,
      label: typeof body.label === 'string' ? body.label : '',
      apiKey: typeof body.apiKey === 'string' ? body.apiKey : '',
      baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl : undefined,
      accountId: typeof body.accountId === 'string' ? body.accountId : undefined,
      customHeadersJson: typeof body.customHeadersJson === 'string' ? body.customHeadersJson : undefined,
      defaultModel: typeof body.defaultModel === 'string' ? body.defaultModel : undefined,
      priority: typeof body.priority === 'number' ? body.priority : 10,
      isPrimary: Boolean(body.isPrimary),
      enabled: body.enabled !== false,
    },
    session.username
  );

  if (!res.ok) {
    return NextResponse.json({ ok: false, error: res.error }, { status: 400 });
  }
  return NextResponse.json({ ok: true, key: res.key }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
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

  const id = typeof body.id === 'string' ? body.id : '';
  if (!id) return NextResponse.json({ ok: false, error: 'Key id is required.' }, { status: 400 });

  if (body.action === 'revoke') {
    const ok = revokeVaultKey(id, session.username);
    if (!ok) return NextResponse.json({ ok: false, error: 'Key not found.' }, { status: 404 });
    return NextResponse.json({ ok: true, message: 'API key revoked and scrubbed.' });
  }

  const res = updateVaultKey(
    id,
    {
      label: typeof body.label === 'string' ? body.label : undefined,
      apiKey: typeof body.apiKey === 'string' && body.apiKey.trim() ? body.apiKey : undefined,
      baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl : undefined,
      accountId: typeof body.accountId === 'string' ? body.accountId : undefined,
      customHeadersJson: typeof body.customHeadersJson === 'string' ? body.customHeadersJson : undefined,
      defaultModel: typeof body.defaultModel === 'string' ? body.defaultModel : undefined,
      priority: typeof body.priority === 'number' ? body.priority : undefined,
      isPrimary: typeof body.isPrimary === 'boolean' ? body.isPrimary : undefined,
      enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
    },
    session.username
  );

  if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: 400 });
  return NextResponse.json({ ok: true, key: res.key });
}

export async function DELETE(req: NextRequest) {
  const session = verifyAdminSession(req);
  if (!session) {
    return NextResponse.json({ ok: false, error: 'Admin authentication required.' }, { status: 401 });
  }
  const id = req.nextUrl.searchParams.get('id') || '';
  if (!id) return NextResponse.json({ ok: false, error: 'Key id query param is required.' }, { status: 400 });
  const ok = deleteVaultKey(id, session.username);
  if (!ok) return NextResponse.json({ ok: false, error: 'Key not found.' }, { status: 404 });
  return NextResponse.json({ ok: true, deleted: id });
}
