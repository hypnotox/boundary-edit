export interface WorkspaceSources {
  /** Working directory Codex reports for this call, when present. */
  sandboxCwd: string | undefined;
  /** Workspace roots the client reports; undefined when it reports none. */
  roots: () => Promise<string[] | undefined>;
  /** The server's own working directory, when it is not the plugin directory. */
  fallback: string | undefined;
}

/**
 * The directory a relative path is resolved against. The server's working
 * directory is not trusted on its own: several harnesses start it in the
 * plugin directory.
 */
export async function baseDirectory(sources: WorkspaceSources) {
  if (sources.sandboxCwd) return sources.sandboxCwd;
  const roots = (await sources.roots()) ?? [];
  if (roots.length === 1 && roots[0]) return roots[0];
  if (roots.length > 1) {
    throw new Error(
      `The client reports ${roots.length} workspace roots, so a relative path is ambiguous. Pass an absolute path.`,
    );
  }
  if (sources.fallback) return sources.fallback;
  throw new Error(
    "The workspace directory is unknown in this session, so a relative path cannot be resolved. Pass an absolute path.",
  );
}
