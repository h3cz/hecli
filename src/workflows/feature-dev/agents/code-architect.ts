export type ArchitectureOption = {
  title: string;
  approach: string;
  tradeoffs: string[];
};

export type PlanTask = {
  id: string;
  title: string;
  dependsOn: string[];
};

export type FeaturePlan = {
  tasks: PlanTask[];
};

export class CodeArchitectAgent {
  proposeOptions(params: {
    featureDescription: string;
    exploration?: any;
    clarificationAnswers: Record<string, string>;
  }): ArchitectureOption[] {
    void params;

    return [
      {
        title: 'Option A: Pure CLI workflow (local files + prompts)',
        approach: 'Keep feature-dev fully local: scan repo, ask questions, generate plan, run build/review, update docs.',
        tradeoffs: ['Fast to implement', 'No external dependencies', 'No automatic coding without additional tooling'],
      },
      {
        title: 'Option B: Integrate with existing agent/session runner',
        approach:
          'Use existing session infrastructure to spawn tool sessions (e.g., Rovo Dev) per phase and persist outputs.',
        tradeoffs: ['More powerful', 'More complexity', 'Requires careful I/O and security controls'],
      },
      {
        title: 'Option C: Edge-function orchestration',
        approach:
          'Route phases through Supabase edge functions (similar to intake/orchestrator), returning structured artifacts and instructions.',
        tradeoffs: ['Centralized', 'Requires backend deployment', 'Harder offline', 'Needs API keys/config'],
      },
    ];
  }

  createPlan(params: { featureDescription: string; architecture?: any; clarificationAnswers: Record<string, string> }): FeaturePlan {
    void params;

    return {
      tasks: [
        { id: 'T1', title: 'Confirm requirements + acceptance criteria', dependsOn: [] },
        { id: 'T2', title: 'Identify integration points in codebase', dependsOn: ['T1'] },
        { id: 'T3', title: 'Add types/interfaces + configuration', dependsOn: ['T2'] },
        { id: 'T4', title: 'Implement core feature logic', dependsOn: ['T3'] },
        { id: 'T5', title: 'Add tests/build validation + error handling', dependsOn: ['T4'] },
        { id: 'T6', title: 'Documentation updates (README/CHANGELOG)', dependsOn: ['T5'] },
      ],
    };
  }

  generateDocumentation(params: { featureDescription: string; plan?: any; options?: any[] }): {
    readmeSnippet: string;
    changelogEntry: string;
  } {
    const feature = params.featureDescription;

    const readmeSnippet = [
      '## Feature Development Workflow',
      '',
      'This repo includes a structured 7-phase workflow for building features:',
      '',
      '```bash',
      'hecli feature-dev "Your feature description"',
      'hecli feature-dev --resume',
      '```',
      '',
      'Phases: exploration → clarification → architecture → planning → implementation → review → documentation.',
      '',
      `Last run feature: ${feature}`,
      '',
    ].join('\n');

    const changelogEntry = [
      '## Unreleased',
      '',
      '- Added `hecli feature-dev` 7-phase feature development workflow with session persistence.',
      '',
    ].join('\n');

    return { readmeSnippet, changelogEntry };
  }
}
