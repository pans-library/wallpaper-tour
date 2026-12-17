/**
 * The editor (screen 4) on a generated gradient source, whose colours say where each pixel sits.
 *
 * - At 1:1, the pixels on screen are the source's pixels at the expected place: colours are
 *   compared with a tolerance at a grid of points, never as exact pixels, since JPEG tiles and
 *   resampling differ between builds.
 * - The full-window layout fits every size in the viewport matrix: no page scroll, every island
 *   inside the window and none overlapping another.
 */
import type { Page } from '@playwright/test';
import sharp from 'sharp';
import { closeTo, expectedColour } from '../helpers/source-image.ts';
import { expect, test } from './fixtures/app.ts';
import { screen } from './fixtures/screen.ts';

const editor = { tag: '@editor' };

const W = 4000;
const H = 3000;

/** Waits until the viewer has opened its image and drawn every tile it needs. */
async function fullyLoaded(page: Page) {
  await page.waitForFunction(() => {
    const viewer = window.wallpaperTour?.editor?.viewer;
    return viewer?.world.getItemAt(0)?.getFullyLoaded() === true;
  });
}

test(
  'at 1:1 the screen shows the source pixels at the right place',
  editor,
  async ({ page, app }) => {
    // Two full loads at 1:1 and a full-window screenshot: in the largest windows, with CI drawing
    // in software while other tests run, that can pass the default time limit.
    test.slow();
    const slug = await app.tourOn('frame_1', W, H);
    const failed: string[] = [];
    page.on('response', (r) => {
      if (r.url().includes('/tiles/') && !r.ok()) failed.push(r.url());
    });
    await page.goto(`${app.origin}/#/tours/${slug}`);
    await fullyLoaded(page);

    // Centre on a point off the middle, so a mirrored or offset image would show.
    const centre = { x: 2600, y: 1100 };
    await page.evaluate(({ x, y }) => {
      const viewer = window.wallpaperTour!.editor!.viewer;
      const vp = viewer.viewport;
      vp.panTo(vp.imageToViewportCoordinates(x, y), true);
      vp.zoomTo(vp.imageToViewportZoom(1), undefined, true);
    }, centre);
    await fullyLoaded(page);

    const zoom = await page.evaluate(() => {
      const vp = window.wallpaperTour!.editor!.viewer.viewport;
      return vp.viewportToImageZoom(vp.getZoom(true));
    });
    expect(zoom).toBeCloseTo(1, 2);

    // A 3 × 3 grid of source points around the centre, 150 px apart, and where each one is drawn.
    const points = [-150, 0, 150].flatMap((dy) =>
      [-150, 0, 150].map((dx) => ({ x: centre.x + dx, y: centre.y + dy })),
    );
    const onScreen = await page.evaluate((pts) => {
      const viewer = window.wallpaperTour!.editor!.viewer;
      const box = viewer.element.getBoundingClientRect();
      return pts.map((p) => {
        const at = viewer.viewport.viewportToViewerElementCoordinates(
          viewer.viewport.imageToViewportCoordinates(p.x, p.y),
        );
        return { x: Math.round(box.left + at.x), y: Math.round(box.top + at.y) };
      });
    }, points);

    // Hide the islands, so only the image is in the screenshot.
    await page.addStyleTag({ content: '.island { visibility: hidden !important; }' });
    // WebKit can report every tile loaded a frame before it paints them; wait two frames.
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    const shot = await page.screenshot();
    const { data, info } = await sharp(shot)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    // Screenshots are in device pixels: twice the page's on a Retina-like screen (WebKit's).
    const dpr = info.width / page.viewportSize()!.width;
    for (const [i, point] of points.entries()) {
      const x = Math.round(onScreen[i]!.x * dpr);
      const y = Math.round(onScreen[i]!.y * dpr);
      expect(x >= 0 && y >= 0 && x < info.width && y < info.height, 'point on screen').toBe(true);
      const at = (y * info.width + x) * 3;
      const actual = [data[at]!, data[at + 1]!, data[at + 2]!];
      const expected = expectedColour(point.x, point.y, W, H);
      expect(closeTo(actual, expected), `${JSON.stringify(point)}: ${actual} vs ${expected}`).toBe(
        true,
      );
    }
    expect(failed).toEqual([]);
  },
);

