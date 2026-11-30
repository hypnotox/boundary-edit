import { fileURLToPath } from "node:url";

interface RootsOptions {
  /** Send a `roots/list` request under this ID. */
  request: (id: string) => void;
  /** How long to wait for the client to answer. */
  timeoutMs: number;
}

type Roots = string[] | undefined;

/** Local paths in a `roots/list` result; undefined when it is not one. */
function rootPaths(result: Record<string, unknown> | undefined): Roots {
  const listed = result?.roots;
  if (!Array.isArray(listed)) return undefined;
  const paths: string[] = [];
  for (const root of listed) {
    try {
      paths.push(fileURLToPath((root as { uri: string }).uri));
    } catch {
      // Only local file roots can anchor a path.
    }
  }
  return paths;
}

/** The client's workspace roots, requested when first needed. */
export function clientRoots({ request, timeoutMs }: RootsOptions) {
  const pending = new Map<string, (roots: Roots) => void>();
  let nextId = 0;
  let current: Promise<Roots> | undefined;
  let closed = false;

  const ask = () =>
    new Promise<Roots>((resolve) => {
      const id = `roots-${++nextId}`;
      const timer = setTimeout(() => settle(id, undefined), timeoutMs);
      timer.unref();
      pending.set(id, (roots) => {
        clearTimeout(timer);
        resolve(roots);
      });
      request(id);
    });
  const settle = (id: string, roots: Roots) => {
    const resolve = pending.get(id);
    pending.delete(id);
    resolve?.(roots);
  };

  return {
    /**
     * One answer serves every call until the client announces a change. A
     * request that failed or timed out is not remembered, so the next call asks again.
     */
    async list() {
      if (closed) return undefined;
      current ??= ask();
      const asked = current;
      const listed = await asked;
      if (listed === undefined && current === asked) current = undefined;
      return listed;
    },
    /** The client answered the request `id`. */
    answer: (id: string, result: Record<string, unknown> | undefined) =>
      settle(id, rootPaths(result)),
    /** The client announced a change. */
    forget() {
      current = undefined;
    },
    /** The client is gone: stop waiting for answers, and ask no more, so started calls can finish. */
    close() {
      closed = true;
      for (const id of [...pending.keys()]) settle(id, undefined);
    },
  };
}
