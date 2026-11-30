/** What one tool call knows about its client, supplied by the transport. */
export interface CallContext {
  /** The call's `_meta`, passed through untouched. */
  meta: unknown;
  /** The client's workspace roots as paths; undefined when it reports none. */
  roots: () => Promise<string[] | undefined>;
}

export interface ToolResult {
  text: string;
  isError: boolean;
}

/** The contract between the transport, which serves tools, and the tools themselves. */
export interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: object;
  annotations: Record<string, boolean>;
  run: (input: unknown, context: CallContext) => Promise<ToolResult>;
}
