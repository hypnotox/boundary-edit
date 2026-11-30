export interface Endpoint {
  text: string;
  side: "before" | "after";
}

/** An end may give up global uniqueness for the first occurrence after the start anchor. */
export interface EndEndpoint extends Endpoint {
  occurrence?: "unique" | "next";
}

export interface RangeSelectors {
  start: Endpoint;
  end: EndEndpoint;
}

export interface RangeReplacement extends RangeSelectors {
  replacement: string;
}

interface BoundaryFailure {
  selector: "start" | "end";
  kind:
    | "empty"
    | "missing"
    | "missing after start"
    | "overlaps start"
    | "ambiguous"
    | "reversed"
    | "invalid UTF-8";
  anchor: string;
  matchCount?: number;
  /** False when the search stopped before counting every match. */
  countExact?: boolean;
  candidates?: { at: number }[];
  /** The candidates are matches a valid end could use, not the first in the file. */
  candidatesFromStart?: boolean;
  /** For an ambiguous end, the occurrence "next" would take, when it would resolve. */
  nextAt?: number | undefined;
  /** Where the start selector resolved, when the end selector is the one that failed. */
  startAt?: number | undefined;
}

/** Diagnostics retain bounded locations and label counts from stopped searches. */
export class BoundaryError extends Error {
  readonly selector: BoundaryFailure["selector"];
  readonly kind: BoundaryFailure["kind"];
  readonly anchor: string;
  readonly matchCount: number;
  readonly countExact: boolean;
  readonly candidates: { at: number }[];
  readonly candidatesFromStart: boolean;
  readonly nextAt: number | undefined;
  readonly startAt: number | undefined;

  constructor(failure: BoundaryFailure) {
    super(`${failure.selector} selector: ${failure.kind}`);
    this.selector = failure.selector;
    this.kind = failure.kind;
    this.anchor = failure.anchor;
    this.matchCount = failure.matchCount ?? 0;
    this.countExact = failure.countExact ?? true;
    this.candidates = failure.candidates ?? [];
    this.candidatesFromStart = failure.candidatesFromStart ?? false;
    this.nextAt = failure.nextAt;
    this.startAt = failure.startAt;
  }
}

function* occurrences(text: string, anchor: string, from = 0): Generator<number, void> {
  for (let at = text.indexOf(anchor, from); at !== -1; at = text.indexOf(anchor, at + 1)) yield at;
}

function lineNumber(text: string, offset: number): number {
  let line = 1;
  for (const at of occurrences(text, "\n")) {
    if (at >= offset) break;
    line++;
  }
  return line;
}

export function location(text: string, at: number) {
  const from = at === 0 ? 0 : text.lastIndexOf("\n", at - 1) + 1;
  return {
    line: lineNumber(text, at),
    column: [...text.slice(from, at)].length + 1,
    offset: at - from,
  };
}

export function blockStats(text: string) {
  return {
    lines: text.length ? lineNumber(text, text.length) - Number(text.endsWith("\n")) : 0,
    bytes: Buffer.byteLength(text, "utf8"),
  };
}

function checkAnchor(anchor: string, selector: "start" | "end", startAt?: number) {
  if (!anchor.length) throw new BoundaryError({ selector, kind: "empty", anchor, startAt });
  if (Buffer.from(anchor, "utf8").toString("utf8") !== anchor) {
    throw new BoundaryError({ selector, kind: "invalid UTF-8", anchor, startAt });
  }
}

/** The first five matches; a sixth stops the search, leaving the count inexact. */
function matches(text: string, anchor: string, from = 0) {
  const candidates: { at: number }[] = [];
  let matchCount = 0;
  for (const at of occurrences(text, anchor, from)) {
    matchCount++;
    if (candidates.length < 5) candidates.push({ at });
    else break;
  }
  return { candidates, matchCount, countExact: matchCount <= 5 };
}

/** What an end anchor's failure is described against. */
interface ResolvedStart {
  /** The start position. */
  from: number;
  /** The end of the start anchor's match. */
  boundary: number;
  /** The earliest occurrence of the end anchor that would not give a reversed range. */
  usableFrom: number;
}

/** The first occurrence reaching past `boundary`; it follows the start only if it begins there. */
function firstPast(text: string, anchor: string, boundary: number) {
  return text.indexOf(anchor, Math.max(0, boundary - anchor.length + 1));
}

/** Where the anchor's only occurrence begins. */
function uniqueMatch(
  text: string,
  anchor: string,
  selector: "start" | "end",
  start?: ResolvedStart,
) {
  const startAt = start?.from;
  checkAnchor(anchor, selector, startAt);
  const found = matches(text, anchor);
  const at = found.candidates[0]?.at;
  if (at === undefined) throw new BoundaryError({ selector, kind: "missing", anchor, startAt });
  if (found.matchCount > 1) {
    // Matches before the start cannot be the end that was meant.
    const usable = start ? matches(text, anchor, start.usableFrom).candidates : [];
    const next = start ? firstPast(text, anchor, start.boundary) : -1;
    throw new BoundaryError({
      selector,
      kind: "ambiguous",
      anchor,
      ...found,
      ...(usable.length ? { candidates: usable, candidatesFromStart: true } : {}),
      nextAt: start && next >= start.boundary ? next : undefined,
      startAt,
    });
  }
  return at;
}

