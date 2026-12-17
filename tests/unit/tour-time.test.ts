import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validateTour } from '../../src/shared/tour/rules.ts';
import {
  parseTime,
  resolveTimes,
  spreadChanges,
  spreadTimes,
  timeIssues,
  withSpreadTimes,
} from '../../src/shared/tour/time.ts';
import type { Frame, Tour } from '../../src/shared/tour/types.ts';

const tourWith = (count: number, times: (string | undefined)[] = []): Tour => {
  const tour = JSON.parse(readFileSync('tests/fixtures/tours/valid-minimal.json', 'utf8')) as Tour;
  const base = tour.frames[0]!;
  tour.frames = Array.from({ length: count }, (_, i) => {
    const f: Frame = { id: `f${String(i + 1).padStart(2, '0')}`, rect: { ...base.rect } };
    if (i === 0) f.isPrimary = true;
    const t = times[i];
    if (t !== undefined) f.time = t;
    return f;
  });
  return tour;
};

describe('spreadTimes', () => {
  it('starts at midnight and steps evenly, on the hour', () => {
    expect(spreadTimes(1)).toEqual(['00:00:00']);
    expect(spreadTimes(4)).toEqual(['00:00:00', '06:00:00', '12:00:00', '18:00:00']);
    expect(spreadTimes(5)).toEqual(['00:00:00', '05:00:00', '10:00:00', '14:00:00', '19:00:00']);
  });

  it('gives every hour once for 24 frames', () => {
    expect(new Set(spreadTimes(24)).size).toBe(24);
  });

  it('never wraps past 23:00 for long tours', () => {
    const times = spreadTimes(49);
    expect(times.at(-1)).toBe('23:00:00');
    expect([...times].sort()).toEqual(times);
  });

  it('is empty for no frames', () => {
    expect(spreadTimes(0)).toEqual([]);
  });
});

describe('parseTime (manual override)', () => {
  it.each([
    ['7:05', '07:05:00'],
    ['07:05', '07:05:00'],
    ['23:59', '23:59:00'],
    ['10:30:45', '10:30:00'],
    [' 00:00 ', '00:00:00'],
  ])('reads %j as %s', (input, expected) => {
    expect(parseTime(input)).toBe(expected);
  });

  it.each(['24:00', '12:60', '12:00:60', '7', '7pm', '', '12:5'])('rejects %j', (input) => {
    expect(parseTime(input)).toBeNull();
  });
});

describe('resolveTimes (backfill)', () => {
  it('spreads every frame when none has a time', () => {
    expect(resolveTimes(tourWith(3).frames)).toEqual(['00:00:00', '08:00:00', '16:00:00']);
  });

  it('keeps hand-set times and fills the rest from the spread', () => {
    const frames = tourWith(3, [undefined, '09:30:00']).frames;
    expect(resolveTimes(frames)).toEqual(['00:00:00', '09:30:00', '16:00:00']);
  });
});

describe('withSpreadTimes', () => {
  it('overwrites hand-set times and leaves the input alone', () => {
    const tour = tourWith(2, ['03:15:00', '04:00:00']);
    const spread = withSpreadTimes(tour);
    expect(spread.frames.map((f) => f.time)).toEqual(['00:00:00', '12:00:00']);
    expect(tour.frames[0]!.time).toBe('03:15:00');
  });
});

describe('timeIssues', () => {
  it('has nothing to say about an even spread', () => {
    expect(timeIssues(tourWith(24))).toEqual([]);
  });

  it('warns when frames share an hour, without blocking', () => {
    const tour = tourWith(3, ['10:00:00', '10:15:00', '10:59:00']);
    expect(timeIssues(tour)).toEqual([
      {
        severity: 'warning',
        code: 'sameHour',
        frameIds: ['f01', 'f02', 'f03'],
        params: { hour: '10:00', count: 3 },
      },
    ]);
    expect(validateTour(tour).ok).toBe(true);
  });

  it('checks backfilled times too', () => {
    // f02 would be spread to 12:00, the same hour as f01.
    const tour = tourWith(2, ['12:30:00']);
    expect(timeIssues(tour).map((i) => i.code)).toEqual(['sameHour']);
  });

  it('warns past 24 frames, and the spread then shares hours', () => {
    const codes = timeIssues(tourWith(25)).map((i) => i.code);
    expect(codes).toContain('manyFrames');
    expect(codes).toContain('sameHour');
    expect(validateTour(tourWith(25)).ok).toBe(true);
  });
});

describe('spreadChanges', () => {
  it('lists every frame with its time now and after Spread', () => {
    const changes = spreadChanges(tourWith(4, [undefined, '06:00:00', '09:30:00']).frames);
    expect(changes).toEqual([
      { id: 'f01', from: '00:00:00', to: '00:00:00', wasSet: false },
      { id: 'f02', from: '06:00:00', to: '06:00:00', wasSet: false },
      { id: 'f03', from: '09:30:00', to: '12:00:00', wasSet: true },
      { id: 'f04', from: '18:00:00', to: '18:00:00', wasSet: false },
    ]);
  });

  it('finds no hand-set time in a tour that was spread, or has no times', () => {
    expect(spreadChanges(withSpreadTimes(tourWith(5)).frames).some((c) => c.wasSet)).toBe(false);
    expect(spreadChanges(tourWith(3).frames).some((c) => c.wasSet)).toBe(false);
  });

  it('counts spread times as hand-set once the frames move', () => {
    const spread = withSpreadTimes(tourWith(3)).frames;
    const reordered = [spread[2]!, spread[0]!, spread[1]!];
    expect(spreadChanges(reordered).map((c) => c.wasSet)).toEqual([true, true, true]);
  });

  it('is empty for no frames', () => {
    expect(spreadChanges([])).toEqual([]);
  });
});
