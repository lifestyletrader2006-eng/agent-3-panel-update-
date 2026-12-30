import { NextRequest, NextResponse } from 'next/server';
import { remoteRelay } from '@/lib/remote-relay';
import { verifyAdvanceOrAdminSession } from '@/lib/zeva-auth';

export async function GET(req: NextRequest) {
  const session = verifyAdvanceOrAdminSession(req);
  if (!session) {
    return NextResponse.json(
      { ok: false, error: 'Advance Mode or Admin session required to view paired devices.' },
      { status: 401 }
    );
  }
  return NextResponse.json({
    ok: true,
    devices: remoteRelay.listDevices(),
  });
}

export async function POST(req: NextRequest) {
  const session = verifyAdvanceOrAdminSession(req);
  if (!session) {
    return NextResponse.json(
      { ok: false, error: 'Advance Mode or Admin session required to pair a device.' },
      { status: 401 }
    );
  }

  let body: { mode?: unknown; name?: unknown; platform?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    body = {};
  }
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 60) : 'My Windows PC';
  const platform =
    typeof body.platform === 'string' && body.platform.trim()
      ? body.platform.trim().slice(0, 40)
      : 'Windows 10/11';

  if (body.mode === 'pairing_code') {
    const code = remoteRelay.createPairingCode(name, platform, session.username);
    return NextResponse.json(
      {
        ok: true,
        mode: 'pairing_code',
        pairingCode: code.pairingCode,
        expiresAt: code.expiresAt,
        deviceName: name,
        platform,
        note: 'Enter this 6-character code in your Windows Companion within 10 minutes to complete pairing securely.',
      },
      { status: 201 }
    );
  }

  const { device, deviceToken } = remoteRelay.registerDevice(name, platform, session.username);
  return NextResponse.json(
    {
      ok: true,
      mode: 'direct_token',
      device,
      deviceToken,
      note: 'Copy this scoped token into your Windows Companion app (Remote / Central Brain Mode). Shown only once — stored on the server as a SHA-256 hash.',
    },
    { status: 201 }
  );
}
