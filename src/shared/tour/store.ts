/**
 * Tours on disk: `tours/<slug>/tour.json` in the workspace. Node only; used by the server's
 * project API and by the export job. See docs/design.md, "Save and open".
 *
 * - Every load and save validates against the schema. A file that doesn't match it is never
 *   written, and loading one reports why. Rule errors (no frames, no primary frame, a frame
 *   off the source) don't stop a save: they block export, so a tour can be saved while it's
 *   being built.
 * - Each file has a version: a hash of its bytes. A save names the version it was made from,
 *   and is refused if the file has changed since, so two browser tabs can't silently undo each
 *   other's edits.
 * - Writes go to a temporary file that is renamed over tour.json, so a crash mid-save never
 *   leaves half a file.
 */
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readPixelSize, sourceDifferences, type CacheCheckReason } from '../tiles/check.ts';
import { resolveInWorkspace, type Workspace } from '../workspace.ts';
import { validateTour } from './rules.ts';
import { schemaIssues } from './schema.ts';
import type { Tour, TourIssue } from './types.ts';

export const TOUR_FILE = 'tour.json';

/** Folder names under `tours/`: lowercase letters, digits and `-`. */
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

export function isSlug(value: string): boolean {
  return SLUG.test(value);
}

/** A folder name from a tour name: "Orion Nebula tour" → "orion-nebula-tour". */
export function slugify(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/, '');
  return slug || 'tour';
}

/** The version of a file's contents. */
export function versionOf(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/** How tour.json is written: two-space indent and a trailing newline, like the examples. */
export function serializeTour(tour: Tour): string {
  return `${JSON.stringify(tour, null, 2)}\n`;
}

/**
 * Whether the source a tour names is on disk and still the image it was made on. Matched by
 * pixel size, and by file size when the tour records one; nothing is hashed.
 */
export interface SourceCheck {
  status: 'ok' | 'missing' | 'changed';
  reasons: CacheCheckReason[];
}

export interface LoadedTour {
  slug: string;
  version: string;
  tour: Tour;
  /** Rule errors and warnings; errors block export. */
  issues: TourIssue[];
  source: SourceCheck;
}

export interface TourSummary {
  slug: string;
  name: string;
  sourcePath: string;
  frames: number;
  /** ISO 8601, of tour.json. */
  modified: string;
  /** False when tour.json doesn't match the schema; it can't be opened until fixed. */
  valid: boolean;
}

/** Why a store call failed. `code` is stable for the API. */
export class TourStoreError extends Error {
  readonly code: 'not-found' | 'invalid-json' | 'invalid-tour' | 'conflict' | 'bad-slug';
  readonly issues: TourIssue[];
  /** For `conflict`: what's on disk now. */
  readonly current: LoadedTour | null;
  constructor(
    code: TourStoreError['code'],
    message: string,
    extra: { issues?: TourIssue[]; current?: LoadedTour } = {},
  ) {
    super(message);
    this.name = 'TourStoreError';
    this.code = code;
    this.issues = extra.issues ?? [];
    this.current = extra.current ?? null;
  }
}

function tourFile(ws: Workspace, slug: string): string {
  if (!isSlug(slug)) throw new TourStoreError('bad-slug', `not a tour folder name: ${slug}`);
  return join(ws.tours, slug, TOUR_FILE);
}

/** Every tour, most recently saved first. */
export async function listProjects(ws: Workspace): Promise<TourSummary[]> {
  const entries = await readdir(ws.tours, { withFileTypes: true }).catch(() => []);
  const tours: TourSummary[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !isSlug(entry.name)) continue;
    const file = join(ws.tours, entry.name, TOUR_FILE);
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) continue;
    let data: Partial<Tour> | null = null;
    try {
      data = JSON.parse(await readFile(file, 'utf8')) as Partial<Tour>;
    } catch {
      // Listed as invalid below.
    }
    const valid = data !== null && schemaIssues(data).length === 0;
    tours.push({
      slug: entry.name,
      name: typeof data?.name === 'string' ? data.name : entry.name,
      sourcePath: typeof data?.source?.path === 'string' ? data.source.path : '',
      frames: Array.isArray(data?.frames) ? data.frames.length : 0,
      modified: info.mtime.toISOString(),
      valid,
    });
  }
  return tours.sort((a, b) => (a.modified < b.modified ? 1 : a.modified > b.modified ? -1 : 0));
}

