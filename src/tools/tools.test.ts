import { promises as fs } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type CallContext, tools } from "./tools.js";

const before = (text: string) => ({ text, side: "before" as const });
const after = (text: string) => ({ text, side: "after" as const });
const selectors = { start: before("START"), end: after("END") };
const entry = { ...selectors, replacement: "new" };
const original = "prefix\nSTART\nold\nEND\nsuffix\n";
const noClient: CallContext = { meta: undefined, roots: async () => undefined };
const [editTool, readTool] = tools;
if (!editTool || !readTool) throw new Error("Expected two tools");

describe("boundary tools against real files", () => {
  let directory: string;
  let path: string;
  beforeEach(async () => {
    directory = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "boundary-edit-")));
    path = join(directory, "target.txt");
    await fs.writeFile(path, original);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(directory, { recursive: true, force: true });
  });
  const edit = (input: Record<string, unknown> = {}, context = noClient) =>
    editTool.run({ path, edits: [entry], ...input }, context);
  const read = (input: Record<string, unknown> = {}, context = noClient) =>
    readTool.run({ path, ranges: [selectors], ...input }, context);
  const content = () => fs.readFile(path, "utf8");

  it("exposes the two tools with a read-only annotation only on the reader", () => {
    expect(tools.map((tool) => tool.name)).toEqual(["boundary_edit", "boundary_read"]);
    expect(editTool.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(readTool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  });

  it("replaces the selected span in one write and reports exact statistics with a diff", async () => {
    const writes = vi.spyOn(fs, "writeFile");
    const result = await edit();
    expect(result.isError).toBe(false);
    expect(await content()).toBe("prefix\nnew\nsuffix\n");
    expect(writes).toHaveBeenCalledTimes(1);
    expect(result.text).toContain("1 edits | changed");
    expect(result.text).toContain("Edit 1: replaced | original [2:1, 4:4)");
    expect(result.text).toContain("3 lines, 13 bytes → 1 lines, 3 bytes");
    expect(result.text).toContain("-2 START");
    expect(result.text).toContain("+2 new");
  });

  it("reads the exact span without writing or decorating content", async () => {
    const writes = vi.spyOn(fs, "writeFile");
    const result = await read();
    expect(result.isError).toBe(false);
    expect(result.text).toContain("[2:1, 4:4) | 3 lines, 13 bytes | complete\nSTART\nold\nEND\n");
    expect(result.text).not.toContain("prefix");
    expect(result.text).not.toContain("suffix");
    expect(writes).not.toHaveBeenCalled();
    expect(await content()).toBe(original);
  });

  it("validates one original-file batch and reports each outcome", async () => {
    const result = await edit({
      edits: [
        { start: before("suffix"), end: after("suffix"), replacement: "prefix" },
        { ...entry, replacement: "" },
        { start: before("prefix"), end: after("prefix"), replacement: "prefix" },
      ],
    });
    expect(await content()).toBe("prefix\n\nprefix\n");
    for (const [index, outcome] of ["replaced", "deleted", "unchanged"].entries()) {
      expect(result.text).toContain(`Edit ${index + 1}: ${outcome}`);
    }
  });

  it("leaves the file untouched when any edit is invalid and names each failure", async () => {
    const writes = vi.spyOn(fs, "writeFile");
    const result = await edit({
      edits: [entry, { start: before("absent"), end: after("END"), replacement: "x" }],
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("boundary_edit failed");
    expect(result.text).toContain("No changes were made by this operation.");
    expect(result.text).toContain('Edit 2: Start selector "absent": missing.');
    expect(writes).not.toHaveBeenCalled();
    expect(await content()).toBe(original);
  });

  it("behaves as the descriptions' whole-line example says", async () => {
    await fs.writeFile(path, "alpha\nBEGIN\none\ntwo\nEND\nomega\n");
    const lines = { start: after("BEGIN\n"), end: before("END") };
    expect((await read({ ranges: [lines] })).text).toContain(
      "[3:1, 5:1) | 2 lines, 8 bytes | complete\none\ntwo\n",
    );
    expect((await edit({ edits: [{ ...lines, replacement: "replaced\n" }] })).isError).toBe(false);
    expect(await content()).toBe("alpha\nBEGIN\nreplaced\nEND\nomega\n");

    await edit({ edits: [{ start: after("BEGIN"), end: before("END"), replacement: "joined" }] });
    expect(await content()).toBe("alpha\nBEGINjoinedEND\nomega\n");
    for (const tool of tools)
      expect(tool.description).toContain('{"text": "BEGIN\\n", "side": "after"}');
  });

  it("skips writing a byte-identical result", async () => {
    const writes = vi.spyOn(fs, "writeFile");
    const result = await edit({ edits: [{ ...selectors, replacement: "START\nold\nEND" }] });
    expect(result.isError).toBe(false);
    expect(result.text).toContain("1 edits | unchanged");
    expect(result.text).toContain("Edit 1: unchanged");
    expect(writes).not.toHaveBeenCalled();
  });

  it("flags a read with an invalid range while keeping the successful content", async () => {
    const result = await read({
      ranges: [selectors, { start: before("absent"), end: after("END") }],
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("2 ranges | read-only | 1 invalid ranges");
    expect(result.text).toContain("START\nold\nEND");
    expect(result.text).toContain("Range 2 | ERROR");
  });

  it("treats maxLines as an output budget only", async () => {
    const body = Array.from({ length: 100 }, (_, index) => `line ${index}`).join("\n");
    await fs.writeFile(path, `START\n${body}\nEND\n`);
    const preview = await read();
    expect(preview.text).toContain("102 lines");
    expect(preview.text).toContain("| truncated");
    expect(preview.text).toContain("content lines omitted");
    const all = await read({ maxLines: "all" });
    expect(all.text).toContain("| complete");
    expect(all.text).toContain("line 57");
  });

  it("reports every read diagnostic alongside successful content, matching the edit diagnostics", async () => {
    const ranges = [
      { ...selectors, start: before("missing") },
      selectors,
      { ...selectors, end: after("absent") },
    ];
    const result = await read({ ranges });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("Range 1 | ERROR");
    expect(result.text).toContain("Range 2 | [2:1, 4:4)");
    expect(result.text).toContain("START\nold\nEND");
    expect(result.text).toContain("Range 3 | ERROR");
    for (const invalid of [ranges[0], ranges[2]]) {
      const failed = await edit({ edits: [{ ...invalid, replacement: "x" }] });
      expect(result.text).toContain(failed.text.split("Edit 1: ")[1]);
    }
    expect(await content()).toBe(original);
  });

  it("never reserves a read range: edits re-resolve changed interiors and boundaries", async () => {
    await read();
    await fs.writeFile(path, `earlier\n${original.replace("old", "changed interior")}`);
    const moved = await edit();
    expect(moved.text).toContain("original [3:1, 5:4)");
    expect(await content()).toBe("earlier\nprefix\nnew\nsuffix\n");
    await fs.writeFile(path, original);
    await read();
    await fs.writeFile(path, original.replace("START", "removed"));
    const gone = await edit();
    expect(gone.isError).toBe(true);
    expect(gone.text).toContain("Start selector");
    expect(await content()).toContain("removed");
  });

  it("keeps a whole-response ceiling for many ranges and for large edits without truncating the write", async () => {
    await fs.writeFile(path, `START\n${"x\n".repeat(500)}END`);
    const many = await read({
      ranges: Array.from({ length: 100 }, () => selectors),
      maxLines: "all",
    });
    expect(Buffer.byteLength(many.text)).toBeLessThanOrEqual(8192);
    expect(many.text).toContain("Output ceiling reached");
    await fs.writeFile(path, original);
    const replacement = Array.from({ length: 2000 }, (_, index) => `generated line ${index}`).join(
      "\n",
    );
    const large = await edit({ edits: [{ ...selectors, replacement }] });
    expect(large.isError).toBe(false);
    expect(Buffer.byteLength(large.text)).toBeLessThanOrEqual(8192);
    expect(large.text.split("\n").length).toBeLessThanOrEqual(200);
    expect(large.text).toContain("Diff preview truncated");
    expect(await content()).toBe(`prefix\n${replacement}\nsuffix\n`);
  });

  it.each(["", "新", "新\n", "新\r", "START\r\nEND"])(
    "preserves the BOM, CRLF and literal replacement %j",
    async (replacement) => {
      await fs.writeFile(path, "\uFEFFSTART\r\nEND\r\n後\n");
      const writes = vi.spyOn(fs, "writeFile");
      const result = await edit({ edits: [{ ...selectors, replacement }] });
      const unchanged = replacement === "START\r\nEND";
      expect(result.text).toContain(`1 edits | ${unchanged ? "unchanged" : "changed"}`);
      expect(result.text).toContain(
        `2 lines, 10 bytes → ${replacement.includes("\n") ? (replacement.endsWith("\n") ? 1 : 2) : replacement ? 1 : 0} lines, ${Buffer.byteLength(replacement)} bytes`,
      );
      expect(writes).toHaveBeenCalledTimes(unchanged ? 0 : 1);
      expect(await fs.readFile(path)).toEqual(Buffer.from(`\uFEFF${replacement}\r\n後\n`));
    },
  );

  it("preserves one initial BOM separately when deleting all editable content", async () => {
    await fs.writeFile(path, "\uFEFF\uFEFFSTART\nEND\n");
    const result = await edit({
      edits: [{ start: before("\uFEFFSTART"), end: after("END\n"), replacement: "" }],
    });
    expect(result.isError).toBe(false);
    expect(await fs.readFile(path)).toEqual(Buffer.from("\uFEFF"));
  });

  it.each([
    Buffer.from([0xff]),
    Buffer.from([0xc0, 0xaf]),
    Buffer.from([0xed, 0xa0, 0x80]),
    Buffer.from([0xe2, 0x82]),
  ])("rejects malformed UTF-8 for both tools: %j", async (invalid) => {
    // The anchors are present, so only strict decoding stands between the
    // call and a whole-file rewrite that would corrupt these bytes.
    const bytes = Buffer.concat([Buffer.from(original), invalid]);
    await fs.writeFile(path, bytes);
    const writes = vi.spyOn(fs, "writeFile");
    expect((await edit()).isError).toBe(true);
    expect((await read()).isError).toBe(true);
    expect(await fs.readFile(path)).toEqual(bytes);
    expect(writes).not.toHaveBeenCalled();
  });

  it("rejects missing files and unusable paths with bounded host errors", async () => {
    for (const run of [edit, read]) {
      const missing = await run({ path: join(directory, "missing.txt") });
      expect(missing.isError).toBe(true);
      expect(missing.text).toContain("No changes were made by this operation.");
      expect(missing.text).toContain("ENOENT");
      expect((await run({ path: "@" })).text).toContain("Path must be nonempty");
      const long = await run({ path: join(directory, "x".repeat(20_000)) });
      expect(long.text).toContain("ENAMETOOLONG");
      expect(Buffer.byteLength(long.text)).toBeLessThanOrEqual(8192);
    }
  });

  it("warns that the file may be partially modified when writing fails", async () => {
    vi.spyOn(fs, "writeFile").mockRejectedValueOnce(
      Object.assign(new Error("disk full"), { code: "ENOSPC" }),
    );
    const result = await edit();
    expect(result.isError).toBe(true);
    expect(result.text).toContain("Writing began; the file may be partially modified.");
    expect(result.text).toContain("disk full");
  });

  it("runs concurrent edits of one file, including through a symlink, one after another", async () => {
    const alias = join(directory, "alias.txt");
    await fs.symlink(path, alias);
    const [first, second] = await Promise.all([
      edit({ edits: [{ start: before("prefix"), end: after("prefix"), replacement: "head" }] }),
      edit({
        path: alias,
        edits: [{ start: before("suffix"), end: after("suffix"), replacement: "tail" }],
      }),
    ]);
    expect(first.isError).toBe(false);
    expect(second.isError).toBe(false);
    expect(await content()).toBe("head\nSTART\nold\nEND\ntail\n");
  });

  it("serves calls for one file in arrival order, however long each takes to locate it", async () => {
    // The edit has more to do before it reaches the file (a slow roots answer
    // and a permission check) than the read that arrives after it.
    const slowRoots = async () => {
      await new Promise((done) => setTimeout(done, 30));
      return [directory];
    };
    const writable = {
      "codex/sandbox-state": {
        permissionProfile: {
          type: "managed",
          file_system: {
            type: "restricted",
            entries: [{ path: { type: "path", path: directory }, access: "write" }],
          },
        },
      },
    };
    const edited = edit({ path: "target.txt" }, { meta: writable, roots: slowRoots });
    const seen = read({ ranges: [{ start: before("prefix"), end: after("suffix") }] });
    expect((await edited).isError).toBe(false);
    expect((await seen).text).toContain("prefix\nnew\nsuffix");
  });

  describe("input validation", () => {
    it("rejects malformed arguments before touching the file", async () => {
      const writes = vi.spyOn(fs, "writeFile");
      const result = await editTool.run(
        { path, edits: [{ start: { text: "", side: "middle" }, end: after("END"), extra: 1 }] },
        noClient,
      );
      expect(result.isError).toBe(true);
      expect(result.text).toContain("Invalid arguments for boundary_edit.");
      expect(result.text).toContain("arguments.edits[0].start.text: must not be empty");
      expect(result.text).toContain(
        'arguments.edits[0].start.side: must be one of "before", "after"',
      );
      expect(result.text).toContain("arguments.edits[0].replacement: is required");
      expect(result.text).toContain("arguments.edits[0].extra: is not a known property");
      expect(writes).not.toHaveBeenCalled();
    });

    it("does not mistake inherited object members for declared properties", async () => {
      for (const name of ["constructor", "toString", "hasOwnProperty"]) {
        const result = await read({ [name]: "x" });
        expect(result.isError).toBe(true);
        expect(result.text).toContain(`arguments.${name}: is not a known property`);
      }
    });

    it("accepts a positive integer or all for maxLines and nothing else", async () => {
      expect((await read({ maxLines: 3 })).isError).toBe(false);
      expect((await read({ maxLines: "all" })).isError).toBe(false);
      for (const maxLines of [0, 1.5, "40", null]) {
        const result = await read({ maxLines });
        expect(result.isError).toBe(true);
        expect(result.text).toContain("arguments.maxLines:");
      }
      expect((await read({ ranges: [] })).text).toContain("must contain at least 1 item");
      expect((await readTool.run("nope", noClient)).text).toContain("must be an object");
    });
  });

  describe("path resolution", () => {
    const relativeRead = (context: Partial<CallContext>) =>
      read({ path: "target.txt" }, { ...noClient, ...context });

    it("fails with guidance when the workspace is unknown", async () => {
      const result = await relativeRead({});
      expect(result.isError).toBe(true);
      expect(result.text).toContain("workspace directory is unknown");
      expect(result.text).toContain("Pass an absolute path.");
    });

    it("resolves against the single reported root and shows the resolved file", async () => {
      const result = await relativeRead({ roots: async () => [directory] });
      expect(result.isError).toBe(false);
      expect(result.text.startsWith(`${JSON.stringify(path)} | 1 ranges`)).toBe(true);
      const absolute = await read();
      expect(absolute.text.startsWith(`${JSON.stringify(path)} | 1 ranges`)).toBe(true);
    });

    it("names the resolved file when a relative edit fails", async () => {
      const result = await edit(
        { path: "missing.txt" },
        { ...noClient, roots: async () => [directory] },
      );
      expect(result.isError).toBe(true);
      expect(result.text).toContain(JSON.stringify(join(directory, "missing.txt")));
    });

    it("refuses to guess between several roots", async () => {
      const result = await relativeRead({ roots: async () => [directory, tmpdir()] });
      expect(result.isError).toBe(true);
      expect(result.text).toContain("2 workspace roots");
    });

    it("prefers the Codex working directory over roots", async () => {
      const meta = { "codex/sandbox-state": { sandboxCwd: pathToFileURL(directory).href } };
      expect((await relativeRead({ meta, roots: async () => [tmpdir()] })).isError).toBe(false);
    });

    it("ignores a Codex working directory that is not absolute", async () => {
      const meta = { "codex/sandbox-state": { sandboxCwd: "relative/place" } };
      expect((await relativeRead({ meta })).text).toContain("workspace directory is unknown");
      expect((await relativeRead({ meta, roots: async () => [directory] })).isError).toBe(false);
    });

    it("never falls back to the server's own working directory", async () => {
      const here = process.cwd();
      process.chdir(directory);
      try {
        expect((await relativeRead({ roots: async () => [] })).isError).toBe(true);
      } finally {
        process.chdir(here);
      }
    });

    it("accepts a leading @ and ~/ without a workspace", async () => {
      expect((await read({ path: `@${path}` })).isError).toBe(false);
      vi.stubEnv("HOME", directory);
      try {
        expect(homedir()).toBe(directory);
        expect((await read({ path: "~/target.txt" })).isError).toBe(false);
      } finally {
        vi.unstubAllEnvs();
      }
    });
  });

  describe("Codex permission profile", () => {
    const profile = (entries: unknown[]) => ({
      "codex/sandbox-state": {
        sandboxCwd: pathToFileURL(directory).href,
        permissionProfile: { type: "managed", file_system: { type: "restricted", entries } },
      },
    });
    const root = { path: { type: "special", value: { kind: "root" } }, access: "read" };
    const workspace = () => ({ path: { type: "path", path: directory }, access: "write" });
    const withMeta = (meta: unknown) => ({ ...noClient, meta });

    it("refuses to write under a read-only profile and still reads", async () => {
      const context = withMeta(profile([root]));
      const result = await edit({ path: "target.txt" }, context);
      expect(result.isError).toBe(true);
      expect(result.text).toContain("No changes were made by this operation.");
      expect(result.text).toContain("permission profile for this session does not allow writing");
      expect(await content()).toBe(original);
      expect((await read({ path: "target.txt" }, context)).isError).toBe(false);
    });

    it("writes where the most specific entry grants write access", async () => {
      const result = await edit({}, withMeta(profile([root, workspace()])));
      expect(result.isError).toBe(false);
      expect(await content()).toBe("prefix\nnew\nsuffix\n");
    });

    it("lets a narrower read entry override a writable workspace", async () => {
      await fs.mkdir(join(directory, ".git"));
      const config = join(directory, ".git", "config");
      await fs.writeFile(config, original);
      const context = withMeta(
        profile([
          root,
          workspace(),
          { path: { type: "path", path: join(directory, ".git") }, access: "read" },
        ]),
      );
      expect((await edit({ path: config }, context)).isError).toBe(true);
      expect(await fs.readFile(config, "utf8")).toBe(original);
      expect((await edit({}, context)).isError).toBe(false);
    });

    it("judges a symlink by the file it points to", async () => {
      const outside = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "boundary-edit-outside-")));
      try {
        await fs.writeFile(join(outside, "real.txt"), original);
        await fs.symlink(join(outside, "real.txt"), join(directory, "link.txt"));
        const context = withMeta(profile([root, workspace()]));
        expect((await edit({ path: join(directory, "link.txt") }, context)).isError).toBe(true);
        expect(await fs.readFile(join(outside, "real.txt"), "utf8")).toBe(original);
      } finally {
        await fs.rm(outside, { recursive: true, force: true });
      }
    });

    it("reads the profile from either metadata key Codex uses", async () => {
      const state = (profile([root]) as Record<string, unknown>)["codex/sandbox-state"];
      expect((await edit({}, withMeta({ "codex/sandbox-state-meta": state }))).isError).toBe(true);
      expect(await content()).toBe(original);
    });

    it("refuses when no entry covers the target or the covering access is not write", async () => {
      const elsewhere = {
        path: { type: "path", path: join(directory, "elsewhere") },
        access: "write",
      };
      expect((await edit({}, withMeta(profile([elsewhere])))).isError).toBe(true);
      expect((await edit({}, withMeta(profile([])))).isError).toBe(true);
      for (const access of ["none", "deny", undefined]) {
        const entry = { path: { type: "path", path: directory }, access };
        expect((await edit({}, withMeta(profile([root, entry])))).isError).toBe(true);
      }
      expect(await content()).toBe(original);
    });

    it("lets the entry without write access win a tie, in either order", async () => {
      const readOnly = { path: { type: "path", path: directory }, access: "read" };
      for (const entries of [
        [workspace(), readOnly],
        [readOnly, workspace()],
      ]) {
        expect((await edit({}, withMeta(profile(entries)))).isError).toBe(true);
      }
      expect(await content()).toBe(original);
    });

    it("compares entry paths after resolving symlinks", async () => {
      const alias = `${directory}-alias`;
      await fs.symlink(directory, alias);
      try {
        const viaAlias = { path: { type: "path", path: alias }, access: "write" };
        expect((await edit({}, withMeta(profile([root, viaAlias])))).isError).toBe(false);
      } finally {
        await fs.rm(alias);
      }
    });

    it("places the temporary-directory kinds and ignores kinds it cannot place", async () => {
      // The test directory lives under the system temporary directory.
      for (const kind of ["slash_tmp", "tmpdir"]) {
        vi.stubEnv("TMPDIR", "/tmp");
        const temporary = { path: { type: "special", value: { kind } }, access: "write" };
        const placed = directory.startsWith("/tmp/");
        expect((await edit({}, withMeta(profile([root, temporary])))).isError).toBe(!placed);
        await fs.writeFile(path, original);
        vi.unstubAllEnvs();
      }
      const unplacedWrite = {
        path: { type: "special", value: { kind: "project_roots" } },
        access: "write",
      };
      expect((await edit({}, withMeta(profile([root, unplacedWrite])))).isError).toBe(true);
      const unplacedRead = { path: { type: "glob_pattern", pattern: "**" }, access: "read" };
      expect((await edit({}, withMeta(profile([root, workspace(), unplacedRead])))).isError).toBe(
        false,
      );
    });

    it("does not limit writes without a restricted profile", async () => {
      const unrestricted = {
        "codex/sandbox-state": {
          permissionProfile: { type: "managed", file_system: { type: "unrestricted" } },
        },
      };
      expect((await edit({}, withMeta(unrestricted))).isError).toBe(false);
      await fs.writeFile(path, original);
      expect((await edit({}, withMeta({ unrelated: true }))).isError).toBe(false);
    });
  });
});
