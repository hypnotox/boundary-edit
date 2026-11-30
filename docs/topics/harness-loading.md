---
type: Project Topic
title: Harness loading
description: How each of the five harnesses discovers the plugin, starts the bundled MCP server, and tells it the workspace; read before changing a manifest, the OpenCode module, or the package file list.
paths:
  - "plugin.json"
  - "mcp.json"
  - "mcp_config.json"
  - ".claude-plugin/**"
  - ".agents/plugins/**"
  - "opencode/**"
  - "package.json"
  - "tests/package-shape.test.ts"
---

# Harness loading

The plugin reaches five harnesses through one stdio MCP server, but each harness finds and starts that server differently. This topic records what was observed on 2026-11-29, first with a throwaway plugin and then with this one, so that manifest changes are made against facts rather than assumptions. Versions: Claude Code 2.1.332, Codex 0.169.0, Antigravity (`agy`) 1.5.19, omp 18.11.1, OpenCode 2.4.2, Node 24.20.0. The table rows dated 2026-11-30 used Claude Code 2.1.332, Codex 0.172.0, Antigravity 1.5.20, omp 19.3.0, OpenCode 2.4.3, Node 26.13.1.

## What each harness reads

| Harness | Server declaration | Root variable expanded in `args` | Server working directory | Workspace reaches the server through |
|---|---|---|---|---|
| Claude Code | `mcpServers` in `.claude-plugin/plugin.json`, or `.mcp.json` | `${CLAUDE_PLUGIN_ROOT}` only | workspace | MCP roots |
| Codex | `mcp.json` | `${PLUGIN_ROOT}` | plugin directory | tool-call metadata only |
| Antigravity | `mcp.json`, or `mcp_config.json` | `${PLUGIN_ROOT}` | plugin directory | MCP roots |
| omp | `mcp.json` | `${PLUGIN_ROOT}` | plugin directory | MCP roots |
| OpenCode | a plugin module, no manifest | not applicable | workspace | MCP roots |

All three declarations are therefore needed, and they must describe the same server; `tests/package-shape.test.ts` holds them together. A variable a harness does not know is passed through as literal text, so a declaration written for one harness fails in another instead of degrading.

Claude Code's declaration is inline in its plugin manifest rather than in a root `.mcp.json`, because Claude Code would also read that file as this repository's own project configuration, with the plugin variable unexpanded. omp ignores the inline declaration when the root `plugin.json` is an Agent Plugins manifest: it starts exactly one server, from `mcp.json`.

