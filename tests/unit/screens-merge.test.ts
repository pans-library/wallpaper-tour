import { describe, expect, it } from 'vitest';
import { mergeManifests } from '../../scripts/screens-merge.ts';
import type { Manifest, Shot } from '../../scripts/screens.ts';

function shot(title: string, size: string): Shot {
  return {
    kind: 'screen',
    title,
    size,
    image: `${title}-${size}.png`,
    test: { file: 'tests/e2e/library.spec.ts', line: 1, title, tags: [] },
  };
}

const big: Manifest = { complete: true, shots: [shot('b', '1280x800'), shot('a', '1280x800')] };
const small: Manifest = { complete: true, shots: [shot('a', '1024x640')] };

describe('mergeManifests', () => {
  it('joins every job’s screenshots, in a stable order', () => {
    const merged = mergeManifests([big, small], 2);
    expect(merged.shots.map((s) => s.image)).toEqual([
      'a-1024x640.png',
      'a-1280x800.png',
      'b-1280x800.png',
    ]);
    expect(merged.complete).toBe(true);
  });

  it('is incomplete when a job’s tests failed', () => {
    expect(mergeManifests([big, { ...small, complete: false }], 2).complete).toBe(false);
  });

  it('is incomplete when a job wrote no manifest at all', () => {
    expect(mergeManifests([big], 2).complete).toBe(false);
  });
});
