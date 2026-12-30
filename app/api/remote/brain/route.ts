import { NextRequest, NextResponse } from 'next/server';
import { pushSyncedConversation, remoteRelay } from '@/lib/remote-relay';
import { checkRateLimit } from '@/lib/security';
import { runBrainTask } from '@/lib/zeva-orchestrator';
import { getStore, type BrainTaskCategory } from '@/lib/zeva-store';

const VALID_TASKS = new Set<BrainTaskCategory>([
  'general_chat',
  'complex_reasoning',
  'education',
  'mathematics',
  'english',
  'coding',
  'internet_research',
  'screen_understanding',
  'computer_use_planning',
  'document_creation',
  'voice_conversation',
  'speech_output',
  'error_analysis',
]);

/**
 * Central ZEVA Brain endpoint for paired Windows Companion PCs.
 * Allows the Windows Agent to run AI tasks through the centralized backend
 * without requiring a local Gemini API key on Windows.
 */
export async function POST(req: NextRequest) {
  const dev = remoteRelay.authenticateDevice(req.headers.get('Authorization'));
  if (!dev) {
    return NextResponse.json(
      { ok: false, error: 'Unauthorized or revoked device token.' },
      { status: 401 }
    );
  }

  const rl = checkRateLimit('brain', dev.id, 40, 60_000);
  if (!rl.ok) {
    return NextResponse.json(
      { ok: false, error: 'Rate limit exceeded for device brain requests.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } }
    );
  }

  let body: {
    prompt?: unknown;
    systemInstruction?: unknown;
    task?: unknown;
    imageBase64?: unknown;
    imageMimeType?: unknown;
    jsonMode?: unknown;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 4000) : '';
  if (!prompt) {
    return NextResponse.json({ ok: false, error: 'prompt is required.' }, { status: 400 });
  }

  const rawTask = typeof body.task === 'string' ? (body.task as BrainTaskCategory) : 'general_chat';
  const task: BrainTaskCategory = VALID_TASKS.has(rawTask) ? rawTask : 'general_chat';
  const store = getStore();
  const baseSystem =
    typeof body.systemInstruction === 'string' && body.systemInstruction.trim()
      ? body.systemInstruction.trim().slice(0, 2000)
      : `You are ${store.settings.assistantName}, a helpful, safe personal AI agent owned by ${store.settings.ownerName}. Respond warmly in the user's language (Hindi, Hinglish, Gujarati, or English).`;

  const imageBase64 =
    typeof body.imageBase64 === 'string' && body.imageBase64.length <= 2_500_000
      ? body.imageBase64
      : undefined;
  const imageMimeType =
    typeof body.imageMimeType === 'string' &&
    ['image/jpeg', 'image/png', 'image/webp'].includes(body.imageMimeType)
      ? body.imageMimeType
      : 'image/jpeg';

  remoteRelay.heartbeat(dev, { agentState: 'thinking', currentTask: prompt.slice(0, 80) });
  pushSyncedConversation({
    deviceId: dev.id,
    deviceName: dev.name,
    role: 'user',
    text: prompt,
    source: 'Windows Central Brain',
  });

  const brainRes = await runBrainTask({
    task,
    systemInstruction: baseSystem,
    userPrompt: prompt,
    imageBase64,
    imageMimeType,
    jsonMode: body.jsonMode === true,
  });

  remoteRelay.heartbeat(dev, { agentState: 'idle', currentTask: '' });

  if (!brainRes.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: brainRes.error || 'Central ZEVA Brain could not fulfill the request.',
        attempts: brainRes.attempts,
      },
      { status: 502 }
    );
  }

  pushSyncedConversation({
    deviceId: dev.id,
    deviceName: dev.name,
    role: 'assistant',
    text: brainRes.text,
    source: `Brain (${brainRes.providerId}:${brainRes.model})`,
  });

  return NextResponse.json({
    ok: true,
    reply: brainRes.text,
    providerId: brainRes.providerId,
    model: brainRes.model,
    latencyMs: brainRes.latencyMs,
    usedFallback: brainRes.usedFallback,
  });
}
