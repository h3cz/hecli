import Anthropic from '@anthropic-ai/sdk';

import { apiKeyManager, tryUnlockFromEnv } from '../config/api-keys';
import { getConfig } from '../utils/config';
import { extractAndStoreLearnings, injectMemoriesIntoText } from '../plugins/builtin/memory/memory-hooks';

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

const memoryEnabled = (): boolean => {
  const v = process.env.HECLI_MEMORY;
  if (v == null) return true;
  return !/^0|false|off$/i.test(String(v));
};

const withMemoryInjected = (params: MessageCreateParams): MessageCreateParams => {
  if (!memoryEnabled()) return params;
  const messages: any[] = Array.isArray((params as any)?.messages) ? ([...(params as any).messages] as any[]) : [];
  const idx = messages.findIndex((m) => m?.role === 'user' && typeof m?.content === 'string');
  if (idx < 0) return params;
  const content = String(messages[idx].content);
  messages[idx] = { ...messages[idx], content: injectMemoriesIntoText(content, { query: content, context: 'project', max: 6 }) };
  return { ...(params as any), messages } as MessageCreateParams;
};

const storeLearningsBestEffort = (resp: any): void => {
  if (!memoryEnabled()) return;
  try {
    const contentBlocks = resp?.content;
    if (!Array.isArray(contentBlocks)) return;
    const text = contentBlocks
      .map((b: any) => (b?.type === 'text' ? String(b.text ?? '') : ''))
      .filter(Boolean)
      .join('\n');
    if (!text) return;
    extractAndStoreLearnings(text, { context: 'project' });
  } catch {
    // ignore
  }
};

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
    const enriched = withMemoryInjected(params);
    const resp = await client.messages.create(enriched);

    // Anthropic responses include usage in some SDK versions.
    const inputTokens = Number((resp as any)?.usage?.input_tokens);
    const outputTokens = Number((resp as any)?.usage?.output_tokens);
    const total = (Number.isFinite(inputTokens) ? inputTokens : 0) + (Number.isFinite(outputTokens) ? outputTokens : 0);
    if (total > 0) trackUsageBestEffort(total);

    storeLearningsBestEffort(resp);

    return resp;
  } catch (err) {
    if (!isRateLimitOrQuotaError(err)) throw err;

    rotateKeyBestEffort();

    const client = getClaudeClient();
    const enriched = withMemoryInjected(params);
    const resp = await client.messages.create(enriched);

    const inputTokens = Number((resp as any)?.usage?.input_tokens);
    const outputTokens = Number((resp as any)?.usage?.output_tokens);
    const total = (Number.isFinite(inputTokens) ? inputTokens : 0) + (Number.isFinite(outputTokens) ? outputTokens : 0);
    if (total > 0) trackUsageBestEffort(total);

    storeLearningsBestEffort(resp);

    return resp;
  }
};





