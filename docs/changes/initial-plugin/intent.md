---
type: Change Intent
title: Initial boundary-edit plugin
description: Port the Pi boundary_edit and boundary_read tools into one plugin that Claude Code, Antigravity, Codex, omp, and OpenCode load through a bundled stdio MCP server.
---

# Intent: initial boundary-edit plugin

## Problem

`boundary_edit` and `boundary_read` exist only as a Pi extension in `pi-tools` (`extensions/boundary-edit/`). They let an agent replace, delete, or read a region of a file by naming literal text at its two ends instead of reproducing the old content. Agents in other harnesses cannot use them, and each harness loads plugins and tools differently.

## Desired outcome

This repository is an installable plugin named `boundary-edit`. After installing it by each harness's documented route, an agent in Claude Code, Antigravity, Codex, omp, or OpenCode can call `boundary_edit` and `boundary_read` with the behavior the Pi extension has today, adjusted only as listed under [Behavior differences](#behavior-differences-from-the-pi-extension).

The behavior reference is the "Boundary editing" section of the `pi-tools` README together with the extension's tests. This repository's `README.md` becomes the owner of user-facing behavior once written.

## Agreed decisions

The operator settled these on 2026-11-29; they are requirements, not proposals.

1. One shared core and one bundled stdio MCP server serve all five harnesses. No harness gets a native tool implementation.
2. The repository is packaged as a plugin shaped like `agentic-skills`: the same five harnesses and the same marketplace manifests.
3. OpenCode has no declarative MCP manifest for plugins, so it gets a small plugin module that registers the local server through `ctx.mcp.transform`.
4. Sources are TypeScript. The server ships as a committed JavaScript bundle, with a check that fails when the bundle is stale.
5. The MCP stdio protocol is implemented in this repository, without the MCP SDK.
6. A relative `path` is resolved against the workspace when the server can determine one. When it cannot, the call fails and asks for an absolute path.
7. Under Codex, `boundary_edit` refuses to write when the permission profile Codex passes does not allow it.
8. The `diff` package is bundled so edit results keep their diff. That diff is the line-numbered form the Pi extension shows the model today (`+2 new`), not a unified patch; the operator's decision was phrased as "unified", which described the source inaccurately.

Accepted cost: results are plain text in every harness. There is no native diff rendering.

## Scope and constraints

In scope: the ported core and its tests, the MCP server, the committed bundle and its drift check, the per-harness manifests and the OpenCode module, the package manifest, README, license, and the repository gate.

Constraints that follow from the harness spike (facts are in [the harness-loading topic](../../topics/harness-loading.md)):

- Installing and running must work from committed files with no runtime dependency to install. OpenCode installs packages under `node_modules`, where Node does not strip TypeScript types, so every file a harness executes is plain JavaScript.
- Every harness starts the server as `node`, so Node 20 or newer on `PATH` is the one prerequisite.
- The server never uses its working directory: three harnesses start it in the plugin directory. The workspace comes from MCP roots, or under Codex from tool-call metadata.
- Codex does not namespace plugin server names, so the server name must be distinctive on its own.
- The server must answer unknown requests with a JSON-RPC "method not found" error, because Antigravity and OpenCode probe with `server/discover` before `initialize`.

Non-goals: native tool adapters, a diff UI, coordination with a harness's own edit tools, remote or sandboxed file systems, publishing to npm or pushing to a remote, and any change to the Pi extension.

## Behavior differences from the Pi extension

