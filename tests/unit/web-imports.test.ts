/**
 * The web app runs in the browser, so nothing it loads may import Node's built-in modules.
 * Shared code it uses (src/shared/…) says so in its header; this test holds it to that, by
 * following every runtime import from the app's entry point. Type-only imports are erased at
 * build time, so they may point anywhere.
 */
import { readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../..');
const ENTRY = resolve(ROOT, 'src/web/main.ts');
const BUILTINS = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));

/** Runtime import specifiers in a module: static imports and re-exports, and import(). */
export function runtimeImports(source: string): string[] {
  const specs: string[] = [];
  const statement = /^\s*(import|export)\s+(type\s+)?(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/gm;
  for (const m of source.matchAll(statement)) {
    if (!m[2]) specs.push(m[3]!);
  }
  for (const m of source.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) specs.push(m[1]!);
  return specs;
}

function walk(): { file: string; imports: string[] }[] {
  const seen = new Map<string, string[]>();
  const queue = [ENTRY];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    const imports = runtimeImports(readFileSync(file, 'utf8'));
    seen.set(file, imports);
    for (const spec of imports) {
      if (spec.startsWith('.') && /\.ts$/.test(spec)) queue.push(resolve(dirname(file), spec));
    }
  }
  return [...seen].map(([file, imports]) => ({ file: relative(ROOT, file), imports }));
}

describe('the web app', () => {
  it('reads runtime imports and skips type-only ones', () => {
    expect(
      runtimeImports(
        [
          "import { a } from './a.ts';",
          "import type { B } from '../server/b.ts';",
          "export type { C } from '../server/c.ts';",
          "export { d } from './d.ts';",
          "import './side-effect.ts';",
          "const e = await import('./e.ts');",
        ].join('\n'),
      ),
    ).toEqual(['./a.ts', './d.ts', './side-effect.ts', './e.ts']);
  });

  it('loads no Node built-in module, directly or through shared code', () => {
    const modules = walk();
    // The walk reaches shared code, or it isn't testing anything.
    expect(modules.map((m) => m.file)).toContain('src/shared/tour/slug.ts');
    const offenders = modules.flatMap(({ file, imports }) =>
      imports.filter((spec) => BUILTINS.has(spec)).map((spec) => `${file} imports ${spec}`),
    );
    expect(offenders).toEqual([]);
  });
});
