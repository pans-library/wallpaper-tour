import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/server/app.ts';
import { versionFromIfMatch } from '../../src/server/tours-routes.ts';
import { isSlug, slugify, type LoadedTour } from '../../src/shared/tour/store.ts';
import type { Tour } from '../../src/shared/tour/types.ts';
import { ensureWorkspace, resolveWorkspace, type Workspace } from '../../src/shared/workspace.ts';
import { makeSourceImage } from '../helpers/source-image.ts';

const fixture = async (): Promise<Tour> =>
  JSON.parse(await readFile('tests/fixtures/tours/pixel-grid.json', 'utf8')) as Tour;

describe('tour folder names', () => {
  it('makes slugs from names', () => {
    expect(slugify('Orion Nebula tour')).toBe('orion-nebula-tour');
    expect(slugify('  Ça va? Été / 2026 ')).toBe('ca-va-ete-2026');
    expect(slugify('???')).toBe('tour');
    expect(slugify('x'.repeat(100))).toHaveLength(64);
    // Only the start of a very long input is read; the result is the same as for its first part.
    expect(slugify('x'.repeat(1_000_000))).toBe(slugify('x'.repeat(64)));
  });

  it('accepts only safe folder names', () => {
    for (const ok of ['a', 'orion-nebula-tour', 'tour-2']) expect(isSlug(ok), ok).toBe(true);
    for (const bad of ['', '..', '-a', 'a-', 'A', 'a/b', 'a.b', 'x'.repeat(65)]) {
      expect(isSlug(bad), bad).toBe(false);
    }
  });

  it('reads the version out of If-Match', () => {
    expect(versionFromIfMatch('"abc123"')).toBe('abc123');
    expect(versionFromIfMatch('W/"abc123"')).toBe('abc123');
    expect(versionFromIfMatch('abc123')).toBe('abc123');
    expect(versionFromIfMatch(undefined)).toBeNull();
    expect(versionFromIfMatch('"a", "b"')).toBeNull();
  });
});

