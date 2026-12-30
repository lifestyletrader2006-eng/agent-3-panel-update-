import crypto from 'node:crypto';
import {
  decryptSecret,
  encryptSecret,
  isEncryptionKeyConfigured,
  maskSecret,
  redactSecrets,
  validateExternalUrl,
} from './security';
import {
  appendAuditLog,
  getStore,
  persistStore,
  type ModelCapabilitySet,
  type ProviderId,
  type VaultApiKeyPublic,
  type VaultApiKeyRecord,
} from './zeva-store';
import { GoogleGenAI } from '@google/genai';

/**
 * Multi-Provider AI Catalog & Encrypted API Key Vault.
 *
 * Security rules:
 * - Raw API keys are encrypted immediately with AES-256-GCM before persisting.
 * - API keys are NEVER returned to React components or logged.
 * - Only masked previews (e.g. sk-a••••1234) leave the server.
 */

export interface ProviderCatalogEntry {
  id: ProviderId;
  name: string;
  envVarName: string;
  defaultBaseUrl: string;
  requiresBaseUrl?: boolean;
  requiresAccountId?: boolean;
  supportsModelDiscovery: boolean;
  defaultModels: string[];
  defaultCapabilities: ModelCapabilitySet;
  keyPrefixHints: string[];
  localOffline: boolean;
  note: string;
}

export const PROVIDER_CATALOG: ProviderCatalogEntry[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    envVarName: 'GEMINI_API_KEY',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com',
    supportsModelDiscovery: true,
    defaultModels: [
      'gemini-3.5-flash-lite',
      'gemini-helium',
      'gemini-4-live',
      'gemini-3.8-flash-lite-tts',
    ],
    defaultCapabilities: {
      text: true,
      reasoning: true,
      vision: true,
      toolCalling: true,
      streaming: true,
      coding: true,
      audioInput: true,
      tts: true,
      realtimeVoice: true,
    },
    keyPrefixHints: ['AIza'],
    localOffline: false,
    note: 'Default built-in brain for chat, reasoning, vision, search grounding, Live Voice, and Hindi/Gujarati TTS.',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    envVarName: 'OPENAI_API_KEY',
    defaultBaseUrl: 'https://api.openai.com/v1',
    supportsModelDiscovery: true,
    defaultModels: ['gpt-4.1-mini', 'gpt-4.1', 'o4-mini'],
    defaultCapabilities: {
      text: true,
      reasoning: true,
      vision: true,
      toolCalling: true,
      streaming: true,
      coding: true,
      audioInput: false,
      tts: true,
      realtimeVoice: false,
    },
    keyPrefixHints: ['sk-proj-', 'sk-'],
    localOffline: false,
    note: 'OpenAI API with automatic /v1/models discovery and multimodal support.',
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    envVarName: 'ANTHROPIC_API_KEY',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    supportsModelDiscovery: true,
    defaultModels: ['claude-sonnet-4-20250514', 'claude-3-5-haiku-20241022'],
    defaultCapabilities: {
      text: true,
      reasoning: true,
      vision: true,
      toolCalling: true,
      streaming: true,
      coding: true,
      audioInput: false,
      tts: false,
      realtimeVoice: false,
    },
    keyPrefixHints: ['sk-ant-'],
    localOffline: false,
    note: 'Claude models for coding, complex reasoning, and tool calling.',
  },
  {
    id: 'groq',
    name: 'Groq',
    envVarName: 'GROQ_API_KEY',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    supportsModelDiscovery: true,
    defaultModels: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
    defaultCapabilities: {
      text: true,
      reasoning: true,
      vision: false,
      toolCalling: true,
      streaming: true,
      coding: true,
      audioInput: false,
      tts: false,
      realtimeVoice: false,
    },
    keyPrefixHints: ['gsk_'],
    localOffline: false,
    note: 'Ultra-fast OpenAI-compatible inference engine for quick chat and fallbacks.',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    envVarName: 'OPENROUTER_API_KEY',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    supportsModelDiscovery: true,
    defaultModels: [
      'meta-llama/llama-3.3-70b-instruct:free',
      'google/gemini-2.5-flash',
      'openai/gpt-4.1-mini',
      'anthropic/claude-sonnet-4',
    ],
    defaultCapabilities: {
      text: true,
      reasoning: true,
      vision: true,
      toolCalling: true,
      streaming: true,
      coding: true,
      audioInput: false,
      tts: false,
      realtimeVoice: false,
    },
    keyPrefixHints: ['sk-or-'],
    localOffline: false,
    note: 'Multi-model gateway. Free-tier models are optional starting options with variable rate limits and availability.',
  },
  {
    id: 'together',
    name: 'Together AI',
    envVarName: 'TOGETHER_API_KEY',
    defaultBaseUrl: 'https://api.together.xyz/v1',
    supportsModelDiscovery: true,
    defaultModels: ['meta-llama/Llama-3.3-70B-Instruct-Turbo', 'Qwen/Qwen2.5-Coder-32B-Instruct'],
    defaultCapabilities: {
      text: true,
      reasoning: true,
      vision: false,
      toolCalling: true,
      streaming: true,
      coding: true,
      audioInput: false,
      tts: false,
      realtimeVoice: false,
    },
    keyPrefixHints: ['tgp_'],
    localOffline: false,
    note: 'OpenAI-compatible open-weights inference API.',
  },
  {
    id: 'fireworks',
    name: 'Fireworks AI',
    envVarName: 'FIREWORKS_API_KEY',
    defaultBaseUrl: 'https://api.fireworks.ai/inference/v1',
    supportsModelDiscovery: true,
    defaultModels: [
      'accounts/fireworks/models/llama-v3p3-70b-instruct',
      'accounts/fireworks/models/qwen2p5-coder-32b-instruct',
    ],
    defaultCapabilities: {
      text: true,
      reasoning: true,
      vision: false,
      toolCalling: true,
      streaming: true,
      coding: true,
      audioInput: false,
      tts: false,
      realtimeVoice: false,
    },
    keyPrefixHints: ['fw_'],
    localOffline: false,
    note: 'Fast serverless inference for open-source reasoning and coding models.',
  },
  {
    id: 'cloudflare',
    name: 'Cloudflare Workers AI',
    envVarName: 'CLOUDFLARE_API_TOKEN',
    defaultBaseUrl: 'https://api.cloudflare.com/client/v4',
    requiresAccountId: true,
    supportsModelDiscovery: true,
    defaultModels: ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/qwen/qwen2.5-coder-32b-instruct'],
    defaultCapabilities: {
      text: true,
      reasoning: true,
      vision: false,
      toolCalling: false,
      streaming: true,
      coding: true,
      audioInput: false,
      tts: false,
      realtimeVoice: false,
    },
    keyPrefixHints: [],
    localOffline: false,
    note: 'Requires Cloudflare Account ID alongside the API token.',
  },
  {
    id: 'ollama',
    name: 'Ollama (Local / Offline)',
    envVarName: 'OLLAMA_BASE_URL',
    defaultBaseUrl: 'http://127.0.0.1:11434',
    requiresBaseUrl: true,
    supportsModelDiscovery: true,
    defaultModels: ['llama3.2', 'qwen2.5-coder', 'llava'],
    defaultCapabilities: {
      text: true,
      reasoning: true,
      vision: false,
      toolCalling: false,
      streaming: true,
      coding: true,
      audioInput: false,
      tts: false,
      realtimeVoice: false,
    },
    keyPrefixHints: [],
    localOffline: true,
    note: 'Optional local offline mode on your Windows PC. Cloud hosts cannot reach localhost Ollama directly.',
  },
  {
    id: 'custom_openai',
    name: 'Custom OpenAI-Compatible API',
    envVarName: 'CUSTOM_AI_BASE_URL',
    defaultBaseUrl: 'https://your-endpoint.example.com/v1',
    requiresBaseUrl: true,
    supportsModelDiscovery: true,
    defaultModels: ['default-model'],
    defaultCapabilities: {
      text: true,
      reasoning: true,
      vision: false,
      toolCalling: true,
      streaming: true,
      coding: true,
      audioInput: false,
      tts: false,
      realtimeVoice: false,
    },
    keyPrefixHints: [],
    localOffline: false,
    note: 'Any HTTPS OpenAI-compatible /v1 endpoint with manual model ID entry and optional custom headers.',
  },
];

