#!/usr/bin/env node
import { Command } from 'commander';
import chalk from 'chalk';
import boxen from 'boxen';
import gradient from 'gradient-string';
import { fixCommand } from './commands/ez/fix';
import { shipCommand } from './commands/ez/ship';
import { reviewCommand } from './commands/ez/review';
import { explainCommand } from './commands/ez/explain';

const banner = gradient.mind.multiline(`
███████╗███████╗
██╔════╝╚══███╔╝
█████╗    ███╔╝ 
██╔══╝   ███╔╝  
███████╗███████╗
╚══════╝╚══════╝
`);

const program = new Command();

program
  .name('ez')
  .description('EZ Quick Commands - super fast one-liners')
  .version('1.0.0')
  .hook('preAction', () => {
    console.log(banner);
    console.log(
      boxen(chalk.green('EZ Quick Commands'), {
        padding: 0,
        margin: { top: 0, bottom: 1, left: 0, right: 0 },
        borderStyle: 'round',
        borderColor: 'green',
      })
    );
  });

program.addCommand(fixCommand);
program.addCommand(shipCommand);
program.addCommand(reviewCommand);
program.addCommand(explainCommand);

// Stubs for planned quick commands (keep them one-word and under 30s)
const stub = (name: string, description: string) =>
  new Command(name)
    .description(description)
    .action(() => {
      console.log(chalk.yellow('⚠'), chalk.gray('Not implemented yet.'));
      console.log(chalk.gray(`Requested: ez ${name}`));
    });

program.addCommand(stub('test', 'Run tests and fix failures (WIP)'));
program.addCommand(stub('docs', 'Generate/update documentation (WIP)'));
program.addCommand(stub('clean', 'Clean up code, format, lint (WIP)'));
program.addCommand(stub('todo', 'List and prioritize TODOs (WIP)'));
program.addCommand(stub('refactor', 'Suggest and apply refactors (WIP)'));
program.addCommand(stub('perf', 'Performance analysis (WIP)'));

program.parse();

export {};
