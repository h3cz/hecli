import { Command } from 'commander';
import chalk from 'chalk';
import ora from 'ora';

import { boxed } from '../utils/ui';
import { logger } from '../utils/logger';
import { runFrontendDesignAgent, type FrontendDesignRequest } from '../agents/frontend-design';
import { FRONTEND_DESIGN_STYLE_LIST, type FrontendDesignStyleId } from '../agents/frontend-design/styles';

const STYLE_IDS = new Set<FrontendDesignStyleId>(FRONTEND_DESIGN_STYLE_LIST.map((s) => s.id));

const toStyle = (raw: string): FrontendDesignStyleId | 'auto' => {
  const v = raw.trim().toLowerCase();
  if (v === 'auto') return 'auto';
  if (STYLE_IDS.has(v as FrontendDesignStyleId)) return v as FrontendDesignStyleId;
  return 'auto';
};

export const designCommand = new Command('design')
  .description('Generate distinctive, production-grade frontend interface designs')
  .argument('<prompt>', 'Design request (e.g., "Dashboard for music streaming app")')
  .option(
    '--style <style>',
    `Aesthetic preset (${FRONTEND_DESIGN_STYLE_LIST.map((s) => s.id).join('|')}|auto)`,
    'auto'
  )
  .option('--model <model>', 'OpenAI model to use (default: env HECLI_DESIGN_MODEL or gpt-4o-mini)')
  .addHelpText(
    'after',
    [
      '',
      'Examples:',
      '  $ hecli design "Dashboard for music streaming app"',
      '  $ hecli design "Landing page for AI security startup"',
      '  $ hecli design "Settings panel with dark mode"',
      '  $ hecli design --style brutalist "Portfolio website"',
    ].join('\n')
  )
  .action(async (prompt: string, options: { style?: string; model?: string }) => {
    const styleRaw = String(options.style || 'auto');
    const style = toStyle(styleRaw);

    // Validate explicitly so users get a helpful message instead of silently falling back.
    if (styleRaw.trim().toLowerCase() !== 'auto' && style === 'auto') {
      console.log(
        boxed(
          `Unknown style: ${chalk.red(styleRaw)}\n\nValid styles:\n- auto\n- ${FRONTEND_DESIGN_STYLE_LIST.map((s) => s.id).join('\n- ')}`,
          { title: 'Error', tone: 'red' }
        )
      );
      process.exit(1);
    }

    const req: FrontendDesignRequest = {
      prompt,
      style,
      model: options.model ? String(options.model) : undefined,
    };

    const spinner = ora('Generating design...').start();

    try {
      const out = await runFrontendDesignAgent(req);
      spinner.stop();

      console.log(
        boxed(
          `${chalk.gray('Style:')} ${chalk.white(out.style.label)} (${chalk.gray(out.style.id)})\n` +
            `${chalk.gray('Palette:')} bg ${out.style.palette.background}, fg ${out.style.palette.foreground}, accent ${out.style.palette.accent}`,
          { title: 'Frontend Design', tone: 'cyan' }
        )
      );

      console.log(out.markdown || chalk.gray('(no output)'));
    } catch (e) {
      spinner.fail('Failed to generate design');
      logger.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    }
  });
