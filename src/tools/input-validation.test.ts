import { promises as fs } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { boundaryEdit } from "./boundary-edit.js";
import { boundaryRead } from "./boundary-read.js";
import { after, noClient, useTargetFile } from "./testing.js";

describe("input validation", () => {
  const target = useTargetFile();

  it("rejects malformed arguments before touching the file", async () => {
    const writes = vi.spyOn(fs, "writeFile");
    const result = await boundaryEdit.run(
      {
        path: target.path,
        edits: [{ start: { text: "", side: "middle" }, end: after("END"), extra: 1 }],
      },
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
      const result = await target.read({ [name]: "x" });
      expect(result.isError).toBe(true);
      expect(result.text).toContain(`arguments.${name}: is not a known property`);
    }
  });

  it("accepts a positive integer or all for maxLines and nothing else", async () => {
    expect((await target.read({ maxLines: 3 })).isError).toBe(false);
    expect((await target.read({ maxLines: "all" })).isError).toBe(false);
    for (const maxLines of [0, 1.5, "40", null]) {
      const result = await target.read({ maxLines });
      expect(result.isError).toBe(true);
      expect(result.text).toContain("arguments.maxLines:");
    }
    expect((await target.read({ ranges: [] })).text).toContain("must contain at least 1 item");
    expect((await boundaryRead.run("nope", noClient)).text).toContain("must be an object");
  });
});
