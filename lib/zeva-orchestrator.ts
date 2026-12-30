import { GoogleGenAI } from '@google/genai';
import { redactSecrets, validateExternalUrl } from './security';
import {
  appendUsageLog,
  getStore,
  type BrainTaskCategory,
  type BrainTaskRouteRecord,
  type ModelCapabilitySet,
  type ProviderId,
} from './zeva-store';
import {
  getCandidateKeysForProvider,
  getDefaultModelForProvider,
  getDiscoveredModelsForProvider,
  getProviderEntry,
  inferCapabilitiesForModel,
  isOpenRouterFreeModel,
  markVaultKeyOutcome,
  validateProviderModel,
  type DecryptedCandidateKey,
} from './zeva-vault';

/**
 * Central ZEVA AI Brain Orchestrator.
 *
 * - Provider-wise routing across all 13 task categories from persistent server store.
 * - Strict provider/model validation (never sends Gemini IDs to OpenRouter/Groq/etc.).
 * - Never silently switches OpenRouter `:free` models to paid models.
 * - Never requires GEMINI_API_KEY when a task routes to OpenRouter, Groq, OpenAI,
 *   Anthropic, Together, Fireworks, Cloudflare, Ollama, or Custom OpenAI-compatible APIs.
 * - Capability-aware: never sends images to text-only models (e.g. Groq text models).
 * - Rotates across enabled keys on rate-limit/auth failure with bounded retries.
 */

export interface BrainRequest {
  task: BrainTaskCategory;
  systemInstruction: string;
  userPrompt: string;
  imageBase64?: string;
  imageMimeType?: string;
  jsonMode?: boolean;
  requiresTools?: boolean;
  temperatureOverride?: number;
  maxTokensOverride?: number;
  /** Optional explicit override used strictly by admin diagnostic tests */
  forceProviderId?: ProviderId;
  forceModel?: string;
}

export interface BrainAttemptDetail {
  providerId: ProviderId;
  model: string;
  keyId: string;
  ok: boolean;
  httpStatus?: number;
  latencyMs: number;
  skipped?: boolean;
  error?: string;
}

export interface BrainResponse {
  ok: boolean;
  text: string;
  providerId: ProviderId;
  model: string;
  keyId: string;
  latencyMs: number;
  usedFallback: boolean;
  attempts: number;
  attemptLog?: BrainAttemptDetail[];
  error?: string;
}

/**
 * Classifies a user prompt into the matching ZEVA Brain task category so Admin
 * provider-wise routing actually dispatches Education, Mathematics, English, Coding,
 * Internet Research, Error Analysis, Complex Reasoning, and General Chat distinctly.
 */
