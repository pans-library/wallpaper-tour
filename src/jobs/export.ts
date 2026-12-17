/**
 * Export job: crops each frame from the original source at full quality, resizes it to the
 * output size and writes `<id>.png`, plus `wallpapper.json`, `CREDITS.txt` and `export.json`.
 * See docs/design.md, "Export" and "Licensing and image use".
 *
 * - Crops come from the source, never the tiles (the tiles are lossy JPEG).
 * - Each PNG carries the credit in its metadata: XMP `dc:rights` and EXIF Copyright, plus the
 *   source URL, the frame's rect and, with fingerprints, its pixel hash.
 * - With `fingerprints`, the source file and each frame's pixels are hashed (SHA-256). The pixel
 *   hash covers the frame as 8-bit RGB, row by row, with no header, so it can live inside the
 *   PNG itself and doesn't change with the PNG encoder. Hashes go into each PNG, export.json and
 *   the tour's tour.json.
 * - libvips decodes a striped TIFF from the top for every crop, so a crop near the bottom of a
 *   tall source reads almost the whole file (28 s at row 50,000 of the Orion TIFF). Crops run
 *   several at a time, deepest first, each on its own core: the export takes about as long as
 *   its deepest crop instead of the sum of them.
 * - Everything is written to a temporary folder under `exports/` and renamed into place, so an
 *   export folder is always complete. The job runner removes the temporary folder if the job
 *   is stopped part-way.
 */
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { basename, join } from 'node:path';
import sharp from 'sharp';
import { createI18n } from '../shared/i18n.ts';
import { asideDir } from '../shared/tiles/cache.ts';
import { currentTileVersions } from '../shared/tiles/check.ts';
import { sha256File } from '../shared/tiles/inventory.ts';
import { loadTour, saveTour, TourStoreError } from '../shared/tour/store.ts';
import type { Frame, Tour, TourIssue } from '../shared/tour/types.ts';
import { frameFileName, serializeWallpapper, toWallpapper } from '../shared/tour/wallpapper.ts';
import { resolveInWorkspace, type Workspace } from '../shared/workspace.ts';

export const CREDITS_FILE = 'CREDITS.txt';
export const EXPORT_MANIFEST = 'export.json';
export const WALLPAPPER_FILE = 'wallpapper.json';

/** How a frame's pixel fingerprint is computed; recorded in export.json. */
export const PIXEL_HASH_METHOD = 'sha256 of 8-bit RGB pixels, row by row, no header';

/** Crops at once by default: each decodes on its own core and holds its own crop. */
export const DEFAULT_CONCURRENCY = Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2)));

export interface ExportProgress {
  /** Steps done: one per frame, plus one for hashing the source with fingerprints. */
  done: number;
  total: number;
}

export interface ExportOptions {
  workspace: Workspace;
  /** The tour's folder under `tours/`. */
  slug: string;
  fingerprints?: boolean;
  concurrency?: number;
  onProgress?: (progress: ExportProgress) => void;
  /** Called with the temporary folder as soon as it exists (see the tile job). */
  onTempDir?: (dir: string) => void;
}

export interface ExportedFrame {
  id: string;
  label?: string;
  file: string;
  rect: Frame['rect'];
  time: string;
  isPrimary: boolean;
  bytes: number;
  pixelSha256?: string;
  fileSha256?: string;
}

export interface ExportManifest {
  exportVersion: 1;
  tour: { slug: string; name: string; version: string };
  exportedAt: string;
  source: Tour['source'] & { fileSize: number };
  output: Tour['output'];
  frames: ExportedFrame[];
  fingerprints: { pixelHash: string } | null;
  versions: { sharp: string; vips: string };
  build: { seconds: number; bytes: number; peakMemoryBytes: number };
}

export interface ExportResult {
  dir: string;
  manifest: ExportManifest;
  /**
   * With fingerprints: whether the hashes were written to tour.json. False if the tour was
   * saved while the export ran; the export itself is still complete.
   */
  tourUpdated: boolean;
}

/** Why an export can't run. `code` is stable for the API. */
export class ExportJobError extends Error {
  readonly code:
    | 'not-found'
    | 'invalid-tour'
    | 'blocked'
    | 'source-missing'
    | 'source-changed'
    | 'source-hash-mismatch';
  readonly issues: TourIssue[];
  constructor(code: ExportJobError['code'], message: string, issues: TourIssue[] = []) {
    super(message);
    this.name = 'ExportJobError';
    this.code = code;
    this.issues = issues;
  }
}

