import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { redactSecrets } from './security';

/**
 * Unified persistent server-side store for ZEVA AI.
 *
 * Persistence model:
 * - Writes atomically (tmp -> rename) with 0o600 permissions to ZEVA_DATA_DIR/store.json
 *   (defaults to .zeva-data/store.json). Survives restarts on Railway volumes & local hosts.
 * - Falls back gracefully to in-memory storage if the filesystem is read-only, reporting
 *   storageBackend honestly in diagnostics.
 * - A full PostgreSQL DDL schema is also provided in /db/schema.sql for Railway Postgres.
 * - NEVER stores plaintext API keys (only AES-256-GCM ciphertext), NEVER stores plaintext
 *   passwords (only scrypt hashes), and NEVER stores raw device/session tokens (only SHA-256 hashes).
 */

export type ProviderId =
  | 'gemini'
  | 'openai'
  | 'anthropic'
  | 'groq'
  | 'openrouter'
  | 'together'
  | 'fireworks'
  | 'cloudflare'
  | 'ollama'
  | 'custom_openai';

export type BrainTaskCategory =
  | 'general_chat'
  | 'complex_reasoning'
  | 'education'
  | 'mathematics'
  | 'english'
  | 'coding'
  | 'internet_research'
  | 'screen_understanding'
  | 'computer_use_planning'
  | 'document_creation'
  | 'voice_conversation'
  | 'speech_output'
  | 'error_analysis';

export interface ModelCapabilitySet {
  text: boolean;
  reasoning: boolean;
  vision: boolean;
  toolCalling: boolean;
  streaming: boolean;
  coding: boolean;
  audioInput: boolean;
  tts: boolean;
  realtimeVoice: boolean;
}

export interface VaultApiKeyRecord {
  id: string;
  providerId: ProviderId;
  label: string;
  encryptedApiKey: string;
  maskedKey: string;
  baseUrl: string;
  accountId?: string;
  customHeadersJson: string;
  defaultModel: string;
  priority: number;
  isPrimary: boolean;
  enabled: boolean;
  status: 'healthy' | 'rate_limited' | 'error' | 'untested' | 'revoked';
  lastError: string;
  lastTestedAt: string;
  lastLatencyMs: number | null;
  discoveredModels: string[];
  capabilities: ModelCapabilitySet;
  usageCount: number;
  errorCount: number;
  cooldownUntil: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VaultApiKeyPublic extends Omit<VaultApiKeyRecord, 'encryptedApiKey'> {
  hasKey: boolean;
}

export interface BrainTaskRouteRecord {
  task: BrainTaskCategory;
  label: string;
  description: string;
  requiredCapabilities: Array<keyof ModelCapabilitySet>;
  primaryProvider: ProviderId;
  primaryModel: string;
  backupProvider: ProviderId | 'none';
  backupModel: string;
  maxRetries: number;
  timeoutMs: number;
  temperature: number;
  maxTokens: number;
  enabled: boolean;
}

export interface SessionRecord {
  id: string;
  kind: 'admin' | 'advance';
  username: string;
  tokenHash: string;
  createdAt: string;
  expiresAt: string;
  revoked: boolean;
  userAgent: string;
}

export interface GeneralSettingsRecord {
  assistantName: string;
  ownerName: string;
  welcomeMessageHi: string;
  welcomeMessageEn: string;
  defaultLanguage: 'hi-IN' | 'gu-IN' | 'en-IN' | 'en-US';
  defaultUiLanguage: 'en' | 'hi';
  defaultTheme: 'dark' | 'light';
  voiceName: string;
  voiceStyle: 'Friendly' | 'Professional' | 'Relaxed';
  speechRate: number;
  answerLength: 'short' | 'detailed';
  robotSize: number;
  robotGlow: number;
  robotEyeColor: 'cyan' | 'blue' | 'purple' | 'mint' | 'rose';
  robotAccentColor: 'cyan_purple' | 'electric_blue' | 'violet_pulse' | 'mint_sky';
  robotMotionMode: 'calm' | 'normal' | 'playful' | 'energetic' | 'work' | 'focus' | 'stationary';
  robotPersonality: 'friendly' | 'professional' | 'creative' | 'study' | 'coding' | 'calm' | 'playful' | 'minimal';
  customInstructions: string;
  advanceEnabledByDefault: false;
  permissions: {
    allowPaintControl: boolean;
    allowDocumentSave: boolean;
    allowDownloadsVideo: boolean;
    allowBrowserAssist: boolean;
    allowScreenRead: boolean;
    allowInternetResearch: boolean;
    requireApprovalForSensitive: boolean;
  };
  maxSessionHours: number;
}

export interface StoredConversationMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  providerUsed?: string;
  modelUsed?: string;
  latencyMs?: number;
  source?: string;
  at: string;
}

