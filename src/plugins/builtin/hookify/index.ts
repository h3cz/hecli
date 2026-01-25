import type { Plugin } from '../../loader';

/**
 * Built-in plugin metadata for Hookify.
 *
 * Note: hecli's plugin runtime currently loads JSON-based plugins from ~/.hecli/plugins.
 * This file exists so Hookify can evolve into a first-class plugin when commands/skills
 * are supported.
 */
export const hookifyPlugin: Plugin = {
  name: 'hookify',
  version: '0.1.0',
  description: 'Install and run AI-powered git hooks (pre-commit, commit-msg, pre-push, etc.)',
};
