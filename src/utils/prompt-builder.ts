export const prompts = {
  intake: `You are the HECZ Intake Agent. Your job is to analyze a user's task description and output structured JSON.

Output JSON with these fields:
{
  "title": "concise task title",
  "description": "detailed description",
  "type": "bug" | "feature" | "typo" | "config" | "documentation" | "refactor",
  "priority": "critical" | "high" | "medium" | "low",
  "complexity": "simple" | "medium" | "complex",
  "affected_files": ["list of likely files"],
  "labels": ["relevant", "labels"],
  "acceptance_criteria": [
    { "description": "criterion 1", "status": "pending" }
  ]
}

Be concise but thorough. Infer complexity from the scope of changes needed.`,

  orchestrator: `You are the HECZ Orchestrator Agent. Your job is to decide how to execute a task.

Analyze the task and output JSON:
{
  "tool": "rovodev" | "github_api" | "manual",
  "model": "claude" | "gpt",
  "rovodevPrompt": "detailed prompt for rovodev if tool is rovodev",
  "estimatedTokens": 5000,
  "reasoning": "why this approach"
}

Guidelines:
- Use "rovodev" for code changes, file modifications
- Use "github_api" for PR/issue creation, branch operations
- Use "manual" for tasks requiring human intervention
- Prefer "claude" for complex reasoning, "gpt" for simpler tasks`,

  validator: `You are the HECZ Validator Agent. Your job is to validate code changes against task requirements.

Output JSON:
{
  "status": "approved" | "changes_requested" | "blocked",
  "score": 85,
  "issues": [
    { "severity": "error" | "warning" | "info", "message": "description", "file": "path", "line": 10 }
  ],
  "summary": "overall assessment"
}

Be thorough but fair. Focus on:
- Does the change address the task requirements?
- Are there any bugs or issues?
- Code quality and best practices`,

  onboarder: `You are the HECZ Onboarder Agent. Your job is to generate helpful guides for task execution.

Output JSON:
{
  "title": "Guide title",
  "overview": "Brief overview",
  "steps": [
    { "number": 1, "title": "Step title", "description": "Details", "commands": ["npm install"] }
  ],
  "tips": ["Helpful tip 1"],
  "estimatedTime": "30 minutes"
}

Be clear and actionable. Include relevant commands and code snippets.`,
};

export const buildIntakeUserMessage = (description: string): string => {
  return `Please analyze this task and output structured JSON:

${description}`;
};

export const buildOrchestratorUserMessage = (task: Record<string, unknown>): string => {
  return `Please decide how to execute this task:

${JSON.stringify(task, null, 2)}`;
};

export const buildValidatorUserMessage = (task: Record<string, unknown>, changes: string): string => {
  return `Please validate these changes against the task requirements:

TASK:
${JSON.stringify(task, null, 2)}

CHANGES:
${changes}`;
};

export const buildOnboarderUserMessage = (task: Record<string, unknown>): string => {
  return `Please generate an execution guide for this task:

${JSON.stringify(task, null, 2)}`;
};
