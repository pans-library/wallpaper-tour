import { describe, expect, it } from 'vitest';
import { parseDisconnectTimeout, signOfLifeMs } from '../../src/shared/connection.ts';

describe('DISCONNECT_TIMEOUT', () => {
  it('is 10 s unless set, and is read in seconds', () => {
    expect(parseDisconnectTimeout(undefined)).toBe(10_000);
    expect(parseDisconnectTimeout('  ')).toBe(10_000);
    expect(parseDisconnectTimeout('30')).toBe(30_000);
    expect(parseDisconnectTimeout('1.5')).toBe(1500);
  });

  it.each(['0', '-5', 'ten', '10s', '3601', 'NaN', 'Infinity'])('refuses %s', (value) => {
    expect(parseDisconnectTimeout(value)).toBeNull();
  });

  it('fits several signs of life in any timeout', () => {
    for (const ms of [1000, 10_000, 3_600_000]) {
      expect(signOfLifeMs(ms)).toBeLessThanOrEqual(ms / 4);
    }
  });
});
