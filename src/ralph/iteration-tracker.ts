import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

import type { IterationResult } from './types';

export type RalphStopReason = 'completed' | 'cancelled' | 'max_iterations' | 'error' | 'idle';

export interface RalphPersistedState {
  prompt: string;
  options: {
    completionPromise?: string;
    maxIterations: number;
    cooldownMs: number;
    persistState: boolean;
    command: string;
    args: string[];
    workDir: string;
    verificationCommands: string[];
  };
  startedAt: string;
  stoppedAt?: string;
  reason?: RalphStopReason;
  pid?: number;
  running: boolean;
  iteration: number;
  lastResult?: IterationResult;
}

const ensureDir = (dir: string) => {
  fs.mkdirSync(dir, { recursive: true });
};

const safeExec = (cmd: string, cwd: string): string | null => {
  try {
    return execSync(cmd, { cwd, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf-8' });
  } catch {
    return null;
  }
};

const parsePorcelain = (text: string): string[] => {
  // Porcelain format: "XY <path>"
  return text
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter(Boolean)
    .map((l) => l.slice(3))
    .map((p) => p.replace(/^\"|\"$/g, ''));
};

export class IterationTracker {
  private readonly rootDir: string;
  private readonly stateFile: string;
  private readonly workDir: string;

  constructor(params: { workDir: string }) {
    this.workDir = params.workDir;
    this.rootDir = path.join(this.workDir, '.hecli', 'ralph');
    this.stateFile = path.join(this.rootDir, 'state.json');

    ensureDir(this.rootDir);
  }

  loadState(): RalphPersistedState | null {
    try {
      if (!fs.existsSync(this.stateFile)) return null;
      const raw = fs.readFileSync(this.stateFile, 'utf-8');
      const parsed: unknown = JSON.parse(raw);
      return parsed as RalphPersistedState;
    } catch {
      return null;
    }
  }

  persistState(state: RalphPersistedState): void {
    ensureDir(this.rootDir);
    fs.writeFileSync(this.stateFile, JSON.stringify(state, null, 2), 'utf-8');
  }

  clearState(): void {
    try {
      if (fs.existsSync(this.stateFile)) fs.unlinkSync(this.stateFile);
    } catch {
      // ignore
    }
  }

  writeIterationLog(iteration: number, content: string): string {
    // Spec: `.hecli/ralph/iteration-N.log`
    const file = path.join(this.rootDir, `iteration-${iteration}.log`);
    fs.writeFileSync(file, content, 'utf-8');
    return file;
  }

  /** Track modified files in git working tree for the current repo (best-effort). */
  getModifiedFiles(): string[] {
    const out = safeExec('git status --porcelain', this.workDir);
    if (!out) return [];
    return parsePorcelain(out);
  }

  /** Track git commits created since the provided ISO time (best-effort). */
  getRecentCommitsSince(isoStart: string): string[] {
    const out = safeExec(`git log --since=\"${isoStart}\" --pretty=format:%H\\ %s`, this.workDir);
    if (!out) return [];
    return out
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
  }

  recordIteration(result: IterationResult): void {
    const header = [
      `ITERATION ${result.iteration}`,
      `startedAt=${result.startedAt}`,
      `endedAt=${result.endedAt}`,
      `ok=${String(result.ok)}`,
      `completionDetected=${String(result.completionDetected)}`,
      '',
    ].join('\n');

    const verification = result.verification
      ? [
          '',
          '--- verification ---',
          `ok=${String(result.verification.ok)}`,
          ...result.verification.results.map((r) => `> ${r.ok ? 'OK' : 'FAIL'} ${r.command}\n${r.output}`),
        ].join('\n')
      : '';

    const meta = [
      result.modifiedFiles?.length ? `\n--- modified files ---\n${result.modifiedFiles.join('\n')}` : '',
      result.commits?.length ? `\n--- commits ---\n${result.commits.join('\n')}` : '',
      result.errorSignature ? `\n--- error signature ---\n${result.errorSignature}` : '',
    ].join('');

    this.writeIterationLog(result.iteration, `${header}${result.output}${verification}${meta}\n`);
  }
}
