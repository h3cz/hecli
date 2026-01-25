import { EventEmitter } from 'events';
import type { OrchestratorTask } from './task-queue';

export type AgentSessionStatus = 'idle' | 'working' | 'paused' | 'stopped' | 'error' | 'done';

export interface AgentSessionContext {
  /**
   * Optional preloaded context shared across tasks for this session (e.g. repo info).
   * Keep this small; full context management can be built on top later.
   */
  systemPrompt?: string;
  variables?: Record<string, string>;
}

export interface AgentOutputEvent {
  agentId: string;
  taskId?: string;
  chunk: string;
  timestamp: number;
}

export interface AgentSessionEvents {
  output: (evt: AgentOutputEvent) => void;
  status: (evt: { agentId: string; status: AgentSessionStatus }) => void;
  error: (evt: { agentId: string; error: Error }) => void;
}

export interface RunTaskParams {
  task: OrchestratorTask;
  attempt: number;
  signal: AbortSignal;
  write: (chunk: string) => void;
  updateProgress: (percent: number, message?: string) => void;
  context: AgentSessionContext;
}

export interface RunTaskResult {
  taskId: string;
  ok: boolean;
  output?: string;
  error?: string;
}

export type TaskExecutor = (params: RunTaskParams) => Promise<RunTaskResult>;

/**
 * Represents a single "agent" session. In the real product this would wrap an AI provider + tool runner.
 * For now it's a generic lifecycle container with streaming output.
 */
export class AgentSession {
  readonly id: string;

  private status: AgentSessionStatus = 'idle';
  private readonly events = new EventEmitter();

  private currentTaskId: string | undefined;
  private abortController: AbortController | undefined;

  private readonly context: AgentSessionContext;

  constructor(params: { id: string; context?: AgentSessionContext }) {
    this.id = params.id;
    this.context = params.context ?? {};
  }

  getStatus(): AgentSessionStatus {
    return this.status;
  }

  getCurrentTaskId() {
    return this.currentTaskId;
  }

  onOutput(cb: (evt: AgentOutputEvent) => void) {
    this.events.on('output', cb);
    return () => this.events.off('output', cb);
  }

  onStatus(cb: (evt: { agentId: string; status: AgentSessionStatus }) => void) {
    this.events.on('status', cb);
    return () => this.events.off('status', cb);
  }

  onError(cb: (evt: { agentId: string; error: Error }) => void) {
    this.events.on('error', cb);
    return () => this.events.off('error', cb);
  }

  /** Create resources (no-op for in-memory implementation). */
  async create() {
    this.setStatus('idle');
  }

  async start() {
    if (this.status === 'stopped') throw new Error('Cannot start a stopped session');
    if (this.status === 'paused') this.setStatus('idle');
  }

  async pause() {
    if (this.status !== 'working') {
      this.setStatus('paused');
      return;
    }

    this.setStatus('paused');
    this.abortController?.abort();
  }

  async stop() {
    this.setStatus('stopped');
    this.abortController?.abort();
  }

  /**
   * Run a single task in this session.
   *
   * The runner supplies the executor (so you can swap implementations: Claude, GPT, Rovo Dev, etc.).
   */
  async runTask(task: OrchestratorTask, attempt: number, executor: TaskExecutor): Promise<RunTaskResult> {
    if (this.status === 'stopped') {
      return { taskId: task.id, ok: false, error: 'Session stopped' };
    }

    if (this.status === 'paused') {
      return { taskId: task.id, ok: false, error: 'Session paused' };
    }

    this.setStatus('working');
    this.currentTaskId = task.id;
    this.abortController = new AbortController();

    const outputChunks: string[] = [];

    const write = (chunk: string) => {
      outputChunks.push(chunk);
      this.events.emit('output', {
        agentId: this.id,
        taskId: task.id,
        chunk,
        timestamp: Date.now(),
      } satisfies AgentOutputEvent);
    };

    const updateProgress = (percent: number, message?: string) => {
      const msg = message ? ` (${message})` : '';
      this.events.emit('output', {
        agentId: this.id,
        taskId: task.id,
        chunk: `PROGRESS ${Math.max(0, Math.min(100, Math.round(percent)))}%${msg}`,
        timestamp: Date.now(),
      } satisfies AgentOutputEvent);
    };

    try {
      const result = await executor({
        task,
        attempt,
        signal: this.abortController.signal,
        write,
        updateProgress,
        context: this.context,
      });

      if (result.ok) {
        this.setStatus('idle');
      } else {
        this.setStatus('error');
      }

      this.currentTaskId = undefined;
      this.abortController = undefined;

      return {
        ...result,
        output: result.output ?? outputChunks.join(''),
      };
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      this.events.emit('error', { agentId: this.id, error });
      this.setStatus('error');
      this.currentTaskId = undefined;
      this.abortController = undefined;
      return { taskId: task.id, ok: false, error: error.message, output: outputChunks.join('') };
    }
  }

  private setStatus(next: AgentSessionStatus) {
    this.status = next;
    this.events.emit('status', { agentId: this.id, status: next });
  }
}
