import { Command } from 'commander';
import chalk from 'chalk';

import { SessionManager } from '../spawner/session-manager';
import { logger } from '../utils/logger';

const defaultIds = (count: number) => Array.from({ length: count }).map((_, i) => `session-${i + 1}`);

export const spawnCommand = new Command('spawn')
  .description('Spawn multiple CLI sessions (e.g. rovodev) as real child processes')
  .argument('<cmd>', 'Command to spawn (e.g. rovodev)')
  .option('-c, --count <n>', 'Number of sessions to spawn', '1')
  .option('-w, --workdir <dir>', 'Working directory (default: current dir)', '.')
  .option('--no-pty', 'Disable PTY (forces stdio pipes)')
  .option('--tasks <tasks...>', 'Initial prompt/task per session (space separated). If fewer than count, remaining sessions have no task.')
  .option('--dashboard', 'Show blessed dashboard for the spawned sessions', false)
  .action(async (cmd: string, options) => {
    const manager = new SessionManager();

    const count = Number(options.count);
    if (!Number.isFinite(count) || count < 1 || count > 20) {
      throw new Error('--count must be a number between 1 and 20');
    }

    const tasks: string[] = Array.isArray(options.tasks) ? options.tasks.map(String) : [];

    const ids = defaultIds(count);

    for (let i = 0; i < count; i++) {
      const id = ids[i];
      const task = tasks[i];

      const s = manager.spawnSession(
        {
          id,
          workDir: String(options.workdir ?? '.'),
          task,
        },
        {
          command: cmd,
          args: [],
          pty: Boolean(options.pty),
        }
      );

      logger.success(
        `Spawned ${chalk.cyan(id)} pid=${s.pid ?? 'n/a'} cwd=${chalk.gray(s.cwd)}${task ? ` task=${chalk.gray(task)}` : ''}`
      );
    }

    if (options.dashboard) {
      const { createSpawnerDashboard } = await import('../spawner/dashboard-integration');
      const dash = createSpawnerDashboard(manager, { title: `hecli spawn (${cmd})` });
      dash.start();
      const interval = setInterval(() => dash.tick(), 200);

      const shutdown = () => {
        clearInterval(interval);
        dash.stop();
      };

      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);

      await new Promise(() => undefined);
      return;
    }

    // Keep alive while any sessions are running.
    await new Promise<void>((resolve) => {
      const check = () => {
        const running = manager
          .listSessions()
          .some((s) => s.status === 'running' || s.status === 'idle' || s.status === 'new');
        if (!running) resolve();
        else setTimeout(check, 250);
      };
      check();
    });
  });
