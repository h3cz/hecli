import { Command } from 'commander';
import ora from 'ora';
import chalk from 'chalk';

import { boxed, section } from '../utils/ui';
import { logger } from '../utils/logger';
import {
  addIssueLabels,
  inferRepoFromGitRemote,
  listIssuesBySearch,
  viewIssue,
  type GitHubIssue,
} from '../utils/github-cli';

const resolveRepo = async (repoFlag?: string): Promise<string> => {
  if (repoFlag) return repoFlag;
  const inferred = await inferRepoFromGitRemote();
  if (inferred) return inferred;
  throw new Error('Repo not provided. Use --repo owner/repo or run inside a git repo with origin remote.');
};

const isoDateDaysAgo = (days: number): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  // YYYY-MM-DD
  return d.toISOString().slice(0, 10);
};

const engagementScore = (issue: GitHubIssue): number => {
  const comments = issue.comments ?? 0;
  const reactions = issue.reactions?.total_count ?? 0;
  return comments + reactions;
};

const isBlocking = (text: string): boolean => {
  const t = text.toLowerCase();
  return /(crash|crashes|freeze|frozen|hang|hung|stuck|deadlock|blocking|blocker|data\s*loss|unusable|cannot\s+use|panic|segfault)/i.test(t);
};

export const oncallCommand = new Command('oncall').description('Oncall triage helpers');

oncallCommand
  .command('triage')
  .description('Find critical issues and optionally auto-label them')
  .option('--repo <owner/repo>', 'GitHub repository (owner/repo)')
  .option('--days <n>', 'Lookback window in days', '7')
  .option('--min-engagement <n>', 'Minimum engagement (comments + reactions)', '10')
  .option('--limit <n>', 'Max issues to inspect', '50')
  .option('--label <label>', 'Label to filter (default: bug)', 'bug')
  .option('--auto-label', 'Auto-add oncall label to critical issues')
  .action(async (options) => {
    const spinner = ora('Fetching recent issues...').start();
    try {
      const repo = await resolveRepo(options.repo ? String(options.repo) : undefined);
      const days = parseInt(String(options.days ?? '7'), 10);
      const minEngagement = parseInt(String(options.minEngagement ?? '10'), 10);
      const limit = parseInt(String(options.limit ?? '50'), 10);
      const label = String(options.label ?? 'bug');

      const since = isoDateDaysAgo(Number.isFinite(days) ? Math.max(0, days) : 7);

      // Use GitHub search syntax via gh: label:bug is:issue is:open updated:>=YYYY-MM-DD
      const search = `is:issue is:open label:${label} updated:>=${since}`;
      const listed = await listIssuesBySearch({ repo, search, limit });

      spinner.text = `Analyzing ${listed.length} issues...`;

      // Pull full issue JSON for reactions+body, but limit concurrency a bit
      const full: GitHubIssue[] = [];
      for (const item of listed) {
        // sequential to be gentle (rate limits)
        const i = await viewIssue({ repo, number: item.number });
        full.push(i);
      }

      const candidates = full
        .map((i) => ({
          issue: i,
          engagement: engagementScore(i),
          blocking: isBlocking(`${i.title}\n${i.body ?? ''}`),
        }))
        .filter((x) => x.engagement >= minEngagement)
        .sort((a, b) => b.engagement - a.engagement);

      const critical = candidates.filter((c) => c.blocking);

      if (options.autoLabel) {
        spinner.text = `Auto-labeling ${critical.length} critical issues...`;
        for (const c of critical) {
          await addIssueLabels({ repo, number: c.issue.number, labels: ['oncall'] });
        }
      }

      spinner.stop();

      const formatLine = (c: { issue: GitHubIssue; engagement: number; blocking: boolean }) => {
        const flag = c.blocking ? chalk.red.bold('BLOCKING') : chalk.gray('review');
        return `${chalk.green('#' + c.issue.number)} ${chalk.white(c.issue.title)} ${chalk.gray(`(engagement ${c.engagement})`)} ${flag}`;
      };

      console.log(section(`Oncall triage (${repo})`));

      if (!candidates.length) {
        console.log(boxed('No issues matched the triage filters.', { title: 'Triage', tone: 'gray' }));
        return;
      }

      console.log(boxed(candidates.slice(0, 30).map(formatLine).join('\n'), { title: 'Top candidates', tone: 'cyan' }));

      if (critical.length) {
        console.log(section('Critical (blocking keyword match)'));
        console.log(boxed(critical.map(formatLine).join('\n'), { title: `${critical.length} critical`, tone: 'red' }));
      } else {
        logger.info('No blocking issues detected by keyword heuristic.');
      }

      if (options.autoLabel) {
        logger.success(`Applied label: oncall (to ${critical.length} issues)`);
      } else {
        logger.info('Tip: re-run with --auto-label to add oncall labels automatically.');
      }
    } catch (e) {
      spinner.fail('Triage failed');
      logger.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    }
  });

