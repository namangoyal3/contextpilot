import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { scanProject } from './scanner.js';

let root: string;

function file(relPath: string, content = ''): void {
  const full = join(root, relPath);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content, 'utf-8');
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ctx-scanner-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('scanProject', () => {
  it('throws for a directory that does not exist', async () => {
    await expect(scanProject(join(root, 'nope'))).rejects.toThrow(/not found/i);
  });

  it('falls back to the directory name when there is no manifest', async () => {
    const project = await scanProject(root);
    expect(project.name).toBe(root.split(/[\\/]/).pop());
  });

  it('survives a malformed package.json instead of throwing', async () => {
    file('package.json', '{ this is not json');
    const project = await scanProject(root);
    expect(project.name).toBeTruthy();
    expect(project.dependencies.production).toEqual([]);
  });

  it('survives a package.json containing a non-object', async () => {
    file('package.json', 'null');
    const project = await scanProject(root);
    expect(project.name).toBeTruthy();
  });
});

describe('framework detection', () => {
  it('detects React from `react` alone, without `react-dom`', async () => {
    // Requiring *every* listed dep meant React went undetected in any project
    // that did not also depend on react-dom.
    file('package.json', JSON.stringify({ name: 'app', dependencies: { react: '^18.3.1' } }));
    const project = await scanProject(root);
    expect(project.frameworks.map(f => f.name)).toContain('React');
  });

  it('detects Prisma from either of its two packages', async () => {
    file(
      'package.json',
      JSON.stringify({ name: 'app', dependencies: { '@prisma/client': '^5.0.0' } })
    );
    const project = await scanProject(root);
    expect(project.frameworks.map(f => f.name)).toContain('Prisma');
  });

  it('records the dependency version with range operators stripped', async () => {
    file('package.json', JSON.stringify({ name: 'app', dependencies: { react: '^18.3.1' } }));
    const project = await scanProject(root);
    expect(project.frameworks.find(f => f.name === 'React')?.version).toBe('18.3.1');
  });

  it('detects a framework from its config file when the dep is absent', async () => {
    file('package.json', JSON.stringify({ name: 'app' }));
    file('next.config.js', 'module.exports = {}');
    const project = await scanProject(root);
    expect(project.frameworks.map(f => f.name)).toContain('Next.js');
  });

  it('reports no frameworks for a bare project', async () => {
    file('package.json', JSON.stringify({ name: 'app' }));
    const project = await scanProject(root);
    expect(project.frameworks).toEqual([]);
  });
});

describe('language detection', () => {
  it('attributes multi-dot filenames to the real extension', async () => {
    // `app.test.ts` was read as extension `.test.ts` and counted as no language.
    file('src/app.test.ts', 'export {};');
    file('src/main.ts', 'export {};');
    const project = await scanProject(root);
    const ts = project.languages.find(l => l.name === 'TypeScript');
    expect(ts?.fileCount).toBe(2);
  });

  it('ignores dotfiles and extensionless files', async () => {
    file('.gitignore', 'node_modules');
    file('LICENSE', 'MIT');
    file('src/main.ts', 'export {};');
    const project = await scanProject(root);
    expect(project.languages.map(l => l.name)).toEqual(['TypeScript']);
  });

  it('reports share as a real fraction of source files', async () => {
    file('src/a.ts', '');
    file('src/b.ts', '');
    file('src/c.py', '');
    file('src/d.py', '');
    const project = await scanProject(root);
    for (const lang of project.languages) {
      expect(lang.share).toBeLessThanOrEqual(1);
    }
    expect(project.languages.find(l => l.name === 'TypeScript')?.share).toBeCloseTo(0.5);
    expect(project.languages.find(l => l.name === 'Python')?.share).toBeCloseTo(0.5);
  });

  it('does not walk into ignored directories', async () => {
    file('node_modules/pkg/index.ts', '');
    file('src/main.ts', '');
    const project = await scanProject(root);
    expect(project.languages.find(l => l.name === 'TypeScript')?.fileCount).toBe(1);
  });

  it('credits a language present only via its manifest file', async () => {
    file('go.mod', 'module example.com/app');
    const project = await scanProject(root);
    expect(project.languages.map(l => l.name)).toContain('Go');
  });
});

