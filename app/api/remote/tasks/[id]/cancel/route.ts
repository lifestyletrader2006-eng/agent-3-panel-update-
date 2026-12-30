import { NextRequest, NextResponse } from 'next/server';
import { remoteRelay } from '@/lib/remote-relay';
import { verifyAdvanceOrAdminSession } from '@/lib/zeva-auth';

export async function POST(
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
  if (!id || !/^task_[a-f0-9]{12}$/.test(id)) {
    return NextResponse.json({ ok: false, error: 'Invalid task ID.' }, { status: 400 });
  }

  let action = 'cancel';
  try {
    const body = (await req.json()) as { action?: unknown };
    if (body.action === 'pause' || body.action === 'resume' || body.action === 'cancel') {
      action = body.action;
    }
  } catch {
    // Default to cancel
  }

  const task =
    action === 'pause'
      ? remoteRelay.updateTaskControl(id, 'paused', session.username)
      : action === 'resume'
      ? remoteRelay.updateTaskControl(id, 'running', session.username)
      : remoteRelay.cancelTask(id, session.username);

  if (!task) {
    return NextResponse.json({ ok: false, error: 'Task not found.' }, { status: 404 });
  }
  return NextResponse.json({ ok: true, task });
}
