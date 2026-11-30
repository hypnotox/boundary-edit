import { describe, expect, it } from "vitest";
import {
  BoundaryError,
  blockStats,
  type EndEndpoint,
  type Endpoint,
  replaceRanges,
  resolveRange,
  resolveRanges,
} from "./ranges.js";

const beforeText = (text: string): Endpoint => ({ text, side: "before" });
const afterText = (text: string): Endpoint => ({ text, side: "after" });
const next = (end: Endpoint): EndEndpoint => ({ ...end, occurrence: "next" });
const range = (start: Endpoint, end: EndEndpoint) => ({ start, end });
const edit = (start: Endpoint, end: EndEndpoint, replacement: string) => ({
  start,
  end,
  replacement,
});

function replaced(text: string, edits: Parameters<typeof replaceRanges>[1]) {
  const result = replaceRanges(text, edits);
  expect(result.errors).toBeUndefined();
  return result.text;
}

describe("exact boundary model", () => {
  it.each([
    ["before", "before", "LEFTmiddle"],
    ["before", "after", "LEFTmiddleRIGHT"],
    ["after", "before", "middle"],
    ["after", "after", "middleRIGHT"],
  ] as const)("resolves %s/%s without snapping", (startSide, endSide, selected) => {
    const text = "prefix LEFTmiddleRIGHT suffix";
    const selectors = range({ text: "LEFT", side: startSide }, { text: "RIGHT", side: endSide });
    const result = resolveRange(text, selectors);
    expect(text.slice(result.from, result.to)).toBe(selected);
    expect(replaced(text, [{ ...selectors, replacement: "X" }])).toBe(text.replace(selected, "X"));
  });

  it("replaces the handoff's inline example", () => {
    expect(
      replaced("The result is acceptable, provided retries are enabled.", [
        edit(afterText("The result is "), beforeText(", provided"), "reliable"),
      ]),
    ).toBe("The result is reliable, provided retries are enabled.");
  });

  it("uses multiline context outside the replaced region", () => {
    const text = "function first() {\r\n  old();\r\n}\r\n\r\nfunction next() {\n}\n";
    const selectors = range(
      beforeText("function first() {\r\n"),
      beforeText("function next() {\n"),
    );
    expect(replaced(text, [{ ...selectors, replacement: "function first() {}\n" }])).toBe(
      "function first() {}\nfunction next() {\n}\n",
    );
  });

  it.each(["", "new", "new\r", "new\n", "新\r\n🙂", "$&$1"])(
    "inserts exactly %j, preserving mixed endings, lone CR and Unicode outside",
    (replacement) => {
      const text = "前\r\nSTART\nold\rEND\r\n後";
      const selectors = range(beforeText("START"), afterText("END\r"));
      expect(replaced(text, [{ ...selectors, replacement }])).toBe(`前\r\n${replacement}\n後`);
    },
  );

  it("reports half-open line/column positions including EOF and Unicode", () => {
    expect(resolveRange("🙂a\r\nb", range(afterText("🙂"), afterText("b")))).toMatchObject({
      from: 2,
      to: 6,
      start: { line: 1, column: 2 },
      end: { line: 2, column: 2 },
    });
  });

  it("permits zero-length spans and exact insertion, including EOF", () => {
    for (const endpoint of [beforeText("body"), afterText("body")]) {
      const selectors = range(endpoint, endpoint);
      const result = resolveRange("body", selectors);
      expect(result.from).toBe(result.to);
      expect(replaced("body", [{ ...selectors, replacement: "!" }])).toBe(
        endpoint.side === "before" ? "!body" : "body!",
      );
    }
  });

  it.each([
    [beforeText(""), afterText("END"), "empty"],
    [beforeText("start"), afterText("END"), "missing"],
    [beforeText("START"), afterText("END\r\n"), "missing"],
    [afterText("END"), beforeText("START"), "reversed"],
    [afterText("START"), beforeText("START"), "reversed"],
  ])("rejects literal selector or range errors", (start, end, kind) => {
    expect(() => resolveRange("START\nEND\n", range(start as Endpoint, end as Endpoint))).toThrow(
      BoundaryError,
    );
    expect(
      resolveRanges("START\nEND\n", [range(start as Endpoint, end as Endpoint)])[0]?.error?.kind,
    ).toBe(kind);
  });

  it("requires globally unique anchors, including overlapping occurrences and ends before start", () => {
    for (const selectors of [
      range(beforeText("aa"), afterText("END")),
      range(beforeText("aaa"), afterText("END")),
    ]) {
      const result = resolveRanges("END aaa END", [selectors])[0];
      expect(result?.error?.kind).toBe("ambiguous");
    }
  });
});

