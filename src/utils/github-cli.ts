import { execFile } from 'node:child_process';

export interface GhExecOptions {
  /** Working directory for gh (useful for repo inference via git). */
  cwd?: string;
  /** If provided, JSON will be parsed and returned as this type. */
  json?: boolean;
  /** Additional environment variables. */
  env?: NodeJS.ProcessEnv;
  /** Number of retry attempts for transient failures (rate limits, 502/503). */
  retries?: number;
}

export class GhNotInstalledError extends Error {
  constructor(message = 'GitHub CLI (gh) is not installed or not on PATH') {
    super(message);
    this.name = 'GhNotInstalledError';
  }
}

export class GhNotAuthenticatedError extends Error {
  constructor(message = 'GitHub CLI (gh) is not authenticated. Run: gh auth login') {
    super(message);
    this.name = 'GhNotAuthenticatedError';
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const execGhRaw = (args: string[], opts?: GhExecOptions): Promise<{ stdout: string; stderr: string; code: number } > => {
  return new Promise((resolve, reject) => {
    const child = execFile('gh', args, {
      cwd: opts?.cwd,
      env: { ...process.env, ...(opts?.env ?? {}) },
      maxBuffer: 10 * 1024 * 1024,
    }, (err, stdout, stderr) => {
      // Node sets err for non-zero exit codes.
      const anyErr = err as any;
      const code = Number.isFinite(anyErr?.code) ? Number(anyErr.code) : 0;
      if (err) {
        resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), code: code || 1 });
        return;
      }
      resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), code: 0 });
    });

    child.on('error', (e) => reject(e));
  });
};

const isMissingGh = (e: unknown): boolean => {
  const msg = String((e as any)?.message ?? e);
  return /ENOENT/i.test(msg) || /not recognized/i.test(msg);
};

const looksUnauthed = (stdoutOrStderr: string): boolean => {
  return /not logged in/i.test(stdoutOrStderr) || /to authenticate/i.test(stdoutOrStderr) || /authentication required/i.test(stdoutOrStderr);
};

const looksRateLimited = (stdoutOrStderr: string): boolean => {
  return /rate limit/i.test(stdoutOrStderr) || /secondary rate limit/i.test(stdoutOrStderr) || /API rate limit exceeded/i.test(stdoutOrStderr);
};

const looksTransient = (stdoutOrStderr: string): boolean => {
  return /502|503|504|timeout|temporarily unavailable/i.test(stdoutOrStderr);
};

export const ensureGhInstalled = async (): Promise<void> => {
  try {
    const r = await execGhRaw(['--version']);
    if (r.code !== 0) throw new Error(r.stderr || r.stdout);
  } catch (e) {
    if (isMissingGh(e)) throw new GhNotInstalledError();
    throw e;
  }
};

export const ensureGhAuthenticated = async (): Promise<void> => {
  await ensureGhInstalled();

  const r = await execGhRaw(['auth', 'status', '-h', 'github.com']);
  const combined = `${r.stdout}\n${r.stderr}`;

  if (r.code !== 0 || looksUnauthed(combined)) {
    throw new GhNotAuthenticatedError();
  }
};

export const gh = async (args: string[], opts?: GhExecOptions): Promise<string> => {
  const retries = Number.isFinite(opts?.retries) ? Math.max(0, Number(opts?.retries)) : 2;

  let attempt = 0;
  // basic backoff for rate limit/transient failures
  while (true) {
    attempt += 1;

    let r: { stdout: string; stderr: string; code: number };
    try {
      r = await execGhRaw(args, opts);
    } catch (e) {
      if (isMissingGh(e)) throw new GhNotInstalledError();
      throw e;
    }

    if (r.code === 0) return r.stdout;

    const combined = `${r.stdout}\n${r.stderr}`;

    if (looksUnauthed(combined)) {
      throw new GhNotAuthenticatedError();
    }

    const shouldRetry = (looksRateLimited(combined) || looksTransient(combined)) && attempt <= retries;
    if (!shouldRetry) {
      const err = new Error(combined.trim() || `gh exited with code ${r.code}`);
      (err as any).code = r.code;
      throw err;
    }

    // naive backoff: 2s, 4s, 8s...
    const delay = Math.min(30_000, 2000 * Math.pow(2, attempt - 1));
    await sleep(delay);
  }
};

export const ghJson = async <T>(args: string[], opts?: GhExecOptions): Promise<T> => {
  const out = await gh(args, { ...opts, json: true });
  try {
    return JSON.parse(out) as T;
  } catch {
    throw new Error(`Failed to parse gh JSON output. Raw output:\n${out}`);
  }
};

export const parseOwnerRepo = (repo: string): { owner: string; repo: string } => {
  const [owner, name] = repo.split('/');
  if (!owner || !name) throw new Error(`Invalid repo. Expected owner/repo, got: ${repo}`);
  return { owner, repo: name };
};

