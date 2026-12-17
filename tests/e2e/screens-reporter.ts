/**
 * Collects the screenshots that tests take with `screen()` and `screenFlow()`
 * (tests/e2e/fixtures/screen.ts) into `screens/`: one PNG per still and size, an animated WebP
 * per flow and size with its steps as PNGs, and a `manifest-<size>.json` per window size, which
 * `scripts/screens.ts` turns into the gallery and the PR comment.
 *
 * Playwright loads it only when `SCREENS=1` (playwright.config.ts).
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type {
  FullConfig,
  FullResult,
  Reporter,
  Suite,
  TestCase,
  TestResult,
} from '@playwright/test/reporter';
import sharp from 'sharp';
import {
  FLOW_PREFIX,
  SCREEN_PREFIX,
  SCREEN_SIZES,
  SEPARATOR,
  STRINGS_PREFIX,
} from './fixtures/screen.ts';
import { manifestFile, slugify, type Manifest, type Shot } from '../../scripts/screens.ts';

export const SCREENS_DIR = 'screens';
/** How long each step of a flow stays on screen. */
const FLOW_STEP_MS = 1500;

interface Captured {
  kind: 'screen' | 'flow';
  title: string;
  size: string;
  test: TestCase;
  /** One image for a still, one per step for a flow. */
  images: { caption: string; data: Buffer }[];
  /** Message keys the page had drawn, over all of a flow's steps. */
  strings: Set<string>;
}

export default class ScreensReporter implements Reporter {
  private rootDir = '';
  /** Start lines of every test, per file, so a changed line can be traced to its test. */
  private testLines = new Map<string, number[]>();
  private captured = new Map<string, Captured>();
  /** The screenshot sizes this run covers: each gets a manifest, even if it took none. */
  private sizes = new Set<string>();

  onBegin(config: FullConfig, suite: Suite) {
    // The repository root: playwright.config.ts sits there.
    this.rootDir = config.configFile ? dirname(config.configFile) : process.cwd();
    for (const project of suite.suites.map((s) => s.project())) {
      const { viewport, browserName, defaultBrowserType } = project?.use ?? {};
      const size = viewport ? `${viewport.width}x${viewport.height}` : '';
      const chromium = (browserName ?? defaultBrowserType) === 'chromium';
      if (chromium && (SCREEN_SIZES as readonly string[]).includes(size)) this.sizes.add(size);
    }
    for (const test of suite.allTests()) {
      const file = this.file(test);
      const lines = this.testLines.get(file) ?? [];
      lines.push(test.location.line);
      this.testLines.set(file, lines);
    }
    for (const [file, lines] of this.testLines) {
      this.testLines.set(
        file,
        [...new Set(lines)].sort((a, b) => a - b),
      );
    }
  }

  onTestEnd(test: TestCase, result: TestResult) {
    const viewport = test.parent.project()?.use.viewport;
    const size = viewport ? `${viewport.width}x${viewport.height}` : '';
    if (!(SCREEN_SIZES as readonly string[]).includes(size)) return;
    // A retry replaces whatever the failed attempt took.
    for (const [key, item] of this.captured) {
      if (item.test.id === test.id && item.size === size) this.captured.delete(key);
    }
    const strings = new Map<string, Set<string>>();
    for (const attachment of result.attachments) {
      if (!attachment.name.startsWith(STRINGS_PREFIX)) continue;
      const body = attachment.body ?? (attachment.path ? readFileSync(attachment.path) : null);
      if (!body) continue;
      const title = attachment.name.slice(STRINGS_PREFIX.length);
      const keys = strings.get(title) ?? new Set();
      for (const key of JSON.parse(body.toString('utf8')) as string[]) keys.add(key);
      strings.set(title, keys);
    }
    for (const attachment of result.attachments) {
      const isScreen = attachment.name.startsWith(SCREEN_PREFIX);
      const isFlow = attachment.name.startsWith(FLOW_PREFIX);
      if (!isScreen && !isFlow) continue;
      const data = attachment.body ?? (attachment.path ? readFileSync(attachment.path) : null);
      if (!data) continue;
      const rest = attachment.name.slice((isScreen ? SCREEN_PREFIX : FLOW_PREFIX).length);
      const [title = rest, caption = ''] = isFlow ? rest.split(SEPARATOR) : [rest];
      const key = `${title}|${size}`;
      const current = this.captured.get(key) ?? {
        kind: isScreen ? 'screen' : 'flow',
        title,
        size,
        test,
        images: [],
        strings: strings.get(title) ?? new Set(),
      };
      if (current.test.id !== test.id || current.kind !== (isScreen ? 'screen' : 'flow')) {
        throw new Error(`Two screenshots are titled "${title}": titles must be unique`);
      }
      if (isScreen) current.images = [{ caption: '', data }];
      else current.images.push({ caption, data });
      this.captured.set(key, current);
    }
  }

  async onEnd(result: FullResult) {
    const out = join(this.rootDir, SCREENS_DIR);
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });

    const shots: Shot[] = [];
    for (const item of this.captured.values()) {
      const id = `${slugify(item.title)}-${item.size}`;
      const file = this.file(item.test);
      const lines = this.testLines.get(file) ?? [];
      const start = item.test.location.line;
      const next = lines.find((line) => line > start);
      const base = {
        title: item.title,
        size: item.size,
        test: {
          file,
          line: start,
          ...(next ? { endLine: next - 1 } : {}),
          title: item.test.titlePath().slice(3).join(' › '),
          tags: item.test.tags,
        },
        strings: [...item.strings].sort(),
      };
      if (item.kind === 'screen') {
        const image = `${id}.png`;
        writeFileSync(join(out, image), item.images[0]!.data);
        shots.push({ kind: 'screen', ...base, image });
      } else {
        const steps = item.images.map((step, n) => {
          const image = `${id}-${n + 1}.png`;
          writeFileSync(join(out, image), step.data);
          return { caption: step.caption, image };
        });
        const image = `${id}.webp`;
        await sharp(
          item.images.map((step) => step.data),
          { join: { animated: true } },
        )
          .webp({ quality: 85, delay: FLOW_STEP_MS, loop: 0 })
          .toFile(join(out, image));
        shots.push({ kind: 'flow', ...base, image, steps });
      }
    }
    shots.sort((a, b) => a.title.localeCompare(b.title) || a.size.localeCompare(b.size));
    // One manifest per size, so CI jobs that each run one size can share a folder.
    for (const size of this.sizes) {
      const manifest: Manifest = {
        complete: result.status === 'passed',
        shots: shots.filter((shot) => shot.size === size),
      };
      writeFileSync(join(out, manifestFile(size)), `${JSON.stringify(manifest, null, 2)}\n`);
    }
    if (shots.length > 0) {
      console.log(`${shots.length} screenshots in ${relative(process.cwd(), out) || '.'}/`);
    }
  }

  printsToStdio() {
    return false;
  }

  private file(test: TestCase) {
    return relative(this.rootDir, test.location.file).split('\\').join('/');
  }
}
