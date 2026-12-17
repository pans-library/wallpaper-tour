/**
 * Joins the screenshots that several e2e jobs took into one `screens/` folder, for
 * scripts/screens.ts to turn into the gallery and the PR comment.
 *
 * In CI each window size runs in its own job, and each job that takes screenshots uploads its
 * own `screens/` (images and `manifest.json`). This copies their images into `screens/` (file
 * names carry the window size, so they never clash) and writes one manifest. The result is
 * complete only if every expected job's manifest came back complete: a job that failed before
 * writing its manifest leaves it incomplete, so the comment says screenshots may be missing.
 *
 *   node scripts/screens-merge.ts --expect <jobs> <folder>...
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Manifest } from './screens.ts';

const OUT = 'screens';
const MANIFEST = 'manifest.json';

/** One manifest from several jobs' manifests, `expected` of them if every job wrote one. */
export function mergeManifests(parts: Manifest[], expected: number): Manifest {
  return {
    complete: parts.length >= expected && parts.every((part) => part.complete),
    shots: parts.flatMap((part) => part.shots).sort((a, b) => a.image.localeCompare(b.image)),
  };
}

function main(args: string[]) {
  const at = args.indexOf('--expect');
  const expected = at === -1 ? NaN : Number(args[at + 1]);
  const folders = at === -1 ? args : [...args.slice(0, at), ...args.slice(at + 2)];
  if (!Number.isInteger(expected) || expected < 1) {
    console.error('Usage: node scripts/screens-merge.ts --expect <jobs> <folder>...');
    process.exit(2);
  }
  const parts: Manifest[] = [];
  mkdirSync(OUT, { recursive: true });
  for (const folder of folders) {
    const manifest = join(folder, MANIFEST);
    if (!existsSync(manifest)) continue;
    parts.push(JSON.parse(readFileSync(manifest, 'utf8')) as Manifest);
    for (const file of readdirSync(folder)) {
      if (file !== MANIFEST) copyFileSync(join(folder, file), join(OUT, file));
    }
  }
  if (parts.length === 0) {
    console.log('No screenshots to merge.');
    return;
  }
  const merged = mergeManifests(parts, expected);
  writeFileSync(join(OUT, MANIFEST), `${JSON.stringify(merged, null, 2)}\n`);
  console.log(
    `Merged ${merged.shots.length} screenshots from ${parts.length} of ${expected} jobs` +
      (merged.complete ? '.' : ', not all complete.'),
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
