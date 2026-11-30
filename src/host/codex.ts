import { tmpdir } from "node:os";
import { isAbsolute, parse, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalPath } from "./files.js";

/** Experimental capabilities that make Codex attach its sandbox state to tool calls. */
export const codexCapabilities = { "codex/sandbox-state": {}, "codex/sandbox-state-meta": {} };

interface PermissionEntry {
  path?: { type?: string; path?: unknown; value?: { kind?: string } };
  access?: string;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function sandboxState(meta: unknown) {
  const fields = record(meta);
  return record(fields?.["codex/sandbox-state-meta"]) ?? record(fields?.["codex/sandbox-state"]);
}

/** The working directory Codex reports for this call. */
export function codexSandboxCwd(meta: unknown) {
  const cwd = sandboxState(meta)?.sandboxCwd;
  if (typeof cwd !== "string") return undefined;
  if (!cwd.startsWith("file:")) return isAbsolute(cwd) ? cwd : undefined;
  try {
    return fileURLToPath(cwd);
  } catch {
    return undefined;
  }
}

function entryPath(entry: PermissionEntry, target: string) {
  if (entry.path?.type === "path") {
    const path = entry.path.path ?? undefined;
    if (path === undefined || typeof path === "string") return path;
    // The entry may protect anything, so nothing is known to be writable.
    throw new Error(
      "Codex's permission profile has a path entry whose path is not text, so whether writing is allowed here is unknown.",
    );
  }
  if (entry.path?.type !== "special") return undefined;
  const kind = entry.path.value?.kind;
  if (kind === "root") return parse(target).root;
  if (kind === "slash_tmp") return "/tmp";
  if (kind === "tmpdir") return tmpdir();
  // Unknown locations cannot be compared, so they neither grant nor deny.
  return undefined;
}

function covers(directory: string, target: string) {
  return (
    target === directory || target.startsWith(directory.endsWith(sep) ? directory : directory + sep)
  );
}

/** The most specific entry covering `target`; on a tie, the one without write access. */
async function decisiveEntry(entries: PermissionEntry[], target: string) {
  let decisive: { directory: string; access: string } | undefined;
  for (const entry of entries) {
    const raw = record(entry) ? entryPath(entry, target) : undefined;
    if (!raw) continue;
    const directory = await canonicalPath(raw);
    if (!covers(directory, target)) continue;
    const access = typeof entry.access === "string" ? entry.access : "none";
    // Covering directories contain each other, so the longer path is more specific.
    const margin = decisive ? directory.length - decisive.directory.length : 1;
    if (margin > 0 || (margin === 0 && access !== "write")) decisive = { directory, access };
  }
  return decisive;
}

/**
 * Why Codex's permission profile forbids writing `path`, or undefined when the
 * write may proceed. Only a `restricted` file-system policy limits writes. This
 * honors the operator's chosen mode. It is not a security boundary: the server
 * is not sandboxed.
 */
export async function codexWriteDenial(meta: unknown, path: string) {
  const fileSystem = record(record(sandboxState(meta)?.permissionProfile)?.file_system);
  if (fileSystem?.type !== "restricted") return undefined;
  const entries = Array.isArray(fileSystem.entries)
    ? (fileSystem.entries as PermissionEntry[])
    : [];
  const decisive = await decisiveEntry(entries, await canonicalPath(path));
  if (decisive?.access === "write") return undefined;
  return `Codex's permission profile for this session does not allow writing here${decisive ? ` (${decisive.access} access under ${JSON.stringify(decisive.directory)})` : ""}. Change the session's sandbox mode to edit this file.`;
}
