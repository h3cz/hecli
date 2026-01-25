import { Command } from 'commander';
import ora from 'ora';
import chalk from 'chalk';
import { runOrchestrator } from '../agents/orchestrator';
import { getTask, getTaskByNumber, updateTask } from '../integrations/supabase';
import { logger } from '../utils/logger';
import { boxed, section } from '../utils/ui';

export const workCommand = new Command('work')
  .description('Orchestrated execution (edge function)')
  .argument('[task-id]', 'Task ID, number, or TASK-XXX')
  .option('--tool <tool>', 'Force tool (rovodev, github_api, manual)')
  .action(async (taskId: string | undefined, options) => {
    const spinner = ora('Loading task...').start();

    try {
      if (!taskId) {
        spinner.fail('Task ID required');
        process.exit(1);
      }

      // Fetch task (support TASK-042, number, uuid)
      let task: any;
      if (/^TASK-\d+$/i.test(taskId)) {
        const num = parseInt(taskId.split('-')[1], 10);
        task = await getTaskByNumber(num);
      } else if (taskId.match(/^\d+$/)) {
        task = await getTaskByNumber(parseInt(taskId, 10));
      } else {
        task = await getTask(taskId);
      }

      if (!task) {
        spinner.fail('Task not found');
        process.exit(1);
      }

      spinner.succeed(`Task #${task.task_number}: ${task.title}`);

      if (task.status === 'open') {
        await updateTask(task.id, { status: 'in_progress' });
      }

      spinner.start('Calling orchestrator (edge function)...');
      const orchestration = await runOrchestrator(task, { tool: options.tool });
      spinner.stop();

      const decision = orchestration.routing_decision;
      const tool = decision?.primary_tool ?? orchestration.tool ?? 'manual';
      const model = decision?.ai_model ?? orchestration.model ?? 'none';
      const reasoning = decision?.reasoning ?? orchestration.reasoning ?? '';

      console.log(section('Recommended approach'));
      console.log(
        boxed(
          [
            `${chalk.gray('Tool:')} ${chalk.white(tool)}`,
            `${chalk.gray('AI model:')} ${chalk.white(model)}`,
            decision?.estimated_time ? `${chalk.gray('Est. time:')} ${chalk.white(decision.estimated_time)}` : '',
            decision?.estimated_cost ? `${chalk.gray('Est. cost:')} ${chalk.white(decision.estimated_cost)}` : '',
            decision?.budget_impact ? `${chalk.gray('Budget impact:')} ${chalk.white(decision.budget_impact)}` : '',
            reasoning ? `${chalk.gray('Reasoning:')} ${chalk.white(reasoning)}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
          { title: 'Routing', tone: 'cyan' }
        )
      );

      const ctx = orchestration.execution_plan?.context ?? orchestration.rovodevPrompt;
      if (ctx) {
        console.log(section('Context package being sent'));
        console.log(boxed(ctx, { title: 'Context', tone: 'gray' }));
      }

      // Launch tool (best-effort) - in this environment we just print the command.
      const command = orchestration.execution_plan?.command;
      if (command) {
        console.log(section('Launch'));
        console.log(chalk.green(`$ ${command}`));
        logger.info('Auto-launch is best-effort; run the command above to start execution.');
      } else {
        logger.info('No launch command returned. Use the context above to proceed manually.');
      }
    } catch (error) {
      spinner.fail('Failed');
      logger.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    }
  });
