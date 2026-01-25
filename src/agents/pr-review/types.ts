export type FindingSeverity = 'critical' | 'warning' | 'info';

export interface PrReviewFinding {
  agentId: PrReviewAgentId;
  severity: FindingSeverity;
  confidence: number; // 0..1
  message: string;
  file?: string;
  suggestion?: string;
  codeSuggestion?: { language?: string; suggestion: string };
}

export type PrReviewAgentId =
  | 'comment-analyzer'
  | 'test-analyzer'
  | 'error-hunter'
  | 'type-analyzer'
  | 'code-reviewer'
  | 'simplifier';

export interface PrReviewAgent {
  id: PrReviewAgentId;
  title: string;
  description: string;
  run(input: import('../../commands/pr-review').PrReviewInput): Promise<PrReviewFinding[]>;
}

export const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

export const confidenceFromSignals = (signals: Array<boolean | number>): number => {
  const values = signals.map((s) => (typeof s === 'number' ? s : s ? 1 : 0));
  const sum = values.reduce((a, b) => a + b, 0);
  const avg = values.length ? sum / values.length : 0;
  return clamp01(avg);
};

export const uniqueByKey = <T>(items: T[], keyFn: (t: T) => string): T[] => {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const it of items) {
    const k = keyFn(it);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(it);
  }
  return out;
};

export const guessLanguage = (filePath: string | undefined): string | undefined => {
  if (!filePath) return undefined;
  const m = filePath.toLowerCase().match(/\.([a-z0-9]+)$/);
  if (!m) return undefined;
  const ext = m[1];
  if (ext === 'ts' || ext === 'tsx') return 'ts';
  if (ext === 'js' || ext === 'jsx') return 'js';
  if (ext === 'md') return 'md';
  if (ext === 'yml' || ext === 'yaml') return 'yaml';
  if (ext === 'json') return 'json';
  if (ext === 'css' || ext === 'scss') return 'css';
  if (ext === 'sql') return 'sql';
  if (ext === 'py') return 'py';
  if (ext === 'go') return 'go';
  if (ext === 'rs') return 'rs';
  return undefined;
};
