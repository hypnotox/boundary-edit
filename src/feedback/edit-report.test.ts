import { describe, expect, it } from "vitest";
import { replaceRanges } from "../editing/ranges.js";
import { editReport } from "./edit-report.js";
import { expectBounded } from "./testing.js";

function report(count: number, replacement: (index: number) => string) {
  const text = Array.from({ length: count }, (_, index) => `line<${index}>\n`).join("");
  const result = replaceRanges(
    text,
    Array.from({ length: count }, (_, index) => ({
      start: { text: `line<${index}>`, side: "before" as const },
      end: { text: `line<${index}>`, side: "after" as const },
      replacement: replacement(index),
    })),
  );
  if (result.errors) throw new Error("Expected a valid edit");
  return editReport("/file", text, result, result.text !== text);
}
const outcomes = (text: string) => text.match(/^Edit \d+: /gm)?.length ?? 0;
const notices = (text: string) => text.match(/^\[.*(truncated|omitted).*\]$/gm) ?? [];

describe("edit report", () => {
  it("reports every outcome and the whole diff when both fit", () => {
    const text = report(20, (index) => `new ${index}`);
    expect(outcomes(text)).toBe(20);
    expect(text).toContain("+20 new 19");
    expect(notices(text)).toEqual([]);
  });

  it("shares the space of a large batch between outcomes and the diff", () => {
    const text = report(300, (index) => `new ${index}`);
    expectBounded(text);
    expect(text.split("\n").length).toBeLessThanOrEqual(200);
    expect(text).toContain("300 edits | changed");
    const shown = outcomes(text);
    expect(shown).toBeGreaterThan(10);
    expect(text).toContain(`[${300 - shown} more edit outcomes omitted.]`);
    expect(text).toMatch(/^-\s+1 line<0>$/m);
    expect(text).toContain("Diff preview truncated");
    expect(new Set(notices(text)).size).toBe(notices(text).length);
  });

  it("gives the diff the space a short outcome list leaves", () => {
    const text = report(1, () => Array.from({ length: 500 }, (_, i) => `n${i}`).join("\n"));
    expectBounded(text);
    expect(text).toContain("n150");
    expect(text).toContain("Diff preview truncated");
  });

  it("gives outcomes the space a short diff leaves", () => {
    // Only one entry changes anything, so its diff is a few lines.
    const text = report(300, (index) => (index ? `line<${index}>` : "new"));
    expectBounded(text);
    expect(text).toContain("+  1 new");
    expect(outcomes(text)).toBeGreaterThan(50);
    expect(notices(text)).toHaveLength(1);
  });

  it("uses all the space for outcomes when nothing changed", () => {
    const text = report(300, (index) => `line<${index}>`);
    expectBounded(text);
    expect(text).toContain("300 edits | unchanged");
    expect(outcomes(text)).toBeGreaterThan(50);
  });
});
