import fs from 'fs';
import path from 'path';
import inquirer from 'inquirer';
import chalk from 'chalk';

import { boxed, section } from '../../utils/ui';
import { logger } from '../../utils/logger';
import { CodeExplorerAgent } from './agents/code-explorer';
import { CodeArchitectAgent } from './agents/code-architect';
import { CodeReviewerAgent } from './agents/code-reviewer';

export const PHASES = [
  'exploration',
  'clarification',
  'architecture',
  'planning',
  'implementation',
  'review',
  'documentation',
] as const;

export type FeatureDevPhase = (typeof PHASES)[number];

export type PhaseResult = {
  phase: FeatureDevPhase;
  ok: boolean;
  summary: string;
  artifacts?: Record<string, unknown>;
};

export type FeatureDevSessionState = {
  featureDescription: string;
  currentPhase: FeatureDevPhase;
  startedAt: string;
  updatedAt: string;
  results: Partial<Record<FeatureDevPhase, PhaseResult>>;
  clarificationAnswers?: Record<string, string>;
};

const sessionFilePath = () => path.join(process.cwd(), '.hecli', 'feature-dev-session.json');

const safeReadJson = <T>(p: string): T | null => {
  try {
    const raw = fs.readFileSync(p, 'utf-8');
    const parsed: unknown = JSON.parse(raw);
    return parsed as T;
  } catch {
    return null;
  }
};

const nowIso = () => new Date().toISOString();

const ensureSessionDir = () => {
  const dir = path.dirname(sessionFilePath());
  fs.mkdirSync(dir, { recursive: true });
};

const normalizePhase = (phase: string): FeatureDevPhase | null => {
  const p = String(phase || '').trim().toLowerCase();
  const match = PHASES.find((x) => x === p);
  return match ?? null;
};

export class FeatureDevWorkflow {
  private state: FeatureDevSessionState;

  private readonly explorer = new CodeExplorerAgent();
  private readonly architect = new CodeArchitectAgent();
  private readonly reviewer = new CodeReviewerAgent();

  constructor(params: { featureDescription: string; resume?: boolean; resumeFromPhase?: FeatureDevPhase | null }) {
    const existing = params.resume ? safeReadJson<FeatureDevSessionState>(sessionFilePath()) : null;

    if (existing) {
      this.state = existing;

      // Allow overriding description when resuming (handy if you typo'd).
      if (params.featureDescription) this.state.featureDescription = params.featureDescription;

      if (params.resumeFromPhase) {
        this.state.currentPhase = params.resumeFromPhase;
      }

      this.state.updatedAt = nowIso();
    } else {
      this.state = {
        featureDescription: params.featureDescription,
        currentPhase: 'exploration',
        startedAt: nowIso(),
        updatedAt: nowIso(),
        results: {},
      };
    }

    ensureSessionDir();
    this.saveProgress();
  }

  async run(featureDescription: string): Promise<void> {
    if (featureDescription) this.state.featureDescription = featureDescription;

    const startIndex = PHASES.indexOf(this.state.currentPhase);
    if (startIndex < 0) {
      this.state.currentPhase = 'exploration';
    }

    console.log(section('Feature Development Workflow (7 phases)'));
    console.log(boxed(`Feature: ${chalk.white(this.state.featureDescription)}\nSession: ${chalk.gray(sessionFilePath())}`, { title: 'Session', tone: 'cyan' }));

    for (let i = PHASES.indexOf(this.state.currentPhase); i < PHASES.length; i++) {
      const phase = PHASES[i];
      this.state.currentPhase = phase;
      this.state.updatedAt = nowIso();
      this.saveProgress();

      logger.step(`Phase ${i + 1}/7: ${phase}`);
      const result = await this.runPhase(phase);
      this.state.results[phase] = result;
      this.state.updatedAt = nowIso();
      this.saveProgress();

      const tone = result.ok ? 'green' : 'red';
      console.log(boxed(result.summary, { title: `Phase: ${phase}`, tone }));

      if (!result.ok) {
        logger.warn(`Stopped at phase '${phase}'. Fix issues and re-run with --resume.`);
        return;
      }
    }

    logger.success('Feature-dev workflow complete.');
  }

