---
type: Project Topic
title: Server and tools
description: How the MCP server and the two tools are structured, how a path and a write are resolved per call, and how the committed bundle is produced; read before changing anything under src/, the build script, or the bundle.
paths:
  - "src/**"
  - "scripts/**"
  - "server/**"
  - "tests/server.test.ts"
  - "biome.json"
  - "knip.json"
  - "tsconfig.json"
  - "package.json"
  - ".github/workflows/**"
---

# Server and tools

The plugin's behavior lives in TypeScript under `src/` and reaches every harness as one committed bundle, `server/boundary-edit.mjs`. [The decision record](../decisions/single-bundled-mcp-server.md) explains why. User-facing behavior is owned by [README.md](../../README.md); this topic covers what a change to the code has to respect.

## Structure

Each folder under `src/` is one layer, and `biome.json` rejects an import that crosses them in the wrong direction:

- `editing/` resolves anchors and applies a batch to text. It depends on nothing else.
- `feedback/` produces the bounded text a model sees. It depends only on `editing/`. Both were ported from the Pi extension and know nothing about files, harnesses, or MCP. Past a limit on changed lines, `diff.ts` shows the replaced regions as whole blocks instead of comparing lines, because that comparison is quadratic and would block the server. For the same reason `near-miss.ts`, which explains an anchor that occurs nowhere, is limited to passes that are linear in the file, with no edit-distance search; what it finds is only reported and never resolves a range.
- `host/` reaches the machine and the session: paths, strict UTF-8 reading, the per-file queue, the base directory for a relative path, and Codex's call metadata.
- `tools/` owns the two tool definitions, their input validation, and their execution on real files, using the three layers above.
- `mcp/` is the protocol and knows nothing about boundary editing.

`main.ts` connects `tools/` and `mcp/`, which otherwise share only the contract in `tool.ts`. Its per-call context is the seam between them: the request's `_meta` and a function that asks the client for its roots. Keep editing policy out of `mcp/` and transport state out of `tools/`.

What a model is told about the tools lives in `tools/` as well: the tool descriptions, the schema descriptions, the server's `instructions`, and the tools' `_meta`, which asks Claude Code to send their definitions with every request rather than defer them behind tool search, where models called them with guessed arguments. MCP has no other channel for usage guidance, and not every harness shows `instructions` in full ([Harness loading](harness-loading.md#how-the-tools-are-presented)), so anything a model must know belongs in the tool and schema descriptions. `instructions` say when to use which tool, and the descriptions say what a call needs. Keep both short and lead with what matters: Claude Code and OpenCode send the descriptions with every request, omp lists a tool by the first line of its description, and Codex shows only about the first 250 characters of `instructions` up front. Several sentences answer mistakes models made: anchoring on a marker line without its line break, which joins lines (hence the worked whole-line example), anchoring on text they were about to write, repeating an anchor that stays outside the region, building an insertion without an end, and splitting one edit across array items or sending `edits` as a JSON string. The README's block for agent instruction files restates the call shape and these points for harnesses that show little before a first call; keep it in step with the schema and descriptions.

An end anchor may resolve to its next occurrence after the start anchor only when the call asks for it, and both tools resolve a range through the same function. Global uniqueness is what turns a wrong anchor into an error, so it stays the default: an end that does not match where the model believes it does would otherwise select through to a later occurrence and be overwritten. For the same reason an occurrence crossing the end of the start anchor's match is an error and is not skipped. The start anchor has no relative mode.

Each input rule is stated once, in the JSON Schema objects beside the tools. The client receives those objects, and `schema.ts` validates arguments against the same objects, so a new rule needs a schema keyword that `schema.ts` supports rather than a second check in code.

## Per-call resolution

A relative path resolves against Codex's `sandboxCwd` for that call when present, otherwise against the single root the client reports. Several roots or none is an error asking for an absolute path. The server's own working directory is never consulted, because three harnesses start the server in the plugin directory. When the input was relative, results show the resolved absolute path, since the workspace root does not follow an agent into a subdirectory or another worktree.

Roots are requested from the client the first time a call needs them and reused until the client sends `notifications/roots/list_changed`. A request the client fails or does not answer within three seconds counts as no roots for that call only; the next call asks again.

Calls for one file run one at a time and in the order they arrived, including through symlink aliases. `withFileQueue` admits calls strictly in arrival order before it locates the file, so a call that needs longer to resolve its path or check permissions cannot be overtaken by a later one. A tool must enter the queue synchronously when its request is received; awaiting anything before that reintroduces the race.

Under Codex, `boundary_edit` checks the session's permission profile before reading the file. Only a `restricted` file-system policy limits writes. The most specific entry covering the target decides; target and entry paths are compared after resolving symlinks; a tie goes to the entry without write access; and a target no entry covers is refused. This follows the operator's chosen mode and is not a security boundary, since Codex does not sandbox the server.

The check places `path` entries and the special kinds `root`, `slash_tmp`, and `tmpdir`, which are the ones Codex is known to send. A `path` entry whose path is not a string refuses the edit. Any other entry, including one without a path, is ignored, in both directions: an ignored write grant can refuse an edit Codex would allow, and an ignored read-only or deny entry can allow one Codex would not. Codex's source also defines `project_roots`, `minimal`, a glob path type, and a `deny` access; whether it sends them unresolved is not established. A policy whose type is not `restricted` disables the check, and the shape sent for unrestricted access is not established.

The server declares both `codex/sandbox-state` and `codex/sandbox-state-meta` as experimental capabilities and reads either key. Which declaration produces which key is not established; do not remove one without checking against Codex.

## Protocol

`mcp/` supports the protocol versions it lists and offers the newest to a client that asks for anything else. Earlier revisions are left out because they require JSON-RPC batches. Input is split at line feeds only and replies escape U+2028 and U+2029: JSON carries those unescaped inside strings, and Node's `readline`, which splits on them, turned one request into two unparseable fragments. Every request it does not implement gets a JSON-RPC "method not found" error; clients that probe newer methods depend on that to fall back. Notifications other than the roots change are ignored, including cancellation: a started call runs to completion, also after the client has closed its input or stopped reading replies. The server then exits.

Failures of a tool are results with `isError: true`. Only an unknown tool name is a protocol error.

## Bundle

`npm run bundle` writes the bundle with esbuild; `npm run bundle:check`, part of `npm run check`, rebuilds in memory and fails on any difference. Commit the bundle with the source change that altered it. `diff` and `esbuild` are pinned, for the reason in the decision record; bump them deliberately and rebuild. The bundle embeds the paths of bundled modules as comments, so build from a plain `npm install`: a symlinked or pnpm-style `node_modules` produces different bytes. The bundle targets Node 22, the user requirement in the README and the oldest release line with upstream support (until 2027-04-30). `@types/node` is held at that major version so that a newer API fails to type-check. Raise the README, the esbuild target, `@types/node`, and the CI matrix together. The bundle script itself is TypeScript run directly by Node, which needs Node 22.18 or newer.

`tests/server.test.ts` runs the committed bundle as a child process, so it tests what harnesses run and fails on a stale bundle only through the separate freshness check. CI runs the gate on Node 22 and on the current LTS. Unit tests beside the sources cover the layers directly; those in `tools/` run the tools against real files.

Third-party code in the bundle is listed with its license in `NOTICE`; update it when a bundled dependency is added.
