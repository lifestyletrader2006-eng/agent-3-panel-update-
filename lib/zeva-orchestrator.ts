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
  getProviderEntry,
  inferCapabilitiesForModel,
  markVaultKeyOutcome,
  type DecryptedCandidateKey,
} from './zeva-vault';

/**
 * Central ZEVA AI Brain Orchestrator.
 *
 * - Capability-aware routing across 13 task categories.
 * - Never sends images to text-only models or tool-calling tasks to non-tool models.
 * - Rotates across enabled keys for a provider on failure/rate-limit, respecting Retry-After
 *   and using bounded exponential backoff (max retries strictly enforced).
 * - Falls back to configured backup provider when primary fails.
 * - Records actual provider, model, key ID, latency, fallback status, and errors.
 */

export interface BrainRequest {
  task: BrainTaskCategory;
  systemInstruction: string;
  userPrompt: string;
  imageBase64?: string;
  imageMimeType?: string;
  jsonMode?: boolean;
  requiresTools?: boolean;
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
  error?: string;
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
        model: model || 'gemini-helium',
        input,
        system_instruction: req.systemInstruction,
        store: false,
        ...(req.jsonMode
          ? { response_format: { type: 'text' as const, mime_type: 'application/json' as const } }
          : {}),
      });
      const text = interaction.output_text?.trim() || '';
      return text ? { ok: true, text, httpStatus: 200 } : { ok: false, text: '', error: 'Empty response from Gemini.' };
    } catch (err) {
      const msg = redactSecrets(err instanceof Error ? err.message : String(err));
      const status = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') ? 429 : msg.includes('401') || msg.includes('PERMISSION_DENIED') ? 401 : 502;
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
          source: { type: 'base64', media_type: req.imageMimeType || 'image/jpeg', data: req.imageBase64 },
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
          model: model || 'claude-sonnet-4-20250514',
          max_tokens: route.maxTokens || 1024,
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
          error: data.error?.message || `Anthropic HTTP ${res.status}`,
        };
      }
      const text = (data.content || [])
        .filter((c) => c.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text!)
        .join('\n')
        .trim();
      return text ? { ok: true, text, httpStatus: res.status } : { ok: false, text: '', error: 'Empty Anthropic reply.' };
    }

    if (candidate.providerId === 'cloudflare') {
      if (!candidate.accountId) {
        return { ok: false, text: '', error: 'Missing Cloudflare Account ID.' };
      }
      const cfModel = model || '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
      const res = await fetch(
        `${baseCheck.url}/accounts/${encodeURIComponent(candidate.accountId)}/ai/run/${cfModel}`,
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
            max_tokens: route.maxTokens || 1024,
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
          error: data.errors?.[0]?.message || `Cloudflare HTTP ${res.status}`,
        };
      }
      const text = String(data.result?.response || '').trim();
      return text ? { ok: true, text, httpStatus: res.status } : { ok: false, text: '', error: 'Empty Cloudflare reply.' };
    }

    if (candidate.providerId === 'ollama') {
      const res = await fetch(`${baseCheck.url}/api/chat`, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', ...candidate.customHeaders },
        body: JSON.stringify({
          model: model || 'llama3.2',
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
        return { ok: false, text: '', httpStatus: res.status, error: data.error || `Ollama HTTP ${res.status}` };
      }
      const text = String(data.message?.content || '').trim();
      return text ? { ok: true, text, httpStatus: res.status } : { ok: false, text: '', error: 'Empty Ollama reply.' };
    }

    // OpenAI-compatible family: openai, groq, openrouter, together, fireworks, custom_openai
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...candidate.customHeaders,
    };
    if (candidate.apiKey) headers.Authorization = `Bearer ${candidate.apiKey}`;
    if (candidate.providerId === 'openrouter') {
      headers['X-Title'] = 'ZEVA AI Agent';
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

    const bodyPayload: Record<string, unknown> = {
      model: model || candidate.defaultModel,
      messages: [
        { role: 'system', content: req.systemInstruction },
        { role: 'user', content: userContent },
      ],
      max_tokens: route.maxTokens || 1024,
      temperature: typeof route.temperature === 'number' ? route.temperature : 0.5,
    };
    if (req.jsonMode && candidate.providerId !== 'openrouter') {
      bodyPayload.response_format = { type: 'json_object' };
    }

    const res = await fetch(`${baseCheck.url}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers,
      body: JSON.stringify(bodyPayload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      choices?: Array<{ message?: { content?: string } }>;
      error?: { message?: string };
    };
    if (!res.ok) {
      return {
        ok: false,
        text: '',
        httpStatus: res.status,
        retryAfterSec: parseRetryAfterSeconds(res),
        error: data.error?.message || `Provider HTTP ${res.status}`,
      };
    }
    const text = String(data.choices?.[0]?.message?.content || '').trim();
    return text ? { ok: true, text, httpStatus: res.status } : { ok: false, text: '', error: 'Empty provider response.' };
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

  // Ordered provider plan: Primary -> Backup -> Built-in Gemini safety fallback
  const plan: Array<{ providerId: ProviderId; model: string; isFallback: boolean }> = [];
  if (route.enabled) {
    plan.push({ providerId: route.primaryProvider, model: route.primaryModel, isFallback: false });
  }
  if (route.backupProvider !== 'none') {
    plan.push({ providerId: route.backupProvider, model: route.backupModel, isFallback: true });
  }
  if (!plan.some((p) => p.providerId === 'gemini')) {
    plan.push({
      providerId: 'gemini',
      model: req.task === 'general_chat' ? 'gemini-3.5-flash-lite' : 'gemini-helium',
      isFallback: true,
    });
  }

  let totalAttempts = 0;
  let lastError = 'No configured AI provider supports this task.';
  let lastProvider: ProviderId = plan[0]?.providerId || 'gemini';
  let lastModel = plan[0]?.model || 'gemini-helium';

  for (const leg of plan) {
    const entry = getProviderEntry(leg.providerId);
    if (!entry) continue;

    const chosenModel = leg.model || entry.defaultModels[0] || '';
    const inferredCaps = inferCapabilitiesForModel(leg.providerId, chosenModel);
    const capCheck = supportsRequiredCapabilities(inferredCaps, requiredCaps);
    if (!capCheck.ok) {
      lastError = `${entry.name} (${chosenModel}) skipped — missing required capability: ${capCheck.missing.join(', ')}.`;
      continue;
    }

    const candidates = getCandidateKeysForProvider(leg.providerId);
    if (candidates.length === 0) continue;

    const maxRetries = Math.max(0, Math.min(3, route.maxRetries ?? 1));
    for (const candidate of candidates) {
      for (let retry = 0; retry <= maxRetries; retry += 1) {
        totalAttempts += 1;
        lastProvider = leg.providerId;
        lastModel = chosenModel;
        const t0 = Date.now();
        const result = await callCandidate(candidate, chosenModel, req, route);
        const latencyMs = Date.now() - t0;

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
          };
        }

        lastError = result.error || `Failed on ${entry.name}`;
        // If rate limited or auth failed, rotate to next key immediately instead of retrying the same failing key
        if (result.httpStatus === 429 || result.httpStatus === 401 || result.httpStatus === 403) {
          break;
        }
        // Bounded exponential backoff for transient errors only
        if (retry < maxRetries) {
          const delayMs = Math.min(2000, 300 * Math.pow(2, retry));
          await new Promise((r) => setTimeout(r, delayMs));
        }
      }
    }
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
    error: lastError,
  };
}
