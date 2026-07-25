# @contextpilot/core

> Detection, analysis and generation engine behind **ContextPilot**.

Part of the [ContextPilot](https://github.com/namangoyal3/contextpilot) monorepo.
Most people want the CLI, [`@contextpilot/cli`](https://www.npmjs.com/package/@contextpilot/cli);
this package is the programmatic API.

## Install

```bash
npm install @contextpilot/core
```

## Usage

```ts
import { scanProject, generateContext, analyzeContextFile } from '@contextpilot/core';

const project = await scanProject('./my-app');
// → languages, frameworks, package manager, build tool, linter, structure

const context = generateContext(project);
console.log(context.claudeMd);      // markdown document for Claude Code
console.log(context.cursorRules);   // flat imperative rules for Cursor
console.log(context.coverageScore); // 0-100

const analysis = analyzeContextFile('./my-app/CLAUDE.md');
console.log(analysis.missingSections, analysis.completenessScore);
```

## API

| Export | Description |
|--------|-------------|
| `scanProject(rootDir)` | Detect languages, frameworks, tooling and structure. Merges workspace member manifests in a monorepo. |
| `generateContext(project)` | Produce `claudeMd`, `cursorRules`, a coverage score and suggestions. |
| `analyzeContextFile(filePath)` | Score an existing context file for completeness and readability. |
| `detectContextFiles(rootDir)` | Find known context files (`CLAUDE.md`, `.cursorrules`, `.cursor/rules/*.mdc`, `AGENTS.md`, …). |
| `TemplateEngine` | Built-in templates with `{{variable}}` substitution. |

Generated output is deterministic apart from the generation date, which is
rendered as an ISO `YYYY-MM-DD` string so regenerating on another machine
produces no diff.

## License

MIT
