import { Command } from 'commander';
import inquirer from 'inquirer';
import chalk from 'chalk';
import { execSync } from 'child_process';

import { logger } from '../utils/logger';

const run = (cmd: string): string => {
  return execSync(cmd, {
    stdio: 'pipe',
    encoding: 'utf-8',
    maxBuffer: 5 * 1024 * 1024,
  }).trim();
};

const getCurrentBranch = (): string => {
  try {
    return run('git branch --show-current');
  } catch {
    return '';
  }
};

const getDefaultBaseBranch = (): string => {
  try {
    const headRef = run('git symbolic-ref refs/remotes/origin/HEAD');
    const m = headRef.match(/refs\/remotes\/origin\/(.+)$/);
    if (m?.[1]) return m[1];
  } catch {
    // ignore
  }
  return 'main';
};

const protectedBranches = new Set(['main', 'master', 'develop', 'dev']);

export const cleanBranchesCommand = new Command('clean-branches')
  .description('Remove local branches that are merged or whose upstream is gone')
  .option('--yes', 'Skip confirmation prompts')
  .addHelpText('after', `\nExamples:\n  $ hecli clean-branches\n`)
  .action(async (options: { yes?: boolean }) => {
    try {
      run('git rev-parse --is-inside-work-tree');
    } catch {
      logger.error('Not a git repository (or git not available).');
      process.exit(1);
    }

    logger.step('Fetching + pruning remotes');
    execSync('git fetch -p', { stdio: 'inherit' });

    const base = getDefaultBaseBranch();
    const current = getCurrentBranch();

    let merged: string[] = [];
    try {
      const out = run(`git branch --merged origin/${base}`);
      merged = out
        .split(/\r?\n/)
        .map((l) => l.replace(/^\*\s+/, '').trim())
        .filter(Boolean);
    } catch {
      merged = [];
    }

    merged = merged.filter((b) => b !== current && !protectedBranches.has(b));

    let gone: string[] = [];
    try {
      const out = run('git branch -vv');
      gone = out
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => /: gone\]/.test(l))
        .map((l) => l.replace(/^\*\s+/, '').split(/\s+/)[0])
        .filter(Boolean);
    } catch {
      gone = [];
    }

    gone = gone.filter((b) => b !== current && !protectedBranches.has(b));

    const toDelete = Array.from(new Set([...merged, ...gone]));

    if (toDelete.length === 0) {
      logger.success('No branches to clean.');
      return;
    }

    console.log(chalk.cyan('\nBranches to delete:'));
    for (const b of toDelete) {
      const reason = merged.includes(b) ? 'merged' : 'gone';
      console.log(`  ${chalk.red('✖')} ${chalk.white(b)} ${chalk.gray(`(${reason})`)}`);
    }

    const proceed =
      options.yes === true
        ? true
        : (
            await inquirer.prompt([
              {
                type: 'confirm',
                name: 'ok',
                message: `Delete ${toDelete.length} branch(es)?`,
                default: false,
              },
            ])
          ).ok;

    if (!proceed) {
      logger.warn('Cancelled.');
      return;
    }

    for (const b of toDelete) {
      logger.step(`Deleting ${b}`);
      try {
        execSync(`git branch -d ${b}`, { stdio: 'inherit' });
      } catch {
        execSync(`git branch -D ${b}`, { stdio: 'inherit' });
      }
    }

    logger.success('Branch cleanup complete.');
  });
