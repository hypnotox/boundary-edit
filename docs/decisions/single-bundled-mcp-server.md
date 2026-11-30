---
type: Architecture Decision
title: One bundled MCP server for every harness
description: Why all five harnesses get the tools from a single committed stdio MCP server with its own protocol implementation, instead of per-harness adapters or an SDK.
decision_status: active
status: stable
---

# Decision: one bundled MCP server for every harness

## Decision

The `boundary_edit` and `boundary_read` tools are implemented once, in a shared TypeScript core, and reach Claude Code, Antigravity, Codex, omp, and OpenCode through one stdio MCP server. Per-harness files only tell a harness how to start that server.

The server ships as a single committed JavaScript bundle built from the sources, with a gate check that fails when the bundle is stale. It implements the MCP stdio protocol itself and has no runtime dependencies. The `diff` package is compiled into the bundle.

The operator decided this on 2026-11-29. The implementation was verified in all five harnesses to the extent recorded in [harness loading](../topics/harness-loading.md).

## Why

**One server rather than native adapters.** Each harness has a different tool API, and three of the five have none that a plugin can use without their own runtime. MCP is the one mechanism all five load from a plugin. A single implementation keeps behavior identical everywhere and makes each additional harness a matter of a declaration file.

**A committed bundle rather than source or an install step.** Harnesses copy or clone the plugin and run what they find. OpenCode installs it under `node_modules`, where Node refuses to strip TypeScript types, so TypeScript sources cannot be the entry point. Requiring `npm install` or a build on the user's machine would break the marketplace install routes, which run no such step. Committing the build output satisfies both; the drift check keeps it honest.

**One output file rather than a tree.** The bundle is build output that nobody edits, so splitting it would not make the code easier to read; `src/` carries that structure. A tree would add stale-file detection, a longer packed file list, and a separately shipped copy of `diff`. `.gitattributes` marks the file as generated so GitHub collapses its diffs.

**Its own protocol implementation rather than the MCP SDK.** The server needs a small, fixed part of the protocol: lifecycle, tool listing and calls, and one client request for roots. Implementing that directly keeps the committed file small and reviewable and avoids bundling a large dependency into every install. Before the decision, a throwaway spike with the same approach connected and listed its tools in all five harnesses, and served model-driven calls in Claude Code and Codex.

## Accepted costs

- Results are plain text everywhere. No harness renders a native diff for an MCP tool.
- The server has no shared queue with a harness's own edit tools, which the Pi extension had.
- Protocol changes must be followed by hand. The observed case is clients probing with `server/discover` before `initialize`; answering unknown requests with "method not found" keeps them working.
- `diff` and `esbuild` are pinned to exact versions, because they determine the committed bytes, while other development dependencies float, apart from the `@types/node` major version, which follows the oldest supported Node.

## Revisit when

A harness stops accepting a stdio server from a plugin, or a needed protocol feature makes the hand-written implementation larger than the SDK it avoids.
