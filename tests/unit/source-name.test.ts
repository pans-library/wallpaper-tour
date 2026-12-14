import { describe, expect, it } from 'vitest';
import { sourceRelativePath, sourceTitle } from '../../src/shared/source-name.ts';

describe('source names', () => {
  it('names a file in its own folder after the folder', () => {
    expect(sourceTitle('sources/orion-nebula/Full-Res-For-Print.tif')).toBe('Orion nebula');
    expect(sourceTitle('sources/nasa/roman/carina_complex/big.tif')).toBe('Carina complex');
  });

  it('names a file at the top of sources/ after the file', () => {
    expect(sourceTitle('sources/phone-panorama.heic.jpg')).toBe('Phone panorama heic');
    expect(sourceTitle('sources/frame_1.png')).toBe('Frame 1');
  });

  it('falls back to the file name when nothing readable is left', () => {
    expect(sourceTitle('sources/---.png')).toBe('---.png');
  });

  it('lists a source by its path below sources/', () => {
    expect(sourceRelativePath('sources/orion-nebula/a.tif')).toBe('orion-nebula/a.tif');
  });
});
