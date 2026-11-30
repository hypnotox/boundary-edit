import type { replaceRanges } from "../editing/ranges.js";
import { generateDiffString } from "./diff.js";
import {
  bound,
  boundedOutput,
  displayPath,
  type Limits,
  previewLimits,
  truncateHead,
} from "./limits.js";
import { span } from "./preview.js";

type Replaced = Extract<ReturnType<typeof replaceRanges>, { errors?: undefined }>;

function size(text: string): Limits {
  return {
    maxLines: text ? text.split("\n").length : 0,
    maxBytes: Buffer.byteLength(text, "utf8"),
  };
}

function minus(limits: Limits, used: Limits): Limits {
  return {
    maxLines: limits.maxLines - used.maxLines,
    maxBytes: limits.maxBytes - used.maxBytes,
  };
}

/** Half of the space, or more when the other part leaves it unused. */
function share(available: Limits, other: Limits): Limits {
  const rest = minus(available, other);
  return {
    maxLines: Math.max(Math.floor(available.maxLines / 2), rest.maxLines),
    maxBytes: Math.max(Math.floor(available.maxBytes / 2), rest.maxBytes),
  };
}

// The blank line before the diff and the notices about what was left out.
const noticeSpace: Limits = { maxLines: 5, maxBytes: 256 };

/** What a successful edit did: an outcome per entry, then a diff. */
export function editReport(path: string, text: string, result: Replaced, changed: boolean) {
  const { entries } = result;
  const header = `${displayPath(path)} | ${entries.length} edits | ${changed ? "changed" : "unchanged"}`;
  const outcomes = entries
    .map(
      (entry) =>
        `Edit ${entry.index + 1}: ${entry.outcome} | original ${span(entry)} | ${entry.selected.lines} lines, ${entry.selected.bytes} bytes → ${entry.replacement.lines} lines, ${entry.replacement.bytes} bytes`,
    )
    .join("\n");
  const diff = generateDiffString(text, result.text, entries);
  const complete = boundedOutput(`${header}\n${outcomes}${diff ? `\n\n${diff}` : ""}`);
  if (!complete.truncated) return complete.text;

  const available = minus(minus(previewLimits, size(header)), noticeSpace);
  const shown = truncateHead(outcomes, share(available, size(diff))).content;
  const omitted = entries.length - size(shown).maxLines;
  const preview = bound(diff, minus(available, size(shown)));
  const lines = [header, shown];
  if (omitted) lines.push(`[${omitted} more edit outcomes omitted.]`);
  if (preview.content) lines.push("", preview.content);
  if (preview.truncated) {
    lines.push("[Diff preview truncated; read the file to inspect the result.]");
  }
  return lines.join("\n");
}
