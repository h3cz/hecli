import type { PrReviewAgent, PrReviewFinding } from './types';
import { confidenceFromSignals, guessLanguage, uniqueByKey } from './types';

const hasEmptyCatch = (patch: string) => /catch\s*\([^)]*\)\s*\{\s*\}/m.test(patch) || /catch\s*\{\s*\}/m.test(patch);

const hasSwallowedPromise = (patch: string) =>
  /\.catch\(\s*\(.*\)\s*=>\s*\{\s*\}\s*\)/m.test(patch) || /\.catch\(\s*\(.*\)\s*=>\s*null\s*\)/m.test(patch);

const hasUncheckedVoidPromise = (patch: string) => /void\s+[a-zA-Z0-9_$.]+\(/.test(patch);

export const errorHunter: PrReviewAgent = {
  id: 'error-hunter',
  title: 'Error Hunter',
  description: 'Finds silent failures: swallowed exceptions, empty catch blocks, missing boundaries.',
  async run(input) {
    const findings: PrReviewFinding[] = [];

    for (const f of input.files) {
      const patch = f.patch || '';
      if (!patch) continue;

      if (hasEmptyCatch(patch)) {
        const conf = confidenceFromSignals([true, /throw|logger\.|console\./.test(patch) ? 0.3 : 0.7]);
        findings.push({
          agentId: 'error-hunter',
          severity: 'critical',
          confidence: conf,
          file: f.path,
          message: 'Empty catch block detected (likely swallowing an exception).',
          suggestion: 'At minimum log the error; ideally handle or rethrow with context.',
          codeSuggestion: {
            language: guessLanguage(f.path),
            suggestion: 'catch (err) {\n  // TODO: handle error\n  throw err;\n}',
          },
        });
      }

      if (hasSwallowedPromise(patch)) {
        findings.push({
          agentId: 'error-hunter',
          severity: 'warning',
          confidence: 0.65,
          file: f.path,
          message: 'Promise rejection may be swallowed via empty `.catch(...)` handler.',
          suggestion: 'Consider logging or returning a failure state so callers can respond.',
        });
      }

      if (hasUncheckedVoidPromise(patch)) {
        findings.push({
          agentId: 'error-hunter',
          severity: 'info',
          confidence: 0.45,
          file: f.path,
          message: 'Found `void someAsync()` usage (may intentionally ignore errors).',
          suggestion: 'Verify this is safe; if not, await and handle errors appropriately.',
        });
      }

      // UI boundary heuristic
      if (/\.tsx$/i.test(f.path) && /ErrorBoundary/i.test(patch) === false && /throw new Error/.test(patch)) {
        findings.push({
          agentId: 'error-hunter',
          severity: 'info',
          confidence: 0.4,
          file: f.path,
          message: 'React component throws an error (heuristic). Ensure an error boundary exists upstream.',
          suggestion: 'If user-facing, wrap critical routes/components in an error boundary.',
        });
      }
    }

    return uniqueByKey(findings, (x) => `${x.agentId}:${x.file ?? ''}:${x.message}`);
  },
};
