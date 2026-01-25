import chalk from 'chalk';
import boxen from 'boxen';
import gradient from 'gradient-string';

export type BadgeTone = 'green' | 'yellow' | 'red' | 'gray' | 'cyan' | 'magenta' | 'blue';

export const brand = {
  banner: (text: string) => gradient.pastel.multiline(text),
  title: (text: string) => gradient.teen(text),
};

export const badge = (label: string, tone: BadgeTone = 'gray') => {
  const c = (chalk as any)[tone] ?? chalk.gray;
  return c.bold(`[${label}]`);
};

export const boxed = (content: string, opts?: { title?: string; tone?: BadgeTone }) => {
  const borderColor = (opts?.tone ?? 'green') as any;
  const title = opts?.title ? chalk.white.bold(opts.title) : undefined;
  return boxen(content, {
    padding: 1,
    margin: 0,
    borderStyle: 'round',
    borderColor,
    title,
    titleAlignment: 'left',
  });
};

export const section = (title: string) => `\n${chalk.cyan.bold(title)}\n${chalk.gray('─'.repeat(Math.min(60, title.length + 10)))}`;

export const floatOrZero = (v: string) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export const formatMoney = (usd: number | string | null | undefined) => {
  const n = typeof usd === 'string' ? floatOrZero(usd) : (usd ?? 0);
  return `$${n.toFixed(2)}`;
};

export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export const progressBar = (percentage: number, width = 24) => {
  const pct = clamp(percentage, 0, 100);
  const filled = Math.round((pct / 100) * width);
  const empty = width - filled;
  const color = pct > 90 ? chalk.red : pct > 70 ? chalk.yellow : chalk.green;
  return color('█'.repeat(filled) + '░'.repeat(empty));
};

export const simpleTable = (rows: Array<Record<string, string>>, columns: Array<{ key: string; label: string }>) => {
  const widths = columns.map((c) =>
    Math.max(
      c.label.length,
      ...rows.map((r) => (r[c.key] ?? '').length)
    )
  );

  const line = (parts: string[]) => parts.join('  ');

  const header = line(columns.map((c, i) => chalk.gray.bold(c.label.padEnd(widths[i]))));
  const sep = line(columns.map((c, i) => chalk.gray('─'.repeat(widths[i]))));
  const body = rows
    .map((r) => line(columns.map((c, i) => (r[c.key] ?? '').padEnd(widths[i]))))
    .join('\n');

  return [header, sep, body].filter(Boolean).join('\n');
};

export const prettyTaskId = (taskNumber?: number | null) => {
  if (taskNumber === undefined || taskNumber === null) return 'TASK-???';
  return `TASK-${String(taskNumber).padStart(3, '0')}`;
};
