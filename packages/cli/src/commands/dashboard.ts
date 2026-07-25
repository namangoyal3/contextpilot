import { Command } from 'commander';
import { logger } from '../utils/logger.js';
import chalk from 'chalk';
import { spawn } from 'child_process';
import { resolve, join, dirname, extname, normalize, sep } from 'path';
import { existsSync, statSync, readFileSync } from 'fs';
import { createServer } from 'http';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

export function registerDashboardCommand(program: Command): void {
  program
    .command('dashboard')
    .description('Launch the ContextPilot web dashboard')
    .option('-p, --port <port>', 'Port to serve the dashboard', '4040')
    // Commander already defaults `--no-open` to true; an explicit `false`
    // default inverted it so the browser never opened.
    .option('--no-open', 'Do not open browser automatically')
    .action(async (opts: { port: string; open: boolean }) => {
      logger.section('ContextPilot — Dashboard');

      const port = Number.parseInt(opts.port, 10);
      if (!Number.isInteger(port) || port < 0 || port > 65535) {
        logger.error(`Invalid --port value: ${opts.port} (expected 0-65535)`);
        process.exitCode = 1;
        return;
      }

      // Find the dashboard package (packages/cli/dist → packages/dashboard).
      const dashboardDir = resolve(__dirname, '..', '..', '..', 'dashboard');
      if (!existsSync(dashboardDir)) {
        logger.error(`Dashboard package not found at ${dashboardDir}`);
        logger.info(
          'The dashboard ships with the ContextPilot repository — run `ctx dashboard` from a checkout.'
        );
        process.exitCode = 1;
        return;
      }

      const distDir = join(dashboardDir, 'dist');
      const hasBuild = existsSync(join(distDir, 'index.html'));

      if (!hasBuild) {
        logger.info('Dashboard not built. Starting dev server...');
        const args = ['vite', '--port', String(port)];
        if (opts.open) args.push('--open');
        const vite = spawn('npx', args, {
          cwd: dashboardDir,
          stdio: 'inherit',
          shell: true,
        });

        // Without this listener a missing `npx` raises an unhandled 'error'
        // event and crashes the process with an opaque stack trace.
        vite.on('error', err => {
          logger.error(`Failed to start the dev server: ${err.message}`);
          process.exitCode = 1;
        });
        vite.on('exit', code => {
          process.exit(code ?? 0);
        });

        const stop = () => {
          vite.kill();
          process.exit(0);
        };
        process.on('SIGINT', stop);
        process.on('SIGTERM', stop);
        return;
      }

      const server = createServer((req, res) => {
        const filePath = resolveStaticPath(distDir, req.url ?? '/');

        if (!filePath) {
          res.writeHead(403, { 'Content-Type': 'text/plain' });
          res.end('Forbidden');
          return;
        }

        const send = (path: string): boolean => {
          try {
            if (!statSync(path).isFile()) return false;
            const content = readFileSync(path);
            res.writeHead(200, {
              'Content-Type': MIME_TYPES[extname(path).toLowerCase()] || 'application/octet-stream',
            });
            res.end(content);
            return true;
          } catch {
            return false;
          }
        };

        // SPA fallback: unknown routes render the app shell.
        if (send(filePath)) return;
        if (send(join(distDir, 'index.html'))) return;

        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not found');
      });

      server.on('error', err => {
        logger.error(`Could not start the dashboard: ${err.message}`);
        process.exitCode = 1;
      });

      // Bind to loopback only — this serves local files and has no business
      // being reachable from the network.
      server.listen(port, '127.0.0.1', () => {
        const address = server.address();
        const actualPort = typeof address === 'object' && address ? address.port : port;
        const url = `http://localhost:${actualPort}`;
        logger.success(`Dashboard running at ${chalk.cyan(url)}`);
        logger.raw(`  ${chalk.dim('Press Ctrl+C to stop')}`);

        if (opts.open) openBrowser(url);
      });

      const stop = () => {
        server.close(() => process.exit(0));
      };
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
    });
}

/**
 * Map a request URL onto a file inside `rootDir`, or `null` if it escapes.
 *
 * `join(rootDir, req.url)` alone is a directory traversal: a request for
 * `/../../../../etc/passwd` resolves outside the served directory and the
 * server happily returns it. Decode, strip the query, normalize, then verify
 * the result is still contained by `rootDir`.
 */
export function resolveStaticPath(rootDir: string, requestUrl: string): string | null {
  let pathname: string;
  try {
    // A relative base is required because `req.url` is origin-relative.
    pathname = decodeURIComponent(new URL(requestUrl, 'http://localhost').pathname);
  } catch {
    return null; // malformed percent-encoding
  }

  // Reject NUL bytes, which can truncate paths in lower layers.
  if (pathname.includes('\0')) return null;

  // Reject any surviving `..` segment. The URL parser already collapses literal
  // `..` and `%2e%2e` dot-segments, but it leaves `%2f` encoded — so
  // `/..%2f..%2fetc%2fpasswd` only becomes traversal after the decode above and
  // has to be refused here.
  const segments = pathname.split(/[/\\]/).filter(Boolean);
  if (segments.some(s => s === '..')) return null;

  const relative = segments.length === 0 ? 'index.html' : normalize(segments.join(sep));
  const root = resolve(rootDir);
  const candidate = resolve(root, relative);

  // Defence in depth: symlinks and platform quirks aside, the resolved path
  // must still live under the served directory.
  if (candidate !== root && !candidate.startsWith(root + sep)) {
    return null;
  }
  return candidate;
}

/** Open a URL in the platform's default browser. */
function openBrowser(url: string): void {
  const command =
    process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '""', url] : [url];

  const child = spawn(command, args, { stdio: 'ignore', detached: true });
  // `spawn` emits 'error' asynchronously when the binary is missing; without a
  // listener that becomes an uncaught exception on headless machines.
  child.on('error', () => {
    logger.info(`Open ${chalk.cyan(url)} in your browser.`);
  });
  child.unref();
}
