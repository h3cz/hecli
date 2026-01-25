import { EventEmitter } from 'events';

export type TaskPriority = 0 | 1 | 2 | 3 | 4;

export type OrchestratorTaskStatus = 'queued' | 'running' | 'blocked' | 'done' | 'error' | 'cancelled';

export interface OrchestratorTask {
  /**
   * Stable task identifier used for dependencies.
   * If omitted by the user, the CLI/runner should generate one.
   */
  id: string;
  /** Human readable title/description shown in the UI. */
  title: string;
  /** Higher number = higher priority. */
  priority: TaskPriority;
  /** Task ids that must be completed before this one can run. */
  dependsOn: string[];
  /** Optional arbitrary payload for real agent integrations. */
  payload?: Record<string, unknown>;
}

export interface TaskProgress {
  taskId: string;
  status: OrchestratorTaskStatus;
  /** 0-100 */
  percent?: number;
  message?: string;
  startedAt?: number;
  finishedAt?: number;
  attempt?: number;
  assignedAgentId?: string;
  error?: string;
}

export interface TaskQueueEvents {
  progress: (progress: TaskProgress) => void;
}

export type TaskQueueProgressCallback = (progress: TaskProgress) => void;

const compareTasks = (a: OrchestratorTask, b: OrchestratorTask) => {
  // priority desc then stable by id
  if (a.priority !== b.priority) return b.priority - a.priority;
  return a.id.localeCompare(b.id);
};

/**
 * In-memory task queue with priority and dependency resolution.
 *
 * Note: This is intentionally deterministic and side-effect free so it can be
 * unit tested and later swapped for a persistent implementation.
 */
export class TaskQueue {
  private readonly tasksById = new Map<string, OrchestratorTask>();
  private readonly statusById = new Map<string, OrchestratorTaskStatus>();
  private readonly progressById = new Map<string, TaskProgress>();

  private readonly events = new EventEmitter();

  onProgress(cb: TaskQueueProgressCallback) {
    this.events.on('progress', cb);
    return () => this.events.off('progress', cb);
  }

  enqueue(task: OrchestratorTask) {
    if (this.tasksById.has(task.id)) {
      throw new Error(`Task with id '${task.id}' already exists in queue`);
    }

    this.tasksById.set(task.id, task);
    this.setProgress({ taskId: task.id, status: 'queued', percent: 0 });
  }

  enqueueMany(tasks: OrchestratorTask[]) {
    for (const t of tasks) this.enqueue(t);
  }

  getTask(taskId: string) {
    return this.tasksById.get(taskId);
  }

  getStatus(taskId: string): OrchestratorTaskStatus {
    return this.statusById.get(taskId) ?? 'queued';
  }

  getProgressSnapshot(): TaskProgress[] {
    return [...this.progressById.values()].sort((a, b) => a.taskId.localeCompare(b.taskId));
  }

  /**
   * Return tasks that are eligible to run (dependencies satisfied), excluding those already running/done/error.
   */
  getReadyTasks(): OrchestratorTask[] {
    const tasks: OrchestratorTask[] = [];
    for (const task of this.tasksById.values()) {
      const status = this.getStatus(task.id);
      if (status === 'done' || status === 'running' || status === 'error' || status === 'cancelled') continue;

      const deps = task.dependsOn ?? [];
      const depsSatisfied = deps.every((depId) => this.getStatus(depId) === 'done');
      if (!depsSatisfied) {
        this.setProgress({ taskId: task.id, status: 'blocked', percent: 0 });
        continue;
      }

      tasks.push(task);
    }

    return tasks.sort(compareTasks);
  }

  markRunning(taskId: string, agentId: string, attempt: number) {
    this.setProgress({
      taskId,
      status: 'running',
      percent: 0,
      startedAt: Date.now(),
      attempt,
      assignedAgentId: agentId,
    });
  }

  markDone(taskId: string) {
    const prev = this.progressById.get(taskId);
    this.setProgress({
      taskId,
      status: 'done',
      percent: 100,
      startedAt: prev?.startedAt,
      finishedAt: Date.now(),
      assignedAgentId: prev?.assignedAgentId,
      attempt: prev?.attempt,
    });
  }

  markError(taskId: string, error: Error) {
    const prev = this.progressById.get(taskId);
    this.setProgress({
      taskId,
      status: 'error',
      percent: prev?.percent,
      startedAt: prev?.startedAt,
      finishedAt: Date.now(),
      assignedAgentId: prev?.assignedAgentId,
      attempt: prev?.attempt,
      error: error.message,
    });
  }

  markCancelled(taskId: string) {
    const prev = this.progressById.get(taskId);
    this.setProgress({
      taskId,
      status: 'cancelled',
      percent: prev?.percent,
      startedAt: prev?.startedAt,
      finishedAt: Date.now(),
      assignedAgentId: prev?.assignedAgentId,
      attempt: prev?.attempt,
    });
  }

  updatePercent(taskId: string, percent: number, message?: string) {
    const prev = this.progressById.get(taskId);
    this.setProgress({
      taskId,
      status: prev?.status ?? 'running',
      percent,
      message,
      startedAt: prev?.startedAt,
      finishedAt: prev?.finishedAt,
      assignedAgentId: prev?.assignedAgentId,
      attempt: prev?.attempt,
      error: prev?.error,
    });
  }

  isFinished(): boolean {
    for (const task of this.tasksById.values()) {
      const s = this.getStatus(task.id);
      if (s !== 'done' && s !== 'error' && s !== 'cancelled') return false;
    }
    return this.tasksById.size > 0;
  }

  size() {
    return this.tasksById.size;
  }

  private setProgress(progress: TaskProgress) {
    this.statusById.set(progress.taskId, progress.status);
    this.progressById.set(progress.taskId, progress);
    this.events.emit('progress', progress);
  }
}
