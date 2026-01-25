import { Command } from 'commander';
import chalk from 'chalk';
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';

function readJsonFile<T>(filePath: string): T | null {
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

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

function run(cmd: string, opts?: { allowFail?: boolean }) {
  try {
    execSync(cmd, { stdio: 'inherit' });
    return true;
  } catch (e) {
    if (!opts?.allowFail) throw e;
    return false;
  }
}

function hasNpmScript(pkgPath: string, name: string): boolean {
  const pkg = readJsonFile<{ scripts?: Record<string, string> }>(pkgPath);
  return Boolean(pkg?.scripts && pkg.scripts[name]);
}

function runNpmScriptIfExists(pkgPath: string, scriptName: string, extraArgs: string[] = []) {
  if (!hasNpmScript(pkgPath, scriptName)) {
    console.log(chalk.gray(`- skipping: npm run ${scriptName} (script not found)`));
    return;
  }

  const extra = extraArgs.length ? ` -- ${extraArgs.join(' ')}` : '';
  run(`npm run ${scriptName}${extra}`, { allowFail: false });
}

export const fixCommand = new Command('fix')
  .description('Fix all issues in current dir (lint/format/build)')
  .action(async () => {
    const cwd = process.cwd();
    const pkgPath = findPackageJson(cwd);

    console.log(chalk.cyan('→'), `EZ fix in: ${cwd}`);

    if (!pkgPath) {
      console.log(chalk.yellow('⚠'), 'No package.json found in current directory or parents.');
      console.log(chalk.gray('Nothing to fix automatically.'));
      return;
    }

    console.log(chalk.gray(`Using package.json: ${pkgPath}`));

    // 1) Format
    // Common scripts: format, fmt, prettier
    if (hasNpmScript(pkgPath, 'format')) runNpmScriptIfExists(pkgPath, 'format');
    else if (hasNpmScript(pkgPath, 'fmt')) runNpmScriptIfExists(pkgPath, 'fmt');
    else {
      console.log(chalk.gray('- skipping: format (no format script)'));
    }

    // 2) Lint with fix
    if (hasNpmScript(pkgPath, 'lint')) {
      // Try to pass --fix (works for eslint; harmless for many setups)
      runNpmScriptIfExists(pkgPath, 'lint', ['--fix']);
    } else {
      console.log(chalk.gray('- skipping: lint (no lint script)'));
    }

    // 3) Typecheck/build (fix TypeScript errors by surfacing them)
    // If a dedicated typecheck exists, prefer it.
    if (hasNpmScript(pkgPath, 'typecheck')) runNpmScriptIfExists(pkgPath, 'typecheck');
    else if (hasNpmScript(pkgPath, 'build')) runNpmScriptIfExists(pkgPath, 'build');
    else console.log(chalk.gray('- skipping: build/typecheck (no scripts found)'));

    // 4) Update imports (best-effort; depends on tooling)
    // If project has a script for it, use it.
    if (hasNpmScript(pkgPath, 'lint:fix')) runNpmScriptIfExists(pkgPath, 'lint:fix');

    console.log(chalk.green('✔'), 'EZ fix complete.');
  });
