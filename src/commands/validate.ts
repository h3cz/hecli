import { Command } from 'commander';
import ora from 'ora';
import chalk from 'chalk';
import { execSync } from 'child_process';
import inquirer from 'inquirer';
import { runValidator } from '../agents/validator';
import { getTask, getTaskByNumber, updateTask } from '../integrations/supabase';
import { logger } from '../utils/logger';
import { boxed, section } from '../utils/ui';

const statusBadge = (s: string) => {
  const up = s.toUpperCase();
  if (up.includes('PASS') || up === 'APPROVED') return chalk.green.bold(up);
  if (up.includes('WARN')) return chalk.yellow.bold(up);
  if (up.includes('FAIL') || up.includes('BLOCK')) return chalk.red.bold(up);
  return chalk.gray.bold(up);
};

export const validateCommand = new Command('validate')
  .description('Quality check (edge function validator)')
  .argument('[task-id]', 'Task ID, number, or TASK-XXX')
  .option('--diff <diff>', 'Git diff to validate (default: staged changes, fallback: working tree)')
  .option('--skip-ai', 'Skip AI validation; show manual checklist')
  .action(async (taskId: string | undefined, options) => {
    const spinner = ora('Loading task...').start();

    try {
      if (!taskId) {
        spinner.fail('Task ID required');
        process.exit(1);
      }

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

      if (options.skipAi) {
        console.log(section('Manual validation checklist'));
        console.log(
          boxed(
            [
              'Acceptance Criteria: verify each criterion manually',
              'Mobile UI: touch targets ≥44px, responsive layout, no overflow',
              'Accessibility: keyboard nav, focus states, labels, contrast',
              'Security: no secrets, proper auth/RLS, input validation',
              'Performance: avoid unnecessary re-renders, no heavy deps',
            ].join('\n'),
            { title: 'Checklist', tone: 'yellow' }
          )
        );
        return;
      }

      // Get diff
      let diff = options.diff;
      if (!diff) {
        spinner.start('Getting git diff...');
        try {
          diff = execSync('git diff --staged', { encoding: 'utf-8' });
        } catch {
          diff = execSync('git diff', { encoding: 'utf-8' });
        }
      }

      if (!diff || diff.trim().length === 0) {
        spinner.warn('No changes to validate');
        return;
      }

      spinner.start('Calling validator (edge function)...');
      const report = await runValidator(task, diff);
      spinner.stop();

      console.log(section('Validation report'));

      const checks: Array<{ label: string; status?: string }> = [
        { label: 'Acceptance criteria', status: report.acceptance_criteria_check?.status },
        { label: 'Mobile UI', status: report.mobile_ui_check?.status },
        { label: 'Accessibility', status: report.accessibility_check?.status },
        { label: 'Performance', status: report.performance_check?.status },
        { label: 'Security', status: report.security_check?.status },
      ];

      const summary = [
        `${chalk.gray('Overall:')} ${statusBadge(report.status)}`,
        ...checks
          .filter((c) => c.status)
          .map((c) => `${chalk.gray(c.label + ':')} ${statusBadge(String(c.status))}`),
      ].join('\n');

      console.log(boxed(summary, { title: 'Checks', tone: report.status === 'APPROVED' ? 'green' : report.status === 'CHANGES_REQUESTED' ? 'yellow' : 'red' }));

      if (report.overall_assessment) {
        console.log(section('Assessment'));
        console.log(chalk.white(report.overall_assessment));
      }

      if (report.commit_message) {
        console.log(section('Auto-generated commit message'));
        console.log(boxed(report.commit_message, { title: 'git commit -m', tone: 'cyan' }));
      }

      // Persist to task
      await updateTask(task.id, {
        validation_status: report.status,
        validation_report: report,
        status: report.status === 'APPROVED' ? 'in_review' : task.status,
      });

      logger.success('Validation report saved to task');

      // Optional: show detailed arrays
      const dumpArray = (title: string, items?: any[]) => {
        if (!items || items.length === 0) return;
        console.log(section(title));
        console.log(boxed(items.map((x) => (typeof x === 'string' ? `- ${x}` : `- ${JSON.stringify(x)}`)).join('\n'), { title, tone: 'gray' }));
      };

      dumpArray('Blocking issues', report.blocking_issues);
      dumpArray('Warnings', report.warnings);
      dumpArray('Suggestions', report.suggestions);
      dumpArray('Manual testing required', report.manual_testing_required);
    } catch (error) {
      spinner.fail('Validation failed');
      logger.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    }
  });
