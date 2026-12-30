import { NextResponse } from 'next/server';
import {
  getRemoteSyncSnapshot,
  relayEventBus,
  remoteRelay,
} from '@/lib/remote-relay';
import { verifyAdvanceOrAdminSession } from '@/lib/zeva-auth';

export const dynamic = 'force-dynamic';

/**
 * Authenticated real-time Server-Sent Events (SSE) stream for live ZEVA dashboard sync.
 */
export async function GET(request: Request) {
  const session = verifyAdvanceOrAdminSession(request);
  if (!session) {
    return NextResponse.json(
      { ok: false, error: 'Advance Mode or Admin session required to subscribe to device events.' },
      { status: 401 }
    );
  }

  const encoder = new TextEncoder();
  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream({
    start(controller) {
      const send = (eventName: string, payload: unknown) => {
        try {
          controller.enqueue(
            encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`)
          );
        } catch {
          // Stream closed
        }
      };

      send('snapshot', getRemoteSyncSnapshot(remoteRelay));

      const onUpdate = (data: unknown) => {
        send('update', data);
      };
      relayEventBus.on('update', onUpdate);

      const pingTimer = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(`: keepalive ${Date.now()}\n\n`));
        } catch {
          // Stream closed
        }
      }, 15_000);

      cleanup = () => {
        clearInterval(pingTimer);
        relayEventBus.off('update', onUpdate);
        try {
          controller.close();
        } catch {
          // Already closed
        }
      };

      request.signal.addEventListener('abort', () => {
        if (cleanup) cleanup();
      });
    },
    cancel() {
      if (cleanup) cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
