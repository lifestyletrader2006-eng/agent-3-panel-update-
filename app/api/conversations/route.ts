import { NextRequest, NextResponse } from 'next/server';
import { getStore, persistStore } from '@/lib/zeva-store';

/**
 * Public-safe conversation summary/clear endpoint for the Simple Dashboard.
 * Returns only the web conversation history (never admin logs or device tokens).
 */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get('id');
  const store = getStore();
  if (id) {
    const conv = store.conversations.find((c) => c.id === id && c.source === 'web');
    return NextResponse.json({ ok: true, conversation: conv || null });
  }
  return NextResponse.json({
    ok: true,
    conversations: store.conversations
      .filter((c) => c.source === 'web')
      .slice(0, 20)
      .map((c) => ({
        id: c.id,
        title: c.title,
        updatedAt: c.updatedAt,
        messageCount: c.messages.length,
        preview: c.messages[c.messages.length - 1]?.text.slice(0, 120) || '',
      })),
  });
}

export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get('id');
  const store = getStore();
  if (id) {
    store.conversations = store.conversations.filter((c) => !(c.id === id && c.source === 'web'));
  } else {
    store.conversations = store.conversations.filter((c) => c.source !== 'web');
  }
  persistStore();
  return NextResponse.json({ ok: true });
}
