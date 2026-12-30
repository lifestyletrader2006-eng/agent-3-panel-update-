import crypto from 'node:crypto';
import type { NextRequest } from 'next/server';
import {
  ADMIN_COOKIE_NAME,
  ADVANCE_COOKIE_NAME,
  buildClearCookie,
  buildSessionCookie,
  constantTimeEqual,
  hashPassword,
  randomToken,
  readCookie,
  sha256Hex,
  verifyOriginForCsrf,
  verifyPassword,
} from './security';
import { appendAuditLog, getStore, persistStore, type SessionRecord } from './zeva-store';

/**
 * Server-side authentication & authorization helpers for ZEVA AI.
 * - Zero hardcoded passwords.
 * - Uses process.env.ZEVA_ADMIN_PASSWORD / ZEVA_ADVANCE_PASSWORD when configured.
 * - Supports one-time first-run Admin bootstrap claim when env password is unset and no admin exists.
 * - Persists hashed session tokens with expiry and instant logout-all revocation.
 */

export interface VerifiedSession {
  sessionId: string;
  kind: 'admin' | 'advance';
  username: string;
  expiresAt: string;
}

export function isEnvAdminConfigured(): boolean {
  return Boolean(process.env.ZEVA_ADMIN_PASSWORD && process.env.ZEVA_ADMIN_PASSWORD.trim().length >= 8);
}

export function isEnvAdvanceConfigured(): boolean {
  return Boolean(process.env.ZEVA_ADVANCE_PASSWORD && process.env.ZEVA_ADVANCE_PASSWORD.trim().length >= 4);
}

export function getAdminAuthState(): {
  adminConfigured: boolean;
  needsBootstrap: boolean;
  envManaged: boolean;
  usernameHint: string;
  advancePasswordConfigured: boolean;
  recoveryHint: string;
} {
  const store = getStore();
  const envAdmin = isEnvAdminConfigured();
  const hasClaimedAdmin = Boolean(store.admin && store.admin.passwordHash);
  const advanceConfigured = isEnvAdvanceConfigured() || Boolean(store.advancePasswordHash);
  return {
    adminConfigured: envAdmin || hasClaimedAdmin,
    needsBootstrap: !envAdmin && !hasClaimedAdmin,
    envManaged: envAdmin,
    usernameHint: envAdmin
      ? process.env.ZEVA_ADMIN_USERNAME?.trim() || 'DM'
      : store.admin?.username || '',
    advancePasswordConfigured: advanceConfigured,
    recoveryHint: store.admin?.recoveryHint || '',
  };
}

export function verifyAdminCredentials(username: string, password: string): boolean {
  const cleanUser = username.trim();
  const envPass = process.env.ZEVA_ADMIN_PASSWORD?.trim();
  const envUser = process.env.ZEVA_ADMIN_USERNAME?.trim() || 'DM';
  if (envPass && envPass.length >= 8) {
    return (
      constantTimeEqual(cleanUser.toLowerCase(), envUser.toLowerCase()) &&
      constantTimeEqual(password, envPass)
    );
  }
  const store = getStore();
  if (!store.admin || !store.admin.passwordHash) return false;
  if (!constantTimeEqual(cleanUser.toLowerCase(), store.admin.username.toLowerCase())) return false;
  return verifyPassword(password, store.admin.passwordHash);
}

export function verifyAdvancePassword(password: string): boolean {
  const envAdv = process.env.ZEVA_ADVANCE_PASSWORD?.trim();
  if (envAdv && envAdv.length >= 4) {
    return constantTimeEqual(password, envAdv);
  }
  const store = getStore();
  if (store.advancePasswordHash) {
    return verifyPassword(password, store.advancePasswordHash);
  }
  // If no separate Advance password is set yet, allow verified Admin password as fallback
  if (store.admin?.passwordHash) {
    return verifyPassword(password, store.admin.passwordHash);
  }
  const envAdmin = process.env.ZEVA_ADMIN_PASSWORD?.trim();
  if (envAdmin && envAdmin.length >= 8) {
    return constantTimeEqual(password, envAdmin);
  }
  return false;
}

export function bootstrapAdminAccount(input: {
  username: string;
  password: string;
  advancePassword?: string;
  recoveryHint?: string;
}): { ok: true; username: string } | { ok: false; error: string; status: number } {
  if (isEnvAdminConfigured()) {
    return {
      ok: false,
      error: 'Admin credentials are managed via environment variables (ZEVA_ADMIN_PASSWORD).',
      status: 409,
    };
  }
  const store = getStore();
  if (store.admin && store.admin.passwordHash) {
    return {
      ok: false,
      error: 'Admin account has already been claimed. Please sign in.',
      status: 409,
    };
  }
  const cleanUser = input.username.trim();
  if (!cleanUser || cleanUser.length < 2 || cleanUser.length > 40) {
    return { ok: false, error: 'Username must be between 2 and 40 characters.', status: 400 };
  }
  if (!input.password || input.password.length < 8) {
    return { ok: false, error: 'Admin password must be at least 8 characters.', status: 400 };
  }
  if (input.advancePassword && input.advancePassword.length < 6) {
    return { ok: false, error: 'Advance Mode password must be at least 6 characters.', status: 400 };
  }

  const now = new Date().toISOString();
  store.admin = {
    username: cleanUser,
    passwordHash: hashPassword(input.password),
    recoveryHint: (input.recoveryHint || '').trim().slice(0, 140),
    createdAt: now,
    updatedAt: now,
    tokenVersion: 1,
  };
  if (input.advancePassword) {
    store.advancePasswordHash = hashPassword(input.advancePassword);
  }
  persistStore();
  appendAuditLog({
    actor: cleanUser,
    category: 'auth',
    action: 'admin_bootstrapped',
    detail: 'Initial owner admin account claimed via first-run setup.',
  });
  return { ok: true, username: cleanUser };
}

