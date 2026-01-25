import chalk from 'chalk';
import gradient from 'gradient-string';

export type SemanticTone = 'success' | 'error' | 'warning' | 'info' | 'muted' | 'accent';

// Keep a stable, explicit union for box styles.
export type BoxStyle = 'single' | 'double' | 'round' | 'bold' | 'classic';

export const palette = {
  fg: {
    default: chalk.white,
    muted: chalk.gray,
    subtle: chalk.gray,
  },
  brand: {
    primary: chalk.cyan,
    secondary: chalk.magenta,
  },
  semantic: {
    success: chalk.green,
    error: chalk.red,
    warning: chalk.yellow,
    info: chalk.blue,
    muted: chalk.gray,
    accent: chalk.cyan,
  } satisfies Record<SemanticTone, chalk.Chalk>,
};

export type GradientPreset = 'pastel' | 'teen' | 'atlas' | 'heat' | 'ocean';

export const gradients: Record<GradientPreset, (text: string) => string> = {
  pastel: (t) => gradient.pastel.multiline(t),
  teen: (t) => gradient.teen.multiline(t),
  atlas: (t) => gradient.atlas.multiline(t),
  heat: (t) => gradient(['#ff5f6d', '#ffc371'])(t),
  ocean: (t) => gradient(['#00c6ff', '#0072ff'])(t),
};

export const boxStyles = {
  rounded: 'round',
  double: 'double',
  heavy: 'bold',
} as const satisfies Record<'rounded' | 'double' | 'heavy', BoxStyle>;

export const toneToBorderColor = (tone: SemanticTone): string => {
  switch (tone) {
    case 'success':
      return 'green';
    case 'error':
      return 'red';
    case 'warning':
      return 'yellow';
    case 'info':
      return 'blue';
    case 'accent':
      return 'cyan';
    case 'muted':
    default:
      return 'gray';
  }
};

export const format = {
  badge: (label: string, tone: SemanticTone = 'muted') => palette.semantic[tone].bold(`[${label}]`),
  kv: (k: string, v: string, tone: SemanticTone = 'muted') => `${palette.fg.muted(k)} ${palette.semantic[tone](v)}`,
  dim: (t: string) => palette.fg.muted(t),
};

export const syntax = {
  // Lightweight syntax-ish highlighting for log streams; avoids extra deps.
  highlightLogLine: (line: string) => {
    const s = line;

    // Severity first.
    if (/\b(ERROR|ERR|FATAL)\b/i.test(s)) return chalk.red(s);
    if (/\b(WARN|WARNING)\b/i.test(s)) return chalk.yellow(s);
    if (/\b(INFO)\b/i.test(s)) return chalk.blue(s);
    if (/\b(DEBUG|TRACE)\b/i.test(s)) return chalk.gray(s);

    // Common CLI-ish tokens.
    const withPaths = s.replace(/(\.{0,2}\/[\w\-./]+)|(\b[A-Za-z]:\\[^\s]+\b)/g, (m) => chalk.cyan(m));
    const withNums = withPaths.replace(/\b\d+(?:\.\d+)?\b/g, (m) => chalk.magenta(m));

    const withStrings = withNums
      .replace(/`[^`]*`/g, (m) => chalk.green(m))
      .replace(/"[^"\r\n]*"/g, (m) => chalk.green(m))
      .replace(/'[^'\r\n]*'/g, (m) => chalk.green(m));

    return withStrings;
  },
};
