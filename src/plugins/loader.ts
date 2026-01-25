import fs from 'fs';
import path from 'path';

import type { Command } from 'commander';

import type { Agent as PluginAgent } from './agents';
import type { Hook, HookEvent } from './hooks';
import { getConfig } from '../utils/config';

/**
 * Placeholder for future expansion.
 *
 * Claude Code-style "skills" often map to higher-level capabilities
 * or toolsets. We keep it intentionally minimal until the core runtime
 * defines how skills are executed.
 */
export interface Skill {
  name: string;
  description?: string;
}

export interface Plugin {
  name: string;
  version: string;
  description: string;
  commands?: Command[];
  agents?: PluginAgent[];
  hooks?: Hook[];
  skills?: Skill[];
}

interface PluginManifestV1 {
  name: string;
  version: string;
  description: string;
  // Optional relative paths (future use)
  commandsDir?: string;
  agentsDir?: string;
  hooksDir?: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object';

const readJsonFile = (filePath: string): unknown => {
  const raw = fs.readFileSync(filePath, 'utf-8');
  return JSON.parse(raw) as unknown;
};

const safeReadDir = (dir: string): string[] => {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
};

const HOOK_EVENTS: HookEvent[] = [
  'pre-command',
  'post-command',
  'pre-file-write',
  'post-file-write',
  'bash-command',
  'session-start',
  'session-end',
];

const isHookEvent = (event: string): event is HookEvent => HOOK_EVENTS.includes(event as HookEvent);

const parseHookJson = (data: unknown): Hook | null => {
  if (!isRecord(data)) return null;
  const name = data.name;
  const event = data.event;
  const action = data.action;

  if (typeof name !== 'string' || !name) return null;
  if (typeof event !== 'string' || !isHookEvent(event)) return null;
  if (action !== 'warn' && action !== 'block' && action !== 'transform' && action !== 'notify') return null;

  const message = typeof data.message === 'string' ? data.message : undefined;

  let pattern: RegExp | undefined;
  if (typeof data.pattern === 'string' && data.pattern.length) {
    try {
      pattern = new RegExp(data.pattern);
    } catch {
      pattern = undefined;
    }
  }

  return {
    name,
    event,
    action,
    message,
    pattern,
  };
};

const parseAgentJson = (data: unknown): PluginAgent | null => {
  if (!isRecord(data)) return null;
  const name = data.name;
  const description = data.description;
  const systemPrompt = data.systemPrompt;

  if (typeof name !== 'string' || !name) return null;
  if (typeof description !== 'string') return null;
  if (typeof systemPrompt !== 'string') return null;

  const triggers = Array.isArray(data.triggers) ? data.triggers.filter((t) => typeof t === 'string') : undefined;
  const model = typeof data.model === 'string' ? data.model : undefined;

  return { name, description, systemPrompt, triggers, model };
};

export class PluginLoader {
  private loaded: Map<string, Plugin> = new Map();
  private enabled: Set<string> = new Set();

  constructor() {
    const cfg = getConfig();
    const disabled = cfg.get('disabledPlugins') as unknown;
    const disabledSet = new Set<string>(Array.isArray(disabled) ? disabled.filter((x) => typeof x === 'string') : []);
    this.enabled = new Set<string>();

    // enabled is computed lazily at load time as (loaded - disabled)
    // but we keep disabled in config.
    // This set will be filled by `loadFromDirectory`.
    this.disabledPlugins = disabledSet;
  }

  private disabledPlugins: Set<string>;

  loadFromDirectory(dirPath: string): Plugin[] {
    const abs = path.resolve(dirPath);
    const entries = safeReadDir(abs);

    const plugins: Plugin[] = [];

    for (const entry of entries) {
      const pluginDir = path.join(abs, entry);
      const stat = fs.existsSync(pluginDir) ? fs.statSync(pluginDir) : null;
      if (!stat || !stat.isDirectory()) continue;

      try {
        const plugin = this.loadPlugin(pluginDir);
        plugins.push(plugin);

        this.loaded.set(plugin.name, plugin);
        if (!this.disabledPlugins.has(plugin.name)) {
          this.enabled.add(plugin.name);
        }
      } catch {
        // ignore invalid plugin
      }
    }

    return plugins;
  }

  loadPlugin(pluginPath: string): Plugin {
    const abs = path.resolve(pluginPath);
    const manifestPath = path.join(abs, '.hecli-plugin', 'plugin.json');

    if (!fs.existsSync(manifestPath)) {
      throw new Error(`Missing plugin manifest: ${manifestPath}`);
    }

    const raw = readJsonFile(manifestPath);
    if (!isRecord(raw)) throw new Error('Invalid plugin manifest');

    const name = raw.name;
    const version = raw.version;
    const description = raw.description;

    if (typeof name !== 'string' || !name) throw new Error('Invalid plugin name');
    if (typeof version !== 'string' || !version) throw new Error('Invalid plugin version');
    if (typeof description !== 'string') throw new Error('Invalid plugin description');

    const manifest: PluginManifestV1 = {
      name,
      version,
      description,
      commandsDir: typeof raw.commandsDir === 'string' ? raw.commandsDir : undefined,
      agentsDir: typeof raw.agentsDir === 'string' ? raw.agentsDir : undefined,
      hooksDir: typeof raw.hooksDir === 'string' ? raw.hooksDir : undefined,
    };

    const agentsDir = path.join(abs, manifest.agentsDir ?? 'agents');
    const hooksDir = path.join(abs, manifest.hooksDir ?? 'hooks');

    const agents: PluginAgent[] = [];
    for (const file of safeReadDir(agentsDir)) {
      if (!file.endsWith('.json')) continue;
      try {
        const agent = parseAgentJson(readJsonFile(path.join(agentsDir, file)));
        if (agent) agents.push(agent);
      } catch {
        // ignore
      }
    }

    const hooks: Hook[] = [];
    for (const file of safeReadDir(hooksDir)) {
      if (!file.endsWith('.json')) continue;
      try {
        const hook = parseHookJson(readJsonFile(path.join(hooksDir, file)));
        if (hook) hooks.push(hook);
      } catch {
        // ignore
      }
    }

    // For now, we only support JSON-defined agents/hooks.
    // Commands/skills will be wired once the core runtime defines an execution API.
    const plugin: Plugin = {
      name: manifest.name,
      version: manifest.version,
      description: manifest.description,
      agents: agents.length ? agents : undefined,
      hooks: hooks.length ? hooks : undefined,
    };

    return plugin;
  }

  getLoadedPlugins(): Plugin[] {
    return [...this.loaded.values()];
  }

  isEnabled(name: string): boolean {
    return this.enabled.has(name);
  }

  enablePlugin(name: string): void {
    this.disabledPlugins.delete(name);
    this.enabled.add(name);
    const cfg = getConfig();
    cfg.set('disabledPlugins', [...this.disabledPlugins]);
  }

  disablePlugin(name: string): void {
    this.disabledPlugins.add(name);
    this.enabled.delete(name);
    const cfg = getConfig();
    cfg.set('disabledPlugins', [...this.disabledPlugins]);
  }
}
