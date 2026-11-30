import { promises as fs } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { boundaryEdit } from "./boundary-edit.js";
import { boundaryRead } from "./boundary-read.js";
import { after, before, original, selectors, useTargetFile } from "./testing.js";

describe("both tools", () => {
  const target = useTargetFile();

  it("exposes the two tools with a read-only annotation only on the reader", () => {
    expect([boundaryEdit, boundaryRead].map((tool) => tool.name)).toEqual([
      "boundary_edit",
      "boundary_read",
    ]);
    expect(boundaryEdit.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(boundaryRead.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  });

  it("behaves as the descriptions' whole-line example says", async () => {
    await fs.writeFile(target.path, "alpha\nBEGIN\none\ntwo\nEND\nomega\n");
    const lines = { start: after("BEGIN\n"), end: before("END") };
    expect((await target.read({ ranges: [lines] })).text).toContain(
      "[3:1, 5:1) | 2 lines, 8 bytes | complete\none\ntwo\n",
    );
    expect((await target.edit({ edits: [{ ...lines, replacement: "replaced\n" }] })).isError).toBe(
      false,
    );
    expect(await target.content()).toBe("alpha\nBEGIN\nreplaced\nEND\nomega\n");

    await target.edit({
      edits: [{ start: after("BEGIN"), end: before("END"), replacement: "joined" }],
    });
    expect(await target.content()).toBe("alpha\nBEGINjoinedEND\nomega\n");
    for (const tool of [boundaryEdit, boundaryRead])
      expect(tool.description).toContain('{"text": "BEGIN\\n", "side": "after"}');
  });

  it("keeps a whole-response ceiling for many ranges and for large edits without truncating the write", async () => {
    await fs.writeFile(target.path, `START\n${"x\n".repeat(500)}END`);
    const many = await target.read({
      ranges: Array.from({ length: 100 }, () => selectors),
      maxLines: "all",
    });
    expect(Buffer.byteLength(many.text)).toBeLessThanOrEqual(8192);
    expect(many.text).toContain("Output ceiling reached");
    await fs.writeFile(target.path, original);
    const replacement = Array.from({ length: 2000 }, (_, index) => `generated line ${index}`).join(
      "\n",
    );
    const large = await target.edit({ edits: [{ ...selectors, replacement }] });
    expect(large.isError).toBe(false);
    expect(Buffer.byteLength(large.text)).toBeLessThanOrEqual(8192);
    expect(large.text.split("\n").length).toBeLessThanOrEqual(200);
    expect(large.text).toContain("Diff preview truncated");
    expect(await target.content()).toBe(`prefix\n${replacement}\nsuffix\n`);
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
    await fs.writeFile(target.path, bytes);
    const writes = vi.spyOn(fs, "writeFile");
    expect((await target.edit()).isError).toBe(true);
    expect((await target.read()).isError).toBe(true);
    expect(await fs.readFile(target.path)).toEqual(bytes);
    expect(writes).not.toHaveBeenCalled();
  });

  it("rejects missing files and unusable paths with bounded host errors", async () => {
    for (const run of [target.edit, target.read]) {
      const missing = await run({ path: join(target.directory, "missing.txt") });
      expect(missing.isError).toBe(true);
      expect(missing.text).toContain("No changes were made by this operation.");
      expect(missing.text).toContain("ENOENT");
      expect((await run({ path: "@" })).text).toContain("Path must be nonempty");
      const long = await run({ path: join(target.directory, "x".repeat(20_000)) });
      expect(long.text).toContain("ENAMETOOLONG");
      expect(Buffer.byteLength(long.text)).toBeLessThanOrEqual(8192);
    }
  });

  it("serves calls for one file in arrival order, however long each takes to locate it", async () => {
    // The edit has more to do before it reaches the file (a slow roots answer
    // and a permission check) than the read that arrives after it.
    const slowRoots = async () => {
      await new Promise((done) => setTimeout(done, 30));
      return [target.directory];
    };
    const writable = {
      "codex/sandbox-state": {
        permissionProfile: {
          type: "managed",
          file_system: {
            type: "restricted",
            entries: [{ path: { type: "path", path: target.directory }, access: "write" }],
          },
        },
      },
    };
    const edited = target.edit({ path: "target.txt" }, { meta: writable, roots: slowRoots });
    const seen = target.read({ ranges: [{ start: before("prefix"), end: after("suffix") }] });
    expect((await edited).isError).toBe(false);
    expect((await seen).text).toContain("prefix\nnew\nsuffix");
  });
});
