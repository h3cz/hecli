import type { PrReviewAgent, PrReviewFinding } from './types';
import { confidenceFromSignals, uniqueByKey } from './types';

const performancePatterns: Array<{ re: RegExp; message: string; severity: 'warning' | 'info' }> = [
  {
    re: /\bfor\s*\(.*\)\s*\{[\s\S]*?await\b/m,
    message: 'Found `await` inside a `for` loop (may be sequential).',
    severity: 'info',
  },
  {
    re: /JSON\.stringify\(/,
    message: 'JSON.stringify used (verify it is not on hot path / large objects).',
    severity: 'info',
  },
];

export const codeReviewer: PrReviewAgent = {
  id: 'code-reviewer',
  title: 'Code Reviewer',
  description: 'General code quality checks: style consistency, best practices, perf footguns.',
  async run(input) {
    const findings: PrReviewFinding[] = [];

    for (const f of input.files) {
      const patch = f.patch || '';
      if (!patch) continue;

      const added = patch
        .split(/\r?\n/)
        .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
        .map((l) => l.slice(1));

      if (added.some((l) => /console\.(log|debug|info|warn|error)\(/.test(l))) {
        findings.push({
          agentId: 'code-reviewer',
          severity: 'warning',
          confidence: 0.7,
          file: f.path,
          message: 'Console logging added. Ensure this is intended for production.',
          suggestion: 'Prefer structured logger utilities or remove before merge for production code.',
        });
      }

      if (added.some((l) => /\bTODO\b/i.test(l))) {
        findings.push({
          agentId: 'code-reviewer',
          severity: 'info',
          confidence: 0.5,
          file: f.path,
          message: 'TODO marker added in code.',
          suggestion: 'If this must ship, add context and a tracking issue/task number.',
        });
      }

      for (const p of performancePatterns) {
        if (p.re.test(patch)) {
          findings.push({
            agentId: 'code-reviewer',
            severity: p.severity,
            confidence: confidenceFromSignals([true, p.severity === 'warning' ? 0.8 : 0.55]),
            file: f.path,
            message: p.message,
            suggestion: 'Consider optimizing if this runs in a hot path or affects UX.',
          });
        }
      }

      // Style heuristic: mixed quotes in same file addition
      const hasSingle = added.some((l) => /'[^']*'/.test(l));
      const hasDouble = added.some((l) => /\"[^\"]*\"/.test(l));
      if (hasSingle && hasDouble) {
        findings.push({
          agentId: 'code-reviewer',
          severity: 'info',
          confidence: 0.4,
          file: f.path,
          message: 'Mixed quote styles detected in added lines (heuristic).',
          suggestion: 'Follow repository conventions / formatter settings to keep style consistent.',
        });
      }
    }

    return uniqueByKey(findings, (x) => `${x.agentId}:${x.file ?? ''}:${x.message}`);
  },
};
