import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, getClientIp, verifyOriginForCsrf } from '@/lib/security';
import {
  clearSessionCookieHeader,
  createSession,
  getAdminAuthState,
  revokeSessionToken,
  verifyAdvancePassword,
  verifySession,
} from '@/lib/zeva-auth';
import { appendAuditLog, getStore } from '@/lib/zeva-store';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const adminSession = verifySession(req, 'admin');
  const advSession = verifySession(req, 'advance');
  const state = getAdminAuthState();
  const store = getStore();
  const now = Date.now();
  const devices = store.devices
    .filter((d) => !d.revoked)
    .map((d) => ({
      id: d.id,
      name: d.name,
      platform: d.platform,
      online: now - (Date.parse(d.lastSeenAt) || 0) < 45_000,
    }));

  return NextResponse.json({
    ok: true,
    unlocked: Boolean(advSession || adminSession),
    byAdmin: Boolean(adminSession),
    expiresAt: (advSession || adminSession)?.expiresAt || null,
    passwordConfigured: state.advancePasswordConfigured || state.adminConfigured,
    needsSetup: state.needsBootstrap,
    onlineDeviceCount: advSession || adminSession ? devices.filter((d) => d.online).length : 0,
    pairedDeviceCount: advSession || adminSession ? devices.length : 0,
  });
}

export async function POST(req: NextRequest) {
  if (!verifyOriginForCsrf(req)) {
    return NextResponse.json({ ok: false, error: 'Cross-origin request rejected.' }, { status: 403 });
  }

  let body: { action?: unknown; password?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const action = String(body.action || 'unlock');
  const ip = getClientIp(req);

  if (action === 'lock') {
    revokeSessionToken(req, 'advance');
    appendAuditLog({
      actor: ip,
      category: 'advance',
      action: 'advance_mode_locked',
      detail: 'Advance Mode locked by user.',
    });
    const res = NextResponse.json({ ok: true, unlocked: false });
    res.headers.append('Set-Cookie', clearSessionCookieHeader('advance'));
    return res;
  }

  const state = getAdminAuthState();
  if (state.needsBootstrap) {
    return NextResponse.json(
      {
        ok: false,
        needsSetup: true,
        error: 'Owner account is not configured yet. Open the Admin Dashboard once to set your Admin & Advance passwords.',
      },
      { status: 409 }
    );
  }

  const rl = checkRateLimit('advance_unlock', ip, 10, 10 * 60_000);
  if (!rl.ok) {
    return NextResponse.json(
      { ok: false, error: `Too many password attempts. Please wait ${rl.retryAfterSec}s.` },
      { status: 429 }
    );
  }

  const password = typeof body.password === 'string' ? body.password : '';
  if (!verifyAdvancePassword(password)) {
    appendAuditLog({
      actor: ip,
      category: 'advance',
      action: 'advance_unlock_failed',
      detail: 'Invalid Advance Mode password attempt.',
      severity: 'warning',
    });
    return NextResponse.json(
      { ok: false, error: 'Incorrect Advance Mode password.' },
      { status: 401 }
    );
  }

  const { cookie, session } = createSession('advance', 'advance_owner', req.headers.get('user-agent') || '', 4);
  appendAuditLog({
    actor: 'advance_owner',
    category: 'advance',
    action: 'advance_mode_unlocked',
    detail: 'Advance Mode unlocked via server password check.',
  });
  const res = NextResponse.json({
    ok: true,
    unlocked: true,
    expiresAt: session.expiresAt,
  });
  res.headers.append('Set-Cookie', cookie);
  return res;
}
