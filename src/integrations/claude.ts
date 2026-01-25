import Anthropic from '@anthropic-ai/sdk';

import { apiKeyManager, tryUnlockFromEnv } from '../config/api-keys';
import { getConfig } from '../utils/config';

let claudeClient: Anthropic | null = null;
let claudeClientKey: string | null = null;

const getAnthropicKey = (): string => {
  if (tryUnlockFromEnv()) {
    try {
      return apiKeyManager.getActiveKey('anthropic');
    } catch {
      // fall back
    }
  }

  const config = getConfig();
  const apiKey = config.get('anthropicApiKey') || process.env.ANTHROPIC_API_KEY;

  if (!apiKey) {
    throw new Error('Anthropic API key not configured. Run: hecz init');
  }

  return apiKey;
};

export const getClaudeClient = (): Anthropic => {
  const apiKey = getAnthropicKey();

  // Hot-swap support.
  if (claudeClient && claudeClientKey === apiKey) return claudeClient;

  claudeClient = new Anthropic({ apiKey });
  claudeClientKey = apiKey;
  return claudeClient;
};

type MessageCreateParams = Parameters<Anthropic['messages']['create']>[0];
type MessageCreateResult = Awaited<ReturnType<Anthropic['messages']['create']>>;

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
      apiKeyManager.trackUsage('anthropic', tokens);
    }
  } catch {
    // ignore
  }
};

const rotateKeyBestEffort = (): void => {
  try {
    if (tryUnlockFromEnv()) {
      apiKeyManager.rotateKey('anthropic');
    }
  } catch {
    // ignore
  }
};

/**
 * Wrapper for Anthropic messages that:
 * - uses the active key (hot-swappable)
 * - tracks token usage (input+output if available)
 * - rotates keys and retries once on 429/quota
 */
export const createClaudeMessage = async (params: MessageCreateParams): Promise<MessageCreateResult> => {
  try {
    const client = getClaudeClient();
    const resp = await client.messages.create(params);

    // Anthropic responses include usage in some SDK versions.
    const inputTokens = Number((resp as any)?.usage?.input_tokens);
    const outputTokens = Number((resp as any)?.usage?.output_tokens);
    const total = (Number.isFinite(inputTokens) ? inputTokens : 0) + (Number.isFinite(outputTokens) ? outputTokens : 0);
    if (total > 0) trackUsageBestEffort(total);

    return resp;
  } catch (err) {
    if (!isRateLimitOrQuotaError(err)) throw err;

    rotateKeyBestEffort();

    const client = getClaudeClient();
    const resp = await client.messages.create(params);

    const inputTokens = Number((resp as any)?.usage?.input_tokens);
    const outputTokens = Number((resp as any)?.usage?.output_tokens);
    const total = (Number.isFinite(inputTokens) ? inputTokens : 0) + (Number.isFinite(outputTokens) ? outputTokens : 0);
    if (total > 0) trackUsageBestEffort(total);

    return resp;
  }
};
