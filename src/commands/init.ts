import { Command } from 'commander';
import inquirer from 'inquirer';
import chalk from 'chalk';
import { setConfigValue, getConfig } from '../utils/config';
import { logger } from '../utils/logger';

export const initCommand = new Command('init')
  .description('Initialize HECZ CLI with API keys and configuration')
  .action(async () => {
    logger.info('Setting up HECZ CLI...');

    const config = getConfig();
    const existing = {
      supabaseUrl: config.get('supabaseUrl'),
      supabaseKey: config.get('supabaseKey'),
      openaiApiKey: config.get('openaiApiKey'),
      anthropicApiKey: config.get('anthropicApiKey'),
      githubToken: config.get('githubToken'),
    };

    const answers = await inquirer.prompt([
      {
        type: 'input',
        name: 'supabaseUrl',
        message: 'Supabase URL:',
        default: existing.supabaseUrl || process.env.HECZ_SUPABASE_URL,
      },
      {
        type: 'password',
        name: 'supabaseKey',
        message: 'Supabase Anon Key:',
        default: existing.supabaseKey || process.env.HECZ_SUPABASE_KEY,
      },
      {
        type: 'password',
        name: 'openaiApiKey',
        message: 'OpenAI API Key:',
        default: existing.openaiApiKey || process.env.OPENAI_API_KEY,
      },
      {
        type: 'password',
        name: 'anthropicApiKey',
        message: 'Anthropic API Key:',
        default: existing.anthropicApiKey || process.env.ANTHROPIC_API_KEY,
      },
      {
        type: 'password',
        name: 'githubToken',
        message: 'GitHub Token (optional):',
        default: existing.githubToken || process.env.GITHUB_TOKEN,
      },
    ]);

    if (answers.supabaseUrl) setConfigValue('supabaseUrl', answers.supabaseUrl);
    if (answers.supabaseKey) setConfigValue('supabaseKey', answers.supabaseKey);
    if (answers.openaiApiKey) setConfigValue('openaiApiKey', answers.openaiApiKey);
    if (answers.anthropicApiKey) setConfigValue('anthropicApiKey', answers.anthropicApiKey);
    if (answers.githubToken) setConfigValue('githubToken', answers.githubToken);

    logger.success('Configuration saved!');
    console.log(chalk.gray(`Config location: ${config.path}`));
  });
