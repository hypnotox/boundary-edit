/** How addressing works, stated in both tool descriptions. */
export const matching =
  'The start and end each name literal text copied exactly from the file as it is now, including whitespace and line endings (\\r\\n in CRLF files), and a side: the boundary lies immediately before or after that text and never snaps to a line. Each text must occur exactly once in the file, except that the end may set "occurrence": "next" to take its first occurrence after the start text. For a boundary at a line start, end the text with its line break when the side is "after", or begin it with the line\'s indentation when the side is "before": to select the whole lines between marker lines BEGIN and END, use start {"text": "BEGIN\\n", "side": "after"} and end {"text": "END", "side": "before"}.';

/**
 * Asks Claude Code to send the tool definitions with every request. It otherwise
 * defers them behind tool search, and models guessed the arguments of a first
 * call. Other clients ignore the key.
 */
export const alwaysLoad = { "anthropic/alwaysLoad": true };

/**
 * When to use which tool; the tool descriptions say how. Codex shows only about
 * the first 250 characters up front, so the first sentence stands alone.
 */
export const instructions =
  "Use boundary_edit to replace or delete a substantial region of a file, such as a function or a section, by naming the text at its two ends instead of repeating its contents; for small, exact substitutions, use ordinary editing. Use boundary_read with the same anchors to check a region whose ends you are unsure of.";
