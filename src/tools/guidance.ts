/** How addressing works, stated in both tool descriptions. */
export const matching =
  'Both endpoints use literal text and a before/after side. Each text must be globally unique, except an end with "occurrence": "next", which uses the first occurrence after the start anchor\'s text. A side is an exact character position, never snapped to a line boundary: after "BEGIN" is before that line\'s line break, so the span would start with it. To select the whole lines between marker lines BEGIN and END, use start {"text": "BEGIN\\n", "side": "after"} and end {"text": "END", "side": "before"}. The selected span is half-open. Matching is case-sensitive, including whitespace and line endings (\\r\\n in CRLF files).';

/**
 * Asks Claude Code to send the tool definitions with every request. It otherwise
 * defers them behind tool search, and models guessed the arguments of a first
 * call. Other clients ignore the key.
 */
export const alwaysLoad = { "anthropic/alwaysLoad": true };

/** Guidance a client may show the model alongside the tool list. */
export const instructions =
  "Prefer boundary_edit for replacing or deleting substantial regions when expressing their boundaries is simpler than reproducing their old contents; use ordinary editing for small, exact substitutions. Use one edits array per file: all endpoints resolve against the original content. Supply exactly the replacement wanted, including any whitespace or terminators inside the selected span; context anchors outside that span remain untouched. Use boundary_read when known start/end content identifies the region to inspect, or to validate uncertain boundaries before a substantial boundary_edit; reading first is optional.";
