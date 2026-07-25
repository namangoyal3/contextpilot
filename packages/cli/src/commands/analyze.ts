import { Command } from 'commander';
import { logger } from '../utils/logger.js';
import { analyzeContextFile, detectContextFiles } from '@contextpilot/core';
import type { ContextAnalysis } from '@contextpilot/core';
import { resolve } from 'path';
import { existsSync, statSync, readFileSync, appendFileSync } from 'fs';
import chalk from 'chalk';
import ora from 'ora';

/** Stub content appended by `--fix` for each uncovered section. */
const SECTION_STUBS: Record<string, { heading: string; body: string[] }> = {
  projectDescription: {
    heading: 'Overview',
    body: ['<!-- TODO: describe what this project does and who it is for. -->'],
  },
  techStack: {
    heading: 'Tech Stack',
    body: ['<!-- TODO: list languages, frameworks and key dependencies. -->'],
  },
  commands: {
    heading: 'Commands',
    body: [
      "<!-- TODO: replace with this project's real commands. -->",
      '- `npm run dev` — Start development',
      '- `npm run build` — Build the project',
      '- `npm test` — Run tests',
    ],
  },
  architecture: {
    heading: 'Architecture',
    body: ['<!-- TODO: describe the directory layout and how modules relate. -->'],
  },
  conventions: {
    heading: 'Coding Conventions',
    body: ['<!-- TODO: naming, file layout, import order, formatting rules. -->'],
  },
  guardrails: {
    heading: 'Guardrails',
    body: [
      '<!-- TODO: state explicitly what the AI must not do. -->',
      '- Do not add dependencies without approval',
      '- Do not remove existing tests',
    ],
  },
  references: {
    heading: 'References',
    body: ['<!-- TODO: link to deeper docs the AI should read on demand. -->'],
  },
};

export function registerAnalyzeCommand(program: Command): void {
  program
    .command('analyze')
    .description('Analyze existing AI context files for quality and completeness')
    .argument('[path]', 'Path to a context file or project directory', '.')
    .option('--json', 'Output results as JSON', false)
    .option('--fix', 'Append stub sections for missing coverage areas', false)
    .action(async (targetPath: string, opts: { json: boolean; fix: boolean }) => {
      // JSON mode must emit one parseable document and nothing else.
      const quiet = opts.json;
      const say = (fn: () => void) => {
        if (!quiet) fn();
      };

      const resolvedPath = resolve(targetPath);

      say(() => logger.section('ContextPilot — Context Analyzer'));

      if (!existsSync(resolvedPath)) {
        logger.error(`Path not found: ${resolvedPath}`);
        process.exitCode = 1;
        return;
      }

      let files: Array<{ path: string; type: string }>;
      if (statSync(resolvedPath).isDirectory()) {
        files = detectContextFiles(resolvedPath);
        say(() => logger.info(`Scanning ${chalk.bold(resolvedPath)} for context files...`));
      } else {
        files = [{ path: resolvedPath, type: 'custom' }];
      }

      if (files.length === 0) {
        if (opts.json) {
          process.stdout.write(JSON.stringify({ files: [], averageScore: null }, null, 2) + '\n');
        } else {
          logger.warn('No context files found.');
          logger.raw('');
          logger.info('Run `ctx init` to generate context files for your project.');
        }
        return;
      }

      say(() => {
        logger.info(`Found ${chalk.bold(files.length.toString())} context file(s)`);
        logger.raw('');
      });

      const analyses: ContextAnalysis[] = [];
      const fixed: string[] = [];
      let failures = 0;

      for (const file of files) {
        const spinner = quiet ? null : ora(`Analyzing ${file.path}...`).start();

        let analysis: ContextAnalysis;
        try {
          analysis = analyzeContextFile(file.path);
          spinner?.stop();
        } catch (err) {
          failures++;
          const message = err instanceof Error ? err.message : 'Unknown error';
          if (spinner) spinner.fail(`Failed to analyze ${file.path}: ${message}`);
          else logger.error(`Failed to analyze ${file.path}: ${message}`);
          continue;
        }

        if (opts.fix && analysis.missingSections.length > 0) {
          try {
            const added = applyFixes(file.path, analysis.missingSections);
            if (added.length > 0) {
              fixed.push(file.path);
              say(() =>
                logger.success(
                  `Added ${added.length} stub section(s) to ${chalk.cyan(file.path)}: ${added.join(', ')}`
                )
              );
            }
            // Re-analyze so the reported score reflects the file on disk.
            analysis = analyzeContextFile(file.path);
          } catch (err) {
            failures++;
            logger.error(
              `Failed to fix ${file.path}: ${err instanceof Error ? err.message : 'Unknown error'}`
            );
          }
        }

        analyses.push(analysis);
        if (!opts.json) printAnalysis(file.path, analysis);
      }

      const averageScore =
        analyses.length > 0
          ? // Average over files that actually analyzed — including failures would
            // silently drag the score down.
            Math.round(analyses.reduce((sum, a) => sum + a.completenessScore, 0) / analyses.length)
          : null;

      if (opts.json) {
        process.stdout.write(
          JSON.stringify({ files: analyses, averageScore, fixed, failures }, null, 2) + '\n'
        );
      } else if (averageScore !== null) {
        logger.raw(`  ${chalk.bold('Average Score:')} ${averageScore}/100`);

        if (averageScore < 50) {
          logger.info('Run `ctx init` to regenerate with better coverage.');
        } else if (averageScore < 80) {
          logger.info('Consider adding the missing sections for better AI context.');
        } else {
          logger.success('Great context coverage! Your AI tools will work optimally.');
        }
      }

      if (failures > 0) {
        process.exitCode = 1;
      }
    });
}

