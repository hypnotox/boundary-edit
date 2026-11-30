import type { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";

/** What a tool learns about the call from the protocol layer. */
export interface CallInfo {
  /** The request's `_meta`, passed through untouched. */
  meta: unknown;
  /** The client's workspace roots as paths; undefined when it reports none. */
  roots: () => Promise<string[] | undefined>;
}

export interface ServedTool {
  name: string;
  title: string;
  description: string;
  inputSchema: object;
  annotations: object;
  run: (input: unknown, call: CallInfo) => Promise<{ text: string; isError: boolean }>;
}

export interface ServerOptions {
  name: string;
  version: string;
  instructions: string;
  tools: ServedTool[];
  /** Experimental capabilities to declare, keyed by name. */
  experimental: Record<string, object>;
  /** How long to wait for the client to answer `roots/list`. */
  rootsTimeoutMs?: number;
}

// Newest first. A client asking for anything else is offered the newest.
// Earlier revisions require JSON-RPC batches, which this server does not accept.
const protocolVersions = ["2025-11-25", "2025-06-18"];
const methodNotFound = -32601;
const invalidParams = -32602;

interface Message {
  jsonrpc?: string;
  id?: string | number | null | undefined;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: unknown;
}

/**
 * Serve tools over newline-delimited JSON-RPC, the MCP stdio transport.
 * Resolves when the input ends and every started call has answered.
 */
export function serve(options: ServerOptions, input: Readable, output: Writable) {
  const pending = new Map<string, (message: Message) => void>();
  const running = new Set<Promise<void>>();
  let clientHasRoots = false;
  let roots: Promise<string[] | undefined> | undefined;
  let nextId = 0;

  const send = (message: Message) => {
    // Escape the separators some line readers split on, so a reply stays one line for any client.
    const line = JSON.stringify({ jsonrpc: "2.0", ...message }).replace(
      /[\u2028\u2029]/g,
      (separator) => (separator === "\u2028" ? "\\u2028" : "\\u2029"),
    );
    output.write(`${line}\n`);
  };
  const fail = (id: Message["id"], code: number, message: string) =>
    send({ id, error: { code, message } });

  const requestRoots = () =>
    new Promise<string[] | undefined>((resolve) => {
      const id = `roots-${++nextId}`;
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve(undefined);
      }, options.rootsTimeoutMs ?? 3000);
      timer.unref();
      pending.set(id, (message) => {
        clearTimeout(timer);
        const listed = message.result?.roots;
        if (!Array.isArray(listed)) return resolve(undefined);
        const paths: string[] = [];
        for (const root of listed) {
          try {
            paths.push(fileURLToPath((root as { uri: string }).uri));
          } catch {
            // Only local file roots can anchor a path.
          }
        }
        resolve(paths);
      });
      send({ id, method: "roots/list" });
    });
  // One answer serves every call until the client announces a change. A
  // request that failed or timed out is not remembered, so the next call asks again.
  const listRoots = async () => {
    if (!clientHasRoots) return undefined;
    roots ??= requestRoots();
    const request = roots;
    const listed = await request;
    if (listed === undefined && roots === request) roots = undefined;
    return listed;
  };

  const call = async (id: Message["id"], params: Message["params"]) => {
    const tool = options.tools.find((candidate) => candidate.name === params?.name);
    if (!tool) return fail(id, invalidParams, `Unknown tool: ${String(params?.name)}`);
    const result = await tool
      .run(params?.arguments ?? {}, { meta: params?._meta, roots: listRoots })
      .catch((error: unknown) => ({
        text: error instanceof Error ? error.message : String(error),
        isError: true,
      }));
    send({
      id,
      result: { content: [{ type: "text", text: result.text }], isError: result.isError },
    });
  };

  const handle = (message: Message) => {
    const { id, method, params } = message;
    if (method === undefined) {
      if (typeof id === "string") {
        const resolve = pending.get(id);
        pending.delete(id);
        resolve?.(message);
      }
      return;
    }
    if (id === undefined) {
      if (method === "notifications/roots/list_changed") roots = undefined;
      return;
    }
    if (method === "initialize") {
      clientHasRoots = Boolean(
        (params?.capabilities as Record<string, unknown> | undefined)?.roots,
      );
      const requested = params?.protocolVersion;
      send({
        id,
        result: {
          protocolVersion:
            protocolVersions.find((version) => version === requested) ?? protocolVersions[0],
          capabilities: { tools: {}, experimental: options.experimental },
          serverInfo: { name: options.name, version: options.version },
          instructions: options.instructions,
        },
      });
    } else if (method === "ping") {
      send({ id, result: {} });
    } else if (method === "tools/list") {
      send({
        id,
        result: {
          tools: options.tools.map(({ name, title, description, inputSchema, annotations }) => ({
            name,
            title,
            description,
            inputSchema,
            annotations,
          })),
        },
      });
    } else if (method === "tools/call") {
      const work: Promise<void> = call(id, params).finally(() => running.delete(work));
      running.add(work);
    } else {
      // Clients probing newer methods, such as `server/discover`, fall back on this error.
      fail(id, methodNotFound, `Method not found: ${method}`);
    }
  };

  const receive = (line: string) => {
    if (!line.trim()) return;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return fail(null, -32700, "Parse error");
    }
    if (!message || typeof message !== "object" || Array.isArray(message)) {
      return fail(null, -32600, "Invalid request");
    }
    handle(message as Message);
  };

  return new Promise<void>((resolve) => {
    // Messages end at a line feed only. Generic line readers also split at
    // U+2028 and U+2029, which JSON carries unescaped inside strings.
    let buffered = "";
    input.setEncoding("utf8");
    input.on("data", (chunk: string) => {
      buffered += chunk;
      for (let end = buffered.indexOf("\n"); end !== -1; end = buffered.indexOf("\n")) {
        const line = buffered.slice(0, end);
        buffered = buffered.slice(end + 1);
        receive(line.endsWith("\r") ? line.slice(0, -1) : line);
      }
    });
    input.on("end", () => {
      receive(buffered);
      // The client is gone: stop waiting for its answers so started calls can finish.
      for (const answer of pending.values()) answer({});
      pending.clear();
      void Promise.all(running).then(() => resolve());
    });
  });
}
