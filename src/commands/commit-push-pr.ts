import { Command } from 'commander';
import chalk from 'chalk';
import { execSync } from 'child_process';
import inquirer from 'inquirer';

import { createOpenAiChatCompletion } from '../integrations/gpt';
import { getGitHubClient } from '../integrations/github';
import { logger } from '../utils/logger';

const run = (cmd: string): string => {
  return execSync(cmd, {
    stdio: 'pipe',
    encoding: 'utf-8',
    maxBuffer: 10 * 1024 * 1024,
  }).trim();
};

const clipText = (text: string, max = 16000) => {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n\n[diff truncated]`;
};

const parseOwnerRepoFromRemote = (remoteUrl: string): { owner: string; repo: string } => {
  const https = remoteUrl.match(/github\.com\/(.+?)\/(.+?)(?:\.git)?$/);
  if (https) return { owner: https[1], repo: https[2] };

  const ssh = remoteUrl.match(/git@github\.com:(.+?)\/(.+?)(?:\.git)?$/);
  if (ssh) return { owner: ssh[1], repo: ssh[2] };

  throw new Error(`Unsupported remote URL (expected GitHub): ${remoteUrl}`);
};

const getCurrentBranch = (): string => {
  const branch = run('git branch --show-current');
  if (!branch) throw new Error('Could not determine current branch.');
  return branch;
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

const openInBrowser = (url: string) => {
  const platform = process.platform;
  const cmd =
    platform === 'win32'
      ? `start "" "${url}"`
      : platform === 'darwin'
        ? `open "${url}"`
        : `xdg-open "${url}"`;
  try {
    execSync(cmd, { stdio: 'ignore' });
  } catch {
    // non-fatal
  }
};

const generatePrBody = async (context: { commitMessage: string; diff: string; branch: string; base: string }) => {
  const model = process.env.HECLI_PR_MODEL || 'gpt-4o-mini';

  const prompt =
    'Write a high-quality GitHub Pull Request description in Markdown for the following changes.\n' +
    '- Include: Summary, What changed, Testing, Notes/Follow-ups.\n' +
    '- Be concise but helpful.\n' +
    '- Use bullet lists where appropriate.\n' +
    '- Do not invent testing if none is mentioned; write "Not run" if unknown.\n\n' +
    `Branch: ${context.branch} -> ${context.base}\n` +
    `Commit: ${context.commitMessage}\n\n` +
    'Diff:\n' +
    context.diff;

  const resp = await createOpenAiChatCompletion({
    model,
    messages: [
      { role: 'system', content: 'You are an expert software engineer writing excellent PR descriptions.' },
      { role: 'user', content: prompt },
    ],
    temperature: 0.2,
    max_tokens: 700,
    stream: false,
  });

  const body = (resp as any)?.choices?.[0]?.message?.content?.trim();
  return body || '## Summary\n\n-\n\n## Testing\n\n- Not run';
};

export const shipPrCommand = new Command('ship-pr')
  .description('Commit + push + create a GitHub PR (and open it)')
  .option('--draft', 'Create PR as a draft')
  .option('--base <branch>', 'Base branch (default: origin/HEAD or main)')
  .option('-m, --message <message>', 'Commit message (skips AI)')
  .option('--no-ai', 'Disable AI (commit message + PR body)')
  .addHelpText('after', `\nExamples:\n  $ hecli ship-pr\n  $ hecli ship-pr --draft\n  $ hecli ship-pr -m "feat: add commit workflow"\n`)
  .action(async (options: { draft?: boolean; base?: string; message?: string; ai?: boolean }) => {
    try {
      run('git rev-parse --is-inside-work-tree');
    } catch {
      logger.error('Not a git repository (or git not available).');
      process.exit(1);
    }

    const porcelain = run('git status --porcelain');
    if (!porcelain) {
      logger.warn('No changes to ship.');
      return;
    }

    const ans = await inquirer.prompt([
      {
        type: 'confirm',
        name: 'stageAll',
        message: 'Stage all changes (git add -A)?',
        default: true,
      },
    ]);
    if (ans.stageAll) {
      logger.step('Staging changes');
      execSync('git add -A', { stdio: 'inherit' });
    }

    const diffCached = run('git diff --cached');
    if (!diffCached) {
      logger.warn('No staged changes to commit.');
      return;
    }

    // Commit
    let commitMessage = options.message;
    if (!commitMessage) {
      if (options.ai === false) {
        const typed = await inquirer.prompt([{ type: 'input', name: 'msg', message: 'Commit message:' }]);
        commitMessage = String(typed.msg || '').trim() || 'chore: update';
      } else {
        logger.step('Generating commit message (AI)');
        const model = process.env.HECLI_COMMIT_MODEL || 'gpt-4o-mini';
        const prompt =
          'Generate ONE conventional commit subject line for this diff. Output only the subject.\n\n' +
          clipText(diffCached, 12000);

        const resp = await createOpenAiChatCompletion({
          model,
          messages: [
            { role: 'system', content: 'You write excellent conventional commit messages.' },
            { role: 'user', content: prompt },
          ],
          temperature: 0.2,
          max_tokens: 80,
          stream: false,
        });

        commitMessage =
          (resp as any)?.choices?.[0]?.message?.content?.trim()?.split(/\r?\n/)[0] || 'chore: update';
      }
    }

    const finalCommitMessage = commitMessage || 'chore: update';
    logger.step(`Committing: ${chalk.white(finalCommitMessage)}`);
    execSync(`git commit -m "${finalCommitMessage.replace(/\"/g, '\\"')}"`, { stdio: 'inherit' });

    // Push
    const branch = getCurrentBranch();
    logger.step(`Pushing branch: ${chalk.cyan(branch)}`);
    try {
      execSync('git push', { stdio: 'inherit' });
    } catch {
      execSync(`git push -u origin ${branch}`, { stdio: 'inherit' });
    }

    // PR
    const base = options.base || getDefaultBaseBranch();
    logger.step(`Creating PR to ${chalk.cyan(base)}${options.draft ? chalk.gray(' (draft)') : ''}`);

    const remoteUrl = run('git remote get-url origin');
    const { owner, repo } = parseOwnerRepoFromRemote(remoteUrl);

    const prTitle = finalCommitMessage;
    const prBody =
      options.ai === false
        ? '## Summary\n\n-\n\n## Testing\n\n- Not run\n'
        : await generatePrBody({ commitMessage: finalCommitMessage, diff: clipText(diffCached), branch, base });

    const client = getGitHubClient();
    const { data: pr } = await client.pulls.create({
      owner,
      repo,
      title: prTitle,
      body: prBody,
      head: branch,
      base,
      draft: Boolean(options.draft),
    });

    logger.success(`PR created: ${pr.html_url}`);
    openInBrowser(pr.html_url);
  });
