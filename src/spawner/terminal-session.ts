import { EventEmitter } from 'events';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

export type TerminalSessionStatus = 'new' | 'running' | 'idle' | 'done' | 'error' | 'killed';

export interface TerminalSessionOptions {
  id: string;
  command: string;
  args?: string[];
  cwd: string;
  env?: Record<string, string>;
  /** If true, try to spawn using a PTY for interactive apps (falls back automatically). */
  pty?: boolean;
  /** Optional initial input to send after spawn. */
  initialInput?: string;
  /** Persist output to a file path (appends). */
  outputFile?: string;
  /** Max lines kept in memory. */
  maxBufferLines?: number;
}

export interface TerminalSessionSnapshot {
  id: string;
  pid?: number;
  status: TerminalSessionStatus;
  exitCode?: number | null;
  signal?: NodeJS.Signals | null;
  startedAt: string;
  updatedAt: string;
  command: string;
  args: string[];
  cwd: string;
}

type PtyProcessLike = {
  pid: number;
  write(data: string): void;
  kill(signal?: string): void;
  on(event: 'data', cb: (data: string) => void): void;
  on(event: 'exit', cb: (code: number, signal: number) => void): void;
  resize?(cols: number, rows: number): void;
};

/**
 * Represents one spawned CLI process (e.g. `rovodev`).
 *
 * - Captures stdout/stderr (or PTY stream)
 * - Allows sending stdin
 * - Maintains an in-memory ring buffer of output lines
 */
export class TerminalSession extends EventEmitter {
  public readonly id: string;
  public readonly command: string;
  public readonly args: string[];
  public readonly cwd: string;
  public readonly env?: Record<string, string>;

  public status: TerminalSessionStatus = 'new';
  public pid?: number;

  private child: ChildProcessWithoutNullStreams | null = null;
  private ptyProc: PtyProcessLike | null = null;

  private buffer: string[] = [];
  private readonly maxBufferLines: number;

  private startedAt = new Date().toISOString();
  private updatedAt = new Date().toISOString();

  private exitCode: number | null | undefined;
  private signal: NodeJS.Signals | null | undefined;

  private readonly outputFile?: string;

  constructor(opts: TerminalSessionOptions) {
    super();
    this.id = opts.id;
    this.command = opts.command;
    this.args = opts.args ?? [];
    this.cwd = opts.cwd;
    this.env = opts.env;
    this.outputFile = opts.outputFile;
    this.maxBufferLines = typeof opts.maxBufferLines === 'number' && opts.maxBufferLines > 0 ? opts.maxBufferLines : 2000;

    // spawn immediately
    this.spawnInternal({
      pty: Boolean(opts.pty),
      initialInput: opts.initialInput,
    });
  }

  getSnapshot(): TerminalSessionSnapshot {
    return {
      id: this.id,
      pid: this.pid,
      status: this.status,
      exitCode: this.exitCode,
      signal: this.signal,
      startedAt: this.startedAt,
      updatedAt: this.updatedAt,
      command: this.command,
      args: this.args,
      cwd: this.cwd,
    };
  }

  getOutputLines(): string[] {
    return [...this.buffer];
  }

  write(input: string): void {
    if (this.status !== 'running' && this.status !== 'idle') return;

    if (this.ptyProc) {
      this.ptyProc.write(input);
      return;
    }

    if (this.child && !this.child.killed) {
      this.child.stdin.write(input);
    }
  }

  kill(signal: NodeJS.Signals = 'SIGTERM'): void {
    if (this.status === 'done' || this.status === 'killed') return;

    try {
      if (this.ptyProc) {
        this.ptyProc.kill(signal);
      } else if (this.child) {
        this.child.kill(signal);
      }
      this.status = 'killed';
      this.updatedAt = new Date().toISOString();
      this.emit('status', this.status);
    } catch (e) {
      this.status = 'error';
      this.updatedAt = new Date().toISOString();
      this.emit('error', e);
    }
  }