function printAnalysis(filePath: string, analysis: ContextAnalysis): void {
  const typeColor = (() => {
    switch (analysis.toolType) {
      case 'claude-code':
        return chalk.magenta;
      case 'cursor':
        return chalk.green;
      case 'cline':
        return chalk.blue;
      case 'aider':
        return chalk.yellow;
      default:
        return chalk.white;
    }
  })();
  logger.raw(`  ${chalk.bold(filePath)} (${typeColor(analysis.toolType)})`);

  const score = analysis.completenessScore;
  const barWidth = 30;
  const filled = Math.round((score / 100) * barWidth);
  const bar =
    chalk.green('█'.repeat(filled)) + chalk.gray('█'.repeat(Math.max(0, barWidth - filled)));
  logger.raw(`  Score: ${score}/100 ${bar}`);

  logger.raw('');
  logger.raw(`  ${chalk.dim('Coverage:')}`);
  for (const [key, covered] of Object.entries(analysis.coverage)) {
    const icon = covered ? chalk.green('✓') : chalk.red('✗');
    logger.raw(`    ${icon} ${humanize(key)}`);
  }

  if (analysis.missingSections.length > 0) {
    logger.raw('');
    logger.raw(`  ${chalk.yellow('Missing:')}`);
    for (const section of analysis.missingSections) {
      logger.raw(`    ${chalk.red('✗')} ${humanize(section)}`);
    }
  }

  if (analysis.suggestions.length > 0) {
    logger.raw('');
    logger.raw(`  ${chalk.dim('Suggestions:')}`);
    for (const s of analysis.suggestions) {
      const icon =
        s.severity === 'high'
          ? chalk.red('⚠')
          : s.severity === 'medium'
            ? chalk.yellow('ⓘ')
            : chalk.blue('ℹ');
      logger.raw(`    ${icon} ${s.message}`);
    }
  }

  logger.raw('');
}

/** `projectDescription` → `Project Description` */
function humanize(key: string): string {
  return key.replace(/([A-Z])/g, ' $1').replace(/^./, s => s.toUpperCase());
}

/**
 * Append a heading + TODO stub for each missing section. Appending is the only
 * safe automatic edit here: rewriting existing prose would destroy the author's
 * own content, so `--fix` scaffolds and leaves the writing to a human.
 */
function applyFixes(filePath: string, missingSections: string[]): string[] {
  const existing = readFileSync(filePath, 'utf-8');
  const added: string[] = [];
  const blocks: string[] = [];

  for (const id of missingSections) {
    const stub = SECTION_STUBS[id];
    if (!stub) continue;
    // Never add a heading the file already has.
    if (new RegExp(`^#{1,6}\\s+${stub.heading}\\s*$`, 'im').test(existing)) continue;
    blocks.push(`## ${stub.heading}\n\n${stub.body.join('\n')}\n`);
    added.push(stub.heading);
  }

  if (blocks.length === 0) return [];

  const separator = existing.endsWith('\n\n') ? '' : existing.endsWith('\n') ? '\n' : '\n\n';
  appendFileSync(filePath, separator + blocks.join('\n'), 'utf-8');
  return added;
}
