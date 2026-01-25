import OpenAI from 'openai';

import { apiKeyManager, tryUnlockFromEnv } from '../config/api-keys';
import { getConfig } from '../utils/config';

let openaiClient: OpenAI | null = null;
let openaiClientKey: string | null = null;

const getOpenAiKey = (): string => {
  // Prefer encrypted multi-key store if available.
  if (tryUnlockFromEnv()) {
    try {
      return apiKeyManager.getActiveKey('openai');
    } catch {
      // fall back
    }
  }

  const config = getConfig();
  const apiKey = config.get('openaiApiKey') || process.env.OPENAI_API_KEY;

  if (!apiKey) {
    throw new Error('OpenAI API key not configured. Run: hecz init');
  }

  return apiKey;
};

export const getOpenAiClient = (): OpenAI => {
  const apiKey = getOpenAiKey();

  // Hot-swap support: recreate client if key changed.
  if (openaiClient && openaiClientKey === apiKey) return openaiClient;

  openaiClient = new OpenAI({ apiKey });
  openaiClientKey = apiKey;
  return openaiClient;
};

type ChatCreateParams = Parameters<OpenAI['chat']['completions']['create']>[0];
type ChatCreateResult = Awaited<ReturnType<OpenAI['chat']['completions']['create']>>;

const isRateLimitOrQuotaError = (err: unknown): boolean => {
  const e = err as any;
  const status = e?.status ?? e?.response?.status;
  if (status === 429) return true;

  const msg = String(e?.message ?? '');
  return /rate\s*limit/i.test(msg) || /quota/i.test(msg) || /insufficient/i.test(msg);
};

const trackUsageBestEffort = (tokens: number): void => {
  try {
    if (tryUnlockFromEnv()) {
      apiKeyManager.trackUsage('openai', tokens);
    }
  } catch {
    // ignore tracking errors in runtime paths
  }
};

const rotateKeyBestEffort = (): void => {
  try {
    if (tryUnlockFromEnv()) {
      apiKeyManager.rotateKey('openai');
    }
  } catch {
    // ignore
  }
};

/**
 * Wrapper for OpenAI chat completions that:
 * - uses the active key (hot-swappable)
 * - tracks token usage
 * - rotates keys and retries once on 429/quota
 */
export const createOpenAiChatCompletion = async (params: ChatCreateParams): Promise<ChatCreateResult> => {
  try {
    const client = getOpenAiClient();
    const resp = await client.chat.completions.create(params);

    const tokens = Number((resp as any)?.usage?.total_tokens);
    if (Number.isFinite(tokens) && tokens > 0) trackUsageBestEffort(tokens);

    return resp;
  } catch (err) {
    if (!isRateLimitOrQuotaError(err)) throw err;

    rotateKeyBestEffort();

    // retry once with new key (if rotation happened)
    const client = getOpenAiClient();
    const resp = await client.chat.completions.create(params);

    const tokens = Number((resp as any)?.usage?.total_tokens);
    if (Number.isFinite(tokens) && tokens > 0) trackUsageBestEffort(tokens);

    return resp;
  }
};