export function getProviderEntry(providerId: ProviderId): ProviderCatalogEntry | undefined {
  return PROVIDER_CATALOG.find((p) => p.id === providerId);
}

/**
 * Returns a safe, verified default model ID for a given provider (and optional capability).
 * For OpenRouter, defaults strictly to a `:free` model to prevent unexpected paid usage.
 */
export function getDefaultModelForProvider(
  providerId: ProviderId,
  opts?: { preferVision?: boolean; preferReasoning?: boolean; preferTts?: boolean; preferLive?: boolean }
): string {
  if (providerId === 'gemini') {
    if (opts?.preferLive) return 'gemini-4-live';
    if (opts?.preferTts) return 'gemini-3.8-flash-lite-tts';
    if (opts?.preferReasoning || opts?.preferVision) return 'gemini-helium';
    return 'gemini-3.5-flash-lite';
  }
  if (providerId === 'openai') {
    if (opts?.preferTts) return 'gpt-4o-mini-tts';
    if (opts?.preferReasoning) return 'o4-mini';
    return 'gpt-4.1-mini';
  }
  if (providerId === 'anthropic') {
    return 'claude-sonnet-4-20250514';
  }
  if (providerId === 'groq') {
    return 'llama-3.3-70b-versatile';
  }
  if (providerId === 'openrouter') {
    // Always default to verified free OpenRouter models — never auto-select a paid model
    if (opts?.preferVision) return 'meta-llama/llama-3.2-11b-vision-instruct:free';
    if (opts?.preferReasoning) return 'deepseek/deepseek-r1-0528:free';
    return 'meta-llama/llama-3.3-70b-instruct:free';
  }
  if (providerId === 'together') {
    return 'meta-llama/Llama-3.3-70B-Instruct-Turbo';
  }
  if (providerId === 'fireworks') {
    return 'accounts/fireworks/models/llama-v3p3-70b-instruct';
  }
  if (providerId === 'cloudflare') {
    return '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
  }
  if (providerId === 'ollama') {
    return opts?.preferVision ? 'llava' : 'llama3.2';
  }
  return getProviderEntry(providerId)?.defaultModels[0] || '';
}

export function isOpenRouterFreeModel(modelId: string): boolean {
  const m = modelId.trim().toLowerCase();
  return m === 'openrouter/free' || m.endsWith(':free');
}

export interface ProviderModelValidationResult {
  ok: boolean;
  providerId: ProviderId;
  model: string;
  warning?: string;
  error?: string;
}

/**
 * Validates that a model identifier is compatible with the selected provider.
 * Blocks cross-provider mismatches such as sending `gemini-helium` or
 * `gemini-3.5-flash-lite` to Groq, OpenRouter, OpenAI, or Anthropic.
 */
