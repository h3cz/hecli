import { Command } from 'commander';
import ora from 'ora';
import chalk from 'chalk';

import { boxed, section } from '../utils/ui';
import { logger } from '../utils/logger';
import {
  commentOnIssue,
  inferRepoFromGitRemote,
  listIssueComments,
  listIssuesBySearch,
  searchIssues,
  viewIssue,
  type GitHubIssue,
} from '../utils/github-cli';
import { createOpenAiChatCompletion } from '../integrations/gpt';

const resolveRepo = async (repoFlag?: string): Promise<string> => {
  if (repoFlag) return repoFlag;
  const inferred = await inferRepoFromGitRemote();
  if (inferred) return inferred;
  throw new Error('Repo not provided. Use --repo owner/repo or run inside a git repo with origin remote.');
};

const isoDateDaysAgo = (days: number): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
};

const normalizeWords = (s: string): string[] => {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .map((x) => x.trim())
    .filter(Boolean)
    .filter(
      (w) =>
        !/^(the|a|an|and|or|to|of|in|on|for|with|when|after|before|from|is|are|was|were|be|been|it|this|that|these|those)$/.test(
          w
        )
    );
};

const jaccard = (a: string[], b: string[]): number => {
  const A = new Set(a);
  const B = new Set(b);
  let inter = 0;
  for (const x of A) if (B.has(x)) inter += 1;
  const union = A.size + B.size - inter;
  return union === 0 ? 0 : inter / union;
};

const aiSummarize = async (issue: GitHubIssue): Promise<string> => {
  const model = process.env.HECLI_DEDUPE_MODEL || 'gpt-4o-mini';
  const prompt = [
    'Summarize this issue for duplicate detection.',
    'Return 1 short sentence and then a comma-separated keyword list (max 8) on a new line.',
    '',
    `Title: ${issue.title}`,
    `Body:\n${issue.body ?? ''}`,
  ].join('\n');

  const resp = await createOpenAiChatCompletion({
    model,
    messages: [
      { role: 'system', content: 'Be concise. No markdown. No extra commentary.' },
      { role: 'user', content: prompt },
    ],
    temperature: 0.2,
  });

  return String((resp as any).choices?.[0]?.message?.content ?? '').trim();
};

const buildQueries = (repo: string, issue: GitHubIssue, summaryLine: string): string[] => {
  const titleWords = normalizeWords(issue.title).slice(0, 8);
  const summaryWords = normalizeWords(summaryLine).slice(0, 8);
  const all = Array.from(new Set([...titleWords, ...summaryWords])).slice(0, 10);

  const parts: string[] = [];
  if (all.length >= 3) parts.push(all.slice(0, 3).join(' '));
  if (all.length >= 5) parts.push(all.slice(0, 5).join(' '));
  if (titleWords.length >= 3) parts.push(titleWords.slice(0, 3).join(' '));

  // Exact quoted title (trimmed) if it's not too long.
  const title = issue.title.trim();
  if (title.length >= 10 && title.length <= 80) {
    parts.push(`"${title.replace(/\"/g, '')}"`);
  }

  const unique = Array.from(new Set(parts)).filter(Boolean);
  return unique.map((p) => `repo:${repo} is:issue ${p}`);
};

const likelyDuplicate = (a: GitHubIssue, b: GitHubIssue): { score: number } => {
  const aw = normalizeWords(`${a.title} ${a.body ?? ''}`);
  const bw = normalizeWords(`${b.title} ${b.body ?? ''}`);
  const score = jaccard(aw, bw);
  return { score };
};

const DEDUPE_MARKER = '<!-- hecli-dedupe -->';

const alreadyCommented = async (repo: string, number: number): Promise<boolean> => {
  try {
    const comments = await listIssueComments({ repo, number, limit: 100 });
    return comments.some((c) => String(c.body ?? '').includes(DEDUPE_MARKER));
  } catch {
    return false;
  }
};

const formatDedupeComment = (target: GitHubIssue, dups: Array<{ issue: GitHubIssue; score: number }>): string => {
  const lines: string[] = [];
  lines.push(DEDUPE_MARKER);
  lines.push('Possible duplicates detected by `hecli dedupe`:');
  lines.push('');
  for (const d of dups) {
    const pct = Math.round(d.score * 100);
    lines.push(`- #${d.issue.number} (${pct}% match) — ${d.issue.title}`);
    lines.push(`  ${d.issue.url}`);
  }
  lines.push('');
  lines.push('_Heuristic match only; please verify before closing._');
  return lines.join('\n');
};

export const dedupeCommand = new Command('dedupe').description('Find duplicate issues');

/**
 * Usage:
 *   hecli dedupe <issue-number>
 *   hecli dedupe --repo owner/repo --auto
 */