  /**
   * Attach to this session in the current terminal.
   *
   * This is best-effort: PTY apps will work; non-PTY apps will stream stdout/stderr and forward stdin.
   */
  async attachForeground(): Promise<void> {
    // Print current buffer first.
    if (this.buffer.length > 0) {
      process.stdout.write(this.buffer.join(os.EOL) + os.EOL);
    }

    const onData = (chunk: string) => process.stdout.write(chunk);
    this.on('data', onData);

    const stdin = process.stdin;
    const hadRaw = typeof stdin.isRaw === 'boolean' ? stdin.isRaw : false;

    // Enable raw mode for interactive UX when available.
    if (stdin.isTTY) {
      try {
        stdin.setRawMode(true);
      } catch {
        // ignore
      }
    }

    stdin.resume();

    const onStdin = (d: Buffer) => {
      // Ctrl+C detach, do not kill the session.
      if (d.length === 1 && d[0] === 3) {
        cleanup();
        return;
      }
      this.write(d.toString('utf-8'));
    };

    const cleanup = () => {
      this.off('data', onData);
      stdin.off('data', onStdin);
      if (stdin.isTTY) {
        try {
          stdin.setRawMode(Boolean(hadRaw));
        } catch {
          // ignore
        }
      }
      stdin.pause();
    };

    stdin.on('data', onStdin);

    await new Promise<void>((resolve) => {
      const onExit = () => {
        cleanup();
        resolve();
      };
      this.once('exit', onExit);
    });
  }

  private spawnInternal(opts: { pty: boolean; initialInput?: string }): void {
    this.status = 'running';
    this.startedAt = new Date().toISOString();
    this.updatedAt = this.startedAt;

    const env = { ...process.env, ...this.env };

    if (opts.pty) {
      const pty = this.tryLoadPty();
      if (pty) {
        const proc = pty.spawn(this.command, this.args, {
          name: 'xterm-color',
          cols: process.stdout.columns || 120,
          rows: process.stdout.rows || 40,
          cwd: this.cwd,
          env,
        });

        this.ptyProc = proc as unknown as PtyProcessLike;
        this.pid = (this.ptyProc as PtyProcessLike).pid;

        this.ptyProc.on('data', (data: string) => this.handleChunk(data));
        this.ptyProc.on('exit', (code: number, signal: number) => {
          // node-pty provides numeric signal, map best-effort
          this.exitCode = code;
          this.signal = signal ? ('SIGTERM' as NodeJS.Signals) : null;
          this.status = code === 0 ? 'done' : 'error';
          this.updatedAt = new Date().toISOString();
          this.emit('exit', { code, signal: this.signal });
          this.emit('status', this.status);
        });

        if (opts.initialInput) this.write(opts.initialInput);
        this.emit('status', this.status);
        return;
      }
    }

    // Fallback to standard child_process
    const child: ChildProcessWithoutNullStreams = spawn(this.command, this.args, {
      cwd: this.cwd,
      env,
      stdio: 'pipe',
    });

    this.child = child;
    this.pid = child.pid ?? undefined;

    child.stdout.on('data', (d) => this.handleChunk(d.toString('utf-8')));
    child.stderr.on('data', (d) => this.handleChunk(d.toString('utf-8')));

    child.on('exit', (code, signal) => {
      this.exitCode = code;
      this.signal = signal;
      this.status = code === 0 ? 'done' : signal ? 'killed' : 'error';
      this.updatedAt = new Date().toISOString();
      this.emit('exit', { code, signal });
      this.emit('status', this.status);
    });

    child.on('error', (err) => {
      this.status = 'error';
      this.updatedAt = new Date().toISOString();
      this.emit('error', err);
      this.emit('status', this.status);
    });

    if (opts.initialInput) this.write(opts.initialInput);
    this.emit('status', this.status);
  }

  private handleChunk(chunk: string): void {
    this.updatedAt = new Date().toISOString();

    // Persist raw chunks (not line-normalized) for best fidelity.
    if (this.outputFile) {
      try {
        fs.mkdirSync(path.dirname(this.outputFile), { recursive: true });
        fs.appendFileSync(this.outputFile, chunk, 'utf-8');
      } catch {
        // ignore persistence errors
      }
    }

    // Keep a line-buffer for UI.
    const normalized = chunk.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const parts = normalized.split('\n');

    for (const p of parts) {
      if (p.length === 0) continue;
      this.buffer.push(p);
    }

    if (this.buffer.length > this.maxBufferLines) {
      this.buffer.splice(0, this.buffer.length - this.maxBufferLines);
    }

    this.emit('data', chunk);
  }

  private tryLoadPty(): null | { spawn: (cmd: string, args: string[], opts: Record<string, unknown>) => unknown } {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const mod = require('node-pty');
      if (mod && typeof mod.spawn === 'function') {
        return mod as { spawn: (cmd: string, args: string[], opts: Record<string, unknown>) => unknown };
      }
    } catch {
      // node-pty not installed or failed to load
    }
    return null;
  }
}
