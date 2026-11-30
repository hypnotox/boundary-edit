import type { replaceRanges } from "../editing/ranges.js";
import { generateDiffString } from "./diff.js";
import { boundedOutput, displayPath } from "./limits.js";
import { span } from "./preview.js";

type Replaced = Extract<ReturnType<typeof replaceRanges>, { errors?: undefined }>;

/** What a successful edit did: an outcome per entry, then a diff. */
export function editReport(path: string, text: string, result: Replaced, changed: boolean) {
  const diff = boundedOutput(generateDiffString(text, result.text, result.entries));
  const summary = boundedOutput(
    `${displayPath(path)} | ${result.entries.length} edits | ${changed ? "changed" : "unchanged"}\n` +
      result.entries
        .map(
          (entry) =>
            `Edit ${entry.index + 1}: ${entry.outcome} | original ${span(entry)} | ${entry.selected.lines} lines, ${entry.selected.bytes} bytes → ${entry.replacement.lines} lines, ${entry.replacement.bytes} bytes`,
        )
        .join("\n") +
      (diff.truncated ? "\n[Diff preview truncated; read the file to inspect the result.]" : ""),
  ).text;
  return boundedOutput(summary + (diff.text ? `\n\n${diff.text}` : "")).text;
}
