import type { PrReviewInput } from '../../commands/pr-review';
import type { FindingSeverity, PrReviewAgent, PrReviewAgentId, PrReviewFinding } from './types';

import { commentAnalyzer } from './comment-analyzer';
import { testAnalyzer } from './test-analyzer';
import { errorHunter } from './error-hunter';
import { typeAnalyzer } from './type-analyzer';
import { codeReviewer } from './code-reviewer';
import { simplifier } from './simplifier';

export type PrReviewAspect = 'all' | 'comments' | 'tests' | 'errors' | 'types' | 'quality' | 'simplify';

export interface PrReviewRunOptions {
  aspects: PrReviewAspect[];
  minConfidence: number;
}

export interface PrReviewSummary {
  counts: Record<FindingSeverity, number>;
  hasCritical: boolean;
  hasWarnings: boolean;
  actionItems: string[];
}

export interface PrReviewRunResult {
  findings: PrReviewFinding[];
  byAgent: Record<PrReviewAgentId, PrReviewFinding[]>;
  summary: PrReviewSummary;
  report: string;
}

const AGENTS: PrReviewAgent[] = [commentAnalyzer, testAnalyzer, errorHunter, typeAnalyzer, codeReviewer, simplifier];

const agentEnabled = (agentId: PrReviewAgentId, aspects: PrReviewAspect[]): boolean => {
  if (aspects.includes('all')) return true;

  if (agentId === 'comment-analyzer') return aspects.includes('comments');
  if (agentId === 'test-analyzer') return aspects.includes('tests');
  if (agentId === 'error-hunter') return aspects.includes('errors');
  if (agentId === 'type-analyzer') return aspects.includes('types');
  if (agentId === 'code-reviewer') return aspects.includes('quality');
  if (agentId === 'simplifier') return aspects.includes('simplify');
  return false;
};

const severityRank: Record<FindingSeverity, number> = { critical: 0, warning: 1, info: 2 };

const sortFindings = (a: PrReviewFinding, b: PrReviewFinding) => {
  const s = severityRank[a.severity] - severityRank[b.severity];
  if (s !== 0) return s;
  if (b.confidence !== a.confidence) return b.confidence - a.confidence;
  return (a.file ?? '').localeCompare(b.file ?? '') || a.message.localeCompare(b.message);
};

const formatFinding = (f: PrReviewFinding) => {
  const sev = f.severity.toUpperCase();
  const where = f.file ? `**${f.file}**: ` : '';
  const conf = `_(confidence ${(f.confidence * 100).toFixed(0)}%)_`;
  const suggestion = f.suggestion ? `\n\n  **Suggestion:** ${f.suggestion}` : '';
  const code = f.codeSuggestion
    ? `\n\n  **Code suggestion:**\n\n  \`\`\`${f.codeSuggestion.language || ''}\n${f.codeSuggestion.suggestion}\n\`\`\``
    : '';

  return `- **${sev}** ${where}${f.message} ${conf}${suggestion}${code}`;
};

const buildSummary = (findings: PrReviewFinding[]): PrReviewSummary => {
  const counts: Record<FindingSeverity, number> = { critical: 0, warning: 0, info: 0 };
  for (const f of findings) counts[f.severity] += 1;

  const hasCritical = counts.critical > 0;
  const hasWarnings = counts.warning > 0;

  const actionItems: string[] = [];
  if (counts.critical > 0) actionItems.push('Fix critical issues (error swallowing, unsafe failures) before merge.');
  if (counts.warning > 0) actionItems.push('Address warnings (tests, typing, duplication) to reduce future regressions.');
  if (counts.info > 0) actionItems.push('Review informational notes for maintainability improvements.');

  return { counts, hasCritical, hasWarnings, actionItems };
};

const header = (input: PrReviewInput) => {
  const src =
    input.source.kind === 'github'
      ? `GitHub PR: ${input.source.prUrl}`
      : `Local diff: ${input.headRef} vs ${input.baseRef}`;
  return [
    `# PR Review Report`,
    ``,
    `**Title:** ${input.title}`,
    ``,
    `**Source:** ${src}`,
    ``,
    `**Changed files:** ${input.files.length}`,
    ``,
  ].join('\n');
};

export const runPrReview = async (input: PrReviewInput, opts: PrReviewRunOptions): Promise<PrReviewRunResult> => {
  const enabled = AGENTS.filter((a) => agentEnabled(a.id, opts.aspects));

  const results = await Promise.all(
    enabled.map(async (agent) => {
      try {
        const findings = await agent.run(input);
        return { agent, findings };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const errFinding: PrReviewFinding = {
          agentId: agent.id,
          severity: 'warning',
          confidence: 0.9,
          message: `Analyzer failed: ${msg}`,
          suggestion: 'Re-run with DEBUG=1 or narrow aspects; consider fixing analyzer crash.',
        };
        return { agent, findings: [errFinding] };
      }
    })
  );

  const byAgent = {
    'comment-analyzer': [] as PrReviewFinding[],
    'test-analyzer': [] as PrReviewFinding[],
    'error-hunter': [] as PrReviewFinding[],
    'type-analyzer': [] as PrReviewFinding[],
    'code-reviewer': [] as PrReviewFinding[],
    'simplifier': [] as PrReviewFinding[],
  } satisfies Record<PrReviewAgentId, PrReviewFinding[]>;

  for (const r of results) {
    byAgent[r.agent.id] = r.findings
      .filter((f) => f.confidence >= opts.minConfidence)
      .sort(sortFindings);
  }

  const findings = Object.values(byAgent)
    .flat()
    .filter((f) => f.confidence >= opts.minConfidence)
    .sort(sortFindings);

  const summary = buildSummary(findings);

  const sections: string[] = [];
  sections.push(header(input));

  sections.push('## Summary');
  sections.push('');
  sections.push(
    [
      `- Critical: **${summary.counts.critical}**`,
      `- Warnings: **${summary.counts.warning}**`,
      `- Info: **${summary.counts.info}**`,
      `- Min confidence filter: **${opts.minConfidence.toFixed(2)}**`,
    ].join('\n')
  );
  sections.push('');

  for (const agent of enabled) {
    const f = byAgent[agent.id] ?? [];
    sections.push(`## ${agent.title}`);
    sections.push('');
    sections.push(`_${agent.description}_`);
    sections.push('');
    if (!f.length) {
      sections.push('_No findings above confidence threshold._');
      sections.push('');
      continue;
    }
    sections.push(...f.map(formatFinding));
    sections.push('');
  }

  return {
    findings,
    byAgent,
    summary,
    report: sections.join('\n'),
  };
};
