import { isAbsolute, resolve } from "node:path";
import type { CallContext } from "../tool.js";
import { codexSandboxCwd } from "./codex.js";
import { expandPath } from "./files.js";

/**
 * The directory a relative path is resolved against. The server's working
 * directory is never used: several harnesses start it in the plugin directory.
 */
async function baseDirectory(context: CallContext) {
  const sandboxCwd = codexSandboxCwd(context.meta);
  if (sandboxCwd) return sandboxCwd;
  const roots = (await context.roots()) ?? [];
  if (roots.length === 1 && roots[0]) return roots[0];
  if (roots.length > 1) {
    throw new Error(
      `The client reports ${roots.length} workspace roots, so a relative path is ambiguous. Pass an absolute path.`,
    );
  }
  throw new Error(
    "The workspace directory is unknown in this session, so a relative path cannot be resolved. Pass an absolute path.",
  );
}

/**
 * The file a call addresses, and the path to show for it. A relative path is
 * shown resolved, so the result states which file was actually used.
 */
export async function resolveTarget(path: string, context: CallContext) {
  const local = expandPath(path);
  if (isAbsolute(local)) return { absolutePath: resolve(local), shown: path };
  const absolutePath = resolve(await baseDirectory(context), local);
  return { absolutePath, shown: absolutePath };
}
