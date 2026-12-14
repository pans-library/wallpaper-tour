/**
 * Makes a reduced-size contact sheet of an exported tour, for examples/.
 *   node scripts/contact-sheet.ts <export-folder> <out.jpg>
 * Frames are read in wallpapper.json order (tour order), two per row, 640 px wide each.
 * Reduced size on purpose: the repo never hosts full-resolution frames
 * (docs/design.md, "Licensing and image use").
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

export const TILE_WIDTH = 640;
export const COLUMNS = 2;
export const GAP = 8;

/** Where each tile goes, and the sheet's size. */
export function sheetLayout(count: number, tileW: number, tileH: number) {
  const rows = Math.ceil(count / COLUMNS);
  const cols = Math.min(count, COLUMNS);
  return {
    width: cols * tileW + (cols - 1) * GAP,
    height: rows * tileH + (rows - 1) * GAP,
    positions: Array.from({ length: count }, (_, i) => ({
      left: (i % COLUMNS) * (tileW + GAP),
      top: Math.floor(i / COLUMNS) * (tileH + GAP),
    })),
  };
}

export async function makeContactSheet(exportDir: string, outFile: string) {
  const entries = JSON.parse(readFileSync(join(exportDir, 'wallpapper.json'), 'utf8')) as {
    fileName: string;
  }[];
  const first = await sharp(join(exportDir, entries[0]!.fileName)).metadata();
  const tileH = Math.round((TILE_WIDTH * first.height) / first.width);
  const layout = sheetLayout(entries.length, TILE_WIDTH, tileH);
  const tiles = await Promise.all(
    entries.map((e) =>
      sharp(join(exportDir, e.fileName)).resize(TILE_WIDTH, tileH).png().toBuffer(),
    ),
  );
  await sharp({
    create: { width: layout.width, height: layout.height, channels: 3, background: '#111' },
  })
    .composite(tiles.map((input, i) => ({ input, ...layout.positions[i]! })))
    .jpeg({ quality: 85 })
    .toFile(outFile);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [exportDir, outFile] = process.argv.slice(2);
  if (!exportDir || !outFile) {
    console.error('usage: node scripts/contact-sheet.ts <export-folder> <out.jpg>');
    process.exit(2);
  }
  await makeContactSheet(exportDir, outFile);
}
