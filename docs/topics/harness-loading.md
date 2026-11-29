---
type: Project Topic
title: Harness loading
description: How each of the five harnesses discovers the plugin, starts the bundled MCP server, and tells it the workspace; read before changing a manifest, the OpenCode module, or the package file list.
paths:
  - "plugin.json"
  - "mcp.json"
  - ".mcp.json"
  - "mcp_config.json"
  - ".claude-plugin/**"
  - ".agents/plugins/**"
  - "opencode/**"
  - "package.json"
  - "tests/package-shape.test.ts"
---

# Harness loading

The plugin reaches five harnesses through one stdio MCP server, but each harness finds and starts that server differently. This topic records what was observed on 2026-11-29 with a throwaway plugin, so that manifest changes are made against facts rather than assumptions. Versions: Claude Code 2.1.332, Codex 0.169.0, Antigravity (`agy`) 1.5.19, omp 18.11.1, OpenCode 2.4.2, Node 24.20.0.

## What each harness reads

| Harness | Server declaration | Root variable expanded in `args` | Server working directory | Workspace reaches the server through |
|---|---|---|---|---|
| Claude Code | `.mcp.json` | `${CLAUDE_PLUGIN_ROOT}` only | workspace | MCP roots |
| Codex | `mcp.json` | `${PLUGIN_ROOT}` | plugin directory | tool-call metadata only |
| Antigravity | `mcp.json`, or `mcp_config.json` | `${PLUGIN_ROOT}` | plugin directory | MCP roots |
| omp | `mcp.json` | `${PLUGIN_ROOT}` | plugin directory | MCP roots |
| OpenCode | a plugin module, no manifest | not applicable | workspace | MCP roots |

All three declaration files are therefore needed, and they must describe the same server. A variable a harness does not know is passed through as literal text, so a declaration written for one harness fails in another instead of degrading.

`mcp.json` is the [Agent Plugins 1.0.0](https://agent-plugins.org/specification) file. A harness reads it only when the root `plugin.json` declares that specification's `$schema`. The specification requires `type: "stdio"`, a `command` that is a bare executable name or a `./` path, and no unknown keys; it expands `${PLUGIN_ROOT}` in `args`, `env` values, and `cwd`, never in `command`.

Antigravity reads `mcp.json` while its `enable-agent-plugins-spec` flag is on and `mcp_config.json` while it is off. The flag is not a user setting. `agy plugin validate` reports which file is in effect and warns when one exists without the other.

## Where plugins are installed

Claude Code, Codex, and omp's marketplace route copy the plugin into their own cache directories; Antigravity copies it into `~/.gemini/config/plugins/`. OpenCode's `opencode plugin add` installs the package with npm under `~/.cache/opencode/npm/…/node_modules/`. Node refuses to strip TypeScript types for files under `node_modules`, so a `.ts` entry point that works in the other four harnesses fails in OpenCode. Everything a harness executes is plain JavaScript.

The OpenCode install honors the package's `files` list like any npm install from Git, so the bundle and the OpenCode module must both be listed there.

## OpenCode module

OpenCode loads a package through its `exports["./server"]` entry, which must default-export `{ id, setup(ctx) }`. Inside `setup`, `ctx.mcp.transform((draft) => draft.set(name, { type: "local", command: [...] }))` registers a local server; the draft also offers `list`, `get`, `update`, and `remove`. `transform` returns a promise for an object with `dispose`. The module finds the bundle relative to its own `import.meta.url`.

OpenCode exposes MCP tools through "Code Mode" unless the entry sets `codemode: false`. How either setting presents the tools to a model was not observed.

## Workspace and working directory

Do not derive the workspace from the server's working directory: in Codex, Antigravity, and omp it is the plugin directory. Claude Code, Antigravity, omp, and OpenCode answer `roots/list` with the workspace. Codex advertises no roots capability and answers with an empty list. It attaches `_meta["codex/sandbox-state"]` to each `tools/call` once the server declares the experimental capability of that name; the value carries `sandboxCwd` as a `file://` URI and the session's `permissionProfile`.

## Codex specifics

- Plugin server names are not namespaced by plugin, so two plugins declaring the same server name collide. Claude Code and Antigravity do namespace them.
- A tool annotated `readOnlyHint: true` runs without approval. Any other tool needs approval, which `codex exec` cannot give, so it fails there with "MCP tool call requires approval, but approval policy is never". No user-side override for plugin-provided servers was found.
- Codex does not sandbox the server. The permission profile is passed for the server to honor. Observed shapes: `file_system.type` is `restricted` with an `entries` list whose items pair a path (`{type: "path", path}` or `{type: "special", value: {kind}}` with kinds `root`, `slash_tmp`, `tmpdir`) with `access` `read` or `write`. Read-only mode has a single `root`/`read` entry. Workspace-write mode adds `write` for the workspace and temporary directories and narrower `read` entries for `.git`, `.agents`, `.codex`, and `.aws` inside it. The full-access shape was not observed.

## Protocol behavior

Antigravity and OpenCode send a `server/discover` request before `initialize` and fall back to `initialize` when it is answered with a JSON-RPC "method not found" error. A server that ignores unknown requests would hang those clients.

## Verifying changes

Check loading with configuration that cannot reach other sessions: `claude --plugin-dir` and `omp --plugin-dir`, a per-run `codex exec -c 'mcp_servers.<name>.command=…'` definition, a project-local `.opencode/plugins/` file with `opencode --standalone`, and `agy plugin validate`. `opencode plugin add` writes the global configuration, and a running OpenCode service then loads the plugin into every open project.

What the spike did not establish: a model-driven tool call in omp, Antigravity, or OpenCode (account limits blocked the model request after the server had connected and listed its tools), and whether `node` is on `PATH` when a harness is started from a desktop launcher rather than a shell.
