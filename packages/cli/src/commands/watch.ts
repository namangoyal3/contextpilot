import { Command } from 'commander';
import { logger } from '../utils/logger.js';
import { scanProject, generateContext } from '@contextpilot/core';
import { writeFileSync, readFileSync, existsSync } from 'fs';
import { resolve, join } from 'path';
import chalk from 'chalk';
import chokidar from 'chokidar';
import ora from 'ora';

export function registerWatchCommand(program: Command): void {
  program
    .command('watch')
    .description('Watch project for changes and auto-update context files')
    .argument('[path]', 'Path to the project', '.')
    .option('--debounce <ms>', 'Debounce time in milliseconds', '2000')
    // As with `init`, an explicit `false` default inverted the flag and meant
    // the initial generation never ran.
    .option('--no-initial', 'Skip initial context generation')
    .option('-f, --force', 'Overwrite existing context files on every run', false)
    .action(
      async (projectPath: string, opts: { debounce: string; initial: boolean; force: boolean }) => {
        const rootDir = resolve(projectPath);

        if (!existsSync(rootDir)) {
          logger.error(`Directory not found: ${rootDir}`);
          process.exitCode = 1;
          return;
        }

        const debounceMs = Number.parseInt(opts.debounce, 10);
        // `setTimeout(fn, NaN)` fires immediately, turning a typo into a
        // regeneration storm.
        if (!Number.isFinite(debounceMs) || debounceMs < 0) {
          logger.error(
            `Invalid --debounce value: ${opts.debounce} (expected a non-negative number of milliseconds)`
          );
          process.exitCode = 1;
          return;
        }

        logger.section('ContextPilot — Watch Mode');
        logger.info(`Watching: ${chalk.bold(rootDir)}`);
        logger.raw(`  ${chalk.dim('Debounce:')} ${debounceMs}ms`);
        logger.raw(`  ${chalk.dim('Press Ctrl+C to stop')}`);
        logger.raw('');

        // Watch key config files. Negations must not go through `join` — it turns
        // `!node_modules/**` into a literal path segment named `!node_modules`,
        // so those entries watched nothing and excluded nothing. Exclusions are
        // handled by `ignored` below.
        const watchPatterns = [
          join(rootDir, 'package.json'),
          join(rootDir, 'tsconfig.json'),
          join(rootDir, 'src'),
        ].filter(existsSync);

        if (watchPatterns.length === 0) {
          logger.error('Nothing to watch — no package.json, tsconfig.json or src/ found.');
          process.exitCode = 1;
          return;
        }

        let debounceTimer: ReturnType<typeof setTimeout> | null = null;

        const regenerate = async (reason: string) => {
          logger.info(`Change detected: ${chalk.dim(reason)}`);
          const spinner = ora('Regenerating context...');
          spinner.start();

          try {
            const project = await scanProject(rootDir);
            const context = generateContext(project);

            const targets = [
              { path: join(rootDir, 'CLAUDE.md'), content: context.claudeMd, label: 'CLAUDE.md' },
              {
                path: join(rootDir, '.cursorrules'),
                content: context.cursorRules,
                label: '.cursorrules',
              },
            ];

            const updated: string[] = [];
            const kept: string[] = [];
            for (const target of targets) {
              // Watch mode reruns unattended; overwriting a hand-edited file on
              // every keystroke would quietly erase the author's work.
              if (!opts.force && existsSync(target.path) && !isGenerated(target.path)) {
                kept.push(target.label);
                continue;
              }
              writeFileSync(target.path, target.content, 'utf-8');
              updated.push(target.label);
            }

            spinner.succeed(`Context updated — Score: ${context.coverageScore}/100`);
            if (updated.length > 0) logger.raw(`  ${chalk.dim('Files:')} ${updated.join(', ')}`);
            if (kept.length > 0) {
              logger.raw(
                `  ${chalk.dim('Kept (hand-edited, use --force to overwrite):')} ${kept.join(', ')}`
              );
            }
          } catch (err) {
            spinner.fail(`Regeneration failed: ${err instanceof Error ? err.message : 'Unknown'}`);
          }
        };

        // Initial generation
        if (opts.initial) {
          await regenerate('initial setup');
        }

        // Set up file watcher
        const watcher = chokidar.watch(watchPatterns, {
          ignored: /(node_modules|dist|\.git|\.next|build|coverage)/,
          persistent: true,
          ignoreInitial: true,
        });

        watcher.on('all', (event, filePath) => {
          // Debounce regeneration
          if (debounceTimer) clearTimeout(debounceTimer);
          debounceTimer = setTimeout(() => {
            regenerate(`${event}: ${chalk.dim(filePath)}`);
          }, debounceMs);
        });

        // Handle cleanup
        const shutdown = (announce: boolean) => () => {
          if (debounceTimer) clearTimeout(debounceTimer);
          if (announce) logger.info('\nShutting down watcher...');
          // `close()` is async — exiting before it settles can leave inotify
          // watches behind.
          void watcher.close().finally(() => process.exit(0));
        };
        process.on('SIGINT', shutdown(true));
        process.on('SIGTERM', shutdown(false));
      }
    );
}

/** True when the file carries the marker ContextPilot writes into its output. */
function isGenerated(filePath: string): boolean {
  try {
    return readFileSync(filePath, 'utf-8').slice(0, 500).includes('ContextPilot');
  } catch {
    return false;
  }
}