/**
 * Where the first occurrence beginning at or after `boundary`, the end of the
 * start anchor's match, begins. An occurrence crossing that boundary is an
 * error: skipping it would silently select through to a later one.
 */
function nextMatch(text: string, anchor: string, boundary: number, startAt: number) {
  checkAnchor(anchor, "end", startAt);
  const at = firstPast(text, anchor, boundary);
  if (at === -1) {
    const found = matches(text, anchor);
    const kind = found.matchCount ? "missing after start" : "missing";
    throw new BoundaryError({ selector: "end", kind, anchor, ...found, startAt });
  }
  if (at < boundary) {
    throw new BoundaryError({
      selector: "end",
      kind: "overlaps start",
      anchor,
      matchCount: 1,
      candidates: [{ at }],
      startAt,
    });
  }
  return at;
}

function position(at: number, { text, side }: Endpoint) {
  return at + (side === "after" ? text.length : 0);
}

/** Resolve exact half-open positions in editable text (the adapter owns the BOM). */
export function resolveRange(text: string, { start, end }: RangeSelectors) {
  const startAt = uniqueMatch(text, start.text, "start");
  const from = position(startAt, start);
  const boundary = startAt + start.text.length;
  const endAt =
    end.occurrence === "next"
      ? nextMatch(text, end.text, boundary, from)
      : uniqueMatch(text, end.text, "end", {
          from,
          boundary,
          usableFrom: Math.max(0, from - (end.side === "after" ? end.text.length : 0)),
        });
  const to = position(endAt, end);
  if (to < from) {
    throw new BoundaryError({
      selector: "end",
      kind: "reversed",
      anchor: end.text,
      matchCount: 1,
      candidates: [{ at: endAt }],
      startAt: from,
    });
  }
  return { from, to, start: location(text, from), end: location(text, to) };
}

export type RangeResult =
  | { range: ReturnType<typeof resolveRange>; error?: undefined }
  | { range?: undefined; error: BoundaryError };

/** Resolve each selector independently so one bad range does not hide the others. */
export function resolveRanges(text: string, ranges: RangeSelectors[]): RangeResult[] {
  return ranges.map((selectors) => {
    try {
      return { range: resolveRange(text, selectors) };
    } catch (error) {
      if (!(error instanceof BoundaryError)) throw error;
      return { error };
    }
  });
}

interface EditError {
  index: number;
  error: Error;
}

interface Region {
  index: number;
  from: number;
  to: number;
}

function overlapErrors(sorted: Region[]) {
  const errors: EditError[] = [];
  let previous: Region | undefined;
  let insertion: Region | undefined;
  for (const region of sorted) {
    // Adjacent regions and insertions at edges are independent. Duplicate
    // insertion points are rejected rather than imposing an array-order policy.
    const inserts = region.from === region.to;
    let conflict: Region | undefined;
    if (inserts && insertion?.from === region.from) conflict = insertion;
    else if (previous && region.from < previous.to) conflict = previous;
    if (conflict) {
      errors.push({
        index: region.index,
        error: new Error(
          `Replacement region overlaps edit ${conflict.index + 1}. Merge the edits or choose disjoint regions; shared context anchors are allowed.`,
        ),
      });
    }
    if (inserts) insertion = region;
    if (!previous || region.to > previous.to) previous = region;
  }
  return errors;
}

function outcome(selected: string, replacement: string) {
  if (selected === replacement) return "unchanged";
  return replacement === "" ? "deleted" : "replaced";
}

/** Validate the entire original-file batch before building the replacement text. */
export function replaceRanges(text: string, edits: RangeReplacement[]) {
  const resolved = resolveRanges(text, edits);
  const errors: EditError[] = [];
  const entries = resolved.flatMap((result, index) => {
    const edit = edits[index];
    if (!edit) throw new Error("Missing edit");
    if (result.error) errors.push({ index, error: result.error });
    if (Buffer.from(edit.replacement, "utf8").toString("utf8") !== edit.replacement) {
      errors.push({
        index,
        error: new Error(
          "Replacement must be losslessly representable as UTF-8 (no unpaired surrogates).",
        ),
      });
    }
    return result.range ? [{ index, ...result.range, inserted: edit.replacement }] : [];
  });
  const sorted = [...entries].sort((a, b) => a.from - b.from || a.to - b.to);
  errors.push(...overlapErrors(sorted));
  if (errors.length) return { errors };

  let cursor = 0;
  const parts: string[] = [];
  for (const entry of sorted) {
    parts.push(text.slice(cursor, entry.from), entry.inserted);
    cursor = entry.to;
  }
  parts.push(text.slice(cursor));
  return {
    text: parts.join(""),
    entries: entries.map((entry) => {
      const selected = text.slice(entry.from, entry.to);
      return {
        ...entry,
        selected: blockStats(selected),
        replacement: blockStats(entry.inserted),
        outcome: outcome(selected, entry.inserted),
      };
    }),
  };
}
