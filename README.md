<p align="center">
  <img src="assets/icon.svg" alt="" width="112" height="112">
</p>

<h1 align="center">boundary-edit</h1>

<p align="center">
  <a href="https://github.com/hypnotox/boundary-edit/actions/workflows/ci.yml"><img src="https://github.com/hypnotox/boundary-edit/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="https://github.com/hypnotox/boundary-edit/tags"><img src="https://img.shields.io/github/v/tag/hypnotox/boundary-edit?sort=semver&amp;label=Version" alt="Version"></a>
  <a href="#requirements"><img src="https://img.shields.io/badge/Node.js-22+-5FA04E?logo=nodedotjs&amp;logoColor=white" alt="Node.js 22 or newer"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0--only-blue.svg" alt="License: AGPL-3.0-only"></a>
</p>

Two file tools for coding agents, `boundary_edit` and `boundary_read`, that address a region of a file by literal text at its two ends instead of by line numbers or by reproducing the old content. One plugin provides them to **Claude Code**, **Antigravity**, **Codex**, **omp**, and **OpenCode** through a single bundled [MCP](https://modelcontextprotocol.io) server.

To replace a long function, an agent calls `boundary_edit` with where it starts and where the next one begins:

```json
{
  "path": "/work/project/server.js",
  "edits": [
    {
      "start": { "text": "function parseRequest(", "side": "before" },
      "end": { "text": "function sendResponse(", "side": "before" },
      "replacement": "function parseRequest(input) {\n  return JSON.parse(input);\n}\n\n"
    }
  ]
}
```

Everything from `function parseRequest(` up to, but not including, `function sendResponse(` is replaced, however long it is. Each of the two texts must occur exactly once in the file, unless the end [asks for the next occurrence](#generic-end-anchors).

| Tool | Use it when |
|---|---|
| `boundary_edit` | You replace or delete a substantial region, and naming its boundaries is simpler than repeating what is there. For small, exact substitutions, use the harness's ordinary edit tool. |
| `boundary_read` | Known start and end content identifies what you want to inspect, or you want to check uncertain boundaries before a large edit. Reading first is optional. |

## Requirements

Node.js 22 or newer on `PATH`. Every harness starts the server as `node`. Nothing else is installed or built, and there is no `npm install` step: the server is one committed JavaScript file with no dependencies.

## Installation

Each harness reads committed files from this repository.

### Claude Code

```bash
claude plugin marketplace add hypnotox/boundary-edit
claude plugin install boundary-edit@boundary-edit

# Local checkout, for one session
claude --plugin-dir /absolute/path/to/boundary-edit
```

The tools appear as `mcp__plugin_boundary-edit_boundary-edit__boundary_edit` and `…__boundary_read`. Both are loaded from the first turn instead of behind tool search, so their definitions are part of every request.

### Antigravity

```bash
agy plugin install /absolute/path/to/boundary-edit

# Or clone into the global plugin directory
git clone https://github.com/hypnotox/boundary-edit.git ~/.gemini/config/plugins/boundary-edit
```

Headless runs (`agy -p`) cannot ask for permission and deny MCP tools by default. To allow these two, add `"permissions": { "allow": ["mcp(boundary-edit_boundary-edit/*)"] }` to `~/.gemini/antigravity-cli/settings.json`.

### Codex

```bash
codex plugin marketplace add hypnotox/boundary-edit
codex plugin add boundary-edit@boundary-edit
```

Codex runs `boundary_read` without asking and asks for approval before each `boundary_edit`. Non-interactive runs (`codex exec`) cannot approve, so `boundary_edit` fails there. To pre-approve it, add:

```toml
# ~/.codex/config.toml
[plugins."boundary-edit@boundary-edit".mcp_servers.boundary-edit]
default_tools_approval_mode = "approve"
```

Codex does not sandbox MCP servers. `boundary_edit` therefore honors the session's permission profile itself: in a read-only session, or for a path the profile does not make writable, it refuses and leaves the file unchanged, even after you approve the call. This follows your chosen mode; it is not a security boundary, and it understands plain path entries and the root and temporary-directory entries only.

### omp (Oh My Pi)

```bash
omp plugin marketplace add hypnotox/boundary-edit
omp plugin install boundary-edit@boundary-edit

# Local checkout, for one session
omp --plugin-dir /absolute/path/to/boundary-edit
```

### OpenCode

OpenCode has no plugin manifest for MCP servers, so the package ships a small module that registers the server.

```bash
opencode plugin add git+https://github.com/hypnotox/boundary-edit.git
```

This writes your global configuration and applies to every project. For one project only, add a file `.opencode/plugins/boundary-edit.js` that re-exports the module from a checkout:

```js
export { default } from "/absolute/path/to/boundary-edit/opencode/server.js";
```

An MCP server you have configured yourself under the name `boundary-edit` takes precedence over the plugin's.

### Agent instructions

Harnesses differ in how much of a tool they show a model before its first call: Antigravity lists only the tool names, and Codex and omp show a tool's definition only once the model looks it up. To give a model the essentials up front in any harness, add this block to the instruction file your agents read, such as `AGENTS.md` or `CLAUDE.md`:

````markdown
## Boundary edits

When the `boundary_edit` tool is available, use it to replace or delete a substantial region of a file, such as a function or a section, instead of repeating the old text: name the region by the text at its two ends. For small, exact substitutions, use your ordinary edit tool.

- A call looks like `{"path": "/absolute/file", "edits": [{"start": {"text": "…", "side": "after"}, "end": {"text": "…", "side": "before"}, "replacement": "…"}]}`, with one object in `edits` per region.
- Copy each anchor text exactly from the file as it is now; it must occur only once there.
- `side` puts the boundary immediately before or after the anchor text, and only the text between the boundaries is replaced, so do not repeat an anchor that stays outside. For a boundary at a line start, end the anchor with its line break for `"after"`, or begin it with the line's indentation for `"before"`, and end a whole-line replacement with its own line break.
- To insert, give `start` and `end` the same anchor and side.
- `boundary_read` takes the same anchors in `ranges`; use it to check a region whose ends you are unsure of.
````

## How addressing works

Both tools take one existing UTF-8 file and an array of ranges. Each end of a range is `{ "text": "...", "side": "before" | "after" }`:

- **The anchor text** must occur **exactly once in the entire file**, counting overlapping matches, unless the end [asks for the next occurrence](#generic-end-anchors). Matching is literal and case-sensitive, including whitespace and line endings.
- **The side** is the position immediately `before` or immediately `after` the whole matched text. Positions do not snap to lines.

Anchors may be inline or span lines, may overlap each other, and may be context outside the selected content. The selected region is the half-open span `[start, end)`.

### Generic end anchors

A region often ends at text that repeats throughout the file, such as a closing brace or the next heading. An end anchor with `"occurrence": "next"` does not have to be unique: it is the first occurrence that begins after the start anchor's text. The start anchor is always unique.

```json
{
  "start": { "text": "  parse(input) {\n", "side": "after" },
  "end": { "text": "  }\n", "side": "before", "occurrence": "next" },
  "replacement": "    return JSON.parse(input);\n"
}
```

This replaces the body of `parse`, whatever other methods close with the same line, as long as the body holds no nested block (see below). `"occurrence": "unique"` is the default and can be left out.

The first match wins, even partway through a line, so the end text has to match only the line that is meant. Include the line's indentation: `"\n}\n"`, a brace in the first column, does not match this method's indented closing line and would select through to the brace that closes the class. Indentation alone can still match inside a deeper line: in a body with a nested block, `"  }\n"` first matches the end of that block's `"    }\n"`. Check with `boundary_read` when unsure: both tools resolve a range the same way.

An occurrence that begins inside the start anchor's text and extends past its end is rejected, not skipped. With `"\n  }\n"` as the end text above, that happens for an empty body, where the end would begin with the start anchor's own line break. An occurrence wholly inside the start anchor's text is not considered, so a start anchor that already contains the closing line selects through to the next one.

### Editing

```json
{
  "path": "/work/project/notes.md",
  "edits": [
    {
      "start": { "text": "The result is ", "side": "after" },
      "end": { "text": ", provided", "side": "before" },
      "replacement": "reliable"
    }
  ]
}
```

For `The result is acceptable, provided retries are enabled.`, this replaces only `acceptable`. The region is replaced with exactly `replacement`; an empty replacement deletes it. **No spaces or line terminators are inferred, appended, or kept inside the selected span.** Everything outside it stays byte-for-byte unchanged.

To replace the whole lines between two marker lines, include the start marker's line break in its text, and end the replacement with a line break:

```json
{ "start": { "text": "BEGIN\n", "side": "after" }, "end": { "text": "END", "side": "before" }, "replacement": "replaced\n" }
```

With `"BEGIN"` instead of `"BEGIN\n"`, the span would start with BEGIN's own line break, and the replacement would join the marker lines.

**Validation and batches.** Every entry resolves against the **same original file**, not the result of earlier entries, and the whole batch is validated before anything is written. Missing or ambiguous anchors, reversed positions, unpaired surrogates, or overlapping regions leave the file unchanged. Shared or overlapping context anchors are fine when the regions themselves are disjoint, and adjacent regions are allowed.

**Inserting.** Equal start and end positions select an empty region, which inserts. Two insertions at the same position, or an insertion strictly inside another replacement, are rejected.

**The result** gives:

- an overall summary;
- for each entry, a `replaced`, `deleted`, or `unchanged` outcome, the original span, and the selected and replacement sizes in lines and UTF-8 bytes;
- a line-numbered diff. Beyond 2,000 removed and added lines together, it shows the replaced lines as whole blocks instead of comparing them.

A byte-identical result is not written. Feedback is capped at 200 lines / 8 KiB. In a large batch, the outcomes and the diff share that space, and a notice says when something is left out.

### Reading

```json
{
  "path": "/work/project/README.md",
  "ranges": [
    {
      "start": { "text": "## Installation", "side": "before" },
      "end": { "text": "## Configuration", "side": "before" }
    }
  ],
  "maxLines": 40
}
```

In a document where both headings are unique, this reads the installation section without the configuration heading. `ranges` may hold several independent or overlapping regions. Each one reports its exact half-open `[line:column, line:column)` span, its size, and whether its content is complete. Positions are one-based and columns count Unicode code points. Content is returned as it is in the file, without line numbers.

| `maxLines` | Content returned per range |
|---|---|
| Omitted | Up to 40 content lines |
| Positive integer `N` | A total budget of N content lines |
| `"all"` | All selected content, subject to the ceiling |

`maxLines` limits output only and never changes the selected span. A large range shows its beginning and end with an explicit omission marker. The **whole response is capped at 8 KiB**, and when space is tight it is shared so a large first range does not hide later ones. Each range is resolved independently: a call with any invalid range is reported as an error and still carries the content of the valid ones.

### Paths

Prefer an absolute path. `~/` and a leading `@` are accepted. A relative path resolves against the **session's workspace root** as the harness reports it, and the result then shows the resolved absolute path. That root does not follow an agent into a subdirectory or another worktree. When the harness reports several roots or none, a relative path is an error that asks for an absolute one.

### Failures

A failure names the entry, the selector, and the cause, suggests a correction, and shows nearby candidate locations when there are any. A search for an ambiguous anchor stops after six matches and says so. For an ambiguous end, the candidates shown are those from the start onward, with the one `"occurrence": "next"` would take.

An anchor that occurs nowhere is compared with the file once more to report a near miss: a line break or tab escaped once too often or too seldom, a match that differs only in whitespace or only in case, or the place where the anchor's beginning matches and then stops. The near miss is shown with the file's own text and is never used: nothing is guessed or matched loosely to resolve a range.

Once writing has begun, an I/O failure warns that the file may be partially modified.

## Limitations

- **Plain text only.** Results are text in every harness; there is no native diff view.
- **Reading is not protection against stale content.** Editing resolves anchors against the file as it is at that moment and overwrites whatever is between them. There are no snapshots, selection IDs, or reservations.
- **No coordination with other tools.** Calls for the same file, including through symlinks, run one at a time and in arrival order within one server process. The harness's own edit tools, other processes, and editors are not covered. A harness that tracks which files it has read may ask for a re-read after `boundary_edit` changed one.
- **One UTF-8 file per call.** An initial byte order mark is preserved and excluded from content and counts. Malformed UTF-8 is rejected. Line endings, indentation, and Unicode are never normalized. There are no cross-file transactions.
- **Literal anchors only.** No line numbers, numbered occurrences, regular expressions, fuzzy matching, or syntax awareness. The only relative address is an end anchor's next occurrence after its start.
- **A started call runs to completion.** Cancellation requests are ignored, so a write is never abandoned midway.

## Development

Sources are TypeScript under [`src/`](src). [`server/boundary-edit.mjs`](server/boundary-edit.mjs) is generated from them by [`scripts/bundle.ts`](scripts/bundle.ts) and committed, because harnesses run it directly.

```bash
npm install
npm run bundle    # after changing src/
npm run format    # formatting and import order
npm run check     # formatting, lint, types, dead code, bundle freshness, tests, plugin validators
./awf check       # documentation bundle and generated workflow files
npm pack --dry-run
```

Development needs Node 22.18 or newer, because the bundle script is TypeScript run directly by Node, and `npm run check` needs the Claude Code and Antigravity CLIs for their plugin validators. No lockfile is committed. Contributor guidance is in [AGENTS.md](AGENTS.md); how each harness loads the plugin is in [docs/topics/harness-loading.md](docs/topics/harness-loading.md).

## License and provenance

[`AGPL-3.0-only`](LICENSE). The editing core was adapted from the boundary-edit extension of [`pi-tools`](https://github.com/hypnotox/pi-tools). The bundle includes third-party code under the MIT and BSD-3-Clause licenses; see [`NOTICE`](NOTICE).
