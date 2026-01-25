import { Command } from 'commander';
import ora from 'ora';
import chalk from 'chalk';

import { boxed, section } from '../utils/ui';
import { logger } from '../utils/logger';
import { inferRepoFromGitRemote, listIssues, viewIssue } from '../utils/github-cli';
import { createOpenAiChatCompletion } from '../integrations/gpt';

const resolveRepo = async (repoFlag?: string): Promise<string> => {
  if (repoFlag) return repoFlag;
  const inferred = await inferRepoFromGitRemote();
  if (inferred) return inferred;
  throw new Error('Repo not provided. Use --repo owner/repo or run inside a git repo with origin remote.');
};

const extractText = (s: unknown): string => (typeof s === 'string' ? s : s == null ? '' : String(s));

const aiText = async (prompt: string): Promise<string> => {
  const model = process.env.HECLI_ISSUES_MODEL || 'gpt-4o-mini';

  const resp = await createOpenAiChatCompletion({
    model,
    messages: [
      {
        role: 'system',
        content:
          'You are a senior triage engineer. Be concise. When asked for labels/assignee, respond as strict JSON only.',
      },
      { role: 'user', content: prompt },
    ],
    temperature: 0.2,
  });

  const text = (resp as any).choices?.[0]?.message?.content ?? '';
  return String(text).trim();
};

export const issuesCommand = new Command('issues')
  .description('General GitHub issue management')
  .hook('preAction', async () => {
    // best-effort; resolve in each command
  });

issuesCommand
  .command('list')
  .description('List issues')
  .option('--repo <owner/repo>', 'GitHub repository (owner/repo)')
  .option('--label <label>', 'Filter by label')
  .option('--state <state>', 'open|closed|all', 'open')
  .option('--limit <n>', 'Limit results', '30')
  .action(async (options) => {
    const spinner = ora('Loading issues...').start();
    try {
      const repo = await resolveRepo(options.repo ? String(options.repo) : undefined);
      const limit = parseInt(String(options.limit ?? '30'), 10);
      const state = String(options.state ?? 'open') as 'open' | 'closed' | 'all';

      const issues = await listIssues({ repo, label: options.label ? String(options.label) : undefined, state, limit });
      spinner.stop();

      if (!issues.length) {
        logger.info('No issues found.');
        return;
      }

      const lines = issues.map((i) => {
        const labels = i.labels?.map((l) => l.name).join(', ');
        const labelText = labels ? chalk.gray(` [${labels}]`) : '';
        return `${chalk.green('#' + i.number)} ${chalk.white(i.title)}${labelText}`;
      });

      console.log(section(`Issues (${repo})`));
      console.log(boxed(lines.join('\n'), { title: `${issues.length} results`, tone: 'cyan' }));
    } catch (e) {
      spinner.fail('Failed to list issues');
      logger.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    }
  });

issuesCommand
  .command('view')
  .description('View an issue')
  .argument('<number>', 'Issue number')
  .option('--repo <owner/repo>', 'GitHub repository (owner/repo)')
  .action(async (numberRaw: string, options) => {
    const spinner = ora('Loading issue...').start();
    try {
      const repo = await resolveRepo(options.repo ? String(options.repo) : undefined);
      const number = parseInt(numberRaw, 10);
      if (!Number.isFinite(number)) throw new Error(`Invalid issue number: ${numberRaw}`);

      const issue = await viewIssue({ repo, number });
      spinner.stop();

      const labels = issue.labels?.map((l) => l.name).join(', ') || 'none';
      const reactions = issue.reactions?.total_count ?? 0;
      const meta = [
        `${chalk.gray('Repo:')} ${repo}`,
        `${chalk.gray('URL:')} ${issue.url}`,
        `${chalk.gray('State:')} ${issue.state}`,
        `${chalk.gray('Labels:')} ${labels}`,
        `${chalk.gray('Comments:')} ${issue.comments ?? 0}   ${chalk.gray('Reactions:')} ${reactions}`,
      ].join('\n');

      const body = extractText(issue.body).trim();
      const bodyPreview = body ? body : chalk.gray('(no body)');

      console.log(section(`Issue #${issue.number}`));
      console.log(boxed(`${chalk.white.bold(issue.title)}\n\n${meta}\n\n${bodyPreview}`, { title: 'Issue', tone: 'green' }));
    } catch (e) {
      spinner.fail('Failed to load issue');
      logger.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    }
  });

issuesCommand
  .command('summarize')
  .description('AI summary')
  .argument('<number>', 'Issue number')
  .option('--repo <owner/repo>', 'GitHub repository (owner/repo)')
  .action(async (numberRaw: string, options) => {
    const spinner = ora('Summarizing issue...').start();
    try {
      const repo = await resolveRepo(options.repo ? String(options.repo) : undefined);
      const number = parseInt(numberRaw, 10);

      const issue = await viewIssue({ repo, number });

      const prompt = [
        `Summarize this GitHub issue for engineering triage.`,
        `Return markdown with sections: Summary, Steps/Signals, Impact, Suggested Next Action.`,
        '',
        `Title: ${issue.title}`,
        `Body:\n${extractText(issue.body)}`,
      ].join('\n');

      const out = await aiText(prompt);
      spinner.stop();

      console.log(section(`AI Summary (#${number})`));
      console.log(out);
    } catch (e) {
      spinner.fail('Failed to summarize');
      logger.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    }
  });

issuesCommand
  .command('ai-label')
  .description('AI suggests labels')
  .argument('<number>', 'Issue number')
  .option('--repo <owner/repo>', 'GitHub repository (owner/repo)')
  .action(async (numberRaw: string, options) => {
    const spinner = ora('Suggesting labels...').start();
    try {
      const repo = await resolveRepo(options.repo ? String(options.repo) : undefined);
      const number = parseInt(numberRaw, 10);
      const issue = await viewIssue({ repo, number });

      const prompt = [
        `Given this issue, propose labels.`,
        `Respond as strict JSON: {"labels": ["label1", "label2"], "confidence": 0-1, "rationale": "..."}`,
        '',
        `Title: ${issue.title}`,
        `Body:\n${extractText(issue.body)}`,
      ].join('\n');

      const out = await aiText(prompt);
      spinner.stop();

      console.log(section(`AI Label Suggestions (#${number})`));
      console.log(out);
    } catch (e) {
      spinner.fail('Failed to suggest labels');
      logger.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    }
  });

issuesCommand
  .command('ai-assign')
  .description('AI suggests assignee')
  .argument('<number>', 'Issue number')
  .option('--repo <owner/repo>', 'GitHub repository (owner/repo)')
  .action(async (numberRaw: string, options) => {
    const spinner = ora('Suggesting assignee...').start();
    try {
      const repo = await resolveRepo(options.repo ? String(options.repo) : undefined);
      const number = parseInt(numberRaw, 10);
      const issue = await viewIssue({ repo, number });

      const prompt = [
        `Given this issue, suggest the best assignee.`,
        `If unsure, return null.`,
        `Respond as strict JSON: {"assignee": "github_username" | null, "confidence": 0-1, "rationale": "..."}`,
        '',
        `Repo: ${repo}`,
        `Title: ${issue.title}`,
        `Body:\n${extractText(issue.body)}`,
      ].join('\n');

      const out = await aiText(prompt);
      spinner.stop();

      console.log(section(`AI Assignee Suggestion (#${number})`));
      console.log(out);
    } catch (e) {
      spinner.fail('Failed to suggest assignee');
      logger.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    }
  });
