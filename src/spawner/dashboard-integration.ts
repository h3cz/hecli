import { createDashboard, type AgentRow, type DashboardSnapshot } from '../ui/dashboard';
import type { SessionManager } from './session-manager';

export type SpawnerDashboard = {
  start(): void;
  stop(): void;
  tick(): void;
};

/**
 * Adapter: renders live spawned CLI sessions into the existing blessed dashboard UI.
 *
 * Current UI is not a full multi-pane terminal multiplexer; it focuses on:
 * - Session list + status
 * - Last output lines streamed into the logs panel
 *
 * TODO: add true session switching and per-session output panes.
 */
export const createSpawnerDashboard = (manager: SessionManager, opts?: { title?: string }): SpawnerDashboard => {
  const dash = createDashboard({ title: opts?.title ?? 'hecli sessions' });

  const state = {
    startedAt: Date.now(),
    logs: [] as string[],
    lastLogSizeBySession: new Map<string, number>(),
  };

  const buildSnapshot = (): DashboardSnapshot => {
    const sessions = manager.listSessions();

    const agents: AgentRow[] = sessions.map((s) => {
      const snap = s.getSnapshot();
      const progress = snap.status === 'running' ? 0.5 : snap.status === 'done' ? 1 : 0;
      const task = s.getOutputLines().slice(-1)[0] ?? '';

      return {
        id: snap.id,
        name: `${snap.command}`,
        state: snap.status === 'running' ? 'running' : snap.status === 'done' ? 'done' : snap.status === 'error' ? 'error' : 'idle',
        task,
        progress,
        etaSeconds: undefined,
        tokensUsed: undefined,
      };
    });

    // Append new output from sessions into dashboard logs (tail-like)
    for (const s of sessions) {
      const lines = s.getOutputLines();
      const prev = state.lastLogSizeBySession.get(s.id) ?? 0;
      if (lines.length > prev) {
        const delta = lines.slice(prev);
        for (const l of delta.slice(-50)) {
          state.logs.push(`[${s.id}] ${l}`);
        }
        state.lastLogSizeBySession.set(s.id, lines.length);
      }
    }

    if (state.logs.length > 400) state.logs.splice(0, state.logs.length - 400);

    const minutes = (Date.now() - state.startedAt) / 60000;

    return {
      agents,
      queue: [],
      stats: {
        tasksPerMin: minutes > 0 ? agents.filter((a) => a.state === 'done').length / minutes : 0,
        tokensPerMin: 0,
        tokensTotal: 0,
      },
      logs: state.logs,
    };
  };

  const tick = () => {
    dash.update(buildSnapshot());
  };

  return {
    start: () => {
      dash.start();
      tick();
    },
    stop: () => dash.stop(),
    tick,
  };
};