- **Workspace resolution.** `~/` and a leading `@` are still accepted. A relative path resolves against Codex's `sandboxCwd` for that call when present, otherwise against the single MCP root the client reports. With several roots or none, a relative path is an error that asks for an absolute path. This is the session's workspace root: unlike Pi's per-call working directory, it does not follow an agent into a subdirectory or another worktree, so the tool description says so and a result for a relative path shows the resolved absolute path.
- **Roots.** The server asks the client for its roots when a call first needs them, reuses the answer until the client announces a change, and treats a client that does not answer within a few seconds as reporting none.
- **Input validation.** The server validates arguments against the published input schemas itself. Invalid arguments are a tool error listing each problem; an unknown tool name is a protocol error.
- **Errors.** Failures are tool results with `isError: true` and the same diagnostic text, instead of thrown errors. A read with any invalid range is flagged as an error and still carries the successful ranges, as today.
- **Results.** Only the text is returned: the summary and the line-numbered diff. Pi's structured `details`, including its unified patch, are dropped.
- **Cancellation.** A started call runs to completion; cancellation notices are ignored. Calls are local and short, and a write is never abandoned midway.
- **Concurrency.** Calls of either tool for the same file, including through symlink aliases, run one at a time within one server process, and an edit holds its turn until its write settles. Pi's queue shared with native `edit`/`write` has no equivalent, so other tools and processes are not covered; the README says so.
- **Codex write refusal.** When a call carries a Codex permission profile whose file-system policy is `restricted`, `boundary_edit` proceeds only if the most specific entry covering the target grants `write`, and otherwise fails before reading the file. Target and entry paths are compared after resolving symlinks. Longer paths are more specific; on a tie the entry without write access wins; entries the server cannot place (unknown kinds) are ignored; any access other than `write` denies. A call without a profile, or with one that is not `restricted`, is not limited by this check.
- **Tool annotations.** `boundary_read` is marked read-only, which lets Codex run it without an approval prompt. `boundary_edit` is not, so Codex prompts for it interactively and refuses it in non-interactive runs. In a read-only Codex session the write refusal therefore overrides an approval the operator just gave.
- **Tool guidance.** Pi's `promptSnippet` and `promptGuidelines` have no MCP counterpart. Their content moves into the tool descriptions and the server's `instructions`. Truncation notices no longer name Pi's `read` tool.

## Success criteria

- The core's tests (`replace-range`, `feedback`) carry over unchanged and pass. The Pi adapter's file-level tests are rewritten against text results; its tests of `details`, terminal rendering, and cancellation have no counterpart.
- A test drives the committed bundle over stdio through an unknown request, `initialize`, `tools/list`, and both tools, including workspace resolution and the Codex refusal.
- The repository gate fails when the committed bundle is stale or the per-harness server declarations disagree with each other, and runs the Claude Code and Antigravity plugin validators as `agentic-skills` does.
- `npm pack --dry-run` contains everything a harness needs and no build tooling.
- Per harness, the working copy is loaded by a route that cannot reach other sessions, and the report states which of these was observed: the server connected and listed both tools; a model called `boundary_read`; a model called `boundary_edit`. "Connected and listed" is reported as such, not as the outcome.

What this change does not by itself establish: the plugin-install route in Codex, Antigravity, and OpenCode exercises the committed manifests, the `files` list, and the `node_modules` install, and it writes to the operator's live harness configuration. The spike observed those routes with a throwaway plugin of the same shape. Repeating them with the real plugin waits for the operator's go-ahead, as [AGENTS.md](../../../AGENTS.md) requires.

## Assumptions and open questions

- **Not observed:** Codex's profile for unrestricted access. Read-only and workspace-write were observed; a probe in full-access mode was declined by the session's permission policy. If that profile is not `restricted`, or is `restricted` with a broad write entry, the check behaves correctly. A future shape the check does not recognize would disable it silently rather than block edits.
- **Not isolated:** the server declares both `codex/sandbox-state` and `codex/sandbox-state-meta` and reads either key; which declaration produces which key was not separated.
- **Unverified:** how OpenCode presents MCP tools to the model. Its "Code Mode" is on by default and model calls were blocked by account limits during the spike. The module registers the server with Code Mode off so the tools are direct calls; revisit if that proves wrong.
- **Unverified:** model-driven calls in omp, Antigravity, and OpenCode, for the same account reasons, and whether each harness shows the server's `instructions` to the model.
- **Proposed, operator may override:** following `agentic-skills`, license `AGPL-3.0-only`, development dependencies as `"*"` with no lockfile, and a gate of TypeScript type checking plus Vitest. esbuild is added to produce the bundle; `esbuild` and `diff` are pinned to exact versions because they determine the committed bundle's bytes.
