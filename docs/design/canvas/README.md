# Workflow screens (canvas snapshot)

A snapshot of the six Workflow screens from the design canvas, ["Wallpaper creator workflow mock"](https://claude.ai/artifact/XyUyNGwgK3wjQ8eRa1g3XH), taken at canvas version `1797266225-f08c` on 2026-12-14. It's the reference for building the screens in M2 and M3: layout, colours, type, spacing and copy.

| # | Screen | File |
| --- | --- | --- |
| 1 | First run: choose a workspace (superseded: the app has no chooser, and this is the Library's first-run state; see design.md, "Web app") | [`Main.dc.html`](Main.dc.html) |
| 2 | Library: page with a sources table (2B) | [`LibraryPage.dc.html`](LibraryPage.dc.html) |
| 3 | Tile job running: page with a side panel (3A) | [`TileSplit2.dc.html`](TileSplit2.dc.html) |
| 4 | Tour editor (v2) | [`EditorV2.dc.html`](EditorV2.dc.html) |
| 5 | Review frames | [`Review.dc.html`](Review.dc.html) |
| 6 | Export: dialog over review (6B) | [`ExportOverlay.dc.html`](ExportOverlay.dc.html) |

## Reading these files

They're Claude Design component files (`.dc.html`): plain HTML with inline styles, plus a small `DCLogic` class for mock state. They load the canvas runtime (`./support.js`), which isn't in this repo, so they don't render on their own. Open the canvas link to see them working, or read the markup for exact values.

- `{{name}}` holes and `<sc-if>` / `<sc-for>` blocks are mock state from the logic class at the bottom of each file.
- `[SIZE]`, `[TIME]`, `[PIXELS]` and similar are placeholders for real figures.
- Copy here isn't final: user-facing text in the app comes from `locales/en.json`.

## Keeping it current

The canvas stays the place to change the design until the design system pass (#15). After design changes land there, refresh this folder in the same PR that records the decision in [`docs/design.md`](../../design.md), and update the version above. Alternates and older screens stay on the canvas's Archive page and aren't copied here.