describe("next-occurrence end anchors", () => {
  const classText = "class A {\n  one() {\n    1;\n  }\n\n  two() {\n    2;\n  }\n}\n";
  const selected = (text: string, start: Endpoint, end: EndEndpoint) => {
    const result = resolveRange(text, range(start, end));
    return text.slice(result.from, result.to);
  };
  const failure = (text: string, start: Endpoint, end: EndEndpoint) =>
    resolveRanges(text, [range(start, end)])[0]?.error;

  it("takes the first occurrence after the start, where the default reports ambiguity", () => {
    const start = afterText("  two() {\n");
    expect(selected(classText, start, next(beforeText("  }\n")))).toBe("    2;\n");
    expect(selected(classText, start, next(afterText("  }\n")))).toBe("    2;\n  }\n");
    for (const end of [beforeText("  }\n"), { ...beforeText("  }\n"), occurrence: "unique" }]) {
      expect(failure(classText, start, end as EndEndpoint)?.kind).toBe("ambiguous");
    }
  });

  it("searches from the end of the start anchor's text, whichever side the start uses", () => {
    const text = "## A\nx\n## B\ny\n## C\nz\n";
    for (const start of [beforeText("## B"), afterText("## B")]) {
      const result = resolveRange(text, range(start, next(beforeText("## "))));
      expect(result.to).toBe(text.indexOf("## C"));
    }
    // The same text as the start anchor: its own match is not the next one.
    const repeated = "first ## B\nsecond ## B\n";
    expect(failure(repeated, beforeText("first ## B"), next(afterText("## B")))).toBeUndefined();
    expect(selected(repeated, beforeText("first ## B"), next(afterText("## B")))).toBe(
      repeated.trimEnd(),
    );
  });

  it("rejects an occurrence that crosses the end of the start anchor's text instead of skipping it", () => {
    const text = "function a() {\n}\n\nfunction b() {\n  two();\n}\n";
    const start = afterText("function a() {\n");
    expect(failure(text, start, next(beforeText("\n}\n")))).toMatchObject({
      kind: "overlaps start",
      candidates: [{ at: text.indexOf("\n}\n") }],
    });
    expect(selected(text, start, next(beforeText("}\n")))).toBe("");
    // An occurrence wholly inside the start anchor's text, even at its very end, is passed over.
    expect(selected("BEGIN\nline\nmore\n", afterText("BEGIN\n"), next(beforeText("\n")))).toBe(
      "line",
    );
    expect(selected(text, beforeText("function a() {\n}\n"), next(afterText("}\n")))).toBe(text);
  });

  it("distinguishes an end found only before the start from one found nowhere", () => {
    const start = afterText("  two() {\n");
    expect(failure(classText, start, next(beforeText("one()")))).toMatchObject({
      kind: "missing after start",
      matchCount: 1,
      candidates: [{ at: classText.indexOf("one()") }],
    });
    expect(failure(classText, start, next(beforeText("three()")))?.kind).toBe("missing");
    expect(failure(classText, beforeText("  }\n"), next(beforeText("}\n")))?.selector).toBe(
      "start",
    );
  });

  it("lets ranges of one batch share a generic end", () => {
    const end = next(beforeText("  }\n"));
    expect(
      replaced(classText, [
        edit(afterText("  one() {\n"), end, "    10;\n"),
        edit(afterText("  two() {\n"), end, "    20;\n"),
      ]),
    ).toBe("class A {\n  one() {\n    10;\n  }\n\n  two() {\n    20;\n  }\n}\n");
  });
});

