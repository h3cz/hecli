import type OpenAI from 'openai';

import { McpClient } from './client';
import { loadMcpConfig } from './config';
import { parseOpenAiToolName, toOpenAiTools } from './openai';

export type ChatCreateParams = Parameters<OpenAI['chat']['completions']['create']>[0];
export type ChatCreateResult = Awaited<ReturnType<OpenAI['chat']['completions']['create']>>;

type ChatMessage = NonNullable<ChatCreateParams['messages']>[number];

type CreateFn = (params: ChatCreateParams) => Promise<ChatCreateResult>;

export interface McpInjectedChatResult {
  /** Latest assistant message content (if any). */
  content: string;
  /** Messages including tool calls + tool results that led to the final answer. */
  messages: ChatMessage[];
  /** Raw last completion response (best-effort). */
  raw?: ChatCreateResult;
}

const extractText = (resp: any): string => {
  return String(resp?.choices?.[0]?.message?.content ?? '').trim();
};

/**
 * Runs an OpenAI chat completion while exposing MCP tools as function tools.
 *
 * IMPORTANT: This module intentionally does NOT import `../integrations/gpt` to avoid circular deps.
 * Callers must pass a `create` function that makes the actual OpenAI API call.
 */
export const runOpenAiChatWithMcp = async (params: {
  create: CreateFn;
  baseParams: ChatCreateParams;
  maxToolSteps?: number;
}): Promise<McpInjectedChatResult> => {
  const cfg = loadMcpConfig();
  if (!cfg.servers.length) {
    const resp = await params.create({ ...(params.baseParams as any), stream: false });
    return { content: extractText(resp), messages: (params.baseParams.messages ?? []) as any, raw: resp };
  }

  const client = new McpClient(cfg);
  const conns = await Promise.all(cfg.servers.map((s) => client.connect(s)));

  try {
    const allTools: Array<{ server: string; tool: any }> = [];
    for (const c of conns) {
      const tools = await client.listTools(c.name);
      for (const t of tools) allTools.push({ server: c.name, tool: t });
    }

    const openAiTools = toOpenAiTools(allTools);
    const messages: ChatMessage[] = [...(((params.baseParams.messages ?? []) as any) ?? [])];

    const maxSteps = Math.max(1, Math.min(20, params.maxToolSteps ?? 8));

    for (let step = 0; step < maxSteps; step++) {
      const resp = await params.create({
        ...(params.baseParams as any),
        messages: messages as any,
        tools: openAiTools as any,
        stream: false,
      });

      const msg = (resp as any)?.choices?.[0]?.message;
      const toolCalls = msg?.tool_calls;

      // No tool calls => final answer.
      if (!Array.isArray(toolCalls) || toolCalls.length === 0) {
        return { content: String(msg?.content ?? '').trim(), messages, raw: resp };
      }

      // Append assistant tool call message.
      messages.push({
        role: 'assistant',
        content: msg?.content ?? null,
        tool_calls: toolCalls,
      } as any);

      // Execute tool calls.
      for (const call of toolCalls) {
        const fn = call?.function;
        const name = String(fn?.name ?? '');
        const parsed = parseOpenAiToolName(name);

        if (!parsed) {
          messages.push({
            role: 'tool',
            tool_call_id: call.id,
            content: JSON.stringify({ error: `Unknown tool name: ${name}` }),
          } as any);
          continue;
        }

        let args: unknown = undefined;
        try {
          args = fn?.arguments ? JSON.parse(String(fn.arguments)) : undefined;
        } catch {
          args = fn?.arguments;
        }

        const result = await client.callTool(parsed.server, parsed.tool, args);

        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(result),
        } as any);
      }
    }

    // If we hit max steps, do a final completion with the accumulated messages.
    const finalResp = await params.create({
      ...(params.baseParams as any),
      messages: messages as any,
      stream: false,
    });

    return { content: extractText(finalResp), messages, raw: finalResp };
  } finally {
    for (const s of cfg.servers) client.disconnect(s.name);
  }
};
