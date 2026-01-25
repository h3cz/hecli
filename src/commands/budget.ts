import { Command } from 'commander';
import ora from 'ora';
import chalk from 'chalk';
import {
  getCurrentBudget,
  deferTaskById,
  listDeferredTasks,
  markDeferredProcessed,
  listTasks,
} from '../integrations/supabase';
import { logger } from '../utils/logger';
import { boxed, progressBar, simpleTable, formatMoney } from '../utils/ui';

const monthStartIso = (d: Date) => {
  const dt = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 0, 0, 0));
  return dt.toISOString();
};

const safeNum = (v: any) => {
  const n = typeof v === 'string' ? Number(v) : v;
  return Number.isFinite(n) ? Number(n) : 0;
};

export const budgetCommand = new Command('budget')
  .description('Budget management')
  .option('--detail', 'Show detailed breakdown by model and project')
  .addCommand(
    new Command('defer')
      .argument('<task-id>', 'Task ID, number, or TASK-XXX')
      .description('Defer a task to save AI budget')
      .action(async (taskId: string) => {
        const spinner = ora('Deferring task...').start();
        try {
          const { task } = await deferTaskById(taskId, 'manual_defer');
          spinner.succeed(`Deferred TASK-${String(task.task_number).padStart(3, '0')} (${task.title})`);
        } catch (e) {
          spinner.fail('Failed to defer task');
          logger.error(e instanceof Error ? e.message : String(e));
          process.exit(1);
        }
      })
  )
  .addCommand(
    new Command('process-deferred')
      .description('Process deferred tasks (run when budget resets)')
      .action(async () => {
        const spinner = ora('Processing deferred queue...').start();
        try {
          const deferred = await listDeferredTasks();
          spinner.stop();

          if (deferred.length === 0) {
            logger.info('No deferred tasks to process');
            return;
          }

          console.log(
            boxed(
              `Found ${deferred.length} deferred task(s).\n` +
                'This CLI will mark them processed (placeholder).\n' +
                'In the full architecture, this should call an agent runner per task.',
              { title: 'Deferred Queue', tone: 'yellow' }
            )
          );

          for (const item of deferred as any[]) {
            await markDeferredProcessed(item.id);
            const t = item.tasks;
            logger.success(`Processed deferred TASK-${String(t?.task_number ?? '').padStart(3, '0')}`);
          }

          logger.success('Deferred queue processed');
        } catch (e) {
          spinner.fail('Failed to process deferred tasks');
          logger.error(e instanceof Error ? e.message : String(e));
          process.exit(1);
        }
      })
  )
  .action(async (options) => {
    const spinner = ora('Loading budget...').start();

    try {
      const budget = await getCurrentBudget();
      spinner.stop();

      if (!budget) {
        logger.warn('No budget data found for current month');
        return;
      }

      const claudePct = (budget.claude_tokens_used / budget.claude_tokens_limit) * 100;
      const gptPct = (budget.gpt_tokens_used / budget.gpt_tokens_limit) * 100;
      const totalCost = safeNum(budget.claude_cost_usd) + safeNum(budget.gpt_cost_usd);
      const totalBudget = safeNum(budget.claude_budget_usd) + safeNum(budget.gpt_budget_usd);

      console.log(
        boxed(
          [
            `${chalk.gray('Month:')} ${new Date(budget.month).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}`,
            '',
            `${chalk.magenta('Claude')}  ${progressBar(claudePct)} ${claudePct.toFixed(1)}%  ${budget.claude_tokens_used.toLocaleString()} / ${budget.claude_tokens_limit.toLocaleString()} tokens  ${formatMoney(budget.claude_cost_usd)} / ${formatMoney(budget.claude_budget_usd)}`,
            `${chalk.green('GPT')}     ${progressBar(gptPct)} ${gptPct.toFixed(1)}%  ${budget.gpt_tokens_used.toLocaleString()} / ${budget.gpt_tokens_limit.toLocaleString()} tokens  ${formatMoney(budget.gpt_cost_usd)} / ${formatMoney(budget.gpt_budget_usd)}`,
            '',
            `${chalk.gray('Total:')} ${formatMoney(totalCost)} / ${formatMoney(totalBudget)}`,
          ].join('\n'),
          { title: 'AI Budget', tone: 'cyan' }
        )
      );

      if (options.detail) {
        const modelRows = [
          {
            model: 'claude',
            tokens: `${budget.claude_tokens_used.toLocaleString()} / ${budget.claude_tokens_limit.toLocaleString()}`,
            cost: `${formatMoney(budget.claude_cost_usd)} / ${formatMoney(budget.claude_budget_usd)}`,
          },
          {
            model: 'gpt',
            tokens: `${budget.gpt_tokens_used.toLocaleString()} / ${budget.gpt_tokens_limit.toLocaleString()}`,
            cost: `${formatMoney(budget.gpt_cost_usd)} / ${formatMoney(budget.gpt_budget_usd)}`,
          },
        ];

        console.log('\n' + chalk.cyan.bold('By model'));
        console.log(
          simpleTable(modelRows, [
            { key: 'model', label: 'Model' },
            { key: 'tokens', label: 'Tokens' },
            { key: 'cost', label: 'Cost (USD)' },
          ])
        );

        // Per-project breakdown (best-effort from tasks table)
        const monthIso = monthStartIso(new Date(budget.month));
        const tasks = await listTasks();
        const monthTasks = (tasks as any[]).filter((t) => (t.created_at ?? '') >= monthIso);

        const byProject = new Map<string, { cost: number; tokens: number; count: number }>();
        for (const t of monthTasks) {
          const project = t.projects?.display_name || t.projects?.name || 'Unassigned';
          const agg = byProject.get(project) ?? { cost: 0, tokens: 0, count: 0 };
          agg.cost += safeNum(t.actual_cost_usd);
          agg.tokens += safeNum(t.actual_tokens_used);
          agg.count += 1;
          byProject.set(project, agg);
        }

        const projectRows = Array.from(byProject.entries())
          .sort((a, b) => b[1].cost - a[1].cost)
          .map(([project, agg]) => ({
            project,
            tasks: String(agg.count),
            tokens: agg.tokens.toLocaleString(),
            cost: formatMoney(agg.cost),
          }));

        console.log('\n' + chalk.cyan.bold('By project (month-to-date, from tasks.actual_*)'));
        console.log(
          simpleTable(projectRows, [
            { key: 'project', label: 'Project' },
            { key: 'tasks', label: 'Tasks' },
            { key: 'tokens', label: 'Tokens' },
            { key: 'cost', label: 'Cost' },
          ])
        );
      }

      const totalPct = totalBudget > 0 ? (totalCost / totalBudget) * 100 : 0;
      if (totalPct > 90) {
        logger.warn('Budget usage is above 90%! Consider deferring non-critical tasks.');
      }
    } catch (error) {
      spinner.fail('Failed to load budget');
      logger.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    }
  });