export function validateProviderModel(
  providerId: ProviderId,
  rawModel: string,
  opts?: { allowEmptyDefault?: boolean; discoveredModels?: string[] }
): ProviderModelValidationResult {
  const entry = getProviderEntry(providerId);
  if (!entry) {
    return { ok: false, providerId, model: '', error: `Unsupported provider "${providerId}".` };
  }

  const trimmed = (rawModel || '').trim();
  if (!trimmed) {
    if (opts?.allowEmptyDefault === false) {
      return {
        ok: false,
        providerId,
        model: '',
        error: `Model ID is required for ${entry.name}.`,
      };
    }
    return {
      ok: true,
      providerId,
      model: getDefaultModelForProvider(providerId),
      warning: `Empty model replaced with ${entry.name} default.`,
    };
  }

  const lower = trimmed.toLowerCase();
  const isBareGeminiAlias =
    lower.startsWith('gemini-') || lower.startsWith('models/gemini-') || lower === 'gemini-helium';
  const isAnthropicId = lower.startsWith('claude-');
  const isOpenAiId =
    lower.startsWith('gpt-') ||
    lower.startsWith('o1-') ||
    lower.startsWith('o3') ||
    lower.startsWith('o4');
  const isCloudflareId = lower.startsWith('@cf/');

  if (providerId === 'gemini') {
    if (trimmed.includes('/') && !lower.startsWith('models/')) {
      return {
        ok: false,
        providerId,
        model: trimmed,
        error: `Model "${trimmed}" looks like a third-party slug, not a Google Gemini model ID.`,
      };
    }
    if (isAnthropicId || isOpenAiId || isCloudflareId || lower.startsWith('llama-') || lower.startsWith('mixtral-') || lower.startsWith('qwen/')) {
      return {
        ok: false,
        providerId,
        model: trimmed,
        error: `Model "${trimmed}" is not compatible with Google Gemini.`,
      };
    }
    if (!lower.startsWith('gemini') && !lower.startsWith('models/gemini')) {
      return {
        ok: true,
        providerId,
        model: trimmed,
        warning: `Verify that "${trimmed}" is a valid Gemini API model ID.`,
      };
    }
    return { ok: true, providerId, model: trimmed };
  }

  if (providerId === 'openrouter') {
    // OpenRouter requires `vendor/model` slugs (except `openrouter/auto` / `openrouter/free`)
    if (!trimmed.includes('/')) {
      return {
        ok: false,
        providerId,
        model: trimmed,
        error: `OpenRouter requires a namespaced model ID like "meta-llama/llama-3.3-70b-instruct:free" (got "${trimmed}"). Do not pass bare Gemini/Groq model IDs to OpenRouter.`,
      };
    }
    if (lower.startsWith('google/gemini-helium') || lower.startsWith('google/gemini-3.5-flash-lite') || lower.startsWith('google/gemini-4-live')) {
      return {
        ok: false,
        providerId,
        model: trimmed,
        error: `Model "${trimmed}" is an AI Studio Gemini alias and is not valid on OpenRouter.`,
      };
    }
    if (
      Array.isArray(opts?.discoveredModels) &&
      opts.discoveredModels.length > 0 &&
      !opts.discoveredModels.includes(trimmed)
    ) {
      return {
        ok: true,
        providerId,
        model: trimmed,
        warning: `"${trimmed}" was not in the latest discovered OpenRouter model list. Double-check spelling and free/paid tier.`,
      };
    }
    return {
      ok: true,
      providerId,
      model: trimmed,
      warning: isOpenRouterFreeModel(trimmed)
        ? undefined
        : `"${trimmed}" does not end with ":free" and may incur OpenRouter charges.`,
    };
  }

  // Non-Gemini, non-OpenRouter providers must NEVER receive bare Gemini IDs
  if (isBareGeminiAlias) {
    return {
      ok: false,
      providerId,
      model: trimmed,
      error: `Cannot send Gemini model "${trimmed}" to ${entry.name}. Select a valid ${entry.name} model (e.g. "${getDefaultModelForProvider(providerId)}").`,
    };
  }

  if (providerId === 'groq') {
    if (isAnthropicId || isOpenAiId || isCloudflareId) {
      return {
        ok: false,
        providerId,
        model: trimmed,
        error: `Model "${trimmed}" is not supported by Groq. Use a Groq model such as "llama-3.3-70b-versatile" or "llama-3.1-8b-instant".`,
      };
    }
    if (lower.includes(':free')) {
      return {
        ok: false,
        providerId,
        model: trimmed,
        error: `Model "${trimmed}" looks like an OpenRouter ":free" slug and is not valid on Groq.`,
      };
    }
    return { ok: true, providerId, model: trimmed };
  }

  if (providerId === 'openai') {
    if (isAnthropicId || isCloudflareId || lower.includes(':free') || lower.startsWith('llama-')) {
      return {
        ok: false,
        providerId,
        model: trimmed,
        error: `Model "${trimmed}" is not valid on OpenAI. Use a model like "gpt-4.1-mini", "gpt-4.1", or "o4-mini".`,
      };
    }
    return { ok: true, providerId, model: trimmed };
  }

  if (providerId === 'anthropic') {
    if (isOpenAiId || isCloudflareId || lower.includes(':free') || lower.startsWith('llama-')) {
      return {
        ok: false,
        providerId,
        model: trimmed,
        error: `Model "${trimmed}" is not valid on Anthropic. Use a Claude model like "claude-sonnet-4-20250514".`,
      };
    }
    if (!isAnthropicId) {
      return {
        ok: false,
        providerId,
        model: trimmed,
        error: `Anthropic expects a "claude-*" model ID (got "${trimmed}").`,
      };
    }
    return { ok: true, providerId, model: trimmed };
  }

  if (providerId === 'cloudflare') {
    if (!isCloudflareId) {
      return {
        ok: false,
        providerId,
        model: trimmed,
        error: `Cloudflare Workers AI expects a "@cf/..." model ID (got "${trimmed}").`,
      };
    }
    return { ok: true, providerId, model: trimmed };
  }

  if (providerId === 'together' || providerId === 'fireworks') {
    if (isAnthropicId || isOpenAiId || isCloudflareId || lower.includes(':free')) {
      return {
        ok: false,
        providerId,
        model: trimmed,
        error: `Model "${trimmed}" is not compatible with ${entry.name}.`,
      };
    }
    return { ok: true, providerId, model: trimmed };
  }

  return { ok: true, providerId, model: trimmed };
}

/**
 * Best-effort provider hint from key prefix or base URL.
 * Honestly flags low confidence because an API key alone cannot always identify its provider.
 */