export function createSession(
  kind: 'admin' | 'advance',
  username: string,
  userAgent = '',
  ttlHours?: number
): { token: string; cookie: string; session: SessionRecord } {
  const store = getStore();
  const hours = ttlHours ?? (kind === 'admin' ? store.settings.maxSessionHours || 12 : 4);
  const clampedHours = Math.max(1, Math.min(72, hours));
  const maxAgeSec = clampedHours * 3600;
  const token = randomToken(kind === 'admin' ? 'zadm' : 'zadv', 28);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + maxAgeSec * 1000).toISOString();

  // Prune expired or revoked old sessions
  const nowMs = now.getTime();
  store.sessions = store.sessions
    .filter((s) => !s.revoked && Date.parse(s.expiresAt) > nowMs)
    .slice(0, 100);

  const session: SessionRecord = {
    id: `ses_${crypto.randomBytes(6).toString('hex')}`,
    kind,
    username: username.slice(0, 60),
    tokenHash: sha256Hex(token),
    createdAt: now.toISOString(),
    expiresAt,
    revoked: false,
    userAgent: userAgent.slice(0, 160),
  };
  store.sessions.unshift(session);
  persistStore();

  const cookieName = kind === 'admin' ? ADMIN_COOKIE_NAME : ADVANCE_COOKIE_NAME;
  return {
    token,
    cookie: buildSessionCookie(cookieName, token, maxAgeSec),
    session,
  };
}

function extractToken(req: NextRequest | Request, cookieName: string): string | null {
  const auth = req.headers.get('authorization');
  if (auth && auth.startsWith('Bearer ')) {
    const raw = auth.slice('Bearer '.length).trim();
    if (raw.startsWith('zadm_') || raw.startsWith('zadv_')) return raw;
  }
  return readCookie(req, cookieName);
}

export function verifySession(
  req: NextRequest | Request,
  kind: 'admin' | 'advance'
): VerifiedSession | null {
  const cookieName = kind === 'admin' ? ADMIN_COOKIE_NAME : ADVANCE_COOKIE_NAME;
  const token = extractToken(req, cookieName);
  if (!token) return null;

  const store = getStore();
  const hash = sha256Hex(token);
  const nowMs = Date.now();
  const match = store.sessions.find(
    (s) => s.kind === kind && !s.revoked && Date.parse(s.expiresAt) > nowMs && constantTimeEqual(s.tokenHash, hash)
  );
  if (!match) return null;
  return {
    sessionId: match.id,
    kind: match.kind,
    username: match.username,
    expiresAt: match.expiresAt,
  };
}

export function verifyAdminSession(req: NextRequest | Request): VerifiedSession | null {
  if (!verifyOriginForCsrf(req)) return null;
  return verifySession(req, 'admin');
}

export function verifyAdvanceOrAdminSession(req: NextRequest | Request): VerifiedSession | null {
  if (!verifyOriginForCsrf(req)) return null;
  return verifySession(req, 'advance') || verifySession(req, 'admin');
}

export function revokeSessionToken(req: NextRequest | Request, kind: 'admin' | 'advance'): void {
  const cookieName = kind === 'admin' ? ADMIN_COOKIE_NAME : ADVANCE_COOKIE_NAME;
  const token = extractToken(req, cookieName);
  if (!token) return;
  const store = getStore();
  const hash = sha256Hex(token);
  for (const s of store.sessions) {
    if (s.kind === kind && constantTimeEqual(s.tokenHash, hash)) {
      s.revoked = true;
    }
  }
  persistStore();
}

export function revokeAllSessions(kind?: 'admin' | 'advance'): number {
  const store = getStore();
  let count = 0;
  for (const s of store.sessions) {
    if (!s.revoked && (!kind || s.kind === kind)) {
      s.revoked = true;
      count += 1;
    }
  }
  persistStore();
  return count;
}

export function clearSessionCookieHeader(kind: 'admin' | 'advance'): string {
  return buildClearCookie(kind === 'admin' ? ADMIN_COOKIE_NAME : ADVANCE_COOKIE_NAME);
}

export function changeAdminPassword(newPassword: string, actor: string): { ok: boolean; error?: string } {
  if (isEnvAdminConfigured()) {
    return {
      ok: false,
      error: 'Password is managed via ZEVA_ADMIN_PASSWORD environment variable. Update it in Railway/Settings secrets.',
    };
  }
  if (!newPassword || newPassword.length < 8) {
    return { ok: false, error: 'New password must be at least 8 characters.' };
  }
  const store = getStore();
  if (!store.admin) {
    return { ok: false, error: 'Admin account not initialized.' };
  }
  store.admin.passwordHash = hashPassword(newPassword);
  store.admin.updatedAt = new Date().toISOString();
  store.admin.tokenVersion += 1;
  persistStore();
  revokeAllSessions('admin');
  appendAuditLog({
    actor,
    category: 'auth',
    action: 'admin_password_changed',
    detail: 'Admin password updated and all active sessions revoked.',
    severity: 'warning',
  });
  return { ok: true };
}

export function setAdvancePassword(newPassword: string, actor: string): { ok: boolean; error?: string } {
  if (!newPassword || newPassword.length < 6) {
    return { ok: false, error: 'Advance password must be at least 6 characters.' };
  }
  const store = getStore();
  store.advancePasswordHash = hashPassword(newPassword);
  persistStore();
  revokeAllSessions('advance');
  appendAuditLog({
    actor,
    category: 'advance',
    action: 'advance_password_changed',
    detail: 'Advance Mode password updated and existing Advance sessions revoked.',
    severity: 'warning',
  });
  return { ok: true };
}