`mcp.json` is the [Agent Plugins 1.0.0](https://agent-plugins.org/specification) file. A harness reads it only when the root `plugin.json` declares that specification's `$schema`. The specification requires `type: "stdio"`, a `command` that is a bare executable name or a `./` path, and no unknown keys; it expands `${PLUGIN_ROOT}` in `args`, `env` values, and `cwd`, never in `command`.

Antigravity reads `mcp.json` while its `enable-agent-plugins-spec` flag is on and `mcp_config.json` while it is off. The flag is not a user setting. `agy plugin validate` reports which file is in effect and warns when one exists without the other.

## Where plugins are installed

Claude Code, Codex, and omp's marketplace route copy the plugin into their own cache directories; Antigravity copies it into `~/.gemini/config/plugins/`. OpenCode's `opencode plugin add` installs the package with npm under `~/.cache/opencode/npm/…/node_modules/`. Node refuses to strip TypeScript types for files under `node_modules`, so a `.ts` entry point that works in the other four harnesses fails in OpenCode. Everything a harness executes is plain JavaScript.

The OpenCode install honors the package's `files` list like any npm install from Git, so the bundle and the OpenCode module must both be listed there. npm also "prepares" a Git dependency, installing its development dependencies, when `package.json` has a `build`, `prepare`, `prepack`, `preinstall`, `install`, or `postinstall` script. OpenCode's embedded npm cannot run that step and the install fails with "git dep preparation failed", so `package.json` must have no script by those names (the bundle script is `bundle` for this reason).

## OpenCode module

OpenCode loads a package through its `exports["./server"]` entry, which must default-export `{ id, setup(ctx) }`. Inside `setup`, `ctx.mcp.transform((draft) => draft.set(name, { type: "local", command: [...] }))` registers a local server; the draft also offers `list`, `get`, `update`, and `remove`. `transform` returns a promise for an object with `dispose`. The module finds the bundle relative to its own `import.meta.url`.

OpenCode exposes MCP tools through "Code Mode" unless the entry sets `codemode: false`. With `codemode: false`, the module's setting, the model is offered the tools directly as `boundary-edit_boundary_read` and `boundary-edit_boundary_edit`. How Code Mode presents them was not observed.

## Workspace and working directory

Do not derive the workspace from the server's working directory: in Codex, Antigravity, and omp it is the plugin directory. Claude Code, Antigravity, omp, and OpenCode answer `roots/list` with the workspace. Codex advertises no roots capability and answers with an empty list. It attaches `_meta["codex/sandbox-state"]` to each `tools/call` once the server declares the experimental capability of that name; the value carries `sandboxCwd` as a `file://` URI and the session's `permissionProfile`.

## Codex specifics

- Plugin server names are not namespaced by plugin, so two plugins declaring the same server name collide. Claude Code and Antigravity do namespace them.
- A tool annotated `readOnlyHint: true` runs without approval. Any other tool needs approval, which `codex exec` cannot give, so it fails there with "MCP tool call requires approval, but approval policy is never". A server the user defines under `mcp_servers` can set `default_tools_approval_mode = "approve"`. For a plugin-provided server, [Codex's MCP documentation](https://developers.openai.com/codex/mcp) describes the same key under `plugins."<plugin>@<marketplace>".mcp_servers.<server>`, and it works in 0.172.0.
- Codex does not sandbox the server. The permission profile is passed for the server to honor. Observed shapes: `file_system.type` is `restricted` with an `entries` list whose items pair a path (`{type: "path", path}` or `{type: "special", value: {kind}}` with kinds `root`, `slash_tmp`, `tmpdir`) with `access` `read` or `write`. Read-only mode has a single `root`/`read` entry. Workspace-write mode adds `write` for the workspace and temporary directories and narrower `read` entries for `.git`, `.agents`, `.codex`, and `.aws` inside it. The full-access shape was not observed.

## Protocol behavior

Antigravity and OpenCode send a `server/discover` request before `initialize` and fall back to `initialize` when it is answered with a JSON-RPC "method not found" error. A server that ignores unknown requests would hang those clients.

## Verifying changes

Check loading only by routes that cannot reach other sessions:

- Claude Code and omp: `--plugin-dir <checkout>`. Each can leave an empty per-plugin data directory under `~/.claude/plugins/data/` or `~/.omp/plugins/data/`; remove it afterwards.
- Codex: a per-run definition, `codex exec -c 'mcp_servers.boundary-edit.command="node"' -c 'mcp_servers.boundary-edit.args=["<bundle>"]'`. This exercises the server but not `mcp.json`.
- OpenCode: a project-local `.opencode/plugins/` file that re-exports `opencode/server.js`, run with `opencode run --standalone`. This exercises the module but not the package install.
- Antigravity: a throwaway home directory, `HOME=<dir> agy plugin install <checkout>` and then `HOME=<dir> agy -p …`. This is the real install route, isolated.
- `claude plugin validate .` and `agy plugin validate .` check the manifests without starting anything.

`opencode plugin add` writes the global configuration, and a running OpenCode service then loads the plugin into every open project. `codex plugin add` and a plain `agy plugin install` write live configuration too.

The server writes no log. To see how a harness launched it, load a copy of the plugin whose `server/boundary-edit.mjs` is a small shim that records the launch and incoming requests and then imports the real bundle. Keep the copy and its logs outside the repository.

## Versions and updates

The release version is `version` in `package.json` and the root `plugin.json`, kept equal by `tests/package-shape.test.ts`; the Claude manifests stay versionless. Each harness uses it differently (read from the sources of Codex 0.172.0 and omp 19.3.0, and from Antigravity 1.5.20's strings and docs):

- Claude Code: with no version in `.claude-plugin/`, the install is recorded under its Git commit. Whether an update follows new commits, as the `agentic-skills` README says, was not checked here. Each configuration directory (`CLAUDE_CONFIG_DIR`) needs the marketplace in its own `known_marketplaces.json`, even when it shares the plugin registry with another; otherwise the plugin fails with "Marketplace boundary-edit not found".
- Codex: the version only names the cache directory (`1.0.0` when absent). A marketplace upgrade reinstalls whenever the Git revision changed, version or not.
- omp: the version comes from `.claude-plugin/plugin.json`, then the root `plugin.json`, then the catalog entry, then `package.json`. Bulk and automatic upgrades install only a newer version, so users get new commits only after a version bump; a fixed non-semver value such as `main` never upgrades.
- Antigravity: `agy plugin install` takes a directory or a plugin from Google's curated catalogs, not a Git marketplace. Those catalogs require a version; the docs ask for an increment on every release.

Bump both files together for each release and tag the commit `v<version>`.

## What has been observed with this plugin

| Harness | Route | Observed |
|---|---|---|
| Claude Code | `--plugin-dir` | One server connected; a model called `boundary_read` and `boundary_edit` with a relative path. No AWF skill from this repository surfaced through the plugin. |
| Codex | per-run definition | A model called `boundary_read` with a relative path. `boundary_edit` was refused by Codex for lack of approval; with the server pre-approved it succeeded in workspace-write mode and was refused by the server's own check in read-only mode. |
| Codex | `codex plugin marketplace add` from GitHub, live | Installed from `mcp.json`; under `codex exec` a model called `boundary_read` with a relative path, and Codex refused `boundary_edit` for lack of approval. No AWF skill from this repository surfaced. |
| omp | `--plugin-dir` | One server started in the plugin directory and listed both tools; a model called `boundary_read` and `boundary_edit` with a relative path, offered as `mcp__boundary_edit_boundary_edit_boundary_read` and `…_boundary_edit`. |
| OpenCode | project-local file, private server | The module registered the server; it started in the workspace and listed both tools after the `server/discover` fallback. A model called both tools with a relative path. |
| OpenCode | `opencode plugin add` from GitHub, live | Installed under `~/.cache/opencode/npm/`; the running service started one server per open project, each in that project's directory. |
| Antigravity | throwaway home | Installed, started in the plugin directory, and listed both tools after the `server/discover` fallback. Headless `agy -p` denies MCP tools without an allow rule; with `mcp(boundary-edit_boundary-edit/*)` under `permissions.allow` in `~/.gemini/antigravity-cli/settings.json`, a model called both tools with a relative path. |
| Claude Code | marketplace from GitHub, live, 2026-11-30 | A model called both tools with a relative path. Its first call guessed the arguments, failed validation, and the corrected call succeeded. No AWF skill surfaced. |
| Codex | marketplace from GitHub, live, 2026-11-30 | A model called `boundary_read` with a relative path, in one run only after a first call with guessed arguments failed validation. With the plugin's server pre-approved, `boundary_edit` succeeded under `codex exec` in workspace-write mode and was refused by the server's own check in read-only mode. |
| omp | marketplace from GitHub, live, 2026-11-30 | Registered in both `installed_plugins.json` and `node_modules`, but one server process was seen. A model called both tools with a relative path, through omp's `bash` tool as commands named like the tools. |
| OpenCode | `opencode plugin add` from GitHub, live, 2026-11-30 | One of two running services started one server per open project at once; none was seen under the other. A model called both tools with a relative path and no auto-approval flag. |
| Antigravity | `agy plugin install` of a clean clone, live, 2026-11-30 | Installed as one MCP server; a headless call was denied without the allow rule. With it, a model (Claude Sonnet 5.5) read both tool schemas as files from `~/.gemini/antigravity-cli/mcp/`, then called both tools with a relative path through `call_mcp_tool`. |

Not yet observed: an approved interactive `boundary_edit` in Codex through the installed plugin; how OpenCode Code Mode presents the tools; whether any harness shows the server's `instructions` to the model; and whether `node` is on `PATH` when a harness is started from a desktop launcher rather than a shell.
