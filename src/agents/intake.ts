import inquirer from 'inquirer';
import { invokeEdgeFunction } from '../integrations/supabase';

export interface IntakeDraftResponse {
  questions?: Array<{ id?: string; question: string; type?: 'text' | 'select'; choices?: string[] }>;
  estimated_tokens?: number;
  estimated_cost_usd?: number | string;
  recommended_tool?: 'github_api' | 'rovodev' | 'manual';
  recommended_ai?: 'gpt' | 'claude' | 'none';
  draft?: Record<string, unknown>;
  message?: string;
}

export interface IntakeFinalResponse {
  task: Record<string, unknown>;
  estimated_tokens?: number;
  estimated_cost_usd?: number | string;
  recommended_tool?: 'github_api' | 'rovodev' | 'manual';
  recommended_ai?: 'gpt' | 'claude' | 'none';
}

export const runIntakeConversation = async (
  description: string,
  options?: { project?: string; type?: string; priority?: string }
): Promise<{ final: IntakeFinalResponse; transcript: Array<{ role: 'agent' | 'user'; text: string }> }> => {
  const transcript: Array<{ role: 'agent' | 'user'; text: string }> = [];

  const draft = await invokeEdgeFunction<IntakeDraftResponse>('intake-agent', {
    description,
    options: options ?? {},
    mode: 'draft',
  });

  if (draft.message) transcript.push({ role: 'agent', text: draft.message });

  if (!draft.questions || draft.questions.length === 0) {
    const task = (draft.draft ?? (draft as any).task ?? (draft as any)) as Record<string, unknown>;
    return {
      final: {
        task,
        estimated_cost_usd: draft.estimated_cost_usd,
        estimated_tokens: draft.estimated_tokens,
        recommended_ai: draft.recommended_ai,
        recommended_tool: draft.recommended_tool,
      },
      transcript,
    };
  }

  for (const q of draft.questions.slice(0, 5)) {
    transcript.push({ role: 'agent', text: q.question });

    const ans = await inquirer.prompt([
      q.type === 'select'
        ? {
            type: 'list',
            name: 'a',
            message: q.question,
            choices: q.choices ?? [],
          }
        : {
            type: 'input',
            name: 'a',
            message: q.question,
          },
    ]);

    transcript.push({ role: 'user', text: String(ans.a ?? '') });
  }

  const final = await invokeEdgeFunction<IntakeFinalResponse>('intake-agent', {
    description,
    options: options ?? {},
    mode: 'final',
    transcript,
  });

  return { final, transcript };
};
