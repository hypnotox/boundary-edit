import { PassThrough } from "node:stream";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import type { CallContext, Tool } from "../tool.js";
import { serve } from "./server.js";

interface Reply {
  id?: string | number | null;
  method?: string;
  result?: { protocolVersion?: string; content?: { text: string }[] };
  error?: { code: number; message: string };
}

/** A client on in-memory streams, so timing and malformed input are controllable. */
function connect(run: Tool["run"], rootsTimeoutMs = 40) {
  const input = new PassThrough();
  const output = new PassThrough();
  const received: Reply[] = [];
  const waiting: ((reply: Reply) => void)[] = [];
  let buffered = "";
  output.setEncoding("utf8");
  output.on("data", (chunk: string) => {
    buffered += chunk;
    for (let end = buffered.indexOf("\n"); end !== -1; end = buffered.indexOf("\n")) {
      const reply = JSON.parse(buffered.slice(0, end)) as Reply;
      buffered = buffered.slice(end + 1);
      const next = waiting.shift();
      if (next) next(reply);
      else received.push(reply);
    }
  });
  const tool: Tool = {
    name: "probe",
    title: "Probe",
    description: "Test tool.",
    inputSchema: { type: "object" },
    annotations: {},
    run,
  };
  const done = serve(
    {
      name: "test",
      version: "0",
      instructions: "",
      tools: [tool],
      experimental: {},
      rootsTimeoutMs,
    },
    input,
    output,
  );
  const client = {
    done,
    raw: (text: string) => void input.write(text),
    onWire: (listener: (chunk: string) => void) => void output.on("data", listener),
    send: (message: object) =>
      void input.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`),
    next: () =>
      new Promise<Reply>((resolve) => {
        const ready = received.shift();
        if (ready) resolve(ready);
        else waiting.push(resolve);
      }),
    async initialize(roots: boolean) {
      client.send({
        id: "init",
        method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: roots ? { roots: {} } : {} },
      });
      return client.next();
    },
    call: (id: number, args: object = {}) =>
      client.send({ id, method: "tools/call", params: { name: "probe", arguments: args } }),
    end: () => void input.end(),
  };
  return client;
}

const echo: Tool["run"] = async (input) => ({ text: JSON.stringify(input), isError: false });
const rootsOf: Tool["run"] = async (_input, call: CallContext) => ({
  text: JSON.stringify((await call.roots()) ?? null),
  isError: false,
});
const text = (reply: Reply) => reply.result?.content?.[0]?.text ?? "";

describe("MCP stdio server", () => {
  const open: ReturnType<typeof connect>[] = [];
  const start = (...args: Parameters<typeof connect>) => {
    const client = connect(...args);
    open.push(client);
    return client;
  };
  afterEach(async () => {
    for (const client of open.splice(0)) {
      client.end();
      await client.done;
    }
  });

  it("ends a message at a line feed only, and keeps its replies on one line for any reader", async () => {
    const client = start(async (input) => ({
      text: (input as { value: string }).value,
      isError: false,
    }));
    let wire = "";
    client.onWire((chunk) => (wire += chunk));
    const value = "a\u2028b\u2029c\rd";
    client.call(1, { value });
    expect(text(await client.next())).toBe(value);
    // JSON carries these separators unescaped; some line readers split on them.
    expect(wire).not.toMatch(/[\u2028\u2029]/);
    client.raw(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" })}\r\n`);
    expect(await client.next()).toMatchObject({ id: 2, result: {} });
  });

  it("reports unparseable and non-object input without stopping", async () => {
    const client = start(echo);
    client.raw("{not json\n");
    expect(await client.next()).toMatchObject({ id: null, error: { code: -32700 } });
    client.raw("[]\n\n");
    expect(await client.next()).toMatchObject({ id: null, error: { code: -32600 } });
    client.send({ id: 3, method: "ping" });
    expect(await client.next()).toMatchObject({ id: 3 });
  });

  it("offers its newest protocol version to a client asking for one it does not speak", async () => {
    const client = start(echo);
    client.send({ id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } });
    expect((await client.next()).result?.protocolVersion).toBe("2025-11-25");
  });

  it("answers a later call while an earlier one is still running", async () => {
    let release: () => void = () => {};
    const blocked = new Promise<void>((resolve) => (release = resolve));
    const client = start(async (input) => {
      if ((input as { wait?: boolean }).wait) await blocked;
      return { text: "done", isError: false };
    });
    client.call(1, { wait: true });
    client.call(2);
    expect((await client.next()).id).toBe(2);
    client.send({ method: "notifications/cancelled", params: { requestId: 1 } });
    release();
    // The cancelled call still completes and is answered.
    expect((await client.next()).id).toBe(1);
  });

  it("turns a tool that throws into an error result", async () => {
    const client = start(async () => {
      throw new Error("boom");
    });
    client.call(1);
    expect((await client.next()).result).toMatchObject({
      isError: true,
      content: [{ text: "boom" }],
    });
  });

  it("does not ask a client without the roots capability", async () => {
    const client = start(rootsOf);
    await client.initialize(false);
    client.call(1);
    expect(text(await client.next())).toBe("null");
  });

  it("asks again after an unanswered or failed roots request instead of remembering it", async () => {
    const client = start(rootsOf);
    await client.initialize(true);
    client.call(1);
    const unanswered = await client.next();
    expect(unanswered.method).toBe("roots/list");
    expect(text(await client.next())).toBe("null");
    client.call(2);
    const failed = await client.next();
    expect(failed.method).toBe("roots/list");
    client.send({ id: failed.id, error: { code: -32603, message: "nope" } });
    expect(text(await client.next())).toBe("null");
    client.call(3);
    const asked = await client.next();
    expect(asked.method).toBe("roots/list");
    const here = process.cwd();
    client.send({
      id: asked.id,
      result: { roots: [{ uri: pathToFileURL(here).href }, { uri: "https://example.invalid/x" }] },
    });
    expect(JSON.parse(text(await client.next()))).toEqual([here]);
    // A real answer is kept until the client announces a change.
    client.call(4);
    expect(JSON.parse(text(await client.next()))).toEqual([here]);
  });

  it("does not ask a client that is gone", async () => {
    let release = () => {};
    const closed = new Promise<void>((resolve) => {
      release = resolve;
    });
    const client = start(async (input, call) => {
      await closed;
      return rootsOf(input, call);
    }, 60_000);
    await client.initialize(true);
    client.call(1);
    client.end();
    // The call reaches for the roots only after the input has ended.
    setTimeout(release, 20);
    expect(text(await client.next())).toBe("null");
    await client.done;
  });

  it("finishes a call that is waiting for roots when the input closes", async () => {
    const client = start(rootsOf, 60_000);
    await client.initialize(true);
    client.call(1);
    expect((await client.next()).method).toBe("roots/list");
    client.end();
    expect(text(await client.next())).toBe("null");
    await client.done;
  });
});
