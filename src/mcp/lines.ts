import type { Readable } from "node:stream";

/**
 * Pass each line to `receive` and resolve when the input ends. Lines end at a
 * line feed only. Generic line readers also split at U+2028 and U+2029, which
 * JSON carries unescaped inside strings.
 */
export function readLines(input: Readable, receive: (line: string) => void) {
  return new Promise<void>((resolve) => {
    let buffered = "";
    input.setEncoding("utf8");
    input.on("data", (chunk: string) => {
      buffered += chunk;
      for (let end = buffered.indexOf("\n"); end !== -1; end = buffered.indexOf("\n")) {
        const line = buffered.slice(0, end);
        buffered = buffered.slice(end + 1);
        receive(line.endsWith("\r") ? line.slice(0, -1) : line);
      }
    });
    input.on("end", () => {
      receive(buffered);
      resolve();
    });
  });
}

/** Escapes the separators some line readers split on, so a message stays one line for any client. */
export function encodeLine(message: object) {
  const json = JSON.stringify(message).replace(/[\u2028\u2029]/g, (separator) =>
    separator === "\u2028" ? "\\u2028" : "\\u2029",
  );
  return `${json}\n`;
}
