# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] — 2026-07-25

First tagged release. The packages `@contextpilot/core` and `@contextpilot/cli`
are published from this tag.

### Added

- `ctx init` — scan a project and generate `CLAUDE.md` and `.cursorrules`
- `ctx analyze` — score existing context files, with `--fix` to scaffold missing sections
- `ctx watch` — regenerate context as the project changes
- `ctx dashboard` — local web dashboard
- `ctx demo` — run ContextPilot against a project and report what it found
- Five built-in templates: `react-spa`, `nextjs-app`, `node-api`, `python-api`, `typescript-lib`
- Workspace-aware scanning: member manifests declared by `pnpm-workspace.yaml` or a
  `workspaces` field are merged in, with `workspace:*` links excluded
- Test suite covering the scanner, analyzer, generator, templates and CLI

### Fixed

Defects found and fixed before this release ([#1](https://github.com/namangoyal3/contextpilot/pull/1)):

- **CI had never passed.** `pnpm/action-setup` was given both a `version` input and a
  `packageManager` field, which aborts the action. The self-test used `npm link`, which
  cannot resolve `workspace:*` dependencies. Tests ran under `continue-on-error`.
- **`ctx init` wrote no files.** `--no-claude`/`--no-cursor` were declared with an explicit
  `false` default, inverting the negated flags — the command reported success and created
  nothing. The same mistake disabled `watch --initial` and `dashboard --open`.
- **Directory traversal in the dashboard server.** `join(distDir, req.url)` had no
  containment check, so `GET /../../etc/passwd` returned it. Paths are now decoded,
  rejected on `..` segments and confined to the served directory; the server binds to
  loopback only.
- Framework detection required *every* listed package, so React went undetected without
  `react-dom` and Prisma without both of its packages.
- File extensions were parsed by splitting on the first dot, so `app.test.ts` counted as
  no language.
- The analyzer matched loose keywords against the whole document, scoring every markdown
  file 100/100.
- `.cursorrules` was a byte-for-byte copy of `CLAUDE.md`.
- `detectContextFiles` returned `.cursor/rules/` as a file, making the analyzer throw `EISDIR`.
- Template substitution built a regex per variable name and used string replacement, so a
  `$&` in a value or a metacharacter in a name corrupted the output.
- Generated output used `toLocaleDateString`, making it machine-dependent.
- `--json` interleaved log lines with the payload, so the output was never parseable.
- `analyze --fix` was accepted and documented but did nothing.
- Failures exited 0 instead of signalling an error.

### Changed

- `init` and `watch` no longer overwrite existing context files without `--force`.
  Watch mode previously erased hand-edits on every save.

[0.1.0]: https://github.com/namangoyal3/contextpilot/releases/tag/v0.1.0
