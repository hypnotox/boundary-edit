import { describe, expect, it } from "vitest";
import { nearMissSearch } from "./near-miss.js";

const nearMiss = (text: string, anchor: string) => nearMissSearch(text)(anchor);

const file = "class Store {\n\tparse(input) {\r\n\t\treturn JSON.parse(input);\r\n\t}\n}\n";

describe("near misses for an anchor that occurs nowhere", () => {
  it("reports whitespace differences with the file's own text", () => {
    const tabs = nearMiss(file, "  parse(input) {");
    expect(tabs?.line).toContain("Near miss at line 2, column 2: ");
    expect(tabs?.line).toContain("matches when whitespace is ignored");
    expect(tabs?.line).toContain("leading or trailing whitespace");
    expect(tabs?.line).toContain(String.raw`the file has "\n\tparse(input) {\r\n\t\t"`);

    expect(nearMiss(file, "parse(input) {\n\t\treturn")?.line).toContain("CRLF line endings");
    expect(nearMiss("a\tb", "a b")?.line).toContain("tabs and spaces differ");
    expect(nearMiss("foo (bar)", "foo(bar)")?.line).toContain("amount or kind of whitespace");
    expect(nearMiss("foo(bar)", "foo\t(bar)")?.line).toContain("amount or kind of whitespace");
    // A no-break space or line separator would otherwise look like the anchor's own space.
    expect(nearMiss("foo\u00A0bar\u2028baz", "foo bar baz")?.line).toContain(
      String.raw`the file has "foo\u00a0bar\u2028baz".`,
    );
    expect(nearMiss("x = 1;\nx = 1;\n", "x  =  1;")?.line).toContain("column 1 (and elsewhere)");
    expect(nearMiss(file, " \n ")).toBeUndefined();
  });

  it("maps a match found without whitespace back to its place in the file", () => {
    const text = "one\n\n  two   three\nfour\n";
    expect(nearMiss(text, "two three\n\nfour")).toMatchObject({
      offsets: [text.indexOf("two"), text.indexOf("four") + 3],
    });
  });

  it("recognizes line breaks and tabs escaped once too often or too seldom", () => {
    const tooOften = nearMiss(file, String.raw`{\r\n\t\treturn`);
    expect(tooOften?.line).toContain("Near miss at line 2, column 15: ");
    expect(tooOften?.line).toContain("one backslash in the JSON string");
    const tooSeldom = nearMiss(String.raw`print("a\nb")`, 'print("a\nb")');
    expect(tooSeldom?.line).toContain("Near miss at line 1, column 1: ");
    expect(tooSeldom?.line).toContain("two backslashes in the JSON string");
  });

  it("reports a difference in case only", () => {
    const found = nearMiss(file, "json.parse(INPUT)");
    expect(found?.line).toContain("Near miss at line 3, column 10: ");
    expect(found?.line).toContain('The file has "JSON.parse(input)".');
    // Lowercasing İ would lengthen the text and shift every offset after it.
    const dotted = nearMiss("İ\nİ STORE", "i̇ store");
    expect(nearMiss("İ\nİ STORE", "store")?.line).toContain("line 2, column 3: ");
    expect(nearMiss("İ\nİ STORE", "İ store")?.line).toContain('The file has "İ STORE".');
    expect(dotted).toBeUndefined();
    expect(nearMiss("STORE", "İ store")).toBeUndefined();
  });

  it("shows where a unique beginning stops matching", () => {
    const found = nearMiss(file, "return JSON.parse(text);\n");
    expect(found?.line).toContain("Near miss at line 3, column 3: ");
    expect(found?.line).toContain("the first 18 characters of the anchor match");
    expect(found?.line).toContain(
      String.raw`the anchor has "text);\n" where the file has "input);\r\n\t}\n}\n"`,
    );
    expect(found?.offsets).toEqual([file.indexOf("return"), file.indexOf("return") + 18]);

    expect(nearMiss(file, "parse(x)")).toBeUndefined();
    expect(nearMiss("const first = 1;\nconst second = 2;\n", "const third = 3;")).toBeUndefined();
    // Counts and quotes are in whole characters, as columns are.
    const emoji = nearMiss(
      `🙂🙂🙂🙂🙂🙂🙂🙂${"🙃".repeat(30)}`,
      `🙂🙂🙂🙂🙂🙂🙂🙂x${"🙂".repeat(30)}`,
    );
    expect(emoji?.line).toContain("the first 8 characters of the anchor match");
    expect(emoji?.line).toContain(`"x${"🙂".repeat(23)}" where the file has "${"🙃".repeat(24)}"`);
    expect(nearMiss("abcdefgh🙂", "abcdefgh🙃")?.line).toContain("first 8 characters");
    expect(nearMiss("const total = 1", "const total = 1;")?.line).toContain(
      'the anchor has ";" where the file ends.',
    );
  });

  it("finds nothing for an anchor unlike anything in the file", () => {
    expect(nearMiss(file, "function unrelated()")).toBeUndefined();
  });

  it("prefers the site nearest after a given position, whichever kind of miss it is", () => {
    const blocks = "one {\r\n\tA();\r\n}\r\ntwo {\r\n\tA();\r\n}\r\nthree {\r\n}\r\n";
    const search = nearMissSearch(blocks);
    const two = blocks.indexOf("two");
    for (const [anchor, kind] of [
      ["}\n", "whitespace"],
      ["  A();", "whitespace"],
      ["a();", "case"],
      [String.raw`A();\r\n`, "backslash"],
    ] as const) {
      expect(search(anchor)?.line, anchor).toMatch(/line [1-3], column \d+ \(and elsewhere\)/);
      const near = search(anchor, two);
      expect(near?.line, anchor).toMatch(/line [56], column \d+ \(and elsewhere\)/);
      expect(near?.line, anchor).toContain(kind);
      expect(near?.offsets[0], anchor).toBeGreaterThan(two);
    }
    // Nothing follows the position: a site before it is still worth showing.
    expect(search("a();", blocks.indexOf("three"))?.line).toContain("line 2, column 2 (and");
    expect(search("  three {", blocks.indexOf("three") + 1)?.line).toContain("line 7, column 1:");
  });

  it("answers for several anchors from one search", () => {
    const search = nearMissSearch(file);
    expect(search("json.parse")?.line).toContain("case is ignored");
    expect(search("  parse(input) {")?.line).toContain("whitespace is ignored");
    expect(search("JSON.PARSE")?.line).toContain("case is ignored");
  });
});
