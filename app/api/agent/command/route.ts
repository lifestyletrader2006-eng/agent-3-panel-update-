import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { ai } from '@/lib/gemini';
import { tryInstantCommandPlan } from '@/lib/fast-command-router';
import { getConfiguredModels, withTransientRetry } from '@/lib/model-config';
import { verifyAdvanceOrAdminSession } from '@/lib/zeva-auth';
import { runBrainTask } from '@/lib/zeva-orchestrator';
import { appendUsageLog, getStore, persistStore, type BrainTaskCategory } from '@/lib/zeva-store';
import { getProviderStatusesSummary } from '@/lib/zeva-vault';
import type {
  ActionType,
  AgentPlanResponse,
  AllowedApp,
  AllowedShape,
  SearchSource,
} from '@/lib/agent-types';

const ALLOWED_APP_SET = new Set<string>(['paint', 'chrome', 'notepad', 'calculator']);
const ALLOWED_SHAPE_SET = new Set<string>([
  'house',
  'house_scene',
  'tree',
  'circle',
  'square',
  'line',
  'star',
  'flower',
  'car',
]);
const ALLOWED_ACTION_SET = new Set<string>([
  'open_app',
  'paint_draw',
  'web_search',
  'answer_question',
  'create_document',
  'open_downloads_video',
  'browser_guide',
  'read_screen',
  'unsupported',
]);

const COMPUTER_CONTROL_ACTIONS = new Set<ActionType>([
  'open_app',
  'paint_draw',
  'open_downloads_video',
  'read_screen',
]);

const ADVANCE_DENIED_MESSAGE =
  'My owner has not granted computer-control permission. Please enable Advance Mode.';

const SYSTEM_INSTRUCTION = `You are "ZEVA", a cute, expressive, warm, respectful, and safe personal AI companion for Windows users who speak Hindi, Hinglish, Gujarati, and English.
Understand the user's actual intent carefully. Respond naturally and warmly without claiming to have real human feelings, personal consciousness, or medical expertise. Avoid repeating identical greetings.

Classify the user's command into strictly allowlisted actions:
1. open_app: ONLY when the user wants to open one of: "paint", "chrome", "notepad", "calculator".
2. paint_draw: when the user wants to draw in Paint:
   - "house_scene" (default for "Paint mein ghar banao", "घर की ड्राइंग बनाओ", "ઘર દોરો")
   - "house" (only house)
   - "tree" ("ped banao", "पेड़ बनाओ", "ઝાડ દોરો")
   - "car" ("car banao", "गाड़ी बनाओ")
   - "flower" ("phool banao", "फूल बनाओ")
   - "star" ("star banao", "तारा बनाओ")
   - "circle", "square", "line"
3. read_screen: when the user asks to read/check their visible screen, inspect a visible form, or verify a Paint drawing (e.g. "screen dekho", "स्क्रीन पर क्या दिख रहा है").
4. open_downloads_video: when the user asks to open Downloads folder or play a downloaded video.
5. create_document: when the user asks to create an article, document, table/CSV, or chart.
6. browser_guide: when the user asks for help creating a Gmail/Google/YouTube account or filling a web form. Set official_url to "https://accounts.google.com/signup" or "https://www.youtube.com/account" if relevant. Never ask for passwords or OTPs.
7. web_search: when the user asks to search Google or look up live/current information.
8. answer_question: for general knowledge questions or Knowledge Library answers. Match the user's language (Hindi Devanagari, Gujarati script, or English) in response_hi and concise English in response_en.
9. unsupported: for ANY arbitrary shell/PowerShell/CMD commands, deleting files, bypassing CAPTCHA, reading passwords/OTPs, or unsupported apps. Politely decline.

Always avoid inventing facts. Distinguish verified info from uncertainty.`;

function extractSafeUrls(sources: SearchSource[]): SearchSource[] {
  const seen = new Set<string>();
  const out: SearchSource[] = [];
  for (const s of sources) {
    try {
      const parsed = new URL(s.url);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue;
      if (seen.has(parsed.href)) continue;
      seen.add(parsed.href);
      out.push({
        title: (s.title || parsed.hostname).slice(0, 120),
        url: parsed.href,
      });
    } catch {
      // Ignore invalid URLs
    }
  }
  return out.slice(0, 6);
}

