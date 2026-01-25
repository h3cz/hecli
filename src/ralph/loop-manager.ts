import { spawn } from 'child_process';

import { CompletionDetector } from './completion-detector';
import { IterationTracker, type RalphPersistedState, type RalphStopReason } from './iteration-tracker';
import type { IterationResult, RalphOptions, RalphStatus } from './types';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const nowIso = () => new Date().toISOString();

type NormalizedRalphOptions = {
  completionPromise?: string;
  maxIterations: number;
  cooldownMs: number;
  persistState: boolean;
  command: string;
  args: string[];
  workDir: string;
  verificationCommands: string[];
  dashboard: boolean;
};

const normalizeOptions = (opts: RalphOptions): NormalizedRalphOptions => {
  return {
    completionPromise: opts.completionPromise,
    maxIterations: typeof opts.maxIterations === 'number' && Number.isFinite(opts.maxIterations) ? Math.trunc(opts.maxIterations) : 100,
    cooldownMs: typeof opts.cooldownMs === 'number' && Number.isFinite(opts.cooldownMs) ? Math.trunc(opts.cooldownMs) : 500,
    persistState: Boolean(opts.persistState ?? true),

    command: opts.command ?? 'rovodev',
    args: Array.isArray(opts.args) ? opts.args : [],
    workDir: opts.workDir ?? process.cwd(),
    verificationCommands: Array.isArray(opts.verificationCommands) ? opts.verificationCommands : ['npm test', 'npm run build'],
    dashboard: Boolean(opts.dashboard ?? false),
  };
};

const runAgentCommand = async (params: {
  command: string;
  args: string[];
  prompt: string;
  workDir: string;
  signal: AbortSignal;
}): Promise<{ ok: boolean; output: string }> => {
  const { command, args, prompt, workDir, signal } = params;

  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: workDir,
      env: process.env,
      stdio: 'pipe',
    });

    const chunks: Buffer[] = [];
    const errChunks: Buffer[] = [];

    let finished = false;
    const finish = (ok: boolean) => {
      if (finished) return;
      finished = true;
      const out = Buffer.concat(chunks).toString('utf-8');
      const err = Buffer.concat(errChunks).toString('utf-8');
      resolve({ ok, output: [out, err].filter(Boolean).join('') });
    };

    child.stdout.on('data', (d: Buffer) => chunks.push(d));
    child.stderr.on('data', (d: Buffer) => errChunks.push(d));

    child.on('error', (err) => {
      errChunks.push(Buffer.from(String(err instanceof Error ? err.message : err)));
      finish(false);
    });

    child.on('exit', (code) => {
      finish(code === 0);
    });

    const onAbort = () => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      finish(false);
    };

    if (signal.aborted) {
      onAbort();
      return;
    }

    signal.addEventListener('abort', onAbort, { once: true });

    try {
      child.stdin.write(prompt);
      child.stdin.write('\n');
      child.stdin.end();
    } catch {
      // ignore
    }
  });
};

export class RalphLoopManager {
  private status: RalphStatus = {
    running: false,
    iteration: 0,
    reason: 'idle',
  };

  private abortController: AbortController | null = null;
  private tracker: IterationTracker | null = null;
  private detector: CompletionDetector | null = null;

  startLoop(prompt: string, options: RalphOptions): void {
    if (this.status.running) throw new Error('Ralph loop already running');

    const opts = normalizeOptions(options);

    this.abortController = new AbortController();
    this.tracker = new IterationTracker({ workDir: opts.workDir });
    this.detector = new CompletionDetector({
      completionPromise: opts.completionPromise,
      workDir: opts.workDir,
      verificationCommands: opts.verificationCommands,
    });

    const startedAt = nowIso();

    this.status = {
      running: true,
      prompt,
      options: opts,
      startedAt,
      iteration: 0,
      reason: 'idle',
    };

    this.persistStatusToDisk({
      startedAt,
      iteration: 0,
      prompt,
      opts,
      running: true,
      reason: 'idle',
    });

    void this.runLoopInternal(prompt, opts, this.abortController.signal);
  }

  stopLoop(): void {
    if (!this.abortController) return;
    this.abortController.abort();

    this.status.running = false;
    this.status.stoppedAt = nowIso();
    this.status.reason = 'cancelled';

    this.persistStatusToDisk({
      startedAt: this.status.startedAt ?? nowIso(),
      iteration: this.status.iteration,
      prompt: this.status.prompt ?? '',
      opts: normalizeOptions(this.status.options ?? {}),
      running: false,
      reason: 'cancelled',
      stoppedAt: this.status.stoppedAt,
      lastResult: this.status.lastResult,
    });
  }

  getStatus(): RalphStatus {
    return this.status;
  }

  checkCompletionPromise(output: string): boolean {
    if (!this.detector) return false;
    return this.detector.checkCompletionPromise(output);
  }

