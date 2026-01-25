import { Command } from 'commander';
import chalk from 'chalk';
import ora from 'ora';

import { McpClient } from '../mcp/client';
import { loadMcpConfig, removeMcpServer, type McpServer, upsertMcpServer } from '../mcp/config';
import { filesystemServer } from '../mcp/servers/filesystem';
import { githubServer } from '../mcp/servers/github';
import { postgresServer } from '../mcp/servers/postgres';
import { slackServer } from '../mcp/servers/slack';
import { logger } from '../utils/logger';

const presets: Record<string, () => McpServer> = {
  filesystem: filesystemServer,
  github: githubServer,
  postgres: postgresServer,
  slack: slackServer,
};

const parseEnvPairs = (pairs: string[] | undefined): Record<string, string> | undefined => {
  if (!pairs || pairs.length === 0) return undefined;
  const out: Record<string, string> = {};
  for (const p of pairs) {
    const idx = p.indexOf('=');
    if (idx <= 0) continue;
    const k = p.slice(0, idx);
    const v = p.slice(idx + 1);
    out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
};

const requireServer = (name: string): McpServer => {
  const cfg = loadMcpConfig();
  const s = cfg.servers.find((x) => x.name === name);
  if (!s) {
    throw new Error(`Server not configured: ${name}`);
  }
  return s;
};

export const mcpCommand = new Command('mcp')
  .description('Manage MCP (Model Context Protocol) servers and call their tools')
  .addHelpText(
    'after',
    [
      '',
      'Examples:',
      '  hecli mcp add filesystem --command "npx -y @anthropic/mcp-server-filesystem"',
      '  hecli mcp add-preset filesystem',
      '  hecli mcp list',
      '  hecli mcp tools filesystem',
      '  hecli mcp call filesystem read_file --json "{\\"path\\":\\"README.md\\"}"',
      '  hecli mcp remove filesystem',
      '',
    ].join('\n')
  );

mcpCommand
  .command('list')
  .description('List configured MCP servers')
  .action(() => {
    const cfg = loadMcpConfig();
    if (!cfg.servers.length) {
      console.log(chalk.gray('No MCP servers configured.'));
      console.log(
        chalk.gray('Add one with: hecli mcp add filesystem --command "npx -y @anthropic/mcp-server-filesystem"')
      );
      return;
    }

    console.log(chalk.cyan('Configured MCP servers:'));
    for (const s of cfg.servers) {
      console.log(`- ${chalk.green(s.name)}  ${chalk.gray(s.command)}${s.args?.length ? ' ' + s.args.join(' ') : ''}`);
    }
  });

mcpCommand
  .command('add')
  .description('Add or update an MCP server')
  .argument('<name>', 'Server name')
  .requiredOption('--command <command>', 'Command to run (ex: npx -y @anthropic/mcp-server-filesystem)')
  .option('--args <args...>', 'Arguments (when not using a full command string)')
  .option('--env <pairs...>', 'Environment variable pairs KEY=VALUE')
  .action((name: string, options: { command: string; args?: string[]; env?: string[] }) => {
    const env = parseEnvPairs(options.env);

    const server: McpServer = {
      name,
      command: String(options.command),
      args: options.args?.map(String),
      env,
    };

    upsertMcpServer(server);
    logger.success(`Saved MCP server: ${name}`);
  });

mcpCommand
  .command('add-preset')
  .description('Add a preconfigured MCP server preset')
  .argument('<preset>', 'filesystem | github | postgres | slack')
  .option('--env <pairs...>', 'Environment variable pairs KEY=VALUE')
  .action((preset: string, options: { env?: string[] }) => {
    const f = presets[preset];
    if (!f) {
      logger.error(`Unknown preset: ${preset}`);
      process.exit(1);
    }

    const env = parseEnvPairs(options.env);
    const server = f();
    const merged: McpServer = {
      ...server,
      env: { ...(server.env ?? {}), ...(env ?? {}) },
    };

    upsertMcpServer(merged);
    logger.success(`Saved MCP preset server: ${preset}`);
  });

mcpCommand
  .command('remove')
  .description('Remove a configured MCP server')
  .argument('<server>', 'Server name')
  .action((server: string) => {
    removeMcpServer(server);
    logger.success(`Removed MCP server: ${server}`);
  });

mcpCommand
  .command('tools')
  .description('List tools from a server')
  .argument('<server>', 'Server name')
  .action(async (server: string) => {
    const cfg = loadMcpConfig();
    const s = cfg.servers.find((x) => x.name === server);
    if (!s) {
      logger.error(`Server not configured: ${server}`);
      process.exit(1);
    }

    const spinner = ora(`Connecting to ${server}...`).start();
    const client = new McpClient(cfg);

    try {
      await client.connect(s);
      spinner.text = 'Listing tools...';
      const tools = await client.listTools(server);
      spinner.stop();

      if (!tools.length) {
        console.log(chalk.gray('No tools reported by server.'));
        return;
      }

      console.log(chalk.cyan(`Tools (${server}):`));
      for (const t of tools) {
        console.log(`- ${chalk.green(t.name)}${t.description ? chalk.gray(' — ' + t.description) : ''}`);
      }
    } catch (e) {
      spinner.fail('Failed to list tools');
      logger.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    } finally {
      client.disconnect(server);
    }
  });

mcpCommand
  .command('call')
  .description('Call a tool')
  .argument('<server>', 'Server name')
  .argument('<tool>', 'Tool name')
  .option('--json <json>', 'JSON string arguments')
  .action(async (server: string, tool: string, options: { json?: string }) => {
    const cfg = loadMcpConfig();
    const s = cfg.servers.find((x) => x.name === server);
    if (!s) {
      logger.error(`Server not configured: ${server}`);
      process.exit(1);
    }

    let args: unknown = undefined;
    if (options.json) {
      try {
        args = JSON.parse(String(options.json));
      } catch {
        logger.error('Invalid --json payload (must be valid JSON)');
        process.exit(1);
      }
    }

    const spinner = ora(`Calling ${server}.${tool}...`).start();
    const client = new McpClient(cfg);

    try {
      await client.connect(s);
      const res = await client.callTool(server, tool, args);
      spinner.stop();
      console.log(JSON.stringify(res, null, 2));
    } catch (e) {
      spinner.fail('Tool call failed');
      logger.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    } finally {
      client.disconnect(server);
    }
  });

mcpCommand
  .command('resources')
  .description('List resources from a server')
  .argument('<server>', 'Server name')
  .action(async (server: string) => {
    const cfg = loadMcpConfig();
    const s = cfg.servers.find((x) => x.name === server);
    if (!s) {
      logger.error(`Server not configured: ${server}`);
      process.exit(1);
    }

    const spinner = ora(`Connecting to ${server}...`).start();
    const client = new McpClient(cfg);

    try {
      await client.connect(s);
      spinner.text = 'Listing resources...';
      const resources = await client.listResources(server);
      spinner.stop();

      if (!resources.length) {
        console.log(chalk.gray('No resources reported by server.'));
        return;
      }

      console.log(chalk.cyan(`Resources (${server}):`));
      for (const r of resources) {
        console.log(`- ${chalk.green(r.uri)}${r.name ? chalk.gray(' — ' + r.name) : ''}`);
      }
    } catch (e) {
      spinner.fail('Failed to list resources');
      logger.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    } finally {
      client.disconnect(server);
    }
  });

mcpCommand
  .command('read')
  .description('Read a resource by URI')
  .argument('<server>', 'Server name')
  .argument('<uri>', 'Resource URI')
  .action(async (server: string, uri: string) => {
    const cfg = loadMcpConfig();
    const s = cfg.servers.find((x) => x.name === server);
    if (!s) {
      logger.error(`Server not configured: ${server}`);
      process.exit(1);
    }

    const spinner = ora(`Reading ${uri}...`).start();
    const client = new McpClient(cfg);

    try {
      await client.connect(s);
      const res = await client.readResource(server, uri);
      spinner.stop();
      console.log(JSON.stringify(res, null, 2));
    } catch (e) {
      spinner.fail('Failed to read resource');
      logger.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    } finally {
      client.disconnect(server);
    }
  });

// Keep for future expansion (autoInject toggle, etc.)
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const _unused = requireServer;
