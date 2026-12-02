import { type RangeSelectors, resolveRanges } from "../editing/ranges.js";
import { operationError } from "../feedback/diagnostics.js";
import { readReport } from "../feedback/read-report.js";
import { withFileQueue } from "../host/file-queue.js";
import { readCurrentFile } from "../host/files.js";
import { resolveTarget } from "../host/workspace.js";
import type { CallContext } from "../tool.js";
import { defineTool } from "./define-tool.js";
import { alwaysLoad, matching } from "./guidance.js";
import { pathSchema, selectorProperties } from "./inputs.js";
import type { JsonSchema } from "./schema.js";

interface ReadInput {
  path: string;
  ranges: RangeSelectors[];
  maxLines?: number | "all";
}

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
      return readReport(shown, text, resolveRanges(text, params.ranges), params.maxLines);
    });
    // Any invalid range flags the call, keeping successful content and every
    // available diagnostic without re-truncating complete sections.
    return { text: report.text, isError: report.failed };
  } catch (error) {
    throw operationError("boundary_read", shown, error, false);
  }
}

export const boundaryRead = defineTool<ReadInput>(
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
    meta: alwaysLoad,
  },
  read,
);
