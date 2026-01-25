import { EventEmitter } from 'events';
import { AgentSession, type AgentOutputEvent, type TaskExecutor, type RunTaskResult } from './agent-session';
import { TaskQueue, type OrchestratorTask, type TaskProgress } from './task-queue';

export interface ParallelRunnerOptions {
  /** 2-10 concurrent agents */
  agents: number;
  /** Max retries per task on failure (in addition to first attempt). */
  maxRetries: number;
  /** Base delay in ms for exponential backoff retries. */
  retryBaseDelayMs: number;
}

export interface ParallelRunnerEvents {
  progress: (progress: TaskProgress) => void;
  output: (evt: AgentOutputEvent) => void;
  summary: (evt: ParallelRunnerSummary) => void;
}

export interface ParallelRunnerSummary {
  total: number;
  done: number;
  error: number;
  cancelled: number;
  durationMs: number;
}

export interface ParallelRunnerState {
  startedAt?: number;
  finishedAt?: number;
  isRunning: boolean;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const clampInt = (n: number, min: number, max: number) => Math.max(min, Math.min(max, Math.trunc(n)));

/**
 * Core parallel execution engine.
 *
 * - N agent sessions (2-10)
 * - Priority+dependency task queue
 * - Load balancing: assign the next ready task to the first idle agent
 * - Progress events + output streaming
 * - Retries with exponential backoff
 */
export class ParallelRunner {
  private readonly events = new EventEmitter();

  private readonly sessions: AgentSession[];
  private readonly queue: TaskQueue;

  private readonly opts: ParallelRunnerOptions;
  private readonly executor: TaskExecutor;

  private readonly attemptsByTaskId = new Map<string, number>();

  private state: ParallelRunnerState = { isRunning: false };

  constructor(params: {
    tasks: OrchestratorTask[];
    executor: TaskExecutor;
    options: Partial<ParallelRunnerOptions> & { agents: number };
  }) {
    const agents = clampInt(params.options.agents, 2, 10);

    this.opts = {
      agents,
      maxRetries: params.options.maxRetries ?? 1,
      retryBaseDelayMs: params.options.retryBaseDelayMs ?? 750,
    };

    this.executor = params.executor;
    this.queue = new TaskQueue();
    this.queue.enqueueMany(params.tasks);

    this.sessions = Array.from({ length: agents }).map((_, i) => new AgentSession({ id: `agent-${i + 1}` }));

    this.queue.onProgress((p) => this.events.emit('progress', p));
    for (const s of this.sessions) {
      s.onOutput((evt) => this.events.emit('output', evt));
    }
  }

  onProgress(cb: (progress: TaskProgress) => void) {
    this.events.on('progress', cb);
    return () => this.events.off('progress', cb);
  }

  onOutput(cb: (evt: AgentOutputEvent) => void) {
    this.events.on('output', cb);
    return () => this.events.off('output', cb);
  }

  onSummary(cb: (evt: ParallelRunnerSummary) => void) {
    this.events.on('summary', cb);
    return () => this.events.off('summary', cb);
  }

  getQueue() {
    return this.queue;
  }

  getState(): ParallelRunnerState {
    return { ...this.state };
  }

  async start(): Promise<ParallelRunnerSummary> {
    if (this.state.isRunning) throw new Error('ParallelRunner is already running');

    this.state = { isRunning: true, startedAt: Date.now() };

    await Promise.all(this.sessions.map((s) => s.create()));
    await Promise.all(this.sessions.map((s) => s.start()));

    const running = new Set<Promise<void>>();

    const trySchedule = () => {
      const ready = this.queue.getReadyTasks();
      if (ready.length === 0) return;

      const idle = this.sessions.filter((s) => s.getStatus() === 'idle');
      if (idle.length === 0) return;

      // Load balancing: assign highest priority ready tasks to first idle agents
      for (const agent of idle) {
        const nextTask = ready.shift();
        if (!nextTask) break;

        const p = this.runWithRetry(agent, nextTask).finally(() => {
          running.delete(p);
        });
        running.add(p);
      }
    };

    // Main loop
    while (!this.queue.isFinished()) {
      trySchedule();

      if (running.size === 0) {
        // If nothing is running but we are not finished, we are deadlocked (e.g. dependency cycle)
        const unresolved = this.queue
          .getProgressSnapshot()
          .filter((p) => p.status !== 'done' && p.status !== 'error' && p.status !== 'cancelled');

        if (unresolved.length > 0) {
          for (const p of unresolved) {
            this.queue.markError(p.taskId, new Error('Deadlock detected (dependency cycle or missing dependency)'));
          }
          break;
        }
      }

      // Throttle loop to avoid busy spin
      await sleep(50);
    }

    // Ensure all in-flight tasks settle
    await Promise.allSettled([...running]);

    const summary = this.computeSummary();
    this.state = { ...this.state, isRunning: false, finishedAt: Date.now() };
    this.events.emit('summary', summary);
    return summary;
  }

  async stop() {
    await Promise.all(this.sessions.map((s) => s.stop()));
  }

  private computeSummary(): ParallelRunnerSummary {
    const snap = this.queue.getProgressSnapshot();
    const done = snap.filter((p) => p.status === 'done').length;
    const error = snap.filter((p) => p.status === 'error').length;
    const cancelled = snap.filter((p) => p.status === 'cancelled').length;
    const startedAt = this.state.startedAt ?? Date.now();
    const finishedAt = this.state.finishedAt ?? Date.now();

    return {
      total: snap.length,
      done,
      error,
      cancelled,
      durationMs: Math.max(0, finishedAt - startedAt),
    };
  }

  private async runWithRetry(agent: AgentSession, task: OrchestratorTask): Promise<void> {
    const currentAttempt = (this.attemptsByTaskId.get(task.id) ?? 0) + 1;
    this.attemptsByTaskId.set(task.id, currentAttempt);

    this.queue.markRunning(task.id, agent.id, currentAttempt);

    const result = await agent.runTask(task, currentAttempt, async (params) => {
      // Bridge percent updates from executor to queue.
      const updateProgress = (percent: number, message?: string) => {
        this.queue.updatePercent(params.task.id, percent, message);
        params.updateProgress(percent, message);
      };

      return this.executor({
        ...params,
        updateProgress,
      });
    });

    if (result.ok) {
      this.queue.markDone(task.id);
      return;
    }

    const errorMessage = result.error ?? 'Unknown error';
    const error = new Error(errorMessage);

    if (currentAttempt <= this.opts.maxRetries) {
      const delay = this.opts.retryBaseDelayMs * Math.pow(2, currentAttempt - 1);
      this.queue.updatePercent(task.id, 0, `retrying in ${delay}ms`);
      await sleep(delay);

      // If runner was stopped externally, don't retry.
      if (agent.getStatus() === 'stopped') {
        this.queue.markCancelled(task.id);
        return;
      }

      return this.runWithRetry(agent, task);
    }

    this.queue.markError(task.id, error);
  }
}

export const createDemoExecutor = (): TaskExecutor => {
  return async ({ task, signal, write, updateProgress, attempt }): Promise<RunTaskResult> => {
    write(`Starting: ${task.title} (attempt ${attempt})\n`);

    const steps = 6;
    for (let i = 1; i <= steps; i++) {
      if (signal.aborted) {
        return { taskId: task.id, ok: false, error: 'Aborted' };
      }
      await sleep(200);
      updateProgress((i / steps) * 100, `step ${i}/${steps}`);
      write(`... ${task.title}: step ${i}/${steps}\n`);
    }

    return { taskId: task.id, ok: true, output: `Completed: ${task.title}\n` };
  };
};
