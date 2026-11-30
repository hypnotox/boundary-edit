import { canonicalPath } from "./files.js";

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
