import { Command } from 'commander';
import ora from 'ora';
import chalk from 'chalk';
import { listTasks, getCurrentBudget, getProjects, countDeferredTasks } from '../integrations/supabase';
import { logger } from '../utils/logger';
import { boxed, progressBar, simpleTable, formatMoney } from '../utils/ui';

export const statusCommand = new Command('status')
  .description('Dashboard view: active tasks, AI budget, deferred queue')
  .action(async () => {
    const spinner = ora('Loading dashboard...').start();

    try {
      const [tasks, budget, projects, deferredCount] = await Promise.all([
        listTasks(),
        getCurrentBudget(),
        getProjects(),
        countDeferredTasks(),
      ]);

      spinner.stop();

      const active = tasks.filter((t: any) => !['completed', 'cancelled'].includes(t.status));

      // Group by project
      const byProject = new Map<string, any[]>();
      for (const t of active) {
        const name = t.projects?.display_name || t.projects?.name || 'Unassigned';
        byProject.set(name, [...(byProject.get(name) ?? []), t]);
      }

      console.log(
        boxed(
          `${chalk.white.bold('Active Tasks')}: ${chalk.green(String(active.length))}\n` +
            `${chalk.white.bold('Deferred queue')}: ${chalk.yellow(String(deferredCount))}`,
          { title: 'HECZ Status', tone: 'green' }
        )
      );

      for (const [projectName, projectTasks] of byProject.entries()) {
        const rows = projectTasks
          .sort((a: any, b: any) => (a.task_number ?? 0) - (b.task_number ?? 0))
          .slice(0, 50)
          .map((t: any) => ({
            id: `TASK-${String(t.task_number).padStart(3, '0')}`,
            title: String(t.title ?? '').slice(0, 48),
            status: t.status,
            prio: t.priority,
          }));

        console.log('');
        console.log(chalk.cyan.bold(projectName));
        console.log(
          simpleTable(rows, [
            { key: 'id', label: 'Task' },
            { key: 'prio', label: 'Priority' },
            { key: 'status', label: 'Status' },
            { key: 'title', label: 'Title' },
          ])
        );
      }

      if (budget) {
        const claudePct = (budget.claude_tokens_used / budget.claude_tokens_limit) * 100;
        const gptPct = (budget.gpt_tokens_used / budget.gpt_tokens_limit) * 100;
        const totalCost = Number(budget.claude_cost_usd) + Number(budget.gpt_cost_usd);
        const totalBudget = Number(budget.claude_budget_usd) + Number(budget.gpt_budget_usd);
        const remainingPct = totalBudget > 0 ? ((totalBudget - totalCost) / totalBudget) * 100 : 0;

        console.log('');
        console.log(
          boxed(
            [
              `${chalk.gray('Claude:')} ${progressBar(claudePct)} ${claudePct.toFixed(1)}%  (${budget.claude_tokens_used.toLocaleString()} / ${budget.claude_tokens_limit.toLocaleString()} tokens)`,
              `${chalk.gray('GPT:')}    ${progressBar(gptPct)} ${gptPct.toFixed(1)}%  (${budget.gpt_tokens_used.toLocaleString()} / ${budget.gpt_tokens_limit.toLocaleString()} tokens)`,
              '',
              `${chalk.gray('Total cost:')} ${formatMoney(totalCost)} / ${formatMoney(totalBudget)}  ${chalk.gray(`(${remainingPct.toFixed(1)}% remaining)`)} `,
            ].join('\n'),
            { title: 'AI Budget', tone: remainingPct < 20 ? 'red' : remainingPct < 50 ? 'yellow' : 'green' }
          )
        );
      }

      // Basic deferred signal per project (if any)
      if (deferredCount > 0) {
        logger.warn(`There are ${deferredCount} deferred task(s). Use: hecz budget process-deferred`);
      }
    } catch (error) {
      spinner.fail('Failed to load status');
      logger.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    }
  });
