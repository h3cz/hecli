import { Command } from 'commander';
import chalk from 'chalk';
import fs from 'fs';
import inquirer from 'inquirer';

import { apiKeyManager, type ApiKeyProvider } from '../config/api-keys';
import { logger } from '../utils/logger';

const PROVIDERS: ApiKeyProvider[] = ['anthropic', 'openai', 'github', 'supabase'];

const requirePassphrase = async (): Promise<string> => {
  const fromEnv = process.env.HECLI_KEY_PASSPHRASE;
  if (fromEnv) return fromEnv;

  const ans = await inquirer.prompt<{ passphrase: string }>([
    {
      type: 'password',
      name: 'passphrase',
      message: 'Enter passphrase for ~/.hecli/keys.json',
      mask: '*',
      validate: (v: string) => (v && v.length >= 6 ? true : 'Passphrase must be at least 6 characters'),
    },
  ]);

  return ans.passphrase;
};

const unlock = async (): Promise<void> => {
  if (apiKeyManager.isUnlocked()) return;
  const passphrase = await requirePassphrase();
  apiKeyManager.unlock(passphrase);
};

const maskKey = (key: string): string => {
  if (!key) return '';
  if (key.length <= 8) return '****';
  return `****${key.slice(-4)}`;
};

export const keysCommand = new Command('keys')
  .description('Manage API keys (multi-key, hot-swap, encrypted storage)')
  .addCommand(
    new Command('add')
      .description('Add an API key')
      .requiredOption('--provider <provider>', `Provider: ${PROVIDERS.join(', ')}`)
      .requiredOption('--key <key>', 'API key value')
      .option('--id <id>', 'Unique id (defaults to generated)')
      .option('--name <name>', 'Friendly name')
      .option('--priority <n>', 'Priority (lower = used first)', '100')
      .option('--credit-limit <n>', 'Token credit limit (optional)')
      .option('--disabled', 'Add as disabled')
      .action(async (opts: {
        provider: string;
        key: string;
        id?: string;
        name?: string;
        priority?: string;
        creditLimit?: string;
        disabled?: boolean;
      }) => {
        await unlock();

        const provider = String(opts.provider) as ApiKeyProvider;
        if (!PROVIDERS.includes(provider)) throw new Error(`Invalid provider: ${provider}`);

        const id = opts.id?.trim() ? opts.id.trim() : `${provider}-${Date.now().toString(36)}`;

        const priority = Number(opts.priority ?? '100');
        const creditLimit = opts.creditLimit != null ? Number(opts.creditLimit) : undefined;

        apiKeyManager.addKey({
          id,
          provider,
          key: String(opts.key),
          name: opts.name ? String(opts.name) : undefined,
          priority: Number.isFinite(priority) ? priority : 100,
          creditLimit: Number.isFinite(creditLimit) ? creditLimit : undefined,
          enabled: !opts.disabled,
        });

        logger.success(`Added ${provider} key: ${id}`);
      })
  )
  .addCommand(
    new Command('remove')
      .description('Remove a key by id')
      .argument('<id>', 'Key id')
      .action(async (id: string) => {
        await unlock();
        apiKeyManager.removeKey(id);
        logger.success(`Removed key: ${id}`);
      })
  )
  .addCommand(
    new Command('list')
      .description('List keys')
      .option('--provider <provider>', `Filter by provider: ${PROVIDERS.join(', ')}`)
      .action(async (opts: { provider?: string }) => {
        await unlock();

        const provider = opts.provider ? (String(opts.provider) as ApiKeyProvider) : undefined;
        if (provider && !PROVIDERS.includes(provider)) throw new Error(`Invalid provider: ${provider}`);

        const keys = apiKeyManager.listKeys(provider);
        if (!keys.length) {
          console.log(chalk.gray('(no keys)'));
          return;
        }

        const byProvider = new Map<ApiKeyProvider, typeof keys>();
        for (const k of keys) {
          const arr = byProvider.get(k.provider) ?? [];
          arr.push(k);
          byProvider.set(k.provider, arr);
        }

        for (const [p, arr] of byProvider) {
          console.log(chalk.cyan(p));
          const activeId = apiKeyManager.getActiveKeyId(p);
          for (const k of arr) {
            const isActive = activeId === k.id;
            const status = k.enabled ? chalk.green('enabled') : chalk.gray('disabled');
            const active = isActive ? chalk.magenta(' (active)') : '';
            const name = k.name ? chalk.gray(` - ${k.name}`) : '';
            const limit = typeof k.creditLimit === 'number' ? chalk.gray(` limit=${k.creditLimit}`) : '';
            const usage = typeof k.currentUsage === 'number' ? chalk.gray(` used=${k.currentUsage}`) : '';

            console.log(
              `  ${chalk.white(k.id)} ${chalk.gray(maskKey(k.key))} ${status}${active}${name}${limit}${usage} prio=${k.priority}`
            );
          }
          console.log('');
        }
      })
  )
  .addCommand(
    new Command('switch')
      .description('Switch active key')
      .argument('<provider>', 'Provider')
      .argument('<id>', 'Key id')
      .action(async (providerArg: string, id: string) => {
        await unlock();
        const provider = providerArg as ApiKeyProvider;
        if (!PROVIDERS.includes(provider)) throw new Error(`Invalid provider: ${provider}`);
        apiKeyManager.setActiveKey(provider, id);
        logger.success(`Active key for ${provider} set to ${id}`);
      })
  )
  .addCommand(
    new Command('rotate')
      .description('Rotate to the next enabled key')
      .argument('<provider>', 'Provider')
      .action(async (providerArg: string) => {
        await unlock();
        const provider = providerArg as ApiKeyProvider;
        if (!PROVIDERS.includes(provider)) throw new Error(`Invalid provider: ${provider}`);
        apiKeyManager.rotateKey(provider);
        logger.success(`Rotated active key for ${provider}`);
      })
  )
  .addCommand(
    new Command('usage')
      .description('Show usage per key')
      .option('--provider <provider>', `Filter by provider: ${PROVIDERS.join(', ')}`)
      .action(async (opts: { provider?: string }) => {
        await unlock();

        const providers: ApiKeyProvider[] = opts.provider
          ? [String(opts.provider) as ApiKeyProvider]
          : [...PROVIDERS];

        for (const p of providers) {
          if (!PROVIDERS.includes(p)) throw new Error(`Invalid provider: ${p}`);
          const usage = apiKeyManager.getUsage(p);

          console.log(chalk.cyan(p));
          console.log(chalk.gray(`active=${usage.activeKeyId ?? '(auto)'}`));

          if (!usage.keys.length) {
            console.log(chalk.gray('  (no keys)'));
            console.log('');
            continue;
          }

          for (const k of usage.keys) {
            const remaining =
              typeof k.remaining === 'number' ? `${k.remaining} (${Math.round((k.remainingPct ?? 0) * 100)}%)` : '—';
            console.log(
              `  ${chalk.white(k.id)}${k.name ? chalk.gray(` - ${k.name}`) : ''} ` +
                `${k.enabled ? chalk.green('enabled') : chalk.gray('disabled')} ` +
                `used=${chalk.yellow(String(k.currentUsage))} remaining=${chalk.magenta(remaining)}`
            );
          }

          console.log('');
        }
      })
  )
  .addCommand(
    new Command('export')
      .description('Export encrypted keys payload (prints to stdout)')
      .action(async () => {
        await unlock();
        process.stdout.write(apiKeyManager.exportKeys());
      })
  )
  .addCommand(
    new Command('import')
      .description('Import encrypted keys payload')
      .argument('<file>', 'Path to file containing encrypted payload')
      .action(async (file: string) => {
        await unlock();
        const payload = fs.readFileSync(file, 'utf8');
        apiKeyManager.importKeys(payload.trim());
        logger.success('Imported keys');
      })
  );
