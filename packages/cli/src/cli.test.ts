import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const execFileAsync = promisify(execFile);
const CLI = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'index.js');

let root: string;

async function ctx(args: string[]): Promise<{ stdout: string; stderr: string; code: number }> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI, ...args], {
      cwd: root,
      // Chalk emits escape codes when it thinks a TTY is attached; keep output
      // plain so assertions match.
      env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
    });
    return { stdout, stderr, code: 0 };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; code?: number };
    return { stdout: e.stdout ?? '', stderr: e.stderr ?? '', code: e.code ?? 1 };
  }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ctx-cli-'));
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'fixture', dependencies: { react: '^18.3.1' } }),
    'utf-8'
  );
  writeFileSync(join(root, 'src', 'index.ts'), 'export {};', 'utf-8');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('ctx init', () => {
  it('actually writes the context files it reports', async () => {
    // The `--no-claude` / `--no-cursor` flags were declared with an explicit
    // `false` default, which inverted them: init printed "Context generated!"
    // and wrote nothing.
    const { code } = await ctx(['init', '.']);
    expect(code).toBe(0);
    expect(existsSync(join(root, 'CLAUDE.md'))).toBe(true);
    expect(existsSync(join(root, '.cursorrules'))).toBe(true);
  });

  it('honours --no-cursor', async () => {
    await ctx(['init', '.', '--no-cursor']);
    expect(existsSync(join(root, 'CLAUDE.md'))).toBe(true);
    expect(existsSync(join(root, '.cursorrules'))).toBe(false);
  });

  it('does not overwrite an existing file without --force', async () => {
    writeFileSync(join(root, 'CLAUDE.md'), 'HAND WRITTEN', 'utf-8');
    await ctx(['init', '.']);
    expect(readFileSync(join(root, 'CLAUDE.md'), 'utf-8')).toBe('HAND WRITTEN');

    await ctx(['init', '.', '--force']);
    expect(readFileSync(join(root, 'CLAUDE.md'), 'utf-8')).not.toBe('HAND WRITTEN');
  });

  it('emits parseable JSON on stdout with --json', async () => {
    // CI pipes this straight into a file; log lines made it unparseable.
    const { stdout, code } = await ctx(['init', '.', '--dry-run', '--json']);
    expect(code).toBe(0);
    const report = JSON.parse(stdout);
    expect(report.project.name).toBe('fixture');
    expect(report.files.map((f: { label: string }) => f.label).sort()).toEqual([
      '.cursorrules',
      'CLAUDE.md',
    ]);
    expect(report.dryRun).toBe(true);
  });

  it('writes nothing in --dry-run mode', async () => {
    await ctx(['init', '.', '--dry-run']);
    expect(existsSync(join(root, 'CLAUDE.md'))).toBe(false);
  });

  it('fails for a missing directory', async () => {
    const { code } = await ctx(['init', 'does-not-exist']);
    expect(code).toBe(1);
  });

  it('fails for an unknown template instead of silently ignoring it', async () => {
    const { code, stderr } = await ctx(['init', '.', '--template', 'nope']);
    expect(code).toBe(1);
    expect(stderr).toMatch(/not found/i);
  });

  it('applies a known template', async () => {
    await ctx(['init', '.', '--template', 'react-spa']);
    const written = readFileSync(join(root, 'CLAUDE.md'), 'utf-8');
    expect(written).toContain('# fixture');
    expect(written).not.toContain('{{');
  });
});

describe('ctx analyze', () => {
  it('emits a single parseable JSON document with --json', async () => {
    await ctx(['init', '.']);
    const { stdout } = await ctx(['analyze', '.', '--json']);
    const report = JSON.parse(stdout);
    expect(Array.isArray(report.files)).toBe(true);
    expect(report.files.length).toBe(2);
    expect(typeof report.averageScore).toBe('number');
  });

  it('fails for a path that does not exist', async () => {
    const { code } = await ctx(['analyze', 'nope.md']);
    expect(code).toBe(1);
  });

  it('reports cleanly when there is nothing to analyze', async () => {
    const { code, stdout } = await ctx(['analyze', '.']);
    expect(code).toBe(0);
    expect(stdout).toMatch(/No context files found/);
  });

  it('--fix appends the missing sections it advertises', async () => {
    // The flag was documented and accepted but did nothing at all.
    const target = join(root, 'CLAUDE.md');
    writeFileSync(target, '# fixture\n\nJust a title.\n', 'utf-8');

    const before = JSON.parse((await ctx(['analyze', '.', '--json'])).stdout);
    expect(before.files[0].missingSections.length).toBeGreaterThan(0);

    await ctx(['analyze', '.', '--fix']);

    const after = JSON.parse((await ctx(['analyze', '.', '--json'])).stdout);
    expect(after.files[0].completenessScore).toBeGreaterThan(before.files[0].completenessScore);
    expect(readFileSync(target, 'utf-8')).toContain('# fixture');
  });

  it('--fix is idempotent', async () => {
    writeFileSync(join(root, 'CLAUDE.md'), '# fixture\n\nJust a title.\n', 'utf-8');
    await ctx(['analyze', '.', '--fix']);
    const once = readFileSync(join(root, 'CLAUDE.md'), 'utf-8');
    await ctx(['analyze', '.', '--fix']);
    expect(readFileSync(join(root, 'CLAUDE.md'), 'utf-8')).toBe(once);
  });
});

describe('ctx top level', () => {
  it('prints help exactly once when invoked with no arguments', async () => {
    const { stdout } = await ctx([]);
    expect(stdout.match(/AI Context Management Platform/g)?.length).toBe(1);
  });

  it('reports its version', async () => {
    const { stdout } = await ctx(['--version']);
    expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('exits non-zero for an unknown command', async () => {
    const { code } = await ctx(['bogus']);
    expect(code).not.toBe(0);
  });
});

describe('ctx watch', () => {
  it('rejects a non-numeric --debounce instead of spinning', async () => {
    // `setTimeout(fn, NaN)` fires immediately — a typo became a regen storm.
    const { code, stderr } = await ctx(['watch', '.', '--debounce', 'abc']);
    expect(code).toBe(1);
    expect(stderr).toMatch(/debounce/i);
  });
});

describe('ctx demo', () => {
  it('scans the directory it is pointed at', async () => {
    const { code, stdout } = await ctx(['demo', '.', '--dry-run']);
    expect(code).toBe(0);
    expect(stdout).toContain('fixture');
  });
});
