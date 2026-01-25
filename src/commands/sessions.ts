import { Command } from 'commander';
import chalk from 'chalk';

import { SessionManager } from '../spawner/session-manager';
import { logger } from '../utils/logger';

export const sessionsCommand = new Command('sessions')
  .description('Manage spawned CLI sessions')
  .addCommand(
    new Command('list').description('List active sessions (in current process)').action(() => {
      const manager = new SessionManager();
      const sessions = manager.listSessions();
      if (sessions.length === 0) {
        console.log(chalk.gray('No sessions (note: sessions are per-process for now).'));
        return;
      }

      for (const s of sessions) {
        const snap = s.getSnapshot();
        console.log(`${chalk.cyan(snap.id)}  ${chalk.gray(snap.status)}  pid=${snap.pid ?? 'n/a'}  cwd=${chalk.gray(snap.cwd)}`);
      }
    })
  )
  .addCommand(
    new Command('attach')
      .description('Attach a session to foreground (Ctrl+C to detach)')
      .argument('<id>', 'Session id')
      .action(async (id: string) => {
        const manager = new SessionManager();
        await manager.attachSession(id);
      })
  )
  .addCommand(
    new Command('kill')
      .description('Kill a session')
      .argument('<id>', 'Session id')
      .action((id: string) => {
        const manager = new SessionManager();
        manager.killSession(id);
        logger.success(`Killed ${id}`);
      })
  )
  .addCommand(
    new Command('killall').description('Kill all sessions').action(() => {
      const manager = new SessionManager();
      manager.killAll();
      logger.success('Killed all sessions');
    })
  );
