import { diffLines } from "diff";

/**
 * Line-numbered diff with a few context lines around each change.
 * Ported from Pi's `generateDiffString` (MIT); see NOTICE.
 */
export function generateDiffString(oldContent: string, newContent: string, contextLines = 4) {
  const parts = diffLines(oldContent, newContent);
  const output: string[] = [];
  const width = String(
    Math.max(oldContent.split("\n").length, newContent.split("\n").length),
  ).length;
  const gap = ` ${"".padStart(width, " ")} ...`;
  let oldLine = 1;
  let newLine = 1;
  let lastWasChange = false;
  const context = (lines: string[]) => {
    for (const line of lines) {
      output.push(` ${String(oldLine).padStart(width, " ")} ${line}`);
      oldLine++;
      newLine++;
    }
  };
  const skip = (count: number) => {
    if (count <= 0) return;
    output.push(gap);
    oldLine += count;
    newLine += count;
  };
  for (const [index, part] of parts.entries()) {
    const raw = part.value.split("\n");
    if (raw[raw.length - 1] === "") raw.pop();
    if (part.added || part.removed) {
      for (const line of raw) {
        if (part.added) output.push(`+${String(newLine++).padStart(width, " ")} ${line}`);
        else output.push(`-${String(oldLine++).padStart(width, " ")} ${line}`);
      }
      lastWasChange = true;
      continue;
    }
    const next = parts[index + 1];
    const nextIsChange = Boolean(next && (next.added || next.removed));
    if (lastWasChange && nextIsChange) {
      if (raw.length <= contextLines * 2) context(raw);
      else {
        context(raw.slice(0, contextLines));
        skip(raw.length - contextLines * 2);
        context(raw.slice(raw.length - contextLines));
      }
    } else if (lastWasChange) {
      context(raw.slice(0, contextLines));
      skip(raw.length - contextLines);
    } else if (nextIsChange) {
      const skipped = Math.max(0, raw.length - contextLines);
      skip(skipped);
      context(raw.slice(skipped));
    } else {
      oldLine += raw.length;
      newLine += raw.length;
    }
    lastWasChange = false;
  }
  return output.join("\n");
}
