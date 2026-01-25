/**
 * Shared TypeScript types for hecli.
 *
 * Keep this file dependency-free so it can be imported from anywhere
 * (core runtime, plugins, tests, etc.).
 */

export type ISODateTimeString = string;

export type Id<TBrand extends string> = string & { readonly __brand: TBrand };

// -----------------------------
// Agents
// -----------------------------

export type AgentId = Id<'AgentId'>;
export type AgentName = string;

export type AgentKind = 'system' | 'builtin' | 'plugin';

export type AgentStatus = 'idle' | 'busy' | 'stopped' | 'error';

export interface AgentCapabilities {
  /** Maximum number of tasks this agent prefers to run concurrently. */
  concurrency?: number;
  /** Whether agent can be safely interrupted/cancelled. */
  cancellable?: boolean;
  /** Optional tags for filtering/routing. */
  tags?: string[];
}

export interface AgentContext {
  sessionId: SessionId;
  /** A shared key/value bag for the current session (avoid storing huge objects). */
  variables: Record<string, unknown>;
  /** Optional abort signal for cancellation. */
  signal?: AbortSignal;
}

export interface AgentResult {
  ok: boolean;
  output?: unknown;
  error?: { message: string; code?: string; cause?: unknown };
  startedAt?: ISODateTimeString;
  finishedAt?: ISODateTimeString;
}

export interface Agent<TTaskInput = unknown> {
  id: AgentId;
  name: AgentName;
  kind: AgentKind;
  capabilities?: AgentCapabilities;

  /** Executes a unit of work. Must be idempotent if retries are enabled. */
  run(task: Task<TTaskInput>, ctx: AgentContext): Promise<AgentResult>;
}

// -----------------------------
// Tasks (DAG)
// -----------------------------

export type TaskId = Id<'TaskId'>;

export type TaskStatus =
  | 'queued'
  | 'ready'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'skipped';

export interface TaskDependency {
  /** The upstream task that must complete. */
  taskId: TaskId;
  /** Optional: only proceed when upstream is succeeded. */
  requiredStatus?: Extract<TaskStatus, 'succeeded' | 'skipped'>;
}

export interface Task<TInput = unknown> {
  id: TaskId;
  name: string;
  description?: string;
  input?: TInput;

  dependsOn?: TaskDependency[];

  /** Used for fair scheduling; higher runs earlier when multiple tasks are ready. */
  priority?: number;

  status: TaskStatus;

  createdAt?: ISODateTimeString;
  startedAt?: ISODateTimeString;
  finishedAt?: ISODateTimeString;

  attempts?: number;
  maxAttempts?: number;
}

export interface TaskGraph<TInput = unknown> {
  tasks: Array<Task<TInput>>;
}

// -----------------------------
// Sessions (state machine)
// -----------------------------

export type SessionId = Id<'SessionId'>;

export type SessionState = 'new' | 'running' | 'paused' | 'stopping' | 'stopped' | 'failed';

export interface SessionSnapshot {
  id: SessionId;
  state: SessionState;

  createdAt: ISODateTimeString;
  updatedAt: ISODateTimeString;

  /** Agent ids participating in the session. */
  agents: AgentId[];

  /** Task ids associated with the session. */
  tasks: TaskId[];
}

export type SessionEventType =
  | 'session.start'
  | 'session.pause'
  | 'session.resume'
  | 'session.stop'
  | 'session.fail';

export interface SessionEvent {
  type: SessionEventType;
  sessionId: SessionId;
  at: ISODateTimeString;
  reason?: string;
}

// -----------------------------
// Pub/Sub Event Map
// -----------------------------

export type HecliEventName = keyof HecliEventMap;

export interface HecliEventMap {
  // Session lifecycle
  'session.start': { sessionId: SessionId };
  'session.pause': { sessionId: SessionId; reason?: string };
  'session.resume': { sessionId: SessionId };
  'session.stop': { sessionId: SessionId; reason?: string };
  'session.failed': { sessionId: SessionId; error: Error };

  // Tasks
  'task.queued': { sessionId: SessionId; taskId: TaskId; taskName: string };
  'task.ready': { sessionId: SessionId; taskId: TaskId; taskName: string };
  'task.start': { sessionId: SessionId; taskId: TaskId; taskName: string; agentId: AgentId };
  'task.progress': {
    sessionId: SessionId;
    taskId: TaskId;
    taskName: string;
    agentId: AgentId;
    message: string;
  };
  'task.complete': {
    sessionId: SessionId;
    taskId: TaskId;
    taskName: string;
    agentId: AgentId;
    ok: boolean;
    output?: unknown;
    error?: { message: string; code?: string };
  };

  // Agents
  'agent.registered': { sessionId: SessionId; agentId: AgentId; name: AgentName; kind: AgentKind };
  'agent.idle': { sessionId: SessionId; agentId: AgentId };
  'agent.busy': { sessionId: SessionId; agentId: AgentId; taskId: TaskId };
  'agent.error': { sessionId: SessionId; agentId: AgentId; error: Error };

  // Plugins
  'plugin.loaded': { name: string; version?: string };
  'plugin.unloaded': { name: string };
}