export function classifyBrainTask(
  userText: string,
  answerLength: 'short' | 'detailed' = 'short'
): BrainTaskCategory {
  const t = (userText || '').toLowerCase();

  // Explicit internet / live web research
  if (
    /\b(google\s*par|search\s+(on\s+)?google|web\s*search|latest\s+news|current\s+weather|aaj\s+ka\s+mausam|today'?s?\s+news|internet\s+research|live\s+score|stock\s+price)\b/.test(
      t
    ) ||
    /(सर्च|खोजो|ताज़ा\s*खबर|आज\s*का\s*मौसम)/.test(t)
  ) {
    return 'internet_research';
  }

  // Error / build / debugging analysis
  if (
    /\b(stack\s*trace|traceback|exception|typeerror|syntaxerror|referenceerror|build\s+fail|error\s+fix|debug\s+this|http\s*[45]\d\d|not\s+configured|crash)\b/.test(
      t
    )
  ) {
    return 'error_analysis';
  }

  // Mathematics
  if (
    /\b(math|maths|equation|algebra|calculus|geometry|trigonometry|matrix|derivative|integral|probability|statistics|solve|factor|quadratic|percentage|ratio)\b/.test(
      t
    ) ||
    /(गणित|समीकरण|हिसाब|प्रतिशत|गुणा|भाग|जोड़|घटाना)/.test(t) ||
    /(\d+\s*[\+\-\*\/\^=]\s*\d+)/.test(t)
  ) {
    return 'mathematics';
  }

  // Coding & software engineering
  if (
    /\b(code|python|javascript|typescript|react|next\.?js|html|css|sql|api|endpoint|function|class|regex|json|docker|git|bug|program|script|algorithm)\b/.test(
      t
    )
  ) {
    return 'coding';
  }

  // English writing & grammar
  if (
    /\b(grammar|essay|translate|translation|proofread|rewrite|email|letter|paragraph|sentence|synonym|antonym|vocabulary|english\s+mein)\b/.test(
      t
    )
  ) {
    return 'english';
  }

  // Education & tutoring
  if (
    /\b(explain|teach|tutor|lesson|chapter|exam|study|homework|notes|science|history|geography|biology|physics|chemistry|what\s+is|samjhao|sikhao)\b/.test(
      t
    ) ||
    /(समझाओ|सिखाओ|पढ़ाओ|क्या\s+होता\s+है|परिभाषा)/.test(t)
  ) {
    return 'education';
  }

  if (answerLength === 'detailed' || /\b(analyze|compare|pros\s+and\s+cons|plan|strategy|architecture|why\s+does|root\s+cause)\b/.test(t)) {
    return 'complex_reasoning';
  }

  return 'general_chat';
}

/**
 * Robustly extracts a JSON object from model output across OpenRouter, Groq,
 * Anthropic, OpenAI, Ollama, and Gemini responses (handles markdown code fences
 * or brief surrounding prose).
 */
