import { Command } from 'commander';
import { logger } from '../utils/logger.js';
import { scanProject, generateContext, TemplateEngine } from '@contextpilot/core';
import { writeFileSync, existsSync } from 'fs';
import { join, resolve } from 'path';
import chalk from 'chalk';
import ora from 'ora';

export function registerInitCommand(program: Command): void {
  program
    .command('init')
    .description('Generate AI context files for your project')
    .argument('[path]', 'Path to the project', '.')
    .option('-t, --template <id>', 'Template ID to use (e.g., react-spa, nextjs-app)')
    // No explicit default: commander already defaults a `--no-x` flag to true.
    // Passing `false` here made every output opt *off*, so `ctx init` reported
    // success while writing nothing at all.
    .option('--no-claude', 'Skip CLAUDE.md generation')
    .option('--no-cursor', 'Skip .cursorrules generation')
    .option('--all', 'Generate for all supported AI tools', false)
    .option('-f, --force', 'Overwrite existing context files', false)
    .option('--dry-run', 'Preview without writing files', false)
    .option('--json', 'Output as JSON', false)
    .action(
      async (
        projectPath: string,
        opts: {
          template?: string;
          claude: boolean;
          cursor: boolean;
          all: boolean;
          force: boolean;
          dryRun: boolean;
          json: boolean;
        }
      ) => {
        // In JSON mode nothing but the JSON document may reach stdout, or the
        // output cannot be piped into a parser (which is exactly what CI does).
        const quiet = opts.json;
        const say = (fn: () => void) => {
          if (!quiet) fn();
        };
        const spinner = (text: string) => (quiet ? null : ora(text).start());

        const rootDir = resolve(projectPath);

        if (!existsSync(rootDir)) {
          logger.error(`Directory not found: ${rootDir}`);
          process.exitCode = 1;
          return;
        }

        say(() => {
          logger.section('ContextPilot — Context Generator');
          logger.info(`Project: ${chalk.bold(rootDir)}`);
        });

        // Scan project
        const scanSpinner = spinner('Scanning project...');
        let project;
        try {
          project = await scanProject(rootDir);
          scanSpinner?.succeed(`Project detected: ${chalk.bold(project.name)}`);
        } catch (err) {
          scanSpinner?.fail('Scan failed');
          logger.error(err instanceof Error ? err.message : 'Unknown error');
          process.exitCode = 1;
          return;
        }

        // Print detection results
        say(() => {
          logger.raw('');
          logger.info(chalk.dim('Detected:'));
          logger.raw(
            `  Languages:  ${project.languages.map(l => chalk.cyan(l.name)).join(', ') || chalk.dim('none detected')}`
          );
          logger.raw(
            `  Frameworks: ${project.frameworks.length > 0 ? project.frameworks.map(f => chalk.green(f.name)).join(', ') : chalk.dim('none detected')}`
          );
          if (project.packageManager)
            logger.raw(`  Package:    ${chalk.yellow(project.packageManager)}`);
          if (project.buildTool) logger.raw(`  Build:      ${chalk.magenta(project.buildTool)}`);
          if (project.testFramework)
            logger.raw(`  Tests:      ${chalk.blue(project.testFramework)}`);
          if (project.linter) logger.raw(`  Linter:     ${chalk.cyan(project.linter)}`);
          if (project.formatter) logger.raw(`  Formatter:  ${chalk.cyan(project.formatter)}`);
        });

        // Generate context
        const genSpinner = spinner('Generating context...');
        const context = generateContext(project);
        genSpinner?.succeed(
          `Context generated — coverage score: ${chalk.bold(context.coverageScore)}/100`
        );

        // Apply template if specified
        let templateContent: string | null = null;
        if (opts.template) {
          const engine = new TemplateEngine();
          const template = engine.get(opts.template);
          if (!template) {
            const available = engine
              .getAll()
              .map(t => t.id)
              .join(', ');
            logger.error(`Template "${opts.template}" not found. Available: ${available}`);
            process.exitCode = 1;
            return;
          }
          try {
            templateContent = engine.applyTemplate(template, {
              projectName: project.name,
              projectDescription:
                project.frameworks.length > 0
                  ? `${project.frameworks.map(f => f.name).join(' + ')} project`
                  : `${project.languages.map(l => l.name).join(', ') || 'Software'} project`,
            });
            say(() => logger.info(`Applied template: ${chalk.cyan(template.name)}`));
          } catch (err) {
            logger.error(err instanceof Error ? err.message : 'Failed to apply template');
            process.exitCode = 1;
            return;
          }
        }

        // Collect files to write
        const filesToWrite: Array<{ path: string; content: string; label: string }> = [];
        // `--all` re-enables every output even if a `--no-*` flag was also passed.
        const wantClaude = opts.all || opts.claude;
        const wantCursor = opts.all || opts.cursor;
        if (wantClaude) {
          filesToWrite.push({
            path: join(rootDir, 'CLAUDE.md'),
            content: templateContent ?? context.claudeMd,
            label: 'CLAUDE.md',
          });
        }
        if (wantCursor) {
          filesToWrite.push({
            path: join(rootDir, '.cursorrules'),
            // Templates are authored as CLAUDE.md-style documents, so they still
            // need flattening before they are usable as a Cursor rules file.
            content: templateContent ? toCursorRules(templateContent) : context.cursorRules,
            label: '.cursorrules',
          });
        }

        if (filesToWrite.length === 0) {
          logger.warn('Nothing to generate — both --no-claude and --no-cursor were given.');
          return;
        }

        const written: string[] = [];
        const skipped: string[] = [];
        const failed: string[] = [];

        if (opts.dryRun) {
          say(() => {
            logger.raw('');
            logger.info(chalk.yellow('── Dry Run ──'));
            logger.raw(`Would write ${chalk.bold(filesToWrite.length.toString())} file(s):`);
            for (const file of filesToWrite) {
              const note =
                existsSync(file.path) && !opts.force ? chalk.dim(' (exists — needs --force)') : '';
              logger.raw(`  ${chalk.cyan(file.label)} → ${file.path}${note}`);
            }
          });
        } else {
          for (const file of filesToWrite) {
            // Silently clobbering a hand-written CLAUDE.md loses real work.
            if (existsSync(file.path) && !opts.force) {
              skipped.push(file.label);
              say(() =>
                logger.warn(
                  `Skipped ${chalk.cyan(file.label)} — already exists (use --force to overwrite)`
                )
              );
              continue;
            }
            try {
              writeFileSync(file.path, file.content, 'utf-8');
              written.push(file.label);
              say(() => logger.success(`Created ${chalk.cyan(file.label)}`));
            } catch (err) {
              failed.push(file.label);
              logger.error(
                `Failed to write ${file.label}: ${err instanceof Error ? err.message : 'Unknown error'}`
              );
            }
          }
        }

        if (opts.json) {
          process.stdout.write(
            JSON.stringify(
              {
                project: {
                  name: project.name,
                  rootDir: project.rootDir,
                  languages: project.languages.map(l => l.name),
                  frameworks: project.frameworks.map(f => f.name),
                  packageManager: project.packageManager,
                  buildTool: project.buildTool,
                  testFramework: project.testFramework,
                  linter: project.linter,
                  formatter: project.formatter,
                },
                coverageScore: context.coverageScore,
                suggestions: context.suggestions,
                dryRun: opts.dryRun,
                files: filesToWrite.map(f => ({
                  path: f.path,
                  label: f.label,
                  status: opts.dryRun
                    ? 'planned'
                    : written.includes(f.label)
                      ? 'written'
                      : skipped.includes(f.label)
                        ? 'skipped'
                        : 'failed',
                })),
                generatedAt: context.generatedAt,
              },
              null,
              2
            ) + '\n'
          );
        } else {
          if (context.suggestions.length > 0) {
            logger.raw('');
            logger.info(chalk.dim('Suggestions:'));
            for (const s of context.suggestions) {
              const icon =
                s.severity === 'high'
                  ? chalk.red('⚠')
                  : s.severity === 'medium'
                    ? chalk.yellow('ⓘ')
                    : chalk.blue('ℹ');
              logger.raw(`  ${icon} ${s.message}`);
              if (s.details) logger.raw(`    ${chalk.dim(s.details)}`);
            }
          }

          if (!opts.dryRun) {
            logger.raw('');
            if (written.length > 0) {
              logger.success(
                'Context generated! Your AI tools now have optimal project understanding.'
              );
            } else {
              logger.warn('No files were written.');
            }
          }
        }

        if (failed.length > 0) {
          process.exitCode = 1;
        }
      }
    );
}

/** Flatten a markdown context document into imperative `.cursorrules` lines. */
function toCursorRules(markdown: string): string {
  const lines: string[] = [];
  let inCodeBlock = false;
  for (const raw of markdown.split('\n')) {
    const trimmed = raw.trim();
    if (trimmed.startsWith('```')) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock || !trimmed) continue;
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (heading) {
      lines.push('', heading[2].replace(/\*\*/g, '').toUpperCase());
      continue;
    }
    const line = trimmed.replace(/\*\*/g, '');
    lines.push(line.startsWith('- ') ? line : `- ${line}`);
  }
  return lines.join('\n').trim() + '\n';
}
