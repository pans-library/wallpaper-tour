import { describe, expect, it } from 'vitest';
import { LARGE_EXPORT_BYTES, sizeIssues } from '../../src/shared/tour/guidance.ts';
import type { Frame } from '../../src/shared/tour/types.ts';

const frames = (n: number): Frame[] =>
  Array.from({ length: n }, (_, i) => ({ id: `f${i}`, rect: { x: 0, y: 0, w: 16, h: 9 } }));
const output = (width: number, height: number) => ({ width, height, format: 'png' as const });

describe('sizeIssues', () => {
  it('says nothing for a 5K or 6K tour of a sensible length', () => {
    expect(sizeIssues({ output: output(5120, 2880), frames: frames(24) })).toEqual([]);
    expect(sizeIssues({ output: output(6144, 3456), frames: frames(10) })).toEqual([]);
  });

  it('notes an output past 6K on its long side, with the size of one frame', () => {
    const [issue] = sizeIssues({ output: output(3000, 7000), frames: frames(1) });
    expect(issue).toMatchObject({ severity: 'warning', code: 'largeOutput' });
    expect(issue!.params).toMatchObject({ width: 3000, height: 7000 });
    expect(issue!.params!.frameBytes).toBeGreaterThan(0);
  });

  it('notes an export estimated past a few gigabytes', () => {
    // A 5K frame is estimated at about 23.6 MB, so about 85 of them pass 2 GB.
    const issues = sizeIssues({ output: output(5120, 2880), frames: frames(90) });
    expect(issues.map((i) => i.code)).toEqual(['largeExport']);
    expect(issues[0]!.params!.bytes).toBeGreaterThan(LARGE_EXPORT_BYTES);
  });
});
