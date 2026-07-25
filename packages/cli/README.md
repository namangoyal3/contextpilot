# @contextpilot/cli

> CLI for **ContextPilot** — generate, analyze and maintain AI context files
> (`CLAUDE.md`, `.cursorrules`) for your project.

Part of the [ContextPilot](https://github.com/namangoyal3/contextpilot) monorepo.

## Install

```bash
npm install -g @contextpilot/cli
```

The binary is available as both `ctx` and `contextpilot`.

## Usage

```bash
ctx init         # Generate context files for the current project
ctx analyze      # Score existing context files for completeness
ctx watch        # Regenerate context as the project changes
ctx dashboard    # Launch the web dashboard (requires a repo checkout)
ctx demo         # Run ContextPilot against a project and print what it found
```

### `ctx init [path]`

Scans the project, detects the stack, and writes `CLAUDE.md` and `.cursorrules`.
Existing files are left alone unless `--force` is passed.

| Option | Description |
|--------|-------------|
| `-t, --template <id>` | Use a built-in template (`react-spa`, `nextjs-app`, `node-api`, `python-api`, `typescript-lib`) |
| `--no-claude` / `--no-cursor` | Skip one of the outputs |
| `--all` | Generate for all supported tools |
| `-f, --force` | Overwrite existing context files |
| `--dry-run` | Preview without writing |
| `--json` | Emit a JSON report on stdout and nothing else |

### `ctx analyze [path]`

| Option | Description |
|--------|-------------|
| `--json` | Emit a single JSON document on stdout and nothing else |
| `--fix` | Append stub sections for uncovered areas (append-only, idempotent) |

`--json` on either command writes only the JSON document to stdout, so it pipes
cleanly into `jq` or a file.

## Documentation

Full docs: <https://github.com/namangoyal3/contextpilot/tree/main/docs>

## License

MIT
