import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { getConfig } from '../utils/config';

let supabaseClient: SupabaseClient | null = null;

export const getSupabaseClient = (): SupabaseClient => {
  if (supabaseClient) return supabaseClient;

  const config = getConfig();
  const url = config.get('supabaseUrl') || process.env.HECZ_SUPABASE_URL;
  const key = config.get('supabaseKey') || process.env.HECZ_SUPABASE_KEY;

  if (!url || !key) {
    throw new Error('Supabase credentials not configured. Run: hecz init');
  }

  supabaseClient = createClient(url, key);
  return supabaseClient;
};

// Task operations
export const createTask = async (task: Record<string, unknown>) => {
  const client = getSupabaseClient();
  const { data, error } = await client.from('tasks').insert(task).select().single();
  if (error) throw error;
  return data;
};

export const getTask = async (taskId: string) => {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('tasks')
    .select('*, projects(*)')
    .eq('id', taskId)
    .single();
  if (error) throw error;
  return data;
};

export const getTaskByNumber = async (taskNumber: number) => {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('tasks')
    .select('*, projects(*)')
    .eq('task_number', taskNumber)
    .single();
  if (error) throw error;
  return data;
};

export const updateTask = async (taskId: string, updates: Record<string, unknown>) => {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('tasks')
    .update(updates)
    .eq('id', taskId)
    .select()
    .single();
  if (error) throw error;
  return data;
};

export const listTasks = async (filters?: {
  projectId?: string;
  status?: string;
  assignedTo?: string;
}) => {
  const client = getSupabaseClient();
  let query = client.from('tasks').select('*, projects(*)');

  if (filters?.projectId) query = query.eq('project_id', filters.projectId);
  if (filters?.status) query = query.eq('status', filters.status);
  if (filters?.assignedTo) query = query.eq('assigned_to', filters.assignedTo);

  const { data, error } = await query.order('created_at', { ascending: false });
  if (error) {
    console.error('Supabase error:', error.message, error.code, error.details);
    throw new Error(`Database error: ${error.message}`);
  }
  return data || [];
};

// Project operations
export const getProjects = async () => {
  const client = getSupabaseClient();
  const { data, error } = await client.from('projects').select('*').order('name');
  if (error) {
    console.error('Supabase error:', error.message, error.code, error.details);
    throw new Error(`Database error: ${error.message}`);
  }
  return data || [];
};

export const getProjectByName = async (name: string) => {
  const client = getSupabaseClient();
  const { data, error } = await client.from('projects').select('*').ilike('name', name).maybeSingle();
  if (error) {
    console.error('Project lookup error:', error.message);
    return null;
  }
  return data;
};

// Budget operations
export const getCurrentBudget = async () => {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('ai_budget')
    .select('*')
    .order('month', { ascending: false })
    .limit(1)
    .single();
  if (error && error.code !== 'PGRST116') throw error;
  return data;
};

export const updateBudget = async (budgetId: string, updates: Record<string, unknown>) => {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('ai_budget')
    .update(updates)
    .eq('id', budgetId)
    .select()
    .single();
  if (error) throw error;
  return data;
};

// AI usage logging
export const logAiUsage = async (usage: {
  taskId?: string;
  agentType: string;
  aiModel: 'claude' | 'gpt';
  tokensUsed: number;
  costUsd: number;
  success?: boolean;
  errorMessage?: string;
}) => {
  const client = getSupabaseClient();
  const { error } = await client.from('ai_usage_log').insert({
    task_id: usage.taskId,
    agent_type: usage.agentType,
    ai_model: usage.aiModel,
    tokens_used: usage.tokensUsed,
    cost_usd: usage.costUsd,
    success: usage.success ?? true,
    error_message: usage.errorMessage,
  });
  if (error) console.error('Failed to log AI usage:', error);
};

export const invokeEdgeFunction = async <T = any>(
  functionName: string,
  body: Record<string, unknown>
): Promise<T> => {
  const client = getSupabaseClient();
  const { data, error } = await client.functions.invoke(functionName, { body });
  if (error) {
    throw new Error(`Edge Function "${functionName}" failed: ${error.message}`);
  }
  return data as T;
};

export const countDeferredTasks = async (): Promise<number> => {
  const client = getSupabaseClient();
  const { count, error } = await client
    .from('deferred_tasks')
    .select('*', { count: 'exact', head: true })
    .is('processed_at', null);
  if (error) throw error;
  return count ?? 0;
};

export const listDeferredTasks = async () => {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('deferred_tasks')
    .select('*, tasks(*, projects(*))')
    .is('processed_at', null)
    .order('deferred_at', { ascending: true });
  if (error) throw error;
  return data ?? [];
};

export const markDeferredProcessed = async (deferredId: string) => {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('deferred_tasks')
    .update({ processed_at: new Date().toISOString() })
    .eq('id', deferredId)
    .select('*')
    .single();
  if (error) throw error;
  return data;
};

export const deferTaskById = async (taskIdOrNumber: string, reason = 'manual_defer') => {
  let task: any;
  if (/^TASK-\d+$/i.test(taskIdOrNumber)) {
    const num = parseInt(taskIdOrNumber.split('-')[1], 10);
    task = await getTaskByNumber(num);
  } else if (/^\d+$/.test(taskIdOrNumber)) {
    task = await getTaskByNumber(parseInt(taskIdOrNumber, 10));
  } else {
    task = await getTask(taskIdOrNumber);
  }

  if (!task) throw new Error('Task not found');

  const client = getSupabaseClient();
  const { data, error } = await client
    .from('deferred_tasks')
    .insert({
      task_id: task.id,
      reason,
      ai_model: (task.recommended_ai ?? 'none') as any,
      estimated_cost_usd: task.estimated_cost_usd ?? null,
    })
    .select('*')
    .single();

  if (error) throw error;

  await updateTask(task.id, { status: 'pending_ai_intake' });
  return { deferred: data, task };
};
