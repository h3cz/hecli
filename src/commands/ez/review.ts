import { Command } from 'commander';
import chalk from 'chalk';
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { getOpenAiClient } from '../../integrations/gpt';

function safeExec(cmd: string): string {
  try {
    return execSync(cmd, { encoding: 'utf-8', maxBuffer: 10 * 1024 * 1024 }).trim();
  } catch {
    return '';
  }
}

function getChangedFiles(): string[] {
  const unstaged = safeExec('git diff --name-only');
  const staged = safeExec('git diff --cached --name-only');
  const files = (unstaged + '\n' + staged)
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  // unique
  return Array.from(new Set(files));
}

function readFileTruncated(filePath: string, maxChars: number): string {
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    return raw.length > maxChars ? raw.slice(0, maxChars) + '\n\n[truncated]' : raw;
  } catch {
    return '[unreadable]';
  }
}

function isTextReviewable(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return [
    '.ts',
    '.tsx',
    '.js',
    '.jsx',
    '.json',
    '.md',
    '.yml',
    '.yaml',
    '.css',
    '.scss',
    '.html',
    '.txt',
    '.sql',
    '.py',
    '.go',
    '.rs',
  ].includes(ext);
}

async function aiReview(payload: string): Promise<string> {
  const client = getOpenAiClient();
  const model = process.env.HECLI_EZ_REVIEW_MODEL || 'gpt-4o-mini';

  const resp = await client.chat.completions.create({
    model,
    messages: [
      {
        role: 'system',
        content:
          'You are a senior engineer doing a fast code review. Focus on bugs, security, performance, and maintainability. ' +
          'Return concise, actionable feedback with file/line anchors when possible.',
      },
      { role: 'user', content: payload },
    ],
    temperature: 0.2,
    max_tokens: 900,
  });

  return resp.choices[0]?.message?.content?.trim() || '';
}

export const reviewCommand = new Command('review')
  .description('AI code review of changed files')
  .option('--max-files <n>', 'Max files to include', '8')
  .action(async (options: { maxFiles: string }) => {
    const files = getChangedFiles().filter(isTextReviewable);
    const maxFiles = Math.max(1, Math.min(25, Number(options.maxFiles) || 8));
    const selected = files.slice(0, maxFiles);

    if (!selected.length) {
      console.log(chalk.yellow('⚠'), 'No changed text files found to review.');
      console.log(chalk.gray('Tip: make some changes or stage files, then run ez review.'));
      return;
    }

    console.log(chalk.cyan('→'), `Reviewing ${selected.length} file(s)...`);

    const parts: string[] = [];
    parts.push('Changed files:');
    for (const f of selected) parts.push(`- ${f}`);
    parts.push('');

    for (const f of selected) {
      parts.push(`---\nFILE: ${f}\n---`);
      parts.push(readFileTruncated(f, 6000));
      parts.push('');
    }

    const payload = parts.join('\n');

    try {
      const review = await aiReview(payload);
      console.log(review || chalk.gray('(no output)'));
    } catch (e) {
      console.log(chalk.red('✖'), 'AI review failed.');
      console.log(chalk.gray(e instanceof Error ? e.message : String(e)));
      process.exit(1);
    }
  });
