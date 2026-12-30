import crypto from 'node:crypto';
import type { NextRequest } from 'next/server';

/**
 * Centralized server-side security primitives for ZEVA AI.
 * - scrypt password hashing + timing-safe verification
 * - AES-256-GCM encryption for API keys at rest
 * - Signed HTTP-only cookie helpers (SameSite=None; Secure; Partitioned for iframe compatibility)
 * - Sliding-window rate limiting
 * - Origin-based CSRF protection on cookie-authenticated mutations
 * - SSRF validation for external URLs
 * - Secret redaction for logs and sync payloads
 */

const globalSec = globalThis as unknown as {
  __zevaEphemeralEncKey?: Buffer;
  __zevaEphemeralSessionSecret?: Buffer;
  __zevaRateLimits?: Map<string, number[]>;
};

export function isEncryptionKeyConfigured(): boolean {
  return Boolean(process.env.ZEVA_ENCRYPTION_KEY && process.env.ZEVA_ENCRYPTION_KEY.trim().length >= 16);
}

function getEncryptionKey(): Buffer {
  const envKey = process.env.ZEVA_ENCRYPTION_KEY?.trim();
  if (envKey && envKey.length >= 16) {
    return crypto.createHash('sha256').update(envKey).digest();
  }
  if (!globalSec.__zevaEphemeralEncKey) {
    globalSec.__zevaEphemeralEncKey = crypto.randomBytes(32);
  }
  return globalSec.__zevaEphemeralEncKey;
}

