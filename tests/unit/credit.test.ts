import { describe, expect, it } from 'vitest';
import { webAddress, withCredit } from '../../src/shared/tour/credit.ts';
import { validateTour } from '../../src/shared/tour/rules.ts';
import type { Tour } from '../../src/shared/tour/types.ts';

const TOUR: Tour = {
  schemaVersion: 1,
  name: 'A tour',
  source: {
    path: 'sources/frame_1/source.tif',
    width: 600,
    height: 400,
    credit: 'Old',
    url: 'https://old.example/',
  },
  output: { width: 300, height: 200, format: 'png' },
  mode: 'time',
  frames: [],
};

describe('image credit', () => {
  it('sets the credit and link, and leaves out an empty one', () => {
    const { path, width, height } = TOUR.source;
    expect(withCredit(TOUR, 'New', '').source).toEqual({ path, width, height, credit: 'New' });
    expect(withCredit(TOUR, '', '').source).toEqual({ path, width, height });
    expect(TOUR.source.credit).toBe('Old');
  });

  it.each(['', 'nasa', 'science.nasa.gov/asset', 'javascript:alert(1)', 'file:///etc/hosts'])(
    'refuses %j as a link',
    (text) => expect(webAddress(text)).toBeNull(),
  );

  it.each([
    [
      ' https://science.nasa.gov/asset/roman/orion-nebula/ ',
      'https://science.nasa.gov/asset/roman/orion-nebula/',
    ],
    [
      'https://example.org/a b?q=[1]|{2}#x#y',
      'https://example.org/a%20b?q=%5B1%5D%7C%7B2%7D#x%23y',
    ],
    ['https://example.org/100%/é', 'https://example.org/100%25/%C3%A9'],
  ])('takes %s, in a form the schema accepts', (text, expected) => {
    const url = webAddress(text)!;
    expect(url).toBe(expected);
    const { issues } = validateTour(withCredit(TOUR, '', url));
    expect(issues.filter((i) => i.code === 'schema')).toEqual([]);
  });
});