dedupeCommand
  .argument('[issue-number]', 'Issue number to analyze')
  .option('--repo <owner/repo>', 'GitHub repository (owner/repo)')
  .option('--auto', 'Scan issues and comment on duplicates')
  .option('--days <n>', 'Auto-mode: lookback window (updated in last N days)', '14')
  .option('--max-issues <n>', 'Auto-mode: max issues to scan', '30')
  .option('--min-score <n>', 'Minimum similarity score (0-1) to treat as duplicate', '0.35')
  .option('--limit <n>', 'Max results per search', '20')
  .option('--dry-run', 'Auto-mode: do not post comments')
  .action(async (issueNumberRaw: string | undefined, options) => {
    const spinner = ora('Preparing duplicate scan...').start();
    try {
      const repo = await resolveRepo(options.repo ? String(options.repo) : undefined);
      const limit = parseInt(String(options.limit ?? '20'), 10);

      if (options.auto) {
        const days = parseInt(String(options.days ?? '14'), 10);
        const maxIssues = parseInt(String(options.maxIssues ?? '30'), 10);
        const minScore = Number(String(options.minScore ?? '0.35'));
        const threshold = Number.isFinite(minScore) ? Math.max(0, Math.min(1, minScore)) : 0.35;

        const since = isoDateDaysAgo(Number.isFinite(days) ? Math.max(0, days) : 14);
        spinner.text = `Listing issues updated since ${since}...`;

        const listed = await listIssuesBySearch({ repo, search: `is:issue is:open updated:>=${since}`, limit: maxIssues });

        spinner.text = `Scanning ${listed.length} issues for duplicates...`;

        let commented = 0;
        for (const it of listed) {
          const target = await viewIssue({ repo, number: it.number });

          // Skip if we've already commented before.
          if (!options.dryRun) {
            const exists = await alreadyCommented(repo, target.number);
            if (exists) continue;
          }

          // Build non-AI queries in auto mode for cost control.
          const summaryLine = target.title;
          const queries = buildQueries(repo, target, summaryLine);

          const results = await Promise.all(queries.map((q) => searchIssues({ query: q, limit })));
          const flat = results.flat();

          const seen = new Set<string>();
          const uniq = flat.filter((r) => {
            if (seen.has(r.url)) return false;
            seen.add(r.url);
            return true;
          });

          const candidates = uniq
            .filter((r) => r.number !== target.number)
            .filter((r) => r.repository?.nameWithOwner === repo)
            .slice(0, 8);

          const full: GitHubIssue[] = [];
          for (const c of candidates) {
            try {
              full.push(await viewIssue({ repo, number: c.number }));
            } catch {
              // ignore
            }
          }

          const scored = full
            .map((i) => ({ issue: i, score: likelyDuplicate(target, i).score }))
            .filter((x) => x.score >= threshold)
            .sort((a, b) => b.score - a.score)
            .slice(0, 5);

          if (!scored.length) continue;

          if (options.dryRun) {
            logger.info(`Would comment on #${target.number} with ${scored.length} duplicates.`);
            continue;
          }

          const body = formatDedupeComment(target, scored);
          await commentOnIssue({ repo, number: target.number, body });
          commented += 1;
        }

        spinner.stop();
        console.log(section(`Dedupe auto report (${repo})`));
        console.log(
          boxed(
            [`Scanned: ${listed.length}`, `Commented: ${commented}`, options.dryRun ? 'Mode: dry-run' : 'Mode: comment'].join('\n'),
            { title: 'Summary', tone: 'cyan' }
          )
        );
        return;
      }

      // Single-issue mode
      if (!issueNumberRaw) throw new Error('Issue number required (or use --auto)');
      const number = parseInt(issueNumberRaw, 10);
      if (!Number.isFinite(number)) throw new Error(`Invalid issue number: ${issueNumberRaw}`);

      spinner.text = 'Loading issue...';
      const issue = await viewIssue({ repo, number });

      spinner.text = 'Summarizing target issue...';
      let summary = '';
      try {
        summary = await aiSummarize(issue);
      } catch {
        summary = `${issue.title}`;
      }

      const summaryLine = summary.split(/\r?\n/)[0] || issue.title;
      const queries = buildQueries(repo, issue, summaryLine);

      spinner.text = `Searching for duplicates (${queries.length} queries)...`;
      const results = await Promise.all(queries.map((q) => searchIssues({ query: q, limit })));

      const flat = results.flat();
      const seen = new Set<string>();
      const uniq = flat.filter((r) => {
        if (seen.has(r.url)) return false;
        seen.add(r.url);
        return true;
      });

      const candidates = uniq
        .filter((r) => r.number !== issue.number)
        .filter((r) => r.repository?.nameWithOwner === repo)
        .slice(0, 10);

      const full = [] as GitHubIssue[];
      for (const c of candidates) {
        try {
          const i = await viewIssue({ repo, number: c.number });
          full.push(i);
        } catch {
          // ignore
        }
      }

      const scored = full
        .map((i) => ({ issue: i, score: likelyDuplicate(issue, i).score }))
        .filter((x) => x.score >= 0.25)
        .sort((a, b) => b.score - a.score);

      spinner.stop();

      console.log(section(`Duplicate report (${repo} #${issue.number})`));
      console.log(
        boxed(`${chalk.white.bold(issue.title)}\n${chalk.gray(issue.url)}\n\n${chalk.gray('AI summary:')} ${summaryLine}`, {
          title: 'Target',
          tone: 'cyan',
        })
      );

      if (!scored.length) {
        console.log(boxed('No strong duplicates detected (heuristic).', { title: 'Result', tone: 'green' }));
        logger.info('Tip: widen search by adding more context to the issue title/body.');
        return;
      }

      const lines = scored.map((s) => {
        const pct = Math.round(s.score * 100);
        return `${chalk.green('#' + s.issue.number)} ${chalk.white(s.issue.title)} ${chalk.gray(`(${pct}% match)`)}\n  ${chalk.gray(
          s.issue.url
        )}`;
      });

      console.log(boxed(lines.join('\n\n'), { title: `${scored.length} likely duplicates`, tone: 'yellow' }));
    } catch (e) {
      spinner.fail('Dedupe failed');
      logger.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    }
  });
