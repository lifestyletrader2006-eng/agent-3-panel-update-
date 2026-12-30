import { NextRequest, NextResponse } from 'next/server';
import { remoteRelay } from '@/lib/remote-relay';
import { verifyAdvanceOrAdminSession } from '@/lib/zeva-auth';

export async function GET(req: NextRequest) {
  const session = verifyAdvanceOrAdminSession(req);
  if (!session) {
    return NextResponse.json(
      { ok: false, error: 'Advance Mode or Admin session required to view remote tasks.' },
      { status: 401 }
    );
  }
  const deviceId = req.nextUrl.searchParams.get('deviceId') || undefined;
  return NextResponse.json({
    ok: true,
    tasks: remoteRelay.listTasks(deviceId),
  });
}

export async function POST(req: NextRequest) {
  const session = verifyAdvanceOrAdminSession(req);
  if (!session) {
    return NextResponse.json(
      {
        ok: false,
        permission_denied: true,
        error: 'My owner has not granted computer-control permission. Please enable Advance Mode.',
      },
      { status: 403 }
    );
  }

  let body: {
    deviceId?: unknown;
    actionType?: unknown;
    payload?: unknown;
    userText?: unknown;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : '';
  const actionType = typeof body.actionType === 'string' ? body.actionType.trim() : '';
  const userText = typeof body.userText === 'string' ? body.userText.trim() : actionType;
  const payload =
    body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
      ? (body.payload as Record<string, unknown>)
      : {};

  if (!deviceId || !actionType) {
    return NextResponse.json(
      { ok: false, error: 'deviceId and actionType are required.' },
      { status: 400 }
    );
  }

  const res = remoteRelay.enqueueTask({
    deviceId,
    actionType,
    payload,
    userText,
    actor: session.username,
  });
  if (!res.ok) {
    return NextResponse.json({ ok: false, error: res.error }, { status: 400 });
  }
  return NextResponse.json({ ok: true, task: res.task }, { status: 201 });
}
