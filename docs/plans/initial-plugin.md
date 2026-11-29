---
type: Implementation Plan
title: Initial boundary-edit plugin
description: Route from the empty repository to a plugin whose bundled MCP server provides boundary_edit and boundary_read in five harnesses.
---

# Plan: initial boundary-edit plugin

## Basis

The outcome, agreed decisions, behavior differences, and success criteria are in [the intent](../changes/initial-plugin/intent.md). Harness facts are in [the harness-loading topic](../topics/harness-loading.md). The code to port is `extensions/boundary-edit/` in `pi-tools`; its tests and the "Boundary editing" README section are the behavior reference.

## Implementation approach

Responsibilities are split by reason to change, with dependencies pointing inward toward the pure core:

| Module (`src/`) | Owns | Depends on |
|---|---|---|
| `replace-range.ts` | Anchor resolution and batch replacement on text. Ported unchanged. | nothing |
| `feedback.ts` | Bounded, model-facing text: previews, diagnostics, operation errors. Ported, with head truncation made local. | `replace-range` |
| `diff.ts` | The line-numbered diff shown after an edit, ported from Pi (MIT) on top of the `diff` package. | `diff` |
| `files.ts` | Path normalization (`~/`, leading `@`), strict UTF-8 reading with BOM handling, and the per-file queue. | nothing |
| `workspace.ts` | The base directory for a relative path, from what a call knows: Codex `sandboxCwd`, then MCP roots. | nothing |
| `codex.ts` | Reading Codex's call metadata: `sandboxCwd` and whether a path may be written under the permission profile. | `files` |
| `schema.ts` | A small validator for the JSON Schema subset the tool inputs use, so each input rule is stated once, in the schema the client also receives. | nothing |
| `tools.ts` | The two tool definitions (name, description, input schema, annotations) and their execution, returning text plus an error flag. | all of the above |
| `mcp.ts` | The stdio JSON-RPC server: lifecycle, capability declaration, roots requests, dispatch, "method not found". It knows nothing about boundary editing. | nothing |
| `main.ts` | Wires the tools into the server on the process streams. | `tools`, `mcp`, `codex` |

The seam between protocol and tools is a per-call context the server builds: the call's `_meta` and a way to ask the client for its roots. `tools.ts` turns that into a base directory and a write check, so protocol code holds no editing policy and tool code holds no transport state.

`scripts/build.ts` bundles `src/main.ts` and `diff` into `server/boundary-edit.mjs` with esbuild; `--check` rebuilds in memory and fails on any difference. `diff` and `esbuild` are pinned to exact versions because they determine the committed bytes; other development dependencies follow `agentic-skills` (`"*"`, no lockfile).

The three server declarations (Claude Code's, `mcp.json`, `mcp_config.json`) and `opencode/server.js` are small handwritten files. A package-shape test asserts that they name the same server and bundle path, so no generator is needed. The server is named `boundary-edit` everywhere. Claude Code's declaration goes inline in `.claude-plugin/plugin.json` if `claude --plugin-dir` accepts it there: a root `.mcp.json` would also be read as this repository's own project configuration, with the plugin variable unexpanded.

## Work sequence

1. **Package scaffold and core port.** `package.json`, `tsconfig.json`, `.gitignore`, `.npmrc`, license files; `replace-range.ts`, `feedback.ts`, `diff.ts` with their ported tests. This establishes the gate (`npm run check`) before anything depends on it.
2. **Tool layer.** `files.ts`, `workspace.ts`, `codex.ts`, `schema.ts`, `tools.ts`, with the Pi adapter's file-level tests rewritten against the tool functions, plus tests for workspace resolution, the Codex refusal rule, and input validation.
3. **Server and bundle.** `mcp.ts`, `main.ts`, `scripts/build.ts`, the committed bundle, and a test that spawns the bundle and speaks JSON-RPC over stdio. Add the bundle check to the gate.
4. **Harness packaging.** The manifests, marketplace files, the OpenCode module, the `files` list, `NOTICE` for the bundled and ported third-party code, and the package-shape test (packed contents, and running from `node_modules`). Confirm first, with `claude --plugin-dir` and `omp --plugin-dir`, that the inline Claude Code declaration yields exactly one connected server in each.
5. **Harness verification.** Load a copy of the plugin in each harness using the isolated routes in the topic. The copy's server entry is a throwaway shim outside the repository that records the launch and requests, then runs the real bundle; its logs stay outside the repository. Model-driven calls use a relative path so workspace resolution is exercised.
6. **Documentation.** `README.md` (behavior, installation per harness, limitations, what was observed per harness) and `AGENTS.md` commands and references. Update the topic with what verification settled, and give the decisions and open questions that live only in the intent a lasting home before it is retired.

Steps 1–3 are strictly ordered. Step 4 needs only the bundle path from step 3. Step 5 needs steps 3 and 4 and may send work back to them; step 6 records what it found.

## Verification

- After steps 1–3: `npm run check` (types, tests, bundle freshness) and `./awf check`.
- Step 3's stdio test is the main proof of the contract: `initialize`, an unknown request, `tools/list`, both tools on real temporary files, a relative path with and without roots, a Codex-style call that is refused, and one that is allowed.
- Step 4: the package-shape test, with `claude plugin validate .` and `agy plugin validate .` added to the gate.
- Step 5: per harness, record which of these was observed: connected and listed, a model-driven `boundary_read`, a model-driven `boundary_edit`. Under `codex exec` a `boundary_edit` call is expected to be refused for lack of approval unless the run pre-approves the server. Plugin-install routes that write live harness configuration wait for the operator.
- Before integration: an independent review of the result against the intent.
