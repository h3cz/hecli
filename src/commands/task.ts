import { Command } from 'commander';
import ora from 'ora';
import chalk from 'chalk';
import inquirer from 'inquirer';
import { runIntakeConversation } from '../agents/intake';
import { createTask, getProjectByName } from '../integrations/supabase';
import { logger } from '../utils/logger';
import { boxed, prettyTaskId, formatMoney, brand } from '../utils/ui';

export const taskCommand = new Command('task')
  .description('Full AI intake (edge function) to create a structured task')
  .argument('<description>', 'Task description')
  .option('-p, --project <name>', 'Project name (team-voks, ravn, circulo)')
  .option('-t, --type <type>', 'Task type (bug, feature, typo, config, documentation, refactor)')
  .option('--priority <priority>', 'Priority (critical, high, medium, low)')
  .option('--skip-ai', 'Skip AI intake; create task manually')
  .action(async (description: string, options) => {
    const spinner = ora('Preparing task intake...').start();

    try {
      let taskData: Record<string, unknown> = {};
      let estTokens: number | undefined;
      let estCostUsd: number | string | undefined;

      if (options.skipAi) {
        spinner.stop();
        console.log(brand.title('Manual Task Creation'));

        const answers = await inquirer.prompt([
          {
            type: 'input',
            name: 'project',
            message: 'Project (team-voks, ravn, circulo):',
            default: options.project,
          },
          {
            type: 'list',
            name: 'type',
            message: 'Type:',
            choices: ['bug', 'feature', 'typo', 'config', 'documentation', 'refactor'],
            default: options.type ?? 'feature',
          },
          {
            type: 'list',
            name: 'priority',
            message: 'Priority:',
            choices: ['critical', 'high', 'medium', 'low'],
            default: options.priority ?? 'medium',
          },
          {
            type: 'editor',
            name: 'details',
            message: 'Add any extra details (optional):',
          },
        ]);

        taskData = {
          title: description,
          description: [description, answers.details].filter(Boolean).join('\n\n'),
          type: options.type || answers.type,
          priority: options.priority || answers.priority,
          complexity: 'medium',
          status: 'open',
        };

        if (answers.project || options.project) {
          const project = await getProjectByName(String(answers.project || options.project));
          if (project) taskData.project_id = project.id;
        }

        spinner.start('Creating task (no AI)...');
      } else {
        spinner.text = 'Calling intake-agent (edge function)...';
        const { final, transcript } = await runIntakeConversation(description, {
          project: options.project,
          type: options.type,
          priority: options.priority,
        });

        spinner.stop();

        if (transcript.length) {
          console.log(brand.title('AI Intake Conversation'));
          for (const m of transcript) {
            const prefix = m.role === 'agent' ? chalk.cyan('AI>') : chalk.green('YOU>');
            console.log(prefix, chalk.white(m.text));
          }
          console.log('');
        }

        estTokens = final.estimated_tokens;
        estCostUsd = final.estimated_cost_usd;

        if (estTokens || estCostUsd) {
          const costLine = estCostUsd !== undefined ? formatMoney(estCostUsd as any) : 'unknown';
          const preview = `Estimated AI cost: ${chalk.yellow(costLine)}\nEstimated tokens: ${chalk.gray(String(estTokens ?? 'unknown'))}`;
          console.log(boxed(preview, { title: 'Cost Preview', tone: 'cyan' }));

          const confirm = await inquirer.prompt([
            {
              type: 'confirm',
              name: 'ok',
              message: 'Proceed to create this task?',
              default: true,
            },
          ]);
          if (!confirm.ok) {
            console.log(chalk.yellow('Cancelled.'));
            process.exit(0);
          }
        }

        taskData = final.task;

        // allow CLI overrides
        if (options.type) taskData.type = options.type;
        if (options.priority) taskData.priority = options.priority;

        // If intake only returned project name, map it.
        const intakeProject = (taskData.project as any) || options.project;
        if (intakeProject && !taskData.project_id) {
          const project = await getProjectByName(String(intakeProject));
          if (project) taskData.project_id = project.id;
        }

        spinner.start('Creating task...');
      }

      const task = await createTask(taskData);
      spinner.succeed('Task created');

      const projectName = task.projects?.display_name || task.projects?.name || options.project || 'unknown';
      const lines = [
        `${chalk.green.bold(prettyTaskId(task.task_number))}  ${chalk.white.bold(task.title)}`,
        `${chalk.gray('Project:')} ${chalk.white(String(projectName))}`,
        `${chalk.gray('Type:')} ${chalk.white(String(task.type))}   ${chalk.gray('Priority:')} ${chalk.white(String(task.priority))}`,
        task.recommended_tool ? `${chalk.gray('Recommended tool:')} ${chalk.white(String(task.recommended_tool))}` : '',
      ].filter(Boolean);

      console.log('');
      console.log(boxed(lines.join('\n'), { title: 'Task Summary', tone: 'green' }));

      if (estCostUsd !== undefined) {
        logger.info(`Estimated AI cost shown above: ${formatMoney(estCostUsd as any)}`);
      }
    } catch (error: any) {
      spinner.fail('Failed to create task');
      logger.error(error?.message ? String(error.message) : String(error));
      process.exit(1);
    }
  });
