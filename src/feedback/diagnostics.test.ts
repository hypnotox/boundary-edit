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
    expect(earlier.message).toContain("last of its kind");

    const overlap = diagnose("alpha\nSTART\nEND\nSTART2\nEND\n", "START\n", "\nEND", "next");
    expect(overlap.error.kind).toBe("overlaps start");
    expect(overlap.message).toContain("begins inside the start anchor's text and extends past");
    expect(overlap.message).toContain("Candidate line 2, column 6, through line 3.");
  });
  it("describes an ambiguous end from the start onward, naming the occurrence next would take", () => {
    const text = `${"END\n".repeat(8)}START\nbody\nEND\nEND\n`;
    const { error, message } = diagnose(text, "START", "END");
    expect(error).toMatchObject({
      matchCount: 6,
      countExact: false,
      candidates: [{ at: text.indexOf("body") + 5 }, { at: text.indexOf("body") + 9 }],
      nextAt: text.indexOf("body") + 5,
    });
    expect(message).toContain("showing 2 at or after the resolved start.");
    expect(message).toContain("the one at line 11, column 1.");
    expect(message).not.toContain("Candidate line 1,");

    // Every match precedes the start, or the nearest one overlaps it: next would fail too.
    const before = diagnose("END END START", "START", "END");
    expect(before.error).toMatchObject({ candidates: [{ at: 0 }, { at: 4 }], nextAt: undefined });
    expect(before.message).not.toContain("occurrence");
    expect(diagnose("START\nEND\nSTART2\nEND\n", "START\n", "\nEND").message).not.toContain(
      "occurrence",
    );
  });
  it("adds a near miss to a missing anchor and shows its lines", () => {
    const text = "alpha\n\tSTART\nbody\nEND\n";
    const start = diagnose(text, "    START", "END").message;
    expect(start).toMatch(/literal.*case-sensitive/);
    expect(start).toContain("Near miss at line 2, column 2: the anchor matches when whitespace");
    expect(start).toContain("2 | \tSTART");
    const end = diagnose(text, "START", "end").message;
    expect(end).toContain("Near miss at line 4, column 1: the anchor matches when case is ignored");
    expect(end).toContain("4 | END");
    // A missing end is explained at the site after its start, not the first in the file.
    const repeated = diagnose("end\nfirst\nSTART\nbody\nend\n", "START", "END").message;
    expect(repeated).toContain("Near miss at line 5, column 1 (and elsewhere): ");
    expect(repeated).not.toContain("1 | end");
    expectBounded(diagnose(`${"x".repeat(30_000)} END`, `${"x".repeat(29_000)}y`, "END").message);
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
