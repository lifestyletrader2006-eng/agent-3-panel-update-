import { NextRequest, NextResponse } from 'next/server';
import { runBrainTask } from '@/lib/zeva-orchestrator';

const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);

/**
 * Permission-based screenshot understanding route.
 * Dispatches to the configured `screen_understanding` vision-capable provider
 * (Gemini, OpenAI, Anthropic, or a vision-capable OpenRouter model) — never
 * sends screenshots to text-only models and never requires GEMINI_API_KEY when
 * another vision provider is configured.
 */
export async function POST(req: NextRequest) {
  let body: {
    imageBase64?: unknown;
    mimeType?: unknown;
    question?: unknown;
    language?: unknown;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const rawBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
  const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim() : 'image/png';
  const question =
    typeof body.question === 'string' && body.question.trim()
      ? body.question.trim().slice(0, 600)
      : 'Describe what is visible on this screen, list any form fields if present, or verify if a Paint drawing looks complete.';
  const language =
    body.language === 'gu-IN'
      ? 'Gujarati'
      : body.language === 'en-US'
      ? 'English'
      : 'simple natural Hindi';

  if (!rawBase64 || rawBase64.length > 4_200_000) {
    return NextResponse.json(
      { error: 'Screenshot payload must be present and under 3 MB.' },
      { status: 400 }
    );
  }
  if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
    return NextResponse.json(
      { error: 'Only PNG, JPEG, or WebP screenshots are accepted.' },
      { status: 400 }
    );
  }

  const brainRes = await runBrainTask({
    task: 'screen_understanding',
    systemInstruction:
      'You inspect user-approved screenshots strictly to help understand visible UI, forms, or verify completed Paint drawings. Never invent elements not visible in the image and never read out passwords or OTP values.',
    userPrompt: `${question}\n\nRespond clearly in ${language}. If any password, OTP, or sensitive field appears, NEVER transcribe or repeat its value — only warn the user to enter it privately.`,
    imageBase64: rawBase64,
    imageMimeType: mimeType,
  });

  if (!brainRes.ok || !brainRes.text) {
    const errText = brainRes.error || 'No configured vision-capable AI provider is available.';
    const status = errText.includes('429')
      ? 429
      : errText.includes('401')
      ? 401
      : 503;
    return NextResponse.json(
      {
        error: `${errText} (Configure a vision-capable model under Admin Dashboard -> Task Routing -> Screen Understanding, e.g. Gemini, OpenAI, Anthropic, or OpenRouter "meta-llama/llama-3.2-11b-vision-instruct:free".)`,
        attempts: brainRes.attempts,
        providerId: brainRes.providerId,
        model: brainRes.model,
      },
      { status }
    );
  }

  return NextResponse.json(
    {
      ok: true,
      analysis: brainRes.text,
      providerId: brainRes.providerId,
      model: `${brainRes.providerId}:${brainRes.model}`,
      usedFallback: brainRes.usedFallback,
      attempts: brainRes.attempts,
    },
    { headers: { 'X-Zeva-Route': `${brainRes.providerId}:${brainRes.model}` } }
  );
}
