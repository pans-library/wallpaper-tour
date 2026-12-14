/**
 * License allow-list check over every installed package (prod and dev), using `npm query`
 * so it needs no extra dependencies. Exits 1 on any license outside ALLOWED.
 * See docs/design.md, "Third-party libraries".
 */
import { execFileSync } from 'node:child_process';

export const ALLOWED = new Set([
  'MIT',
  'ISC',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'BlueOak-1.0.0',
  'CC0-1.0',
  'CC-BY-3.0',
  'CC-BY-4.0',
  'MPL-2.0',
  'LGPL-3.0-or-later',
  'Unlicense',
  'Python-2.0',
]);

export type Pkg = {
  name: string;
  version: string;
  license?: unknown;
  repository?: string | { url?: string };
  location: string;
  path: string;
  /** false when a production dependency needs it, even if dev tools use it too. */
  dev?: boolean;
};

/** Installed packages matching an `npm query` selector, without the root project. */
export function queryPackages(selector: string): Pkg[] {
  const out = execFileSync('npm', ['query', selector], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return (JSON.parse(out) as Pkg[]).filter((p) => p.location !== '');
}

export function licenseOf(p: Pkg): string {
  return typeof p.license === 'string' ? p.license : 'UNKNOWN';
}

/** Evaluates an SPDX expression: OR needs one allowed side, AND needs all. */
export function isAllowed(expr: string, allowed: Set<string> = ALLOWED): boolean {
  const e = expr.trim();
  if (e.startsWith('(') && e.endsWith(')') && balanced(e.slice(1, -1))) {
    return isAllowed(e.slice(1, -1), allowed);
  }
  for (const op of [' OR ', ' AND ']) {
    const parts = splitTop(e, op);
    if (parts.length > 1) {
      return op === ' OR '
        ? parts.some((x) => isAllowed(x, allowed))
        : parts.every((x) => isAllowed(x, allowed));
    }
  }
  return allowed.has(e);
}

function balanced(s: string): boolean {
  let d = 0;
  for (const c of s) {
    if (c === '(') d++;
    if (c === ')' && --d < 0) return false;
  }
  return d === 0;
}

function splitTop(s: string, op: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')') depth--;
    else if (depth === 0 && s.startsWith(op, i)) {
      parts.push(s.slice(start, i));
      start = i + op.length;
    }
  }
  parts.push(s.slice(start));
  return parts;
}

if (import.meta.main) {
  const bad = queryPackages('*').filter((p) => !isAllowed(licenseOf(p)));
  if (bad.length) {
    for (const p of bad) console.error(`${p.name}@${p.version}: ${licenseOf(p)}`);
    console.error(`${bad.length} package(s) have licenses outside the allow-list.`);
    process.exit(1);
  }
  console.log('All installed package licenses are on the allow-list.');
}
