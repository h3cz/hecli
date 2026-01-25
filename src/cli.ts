#!/usr/bin/env node
import { Command } from 'commander';
import chalk from 'chalk';
import boxen from 'boxen';

import { taskCommand } from './commands/task';
import { workCommand } from './commands/work';
import { validateCommand } from './commands/validate';
import { statusCommand } from './commands/status';
import { budgetCommand } from './commands/budget';
import { assignCommand } from './commands/assign';
import { initCommand } from './commands/init';
import { listCommand } from './commands/list';
import { analyticsCommand } from './commands/analytics';
import { deployCommand } from './commands/deploy';
import { configCommand } from './commands/config';
import { syncCommand } from './commands/sync';
import { prCommand } from './commands/pr';
import { prReviewCommand } from './commands/pr-review';
import { timeCommand } from './commands/time';
import { parallelCommand } from './commands/parallel';
import { dashboardCommand } from './commands/dashboard';
import { keysCommand } from './commands/keys';
import { spawnCommand } from './commands/spawn';
import { sessionsCommand } from './commands/sessions';
import { oncallCommand } from './commands/oncall';
import { dedupeCommand } from './commands/dedupe';
import { issuesCommand } from './commands/issues';
import { ralphCommand } from './commands/ralph';
import { designCommand } from './commands/design';
// Git workflow
import { commitCommand } from './commands/commit';
import { shipPrCommand } from './commands/commit-push-pr';
import { cleanBranchesCommand } from './commands/clean-branches';
import { featureDevCommand } from './commands/feature-dev';
import { pluginCommand } from './commands/plugin';
import { mcpCommand } from './commands/mcp';
import { hookifyCommand } from './commands/hookify';

// Builtin plugins (commands)
import { securityCommand } from './plugins/builtin/security/commands/security-scan';
import { memoryCommand } from './plugins/builtin/memory/commands/memory';

import { gradients, toneToBorderColor, boxStyles, palette } from './ui/theme';
import { createSpinner } from './ui/spinners';
import { getConfigValue, getConfig } from './utils/config';
import { runWelcomeIfNeeded } from './ui/welcome';

import fs from 'fs';
import path from 'path';

type PackageMeta = { version: string };

const getPackageMeta = (): PackageMeta => {
  // Works for both src and dist: dist/cli.js -> ../package.json
  const possible = [path.join(__dirname, '../package.json'), path.join(process.cwd(), 'package.json')];

  for (const p of possible) {
    try {
      const raw = fs.readFileSync(p, 'utf-8');
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && 'version' in parsed) {
        const v = (parsed as any).version;
        if (typeof v === 'string' && v) return { version: v };
      }
    } catch {
      // ignore
    }
  }

  return { version: '0.0.0' };
};

const getChangelogUrl = (version: string) => `https://github.com/heczdev/hecli/releases/tag/v${version}`;

const BANNER_ASCII = `
██╗  ██╗███████╗ ██████╗██╗     ██╗
██║  ██║██╔════╝██╔════╝██║     ██║
███████║█████╗  ██║     ██║     ██║
██╔══██║██╔══╝  ██║     ██║     ██║
██║  ██║███████╗╚██████╗███████╗██║
╚═╝  ╚═╝╚══════╝ ╚═════╝╚══════╝╚═╝
`.trim();

const isFirstRunLikely = () => {
  // Heuristic: if no core config is set, it's probably a first run.
  const hasSupabase = Boolean(getConfigValue('supabaseUrl')) && Boolean(getConfigValue('supabaseKey'));
  const hasProvider = Boolean(getConfigValue('openaiApiKey')) || Boolean(getConfigValue('anthropicApiKey'));
  return !hasSupabase && !hasProvider;
};

let didBanner = false;

const renderBanner = (frame: number) => {
  const modes = [gradients.atlas, gradients.pastel, gradients.ocean, gradients.teen];
  const g = modes[frame % modes.length];
  return g(BANNER_ASCII);
};

