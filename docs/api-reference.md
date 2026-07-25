# 📚 ContextPilot API Reference

## CLI Commands

### `ctx init [path]`

Generate AI context files for your project.

By default both `CLAUDE.md` and `.cursorrules` are generated. Existing files are
left alone unless `--force` is given.

| Option | Description | Default |
|--------|-------------|---------|
| `-t, --template <id>` | Template ID (e.g., `react-spa`, `nextjs-app`) | auto-generate |
| `--no-claude` | Skip CLAUDE.md generation | generated |
| `--no-cursor` | Skip .cursorrules generation | generated |
| `--all` | Generate for all supported tools | false |
| `-f, --force` | Overwrite existing context files | false |
| `--dry-run` | Preview without writing files | false |
| `--json` | Emit a JSON report on stdout and nothing else | false |

An unknown `--template` id is an error, and the exit code is non-zero if any
file could not be written.

### `ctx analyze [path]`

Analyze existing context files for quality.

| Option | Description | Default |
|--------|-------------|---------|
| `--json` | Emit a single JSON document on stdout and nothing else | false |
| `--fix` | Append stub sections for uncovered areas | false |

`--fix` only ever appends: it adds a heading and a `TODO` placeholder for each
missing section and never rewrites content you wrote. Running it twice makes no
further changes.

### `ctx watch [path]`

Watch project for changes and auto-update context.

| Option | Description | Default |
|--------|-------------|---------|
| `--debounce <ms>` | Debounce time in milliseconds | 2000 |
| `--no-initial` | Skip initial generation | runs initially |
| `-f, --force` | Overwrite hand-edited context files | false |

Watch mode rewrites only files ContextPilot generated. A context file you have
edited by hand is left alone unless `--force` is given.

### `ctx dashboard`

Launch the web dashboard. The server binds to `127.0.0.1` only.

| Option | Description | Default |
|--------|-------------|---------|
| `-p, --port <port>` | Dashboard port | 4040 |
| `--no-open` | Don't open browser | opens browser |

### `ctx demo [path]`

Run ContextPilot against a project (the ContextPilot checkout by default) and
print what it found.

| Option | Description | Default |
|--------|-------------|---------|
| `-o, --output <path>` | Output directory for demo artifacts | `demo-output` |
| `--dry-run` | Show output without writing files | false |

## Core Package

### `scanProject(rootDir: string): Promise<DetectedProject>`

Scans a project directory and detects:
- Languages (TypeScript, Python, Go, etc.)
- Frameworks (React, Next.js, Express, etc.)
- Build tools, test frameworks, linters
- Directory structure
- Package manager

### `generateContext(project: DetectedProject): GeneratedContext`

Generates optimized context content:
- `claudeMd` — Full CLAUDE.md content (markdown document)
- `cursorRules` — Full .cursorrules content (flat imperative rules, not a copy
  of `claudeMd`)
- `coverageScore` — Quality score (0-100)
- `suggestions` — Improvement suggestions
- `sections` — Individual context sections

Output is deterministic apart from the generation date, which is rendered as an
ISO `YYYY-MM-DD` string so regenerating on another machine produces no diff.

### `analyzeContextFile(filePath: string): ContextAnalysis`

Analyzes an existing context file:
- Completeness score
- Coverage per section type
- Readability score
- Actionable suggestions

### `TemplateEngine`

Built-in template system:
- `get(id)` — Get template by ID
- `getAll()` — List every registered template
- `findMatching(frameworks)` / `findBestMatch(frameworks)` — Auto-match templates
- `applyTemplate(template, variables)` — Fill template variables. Throws if a
  template's `requiredVariables` are not all supplied; unknown `{{placeholders}}`
  are left intact.
- `register(template)` — Add a custom template

## Templates

| ID | Name | Targets |
|----|------|---------|
| `react-spa` | React SPA | React, Vite, TypeScript |
| `nextjs-app` | Next.js App Router | Next.js, React, TypeScript |
| `node-api` | Node.js API Server | Express, Fastify, NestJS |
| `python-api` | Python API Server | FastAPI, Flask, Django |
| `typescript-lib` | TypeScript Library | TypeScript |
