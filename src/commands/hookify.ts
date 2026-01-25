import { Command } from 'commander';
import chalk from 'chalk';
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

import { HookInstaller, type GitHook, hookifyMarker } from '../plugins/builtin/hookify/installer';
import { boxed, section, simpleTable } from '../utils/ui';
import { logger } from '../utils/logger';
import { createOpenAiChatCompletion } from '../integrations/gpt';

type Severity = 'warn' | 'block';

interface HookifyConfigV1 {
  version: 1;
  hooks: Partial<Record<GitHook, { checks: Record<string, { enabled: boolean; severity: Severity; config?: any }> }>>;
}

const HOOKIFY_CONFIG_PATH = () => path.join(process.cwd(), '.hecli', 'hooks.json');

const DEFAULT_CONFIG: HookifyConfigV1 = {
  version: 1,
  hooks: {
    'pre-commit': {
      checks: {
        lint: { enabled: true, severity: 'block', config: { command: 'npm run lint' } },
        secrets: { enabled: true, severity: 'block' },
        commitSize: { enabled: true, severity: 'warn', config: { maxChangedLines: 500 } },
      },
    },
    'commit-msg': {
      checks: {
        conventional: { enabled: true, severity: 'block' },
        aiEnhance: { enabled: true, severity: 'warn', config: { provider: 'openai', model: 'gpt-4o-mini' } },
      },
    },
    'pre-push': {
      checks: {
        tests: { enabled: true, severity: 'block', config: { command: 'npm test' } },
        noDebug: { enabled: true, severity: 'block' },
        branchName: { enabled: true, severity: 'warn' },
      },
    },
  },
};

const ensureDir = (dir: string): void => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
};

const readJsonFile = (p: string): unknown => {
  const raw = fs.readFileSync(p, 'utf-8');
  return JSON.parse(raw) as unknown;
};

const safeReadFile = (p: string): string => {
  try {
    return fs.readFileSync(p, 'utf-8');
  } catch {
    return '';
  }
};

const writeConfigIfMissing = (): void => {
  const cfgPath = HOOKIFY_CONFIG_PATH();
  if (fs.existsSync(cfgPath)) return;
  ensureDir(path.dirname(cfgPath));
  fs.writeFileSync(cfgPath, JSON.stringify(DEFAULT_CONFIG, null, 2) + '\n', 'utf-8');
};

const loadConfig = (): HookifyConfigV1 => {
  const cfgPath = HOOKIFY_CONFIG_PATH();
  if (!fs.existsSync(cfgPath)) return DEFAULT_CONFIG;

  try {
    const raw = readJsonFile(cfgPath);
    if (!raw || typeof raw !== 'object') return DEFAULT_CONFIG;
    const v = (raw as any).version;
    if (v !== 1) return DEFAULT_CONFIG;
    const hooks = (raw as any).hooks;
    if (!hooks || typeof hooks !== 'object') return DEFAULT_CONFIG;
    return raw as HookifyConfigV1;
  } catch {
    return DEFAULT_CONFIG;
  }
};

const runCmd = (cmd: string, opts?: { stdio?: 'inherit' | 'pipe'; cwd?: string }): { ok: boolean; output?: string } => {
  try {
    const output = execSync(cmd, {
      cwd: opts?.cwd ?? process.cwd(),
      stdio: opts?.stdio === 'inherit' ? 'inherit' : ['ignore', 'pipe', 'pipe'],
      encoding: 'utf-8',
      maxBuffer: 10 * 1024 * 1024,
    });
    return { ok: true, output: typeof output === 'string' ? output : undefined };
  } catch (err: any) {
    const out = String(err?.stdout ?? '') + String(err?.stderr ?? '');
    return { ok: false, output: out };
  }
};

const check = async (name: string, severity: Severity, fn: () => Promise<{ ok: boolean; message: string }>) => {
  const res = await fn();
  if (res.ok) {
    logger.success(`${name}: ${chalk.gray(res.message)}`);
    return { blocked: false };
  }

  if (severity === 'block') {
    logger.error(`${name}: ${res.message}`);
    return { blocked: true };
  }

  logger.warn(`${name}: ${res.message}`);
  return { blocked: false };
};

const getStagedDiff = (): string => {
  const r = runCmd('git diff --cached', { stdio: 'pipe' });
  return r.ok && r.output ? r.output : '';
};

