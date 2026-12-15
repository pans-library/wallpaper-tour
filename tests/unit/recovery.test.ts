import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LoadedTour } from '../../src/web/api.ts';
import {
  forgetEdits,
  readRecovery,
  sameJson,
  startingPoint,
} from '../../src/web/editor/recovery.ts';
import type { Tour } from '../../src/shared/tour/types.ts';

const TOUR: Tour = {
  schemaVersion: 1,
  name: 'frame_1 tour',
  source: { path: 'sources/frame_1/source.tif', width: 6000, height: 4000 },
  output: { width: 5120, height: 2880, format: 'png' },
  mode: 'time',
  frames: [{ id: 'f01', rect: { x: 10, y: 20, w: 1280, h: 720 } }],
};
// Only the slug, version and tour matter here.
const LOADED = { slug: 'frame-1-tour', version: 'v2', tour: TOUR } as unknown as LoadedTour;
const EDITED: Tour = { ...TOUR, frames: [{ id: 'f01', rect: { x: 11, y: 20, w: 1280, h: 720 } }] };

describe('sameJson', () => {
  it('ignores key order and undefined values', () => {
    expect(sameJson({ a: 1, b: [1, { c: 2, d: 3 }] }, { b: [1, { d: 3, c: 2 }], a: 1 })).toBe(true);
    expect(sameJson({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(sameJson({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
  });
});

describe('startingPoint', () => {
  it('starts from tour.json when nothing is waiting', () => {
    expect(startingPoint(LOADED, {})).toEqual({ loaded: LOADED, edits: null });
  });

  it('puts unsaved edits on top of the version they were made from', () => {
    expect(startingPoint(LOADED, { tour: EDITED, version: 'v1' })).toEqual({
      loaded: { ...LOADED, version: 'v1' },
      edits: EDITED,
    });
  });

  it('ignores stored edits that tour.json already has', () => {
    const sameButReordered = JSON.parse(JSON.stringify({ ...TOUR, name: TOUR.name })) as Tour;
    expect(startingPoint(LOADED, { tour: sameButReordered, version: 'v1' }).edits).toBeNull();
  });
});

describe('readRecovery', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    globalThis.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
      key: () => null,
      length: 0,
    } as Storage;
  });
  afterEach(() => {
    delete (globalThis as { localStorage?: Storage }).localStorage;
  });
  const put = (value: unknown) =>
    store.set('wallpaper-tour:editor:t', typeof value === 'string' ? value : JSON.stringify(value));

  it('reads what was stored', () => {
    put({ tour: EDITED, version: 'v1', selected: 'f01', view: { x: 0.5, y: 0.3, zoom: 2 } });
    expect(readRecovery('t')).toEqual({
      tour: EDITED,
      version: 'v1',
      selected: 'f01',
      view: { x: 0.5, y: 0.3, zoom: 2 },
    });
  });

  it('drops what it cannot trust, and survives junk', () => {
    put({ tour: EDITED, selected: 7, view: { x: 0.5, y: 'no', zoom: 2 } });
    expect(readRecovery('t')).toEqual({});
    put('{not json');
    expect(readRecovery('t')).toEqual({});
    expect(readRecovery('missing')).toEqual({});
  });

  it('forgets edits but keeps the selection and view', () => {
    put({ tour: EDITED, version: 'v1', selected: 'f01', view: { x: 0.5, y: 0.3, zoom: 2 } });
    forgetEdits('t');
    expect(readRecovery('t')).toEqual({ selected: 'f01', view: { x: 0.5, y: 0.3, zoom: 2 } });
  });
});