export function detectProviderHint(rawKey: string, baseUrl?: string): {
  suggestedProvider: ProviderId | null;
  confidence: 'high' | 'medium' | 'low';
  note: string;
} {
  const key = rawKey.trim();
  const url = (baseUrl || '').trim().toLowerCase();

  if (url.includes('openrouter.ai')) return { suggestedProvider: 'openrouter', confidence: 'high', note: 'Matched OpenRouter base URL.' };
  if (url.includes('api.groq.com')) return { suggestedProvider: 'groq', confidence: 'high', note: 'Matched Groq base URL.' };
  if (url.includes('api.together.xyz')) return { suggestedProvider: 'together', confidence: 'high', note: 'Matched Together AI base URL.' };
  if (url.includes('api.fireworks.ai')) return { suggestedProvider: 'fireworks', confidence: 'high', note: 'Matched Fireworks AI base URL.' };
  if (url.includes('api.cloudflare.com')) return { suggestedProvider: 'cloudflare', confidence: 'high', note: 'Matched Cloudflare API base URL.' };
  if (url.includes('api.anthropic.com')) return { suggestedProvider: 'anthropic', confidence: 'high', note: 'Matched Anthropic base URL.' };
  if (url.includes('api.openai.com')) return { suggestedProvider: 'openai', confidence: 'high', note: 'Matched OpenAI base URL.' };
  if (url.includes('generativelanguage.googleapis.com')) return { suggestedProvider: 'gemini', confidence: 'high', note: 'Matched Gemini base URL.' };
  if (url.includes('11434')) return { suggestedProvider: 'ollama', confidence: 'medium', note: 'Port 11434 commonly indicates local Ollama.' };

  if (key.startsWith('AIza')) return { suggestedProvider: 'gemini', confidence: 'medium', note: 'Prefix AIza matches Google API keys (confirm provider manually).' };
  if (key.startsWith('sk-or-')) return { suggestedProvider: 'openrouter', confidence: 'high', note: 'Prefix sk-or- matches OpenRouter keys.' };
  if (key.startsWith('sk-ant-')) return { suggestedProvider: 'anthropic', confidence: 'high', note: 'Prefix sk-ant- matches Anthropic keys.' };
  if (key.startsWith('gsk_')) return { suggestedProvider: 'groq', confidence: 'high', note: 'Prefix gsk_ matches Groq keys.' };
  if (key.startsWith('fw_')) return { suggestedProvider: 'fireworks', confidence: 'high', note: 'Prefix fw_ matches Fireworks AI keys.' };
  if (key.startsWith('tgp_')) return { suggestedProvider: 'together', confidence: 'high', note: 'Prefix tgp_ matches Together AI keys.' };
  if (key.startsWith('sk-proj-') || key.startsWith('sk-')) {
    return {
      suggestedProvider: 'openai',
      confidence: 'low',
      note: 'Prefix sk- is shared by OpenAI and some compatible providers. Confirm provider manually.',
    };
  }
  return {
    suggestedProvider: null,
    confidence: 'low',
    note: 'Provider cannot be reliably detected from this key alone. Please choose the provider manually.',
  };
}

export function inferCapabilitiesForModel(providerId: ProviderId, modelId: string): ModelCapabilitySet {
  const base = getProviderEntry(providerId)?.defaultCapabilities || {
    text: true,
    reasoning: false,
    vision: false,
    toolCalling: false,
    streaming: true,
    coding: false,
    audioInput: false,
    tts: false,
    realtimeVoice: false,
  };
  const m = modelId.toLowerCase();
  const isTts = m.includes('tts');
  const isRealtime = m.includes('live');
  const isOpenRouterKnownTextOnly =
    providerId === 'openrouter' &&
    (m.includes('llama-3.3') ||
      m.includes('llama-3.1') ||
      m.includes('deepseek-r1') ||
      m.includes('deepseek-chat') ||
      m.includes('qwen3-32b') ||
      m.includes('qwen-2.5-coder'));
  const isVision =
    !isTts &&
    !isOpenRouterKnownTextOnly &&
    (m.includes('vision') ||
      m.includes('llava') ||
      m.includes('gpt-4o') ||
      m.includes('gpt-4.1') ||
      m.includes('gemini') ||
      m.includes('claude-3') ||
      m.includes('claude-sonnet-4') ||
      m.includes('vl') ||
      (base.vision && providerId !== 'openrouter'));
  const isCoding =
    !isTts &&
    (base.coding ||
      m.includes('coder') ||
      m.includes('codestral') ||
      m.includes('claude') ||
      m.includes('gpt-4') ||
      m.includes('gemini'));
  const isReasoning =
    base.reasoning ||
    m.includes('r1') ||
    m.includes('o3') ||
    m.includes('o4') ||
    m.includes('thinking') ||
    m.includes('helium') ||
    m.includes('neon');
  return {
    text: !isTts && !isRealtime ? true : base.text,
    reasoning: isReasoning,
    vision: isVision,
    toolCalling: base.toolCalling && !isTts,
    streaming: base.streaming,
    coding: isCoding,
    audioInput: providerId === 'gemini' || m.includes('audio') || isRealtime,
    tts: isTts || (providerId === 'openai' && m.includes('tts')),
    realtimeVoice: providerId === 'gemini' && isRealtime,
  };
}

function toPublic(rec: VaultApiKeyRecord): VaultApiKeyPublic {
  const { encryptedApiKey, ...rest } = rec;
  return {
    ...rest,
    hasKey: Boolean(encryptedApiKey),
  };
}

export function listVaultKeysPublic(): VaultApiKeyPublic[] {
  const store = getStore();
  return [...store.vaultKeys]
    .sort((a, b) => a.providerId.localeCompare(b.providerId) || a.priority - b.priority)
    .map(toPublic);
}

