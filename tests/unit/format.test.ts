import { describe, expect, it } from 'vitest';
import { formatBytes, formatDuration } from '../../src/shared/format.ts';

describe('format', () => {
  it('formats sizes in decimal units', () => {
    expect(formatBytes(3)).toBe('3 bytes');
    expect(formatBytes(1500)).toBe('1.5 kB');
    expect(formatBytes(288_311_289)).toBe('288.3 MB');
    expect(formatBytes(5_021_126_673)).toBe('5 GB');
    expect(formatBytes(1_500_000, 'de')).toBe('1,5 MB');
  });

  it('formats durations', () => {
    expect(formatDuration(0.069)).toBe('0.1 sec');
    expect(formatDuration(52.4)).toBe('52.4 sec');
    expect(formatDuration(3725)).toBe('1 hr, 2 min, 5 sec');
  });
});
