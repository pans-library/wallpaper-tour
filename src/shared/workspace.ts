/**
 * The workspace folder: where sources, tile caches, tours and exports live. Node only (server,
 * jobs and CLI). See docs/design.md, "Job runner and the user workflow".
 *
 * Which folder it is comes from settings.ts.
 */
import { mkdir } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';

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

/** The workspace in this folder. Which folder is a setting: see settings.ts. */
export function workspaceAt(folder: string): Workspace {
  const root = resolve(folder);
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
