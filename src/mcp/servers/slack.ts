import type { McpServer } from '../config';

/**
 * Slack MCP servers typically require a bot token, e.g.
 * - SLACK_BOT_TOKEN
 */
export const slackServer = (): McpServer => ({
  name: 'slack',
  command: 'npx -y @anthropic/mcp-server-slack',
});
