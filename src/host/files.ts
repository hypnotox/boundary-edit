import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";

/** Strip a leading `@` and expand `~`; the result may still be relative. */
export function expandPath(path: string) {
  const local = path.startsWith("@") ? path.slice(1) : path;
  if (!local) throw new Error("Path must be nonempty after removing the leading @.");
  if (local === "~") return homedir();
  return local.startsWith("~/") ? resolve(homedir(), local.slice(2)) : local;
}

export async function readCurrentFile(path: string) {
  const bytes = await fs.readFile(path);
  // Fatal decoding prevents a whole-file write from corrupting unsupported bytes.
  const decoded = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  const bom = decoded.startsWith("\uFEFF") ? "\uFEFF" : "";
  return { bytes, bom, text: decoded.slice(bom.length) };
}

/** Resolve symlinks where the path exists, so aliases of one file compare equal. */
export async function canonicalPath(path: string) {
  try {
    return await fs.realpath(path);
  } catch {
    return resolve(path);
  }
}
