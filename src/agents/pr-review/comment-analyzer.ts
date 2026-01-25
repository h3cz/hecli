import type { PrReviewAgent, PrReviewFinding } from './types';
import { confidenceFromSignals, guessLanguage, uniqueByKey } from './types';

const commentLine = (line: string) => {
  const trimmed = line.trim();
  return (
    trimmed.startsWith('//') ||
    trimmed.startsWith('/*') ||
    trimmed.startsWith('*') ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('<!--')
  );
};

const hasOutdatedMarker = (text: string) => /\b(TODO|FIXME|HACK|TEMP|DEPRECATED)\b/i.test(text);

export const commentAnalyzer: PrReviewAgent = {
  id: 'comment-analyzer',
  title: 'Comment Analyzer',
  description: 'Finds outdated/misleading comments and documentation gaps.',
  async run(input) {
    const findings: PrReviewFinding[] = [];

    for (const f of input.files) {
      const patch = f.patch || '';
      if (!patch) continue;

      const added = patch
        .split(/\r?\n/)
        .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
        .map((l) => l.slice(1));

      for (const line of added) {
        if (!commentLine(line)) continue;
        if (!hasOutdatedMarker(line)) continue;

        const conf = confidenceFromSignals([/TODO/i.test(line), /FIXME|HACK/i.test(line), line.length > 15]);
        findings.push({
          agentId: 'comment-analyzer',
          severity: /FIXME|HACK/i.test(line) ? 'warning' : 'info',
          confidence: conf,
          file: f.path,
          message: `New comment includes a maintenance marker: \`${line.trim().slice(0, 120)}\``,
          suggestion:
            'If this is intentional, consider referencing an issue/task ID and clarifying expected cleanup conditions.',
          codeSuggestion: {
            language: guessLanguage(f.path),
            suggestion: line.replace(/\bTODO\b/i, 'TODO(#issue):'),
          },
        });
      }

      // Doc completeness heuristic: changed public exports but no doc comment nearby.
      const addedExports = added.filter((l) => /\bexport\b/.test(l) && /(function|class|interface|type|const)\b/.test(l));
      if (addedExports.length > 0) {
        const hasDoc = added.some((l) => l.trim().startsWith('/**'));
        if (!hasDoc) {
          findings.push({
            agentId: 'comment-analyzer',
            severity: 'info',
            confidence: 0.55,
            file: f.path,
            message: 'Public export added/modified without a nearby doc comment (heuristic).',
            suggestion: 'Add a short JSDoc block explaining intent, inputs/outputs, and edge cases.',
          });
        }
      }
    }

    return uniqueByKey(findings, (x) => `${x.agentId}:${x.file ?? ''}:${x.message}`);
  },
};
