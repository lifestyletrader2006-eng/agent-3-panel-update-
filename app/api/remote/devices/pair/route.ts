import { NextRequest, NextResponse } from 'next/server';
import { remoteRelay } from '@/lib/remote-relay';
import { checkRateLimit } from '@/lib/security';

/**
 * Public, rate-limited endpoint for Windows Companion to redeem a short-lived
 * 6-character pairing code generated inside the authenticated Advanced/Admin dashboard.
 */
export async function POST(req: NextRequest) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rl = checkRateLimit('pair', ip, 10, 60_000);
  if (!rl.ok) {
    return NextResponse.json(
      { ok: false, error: 'Too many pairing attempts. Please wait a minute.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } }
    );
  }

  let body: { code?: unknown; name?: unknown; platform?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const code = typeof body.code === 'string' ? body.code : '';
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 60) : undefined;
  const platform =
    typeof body.platform === 'string' && body.platform.trim() ? body.platform.trim().slice(0, 40) : undefined;

  const result = remoteRelay.redeemPairingCode(code, name, platform);
  if (!result.ok) {
    return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
  }

  return NextResponse.json(
    {
      ok: true,
      device: result.device,
      deviceToken: result.deviceToken,
      note: 'Store this scoped deviceToken securely in Windows Credential Manager (keyring).',
    },
    { status: 201 }
  );
}