  async runPhase(phase: FeatureDevPhase): Promise<PhaseResult> {
    switch (phase) {
      case 'exploration': {
        const report = await this.explorer.explore({
          rootDir: process.cwd(),
          featureDescription: this.state.featureDescription,
        });
        return {
          phase,
          ok: true,
          summary: [
            'Scanned codebase for relevant areas.',
            '',
            `Top matches (${report.matchedFiles.length}):`,
            ...report.matchedFiles.slice(0, 12).map((f) => `  - ${f}`),
          ].join('\n'),
          artifacts: report,
        };
      }

      case 'clarification': {
        const questions = this.explorer.generateClarifyingQuestions(this.state.featureDescription);
        if (!questions.length) {
          return { phase, ok: true, summary: 'No clarifying questions needed.' };
        }

        console.log(section('Clarifying questions'));
        console.log(boxed(questions.map((q, idx) => `${idx + 1}. ${q}`).join('\n'), { title: 'Questions', tone: 'yellow' }));

        const answers = await inquirer.prompt<Record<string, string>>(
          questions.map((q, idx) => ({
            type: 'input',
            name: `q${idx + 1}`,
            message: q,
          }))
        );

        this.state.clarificationAnswers = answers;

        return {
          phase,
          ok: true,
          summary: `Captured ${Object.keys(answers).length} clarification answers.`,
          artifacts: { questions, answers },
        };
      }

      case 'architecture': {
        const exploration = this.state.results.exploration?.artifacts as any;
        const options = this.architect.proposeOptions({
          featureDescription: this.state.featureDescription,
          exploration,
          clarificationAnswers: this.state.clarificationAnswers ?? {},
        });

        return {
          phase,
          ok: true,
          summary: [
            'Proposed architecture options with tradeoffs:',
            '',
            ...options.map((opt, idx) => {
              const lines = [
                `${idx + 1}. ${opt.title}`,
                `   Approach: ${opt.approach}`,
                `   Tradeoffs: ${opt.tradeoffs.join('; ')}`,
              ];
              return lines.join('\n');
            }),
          ].join('\n'),
          artifacts: { options },
        };
      }

      case 'planning': {
        const architecture = this.state.results.architecture?.artifacts as any;
        const plan = this.architect.createPlan({
          featureDescription: this.state.featureDescription,
          architecture,
          clarificationAnswers: this.state.clarificationAnswers ?? {},
        });

        return {
          phase,
          ok: true,
          summary: [
            'Created task checklist (with dependencies):',
            '',
            ...plan.tasks.map((t) => {
              const deps = t.dependsOn.length ? ` (deps: ${t.dependsOn.join(', ')})` : '';
              return `- [ ] ${t.id}: ${t.title}${deps}`;
            }),
          ].join('\n'),
          artifacts: plan,
        };
      }

      case 'implementation': {
        // This workflow is guidance + orchestration. Implementation is user-driven.
        // Future: integrate with task runner / agent session / tool spawning.
        const plan = this.state.results.planning?.artifacts as any;
        const count = Array.isArray(plan?.tasks) ? plan.tasks.length : 0;

        const summary = [
          'Implementation phase:',
          `- Tasks to implement: ${count}`,
          '- This CLI currently does not auto-edit your repo for the described feature.',
          '- Use the plan above to implement incrementally, then resume for review.',
          '',
          'Tip: Run one task at a time, commit often, and keep the build green.',
        ].join('\n');

        return { phase, ok: true, summary, artifacts: { implemented: false } };
      }

      case 'review': {
        const review = await this.reviewer.review({
          rootDir: process.cwd(),
          featureDescription: this.state.featureDescription,
        });

        const ok = review.buildOk;
        const summary = [
          'Review results:',
          `- Build: ${ok ? 'PASS' : 'FAIL'}`,
          review.notes.length ? '- Notes:' : '- Notes: (none)',
          ...review.notes.map((n) => `  - ${n}`),
        ].join('\n');

        return { phase, ok, summary, artifacts: review };
      }

      case 'documentation': {
        const doc = this.architect.generateDocumentation({
          featureDescription: this.state.featureDescription,
          plan: this.state.results.planning?.artifacts as any,
          options: (this.state.results.architecture?.artifacts as any)?.options ?? [],
        });

        // Best-effort: update README and CHANGELOG idempotently.
        const changes = this.applyDocumentationUpdates(doc);

        return {
          phase,
          ok: true,
          summary: [
            'Generated documentation suggestions and applied best-effort updates:',
            ...changes.map((c) => `- ${c}`),
          ].join('\n'),
          artifacts: { doc, changes },
        };
      }

      default:
        return { phase, ok: false, summary: `Unknown phase '${phase}'` };
    }
  }

  saveProgress(): void {
    ensureSessionDir();
    fs.writeFileSync(sessionFilePath(), JSON.stringify(this.state, null, 2), 'utf-8');
  }

  resumeFromPhase(phase: FeatureDevPhase): void {
    this.state.currentPhase = phase;
    this.state.updatedAt = nowIso();
    this.saveProgress();
  }

  private applyDocumentationUpdates(doc: { readmeSnippet: string; changelogEntry: string }): string[] {
    const changes: string[] = [];

    const readmePath = path.join(process.cwd(), 'README.md');
    if (fs.existsSync(readmePath)) {
      const raw = fs.readFileSync(readmePath, 'utf-8');
      const markerStart = '<!-- hecli-feature-dev:start -->';
      const markerEnd = '<!-- hecli-feature-dev:end -->';

      const hasBlock = raw.includes(markerStart) && raw.includes(markerEnd);
      if (!hasBlock) {
        const next = [
          raw.trimEnd(),
          '',
          markerStart,
          doc.readmeSnippet.trimEnd(),
          markerEnd,
          '',
        ].join('\n');
        fs.writeFileSync(readmePath, next, 'utf-8');
        changes.push('Updated README.md (added Feature Dev workflow block).');
      } else {
        changes.push('README.md already contains Feature Dev workflow block (skipped).');
      }
    } else {
      changes.push('README.md not found (skipped).');
    }

    const changelogPath = path.join(process.cwd(), 'CHANGELOG.md');
    if (fs.existsSync(changelogPath)) {
      const raw = fs.readFileSync(changelogPath, 'utf-8');
      if (!raw.includes(doc.changelogEntry.trim())) {
        fs.writeFileSync(changelogPath, [raw.trimEnd(), '', doc.changelogEntry.trimEnd(), ''].join('\n'), 'utf-8');
        changes.push('Appended entry to CHANGELOG.md.');
      } else {
        changes.push('CHANGELOG.md already contains this entry (skipped).');
      }
    } else {
      const initial = ['# Changelog', '', doc.changelogEntry.trimEnd(), ''].join('\n');
      fs.writeFileSync(changelogPath, initial, 'utf-8');
      changes.push('Created CHANGELOG.md with an entry.');
    }

    // Also store the generated doc in .hecli for reference.
    ensureSessionDir();
    const outPath = path.join(path.dirname(sessionFilePath()), 'feature-dev-doc.md');
    fs.writeFileSync(outPath, [doc.readmeSnippet.trimEnd(), '', doc.changelogEntry.trimEnd(), ''].join('\n'), 'utf-8');
    changes.push('Wrote .hecli/feature-dev-doc.md.');

    return changes;
  }
}
