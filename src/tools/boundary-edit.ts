import { promises as fs } from "node:fs";
import { type RangeReplacement, replaceRanges } from "../editing/ranges.js";
import { failureReason, operationError } from "../feedback/diagnostics.js";
import { editReport } from "../feedback/edit-report.js";
import { boundedOutput } from "../feedback/limits.js";
import { nearMissSearch } from "../feedback/near-miss.js";
import { codexWriteDenial } from "../host/codex.js";
import { withFileQueue } from "../host/file-queue.js";
import { readCurrentFile } from "../host/files.js";
import { resolveTarget } from "../host/workspace.js";
import type { CallContext } from "../tool.js";
import { defineTool } from "./define-tool.js";
import { alwaysLoad, matching } from "./guidance.js";
import { pathSchema, selectorProperties } from "./inputs.js";
import type { JsonSchema } from "./schema.js";

interface EditInput {
  path: string;
  edits: RangeReplacement[];
}

const editSchema: JsonSchema = {
  type: "object",
  properties: {
    path: pathSchema,
    edits: {
      type: "array",
      description:
        "An array with one object per region, each with start, end and replacement; not a JSON string.",
      minItems: 1,
      items: {
        type: "object",
        properties: {
          ...selectorProperties,
          replacement: {
            type: "string",
            description:
              "Exact new text for the region; empty deletes. Nothing is added or kept inside the region, so a whole-line replacement ends with its own line break.",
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

async function edit(params: EditInput, context: CallContext) {
  let writeStarted = false;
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
      const { text } = current;
      const result = replaceRanges(text, params.edits);
      if (result.errors) {
        const nearMiss = nearMissSearch(text);
        throw new Error(
          boundedOutput(
            result.errors
              .map(
                ({ index, error }) => `Edit ${index + 1}: ${failureReason(text, error, nearMiss)}`,
              )
              .join("\n\n"),
          ).text,
        );
      }
      const next = Buffer.from(current.bom + result.text, "utf8");
      const changed = !current.bytes.equals(next);
      const output = editReport(shown, text, result, changed);
      // Byte-identical results skip writing. An I/O failure after this point
      // does not guarantee unchanged bytes.
      if (changed) {
        writeStarted = true;
        await fs.writeFile(absolutePath, next);
      }
      return { text: output, isError: false };
    });
  } catch (error) {
    throw operationError("boundary_edit", shown, error, writeStarted);
  }
}

export const boundaryEdit = defineTool<EditInput>(
  {
    name: "boundary_edit",
    title: "Boundary edit",
    // The line break ends the first line, which omp shows as the tool's summary.
    description: `Replace or delete regions of one existing UTF-8 file by naming the text at each region's two ends instead of reproducing its contents.\n${matching} Only the text between the two boundaries is replaced, by replacement exactly as given (empty deletes); an anchor belongs to the region only if its side puts it inside. Text outside is kept, so do not repeat it, and end a whole-line replacement with its own line break. To insert, give start and end the same anchor and side. Give all of a file's regions in one call: they resolve against the original file and may share anchors but not overlap, and nothing is written unless all are valid.`,
    inputSchema: editSchema,
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
    meta: alwaysLoad,
  },
  edit,
);
