import { Command } from 'commander';
import chalk from 'chalk';
import fs from 'fs';
import path from 'path';
import os from 'os';

import { PluginLoader } from '../plugins/loader';
import { boxed } from '../utils/ui';

const defaultPluginDir = (): string => path.join(os.homedir(), '.hecli', 'plugins');

const ensureDir = (dir: string) => {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
};

const writeFileIfMissing = (filePath: string, content: string) => {
  if (fs.existsSync(filePath)) return;
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, content, 'utf-8');
};

export const pluginCommand = new Command('plugin')
  .description('Manage hecli plugins')
  .addCommand(
    new Command('list').description('List discovered plugins').action(() => {
      const loader = new PluginLoader();
      const dir = defaultPluginDir();
      ensureDir(dir);

      const plugins = loader.loadFromDirectory(dir);
      if (!plugins.length) {
        console.log(chalk.gray(`No plugins found in ${dir}`));
        return;
      }

      const lines = plugins
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((p) => {
          const enabled = loader.isEnabled(p.name);
          const state = enabled ? chalk.green('enabled') : chalk.yellow('disabled');
          return `${chalk.cyan(p.name)} ${chalk.gray(`v${p.version}`)} - ${state}\n  ${chalk.gray(p.description)}`;
        });

      console.log(boxed(lines.join('\n\n'), { title: 'Plugins', tone: 'cyan' }));
    })
  )
  .addCommand(
    new Command('install')
      .description('Install a plugin from a local path (URLs are TODO)')
      .argument('<path-or-url>', 'Local plugin folder path or URL')
      .action((pathOrUrl: string) => {
        if (/^https?:\/\//i.test(pathOrUrl)) {
          console.log(chalk.yellow('URL install is not implemented yet. Please provide a local folder path.'));
          process.exit(1);
        }

        const src = path.resolve(pathOrUrl);
        if (!fs.existsSync(src) || !fs.statSync(src).isDirectory()) {
          console.log(chalk.red(`Not a directory: ${src}`));
          process.exit(1);
        }

        const loader = new PluginLoader();
        const plugin = loader.loadPlugin(src);

        const destRoot = defaultPluginDir();
        ensureDir(destRoot);
        const dest = path.join(destRoot, plugin.name);

        if (fs.existsSync(dest)) {
          console.log(chalk.yellow(`Plugin already exists at ${dest}`));
          process.exit(1);
        }

        fs.cpSync(src, dest, { recursive: true });
        console.log(chalk.green(`Installed ${plugin.name} to ${dest}`));
      })
  )
  .addCommand(
    new Command('enable')
      .description('Enable a plugin')
      .argument('<name>', 'Plugin name')
      .action((name: string) => {
        const loader = new PluginLoader();
        loader.enablePlugin(name);
        console.log(chalk.green(`Enabled plugin: ${name}`));
      })
  )
  .addCommand(
    new Command('disable')
      .description('Disable a plugin')
      .argument('<name>', 'Plugin name')
      .action((name: string) => {
        const loader = new PluginLoader();
        loader.disablePlugin(name);
        console.log(chalk.yellow(`Disabled plugin: ${name}`));
      })
  )
  .addCommand(
    new Command('create')
      .description('Create a new plugin scaffold in the default plugin directory')
      .argument('<name>', 'Plugin name')
      .action((name: string) => {
        const root = defaultPluginDir();
        ensureDir(root);

        const dest = path.join(root, name);
        if (fs.existsSync(dest)) {
          console.log(chalk.red(`Plugin already exists: ${dest}`));
          process.exit(1);
        }

        // Create structure
        ensureDir(path.join(dest, '.hecli-plugin'));
        ensureDir(path.join(dest, 'commands'));
        ensureDir(path.join(dest, 'agents'));
        ensureDir(path.join(dest, 'hooks'));

        writeFileIfMissing(
          path.join(dest, '.hecli-plugin', 'plugin.json'),
          JSON.stringify(
            {
              name,
              version: '0.1.0',
              description: 'Describe your plugin',
            },
            null,
            2
          ) + '\n'
        );

        writeFileIfMissing(
          path.join(dest, 'README.md'),
          `# ${name}\n\nA hecli plugin.\n\n## Structure\n\n- \`.hecli-plugin/plugin.json\`\n- \`agents/*.json\`\n- \`hooks/*.json\`\n`
        );

        console.log(chalk.green(`Created plugin scaffold at ${dest}`));
      })
  );
