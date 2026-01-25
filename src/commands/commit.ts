import { Command } from 'commander';
import chalk from 'chalk';
import inquirer from 'inquirer';
import { execSync } from 'child_process';

import { createOpenAiChatCompletion } from '../integrations/gpt';
import { logger } from '../utils/logger';

const run = (cmd: string): string => {
  return execSync(cmd, {
    stdio: 'pipe',
    encoding: 'utf-8',
    maxBuffer: 10 * 1024 * 1024,
  }).trim();
};

const getGitStatusPorcelain = (): string => {
  try {
    return run('git status --porcelain');
  } catch {
    return '';
  }
};

const getCachedDiff = (): string => {
  try {
    return run('git diff --cached');
  } catch {
    return '';
  }
};

const getWorkingDiff = (): string => {
  try {
    return run('git diff');
  } catch {
    return '';
  }
};

const getRecentCommitSubjects = (count = 30): string[] => {
  try {
    const out = run(`git log -n ${count} --pretty=%s`);
    return out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
};

const detectCommitStyleHints = (subjects: string[]) => {
  const conventional = subjects.filter((s) => /^[a-z]+(\([^)]+\))?:\s/.test(s));
  const hasScope = conventional.some((s) => /^[a-z]+\([^)]+\):\s/.test(s));

  const mostCommonType = (() => {
    const counts = new Map<string, number>();
    for (const s of conventional) {
      const m = s.match(/^([a-z]+)(?:\([^)]+\))?:\s/);
      const t = m?.[1];
      if (!t) continue;
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    let best: { t: string; n: number } | null = null;
    for (const [t, n] of counts.entries()) {
      if (!best || n > best.n) best = { t, n };
    }
    return best?.t ?? null;
  })();

  return {
    conventionalCount: conventional.length,
    hasScope,
    mostCommonType,
    examples: conventional.slice(0, 8),
  };
};

const clipText = (text: string, max = 12000) => {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n\n[diff truncated]`;
};

const generateConventionalCommitMessage = async (diffText: string, recentSubjects: string[]): Promise<string> => {
  const model = process.env.HECLI_COMMIT_MODEL || 'gpt-4o-mini';
  const hints = detectCommitStyleHints(recentSubjects);

  const userPrompt =
    'Generate ONE conventional commit subject line for the following changes.\n' +
    '- Output ONLY the subject line (no code block, no quotes).\n' +
    '- Present tense, no trailing period.\n' +
    '- Prefer the repository\'s usual style.\n' +
    (hints.conventionalCount > 0
      ? `\nRepo style hints:\n- Conventional commits seen: ${hints.conventionalCount}\n- Uses scope: ${hints.hasScope ? 'yes' : 'no'}\n- Common type: ${hints.mostCommonType ?? 'unknown'}\n- Examples:\n${hints.examples.map((e) => `  - ${e}`).join('\n')}\n`
      : '\nRepo style hints: none (no recent conventional subjects detected).\n') +
    '\nChanges (git diff):\n' +
    diffText;

  const resp = await createOpenAiChatCompletion({
    model,
    messages: [
      { role: 'system', content: 'You write excellent conventional commit messages.' },
      { role: 'user', content: userPrompt },
    ],
    temperature: 0.2,
    max_tokens: 80,
    stream: false,
  });

  const msg = (resp as any)?.choices?.[0]?.message?.content?.trim() || 'chore: update';
  return msg.split(/\r?\n/)[0];
};

const escapeForDoubleQuotes = (s: string) => s.replace(/\"/g, '\\"');

export const commitCommand = new Command('commit')
  .description('Smart commit: analyze changes and generate conventional commit messages')
  .option('-m, --message <message>', 'Commit message to use (skips AI)')
  .option('--amend', 'Amend the last commit')
  .option('--no-stage', 'Do not offer to stage unstaged changes')
  .option('--no-ai', 'Disable AI commit message generation')
  .addHelpText(
    'after',
    `\nExamples:\n  $ hecli commit\n  $ hecli commit -m "fix: correct auth redirect"\n  $ hecli commit --amend\n`
  )
  .action(async (options: { message?: string; amend?: boolean; stage?: boolean; ai?: boolean }) => {
    try {
      run('git rev-parse --is-inside-work-tree');
    } catch {
      logger.error('Not a git repository (or git not available).');
      process.exit(1);
    }

    const statusBefore = getGitStatusPorcelain();
    if (!statusBefore) {
      logger.warn('No changes detected.');
      return;
    }

    const cached = getCachedDiff();
    const working = getWorkingDiff();

    if (!cached && working && options.stage !== false) {
      const ans = await inquirer.prompt([
        {
          type: 'confirm',
          name: 'stageAll',
          message: 'No staged changes. Stage all current changes?',
          default: true,
        },
      ]);
      if (ans.stageAll) {
        logger.step('Staging changes (git add -A)');
        execSync('git add -A', { stdio: 'inherit' });
      }
    }

    const cachedAfterStage = getCachedDiff();
    if (!cachedAfterStage) {
      logger.warn('No staged changes to commit.');
      return;
    }

    let message = options.message;
    if (!message && options.ai !== false) {
      logger.step('Generating commit message (AI)');
      const recent = getRecentCommitSubjects(30);
      try {
        message = await generateConventionalCommitMessage(clipText(cachedAfterStage), recent);
      } catch {
        logger.warn('AI commit message generation failed; using fallback.');
        message = 'chore: update';
      }
    }

    if (!message) {
      const ans = await inquirer.prompt([{ type: 'input', name: 'msg', message: 'Commit message:' }]);
      message = String(ans.msg || '').trim() || 'chore: update';
    }

    logger.step(`${options.amend ? 'Amending' : 'Committing'}: ${chalk.white(message)}`);

    const cmd = options.amend
      ? `git commit --amend -m "${escapeForDoubleQuotes(message)}"`
      : `git commit -m "${escapeForDoubleQuotes(message)}"`;

    execSync(cmd, { stdio: 'inherit' });
    logger.success('Commit complete.');
  });
