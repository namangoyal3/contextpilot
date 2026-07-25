import { describe, it, expect } from 'vitest';
import { generateContext } from './generator.js';
import { TemplateEngine } from './templates.js';
import type { DetectedProject } from './types.js';

function project(overrides: Partial<DetectedProject> = {}): DetectedProject {
  return {
    rootDir: '/tmp/example',
    name: 'example',
    languages: [
      { name: 'TypeScript', files: ['src/index.ts'], fileCount: 3, share: 0.75, confidence: 0.9 },
      { name: 'CSS', files: ['src/app.css'], fileCount: 1, share: 0.25, confidence: 0.5 },
    ],
    frameworks: [{ name: 'React', type: 'frontend', version: '18.3.1', confidence: 0.5 }],
    packageManager: 'pnpm',
    buildTool: 'Vite',
    testFramework: 'Vitest',
    linter: 'ESLint',
    formatter: 'Prettier',
    structure: {
      hasSrcDir: true,
      hasTestsDir: true,
      hasDocsDir: false,
      hasCiConfig: true,
      hasDockerConfig: false,
      topLevelDirs: ['src', 'tests', 'scripts'],
      sourceDirs: ['src/components', 'app/routes'],
    },
    dependencies: { production: ['react'], development: ['vitest'] },
    ...overrides,
  };
}

describe('generateContext', () => {
  it('produces a distinct .cursorrules rather than a copy of CLAUDE.md', () => {
    const context = generateContext(project());
    expect(context.cursorRules).not.toBe(context.claudeMd);
    expect(context.cursorRules).toContain('You are an expert developer');
    // A rules file is a prompt, not a rendered document.
    expect(context.cursorRules).not.toMatch(/^#{2,}\s/m);
  });

  it('reports the real share of source files, not the confidence value', () => {
    const context = generateContext(project());
    expect(context.claudeMd).toContain('**TypeScript** — 75% of source files');
    expect(context.claudeMd).toContain('**CSS** — 25% of source files');
  });

  it('renders source directories at their actual paths', () => {
    // `src/` used to be prefixed onto an already-relative path.
    const context = generateContext(project());
    expect(context.claudeMd).toContain('`src/components/`');
    expect(context.claudeMd).toContain('`app/routes/`');
    expect(context.claudeMd).not.toContain('src/app/routes');
  });

  it('is deterministic apart from the timestamp', () => {
    const p = project();
    const a = generateContext(p);
    const b = generateContext(p);
    const strip = (s: string) => s.replace(/^> Generated: .*$/m, '');
    expect(strip(a.claudeMd)).toBe(strip(b.claudeMd));
    // The date is rendered as locale-independent ISO so regenerating elsewhere
    // does not produce a spurious diff.
    expect(a.claudeMd).toMatch(/^> Generated: \d{4}-\d{2}-\d{2}$/m);
  });

  it('omits the Frameworks heading when nothing was detected', () => {
    const context = generateContext(project({ frameworks: [] }));
    expect(context.claudeMd).not.toContain('### Frameworks');
  });

  it('closes the directory tree with the correct connector', () => {
    const context = generateContext(project());
    const tree = context.claudeMd.split('```')[1];
    expect(tree).toContain('└──');
  });

  it('keeps the coverage score within 0-100', () => {
    expect(generateContext(project()).coverageScore).toBeLessThanOrEqual(100);
    const bare = generateContext(
      project({
        languages: [],
        frameworks: [],
        packageManager: undefined,
        buildTool: undefined,
        testFramework: undefined,
        linter: undefined,
        formatter: undefined,
        structure: {
          hasSrcDir: false,
          hasTestsDir: false,
          hasDocsDir: false,
          hasCiConfig: false,
          hasDockerConfig: false,
          topLevelDirs: [],
          sourceDirs: [],
        },
      })
    );
    expect(bare.coverageScore).toBe(0);
    expect(bare.suggestions.length).toBeGreaterThan(0);
  });

  it('reports the same coverage score in the body as on the object', () => {
    const context = generateContext(project());
    expect(context.claudeMd).toContain(`**${context.coverageScore}/100**`);
  });
});

describe('TemplateEngine', () => {
  const engine = new TemplateEngine();

  it('substitutes required and default variables', () => {
    const tpl = engine.get('react-spa')!;
    const out = engine.applyTemplate(tpl, { projectName: 'Acme', projectDescription: 'A shop' });
    expect(out).toContain('# Acme');
    expect(out).toContain('> A shop');
    expect(out).toContain('React 19'); // from optionalVariables
    expect(out).not.toContain('{{');
  });

  it('rejects a template that is missing a required variable', () => {
    const tpl = engine.get('react-spa')!;
    expect(() => engine.applyTemplate(tpl, { projectName: 'Acme' })).toThrow(/required variable/i);
  });

  it('treats `$&` in a value as literal text, not a substitution pattern', () => {
    const tpl = engine.get('react-spa')!;
    const out = engine.applyTemplate(tpl, { projectName: '$& $1 $$', projectDescription: 'x' });
    expect(out).toContain('# $& $1 $$');
  });

  it('does not let a variable name act as a regex', () => {
    const tpl = engine.get('react-spa')!;
    const out = engine.applyTemplate(tpl, {
      projectName: 'Acme',
      projectDescription: 'x',
      '.*': 'INJECTED',
    });
    expect(out).not.toContain('INJECTED');
  });

  it('matches templates against detected frameworks', () => {
    expect(engine.findBestMatch(['Next.js', 'React'])?.id).toBe('react-spa');
    expect(engine.findMatching([])).toEqual([]);
    // An empty framework name is a substring of every target.
    expect(engine.findMatching([''])).toEqual([]);
  });

  it('exposes every builtin template by id', () => {
    const ids = engine.getAll().map(t => t.id);
    expect(ids).toContain('react-spa');
    expect(ids).toContain('nextjs-app');
    for (const id of ids) {
      expect(engine.get(id)?.id).toBe(id);
    }
  });
});