const getStagedNumstat = (): string => {
  const r = runCmd('git diff --cached --numstat', { stdio: 'pipe' });
  return r.ok && r.output ? r.output : '';
};

const detectSecrets = (text: string): string[] => {
  const findings: string[] = [];

  // Broad patterns (best-effort, not exhaustive).
  const patterns: Array<{ label: string; re: RegExp }> = [
    { label: 'OpenAI key', re: /\bsk-[A-Za-z0-9]{20,}\b/g },
    { label: 'AWS Access Key', re: /\bAKIA[0-9A-Z]{16}\b/g },
    { label: 'GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g },
    { label: 'Private key block', re: /-----BEGIN (RSA|DSA|EC|OPENSSH) PRIVATE KEY-----/g },
    { label: 'Generic api key assignment', re: /(api[_-]?key|secret|token)\s*[:=]\s*['\"][^'\"\n]{8,}['\"]/gi },
  ];

  for (const p of patterns) {
    if (p.re.test(text)) findings.push(p.label);
  }

  return [...new Set(findings)];
};

const changedLinesFromNumstat = (numstat: string): number => {
  // numstat lines are: added\tdeleted\tpath
  const lines = numstat.split(/\r?\n/).filter(Boolean);
  let total = 0;
  for (const l of lines) {
    const parts = l.split(/\t/);
    if (parts.length < 3) continue;
    const add = Number(parts[0]);
    const del = Number(parts[1]);
    if (Number.isFinite(add)) total += add;
    if (Number.isFinite(del)) total += del;
  }
  return total;
};

const getPackageJson = (): any | null => {
  const p = path.join(process.cwd(), 'package.json');
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf-8')) as any;
  } catch {
    return null;
  }
};

const hasNpmScript = (name: string): boolean => {
  const pkg = getPackageJson();
  const scripts = pkg?.scripts;
  return Boolean(scripts && typeof scripts === 'object' && typeof scripts[name] === 'string');
};

const conventionalCommitRe = /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([^)]+\))?: .+/;

const getCurrentBranch = (): string => {
  const r = runCmd('git branch --show-current', { stdio: 'pipe' });
  return (r.output ?? '').trim();
};

const getUpstreamDiffFiles = (): string[] => {
  // Prefer upstream comparison; fallback to last commit.
  const upstream = runCmd('git diff --name-only @{u}..HEAD', { stdio: 'pipe' });
  const raw = upstream.ok ? upstream.output : undefined;

  const fallback = raw && raw.trim().length
    ? raw
    : (runCmd('git diff --name-only HEAD~1..HEAD', { stdio: 'pipe' }).output ?? '');

  return fallback
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
};

