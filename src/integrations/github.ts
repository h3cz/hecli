import { Octokit } from '@octokit/rest';
import { getConfig } from '../utils/config';

let octokitClient: Octokit | null = null;

export const getGitHubClient = (): Octokit => {
  if (octokitClient) return octokitClient;

  const config = getConfig();
  const token = config.get('githubToken') || process.env.GITHUB_TOKEN;

  if (!token) {
    throw new Error('GitHub token not configured. Run: hecz init');
  }

  octokitClient = new Octokit({ auth: token });
  return octokitClient;
};

export const createIssue = async (
  owner: string,
  repo: string,
  title: string,
  body: string,
  labels?: string[]
) => {
  const client = getGitHubClient();
  const { data } = await client.issues.create({
    owner,
    repo,
    title,
    body,
    labels,
  });
  return data;
};

export const getPullRequests = async (owner: string, repo: string) => {
  const client = getGitHubClient();
  const { data } = await client.pulls.list({ owner, repo, state: 'all', per_page: 100 });
  return data;
};

export const linkPrToTask = async (taskId: string, prUrl: string) => {
  // Keep this helper here so command implementations stay thin.
  const match = prUrl.match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/);
  const prNumber = match ? Number(match[3]) : null;

  // Lazy import to avoid hard dependency in other contexts
  const { updateTask } = await import('./supabase');

  await updateTask(taskId, {
    github_pr_url: prUrl,
    github_pr_number: Number.isFinite(prNumber) ? prNumber : null,
  });
};

export const createPullRequest = async (
  owner: string,
  repo: string,
  title: string,
  body: string,
  head: string,
  base: string
) => {
  const client = getGitHubClient();
  const { data } = await client.pulls.create({
    owner,
    repo,
    title,
    body,
    head,
    base,
  });
  return data;
};
