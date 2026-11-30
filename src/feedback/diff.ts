import { diffLines } from "diff";

// Comparing line by line is quadratic in the number of changed lines and blocks
// the server. Beyond this many removed and added lines together, show the
// replaced blocks without comparing.
const maxChangedLines = 2000;

interface Region {
  from: number;
  to: number;
  inserted: string;
}

interface Part {
  value: string;
  added?: boolean;
  removed?: boolean;
}

/** Whether a new line starts here. */
function startsLine(text: string, at: number) {
  return at === 0 || text[at - 1] === "\n";
}

/** Where the lines touched by a replacement end: at `to` when no partial line is left over. */
function blockEnd(text: string, to: number, added: string) {
  if (startsLine(text, to) && startsLine(added, added.length)) return to;
  const newline = text.indexOf("\n", to);
  return newline === -1 ? text.length : newline + 1;
}

/** The lines each region touches, removed and added whole. Regions sharing a line share a block. */
function replacedBlocks(text: string, regions: Region[]) {
  const parts: Part[] = [];
  const queue = [...regions].sort((a, b) => a.from - b.from || a.to - b.to);
  let shown = 0;
  for (let region = queue.shift(); region; region = queue.shift()) {
    const start = region.from === 0 ? 0 : text.lastIndexOf("\n", region.from - 1) + 1;
    let added = text.slice(start, region.from) + region.inserted;
    let to = region.to;
    let end = blockEnd(text, to, added);
    for (let next = queue[0]; next; next = queue[0]) {
      const block = added + text.slice(to, end);
      const closed = startsLine(text, end) && startsLine(block, block.length);
      if (next.from > end || (next.from === end && closed)) break;
      queue.shift();
      added += text.slice(to, next.from) + next.inserted;
      to = next.to;
      end = blockEnd(text, to, added);
    }
    added += text.slice(to, end);
    const removed = text.slice(start, end);
    // An unchanged block stays part of the surrounding context.
    if (added === removed) continue;
    if (start > shown) parts.push({ value: text.slice(shown, start) });
    if (removed) parts.push({ value: removed, removed: true });
    if (added) parts.push({ value: added, added: true });
    shown = end;
  }
  if (shown < text.length) parts.push({ value: text.slice(shown) });
  return parts;
}

/**
 * Line-numbered diff with a few context lines around each change.
 * Ported from Pi's `generateDiffString` (MIT); see NOTICE.
 */
export function generateDiffString(
  oldContent: string,
  newContent: string,
  regions: Region[],
  contextLines = 4,
) {
  const parts: Part[] =
    diffLines(oldContent, newContent, { maxEditLength: maxChangedLines }) ??
    replacedBlocks(oldContent, regions);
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
