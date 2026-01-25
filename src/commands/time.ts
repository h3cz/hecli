import { Command } from 'commander';
import ora from 'ora';
import chalk from 'chalk';
import { getSupabaseClient, getTask } from '../integrations/supabase';
import { getConfig } from '../utils/config';
import { logger } from '../utils/logger';

function minutesBetween(startIso: string, endIso: string) {
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  return Math.max(0, Math.round((end - start) / 60000));
}

async function refreshTaskTotal(taskId: string) {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('time_entries')
    .select('duration_minutes')
    .eq('task_id', taskId)
    .not('duration_minutes', 'is', null);

  if (error) throw error;
  const total = (data ?? []).reduce((acc: number, r: any) => acc + (r.duration_minutes ?? 0), 0);

  const { error: updateError } = await client.from('tasks').update({ total_time_minutes: total }).eq('id', taskId);
  if (updateError) throw updateError;
  return total;
}

export const timeCommand = new Command('time')
  .description('Time tracking commands')
  .addCommand(
    new Command('start')
      .description('Start a timer for a task')
      .argument('<task-id>', 'Task UUID')
      .action(async (taskId: string) => {
        const spinner = ora('Starting timer...').start();
        try {
          const config = getConfig();
          const existingEntryId = config.get('currentTimerEntryId');
          if (existingEntryId) {
            spinner.fail('A timer is already running. Stop it first: hecz time stop');
            process.exit(1);
          }

          const client = getSupabaseClient();
          const startedAt = new Date().toISOString();

          const { data, error } = await client
            .from('time_entries')
            .insert({ task_id: taskId, started_at: startedAt })
            .select('*')
            .single();

          if (error) throw error;

          config.set('currentTimerEntryId', data.id);
          config.set('currentTimerTaskId', taskId);
          config.set('currentTimerStartedAt', startedAt);

          spinner.succeed('Timer started');
          console.log(chalk.gray(`Entry: ${data.id}`));
          console.log(chalk.gray(`Task:  ${taskId}`));
          console.log(chalk.gray(`Start: ${startedAt}`));
        } catch (error: any) {
          spinner.fail('Failed to start timer');
          logger.error(error?.message ?? String(error));
          process.exit(1);
        }
      }),
  )
  .addCommand(
    new Command('stop')
      .description('Stop the current timer')
      .action(async () => {
        const spinner = ora('Stopping timer...').start();
        try {
          const config = getConfig();
          const entryId = config.get('currentTimerEntryId');
          const taskId = config.get('currentTimerTaskId');
          const startedAt = config.get('currentTimerStartedAt');

          if (!entryId || !taskId || !startedAt) {
            spinner.fail('No running timer found');
            process.exit(1);
          }

          const endedAt = new Date().toISOString();
          const durationMinutes = minutesBetween(startedAt, endedAt);

          const client = getSupabaseClient();
          const { error } = await client
            .from('time_entries')
            .update({ ended_at: endedAt, duration_minutes: durationMinutes })
            .eq('id', entryId);

          if (error) throw error;

          const total = await refreshTaskTotal(taskId);

          config.delete('currentTimerEntryId');
          config.delete('currentTimerTaskId');
          config.delete('currentTimerStartedAt');

          spinner.succeed(`Timer stopped (${durationMinutes}m)`);
          console.log(chalk.gray(`Task total: ${total}m`));
        } catch (error: any) {
          spinner.fail('Failed to stop timer');
          logger.error(error?.message ?? String(error));
          process.exit(1);
        }
      }),
  )
  .addCommand(
    new Command('log')
      .description('Add a manual time entry')
      .argument('<task-id>', 'Task UUID')
      .argument('<minutes>', 'Minutes to log')
      .argument('[description]', 'Optional description')
      .action(async (taskId: string, minutes: string, description?: string) => {
        const spinner = ora('Logging time...').start();
        try {
          const mins = parseInt(minutes, 10);
          if (!Number.isFinite(mins) || mins <= 0) {
            spinner.fail('Minutes must be a positive integer');
            process.exit(1);
          }

          const client = getSupabaseClient();
          const endedAt = new Date();
          const startedAt = new Date(endedAt.getTime() - mins * 60000);

          const { data, error } = await client
            .from('time_entries')
            .insert({
              task_id: taskId,
              started_at: startedAt.toISOString(),
              ended_at: endedAt.toISOString(),
              duration_minutes: mins,
              description: description ?? null,
            })
            .select('*')
            .single();

          if (error) throw error;

          const total = await refreshTaskTotal(taskId);

          spinner.succeed('Time logged');
          console.log(chalk.gray(`Entry: ${data.id}`));
          console.log(chalk.gray(`Task total: ${total}m`));
        } catch (error: any) {
          spinner.fail('Failed to log time');
          logger.error(error?.message ?? String(error));
          process.exit(1);
        }
      }),
  )
  .addCommand(
    new Command('report')
      .description('Show time report')
      .argument('[task-id]', 'Task UUID (optional)')
      .action(async (taskId?: string) => {
        const spinner = ora('Loading time report...').start();
        try {
          const client = getSupabaseClient();

          if (taskId) {
            const [task, entriesRes] = await Promise.all([
              getTask(taskId),
              client
                .from('time_entries')
                .select('*')
                .eq('task_id', taskId)
                .order('started_at', { ascending: false }),
            ]);

            const entries = entriesRes.data ?? [];
            if (entriesRes.error) throw entriesRes.error;

            const total = entries.reduce((acc: number, e: any) => acc + (e.duration_minutes ?? 0), 0);

            spinner.stop();
            console.log('');
            console.log(chalk.cyan(`\u23F1 Time Report`));
            console.log(chalk.gray('─'.repeat(60)));
            console.log(
              `${chalk.green(`#${String(task.task_number).padStart(3, '0')}`)} ${task.title} ${chalk.gray(`(${total}m)`)}\n`,
            );

            for (const e of entries) {
              const when = new Date(e.started_at).toLocaleString();
              const mins = e.duration_minutes ?? 0;
              const desc = e.description ? ` - ${e.description}` : '';
              console.log(`  ${chalk.gray(when)} ${chalk.cyan(`${mins}m`)}${desc}`);
            }

            if (entries.length === 0) {
              console.log(chalk.gray('  no time entries'));
            }
            return;
          }

          // Global report (last 50 entries)
          const { data, error } = await client
            .from('time_entries')
            .select('id, task_id, started_at, ended_at, duration_minutes, description')
            .order('started_at', { ascending: false })
            .limit(50);

          if (error) throw error;
          const entries = data ?? [];

          const totalsByTask = new Map<string, number>();
          for (const e of entries) {
            if (!e.task_id) continue;
            totalsByTask.set(e.task_id, (totalsByTask.get(e.task_id) ?? 0) + (e.duration_minutes ?? 0));
          }

          spinner.stop();
          console.log('');
          console.log(chalk.cyan(`\u23F1 Time Report (recent)`));
          console.log(chalk.gray('─'.repeat(60)));

          if (totalsByTask.size === 0) {
            console.log(chalk.gray('  no time entries'));
            return;
          }

          for (const [tid, total] of totalsByTask.entries()) {
            console.log(`  ${chalk.green(tid)} ${chalk.gray('-')} ${chalk.cyan(`${total}m`)}`);
          }
        } catch (error: any) {
          spinner.fail('Failed to load report');
          logger.error(error?.message ?? String(error));
          process.exit(1);
        }
      }),
  );