oncallCommand
  .command('label')
  .description('Add an oncall label to an issue')
  .argument('<issue-number>', 'Issue number')
  .argument('[label]', 'Label to add (default: oncall)', 'oncall')
  .option('--repo <owner/repo>', 'GitHub repository (owner/repo)')
  .action(async (issueNumberRaw: string, label: string, options) => {
    const spinner = ora('Adding label...').start();
    try {
      const repo = await resolveRepo(options.repo ? String(options.repo) : undefined);
      const number = parseInt(issueNumberRaw, 10);
      if (!Number.isFinite(number)) throw new Error(`Invalid issue number: ${issueNumberRaw}`);

      await addIssueLabels({ repo, number, labels: [label] });
      spinner.succeed(`Added label ${chalk.cyan(label)} to #${number}`);
    } catch (e) {
      spinner.fail('Failed to add label');
      logger.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    }
  });

oncallCommand
  .command('summary')
  .description('Daily oncall summary')
  .option('--repo <owner/repo>', 'GitHub repository (owner/repo)')
  .option('--days <n>', 'Lookback window in days', '1')
  .option('--limit <n>', 'Max issues', '50')
  .action(async (options) => {
    const spinner = ora('Building summary...').start();
    try {
      const repo = await resolveRepo(options.repo ? String(options.repo) : undefined);
      const days = parseInt(String(options.days ?? '1'), 10);
      const limit = parseInt(String(options.limit ?? '50'), 10);

      const since = isoDateDaysAgo(Number.isFinite(days) ? Math.max(0, days) : 1);
      const search = `is:issue is:open label:oncall updated:>=${since}`;

      const listed = await listIssuesBySearch({ repo, search, limit });

      const items: Array<{ issue: GitHubIssue; engagement: number; blocking: boolean }> = [];
      for (const it of listed) {
        const i = await viewIssue({ repo, number: it.number });
        items.push({ issue: i, engagement: engagementScore(i), blocking: isBlocking(`${i.title}\n${i.body ?? ''}`) });
      }

      items.sort((a, b) => b.engagement - a.engagement);
      spinner.stop();

      console.log(section(`Oncall summary (${repo})`));

      if (!items.length) {
        console.log(boxed('No oncall-labeled issues updated in this window.', { title: 'Summary', tone: 'gray' }));
        return;
      }

      const lines = items.map((x) => {
        const sev = x.blocking ? chalk.red('blocking') : chalk.yellow('active');
        return `${chalk.green('#' + x.issue.number)} ${chalk.white(x.issue.title)} ${chalk.gray(`(engagement ${x.engagement})`)} ${sev}`;
      });

      console.log(boxed(lines.join('\n'), { title: `${items.length} issues`, tone: 'cyan' }));
    } catch (e) {
      spinner.fail('Failed to build summary');
      logger.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    }
  });
