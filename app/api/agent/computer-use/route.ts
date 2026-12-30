import { NextRequest, NextResponse } from 'next/server';
import { extractJsonObject, runBrainTask } from '@/lib/zeva-orchestrator';

const ALLOWED_APPS = new Set(['paint', 'excel', 'powerpoint', 'word', 'chrome']);
const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);

/**
 * Multi-provider Computer-Use planning & post-action verification route.
 * Routes through `computer_use_planning` (or vision-checked when screenshot is attached).
 * Never requires GEMINI_API_KEY when another capable provider is configured.
 */
export async function POST(req: NextRequest) {
  let body: {
    mode?: unknown;
    app?: unknown;
    goal?: unknown;
    imageBase64?: unknown;
    mimeType?: unknown;
    semanticControls?: unknown;
    ocrText?: unknown;
    activeWindow?: unknown;
    language?: unknown;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const mode = body.mode === 'verify' ? 'verify' : body.mode === 'plan' ? 'plan' : '';
  if (!mode) {
    return NextResponse.json({ error: 'mode must be "plan" or "verify".' }, { status: 400 });
  }

  const app = typeof body.app === 'string' ? body.app.trim().toLowerCase() : '';
  if (!ALLOWED_APPS.has(app)) {
    return NextResponse.json(
      { error: 'app must be one of: paint, excel, powerpoint, word, chrome.' },
      { status: 400 }
    );
  }

  const goal = typeof body.goal === 'string' ? body.goal.trim().slice(0, 500) : '';
  if (!goal) {
    return NextResponse.json({ error: 'goal is required.' }, { status: 400 });
  }

  const rawBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
  const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim() : 'image/jpeg';
  if (rawBase64) {
    if (rawBase64.length > 4_200_000) {
      return NextResponse.json({ error: 'Screenshot payload must be under 3 MB.' }, { status: 400 });
    }
    if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
      return NextResponse.json(
        { error: 'Only PNG, JPEG, or WebP screenshots are accepted.' },
        { status: 400 }
      );
    }
  }

  const controls = Array.isArray(body.semanticControls)
    ? body.semanticControls
        .slice(0, 35)
        .map((c) => {
          if (!c || typeof c !== 'object') return '';
          const rec = c as Record<string, unknown>;
          return `${String(rec.control_type || '')}: "${String(rec.name || '').slice(0, 60)}"`;
        })
        .filter(Boolean)
    : [];

  const ocrText = typeof body.ocrText === 'string' ? body.ocrText.trim().slice(0, 1200) : '';
  const activeWindow =
    typeof body.activeWindow === 'string' ? body.activeWindow.trim().slice(0, 160) : 'Unknown';
  const language =
    body.language === 'gu-IN'
      ? 'Gujarati'
      : body.language === 'en-US'
      ? 'English'
      : 'simple Hinglish/English';

  const contextLines = [
    `Target app: ${app}`,
    `User goal: ${goal}`,
    `Active window: ${activeWindow}`,
    controls.length > 0 ? `UIA semantic controls:\n- ${controls.join('\n- ')}` : 'UIA semantic controls: none provided',
    ocrText ? `OCR excerpt:\n${ocrText}` : 'OCR excerpt: none provided',
    `Respond in ${language}.`,
  ].join('\n\n');

  const jsonContract =
    mode === 'plan'
      ? 'Respond ONLY with valid JSON: { app_detected, summary, visible_controls: string[], plan_steps: [{ title, method, detail }], safety_warnings: string[], verification_hint }.'
      : 'Respond ONLY with valid JSON: { verified: boolean, confidence: number, summary, issues: string[], recovery_suggestion }.';

  const brainRes = await runBrainTask({
    task: rawBase64 ? 'screen_understanding' : 'computer_use_planning',
    systemInstruction: `You are ZEVA Computer-Use Vision Planner. Prefer semantic UI controls and safe file workflows over fixed screen coordinates. Never instruct shell commands, registry edits, password/OTP entry, or CAPTCHA bypasses. Never claim verified=true without concrete visible evidence. ${jsonContract}`,
    userPrompt:
      mode === 'plan'
        ? `${contextLines}\n\nCreate a concise, safe, semantic-first execution plan (prefer UIA controls/native files over fixed coordinates). Keep plan_steps between 2 and 6 steps. Warn if any password/OTP/sensitive area appears and NEVER transcribe secrets.`
        : `${contextLines}\n\nVerify strictly from the provided screenshot/context whether the goal appears completed. If uncertain or no screenshot confirms it, set verified=false and explain what is missing in issues and recovery_suggestion.`,
    imageBase64: rawBase64 || undefined,
    imageMimeType: mimeType,
    jsonMode: true,
  });

  if (!brainRes.ok || !brainRes.text) {
    return NextResponse.json(
      { error: brainRes.error || 'No configured AI provider supports this computer-use request.' },
      { status: 503 }
    );
  }

  const parsed = extractJsonObject<Record<string, unknown>>(brainRes.text);
  if (!parsed) {
    return NextResponse.json(
      { error: 'Configured AI provider returned invalid JSON for computer-use planning.' },
      { status: 502 }
    );
  }

  return NextResponse.json(
    {
      ok: true,
      mode,
      providerId: brainRes.providerId,
      model: `${brainRes.providerId}:${brainRes.model}`,
      attempts: brainRes.attempts,
      ...parsed,
    },
    { headers: { 'X-Zeva-Route': `${brainRes.providerId}:${brainRes.model}` } }
  );
}
