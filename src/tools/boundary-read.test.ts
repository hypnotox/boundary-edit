import { promises as fs } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { after, before, original, selectors, useTargetFile } from "./testing.js";

describe("boundary_read", () => {
  const target = useTargetFile();

  it("reads the exact span without writing or decorating content", async () => {
    const writes = vi.spyOn(fs, "writeFile");
    const result = await target.read();
    expect(result.isError).toBe(false);
    expect(result.text).toContain("[2:1, 4:4) | 3 lines, 13 bytes | complete\nSTART\nold\nEND\n");
    expect(result.text).not.toContain("prefix");
    expect(result.text).not.toContain("suffix");
    expect(writes).not.toHaveBeenCalled();
    expect(await target.content()).toBe(original);
  });

  it("flags a read with an invalid range while keeping the successful content", async () => {
    const result = await target.read({
      ranges: [selectors, { start: before("absent"), end: after("END") }],
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("2 ranges | read-only | 1 invalid ranges");
    expect(result.text).toContain("START\nold\nEND");
    expect(result.text).toContain("Range 2 | ERROR");
  });

  it("treats maxLines as an output budget only", async () => {
    const body = Array.from({ length: 100 }, (_, index) => `line ${index}`).join("\n");
    await fs.writeFile(target.path, `START\n${body}\nEND\n`);
    const preview = await target.read();
    expect(preview.text).toContain("102 lines");
    expect(preview.text).toContain("| truncated");
    expect(preview.text).toContain("content lines omitted");
    const all = await target.read({ maxLines: "all" });
    expect(all.text).toContain("| complete");
    expect(all.text).toContain("line 57");
  });

  it("reports every read diagnostic alongside successful content, matching the edit diagnostics", async () => {
    const ranges = [
      { ...selectors, start: before("missing") },
      selectors,
      { ...selectors, end: after("absent") },
    ];
    const result = await target.read({ ranges });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("Range 1 | ERROR");
    expect(result.text).toContain("Range 2 | [2:1, 4:4)");
    expect(result.text).toContain("START\nold\nEND");
    expect(result.text).toContain("Range 3 | ERROR");
    for (const invalid of [ranges[0], ranges[2]]) {
      const failed = await target.edit({ edits: [{ ...invalid, replacement: "x" }] });
      expect(result.text).toContain(failed.text.split("Edit 1: ")[1]);
    }
    expect(await target.content()).toBe(original);
  });
});
