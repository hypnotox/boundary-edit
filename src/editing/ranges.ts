export interface Endpoint {
  text: string;
  side: "before" | "after";
}

export interface RangeSelectors {
  start: Endpoint;
  end: Endpoint;
}

export interface RangeReplacement extends RangeSelectors {
  replacement: string;
}

interface BoundaryFailure {
  selector: "start" | "end";
  kind: "empty" | "missing" | "ambiguous" | "reversed" | "invalid UTF-8";
  anchor: string;
  matchCount?: number;
  /** False when the search stopped before counting every match. */
  countExact?: boolean;
  candidates?: { at: number }[];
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
  readonly startAt: number | undefined;

  constructor(failure: BoundaryFailure) {
    super(`${failure.selector} selector: ${failure.kind}`);
    this.selector = failure.selector;
    this.kind = failure.kind;
    this.anchor = failure.anchor;
    this.matchCount = failure.matchCount ?? 0;
    this.countExact = failure.countExact ?? true;
    this.candidates = failure.candidates ?? [];
    this.startAt = failure.startAt;
  }
}

function* occurrences(text: string, anchor: string): Generator<number, void> {
  for (let at = text.indexOf(anchor); at !== -1; at = text.indexOf(anchor, at + 1)) yield at;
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

function resolveEndpoint(
  text: string,
  endpoint: Endpoint,
  selector: "start" | "end",
  startAt?: number,
) {
  const anchor = endpoint.text;
  if (!anchor.length) throw new BoundaryError({ selector, kind: "empty", anchor, startAt });
  if (Buffer.from(anchor, "utf8").toString("utf8") !== anchor) {
    throw new BoundaryError({ selector, kind: "invalid UTF-8", anchor, startAt });
  }
  const candidates: { at: number }[] = [];
  let count = 0;
  for (const at of occurrences(text, anchor)) {
    count++;
    if (candidates.length < 5) candidates.push({ at });
    else break;
  }
  const at = candidates[0]?.at;
  if (at === undefined) throw new BoundaryError({ selector, kind: "missing", anchor, startAt });
  if (count > 1) {
    throw new BoundaryError({
      selector,
      kind: "ambiguous",
      anchor,
      matchCount: count,
      countExact: count <= 5,
      candidates,
      startAt,
    });
  }
  return at + (endpoint.side === "after" ? anchor.length : 0);
}

/** Resolve exact half-open positions in editable text (the adapter owns the BOM). */
export function resolveRange(text: string, { start, end }: RangeSelectors) {
  const from = resolveEndpoint(text, start, "start");
  const to = resolveEndpoint(text, end, "end", from);
  if (to < from) {
    throw new BoundaryError({
      selector: "end",
      kind: "reversed",
      anchor: end.text,
      matchCount: 1,
      candidates: [{ at: to - (end.side === "after" ? end.text.length : 0) }],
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
    entries: entries.map(({ inserted, ...entry }) => {
      const selected = text.slice(entry.from, entry.to);
      return {
        ...entry,
        selected: blockStats(selected),
        replacement: blockStats(inserted),
        outcome: outcome(selected, inserted),
      };
    }),
  };
}
