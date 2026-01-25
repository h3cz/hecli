import fs from 'fs';
import os from 'os';
import path from 'path';

export interface McpServer {
  name: string;
  /**
   * Command to launch (either a full string like "npx -y pkg" or a binary).
   *
   * If you provide a full string, it will be executed through the platform shell.
   */
  command: string;
  /** Optional args when using non-shell spawning. */
  args?: string[];
  /** Environment variables merged into process.env */
  env?: Record<string, string>;
}

export interface McpConfig {
  /** If true, local OpenAI calls can auto-inject MCP tools and execute tool calls. */
  autoInject?: boolean;
  servers: McpServer[];
}

const defaultConfig: McpConfig = {
  autoInject: false,
  servers: [],
};

export const getMcpConfigPath = (): string => {
  return path.join(os.homedir(), '.hecli', 'mcp.json');
};

const ensureDir = (dir: string): void => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
};

export const loadMcpConfig = (): McpConfig => {
  const cfgPath = getMcpConfigPath();
  try {
    if (!fs.existsSync(cfgPath)) return { ...defaultConfig };
    const raw = fs.readFileSync(cfgPath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<McpConfig>;

    const servers = Array.isArray(parsed.servers)
      ? parsed.servers
          .filter((s): s is McpServer => Boolean(s && typeof s.name === 'string' && typeof s.command === 'string'))
          .map((s) => ({
            name: s.name,
            command: s.command,
            args: Array.isArray(s.args) ? s.args.map(String) : undefined,
            env: s.env && typeof s.env === 'object' ? (s.env as Record<string, string>) : undefined,
          }))
      : [];

    return {
      autoInject: Boolean(parsed.autoInject),
      servers,
    };
  } catch {
    return { ...defaultConfig };
  }
};

export const saveMcpConfig = (cfg: McpConfig): void => {
  const cfgPath = getMcpConfigPath();
  ensureDir(path.dirname(cfgPath));
  const safe: McpConfig = {
    autoInject: Boolean(cfg.autoInject),
    servers: Array.isArray(cfg.servers) ? cfg.servers : [],
  };
  fs.writeFileSync(cfgPath, JSON.stringify(safe, null, 2) + '\n', 'utf-8');
};

export const upsertMcpServer = (server: McpServer): McpConfig => {
  const cfg = loadMcpConfig();
  const idx = cfg.servers.findIndex((s) => s.name === server.name);
  const next: McpConfig = { ...cfg, servers: [...cfg.servers] };
  if (idx >= 0) next.servers[idx] = server;
  else next.servers.push(server);
  saveMcpConfig(next);
  return next;
};

export const removeMcpServer = (name: string): McpConfig => {
  const cfg = loadMcpConfig();
  const next: McpConfig = {
    ...cfg,
    servers: cfg.servers.filter((s) => s.name !== name),
  };
  saveMcpConfig(next);
  return next;
};

export const resolveServerEnv = (server: McpServer): NodeJS.ProcessEnv => {
  return {
    ...process.env,
    ...(server.env ?? {}),
  };
};
