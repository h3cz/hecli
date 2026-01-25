import { Command } from 'commander';
import chalk from 'chalk';
import fs from 'fs';
import path from 'path';
import { getOpenAiClient } from '../../integrations/gpt';

function findPackageJson(startDir: string): string | null {
  let dir = startDir;
  for (let i = 0; i < 12; i++) {
    const candidate = path.join(dir, 'package.json');
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function readTextSafe(filePath: string, maxChars = 12000): string {
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    return raw.length > maxChars ? raw.slice(0, maxChars) + '\n\n[truncated]' : raw;
  } catch {
    return '';
  }
}

function listDirOnce(dir: string, max = 60): string[] {
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const filtered = entries
      .filter((e) => !e.name.startsWith('.') && e.name !== 'node_modules' && e.name !== 'dist')
      .slice(0, max)
      .map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
    return filtered;
  } catch {
    return [];
  }
}

async function aiExplain(payload: string): Promise<string> {
  const client = getOpenAiClient();
  const model = process.env.HECLI_EZ_EXPLAIN_MODEL || 'gpt-4o-mini';

  const resp = await client.chat.completions.create({
    model,
    messages: [
      {
        role: 'system',
        content:
          'You are an expert software architect. Produce a concise explanation of the codebase: architecture overview, entry points, key dependencies, and how to run/build. Use Markdown.',
      },
      { role: 'user', content: payload },
    ],
    temperature: 0.2,
    max_tokens: 900,
  });

  return resp.choices[0]?.message?.content?.trim() || '';
}

export const explainCommand = new Command('explain')
  .description('Explain current codebase (architecture + entry points)')
  .action(async () => {
    const cwd = process.cwd();
    const pkgPath = findPackageJson(cwd);

    if (!pkgPath) {
      console.log(chalk.red('✖'), 'No package.json found.');
      process.exit(1);
    }

    const rootDir = path.dirname(pkgPath);

    const pkg = readTextSafe(pkgPath, 8000);
    const tsconfigPath = path.join(rootDir, 'tsconfig.json');
    const tsconfig = fs.existsSync(tsconfigPath) ? readTextSafe(tsconfigPath, 8000) : '';

    const srcDir = path.join(rootDir, 'src');
    const srcListing = listDirOnce(srcDir).join('\n');

    const payload = [
      `Project root: ${rootDir}`,
      '',
      'package.json:',
      pkg ? `\n${pkg}` : '(missing)',
      '',
      'tsconfig.json:',
      tsconfig ? `\n${tsconfig}` : '(missing)',
      '',
      'src/ (top-level listing):',
      srcListing || '(missing)',
      '',
      'Explain this repository. If there are multiple entry points/binaries, call them out.',
    ].join('\n');

    try {
      const explanation = await aiExplain(payload);
      console.log(explanation || chalk.gray('(no output)'));
    } catch (e) {
      console.log(chalk.red('✖'), 'AI explanation failed.');
      console.log(chalk.gray(e instanceof Error ? e.message : String(e)));
      process.exit(1);
    }
  });
