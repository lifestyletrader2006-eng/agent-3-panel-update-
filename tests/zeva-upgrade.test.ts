import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

// Isolate test store in a temporary directory
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zeva-test-'));
process.env.ZEVA_DATA_DIR = tmpDir;
process.env.ZEVA_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
delete process.env.ZEVA_ADMIN_PASSWORD;
delete process.env.ZEVA_ADVANCE_PASSWORD;

import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  maskSecret,
  redactSecrets,
  validateExternalUrl,
  verifyPassword,
} from '../lib/security';
import {
  bootstrapAdminAccount,
  createSession,
  revokeAllSessions,
  verifyAdminCredentials,
  verifyAdvancePassword,
  verifySession,
} from '../lib/zeva-auth';
import {
  addVaultKey,
  detectProviderHint,
  inferCapabilitiesForModel,
  listVaultKeysPublic,
} from '../lib/zeva-vault';
import { remoteRelay } from '../lib/remote-relay';
import { buildSafeBackup, resetStoreForTests } from '../lib/zeva-store';

test('scrypt password hashing & verification', () => {
  const hash = hashPassword('StrongOwnerPass!2026');
  assert.ok(hash.startsWith('scrypt:'));
  assert.equal(verifyPassword('StrongOwnerPass!2026', hash), true);
  assert.equal(verifyPassword('wrong-password', hash), false);
});

test('AES-256-GCM secret encryption round-trip, masking & tamper rejection', () => {
  const sample = 'sk-or-v1-test1234567890abcdef';
  const enc = encryptSecret(sample);
  assert.ok(!enc.includes(sample));
  assert.equal(decryptSecret(enc), sample);

  // Tampering with ciphertext must fail authentication tag check
  const parts = enc.split(':');
  parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith('AA') ? 'BB' : 'AA');
  assert.equal(decryptSecret(parts.join(':')), null);

  const masked = maskSecret(sample);
  assert.ok(masked.includes('••••'));
  assert.ok(!masked.includes('1234567890'));
});

test('honest provider detection hint & model capability inference', () => {
  const orHint = detectProviderHint('sk-or-v1-abcdefghijklmnopqrstuvwxyz');
  assert.equal(orHint.suggestedProvider, 'openrouter');
  assert.equal(orHint.confidence, 'high');

  const ambHint = detectProviderHint('sk-1234567890abcdef');
  assert.equal(ambHint.confidence, 'low');

  const visionCaps = inferCapabilitiesForModel('gemini', 'gemini-helium');
  assert.equal(visionCaps.vision, true);
  assert.equal(visionCaps.coding, true);

  const groqCaps = inferCapabilitiesForModel('groq', 'llama-3.1-8b-instant');
  assert.equal(groqCaps.vision, false);
});

test('secret redaction strips API keys & bearer tokens', () => {
  const input = 'Authorization: Bearer zadm_secret1234567890abcdef AIzaSyFAKEKEY12345678901234567890123456';
  const cleaned = redactSecrets(input);
  assert.ok(!cleaned.includes('zadm_secret'));
  assert.ok(!cleaned.includes('AIzaSyFAKEKEY'));
});

test('SSRF URL validation blocks private/metadata IPs & allows HTTPS public URLs', () => {
  assert.equal(validateExternalUrl('https://openrouter.ai/api/v1').ok, true);
  assert.equal(validateExternalUrl('http://169.254.169.254/latest/meta-data/').ok, false);
  assert.equal(validateExternalUrl('http://10.0.0.5/internal').ok, false);
  assert.equal(validateExternalUrl('http://127.0.0.1:11434', { allowLoopbackHttp: false }).ok, false);
  assert.equal(validateExternalUrl('http://127.0.0.1:11434', { allowLoopbackHttp: true }).ok, true);
});

test('admin bootstrap lock, login, session verification & logout-all', () => {
  if (typeof resetStoreForTests === 'function') resetStoreForTests();

  const first = bootstrapAdminAccount({
    username: 'DM',
    password: 'AdminPassword123!',
    advancePassword: 'AdvancePass123!',
    recoveryHint: 'Test hint',
  });
  assert.equal(first.ok, true);

  // Second claim must fail with 409
  const second = bootstrapAdminAccount({
    username: 'Attacker',
    password: 'EvilPassword123!',
  });
  assert.equal(second.ok, false);
  if (!second.ok) assert.equal(second.status, 409);

  assert.equal(verifyAdminCredentials('DM', 'AdminPassword123!'), true);
  assert.equal(verifyAdminCredentials('DM', 'WrongPassword'), false);
  assert.equal(verifyAdvancePassword('AdvancePass123!'), true);
  assert.equal(verifyAdvancePassword('WrongAdvance'), false);

  const created = createSession('admin', 'DM');
  const reqOk = new Request('https://example.com/api/admin/console', {
    headers: { Authorization: `Bearer ${created.token}` },
  });
  assert.ok(verifySession(reqOk, 'admin'));

  revokeAllSessions('admin');
  assert.equal(verifySession(reqOk, 'admin'), null);
});

test('pairing code single-use redemption, device auth & revocation', () => {
  const { pairingCode } = remoteRelay.createPairingCode('Office PC', 'Windows 11', 'DM');
  assert.equal(pairingCode.length, 6);

  const redeemed = remoteRelay.redeemPairingCode(pairingCode);
  assert.equal(redeemed.ok, true);
  if (!redeemed.ok) return;

  // Replay of same pairing code must fail
  const replay = remoteRelay.redeemPairingCode(pairingCode);
  assert.equal(replay.ok, false);

  // Device token authenticates
  const dev = remoteRelay.authenticateDevice(`Bearer ${redeemed.deviceToken}`);
  assert.ok(dev);
  assert.equal(dev?.id, redeemed.device.id);

  // Revoking device invalidates token immediately
  assert.equal(remoteRelay.revokeDevice(redeemed.device.id, 'DM'), true);
  assert.equal(remoteRelay.authenticateDevice(`Bearer ${redeemed.deviceToken}`), null);
});

test('safe backup excludes API keys, encrypted blobs, password hashes & session tokens', () => {
  const secretKey = 'sk-or-v1-SUPERSECRETBACKUPTEST12345';
  const added = addVaultKey(
    {
      providerId: 'openrouter',
      label: 'Backup Test Key',
      apiKey: secretKey,
      defaultModel: 'meta-llama/llama-3.3-70b-instruct:free',
    },
    'DM'
  );
  assert.equal(added.ok, true);

  // Public list never leaks raw key
  const pubList = listVaultKeysPublic();
  const serializedPub = JSON.stringify(pubList);
  assert.ok(!serializedPub.includes(secretKey));

  const backupJson = JSON.stringify(buildSafeBackup());
  assert.ok(!backupJson.includes(secretKey));
  assert.ok(!backupJson.includes('encryptedApiKey'));
  assert.ok(!backupJson.includes('passwordHash'));
  assert.ok(!backupJson.includes('tokenHash'));
});
