import chalk from 'chalk';
import boxen from 'boxen';
import inquirer from 'inquirer';

import { getConfig, setConfigValue } from '../utils/config';
import { gradients, boxStyles, palette, toneToBorderColor } from './theme';

const WELCOME_ASCII = `
 _            _ _
| |__   ___  | (_)
| '_ \\ / _ \\ | | |
| | | |  __/ | | |
|_| |_|\\___| |_|_|
`.trim();

export const runWelcomeIfNeeded = async (): Promise<void> => {
  const tty = Boolean(process.stdout.isTTY);
  if (!tty) return;

  const cfg = getConfig();
  if (cfg.get('hasSeenWelcome') === 'true') return;

  // Mark immediately to avoid loops if the wizard errors.
  setConfigValue('hasSeenWelcome', 'true');

  console.log(gradients.teen(WELCOME_ASCII));

  console.log(
    boxen(
      [
        `${chalk.white.bold('Welcome to hecli')} — your AI-powered dev workflow copilot.`,
        '',
        `${chalk.cyan('Highlights:')}`,
        `  • ${chalk.white('Parallel agents')} for complex tasks`,
        `  • ${chalk.white('EZ commands')} for quick explain/review/ship`,
        `  • ${chalk.white('Git workflow')} helpers: commit, ship-pr, clean-branches`,
        '',
        `${palette.fg.muted('Docs:')} ${chalk.cyan.underline('https://github.com/heczdev/hecli')}`,
      ].join('\n'),
      {
        padding: 1,
        margin: { top: 0, bottom: 1, left: 0, right: 0 },
        borderStyle: boxStyles.rounded,
        borderColor: toneToBorderColor('accent'),
      }
    )
  );

  const ans = await inquirer.prompt([
    {
      type: 'confirm',
      name: 'setup',
      message: 'Run quick setup now (API keys)?',
      default: false,
    },
  ]);

  if (!ans.setup) {
    console.log(palette.fg.muted('Tip: run `hecli init` anytime to configure providers.'));
    return;
  }

  const existing = {
    supabaseUrl: cfg.get('supabaseUrl'),
    supabaseKey: cfg.get('supabaseKey'),
    openaiApiKey: cfg.get('openaiApiKey'),
    anthropicApiKey: cfg.get('anthropicApiKey'),
    githubToken: cfg.get('githubToken'),
  };

  const answers = await inquirer.prompt([
    {
      type: 'input',
      name: 'supabaseUrl',
      message: 'Supabase URL (optional):',
      default: existing.supabaseUrl || process.env.HECZ_SUPABASE_URL,
    },
    {
      type: 'password',
      name: 'supabaseKey',
      message: 'Supabase Anon Key (optional):',
      default: existing.supabaseKey || process.env.HECZ_SUPABASE_KEY,
    },
    {
      type: 'password',
      name: 'openaiApiKey',
      message: 'OpenAI API key (optional):',
      default: existing.openaiApiKey || process.env.OPENAI_API_KEY,
    },
    {
      type: 'password',
      name: 'anthropicApiKey',
      message: 'Anthropic API key (optional):',
      default: existing.anthropicApiKey || process.env.ANTHROPIC_API_KEY,
    },
    {
      type: 'password',
      name: 'githubToken',
      message: 'GitHub token (optional, for ship-pr):',
      default: existing.githubToken || process.env.GITHUB_TOKEN,
    },
  ]);

  if (answers.supabaseUrl) setConfigValue('supabaseUrl', answers.supabaseUrl);
  if (answers.supabaseKey) setConfigValue('supabaseKey', answers.supabaseKey);
  if (answers.openaiApiKey) setConfigValue('openaiApiKey', answers.openaiApiKey);
  if (answers.anthropicApiKey) setConfigValue('anthropicApiKey', answers.anthropicApiKey);
  if (answers.githubToken) setConfigValue('githubToken', answers.githubToken);

  console.log(chalk.green('✔ Setup saved.'));
}
