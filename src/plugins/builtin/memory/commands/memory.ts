import { Command } from 'commander';
import chalk from 'chalk';

import { defaultMemoryStore } from '../memory-store';

const pretty = (v: any): string => {
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
};

export const memoryCommand = new Command('memory').description('Persistent memory across hecli sessions');

memoryCommand
  .command('show')
  .description('Show all memories')
  .action(() => {
    const store = defaultMemoryStore();
    const all = store.listAll();
    if (!all.length) {
      console.log(chalk.gray('No memories stored.'));
      return;
    }

    for (const m of all) {
      console.log(
        `${chalk.cyan(m.key)}${m.context ? chalk.gray(` (${m.context})`) : ''} ${chalk.gray(
          `[importance ${m.importance.toFixed(2)}]`
        )}`
      );
      console.log(chalk.gray(pretty(m.value)));
      console.log('');
    }
  });

memoryCommand
  .command('remember')
  .description('Store a memory')
  .argument('<key>', 'Memory key')
  .argument('<value>', 'Memory value (string)')
  .option('--context <context>', 'Context: project|global|session', 'project')
  .action((key: string, value: string, options: { context?: string }) => {
    const store = defaultMemoryStore();
    store.remember(key, value, options.context);
    console.log(chalk.green('Saved.'), chalk.cyan(key));
  });

memoryCommand
  .command('recall')
  .description('Recall a memory by key')
  .argument('<key>', 'Memory key')
  .option('--context <context>', 'Context: project|global|session', 'project')
  .action((key: string, options: { context?: string }) => {
    const store = defaultMemoryStore();
    const v = store.recall(key, options.context);
    if (v === undefined) {
      console.log(chalk.yellow('Not found.'));
      process.exitCode = 1;
      return;
    }
    console.log(pretty(v));
  });

memoryCommand
  .command('search')
  .description('Search memories')
  .argument('<query>', 'Search query')
  .action((query: string) => {
    const store = defaultMemoryStore();
    const results = store.search(query);
    if (!results.length) {
      console.log(chalk.gray('No matches.'));
      return;
    }

    for (const m of results) {
      console.log(`${chalk.cyan(m.key)}${m.context ? chalk.gray(` (${m.context})`) : ''}`);
      console.log(chalk.gray(pretty(m.value)));
      console.log('');
    }
  });

memoryCommand
  .command('clear')
  .description('Clear all memories')
  .action(() => {
    const store = defaultMemoryStore();
    store.clear();
    console.log(chalk.green('Cleared all memories.'));
  });
