import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  exportTour,
  ExportJobError,
  type ExportManifest,
  xmpPacket,
} from '../../src/jobs/export.ts';
import { createTour, loadTour, saveTour } from '../../src/shared/tour/store.ts';
import type { Tour } from '../../src/shared/tour/types.ts';
import { ensureWorkspace, resolveWorkspace, type Workspace } from '../../src/shared/workspace.ts';
import { closeTo, expectedColour, makeSourceImage, pixelAt } from '../helpers/source-image.ts';

const SRC_W = 2000;
const SRC_H = 1200;
const CREDIT = 'Image: Test Agency & Friends <test>';

async function fixture(): Promise<Tour> {
  const tour = JSON.parse(await readFile('tests/fixtures/tours/pixel-grid.json', 'utf8')) as Tour;
  tour.source.credit = CREDIT;
  tour.source.url = 'https://example.org/source';
  return tour;
}

/** The source pixel an output pixel's centre comes from, with fit 'fill' resizing. */
function sourcePoint(rect: Tour['frames'][0]['rect'], out: Tour['output'], u: number, v: number) {
  return [
    Math.round(rect.x + ((u + 0.5) * rect.w) / out.width - 0.5),
    Math.round(rect.y + ((v + 0.5) * rect.h) / out.height - 0.5),
  ] as const;
}