function enforceAdvancePermission<T extends { action_type: ActionType; response_hi: string; response_en: string; plan_summary: string }>(
  plan: T,
  advanceUnlocked: boolean
): T & { permission_denied?: boolean } {
  if (!advanceUnlocked && COMPUTER_CONTROL_ACTIONS.has(plan.action_type)) {
    return {
      ...plan,
      action_type: 'unsupported' as ActionType,
      target_app: '',
      draw_shape: '',
      response_hi: ADVANCE_DENIED_MESSAGE,
      response_en: ADVANCE_DENIED_MESSAGE,
      plan_summary: 'Blocked — Advance Mode is OFF.',
      suggested_zeva_state: 'CONFUSED',
      permission_denied: true,
    };
  }
  return plan;
}

function persistWebTurn(
  conversationId: string | undefined,
  userText: string,
  assistantText: string,
  meta: { providerUsed?: string; modelUsed?: string; latencyMs?: number }
) {
  try {
    const store = getStore();
    const now = new Date().toISOString();
    const cid = conversationId && /^conv_[a-zA-Z0-9_-]{4,40}$/.test(conversationId)
      ? conversationId
      : 'conv_web_default';

    let conv = store.conversations.find((c) => c.id === cid);
    if (!conv) {
      conv = {
        id: cid,
        title: userText.slice(0, 60) || 'ZEVA Conversation',
        source: 'web',
        summary: '',
        createdAt: now,
        updatedAt: now,
        messages: [],
      };
      store.conversations.unshift(conv);
    }
    conv.messages.push(
      { id: `m_${crypto.randomBytes(4).toString('hex')}`, role: 'user', text: userText.slice(0, 1000), at: now },
      {
        id: `m_${crypto.randomBytes(4).toString('hex')}`,
        role: 'assistant',
        text: assistantText.slice(0, 1400),
        providerUsed: meta.providerUsed,
        modelUsed: meta.modelUsed,
        latencyMs: meta.latencyMs,
        source: 'web',
        at: now,
      }
    );
    if (conv.messages.length > 80) {
      conv.messages.splice(0, conv.messages.length - 80);
    }
    conv.updatedAt = now;
    if (store.conversations.length > 40) {
      store.conversations.length = 40;
    }
    persistStore();
  } catch {
    // Non-fatal persistence failure
  }
}

function errorStatusFromException(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('401') || msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED')) {
    return {
      status: 401,
      message: 'AI provider API key is missing or invalid. Check the Admin API Key Vault or server Secrets.',
    };
  }
  if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message: 'AI provider quota reached. Wait a moment or add a backup key in the Admin API Key Vault.',
    };
  }
  if (msg.includes('404') || msg.toLowerCase().includes('not found')) {
    return {
      status: 404,
      message: 'Configured AI model was not found (404). Verify model settings in the Admin Dashboard.',
    };
  }
  if (msg.includes('503') || msg.toUpperCase().includes('UNAVAILABLE')) {
    return {
      status: 503,
      message: 'AI model is temporarily busy (503). Automatic retries completed — please try again.',
    };
  }
  return {
    status: 502,
    message: `AI request failed: ${msg.slice(0, 220)}`,
  };
}

