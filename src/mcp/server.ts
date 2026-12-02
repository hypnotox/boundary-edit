import type { Readable, Writable } from "node:stream";
import type { Tool, ToolResult } from "../tool.js";
import { encodeLine, readLines } from "./lines.js";
import { clientRoots } from "./roots.js";

interface ServerOptions {
  name: string;
  version: string;
  instructions: string;
  tools: Tool[];
  /** Experimental capabilities to declare, keyed by name. */
  experimental: Record<string, object>;
  /** How long to wait for the client to answer `roots/list`. */
  rootsTimeoutMs?: number;
}

// Newest first. A client asking for anything else is offered the newest.
// Earlier revisions require JSON-RPC batches, which this server does not accept.
const protocolVersions = ["2025-11-25", "2025-06-18"];
const parseError = -32700;
const invalidRequest = -32600;
const methodNotFound = -32601;
const invalidParams = -32602;

type Id = string | number | null | undefined;
type Params = Record<string, unknown> | undefined;

interface Message {
  jsonrpc?: string;
  id?: Id;
  method?: string;
  params?: Params;
  result?: Record<string, unknown>;
  error?: unknown;
}

/**
 * Serve tools over newline-delimited JSON-RPC, the MCP stdio transport.
 * Resolves when the input ends or replies can no longer be written, once every
 * started call has finished.
 */
export async function serve(options: ServerOptions, input: Readable, output: Writable) {
  const running = new Set<Promise<void>>();
  let clientHasRoots = false;

  const send = (message: Message) => {
    output.write(encodeLine({ jsonrpc: "2.0", ...message }));
  };
  const fail = (id: Id, code: number, message: string) => send({ id, error: { code, message } });
  const roots = clientRoots({
    request: (id) => send({ id, method: "roots/list" }),
    timeoutMs: options.rootsTimeoutMs ?? 3000,
  });

  const initialize = (params: Params) => {
    clientHasRoots = Boolean((params?.capabilities as Params)?.roots);
    const requested = params?.protocolVersion;
    return {
      protocolVersion:
        protocolVersions.find((version) => version === requested) ?? protocolVersions[0],
      capabilities: { tools: {}, experimental: options.experimental },
      serverInfo: { name: options.name, version: options.version },
      instructions: options.instructions,
    };
  };

  const listTools = () => ({
    tools: options.tools.map(({ name, title, description, inputSchema, annotations, meta }) => ({
      name,
      title,
      description,
      inputSchema,
      annotations,
      _meta: meta,
    })),
  });

  const call = async (id: Id, params: Params) => {
    const tool = options.tools.find((candidate) => candidate.name === params?.name);
    if (!tool) return fail(id, invalidParams, `Unknown tool: ${String(params?.name)}`);
    const result = await tool
      .run(params?.arguments ?? {}, {
        meta: params?._meta,
        roots: async () => (clientHasRoots ? roots.list() : undefined),
      })
      .catch(
        (error: unknown): ToolResult => ({
          text: error instanceof Error ? error.message : String(error),
          isError: true,
        }),
      );
    send({
      id,
      result: { content: [{ type: "text", text: result.text }], isError: result.isError },
    });
  };
  const start = (work: Promise<void>) => {
    const tracked: Promise<void> = work.finally(() => running.delete(tracked));
    running.add(tracked);
  };

  const handleRequest = (id: Id, method: string, params: Params) => {
    switch (method) {
      case "initialize":
        return send({ id, result: initialize(params) });
      case "ping":
        return send({ id, result: {} });
      case "tools/list":
        return send({ id, result: listTools() });
      case "tools/call":
        return start(call(id, params));
      default:
        // Clients probing newer methods, such as `server/discover`, fall back on this error.
        return fail(id, methodNotFound, `Method not found: ${method}`);
    }
  };

  const handle = ({ id, method, params, result }: Message) => {
    if (method === undefined) {
      if (typeof id === "string") roots.answer(id, result);
    } else if (id !== undefined) {
      handleRequest(id, method, params);
    } else if (method === "notifications/roots/list_changed") {
      roots.forget();
    }
  };

  const receive = (line: string) => {
    if (!line.trim()) return;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return fail(null, parseError, "Parse error");
    }
    if (!message || typeof message !== "object" || Array.isArray(message)) {
      return fail(null, invalidRequest, "Invalid request");
    }
    handle(message as Message);
  };

  const outputLost = new Promise<void>((resolve) => {
    output.on("error", () => resolve());
  });
  await Promise.race([readLines(input, receive), outputLost]);
  input.destroy();
  roots.close();
  await Promise.all(running);
}
