import fs from 'fs';
import path from 'path';

export type CodeExplorerReport = {
  scannedRoot: string;
  scannedFiles: number;
  matchedFiles: string[];
  keywords: string[];
};

const DEFAULT_SCAN_DIRS = ['src', 'supabase', 'docs'];

const tokenize = (text: string): string[] => {
  const cleaned = String(text)
    .toLowerCase()
    .replace(/[^a-z0-9_\-\s]/g, ' ');

  const parts = cleaned.split(/\s+/).map((s) => s.trim()).filter(Boolean);

  // Remove super-common stopwords (keep it small; no heavy NLP).
  const stop = new Set(['the', 'a', 'an', 'and', 'or', 'to', 'with', 'for', 'of', 'in', 'on', 'add', 'create', 'make']);
  return parts.filter((p) => !stop.has(p)).slice(0, 12);
};

const walk = (root: string, limit = 2000): string[] => {
  const out: string[] = [];

  const visit = (dir: string) => {
    if (out.length >= limit) return;

    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const e of entries) {
      if (out.length >= limit) return;

      // Skip node_modules/dist/.git
      if (e.isDirectory()) {
        if (e.name === 'node_modules' || e.name === 'dist' || e.name === '.git') continue;
        visit(path.join(dir, e.name));
      } else if (e.isFile()) {
        out.push(path.join(dir, e.name));
      }
    }
  };

  visit(root);
  return out;
};

const isTextFile = (p: string) => {
  return /\.(ts|tsx|js|jsx|json|md|sql|yml|yaml)$/i.test(p);
};

export class CodeExplorerAgent {
  async explore(params: { rootDir: string; featureDescription: string }): Promise<CodeExplorerReport> {
    const keywords = tokenize(params.featureDescription);

    const scanRoots = DEFAULT_SCAN_DIRS.map((d) => path.join(params.rootDir, d)).filter((p) => fs.existsSync(p));
    const files = scanRoots.flatMap((r) => walk(r));
    const textFiles = files.filter(isTextFile);

    const matched: Array<{ p: string; score: number }> = [];

    for (const p of textFiles) {
      let raw = '';
      try {
        raw = fs.readFileSync(p, 'utf-8');
      } catch {
        continue;
      }

      const lower = raw.toLowerCase();
      let score = 0;
      for (const k of keywords) {
        if (!k) continue;
        if (lower.includes(k)) score += 2;
        if (path.basename(p).toLowerCase().includes(k)) score += 5;
      }

      if (score > 0) {
        matched.push({ p: path.relative(params.rootDir, p), score });
      }
    }

    matched.sort((a, b) => b.score - a.score);

    return {
      scannedRoot: params.rootDir,
      scannedFiles: textFiles.length,
      matchedFiles: matched.map((m) => m.p),
      keywords,
    };
  }

  generateClarifyingQuestions(featureDescription: string): string[] {
    const d = featureDescription.toLowerCase();
    const qs: string[] = [];

    // Keep it deterministic and lightweight.
    qs.push('What is the desired user-facing behavior and acceptance criteria?');

    if (d.includes('auth') || d.includes('oauth') || d.includes('login')) {
      qs.push('Which identity providers are required (Google, GitHub, Discord, etc.)?');
      qs.push('Do you need session persistence (cookies, tokens) and logout behavior?');
      qs.push('Should auth be required for all commands or only certain workflows?');
    }

    qs.push('Are there constraints on libraries, APIs, or platform (Node version, hosting)?');
    qs.push('Do we need telemetry/audit logging for this feature?');

    return qs;
  }
}
