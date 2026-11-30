import { blockStats, type RangeResult } from "../editing/ranges.js";
import { boundaryDiagnostic } from "./diagnostics.js";
import { clip, displayPath } from "./limits.js";
import { nearMissSearch } from "./near-miss.js";
import { rangePreview, span } from "./preview.js";

function readSection(
  text: string,
  result: RangeResult,
  diagnostic: string | undefined,
  index: number,
  maxLines: number | "all" | undefined,
  maxBytes: number,
) {
  if (!result.range) {
    const message = clip(diagnostic ?? "", Math.min(maxBytes - 64, 2048));
    return `\nRange ${index + 1} | ERROR\n${message}\n`;
  }
  const range = result.range;
  const selectedText = text.slice(range.from, range.to);
  const selected = blockStats(selectedText);
  const header = `\nRange ${index + 1} | ${span(range)} | ${selected.lines} lines, ${selected.bytes} bytes`;
  const preview = rangePreview(
    selectedText,
    maxLines,
    maxBytes - Buffer.byteLength(`${header} | complete\n\n`),
  );
  return `${header} | ${preview.truncated ? "truncated" : "complete"}\n${preview.text}\n`;
}

/** Bound the entire multi-range response, including headers and diagnostics. */
export function readReport(
  path: string,
  text: string,
  results: RangeResult[],
  maxLines?: number | "all",
) {
  const ceiling = 8192;
  const failedCount = results.filter((result) => result.error).length;
  let output = `${displayPath(path)} | ${results.length} ranges | read-only${failedCount ? ` | ${failedCount} invalid ranges` : ""}\n`;
  // A section can be built twice to fit; its diagnostic searches the file, so it is built once.
  const nearMiss = nearMissSearch(text);
  const diagnostics = results.map(
    (result) => result.error && boundaryDiagnostic(text, result.error, nearMiss),
  );
  const sections = results.map((result, index) =>
    readSection(text, result, diagnostics[index], index, maxLines, ceiling),
  );
  // Do not impose a per-range byte limit when all requested output fits.
  const fits =
    Buffer.byteLength(output) +
      sections.reduce((bytes, section) => bytes + Buffer.byteLength(section), 0) <=
    ceiling;
  for (const [index, section] of sections.entries()) {
    const remaining = ceiling - Buffer.byteLength(output) - (fits ? 0 : 128);
    if (!fits && remaining < 512) {
      output += `\n[Output ceiling reached; ranges ${index + 1}–${results.length} omitted. Request fewer ranges.]`;
      break;
    }
    // Share constrained output so a large first range does not hide later
    // results/diagnostics. Unused space remains available to subsequent ranges.
    const allowance = fits
      ? remaining
      : Math.max(512, Math.floor(remaining / (results.length - index)));
    const result = results[index];
    if (!result) throw new Error("Missing range result");
    output +=
      Buffer.byteLength(section) <= allowance
        ? section
        : readSection(text, result, diagnostics[index], index, maxLines, allowance);
  }
  return {
    text: output,
    failed: failedCount > 0,
  };
}
