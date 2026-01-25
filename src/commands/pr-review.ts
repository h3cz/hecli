import { Command } from 'commander';
import ora from 'ora';
import chalk from 'chalk';
import { execSync } from 'child_process';

import { runPrReview } from '../agents/pr-review/runner';
import type { PrReviewAspect } from '../agents/pr-review/runner';
import { getGitHubClient } from '../integrations/github';
import { boxed, section } from '../utils/ui';
import { logger } from '../utils/logger';

const safeExec = (cmd: string): string => {
  try {
    return execSync(cmd, { encoding: 'utf-8', maxBuffer: 10 * 1024 * 1024 }).trim();
  } catch {
    return '';
  }
};

export interface DiffFile {
  path: string;
  patch: string;
  headContent?: string;
  baseContent?: string;
}

export interface PrReviewInput {
  title: string;
  baseRef: string;
  headRef: string;
  files: DiffFile[];
  source: { kind: 'local' } | { kind: 'github'; prUrl: string; owner: string; repo: string; number: number };
}

const isTextFile = (filePath: string) => {
  const lower = filePath.toLowerCase();
  return (
    /\.(ts|tsx|js|jsx|json|md|yml|yaml|css|scss|html|txt|sql|py|go|rs)$/.test(lower) &&
    !/\.(png|jpg|jpeg|gif|webp|svg|ico|pdf)$/.test(lower)
  );
};

const loadLocalDiff = (baseRef: string): PrReviewInput => {
  const headRef = safeExec('git rev-parse --abbrev-ref HEAD') || 'HEAD';
  const title = `Local diff: ${headRef} vs ${baseRef}`;

  const files = safeExec(`git diff --name-only ${baseRef}...HEAD`)
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .filter(isTextFile);

  const diffFiles: DiffFile[] = files.map((p) => {
    const quoted = JSON.stringify(p);
    const patch = safeExec(`git diff ${baseRef}...HEAD -- ${quoted}`) || safeExec(`git diff ${baseRef}...HEAD -- ${p}`);
    const headContent = safeExec(`git show HEAD:${quoted}`) || safeExec(`git show HEAD:${p}`);
    const baseContent = safeExec(`git show ${baseRef}:${quoted}`) || safeExec(`git show ${baseRef}:${p}`);
    return { path: p, patch, headContent, baseContent };
  });

  return { title, baseRef, headRef, files: diffFiles, source: { kind: 'local' } };
};

const parsePrUrl = (prUrl: string): { owner: string; repo: string; number: number } => {
  const match = prUrl.match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/);
  if (!match) throw new Error(`Invalid PR URL: ${prUrl}`);
  return { owner: match[1], repo: match[2], number: Number(match[3]) };
};

const loadGitHubPrDiff = async (prUrl: string): Promise<PrReviewInput> => {
  const { owner, repo, number } = parsePrUrl(prUrl);
  const client = getGitHubClient();

  const prResp = await client.pulls.get({ owner, repo, pull_number: number });
  const pr = prResp.data;

  const title = `GitHub PR #${number}: ${pr.title}`;
  const baseRef = pr.base.ref;
  const headRef = pr.head.ref;

  const files: DiffFile[] = [];
  let page = 1;
  while (true) {
    const resp = await client.pulls.listFiles({ owner, repo, pull_number: number, per_page: 100, page });
    if (!resp.data.length) break;

    for (const f of resp.data) {
      const filePath = f.filename;
      if (!isTextFile(filePath)) continue;
      files.push({
        path: filePath,
        patch: f.patch || '',
      });
    }

    if (resp.data.length < 100) break;
    page += 1;
  }

  return {
    title,
    baseRef,
    headRef,
    files,
    source: { kind: 'github', prUrl, owner, repo, number },
  };
};

const parseAspects = (raw: string | undefined): PrReviewAspect[] => {
  if (!raw || raw === 'all') return ['all'];
  const parts = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean) as PrReviewAspect[];
  return parts.length ? parts : ['all'];
};

export const prReviewCommand = new Command('pr-review')
  .description('Run a PR review using 6 specialized analyzers (parallel)')
  .argument('[pr-url]', 'GitHub PR URL (optional). If not provided, compares current branch vs main')
  .option('--aspects <aspects>', 'Comma-separated list: all, comments, tests, errors, types, quality, simplify', 'all')
  .option('--base <branch>', 'Base branch for local review', 'main')
  .option('--min-confidence <n>', 'Filter findings below this confidence (0-1)', '0.45')
  .action(async (prUrl: string | undefined, options: { aspects: string; base: string; minConfidence: string }) => {
    const spinner = ora('Preparing PR review...').start();

    try {
      const aspects = parseAspects(options.aspects);
      const minConfidence = Number(options.minConfidence);
      const min = Number.isFinite(minConfidence) ? Math.max(0, Math.min(1, minConfidence)) : 0.45;

      const input = prUrl ? await loadGitHubPrDiff(prUrl) : loadLocalDiff(String(options.base || 'main'));
      spinner.text = `Running analyzers (${aspects.includes('all') ? 'all' : aspects.join(', ')})...`;

      const result = await runPrReview(input, { aspects, minConfidence: min });
      spinner.stop();

      console.log(section('PR Review Report'));
      console.log(result.report);

      if (result.summary.actionItems.length) {
        console.log(section('Action items'));
        console.log(
          boxed(result.summary.actionItems.map((a) => `- ${a}`).join('\n'), {
            title: 'Next steps',
            tone: result.summary.hasCritical ? 'red' : result.summary.hasWarnings ? 'yellow' : 'green',
          })
        );
      }

      const totals = `${result.summary.counts.critical} critical, ${result.summary.counts.warning} warnings, ${result.summary.counts.info} info`;
      logger.info(`Findings: ${totals}`);

      if (result.summary.hasCritical) {
        logger.error('Critical findings detected.');
        process.exitCode = 1;
      }
    } catch (error) {
      spinner.fail('PR review failed');
      console.error(chalk.red(error instanceof Error ? error.message : String(error)));
      process.exit(1);
    }
  });
