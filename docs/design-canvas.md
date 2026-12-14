# Design canvas

The screens live on a Claude Design canvas, "Wallpaper creator workflow mock":
https://claude.ai/artifact/XyUyNGwgK3wjQ8eRa1g3XH

A snapshot of the six Workflow screens is in [`design/canvas/`](design/canvas/README.md). The canvas stays an artifact while design work continues; decisions are recorded in [design.md](design.md) and the _Design wrap-up_ milestone.

## Pages

**Workflow** (the current flow)

| #   | Screen                                                                      | Artboard                |
| --- | --------------------------------------------------------------------------- | ----------------------- |
| 1   | First run: choose a workspace (superseded by the Library's first-run state) | `Main.dc.html`          |
| 2   | Library: page with a sources table (2B)                                     | `LibraryPage.dc.html`   |
| 3   | Tile job running: page with a side panel (3A)                               | `TileSplit2.dc.html`    |
| 4   | Tour editor (v2)                                                            | `EditorV2.dc.html`      |
| 5   | Review frames                                                               | `Review.dc.html`        |
| 6   | Export: dialog over review (6B), with ready, exporting and done states      | `ExportOverlay.dc.html` |

**Archive**: earlier alternates (sidebar editor, 4A islands, 4B HUD, 4C tool dock, 3A carousel, 3B side panel, frame-click popover vs metadata label), the first-style Library, Tile job and Export screens, and the refresh alternates not picked (2A, 3B, 6A).

## Decisions

Picked on 2026-12-14:

- **Library 2B.** A table shows pixel size, file size and tile-cache status side by side, which is what matters with multi-GB sources. 2A's cards relied on image previews, which are parked.
- **Tile job 3A.** It keeps the app's own machine use low while tiling runs: a static page with no image preview, so CPU and memory go to the job. The islands layout (3B) also waited on the smallest zoom levels, which libvips writes last.
- **Export 6B.** A dialog over review instead of another page. Review stays visible and can't be edited while the export job reads `tour.json`.

Editor questions, settled 2026-12-14 (#16): Add Frame is always aspect-locked (Shift draws from the centre); a filmstrip click zooms the frame to fill about 80% of the window; a starter set of shortcuts (V, F, arrows, `[` `]`, Delete, Esc); panels are fixed, so nothing to remember per tour. The canvas sticky with the seven design-note questions is now fully answered.

Also settled: full-bleed v2 editor with solid islands, tool bar, minimap top right, filmstrip with Present and Review; option B metadata label on frame click; review storyboard with Stills only as default; dark theme, `#6EA8FE` accent kept apart from the frame palette. Mocks are drawn at 1280 × 800; target range 1024 × 640 to 4K.