  recordIteration(result: IterationResult): void {
    this.tracker?.recordIteration(result);
    this.status.lastResult = result;
    this.status.iteration = result.iteration;

    const opts = normalizeOptions(this.status.options ?? {});
    this.persistStatusToDisk({
      startedAt: this.status.startedAt ?? nowIso(),
      iteration: result.iteration,
      prompt: this.status.prompt ?? '',
      opts,
      running: Boolean(this.status.running),
      reason: this.status.reason,
      stoppedAt: this.status.stoppedAt,
      lastResult: result,
    });
  }

  /** Best-effort resume from `.hecli/ralph/state.json` in the current working directory. */
  resumeFromDisk(): boolean {
    const workDir = process.cwd();
    const tracker = new IterationTracker({ workDir });
    const st = tracker.loadState();
    if (!st) return false;

    this.startLoop(st.prompt, {
      completionPromise: st.options.completionPromise,
      maxIterations: st.options.maxIterations,
      cooldownMs: st.options.cooldownMs,
      persistState: st.options.persistState,
      command: st.options.command,
      args: st.options.args,
      workDir: st.options.workDir,
      verificationCommands: st.options.verificationCommands,
    });

    return true;
  }

  private persistStatusToDisk(params: {
    startedAt: string;
    stoppedAt?: string;
    iteration: number;
    prompt: string;
    opts: NormalizedRalphOptions;
    running: boolean;
    reason?: RalphStopReason;
    lastResult?: IterationResult;
  }): void {
    const tracker = this.tracker;
    if (!tracker) return;

    if (!params.opts.persistState) return;

    const st: RalphPersistedState = {
      prompt: params.prompt,
      options: {
        completionPromise: params.opts.completionPromise,
        maxIterations: params.opts.maxIterations,
        cooldownMs: params.opts.cooldownMs,
        persistState: params.opts.persistState,
        command: params.opts.command,
        args: params.opts.args,
        workDir: params.opts.workDir,
        verificationCommands: params.opts.verificationCommands,
      },
      startedAt: params.startedAt,
      stoppedAt: params.stoppedAt,
      reason: params.reason,
      pid: process.pid,
      running: params.running,
      iteration: params.iteration,
      lastResult: params.lastResult,
    };

    tracker.persistState(st);
  }

  private async runLoopInternal(prompt: string, opts: NormalizedRalphOptions, signal: AbortSignal): Promise<void> {
    const tracker = this.tracker;
    const detector = this.detector;
    if (!tracker || !detector) throw new Error('Loop manager not initialized');

    for (let i = 1; i <= opts.maxIterations; i++) {
      if (signal.aborted) {
        this.status.running = false;
        this.status.stoppedAt = nowIso();
        this.status.reason = 'cancelled';
        this.persistStatusToDisk({
          startedAt: this.status.startedAt ?? nowIso(),
          stoppedAt: this.status.stoppedAt,
          iteration: i,
          prompt,
          opts,
          running: false,
          reason: 'cancelled',
          lastResult: this.status.lastResult,
        });
        return;
      }

      const startedAt = nowIso();

      const iterationPrompt = [`This is iteration ${i}.`, 'Previous work is in git history and .hecli/ralph/*.log.', '', prompt].join(
        '\n'
      );

      const agentRun = await runAgentCommand({
        command: opts.command,
        args: opts.args,
        prompt: iterationPrompt,
        workDir: opts.workDir,
        signal,
      });

      const endedAt = nowIso();

      const completionPromiseHit = detector.checkCompletionPromise(agentRun.output);
      const stuck = detector.observeAndDetectStuck(agentRun.output);

      const verification = completionPromiseHit ? detector.runVerification() : undefined;
      const completionDetected = completionPromiseHit && (verification ? verification.ok : true);

      const result: IterationResult = {
        iteration: i,
        startedAt,
        endedAt,
        ok: agentRun.ok,
        output: agentRun.output,
        completionDetected,
        verification: verification
          ? {
              ok: verification.ok,
              results: verification.results,
            }
          : undefined,
        modifiedFiles: tracker.getModifiedFiles(),
        commits: tracker.getRecentCommitsSince(startedAt),
        errorSignature: stuck?.signature,
      };

      this.recordIteration(result);

      if (completionDetected) {
        this.status.running = false;
        this.status.stoppedAt = nowIso();
        this.status.reason = 'completed';
        this.persistStatusToDisk({
          startedAt: this.status.startedAt ?? nowIso(),
          stoppedAt: this.status.stoppedAt,
          iteration: i,
          prompt,
          opts,
          running: false,
          reason: 'completed',
          lastResult: result,
        });
        return;
      }

      if (i >= opts.maxIterations) {
        this.status.running = false;
        this.status.stoppedAt = nowIso();
        this.status.reason = 'max_iterations';
        this.persistStatusToDisk({
          startedAt: this.status.startedAt ?? nowIso(),
          stoppedAt: this.status.stoppedAt,
          iteration: i,
          prompt,
          opts,
          running: false,
          reason: 'max_iterations',
          lastResult: result,
        });
        return;
      }

      if (opts.cooldownMs > 0) await sleep(opts.cooldownMs);
    }
  }
}
