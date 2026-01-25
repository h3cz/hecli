import fs from 'fs';
import path from 'path';

export type SecurityIssueType = 'sql_injection' | 'xss' | 'csrf' | 'auth' | 'secrets' | 'dependency';

export interface SecurityFinding {
  type: SecurityIssueType;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  message: string;
  file?: string;
  line?: number;
  suggestion?: string;
}

export interface SecurityReviewOptions {
  rootDir: string;
  includeDependencyAudit?: boolean;
}

const TEXT_FILE_EXTS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.yml',
  '.yaml',
  '.md',
  '.html',
  '.css',
  '.scss',
  '.sql',
]);

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.turbo', '.cache']);

const readText = (filePath: string): string => {
  try {
    return fs.readFileSync(filePath, 'utf-8');
  } catch {
    return '';
  }
};

const walkFiles = (dir: string, out: string[]) => {
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const e of entries) {
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      walkFiles(path.join(dir, e.name), out);
      continue;
    }

    const ext = path.extname(e.name).toLowerCase();
    if (!TEXT_FILE_EXTS.has(ext)) continue;
    out.push(path.join(dir, e.name));
  }
};

const findLineNumber = (content: string, idx: number): number => {
  if (idx <= 0) return 1;
  let line = 1;
  for (let i = 0; i < idx && i < content.length; i++) {
    if (content[i] === '\n') line += 1;
  }
  return line;
};

const addMatches = (
  findings: SecurityFinding[],
  file: string,
  content: string,
  regex: RegExp,
  finding: Omit<SecurityFinding, 'file' | 'line'>
) => {
  const r = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : regex.flags + 'g');
  let m: RegExpExecArray | null;
  while ((m = r.exec(content))) {
    const idx = m.index ?? 0;
    findings.push({ ...finding, file, line: findLineNumber(content, idx) });
    // safety: avoid infinite loops for zero-width matches
    if (m[0].length === 0) r.lastIndex += 1;
  }
};

/**
 * Lightweight static checks. This is NOT a replacement for a real SAST tool.
 *
 * Intended to provide quick guardrails inside the CLI without extra deps.
 */
export const securityReviewProject = (opts: SecurityReviewOptions): SecurityFinding[] => {
  const files: string[] = [];
  walkFiles(opts.rootDir, files);

  const findings: SecurityFinding[] = [];

  for (const file of files) {
    const content = readText(file);
    if (!content) continue;

    // --- SQL injection heuristics ---
    addMatches(findings, file, content, /\b(query|execute)\s*\(\s*[`'"][^`'"\n]*\$\{[^}]+\}[^`'"\n]*[`'"]/g, {
      type: 'sql_injection',
      severity: 'high',
      message: 'Potential SQL injection: query constructed via template interpolation.',
      suggestion: 'Use parameterized queries / query builder; never interpolate user input into SQL strings.',
    });

    addMatches(findings, file, content, /\bSELECT\b[\s\S]*\+\s*[^;\n]+/gi, {
      type: 'sql_injection',
      severity: 'medium',
      message: 'Suspicious SQL string concatenation detected.',
      suggestion: 'Prefer parameter placeholders and pass values separately.',
    });

    // --- XSS heuristics ---
    addMatches(findings, file, content, /dangerouslySetInnerHTML\s*=/g, {
      type: 'xss',
      severity: 'high',
      message: 'Use of dangerouslySetInnerHTML can cause XSS if content is not sanitized.',
      suggestion: 'Avoid dangerouslySetInnerHTML or sanitize with a trusted sanitizer and strict allowlist.',
    });

    addMatches(findings, file, content, /\binnerHTML\s*=\s*/g, {
      type: 'xss',
      severity: 'high',
      message: 'Direct innerHTML assignment can cause XSS.',
      suggestion: 'Use textContent or sanitize HTML before injecting.',
    });

    // --- CSRF heuristics ---
    addMatches(findings, file, content, /\bfetch\s*\([^\)]*\{[^}]*\bmethod\s*:\s*['"]POST['"][^}]*\}\s*\)/g, {
      type: 'csrf',
      severity: 'medium',
      message: 'POST request detected; ensure CSRF protection is in place for cookie-authenticated requests.',
      suggestion: 'Use SameSite cookies + CSRF tokens (double submit or synchronizer token).',
    });

    // --- Auth issues heuristics ---
    addMatches(findings, file, content, /\bjsonwebtoken\b|\bjwt\.(sign|verify)\b/g, {
      type: 'auth',
      severity: 'info',
      message: 'JWT usage detected; confirm verification checks issuer/audience/expiry and uses strong algorithms.',
      suggestion: 'Validate exp/iat/iss/aud; avoid "none" algorithm; rotate signing keys.',
    });

    // --- Secrets heuristics ---
    addMatches(findings, file, content, /(AKIA[0-9A-Z]{16})/g, {
      type: 'secrets',
      severity: 'critical',
      message: 'Possible AWS access key found in code.',
      suggestion: 'Remove and rotate the key immediately; use env vars / secret manager.',
    });

    addMatches(findings, file, content, /(sk-[A-Za-z0-9]{20,})/g, {
      type: 'secrets',
      severity: 'critical',
      message: 'Possible API key (sk-*) found in code.',
      suggestion: 'Remove and rotate; store in env or encrypted key store.',
    });

    addMatches(findings, file, content, /-----BEGIN (RSA|EC|OPENSSH) PRIVATE KEY-----/g, {
      type: 'secrets',
      severity: 'critical',
      message: 'Private key material appears to be committed.',
      suggestion: 'Remove from repo; rotate keys; add to .gitignore; purge from git history if necessary.',
    });

    // Generic: common assignment patterns
    addMatches(findings, file, content, /\b(apiKey|apikey|secret|password|token)\s*[:=]\s*['"][^'"\n]{12,}['"]/gi, {
      type: 'secrets',
      severity: 'high',
      message: 'Possible hardcoded secret detected.',
      suggestion: 'Use env vars or a secret manager; avoid committing secrets.',
    });
  }

  // Dependency audit is done by command (npm audit) to avoid spawning from analyzer.
  if (opts.includeDependencyAudit) {
    findings.push({
      type: 'dependency',
      severity: 'info',
      message: 'Dependency audit requested (run via `hecli security audit`).',
    });
  }

  return findings;
};
