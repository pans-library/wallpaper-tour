/**
 * A generated source image for pixel tests (#93). Hue changes across x and brightness down y,
 * so every pixel's colour says where it sits in the source. Generated at test time into a
 * temporary folder: no image binaries in git.
 *
 * Compare colours with `TOLERANCE`, away from crop edges. Never compare encoded bytes or exact
 * pixels: PNG/JPEG encoding and resampling differ between libvips builds.
 */
import { join } from 'node:path';
import sharp from 'sharp';

export type SourceFormat = 'tif' | 'png' | 'jpg';

/** Per-channel tolerance for colour checks. */
export const TOLERANCE = 8;

/** Hue runs 0°–300° across x (no wrap back to red); brightness 1.0 at the top to 0.3 at the bottom. */
export function expectedColour(
  x: number,
  y: number,
  width: number,
  height: number,
): [number, number, number] {
  const hue = (300 * (x + 0.5)) / width;
  const value = 1 - (0.7 * (y + 0.5)) / height;
  return hsvToRgb(hue, 1, value);
}

function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return [f(5), f(3), f(1)];
}

/** Writes `source.<format>` into `dir` and returns its path. */
export async function makeSourceImage(
  dir: string,
  width: number,
  height: number,
  format: SourceFormat = 'tif',
): Promise<string> {
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = expectedColour(x, y, width, height);
      const i = (y * width + x) * 3;
      raw[i] = r;
      raw[i + 1] = g;
      raw[i + 2] = b;
    }
  }
  const file = join(dir, `source.${format}`);
  const img = sharp(raw, { raw: { width, height, channels: 3 } });
  if (format === 'tif') await img.tiff().toFile(file);
  else if (format === 'png') await img.png().toFile(file);
  else await img.jpeg({ quality: 95 }).toFile(file);
  return file;
}

/** The RGB of one pixel of an image file. */
export async function pixelAt(
  file: string,
  x: number,
  y: number,
): Promise<[number, number, number]> {
  const { data } = await sharp(file)
    .extract({ left: x, top: y, width: 1, height: 1 })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return [data[0]!, data[1]!, data[2]!];
}

/** True when every channel is within `tolerance`. */
export function closeTo(
  actual: readonly number[],
  expected: readonly number[],
  tolerance = TOLERANCE,
): boolean {
  return actual.every((c, i) => Math.abs(c - expected[i]!) <= tolerance);
}
