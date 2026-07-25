import { readFileSync, readdirSync, existsSync, statSync } from 'fs';
import { join, relative, basename, resolve, extname } from 'path';
import type { DetectedProject, Language, Framework, ProjectStructure } from './types.js';

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.turbo',
  'coverage',
  '.cache',
  '.vscode',
  '.idea',
  '__pycache__',
  '.venv',
  'venv',
  'env',
  '.env',
  'target',
  'bin',
  'obj',
]);

// ─── Framework Detection Heuristics ──────────────────────────────────────────

interface FrameworkDetector {
  name: string;
  type: Framework['type'];
  deps: string[];
  files?: string[];
  priority: number;
}

const FRAMEWORK_DETECTORS: FrameworkDetector[] = [
  // Frontend
  {
    name: 'Next.js',
    type: 'fullstack',
    deps: ['next'],
    files: ['next.config.js', 'next.config.ts', 'next.config.mjs'],
    priority: 90,
  },
  { name: 'React', type: 'frontend', deps: ['react', 'react-dom'], priority: 50 },
  { name: 'Vue', type: 'frontend', deps: ['vue'], priority: 50 },
  { name: 'Nuxt', type: 'fullstack', deps: ['nuxt'], priority: 80 },
  { name: 'Svelte', type: 'frontend', deps: ['svelte'], priority: 50 },
  { name: 'SvelteKit', type: 'fullstack', deps: ['@sveltejs/kit'], priority: 80 },
  { name: 'Angular', type: 'frontend', deps: ['@angular/core'], priority: 50 },
  { name: 'Astro', type: 'frontend', deps: ['astro'], priority: 70 },
  { name: 'Remix', type: 'fullstack', deps: ['@remix-run/react'], priority: 70 },
  { name: 'Gatsby', type: 'frontend', deps: ['gatsby'], priority: 50 },
  {
    name: 'Vite',
    type: 'frontend',
    deps: ['vite'],
    files: ['vite.config.ts', 'vite.config.js'],
    priority: 40,
  },

  // Backend
  { name: 'Express', type: 'backend', deps: ['express'], priority: 50 },
  { name: 'NestJS', type: 'backend', deps: ['@nestjs/core'], priority: 60 },
  { name: 'Fastify', type: 'backend', deps: ['fastify'], priority: 50 },
  { name: 'Hono', type: 'backend', deps: ['hono'], priority: 50 },
  { name: 'Koa', type: 'backend', deps: ['koa'], priority: 40 },
  { name: 'tRPC', type: 'backend', deps: ['@trpc/server'], priority: 60 },
  { name: 'Prisma', type: 'backend', deps: ['prisma', '@prisma/client'], priority: 40 },
  { name: 'Drizzle', type: 'backend', deps: ['drizzle-orm'], priority: 40 },

  // Full-stack
  { name: 'Meteor', type: 'fullstack', deps: ['meteor'], priority: 50 },
  { name: 'Redwood', type: 'fullstack', deps: ['@redwoodjs/core'], priority: 60 },

  // Testing
  {
    name: 'Vitest',
    type: 'library',
    deps: ['vitest'],
    files: ['vitest.config.ts', 'vitest.config.js'],
    priority: 50,
  },
  { name: 'Jest', type: 'library', deps: ['jest'], priority: 40 },
  { name: 'Playwright', type: 'library', deps: ['@playwright/test'], priority: 40 },
  { name: 'Cypress', type: 'library', deps: ['cypress'], priority: 40 },
];

// ─── Language Detectors ──────────────────────────────────────────────────────

