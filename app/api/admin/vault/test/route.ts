import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminSession } from '@/lib/zeva-auth';
import type { ProviderId } from '@/lib/zeva-store';
import { testProviderCredential, testSavedVaultKey } from '@/lib/zeva-vault';

export const dynamic = 'force-dynamic';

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

  if (typeof body.keyId === 'string' && body.keyId.trim()) {
    const outcome = await testSavedVaultKey(body.keyId.trim(), session.username);
    if (!outcome) {
      return NextResponse.json({ ok: false, error: 'Vault key not found.' }, { status: 404 });
    }
    return NextResponse.json(outcome, { status: outcome.ok ? 200 : 400 });
  }

  const providerId = String(body.providerId || '') as ProviderId;
  const outcome = await testProviderCredential({
    providerId,
    apiKey: typeof body.apiKey === 'string' ? body.apiKey : '',
    baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl : undefined,
    accountId: typeof body.accountId === 'string' ? body.accountId : undefined,
    customHeadersJson: typeof body.customHeadersJson === 'string' ? body.customHeadersJson : undefined,
    defaultModel: typeof body.defaultModel === 'string' ? body.defaultModel : undefined,
  });

  return NextResponse.json(outcome, { status: outcome.ok ? 200 : 400 });
}
