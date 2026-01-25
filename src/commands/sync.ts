import { Command } from 'commander';
import ora from 'ora';
import chalk from 'chalk';
import { listTasks, updateTask, getProjects } from '../integrations/supabase';
import { createIssue, getGitHubClient } from '../integrations/github';
import { logger } from '../utils/logger';

export const syncCommand = new Command('sync')
  .description('Sync tasks with GitHub Issues')
  .option('-p, --project <name>', 'Sync specific project only')
  .option('--dry-run', 'Show what would be synced without making changes')
  .option('--pull', 'Pull issues from GitHub to HECZ (not implemented yet)')
  .action(async (options) => {
    const spinner = ora('Loading tasks...').start();

    try {
      // Get tasks without GitHub issues
      const tasks = await listTasks();
      const tasksToSync = tasks.filter((t: any) => !t.github_issue_url && t.status !== 'completed');

      if (tasksToSync.length === 0) {
        spinner.succeed('All tasks are already synced!');
        return;
      }

      spinner.text = `Found ${tasksToSync.length} tasks to sync`;

      // Get projects to determine repo
      const projects = await getProjects();

      if (options.dryRun) {
        spinner.stop();
        console.log('');
        console.log(chalk.yellow('DRY RUN - Would sync these tasks:'));
        for (const task of tasksToSync) {
          const project = projects.find((p: any) => p.id === task.project_id);
          console.log(`  #${task.task_number} → ${project?.github_repo || 'no repo'}`);
        }
        return;
      }

      spinner.stop();
      let syncedCount = 0;
      let errorCount = 0;

      for (const task of tasksToSync) {
        const project = projects.find((p: any) => p.id === task.project_id);
        
        if (!project?.github_repo) {
          logger.warn(`Task #${task.task_number}: No GitHub repo configured for project`);
          continue;
        }

        const [owner, repo] = project.github_repo.split('/');
        if (!owner || !repo) {
          logger.warn(`Task #${task.task_number}: Invalid repo format (expected owner/repo)`);
          continue;
        }

        const taskSpinner = ora(`Syncing #${task.task_number}...`).start();

        try {
          // Create GitHub issue
          const labels = getLabelsForTask(task);
          const body = buildIssueBody(task);
          
          const issue = await createIssue(owner, repo, task.title, body, labels);

          // Update task with GitHub URL
          await updateTask(task.id, {
            github_issue_url: issue.html_url,
            github_issue_number: issue.number,
          });

          taskSpinner.succeed(`#${task.task_number} → ${issue.html_url}`);
          syncedCount++;
        } catch (err) {
          taskSpinner.fail(`#${task.task_number}: ${err instanceof Error ? err.message : 'Failed'}`);
          errorCount++;
        }
      }

      console.log('');
      logger.success(`Synced ${syncedCount} tasks to GitHub Issues`);
      if (errorCount > 0) {
        logger.warn(`${errorCount} tasks failed to sync`);
      }
    } catch (error) {
      spinner.fail('Sync failed');
      logger.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    }
  });

function getLabelsForTask(task: any): string[] {
  const labels: string[] = [];
  
  // Type label
  if (task.type === 'bug') labels.push('bug');
  else if (task.type === 'feature') labels.push('enhancement');
  else if (task.type === 'documentation') labels.push('documentation');
  
  // Priority label
  if (task.priority === 'critical') labels.push('priority: critical');
  else if (task.priority === 'high') labels.push('priority: high');
  
  return labels;
}

function buildIssueBody(task: any): string {
  let body = '';
  
  if (task.description && task.description !== task.title) {
    body += `## Description\n${task.description}\n\n`;
  }
  
  body += `## Details\n`;
  body += `- **Type:** ${task.type}\n`;
  body += `- **Priority:** ${task.priority}\n`;
  body += `- **Complexity:** ${task.complexity || 'medium'}\n`;
  body += `- **HECZ Task:** #${task.task_number}\n`;
  
  if (task.acceptance_criteria) {
    body += `\n## Acceptance Criteria\n`;
    const criteria = typeof task.acceptance_criteria === 'string' 
      ? JSON.parse(task.acceptance_criteria) 
      : task.acceptance_criteria;
    if (Array.isArray(criteria)) {
      for (const c of criteria) {
        body += `- [ ] ${c.description || c}\n`;
      }
    }
  }
  
  body += `\n---\n_Created via HECZ Command Center_`;
  
  return body;
}