export function getEnvConfiguredProviderIds(): Set<ProviderId> {
  const set = new Set<ProviderId>();
  if (process.env.GEMINI_API_KEY?.trim()) set.add('gemini');
  if (process.env.OPENAI_API_KEY?.trim()) set.add('openai');
  if (process.env.ANTHROPIC_API_KEY?.trim()) set.add('anthropic');
  if (process.env.GROQ_API_KEY?.trim()) set.add('groq');
  if (process.env.OPENROUTER_API_KEY?.trim()) set.add('openrouter');
  if (process.env.TOGETHER_API_KEY?.trim()) set.add('together');
  if (process.env.FIREWORKS_API_KEY?.trim()) set.add('fireworks');
  if (process.env.CLOUDFLARE_API_TOKEN?.trim() && process.env.CLOUDFLARE_ACCOUNT_ID?.trim()) {
    set.add('cloudflare');
  }
  if (process.env.OLLAMA_BASE_URL?.trim()) set.add('ollama');
  if (process.env.CUSTOM_AI_BASE_URL?.trim()) set.add('custom_openai');
  return set;
}

export function getProviderStatusesSummary() {
  const envSet = getEnvConfiguredProviderIds();
  const keys = listVaultKeysPublic();
  return PROVIDER_CATALOG.map((p) => {
    const providerKeys = keys.filter((k) => k.providerId === p.id && k.status !== 'revoked');
    const enabledKeys = providerKeys.filter((k) => k.enabled);
    return {
      ...p,
      envConfigured: envSet.has(p.id),
      vaultKeyCount: providerKeys.length,
      enabledKeyCount: enabledKeys.length,
      configured: envSet.has(p.id) || enabledKeys.length > 0,
      healthyKeyCount: enabledKeys.filter((k) => k.status === 'healthy').length,
      encryptionKeyConfigured: isEncryptionKeyConfigured(),
    };
  });
}

function sanitizeCustomHeadersJson(raw: unknown): string {
  if (!raw || typeof raw !== 'string') return '{}';
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return '{}';
    const clean: Record<string, string> = {};
    const blocked = new Set(['host', 'content-length', 'transfer-encoding', 'connection']);
    for (const [k, v] of Object.entries(parsed).slice(0, 10)) {
      const key = k.trim().replace(/[^A-Za-z0-9\-_]/g, '').slice(0, 50);
      if (!key || blocked.has(key.toLowerCase())) continue;
      clean[key] = String(v ?? '').trim().slice(0, 200);
    }
    return JSON.stringify(clean);
  } catch {
    return '{}';
  }
}

export function addVaultKey(
  input: {
    providerId: ProviderId;
    label: string;
    apiKey: string;
    baseUrl?: string;
    accountId?: string;
    customHeadersJson?: string;
    defaultModel?: string;
    priority?: number;
    isPrimary?: boolean;
    enabled?: boolean;
  },
  actor: string
): { ok: true; key: VaultApiKeyPublic } | { ok: false; error: string } {
  const entry = getProviderEntry(input.providerId);
  if (!entry) return { ok: false, error: 'Unsupported provider ID.' };

  const cleanKey = (input.apiKey || '').trim();
  if (input.providerId !== 'ollama' && input.providerId !== 'custom_openai' && !cleanKey) {
    return { ok: false, error: 'API key is required for this provider.' };
  }

  let cleanBaseUrl = (input.baseUrl || entry.defaultBaseUrl).trim().replace(/\/+$/, '');
  if (cleanBaseUrl) {
    const check = validateExternalUrl(cleanBaseUrl, {
      allowLoopbackHttp: input.providerId === 'ollama' || input.providerId === 'custom_openai',
    });
    if (!check.ok || !check.url) {
      return { ok: false, error: check.error || 'Invalid base URL.' };
    }
    cleanBaseUrl = check.url;
  }

  if (input.providerId === 'cloudflare' && !input.accountId?.trim()) {
    return { ok: false, error: 'Cloudflare Account ID is required for Cloudflare Workers AI.' };
  }

  const now = new Date().toISOString();
  const model = (input.defaultModel || entry.defaultModels[0] || '').trim().slice(0, 120);
  const store = getStore();

  if (input.isPrimary) {
    for (const k of store.vaultKeys) {
      if (k.providerId === input.providerId) k.isPrimary = false;
    }
  }

  const record: VaultApiKeyRecord = {
    id: `key_${crypto.randomBytes(6).toString('hex')}`,
    providerId: input.providerId,
    label: (input.label || `${entry.name} Key`).trim().slice(0, 60),
    encryptedApiKey: cleanKey ? encryptSecret(cleanKey) : '',
    maskedKey: cleanKey ? maskSecret(cleanKey) : '(no key)',
    baseUrl: cleanBaseUrl,
    accountId: input.accountId?.trim().slice(0, 80) || '',
    customHeadersJson: sanitizeCustomHeadersJson(input.customHeadersJson),
    defaultModel: model,
    priority: Math.max(1, Math.min(100, Number(input.priority) || 10)),
    isPrimary: Boolean(input.isPrimary),
    enabled: input.enabled !== false,
    status: 'untested',
    lastError: '',
    lastTestedAt: '',
    lastLatencyMs: null,
    discoveredModels: [...entry.defaultModels],
    capabilities: inferCapabilitiesForModel(input.providerId, model),
    usageCount: 0,
    errorCount: 0,
    cooldownUntil: null,
    createdAt: now,
    updatedAt: now,
  };

  store.vaultKeys.push(record);
  persistStore();
  appendAuditLog({
    actor,
    category: 'vault',
    action: 'api_key_added',
    detail: `Added encrypted ${entry.name} key "${record.label}" (${record.maskedKey}).`,
  });

  return { ok: true, key: toPublic(record) };
}

