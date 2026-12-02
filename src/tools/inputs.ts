import type { JsonSchema } from "./schema.js";

/** Input schema parts both tools share. */
export const pathSchema: JsonSchema = {
  type: "string",
  minLength: 1,
  description:
    "Existing UTF-8 file, preferably as an absolute path. A relative path resolves against the session's workspace root, not a directory or worktree you have moved into.",
};

const copied = "copied exactly from the file, inline or multiline";
const lineBreak =
  "To put a boundary at the start of the line after this text, include the line break in the text.";

function endpointSchema(text: string, more: Record<string, JsonSchema> = {}): JsonSchema {
  return {
    type: "object",
    properties: {
      text: { type: "string", minLength: 1, description: text },
      side: {
        type: "string",
        enum: ["before", "after"],
        description:
          "Immediately before or after the whole text, never snapped to a line boundary.",
      },
      ...more,
    },
    required: ["text", "side"],
    additionalProperties: false,
  };
}

export const selectorProperties = {
  start: endpointSchema(`Text that occurs exactly once, ${copied}. ${lineBreak}`),
  end: endpointSchema(
    `Text ${copied}; it must occur exactly once unless occurrence is "next". ${lineBreak}`,
    {
      occurrence: {
        type: "string",
        enum: ["unique", "next"],
        description:
          '"unique" (the default): the text occurs exactly once. "next": its first occurrence after the start text, for a repeated end such as the next closing-brace line or heading. The first match wins, even partway through a line ("  }\\n" also matches the end of "    }\\n"), so check the region with boundary_read.',
      },
    },
  ),
};
