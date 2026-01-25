import { Command } from 'commander';
import chalk from 'chalk';
import { getConfig, setConfigValue, clearConfig } from '../utils/config';
import { logger } from '../utils/logger';

export const configCommand = new Command('config')
  .description('Manage CLI configuration')
  .addCommand(
    new Command('get')
      .argument('[key]', 'Config key to get')
      .description('Get config value(s)')
      .action((key?: string) => {
        const config = getConfig();
        if (key) {
          const value = config.get(key as keyof typeof config.store);
          if (value) {
            console.log(value);
          } else {
            logger.warn(`Key "${key}" not found`);
          }
        } else {
          console.log(chalk.cyan('Current configuration:'));
          console.log(chalk.gray(`Location: ${config.path}`));
          console.log('');
          const store = config.store;
          for (const [k, v] of Object.entries(store)) {
            const displayValue = k.toLowerCase().includes('key') || k.toLowerCase().includes('token')
              ? '****' + String(v).slice(-4)
              : v;
            console.log(`  ${chalk.green(k)}: ${displayValue}`);
          }
        }
      })
  )
  .addCommand(
    new Command('set')
      .argument('<key>', 'Config key')
      .argument('<value>', 'Config value')
      .description('Set config value')
      .action((key: string, value: string) => {
        setConfigValue(key as any, value);
        logger.success(`Set ${key}`);
      })
  )
  .addCommand(
    new Command('clear')
      .description('Clear all configuration')
      .action(() => {
        clearConfig();
        logger.success('Configuration cleared');
      })
  )
  .addCommand(
    new Command('path')
      .description('Show config file path')
      .action(() => {
        const config = getConfig();
        console.log(config.path);
      })
  );
