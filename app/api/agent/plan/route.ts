import { NextRequest, NextResponse } from 'next/server';
import { extractJsonObject, runBrainTask } from '@/lib/zeva-orchestrator';

export async function POST(req: NextRequest) {
  let body: { text?: unknown; mode?: unknown };
  try {
    body = (await req.json()) as { text?: unknown; mode?: unknown };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const text = typeof body.text === 'string' ? body.text.trim() : '';
  const mode = body.mode === 'browser_form' ? 'browser_form' : 'task_plan';
  if (!text || text.length > 4000) {
    return NextResponse.json(
      { error: 'Input text must be between 1 and 4000 characters.' },
      { status: 400 }
    );
  }

  if (mode === 'browser_form') {
    const brainRes = await runBrainTask({
      task: 'computer_use_planning',
      systemInstruction:
        'You are a permission-based browser form helper. Never ask for or store passwords/OTPs. Never suggest bypassing CAPTCHA or verification. Respond ONLY with a valid JSON object matching keys: page_summary_hi (string), page_summary_en (string), fields (array of { label, what_to_enter_hi, sensitive, required }), safety_note (string).',
      userPrompt: `Analyze this visible webpage / form content pasted by the user and explain what information each field needs, in simple Hindi and English. NEVER invent personal information, passwords, or OTPs. If the user asks about creating a Gmail/Google or YouTube account, instruct them to complete identity verification, CAPTCHA, and consent directly on the official website.\n\nContent:\n${text}`,
      jsonMode: true,
    });

    if (!brainRes.ok) {
      return NextResponse.json(
        { error: brainRes.error || 'No configured AI provider could analyze this form.' },
        { status: 503 }
      );
    }

    const parsed = extractJsonObject<Record<string, unknown>>(brainRes.text);
    if (!parsed) {
      return NextResponse.json(
        {
          page_summary_hi: brainRes.text.slice(0, 600),
          page_summary_en: brainRes.text.slice(0, 600),
          fields: [],
          safety_note: 'Complete verification, passwords, and OTPs directly on the official site.',
          modelUsed: `${brainRes.providerId}:${brainRes.model}`,
        },
        { headers: { 'X-Zeva-Route': `${brainRes.providerId}:${brainRes.model}` } }
      );
    }

    return NextResponse.json(
      { ...parsed, modelUsed: `${brainRes.providerId}:${brainRes.model}` },
      { headers: { 'X-Zeva-Route': `${brainRes.providerId}:${brainRes.model}` } }
    );
  }

  const brainRes = await runBrainTask({
    task: 'complex_reasoning',
    systemInstruction:
      'Break requests into 3-5 concrete steps: understand, approve (if desktop/browser action), execute, verify, deliver. Never include arbitrary shell commands, password access, or CAPTCHA bypass. Respond ONLY with a valid JSON object containing keys: intent_summary (string) and steps (array of { title, detail, requires_approval, verification_criteria }).',
    userPrompt: `Create a clear, safe step-by-step execution plan for this user request:\n"${text}"`,
    jsonMode: true,
  });

  if (!brainRes.ok) {
    return NextResponse.json(
      { error: brainRes.error || 'No configured AI provider could generate a task plan.' },
      { status: 503 }
    );
  }

  const parsed =
    extractJsonObject<{
      intent_summary?: string;
      steps?: Array<{
        title: string;
        detail: string;
        requires_approval: boolean;
        verification_criteria: string;
      }>;
    }>(brainRes.text) || {};

  const planId = `plan-${Date.now()}`;
  return NextResponse.json(
    {
      id: planId,
      userText: text,
      intentSummary: parsed.intent_summary || text,
      overallStatus: 'awaiting_approval',
      createdAt: new Date().toISOString(),
      verified: false,
      modelUsed: `${brainRes.providerId}:${brainRes.model}`,
      steps: (Array.isArray(parsed.steps) ? parsed.steps : []).slice(0, 6).map((s, idx) => ({
        id: `${planId}-${idx + 1}`,
        title: s.title,
        detail: s.detail,
        requiresApproval: Boolean(s.requires_approval),
        verificationCriteria: s.verification_criteria,
        status: idx === 0 ? 'completed' : s.requires_approval ? 'awaiting_approval' : 'pending',
      })),
    },
    { headers: { 'X-Zeva-Route': `${brainRes.providerId}:${brainRes.model}` } }
  );
}
