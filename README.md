# boundary-edit

Two file tools for coding agents, `boundary_edit` and `boundary_read`, that address a region of a file by literal text at its two ends instead of by line numbers or by reproducing the old content. One plugin provides them to **Claude Code**, **Antigravity**, **Codex**, **omp**, and **OpenCode** through a single bundled [MCP](https://modelcontextprotocol.io) server.

Use `boundary_edit` to replace or delete a substantial region when naming its boundaries is simpler than repeating what is there. Use the harness's ordinary edit tool for small, exact substitutions. Use `boundary_read` when known start and end content identifies what you want to inspect, or to check uncertain boundaries before a large edit. Reading first is optional.

## Requirements

Node.js 22 or newer on `PATH`. Every harness starts the server as `node`. Nothing else is installed or built: the server is one committed JavaScript file with no dependencies.

## How addressing works

Both tools take one existing UTF-8 file and an array of ranges. Each end of a range is `{ "text": "...", "side": "before" | "after" }`. The anchor text must occur **exactly once in the entire file**, counting overlapping matches. Matching is literal and case-sensitive, including whitespace and line endings. `before` is the position immediately before the whole matched text and `after` is immediately after it. Positions do not snap to lines. Anchors may be inline or span lines, may overlap each other, and may be context outside the selected content.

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

For `The result is acceptable, provided retries are enabled.`, this replaces only `acceptable`. The region is the half-open interval from start to end, and it is replaced with exactly `replacement`. An empty replacement deletes it. **No spaces or line terminators are inferred, appended, or kept inside the selected span.** Everything outside it stays byte-for-byte unchanged. To replace a function without taking the next one, use the next function's signature with `side: "before"` as the end.

A side is a character position, never snapped to a line boundary. To replace the whole lines between two marker lines, include the start marker's line break in its text, and end the replacement with a line break:

```json
{ "start": { "text": "BEGIN\n", "side": "after" }, "end": { "text": "END", "side": "before" }, "replacement": "replaced\n" }
```

With `"BEGIN"` instead of `"BEGIN\n"`, the span would start with BEGIN's own line break, and the replacement would join the marker lines.

Every entry resolves against the **same original file**, not the result of earlier entries, and the whole batch is validated before anything is written. Missing or ambiguous anchors, reversed positions, unpaired surrogates, or overlapping regions leave the file unchanged. Shared or overlapping context anchors are fine when the regions themselves are disjoint. Adjacent regions are allowed. Equal start and end positions select an empty region, which inserts; two insertions at the same position, or an insertion strictly inside another replacement, are rejected.

The result gives an overall summary, a `replaced`, `deleted`, or `unchanged` outcome and the original span for each entry, selected and replacement sizes in lines and UTF-8 bytes, and a line-numbered diff. An edit with more than 2,000 removed and added lines together, such as more than 1,000 replaced lines, is not compared line by line; its diff shows the replaced lines as removed and added blocks. A byte-identical result is not written. Feedback is capped at 200 lines / 8 KiB, which the outcomes and the diff of a large batch share; what is left out is said.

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

A failure names the entry, the selector, and the cause, suggests a correction, and shows nearby candidate locations when there are any. A search for an ambiguous anchor stops after six matches and says so. Nothing is ever guessed or matched loosely. Once writing has begun, an I/O failure warns that the file may be partially modified.

## Limitations

- **Plain text only.** Results are text in every harness; there is no native diff view.
- **Reading is not protection against stale content.** Editing resolves anchors against the file as it is at that moment and overwrites whatever is between them. There are no snapshots, selection IDs, or reservations.
- **No coordination with other tools.** Calls for the same file, including through symlinks, run one at a time and in arrival order within one server process. The harness's own edit tools, other processes, and editors are not covered. A harness that tracks which files it has read may ask for a re-read after `boundary_edit` changed one.
- **One UTF-8 file per call.** An initial byte order mark is preserved and excluded from content and counts. Malformed UTF-8 is rejected. Line endings, indentation, and Unicode are never normalized. There are no cross-file transactions.
- **Literal anchors only.** No line numbers, occurrence counts, regular expressions, fuzzy matching, or syntax awareness.
- **A started call runs to completion.** Cancellation requests are ignored, so a write is never abandoned midway.

## Installation

Each harness reads committed files from this repository; there is no build or `npm install` step.

### Claude Code

```bash
claude plugin marketplace add hypnotox/boundary-edit
claude plugin install boundary-edit@boundary-edit

# Local checkout, for one session
claude --plugin-dir /absolute/path/to/boundary-edit
```

The tools appear as `mcp__plugin_boundary-edit_boundary-edit__boundary_edit` and `…__boundary_read`.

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

## Verification status

Model-driven calls of both tools have been observed in all five harnesses; in Codex, `boundary_edit` only with the server pre-approved. The marketplace and plugin install commands above have been run against this repository; for Antigravity, `agy plugin install` of a clone. [docs/topics/harness-loading.md](docs/topics/harness-loading.md) keeps the current per-harness record.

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
