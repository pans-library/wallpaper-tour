import { describe, expect, it } from 'vitest';
import { parseDzi } from '../../src/shared/tiles/dzi.ts';

const DZI = `<?xml version="1.0" encoding="UTF-8"?>
<Image xmlns="http://schemas.microsoft.com/deepzoom/2008" Format="jpeg" Overlap="0" TileSize="512">
  <Size Width="6000" Height="4000"/>
</Image>`;

describe('parseDzi', () => {
  it('reads the pyramid, with levels counted as OpenSeadragon counts them', () => {
    const grid = parseDzi(DZI, '/tiles/a-6000x4000/image.dzi')!;
    expect(grid).toMatchObject({ width: 6000, height: 4000, tileSize: 512, overlap: 0 });
    // 2^13 = 8192 is the first power of two at least 6000.
    expect(grid.maxLevel).toBe(13);
    expect(grid.tileUrl(11, 2, 1)).toBe('/tiles/a-6000x4000/image_files/11/2_1.jpeg');
  });

  it('takes the attributes in any order, and a prefixed element', () => {
    const xml = `<dz:Image TileSize="256" Format="png" Overlap="1"><dz:Size Height="1" Width="1"/></dz:Image>`;
    const grid = parseDzi(xml, 'x.dzi')!;
    expect(grid).toMatchObject({ width: 1, height: 1, tileSize: 256, overlap: 1, maxLevel: 0 });
    expect(grid.tileUrl(0, 0, 0)).toBe('x_files/0/0_0.png');
  });

  it('returns null for anything else', () => {
    expect(parseDzi('<html>Not found</html>', 'x.dzi')).toBeNull();
    expect(parseDzi(DZI.replace('6000', '-1'), 'x.dzi')).toBeNull();
    expect(parseDzi(DZI.replace('TileSize="512"', 'TileSize="0"'), 'x.dzi')).toBeNull();
  });
});
