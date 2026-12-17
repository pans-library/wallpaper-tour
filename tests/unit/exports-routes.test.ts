import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/server/app.ts';
import { RevealUnsupportedError } from '../../src/server/exports-routes.ts';
import { ensureWorkspace, resolveWorkspace, type Workspace } from '../../src/shared/workspace.ts';

describe('POST /api/exports/:slug/reveal', () => {
  let dir: string;
  let workspace: Workspace;
  const revealed: string[] = [];
  let unsupported = false;
  let app: ReturnType<typeof buildApp>;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wt-exports-'));
    workspace = resolveWorkspace({ WORKSPACE: dir });
    await ensureWorkspace(workspace);
    await mkdir(join(workspace.exports, 'orion'));
    app = buildApp({
      workspace,
      reveal: async (d) => {
        if (unsupported) throw new RevealUnsupportedError('test');
        revealed.push(d);
      },
    });
  });
  afterAll(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  const reveal = (slug: string) =>
    app.inject({ method: 'POST', url: `/api/exports/${slug}/reveal` });

  it('shows an export folder that exists', async () => {
    const res = await reveal('orion');
    expect(res.statusCode).toBe(204);
    expect(revealed).toEqual([join(workspace.exports, 'orion')]);
  });

  it('answers 404 for a tour with no export, and never leaves exports/', async () => {
    expect((await reveal('carina')).statusCode).toBe(404);
    expect((await reveal('..')).statusCode).toBe(404);
    expect((await reveal('%2E%2E')).statusCode).toBe(404);
    expect(revealed).toHaveLength(1);
  });

  it('answers 501 where nothing can show a folder', async () => {
    unsupported = true;
    expect((await reveal('orion')).statusCode).toBe(501);
    unsupported = false;
  });
});
