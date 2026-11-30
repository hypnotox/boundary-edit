import type { JsonSchema } from "./schema.js";

/** Input schema parts both tools share. */
export const pathSchema: JsonSchema = {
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

export const selectorProperties = { start: endpointSchema, end: endpointSchema };
