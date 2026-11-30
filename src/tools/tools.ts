import { promises as fs } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { BoundaryError, replaceRanges, resolveRanges } from "../editing/ranges.js";
import { generateDiffString } from "../feedback/diff.js";
import {
  boundaryDiagnostic,
  boundedOutput,
  displayPath,
  operationError,
  readFeedback,
  span,
} from "../feedback/feedback.js";
import { codexSandboxCwd, codexWriteDenial } from "../host/codex.js";
import { expandPath, readCurrentFile, withFileQueue } from "../host/files.js";
import { baseDirectory } from "../host/workspace.js";
import { type JsonSchema, validate } from "./schema.js";

/** What one tool call knows about its client, supplied by the transport. */
export interface CallContext {
  /** The call's `_meta`, passed through untouched. */
  meta: unknown;
  /** Workspace roots the client reports; undefined when it reports none. */
  roots: () => Promise<string[] | undefined>;
}

interface ToolResult {
  text: string;
  isError: boolean;
}

export interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: JsonSchema;
  annotations: Record<string, boolean>;
  run: (input: unknown, context: CallContext) => Promise<ToolResult>;
}

interface Endpoint {
  text: string;
  side: "before" | "after";
}
interface Selectors {
  start: Endpoint;
  end: Endpoint;
}
interface ReadInput {
  path: string;
  ranges: Selectors[];
  maxLines?: number | "all";
}
interface EditInput {
  path: string;
  edits: (Selectors & { replacement: string })[];
}

const pathSchema: JsonSchema = {
  type: "string",
  minLength: 1,
  description:
    "Existing UTF-8 file. Prefer an absolute path. A relative path resolves against the session's workspace root, not a subdirectory or worktree you have moved into, and fails when no single root is known. Supports ~/ and a leading @.",
};
const endpointSchema: JsonSchema = {
  type: "object",
  properties: {
    text: {
      type: "string",
      minLength: 1,
      description:
        "Globally unique literal content, inline or multiline, including exact whitespace and line endings. To put a boundary at the start of the line after this text, include the line break in the text.",
    },
    side: {
      type: "string",
      enum: ["before", "after"],
      description:
        'Character position immediately before or after the entire matched text, never snapped to a line boundary: after "BEGIN" is before that line\'s own line break.',
    },
  },
  required: ["text", "side"],
  additionalProperties: false,
};
const selectorProperties = { start: endpointSchema, end: endpointSchema };
const readSchema: JsonSchema = {
  type: "object",
  properties: {
    path: pathSchema,
    ranges: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        properties: selectorProperties,
        required: ["start", "end"],
        additionalProperties: false,
      },
    },
    maxLines: {
      anyOf: [
        { type: "integer", minimum: 1 },
        { type: "string", enum: ["all"] },
      ],
      description:
        "Output only: total content-line budget per range (default 40), or all selected content; always subject to the overall 8 KiB ceiling.",
    },
  },
  required: ["path", "ranges"],
  additionalProperties: false,
};
const editSchema: JsonSchema = {
  type: "object",
  properties: {
    path: pathSchema,
    edits: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        properties: {
          ...selectorProperties,
          replacement: {
            type: "string",
            description:
              "Exact replacement; empty deletes. No spaces or line terminators are inferred or preserved inside the selected span, so a replacement for whole lines ends with its own line break.",
          },
        },
        required: ["start", "end", "replacement"],
        additionalProperties: false,
      },
    },
  },
  required: ["path", "edits"],
  additionalProperties: false,
};

const matching =
  'Both endpoints use globally unique literal text and a before/after side. A side is an exact character position, never snapped to a line boundary: after "BEGIN" is before that line\'s line break, so the span would start with it. To select the whole lines between marker lines BEGIN and END, use start {"text": "BEGIN\\n", "side": "after"} and end {"text": "END", "side": "before"}. The selected span is half-open. Matching is case-sensitive, including whitespace and line endings (\\r\\n in CRLF files).';

/** Guidance a client may show the model alongside the tool list. */
export const instructions =
  "Prefer boundary_edit for replacing or deleting substantial regions when expressing their boundaries is simpler than reproducing their old contents; use ordinary editing for small, exact substitutions. Use one edits array per file: all endpoints resolve against the original content. Supply exactly the replacement wanted, including any whitespace or terminators inside the selected span; context anchors outside that span remain untouched. Use boundary_read when known start/end content identifies the region to inspect, or to validate uncertain boundaries before a substantial boundary_edit; reading first is optional.";

function diagnosticError(text: string, error: unknown) {
  return error instanceof BoundaryError
    ? new Error(boundaryDiagnostic(text, error), { cause: error })
    : error;
}

/**
 * The file a call addresses, and the path to show for it. A relative path is
 * shown resolved, so the result states which file was actually used.
 */
async function resolveTarget(path: string, context: CallContext) {
  const local = expandPath(path);
  if (isAbsolute(local)) return { absolutePath: resolve(local), shown: path };
  const base = await baseDirectory({
    sandboxCwd: codexSandboxCwd(context.meta),
    roots: context.roots,
  });
  const absolutePath = resolve(base, local);
  return { absolutePath, shown: absolutePath };
}

