// Drives the committed bundle exactly as a harness does: a child process
// speaking newline-delimited JSON-RPC on its standard streams.
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const repository = resolve(import.meta.dirname, "..");
const bundle = join(repository, "server", "boundary-edit.mjs");
const original = "prefix\nSTART\nold\nEND\nsuffix\n";
const selectors = {
  start: { text: "START", side: "before" },
  end: { text: "END", side: "after" },
};

interface Reply {
  result?: {
    protocolVersion?: string;
    capabilities?: { tools?: object; experimental?: object };
    serverInfo?: { name: string };
    instructions?: string;
    tools?: {
      name: string;
      inputSchema: { required: string[] };
      annotations: { readOnlyHint: boolean };
      _meta?: Record<string, unknown>;
    }[];
    content?: { text: string }[];
    isError?: boolean;
  };
  error?: { code: number; message: string };
}

class Client {
  readonly requests: string[] = [];
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly waiting = new Map<number, (reply: Reply) => void>();
  private roots: string[] | undefined;
  private nextId = 0;
  readonly exited: Promise<number | null>;

  constructor(cwd: string, roots?: string[], { answersRoots = true } = {}) {
    this.roots = roots;
    this.child = spawn(process.execPath, [bundle], { cwd });
    this.exited = new Promise((done) => this.child.on("exit", done));
    createInterface({ input: this.child.stdout }).on("line", (line) => {
      const message = JSON.parse(line);
      if (message.method) {
        this.requests.push(message.method);
        if (message.method === "roots/list" && answersRoots) {
          this.write({
            id: message.id,
            result: {
              roots: (this.roots ?? []).map((root) => ({ uri: pathToFileURL(root).href })),
            },
          });
        }
        return;
      }
      this.waiting.get(message.id)?.(message);
      this.waiting.delete(message.id);
    });
  }
  private write(message: object) {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  }
  request(method: string, params?: object) {
    const id = ++this.nextId;
    return new Promise<Reply>((done) => {
      this.waiting.set(id, done);
      this.write({ id, method, params });
    });
  }
  notify(method: string) {
    this.write({ method });
  }
  setRoots(roots: string[]) {
    this.roots = roots;
    this.notify("notifications/roots/list_changed");
  }
  async initialize(protocolVersion = "2025-06-18") {
    const reply = await this.request("initialize", {
      protocolVersion,
      capabilities: this.roots ? { roots: { listChanged: true } } : {},
      clientInfo: { name: "test", version: "0" },
    });
    this.notify("notifications/initialized");
    return reply;
  }
  async call(name: string, args: object, meta?: object) {
    const reply = await this.request("tools/call", { name, arguments: args, _meta: meta });
    return {
      isError: reply.result?.isError,
      text: reply.result?.content?.[0]?.text,
    };
  }
  stopReading() {
    // Writing to a server that has exited is expected here.
    this.child.stdin.on("error", () => {});
    this.child.stdout.destroy();
  }
  close() {
    this.child.stdin.end();
    return this.exited;
  }
}

