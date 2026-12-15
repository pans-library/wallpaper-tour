/**
 * A readable name for a source image, from its path. NASA downloads are often named for the
 * print size (`Full-Res-For-Print.tif`), so a file inside its own folder takes the folder's
 * name: `sources/orion-nebula/Full-Res-For-Print.tif` → "Orion nebula".
 * No Node imports: the browser uses it.
 */
export function sourceTitle(path: string): string {
  const parts = path.split('/').filter(Boolean);
  if (parts[0] === 'sources') parts.shift();
  const file = parts.pop() ?? '';
  const raw = parts.length > 0 ? parts[parts.length - 1]! : file.replace(/\.[^.]+$/, '');
  const words = raw.replace(/[-_.\s]+/g, ' ').trim();
  if (!words) return file;
  return words.charAt(0).toLocaleUpperCase() + words.slice(1);
}

/** The path below `sources/`, which is how the Library lists a source. */
export function sourceRelativePath(path: string): string {
  return path.replace(/^sources\//, '');
}
