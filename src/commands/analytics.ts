import { Command } from 'commander';
import ora from 'ora';
import chalk from 'chalk';
import { listTasks, getProjects, getCurrentBudget } from '../integrations/supabase';
import { logger } from '../utils/logger';

export const analyticsCommand = new Command('analytics')
  .description('View analytics dashboard')
  .action(async () => {
    const spinner = ora('Loading analytics...').start();

    try {
      const [tasks, projects, budget] = await Promise.all([
        listTasks(),
        getProjects(),
        getCurrentBudget(),
      ]);

      spinner.stop();

      console.log('');
      console.log(chalk.cyan('📈 Analytics Dashboard'));
      console.log(chalk.gray('═'.repeat(50)));

      // Tasks by status
      console.log('');
      console.log(chalk.yellow('Tasks by Status'));
      const statusCounts: Record<string, number> = {};
      for (const task of tasks) {
        statusCounts[task.status] = (statusCounts[task.status] || 0) + 1;
      }
      for (const [status, count] of Object.entries(statusCounts)) {
        const bar = '█'.repeat(Math.min(count, 30));
        console.log(`  ${status.padEnd(15)} ${bar} ${count}`);
      }

      // Tasks by priority
      console.log('');
      console.log(chalk.yellow('Tasks by Priority'));
      const priorityCounts: Record<string, number> = {};
      for (const task of tasks) {
        priorityCounts[task.priority] = (priorityCounts[task.priority] || 0) + 1;
      }
      for (const [priority, count] of Object.entries(priorityCounts)) {
        const bar = '█'.repeat(Math.min(count, 30));
        const color = priority === 'critical' ? chalk.red : priority === 'high' ? chalk.yellow : chalk.cyan;
        console.log(`  ${color(priority.padEnd(15))} ${bar} ${count}`);
      }

      // Tasks by project
      console.log('');
      console.log(chalk.yellow('Tasks by Project'));
      for (const project of projects) {
        const count = tasks.filter((t: { project_id: string }) => t.project_id === project.id).length;
        const bar = '█'.repeat(Math.min(count, 30));
        console.log(`  ${chalk.green(project.name.padEnd(15))} ${bar} ${count}`);
      }

      // Budget summary
      if (budget) {
        console.log('');
        console.log(chalk.yellow('AI Budget Usage'));
        const totalUsed = parseFloat(budget.claude_cost_usd) + parseFloat(budget.gpt_cost_usd);
        const totalBudget = parseFloat(budget.claude_budget_usd) + parseFloat(budget.gpt_budget_usd);
        const pct = (totalUsed / totalBudget) * 100;
        console.log(`  Spent: $${totalUsed.toFixed(2)} / $${totalBudget.toFixed(2)} (${pct.toFixed(1)}%)`);
      }

      console.log('');
    } catch (error) {
      spinner.fail('Failed to load analytics');
      logger.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    }
  });
