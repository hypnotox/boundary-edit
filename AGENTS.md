# Agent guide

`boundary-edit` is a harness-agnostic plugin that provides the content-anchored `boundary_edit` and `boundary_read` file tools to Claude Code, Antigravity, Codex, omp, and OpenCode. It is a pre-release TypeScript package under initial construction. Own ongoing correctness, portability across the five harnesses, and contributor guidance as well as the immediate change.

## Repository rules

- All five harnesses use one shared core and one bundled stdio MCP server. Per-harness files only register that server with the harness (manifests, and a small registration module where a harness has no declarative manifest); do not implement the tools natively for any harness.
- Installing and running the plugin in any harness must work from committed files alone: no runtime dependencies to install and nothing to generate or build on the user's machine. Generated files that ship are committed; edit their sources and regenerate rather than editing the output.
- Verify harness loading only with isolated or project-local harness configuration. Do not install the working copy into the operator's live harness setup unless asked: a global install can load into every open session of that harness.
- Never commit credentials, tokens, session data, or machine-specific absolute paths.
- Preserve unrelated work. Use Conventional Commits with one concern per commit, through ordinary local `git commit` with the existing Git identity and signing configuration.

## Workflow

This repository uses the AWF workflow skills (also readable as `./awf docs <page>`): at the start of work, run `./awf resolve` for the paths you will change and read every returned topic; load applicable `awf-*` skills as work enters their scope, including `awf-completion` for every change to tracked files, even small fixes. When authoring Markdown under `docs/`, follow `./awf docs knowledge`.

Use installed `agentic-*` skills according to their descriptions for shared engineering methods; that doctrine stays at its [canonical source](https://github.com/hypnotox/agentic-skills) and is not duplicated here.

Edit `AGENTS.md` and `CLAUDE.md` directly; they are author-owned (`./awf docs agents`). Keep this guide current as the package gains commands, gates, and reference documents.

## Commands and gates

- `./awf render && ./awf check`: refresh the fixed AWF skills and launch infrastructure, then validate the `docs/` knowledge bundle, topic selectors, and generated outputs. Rendering never rewrites agent guides or topics.

Before committing, review the full diff, stage the complete change, then run `./awf check`. AWF checks the working tree, not an isolated staged snapshot.

## References

- `docs/topics/`: current path-routed project knowledge.
- `docs/decisions/`: enduring decision records.
- `docs/changes/` and `docs/plans/`: working definitions and plans for changes in progress.