export async function loadTour(ws: Workspace, slug: string): Promise<LoadedTour> {
  const file = tourFile(ws, slug);
  const text = await readFile(file, 'utf8').catch(() => null);
  if (text === null) throw new TourStoreError('not-found', `no tour ${slug}`);
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new TourStoreError('invalid-json', `${slug}/${TOUR_FILE}: ${(err as Error).message}`);
  }
  return describe(ws, slug, data, versionOf(text));
}

/** Creates `tours/<slug>/tour.json`, the slug made from the tour's name and kept unique. */
export async function createTour(ws: Workspace, data: unknown): Promise<LoadedTour> {
  const tour = checked(data);
  const base = slugify(tour.name);
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base.slice(0, 60)}-${n}`;
    try {
      // Fails if the folder exists, so two creates can't pick the same slug.
      await mkdir(join(ws.tours, slug));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw err;
    }
    const text = serializeTour(tour);
    await writeAtomically(tourFile(ws, slug), text);
    return describe(ws, slug, tour, versionOf(text));
  }
}

/**
 * Saves over an existing tour. `baseVersion` is the version the edit started from; if the file
 * has changed since, nothing is written and a `conflict` error carries what's on disk.
 */
export async function saveTour(
  ws: Workspace,
  slug: string,
  data: unknown,
  baseVersion: string,
): Promise<LoadedTour> {
  const file = tourFile(ws, slug);
  // Check-then-write runs one save per file at a time, or two saves from the same version
  // could both pass the check.
  return withLock(file, () => saveLocked(ws, slug, file, data, baseVersion));
}

async function saveLocked(
  ws: Workspace,
  slug: string,
  file: string,
  data: unknown,
  baseVersion: string,
): Promise<LoadedTour> {
  const tour = checked(data);
  const currentText = await readFile(file, 'utf8').catch(() => null);
  if (currentText === null) throw new TourStoreError('not-found', `no tour ${slug}`);
  if (versionOf(currentText) !== baseVersion) {
    const current = await loadTour(ws, slug).catch(() => undefined);
    throw new TourStoreError('conflict', `${slug} changed since version ${baseVersion}`, {
      ...(current ? { current } : {}),
    });
  }
  const text = serializeTour(tour);
  await writeAtomically(file, text);
  return describe(ws, slug, tour, versionOf(text));
}

/** Schema check before anything is written. */
function checked(data: unknown): Tour {
  const issues = schemaIssues(data);
  if (issues.length > 0) {
    throw new TourStoreError('invalid-tour', 'tour.json does not match the schema', { issues });
  }
  return data as Tour;
}

async function describe(
  ws: Workspace,
  slug: string,
  data: unknown,
  version: string,
): Promise<LoadedTour> {
  const { tour, issues } = validateTour(data);
  if (!tour) {
    throw new TourStoreError('invalid-tour', `${slug}/${TOUR_FILE} does not match the schema`, {
      issues,
    });
  }
  return { slug, version, tour, issues, source: await checkSource(ws, tour) };
}

export async function checkSource(ws: Workspace, tour: Tour): Promise<SourceCheck> {
  const file = resolveInWorkspace(ws, tour.source.path);
  const info = file ? await stat(file).catch(() => null) : null;
  if (!file || !info?.isFile()) return { status: 'missing', reasons: [] };
  const pixels = (await readPixelSize(file)) ?? { width: 0, height: 0 };
  const reasons = sourceDifferences(tour.source, { ...pixels, fileSize: info.size });
  return { status: reasons.length > 0 ? 'changed' : 'ok', reasons };
}

const locks = new Map<string, Promise<unknown>>();

async function withLock<T>(key: string, work: () => Promise<T>): Promise<T> {
  const before = locks.get(key) ?? Promise.resolve();
  const run = before.then(work, work);
  const settled = run.catch(() => {});
  locks.set(key, settled);
  try {
    return await run;
  } finally {
    if (locks.get(key) === settled) locks.delete(key);
  }
}

async function writeAtomically(file: string, text: string): Promise<void> {
  const tmp = `${file}.tmp-${randomBytes(4).toString('hex')}`;
  try {
    await writeFile(tmp, text);
    await rename(tmp, file);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}
