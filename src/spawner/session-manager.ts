import fs from 'fs';
import os from 'os';
import path from 'path';
import { TerminalSession, type TerminalSessionStatus } from './terminal-session';

export interface SessionConfig {
  id: string;
  workDir: string;
  task?: string; // initial prompt/task
  env?: Record<string, string>; // custom env vars
}

export interface SessionPersistedState {
  id: string;
  workDir: string;
  command: string;
  args: string[];
  env?: Record<string, string>;
  task?: string;
  createdAt: string;
  updatedAt: string;
  status: TerminalSessionStatus;
  pid?: number;
  outputFile: string;
}

export type Session = TerminalSession;

const sessionRootDir = () => path.join(os.homedir(), '.hecli', 'sessions');
const sessionDir = (id: string) => path.join(sessionRootDir(), id);
const statePath = (id: string) => path.join(sessionDir(id), 'state.json');
const outputPath = (id: string) => path.join(sessionDir(id), 'output.log');

const safeReadJson = <T>(filePath: string): T | null => {
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed: unknown = JSON.parse(raw);
    return parsed as T;
  } catch {
    return null;
  }
};

export class SessionManager {
  private sessions = new Map<string, Session>();

  constructor() {
    this.loadPersistedSessions();
  }

  /**
   * Spawn a new session (spawns the CLI as a real process).
   *
   * Notes:
   * - For now, this always spawns a fresh process. "Resume" after restart is best-effort metadata reload.
   */
  spawnSession(config: SessionConfig, opts?: { command?: string; args?: string[]; pty?: boolean }): Session {
    if (this.sessions.has(config.id)) {
      throw new Error(`Session '${config.id}' already exists`);
    }

    const cmd = opts?.command ?? 'rovodev';
    const args = opts?.args ?? [];

    const outFile = outputPath(config.id);

    fs.mkdirSync(sessionDir(config.id), { recursive: true });

    const sess = new TerminalSession({
      id: config.id,
      command: cmd,
      args,
      cwd: path.isAbsolute(config.workDir) ? config.workDir : path.join(process.cwd(), config.workDir),
      env: config.env,
      pty: Boolean(opts?.pty ?? true),
      initialInput: config.task ? `${config.task}\n` : undefined,
      outputFile: outFile,
    });

    this.sessions.set(config.id, sess);

    // persist on changes
    const persist = () => {
      this.persistSession(config.id, {
        id: config.id,
        workDir: config.workDir,
        command: cmd,
        args,
        env: config.env,
        task: config.task,
        createdAt: sess.getSnapshot().startedAt,
        updatedAt: new Date().toISOString(),
        status: sess.status,
        pid: sess.pid,
        outputFile: outFile,
      });
    };

    sess.on('status', persist);
    sess.on('exit', persist);
    sess.on('error', persist);
    persist();

    return sess;
  }

  listSessions(): Session[] {
    return [...this.sessions.values()];
  }

  killSession(id: string): void {
    const s = this.sessions.get(id);
    if (!s) throw new Error(`Session '${id}' not found`);
    s.kill();
  }

  killAll(): void {
    for (const s of this.sessions.values()) {
      try {
        s.kill();
      } catch {
        // ignore
      }
    }
  }

  async attachSession(id: string): Promise<void> {
    const s = this.sessions.get(id);
    if (!s) throw new Error(`Session '${id}' not found`);
    await s.attachForeground();
  }

  broadcastInput(input: string): void {
    for (const s of this.sessions.values()) s.write(input);
  }

  getSessionOutput(id: string): string[] {
    const s = this.sessions.get(id);
    if (s) return s.getOutputLines();

    // fallback to persisted output
    const out = outputPath(id);
    if (fs.existsSync(out)) {
      const raw = fs.readFileSync(out, 'utf-8');
      return raw.split(/\r?\n/).filter(Boolean).slice(-2000);
    }

    throw new Error(`Session '${id}' not found`);
  }

  /**
   * Best-effort metadata loading. This does NOT reattach to previous PTY streams.
   *
   * TODO: implement true session resume if underlying CLI supports resuming by session id.
   */
  private loadPersistedSessions(): void {
    const root = sessionRootDir();
    if (!fs.existsSync(root)) return;

    const entries = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
    for (const d of entries) {
      const id = d.name;
      const st = safeReadJson<SessionPersistedState>(statePath(id));
      if (!st) continue;

      // Only load as "known" sessions if the output exists.
      // We cannot resume I/O; so we keep them as read-only stubs by not creating TerminalSession.
      // For now: leave them out unless user spawns new ones.
      // Future: add a lightweight SessionStub.
      void id;
      void st;
    }
  }

  private persistSession(id: string, state: SessionPersistedState): void {
    fs.mkdirSync(sessionDir(id), { recursive: true });
    fs.writeFileSync(statePath(id), JSON.stringify(state, null, 2), 'utf-8');
  }
}
