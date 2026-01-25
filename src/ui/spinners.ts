import ora, { type Ora, type Spinner } from 'ora';
import chalk from 'chalk';
import cliProgress from 'cli-progress';

export type SpinnerKind = 'startup' | 'network' | 'agent' | 'db' | 'deploy' | 'sync' | 'generic';

// Ora's Spinner type expects a mutable `string[]` for `frames`, so avoid `as const` here.
const spinnerFrames: Record<SpinnerKind, Spinner> = {
  startup: {
    interval: 70,
    frames: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'],
  },
  network: {
    interval: 90,
    frames: ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█', '▇', '▆', '▅', '▄', '▃', '▂'],
  },
  agent: {
    interval: 80,
    frames: ['◐', '◓', '◑', '◒'],
  },
  db: {
    interval: 95,
    frames: ['⣿', '⣽', '⣻', '⢿', '⡿', '⣟', '⣯', '⣷'],
  },
  deploy: {
    interval: 85,
    frames: ['⇢  ', ' ⇢ ', '  ⇢', ' ⇠ ', '⇠  ', ' ⇠ '],
  },
  sync: {
    interval: 75,
    frames: ['⟲', '⟳'],
  },
  generic: {
    interval: 80,
    frames: ['···', '●··', '·●·', '··●'],
  },
};

export const createSpinner = (text: string, kind: SpinnerKind = 'generic'): Ora => {
  return ora({
    text,
    spinner: spinnerFrames[kind],
  });
};

export type MultiSpinnerItem = {
  id: string;
  text: string;
  kind?: SpinnerKind;
};

/**
 * Multi-line spinner manager for parallel tasks.
 */
export class MultiSpinner {
  private spinners = new Map<string, Ora>();

  start(items: MultiSpinnerItem[]): void {
    for (const [idx, item] of items.entries()) {
      const sp = createSpinner(item.text, item.kind ?? 'generic');
      sp.indent = idx * 0; // keep for future; indentation kept minimal
      sp.start();
      this.spinners.set(item.id, sp);
    }
  }

  update(id: string, text: string): void {
    const s = this.spinners.get(id);
    if (!s) return;
    s.text = text;
  }

  succeed(id: string, text?: string): void {
    const s = this.spinners.get(id);
    if (!s) return;
    s.succeed(text);
    this.spinners.delete(id);
  }

  fail(id: string, text?: string): void {
    const s = this.spinners.get(id);
    if (!s) return;
    s.fail(text);
    this.spinners.delete(id);
  }

  stopAll(): void {
    for (const s of this.spinners.values()) s.stop();
    this.spinners.clear();
  }
}

export const animateSuccess = async (message: string, ms = 450): Promise<void> => {
  const s = createSpinner(chalk.green(message), 'generic').start();
  await new Promise((r) => setTimeout(r, ms));
  s.succeed(chalk.green(message));
};

export const animateFailure = async (message: string, ms = 450): Promise<void> => {
  const s = createSpinner(chalk.red(message), 'generic').start();
  await new Promise((r) => setTimeout(r, ms));
  s.fail(chalk.red(message));
};

export type ProgressTask = {
  id: string;
  label: string;
  total: number;
};

/**
 * Non-interactive multi-progress bars (useful when blessed TUI isn't desired).
 *
 * Note: cli-progress renders best in TTY; for non-TTY contexts, callers should
 * fall back to simple logging.
 */
export class MultiProgress {
  private bars: cliProgress.MultiBar | null = null;
  private barMap = new Map<string, cliProgress.SingleBar>();

  start(tasks: ProgressTask[]): void {
    if (this.bars) return;

    this.bars = new cliProgress.MultiBar(
      {
        clearOnComplete: false,
        hideCursor: true,
        format: `{label} {bar} {percentage}% | {value}/{total}`,
      },
      cliProgress.Presets.shades_grey
    );

    for (const t of tasks) {
      const bar = this.bars.create(t.total, 0, { label: t.label });
      this.barMap.set(t.id, bar);
    }
  }

  update(id: string, value: number): void {
    const bar = this.barMap.get(id);
    if (!bar) return;
    bar.update(Math.max(0, value));
  }

  increment(id: string, delta = 1): void {
    const bar = this.barMap.get(id);
    if (!bar) return;
    bar.increment(delta);
  }

  stop(): void {
    if (!this.bars) return;
    this.bars.stop();
    this.bars = null;
    this.barMap.clear();
  }
}
