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
  - "assets/**"
  - "package.json"
  - "tests/package-shape.test.ts"
---

# Harness loading

The plugin reaches five harnesses through one stdio MCP server, but each harness finds and starts that server differently. Harnesses change between releases, so re-check a fact here, by the routes under [Verifying changes](#verifying-changes), before building on it.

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

The AWF skills under `.claude/skills/` and `.agents/skills/` are for contributors. No plugin manifest declares them, and Claude Code and Codex did not offer them through the plugin; for the other harnesses this is not established.

## Where plugins are installed

Claude Code, Codex, and omp's marketplace route copy the plugin into their own cache directories; Antigravity copies it into `~/.gemini/config/plugins/`. OpenCode's `opencode plugin add` installs the package with npm under `~/.cache/opencode/npm/…/node_modules/`. Node refuses to strip TypeScript types for files under `node_modules`, so a `.ts` entry point that works in the other four harnesses fails in OpenCode. Everything a harness executes is plain JavaScript.

The OpenCode install honors the package's `files` list like any npm install from Git, so the bundle and the OpenCode module must both be listed there. npm also "prepares" a Git dependency, installing its development dependencies, when `package.json` has a `build`, `prepare`, `prepack`, `preinstall`, `install`, or `postinstall` script. OpenCode's embedded npm cannot run that step and the install fails with "git dep preparation failed", so `package.json` must have no script by those names (the bundle script is `bundle` for this reason).

## OpenCode module

OpenCode loads a package through its `exports["./server"]` entry, which must default-export `{ id, setup(ctx) }`. Inside `setup`, `ctx.mcp.transform((draft) => draft.set(name, { type: "local", command: [...] }))` registers a local server; the draft also offers `list`, `get`, `update`, and `remove`. `transform` returns a promise for an object with `dispose`. The module finds the bundle relative to its own `import.meta.url`.

OpenCode exposes MCP tools through "Code Mode" unless the entry sets `codemode: false`, as the module does.

OpenCode's background service can start one server per open project, in that project's directory.

## How the tools are presented

Harnesses differ in what a model sees before its first call, and only some show the server's `instructions` in full. As observed in Claude Code 2.1.332, Codex 0.172.0, OpenCode 2.4.3, omp 19.3.0, and Antigravity 1.5.21:

- Claude Code: `mcp__plugin_boundary-edit_boundary-edit__boundary_read` and `…__boundary_edit`, with `instructions` in full. It defers MCP tools behind tool search, showing the model only their names, unless the server's configuration sets `alwaysLoad` or a tool's `_meta["anthropic/alwaysLoad"]` is `true`. Both tools set the `_meta` key, which works for a plugin's server too. A call made without the schema still reaches the server, and Claude Code appends the schema to the error.
- Codex: `mcp__boundary_edit__boundary_read` and `…__boundary_edit`, nested in its JavaScript `exec` tool. The prompt lists the server as a deferred namespace with roughly the first 250 characters of `instructions`; filtering `ALL_TOOLS` returns each tool's description, the full `instructions`, and a TypeScript declaration of its arguments.
- OpenCode with `codemode: false`: `boundary-edit_boundary_read` and `boundary-edit_boundary_edit`, with descriptions and schemas in every request and `instructions` in the system prompt. OpenCode validates arguments against the schema itself, so a malformed call never reaches the server.
- omp: with its default `tools.commands` setting, MCP tools become commands of its `bash` tool, such as `mcp__boundary_edit_boundary_edit_boundary_read`, listed with the first line of their description cut to 200 bytes and taking JSON through `-j` or standard input. The prompt tells the model to run `--help` before first use, invalid arguments return that help, and `instructions` are shown in full. Without a `bash` tool the tools stay top-level; `mcp.evalNamespaces` makes them globals of its `eval` tool instead.
- Antigravity: lists the tools by name only, as "Lazy", and points the model to `<appDataDir>/mcp/boundary-edit_boundary-edit/`, which holds one JSON schema per tool and `instructions.md`. Calls go through `call_mcp_tool`. Headless runs deny MCP tools without an allow rule; the README shows it.

Models sometimes guess the arguments of a first call and correct them from the validation message.

## Workspace and working directory

Do not derive the workspace from the server's working directory: in Codex, Antigravity, and omp it is the plugin directory. Claude Code, Antigravity, omp, and OpenCode answer `roots/list` with the workspace. Codex advertises no roots capability and answers with an empty list. It attaches `_meta["codex/sandbox-state"]` to each `tools/call` once the server declares the experimental capability of that name; the value carries `sandboxCwd` as a `file://` URI and the session's `permissionProfile`.

## Codex specifics

- Plugin server names are not namespaced by plugin, so two plugins declaring the same server name collide. Claude Code and Antigravity do namespace them.
- A tool annotated `readOnlyHint: true` runs without approval. Any other tool needs approval, which `codex exec` cannot give, so it fails there with "MCP tool call requires approval, but approval policy is never". A server the user defines under `mcp_servers` can set `default_tools_approval_mode = "approve"`. For a plugin-provided server, [Codex's MCP documentation](https://developers.openai.com/codex/mcp) describes the same key under `plugins."<plugin>@<marketplace>".mcp_servers.<server>`; that works for this plugin, and the README shows it.
- Codex does not sandbox the server. The permission profile is passed for the server to honor. Known shapes: `file_system.type` is `restricted` with an `entries` list whose items pair a path (`{type: "path", path}` or `{type: "special", value: {kind}}` with kinds `root`, `slash_tmp`, `tmpdir`) with `access` `read` or `write`. Read-only mode has a single `root`/`read` entry. Workspace-write mode adds `write` for the workspace and temporary directories and narrower `read` entries for `.git`, `.agents`, `.codex`, and `.aws` inside it. The full-access shape is not established.

## Icon

`assets/icon.svg` is the source and `assets/icon.png` is rendered from it; after editing the SVG, run `rsvg-convert -w 1024 -h 1024 assets/icon.svg -o assets/icon.png`. The mark is a pencil inside the half-open span `[ … )`, the notation the tools report positions in.

- Claude Code ignores `icon` in `.claude-plugin/plugin.json`; Anthropic's plugin directory reads it, and takes a square PNG or JPEG of 512 to 2048 px under 2 MB, not SVG.
- Codex reads `composerIcon` and `logo` from `extensions["com.openai"].interface` in the root `plugin.json`. OpenAI's plugin directory requires both. That object replaces the presentation Codex otherwise derives from the manifest, so it restates the name, descriptions, developer, category, and website. Paths must start with `./`.
- Antigravity reads only a top-level `logo`, which its Marketplace requires. The Agent Plugins schema does not permit that field in the root `plugin.json`, and a separate `.antigravity-plugin/plugin.json` takes precedence over it and stops Antigravity from reading `mcp.json`. No logo is declared, so Antigravity shows a generic icon.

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

The release version is `version` in `package.json` and the root `plugin.json`, kept equal by `tests/package-shape.test.ts`; the Claude manifests stay versionless. Each harness uses it differently; the Codex and omp entries come from their sources, the Antigravity entry from its strings and documentation:

- Claude Code: with no version in `.claude-plugin/`, an install is recorded under its Git commit.
- Codex: the version only names the cache directory (`1.0.0` when absent). A marketplace upgrade reinstalls whenever the Git revision changed, version or not.
- omp: the version comes from `.claude-plugin/plugin.json`, then the root `plugin.json`, then the catalog entry, then `package.json`. Bulk and automatic upgrades install only a newer version, so users get new commits only after a version bump; a fixed non-semver value such as `main` never upgrades.
- Antigravity: `agy plugin install` takes a directory or a plugin from Google's curated catalogs, not a Git marketplace. Those catalogs require a version; the docs ask for an increment on every release.

Bump both files together for each release and tag the commit `v<version>`.

## Not established

- How OpenCode's Code Mode presents the tools.
- What makes Antigravity list a server's tools up front ("Eager") rather than by name only ("Lazy").
- Whether a Claude Code update follows new commits.
- Whether an interactively approved `boundary_edit` works in Codex through the installed plugin.
- Whether `node` is on `PATH` when a harness is started from a desktop launcher rather than a shell.