export function updateVaultKey(
  id: string,
  patch: Partial<{
    label: string;
    apiKey: string;
    baseUrl: string;
    accountId: string;
    customHeadersJson: string;
    defaultModel: string;
    priority: number;
    isPrimary: boolean;
    enabled: boolean;
  }>,
  actor: string
): { ok: true; key: VaultApiKeyPublic } | { ok: false; error: string } {
  const store = getStore();
  const rec = store.vaultKeys.find((k) => k.id === id);
  if (!rec) return { ok: false, error: 'Key not found.' };

  if (typeof patch.label === 'string' && patch.label.trim()) {
    rec.label = patch.label.trim().slice(0, 60);
  }
  if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) {
    rec.encryptedApiKey = encryptSecret(patch.apiKey.trim());
    rec.maskedKey = maskSecret(patch.apiKey.trim());
    rec.status = 'untested';
    rec.lastError = '';
  }
  if (typeof patch.baseUrl === 'string' && patch.baseUrl.trim()) {
    const check = validateExternalUrl(patch.baseUrl, {
      allowLoopbackHttp: rec.providerId === 'ollama' || rec.providerId === 'custom_openai',
    });
    if (!check.ok || !check.url) return { ok: false, error: check.error || 'Invalid base URL.' };
    rec.baseUrl = check.url;
  }
  if (typeof patch.accountId === 'string') {
    rec.accountId = patch.accountId.trim().slice(0, 80);
  }
  if (typeof patch.customHeadersJson === 'string') {
    rec.customHeadersJson = sanitizeCustomHeadersJson(patch.customHeadersJson);
  }
  if (typeof patch.defaultModel === 'string' && patch.defaultModel.trim()) {
    rec.defaultModel = patch.defaultModel.trim().slice(0, 120);
    rec.capabilities = inferCapabilitiesForModel(rec.providerId, rec.defaultModel);
  }
  if (typeof patch.priority === 'number') {
    rec.priority = Math.max(1, Math.min(100, Math.round(patch.priority)));
  }
  if (typeof patch.isPrimary === 'boolean') {
    if (patch.isPrimary) {
      for (const k of store.vaultKeys) {
        if (k.providerId === rec.providerId) k.isPrimary = false;
      }
    }
    rec.isPrimary = patch.isPrimary;
  }
  if (typeof patch.enabled === 'boolean') {
    rec.enabled = patch.enabled;
  }
  rec.updatedAt = new Date().toISOString();
  persistStore();
  appendAuditLog({
    actor,
    category: 'vault',
    action: 'api_key_updated',
    detail: `Updated ${rec.providerId} key "${rec.label}".`,
  });
  return { ok: true, key: toPublic(rec) };
}

export function revokeVaultKey(id: string, actor: string): boolean {
  const store = getStore();
  const rec = store.vaultKeys.find((k) => k.id === id);
  if (!rec) return false;
  rec.enabled = false;
  rec.status = 'revoked';
  rec.encryptedApiKey = '';
  rec.maskedKey = '(revoked)';
  rec.updatedAt = new Date().toISOString();
  persistStore();
  appendAuditLog({
    actor,
    category: 'vault',
    action: 'api_key_revoked',
    detail: `Revoked ${rec.providerId} key "${rec.label}".`,
    severity: 'warning',
  });
  return true;
}

export function deleteVaultKey(id: string, actor: string): boolean {
  const store = getStore();
  const idx = store.vaultKeys.findIndex((k) => k.id === id);
  if (idx === -1) return false;
  const [removed] = store.vaultKeys.splice(idx, 1);
  persistStore();
  appendAuditLog({
    actor,
    category: 'vault',
    action: 'api_key_deleted',
    detail: `Deleted ${removed.providerId} key "${removed.label}".`,
    severity: 'warning',
  });
  return true;
}

export interface ProviderConnectionTestOutcome {
  ok: boolean;
  providerId: ProviderId;
  keyId?: string;
  httpStatus?: number;
  latencyMs: number;
  discoveredModels: string[];
  capabilities: ModelCapabilitySet;
  error?: string;
}

