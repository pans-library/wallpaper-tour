/**
 * The OpenSeadragon viewer for the editor: the whole window, the minimap in its own island, no
 * built-in buttons. Tiles come from the server's cache as plain files.
 */
import OpenSeadragon from 'openseadragon';

export type Viewer = OpenSeadragon.Viewer;
export { OpenSeadragon };

/**
 * Pans and zooms so the frame `rect` (source pixels) fills about `fill` of the window in its
 * tighter direction, centred. The same every time, whatever the view was.
 */
export function fitFrame(
  viewer: Viewer,
  rect: { x: number; y: number; w: number; h: number },
  fill = 0.8,
): void {
  const vp = viewer.viewport;
  const r = vp.imageToViewportRectangle(rect.x, rect.y, rect.w, rect.h);
  const grow = 1 / fill;
  vp.fitBounds(
    new OpenSeadragon.Rect(
      r.x - (r.width * (grow - 1)) / 2,
      r.y - (r.height * (grow - 1)) / 2,
      r.width * grow,
      r.height * grow,
    ),
  );
}

export function createViewer(element: HTMLElement, minimap: HTMLElement, dzi: string): Viewer {
  return OpenSeadragon({
    element,
    tileSources: dzi,
    showNavigationControl: false,
    showNavigator: true,
    navigatorElement: minimap,
    navigatorAutoFade: false,
    navigatorBackground: 'transparent',
    navigatorBorderColor: 'transparent',
    navigatorDisplayRegionColor: '#e6eaf0',
    // Room to look past the edge, and to zoom in past 1:1 to place a frame to the pixel.
    visibilityRatio: 0.2,
    maxZoomPixelRatio: 4,
    // A click selects a frame rather than zooming; double-click still zooms in.
    gestureSettingsMouse: { clickToZoom: false, dblClickToZoom: true },
    animationTime: 0.6,
    // The editor's shortcuts own the keyboard. OpenSeadragon's would run as well when the image
    // has focus: its F flips the image and R rotates it (frames are kept in plain source pixels,
    // and F is Add frame), and its arrows pan while ours nudge the selected frame.
    keyboardNavEnabled: false,
  });
}
