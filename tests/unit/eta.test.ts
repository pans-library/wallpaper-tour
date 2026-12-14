import { describe, expect, it } from 'vitest';
import { smoothEta, type EtaState } from '../../src/shared/eta.ts';

describe('smoothEta', () => {
  it('takes the first estimate as it is', () => {
    expect(smoothEta(null, 20, 0)).toEqual({ seconds: 20, at: 0 });
  });

  it('keeps the last value while the job has no estimate', () => {
    const state = { seconds: 20, at: 0 };
    expect(smoothEta(state, null, 5000)).toBe(state);
    expect(smoothEta(null, null, 0)).toBeNull();
  });

  it('counts down at the clock rate when the estimates agree', () => {
    let state: EtaState | null = null;
    for (let t = 0; t <= 10; t++) state = smoothEta(state, 20 - t, t * 1000);
    expect(state!.seconds).toBeCloseTo(10, 5);
  });

  it('moves part of the way when an estimate jumps, never past it', () => {
    const before = smoothEta(null, 20, 0)!;
    const after = smoothEta(before, 66, 1000)!;
    expect(after.seconds).toBeGreaterThan(19);
    expect(after.seconds).toBeLessThan(66);
    expect(after.seconds).toBeLessThan(40);
  });
});