const fileContainsDebug = (absPath: string): boolean => {
  const content = safeReadFile(absPath);
  if (!content) return false;
  return /\bconsole\.log\s*\(|\bdebugger\b/.test(content);
};

const buildHookScript = (hook: GitHook): string => {
  // Git executes hooks as executables; bash is the most portable choice.
  // Marker is used by HookInstaller to detect hecli-managed hooks.
  return [
    '#!/usr/bin/env bash',
    hookifyMarker,
    '# Generated by hecli hookify. Do not edit by hand.',
    '',
    'set -euo pipefail',
    '',
    `HOOK_NAME="${hook}"`,
    '',
    'hecli hookify run "${HOOK_NAME}" "$@"',
    '',
  ].join('\n');
};

const recommendedHooks: GitHook[] = ['pre-commit', 'commit-msg', 'pre-push'];

const runHook = async (hook: GitHook, args: string[]): Promise<number> => {
  const cfg = loadConfig();
  const hookCfg = cfg.hooks?.[hook];
  const checks = hookCfg?.checks ?? {};

  const getCheck = (key: string) => checks[key] as { enabled: boolean; severity: Severity; config?: any } | undefined;

  let blocked = false;

  if (hook === 'pre-commit') {
    const lint = getCheck('lint');
    if (lint?.enabled) {
      blocked ||= (await check('lint', lint.severity, async () => {
        if (!hasNpmScript('lint')) {
          return { ok: false, message: 'No npm script "lint" found (package.json). Configure or disable this check in .hecli/hooks.json.' };
        }
        const r = runCmd(String(lint.config?.command ?? 'npm run lint'), { stdio: 'inherit' });
        return r.ok ? { ok: true, message: 'passed' } : { ok: false, message: 'lint failed' };
      })).blocked;
    }

    const secrets = getCheck('secrets');
    if (secrets?.enabled) {
      blocked ||= (await check('secrets', secrets.severity, async () => {
        const diff = getStagedDiff();
        const findings = detectSecrets(diff);
        if (!findings.length) return { ok: true, message: 'no secrets detected' };
        return { ok: false, message: `Potential secrets detected: ${findings.join(', ')}` };
      })).blocked;
    }

    const commitSize = getCheck('commitSize');
    if (commitSize?.enabled) {
      blocked ||= (await check('commitSize', commitSize.severity, async () => {
        const max = Number(commitSize.config?.maxChangedLines ?? 500);
        const numstat = getStagedNumstat();
        const changed = changedLinesFromNumstat(numstat);
        if (changed <= max) return { ok: true, message: `${changed} lines changed` };
        return { ok: false, message: `Large commit: ${changed} lines changed (threshold ${max}). Consider splitting.` };
      })).blocked;
    }
  }

  if (hook === 'commit-msg') {
    const commitMsgFile = args[0];
    const msgPath = commitMsgFile ? path.resolve(commitMsgFile) : '';

    const conventional = getCheck('conventional');
    if (conventional?.enabled) {
      blocked ||= (await check('conventional', conventional.severity, async () => {
        const msg = commitMsgFile ? safeReadFile(msgPath).trim() : '';
        if (!msg) return { ok: false, message: 'Empty commit message' };
        if (/^Merge\s/i.test(msg)) return { ok: true, message: 'merge commit (skipped)' };
        if (conventionalCommitRe.test(msg)) return { ok: true, message: 'valid conventional commit' };
        return {
          ok: false,
          message:
            'Commit message is not conventional. Expected: type(scope?): description (e.g. "feat(auth): add login")',
        };
      })).blocked;
    }

    const aiEnhance = getCheck('aiEnhance');
    if (aiEnhance?.enabled && commitMsgFile) {
      // AI enhancement should never hard-block by default.
      blocked ||= (await check('aiEnhance', aiEnhance.severity, async () => {
        const original = safeReadFile(msgPath).trim();
        if (!original) return { ok: true, message: 'empty message (skipped)' };
        if (/^Merge\s/i.test(original)) return { ok: true, message: 'merge commit (skipped)' };

        // Keep the first line only; do not attempt multi-line bodies yet.
        const firstLine = original.split(/\r?\n/)[0].trim();

        // If not conventional, don't try to rewrite (avoid making it worse).
        if (!conventionalCommitRe.test(firstLine)) {
          return { ok: false, message: 'Skipped AI enhance because message is not conventional' };
        }

        const model = String(aiEnhance.config?.model ?? 'gpt-4o-mini');

        try {
          const resp = await createOpenAiChatCompletion({
            model,
            temperature: 0.2,
            messages: [
              {
                role: 'system',
                content:
                  'You improve git commit messages. Keep the existing conventional commit prefix (type(scope):) intact. Output ONLY the improved single-line commit message.',
              },
              { role: 'user', content: firstLine },
            ],
          });

          const improved = String((resp as any).choices?.[0]?.message?.content ?? '').trim();
          if (!improved) return { ok: false, message: 'AI returned empty message' };

          // Safety: do not allow non-conventional output.
          if (!conventionalCommitRe.test(improved)) {
            return { ok: false, message: 'AI output was not a valid conventional commit (kept original)' };
          }

          if (improved !== firstLine) {
            fs.writeFileSync(msgPath, improved + '\n', 'utf-8');
          }

          return { ok: true, message: improved === firstLine ? 'no change' : 'updated commit message' };
        } catch (err: any) {
          return { ok: false, message: `AI enhance failed: ${String(err?.message ?? err)}` };
        }
      })).blocked;
    }
  }

  if (hook === 'pre-push') {
    const tests = getCheck('tests');
    if (tests?.enabled) {
      blocked ||= (await check('tests', tests.severity, async () => {
        if (!hasNpmScript('test')) {
          return { ok: false, message: 'No npm script "test" found (package.json). Configure or disable this check in .hecli/hooks.json.' };
        }
        const r = runCmd(String(tests.config?.command ?? 'npm test'), { stdio: 'inherit' });
        return r.ok ? { ok: true, message: 'passed' } : { ok: false, message: 'tests failed' };
      })).blocked;
    }

    const noDebug = getCheck('noDebug');
    if (noDebug?.enabled) {
      blocked ||= (await check('noDebug', noDebug.severity, async () => {
        const files = getUpstreamDiffFiles();
        const bad = files.filter((f) => fileContainsDebug(path.join(process.cwd(), f)));
        if (!bad.length) return { ok: true, message: 'no console.log/debugger found in changed files' };
        return { ok: false, message: `console.log/debugger detected in: ${bad.slice(0, 10).join(', ')}${bad.length > 10 ? '…' : ''}` };
      })).blocked;
    }

    const branchName = getCheck('branchName');
    if (branchName?.enabled) {
      blocked ||= (await check('branchName', branchName.severity, async () => {
        const b = getCurrentBranch();
        if (!b) return { ok: true, message: 'detached HEAD (skipped)' };
        if (b === 'main' || b === 'master' || b === 'develop') return { ok: true, message: 'protected branch' };
        const ok = /^(feature|bugfix|hotfix|chore)\/[a-z0-9][a-z0-9._-]*$/i.test(b);
        if (ok) return { ok: true, message: b };
        return { ok: false, message: `Branch name "${b}" does not match (feature|bugfix|hotfix|chore)/name` };
      })).blocked;
    }
  }

  if (blocked) return 1;
  return 0;
};

export const hookifyCommand = new Command('hookify')
  .description('Install and run git hooks (Hookify)')
  .addCommand(
    new Command('install')
      .description('Install all recommended hooks, or a specific hook')
      .argument('[hook]', 'Hook to install (pre-commit, commit-msg, pre-push, post-commit, post-merge)')
      .action((hook?: string) => {
        writeConfigIfMissing();

        const installer = new HookInstaller();
        installer.backup();

        const hooksToInstall: GitHook[] = hook
          ? ([hook] as any)
          : recommendedHooks;

        for (const h of hooksToInstall) {
          if (h !== 'pre-commit' && h !== 'pre-push' && h !== 'commit-msg' && h !== 'post-commit' && h !== 'post-merge') {
            logger.error(`Unknown hook: ${hook}`);
            process.exit(1);
          }
          installer.install(h, buildHookScript(h));
          logger.success(`Installed ${h}`);
        }

        console.log(
          boxed(
            [
              `${chalk.gray('Config:')} ${chalk.cyan(path.relative(process.cwd(), HOOKIFY_CONFIG_PATH()))}`,
              `${chalk.gray('Marker:')} ${chalk.gray(hookifyMarker)}`,
            ].join('\n'),
            { title: 'Hookify', tone: 'cyan' }
          )
        );
      })
  )
  .addCommand(
    new Command('uninstall')
      .description('Remove all hecli-installed hooks (and restore backups if present)')
      .action(() => {
        const installer = new HookInstaller();

        for (const h of ['pre-commit', 'pre-push', 'commit-msg', 'post-commit', 'post-merge'] as GitHook[]) {
          installer.uninstall(h);
        }

        installer.restore();
        logger.success('Uninstalled hecli hookify hooks (restored backups where available).');
      })
  )
  .addCommand(
    new Command('list')
      .description('Show installed git hooks')
      .action(() => {
        const installer = new HookInstaller();
        const hooks = installer.list();

        if (!hooks.length) {
          console.log(chalk.gray('No hooks found in .git/hooks.'));
          return;
        }

        const rows = hooks.map((h) => ({
          hook: h.hookType,
          path: path.relative(process.cwd(), h.hookPath),
          managed: h.managedByHecli ? 'yes' : 'no',
        }));

        console.log(section('Git hooks'));
        console.log(simpleTable(rows, [
          { key: 'hook', label: 'Hook' },
          { key: 'managed', label: 'hecli' },
          { key: 'path', label: 'Path' },
        ]));
      })
  )
  .addCommand(
    new Command('run')
      .description('Run a hook by name (used by installed hook scripts)')
      .argument('<hook>', 'Hook name')
      .argument('[args...]', 'Hook args (git passes commit-msg file path, etc.)')
      .action(async (hook: string, args: string[]) => {
        if (hook !== 'pre-commit' && hook !== 'pre-push' && hook !== 'commit-msg' && hook !== 'post-commit' && hook !== 'post-merge') {
          logger.error(`Unknown hook: ${hook}`);
          process.exit(1);
        }

        try {
          const code = await runHook(hook as GitHook, args ?? []);
          process.exit(code);
        } catch (err: any) {
          logger.error(`Hook failed: ${String(err?.message ?? err)}`);
          process.exit(1);
        }
      })
  );


