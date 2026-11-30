import { describe, expect, it } from "vitest";
import { type RangeReplacement, replaceRanges } from "../editing/ranges.js";
import { generateDiffString } from "./diff.js";

const numbered = (label: string, count: number) =>
  Array.from({ length: count }, (_, index) => `${label} ${index}\n`).join("");
const between = (start: string, end: string, replacement: string): RangeReplacement => ({
  start: { text: start, side: "after" },
  end: { text: end, side: "before" },
  replacement,
});
function diff(text: string, edits: RangeReplacement[]) {
  const result = replaceRanges(text, edits);
  if (result.errors) throw new Error("Expected a valid edit");
  return generateDiffString(text, result.text, result.entries).split("\n");
}

describe("edit diff", () => {
  it("shows context around each change and omits the unchanged lines between", () => {
    const text = `A\nold\nB\n${numbered("keep", 20)}C\nold\nD\n`;
    const lines = diff(text, [between("A\n", "B", "new\n"), between("C\n", "D", "new\n")]);
    expect(lines.slice(0, 5)).toEqual(["  1 A", "- 2 old", "+ 2 new", "  3 B", "  4 keep 0"]);
    expect(lines).toContain("    ...");
    expect(lines.slice(-4)).toEqual([" 24 C", "-25 old", "+25 new", " 26 D"]);
  });

  it("keeps a short unchanged stretch between changes whole", () => {
    const lines = diff("A\n1\nB\nkeep\nC\n2\nD\n", [
      between("A\n", "B", "x\n"),
      between("C\n", "D", "y\n"),
    ]);
    expect(lines).toEqual([
      " 1 A",
      "-2 1",
      "+2 x",
      " 3 B",
      " 4 keep",
      " 5 C",
      "-6 2",
      "+6 y",
      " 7 D",
    ]);
  });

  it("does not compare a very large replacement line by line", () => {
    // Comparing these takes minutes; the server answers nothing else meanwhile.
    const text = `top\nSTART\n${numbered("old", 30_000)}END\nbottom\n`;
    const lines = diff(text, [between("START\n", "END", numbered("new", 30_000))]);
    expect(lines.slice(0, 3)).toEqual(["     1 top", "     2 START", "-    3 old 0"]);
    expect(lines[30_002]).toBe("+    3 new 0");
    expect(lines.slice(-2)).toEqual([" 30003 END", " 30004 bottom"]);
  }, 2000);

  it("leaves unchanged regions of a very large edit out and keeps adjacent lines apart", () => {
    const text = `${numbered("old", 3000)}same\none\ntwo\nend\nzz\n`;
    const lines = diff(text, [
      {
        start: { text: "old 0\n", side: "before" },
        end: { text: "same", side: "before" },
        replacement: "",
      },
      between("old 2999\n", "\none", "same"),
      between("same\n", "two", "1\n"),
      between("one\n", "end", "2\n"),
      // The first leaves its line open at the end of the file, so the second continues it.
      {
        start: { text: "zz", side: "after" },
        end: { text: "zz\n", side: "after" },
        replacement: "a",
      },
      {
        start: { text: "zz\n", side: "after" },
        end: { text: "zz\n", side: "after" },
        replacement: "b",
      },
    ]);
    expect(lines.slice(3000)).toEqual([
      " 3001 same",
      "-3002 one",
      "+   2 1",
      "-3003 two",
      "+   3 2",
      " 3004 end",
      "-3005 zz",
      "+   5 zzab",
    ]);
  }, 2000);

  it("shows every region of a very large edit as whole lines", () => {
    const text = `a START\n${numbered("old", 3000)}END b\nkeep\nx = 1; y = 2;\nlast`;
    const lines = diff(text, [
      between("START", "END", `\n${numbered("new", 3000)}`),
      between("x = ", "; y", "10"),
      between("y = ", ";\nlast", "20"),
      {
        start: { text: "keep\n", side: "after" },
        end: { text: "keep\n", side: "after" },
        replacement: "added\n",
      },
      {
        start: { text: "last", side: "after" },
        end: { text: "last", side: "after" },
        replacement: "!",
      },
    ]);
    const shown = lines.filter((line) => !/ (old|new) \d+$/.test(line));
    expect(shown).toEqual([
      "-   1 a START",
      "+   1 a START",
      " 3002 END b",
      " 3003 keep",
      "+3004 added",
      "-3004 x = 1; y = 2;",
      "+3005 x = 10; y = 20;",
      "-3005 last",
      "+3006 last!",
    ]);
  }, 2000);
});
