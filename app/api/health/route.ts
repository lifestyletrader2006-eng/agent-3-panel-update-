import { NextResponse } from 'next/server';
import { getStorageBackendInfo, getStore } from '@/lib/zeva-store';
import { getProviderStatusesSummary } from '@/lib/zeva-vault';
import { isEncryptionKeyConfigured } from '@/lib/security';

export const dynamic = 'force-dynamic';

export async function GET() {
  const store = getStore();
  const storage = getStorageBackendInfo();
  const providers = getProviderStatusesSummary();
  const configuredProviders = providers.filter((p) => p.configured).length;
  const now = Date.now();
  const onlineDevices = store.devices.filter(
    (d) => !d.revoked && now - (Date.parse(d.lastSeenAt) || 0) < 45_000
  ).length;

  return NextResponse.json({
    ok: true,
    service: 'ZEVA AI Brain',
    owner: store.settings.ownerName || 'DM',
    status: 'healthy',
    uptimeSec: Math.round(process.uptime()),
    storageBackend: storage.backend,
    persistentStorage: storage.persistent,
    configuredProviders,
    onlineDevices,
    encryptionKeyConfigured: isEncryptionKeyConfigured(),
    timestamp: new Date().toISOString(),
  });
}
