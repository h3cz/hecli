import type { PrReviewAgent, PrReviewFinding } from './types';
import { uniqueByKey } from './types';

const isTestFile = (p: string) => /(^|\/)(__tests__|tests|test)\//i.test(p) || /\.(test|spec)\.[tj]sx?$/i.test(p);

const isSourceFile = (p: string) => /\.[tj]sx?$/i.test(p) && !isTestFile(p);

const suggestTestPath = (p: string) => {
  // Best-effort suggestion: foo.ts -> foo.test.ts (same dir)
  return p.replace(/\.[tj]sx?$/i, (m) => `.test${m}`);
};

export const testAnalyzer: PrReviewAgent = {
  id: 'test-analyzer',
  title: 'Test Analyzer',
  description: 'Looks for likely untested changes and suggests test cases.',
  async run(input) {
    const findings: PrReviewFinding[] = [];

    const changed = input.files.map((f) => f.path);
    const changedTests = changed.filter(isTestFile);
    const changedSources = changed.filter(isSourceFile);

    // If source changed but no tests changed at all, flag.
    if (changedSources.length > 0 && changedTests.length === 0) {
      findings.push({
        agentId: 'test-analyzer',
        severity: 'warning',
        confidence: 0.65,
        message: `Source files changed (${changedSources.length}) but no test files changed.`,
        suggestion: 'Consider adding/updating tests for the primary behavior changes and edge cases.',
      });
    }

    // Per-file heuristic: if file changed and no companion test exists in diff, suggest.
    for (const f of changedSources) {
      const candidate = suggestTestPath(f);
      const hasCompanionInDiff = changed.includes(candidate);
      if (!hasCompanionInDiff) {
        findings.push({
          agentId: 'test-analyzer',
          severity: 'info',
          confidence: 0.5,
          file: f,
          message: 'Change may need a focused unit/integration test (heuristic).',
          suggestion: `If applicable, add tests near: \`${candidate}\``,
        });
      }
    }

    // Quality heuristic: added assertions? (very rough)
    for (const file of input.files.filter((x) => isTestFile(x.path))) {
      const patch = file.patch || '';
      const added = patch
        .split(/\r?\n/)
        .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
        .map((l) => l.slice(1));

      const hasAssertion = added.some((l) => /\b(expect\(|assert\.|should\.)/.test(l));
      if (added.length > 0 && !hasAssertion) {
        findings.push({
          agentId: 'test-analyzer',
          severity: 'warning',
          confidence: 0.55,
          file: file.path,
          message: 'Test file changed but no new assertions detected (heuristic).',
          suggestion: 'Ensure tests validate outcomes with assertions, not just setup/execution.',
        });
      }
    }

    return uniqueByKey(findings, (x) => `${x.agentId}:${x.file ?? ''}:${x.message}`);
  },
};
