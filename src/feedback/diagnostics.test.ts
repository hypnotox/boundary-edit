import { describe, expect, it } from "vitest";
import { BoundaryError, type RangeSelectors, resolveRanges } from "../editing/ranges.js";
import { boundaryDiagnostic, operationError } from "./diagnostics.js";
import { expectBounded, range } from "./testing.js";

function diagnose(text: string, start: string, end: string, occurrence?: "next") {
  const selectors: RangeSelectors = range(start, end);
  if (occurrence) selectors.end.occurrence = occurrence;
  const error = resolveRanges(text, [selectors])[0]?.error;
  if (!(error instanceof BoundaryError)) throw new Error("Expected a boundary failure");
  return { error, message: boundaryDiagnostic(text, error) };
}

describe("boundary diagnostics", () => {
  it("explains literal failures with resolved-start context", () => {
    expect(diagnose("START\nEND", "start", "END").message).toMatch(/literal.*case-sensitive/);
    const end = diagnose("prefix\nSTART\nbody\nEND\n", "START", "end");
    expect(end.error).toMatchObject({ selector: "end", kind: "missing", startAt: 7 });
    expect(end.message).toContain("Resolved start: line 2");
    expect(end.message).toContain("2 | START");
    expect(end.message).toContain("3 | body");
  });
  it("reports overlapping candidates with distinct columns and merged context", () => {
    const { error, message } = diagnose("before\naaa END\nafter\n", "aa", "END");
    expect(error).toMatchObject({
      kind: "ambiguous",
      matchCount: 2,
      candidates: [{ at: 7 }, { at: 8 }],
    });
    expect(message).toContain("line 2, column 1");
    expect(message).toContain("line 2, column 2");
    expect(message.match(/2 \| aaa END/g)).toHaveLength(1);
    expect(message).toContain("distinctive");
  });
  it("offers the next occurrence for an ambiguous end only, and explains its own failures", () => {
    const text = "END\nSTART\nbody\nEND\nEND\n";
    expect(diagnose(text, "START", "END").message).toContain('"occurrence": "next"');
    expect(diagnose("START START END", "START", "END").message).not.toContain("occurrence");

    const earlier = diagnose("END\nEND\nSTART\n", "START", "END", "next");
    expect(earlier.error.kind).toBe("missing after start");
    expect(earlier.message).toContain("2 matches (exact total), none beginning after the start");
    expect(earlier.message).toContain("Candidate line 1, column 1.");
    expect(earlier.message).toContain("3 | START");

    const overlap = diagnose("alpha\nSTART\nEND\nSTART2\nEND\n", "START\n", "\nEND", "next");
    expect(overlap.error.kind).toBe("overlaps start");
    expect(overlap.message).toContain("shares characters with the end of the start anchor");
    expect(overlap.message).toContain("Candidate line 2, column 6, through line 3.");
  });
  it("distinguishes exact counts from stopped searches, for both endpoints", () => {
    expect(diagnose("END START END", "START", "END").message).toContain("2 matches (exact total)");
    for (const text of [`${"START\n".repeat(1000)}END`, `START\n${"END\n".repeat(1000)}`]) {
      const { error, message } = diagnose(text, "START", "END");
      expect(error).toMatchObject({ matchCount: 6, countExact: false });
      expect(error.candidates).toHaveLength(5);
      expect(message).toMatch(/At least 6 matches.*search stopped.*showing 5/);
      expectBounded(message);
    }
  });
  it("explains reversed positions and bounds long-line context, anchors and I/O errors", () => {
    expect(diagnose("END START", "START", "END").message).toContain("before/after");
    const text = `${"🙂".repeat(5000)}END trailing\nSTART`;
    const message = diagnose(text, "START", "END").message;
    expect(message).toContain("END trailing");
    expect(message).toContain("column 5001");
    expectBounded(message);
    expectBounded(diagnose(text, "🙂".repeat(30_000), "END").message);
    const failure = operationError(
      "boundary_edit",
      "🙂".repeat(30_000),
      new Error(`ENAMETOOLONG: ${"🙂".repeat(30_000)}`),
      false,
    );
    expect(failure.message).toContain("ENAMETOOLONG");
    expect(failure.message).toContain("No changes");
    expectBounded(failure.message);
  });
});
