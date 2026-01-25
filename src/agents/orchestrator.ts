import { invokeEdgeFunction } from '../integrations/supabase';

export interface OrchestratorResult {
  routing_decision?: {
    primary_tool: 'rovodev' | 'github_api' | 'manual';
    ai_model: 'claude' | 'gpt' | 'none';
    reasoning: string;
    estimated_cost: string;
    estimated_tokens: number;
    estimated_time: string;
    budget_impact: 'low' | 'medium' | 'high';
  };
  execution_plan?: {
    command?: string;
    context?: string;
    environment?: Record<string, string>;
    prerequisites?: string[];
  };
  validation_requirements?: string[];
  fallback_plan?: Record<string, unknown>;
  notifications?: Array<{ recipient: string; message: string }>;

  // Back-compat
  tool?: 'rovodev' | 'github_api' | 'manual';
  model?: 'claude' | 'gpt' | 'none';
  rovodevPrompt?: string;
  estimatedTokens?: number;
  reasoning?: string;
}

export const runOrchestrator = async (task: Record<string, unknown>, opts?: { tool?: string }) => {
  return invokeEdgeFunction<OrchestratorResult>('orchestrator', {
    task,
    tool: opts?.tool,
  });
};
