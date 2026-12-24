import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { primaryFrame } from '../../src/shared/tour/frames.ts';
import { schemaIssues } from '../../src/shared/tour/schema.ts';
import { heightForWidth, scaleOf, validateTour } from '../../src/shared/tour/rules.ts';
import type { Tour } from '../../src/shared/tour/types.ts';
import { toWallpapper } from '../../src/shared/tour/wallpapper.ts';

const minimal = (): Tour =>
  JSON.parse(readFileSync('tests/fixtures/tours/valid-minimal.json', 'utf8')) as Tour;

/** The example from docs/design.md, "Data contract". */
const designDocExample = {
  schemaVersion: 1,
  name: 'Orion tour',
  source: {
    path: 'sources/orion-nebula.tif',
    width: 40000,
    height: 25000,
    credit: 'NASA, STScI, Caltech/IPAC',
    url: 'https://science.nasa.gov/asset/roman/orion-nebula/',
  },
  output: { width: 5120, height: 2880, format: 'png' },
  mode: 'time',
  frames: [
    {
      id: 'f01',
      label: 'frame_1',
      rect: { x: 12000, y: 8000, w: 6400, h: 3600 },
      time: '06:00:00',
      isPrimary: true,
    },
  ],
};

const codes = (data: unknown) => validateTour(data).issues.map((i) => i.code);

describe('tour schema', () => {
  it('accepts the design doc example', () => {
    expect(schemaIssues(designDocExample)).toEqual([]);
  });

  it('accepts a minimal tour with no times', () => {
    expect(schemaIssues(minimal())).toEqual([]);
  });

  it.each([
    ['unknown schemaVersion', (t: Tour) => Object.assign(t, { schemaVersion: 2 })],
    ['missing name', (t: Tour) => Object.assign(t, { name: undefined })],
    ['solar mode', (t: Tour) => Object.assign(t, { mode: 'solar' })],
    ['jpeg output', (t: Tour) => Object.assign(t.output, { format: 'jpeg' })],
    ['fractional rect', (t: Tour) => Object.assign(t.frames[0]!.rect, { x: 0.5 })],
    ['negative rect', (t: Tour) => Object.assign(t.frames[0]!.rect, { y: -1 })],
    ['id with a slash', (t: Tour) => Object.assign(t.frames[0]!, { id: '../f01' })],
    ['time without seconds', (t: Tour) => Object.assign(t.frames[0]!, { time: '06:00' })],
    ['time with seconds', (t: Tour) => Object.assign(t.frames[0]!, { time: '06:00:30' })],
    ['hour 24', (t: Tour) => Object.assign(t.frames[0]!, { time: '24:00:00' })],
    ['bad sha256', (t: Tour) => Object.assign(t.source, { sha256: 'ABC' })],
    ['bad url', (t: Tour) => Object.assign(t.source, { url: 'not a url' })],
    ['unknown field', (t: Tour) => Object.assign(t, { extra: true })],
  ])('rejects %s', (_name, mutate) => {
    const tour = minimal();
    mutate(tour);
    const issues = schemaIssues(tour);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.every((i) => i.severity === 'error' && i.code === 'schema')).toBe(true);
  });

  it('reports where the schema failed', () => {
    const tour = minimal();
    Object.assign(tour.frames[0]!.rect, { x: 0.5 });
    expect(schemaIssues(tour)[0]!.params).toMatchObject({ path: '/frames/0/rect/x' });
  });
});

describe('aspect-ratio and scale rules', () => {
  it('computes the matching height and the scale', () => {
    const out = { width: 5120, height: 2880 };
    expect(heightForWidth(6400, out)).toBe(3600);
    expect(heightForWidth(5121, out)).toBe(2881);
    expect(scaleOf({ w: 6400 }, out)).toBe(1.25);
  });

  it('accepts a rect within 1 px of the output aspect ratio', () => {
    const tour = minimal();
    tour.frames[0]!.rect.h = 3601;
    expect(validateTour(tour)).toMatchObject({ ok: true, issues: [] });
  });

  it('warns, without blocking, when a rect is more than 1 px off', () => {
    const tour = minimal();
    tour.frames[0]!.rect.h = 3602;
    const { ok, issues } = validateTour(tour);
    expect(ok).toBe(true);
    expect(issues).toEqual([
      {
        severity: 'warning',
        code: 'aspect',
        frameIds: ['f01'],
        params: { w: 6400, h: 3602, outW: 5120, outH: 2880 },
      },
    ]);
  });

  it('warns, without blocking, when a crop is enlarged', () => {
    const tour = minimal();
    tour.frames[0]!.rect = { x: 0, y: 0, w: 2560, h: 1440 };
    const { ok, issues } = validateTour(tour);
    expect(ok).toBe(true);
    expect(issues).toEqual([
      { severity: 'warning', code: 'enlarged', frameIds: ['f01'], params: { scale: 0.5 } },
    ]);
  });

  it('does not warn at exactly 1:1', () => {
    const tour = minimal();
    tour.frames[0]!.rect = { x: 0, y: 0, w: 5120, h: 2880 };
    expect(codes(tour)).toEqual([]);
  });

  it('rejects a crop that runs off the source', () => {
    const tour = minimal();
    tour.frames[0]!.rect.x = 20000 - 6399;
    expect(codes(tour)).toEqual(['outsideSource']);
  });

  it('saves a tour still being built: no frames pass the schema but block export', () => {
    const empty = Object.assign(minimal(), { frames: [] });
    expect(schemaIssues(empty)).toEqual([]);
    expect(validateTour(empty)).toMatchObject({ ok: false, issues: [{ code: 'noFrames' }] });
    expect(validateTour(empty).issues).toHaveLength(1);
  });

  it('needs no primary frame: the first one stands in, and the first of several marked counts', () => {
    const { frames } = minimal();
    const [f01] = frames;
    delete f01!.isPrimary;
    const tour = minimal();
    tour.frames = [f01!, { ...f01!, id: 'f02' }, { ...f01!, id: 'f03' }];
    expect(validateTour(tour)).toMatchObject({ ok: true, issues: [] });
    expect(primaryFrame(tour.frames)?.id).toBe('f01');

    tour.frames[1]!.isPrimary = true;
    expect(primaryFrame(tour.frames)?.id).toBe('f02');
    tour.frames[2]!.isPrimary = true;
    expect(validateTour(tour).ok).toBe(true);
    expect(primaryFrame(tour.frames)?.id).toBe('f02');
    expect(toWallpapper(tour).map((e) => e.isPrimary)).toEqual([false, true, false]);
    expect(primaryFrame([])).toBeUndefined();
  });

  it('rejects duplicate frame ids', () => {
    const tour = minimal();
    tour.frames.push({ id: 'f01', rect: { ...tour.frames[0]!.rect } });
    expect(codes(tour)).toEqual(['duplicateId']);
  });
});

describe('issue messages', () => {
  it('has a message in locales/en.json for every issue code', async () => {
    const { createI18n } = await import('../../src/shared/i18n.ts');
    const i18n = await createI18n('en');
    for (const code of [
      'schema',
      'noFrames',
      'duplicateId',
      'aspect',
      'outsideSource',
      'enlarged',
      'sameHour',
      'manyFrames',
    ]) {
      expect(i18n.exists(`tour.issue.${code}`), code).toBe(true);
    }
  });
});