export async function testProviderCredential(opts: {
  providerId: ProviderId;
  apiKey: string;
  baseUrl?: string;
  accountId?: string;
  customHeadersJson?: string;
  defaultModel?: string;
  keyId?: string;
}): Promise<ProviderConnectionTestOutcome> {
  const entry = getProviderEntry(opts.providerId);
  const start = Date.now();
  const model = (opts.defaultModel || entry?.defaultModels[0] || '').trim();
  const baseCapabilities = inferCapabilitiesForModel(opts.providerId, model);

  if (!entry) {
    return {
      ok: false,
      providerId: opts.providerId,
      latencyMs: 0,
      discoveredModels: [],
      capabilities: baseCapabilities,
      error: 'Unknown provider.',
    };
  }

  // Gemini uses @google/genai SDK directly
  if (opts.providerId === 'gemini') {
    const key = opts.apiKey.trim();
    if (!key) {
      return {
        ok: false,
        providerId: 'gemini',
        latencyMs: 0,
        discoveredModels: entry.defaultModels,
        capabilities: baseCapabilities,
        error: 'Gemini API key is missing.',
      };
    }
    try {
      const testAi = new GoogleGenAI({
        apiKey: key,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
      await testAi.interactions.create({
        model: 'gemini-3.5-flash-lite',
        input: 'Reply with OK',
        generation_config: { thinking_level: 'minimal' },
        store: false,
      });
      return {
        ok: true,
        providerId: 'gemini',
        keyId: opts.keyId,
        httpStatus: 200,
        latencyMs: Date.now() - start,
        discoveredModels: entry.defaultModels,
        capabilities: baseCapabilities,
      };
    } catch (err) {
      const msg = redactSecrets(err instanceof Error ? err.message : String(err)).slice(0, 200);
      return {
        ok: false,
        providerId: 'gemini',
        keyId: opts.keyId,
        latencyMs: Date.now() - start,
        discoveredModels: entry.defaultModels,
        capabilities: baseCapabilities,
        error: msg,
      };
    }
  }

  const rawBase = (opts.baseUrl || entry.defaultBaseUrl).trim();
  const urlCheck = validateExternalUrl(rawBase, {
    allowLoopbackHttp: opts.providerId === 'ollama' || opts.providerId === 'custom_openai',
  });
  if (!urlCheck.ok || !urlCheck.url) {
    return {
      ok: false,
      providerId: opts.providerId,
      latencyMs: 0,
      discoveredModels: [],
      capabilities: baseCapabilities,
      error: urlCheck.error || 'Invalid base URL.',
    };
  }

  let customHeaders: Record<string, string> = {};
  if (opts.customHeadersJson) {
    try {
      customHeaders = JSON.parse(sanitizeCustomHeadersJson(opts.customHeadersJson)) as Record<string, string>;
    } catch {
      customHeaders = {};
    }
  }

  const headers: Record<string, string> = { ...customHeaders };
  let url = '';

  if (opts.providerId === 'anthropic') {
    if (!opts.apiKey.trim()) {
      return { ok: false, providerId: 'anthropic', latencyMs: 0, discoveredModels: [], capabilities: baseCapabilities, error: 'Anthropic API key is required.' };
    }
    url = `${urlCheck.url}/models`;
    headers['x-api-key'] = opts.apiKey.trim();
    headers['anthropic-version'] = '2023-06-01';
  } else if (opts.providerId === 'cloudflare') {
    const accountId = (opts.accountId || '').trim();
    if (!accountId || !opts.apiKey.trim()) {
      return {
        ok: false,
        providerId: 'cloudflare',
        latencyMs: 0,
        discoveredModels: [],
        capabilities: baseCapabilities,
        error: 'Cloudflare Account ID and API Token are both required.',
      };
    }
    url = `${urlCheck.url}/accounts/${encodeURIComponent(accountId)}/ai/models/search?per_page=25`;
    headers.Authorization = `Bearer ${opts.apiKey.trim()}`;
  } else if (opts.providerId === 'ollama') {
    url = `${urlCheck.url}/api/tags`;
  } else {
    url = `${urlCheck.url}/models`;
    if (opts.apiKey.trim()) {
      headers.Authorization = `Bearer ${opts.apiKey.trim()}`;
    } else if (opts.providerId !== 'custom_openai') {
      return {
        ok: false,
        providerId: opts.providerId,
        latencyMs: 0,
        discoveredModels: [],
        capabilities: baseCapabilities,
        error: `${entry.name} API key is required.`,
      };
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, { method: 'GET', headers, signal: controller.signal });
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      return {
        ok: false,
        providerId: opts.providerId,
        keyId: opts.keyId,
        httpStatus: res.status,
        latencyMs,
        discoveredModels: [],
        capabilities: baseCapabilities,
        error: `Provider returned HTTP ${res.status}. Verify API key, base URL, and account permissions.`,
      };
    }
    const data = (await res.json().catch(() => ({}))) as {
      data?: Array<{ id?: string }>;
      models?: Array<{ name?: string; id?: string }>;
      result?: Array<{ name?: string; id?: string }>;
    };
    const discovered = Array.isArray(data.data)
      ? data.data.map((m) => String(m.id || '')).filter(Boolean).slice(0, 40)
      : Array.isArray(data.models)
      ? data.models.map((m) => String(m.name || m.id || '')).filter(Boolean).slice(0, 40)
      : Array.isArray(data.result)
      ? data.result.map((m) => String(m.name || m.id || '')).filter(Boolean).slice(0, 40)
      : [];

    return {
      ok: true,
      providerId: opts.providerId,
      keyId: opts.keyId,
      httpStatus: res.status,
      latencyMs,
      discoveredModels: discovered.length > 0 ? discovered : entry.defaultModels,
      capabilities: inferCapabilitiesForModel(opts.providerId, discovered[0] || model),
    };
  } catch (err) {
    return {
      ok: false,
      providerId: opts.providerId,
      keyId: opts.keyId,
      latencyMs: Date.now() - start,
      discoveredModels: [],
      capabilities: baseCapabilities,
      error:
        err instanceof Error && err.name === 'AbortError'
          ? 'Connection test timed out after 8 seconds.'
          : redactSecrets(err instanceof Error ? err.message : 'Connection failed.').slice(0, 200),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function testSavedVaultKey(id: string, actor: string): Promise<ProviderConnectionTestOutcome | null> {
  const store = getStore();
  const rec = store.vaultKeys.find((k) => k.id === id);
  if (!rec) return null;

  const rawKey = rec.encryptedApiKey ? decryptSecret(rec.encryptedApiKey) : '';
  if (rec.encryptedApiKey && rawKey === null) {
    rec.status = 'error';
    rec.lastError = 'Stored key cannot be decrypted (check ZEVA_ENCRYPTION_KEY).';
    rec.lastTestedAt = new Date().toISOString();
    persistStore();
    return {
      ok: false,
      providerId: rec.providerId,
      keyId: rec.id,
      latencyMs: 0,
      discoveredModels: [],
      capabilities: rec.capabilities,
      error: rec.lastError,
    };
  }

  const outcome = await testProviderCredential({
    providerId: rec.providerId,
    apiKey: rawKey || '',
    baseUrl: rec.baseUrl,
    accountId: rec.accountId,
    customHeadersJson: rec.customHeadersJson,
    defaultModel: rec.defaultModel,
    keyId: rec.id,
  });

  rec.lastTestedAt = new Date().toISOString();
  rec.lastLatencyMs = outcome.latencyMs;
  if (outcome.ok) {
    rec.status = 'healthy';
    rec.lastError = '';
    rec.cooldownUntil = null;
    if (outcome.discoveredModels.length > 0) {
      rec.discoveredModels = outcome.discoveredModels;
    }
    rec.capabilities = inferCapabilitiesForModel(rec.providerId, rec.defaultModel || outcome.discoveredModels[0] || '');
  } else {
    rec.status = outcome.httpStatus === 429 ? 'rate_limited' : 'error';
    rec.lastError = outcome.error || 'Connection failed.';
    rec.errorCount += 1;
  }
  rec.updatedAt = new Date().toISOString();
  persistStore();

  appendAuditLog({
    actor,
    category: 'vault',
    action: outcome.ok ? 'api_key_test_ok' : 'api_key_test_failed',
    detail: `${rec.providerId} "${rec.label}": ${outcome.ok ? `${outcome.latencyMs}ms, ${outcome.discoveredModels.length} models` : outcome.error}`,
    severity: outcome.ok ? 'info' : 'warning',
  });

  return outcome;
}

export interface DecryptedCandidateKey {
  keyId: string;
  providerId: ProviderId;
  apiKey: string;
  baseUrl: string;
  accountId: string;
  customHeaders: Record<string, string>;
  defaultModel: string;
  source: 'vault' | 'env';
}

export function getCandidateKeysForProvider(providerId: ProviderId): DecryptedCandidateKey[] {
  const store = getStore();
  const entry = getProviderEntry(providerId);
  if (!entry) return [];

  const nowMs = Date.now();
  const vaultCandidates = store.vaultKeys
    .filter((k) => {
      if (k.providerId !== providerId || !k.enabled || k.status === 'revoked') return false;
      if (k.cooldownUntil && Date.parse(k.cooldownUntil) > nowMs) return false;
      return true;
    })
    .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.priority - b.priority);

  const out: DecryptedCandidateKey[] = [];
  for (const k of vaultCandidates) {
    const raw = k.encryptedApiKey ? decryptSecret(k.encryptedApiKey) : '';
    if (k.encryptedApiKey && raw === null) continue;
    let headers: Record<string, string> = {};
    try {
      headers = JSON.parse(k.customHeadersJson || '{}') as Record<string, string>;
    } catch {
      headers = {};
    }
    out.push({
      keyId: k.id,
      providerId,
      apiKey: raw || '',
      baseUrl: k.baseUrl || entry.defaultBaseUrl,
      accountId: k.accountId || '',
      customHeaders: headers,
      defaultModel: k.defaultModel || entry.defaultModels[0] || '',
      source: 'vault',
    });
  }

  // Fallback to server environment variable if configured
  const envKeyMap: Partial<Record<ProviderId, string | undefined>> = {
    gemini: process.env.GEMINI_API_KEY,
    openai: process.env.OPENAI_API_KEY,
    anthropic: process.env.ANTHROPIC_API_KEY,
    groq: process.env.GROQ_API_KEY,
    openrouter: process.env.OPENROUTER_API_KEY,
    together: process.env.TOGETHER_API_KEY,
    fireworks: process.env.FIREWORKS_API_KEY,
    cloudflare: process.env.CLOUDFLARE_API_TOKEN,
    custom_openai: process.env.CUSTOM_AI_API_KEY,
  };
  const envUrlMap: Partial<Record<ProviderId, string | undefined>> = {
    ollama: process.env.OLLAMA_BASE_URL,
    custom_openai: process.env.CUSTOM_AI_BASE_URL,
  };

  const envApiKey = envKeyMap[providerId]?.trim() || '';
  const envUrl = envUrlMap[providerId]?.trim() || '';
  if (
    (providerId === 'ollama' && envUrl) ||
    (providerId === 'custom_openai' && envUrl) ||
    (providerId === 'cloudflare' && envApiKey && process.env.CLOUDFLARE_ACCOUNT_ID?.trim()) ||
    (providerId !== 'ollama' && providerId !== 'custom_openai' && providerId !== 'cloudflare' && envApiKey)
  ) {
    out.push({
      keyId: `env:${providerId}`,
      providerId,
      apiKey: envApiKey,
      baseUrl: envUrl || entry.defaultBaseUrl,
      accountId: process.env.CLOUDFLARE_ACCOUNT_ID?.trim() || '',
      customHeaders: {},
      defaultModel: entry.defaultModels[0] || '',
      source: 'env',
    });
  }

  return out;
}

export function getPrimaryProviderKey(providerId: ProviderId): DecryptedCandidateKey | null {
  const candidates = getCandidateKeysForProvider(providerId);
  return candidates.length > 0 ? candidates[0] : null;
}

export function getDiscoveredModelsForProvider(providerId: ProviderId): string[] {
  const store = getStore();
  const seen = new Set<string>();
  const out: string[] = [];
  for (const k of store.vaultKeys) {
    if (k.providerId !== providerId || !k.enabled || k.status === 'revoked') continue;
    for (const m of k.discoveredModels || []) {
      if (m && !seen.has(m)) {
        seen.add(m);
        out.push(m);
      }
    }
  }
  return out;
}

export function markVaultKeyOutcome(
  keyId: string,
  outcome: { ok: boolean; status?: number; retryAfterSec?: number; latencyMs?: number; error?: string }
): void {
  if (keyId.startsWith('env:')) return;
  const store = getStore();
  const rec = store.vaultKeys.find((k) => k.id === keyId);
  if (!rec) return;
  if (outcome.ok) {
    rec.status = 'healthy';
    rec.usageCount += 1;
    rec.lastLatencyMs = outcome.latencyMs ?? rec.lastLatencyMs;
    rec.lastError = '';
    rec.cooldownUntil = null;
  } else {
    rec.errorCount += 1;
    rec.lastError = redactSecrets(outcome.error || 'Request failed').slice(0, 200);
    if (outcome.status === 429) {
      rec.status = 'rate_limited';
      const waitSec = Math.max(10, Math.min(300, outcome.retryAfterSec || 30));
      rec.cooldownUntil = new Date(Date.now() + waitSec * 1000).toISOString();
    } else if (outcome.status === 401 || outcome.status === 403) {
      rec.status = 'error';
    }
  }
  rec.updatedAt = new Date().toISOString();
  persistStore();
}