export interface StoredConversation {
  id: string;
  title: string;
  source: 'web' | 'windows' | 'voice';
  summary: string;
  createdAt: string;
  updatedAt: string;
  messages: StoredConversationMessage[];
}

export interface MemoryRecord {
  id: string;
  category: 'preference' | 'fact' | 'instruction' | 'summary';
  content: string;
  approved: boolean;
  source: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoredKnowledgeChunk {
  id: string;
  docId: string;
  docTitle: string;
  text: string;
  index: number;
}

export interface StoredKnowledgeDocument {
  id: string;
  title: string;
  sourceType: 'pdf' | 'txt' | 'md' | 'docx' | 'csv' | 'url' | 'open_resource';
  sourceUrl: string;
  license: string;
  attribution: string;
  enabled: boolean;
  charCount: number;
  addedAt: string;
  chunks: StoredKnowledgeChunk[];
}

export interface PairingCodeRecord {
  id: string;
  codeHash: string;
  deviceName: string;
  platform: string;
  createdAt: string;
  expiresAt: string;
  used: boolean;
}

export interface AuditLogRecord {
  id: string;
  at: string;
  actor: string;
  category: 'auth' | 'vault' | 'routing' | 'device' | 'advance' | 'security' | 'backup' | 'admin';
  action: string;
  detail: string;
  severity: 'info' | 'warning' | 'error';
}

export interface UsageLogRecord {
  id: string;
  at: string;
  task: string;
  providerId: string;
  model: string;
  keyId: string;
  latencyMs: number;
  ok: boolean;
  usedFallback: boolean;
  estimatedTokens: number;
  error?: string;
}

export interface SearchHistoryRecord {
  id: string;
  at: string;
  query: string;
  summary: string;
  sources: Array<{ title: string; url: string; reliability?: string }>;
}

export interface PersistedRemoteDevice {
  id: string;
  name: string;
  platform: string;
  tokenHash: string;
  pairedAt: string;
  lastSeenAt: string;
  activeWindow: string;
  agentState: string;
  currentTask: string;
  revoked: boolean;
}

export interface PersistedRemoteTaskEvent {
  at: string;
  status: 'queued' | 'dispatched' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';
  message: string;
}

export interface PersistedRemoteTask {
  id: string;
  deviceId: string;
  actionType: string;
  payload: Record<string, unknown>;
  userText: string;
  requiresApproval: boolean;
  status: 'queued' | 'dispatched' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';
  createdAt: string;
  updatedAt: string;
  events: PersistedRemoteTaskEvent[];
  resultMessage?: string;
  verifiedWindow?: string;
  resultFileName?: string;
  resultFileMime?: string;
  resultFileBase64?: string;
}

export interface PersistedSyncMessage {
  id: string;
  deviceId: string;
  deviceName: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  source: string;
  at: string;
}

export interface PersistedSyncEvent {
  id: string;
  deviceId: string;
  deviceName: string;
  kind: 'task' | 'workflow' | 'error' | 'status' | 'output' | 'conversation';
  severity: 'info' | 'success' | 'warning' | 'error';
  title: string;
  detail: string;
  at: string;
}

export interface ZevaStoreData {
  version: number;
  admin: {
    username: string;
    passwordHash: string;
    recoveryHint: string;
    createdAt: string;
    updatedAt: string;
    tokenVersion: number;
  } | null;
  advancePasswordHash: string;
  sessions: SessionRecord[];
  settings: GeneralSettingsRecord;
  vaultKeys: VaultApiKeyRecord[];
  taskRouting: BrainTaskRouteRecord[];
  conversations: StoredConversation[];
  memories: MemoryRecord[];
  knowledgeDocs: StoredKnowledgeDocument[];
  devices: PersistedRemoteDevice[];
  pairingCodes: PairingCodeRecord[];
  tasks: PersistedRemoteTask[];
  syncMessages: PersistedSyncMessage[];
  syncEvents: PersistedSyncEvent[];
  auditLogs: AuditLogRecord[];
  usageLogs: UsageLogRecord[];
  searchHistory: SearchHistoryRecord[];
}

export const DEFAULT_GENERAL_SETTINGS: GeneralSettingsRecord = {
  assistantName: 'ZEVA',
  ownerName: 'DM',
  welcomeMessageHi: 'नमस्ते! मैं ज़ेवा हूँ, DM की पर्सनल AI असिस्टेंट। आज मैं आपकी क्या मदद कर सकती हूँ?',
  welcomeMessageEn: "Hello! I'm ZEVA, DM's personal AI assistant. How can I help you today?",
  defaultLanguage: 'hi-IN',
  defaultUiLanguage: 'en',
  defaultTheme: 'dark',
  voiceName: 'Kore',
  voiceStyle: 'Friendly',
  speechRate: 1.0,
  answerLength: 'short',
  robotSize: 1.0,
  robotGlow: 0.78,
  robotEyeColor: 'cyan',
  robotAccentColor: 'cyan_purple',
  robotMotionMode: 'normal',
  robotPersonality: 'friendly',
  customInstructions: 'Creator and owner is DM. Be friendly, intelligent, playful, respectful, and helpful in Hindi, Hinglish, English, and Gujarati. Explain complex topics simply step-by-step.',
  advanceEnabledByDefault: false,
  permissions: {
    allowPaintControl: true,
    allowDocumentSave: true,
    allowDownloadsVideo: true,
    allowBrowserAssist: true,
    allowScreenRead: true,
    allowInternetResearch: true,
    requireApprovalForSensitive: true,
  },
  maxSessionHours: 12,
};

export const DEFAULT_BRAIN_ROUTING: BrainTaskRouteRecord[] = [
  {
    task: 'general_chat',
    label: 'General Chat',
    description: 'Friendly everyday Hindi, Hinglish, Gujarati, and English conversation.',
    requiredCapabilities: ['text'],
    primaryProvider: 'gemini',
    primaryModel: 'gemini-3.5-flash-lite',
    backupProvider: 'openrouter',
    backupModel: 'meta-llama/llama-3.3-70b-instruct:free',
    maxRetries: 2,
    timeoutMs: 15000,
    temperature: 0.7,
    maxTokens: 900,
    enabled: true,
  },
  {
    task: 'complex_reasoning',
    label: 'Complex Reasoning',
    description: 'Deep analysis, multi-step planning, and root-cause breakdowns.',
    requiredCapabilities: ['text', 'reasoning'],
    primaryProvider: 'gemini',
    primaryModel: 'gemini-helium',
    backupProvider: 'anthropic',
    backupModel: 'claude-sonnet-4-20250514',
    maxRetries: 2,
    timeoutMs: 25000,
    temperature: 0.4,
    maxTokens: 2048,
    enabled: true,
  },
  {
    task: 'education',
    label: 'Education & Tutoring',
    description: 'Simple step-by-step teaching with relatable examples.',
    requiredCapabilities: ['text'],
    primaryProvider: 'gemini',
    primaryModel: 'gemini-helium',
    backupProvider: 'groq',
    backupModel: 'llama-3.3-70b-versatile',
    maxRetries: 2,
    timeoutMs: 18000,
    temperature: 0.5,
    maxTokens: 1500,
    enabled: true,
  },
  {
    task: 'mathematics',
    label: 'Mathematics',
    description: 'Step-by-step arithmetic, algebra, calculus, and word problem verification.',
    requiredCapabilities: ['text', 'reasoning'],
    primaryProvider: 'gemini',
    primaryModel: 'gemini-helium',
    backupProvider: 'openai',
    backupModel: 'gpt-4.1-mini',
    maxRetries: 2,
    timeoutMs: 22000,
    temperature: 0.1,
    maxTokens: 1800,
    enabled: true,
  },
  {
    task: 'english',
    label: 'English Writing & Grammar',
    description: 'Grammar correction, translation, essays, and communication coaching.',
    requiredCapabilities: ['text'],
    primaryProvider: 'gemini',
    primaryModel: 'gemini-3.5-flash-lite',
    backupProvider: 'openai',
    backupModel: 'gpt-4.1-mini',
    maxRetries: 2,
    timeoutMs: 15000,
    temperature: 0.4,
    maxTokens: 1200,
    enabled: true,
  },
  {
    task: 'coding',
    label: 'Coding & Debugging',
    description: 'Code writing, architecture reviews, and surgical debugging.',
    requiredCapabilities: ['text', 'coding'],
    primaryProvider: 'gemini',
    primaryModel: 'gemini-helium',
    backupProvider: 'anthropic',
    backupModel: 'claude-sonnet-4-20250514',
    maxRetries: 2,
    timeoutMs: 25000,
    temperature: 0.2,
    maxTokens: 2500,
    enabled: true,
  },
  {
    task: 'internet_research',
    label: 'Internet Research',
    description: 'Grounded web research with citations and reliability notes.',
    requiredCapabilities: ['text'],
    primaryProvider: 'gemini',
    primaryModel: 'gemini-helium',
    backupProvider: 'none',
    backupModel: '',
    maxRetries: 2,
    timeoutMs: 25000,
    temperature: 0.2,
    maxTokens: 1600,
    enabled: true,
  },
  {
    task: 'screen_understanding',
    label: 'Screen Understanding',
    description: 'Permission-gated screenshot reading (never reads passwords/OTPs).',
    requiredCapabilities: ['vision'],
    primaryProvider: 'gemini',
    primaryModel: 'gemini-helium',
    backupProvider: 'openai',
    backupModel: 'gpt-4.1-mini',
    maxRetries: 2,
    timeoutMs: 20000,
    temperature: 0.2,
    maxTokens: 1200,
    enabled: true,
  },
  {
    task: 'computer_use_planning',
    label: 'Computer Use Planning',
    description: 'Structured allowlisted action planning for Windows automation.',
    requiredCapabilities: ['text', 'toolCalling'],
    primaryProvider: 'gemini',
    primaryModel: 'gemini-helium',
    backupProvider: 'anthropic',
    backupModel: 'claude-sonnet-4-20250514',
    maxRetries: 2,
    timeoutMs: 20000,
    temperature: 0.2,
    maxTokens: 1500,
    enabled: true,
  },
  {
    task: 'document_creation',
    label: 'Document Creation',
    description: 'Reports, Markdown notes, CSV tables, and SVG charts.',
    requiredCapabilities: ['text'],
    primaryProvider: 'gemini',
    primaryModel: 'gemini-helium',
    backupProvider: 'openai',
    backupModel: 'gpt-4.1-mini',
    maxRetries: 2,
    timeoutMs: 25000,
    temperature: 0.4,
    maxTokens: 2500,
    enabled: true,
  },
  {
    task: 'voice_conversation',
    label: 'Voice Conversation',
    description: 'Real-time bidirectional voice streaming via Gemini Live.',
    requiredCapabilities: ['realtimeVoice'],
    primaryProvider: 'gemini',
    primaryModel: 'gemini-4-live',
    backupProvider: 'none',
    backupModel: '',
    maxRetries: 1,
    timeoutMs: 15000,
    temperature: 0.6,
    maxTokens: 800,
    enabled: true,
  },
  {
    task: 'speech_output',
    label: 'Speech Output (TTS)',
    description: 'Natural Hindi, Gujarati, and English text-to-speech synthesis.',
    requiredCapabilities: ['tts'],
    primaryProvider: 'gemini',
    primaryModel: 'gemini-3.8-flash-lite-tts',
    backupProvider: 'none',
    backupModel: '',
    maxRetries: 1,
    timeoutMs: 15000,
    temperature: 0.5,
    maxTokens: 600,
    enabled: true,
  },
  {
    task: 'error_analysis',
    label: 'Error Analysis',
    description: 'Diagnosing build, runtime, and automation failures safely.',
    requiredCapabilities: ['text', 'reasoning'],
    primaryProvider: 'gemini',
    primaryModel: 'gemini-helium',
    backupProvider: 'groq',
    backupModel: 'llama-3.3-70b-versatile',
    maxRetries: 2,
    timeoutMs: 18000,
    temperature: 0.2,
    maxTokens: 1500,
    enabled: true,
  },
];

function createEmptyStore(): ZevaStoreData {
  return {
    version: 1,
    admin: null,
    advancePasswordHash: '',
    sessions: [],
    settings: structuredClone(DEFAULT_GENERAL_SETTINGS),
    vaultKeys: [],
    taskRouting: structuredClone(DEFAULT_BRAIN_ROUTING),
    conversations: [],
    memories: [],
    knowledgeDocs: [
      {
        id: 'open-python-docs',
        title: 'Python Official Tutorial Reference',
        sourceType: 'open_resource',
        sourceUrl: 'https://docs.python.org/3/tutorial/',
        license: 'PSF License v2 / CC0 examples',
        attribution: 'Python Software Foundation Documentation (docs.python.org)',
        enabled: true,
        charCount: 280,
        addedAt: '2025-01-01T00:00:00.000Z',
        chunks: [
          {
            id: 'open-python-docs-0',
            docId: 'open-python-docs',
            docTitle: 'Python Official Tutorial Reference',
            index: 0,
            text: 'Python 3 is a readable programming language. On Windows, check "Add python.exe to PATH" during installation and create isolated environments with "python -m venv .venv". Always prefer official documentation at docs.python.org.',
          },
        ],
      },
      {
        id: 'open-digital-safety',
        title: 'Digital Safety & Privacy Basics',
        sourceType: 'open_resource',
        sourceUrl: 'https://www.cisa.gov/secure-our-world',
        license: 'Public Domain (Educational Resource)',
        attribution: 'CISA Secure Our World Public Guidance (cisa.gov)',
        enabled: true,
        charCount: 268,
        addedAt: '2025-01-01T00:00:00.000Z',
        chunks: [
          {
            id: 'open-digital-safety-0',
            docId: 'open-digital-safety',
            docTitle: 'Digital Safety & Privacy Basics',
            index: 0,
            text: 'Use strong unique passwords, enable multi-factor authentication on Google and email accounts, never share OTP codes or passwords with any assistant, keep software updated, and review permissions carefully.',
          },
        ],
      },
    ],
    devices: [],
    pairingCodes: [],
    tasks: [],
    syncMessages: [],
    syncEvents: [],
    auditLogs: [],
    usageLogs: [],
    searchHistory: [],
  };
}

const globalStore = globalThis as unknown as {
  __zevaStoreData?: ZevaStoreData;
  __zevaStoreLoaded?: boolean;
  __zevaStoreBackend?: 'file_atomic_json' | 'memory_fallback';
};

function getStorePath(): string {
  const dir = process.env.ZEVA_DATA_DIR?.trim() || path.resolve(process.cwd(), '.zeva-data');
  return path.join(dir, 'store.json');
}

function sanitizeLoadedModelPair(providerId: ProviderId, model: string, fallbackModel: string): string {
  const m = (model || '').trim();
  if (!m) return fallbackModel;
  const lower = m.toLowerCase();
  const isBareGemini = lower.startsWith('gemini-') || lower.startsWith('models/gemini-');
  if (providerId === 'openrouter' && !m.includes('/')) {
    return 'meta-llama/llama-3.3-70b-instruct:free';
  }
  if (providerId !== 'gemini' && providerId !== 'openrouter' && isBareGemini) {
    if (providerId === 'groq') return 'llama-3.3-70b-versatile';
    if (providerId === 'openai') return 'gpt-4.1-mini';
    if (providerId === 'anthropic') return 'claude-sonnet-4-20250514';
    if (providerId === 'together') return 'meta-llama/Llama-3.3-70B-Instruct-Turbo';
    if (providerId === 'fireworks') return 'accounts/fireworks/models/llama-v3p3-70b-instruct';
    if (providerId === 'cloudflare') return '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
    if (providerId === 'ollama') return 'llama3.2';
    return fallbackModel;
  }
  return m;
}

function hydrateDefaults(raw: Partial<ZevaStoreData>): ZevaStoreData {
  const base = createEmptyStore();
  return {
    ...base,
    ...raw,
    settings: {
      ...base.settings,
      ...(raw.settings || {}),
      advanceEnabledByDefault: false,
      permissions: {
        ...base.settings.permissions,
        ...(raw.settings?.permissions || {}),
      },
    },
    sessions: Array.isArray(raw.sessions) ? raw.sessions : [],
    vaultKeys: Array.isArray(raw.vaultKeys) ? raw.vaultKeys : [],
    taskRouting:
      Array.isArray(raw.taskRouting) && raw.taskRouting.length > 0
        ? base.taskRouting.map((def) => {
            const match = raw.taskRouting?.find((r) => r.task === def.task);
            if (!match) return def;
            const merged = { ...def, ...match, requiredCapabilities: def.requiredCapabilities };
            merged.primaryModel = sanitizeLoadedModelPair(
              merged.primaryProvider,
              merged.primaryModel,
              def.primaryProvider === merged.primaryProvider ? def.primaryModel : ''
            );
            if (merged.backupProvider !== 'none') {
              merged.backupModel = sanitizeLoadedModelPair(
                merged.backupProvider,
                merged.backupModel,
                def.backupProvider === merged.backupProvider ? def.backupModel : ''
              );
            }
            return merged;
          })
        : base.taskRouting,
    conversations: Array.isArray(raw.conversations) ? raw.conversations : [],
    memories: Array.isArray(raw.memories) ? raw.memories : [],
    knowledgeDocs: Array.isArray(raw.knowledgeDocs) && raw.knowledgeDocs.length > 0 ? raw.knowledgeDocs : base.knowledgeDocs,
    devices: Array.isArray(raw.devices) ? raw.devices : [],
    pairingCodes: Array.isArray(raw.pairingCodes) ? raw.pairingCodes : [],
    tasks: Array.isArray(raw.tasks) ? raw.tasks : [],
    syncMessages: Array.isArray(raw.syncMessages) ? raw.syncMessages : [],
    syncEvents: Array.isArray(raw.syncEvents) ? raw.syncEvents : [],
    auditLogs: Array.isArray(raw.auditLogs) ? raw.auditLogs : [],
    usageLogs: Array.isArray(raw.usageLogs) ? raw.usageLogs : [],
    searchHistory: Array.isArray(raw.searchHistory) ? raw.searchHistory : [],
  };
}

export function resetStoreCache(): void {
  globalStore.__zevaStoreLoaded = false;
  globalStore.__zevaStoreData = undefined;
}

export function getStore(): ZevaStoreData {
  if (globalStore.__zevaStoreLoaded && globalStore.__zevaStoreData) {
    return globalStore.__zevaStoreData;
  }
  const filePath = getStorePath();
  try {
    if (fs.existsSync(filePath)) {
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<ZevaStoreData>;
      globalStore.__zevaStoreData = hydrateDefaults(raw);
    } else {
      globalStore.__zevaStoreData = createEmptyStore();
    }
    globalStore.__zevaStoreBackend = 'file_atomic_json';
  } catch {
    globalStore.__zevaStoreData = createEmptyStore();
    globalStore.__zevaStoreBackend = 'memory_fallback';
  }
  globalStore.__zevaStoreLoaded = true;
  return globalStore.__zevaStoreData;
}

export function persistStore(): void {
  const data = getStore();
  const filePath = getStorePath();
  const dir = path.dirname(filePath);
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmpPath = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, filePath);
    globalStore.__zevaStoreBackend = 'file_atomic_json';
  } catch {
    globalStore.__zevaStoreBackend = 'memory_fallback';
  }
}

