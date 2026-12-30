import { NextRequest, NextResponse } from 'next/server';
import { remoteRelay } from '@/lib/remote-relay';
import { verifyAdvanceOrAdminSession } from '@/lib/zeva-auth';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = verifyAdvanceOrAdminSession(req);
  if (!session) {
    return NextResponse.json(
      { ok: false, error: 'Advance Mode or Admin session required.' },
      { status: 401 }
    );
  }

  const { id } = await context.params;
  if (!id || !/^dev_[a-f0-9]{12}$/.test(id)) {
    return NextResponse.json({ ok: false, error: 'Invalid device ID.' }, { status: 400 });
  }

  let body: { action?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    body = {};
  }

  if (body.action === 'rotate_token') {
    const res = remoteRelay.rotateDeviceToken(id, session.username);
    if (!res.ok) {
      return NextResponse.json({ ok: false, error: res.error }, { status: 404 });
    }
    return NextResponse.json({
      ok: true,
      device: res.device,
      deviceToken: res.deviceToken,
      note: 'Previous token is immediately invalidated. Update your Windows Companion with this new token.',
    });
  }

  return NextResponse.json({ ok: false, error: 'Unsupported device action.' }, { status: 400 });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = verifyAdvanceOrAdminSession(req);
  if (!session) {
    return NextResponse.json(
      { ok: false, error: 'Advance Mode or Admin session required.' },
      { status: 401 }
    );
  }

  const { id } = await context.params;
  if (!id || !/^dev_[a-f0-9]{12}$/.test(id)) {
    return NextResponse.json({ ok: false, error: 'Invalid device ID.' }, { status: 400 });
  }
  const ok = remoteRelay.revokeDevice(id, session.username);
  if (!ok) {
    return NextResponse.json({ ok: false, error: 'Device not found.' }, { status: 404 });
  }
  return NextResponse.json({
    ok: true,
    message: 'Device revoked and pending tasks cancelled.',
  });
}
