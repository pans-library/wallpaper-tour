import { describe, expect, it } from 'vitest';
import { signOfLifeMs } from '../../src/shared/connection.ts';

describe('signs of life', () => {
  it('fits several in any timeout', () => {
    for (const ms of [1000, 10_000, 3_600_000]) {
      expect(signOfLifeMs(ms)).toBeLessThanOrEqual(ms / 4);
    }
  });
});
