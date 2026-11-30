import { boundedOutput } from "../feedback/limits.js";
import type { CallContext, Tool, ToolResult } from "../tool.js";
import { type JsonSchema, validate } from "./schema.js";

/** A tool that validates its arguments against its own schema and reports failures as results. */
export function defineTool<Input>(
  definition: Omit<Tool, "run"> & { inputSchema: JsonSchema },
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
