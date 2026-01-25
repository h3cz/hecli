import { Command } from 'commander';
import ora from 'ora';
import chalk from 'chalk';

import { FeatureDevWorkflow, PHASES, type FeatureDevPhase } from '../workflows/feature-dev';
import { boxed } from '../utils/ui';

const parsePhase = (phase: string | undefined): FeatureDevPhase | null => {
  if (!phase) return null;
  const p = phase.trim().toLowerCase();
  const match = PHASES.find((x) => x === p);
  return match ?? null;
};

export const featureDevCommand = new Command('feature-dev')
  .description('Structured 7-phase feature development workflow (like /feature-dev)')
  .argument('[feature-description]', 'Feature description (e.g., "Add user authentication with OAuth")')
  .option('--resume', 'Resume from .hecli/feature-dev-session.json')
  .option('--from <phase>', `Resume from a specific phase (${PHASES.join('|')})`)
  .action(async (featureDescription: string | undefined, options) => {
    const spinner = ora('Starting feature-dev workflow...').start();

    try {
      const resumeFromPhase = parsePhase(options.from ? String(options.from) : undefined);
      if (options.from && !resumeFromPhase) {
        spinner.stop();
        console.log(
          boxed(`Unknown phase: ${chalk.red(String(options.from))}\nValid: ${PHASES.join(', ')}`, {
            title: 'Error',
            tone: 'red',
          })
        );
        process.exit(1);
      }

      const wf = new FeatureDevWorkflow({
        featureDescription: featureDescription ?? '',
        resume: Boolean(options.resume),
        resumeFromPhase,
      });

      spinner.stop();
      if (!featureDescription && !options.resume) {
        console.log(
          boxed(chalk.red('Feature description required unless using --resume'), { title: 'Error', tone: 'red' })
        );
        process.exit(1);
      }

      await wf.run(featureDescription ?? '');
    } catch (err) {
      spinner.fail('feature-dev failed');
      const msg = err instanceof Error ? err.message : String(err);
      console.error(chalk.red(msg));
      process.exit(1);
    }
  });
