import fs from 'fs';
import path from 'path';

export type GitHook = 'pre-commit' | 'pre-push' | 'commit-msg' | 'post-commit' | 'post-merge';

export interface InstalledHook {
  hookType: GitHook;
  hookPath: string;
  /** Whether the hook file looks like it was installed by hecli hookify. */
  managedByHecli: boolean;
}

const HOOKIFY_MARKER = '# hecli-hookify';

const isGitHook = (v: string): v is GitHook =>
  v === 'pre-commit' || v === 'pre-push' || v === 'commit-msg' || v === 'post-commit' || v === 'post-merge';

const safeReadFile = (p: string): string => {
  try {
    return fs.readFileSync(p, 'utf-8');
  } catch {
    return '';
  }
};

/**
 * Installs git hooks into `.git/hooks/*` for the current repository.
 *
 * Backup strategy:
 * - If an existing hook is present and not hookify-managed, copy it to `.hecli/hookify-backup/<hookType>`.
 * - If a hookify-managed hook exists, overwrite in-place.
 */
export class HookInstaller {
  private readonly repoRoot: string;
  private readonly gitHooksDir: string;
  private readonly backupDir: string;

  constructor(opts?: { repoRoot?: string }) {
    this.repoRoot = opts?.repoRoot ?? process.cwd();
    this.gitHooksDir = path.join(this.repoRoot, '.git', 'hooks');
    this.backupDir = path.join(this.repoRoot, '.hecli', 'hookify-backup');
  }

  private ensureGitHooksDir(): void {
    if (!fs.existsSync(this.gitHooksDir)) {
      throw new Error(`.git/hooks not found at ${this.gitHooksDir}. Are you in a git repo?`);
    }
  }

  private ensureBackupDir(): void {
    if (!fs.existsSync(this.backupDir)) {
      fs.mkdirSync(this.backupDir, { recursive: true });
    }
  }

  private hookPath(hookType: GitHook): string {
    return path.join(this.gitHooksDir, hookType);
  }

  private backupPath(hookType: GitHook): string {
    return path.join(this.backupDir, hookType);
  }

  backup(): void {
    this.ensureGitHooksDir();
    this.ensureBackupDir();

    const entries = fs.readdirSync(this.gitHooksDir);
    for (const entry of entries) {
      if (!isGitHook(entry)) continue;
      const src = path.join(this.gitHooksDir, entry);
      const content = safeReadFile(src);
      if (!content) continue;
      if (content.includes(HOOKIFY_MARKER)) continue;

      const dest = this.backupPath(entry);
      fs.copyFileSync(src, dest);
    }
  }

  restore(): void {
    this.ensureGitHooksDir();

    if (!fs.existsSync(this.backupDir)) return;

    const entries = fs.readdirSync(this.backupDir);
    for (const entry of entries) {
      if (!isGitHook(entry)) continue;
      const src = path.join(this.backupDir, entry);
      const dest = this.hookPath(entry);

      if (fs.existsSync(src)) {
        fs.copyFileSync(src, dest);
        fs.chmodSync(dest, 0o755);
      }
    }
  }

  install(hookType: GitHook, script: string): void {
    this.ensureGitHooksDir();
    this.ensureBackupDir();

    const target = this.hookPath(hookType);

    // Backup only if there is an existing non-hookify hook.
    if (fs.existsSync(target)) {
      const existing = safeReadFile(target);
      if (existing && !existing.includes(HOOKIFY_MARKER)) {
        fs.copyFileSync(target, this.backupPath(hookType));
      }
    }

    fs.writeFileSync(target, script, 'utf-8');
    // Ensure executable bit for unix-like environments.
    try {
      fs.chmodSync(target, 0o755);
    } catch {
      // best-effort
    }
  }

  uninstall(hookType: GitHook): void {
    this.ensureGitHooksDir();
    const target = this.hookPath(hookType);
    if (!fs.existsSync(target)) return;

    const existing = safeReadFile(target);
    // Only remove hookify-managed hooks.
    if (!existing.includes(HOOKIFY_MARKER)) return;

    fs.unlinkSync(target);
  }

  list(): InstalledHook[] {
    if (!fs.existsSync(this.gitHooksDir)) return [];

    const hooks: InstalledHook[] = [];

    for (const hookType of ['pre-commit', 'pre-push', 'commit-msg', 'post-commit', 'post-merge'] as GitHook[]) {
      const p = this.hookPath(hookType);
      if (!fs.existsSync(p)) continue;
      const content = safeReadFile(p);
      hooks.push({
        hookType,
        hookPath: p,
        managedByHecli: Boolean(content && content.includes(HOOKIFY_MARKER)),
      });
    }

    return hooks;
  }
}

export const hookifyMarker = HOOKIFY_MARKER;
