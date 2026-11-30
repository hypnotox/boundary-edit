import { location } from "../editing/ranges.js";
import { clip } from "./limits.js";

/** What nearly matches an anchor that occurs nowhere. It is reported, never used. */
interface NearMiss {
  line: string;
  offsets: number[];
}

/** JSON, with the whitespace it leaves unescaped, other than a space, escaped too: a no-break space shows. */
function quote(text: string) {
  const visible = JSON.stringify(text).replace(
    /[^\S ]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
  return clip(visible, 256);
}

function miss(text: string, from: number, last: number, more: boolean, finding: string): NearMiss {
  const { line, column } = location(text, from);
  return {
    line: `Near miss at line ${line}, column ${column}${more ? " (and elsewhere)" : ""}: ${finding}`,
    offsets: [from, last],
  };
}

/**
 * The first match at or after `from`, or failing that the first in the file,
 * and whether there is another. An end anchor was meant to follow its start.
 */
function nearest(find: (from: number) => number, from: number) {
  const first = find(0);
  if (first === -1) return undefined;
  const following = from ? find(from) : first;
  const at = following === -1 ? first : following;
  return { at, more: at !== first || find(at + 1) !== -1 };
}

const escapes = [
  ["\\n", "\n"],
  ["\\r", "\r"],
  ["\\t", "\t"],
] as const;

/** A line break or tab sent as a backslash and a letter, or the reverse. */
function escapeSlip(text: string, anchor: string, from: number) {
  let unescaped = anchor;
  let escaped = anchor;
  for (const [written, meant] of escapes) {
    unescaped = unescaped.replaceAll(written, meant);
    escaped = escaped.replaceAll(meant, written);
  }
  const slips = [
    [
      unescaped,
      "the anchor has a backslash and a letter, such as \\n, where the file has the line break or tab itself. Send the character itself: one backslash in the JSON string, not two.",
    ],
    [
      escaped,
      "the anchor has a line break or tab where the file has a backslash and a letter, such as \\n. Send the backslash itself: two backslashes in the JSON string.",
    ],
  ] as const;
  for (const [candidate, finding] of slips) {
    if (candidate === anchor) continue;
    const found = nearest((index) => text.indexOf(candidate, index), from);
    if (found) return miss(text, found.at, found.at + candidate.length - 1, found.more, finding);
  }
  return undefined;
}

/** The text without whitespace, and where each remaining character came from. */
function withoutWhitespace(text: string) {
  const runs: string[] = [];
  const strippedAt: number[] = [];
  const originalAt: number[] = [];
  let length = 0;
  for (const run of text.matchAll(/\S+/g)) {
    runs.push(run[0]);
    strippedAt.push(length);
    originalAt.push(run.index);
    length += run[0].length;
  }
  return {
    text: runs.join(""),
    /** Where the first kept character at or after an offset of the original went. */
    stripped(offset: number) {
      let low = 0;
      let high = runs.length;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if ((originalAt[middle] ?? 0) + (runs[middle]?.length ?? 0) > offset) high = middle;
        else low = middle + 1;
      }
      if (low === runs.length) return length;
      return (strippedAt[low] ?? 0) + Math.max(0, offset - (originalAt[low] ?? 0));
    },
    original(index: number) {
      let low = 0;
      let high = strippedAt.length - 1;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if ((strippedAt[middle] ?? 0) <= index) low = middle;
        else high = middle - 1;
      }
      return (originalAt[low] ?? 0) + index - (strippedAt[low] ?? 0);
    },
  };
}

function whitespaceDifference(anchor: string, actual: string) {
  const visible = anchor.trim();
  if (visible === actual) return "its leading or trailing whitespace or line break differs";
  if (visible.replaceAll("\r\n", "\n") === actual.replaceAll("\r\n", "\n")) {
    return `the file has ${actual.includes("\r\n") ? "CRLF" : "LF"} line endings there`;
  }
  const blanks = (side: string) => side.replace(/[ \t]+/g, " ");
  if (blanks(visible) === blanks(actual) && visible.includes("\t") !== actual.includes("\t")) {
    return "tabs and spaces differ";
  }
  return "the amount or kind of whitespace differs";
}