export async function exportTour(options: ExportOptions): Promise<ExportResult> {
  const { workspace: ws, slug, fingerprints = false, onProgress, onTempDir } = options;
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY);
  const started = Date.now();

  const loaded = await loadTour(ws, slug).catch((err: unknown) => {
    if (err instanceof TourStoreError) {
      const code =
        err.code === 'not-found' || err.code === 'bad-slug' ? 'not-found' : 'invalid-tour';
      throw new ExportJobError(code, err.message, err.issues);
    }
    throw err;
  });
  const { tour } = loaded;
  const errors = loaded.issues.filter((i) => i.severity === 'error');
  if (errors.length > 0) {
    throw new ExportJobError('blocked', `${slug} has errors that block export`, errors);
  }
  if (loaded.source.status === 'missing') {
    throw new ExportJobError('source-missing', `${tour.source.path} not found`);
  }
  if (loaded.source.status === 'changed') {
    throw new ExportJobError(
      'source-changed',
      `${tour.source.path} differs from the tour's source (${loaded.source.reasons.join(', ')})`,
    );
  }
  const sourceFile = resolveInWorkspace(ws, tour.source.path)!;
  const sourceSize = (await stat(sourceFile)).size;

  const entries = toWallpapper(tour);
  const total = tour.frames.length + (fingerprints ? 1 : 0);
  let done = 0;
  const step = () => onProgress?.({ done: ++done, total });
  onProgress?.({ done: 0, total });

  const finalDir = join(ws.exports, slug);
  const tmpDir = join(ws.exports, `.tmp-${slug}-${randomBytes(4).toString('hex')}`);
  await mkdir(tmpDir, { recursive: true });
  onTempDir?.(tmpDir);

  try {
    let sourceSha256: string | undefined;
    if (fingerprints) {
      sourceSha256 = await sha256File(sourceFile);
      if (tour.source.sha256 && tour.source.sha256 !== sourceSha256) {
        throw new ExportJobError(
          'source-hash-mismatch',
          `${tour.source.path} hashes to ${sourceSha256}, but the tour records ${tour.source.sha256}`,
        );
      }
      step();
    }

    // Deepest crop first: it takes longest, so the others fit around it.
    const order = tour.frames
      .map((frame, index) => ({ frame, index }))
      .sort((a, b) => b.frame.rect.y + b.frame.rect.h - (a.frame.rect.y + a.frame.rect.h));
    const exported: ExportedFrame[] = new Array(tour.frames.length);
    await pool(order, concurrency, async ({ frame, index }) => {
      const entry = entries[index]!;
      exported[index] = await writeFrame({
        tour,
        frame,
        sourceFile,
        sourceSha256,
        file: join(tmpDir, frameFileName(frame, tour.output)),
        time: entry.time,
        isPrimary: entry.isPrimary,
        fingerprints,
      });
      step();
    });

    await writeFile(join(tmpDir, WALLPAPPER_FILE), serializeWallpapper(entries));
    await writeFile(join(tmpDir, CREDITS_FILE), await creditsText(tour));

    const manifest: ExportManifest = {
      exportVersion: 1,
      tour: { slug, name: tour.name, version: loaded.version },
      exportedAt: new Date().toISOString(),
      source: {
        ...tour.source,
        fileSize: sourceSize,
        ...(sourceSha256 ? { sha256: sourceSha256 } : {}),
      },
      output: tour.output,
      frames: exported,
      fingerprints: fingerprints ? { pixelHash: PIXEL_HASH_METHOD } : null,
      versions: currentTileVersions(),
      build: {
        seconds: (Date.now() - started) / 1000,
        bytes: exported.reduce((n, f) => n + f.bytes, 0),
        // maxRSS is in kilobytes. In a job's own child process, this is the export's peak.
        peakMemoryBytes: process.resourceUsage().maxRSS * 1024,
      },
    };
    await writeFile(join(tmpDir, EXPORT_MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);

    // Swap into place; an earlier export of this tour is moved aside, then removed.
    const oldDir = asideDir(tmpDir);
    const hadOld = await rename(finalDir, oldDir).then(
      () => true,
      () => false,
    );
    await rename(tmpDir, finalDir);
    if (hadOld) await rm(oldDir, { recursive: true, force: true });

    const tourUpdated = fingerprints
      ? await recordFingerprints(ws, slug, loaded.version, tour, sourceSha256!, exported)
      : false;
    return { dir: finalDir, manifest, tourUpdated };
  } catch (err) {
    await rm(tmpDir, { recursive: true, force: true });
    throw err;
  }
}

