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
    description: `Replace or delete multiple exact content-anchored regions in one existing UTF-8 file. ${matching} Resolve all edits against the same original content and validate the whole batch before writing. Overlapping regions and duplicate insertion points are rejected; shared context anchors are allowed. Replacement is literal: no inferred whitespace or retained terminators, so a replacement for whole lines ends with its own line break, such as "replaced\\n". No preflight or snapshot protection; current interior is overwritten. Validation failures leave the file unchanged, not a rollback promise after I/O failure. Prefer this over ordinary editing when expressing a substantial region's boundaries is simpler than reproducing its old contents. Feedback, including the diff preview, is bounded to 200 lines / 8 KiB.`,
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
