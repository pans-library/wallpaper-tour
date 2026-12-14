/**
 * The workspace folder: where sources, tile caches, tours and exports live. Node only (server,
 * jobs and CLI). See docs/design.md, "Job runner and the user workflow".
 *
 * The folder comes from the WORKSPACE environment variable, and defaults to `workspace/` in the
 * checkout (git-ignored). Nothing is stored between runs.
 */
import { mkdir } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The fixed subfolders, created on start. */
export const WORKSPACE_FOLDERS = ['sources', 'tiles', 'tours', 'exports'] as const;
export type WorkspaceFolder = (typeof WORKSPACE_FOLDERS)[number];

export interface Workspace {
  root: string;
  sources: string;
  tiles: string;
  tours: string;
  exports: string;
}

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

/** The default workspace: `workspace/` in the checkout. */
export const DEFAULT_WORKSPACE = resolve(repoRoot, 'workspace');

/** Resolves the workspace from WORKSPACE (relative paths are taken from `cwd`). */
export function resolveWorkspace(
  env: Record<string, string | undefined> = process.env,
  cwd: string = process.cwd(),
): Workspace {
  const configured = env.WORKSPACE?.trim();
  const root = configured ? resolve(cwd, configured) : DEFAULT_WORKSPACE;
  return {
    root,
    sources: resolve(root, 'sources'),
    tiles: resolve(root, 'tiles'),
    tours: resolve(root, 'tours'),
    exports: resolve(root, 'exports'),
  };
}

/** Creates the workspace and its subfolders if they don't exist yet. */
export async function ensureWorkspace(ws: Workspace): Promise<void> {
  for (const folder of WORKSPACE_FOLDERS) {
    await mkdir(ws[folder], { recursive: true });
  }
}

/** True when `path` is `root` itself or lies inside it. */
export function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Resolves a workspace-relative path such as `sources/orion/a.tif` (the form tour.json uses).
 * Returns null for anything that would leave the workspace.
 */
export function resolveInWorkspace(ws: Workspace, relPath: string): string | null {
  if (isAbsolute(relPath) || relPath.includes('\0')) return null;
  const abs = resolve(ws.root, relPath);
  return isInside(ws.root, abs) ? abs : null;
}

/** The workspace-relative form of an absolute path, with `/` separators. */
export function toWorkspacePath(ws: Workspace, absPath: string): string {
  return relative(ws.root, absPath).split(sep).join('/');
}
