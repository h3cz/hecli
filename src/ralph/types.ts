export interface RalphOptions {
  /** Magic phrase that exits loop. */
  completionPromise?: string;
  /** Safety limit (default: 100). */
  maxIterations?: number;
  /** Pause between iterations. */
  cooldownMs?: number;
  /** Save progress to disk. */
  persistState?: boolean;

  /**
   * Optional command to run for each iteration.
   *
   * Defaults to `rovodev` to match common usage, but you can set this to any executable.
   */
  command?: string;
  /** Optional args for the command. */
  args?: string[];

  /** Working directory for spawned command + git inspection. Defaults to `process.cwd()`. */
  workDir?: string;

  /** Optional verification commands to run when completion seems likely. */
  verificationCommands?: string[];

  /** If true, show a blessed dashboard while looping (TODO). */
  dashboard?: boolean;
}

export interface IterationResult {
  iteration: number;
  startedAt: string;
  endedAt: string;
  ok: boolean;
  output: string;
  completionDetected: boolean;
  verification?: {
    ok: boolean;
    results: Array<{ command: string; ok: boolean; output: string }>;
  };
  modifiedFiles?: string[];
  commits?: string[];
  errorSignature?: string;
}

export interface RalphStatus {
  running: boolean;
  prompt?: string;
  options?: RalphOptions;
  startedAt?: string;
  stoppedAt?: string;
  iteration: number;
  lastResult?: IterationResult;
  reason?: 'completed' | 'cancelled' | 'max_iterations' | 'error' | 'idle';
}
