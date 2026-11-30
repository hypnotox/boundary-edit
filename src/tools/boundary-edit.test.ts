import { promises as fs } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { after, before, entry, original, selectors, useTargetFile } from "./testing.js";

describe("boundary_edit", () => {
  const target = useTargetFile();

  it("replaces the selected span in one write and reports exact statistics with a diff", async () => {
    const writes = vi.spyOn(fs, "writeFile");
    const result = await target.edit();
    expect(result.isError).toBe(false);
    expect(await target.content()).toBe("prefix\nnew\nsuffix\n");
    expect(writes).toHaveBeenCalledTimes(1);
    expect(result.text).toContain("1 edits | changed");
    expect(result.text).toContain("Edit 1: replaced | original [2:1, 4:4)");
    expect(result.text).toContain("3 lines, 13 bytes → 1 lines, 3 bytes");
    expect(result.text).toContain("-2 START");
    expect(result.text).toContain("+2 new");
  });

  it("validates one original-file batch and reports each outcome", async () => {
    const result = await target.edit({
      edits: [
        { start: before("suffix"), end: after("suffix"), replacement: "prefix" },
        { ...entry, replacement: "" },
        { start: before("prefix"), end: after("prefix"), replacement: "prefix" },
      ],
    });
    expect(await target.content()).toBe("prefix\n\nprefix\n");
    for (const [index, outcome] of ["replaced", "deleted", "unchanged"].entries()) {
      expect(result.text).toContain(`Edit ${index + 1}: ${outcome}`);
    }
  });

  it("leaves the file untouched when any edit is invalid and names each failure", async () => {
    const writes = vi.spyOn(fs, "writeFile");
    const result = await target.edit({
      edits: [entry, { start: before("absent"), end: after("END"), replacement: "x" }],
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("boundary_edit failed");
    expect(result.text).toContain("No changes were made by this operation.");
    expect(result.text).toContain('Edit 2: Start selector "absent": missing.');
    expect(writes).not.toHaveBeenCalled();
    expect(await target.content()).toBe(original);
  });

  it("skips writing a byte-identical result", async () => {
    const writes = vi.spyOn(fs, "writeFile");
    const result = await target.edit({ edits: [{ ...selectors, replacement: "START\nold\nEND" }] });
    expect(result.isError).toBe(false);
    expect(result.text).toContain("1 edits | unchanged");
    expect(result.text).toContain("Edit 1: unchanged");
    expect(writes).not.toHaveBeenCalled();
  });

  it.each(["", "新", "新\n", "新\r", "START\r\nEND"])(
    "preserves the BOM, CRLF and literal replacement %j",
    async (replacement) => {
      await fs.writeFile(target.path, "\uFEFFSTART\r\nEND\r\n後\n");
      const writes = vi.spyOn(fs, "writeFile");
      const result = await target.edit({ edits: [{ ...selectors, replacement }] });
      const unchanged = replacement === "START\r\nEND";
      expect(result.text).toContain(`1 edits | ${unchanged ? "unchanged" : "changed"}`);
      expect(result.text).toContain(
        `2 lines, 10 bytes → ${replacement.includes("\n") ? (replacement.endsWith("\n") ? 1 : 2) : replacement ? 1 : 0} lines, ${Buffer.byteLength(replacement)} bytes`,
      );
      expect(writes).toHaveBeenCalledTimes(unchanged ? 0 : 1);
      expect(await fs.readFile(target.path)).toEqual(Buffer.from(`\uFEFF${replacement}\r\n後\n`));
    },
  );

  it("preserves one initial BOM separately when deleting all editable content", async () => {
    await fs.writeFile(target.path, "\uFEFF\uFEFFSTART\nEND\n");
    const result = await target.edit({
      edits: [{ start: before("\uFEFFSTART"), end: after("END\n"), replacement: "" }],
    });
    expect(result.isError).toBe(false);
    expect(await fs.readFile(target.path)).toEqual(Buffer.from("\uFEFF"));
  });

  it("warns that the file may be partially modified when writing fails", async () => {
    vi.spyOn(fs, "writeFile").mockRejectedValueOnce(
      Object.assign(new Error("disk full"), { code: "ENOSPC" }),
    );
    const result = await target.edit();
    expect(result.isError).toBe(true);
    expect(result.text).toContain("Writing began; the file may be partially modified.");
    expect(result.text).toContain("disk full");
  });

  it("runs concurrent edits of one file, including through a symlink, one after another", async () => {
    const alias = join(target.directory, "alias.txt");
    await fs.symlink(target.path, alias);
    const [first, second] = await Promise.all([
      target.edit({
        edits: [{ start: before("prefix"), end: after("prefix"), replacement: "head" }],
      }),
      target.edit({
        path: alias,
        edits: [{ start: before("suffix"), end: after("suffix"), replacement: "tail" }],
      }),
    ]);
    expect(first.isError).toBe(false);
    expect(second.isError).toBe(false);
    expect(await target.content()).toBe("head\nSTART\nold\nEND\ntail\n");
  });

  it("never reserves a read range: edits re-resolve changed interiors and boundaries", async () => {
    await target.read();
    await fs.writeFile(target.path, `earlier\n${original.replace("old", "changed interior")}`);
    const moved = await target.edit();
    expect(moved.text).toContain("original [3:1, 5:4)");
    expect(await target.content()).toBe("earlier\nprefix\nnew\nsuffix\n");
    await fs.writeFile(target.path, original);
    await target.read();
    await fs.writeFile(target.path, original.replace("START", "removed"));
    const gone = await target.edit();
    expect(gone.isError).toBe(true);
    expect(gone.text).toContain("Start selector");
    expect(await target.content()).toContain("removed");
  });
});