async function writeFrame(args: {
  tour: Tour;
  frame: Frame;
  sourceFile: string;
  sourceSha256: string | undefined;
  file: string;
  time: string;
  isPrimary: boolean;
  fingerprints: boolean;
}): Promise<ExportedFrame> {
  const { tour, frame, file, fingerprints } = args;
  const { x, y, w, h } = frame.rect;
  const { width, height } = tour.output;

  // Crop at full quality, then resize to the output. `fill` keeps the output size exactly; an
  // off-ratio frame is stretched (a warning on review, never a block).
  const { data } = await sharp(args.sourceFile, { limitInputPixels: false })
    .extract({ left: x, top: y, width: w, height: h })
    .resize(width, height, { fit: 'fill', kernel: 'lanczos3' })
    .toColourspace('srgb')
    .removeAlpha()
    .raw({ depth: 'uchar' })
    .toBuffer({ resolveWithObject: true });

  const pixelSha256 = fingerprints ? sha256(data) : undefined;
  const credit = tour.source.credit;
  await sharp(data, { raw: { width, height, channels: 3 } })
    .withXmp(
      xmpPacket({
        credit,
        url: tour.source.url,
        title: `${tour.name}: ${frame.label ?? frame.id}`,
        sourcePath: tour.source.path,
        frameId: frame.id,
        rect: `${x},${y},${w},${h}`,
        ...(pixelSha256 ? { pixelSha256 } : {}),
        ...(args.sourceSha256 ? { sourceSha256: args.sourceSha256 } : {}),
      }),
    )
    .withExif({ IFD0: { ...(credit ? { Copyright: credit } : {}), Software: 'wallpaper-tour' } })
    .png()
    .toFile(file);

  const bytes = (await stat(file)).size;
  return {
    id: frame.id,
    ...(frame.label !== undefined ? { label: frame.label } : {}),
    file: basename(file),
    rect: frame.rect,
    time: args.time,
    isPrimary: args.isPrimary,
    bytes,
    ...(pixelSha256 ? { pixelSha256, fileSha256: await sha256File(file) } : {}),
  };
}

/** Writes the hashes into tour.json, unless it was saved since the export started. */
async function recordFingerprints(
  ws: Workspace,
  slug: string,
  version: string,
  tour: Tour,
  sourceSha256: string,
  frames: ExportedFrame[],
): Promise<boolean> {
  const hashes = new Map(frames.map((f) => [f.id, f.pixelSha256]));
  const updated: Tour = {
    ...tour,
    source: { ...tour.source, sha256: sourceSha256 },
    frames: tour.frames.map((f) => {
      const sha = hashes.get(f.id);
      return sha ? { ...f, sha256: sha } : f;
    }),
  };
  try {
    await saveTour(ws, slug, updated, version);
    return true;
  } catch (err) {
    if (err instanceof TourStoreError && err.code === 'conflict') return false;
    throw err;
  }
}

async function creditsText(tour: Tour): Promise<string> {
  const { t } = await createI18n();
  const { source } = tour;
  const lines = [
    tour.name,
    '',
    t('export.credits.intro'),
    '',
    source.credit
      ? t('export.credits.credit', { credit: source.credit })
      : t('export.credits.noCredit'),
    ...(source.url ? [t('export.credits.url', { url: source.url })] : []),
    t('export.credits.file', { path: source.path, width: source.width, height: source.height }),
  ];
  return `${lines.join('\n')}\n`;
}

const XMP_NS = 'https://github.com/pans-library/wallpaper-tour/ns/1.0/';

/** An XMP packet with the credit (dc:rights), source (dc:source), title and wallpaper-tour fields. */
export function xmpPacket(fields: {
  credit: string | undefined;
  url: string | undefined;
  title: string;
  sourcePath: string;
  frameId: string;
  rect: string;
  pixelSha256?: string;
  sourceSha256?: string;
}): string {
  const alt = (tag: string, value: string) =>
    `<${tag}><rdf:Alt><rdf:li xml:lang="x-default">${xml(value)}</rdf:li></rdf:Alt></${tag}>`;
  const own = (tag: string, value: string | undefined) =>
    value === undefined ? '' : `<wt:${tag}>${xml(value)}</wt:${tag}>`;
  return [
    '<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>',
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    `<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:wt="${XMP_NS}">`,
    fields.credit ? alt('dc:rights', fields.credit) : '',
    fields.url ? `<dc:source>${xml(fields.url)}</dc:source>` : '',
    alt('dc:title', fields.title),
    own('sourcePath', fields.sourcePath),
    own('frameId', fields.frameId),
    own('rect', fields.rect),
    own('pixelSha256', fields.pixelSha256),
    own('sourceSha256', fields.sourceSha256),
    '</rdf:Description>',
    '</rdf:RDF>',
    '</x:xmpmeta>',
    '<?xpacket end="w"?>',
  ].join('');
}

function xml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sha256(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

/**
 * Runs `work` over `items`, at most `limit` at a time. After a failure no new items start; the
 * running ones are awaited, then the first error is thrown.
 */
async function pool<T>(items: T[], limit: number, work: (item: T) => Promise<void>) {
  let next = 0;
  let failure: { error: unknown } | null = null;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (!failure && next < items.length) {
      try {
        await work(items[next++]!);
      } catch (error) {
        failure ??= { error };
      }
    }
  });
  await Promise.all(runners);
  if (failure) throw (failure as { error: unknown }).error;
}