const LANGUAGE_DETECTORS: Array<{
  name: string;
  extensions: string[];
  manifestFiles: string[];
  versionField?: string;
}> = [
  { name: 'TypeScript', extensions: ['.ts', '.tsx'], manifestFiles: ['tsconfig.json'] },
  { name: 'JavaScript', extensions: ['.js', '.jsx', '.mjs', '.cjs'], manifestFiles: [] },
  {
    name: 'Python',
    extensions: ['.py'],
    manifestFiles: ['requirements.txt', 'pyproject.toml', 'Pipfile', 'setup.py'],
  },
  { name: 'Go', extensions: ['.go'], manifestFiles: ['go.mod', 'go.sum'] },
  { name: 'Rust', extensions: ['.rs'], manifestFiles: ['Cargo.toml'] },
  {
    name: 'Java',
    extensions: ['.java'],
    manifestFiles: ['pom.xml', 'build.gradle', 'build.gradle.kts'],
  },
  { name: 'Ruby', extensions: ['.rb'], manifestFiles: ['Gemfile'] },
  { name: 'PHP', extensions: ['.php'], manifestFiles: ['composer.json'] },
  { name: 'C#', extensions: ['.cs'], manifestFiles: ['*.csproj'] },
  { name: 'Swift', extensions: ['.swift'], manifestFiles: ['Package.swift'] },
  { name: 'Kotlin', extensions: ['.kt', '.kts'], manifestFiles: [] },
  { name: 'Dart', extensions: ['.dart'], manifestFiles: ['pubspec.yaml'] },
  { name: 'CSS', extensions: ['.css', '.scss', '.less', '.tailwind'], manifestFiles: [] },
];

// ─── Scanner Logic ───────────────────────────────────────────────────────────

export async function scanProject(rootDir: string): Promise<DetectedProject> {
  const absRoot = resolvePath(rootDir);

  if (!existsSync(absRoot)) {
    throw new Error(`Directory not found: ${absRoot}`);
  }

  // Detect languages by scanning files
  const languages = await detectLanguages(absRoot);

  // Parse manifest files
  const rootManifest = parseManifest(absRoot);

  // In a monorepo the root manifest usually holds only the build tooling, so
  // detecting from it alone reports "no frameworks" for a workspace whose
  // packages are full of them. Merge the members' dependencies in.
  const manifest = mergeWorkspaceManifests(absRoot, rootManifest);

  // Detect frameworks from dependencies and config files
  const frameworks = detectFrameworks(manifest, absRoot);

  // Analyze structure
  const structure = analyzeStructure(absRoot);

  // Determine package manager
  const packageManager = detectPackageManager(absRoot, manifest);

  // Detect build tool, test framework, linter
  const buildTool = detectBuildTool(absRoot, manifest);
  const testFramework = frameworks.find(f =>
    ['Vitest', 'Jest', 'Playwright', 'Cypress'].includes(f.name)
  )?.name;
  const linter = detectLinter(absRoot, manifest);
  const formatter = detectFormatter(absRoot, manifest);

  return {
    rootDir: absRoot,
    name: manifest.name || basename(absRoot),
    languages,
    frameworks,
    packageManager,
    buildTool,
    testFramework,
    linter,
    formatter,
    structure,
    dependencies: {
      production: Object.keys(manifest.dependencies || {}),
      development: Object.keys(manifest.devDependencies || {}),
    },
  };
}

function resolvePath(p: string): string {
  return resolve(p);
}

/** Every file extension claimed by at least one language detector. */
const SOURCE_EXTENSIONS = new Set(LANGUAGE_DETECTORS.flatMap(d => d.extensions));

async function detectLanguages(rootDir: string): Promise<Language[]> {
  const fileCounts: Record<string, { count: number; files: string[] }> = {};
  // Only source files count towards the denominator — READMEs, lockfiles and
  // images would otherwise dilute every language's share of the codebase.
  let totalSourceFiles = 0;

  function walk(dir: string, depth = 0) {
    if (depth > 5) return; // Limit depth
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return; // unreadable directory
    }
    for (const entry of entries) {
      const fullPath = join(dir, entry);
      try {
        const stat = statSync(fullPath);
        if (stat.isDirectory()) {
          // Ignore lists only apply to directories: a *file* named `bin` or
          // `env` is still worth counting.
          if (IGNORED_DIRS.has(entry)) continue;
          walk(fullPath, depth + 1);
        } else {
          // `extname` handles multi-dot names (`app.test.ts` → `.ts`) and
          // dotfiles (`.gitignore` → ``), which naive splitting does not.
          const ext = extname(entry).toLowerCase();
          if (!ext) continue;
          if (!fileCounts[ext]) fileCounts[ext] = { count: 0, files: [] };
          fileCounts[ext].count++;
          fileCounts[ext].files.push(relative(rootDir, fullPath));
          if (SOURCE_EXTENSIONS.has(ext)) totalSourceFiles++;
        }
      } catch {
        /* skip unreadable entry */
      }
    }
  }

  walk(rootDir);

  const languages: Language[] = [];
  for (const detector of LANGUAGE_DETECTORS) {
    let count = 0;
    const files: string[] = [];
    for (const ext of detector.extensions) {
      if (fileCounts[ext]) {
        count += fileCounts[ext].count;
        files.push(...fileCounts[ext].files);
      }
    }
    // A manifest file proves the language is in use even with zero source files
    // found within the depth limit, but it should not inflate the file share.
    const hasManifest = detector.manifestFiles.some(mf => existsSync(join(rootDir, mf)));
    if (count === 0 && !hasManifest) continue;

    const share = totalSourceFiles > 0 ? count / totalSourceFiles : 0;
    languages.push({
      name: detector.name,
      files: files.slice(0, 20), // Limit to first 20 files
      fileCount: count,
      share,
      // Detection confidence: a manifest is strong evidence on its own, and a
      // language holding a meaningful share of files is too.
      confidence: Math.min(1, Math.max(hasManifest ? 0.9 : 0, share * 2)),
    });
  }

  return languages.sort((a, b) => b.share - a.share || b.confidence - a.confidence);
}