describe("original-file batching", () => {
  const text = "A one B two C three D";
  it("resolves all edits against the original, independent of array order and changed anchors", () => {
    const edits = [
      edit(afterText("A "), beforeText(" B"), "C"),
      edit(afterText("C "), beforeText(" D"), "one"),
    ];
    for (const batch of [edits, [...edits].reverse()]) {
      expect(replaced(text, batch)).toBe("A C B two C one D");
    }
    expect(
      replaced(text, [
        edit(beforeText("A"), afterText("B"), "X"),
        edit(afterText("B"), beforeText("D"), "Y"),
      ]),
    ).toBe("XYD");
  });

  it("allows shared and overlapping context anchors when replacement regions are disjoint", () => {
    expect(
      replaced(text, [
        edit(afterText("A"), beforeText("B two C"), "!"),
        edit(afterText("B two C"), beforeText("D"), "?"),
      ]),
    ).toBe("A!B two C?D");
  });

  it("rejects overlaps, nested regions and duplicate insertion points with entry references", () => {
    for (const edits of [
      [edit(beforeText("A"), afterText("C"), ""), edit(beforeText("B"), afterText("D"), "")],
      [edit(beforeText("A"), afterText("D"), ""), edit(beforeText("B"), afterText("C"), "")],
      [edit(beforeText("B"), afterText("C"), ""), edit(afterText("two"), afterText("two"), "!")],
      [edit(beforeText("A"), beforeText("A"), "!"), edit(beforeText("A"), beforeText("A"), "?")],
    ]) {
      const result = replaceRanges(text, edits);
      expect(result.text).toBeUndefined();
      expect(result.errors?.[0]?.error.message).toMatch(/overlaps edit 1/);
      expect(result.errors?.[0]?.index).toBe(1);
    }
  });

  it("rejects duplicate insertions at a preceding replacement's end", () => {
    const result = replaceRanges(text, [
      edit(beforeText("A"), beforeText("B"), "X"),
      edit(beforeText("B"), beforeText("B"), "!"),
      edit(beforeText("B"), beforeText("B"), "?"),
    ]);
    expect(result.text).toBeUndefined();
    expect(result.errors?.[0]).toMatchObject({
      index: 2,
      error: { message: expect.stringContaining("edit 2") },
    });
  });

  it("rejects anchors that split Unicode characters rather than corrupting untouched bytes", () => {
    for (const anchor of ["\uD83D", "\uDE42"]) {
      const result = replaceRanges("START🙂END", [
        edit(beforeText("START"), afterText(anchor), "X"),
      ]);
      expect(result.text).toBeUndefined();
      expect(result.errors?.[0]?.error.message).toMatch(/UTF-8/);
      expect(
        resolveRanges("START🙂END", [range(beforeText("START"), afterText(anchor))])[0]?.error,
      ).toBeDefined();
    }
  });

  it("allows adjacency and insertions at region edges without order-dependent output", () => {
    const edits = [
      edit(beforeText("B"), beforeText("C"), "X"),
      edit(beforeText("B"), beforeText("B"), "!"),
      edit(beforeText("C"), beforeText("C"), "?"),
    ];
    for (const batch of [edits, [...edits].reverse()])
      expect(replaced(text, batch)).toBe("A one !X?C three D");
  });

  it("collects invalid selectors and replacements before producing any result", () => {
    const result = replaceRanges(text, [
      edit(beforeText("missing"), afterText("D"), "x"),
      edit(beforeText("A"), afterText("absent"), "y"),
      edit(beforeText("B"), afterText("C"), "\uD800"),
    ]);
    expect(result.text).toBeUndefined();
    expect(result.errors?.map(({ index }) => index)).toEqual([0, 1, 2]);
    const reads = resolveRanges(text, [
      range(beforeText("missing"), afterText("D")),
      range(beforeText("B"), afterText("C")),
      range(beforeText("A"), afterText("absent")),
    ]);
    expect(reads.map((result) => result.error?.kind ?? "resolved")).toEqual([
      "missing",
      "resolved",
      "missing",
    ]);
  });
});

describe("block statistics", () => {
  it.each([
    ["", 0, 0],
    ["\n", 1, 1],
    ["a\n", 1, 2],
    ["a\n\n", 2, 3],
    ["a", 1, 1],
    ["新\r\n🙂", 2, 9],
    ["a\rb", 1, 3],
  ])("counts %j", (text, lines, bytes) => {
    expect(blockStats(text as string)).toEqual({ lines, bytes });
  });
});
