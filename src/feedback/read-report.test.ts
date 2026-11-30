import { describe, expect, it } from "vitest";
import { resolveRanges } from "../editing/ranges.js";
import { readReport } from "./read-report.js";
import { expectBounded, range } from "./testing.js";

describe("read report", () => {
  it("bounds the whole multi-range response without mislabeling truncated sections", () => {
    const text = `START\n${"a\n".repeat(5000)}END`;
    const report = readReport(
      "file",
      text,
      resolveRanges(
        text,
        Array.from({ length: 100 }, () => range()),
      ),
      "all",
    );
    expectBounded(report.text);
    expect(report.text).not.toContain("| complete");
    expect(report.text).toContain("Output ceiling reached");
    expect(report.text).toContain("END");
    expect(report.text).toContain("Range 1 | [1:1, 5002:4) | 5002 lines, 10009 bytes | truncated");
  });
  it("keeps unequal-sized ranges complete when their combined output fits", () => {
    const text = `START${"x".repeat(7800)}END`;
    const report = readReport(
      "file",
      text,
      resolveRanges(text, [range(), range("END", "END")]),
      "all",
    );
    expectBounded(report.text);
    expect(report.text).not.toContain("truncated");
    expect(report.text).toContain(text);
    expect(report.text.match(/\| complete$/gm)).toHaveLength(2);
  });

  it("shares the byte ceiling so a large first range does not hide later diagnostics", () => {
    const text = `START\n${"large\n".repeat(5000)}END`;
    const results = resolveRanges(text, [range(), range("missing"), range("END", "END")]);
    const report = readReport("file", text, results, "all");
    expectBounded(report.text);
    expect(report.text).toContain("Range 2 | ERROR");
    expect(report.text).toMatch(/^Range 3 \| .* \| complete$/m);
  });

  it("does not change selected statistics with preview budgets and reports mixed results", () => {
    const text = "START\r\nbody\nEND";
    const results = resolveRanges(text, [range("absent"), range(), range("START", "missing")]);
    const report = readReport("file", text, results, 1);
    expect(report.failed).toBe(true);
    expect(report.text).toContain("Range 1 | ERROR");
    expect(report.text).toContain("Range 2 | [1:1, 3:4) | 3 lines, 15 bytes | truncated");
    expect(report.text).toContain("Range 3 | ERROR");
    expect(readReport("file", text, results, "all").text).toContain(
      "| 3 lines, 15 bytes | complete",
    );
  });
});