interface Manifest {
  name?: string;
  version?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
  [key: string]: unknown;
}

function parseManifest(rootDir: string): Manifest {
  const manifest: Manifest = {};

  // Try package.json first
  const pkgPath = join(rootDir, 'package.json');
  if (existsSync(pkgPath)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(pkgPath, 'utf-8'));
      // A package.json containing `null`, `[]` or a bare string is valid JSON
      // but not a usable manifest — fall through rather than returning it.
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Manifest;
      }
    } catch {
      /* malformed package.json — fall back to directory name */
    }
    manifest.name = basename(rootDir);
    return manifest;
  }

  // Try pyproject.toml
  const pyprojectPath = join(rootDir, 'pyproject.toml');
  if (existsSync(pyprojectPath)) {
    manifest.name = basename(rootDir);
  }

  // Try Cargo.toml
  const cargoPath = join(rootDir, 'Cargo.toml');
  if (existsSync(cargoPath)) {
    manifest.name = basename(rootDir);
  }

  // Try go.mod
  const goPath = join(rootDir, 'go.mod');
  if (existsSync(goPath)) {
    manifest.name = basename(rootDir);
  }

  return manifest;
}

/**
 * Workspace globs declared by pnpm-workspace.yaml or a `workspaces` field.
 * Only the common single-`*` directory form is understood — enough for
 * `packages/*` layouts without pulling in a glob dependency.
 */
