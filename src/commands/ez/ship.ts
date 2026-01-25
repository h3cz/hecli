import { Command } from 'commander';
import chalk from 'chalk';
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { getOpenAiClient } from '../../integrations/gpt';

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

function hasNpmScript(pkgPath: string, name: string): boolean {
  const pkg = readJsonFile<{ scripts?: Record<string, string> }>(pkgPath);
  return Boolean(pkg?.scripts && pkg.scripts[name]);
}

function run(cmd: string) {
  execSync(cmd, { stdio: 'inherit' });
}

function runNpmScript(pkgPath: string, scriptName: string) {
  if (!hasNpmScript(pkgPath, scriptName)) {
    throw new Error(`Missing npm script: ${scriptName}`);
  }
  run(`npm run ${scriptName}`);
}

function getGitStatusPorcelain(): string {
  try {
    return execSync('git status --porcelain', { encoding: 'utf-8' }).trim();
  } catch {
    return '';
  }
}

async function generateCommitMessage(diffText: string): Promise<string> {
  const client = getOpenAiClient();

  const model = process.env.HECLI_EZ_COMMIT_MODEL || 'gpt-4o-mini';

  const prompt =
    'Generate a short conventional commit message (one line) for the following git diff. ' +
    'Be specific, present tense, no trailing period. Output ONLY the message.\n\n' +
    diffText;

  const resp = await client.chat.completions.create({
    model,
    messages: [
      { role: 'system', content: 'You write excellent conventional commits.' },
      { role: 'user', content: prompt },
    ],
    temperature: 0.2,
    max_tokens: 60,
  });

  const msg = resp.choices[0]?.message?.content?.trim() || 'chore: ship';
  // single line only
  return msg.split(/\r?\n/)[0];
}

export const shipCommand = new Command('ship')
  .description('Build, test, commit, push (optional deploy)')
  .option('--deploy', 'Run deploy step after pushing (if available)')
  .option('--no-ai', 'Do not use AI to generate commit message')
  .action(async (options: { deploy?: boolean; ai?: boolean }) => {
    const cwd = process.cwd();
    const pkgPath = findPackageJson(cwd);

    console.log(chalk.cyan('→'), `EZ ship in: ${cwd}`);

    if (!pkgPath) {
      console.log(chalk.red('✖'), 'No package.json found.');
      process.exit(1);
    }

    // 1) Build
    if (hasNpmScript(pkgPath, 'build')) {
      console.log(chalk.cyan('→'), 'Building...');
      runNpmScript(pkgPath, 'build');
    } else {
      console.log(chalk.gray('- skipping: build (no build script)'));
    }

    // 2) Tests
    if (hasNpmScript(pkgPath, 'test')) {
      console.log(chalk.cyan('→'), 'Running tests...');
      runNpmScript(pkgPath, 'test');
    } else {
      console.log(chalk.gray('- skipping: test (no test script)'));
    }

    // 3) Git add
    console.log(chalk.cyan('→'), 'Staging changes...');
    run('git add -A');

    const status = getGitStatusPorcelain();
    if (!status) {
      console.log(chalk.yellow('⚠'), 'No changes to commit.');
      return;
    }

    // 4) Commit message
    let commitMsg = 'chore: ship';
    if (options.ai !== false) {
      console.log(chalk.cyan('→'), 'Generating commit message (AI)...');
      const diff = execSync('git diff --cached', { encoding: 'utf-8', maxBuffer: 10 * 1024 * 1024 });
      const clipped = diff.length > 12000 ? diff.slice(0, 12000) + '\n\n[diff truncated]' : diff;
      try {
        commitMsg = await generateCommitMessage(clipped);
      } catch (e) {
        console.log(chalk.yellow('⚠'), 'AI commit message failed, using fallback.');
        commitMsg = 'chore: ship';
      }
    } else {
      console.log(chalk.gray('- using non-AI commit message'));
    }

    // 5) Commit + push
    console.log(chalk.cyan('→'), `Committing: ${commitMsg}`);
    run(`git commit -m "${commitMsg.replace(/"/g, '\\"')}"`);

    console.log(chalk.cyan('→'), 'Pushing...');
    run('git push');

    // 6) Optional deploy
    if (options.deploy) {
      if (hasNpmScript(pkgPath, 'deploy')) {
        console.log(chalk.cyan('→'), 'Deploying...');
        runNpmScript(pkgPath, 'deploy');
      } else {
        console.log(chalk.yellow('⚠'), 'Deploy requested but no deploy script found.');
      }
    }

    console.log(chalk.green('✔'), 'EZ ship complete.');
  });
