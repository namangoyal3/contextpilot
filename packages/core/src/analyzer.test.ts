import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { analyzeContextFile, detectContextFiles } from './analyzer.js';

let root: string;

function file(relPath: string, content = ''): string {
  const full = join(root, relPath);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content, 'utf-8');
  return full;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ctx-analyzer-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('analyzeContextFile', () => {
  it('throws for a missing file', () => {
    expect(() => analyzeContextFile(join(root, 'nope.md'))).toThrow(/not found/i);
  });

  it('throws a clear error for a directory rather than EISDIR', () => {
    mkdirSync(join(root, 'adir'));
    expect(() => analyzeContextFile(join(root, 'adir'))).toThrow(/not a file/i);
  });

  it('does not credit sections just because the file is markdown', () => {
    // Loose whole-document matching on `## ` and `build` scored every markdown
    // file 100/100, which made the analyzer useless.
    const path = file(
      'CLAUDE.md',
      '# Title\n\n## Notes\n\nSome prose about nothing in particular.\n'
    );
    const analysis = analyzeContextFile(path);
    expect(analysis.completenessScore).toBeLessThan(50);
    expect(analysis.missingSections.length).toBeGreaterThan(3);
  });

  it('credits a section named by a heading', () => {
    const path = file('CLAUDE.md', '# App\n\n## Guardrails\n\nBe careful.\n');
    expect(analyzeContextFile(path).coverage.guardrails).toBe(true);
  });

  it('credits a section from several distinct body keywords', () => {
    const path = file('CLAUDE.md', '# App\n\nRun `npm run dev` then `pnpm build` to ship.\n');
    expect(analyzeContextFile(path).coverage.commands).toBe(true);
  });

  it('does not credit a section from a single stray keyword', () => {
    const path = file('CLAUDE.md', '# App\n\nWe once used pytest here.\n');
    expect(analyzeContextFile(path).coverage.commands).toBe(false);
  });

  it('scores a complete context file highly', () => {
    const path = file(
      'CLAUDE.md',
      [
        '# App',
        '## Overview',
        'This project renders dashboards.',
        '## Tech Stack',
        '- TypeScript',
        '## Commands',
        '- `npm run dev`',
        '## Architecture',
        '- src/ holds the code',
        '## Conventions',
        '- kebab-case filenames',
        '## Guardrails',
        '- Do not add dependencies',
        '## References',
        '- docs/architecture.md',
      ].join('\n')
    );
    const analysis = analyzeContextFile(path);
    expect(analysis.completenessScore).toBe(100);
    expect(analysis.missingSections).toEqual([]);
  });

  it('identifies the tool from the file name', () => {
    expect(analyzeContextFile(file('CLAUDE.md', 'x')).toolType).toBe('claude-code');
    expect(analyzeContextFile(file('.cursorrules', 'x')).toolType).toBe('cursor');
    expect(analyzeContextFile(file('rules.mdc', 'x')).toolType).toBe('cursor');
    expect(analyzeContextFile(file('.aider.conf.yml', 'x')).toolType).toBe('aider');
  });

  it('keeps the completeness score within 0-100', () => {
    const path = file('CLAUDE.md', '#'.repeat(3) + ' Guardrails\nDo not do things.\n');
    const analysis = analyzeContextFile(path);
    expect(analysis.completenessScore).toBeGreaterThanOrEqual(0);
    expect(analysis.completenessScore).toBeLessThanOrEqual(100);
    expect(analysis.readabilityScore).toBeGreaterThanOrEqual(0);
    expect(analysis.readabilityScore).toBeLessThanOrEqual(100);
  });
});

describe('detectContextFiles', () => {
  it('finds known context files', () => {
    file('CLAUDE.md', 'x');
    file('.cursorrules', 'x');
    const found = detectContextFiles(root);
    expect(found.map(f => f.type).sort()).toEqual(['claude-code', 'cursor']);
  });

  it('expands .cursor/rules/ into its .mdc files instead of returning the directory', () => {
    // Returning the directory made every caller throw EISDIR on readFileSync.
    file('.cursor/rules/style.mdc', 'x');
    file('.cursor/rules/notes.txt', 'x');
    const found = detectContextFiles(root);
    expect(found.map(f => f.path)).toEqual([join(root, '.cursor', 'rules', 'style.mdc')]);
  });

  it('every returned path can actually be analyzed', () => {
    file('CLAUDE.md', 'x');
    file('.cursor/rules/style.mdc', 'x');
    for (const f of detectContextFiles(root)) {
      expect(() => analyzeContextFile(f.path)).not.toThrow();
    }
  });

  it('returns nothing for a project with no context files', () => {
    expect(detectContextFiles(root)).toEqual([]);
  });
});