describe('export job', () => {
  let dir: string;
  let ws: Workspace;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wt-export-'));
    ws = resolveWorkspace({ WORKSPACE: dir });
    await ensureWorkspace(ws);
    await makeSourceImage(ws.sources, SRC_W, SRC_H, 'tif');
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  const folder = (slug: string) => join(ws.exports, slug);

  it('crops every frame from the right place in the source at the output size', async () => {
    const { slug, tour } = await createTour(ws, await fixture());
    const progress: number[] = [];
    const { dir: out, manifest } = await exportTour({
      workspace: ws,
      slug,
      concurrency: 2,
      onProgress: (p) => progress.push(p.done),
    });
    expect(out).toBe(folder('pixel-test-tour'));
    expect((await readdir(out)).sort()).toEqual([
      'CREDITS.txt',
      'export.json',
      'f01.png',
      'f02.png',
      'f03.png',
      'wallpapper.json',
    ]);
    expect(progress).toEqual([0, 1, 2, 3]);

    for (const frame of tour.frames) {
      const file = join(out, `${frame.id}.png`);
      expect(await sharp(file).metadata()).toMatchObject({ width: 512, height: 288, channels: 3 });
      // Sample a grid inside the frame, away from its edges, against the source's colours.
      for (const fu of [0.1, 0.3, 0.5, 0.7, 0.9]) {
        for (const fv of [0.1, 0.5, 0.9]) {
          const u = Math.round(fu * 511);
          const v = Math.round(fv * 287);
          const [sx, sy] = sourcePoint(frame.rect, tour.output, u, v);
          const actual = await pixelAt(file, u, v);
          expect(actual, `${frame.id} (${u},${v}) ← source (${sx},${sy})`).toSatisfy(
            (a: number[]) => closeTo(a, expectedColour(sx, sy, SRC_W, SRC_H)),
          );
        }
      }
    }

    // Times weren't set: spread from 00:00. f02 is the primary.
    const wallpapper = JSON.parse(await readFile(join(out, 'wallpapper.json'), 'utf8'));
    expect(wallpapper).toEqual([
      {
        fileName: 'f01.png',
        isPrimary: false,
        isForLight: false,
        isForDark: false,
        time: '00:00:00',
      },
      {
        fileName: 'f02.png',
        isPrimary: true,
        isForLight: false,
        isForDark: false,
        time: '08:00:00',
      },
      {
        fileName: 'f03.png',
        isPrimary: false,
        isForLight: false,
        isForDark: false,
        time: '16:00:00',
      },
    ]);
    expect(manifest.frames.map((f) => [f.id, f.file, f.time])).toEqual([
      ['f01', 'f01.png', '00:00:00'],
      ['f02', 'f02.png', '08:00:00'],
      ['f03', 'f03.png', '16:00:00'],
    ]);
    expect(manifest.fingerprints).toBeNull();
    expect(manifest.frames[0]).not.toHaveProperty('pixelSha256');
  });

  it('credits the source in CREDITS.txt and in each PNG', async () => {
    const credits = await readFile(join(folder('pixel-test-tour'), 'CREDITS.txt'), 'utf8');
    expect(credits).toBe(
      [
        'Pixel test tour',
        '',
        'These frames were cropped from one source image with wallpaper-tour.',
        '',
        `Credit: ${CREDIT}`,
        'Source: https://example.org/source',
        'Source file: sources/source.tif (2000 × 1200 px)',
        '',
      ].join('\n'),
    );
    const meta = await sharp(join(folder('pixel-test-tour'), 'f02.png')).metadata();
    const xmp = meta.xmp!.toString();
    expect(xmp).toContain('Image: Test Agency &amp; Friends &lt;test&gt;');
    expect(xmp).toContain('<dc:source>https://example.org/source</dc:source>');
    expect(xmp).toContain('<wt:frameId>f02</wt:frameId>');
    expect(xmp).toContain('<wt:rect>1024,512,768,432</wt:rect>');
    expect(meta.exif!.toString('latin1')).toContain(CREDIT);
  });

  it('records fingerprints: pixel hashes in each PNG, export.json and tour.json', async () => {
    const {
      dir: out,
      manifest,
      tourUpdated,
    } = await exportTour({
      workspace: ws,
      slug: 'pixel-test-tour',
      fingerprints: true,
    });
    expect(tourUpdated).toBe(true);
    const onDisk = JSON.parse(await readFile(join(out, 'export.json'), 'utf8')) as ExportManifest;
    expect(onDisk).toEqual(manifest);
    expect(manifest.fingerprints?.pixelHash).toMatch(/8-bit RGB/);
    const sourceSha = createHash('sha256')
      .update(await readFile(join(ws.sources, 'source.tif')))
      .digest('hex');
    expect(manifest.source.sha256).toBe(sourceSha);

    const { tour } = await loadTour(ws, 'pixel-test-tour');
    expect(tour.source.sha256).toBe(sourceSha);
    for (const f of manifest.frames) {
      const file = join(out, f.file);
      const { data } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
      const pixels = createHash('sha256').update(data).digest('hex');
      expect(f.pixelSha256).toBe(pixels);
      expect(f.fileSha256).toBe(
        createHash('sha256')
          .update(await readFile(file))
          .digest('hex'),
      );
      expect((await sharp(file).metadata()).xmp!.toString()).toContain(
        `<wt:pixelSha256>${pixels}</wt:pixelSha256>`,
      );
      expect(tour.frames.find((t) => t.id === f.id)!.sha256).toBe(pixels);
    }
    // Re-exporting replaced the folder in one step.
    expect((await readdir(ws.exports)).sort()).toEqual(['pixel-test-tour']);
  });

  it('leaves tour.json alone if it was saved while the export ran', async () => {
    const { slug } = await createTour(ws, { ...(await fixture()), name: 'Edited meanwhile' });
    let edited = false;
    const { tourUpdated } = await exportTour({
      workspace: ws,
      slug,
      fingerprints: true,
      onProgress: ({ done }) => {
        if (done === 1 && !edited) {
          edited = true;
          void loadTour(ws, slug).then(({ tour, version }) =>
            saveTour(ws, slug, { ...tour, name: 'Edited in another tab' }, version),
          );
        }
      },
    });
    expect(tourUpdated).toBe(false);
    const { tour } = await loadTour(ws, slug);
    expect(tour.name).toBe('Edited in another tab');
    expect(tour.frames.every((f) => f.sha256 === undefined)).toBe(true);
  });

  it('refuses tours it can not export, and writes nothing', async () => {
    const run = (slug: string, fingerprints = false) =>
      exportTour({ workspace: ws, slug, fingerprints }).catch((e: unknown) => e);
    const base = await fixture();

    const draft = await createTour(ws, { ...base, name: 'Draft', frames: [] });
    expect(await run(draft.slug)).toMatchObject({
      code: 'blocked',
      issues: [{ code: 'noFrames' }],
    });

    const missing = await createTour(ws, {
      ...base,
      name: 'Missing',
      source: { ...base.source, path: 'sources/gone.tif' },
    });
    expect(await run(missing.slug)).toMatchObject({ code: 'source-missing' });

    const changed = await createTour(ws, {
      ...base,
      name: 'Changed',
      source: { ...base.source, fileSize: 1 },
    });
    expect(await run(changed.slug)).toMatchObject({ code: 'source-changed' });

    const wrongHash = await createTour(ws, {
      ...base,
      name: 'Wrong hash',
      source: { ...base.source, sha256: 'f'.repeat(64) },
    });
    const err = await run(wrongHash.slug, true);
    expect(err).toBeInstanceOf(ExportJobError);
    expect(err).toMatchObject({ code: 'source-hash-mismatch' });
    expect(await run('no-such-tour')).toMatchObject({ code: 'not-found' });

    const exported = await readdir(ws.exports);
    for (const slug of [draft.slug, missing.slug, changed.slug, wrongHash.slug]) {
      expect(exported).not.toContain(slug);
    }
    expect(exported.filter((n) => n.startsWith('.'))).toEqual([]);
  });

  it('escapes XMP text', () => {
    const xmp = xmpPacket({
      credit: 'A & B "quoted" <x>',
      url: undefined,
      title: 't',
      sourcePath: 's',
      frameId: 'f',
      rect: '0,0,1,1',
    });
    expect(xmp).toContain('A &amp; B &quot;quoted&quot; &lt;x&gt;');
    expect(xmp).not.toContain('dc:source');
  });
});

