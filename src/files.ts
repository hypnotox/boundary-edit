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
  const bom = decoded.startsWith("﻿") ? "﻿" : "";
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

const queues = new Map<string, Promise<unknown>>();

/**
 * Run operations on one file, including its symlink aliases, one at a time
 * within this process. Other processes and tools are not covered.
 */
export async function withFileQueue<T>(path: string, operation: () => Promise<T>): Promise<T> {
  const key = await canonicalPath(path);
  const previous = queues.get(key) ?? Promise.resolve();
  const next = previous.then(operation, operation);
  const settled = next.catch(() => undefined);
  queues.set(key, settled);
  try {
    return await next;
  } finally {
    if (queues.get(key) === settled) queues.delete(key);
  }
}