const runStartupSequence = async () => {
  if (didBanner) return;
  didBanner = true;

  // Respect non-interactive contexts.
  const tty = Boolean(process.stdout.isTTY);

  // First-run welcome (interactive only)
  try {
    await runWelcomeIfNeeded();
  } catch {
    // best-effort; never block CLI
  }

  const spinner = createSpinner('Booting hecli…', 'startup').start();
  if (tty) {
    // Tiny shimmer effect: swap the banner a few times.
    for (let i = 0; i < 3; i++) {
      spinner.text = `Booting hecli…`; // keep spinner stable
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => setTimeout(r, 120));
    }
  } else {
    await new Promise((r) => setTimeout(r, 120));
  }
  spinner.stop();

  const banner = tty ? renderBanner(Date.now()) : BANNER_ASCII;
  console.log(banner);

  const { version } = getPackageMeta();

  // Version check: show "what's new" link once per version.
  try {
    const cfg = getConfig();
    const last = cfg.get('lastSeenVersion');
    if (tty && last !== version) {
      cfg.set('lastSeenVersion', version);
      console.log(
        boxen(
          `${chalk.white.bold('What\'s new in')} ${chalk.cyan(`v${version}`)}\n` +
            `${chalk.cyan.underline(getChangelogUrl(version))}`,
          {
            padding: { top: 0, bottom: 0, left: 1, right: 1 },
            margin: { top: 0, bottom: 1, left: 0, right: 0 },
            borderStyle: boxStyles.rounded,
            borderColor: toneToBorderColor('info'),
          }
        )
      );
    }
  } catch {
    // ignore
  }

  const title = `${chalk.white.bold('hecli')} ${chalk.gray(`v${version}`)}`;
  const meta = [
    `${palette.fg.muted('Changelog:')} ${chalk.cyan.underline(getChangelogUrl(version))}`,
    `${palette.fg.muted('Docs:')} ${chalk.cyan.underline('https://github.com/heczdev/hecli')}`,
  ].join('\n');

  const tips = isFirstRunLikely()
    ? [
        '',
        chalk.white.bold('Quick tips (first run):'),
        `  • ${chalk.cyan('hecli init')} — create a project + connect providers`,
        `  • ${chalk.cyan('hecli config')} — set keys (Supabase/OpenAI/Anthropic)`,
        `  • ${chalk.cyan('hecli status')} — view tasks + budget dashboard`,
      ].join('\n')
    : '';

  console.log(
    boxen([title, meta, tips].filter(Boolean).join('\n'), {
      padding: { top: 0, bottom: 0, left: 1, right: 1 },
      margin: { top: 0, bottom: 1, left: 0, right: 0 },
      borderStyle: boxStyles.rounded,
      borderColor: toneToBorderColor('accent'),
    })
  );
};

const program = new Command();

program
  .name('hecli')
  .description('AI-powered parallel agent orchestration + git workflow helpers')
  .version(getPackageMeta().version)
  .addHelpText(
    'beforeAll',
    [
      chalk.cyan.bold('Usage:'),
      `  ${chalk.white('hecli')} ${chalk.gray('<command>')} ${chalk.gray('[options]')}`,
      '',
      chalk.cyan.bold('Examples:'),
      `  ${chalk.white('hecli')} ${chalk.cyan('work')} TASK-42`,
      `  ${chalk.white('hecli')} ${chalk.cyan('commit')}`,
      `  ${chalk.white('hecli')} ${chalk.cyan('ship-pr')} ${chalk.gray('--draft')}`,
      `  ${chalk.white('hecli')} ${chalk.cyan('clean-branches')}`,
      '',
      chalk.cyan.bold('Groups:'),
      `  ${chalk.white('git')}      commit, ship-pr, clean-branches, pr`,
      `  ${chalk.white('ai')}       work, task, validate, spawn, parallel, feature-dev`,
      `  ${chalk.white('plugins')}  plugin`,
      `  ${chalk.white('ez')}       ez explain|review|fix|ship`,
      `  ${chalk.white('config')}   init, config, keys`,
    ].join('\n') + '\n\n'
  )
  .hook('preAction', async () => {
    await runStartupSequence();
  });

// Commands
// AI / orchestration
program.addCommand(taskCommand);
program.addCommand(workCommand);
program.addCommand(validateCommand);
program.addCommand(statusCommand);
program.addCommand(budgetCommand);
program.addCommand(assignCommand);
program.addCommand(parallelCommand);
program.addCommand(spawnCommand);
program.addCommand(sessionsCommand);
program.addCommand(dashboardCommand);
program.addCommand(issuesCommand);
program.addCommand(oncallCommand);
program.addCommand(dedupeCommand);
program.addCommand(ralphCommand);
program.addCommand(designCommand);

// Project / config
program.addCommand(initCommand);
program.addCommand(configCommand);
program.addCommand(keysCommand);
program.addCommand(listCommand);
program.addCommand(analyticsCommand);
program.addCommand(syncCommand);
program.addCommand(timeCommand);
program.addCommand(deployCommand);

// Git workflow
program.addCommand(commitCommand);
program.addCommand(shipPrCommand);
program.addCommand(cleanBranchesCommand);
program.addCommand(prCommand);
program.addCommand(prReviewCommand);
program.addCommand(featureDevCommand);
program.addCommand(pluginCommand);
program.addCommand(mcpCommand);
program.addCommand(hookifyCommand);

// Builtin plugin commands
program.addCommand(securityCommand);
program.addCommand(memoryCommand);

program.parse();










