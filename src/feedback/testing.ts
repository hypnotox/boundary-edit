import { expect } from "vitest";

export const range = (start = "START", end = "END") => ({
  start: { text: start, side: "before" as const },
  end: { text: end, side: "after" as const },
});

/** Within the overall ceiling, and cut only between characters. */
export function expectBounded(text: string) {
  expect(Buffer.byteLength(text)).toBeLessThanOrEqual(8192);
  expect(text).not.toContain("\uFFFD");
  expect(Buffer.from(text).toString()).toBe(text);
}
