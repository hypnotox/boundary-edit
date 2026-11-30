export interface Limits {
  maxLines: number;
  maxBytes: number;
}

// Reserve room for operation summaries and notices within 200 lines / 8 KiB.
export const previewLimits: Limits = { maxLines: 190, maxBytes: 6 * 1024 };

/**
 * Keep whole leading lines within both limits. A first line that alone exceeds
 * the byte limit yields no content. Semantics follow Pi's `truncateHead` (MIT);
 * see NOTICE.
 */
export function truncateHead(content: string, limits: Limits) {
  const lines = content.length ? content.split("\n") : [];
  if (content.endsWith("\n")) lines.pop();
  if (lines.length <= limits.maxLines && Buffer.byteLength(content, "utf8") <= limits.maxBytes) {
    return { content, truncated: false };
  }
  const kept: string[] = [];
  let bytes = 0;
  for (const line of lines.slice(0, limits.maxLines)) {
    const next = Buffer.byteLength(line, "utf8") + (kept.length ? 1 : 0);
    if (bytes + next > limits.maxBytes) break;
    kept.push(line);
    bytes += next;
  }
  return { content: kept.join("\n"), truncated: true };
}

/** Clip by UTF-8 bytes without splitting a code point. */
export function clip(text: string, maxBytes: number) {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return text;
  let bytes = 0;
  let end = 0;
  for (const char of text) {
    bytes += Buffer.byteLength(char, "utf8");
    if (bytes > maxBytes - 16) break;
    end += char.length;
  }
  return `${text.slice(0, end)}[…truncated]`;
}

export function displayPath(path: string) {
  // Quote unusual paths so embedded newlines cannot obscure the operation header.
  return clip(JSON.stringify(path), 512);
}

/** Clip long lines, then keep whole leading lines within the limits. */
export function bound(text: string, limits: Limits) {
  let clipped = false;
  const lines = text.split("\n").map((line) => {
    const next = clip(line, 2048);
    clipped ||= next !== line;
    return next;
  });
  const output = truncateHead(lines.join("\n"), limits);
  return { content: output.content, truncated: clipped || output.truncated };
}

export function boundedOutput(text: string) {
  const { content, truncated } = bound(text, previewLimits);
  return {
    text: content + (truncated ? "\n[Output truncated; read the file to inspect the rest.]" : ""),
    truncated,
  };
}
