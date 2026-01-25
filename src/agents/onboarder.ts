import { invokeEdgeFunction } from '../integrations/supabase';

export interface OnboardingGuide {
  title: string;
  overview: string;
  steps: Array<{ number: number; title: string; description: string; commands?: string[] }>;
  tips: string[];
  estimatedTime: string;
}

export const runOnboarder = async (task: Record<string, unknown>, assignee?: string): Promise<OnboardingGuide> => {
  return invokeEdgeFunction<OnboardingGuide>('onboarder', {
    task,
    assignee,
  });
};
