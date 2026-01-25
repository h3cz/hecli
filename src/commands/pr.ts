import { Command } from 'commander';
import ora from 'ora';
import { execSync } from 'child_process';
import { getTask, getTaskByNumber, updateTask } from '../integrations/supabase';
import { createPullRequest, linkPrToTask } from '../integrations/github';
import { logger } from '../utils/logger';

function getCurrentGitBranch(): string {
  try {
    const branch = execSync('git branch --show-current', { encoding: 'utf-8' }).trim();
    if (!branch) throw new Error('Empty branch');
    return branch;
  } catch {
    throw new Error('Could not determine current git branch. Are you in a git repo?');
  }
}

function buildPrTitle(task: any): string {
  const taskNumber = task.task_number ?? task.number;
  if (taskNumber) return `#${taskNumber} ${task.title}`;
  return task.title;
}

function buildPrBody(task: any): string {
  const lines: string[] = [];
  lines.push(`## Task #${task.task_number}`);
  lines.push('');
  lines.push(`**Title:** ${task.title}`);
  lines.push(`**Type:** ${task.type}`);
  lines.push(`**Priority:** ${task.priority}`);
  lines.push('');

  if (task.description) {
    lines.push('## Description');
    lines.push(task.description);
    lines.push('');
  }

  if (task.acceptance_criteria) {
    lines.push('## Acceptance Criteria');
    try {
      const criteria =
        typeof task.acceptance_criteria === 'string'
          ? JSON.parse(task.acceptance_criteria)
          : task.acceptance_criteria;
      if (Array.isArray(criteria)) {
        for (const c of criteria) {
          lines.push(`- [ ] ${c.description || c}`);
        }
      } else {
        lines.push(String(task.acceptance_criteria));
      }
    } catch {
      lines.push(String(task.acceptance_criteria));
    }
    lines.push('');
  }

  lines.push('---');
  lines.push('_Created via HECZ CLI_');

  return lines.join('\n');
}

function parseOwnerRepo(githubRepo: string): { owner: string; repo: string } {
  const [owner, repo] = githubRepo.split('/');
  if (!owner || !repo) {
    throw new Error(`Invalid GitHub repo format (expected owner/repo): ${githubRepo}`);
  }
  return { owner, repo };
}

export const prCommand = new Command('pr')
  .description('Create or link a GitHub Pull Request for a task')
  .argument('[task-id]', 'Task ID (uuid) or number')
  .option('--base <branch>', 'Base branch', 'main')
  .option('--head <branch>', 'Head branch (default: current git branch)')
  .action(async (taskId: string | undefined, options) => {
    const spinner = ora('Loading task...').start();

    try {
      if (!taskId) {
        spinner.fail('Task ID required');
        process.exit(1);
      }

      // Fetch task (support both UUID and task number)
      const task = taskId.match(/^\d+$/)
        ? await getTaskByNumber(parseInt(taskId, 10))
        : await getTask(taskId);

      if (!task) {
        spinner.fail('Task not found');
        process.exit(1);
      }

      const project = (task as any).projects;
      const githubRepo = project?.github_repo as string | null | undefined;

      if (!githubRepo) {
        spinner.fail('No GitHub repo configured for this task project');
        process.exit(1);
      }

      const { owner, repo } = parseOwnerRepo(githubRepo);

      const base = options.base as string;
      const head = (options.head as string | undefined) || getCurrentGitBranch();

      spinner.text = 'Creating pull request on GitHub...';

      const prTitle = buildPrTitle(task);
      const prBody = buildPrBody(task);

      const pr = await createPullRequest(owner, repo, prTitle, prBody, head, base);

      await updateTask(task.id, {
        github_pr_url: pr.html_url,
        github_pr_number: pr.number,
        status: task.status === 'open' ? 'in_review' : task.status,
      });

      spinner.succeed(`PR created: ${pr.html_url}`);
    } catch (error) {
      spinner.fail('Failed to create PR');
      logger.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    }
  });

prCommand
  .command('link')
  .description('Link an existing PR URL to a task')
  .argument('<task-id>', 'Task ID (uuid) or number')
  .argument('<pr-url>', 'GitHub pull request URL')
  .action(async (taskId: string, prUrl: string) => {
    const spinner = ora('Linking PR to task...').start();

    try {
      // Fetch to resolve numeric IDs
      const task = taskId.match(/^\d+$/)
        ? await getTaskByNumber(parseInt(taskId, 10))
        : await getTask(taskId);

      if (!task) {
        spinner.fail('Task not found');
        process.exit(1);
      }

      await linkPrToTask(task.id, prUrl);

      spinner.succeed(`Linked PR: ${prUrl}`);
    } catch (error) {
      spinner.fail('Failed to link PR');
      logger.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    }
  });
