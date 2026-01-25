import { invokeEdgeFunction } from '../integrations/supabase';

export interface ValidationReport {
  status: 'APPROVED' | 'CHANGES_REQUESTED' | 'BLOCKED';
  task_id: string;
  validator?: string;
  timestamp?: string;

  acceptance_criteria_check?: { status: string; details?: any[] };
  mobile_ui_check?: { status: string; details?: any };
  accessibility_check?: { status: string; details?: any };
  performance_check?: { status: string; impact?: string; details?: any };
  security_check?: { status: string; details?: any; critical_vulnerabilities?: any[] };

  blocking_issues?: any[];
  warnings?: any[];
  suggestions?: any[];

  manual_testing_required?: string[];
  overall_assessment?: string;
  estimated_fix_time?: string;

  commit_message?: string;
}

export const runValidator = async (task: Record<string, unknown>, diff: string) => {
  return invokeEdgeFunction<ValidationReport>('validator', {
    task,
    diff,
  });
};