test('the islands fit the window without overlapping', editor, async ({ page, app }) => {
  const slug = await app.tourOn('frame_1', 1200, 800, {
    name: 'A tour with a fairly long name to test how the title island fits',
    source: {
      path: 'sources/frame_1/source.tif',
      width: 1200,
      height: 800,
      credit: 'Image: NASA, STScI, Caltech/IPAC; Image Processing: frame_1 credit line',
    },
  });
  await page.goto(`${app.origin}/#/tours/${slug}`);
  await fullyLoaded(page);

  const layout = await page.evaluate(() => {
    const el = document.documentElement;
    const boxes = [...document.querySelectorAll('.island')]
      .filter((island) => island.checkVisibility())
      .map((island) => {
        const r = island.getBoundingClientRect();
        return {
          name: island.classList[1] ?? '',
          left: r.left,
          top: r.top,
          right: r.right,
          bottom: r.bottom,
        };
      });
    return {
      scroll: { x: el.scrollWidth > el.clientWidth, y: el.scrollHeight > el.clientHeight },
      window: { width: innerWidth, height: innerHeight },
      boxes,
    };
  });
  expect(layout.scroll).toEqual({ x: false, y: false });
  expect(layout.boxes.map((b) => b.name).sort()).toEqual([
    'filmstrip',
    'minimap',
    'title-island',
    'tools',
  ]);
  for (const b of layout.boxes) {
    expect(b.left, b.name).toBeGreaterThanOrEqual(0);
    expect(b.top, b.name).toBeGreaterThanOrEqual(0);
    expect(b.right, b.name).toBeLessThanOrEqual(layout.window.width);
    expect(b.bottom, b.name).toBeLessThanOrEqual(layout.window.height);
  }
  for (const [i, a] of layout.boxes.entries()) {
    for (const b of layout.boxes.slice(i + 1)) {
      const overlap = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      expect(overlap, `${a.name} overlaps ${b.name}`).toBe(false);
    }
  }
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/A tour with a fairly long/);
  await expect(page.getByRole('navigation', { name: 'Tools' })).toBeVisible();
  await screen(page, 'Editor, a tour with no frames yet');
});

test('a tour whose image has no tiles points to the tile job', editor, async ({ page, app }) => {
  const source = await app.addSource('frame_1', 600, 400);
  const res = await page.request.post(`${app.origin}/api/tours`, {
    data: {
      schemaVersion: 1,
      name: 'Untiled',
      source: { path: source, width: 600, height: 400 },
      output: { width: 5120, height: 2880, format: 'png' },
      mode: 'time',
      frames: [],
    },
  });
  const { slug } = await res.json();
  await page.goto(`${app.origin}/#/tours/${slug}`);
  await expect(page.getByRole('heading', { name: 'This image needs tiles first' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Build tiles' })).toHaveAttribute(
    'href',
    `#/tile/${encodeURIComponent(source)}`,
  );
  await screen(page, 'Editor, image needs tiles first');
});

test('leaving the editor tears the viewer down', editor, async ({ page, app }) => {
  const slug = await app.tourOn('frame_1', 1200, 800);
  await page.goto(`${app.origin}/#/tours/${slug}`);
  await fullyLoaded(page);
  await page.getByRole('link', { name: 'Back to Library' }).click();
  await expect(page.locator('#app')).toHaveAttribute('data-screen', 'library');
  expect(await page.evaluate(() => window.wallpaperTour?.editor)).toBeUndefined();
  await expect(page.locator('.openseadragon-container')).toHaveCount(0);
});
