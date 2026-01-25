import type { McpServer } from '../config';

/**
 * Postgres MCP servers typically require connection env vars, e.g.
 * - DATABASE_URL
 */
export const postgresServer = (): McpServer => ({
  name: 'postgres',
  command: 'npx -y @anthropic/mcp-server-postgres',
});
