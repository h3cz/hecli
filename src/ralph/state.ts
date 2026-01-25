import fs from 'fs';
import path from 'path';

import type { RalphPersistedState } from './iteration-tracker';

export const getRalphStatePath = (workDir: string) => path.join(workDir, '.hecli', 'ralph', 'state.json');

export const loadRalphState = (workDir: string): RalphPersistedState | null => {
  const file = getRalphStatePath(workDir);
  try {
    if (!fs.existsSync(file)) return null;
    const raw = fs.readFileSync(file, 'utf-8');
    const parsed: unknown = JSON.parse(raw);
    return parsed as RalphPersistedState;
  } catch {
    return null;
  }
};

export const isPidAlive = (pid: number): boolean => {
  try {
    // signal 0 checks existence without killing.
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export const tryKillPid = (pid: number): boolean => {
  try {
    process.kill(pid, 'SIGTERM');
    return true;
  } catch {
    return false;
  }
};
