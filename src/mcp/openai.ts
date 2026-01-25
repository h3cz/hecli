import type OpenAI from 'openai';

import type { Tool as McpTool } from './types';

export type OpenAiTool = NonNullable<
  Parameters<OpenAI['chat']['completions']['create']>[0]['tools']
>[number];

/**
 * Best-effort conversion from MCP tool metadata to OpenAI tool definitions.
 *
 * MCP servers provide JSON schema via `inputSchema` for many tools.
 */
export const toOpenAiTools = (tools: Array<{ server: string; tool: McpTool }>): OpenAiTool[] => {
  return tools.map(({ server, tool }) => {
    const name = `${server}__${tool.name}`;

    return {
      type: 'function',
      function: {
        name,
        description: tool.description ? `[${server}] ${tool.description}` : `[${server}] ${tool.name}`,
        // OpenAI expects a JSON schema object here.
        parameters:
          tool.inputSchema && typeof tool.inputSchema === 'object'
            ? (tool.inputSchema as Record<string, unknown>)
            : {
                type: 'object',
                additionalProperties: true,
              },
      },
    };
  });
};

export const parseOpenAiToolName = (name: string): { server: string; tool: string } | null => {
  const idx = name.indexOf('__');
  if (idx <= 0) return null;
  const server = name.slice(0, idx);
  const tool = name.slice(idx + 2);
  if (!server || !tool) return null;
  return { server, tool };
};
