import { Command } from 'commander';
import chalk from 'chalk';

import { RalphLoopManager } from '../ralph/loop-manager';
import { loadRalphState, isPidAlive, tryKillPid } from '../ralph/state';
import type { RalphOptions } from '../ralph/types';
import { boxed, section } from '../utils/ui';
import { logger } from '../utils/logger';

let singleton: RalphLoopManager | null = null;

const getManager = () => {
  if (!singleton) singleton = new RalphLoopManager();
  return singleton;
};

export const ralphCommand = new Command('ralph')
  .description('Run the Ralph Wiggum loop: keep iterating until completion conditions are met')
  .argument('[prompt]', 'The task prompt to loop on')
  .option('--completion-promise <phrase>', 'Magic phrase that exits loop (ex: ALL_TESTS_PASSING)')
  .option('--max-iterations <n>', 'Safety limit (default: 100)', (v) => Number(v))
  .option('--cooldown-ms <n>', 'Pause between iterations', (v) => Number(v))
  .option('--persist-state', 'Persist loop state to .hecli/ralph/state.json', true)
  .option('--no-persist-state', 'Disable persistence')
  .option('--cmd <command>', 'Command to run each iteration (default: rovodev)')
  .option('--args <args...>', 'Args passed to --cmd')
  .option('--verify <cmd...>', 'Verification commands run after completion promise (default: npm test, npm run build)')
  .option('--status', 'Show current Ralph status')
  .option('--cancel', 'Cancel a running Ralph loop (best-effort: reads .hecli/ralph/state.json PID)')
  .option('--resume', 'Resume from .hecli/ralph/state.json in current directory', false)
  .action(async (prompt: string | undefined, options) => {
    const mgr = getManager();

    if (options.cancel) {
      // Cross-process cancel: if a loop is running in another process, signal its PID.
      const disk = loadRalphState(process.cwd());
      if (disk?.pid && disk.running && isPidAlive(disk.pid)) {
        const ok = tryKillPid(disk.pid);
        console.log(
          boxed(
            ok ? chalk.yellow(`Sent SIGTERM to Ralph pid=${disk.pid}.`) : chalk.red(`Failed to signal pid=${disk.pid}.`),
            { title: 'ralph', tone: ok ? 'yellow' : 'red' }
          )
        );
        return;
      }

      // Fallback: cancel in-process (only works within the same invocation).
      mgr.stopLoop();
      console.log(boxed(chalk.yellow('Ralph loop cancelled.'), { title: 'ralph', tone: 'yellow' }));
      return;
    }

    if (options.status) {
      const disk = loadRalphState(process.cwd());
      const st = disk
        ? {
            running: Boolean(disk.running) && Boolean(disk.pid) && (disk.pid ? isPidAlive(disk.pid) : false),
            iteration: disk.iteration,
            reason: disk.reason,
            startedAt: disk.startedAt,
            stoppedAt: disk.stoppedAt,
            prompt: disk.prompt,
            options: disk.options,
            lastResult: disk.lastResult,
          }
        : mgr.getStatus();
      console.log(section('Ralph Status'));
      console.log(
        boxed(
          [
            `${chalk.gray('running:')} ${chalk.white(String(st.running))}`,
            `${chalk.gray('iteration:')} ${chalk.white(String(st.iteration))}`,
            st.reason ? `${chalk.gray('reason:')} ${chalk.white(st.reason)}` : '',
            st.startedAt ? `${chalk.gray('startedAt:')} ${chalk.white(st.startedAt)}` : '',
            st.stoppedAt ? `${chalk.gray('stoppedAt:')} ${chalk.white(st.stoppedAt)}` : '',
            st.options?.completionPromise
              ? `${chalk.gray('completionPromise:')} ${chalk.white(st.options.completionPromise)}`
              : `${chalk.gray('completionPromise:')} ${chalk.gray('none')}`,
            st.prompt ? `${chalk.gray('prompt:')} ${chalk.white(st.prompt)}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
          { title: 'ralph', tone: st.running ? 'cyan' : st.reason === 'completed' ? 'green' : 'gray' }
        )
      );

      if (st.lastResult) {
        console.log(section('Last iteration'));
        const last = st.lastResult;
        console.log(
          boxed(
            [
              `${chalk.gray('iteration:')} ${chalk.white(String(last.iteration))}`,
              `${chalk.gray('ok:')} ${last.ok ? chalk.green('true') : chalk.red('false')}`,
              `${chalk.gray('completionDetected:')} ${last.completionDetected ? chalk.green('true') : chalk.yellow('false')}`,
              last.modifiedFiles?.length ? `${chalk.gray('modifiedFiles:')} ${chalk.white(String(last.modifiedFiles.length))}` : '',
              last.commits?.length ? `${chalk.gray('commits:')} ${chalk.white(String(last.commits.length))}` : '',
              last.errorSignature ? `${chalk.gray('errorSignature:')}\n${chalk.gray(last.errorSignature)}` : '',
            ]
              .filter(Boolean)
              .join('\n'),
            { title: 'iteration', tone: last.completionDetected ? 'green' : last.ok ? 'cyan' : 'red' }
          )
        );
      }

      return;
    }

    if (options.resume) {
      const ok = mgr.resumeFromDisk();
      if (!ok) {
        logger.error('No .hecli/ralph/state.json found in current directory to resume.');
        process.exit(1);
      }

      logger.info('Resumed Ralph loop from disk state.');

      // Keep process alive while running.
      await new Promise<void>((resolve) => {
        const tick = () => {
          const st = mgr.getStatus();
          if (!st.running) {
            resolve();
            return;
          }
          setTimeout(tick, 350);
        };
        tick();
      });

      return;
    }

    if (!prompt) {
      logger.error('Prompt required (or use --status / --cancel).');
      process.exit(1);
    }

    const ralphOptions: RalphOptions = {
      completionPromise: options.completionPromise ? String(options.completionPromise) : undefined,
      maxIterations: typeof options.maxIterations === 'number' ? options.maxIterations : undefined,
      cooldownMs: typeof options.cooldownMs === 'number' ? options.cooldownMs : undefined,
      persistState: Boolean(options.persistState),
      command: options.cmd ? String(options.cmd) : undefined,
      args: Array.isArray(options.args) ? options.args.map(String) : undefined,
      verificationCommands: Array.isArray(options.verify) ? options.verify.map(String) : undefined,
    };

    console.log(section('Ralph Loop'));
    console.log(
      boxed(
        [
          `${chalk.gray('prompt:')} ${chalk.white(prompt)}`,
          `${chalk.gray('maxIterations:')} ${chalk.white(String(ralphOptions.maxIterations ?? 100))}`,
          `${chalk.gray('cooldownMs:')} ${chalk.white(String(ralphOptions.cooldownMs ?? 500))}`,
          `${chalk.gray('command:')} ${chalk.white(String(ralphOptions.command ?? 'rovodev'))}`,
          ralphOptions.completionPromise
            ? `${chalk.gray('completionPromise:')} ${chalk.white(String(ralphOptions.completionPromise))}`
            : `${chalk.gray('completionPromise:')} ${chalk.gray('none')}`,
          `${chalk.gray('persistState:')} ${chalk.white(String(ralphOptions.persistState ?? true))}`,
        ].join('\n'),
        { title: 'ralph', tone: 'cyan' }
      )
    );

    try {
      mgr.startLoop(prompt, ralphOptions);
    } catch (err) {
      logger.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    }

    logger.info('Ralph loop started. Use `hecli ralph --status` to check progress, `hecli ralph --cancel` to stop.');

    // Keep process alive while running.
    await new Promise<void>((resolve) => {
      const tick = () => {
        const st = mgr.getStatus();
        if (!st.running) {
          resolve();
          return;
        }
        setTimeout(tick, 350);
      };
      tick();
    });

    const st = mgr.getStatus();
    if (st.reason === 'completed') {
      logger.success('Ralph completed successfully.');
      process.exitCode = 0;
      return;
    }

    if (st.reason === 'max_iterations') {
      logger.warn('Ralph reached max iterations without completing.');
      process.exitCode = 1;
      return;
    }

    if (st.reason === 'cancelled') {
      logger.warn('Ralph was cancelled.');
      process.exitCode = 1;
      return;
    }

    process.exitCode = st.lastResult?.ok ? 0 : 1;
  });
