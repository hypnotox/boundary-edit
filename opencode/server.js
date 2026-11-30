// OpenCode has no declarative MCP manifest for plugins, so this module
// registers the bundled server. It must stay plain JavaScript: OpenCode
// installs the package under node_modules, where Node does not strip types.
import { fileURLToPath } from "node:url";

const name = "boundary-edit";
const bundle = fileURLToPath(new URL("../server/boundary-edit.mjs", import.meta.url));

/**
 * The part of OpenCode's plugin context this module uses.
 * @typedef {{ type: "local", command: string[], codemode: boolean }} LocalServer
 * @typedef {{ get(name: string): unknown, set(name: string, server: LocalServer): void }} Draft
 * @typedef {{ mcp: { transform(change: (draft: Draft) => void): Promise<{ dispose(): unknown }> } }} Context
 */

export default {
  id: name,
  /** @param {Context} ctx */
  async setup(ctx) {
    const registration = await ctx.mcp.transform((draft) => {
      // A server the user configured under the same name takes precedence.
      if (draft.get(name)) return;
      draft.set(name, { type: "local", command: ["node", bundle], codemode: false });
    });
    return () => registration.dispose();
  },
};
