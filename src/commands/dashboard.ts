import { Command } from 'commander';
import chalk from 'chalk';

import { createDashboard, type DashboardSnapshot, type AgentRow } from '../ui/dashboard';

const rand = (min: number, max: number) => min + Math.random() * (max - min);

export const dashboardCommand = new Command('dashboard')
  .description('Live TUI dashboard (agents, queue, throughput, logs)')
  .option('--demo', 'Run a local demo (no network) with fake data', true)
  .action(async () => {
    const dash = createDashboard({ title: 'hecli dashboard' });

    // Demo state
    const agents: AgentRow[] = [
      { id: 'a1', name: 'intake', state: 'running', task: 'Parse incoming task payload', progress: 0.12, etaSeconds: 220, tokensUsed: 1400 },
      { id: 'a2', name: 'orchestrator', state: 'running', task: 'Schedule DAG & dependencies', progress: 0.38, etaSeconds: 140, tokensUsed: 2800 },
      { id: 'a3', name: 'validator', state: 'idle', task: '', progress: 0, etaSeconds: undefined, tokensUsed: 900 },
      { id: 'a4', name: 'onboarder', state: 'blocked', task: 'Waiting for repo context', progress: 0.05, etaSeconds: 420, tokensUsed: 600 },
    ];

    const snapshot: DashboardSnapshot = {
      agents,
      queue: [
        { id: 't1', title: 'Create CLI dashboard layout (blessed)' , priority: 'P1' },
        { id: 't2', title: 'Add spinner set + success/failure animations', priority: 'P2' },
        { id: 't3', title: 'Improve CLI startup banner', priority: 'P2' },
      ],
      stats: {
        tasksPerMin: 2.4,
        tokensPerMin: 1350,
        tokensTotal: 5700,
      },
      logs: [],
    };

    const startAt = Date.now();

    dash.start();
    dash.update(snapshot);

    const tick = () => {
      // Progress evolution
      for (const a of agents) {
        if (a.state !== 'running') continue;
        a.progress = Math.min(1, a.progress + rand(0.005, 0.03));
        a.etaSeconds = Math.max(0, Math.round((1 - a.progress) * rand(120, 420)));
        a.tokensUsed = (a.tokensUsed ?? 0) + Math.round(rand(10, 45));
        if (a.progress >= 1) a.state = 'done';
      }

      const doneCount = agents.filter((a) => a.state === 'done').length;
      const runningCount = agents.filter((a) => a.state === 'running').length;

      // Throughput mock
      const minutes = (Date.now() - startAt) / 60000;
      snapshot.stats.tasksPerMin = minutes > 0 ? doneCount / minutes : 0;
      snapshot.stats.tokensTotal = agents.reduce((sum, a) => sum + (a.tokensUsed ?? 0), 0);
      snapshot.stats.tokensPerMin = minutes > 0 ? snapshot.stats.tokensTotal / minutes : 0;

      // Logs mock
      const logLine =
        runningCount > 0
          ? `INFO agent:tick running=${runningCount} done=${doneCount} tokens=${snapshot.stats.tokensTotal}`
          : `WARN all agents idle; queue=${snapshot.queue.length}`;

      snapshot.logs.push(logLine);
      if (snapshot.logs.length > 200) snapshot.logs.splice(0, snapshot.logs.length - 200);

      dash.update(snapshot);
    };

    const interval = setInterval(tick, 150);

    // Graceful shutdown
    const shutdown = () => {
      clearInterval(interval);
      dash.stop();
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);

    // keep alive
    await new Promise(() => undefined);
  });