async function edit(params: EditInput, context: CallContext) {
  let writeStarted = false;
  let text = "";
  let shown = params.path;
  const locate = async () => {
    const target = await resolveTarget(params.path, context);
    shown = target.shown;
    const denial = await codexWriteDenial(context.meta, target.absolutePath);
    if (denial) throw new Error(denial);
    return target.absolutePath;
  };
  try {
    return await withFileQueue(locate, async (absolutePath) => {
      const current = await readCurrentFile(absolutePath);
      text = current.text;
      const result = replaceRanges(text, params.edits);
      if (result.errors) {
        throw new Error(
          boundedOutput(
            result.errors
              .map(
                ({ index, error }) =>
                  `Edit ${index + 1}: ${String((diagnosticError(text, error) as Error).message)}`,
              )
              .join("\n\n"),
          ).text,
        );
      }
      const next = Buffer.from(current.bom + result.text, "utf8");
      const changed = !current.bytes.equals(next);
      const diff = boundedOutput(generateDiffString(text, result.text));
      const summary = boundedOutput(
        `${displayPath(shown)} | ${result.entries.length} edits | ${changed ? "changed" : "unchanged"}\n` +
          result.entries
            .map(
              (entry) =>
                `Edit ${entry.index + 1}: ${entry.outcome} | original ${span(entry)} | ${entry.selected.lines} lines, ${entry.selected.bytes} bytes → ${entry.replacement.lines} lines, ${entry.replacement.bytes} bytes`,
            )
            .join("\n") +
          (diff.truncated
            ? "\n[Diff preview truncated; read the file to inspect the result.]"
            : ""),
      ).text;
      const output = boundedOutput(summary + (diff.text ? `\n\n${diff.text}` : "")).text;
      // Byte-identical results skip writing. An I/O failure after this point
      // does not guarantee unchanged bytes.
      if (changed) {
        writeStarted = true;
        await fs.writeFile(absolutePath, next);
      }
      return { text: output, isError: false };
    });
  } catch (error) {
    throw operationError("boundary_edit", shown, diagnosticError(text, error), writeStarted);
  }
}

async function read(params: ReadInput, context: CallContext) {
  let shown = params.path;
  const locate = async () => {
    const target = await resolveTarget(params.path, context);
    shown = target.shown;
    return target.absolutePath;
  };
  try {
    // Queue only this read: no reservation persists for a later edit.
    const report = await withFileQueue(locate, async (absolutePath) => {
      const { text } = await readCurrentFile(absolutePath);
      return readFeedback(shown, text, resolveRanges(text, params.ranges), params.maxLines);
    });
    // Any invalid range flags the call, keeping successful content and every
    // available diagnostic without re-truncating complete sections.
    return { text: report.text, isError: report.failed };
  } catch (error) {
    throw operationError("boundary_read", shown, error, false);
  }
}

function tool<Input>(
  definition: Omit<Tool, "run">,
  execute: (input: Input, context: CallContext) => Promise<ToolResult>,
): Tool {
  return {
    ...definition,
    async run(input, context) {
      const problems = validate(definition.inputSchema, input);
      if (problems.length) {
        return {
          text: boundedOutput(
            `Invalid arguments for ${definition.name}. No changes were made.\n${problems.map((problem) => `- ${problem}`).join("\n")}`,
          ).text,
          isError: true,
        };
      }
      try {
        return await execute(input as Input, context);
      } catch (error) {
        return { text: error instanceof Error ? error.message : String(error), isError: true };
      }
    },
  };
}

export const tools: Tool[] = [
  tool<EditInput>(
    {
      name: "boundary_edit",
      title: "Boundary edit",
      description: `Replace or delete multiple exact content-anchored regions in one existing UTF-8 file. ${matching} Resolve all edits against the same original content and validate the whole batch before writing. Overlapping regions and duplicate insertion points are rejected; shared context anchors are allowed. Replacement is literal: no inferred whitespace or retained terminators, so a replacement for whole lines ends with its own line break, such as "replaced\\n". No preflight or snapshot protection; current interior is overwritten. Validation failures leave the file unchanged, not a rollback promise after I/O failure. Prefer this over ordinary editing when expressing a substantial region's boundaries is simpler than reproducing its old contents. Feedback, including the diff preview, is bounded to 200 lines / 8 KiB.`,
      inputSchema: editSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    edit,
  ),
  tool<ReadInput>(
    {
      name: "boundary_read",
      title: "Boundary read",
      description: `Read multiple content-anchored ranges in one existing UTF-8 file without modifying it. ${matching} Returns actual content, exact line:column spans and sizes per range. maxLines is output-only: default 40 content lines per range, a positive integer budget, or all. Larger ranges show beginning/end excerpts with omission markers; the entire response is capped at 8 KiB, including long lines and multiple ranges. Reports each range's success or diagnostic within that ceiling. Stateless: no snapshots, selection IDs or reservations; editing re-resolves current content. It can validate uncertain boundaries before a substantial boundary_edit; reading first is optional.`,
      inputSchema: readSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    read,
  ),
];