describe("bundled MCP server over stdio", () => {
  let directory: string;
  let path: string;
  const clients: Client[] = [];
  const start = (...options: ConstructorParameters<typeof Client>) => {
    const client = new Client(...options);
    clients.push(client);
    return client;
  };
  beforeEach(async () => {
    directory = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "boundary-edit-server-")));
    path = join(directory, "target.txt");
    await fs.writeFile(path, original);
  });
  afterEach(async () => {
    await Promise.all(clients.splice(0).map((client) => client.close()));
    await fs.rm(directory, { recursive: true, force: true });
  });

  it("answers unknown requests with method-not-found so probing clients fall back", async () => {
    const client = start(repository);
    const probe = await client.request("server/discover");
    expect(probe.error).toMatchObject({ code: -32601 });
    expect((await client.initialize()).result?.serverInfo?.name).toBe("boundary-edit");
    expect((await client.request("ping")).result).toEqual({});
  });

  it("negotiates the protocol version and declares tools, guidance and the Codex capability", async () => {
    const client = start(repository);
    const known = await client.initialize("2025-06-18");
    expect(known.result?.protocolVersion).toBe("2025-06-18");
    expect(known.result?.capabilities?.tools).toEqual({});
    expect(known.result?.capabilities?.experimental).toHaveProperty("codex/sandbox-state");
    expect(known.result?.instructions).toContain("boundary_edit");
    const unknown = await start(repository).initialize("2099-01-01");
    expect(unknown.result?.protocolVersion).toBe("2025-11-25");
  });

  it("lists both tools with schemas and annotations, asking Claude Code to load them up front", async () => {
    const client = start(repository);
    await client.initialize();
    const tools = (await client.request("tools/list")).result?.tools ?? [];
    expect(tools.map((tool) => tool.name)).toEqual(["boundary_edit", "boundary_read"]);
    expect(tools[0]?.inputSchema.required).toEqual(["path", "edits"]);
    expect(tools[0]?.annotations.readOnlyHint).toBe(false);
    expect(tools[1]?.annotations.readOnlyHint).toBe(true);
    for (const tool of tools) expect(tool._meta?.["anthropic/alwaysLoad"]).toBe(true);
  });

  it("reads and edits a file by absolute path and reports failures as tool errors", async () => {
    const client = start(repository);
    await client.initialize();
    const read = await client.call("boundary_read", { path, ranges: [selectors] });
    expect(read).toMatchObject({ isError: false });
    expect(read.text).toContain("START\nold\nEND");
    const edit = await client.call("boundary_edit", {
      path,
      edits: [{ ...selectors, replacement: "new" }],
    });
    expect(edit.isError).toBe(false);
    expect(edit.text).toContain("+2 new");
    expect(await fs.readFile(path, "utf8")).toBe("prefix\nnew\nsuffix\n");
    const missing = await client.call("boundary_read", { path, ranges: [selectors] });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain('Start selector "START": missing.');
    // U+2028 travels unescaped in JSON; the request must still be one message.
    const separator = await client.call("boundary_edit", {
      path,
      edits: [
        {
          start: { text: "new", side: "before" },
          end: { text: "new", side: "after" },
          replacement: "a\u2028b",
        },
      ],
    });
    expect(separator.isError).toBe(false);
    expect(await fs.readFile(path, "utf8")).toBe("prefix\na\u2028b\nsuffix\n");
    const invalid = await client.call("boundary_read", { path });
    expect(invalid.text).toContain("arguments.ranges: is required");
    const unknown = await client.request("tools/call", { name: "nope", arguments: {} });
    expect(unknown.error).toMatchObject({ code: -32602 });
  });

  it("resolves a relative path against the client's root and asks again only after a change", async () => {
    const client = start(repository, [directory]);
    await client.initialize();
    const relative = { path: "target.txt", ranges: [selectors] };
    expect((await client.call("boundary_read", relative)).isError).toBe(false);
    expect((await client.call("boundary_read", relative)).isError).toBe(false);
    expect(client.requests).toEqual(["roots/list"]);
    client.setRoots([directory, tmpdir()]);
    const ambiguous = await client.call("boundary_read", relative);
    expect(ambiguous.isError).toBe(true);
    expect(ambiguous.text).toContain("2 workspace roots");
    expect(client.requests).toEqual(["roots/list", "roots/list"]);
  });

  it("never resolves a relative path against its own working directory", async () => {
    const client = start(directory);
    await client.initialize();
    const refused = await client.call("boundary_read", { path: "target.txt", ranges: [selectors] });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("Pass an absolute path.");
  });

  it("uses Codex's working directory and honors its permission profile", async () => {
    const client = start(repository);
    await client.initialize();
    const root = { path: { type: "special", value: { kind: "root" } }, access: "read" };
    const meta = (entries: object[]) => ({
      "codex/sandbox-state": {
        sandboxCwd: pathToFileURL(directory).href,
        permissionProfile: { type: "managed", file_system: { type: "restricted", entries } },
      },
    });
    const edit = { path: "target.txt", edits: [{ ...selectors, replacement: "new" }] };
    const refused = await client.call("boundary_edit", edit, meta([root]));
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("does not allow writing");
    expect(await fs.readFile(path, "utf8")).toBe(original);
    const read = await client.call(
      "boundary_read",
      { path: "target.txt", ranges: [selectors] },
      meta([root]),
    );
    expect(read.isError).toBe(false);
    const allowed = await client.call(
      "boundary_edit",
      edit,
      meta([root, { path: { type: "path", path: directory }, access: "write" }]),
    );
    expect(allowed.isError).toBe(false);
    expect(await fs.readFile(path, "utf8")).toBe("prefix\nnew\nsuffix\n");
  });

  it("finishes calls queued behind one that waits for roots when its input closes", async () => {
    // The client never answers roots/list, and leaves with calls in the queue.
    const client = start(repository, [directory], { answersRoots: false });
    await client.initialize();
    const relative = { path: "target.txt", edits: [{ ...selectors, replacement: "unused" }] };
    void client.call("boundary_edit", relative);
    void client.call("boundary_edit", relative);
    const edited = client.call("boundary_edit", {
      path,
      edits: [{ ...selectors, replacement: "new" }],
    });
    expect(await client.close()).toBe(0);
    expect((await edited).isError).toBe(false);
    expect(await fs.readFile(path, "utf8")).toBe("prefix\nnew\nsuffix\n");
  });

  it("finishes started calls and exits when nobody reads its replies", async () => {
    const client = start(repository);
    await client.initialize();
    client.stopReading();
    // Both calls are queued on one file, so the second starts after the first reply failed.
    for (const [text, replacement] of [
      ["prefix", "head"],
      ["suffix", "tail"],
    ]) {
      const whole = { start: { text, side: "before" }, end: { text, side: "after" } };
      void client.call("boundary_edit", { path, edits: [{ ...whole, replacement }] });
    }
    expect(await client.exited).toBe(0);
    expect(await fs.readFile(path, "utf8")).toBe("head\nSTART\nold\nEND\ntail\n");
  });

  it("exits when its input closes", async () => {
    const client = start(repository);
    await client.initialize();
    expect(await client.close()).toBe(0);
  });
});