export function getSessionSigningSecret(): Buffer {
  const envSecret = process.env.ZEVA_SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  if (!globalSec.__zevaEphemeralSessionSecret) {
    globalSec.__zevaEphemeralSessionSecret = crypto.randomBytes(32);
  }
  return globalSec.__zevaEphemeralSessionSecret;
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function randomToken(prefix: string, bytes = 24): string {
  return `${prefix}_${crypto.randomBytes(bytes).toString('base64url')}`;
}

export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!password || !storedHash || !storedHash.startsWith('scrypt:')) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const [, salt, hexDigest] = parts;
  if (!salt || !hexDigest) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hexDigest, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function encryptSecret(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptSecret(ciphertext: string): string | null {
  if (!ciphertext || !ciphertext.startsWith('v1:')) return null;
  const parts = ciphertext.split(':');
  if (parts.length !== 4) return null;
  try {
    const [, ivB64, tagB64, dataB64] = parts;
    const key = getEncryptionKey();
    const iv = Buffer.from(ivB64, 'base64url');
    const tag = Buffer.from(tagB64, 'base64url');
    const data = Buffer.from(dataB64, 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function maskSecret(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function redactSecrets(input: string): string {
  return String(input || '')
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_KEY]')
    .replace(/sk-or-[0-9A-Za-z\-_]{16,}/g, '[REDACTED_KEY]')
    .replace(/sk-ant-[0-9A-Za-z\-_]{16,}/g, '[REDACTED_KEY]')
    .replace(/sk-[0-9A-Za-z\-_]{16,}/g, '[REDACTED_KEY]')
    .replace(/gsk_[0-9A-Za-z\-_]{16,}/g, '[REDACTED_KEY]')
    .replace(/fw_[0-9A-Za-z\-_]{16,}/g, '[REDACTED_KEY]')
    .replace(/maia_[0-9A-Za-z\-_]{12,}/g, '[REDACTED_TOKEN]')
    .replace(/zeva_[0-9A-Za-z\-_]{12,}/g, '[REDACTED_TOKEN]')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]');
}

export function getClientIp(req: NextRequest | Request): string {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) {
    return xff.split(',')[0].trim().slice(0, 64);
  }
  const realIp = req.headers.get('x-real-ip');
  if (realIp) return realIp.trim().slice(0, 64);
  return 'unknown';
}

export function checkRateLimit(
  bucket: string,
  key: string,
  maxRequests: number,
  windowMs: number
): { ok: boolean; retryAfterSec: number } {
  if (!globalSec.__zevaRateLimits) {
    globalSec.__zevaRateLimits = new Map<string, number[]>();
  }
  const store = globalSec.__zevaRateLimits;
  const id = `${bucket}:${key}`;
  const now = Date.now();
  const hits = (store.get(id) || []).filter((ts) => now - ts < windowMs);

  // Light cleanup to keep memory bounded
  if (store.size > 2000) {
    for (const [k, vals] of store.entries()) {
      const fresh = vals.filter((ts) => now - ts < windowMs);
      if (fresh.length === 0) store.delete(k);
      else store.set(k, fresh);
    }
  }

  if (hits.length >= maxRequests) {
    const oldest = hits[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    store.set(id, hits);
    return { ok: false, retryAfterSec };
  }

  hits.push(now);
  store.set(id, hits);
  return { ok: true, retryAfterSec: 0 };
}

export function verifyOriginForCsrf(req: NextRequest | Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  // Bearer-authenticated API calls are immune to cookie CSRF
  if (req.headers.get('authorization')?.startsWith('Bearer ')) return true;
  // Custom header cannot be set cross-origin without CORS preflight
  if (req.headers.get('x-requested-with') === 'ZEVA-UI') return true;

  const origin = req.headers.get('origin');
  if (!origin) return true; // Non-browser clients
  try {
    const parsedOrigin = new URL(origin);
    const forwardedHost = (req.headers.get('x-forwarded-host') || req.headers.get('host') || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (!forwardedHost) return true;
    if (parsedOrigin.host.toLowerCase() === forwardedHost) return true;
    if (parsedOrigin.hostname === 'localhost' || parsedOrigin.hostname === '127.0.0.1') return true;
    return false;
  } catch {
    return false;
  }
}

export function isPrivateOrMetadataHost(hostname: string): boolean {
  const h = hostname.toLowerCase().trim();
  if (!h) return true;
  if (
    h === 'metadata.google.internal' ||
    h === '169.254.169.254' ||
    h === 'metadata' ||
    h.endsWith('.internal') ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h === '[::1]'
  ) {
    return true;
  }
  if (/^10\./.test(h)) return true;
  if (/^192\.168\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (/^169\.254\./.test(h)) return true;
  if (/^127\./.test(h) || h === 'localhost') return true;
  return false;
}

export function validateExternalUrl(
  rawUrl: string,
  options?: { allowLoopbackHttp?: boolean }
): { ok: boolean; url?: string; error?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: 'Invalid URL format.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Credentials embedded in URL are blocked.' };
  }
  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === '127.0.0.1' || host === 'localhost';
  if (options?.allowLoopbackHttp && isLoopback) {
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'Only http:// or https:// URLs are permitted.' };
    }
    return { ok: true, url: parsed.toString().replace(/\/+$/, '') };
  }
  if (isPrivateOrMetadataHost(host)) {
    return { ok: false, error: 'Private, loopback, and cloud metadata hosts are blocked.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'External URLs must use https://.' };
  }
  return { ok: true, url: parsed.toString().replace(/\/+$/, '') };
}

export const ADMIN_COOKIE_NAME = 'zeva_admin_session';
export const ADVANCE_COOKIE_NAME = 'zeva_advance_session';

export function buildSessionCookie(name: string, token: string, maxAgeSeconds: number): string {
  // Always emit HttpOnly; Secure; SameSite=None; Partitioned for iframe compatibility
  return `${name}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${maxAgeSeconds}`;
}

export function buildClearCookie(name: string): string {
  return `${name}=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0`;
}

export function readCookie(req: NextRequest | Request, name: string): string | null {
  const cookieHeader = req.headers.get('cookie');
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const k = pair.slice(0, idx).trim();
    if (k === name) {
      return decodeURIComponent(pair.slice(idx + 1).trim());
    }
  }
  return null;
}
