import OpenAI from 'openai';

import { apiKeyManager, tryUnlockFromEnv } from '../config/api-keys';
import { getConfig } from '../utils/config';
import { extractAndStoreLearnings, injectMemoriesIntoText } from '../plugins/builtin/memory/memory-hooks';
import { loadMcpConfig } from '../mcp/config';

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

const memoryEnabled = (): boolean => {
  const v = process.env.HECLI_MEMORY;
  if (v == null) return true;
  return !/^0|false|off$/i.test(String(v));
};

const withMemoryInjected = (params: ChatCreateParams): ChatCreateParams => {
  if (!memoryEnabled()) return params;
  if ((params as any)?.stream) return params;
  const messages: any[] = Array.isArray((params as any)?.messages) ? ([...(params as any).messages] as any[]) : [];
  const idx = messages.findIndex((m) => m?.role === 'user' && typeof m?.content === 'string');
  if (idx < 0) return params;
  const content = String(messages[idx].content);
  messages[idx] = { ...messages[idx], content: injectMemoriesIntoText(content, { query: content, context: 'project', max: 6 }) };
  return { ...(params as any), messages } as ChatCreateParams;
};

const storeLearningsBestEffort = (resp: any): void => {
  if (!memoryEnabled()) return;
  try {
    const content = String(resp?.choices?.[0]?.message?.content ?? '');
    if (!content) return;
    extractAndStoreLearnings(content, { context: 'project' });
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

    // Auto-inject MCP tools (best-effort) for non-streamed calls.
    // This lets local agents/commands benefit from MCP without rewriting call sites.
    const mcpCfg = loadMcpConfig();
    const shouldInject = Boolean(mcpCfg.autoInject) && !(params as any)?.stream && !(params as any)?.tools;
    if (shouldInject) {
      try {
        const { runOpenAiChatWithMcp } = await import('../mcp/runner');
        const baseParams = withMemoryInjected({ ...(params as any), stream: false });
        const result = await runOpenAiChatWithMcp({
          create: (p) => client.chat.completions.create(withMemoryInjected(p)),
          baseParams,
        });
        const resp = result.raw as any;
        const tokens = Number((resp as any)?.usage?.total_tokens);
        if (Number.isFinite(tokens) && tokens > 0) trackUsageBestEffort(tokens);
        storeLearningsBestEffort(resp);
        return resp;
      } catch {
        // fall back to normal completion
      }
    }

    const enriched = withMemoryInjected(params);
    const resp = await client.chat.completions.create(enriched);

    const tokens = Number((resp as any)?.usage?.total_tokens);
    if (Number.isFinite(tokens) && tokens > 0) trackUsageBestEffort(tokens);

    storeLearningsBestEffort(resp);

    return resp;
  } catch (err) {
    if (!isRateLimitOrQuotaError(err)) throw err;

    rotateKeyBestEffort();

    // retry once with new key (if rotation happened)
    const client = getOpenAiClient();
    const enriched = withMemoryInjected(params);
    const resp = await client.chat.completions.create(enriched);

    const tokens = Number((resp as any)?.usage?.total_tokens);
    if (Number.isFinite(tokens) && tokens > 0) trackUsageBestEffort(tokens);

    storeLearningsBestEffort(resp);

    return resp;
  }
};

