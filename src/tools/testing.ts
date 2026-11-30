import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, vi } from "vitest";
import type { CallContext } from "../tool.js";
import { boundaryEdit } from "./boundary-edit.js";
import { boundaryRead } from "./boundary-read.js";

export const before = (text: string) => ({ text, side: "before" as const });
export const after = (text: string) => ({ text, side: "after" as const });
export const selectors = { start: before("START"), end: after("END") };
export const entry = { ...selectors, replacement: "new" };
export const original = "prefix\nSTART\nold\nEND\nsuffix\n";
export const noClient: CallContext = { meta: undefined, roots: async () => undefined };

/** A temporary directory with one target file per test, and calls that default to that file. */
export function useTargetFile() {
  const target = {
    directory: "",
    path: "",
    edit: (input: Record<string, unknown> = {}, context = noClient) =>
      boundaryEdit.run({ path: target.path, edits: [entry], ...input }, context),
    read: (input: Record<string, unknown> = {}, context = noClient) =>
      boundaryRead.run({ path: target.path, ranges: [selectors], ...input }, context),
    content: () => fs.readFile(target.path, "utf8"),
  };
  beforeEach(async () => {
    target.directory = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "boundary-edit-")));
    target.path = join(target.directory, "target.txt");
    await fs.writeFile(target.path, original);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(target.directory, { recursive: true, force: true });
  });
  return target;
}
