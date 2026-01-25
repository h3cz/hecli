import type { McpServer } from '../config';

export const filesystemServer = (): McpServer => ({
  name: 'filesystem',
  command: 'npx -y @anthropic/mcp-server-filesystem',
});
