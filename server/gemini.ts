import { GoogleGenAI } from '@google/genai';
import type { FemaleVoicePreset, GeminiTextModel } from '../src/types/fiha.ts';

export const ALLOWED_TEXT_MODELS: readonly GeminiTextModel[] = [
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
] as const;

export const ALLOWED_FEMALE_VOICES: readonly FemaleVoicePreset[] = [
  'Aoede',
  'Achernar',
  'Leda',
  'Kore',
] as const;

export const GEMINI_LIVE_MODEL = 'gemini-3.8-live';
export const GEMINI_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
export const GEMINI_TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey: string | undefined;

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Please add it in Settings > Secrets.'
    );
  }
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedApiKey = apiKey;
    cachedClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedClient;
}

export function hasGeminiApiKey(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

export function resolveTextModel(requested?: string): GeminiTextModel {
  if (requested && (ALLOWED_TEXT_MODELS as readonly string[]).includes(requested)) {
    return requested as GeminiTextModel;
  }
  return 'gemini-4-hydrogen';
}

export function resolveFemaleVoice(requested?: string): FemaleVoicePreset {
  if (requested && (ALLOWED_FEMALE_VOICES as readonly string[]).includes(requested)) {
    return requested as FemaleVoicePreset;
  }
  return 'Aoede';
}

export function formatGeminiError(
  err: unknown,
  context: 'text' | 'live' | 'tts' = 'text'
): { status: number; message: string; code: string } {
  let raw = '';
  if (err instanceof Error) {
    raw = err.message;
  } else if (err && typeof err === 'object') {
    const obj = err as { message?: unknown; reason?: unknown; error?: { message?: unknown } };
    raw = String(obj.message || obj.error?.message || obj.reason || JSON.stringify(err));
  } else {
    raw = String(err);
  }
  const lower = raw.toLowerCase();

  if (lower.includes('gemini_api_key is not configured')) {
    return {
      status: 503,
      code: 'API_KEY_MISSING',
      message: 'Gemini API key is not configured. Please add GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
    return {
      status: 403,
      code: 'API_KEY_INVALID',
      message: 'Gemini API key was rejected or lacks permission. Please verify GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      status: 429,
      code: 'RATE_LIMITED',
      message: 'Gemini API rate limit reached. Please wait a moment and try again, or update your key in Settings > Secrets.',
    };
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return {
      status: 404,
      code: 'MODEL_NOT_FOUND',
      message:
        context === 'live'
          ? `Live Voice model (${GEMINI_LIVE_MODEL}) could not be reached: ${raw}`
          : 'The selected Gemini model could not be found. Please switch to gemini-4-hydrogen in Settings.',
    };
  }
  if (lower.includes('abort') || lower.includes('cancel')) {
    return {
      status: 499,
      code: 'ABORTED',
      message: 'Generation stopped.',
    };
  }
  return {
    status: 500,
    code: 'GEMINI_ERROR',
    message: raw || 'An unexpected error occurred while contacting Gemini.',
  };
}

export async function withRetry<T>(
  operation: () => Promise<T>,
  retries = 2,
  baseDelayMs = 650
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
      const isRetryable =
        msg.includes('503') ||
        msg.includes('500') ||
        msg.includes('unavailable') ||
        msg.includes('econnreset') ||
        msg.includes('fetch failed') ||
        msg.includes('429');
      if (!isRetryable || attempt === retries) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs * Math.pow(2, attempt)));
    }
  }
  throw lastError;
}