describe('project API', () => {
  let dir: string;
  let ws: Workspace;
  let app: ReturnType<typeof buildApp>;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wt-tours-'));
    ws = resolveWorkspace({ WORKSPACE: dir });
    await ensureWorkspace(ws);
    await makeSourceImage(ws.sources, 2000, 1200, 'tif');
    app = buildApp({ workspace: ws });
  });
  afterAll(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  const json = { 'content-type': 'application/json' };
  const create = (tour: unknown) =>
    app.inject({ method: 'POST', url: '/api/tours', headers: json, payload: JSON.stringify(tour) });
  const load = (slug: string) => app.inject({ method: 'GET', url: `/api/tours/${slug}` });
  const save = (slug: string, tour: unknown, version?: string) =>
    app.inject({
      method: 'PUT',
      url: `/api/tours/${slug}`,
      headers: { ...json, ...(version ? { 'if-match': `"${version}"` } : {}) },
      payload: JSON.stringify(tour),
    });

  it('creates a tour in its own folder, checks its source, and keeps folder names unique', async () => {
    const res = await create(await fixture());
    expect(res.statusCode).toBe(201);
    const body = res.json<LoadedTour>();
    expect(body).toMatchObject({ slug: 'pixel-test-tour', issues: [], source: { status: 'ok' } });
    expect(res.headers.etag).toBe(`"${body.version}"`);
    const text = await readFile(join(ws.tours, 'pixel-test-tour', 'tour.json'), 'utf8');
    expect(text).toBe(`${JSON.stringify(await fixture(), null, 2)}\n`);

    expect((await create(await fixture())).json()).toMatchObject({ slug: 'pixel-test-tour-2' });
  });

  it('imports the example tour; its source is missing here, which is reported, not refused', async () => {
    const example = JSON.parse(await readFile('examples/orion-nebula/tour.json', 'utf8'));
    const res = await create(example);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      slug: 'orion-nebula-tour',
      source: { status: 'missing' },
      issues: [],
    });
  });

  it('loads a tour with its version, issues and source check', async () => {
    const res = await load('pixel-test-tour');
    expect(res.statusCode).toBe(200);
    const body = res.json<LoadedTour>();
    expect(body.tour.name).toBe('Pixel test tour');
    expect(res.headers.etag).toBe(`"${body.version}"`);
    // Times aren't set in the fixture: no warnings, nothing blocks export.
    expect(body.issues).toEqual([]);
  });

  it('saves edits made from the current version, including drafts that block export', async () => {
    const { version, tour } = (await load('pixel-test-tour')).json<LoadedTour>();
    tour.name = 'Renamed';
    const saved = await save('pixel-test-tour', tour, version);
    expect(saved.statusCode).toBe(200);
    const next = saved.json<LoadedTour>();
    expect(next.version).not.toBe(version);
    expect(next.tour.name).toBe('Renamed');
    // The folder name doesn't follow renames: links and exports keep working.
    expect(next.slug).toBe('pixel-test-tour');

    // Every frame removed: saved, and the issue says export is blocked.
    const draft = await save('pixel-test-tour', { ...tour, frames: [] }, next.version);
    expect(draft.statusCode).toBe(200);
    expect(draft.json()).toMatchObject({ issues: [{ severity: 'error', code: 'noFrames' }] });
    expect((await readdir(join(ws.tours, 'pixel-test-tour'))).sort()).toEqual(['tour.json']);
  });

  it('refuses a save from an older version and returns what is on disk', async () => {
    const first = (await load('pixel-test-tour-2')).json<LoadedTour>();
    const a = await save('pixel-test-tour-2', { ...first.tour, name: 'Tab A' }, first.version);
    expect(a.statusCode).toBe(200);
    const b = await save('pixel-test-tour-2', { ...first.tour, name: 'Tab B' }, first.version);
    expect(b.statusCode).toBe(409);
    expect(b.json()).toMatchObject({ error: 'conflict', current: { tour: { name: 'Tab A' } } });
    expect((await load('pixel-test-tour-2')).json()).toMatchObject({ tour: { name: 'Tab A' } });
  });

  it('lets only one of two simultaneous saves from the same version through', async () => {
    const { version, tour } = (await load('pixel-test-tour-2')).json<LoadedTour>();
    const results = await Promise.all(
      ['X', 'Y', 'Z'].map((n) => save('pixel-test-tour-2', { ...tour, name: n }, version)),
    );
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409, 409]);
  });

  it('needs If-Match to save, and never writes a tour that fails the schema', async () => {
    const { version, tour } = (await load('pixel-test-tour')).json<LoadedTour>();
    const before = await readFile(join(ws.tours, 'pixel-test-tour', 'tour.json'), 'utf8');
    expect((await save('pixel-test-tour', tour)).json()).toEqual({ error: 'version-required' });
    expect((await save('pixel-test-tour', tour)).statusCode).toBe(428);

    const bad = await save('pixel-test-tour', { ...tour, mode: 'solar' }, version);
    expect(bad.statusCode).toBe(422);
    expect(bad.json()).toMatchObject({ error: 'invalid-tour', issues: [{ code: 'schema' }] });
    expect((await create({ name: 'no source' })).statusCode).toBe(422);
    expect(await readFile(join(ws.tours, 'pixel-test-tour', 'tour.json'), 'utf8')).toBe(before);
  });

  it('reports broken and unknown tours', async () => {
    await mkdir(join(ws.tours, 'broken'));
    await writeFile(join(ws.tours, 'broken', 'tour.json'), '{ not json');
    await mkdir(join(ws.tours, 'old-format'));
    await writeFile(join(ws.tours, 'old-format', 'tour.json'), '{"schemaVersion": 0}');

    expect((await load('broken')).json()).toMatchObject({ error: 'invalid-json' });
    expect((await load('old-format')).statusCode).toBe(422);
    expect((await load('nope')).statusCode).toBe(404);
    // `..` never names a tour: the router or the folder-name check refuses it.
    for (const slug of ['..', '%2e%2e', '..%2Fsources']) {
      expect([400, 404], slug).toContain((await load(slug)).statusCode);
    }
    expect((await load('Bad.Name')).statusCode).toBe(400);
  });

  it('lists tours, most recently saved first, with broken ones marked', async () => {
    const { version, tour } = (await load('orion-nebula-tour')).json<LoadedTour>();
    await save('orion-nebula-tour', tour, version);
    const { tours } = (await app.inject({ method: 'GET', url: '/api/tours' })).json<{
      tours: { slug: string; valid: boolean; frames: number }[];
    }>();
    expect(tours[0]).toMatchObject({
      slug: 'orion-nebula-tour',
      valid: true,
      frames: 8,
      output: { width: 5120, height: 2880 },
    });
    expect(tours.map((t) => t.slug).sort()).toEqual([
      'broken',
      'old-format',
      'orion-nebula-tour',
      'pixel-test-tour',
      'pixel-test-tour-2',
    ]);
    expect(tours.find((t) => t.slug === 'broken')).toMatchObject({ valid: false });
  });

  it('notices when the source on disk is not the one the tour was made on', async () => {
    const tour = await fixture();
    tour.name = 'Wrong size';
    tour.source.width = 2001;
    expect((await create(tour)).json()).toMatchObject({
      source: { status: 'changed', reasons: ['pixel-size'] },
    });
  });

  it('gives names that make the same slug their own folders', async () => {
    const long = 'frame_1 '.repeat(10);
    const names = [`${long}A`, `${long}B`, 'Frame 1 tour', 'frame_1  tour!', 'FRAME 1 TOUR'];
    const slugs: string[] = [];
    for (const name of names) {
      const res = await create({ ...(await fixture()), name });
      expect(res.statusCode, name).toBe(201);
      slugs.push(res.json<LoadedTour>().slug);
    }
    expect(new Set(slugs).size).toBe(names.length);
    for (const slug of slugs) expect(isSlug(slug), slug).toBe(true);
    // The two long names differ only past the 64th character, so the second gets a suffix.
    expect(slugs[1]).toMatch(/-2$/);
    expect(slugs[1]!.length).toBeLessThanOrEqual(64);
    expect(slugs.slice(2)).toEqual(['frame-1-tour', 'frame-1-tour-2', 'frame-1-tour-3']);
  });
});
