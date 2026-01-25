import * as blessed from 'blessed';
import chalk from 'chalk';
import { gradients, palette, syntax } from './theme';

export type AgentState = 'idle' | 'running' | 'blocked' | 'error' | 'done';

export type AgentRow = {
  id: string;
  name: string;
  state: AgentState;
  task?: string;
  progress: number; // 0..1
  etaSeconds?: number;
  tokensUsed?: number;
};

export type QueueItem = {
  id: string;
  title: string;
  priority?: string;
};

export type ThroughputStats = {
  tasksPerMin: number;
  tokensTotal: number;
  tokensPerMin: number;
};

export type DashboardSnapshot = {
  agents: AgentRow[];
  queue: QueueItem[];
  stats: ThroughputStats;
  logs: string[];
};

export type DashboardOptions = {
  title?: string;
  refreshMs?: number;
};

const stateBadge = (state: AgentState) => {
  switch (state) {
    case 'running':
      return chalk.green('RUN');
    case 'idle':
      return chalk.gray('IDLE');
    case 'blocked':
      return chalk.yellow('WAIT');
    case 'error':
      return chalk.red('ERR');
    case 'done':
      return chalk.cyan('DONE');
  }
};

const formatEta = (etaSeconds?: number) => {
  if (!etaSeconds || etaSeconds <= 0) return '—';
  const m = Math.floor(etaSeconds / 60);
  const s = Math.floor(etaSeconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
};

const bar = (progress01: number, width: number) => {
  const p = Math.max(0, Math.min(1, progress01));
  const filled = Math.round(p * width);
  const empty = Math.max(0, width - filled);
  const color = p > 0.95 ? chalk.red : p > 0.85 ? chalk.yellow : chalk.green;
  return color('█'.repeat(filled)) + chalk.gray('░'.repeat(empty));
};

const padRight = (s: string, w: number) => (s.length >= w ? s.slice(0, w) : s + ' '.repeat(w - s.length));

/**
 * Live dashboard similar to htop/btop, built with blessed.
 *
 * Usage:
 *   const dash = createDashboard();
 *   dash.start();
 *   dash.update(snapshot);
 *   dash.stop();
 */
export const createDashboard = (opts: DashboardOptions = {}) => {
  const screen = blessed.screen({
    smartCSR: true,
    fullUnicode: true,
    title: opts.title ?? 'hecli dashboard',
  });

  // Header
  const header = blessed.box({
    top: 0,
    left: 0,
    height: 6,
    width: '100%',
    tags: true,
    padding: { left: 1, right: 1 },
    style: { fg: 'white', bg: 'black' },
  });

  // Agent grid (htop-style)
  const agentsBox = blessed.box({
    top: 6,
    left: 0,
    height: '50%',
    width: '60%',
    label: ' Agents ',
    tags: true,
    border: { type: 'line' },
    style: { border: { fg: 'cyan' } },
    padding: { left: 1, right: 1 },
  });

  // Queue view
  const queueBox = blessed.box({
    top: 6,
    left: '60%',
    height: '30%',
    width: '40%',
    label: ' Task Queue ',
    tags: true,
    border: { type: 'line' },
    style: { border: { fg: 'magenta' } },
    padding: { left: 1, right: 1 },
  });

  // Stats
  const statsBox = blessed.box({
    top: '36%',
    left: '60%',
    height: '20%',
    width: '40%',
    label: ' Throughput ',
    tags: true,
    border: { type: 'line' },
    style: { border: { fg: 'green' } },
    padding: { left: 1, right: 1 },
  });

  // Logs
  const logsBox = blessed.log({
    bottom: 0,
    left: 0,
    height: '44%',
    width: '100%',
    label: ' Live Logs ',
    tags: true,
    scrollable: true,
    alwaysScroll: true,
    border: { type: 'line' },
    style: { border: { fg: 'gray' } },
    padding: { left: 1, right: 1 },
  });

  screen.append(header);
  screen.append(agentsBox);
  screen.append(queueBox);
  screen.append(statsBox);
  screen.append(logsBox);

  const setHeader = () => {
    const banner = gradients.atlas(`
██╗  ██╗███████╗ ██████╗██╗     ██╗
██║  ██║██╔════╝██╔════╝██║     ██║
███████║█████╗  ██║     ██║     ██║
██╔══██║██╔══╝  ██║     ██║     ██║
██║  ██║███████╗╚██████╗███████╗██║
╚═╝  ╚═╝╚══════╝ ╚═════╝╚══════╝╚═╝
`).trimEnd();

    const hint = palette.fg.muted('q: quit  •  ↑/↓: scroll logs  •  r: refresh');
    header.setContent(`${banner}\n${hint}`);
  };

  setHeader();

  const renderAgents = (agents: AgentRow[]) => {
    const cols = {
      name: 14,
      state: 6,
      progress: 22,
      eta: 6,
      tokens: 10,
      task: 999,
    };

    const head = [
      padRight(chalk.gray('Agent'), cols.name),
      padRight(chalk.gray('St'), cols.state),
      padRight(chalk.gray('Progress'), cols.progress),
      padRight(chalk.gray('ETA'), cols.eta),
      padRight(chalk.gray('Tokens'), cols.tokens),
      chalk.gray('Task'),
    ].join('  ');

    const rows = agents
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((a) => {
        const prog = bar(a.progress, cols.progress);
        const tokens = a.tokensUsed ? a.tokensUsed.toLocaleString() : '—';
        const task = (a.task ?? '').replace(/\s+/g, ' ').trim();
        const taskShown = task.length > 44 ? task.slice(0, 41) + '…' : task;
        return [
          padRight(chalk.white(a.name), cols.name),
          padRight(stateBadge(a.state), cols.state),
          padRight(prog, cols.progress),
          padRight(chalk.gray(formatEta(a.etaSeconds)), cols.eta),
          padRight(chalk.magenta(tokens), cols.tokens),
          chalk.white(taskShown),
        ].join('  ');
      })
      .join('\n');

    agentsBox.setContent([head, chalk.gray('─'.repeat(80)), rows || chalk.gray('No agents yet…')].join('\n'));
  };

  const renderQueue = (queue: QueueItem[]) => {
    if (!queue.length) {
      queueBox.setContent(chalk.gray('Queue empty.')); 
      return;
    }
    const lines = queue.slice(0, 10).map((q, i) => {
      const idx = chalk.gray(String(i + 1).padStart(2, '0'));
      const pr = q.priority ? chalk.yellow(q.priority) : chalk.gray('—');
      const t = q.title.length > 44 ? q.title.slice(0, 41) + '…' : q.title;
      return `${idx}  ${pr}  ${chalk.white(t)}`;
    });
    queueBox.setContent(lines.join('\n'));
  };

  const renderStats = (stats: ThroughputStats) => {
    statsBox.setContent(
      [
        `${palette.fg.muted('Tasks/min:')} ${palette.semantic.info(stats.tasksPerMin.toFixed(1))}`,
        `${palette.fg.muted('Tokens/min:')} ${palette.semantic.accent(stats.tokensPerMin.toFixed(0))}`,
        `${palette.fg.muted('Tokens total:')} ${palette.semantic.muted(stats.tokensTotal.toLocaleString())}`,
      ].join('\n')
    );
  };

  const appendLogs = (lines: string[]) => {
    for (const l of lines) logsBox.add(syntax.highlightLogLine(l));
  };

  const state = {
    started: false,
    lastLogCount: 0,
  };

  const start = () => {
    if (state.started) return;
    state.started = true;

    screen.key(['q', 'C-c'], () => stop());
    screen.key(['up'], () => {
      logsBox.scroll(-1);
      screen.render();
    });
    screen.key(['down'], () => {
      logsBox.scroll(1);
      screen.render();
    });
    screen.key(['r'], () => screen.render());

    screen.render();
  };

  const stop = () => {
    if (!state.started) return;
    state.started = false;
    screen.destroy();
  };

  const update = (snapshot: DashboardSnapshot) => {
    renderAgents(snapshot.agents);
    renderQueue(snapshot.queue);
    renderStats(snapshot.stats);

    // Append only new logs when caller provides cumulative buffer
    if (snapshot.logs.length > state.lastLogCount) {
      appendLogs(snapshot.logs.slice(state.lastLogCount));
      state.lastLogCount = snapshot.logs.length;
    }

    screen.render();
  };

  return { screen, start, stop, update };
};