export function getStorageBackendInfo(): { backend: string; path: string; persistent: boolean } {
  getStore();
  const backend = globalStore.__zevaStoreBackend || 'memory_fallback';
  return {
    backend,
    path: getStorePath(),
    persistent: backend === 'file_atomic_json',
  };
}

export function appendAuditLog(entry: {
  actor: string;
  category: AuditLogRecord['category'];
  action: string;
  detail?: string;
  severity?: AuditLogRecord['severity'];
}): AuditLogRecord {
  const store = getStore();
  const record: AuditLogRecord = {
    id: `aud_${crypto.randomBytes(5).toString('hex')}`,
    at: new Date().toISOString(),
    actor: entry.actor.slice(0, 60),
    category: entry.category,
    action: entry.action.slice(0, 100),
    detail: redactSecrets(entry.detail || '').slice(0, 400),
    severity: entry.severity || 'info',
  };
  store.auditLogs.unshift(record);
  if (store.auditLogs.length > 500) store.auditLogs.length = 500;
  persistStore();
  return record;
}

export function appendUsageLog(entry: Omit<UsageLogRecord, 'id' | 'at'>): UsageLogRecord {
  const store = getStore();
  const record: UsageLogRecord = {
    id: `use_${crypto.randomBytes(5).toString('hex')}`,
    at: new Date().toISOString(),
    ...entry,
    error: entry.error ? redactSecrets(entry.error).slice(0, 220) : undefined,
  };
  store.usageLogs.unshift(record);
  if (store.usageLogs.length > 600) store.usageLogs.length = 600;
  persistStore();
  return record;
}

