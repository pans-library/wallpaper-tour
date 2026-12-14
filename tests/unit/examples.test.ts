import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateTour } from '../../src/shared/tour/rules.ts';

// Folders without a tour.json (such as local source downloads) aren't examples.
const dirs = readdirSync('examples').filter((d) => existsSync(join('examples', d, 'tour.json')));

describe('example tours', () => {
  it('has at least one', () => {
    expect(dirs).toContain('orion-nebula');
  });

  it.each(dirs)('%s is valid, with no warnings, a credit and a source URL', (dir) => {
    const { ok, issues, tour } = validateTour(
      JSON.parse(readFileSync(join('examples', dir, 'tour.json'), 'utf8')),
    );
    expect(issues).toEqual([]);
    expect(ok).toBe(true);
    expect(tour?.source.credit).toBeTruthy();
    expect(tour?.source.url).toMatch(/^https:\/\//);
  });
});
