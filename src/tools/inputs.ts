import type { JsonSchema } from "./schema.js";

/** Input schema parts both tools share. */
export const pathSchema: JsonSchema = {
  type: "string",
  minLength: 1,
  description:
    "Existing UTF-8 file. Prefer an absolute path. A relative path resolves against the session's workspace root, not a subdirectory or worktree you have moved into, and fails when no single root is known. Supports ~/ and a leading @.",
};

const exact = "inline or multiline, including exact whitespace and line endings";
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
          'Character position immediately before or after the entire matched text, never snapped to a line boundary: after "BEGIN" is before that line\'s own line break.',
      },
      ...more,
    },
    required: ["text", "side"],
    additionalProperties: false,
  };
}

export const selectorProperties = {
  start: endpointSchema(`Globally unique literal content, ${exact}. ${lineBreak}`),
  end: endpointSchema(
    `Literal content, ${exact}; globally unique unless occurrence is "next". ${lineBreak}`,
    {
      occurrence: {
        type: "string",
        enum: ["unique", "next"],
        description:
          '"unique" (the default): the text must occur exactly once in the file. "next": use the first occurrence that begins after the start anchor\'s text, for a generic end such as the next closing-brace line or the next heading. The first match wins, so include the exact indentation of the line you mean; one that begins inside the start anchor\'s text and extends past its end is an error, and one wholly inside it is not considered.',
      },
    },
  ),
};
