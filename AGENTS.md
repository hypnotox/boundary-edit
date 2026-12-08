# Agent guide

`boundary-edit` is a harness-agnostic plugin that provides the content-anchored `boundary_edit` and `boundary_read` file tools to Claude Code, Antigravity, Codex, omp, and OpenCode. It is a pre-release TypeScript package; [README.md](README.md) owns user-facing behavior. Own ongoing correctness, portability across the five harnesses, and contributor guidance as well as the immediate change.

## Repository rules

- All five harnesses use one shared core and one bundled stdio MCP server. Per-harness files only register that server with the harness (manifests, and a small registration module where a harness has no declarative manifest); do not implement the tools natively for any harness.
- Installing and running the plugin in any harness must work from committed files alone: no runtime dependencies to install and nothing to generate or build on the user's machine. Generated files that ship are committed: edit `src/` and run `npm run bundle` rather than editing `server/boundary-edit.mjs`.
- Verify harness loading only with isolated or project-local harness configuration. Do not install any plugin, the working copy or a throwaway spike, into anyone's live harness setup unless asked: a global install can load into every open session of that harness.
- Never commit credentials, tokens, session data, or machine-specific absolute paths.
- Docs describe how a harness behaves in general, including version requirements and what is not established. Do not record anyone's local setup, which versions someone has installed, or individual installs and test runs.
- Preserve unrelated work. Use Conventional Commits with one concern per commit, through ordinary local `git commit` with the existing Git identity and signing configuration.

## Workflow

This repository uses the AWF workflow skills (or `./awf docs <page>` when native skills are unavailable): at the start of work, run `./awf resolve` for the paths you work on and read every returned topic; load applicable `awf-*` skills as work enters their scope—including `awf-completion` for every change to tracked files, even small fixes. When authoring Markdown under `docs/`, follow `./awf docs knowledge`.

Use installed `agentic-*` skills according to their descriptions for shared engineering methods; that doctrine stays at its [canonical source](https://github.com/hypnotox/agentic-skills) and is not duplicated here.

Edit `AGENTS.md` and `CLAUDE.md` directly; they are author-owned (`./awf docs agents`).

## Commands and gates

- `npm install`: development dependencies only; there is no lockfile. Development needs Node 22.18 or newer.
- `npm run bundle`: regenerate the committed server bundle after changing `src/`.
- Release: bump `version` in `package.json` and `plugin.json` together, run `npm run bundle` (the bundle embeds the version), commit, and tag `v<version>`; omp users get updates only through a version bump (`docs/topics/harness-loading.md`).
- `npm run check`: `check:ci` (formatting, lint, types, dead code, bundle freshness, tests) plus the Claude Code and Antigravity plugin validators (both CLIs must be installed). `npm run format` applies formatting and import order. Use `npx vitest run <file>` for narrow feedback while editing.
- `./awf render && ./awf check`: refresh the fixed AWF skills and launch infrastructure, then validate the `docs/` knowledge bundle, topic selectors, and generated outputs. Rendering never rewrites agent guides or topics.

Before committing, review the full diff, stage the complete change, then run `npm run check` and `./awf check`. AWF checks the working tree, not an isolated staged snapshot.

## References

- [README.md](README.md): behavior, installation per harness, and limitations.
- `docs/topics/`: current path-routed project knowledge.
- `docs/decisions/`: enduring decision records.
- `docs/changes/` and `docs/plans/`: working definitions and plans for changes in progress.
