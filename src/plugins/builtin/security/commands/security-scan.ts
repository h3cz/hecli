import { Command } from 'commander';
import chalk from 'chalk';
import { execSync } from 'child_process';
import path from 'path';

import { securityReviewProject } from '../agents/security-reviewer';

export interface SecurityScanOptions {
  fix?: boolean;
}

const formatFindings = (findings: ReturnType<typeof securityReviewProject>): string => {
  if (!findings.length) return chalk.green('No issues detected by builtin heuristics.');

  const lines = findings.map((f) => {
    const where = f.file ? `${path.relative(process.cwd(), f.file)}${f.line ? `:${f.line}` : ''}` : '';
    const prefix =
      f.severity === 'critical'
        ? chalk.red('CRITICAL')
        : f.severity === 'high'
          ? chalk.red('HIGH')
          : f.severity === 'medium'
            ? chalk.yellow('MEDIUM')
            : f.severity === 'low'
              ? chalk.blue('LOW')
              : chalk.gray('INFO');

    const loc = where ? chalk.gray(` (${where})`) : '';
    const suggestion = f.suggestion ? `\n    ${chalk.gray('Suggestion:')} ${f.suggestion}` : '';

    return `- ${prefix}: ${f.message}${loc}${suggestion}`;
  });

  return lines.join('\n');
};

const runNpmAudit = (opts: { fix?: boolean }): { ok: boolean; output: string } => {
  try {
    const cmd = opts.fix ? 'npm audit fix' : 'npm audit';
    const out = execSync(cmd, { encoding: 'utf-8', stdio: 'pipe', maxBuffer: 10 * 1024 * 1024 });
    return { ok: true, output: out.trim() };
  } catch (e) {
    const err = e as any;
    // npm audit exits non-zero when vulnerabilities found; still useful.
    const stdout = String(err?.stdout ?? '').trim();
    const stderr = String(err?.stderr ?? '').trim();
    const output = [stdout, stderr].filter(Boolean).join('\n');
    return { ok: false, output };
  }
};

export const securityCommand = new Command('security').description('Security guidance + scanning');

securityCommand
  .command('scan')
  .description('Scan current project (basic heuristics)')
  .option('--fix', 'Auto-fix where possible (runs npm audit fix if package-lock exists)')
  .action((options: SecurityScanOptions) => {
    const rootDir = process.cwd();
    const findings = securityReviewProject({ rootDir });

    console.log(chalk.cyan.bold('Security scan results')); 
    console.log(formatFindings(findings));

    if (options.fix) {
      console.log('');
      console.log(chalk.cyan.bold('Auto-fix (dependency)'));
      const audit = runNpmAudit({ fix: true });
      console.log(audit.output || chalk.gray('(no output)'));
    }

    const hasCritical = findings.some((f) => f.severity === 'critical');
    if (hasCritical) process.exitCode = 2;
  });

securityCommand
  .command('audit')
  .description('Full security audit (scan + npm audit)')
  .action(() => {
    const rootDir = process.cwd();
    const findings = securityReviewProject({ rootDir, includeDependencyAudit: true });

    console.log(chalk.cyan.bold('Security audit: code heuristics')); 
    console.log(formatFindings(findings));

    console.log('');
    console.log(chalk.cyan.bold('Security audit: npm audit')); 
    const audit = runNpmAudit({ fix: false });
    console.log(audit.output || chalk.gray('(no output)'));

    // Non-zero if critical issues or npm audit found vulnerabilities.
    const hasCritical = findings.some((f) => f.severity === 'critical');
    if (hasCritical || !audit.ok) process.exitCode = 2;
  });
