import { clip } from "./limits.js";

/** Keep both ends even when the entire selection is a single oversized line. */
function clipLine(text: string, maxBytes: number) {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return text;
  const budget = Math.floor(maxBytes / 2);
  let suffix = "";
  let bytes = 0;
  // Only a bounded suffix is materialized, regardless of the source line size.
  const ending = text.slice(-budget);
  for (const char of [...ending].reverse()) {
    bytes += Buffer.byteLength(char, "utf8");
    if (bytes > budget) break;
    suffix = char + suffix;
  }
  return clip(text, budget) + suffix;
}

/** Content is literal, including CRLF. Only omission markers are synthetic. */
export function rangePreview(text: string, maxLines: number | "all" = 40, maxBytes = 6144) {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const budget = maxLines === "all" ? lines.length : maxLines;
  if (lines.length <= budget && Buffer.byteLength(text) <= maxBytes) {
    return { text, truncated: false };
  }
  const head: string[] = [];
  const tail: string[] = [];
  let bytes = 0;
  while (head.length + tail.length < Math.min(lines.length, budget)) {
    const takeHead = head.length <= tail.length;
    const index = takeHead ? head.length : lines.length - tail.length - 1;
    const source = lines[index] ?? "";
    // Share the remaining byte budget between both ends. A huge line must
    // not consume the entire preview or hide the last selected content.
    const allowance = Math.min(2048, Math.floor((maxBytes - 128 - bytes) / 2));
    if (allowance < 64) break;
    const next = clipLine(source, allowance);
    bytes += Buffer.byteLength(next);
    if (takeHead) head.push(next);
    else tail.unshift(next);
  }
  const omitted = lines.length - head.length - tail.length;
  return {
    text: head.join("") + (omitted ? `\n[${omitted} content lines omitted]\n` : "") + tail.join(""),
    truncated: true,
  };
}

export function span(range: {
  start: { line: number; column: number };
  end: { line: number; column: number };
}) {
  return `[${range.start.line}:${range.start.column}, ${range.end.line}:${range.end.column})`;
}