function workspaceGlobs(rootDir: string, manifest: Manifest): string[] {
  const globs: string[] = [];

  const declared = manifest.workspaces;
  if (Array.isArray(declared)) {
    globs.push(...declared.filter((g): g is string => typeof g === 'string'));
  } else if (
    declared &&
    typeof declared === 'object' &&
    Array.isArray((declared as { packages?: unknown }).packages)
  ) {
    globs.push(
      ...((declared as { packages: unknown[] }).packages.filter(
        g => typeof g === 'string'
      ) as string[])
    );
  }

  const wsPath = join(rootDir, 'pnpm-workspace.yaml');
  if (existsSync(wsPath)) {
    try {
      // A minimal reader for the `packages:` list — a YAML parser would be a
      // new runtime dependency for two lines of config.
      let inPackages = false;
      for (const raw of readFileSync(wsPath, 'utf-8').split('\n')) {
        const line = raw.replace(/#.*$/, '').trimEnd();
        if (/^packages:\s*$/.test(line)) {
          inPackages = true;
          continue;
        }
        if (inPackages) {
          const item = /^\s*-\s*['"]?([^'"]+?)['"]?\s*$/.exec(line);
          if (item) globs.push(item[1]);
          else if (line.trim() !== '') inPackages = false;
        }
      }
    } catch {
      /* unreadable — treat as a single-package repo */
    }
  }

  return [...new Set(globs)];
}

/** Root manifest plus the dependencies of every workspace member. */
function mergeWorkspaceManifests(rootDir: string, root: Manifest): Manifest {
  const globs = workspaceGlobs(rootDir, root);
  if (globs.length === 0) return root;

  const merged: Manifest = {
    ...root,
    dependencies: { ...root.dependencies },
    devDependencies: { ...root.devDependencies },
    scripts: { ...root.scripts },
  };

  for (const glob of globs) {
    // Support `dir/*` and a literal directory path; anything else is skipped.
    const starIndex = glob.indexOf('*');
    const memberDirs: string[] = [];
    if (starIndex === -1) {
      memberDirs.push(join(rootDir, glob));
    } else {
      const parent = join(rootDir, glob.slice(0, starIndex));
      for (const entry of safeReaddir(parent)) {
        if (isDirectory(join(parent, entry))) memberDirs.push(join(parent, entry));
      }
    }

    for (const dir of memberDirs) {
      const member = parseManifest(dir);
      // Workspace links (`workspace:*`) point at sibling packages, not real
      // third-party deps, so they must not register as frameworks.
      for (const [name, version] of Object.entries(member.dependencies || {})) {
        if (!String(version).startsWith('workspace:')) merged.dependencies![name] ??= version;
      }
      for (const [name, version] of Object.entries(member.devDependencies || {})) {
        if (!String(version).startsWith('workspace:')) merged.devDependencies![name] ??= version;
      }
      for (const [name, script] of Object.entries(member.scripts || {})) {
        merged.scripts![name] ??= script;
      }
    }
  }

  return merged;
}

function detectFrameworks(manifest: Manifest, rootDir?: string): Framework[] {
  const frameworks: Framework[] = [];
  const allDeps: Record<string, string> = { ...manifest.dependencies, ...manifest.devDependencies };

  for (const detector of FRAMEWORK_DETECTORS) {
    // `deps` is a list of packages that each *indicate* the framework, not a
    // set that must all be present: React is React whether or not `react-dom`
    // is installed, and Prisma ships as `prisma` and/or `@prisma/client`.
    const matchedDep = detector.deps.find(d => allDeps[d]);
    const matchedFile = rootDir
      ? detector.files?.find(f => existsSync(join(rootDir, f)))
      : undefined;
    if (!matchedDep && !matchedFile) continue;

    frameworks.push({
      name: detector.name,
      type: detector.type,
      version: matchedDep ? normalizeVersion(allDeps[matchedDep]) : undefined,
      confidence: detector.priority / 100,
    });
  }

  // Sort by confidence descending
  return frameworks.sort((a, b) => b.confidence - a.confidence);
}

/** Strip range operators from a semver range so `^18.3.0` reads as `18.3.0`. */
function normalizeVersion(range: string | undefined): string | undefined {
  if (!range) return undefined;
  const match = /(\d+(?:\.\d+)*(?:-[\w.]+)?)/.exec(range);
  return match ? match[1] : undefined;
}

/** `readdirSync` that yields an empty list instead of throwing. */
function safeReaddir(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** `statSync(p).isDirectory()` that answers `false` instead of throwing. */
function isDirectory(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function analyzeStructure(rootDir: string): ProjectStructure {
  const entries = safeReaddir(rootDir).filter(e => !IGNORED_DIRS.has(e));

  const topLevelDirs: string[] = [];
  const sourceDirs: string[] = [];

  for (const entry of entries) {
    if (isDirectory(join(rootDir, entry))) {
      topLevelDirs.push(entry);
    }
  }

  // Check for common source directories. Paths are recorded relative to the
  // project root — a bare `components` would be ambiguous once more than one
  // source root exists (`src/components` vs `app/components`).
  for (const srcDir of ['src', 'app', 'lib', 'source', 'server', 'client']) {
    const srcPath = join(rootDir, srcDir);
    if (!isDirectory(srcPath)) continue;
    for (const entry of safeReaddir(srcPath)) {
      if (IGNORED_DIRS.has(entry)) continue;
      if (isDirectory(join(srcPath, entry))) {
        sourceDirs.push(`${srcDir}/${entry}`);
      }
    }
  }

  return {
    hasSrcDir: existsSync(join(rootDir, 'src')) || existsSync(join(rootDir, 'app')),
    hasTestsDir: topLevelDirs.some(d => d.startsWith('test') || d.startsWith('__test')),
    hasDocsDir: topLevelDirs.includes('docs'),
    hasCiConfig:
      existsSync(join(rootDir, '.github')) || existsSync(join(rootDir, '.gitlab-ci.yml')),
    hasDockerConfig:
      existsSync(join(rootDir, 'Dockerfile')) || existsSync(join(rootDir, 'docker-compose.yml')),
    topLevelDirs,
    sourceDirs,
  };
}

function detectPackageManager(
  rootDir: string,
  manifest: Manifest
): 'npm' | 'pnpm' | 'yarn' | 'bun' | undefined {
  // A `packageManager` field is an explicit declaration and outranks lockfiles.
  const declared = typeof manifest.packageManager === 'string' ? manifest.packageManager : '';
  for (const pm of ['pnpm', 'yarn', 'bun', 'npm'] as const) {
    if (declared.startsWith(`${pm}@`)) return pm;
  }

  if (existsSync(join(rootDir, 'pnpm-lock.yaml'))) return 'pnpm';
  // Bun wrote a binary `bun.lockb` before v1.2 and a text `bun.lock` after.
  if (existsSync(join(rootDir, 'bun.lock')) || existsSync(join(rootDir, 'bun.lockb'))) return 'bun';
  if (existsSync(join(rootDir, 'yarn.lock'))) return 'yarn';
  if (existsSync(join(rootDir, 'package-lock.json'))) return 'npm';
  return undefined;
}

function detectBuildTool(rootDir: string, manifest: Manifest): string | undefined {
  const scripts = manifest.scripts || {};
  const scriptValues = Object.values(scripts).join(' ');

  if (scriptValues.includes('vite')) return 'Vite';
  if (scriptValues.includes('webpack')) return 'Webpack';
  if (scriptValues.includes('esbuild')) return 'esbuild';
  if (scriptValues.includes('tsup')) return 'tsup';
  if (scriptValues.includes('tsc') || scriptValues.includes('ts-node')) return 'TypeScript';
  if (scriptValues.includes('rollup')) return 'Rollup';
  if (scriptValues.includes('parcel')) return 'Parcel';
  if (scriptValues.includes('turbopack')) return 'Turbopack';
  if (scriptValues.includes('turbo')) return 'Turborepo';

  const deps = dependencyNames(manifest);
  if (deps.has('next')) return 'Next.js';
  if (deps.has('vite')) return 'Vite';
  if (deps.has('turbo')) return 'Turborepo';
  if (deps.has('tsup')) return 'tsup';
  if (deps.has('typescript') || existsSync(join(rootDir, 'tsconfig.json'))) return 'TypeScript';

  return undefined;
}

function detectLinter(rootDir: string, manifest: Manifest): string | undefined {
  const files = safeReaddir(rootDir);
  const deps = dependencyNames(manifest);
  for (const file of files) {
    // Flat config (`eslint.config.js`) has no leading dot, so match both forms.
    if (file.startsWith('.eslint') || file.startsWith('eslint.config.')) return 'ESLint';
    if (file.startsWith('.biome') || file.startsWith('biome.json')) return 'Biome';
    if (file.startsWith('.oxlint') || file.startsWith('oxlint')) return 'oxlint';
    if (file === '.pylintrc' || file === 'pylintrc') return 'Pylint';
    if (file === '.flake8' || file === 'setup.cfg') return 'Flake8';
    if (file === 'ruff.toml' || file === '.ruff.toml') return 'Ruff';
    if (file === '.golangci.yml' || file === '.golangci.yaml') return 'golangci-lint';
  }
  // Config can also live inside package.json, so fall back to the dependency list.
  if (deps.has('eslint')) return 'ESLint';
  if (deps.has('@biomejs/biome')) return 'Biome';
  if (deps.has('oxlint')) return 'oxlint';
  return undefined;
}

function detectFormatter(rootDir: string, manifest: Manifest): string | undefined {
  const files = safeReaddir(rootDir);
  const deps = dependencyNames(manifest);
  for (const file of files) {
    if (file.startsWith('.prettier') || file.startsWith('prettier.config.')) return 'Prettier';
    if (file.startsWith('.biome') || file.startsWith('biome.json')) return 'Biome';
    if (file === 'rustfmt.toml' || file === '.rustfmt.toml') return 'rustfmt';
    if (file === '.gofmt') return 'gofmt';
  }
  if (deps.has('prettier')) return 'Prettier';
  if (deps.has('@biomejs/biome')) return 'Biome';
  return undefined;
}

/** Names of every declared dependency, production and development. */
function dependencyNames(manifest: Manifest): Set<string> {
  return new Set([
    ...Object.keys(manifest.dependencies || {}),
    ...Object.keys(manifest.devDependencies || {}),
  ]);
}
