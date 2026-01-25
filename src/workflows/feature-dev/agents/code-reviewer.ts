import { spawn } from 'child_process';

export type ReviewReport = {
  buildOk: boolean;
  notes: string[];
};

export class CodeReviewerAgent {
  async review(params: { rootDir: string; featureDescription: string }): Promise<ReviewReport> {
    void params;

    const notes: string[] = [];
    const buildOk = await this.runBuild(notes);

    if (!buildOk) {
      notes.push('Build failed. Fix TypeScript errors and re-run `hecli feature-dev --resume`.');
    }

    return { buildOk, notes };
  }

  private runBuild(notes: string[]): Promise<boolean> {
    return new Promise((resolve) => {
      const child = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], {
        stdio: 'pipe',
      });

      let out = '';
      child.stdout.on('data', (d) => {
        out += String(d);
      });
      child.stderr.on('data', (d) => {
        out += String(d);
      });

      child.on('close', (code) => {
        if (code === 0) {
          notes.push('`npm run build` succeeded.');
          resolve(true);
          return;
        }

        const tail = out.split(/\r?\n/).filter(Boolean).slice(-30).join('\n');
        notes.push('`npm run build` failed. Output tail:');
        notes.push(tail || '(no output captured)');
        resolve(false);
      });
    });
  }
}
