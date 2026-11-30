// Protects what harnesses and package managers read: the server declarations,
// the OpenCode module, the manifests, and the packed file list.
import { execFile, spawn } from "node:child_process";
import { access, mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..");
const exec = promisify(execFile);
const json = async (path: string) => JSON.parse(await readFile(join(root, path), "utf8"));
const exists = (path: string) =>
  access(join(root, path)).then(
    () => true,
    () => false,
  );
const server = "boundary-edit";
const bundle = "server/boundary-edit.mjs";

describe("server declarations", () => {
  it("declare the same server and bundle for every harness, each with its own root variable", async () => {
    const claude = (await json(".claude-plugin/plugin.json")).mcpServers;
    const agentPlugins = await json("mcp.json");
    const antigravity = await json("mcp_config.json");
    expect(claude).toEqual({
      [server]: { command: "node", args: [`\${CLAUDE_PLUGIN_ROOT}/${bundle}`] },
    });
    // Agent Plugins 1.0.0 requires the schema, an explicit type and no unknown keys.
    expect(agentPlugins).toEqual({
      $schema: "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
      mcpServers: {
        [server]: { type: "stdio", command: "node", args: [`\${PLUGIN_ROOT}/${bundle}`] },
      },
    });
    expect(antigravity).toEqual({
      mcpServers: { [server]: { command: "node", args: [`\${PLUGIN_ROOT}/${bundle}`] } },
    });
    expect(await exists(bundle)).toBe(true);
    // A root .mcp.json would also act as this repository's own project configuration.
    expect(await exists(".mcp.json")).toBe(false);
  });

  it("registers the same bundle through the OpenCode module without overriding a user's entry", async () => {
    const manifest = await json("package.json");
    expect(manifest.exports).toEqual({ "./server": "./opencode/server.js" });
    const plugin = (await import(join(root, manifest.exports["./server"]))).default;
    expect(plugin.id).toBe(server);
    const run = async (existing?: object) => {
      const entries = new Map<string, unknown>(existing ? [[server, existing]] : []);
      let disposed = false;
      const dispose = await plugin.setup({
        mcp: {
          transform: async (change: (draft: object) => void) => {
            change({
              get: (name: string) => entries.get(name),
              set: (name: string, entry: object) => entries.set(name, entry),
            });
            return {
              dispose: () => {
                disposed = true;
              },
            };
          },
        },
      });
      await dispose();
      return { entry: entries.get(server), disposed };
    };
    const fresh = await run();
    expect(fresh.entry).toEqual({
      type: "local",
      command: ["node", join(root, bundle)],
      codemode: false,
    });
    expect(fresh.disposed).toBe(true);
    const own = { type: "local", command: ["mine"] };
    expect((await run(own)).entry).toBe(own);
  });
});

describe("plugin manifests", () => {
  it("exposes the repository root as an Agent Plugins plugin with only permitted fields", async () => {
    const plugin = await json("plugin.json");
    expect(plugin).toMatchObject({
      $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
      name: server,
      license: "AGPL-3.0-only",
    });
    const permitted = [
      "$schema",
      "name",
      "version",
      "description",
      "author",
      "homepage",
      "repository",
      "license",
      "keywords",
      "extensions",
    ];
    expect(Object.keys(plugin).filter((key) => !permitted.includes(key))).toEqual([]);
    expect(await json(".agents/plugins/marketplace.json")).toEqual({
      name: server,
      interface: { displayName: server },
      plugins: [
        {
          name: server,
          source: { source: "local", path: "./" },
          policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" },
          category: "Productivity",
        },
      ],
    });
  });

  it("points at a committed icon the plugin directories accept", async () => {
    const icon = "./assets/icon.png";
    expect((await json(".claude-plugin/plugin.json")).icon).toBe(icon);
    expect((await json("plugin.json")).extensions["com.openai"].interface).toMatchObject({
      composerIcon: icon,
      logo: icon,
    });
    const png = await readFile(join(root, icon));
    expect(png.subarray(1, 4).toString("latin1")).toBe("PNG");
    const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
    expect(height).toBe(width);
    // Claude's directory takes 512 to 2048 px on each side.
    expect(width).toBeGreaterThanOrEqual(512);
    expect(width).toBeLessThanOrEqual(2048);
  });

  it("versions the Agent Plugins manifest with the package", async () => {
    expect((await json("plugin.json")).version).toBe((await json("package.json")).version);
  });

  it("keeps the Claude manifests versionless so installs track Git commits", async () => {
    const plugin = await json(".claude-plugin/plugin.json");
    const marketplace = await json(".claude-plugin/marketplace.json");
    expect(plugin.name).toBe(server);
    expect(plugin).not.toHaveProperty("version");
    expect(marketplace.plugins).toHaveLength(1);
    expect(marketplace.plugins[0]).toMatchObject({ name: server, source: "./" });
    expect(marketplace.plugins[0]).not.toHaveProperty("version");
    expect(await readFile(join(root, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");
  });
});

/** Pack into a scratch directory. The JSON `npm pack` prints differs between npm versions. */
async function withPacked<T>(use: (archive: string, scratch: string) => Promise<T>) {
  const scratch = await mkdtemp(join(tmpdir(), "boundary-edit-pack-"));
  try {
    await exec("npm", ["pack", "--pack-destination", scratch], { cwd: root });
    const [archive, ...others] = await readdir(scratch);
    if (!archive || others.length) throw new Error("Expected one packed archive");
    return await use(join(scratch, archive), scratch);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

describe("package", () => {
  it("needs nothing installed or built on the user's machine", async () => {
    const manifest = await json("package.json");
    expect(manifest).not.toHaveProperty("dependencies");
    expect(manifest).not.toHaveProperty("peerDependencies");
    // npm runs lifecycle scripts on install, and when it installs a Git
    // dependency (OpenCode's route) any of these names, `build` included,
    // makes it install the development dependencies and prepare the package.
    for (const hook of [
      "preinstall",
      "install",
      "postinstall",
      "build",
      "prepublish",
      "prepare",
      "prepack",
      "postpack",
    ]) {
      expect(manifest.scripts).not.toHaveProperty(hook);
    }
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(manifest.license).toBe("AGPL-3.0-only");
    expect(manifest.omp).toEqual({});
  });

  it("pins the tools that determine the committed bundle and leaves the rest current", async () => {
    const { devDependencies } = await json("package.json");
    expect(devDependencies.diff).toMatch(/^\d+\.\d+\.\d+$/);
    expect(devDependencies.esbuild).toMatch(/^\d+\.\d+\.\d+$/);
    // The bundle supports Node 22, so a newer API must not type-check.
    expect(devDependencies["@types/node"]).toBe("22");
    for (const name of ["@biomejs/biome", "knip", "typescript", "vitest"])
      expect(devDependencies[name]).toBe("*");
    expect(await readFile(join(root, ".npmrc"), "utf8")).toBe("package-lock=false\n");
    expect(await exists("package-lock.json")).toBe(false);
  });

  it("packs every file a harness reads and no build tooling", async () => {
    const paths = await withPacked(async (archive) => {
      const { stdout } = await exec("tar", ["-tzf", archive]);
      return stdout
        .trim()
        .split("\n")
        .map((path) => path.replace(/^package\//, ""));
    });
    for (const path of [
      "plugin.json",
      "mcp.json",
      "mcp_config.json",
      ".claude-plugin/plugin.json",
      ".claude-plugin/marketplace.json",
      ".agents/plugins/marketplace.json",
      "assets/icon.png",
      "opencode/server.js",
      bundle,
      "package.json",
      "LICENSE",
      "NOTICE",
      "README.md",
    ]) {
      expect(paths).toContain(path);
    }
    expect(
      paths.filter((path) =>
        /^(src|scripts|tests|docs|node_modules|\.awf|\.agents\/skills|\.claude\/)|^awf$/.test(path),
      ),
    ).toEqual([]);
  });

  // OpenCode installs the package under node_modules, where Node refuses to
  // strip TypeScript types, and reaches the server only through the export.
  it("runs from node_modules through the packed files alone", async () => {
    await withPacked(async (archive, scratch) => {
      const installed = join(scratch, "node_modules", "boundary-edit");
      await mkdir(installed, { recursive: true });
      await exec("tar", ["-xzf", archive, "-C", installed, "--strip-components=1"]);
      const probe = `
        const plugin = (await import("boundary-edit/server")).default;
        let entry;
        await plugin.setup({ mcp: { transform: async (change) => {
          change({ get: () => undefined, set: (_name, value) => { entry = value; } });
          return { dispose() {} };
        } } });
        console.log(JSON.stringify(entry.command));`;
      const registered = await exec(process.execPath, ["--input-type=module", "-e", probe], {
        cwd: scratch,
      });
      const [command, script] = JSON.parse(registered.stdout) as [string, string];
      expect(command).toBe("node");
      expect(script).toBe(join(installed, bundle));
      const child = spawn(process.execPath, [script], { cwd: scratch });
      const reply = new Promise<string>((done) =>
        child.stdout.once("data", (chunk) => done(String(chunk))),
      );
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })}\n`);
      const tools = JSON.parse(await reply).result.tools as { name: string }[];
      child.stdin.end();
      expect(tools.map((tool) => tool.name)).toEqual(["boundary_edit", "boundary_read"]);
    });
  });
});
