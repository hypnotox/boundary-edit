import { BoundaryError, location } from "../editing/ranges.js";
import { boundedOutput, clip, displayPath } from "./limits.js";
import { nearMissSearch } from "./near-miss.js";

/** What went wrong in general, and how to correct the selector. */
function advice(error: BoundaryError) {
  switch (error.kind) {
    case "empty":
      return [
        "Supply nonempty literal content for this selector; reread the relevant file content.",
      ];
    case "ambiguous":
      return [
        `${error.countExact ? "" : "At least "}${error.matchCount} matches (${error.countExact ? "exact total" : "search stopped"}); showing ${error.candidates.length}${error.candidatesFromStart ? " at or after the resolved start" : ""}.`,
        `Use a more distinctive ${error.selector} anchor, including adjacent literal content if needed.`,
      ];
    case "missing after start":
      return [
        `${error.countExact ? "" : "At least "}${error.matchCount} matches (${error.countExact ? "exact total" : "search stopped"}), none beginning after the start anchor's text; showing ${error.candidates.length}.`,
        'With "occurrence": "next" the end anchor must begin after the start anchor\'s text. If the region is the last of its kind, nothing follows it to match: end it at unique text instead.',
      ];
    case "overlaps start":
      return [
        "The first occurrence begins inside the start anchor's text and extends past its end, so it cannot follow it, and a later occurrence is not chosen in its place.",
        "Use an end anchor that begins after the start anchor's text, such as one without the characters the two share.",
      ];
    case "invalid UTF-8":
      return [
        "Use complete Unicode characters in anchors, not unpaired surrogates; reread and copy the exact content.",
      ];
    case "reversed":
      return [
        "End position is before start. Choose a later end or correct the before/after sides; positions do not snap to lines.",
      ];
    case "missing":
      return [
        "Matching is literal and case-sensitive, including whitespace and LF/CRLF. Reread the relevant content and copy the exact anchor.",
      ];
  }
}

function physicalLines(text: string) {
  const lines = text.split("\n");
  if (text.endsWith("\n")) lines.pop();
  return lines;
}

/**
 * Numbered source lines around each offset. Three-line windows that overlap are
 * merged, and a long line is centered near its first offset, not column 1.
 */
function excerpts(text: string, offsets: number[]) {
  const fileLines = physicalLines(text);
  const shown = new Set<number>();
  const focuses = new Map<number, number>();
  for (const offset of offsets) {
    const at = location(text, offset);
    if (!focuses.has(at.line)) focuses.set(at.line, at.offset);
    const last = Math.min(fileLines.length, at.line + 1);
    for (let line = Math.max(1, at.line - 1); line <= last; line++) shown.add(line);
  }
  const output: string[] = [];
  let previous = 0;
  for (const line of [...shown].sort((a, b) => a - b)) {
    if (previous && line > previous + 1) output.push("[context omitted]");
    const source = fileLines[line - 1]?.replace(/\r$/, "") ?? "";
    let from = Math.max(0, (focuses.get(line) ?? 0) - 24);
    // Do not cut into a surrogate pair when centering the excerpt.
    if (from && /[\uDC00-\uDFFF]/.test(source[from] ?? "")) from++;
    output.push(clip(`${line} | ${from ? "[…] " : ""}${source.slice(from)}`, 256));
    previous = line;
  }
  return output;
}

/** Pass one near-miss search for all the failures of a call. */
export function boundaryDiagnostic(
  text: string,
  error: BoundaryError,
  nearMiss = nearMissSearch(text),
) {
  const label = error.selector === "start" ? "Start" : "End";
  const lines = [`${label} selector ${clip(JSON.stringify(error.anchor), 512)}: ${error.kind}.`];
  if (error.startAt !== undefined) {
    const start = location(text, error.startAt);
    lines.push(`Resolved start: line ${start.line}, column ${start.column}.`);
  }
  lines.push(...advice(error));

  const offsets: number[] = [];
  if (error.nextAt !== undefined) {
    const next = location(text, error.nextAt);
    lines.push(
      `Or set "occurrence": "next" on it to take the first occurrence after the start anchor's text, the one at line ${next.line}, column ${next.column}.`,
    );
    offsets.push(error.nextAt);
  }
  const near = error.kind === "missing" ? nearMiss(error.anchor, error.startAt) : undefined;
  if (near) {
    lines.push(near.line);
    offsets.push(...near.offsets);
  }
  for (const candidate of error.candidates) {
    // A multiline match also shows its finishing line.
    const last = candidate.at + error.anchor.length - 1;
    const at = location(text, candidate.at);
    const finish = location(text, last);
    lines.push(
      `Candidate line ${at.line}, column ${at.column}${finish.line !== at.line ? `, through line ${finish.line}` : ""}.`,
    );
    offsets.push(candidate.at, last);
  }
  // Even a missing end can provide useful context at the successfully resolved start.
  if (error.startAt !== undefined) offsets.push(error.startAt);
  lines.push(...excerpts(text, offsets));
  return boundedOutput(lines.join("\n")).text;
}

/** The model-facing reason for a failure, with file context when a selector caused it. */
export function failureReason(
  text: string,
  error: unknown,
  nearMiss?: ReturnType<typeof nearMissSearch>,
) {
  if (error instanceof BoundaryError) return boundaryDiagnostic(text, error, nearMiss);
  return error instanceof Error ? error.message : String(error);
}

export function operationError(
  operation: string,
  path: string,
  error: unknown,
  writeStarted: boolean,
) {
  const message = error instanceof Error ? error.message : String(error);
  const reason = boundedOutput(message).text;
  // Never promise rollback after write begins.
  return new Error(
    `${operation} failed for ${displayPath(path)}.\n${writeStarted ? "Writing began; the file may be partially modified. Reread it before retrying." : "No changes were made by this operation."}\n${reason}`,
    { cause: error },
  );
}