export async function POST(req: NextRequest) {
  const providerStatuses = getProviderStatusesSummary();
  const hasAnyProvider = providerStatuses.some((p) => p.configured && p.defaultCapabilities.text);
  if (!hasAnyProvider) {
    return NextResponse.json(
      {
        error:
          'No AI provider secret is configured on the server. Add a key in Admin Dashboard -> API Key Vault or set GEMINI_API_KEY in server Secrets.',
      },
      { status: 503 }
    );
  }

  let body: {
    text?: unknown;
    language?: unknown;
    answerLength?: unknown;
    knowledgeContext?: unknown;
    knowledgeTitles?: unknown;
    personalityMode?: unknown;
    customInstructions?: unknown;
    memorySummary?: unknown;
    conversationHistory?: unknown;
    conversationId?: unknown;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const userText = typeof body.text === 'string' ? body.text.trim() : '';
  if (!userText || userText.length > 600) {
    return NextResponse.json(
      { error: 'Please enter a command between 1 and 600 characters.' },
      { status: 400 }
    );
  }

  const reqStart = Date.now();
  const language = typeof body.language === 'string' ? body.language : 'hi-IN';
  const conversationId = typeof body.conversationId === 'string' ? body.conversationId : undefined;
  const advanceUnlocked = Boolean(verifyAdvanceOrAdminSession(req));

  // Instant <1ms fast-path for simple greetings and allowlisted desktop actions
  const instant = tryInstantCommandPlan(userText, language);
  if (instant) {
    const checked = enforceAdvancePermission(instant, advanceUnlocked);
    const latencyMs = Date.now() - reqStart;
    persistWebTurn(conversationId, userText, checked.response_hi || checked.response_en, {
      providerUsed: 'fast-path',
      modelUsed: 'instant-router',
      latencyMs,
    });
    return NextResponse.json(
      { ...checked, latencyMs },
      { headers: { 'X-Zeva-Route': checked.permission_denied ? 'advance-denied' : 'instant-fast-path' } }
    );
  }

  const store = getStore();
  const knowledgeContext =
    typeof body.knowledgeContext === 'string' ? body.knowledgeContext.trim().slice(0, 2400) : '';
  const knowledgeTitles = Array.isArray(body.knowledgeTitles)
    ? body.knowledgeTitles.filter((t): t is string => typeof t === 'string').slice(0, 5)
    : [];
  const answerLength = body.answerLength === 'detailed' ? 'detailed' : store.settings.answerLength || 'short';
  const lengthHint =
    answerLength === 'detailed'
      ? 'Give a detailed, clear step-by-step explanation when helpful.'
      : 'Keep response_hi ultra-crisp and direct (1-2 short spoken sentences) so speech starts immediately. Keep response_en to 1 short sentence.';

  const PERSONALITY_TONES: Record<string, string> = {
    friendly: 'Personality: Friendly Companion — warm, caring, playful when appropriate, respectful mixed Hindi/Hinglish/English.',
    professional: 'Personality: Professional Assistant — concise, clear, courteous, structured.',
    creative: 'Personality: Creative Assistant — imaginative, inspiring, brainstorming-friendly.',
    study: 'Personality: Study Assistant — patient tutor explaining step by step with simple examples.',
    coding: 'Personality: Coding Assistant — crisp software engineer with clean code and verification steps.',
    calm: 'Personality: Calm Assistant — soothing, unhurried, gentle short replies.',
    playful: 'Personality: Playful Assistant — upbeat, witty, friendly while always respectful.',
    minimal: 'Personality: Minimal Assistant — ultra-brief direct replies only.',
  };
  const personalityKey =
    typeof body.personalityMode === 'string'
      ? body.personalityMode
      : store.settings.robotPersonality || 'friendly';
  const personalityLine = PERSONALITY_TONES[personalityKey] || PERSONALITY_TONES.friendly;
  const customInstructionsRaw =
    typeof body.customInstructions === 'string' && body.customInstructions.trim()
      ? body.customInstructions.trim()
      : store.settings.customInstructions || '';
  const customInstructions = customInstructionsRaw
    ? `User custom preferences: ${customInstructionsRaw.slice(0, 500)}`
    : '';

  const approvedServerMemories = store.memories
    .filter((m) => m.approved)
    .slice(0, 6)
    .map((m) => m.content)
    .join('; ');
  const memoryCombined = [
    typeof body.memorySummary === 'string' ? body.memorySummary.trim() : '',
    approvedServerMemories,
  ]
    .filter(Boolean)
    .join(' | ');
  const memoryLine = memoryCombined
    ? `Approved user preference memory (use gently, never creepy): ${memoryCombined.slice(0, 600)}`
    : '';

  const historyLines = Array.isArray(body.conversationHistory)
    ? body.conversationHistory
        .slice(-4)
        .filter((h): h is { role?: string; text?: string } => Boolean(h && typeof h === 'object'))
        .map((h) => `${h.role === 'assistant' ? 'ZEVA' : 'User'}: ${String(h.text || '').trim().slice(0, 180)}`)
        .filter((line) => line.length > 6)
        .join('\n')
    : '';

  const fullInput = historyLines
    ? `Recent conversation:\n${historyLines}\n\nLatest message:\n${userText}`
    : userText;

  const fullSystem = [
    SYSTEM_INSTRUCTION,
    personalityLine,
    customInstructions,
    memoryLine,
    lengthHint,
    knowledgeContext,
  ]
    .filter(Boolean)
    .join('\n\n');

  const taskCategory: BrainTaskCategory =
    answerLength === 'detailed' ? 'complex_reasoning' : 'general_chat';
  const routeRule = store.taskRouting.find((r) => r.task === taskCategory);

  // Use the centralized Multi-Provider Orchestrator when routing selects a non-Gemini provider
  // OR when Gemini env key is absent (using Vault keys with rotation & fallback).
  const shouldUseOrchestrator =
    (routeRule && routeRule.enabled && routeRule.primaryProvider !== 'gemini') ||
    !process.env.GEMINI_API_KEY?.trim();

  if (shouldUseOrchestrator) {
    const jsonContract =
      'Respond ONLY with a valid JSON object containing keys: action_type (open_app|paint_draw|web_search|answer_question|create_document|open_downloads_video|browser_guide|read_screen|unsupported), target_app (paint|chrome|notepad|calculator|""), draw_shape (house|house_scene|tree|car|flower|star|circle|square|line|""), search_query, official_url, response_hi, response_en, plan_summary.';
    const brainRes = await runBrainTask({
      task: taskCategory,
      systemInstruction: `${fullSystem}\n\n${jsonContract}`,
      userPrompt: fullInput,
      jsonMode: true,
    });

    if (brainRes.ok && brainRes.text) {
      let outPlan: AgentPlanResponse & { suggested_zeva_state?: string; permission_denied?: boolean };
      try {
        const cleaned = brainRes.text.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
        const parsedExt = JSON.parse(cleaned) as Partial<AgentPlanResponse>;
        const actionType: ActionType = ALLOWED_ACTION_SET.has(parsedExt.action_type || '')
          ? (parsedExt.action_type as ActionType)
          : 'answer_question';
        outPlan = {
          action_type: actionType,
          target_app: (ALLOWED_APP_SET.has(parsedExt.target_app || '') ? parsedExt.target_app : '') as AllowedApp | '',
          draw_shape: (ALLOWED_SHAPE_SET.has(parsedExt.draw_shape || '') ? parsedExt.draw_shape : '') as AllowedShape | '',
          search_query: typeof parsedExt.search_query === 'string' ? parsedExt.search_query.slice(0, 300) : '',
          response_hi:
            typeof parsedExt.response_hi === 'string' && parsedExt.response_hi.trim()
              ? parsedExt.response_hi.trim()
              : brainRes.text.slice(0, 600),
          response_en:
            typeof parsedExt.response_en === 'string' && parsedExt.response_en.trim()
              ? parsedExt.response_en.trim()
              : brainRes.text.slice(0, 400),
          plan_summary:
            typeof parsedExt.plan_summary === 'string' && parsedExt.plan_summary.trim()
              ? parsedExt.plan_summary.trim()
              : `Handled via ${brainRes.providerId} (${brainRes.model}).`,
          sources: [],
          knowledge_used: knowledgeTitles.length > 0 ? knowledgeTitles : undefined,
          suggested_zeva_state:
            actionType === 'paint_draw'
              ? 'DRAWING'
              : actionType === 'web_search'
              ? 'SEARCHING'
              : actionType === 'open_app' || actionType === 'create_document' || actionType === 'open_downloads_video'
              ? 'WORKING'
              : 'HAPPY',
        };
      } catch {
        outPlan = {
          action_type: 'answer_question',
          target_app: '',
          draw_shape: '',
          search_query: '',
          response_hi: brainRes.text.slice(0, 600),
          response_en: brainRes.text.slice(0, 400),
          plan_summary: `Replied via ${brainRes.providerId} (${brainRes.model}).`,
          sources: [],
          suggested_zeva_state: 'HAPPY',
        };
      }

      const checked = enforceAdvancePermission(outPlan, advanceUnlocked);
      const latencyMs = Date.now() - reqStart;
      persistWebTurn(conversationId, userText, checked.response_hi || checked.response_en, {
        providerUsed: brainRes.providerId,
        modelUsed: brainRes.model,
        latencyMs,
      });
      return NextResponse.json(
        {
          ...checked,
          latencyMs,
          modelUsed: `${brainRes.providerId}:${brainRes.model}`,
          fastPath: false,
        },
        { headers: { 'X-Zeva-Route': `${brainRes.providerId}:${brainRes.model}` } }
      );
    }

    if (!process.env.GEMINI_API_KEY?.trim()) {
      return NextResponse.json(
        { error: brainRes.error || 'Configured AI providers failed and GEMINI_API_KEY is not set.' },
        { status: 502 }
      );
    }
  }

  const { textModel, fastTextModel } = getConfiguredModels();
  const activeModel = answerLength === 'detailed' ? textModel : fastTextModel;
  const activeThinking = answerLength === 'detailed' ? 'low' : 'minimal';

  try {
    const { result: interaction } = await withTransientRetry(
      () =>
        ai.interactions.create({
          model: activeModel,
          input: fullInput,
          system_instruction: fullSystem,
          store: false,
          generation_config: {
            thinking_level: activeThinking,
          },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                action_type: {
                  type: 'string',
                  enum: [
                    'open_app',
                    'paint_draw',
                    'web_search',
                    'answer_question',
                    'create_document',
                    'open_downloads_video',
                    'browser_guide',
                    'read_screen',
                    'unsupported',
                  ],
                },
                target_app: {
                  type: 'string',
                  enum: ['paint', 'chrome', 'notepad', 'calculator', ''],
                },
                draw_shape: {
                  type: 'string',
                  enum: ['house', 'house_scene', 'tree', 'car', 'flower', 'star', 'circle', 'square', 'line', ''],
                },
                search_query: { type: 'string' },
                official_url: { type: 'string' },
                response_hi: { type: 'string' },
                response_en: { type: 'string' },
                plan_summary: { type: 'string' },
              },
              required: [
                'action_type',
                'target_app',
                'draw_shape',
                'search_query',
                'response_hi',
                'response_en',
                'plan_summary',
              ],
            },
          },
        }),
      { maxRetries: 1, baseDelayMs: 250 }
    );

    const rawJson = interaction.output_text?.trim() || '{}';
    const parsed = JSON.parse(rawJson) as Partial<AgentPlanResponse>;

    const actionType: ActionType = ALLOWED_ACTION_SET.has(parsed.action_type || '')
      ? (parsed.action_type as ActionType)
      : 'unsupported';

    const targetApp: AllowedApp | '' = ALLOWED_APP_SET.has(parsed.target_app || '')
      ? (parsed.target_app as AllowedApp)
      : '';

    const drawShape: AllowedShape | '' = ALLOWED_SHAPE_SET.has(parsed.draw_shape || '')
      ? (parsed.draw_shape as AllowedShape)
      : '';

    const officialUrl = (() => {
      if (typeof parsed.official_url !== 'string' || !parsed.official_url.trim()) return '';
      try {
        const u = new URL(parsed.official_url.trim());
        const allowedHosts = new Set([
          'accounts.google.com',
          'www.youtube.com',
          'youtube.com',
          'support.google.com',
        ]);
        return u.protocol === 'https:' && allowedHosts.has(u.hostname) ? u.href : '';
      } catch {
        return '';
      }
    })();

    let result: AgentPlanResponse & {
      detected_emotion?: string;
      suggested_zeva_state?: string;
      permission_denied?: boolean;
    } = {
      action_type: actionType,
      target_app: targetApp,
      draw_shape: drawShape,
      search_query: typeof parsed.search_query === 'string' ? parsed.search_query.slice(0, 300) : '',
      official_url: officialUrl || undefined,
      response_hi:
        typeof parsed.response_hi === 'string' && parsed.response_hi.trim()
          ? parsed.response_hi.trim()
          : 'जी, ज़ेवा आपकी सहायता के लिए तैयार है।',
      response_en:
        typeof parsed.response_en === 'string' && parsed.response_en.trim()
          ? parsed.response_en.trim()
          : 'ZEVA is ready to help.',
      plan_summary:
        typeof parsed.plan_summary === 'string' && parsed.plan_summary.trim()
          ? parsed.plan_summary.trim()
          : 'Processed your request.',
      sources: [],
      knowledge_used: knowledgeTitles.length > 0 ? knowledgeTitles : undefined,
      suggested_zeva_state:
        actionType === 'paint_draw'
          ? 'DRAWING'
          : actionType === 'web_search'
          ? 'SEARCHING'
          : actionType === 'open_app' || actionType === 'create_document' || actionType === 'open_downloads_video'
          ? 'WORKING'
          : actionType === 'unsupported'
          ? 'CONFUSED'
          : 'HAPPY',
    };

    if (result.action_type === 'open_app' && !result.target_app) {
      result.action_type = 'unsupported';
      result.response_hi =
        'सुरक्षा कारणों से मैं केवल Paint, Chrome, Notepad और Calculator ही खोल सकता हूँ।';
      result.response_en =
        'For safety, I can only open Paint, Chrome, Notepad, and Calculator.';
    }

    if (result.action_type === 'paint_draw') {
      result.target_app = 'paint';
      if (!result.draw_shape) result.draw_shape = 'house_scene';
    }

    // Server-side Advance Mode gate before returning computer-control actions
    result = enforceAdvancePermission(result, advanceUnlocked);

    if (result.action_type === 'web_search') {
      const query = result.search_query || userText;
      result.search_query = query;
      try {
        const { result: searchInteraction } = await withTransientRetry(
          () =>
            ai.interactions.create({
              model: activeModel,
              input: `Search the web for: "${query}". Give a crisp factual 1-2 sentence summary in simple natural Hindi (Devanagari script). Do not invent URLs.`,
              tools: [{ type: 'google_search' }],
              generation_config: { thinking_level: 'minimal' },
              store: false,
            }),
          { maxRetries: 1, baseDelayMs: 250 }
        );

        const groundedText = searchInteraction.output_text?.trim();
        const extractedSources: SearchSource[] = [];
        for (const step of searchInteraction.steps ?? []) {
          if (step.type === 'model_output') {
            for (const block of step.content ?? []) {
              if (block.type === 'text') {
                for (const ann of block.annotations ?? []) {
                  if (ann.type === 'url_citation' && ann.url) {
                    extractedSources.push({ url: ann.url, title: ann.title || ann.url });
                  }
                }
              }
            }
          }
        }

        if (groundedText) {
          result.response_hi = groundedText;
          result.response_en = `Live web search summary ready for "${query}" with ${extractedSources.length} source link(s).`;
        }
        result.sources = extractSafeUrls(extractedSources);

        // Save search history cleanly
        store.searchHistory.unshift({
          id: `srch_${crypto.randomBytes(4).toString('hex')}`,
          at: new Date().toISOString(),
          query: query.slice(0, 200),
          summary: (groundedText || '').slice(0, 500),
          sources: result.sources.map((s) => ({ title: s.title, url: s.url })),
        });
        if (store.searchHistory.length > 100) store.searchHistory.length = 100;
        persistStore();

        if (!groundedText && result.sources.length === 0) {
          result.search_unavailable_reason =
            'Live web search returned no grounded summary. You can approve opening Google Search directly in your browser.';
        }
      } catch (searchErr) {
        const reason =
          searchErr instanceof Error ? searchErr.message.slice(0, 140) : 'Search tool unavailable';
        result.search_unavailable_reason = `Web search summarization unavailable (${reason}). Approve below to open Google Search directly.`;
      }
    }

    const latencyMs = Date.now() - reqStart;
    appendUsageLog({
      task: taskCategory,
      providerId: 'gemini',
      model: activeModel,
      keyId: 'env:gemini',
      latencyMs,
      ok: true,
      usedFallback: false,
      estimatedTokens: Math.max(1, Math.round((userText.length + (result.response_hi?.length || 0)) / 4)),
    });
    persistWebTurn(conversationId, userText, result.response_hi || result.response_en, {
      providerUsed: 'gemini',
      modelUsed: activeModel,
      latencyMs,
    });

    return NextResponse.json(
      { ...result, latencyMs, modelUsed: activeModel, fastPath: false },
      { headers: { 'X-Zeva-Route': result.permission_denied ? 'advance-denied' : activeModel } }
    );
  } catch (err) {
    const info = errorStatusFromException(err);
    appendUsageLog({
      task: taskCategory,
      providerId: 'gemini',
      model: activeModel,
      keyId: 'env:gemini',
      latencyMs: Date.now() - reqStart,
      ok: false,
      usedFallback: false,
      estimatedTokens: 0,
      error: info.message,
    });
    return NextResponse.json({ error: info.message }, { status: info.status });
  }
}