function whitespaceSlip(
  text: string,
  anchor: string,
  after: number,
  file: ReturnType<typeof withoutWhitespace>,
) {
  const wanted = anchor.replace(/\s+/g, "");
  if (!wanted) return undefined;
  const found = nearest((index) => file.text.indexOf(wanted, index), file.stripped(after));
  if (!found) return undefined;
  const { at } = found;
  const from = file.original(at);
  const to = file.original(at + wanted.length - 1) + 1;
  // Up to eight characters of surrounding whitespace show an edge that differs.
  const lead = /\s*$/.exec(text.slice(Math.max(0, from - 8), from))?.[0] ?? "";
  const trail = /^\s*/.exec(text.slice(to, to + 8))?.[0] ?? "";
  return miss(
    text,
    from,
    to - 1,
    found.more,
    `the anchor matches when whitespace is ignored; ${whitespaceDifference(anchor, text.slice(from, to))}. With the whitespace around it, the file has ${quote(lead + text.slice(from, to) + trail)}.`,
  );
}

/** Lowercase, except the few characters whose lowercase form has another length, such as İ. */
function lowercaseInPlace(text: string) {
  return text.replace(/\p{CWL}/gu, (char) => {
    const lower = char.toLowerCase();
    return lower.length === char.length ? lower : char;
  });
}

/** A lowercase copy with every character at its original offset, and how an anchor is made to match it. */
function caseFolded(text: string) {
  const lower = text.toLowerCase();
  // The native conversion is far faster and nearly always keeps the length.
  return lower.length === text.length
    ? { text: lower, fold: (anchor: string) => anchor.toLowerCase() }
    : { text: lowercaseInPlace(text), fold: lowercaseInPlace };
}

function caseSlip(
  text: string,
  anchor: string,
  from: number,
  { text: lower, fold }: ReturnType<typeof caseFolded>,
) {
  const wanted = fold(anchor);
  if (wanted.length !== anchor.length) return undefined;
  const found = nearest((index) => lower.indexOf(wanted, index), from);
  if (!found) return undefined;
  const { at } = found;
  return miss(
    text,
    at,
    at + anchor.length - 1,
    found.more,
    `the anchor matches when case is ignored. The file has ${quote(text.slice(at, at + anchor.length))}.`,
  );
}

/** Up to 24 characters, without half of a surrogate pair at the cut. */
function beginning(text: string) {
  return [...text.slice(0, 48)].slice(0, 24).join("");
}

/** Where the anchor stops matching, when its beginning identifies one place. */
function divergence(text: string, anchor: string) {
  let length = 0;
  let high = anchor.length - 1;
  while (length < high) {
    const middle = Math.ceil((length + high) / 2);
    if (text.includes(anchor.slice(0, middle))) length = middle;
    else high = middle - 1;
  }
  // Do not report half of a surrogate pair as matched.
  if (/[\uD800-\uDBFF]/.test(anchor[length - 1] ?? "")) length--;
  // A short or repeated beginning says nothing about where the anchor was meant.
  if (length < 8) return undefined;
  const prefix = anchor.slice(0, length);
  const at = text.indexOf(prefix);
  if (text.indexOf(prefix, at + 1) !== -1) return undefined;
  const actual = text.slice(at + length);
  return miss(
    text,
    at,
    at + length,
    false,
    `the first ${[...prefix].length} characters of the anchor match. Then the anchor has ${quote(beginning(anchor.slice(length)))} where the file ${actual ? `has ${quote(beginning(actual))}` : "ends"}.`,
  );
}

/**
 * A search for the most specific explanation available, using passes linear in
 * the file. One search serves every missing anchor of a call, so the copies of
 * the file it compares against are built once, when first needed. A missing end
 * passes where its start resolved, to be shown the site nearest after it.
 */
export function nearMissSearch(text: string) {
  let stripped: ReturnType<typeof withoutWhitespace> | undefined;
  let folded: ReturnType<typeof caseFolded> | undefined;
  return (anchor: string, from = 0): NearMiss | undefined => {
    const escaping = escapeSlip(text, anchor, from);
    if (escaping) return escaping;
    stripped ??= withoutWhitespace(text);
    const whitespace = whitespaceSlip(text, anchor, from, stripped);
    if (whitespace) return whitespace;
    folded ??= caseFolded(text);
    return caseSlip(text, anchor, from, folded) ?? divergence(text, anchor);
  };
}
