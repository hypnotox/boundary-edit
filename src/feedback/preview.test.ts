import { describe, expect, it } from "vitest";
import { rangePreview } from "./preview.js";
import { expectBounded } from "./testing.js";

describe("literal content previews", () => {
  it.each(["", "first\r\n\r\nlast\n", "inline", "\n", "a\rb"])(
    "returns small content unchanged: %j",
    (text) => {
      expect(rangePreview(text)).toEqual({ text, truncated: false });
    },
  );
  it.each([1, 2, 3, 40])(
    "honors a total %i content-line budget, retaining both ends when possible",
    (budget) => {
      const text = Array.from({ length: 100 }, (_, i) => `line-${i + 1}\n`).join("");
      const preview = rangePreview(text, budget);
      expect(preview.truncated).toBe(true);
      expect(preview.text.match(/line-\d+/g)).toHaveLength(budget);
      expect(preview.text).toContain(`[${100 - budget} content lines omitted]`);
      expect(preview.text).toContain("line-1\n");
      if (budget > 1) expect(preview.text).toContain("line-100\n");
    },
  );
  it("all returns complete content beyond default and old 200-line limits, subject only to bytes", () => {
    const text = "x\n".repeat(1000);
    expect(rangePreview(text, "all")).toEqual({ text, truncated: false });
    expect(rangePreview(text).truncated).toBe(true);
  });
  it("bounds long Unicode lines while showing both ends and explicit truncation", () => {
    const preview = rangePreview(`START ${"🙂".repeat(10_000)} END\r\n`, "all");
    expect(preview.truncated).toBe(true);
    expect(preview.text).toContain("START ");
    expect(preview.text).toContain(" END\r\n");
    expect(preview.text).toContain("truncated");
    expectBounded(preview.text);
  });
});