describe('workspace awareness', () => {
  it('detects frameworks declared by workspace members', async () => {
    // A monorepo root usually carries only build tooling, so scanning it alone
    // reported "no frameworks" for a workspace full of them.
    file('package.json', JSON.stringify({ name: 'mono', devDependencies: { turbo: '^2.0.0' } }));
    file('pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n");
    file(
      'packages/web/package.json',
      JSON.stringify({ name: 'web', dependencies: { react: '^18.3.1' } })
    );
    file(
      'packages/api/package.json',
      JSON.stringify({ name: 'api', devDependencies: { vitest: '^2.0.0' } })
    );

    const project = await scanProject(root);
    const names = project.frameworks.map(f => f.name);
    expect(names).toContain('React');
    expect(names).toContain('Vitest');
    expect(project.testFramework).toBe('Vitest');
  });

  it('reads workspace globs from the npm `workspaces` field too', async () => {
    file('package.json', JSON.stringify({ name: 'mono', workspaces: ['packages/*'] }));
    file(
      'packages/web/package.json',
      JSON.stringify({ name: 'web', dependencies: { vue: '^3.0.0' } })
    );

    const project = await scanProject(root);
    expect(project.frameworks.map(f => f.name)).toContain('Vue');
  });

  it('does not treat workspace links as third-party dependencies', async () => {
    file('package.json', JSON.stringify({ name: 'mono', workspaces: ['packages/*'] }));
    file(
      'packages/cli/package.json',
      JSON.stringify({ name: 'cli', dependencies: { react: 'workspace:*' } })
    );

    const project = await scanProject(root);
    expect(project.frameworks.map(f => f.name)).not.toContain('React');
  });

  it('leaves a single-package project untouched', async () => {
    file('package.json', JSON.stringify({ name: 'solo', dependencies: { react: '^18.3.1' } }));
    const project = await scanProject(root);
    expect(project.frameworks.map(f => f.name)).toEqual(['React']);
  });
});

describe('structure analysis', () => {
  it('records source directories relative to the project root', async () => {
    // A bare `components` is ambiguous once both src/ and app/ exist.
    file('src/components/Button.tsx', '');
    file('app/routes/index.ts', '');
    const project = await scanProject(root);
    expect(project.structure.sourceDirs).toContain('src/components');
    expect(project.structure.sourceDirs).toContain('app/routes');
  });
});

describe('tooling detection', () => {
  it('prefers the packageManager field over lockfiles', async () => {
    file('package.json', JSON.stringify({ name: 'app', packageManager: 'yarn@4.1.0' }));
    file('package-lock.json', '{}');
    const project = await scanProject(root);
    expect(project.packageManager).toBe('yarn');
  });

  it('recognises the legacy binary bun lockfile', async () => {
    file('package.json', JSON.stringify({ name: 'app' }));
    file('bun.lockb', '');
    const project = await scanProject(root);
    expect(project.packageManager).toBe('bun');
  });

  it('detects eslint flat config', async () => {
    file('package.json', JSON.stringify({ name: 'app' }));
    file('eslint.config.js', 'export default []');
    const project = await scanProject(root);
    expect(project.linter).toBe('ESLint');
  });

  it('detects a linter declared only as a dependency', async () => {
    file('package.json', JSON.stringify({ name: 'app', devDependencies: { eslint: '^9.0.0' } }));
    const project = await scanProject(root);
    expect(project.linter).toBe('ESLint');
  });

  it('detects prettier as a formatter from devDependencies', async () => {
    file('package.json', JSON.stringify({ name: 'app', devDependencies: { prettier: '^3.0.0' } }));
    const project = await scanProject(root);
    expect(project.formatter).toBe('Prettier');
  });
});
