import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { noClient, original, useTargetFile } from "./testing.js";

describe("Codex permission profile", () => {
  const target = useTargetFile();

  const profile = (entries: unknown[]) => ({
    "codex/sandbox-state": {
      sandboxCwd: pathToFileURL(target.directory).href,
      permissionProfile: { type: "managed", file_system: { type: "restricted", entries } },
    },
  });
  const root = { path: { type: "special", value: { kind: "root" } }, access: "read" };
  const workspace = () => ({ path: { type: "path", path: target.directory }, access: "write" });
  const withMeta = (meta: unknown) => ({ ...noClient, meta });

  it("refuses to write under a read-only profile and still reads", async () => {
    const context = withMeta(profile([root]));
    const result = await target.edit({ path: "target.txt" }, context);
    expect(result.isError).toBe(true);
    expect(result.text).toContain("No changes were made by this operation.");
    expect(result.text).toContain("permission profile for this session does not allow writing");
    expect(await target.content()).toBe(original);
    expect((await target.read({ path: "target.txt" }, context)).isError).toBe(false);
  });

  it("writes where the most specific entry grants write access", async () => {
    const result = await target.edit({}, withMeta(profile([root, workspace()])));
    expect(result.isError).toBe(false);
    expect(await target.content()).toBe("prefix\nnew\nsuffix\n");
  });

  it("lets a narrower read entry override a writable workspace", async () => {
    await fs.mkdir(join(target.directory, ".git"));
    const config = join(target.directory, ".git", "config");
    await fs.writeFile(config, original);
    const context = withMeta(
      profile([
        root,
        workspace(),
        { path: { type: "path", path: join(target.directory, ".git") }, access: "read" },
      ]),
    );
    expect((await target.edit({ path: config }, context)).isError).toBe(true);
    expect(await fs.readFile(config, "utf8")).toBe(original);
    expect((await target.edit({}, context)).isError).toBe(false);
  });

  it("judges a symlink by the file it points to", async () => {
    const outside = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "boundary-edit-outside-")));
    try {
      await fs.writeFile(join(outside, "real.txt"), original);
      await fs.symlink(join(outside, "real.txt"), join(target.directory, "link.txt"));
      const context = withMeta(profile([root, workspace()]));
      expect(
        (await target.edit({ path: join(target.directory, "link.txt") }, context)).isError,
      ).toBe(true);
      expect(await fs.readFile(join(outside, "real.txt"), "utf8")).toBe(original);
    } finally {
      await fs.rm(outside, { recursive: true, force: true });
    }
  });

  it("reads the profile from either metadata key Codex uses", async () => {
    const state = (profile([root]) as Record<string, unknown>)["codex/sandbox-state"];
    expect((await target.edit({}, withMeta({ "codex/sandbox-state-meta": state }))).isError).toBe(
      true,
    );
    expect(await target.content()).toBe(original);
  });

  it("refuses when no entry covers the target or the covering access is not write", async () => {
    const elsewhere = {
      path: { type: "path", path: join(target.directory, "elsewhere") },
      access: "write",
    };
    expect((await target.edit({}, withMeta(profile([elsewhere])))).isError).toBe(true);
    expect((await target.edit({}, withMeta(profile([])))).isError).toBe(true);
    for (const access of ["none", "deny", undefined]) {
      const entry = { path: { type: "path", path: target.directory }, access };
      expect((await target.edit({}, withMeta(profile([root, entry])))).isError).toBe(true);
    }
    expect(await target.content()).toBe(original);
  });

  it("lets the entry without write access win a tie, in either order", async () => {
    const readOnly = { path: { type: "path", path: target.directory }, access: "read" };
    for (const entries of [
      [workspace(), readOnly],
      [readOnly, workspace()],
    ]) {
      expect((await target.edit({}, withMeta(profile(entries)))).isError).toBe(true);
    }
    expect(await target.content()).toBe(original);
  });

  it("compares entry paths after resolving symlinks", async () => {
    const alias = `${target.directory}-alias`;
    await fs.symlink(target.directory, alias);
    try {
      const viaAlias = { path: { type: "path", path: alias }, access: "write" };
      expect((await target.edit({}, withMeta(profile([root, viaAlias])))).isError).toBe(false);
    } finally {
      await fs.rm(alias);
    }
  });

  it("places the temporary-directory kinds and ignores kinds it cannot place", async () => {
    // The test directory lives under the system temporary directory.
    for (const kind of ["slash_tmp", "tmpdir"]) {
      vi.stubEnv("TMPDIR", "/tmp");
      const temporary = { path: { type: "special", value: { kind } }, access: "write" };
      const placed = target.directory.startsWith("/tmp/");
      expect((await target.edit({}, withMeta(profile([root, temporary])))).isError).toBe(!placed);
      await fs.writeFile(target.path, original);
      vi.unstubAllEnvs();
    }
    const unplacedWrite = {
      path: { type: "special", value: { kind: "project_roots" } },
      access: "write",
    };
    expect((await target.edit({}, withMeta(profile([root, unplacedWrite])))).isError).toBe(true);
    const unplacedRead = { path: { type: "glob_pattern", pattern: "**" }, access: "read" };
    expect(
      (await target.edit({}, withMeta(profile([root, workspace(), unplacedRead])))).isError,
    ).toBe(false);
  });

  it("refuses, saying why, when an entry's path is not text", async () => {
    for (const path of [123, ["x"]]) {
      const malformed = { path: { type: "path", path }, access: "read" };
      const result = await target.edit({}, withMeta(profile([root, workspace(), malformed])));
      expect(result.isError).toBe(true);
      expect(result.text).toContain("permission profile has a path entry whose path is not text");
    }
    expect(await target.content()).toBe(original);
    // Without a path there is nothing to place, as with kinds it cannot place.
    for (const path of ["", null, undefined]) {
      const unplaced = { path: { type: "path", path }, access: "read" };
      expect(
        (await target.edit({}, withMeta(profile([root, workspace(), unplaced])))).isError,
      ).toBe(false);
      await fs.writeFile(target.path, original);
    }
  });

  it("does not limit writes without a restricted profile", async () => {
    const unrestricted = {
      "codex/sandbox-state": {
        permissionProfile: { type: "managed", file_system: { type: "unrestricted" } },
      },
    };
    expect((await target.edit({}, withMeta(unrestricted))).isError).toBe(false);
    await fs.writeFile(target.path, original);
    expect((await target.edit({}, withMeta({ unrelated: true }))).isError).toBe(false);
  });
});
