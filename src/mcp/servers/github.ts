import type { McpServer } from '../config';

/**
 * Note: many MCP GitHub servers require a token.
 * Provide it via `env` (ex: { GITHUB_TOKEN: "..." }).
 */
export const githubServer = (): McpServer => ({
  name: 'github',
  command: 'npx -y @anthropic/mcp-server-github',
});
