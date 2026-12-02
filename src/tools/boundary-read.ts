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
      description: "One object per region, each with start and end.",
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
        'Output only, never the selection: content lines shown per region (default 40) or "all".',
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
    // The line break ends the first line, which omp shows as the tool's summary.
    description: `Read regions of one existing UTF-8 file without changing it, naming each by the text at its two ends.\n${matching} Returns each region's content and its exact [line:column, line:column) span, within an 8 KiB response. Use it to check a region whose ends you are unsure of before a substantial boundary_edit.`,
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