export const inferRepoFromGitRemote = async (): Promise<string | null> => {
  try {
    const url = (await gh(['remote', 'get-url', 'origin'], { retries: 0 })).trim();
    if (!url) return null;

    // supports:
    // - git@github.com:owner/repo.git
    // - https://github.com/owner/repo.git
    const ssh = url.match(/github\.com:([^/]+)\/([^/]+?)(?:\.git)?$/);
    if (ssh) return `${ssh[1]}/${ssh[2]}`;

    const https = url.match(/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?$/);
    if (https) return `${https[1]}/${https[2]}`;

    return null;
  } catch {
    return null;
  }
};

// --- Typed wrappers ---

export interface GitHubIssue {
  number: number;
  title: string;
  body?: string | null;
  url: string;
  state: 'OPEN' | 'CLOSED';
  createdAt?: string;
  updatedAt?: string;
  comments?: number;
  labels?: Array<{ name: string }>;
  author?: { login: string } | null;
  reactions?: {
    total_count?: number;
    '+1'?: number;
    '-1'?: number;
    laugh?: number;
    confused?: number;
    heart?: number;
    hooray?: number;
    rocket?: number;
    eyes?: number;
  };
}

export const listIssues = async (params: { repo: string; label?: string; state?: 'open' | 'closed' | 'all'; limit?: number }) => {
  await ensureGhAuthenticated();

  const limit = params.limit ?? 30;
  const state = params.state ?? 'open';

  const args = ['issue', 'list', '--repo', params.repo, '--state', state, '--limit', String(limit), '--json', 'number,title,state,url,labels,updatedAt,comments'];
  if (params.label) {
    args.push('--label', params.label);
  }

  return ghJson<Array<{ number: number; title: string; state: string; url: string; labels: Array<{ name: string }>; updatedAt: string; comments: number }>>(args);
};

export const viewIssue = async (params: { repo: string; number: number }) => {
  await ensureGhAuthenticated();

  // issue view JSON does not include reactions; fetch via REST too.
  const issue = await ghJson<GitHubIssue>([
    'issue',
    'view',
    String(params.number),
    '--repo',
    params.repo,
    '--json',
    'number,title,body,url,state,createdAt,updatedAt,comments,labels,author',
  ]);

  const { owner, repo } = parseOwnerRepo(params.repo);
  const rest = await ghJson<any>(['api', `repos/${owner}/${repo}/issues/${params.number}`]);
  issue.reactions = rest?.reactions;

  return issue;
};

export const addIssueLabels = async (params: { repo: string; number: number; labels: string[] }) => {
  await ensureGhAuthenticated();
  if (!params.labels.length) return;

  await gh(['issue', 'edit', String(params.number), '--repo', params.repo, '--add-label', params.labels.join(',')]);
};

export const commentOnIssue = async (params: { repo: string; number: number; body: string }) => {
  await ensureGhAuthenticated();
  await gh(['issue', 'comment', String(params.number), '--repo', params.repo, '--body', params.body]);
};

export const searchIssues = async (params: { query: string; limit?: number }) => {
  await ensureGhAuthenticated();

  const limit = params.limit ?? 20;
  // gh search issues returns a fixed schema; use JSON.
  return ghJson<Array<{ number: number; title: string; url: string; repository: { nameWithOwner: string }; updatedAt: string; state: string }>>([
    'search',
    'issues',
    params.query,
    '--limit',
    String(limit),
    '--json',
    'number,title,url,repository,updatedAt,state',
  ]);
};

export const listIssuesBySearch = async (params: { repo: string; search: string; limit?: number }) => {
  await ensureGhAuthenticated();

  const limit = params.limit ?? 50;
  // gh issue list supports --search for GitHub search syntax
  return ghJson<Array<{ number: number; title: string; state: string; url: string; labels: Array<{ name: string }>; updatedAt: string; comments: number }>>([
    'issue',
    'list',
    '--repo',
    params.repo,
    '--state',
    'open',
    '--limit',
    String(limit),
    '--search',
    params.search,
    '--json',
    'number,title,state,url,labels,updatedAt,comments',
  ]);
};
export interface GitHubIssueComment {
  id: number;
  body?: string | null;
  user?: { login: string } | null;
  created_at?: string;
  updated_at?: string;
}

export const listIssueComments = async (params: { repo: string; number: number; limit?: number }) => {
  await ensureGhAuthenticated();
  const { owner, repo } = parseOwnerRepo(params.repo);
  const perPage = Math.min(100, Math.max(1, params.limit ?? 100));

  // REST API: list issue comments
  return ghJson<GitHubIssueComment[]>([
    'api',
    `repos/${owner}/${repo}/issues/${params.number}/comments`,
    '-F',
    `per_page=${perPage}`,
  ]);
};
export const getRateLimit = async (): Promise<any> => {
  await ensureGhAuthenticated();
  return ghJson<any>(['api', 'rate_limit']);
};