describe('export through the job API', () => {
  let dir: string;
  let ws: Workspace;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wt-export-api-'));
    ws = resolveWorkspace({ WORKSPACE: dir });
    await ensureWorkspace(ws);
    await makeSourceImage(ws.sources, SRC_W, SRC_H, 'tif');
    await mkdir(join(ws.tours, 'grid'), { recursive: true });
    await writeFile(join(ws.tours, 'grid', 'tour.json'), JSON.stringify(await fixture()));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('runs an export in a child process and reports the folder', async () => {
    const { buildApp } = await import('../../src/server/app.ts');
    const app = buildApp({ workspace: ws, jobs: { progressThrottleMs: 0 } });
    try {
      const post = (payload: object) =>
        app.inject({
          method: 'POST',
          url: '/api/jobs',
          headers: { 'content-type': 'application/json' },
          payload: JSON.stringify(payload),
        });
      expect((await post({ kind: 'export', tour: 'nope' })).statusCode).toBe(404);
      expect((await post({ kind: 'export', tour: '../grid' })).statusCode).toBe(404);
      expect((await post({ kind: 'export', tour: 'grid', source: 'x' })).statusCode).toBe(400);

      const res = await post({ kind: 'export', tour: 'grid', fingerprints: true });
      expect(res.statusCode).toBe(202);
      const id = res.json<{ id: string }>().id;
      const stream = await app.inject({ method: 'GET', url: `/api/jobs/${id}/events` });
      const events = stream.body
        .split('\n\n')
        .filter((b) => b.startsWith('event: job\n'))
        .map((b) => JSON.parse(b.slice('event: job\ndata: '.length)));
      const last = events.at(-1);
      expect(last).toMatchObject({
        kind: 'export',
        state: 'done',
        progress: { done: 4, total: 4 },
        result: { folder: 'grid', tourUpdated: true, manifest: { frames: [{}, {}, {}] } },
      });
      expect(await readdir(join(ws.exports, 'grid'))).toContain('f03.png');
    } finally {
      await app.close();
    }
  });
});
