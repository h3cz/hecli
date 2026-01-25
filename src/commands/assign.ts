import { Command } from 'commander';
import ora from 'ora';
import chalk from 'chalk';
import { getTask, getTaskByNumber, updateTask } from '../integrations/supabase';
import { runOnboarder } from '../agents/onboarder';
import { logger } from '../utils/logger';
import { boxed, section } from '../utils/ui';

export const assignCommand = new Command('assign')
  .description('Assign task to a contributor and generate onboarding guide')
  .argument('<task-id>', 'Task ID, number, or TASK-XXX')
  .argument('<user>', 'User ID or username')
  .option('--notify', 'Send notification to assignee')
  .action(async (taskId: string, user: string, options) => {
    const spinner = ora('Assigning task...').start();

    try {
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

      await updateTask(task.id, { assigned_to: user });
      spinner.succeed(`Assigned TASK-${String(task.task_number).padStart(3, '0')} to ${user}`);

      // Onboarding guide
      spinner.start('Generating onboarding guide...');
      const guide = await runOnboarder(task, user);
      spinner.stop();

      console.log(section('Onboarding guide'));
      console.log(boxed(`${chalk.white.bold(guide.title)}\n${chalk.gray(guide.overview)}`, { title: 'Overview', tone: 'cyan' }));

      for (const step of guide.steps) {
        console.log(chalk.yellow.bold(`\n${step.number}. ${step.title}`));
        console.log(chalk.white(step.description));
        if (step.commands?.length) {
          for (const cmd of step.commands) {
            console.log(chalk.green(`$ ${cmd}`));
          }
        }
      }

      if (guide.tips?.length) {
        console.log(section('Tips'));
        console.log(boxed(guide.tips.map((t) => `- ${t}`).join('\n'), { title: 'Tips', tone: 'gray' }));
      }

      console.log(chalk.gray(`\nEstimated time: ${guide.estimatedTime}`));

      if (options.notify) {
        // placeholder
        logger.info(`Notification requested for ${user} (not implemented in CLI).`);
      }
    } catch (error) {
      spinner.fail('Failed to assign task');
      logger.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    }
  });
