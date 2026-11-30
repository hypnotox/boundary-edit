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

const queues = new Map<string, Promise<void>>();
let admissions: Promise<void> = Promise.resolve();

/**
 * Run operations on one file, including its symlink aliases, one at a time
 * within this process and in the order their calls arrived. Other processes
 * and tools are not covered.
 *
 * `locate` names the file. Calls are admitted strictly in arrival order, so
 * however long locating takes, a later call for the same file cannot overtake
 * an earlier one. Call this synchronously on receiving the request.
 */
export function withFileQueue<T>(
  locate: () => Promise<string>,
  operation: (path: string) => Promise<T>,
): Promise<T> {
  const admitted = admissions.then(async () => {
    const path = await locate();
    const key = await canonicalPath(path);
    const result = (queues.get(key) ?? Promise.resolve()).then(() => operation(path));
    const settled = result.then(
      () => undefined,
      () => undefined,
    );
    queues.set(key, settled);
    void settled.then(() => {
      if (queues.get(key) === settled) queues.delete(key);
    });
    // Wrapped so admission ends here, not when the operation does.
    return { result };
  });
  admissions = admitted.then(
    () => undefined,
    () => undefined,
  );
  return admitted.then(({ result }) => result);
}
