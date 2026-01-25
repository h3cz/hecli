import { Command } from 'commander';
import ora from 'ora';
import chalk from 'chalk';
import { listTasks, getProjectByName } from '../integrations/supabase';
import { logger } from '../utils/logger';

export const listCommand = new Command('list')
  .description('List tasks')
  .option('-p, --project <name>', 'Filter by project')
  .option('-s, --status <status>', 'Filter by status (open, in_progress, in_review, completed)')
  .option('-a, --assigned-to <user>', 'Filter by assignee')
  .option('-l, --limit <number>', 'Limit results', '20')
  .action(async (options) => {
    const spinner = ora('Loading tasks...').start();

    try {
      const filters: { projectId?: string; status?: string; assignedTo?: string } = {};

      if (options.project) {
        const project = await getProjectByName(options.project);
        if (project) {
          filters.projectId = project.id;
        } else {
          spinner.warn(`Project "${options.project}" not found`);
        }
      }

      if (options.status) filters.status = options.status;
      if (options.assignedTo) filters.assignedTo = options.assignedTo;

      const tasks = await listTasks(filters);
      spinner.stop();

      if (tasks.length === 0) {
        logger.info('No tasks found');
        return;
      }

      console.log('');
      console.log(chalk.cyan(`📋 Tasks (${tasks.length})`));
      console.log(chalk.gray('─'.repeat(60)));

      const limit = parseInt(options.limit, 10);
      const displayTasks = tasks.slice(0, limit);

      for (const task of displayTasks) {
        const statusIcon = getStatusIcon(task.status);
        const priorityColor = getPriorityColor(task.priority);
        const projectName = task.projects?.name || task.projects?.display_name || 'none';

        console.log(
          `${statusIcon} ${chalk.green(`#${task.task_number.toString().padStart(3, '0')}`)} ` +
          `${priorityColor(`[${task.priority}]`.padEnd(10))} ` +
          `${chalk.cyan(String(projectName).padEnd(12))} ` +
          `${task.title.slice(0, 40)}${task.title.length > 40 ? '...' : ''}`
        );
      }

      if (tasks.length > limit) {
        console.log(chalk.gray(`\n  ... and ${tasks.length - limit} more tasks`));
      }
    } catch (error) {
      spinner.fail('Failed to list tasks');
      logger.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    }
  });

function getStatusIcon(status: string): string {
  switch (status) {
    case 'open': return '○';
    case 'in_progress': return chalk.yellow('◐');
    case 'in_review': return chalk.magenta('◑');
    case 'completed': return chalk.green('●');
    case 'blocked': return chalk.red('⊗');
    default: return '?';
  }
}

function getPriorityColor(priority: string): (text: string) => string {
  switch (priority) {
    case 'critical': return chalk.red;
    case 'high': return chalk.yellow;
    case 'medium': return chalk.cyan;
    case 'low': return chalk.gray;
    default: return chalk.white;
  }
}
