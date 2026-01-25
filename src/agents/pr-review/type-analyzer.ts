import type { PrReviewAgent, PrReviewFinding } from './types';
import { confidenceFromSignals, guessLanguage, uniqueByKey } from './types';

const anyPattern = /(:\s*any\b|\bas any\b|\bany\[\]|\bunknown as any\b)/;

export const typeAnalyzer: PrReviewAgent = {
  id: 'type-analyzer',
  title: 'Type Analyzer',
  description: 'Flags weak typing (`any`, unsafe assertions) and suggests stricter types.',
  async run(input) {
    const findings: PrReviewFinding[] = [];

    for (const f of input.files) {
      if (!/\.(ts|tsx)$/i.test(f.path)) continue;
      const patch = f.patch || '';
      if (!patch) continue;

      const added = patch
        .split(/\r?\n/)
        .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
        .map((l) => l.slice(1));

      for (const line of added) {
        if (!anyPattern.test(line)) continue;

        const conf = confidenceFromSignals([
          /as any\b/.test(line),
          /:\s*any\b/.test(line),
          line.includes('// TODO') ? 0.8 : 0.6,
        ]);

        findings.push({
          agentId: 'type-analyzer',
          severity: /as any\b/.test(line) ? 'warning' : 'info',
          confidence: conf,
          file: f.path,
          message: `Weak type detected in added code: \`${line.trim().slice(0, 120)}\``,
          suggestion: 'Prefer explicit interfaces/types, generics, or narrowing instead of `any`.',
        });
      }

      if (added.some((l) => /@ts-ignore|@ts-expect-error/.test(l))) {
        findings.push({
          agentId: 'type-analyzer',
          severity: 'warning',
          confidence: 0.7,
          file: f.path,
          message: 'TypeScript suppression comment added (`@ts-ignore` / `@ts-expect-error`).',
          suggestion: 'Try to fix the underlying type issue; document why suppression is necessary if kept.',
          codeSuggestion: {
            language: guessLanguage(f.path),
            suggestion: '// TODO: Replace suppression with proper typing/fix\n',
          },
        });
      }
    }

    return uniqueByKey(findings, (x) => `${x.agentId}:${x.file ?? ''}:${x.message}`);
  },
};
