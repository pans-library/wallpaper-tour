/**
 * The OpenSeadragon viewer for the editor: the whole window, the minimap in its own island, no
 * built-in buttons. Tiles come from the server's cache as plain files.
 */
import OpenSeadragon from 'openseadragon';

export type Viewer = OpenSeadragon.Viewer;
export { OpenSeadragon };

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
  });
}