export function extractJsonObject<T = Record<string, unknown>>(rawText: string): T | null {
  if (!rawText || typeof rawText !== 'string') return null;
  const trimmed = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    // Fall back to balanced brace extraction
    const first = trimmed.indexOf('{');
    const last = trimmed.lastIndexOf('}');
    if (first >= 0 && last > first) {
      const candidate = trimmed.slice(first, last + 1);
      try {
        return JSON.parse(candidate) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function parseRetryAfterSeconds(res: Response): number {
  const raw = res.headers.get('retry-after');
  if (!raw) return 0;
  const num = Number.parseInt(raw, 10);
  if (Number.isFinite(num) && num > 0) return Math.min(120, num);
  return 0;
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.round(text.length / 4));
}

function supportsRequiredCapabilities(
  caps: ModelCapabilitySet,
  required: Array<keyof ModelCapabilitySet>
): { ok: boolean; missing: string[] } {
  const missing = required.filter((r) => !caps[r]);
  return { ok: missing.length === 0, missing };
}

async function callCandidate(
  candidate: DecryptedCandidateKey,
  model: string,
  req: BrainRequest,
  route: BrainTaskRouteRecord
): Promise<{
  ok: boolean;
  text: string;
  httpStatus?: number;
  retryAfterSec?: number;
  error?: string;
}> {
  const timeoutMs = Math.max(4000, Math.min(60000, route.timeoutMs || 15000));
  const maxTokens = req.maxTokensOverride ?? route.maxTokens ?? 1024;
  const temperature =
    req.temperatureOverride ?? (typeof route.temperature === 'number' ? route.temperature : 0.5);

  // Hard guard: never invoke an incompatible model ID against a provider
  const validation = validateProviderModel(candidate.providerId, model, {
    allowEmptyDefault: false,
    discoveredModels: getDiscoveredModelsForProvider(candidate.providerId),
  });
  if (!validation.ok) {
    return {
      ok: false,
      text: '',
      httpStatus: 400,
      error: validation.error || `Invalid model "${model}" for provider ${candidate.providerId}.`,
    };
  }
  const safeModel = validation.model;

  if (candidate.providerId === 'gemini') {
    if (!candidate.apiKey) {
      return { ok: false, text: '', error: 'Missing Gemini API key.', httpStatus: 401 };
    }
    try {
      const client = new GoogleGenAI({
        apiKey: candidate.apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
      const input = req.imageBase64
        ? [
            {
              type: 'image' as const,
              mime_type: req.imageMimeType || 'image/jpeg',
              data: req.imageBase64,
            },
            { type: 'text' as const, text: req.userPrompt },
          ]
        : req.userPrompt;

      const interaction = await client.interactions.create({
        model: safeModel,
        input,
        system_instruction: req.systemInstruction,
        store: false,
        ...(req.jsonMode
          ? { response_format: { type: 'text' as const, mime_type: 'application/json' as const } }
          : {}),
      });
      const text = interaction.output_text?.trim() || '';
      return text
        ? { ok: true, text, httpStatus: 200 }
        : { ok: false, text: '', error: 'Empty response from Gemini.' };
    } catch (err) {
      const msg = redactSecrets(err instanceof Error ? err.message : String(err));
      const status =
        msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')
          ? 429
          : msg.includes('401') || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')
          ? 401
          : msg.includes('404')
          ? 404
          : 502;
      return { ok: false, text: '', httpStatus: status, error: msg.slice(0, 220) };
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const baseCheck = validateExternalUrl(candidate.baseUrl, {
      allowLoopbackHttp: candidate.providerId === 'ollama' || candidate.providerId === 'custom_openai',
    });
    if (!baseCheck.ok || !baseCheck.url) {
      return { ok: false, text: '', error: baseCheck.error || 'Invalid provider URL.' };
    }

    if (candidate.providerId === 'anthropic') {
      const content: unknown[] = [];
      if (req.imageBase64) {
        content.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: req.imageMimeType || 'image/jpeg',
            data: req.imageBase64,
          },
        });
      }
      content.push({ type: 'text', text: req.userPrompt });

      const res = await fetch(`${baseCheck.url}/messages`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': candidate.apiKey,
          'anthropic-version': '2023-06-01',
          ...candidate.customHeaders,
        },
        body: JSON.stringify({
          model: safeModel,
          max_tokens: maxTokens,
          system: req.systemInstruction,
          messages: [{ role: 'user', content }],
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        content?: Array<{ type?: string; text?: string }>;
        error?: { message?: string };
      };
      if (!res.ok) {
        return {
          ok: false,
          text: '',
          httpStatus: res.status,
          retryAfterSec: parseRetryAfterSeconds(res),
          error: redactSecrets(data.error?.message || `Anthropic HTTP ${res.status}`).slice(0, 220),
        };
      }
      const text = (data.content || [])
        .filter((c) => c.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text!)
        .join('\n')
        .trim();
      return text
        ? { ok: true, text, httpStatus: res.status }
        : { ok: false, text: '', error: 'Empty Anthropic reply.' };
    }

    if (candidate.providerId === 'cloudflare') {
      if (!candidate.accountId) {
        return { ok: false, text: '', error: 'Missing Cloudflare Account ID.' };
      }
      const res = await fetch(
        `${baseCheck.url}/accounts/${encodeURIComponent(candidate.accountId)}/ai/run/${safeModel}`,
        {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${candidate.apiKey}`,
            ...candidate.customHeaders,
          },
          body: JSON.stringify({
            messages: [
              { role: 'system', content: req.systemInstruction },
              { role: 'user', content: req.userPrompt },
            ],
            max_tokens: maxTokens,
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        result?: { response?: string };
        errors?: Array<{ message?: string }>;
      };
      if (!res.ok) {
        return {
          ok: false,
          text: '',
          httpStatus: res.status,
          retryAfterSec: parseRetryAfterSeconds(res),
          error: redactSecrets(data.errors?.[0]?.message || `Cloudflare HTTP ${res.status}`).slice(0, 220),
        };
      }
      const text = String(data.result?.response || '').trim();
      return text
        ? { ok: true, text, httpStatus: res.status }
        : { ok: false, text: '', error: 'Empty Cloudflare reply.' };
    }

    if (candidate.providerId === 'ollama') {
      const res = await fetch(`${baseCheck.url}/api/chat`, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', ...candidate.customHeaders },
        body: JSON.stringify({
          model: safeModel,
          stream: false,
          format: req.jsonMode ? 'json' : undefined,
          messages: [
            { role: 'system', content: req.systemInstruction },
            { role: 'user', content: req.userPrompt },
          ],
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        message?: { content?: string };
        error?: string;
      };
      if (!res.ok) {
        return {
          ok: false,
          text: '',
          httpStatus: res.status,
          error: redactSecrets(data.error || `Ollama HTTP ${res.status}`).slice(0, 220),
        };
      }
      const text = String(data.message?.content || '').trim();
      return text
        ? { ok: true, text, httpStatus: res.status }
        : { ok: false, text: '', error: 'Empty Ollama reply.' };
    }

    // OpenAI-compatible family: openai, groq, openrouter, together, fireworks, custom_openai
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...candidate.customHeaders,
    };
    if (candidate.apiKey) headers.Authorization = `Bearer ${candidate.apiKey}`;
    if (candidate.providerId === 'openrouter') {
      headers['X-Title'] = 'ZEVA AI Agent';
      const appUrl = process.env.APP_URL?.trim();
      if (appUrl && /^https?:\/\//i.test(appUrl)) {
        headers['HTTP-Referer'] = appUrl;
      }
    }

    const userContent = req.imageBase64
      ? [
          { type: 'text', text: req.userPrompt },
          {
            type: 'image_url',
            image_url: { url: `data:${req.imageMimeType || 'image/jpeg'};base64,${req.imageBase64}` },
          },
        ]
      : req.userPrompt;

    const systemContent = req.jsonMode
      ? `${req.systemInstruction}\n\nIMPORTANT: Output strictly valid raw JSON with no markdown fences and no extra commentary.`
      : req.systemInstruction;

    const bodyPayload: Record<string, unknown> = {
      model: safeModel,
      messages: [
        { role: 'system', content: systemContent },
        { role: 'user', content: userContent },
      ],
      max_tokens: maxTokens,
      temperature,
    };
    // Avoid sending response_format json_object to OpenRouter free models (some reject it with 400)
    if (req.jsonMode && (candidate.providerId === 'openai' || candidate.providerId === 'groq')) {
      bodyPayload.response_format = { type: 'json_object' };
    }

    const res = await fetch(`${baseCheck.url}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers,
      body: JSON.stringify(bodyPayload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
      error?: { message?: string };
    };
    if (!res.ok) {
      return {
        ok: false,
        text: '',
        httpStatus: res.status,
        retryAfterSec: parseRetryAfterSeconds(res),
        error: redactSecrets(data.error?.message || `${candidate.providerId} HTTP ${res.status}`).slice(0, 220),
      };
    }

    const rawContent = data.choices?.[0]?.message?.content;
    const text = Array.isArray(rawContent)
      ? rawContent.map((part) => part?.text || '').join('\n').trim()
      : String(rawContent || '').trim();
    return text
      ? { ok: true, text, httpStatus: res.status }
      : { ok: false, text: '', error: `Empty response from ${candidate.providerId} (${safeModel}).` };
  } catch (err) {
    const msg =
      err instanceof Error && err.name === 'AbortError'
        ? `Timed out after ${timeoutMs}ms`
        : redactSecrets(err instanceof Error ? err.message : 'Request failed');
    return { ok: false, text: '', error: msg.slice(0, 200) };
  } finally {
    clearTimeout(timer);
  }
}

export async function runBrainTask(req: BrainRequest): Promise<BrainResponse> {
  const store = getStore();
  const route =
    store.taskRouting.find((r) => r.task === req.task) ||
    store.taskRouting.find((r) => r.task === 'general_chat')!;

  const requiredCaps: Array<keyof ModelCapabilitySet> = [...route.requiredCapabilities];
  if (req.imageBase64 && !requiredCaps.includes('vision')) {
    requiredCaps.push('vision');
  }
  if (req.requiresTools && !requiredCaps.includes('toolCalling')) {
    requiredCaps.push('toolCalling');
  }

  // Build ordered routing plan strictly from saved task routing & actually configured providers.
  // Never force Gemini into the plan unless Gemini actually has a key configured (Vault or env).
  const plan: Array<{ providerId: ProviderId; model: string; isFallback: boolean }> = [];
  const pushLeg = (providerId: ProviderId, model: string, isFallback: boolean) => {
    const cleanModel = (model || '').trim();
    if (!plan.some((p) => p.providerId === providerId && p.model === cleanModel)) {
      plan.push({ providerId, model: cleanModel, isFallback });
    }
  };

  if (req.forceProviderId) {
    pushLeg(req.forceProviderId, req.forceModel || '', false);
  } else {
    if (route.enabled) {
      pushLeg(route.primaryProvider, route.primaryModel, false);
    }
    if (route.backupProvider !== 'none') {
      pushLeg(route.backupProvider, route.backupModel, true);
    }
    // Only consider Gemini as a last-resort fallback if a Gemini key actually exists (Vault or env)
    if (!plan.some((p) => p.providerId === 'gemini') && getCandidateKeysForProvider('gemini').length > 0) {
      pushLeg(
        'gemini',
        getDefaultModelForProvider('gemini', {
          preferVision: Boolean(req.imageBase64),
          preferReasoning: requiredCaps.includes('reasoning'),
        }),
        true
      );
    }
  }

  const attemptLog: BrainAttemptDetail[] = [];
  let totalAttempts = 0;
  let lastError = '';
  let lastProvider: ProviderId = plan[0]?.providerId || route.primaryProvider;
  let lastModel = plan[0]?.model || route.primaryModel;

  for (const leg of plan) {
    const entry = getProviderEntry(leg.providerId);
    if (!entry) continue;

    const candidates = getCandidateKeysForProvider(leg.providerId);
    if (candidates.length === 0) {
      const msg = `${entry.name} is not configured (no enabled Vault key or ${entry.envVarName} env var).`;
      attemptLog.push({
        providerId: leg.providerId,
        model: leg.model || entry.defaultModels[0] || '',
        keyId: '',
        ok: false,
        latencyMs: 0,
        skipped: true,
        error: msg,
      });
      if (!lastError) lastError = msg;
      continue;
    }

    // Choose model without ever silently switching a :free OpenRouter choice to a paid model
    let chosenModel = (leg.model || '').trim();
    if (!chosenModel) {
      chosenModel =
        candidates[0]?.defaultModel ||
        getDefaultModelForProvider(leg.providerId, {
          preferVision: Boolean(req.imageBase64),
          preferReasoning: requiredCaps.includes('reasoning'),
        });
    }

    const validation = validateProviderModel(leg.providerId, chosenModel, {
      allowEmptyDefault: false,
      discoveredModels: getDiscoveredModelsForProvider(leg.providerId),
    });
    if (!validation.ok) {
      const msg = validation.error || `Incompatible model "${chosenModel}" for ${entry.name}.`;
      attemptLog.push({
        providerId: leg.providerId,
        model: chosenModel,
        keyId: candidates[0].keyId,
        ok: false,
        latencyMs: 0,
        skipped: true,
        error: msg,
      });
      lastError = msg;
      continue;
    }
    chosenModel = validation.model;

    // Enforce OpenRouter free-tier safety: if user picked a :free model, keep it exact
    const userRequestedFree = leg.providerId === 'openrouter' && isOpenRouterFreeModel(chosenModel);

    const inferredCaps = inferCapabilitiesForModel(leg.providerId, chosenModel);
    const capCheck = supportsRequiredCapabilities(inferredCaps, requiredCaps);
    if (!capCheck.ok) {
      const msg = `${entry.name} (${chosenModel}) skipped — missing required capability: ${capCheck.missing.join(', ')}.`;
      attemptLog.push({
        providerId: leg.providerId,
        model: chosenModel,
        keyId: candidates[0].keyId,
        ok: false,
        latencyMs: 0,
        skipped: true,
        error: msg,
      });
      lastError = msg;
      continue;
    }

    const maxRetries = Math.max(0, Math.min(3, route.maxRetries ?? 1));
    for (const candidate of candidates) {
      for (let retry = 0; retry <= maxRetries; retry += 1) {
        totalAttempts += 1;
        lastProvider = leg.providerId;
        lastModel = chosenModel;
        const t0 = Date.now();
        const result = await callCandidate(candidate, chosenModel, req, route);
        const latencyMs = Date.now() - t0;

        attemptLog.push({
          providerId: leg.providerId,
          model: chosenModel,
          keyId: candidate.keyId,
          ok: result.ok,
          httpStatus: result.httpStatus,
          latencyMs,
          error: result.error,
        });

        markVaultKeyOutcome(candidate.keyId, {
          ok: result.ok,
          status: result.httpStatus,
          retryAfterSec: result.retryAfterSec,
          latencyMs,
          error: result.error,
        });

        appendUsageLog({
          task: req.task,
          providerId: leg.providerId,
          model: chosenModel,
          keyId: candidate.keyId,
          latencyMs,
          ok: result.ok,
          usedFallback: leg.isFallback || candidate !== candidates[0],
          estimatedTokens: estimateTokens(req.userPrompt + result.text),
          error: result.error,
        });

        if (result.ok) {
          return {
            ok: true,
            text: result.text,
            providerId: leg.providerId,
            model: chosenModel,
            keyId: candidate.keyId,
            latencyMs,
            usedFallback: leg.isFallback || candidate !== candidates[0],
            attempts: totalAttempts,
            attemptLog,
          };
        }

        lastError =
          userRequestedFree && result.httpStatus === 429
            ? `OpenRouter free model "${chosenModel}" rate-limited (429). ZEVA did NOT switch to a paid model.`
            : result.error || `Failed on ${entry.name}`;

        if (result.httpStatus === 400 || result.httpStatus === 404 || result.httpStatus === 429 || result.httpStatus === 401 || result.httpStatus === 403) {
          break;
        }
        if (retry < maxRetries) {
          const delayMs = Math.min(2000, 300 * Math.pow(2, retry));
          await new Promise((r) => setTimeout(r, delayMs));
        }
      }
    }
  }

  if (!lastError) {
    lastError = `No configured AI provider is ready for task "${req.task}". Configure a key in Admin Dashboard -> API Key Vault or server environment variables (OPENROUTER_API_KEY, GROQ_API_KEY, OPENAI_API_KEY, ANTHROPIC_API_KEY, or GEMINI_API_KEY).`;
  }

  return {
    ok: false,
    text: '',
    providerId: lastProvider,
    model: lastModel,
    keyId: '',
    latencyMs: 0,
    usedFallback: false,
    attempts: totalAttempts,
    attemptLog,
    error: lastError,
  };
}

export interface InternetResearchOutcome {
  ok: boolean;
  grounded: boolean;
  summary: string;
  sources: Array<{ title: string; url: string }>;
  providerId: ProviderId;
  model: string;
  note?: string;
  error?: string;
}

/**
 * Runs live web research:
 * - Uses Gemini `google_search` grounding ONLY when Gemini is routed or available in Vault/env.
 * - When Gemini is absent and OpenRouter/Groq/OpenAI/Anthropic is configured, fulfills the
 *   summary via the configured `internet_research` provider WITHOUT requiring GEMINI_API_KEY,
 *   and honestly reports `grounded: false` so users know live citation links weren't retrieved.
 */
export async function runInternetResearch(
  query: string,
  languageLabel = 'simple natural Hindi (Devanagari script)'
): Promise<InternetResearchOutcome> {
  const store = getStore();
  const route = store.taskRouting.find((r) => r.task === 'internet_research');
  const geminiCandidates = getCandidateKeysForProvider('gemini');
  const prefersGemini =
    (!route || route.primaryProvider === 'gemini' || route.backupProvider === 'gemini') &&
    geminiCandidates.length > 0;

  if (prefersGemini) {
    const geminiKey = geminiCandidates[0];
    const requestedModel =
      route?.primaryProvider === 'gemini' && route.primaryModel
        ? route.primaryModel
        : 'gemini-helium';
    const check = validateProviderModel('gemini', requestedModel);
    const model = check.ok ? check.model : 'gemini-helium';
    const t0 = Date.now();
    try {
      const client = new GoogleGenAI({
        apiKey: geminiKey.apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
      const interaction = await client.interactions.create({
        model,
        input: `Search the web for: "${query}". Give a crisp factual 2-3 sentence summary in ${languageLabel}. Do not invent URLs.`,
        tools: [{ type: 'google_search' }],
        store: false,
      });

      const summary = interaction.output_text?.trim() || '';
      const sources: Array<{ title: string; url: string }> = [];
      const seen = new Set<string>();
      for (const step of interaction.steps ?? []) {
        if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            if (block.type === 'text') {
              for (const ann of block.annotations ?? []) {
                if (ann.type === 'url_citation' && ann.url) {
                  try {
                    const u = new URL(ann.url);
                    if ((u.protocol === 'https:' || u.protocol === 'http:') && !seen.has(u.href)) {
                      seen.add(u.href);
                      sources.push({ title: (ann.title || u.hostname).slice(0, 120), url: u.href });
                    }
                  } catch {
                    // ignore invalid URLs
                  }
                }
              }
            }
          }
        }
      }

      markVaultKeyOutcome(geminiKey.keyId, { ok: true, status: 200, latencyMs: Date.now() - t0 });
      appendUsageLog({
        task: 'internet_research',
        providerId: 'gemini',
        model,
        keyId: geminiKey.keyId,
        latencyMs: Date.now() - t0,
        ok: true,
        usedFallback: route?.primaryProvider !== 'gemini',
        estimatedTokens: estimateTokens(query + summary),
      });

      if (summary || sources.length > 0) {
        return {
          ok: true,
          grounded: true,
          summary,
          sources: sources.slice(0, 6),
          providerId: 'gemini',
          model,
        };
      }
    } catch (err) {
      const msg = redactSecrets(err instanceof Error ? err.message : 'Search failed').slice(0, 180);
      markVaultKeyOutcome(geminiKey.keyId, { ok: false, latencyMs: Date.now() - t0, error: msg });
      // Fall through to configured non-Gemini provider below if available
    }
  }

  // Non-Gemini path (OpenRouter / Groq / OpenAI / Anthropic / etc.) — does NOT require GEMINI_API_KEY
  const res = await runBrainTask({
    task: 'internet_research',
    systemInstruction:
      'You are ZEVA. Live Google Search grounding is currently unavailable on this server, so answer strictly from general knowledge without inventing URLs, dates, live scores, or breaking news. Clearly mention if the question needs real-time web verification.',
    userPrompt: `User query: "${query}". Provide a brief helpful answer in ${languageLabel}. Do NOT fabricate URLs or live citations.`,
  });

  if (res.ok) {
    return {
      ok: true,
      grounded: false,
      summary: res.text,
      sources: [],
      providerId: res.providerId,
      model: res.model,
      note: 'Answered via configured AI provider without live web citations (Gemini google_search grounding not active). Approve below to open Google Search directly for latest results.',
    };
  }

  return {
    ok: false,
    grounded: false,
    summary: '',
    sources: [],
    providerId: res.providerId,
    model: res.model,
    error: res.error || 'Internet research unavailable with current provider configuration.',
  };
}
