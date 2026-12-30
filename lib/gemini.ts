import { GoogleGenAI } from '@google/genai';

/**
 * Creates a GoogleGenAI client for a specific server-side API key (from Vault or env).
 * Never pass client-supplied keys here and never expose keys to browser code.
 */
export function createGeminiClient(
  apiKey: string,
  opts?: { apiVersion?: string }
): GoogleGenAI {
  const trimmed = (apiKey || '').trim();
  if (!trimmed) {
    throw new Error('Gemini API key is not configured (checked Admin Vault and GEMINI_API_KEY env var).');
  }
  return new GoogleGenAI({
    apiKey: trimmed,
    ...(opts?.apiVersion ? { apiVersion: opts.apiVersion } : {}),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function makeLazyClient(apiVersion?: string): GoogleGenAI {
  let cachedKey = '';
  let cachedClient: GoogleGenAI | null = null;
  return new Proxy({} as GoogleGenAI, {
    get(_target, prop) {
      const envKey = process.env.GEMINI_API_KEY?.trim() || '';
      if (!cachedClient || cachedKey !== envKey) {
        cachedKey = envKey;
        cachedClient = createGeminiClient(envKey, apiVersion ? { apiVersion } : undefined);
      }
      const value = Reflect.get(cachedClient as object, prop);
      return typeof value === 'function' ? value.bind(cachedClient) : value;
    },
  });
}

// Backwards-compatible lazy exports (do NOT throw at module import when GEMINI_API_KEY is unset).
// Prefer passing an explicit key from getCandidateKeysForProvider('gemini') via createGeminiClient().
export const ai: GoogleGenAI = makeLazyClient();
export const audioAi: GoogleGenAI = makeLazyClient('v1beta');
export const liveAi: GoogleGenAI = makeLazyClient('v1beta');

