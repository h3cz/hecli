import type { PrReviewAgent, PrReviewFinding } from './types';
import { uniqueByKey } from './types';

const countIndent = (line: string) => {
  const m = line.match(/^(\s+)/);
  return m ? m[1].length : 0;
};

export const simplifier: PrReviewAgent = {
  id: 'simplifier',
  title: 'Simplifier',
  description: 'Suggests simplifications: reduce complexity, duplication, and nesting.',
  async run(input) {
    const findings: PrReviewFinding[] = [];

    for (const f of input.files) {
      const patch = f.patch || '';
      if (!patch) continue;

      const added = patch
        .split(/\r?\n/)
        .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
        .map((l) => l.slice(1));

      // Nesting heuristic: lots of deeply indented lines
      const deep = added.filter((l) => countIndent(l) >= 12);
      if (deep.length >= 8) {
        findings.push({
          agentId: 'simplifier',
          severity: 'info',
          confidence: 0.55,
          file: f.path,
          message: 'Deep nesting detected in added code (heuristic).',
          suggestion: 'Consider extracting helper functions, early returns, or simplifying conditional logic.',
        });
      }

      // Duplication heuristic: repeated exact lines
      const freq = new Map<string, number>();
      for (const l of added.map((x) => x.trim()).filter(Boolean)) {
        freq.set(l, (freq.get(l) ?? 0) + 1);
      }
      const repeats = Array.from(freq.entries()).filter(([, n]) => n >= 3);
      if (repeats.length) {
        findings.push({
          agentId: 'simplifier',
          severity: 'warning',
          confidence: 0.6,
          file: f.path,
          message: 'Potential duplication: some lines are repeated 3+ times in added code.',
          suggestion: 'Consider DRYing repeated logic with helper functions/constants.',
        });
      }

      // Complex boolean heuristic
      if (added.some((l) => /(&&|\|\|).*(&&|\|\|).*(&&|\|\|)/.test(l))) {
        findings.push({
          agentId: 'simplifier',
          severity: 'info',
          confidence: 0.45,
          file: f.path,
          message: 'Complex boolean condition detected (heuristic).',
          suggestion: 'Consider naming sub-conditions to improve readability.',
        });
      }
    }

    return uniqueByKey(findings, (x) => `${x.agentId}:${x.file ?? ''}:${x.message}`);
  },
};
