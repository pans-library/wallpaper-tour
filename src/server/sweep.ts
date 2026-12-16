/**
 * The startup sweep: removes the half-written `.tmp-*` folders that tile and export jobs left
 * when the server stopped mid-job, and puts back a cache or export a stopped rebuild had moved
 * aside. Jobs are the server's child processes, so before it listens nothing can be building
 * and every such folder is a leftover.
 */
import { formatBytes } from '../shared/format.ts';
import { createI18n } from '../shared/i18n.ts';
import { cleanLeftovers, type CleanResult } from '../shared/leftovers.ts';
import type { Workspace } from '../shared/workspace.ts';

/** Cleans up the workspace's job folders and returns what it did as log lines. */
export async function sweepLeftovers(
  ws: Workspace,
): Promise<{ result: CleanResult; lines: string[] }> {
  const result = await cleanLeftovers(ws);
  const { t } = await createI18n();
  const lines = result.restored.map((l) => t('server.sweep.restored', { name: l.name, to: l.to }));
  if (result.removed.length > 0) {
    lines.push(
      t('server.sweep.removed', {
        count: result.removed.length,
        size: formatBytes(result.removed.reduce((n, l) => n + l.bytes, 0)),
        names: result.removed.map((l) => l.name).join(', '),
      }),
    );
  }
  return { result, lines };
}
