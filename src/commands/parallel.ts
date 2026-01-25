import { Command } from 'commander';
import ora from 'ora';
import chalk from 'chalk';
import fs from 'fs';
import path from 'path';

import { ParallelRunner, createDemoExecutor } from '../orchestrator/parallel-runner';
import type { OrchestratorTask, TaskPriority } from '../orchestrator/task-queue';
import { boxed, progressBar, section } from '../utils/ui';
import { MultiProgress } from '../ui/spinners';
import { logger } from '../utils/logger';

interface JsonTaskInput {
  id?: string;
  title?: string;
  description?: string;
  priority?: TaskPriority | number;
  dependsOn?: string[];
  deps?: string[];
  payload?: Record<string, unknown>;
}

const clampPriority = (p: number | undefined): TaskPriority => {
  const n = typeof p === 'number' && Number.isFinite(p) ? Math.trunc(p) : 2;
  if (n <= 0) return 0;
  if (n === 1) return 1;
  if (n === 2) return 2;
  if (n === 3) return 3;
  return 4;
};

const normalizeTasks = (raw: Array<string | JsonTaskInput>): OrchestratorTask[] => {
  return raw.map((t, idx) => {
    if (typeof t === 'string') {
      return {
        id: `task-${idx + 1}`,
        title: t,
        priority: 2,
        dependsOn: [],
      } satisfies OrchestratorTask;
    }

    const title = t.title ?? t.description;
    if (!title) throw new Error(`Task at index ${idx} must have 'title' or 'description'`);

    return {
      id: t.id ?? `task-${idx + 1}`,
      title,
      priority: clampPriority(typeof t.priority === 'number' ? t.priority : undefined),
      dependsOn: t.dependsOn ?? t.deps ?? [],
      payload: t.payload,
    } satisfies OrchestratorTask;
  });
};

const loadTasksFromJson = (filePath: string): OrchestratorTask[] => {
  const abs = path.isAbsolute(filePath) ? filePath : path.join(process.cwd(), filePath);
  const text = fs.readFileSync(abs, 'utf-8');
  const parsed: unknown = JSON.parse(text);

  if (!Array.isArray(parsed)) {
    throw new Error('tasks.json must be a JSON array of tasks');
  }

  return normalizeTasks(parsed as JsonTaskInput[]);
};

export const parallelCommand = new Command('parallel')
  .description('Run multiple tasks with multiple AI agent sessions in parallel (2-10 agents)')
  .option('-a, --agents <n>', 'Number of concurrent agents (2-10)', '3')
  .option('--tasks <file>', 'Path to tasks.json (array of strings or task objects)')
  .option('--retries <n>', 'Max retries per task on failure', '1')
  .argument('[task...]', 'Inline tasks (strings), if --tasks is not provided')
  .action(async (taskArgs: string[], options) => {
    const spinner = ora('Preparing parallel runner...').start();

    try {
      const agents = Number(options.agents);
      if (!Number.isFinite(agents)) throw new Error('--agents must be a number');
      if (agents < 2 || agents > 10) throw new Error('--agents must be between 2 and 10');

      const retries = Number(options.retries);
      if (!Number.isFinite(retries) || retries < 0) throw new Error('--retries must be a number >= 0');

      const tasks: OrchestratorTask[] = options.tasks
        ? loadTasksFromJson(String(options.tasks))
        : normalizeTasks(taskArgs);

      if (tasks.length === 0) {
        spinner.fail('No tasks provided');
        process.exit(1);
      }

      spinner.succeed(`Loaded ${tasks.length} task(s). Spawning ${agents} agent(s)...`);

      const runner = new ParallelRunner({
        tasks,
        executor: createDemoExecutor(),
        options: { agents, maxRetries: retries },
      });

      const multi = process.stdout.isTTY ? new MultiProgress() : null;
      if (multi) {
        multi.start(
          tasks.slice(0, 12).map((t) => ({
            id: t.id,
            label: chalk.cyan(t.id),
            total: 100,
          }))
        );
      }

      // Render loop (simple, non-interactive): print progress snapshots occasionally.
      let lastRender = 0;

      runner.onProgress(() => {
        const now = Date.now();
        if (now - lastRender < 250) return;
        lastRender = now;

        const snap = runner.getQueue().getProgressSnapshot();
        if (multi) {
          for (const p of snap) {
            if (typeof p.percent === 'number') {
              multi.update(p.taskId, Math.round(p.percent));
            }
          }
        }
        const total = snap.length;
        const done = snap.filter((p) => p.status === 'done').length;
        const pct = total > 0 ? (done / total) * 100 : 0;

        const lines = snap
          .slice(0, 15)
          .map((p) => {
            const s = p.status.toUpperCase().padEnd(9);
            const agent = p.assignedAgentId ? chalk.gray(`@${p.assignedAgentId}`) : '';
            const bar = progressBar(p.percent ?? 0, 18);
            const msg = p.message ? chalk.gray(p.message) : '';
            return `${chalk.white(p.taskId)}  ${chalk.cyan(s)} ${bar} ${(p.percent ?? 0).toFixed(0).padStart(3)}% ${agent} ${msg}`;
          })
          .join('\n');

        // Avoid clearing screen (keeps compatibility with non-TTY). Just print compact updates.
        console.log(
          boxed(
            `${chalk.gray('Overall:')} ${progressBar(pct, 24)} ${pct.toFixed(1)}% (${done}/${total})\n\n${lines}`,
            { title: 'Parallel Sessions', tone: pct > 95 ? 'green' : pct > 50 ? 'yellow' : 'cyan' }
          )
        );
      });

      runner.onOutput((evt) => {
        // Stream output (truncate extremely chatty runs later)
        logger.debug(`${evt.agentId}${evt.taskId ? `/${evt.taskId}` : ''}: ${evt.chunk.trimEnd()}`);
      });

      console.log(section('Starting parallel execution'));
      const summary = await runner.start();
      if (multi) multi.stop();

      console.log(section('Summary'));
      console.log(
        boxed(
          [
            `${chalk.gray('Total:')} ${chalk.white(String(summary.total))}`,
            `${chalk.gray('Done:')} ${chalk.green(String(summary.done))}`,
            `${chalk.gray('Error:')} ${summary.error ? chalk.red(String(summary.error)) : chalk.white('0')}`,
            `${chalk.gray('Cancelled:')} ${summary.cancelled ? chalk.yellow(String(summary.cancelled)) : chalk.white('0')}`,
            `${chalk.gray('Duration:')} ${chalk.white(`${(summary.durationMs / 1000).toFixed(1)}s`)}`,
          ].join('\n'),
          { title: 'Parallel Runner', tone: summary.error > 0 ? 'red' : 'green' }
        )
      );

      if (summary.error > 0) {
        process.exitCode = 1;
      }
    } catch (error) {
      spinner.fail('Failed to run parallel tasks');
      logger.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    }
  });
