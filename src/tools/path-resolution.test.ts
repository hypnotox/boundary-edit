import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import type { CallContext } from "../tool.js";
import { noClient, useTargetFile } from "./testing.js";

describe("path resolution", () => {
  const target = useTargetFile();

  const relativeRead = (context: Partial<CallContext>) =>
    target.read({ path: "target.txt" }, { ...noClient, ...context });

  it("fails with guidance when the workspace is unknown", async () => {
    const result = await relativeRead({});
    expect(result.isError).toBe(true);
    expect(result.text).toContain("workspace directory is unknown");
    expect(result.text).toContain("Pass an absolute path.");
  });

  it("resolves against the single reported root and shows the resolved file", async () => {
    const result = await relativeRead({ roots: async () => [target.directory] });
    expect(result.isError).toBe(false);
    expect(result.text.startsWith(`${JSON.stringify(target.path)} | 1 ranges`)).toBe(true);
    const absolute = await target.read();
    expect(absolute.text.startsWith(`${JSON.stringify(target.path)} | 1 ranges`)).toBe(true);
  });

  it("names the resolved file when a relative edit fails", async () => {
    const result = await target.edit(
      { path: "missing.txt" },
      { ...noClient, roots: async () => [target.directory] },
    );
    expect(result.isError).toBe(true);
    expect(result.text).toContain(JSON.stringify(join(target.directory, "missing.txt")));
  });

  it("refuses to guess between several roots", async () => {
    const result = await relativeRead({ roots: async () => [target.directory, tmpdir()] });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("2 workspace roots");
  });

  it("prefers the Codex working directory over roots", async () => {
    const meta = { "codex/sandbox-state": { sandboxCwd: pathToFileURL(target.directory).href } };
    expect((await relativeRead({ meta, roots: async () => [tmpdir()] })).isError).toBe(false);
  });

  it("ignores a Codex working directory that is not absolute", async () => {
    const meta = { "codex/sandbox-state": { sandboxCwd: "relative/place" } };
    expect((await relativeRead({ meta })).text).toContain("workspace directory is unknown");
    expect((await relativeRead({ meta, roots: async () => [target.directory] })).isError).toBe(
      false,
    );
  });

  it("never falls back to the server's own working directory", async () => {
    const here = process.cwd();
    process.chdir(target.directory);
    try {
      expect((await relativeRead({ roots: async () => [] })).isError).toBe(true);
    } finally {
      process.chdir(here);
    }
  });

  it("accepts a leading @ and ~/ without a workspace", async () => {
    expect((await target.read({ path: `@${target.path}` })).isError).toBe(false);
    vi.stubEnv("HOME", target.directory);
    try {
      expect(homedir()).toBe(target.directory);
      expect((await target.read({ path: "~/target.txt" })).isError).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