export function buildSafeBackup(): Record<string, unknown> {
  const store = getStore();
  return {
    exportedAt: new Date().toISOString(),
    format: 'zeva-safe-backup-v1',
    note: 'Secrets (API keys, passwords, sessions, pairing codes, device tokens) are strictly excluded for security.',
    settings: store.settings,
    taskRouting: store.taskRouting,
    memories: store.memories,
    knowledgeDocs: store.knowledgeDocs,
    conversations: store.conversations.slice(0, 100),
    searchHistory: store.searchHistory.slice(0, 100),
    vaultKeyMetadata: store.vaultKeys.map((k) => ({
      providerId: k.providerId,
      label: k.label,
      baseUrl: k.baseUrl,
      defaultModel: k.defaultModel,
      priority: k.priority,
      isPrimary: k.isPrimary,
      enabled: k.enabled,
      capabilities: k.capabilities,
      note: 'Re-enter API key manually in Admin Vault after restore.',
    })),
  };
}

export function restoreSafeBackup(payload: Record<string, unknown>): {
  restoredSections: string[];
} {
  const store = getStore();
  const restored: string[] = [];

  if (payload.settings && typeof payload.settings === 'object') {
    const raw = payload.settings as Partial<GeneralSettingsRecord>;
    store.settings = {
      ...store.settings,
      ...raw,
      advanceEnabledByDefault: false,
      permissions: {
        ...store.settings.permissions,
        ...(raw.permissions || {}),
      },
    };
    restored.push('settings');
  }

  if (Array.isArray(payload.taskRouting)) {
    const next = payload.taskRouting as Partial<BrainTaskRouteRecord>[];
    store.taskRouting = store.taskRouting.map((def) => {
      const m = next.find((x) => x && x.task === def.task);
      if (!m) return def;
      return {
        ...def,
        primaryProvider: m.primaryProvider || def.primaryProvider,
        primaryModel: typeof m.primaryModel === 'string' ? m.primaryModel.slice(0, 120) : def.primaryModel,
        backupProvider: m.backupProvider || def.backupProvider,
        backupModel: typeof m.backupModel === 'string' ? m.backupModel.slice(0, 120) : def.backupModel,
        maxRetries: typeof m.maxRetries === 'number' ? Math.max(0, Math.min(3, m.maxRetries)) : def.maxRetries,
        timeoutMs: typeof m.timeoutMs === 'number' ? Math.max(3000, Math.min(60000, m.timeoutMs)) : def.timeoutMs,
        temperature: typeof m.temperature === 'number' ? Math.max(0, Math.min(2, m.temperature)) : def.temperature,
        maxTokens: typeof m.maxTokens === 'number' ? Math.max(128, Math.min(8192, m.maxTokens)) : def.maxTokens,
        enabled: typeof m.enabled === 'boolean' ? m.enabled : def.enabled,
      };
    });
    restored.push('taskRouting');
  }

  if (Array.isArray(payload.memories)) {
    store.memories = (payload.memories as MemoryRecord[])
      .filter((m) => m && typeof m.content === 'string')
      .slice(0, 300);
    restored.push('memories');
  }

  if (Array.isArray(payload.knowledgeDocs)) {
    store.knowledgeDocs = (payload.knowledgeDocs as StoredKnowledgeDocument[])
      .filter((d) => d && typeof d.title === 'string' && Array.isArray(d.chunks))
      .slice(0, 200);
    restored.push('knowledgeDocs');
  }

  if (Array.isArray(payload.conversations)) {
    store.conversations = (payload.conversations as StoredConversation[])
      .filter((c) => c && typeof c.id === 'string' && Array.isArray(c.messages))
      .slice(0, 100);
    restored.push('conversations');
  }

  persistStore();
  return { restoredSections: restored };
}
