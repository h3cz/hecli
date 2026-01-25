import { execSync } from 'child_process';

export interface VerificationResult {
  command: string;
  ok: boolean;
  output: string;
}

const safeRun = (command: string, cwd: string): { ok: boolean; output: string } => {
  try {
    const output = execSync(command, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf-8',
      timeout: 20 * 60 * 1000,
    });
    return { ok: true, output };
  } catch (err) {
    const e = err as { stdout?: unknown; stderr?: unknown; message?: string };
    const stdout = typeof e.stdout === 'string' ? e.stdout : '';
    const stderr = typeof e.stderr === 'string' ? e.stderr : '';
    const msg = typeof e.message === 'string' ? e.message : '';
    return { ok: false, output: [stdout, stderr, msg].filter(Boolean).join('\n') };
  }
};

const extractErrorSignature = (output: string): string | null => {
  // Best-effort signature: first 10 non-empty lines containing "error" or "fail".
  const lines = output
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const hits = lines.filter((l) => /\b(error|failed|fail)\b/i.test(l)).slice(0, 10);
  if (hits.length === 0) return null;
  return hits.join('\n');
};

export class CompletionDetector {
  private readonly completionPromise?: string;
  private readonly workDir: string;
  private readonly verificationCommands: string[];

  private readonly recentErrorSignatures: string[] = [];

  constructor(params: { completionPromise?: string; workDir: string; verificationCommands?: string[] }) {
    this.completionPromise = params.completionPromise;
    this.workDir = params.workDir;
    this.verificationCommands = params.verificationCommands ?? ['npm test', 'npm run build'];
  }

  checkCompletionPromise(output: string): boolean {
    if (!this.completionPromise) return false;
    return output.includes(this.completionPromise);
  }

  runVerification(): { ok: boolean; results: VerificationResult[] } {
    const results: VerificationResult[] = [];
    for (const command of this.verificationCommands) {
      const r = safeRun(command, this.workDir);
      results.push({ command, ok: r.ok, output: r.output });
      if (!r.ok) return { ok: false, results };
    }
    return { ok: true, results };
  }

  /**
   * Track if the agent appears stuck: same error signature 3+ times.
   *
   * Returns a stable signature that can be stored in iteration metadata.
   */
  observeAndDetectStuck(output: string): { isStuck: boolean; signature?: string; repeats?: number; suggestion?: string } {
    const sig = extractErrorSignature(output);
    if (!sig) return { isStuck: false };

    this.recentErrorSignatures.push(sig);
    if (this.recentErrorSignatures.length > 10) this.recentErrorSignatures.splice(0, this.recentErrorSignatures.length - 10);

    const repeats = this.recentErrorSignatures.filter((s) => s === sig).length;
    if (repeats >= 3) {
      return {
        isStuck: true,
        signature: sig,
        repeats,
        suggestion:
          'Ralph looks stuck (same error repeated 3+ times). Consider human intervention: inspect logs, adjust prompt, or fix environment/tooling.',
      };
    }

    return { isStuck: false, signature: sig, repeats };
  }
}
