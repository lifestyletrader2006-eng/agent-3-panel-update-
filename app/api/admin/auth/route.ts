import { NextRequest, NextResponse } from 'next/server';
import {
  checkRateLimit,
  getClientIp,
  isEncryptionKeyConfigured,
  verifyOriginForCsrf,
} from '@/lib/security';
import {
  bootstrapAdminAccount,
  changeAdminPassword,
  clearSessionCookieHeader,
  createSession,
  getAdminAuthState,
  revokeAllSessions,
  revokeSessionToken,
  setAdvancePassword,
  verifyAdminCredentials,
  verifyAdminSession,
  verifySession,
} from '@/lib/zeva-auth';
import { appendAuditLog, getStore } from '@/lib/zeva-store';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const state = getAdminAuthState();
  const adminSession = verifySession(req, 'admin');
  const advanceSession = verifySession(req, 'advance');
  const store = getStore();

  return NextResponse.json({
    ok: true,
    ...state,
    authenticated: Boolean(adminSession),
    username: adminSession?.username || null,
    expiresAt: adminSession?.expiresAt || null,
    advanceUnlocked: Boolean(advanceSession || adminSession),
    encryptionKeyConfigured: isEncryptionKeyConfigured(),
    welcomeMessageHi: store.settings.welcomeMessageHi,
    welcomeMessageEn: store.settings.welcomeMessageEn,
    assistantName: store.settings.assistantName,
    ownerName: store.settings.ownerName,
  });
}

export async function POST(req: NextRequest) {
  if (!verifyOriginForCsrf(req)) {
    return NextResponse.json({ ok: false, error: 'Cross-origin request rejected.' }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const action = String(body.action || 'login').trim();
  const ip = getClientIp(req);
  const ua = req.headers.get('user-agent') || '';

  if (action === 'bootstrap') {
    const rl = checkRateLimit('admin_bootstrap', ip, 6, 15 * 60_000);
    if (!rl.ok) {
      return NextResponse.json(
        { ok: false, error: `Too many setup attempts. Retry in ${rl.retryAfterSec}s.` },
        { status: 429 }
      );
    }
    const result = bootstrapAdminAccount({
      username: typeof body.username === 'string' ? body.username : '',
      password: typeof body.password === 'string' ? body.password : '',
      advancePassword: typeof body.advancePassword === 'string' && body.advancePassword.trim() ? body.advancePassword : undefined,
      recoveryHint: typeof body.recoveryHint === 'string' ? body.recoveryHint : undefined,
    });
    if (!result.ok) {
      return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
    }
    const { cookie, session } = createSession('admin', result.username, ua);
    const res = NextResponse.json({
      ok: true,
      authenticated: true,
      username: session.username,
      expiresAt: session.expiresAt,
      message: 'Owner admin account created and signed in.',
    });
    res.headers.append('Set-Cookie', cookie);
    return res;
  }

  if (action === 'login') {
    const rl = checkRateLimit('admin_login', ip, 8, 10 * 60_000);
    if (!rl.ok) {
      appendAuditLog({
        actor: ip,
        category: 'security',
        action: 'admin_login_rate_limited',
        detail: `Rate limit exceeded from ${ip}.`,
        severity: 'warning',
      });
      return NextResponse.json(
        { ok: false, error: `Too many login attempts. Please wait ${rl.retryAfterSec} seconds.` },
        { status: 429 }
      );
    }
    const username = typeof body.username === 'string' ? body.username : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!verifyAdminCredentials(username, password)) {
      appendAuditLog({
        actor: username || ip,
        category: 'auth',
        action: 'admin_login_failed',
        detail: 'Invalid admin username or password.',
        severity: 'warning',
      });
      return NextResponse.json({ ok: false, error: 'Invalid admin username or password.' }, { status: 401 });
    }
    const { cookie, session } = createSession('admin', username.trim(), ua);
    appendAuditLog({
      actor: session.username,
      category: 'auth',
      action: 'admin_login_success',
      detail: 'Signed in to Admin Dashboard.',
    });
    const res = NextResponse.json({
      ok: true,
      authenticated: true,
      username: session.username,
      expiresAt: session.expiresAt,
    });
    res.headers.append('Set-Cookie', cookie);
    return res;
  }

  if (action === 'logout') {
    revokeSessionToken(req, 'admin');
    const res = NextResponse.json({ ok: true, authenticated: false });
    res.headers.append('Set-Cookie', clearSessionCookieHeader('admin'));
    return res;
  }

  // Remaining actions require an authenticated Admin session
  const session = verifyAdminSession(req);
  if (!session) {
    return NextResponse.json({ ok: false, error: 'Admin authentication required.' }, { status: 401 });
  }

  if (action === 'logout_all') {
    const count = revokeAllSessions('admin');
    appendAuditLog({
      actor: session.username,
      category: 'auth',
      action: 'admin_logout_all',
      detail: `Revoked ${count} active admin session(s).`,
      severity: 'warning',
    });
    const res = NextResponse.json({ ok: true, revokedCount: count, authenticated: false });
    res.headers.append('Set-Cookie', clearSessionCookieHeader('admin'));
    return res;
  }

  if (action === 'change_password') {
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    if (!verifyAdminCredentials(session.username, currentPassword)) {
      return NextResponse.json({ ok: false, error: 'Current password is incorrect.' }, { status: 403 });
    }
    const changed = changeAdminPassword(newPassword, session.username);
    if (!changed.ok) {
      return NextResponse.json({ ok: false, error: changed.error }, { status: 400 });
    }
    const next = createSession('admin', session.username, ua);
    const res = NextResponse.json({
      ok: true,
      message: 'Password updated. All previous sessions were signed out.',
      expiresAt: next.session.expiresAt,
    });
    res.headers.append('Set-Cookie', next.cookie);
    return res;
  }

  if (action === 'set_advance_password') {
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const updated = setAdvancePassword(newPassword, session.username);
    if (!updated.ok) {
      return NextResponse.json({ ok: false, error: updated.error }, { status: 400 });
    }
    return NextResponse.json({
      ok: true,
      message: 'Advance Mode password updated. Existing Advance sessions were locked.',
    });
  }

  return NextResponse.json({ ok: false, error: 'Unsupported auth action.' }, { status: 400 });
}
