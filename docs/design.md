# Roman Wallpaper Creator design doc

> **Migrated** from the Claude Doc "Roman Wallpaper Creator design doc" on 2026-12-14. This file is now the source of truth.
>
> **Laptop-only decision (2026-12-14):** v1 runs natively on the Mac (`npm start`, 127.0.0.1). It supersedes the Docker run mode, HTTPS / remote access, hosted wrapper and "Handoff to the homelab manager" sections below, which are kept for history. Those ideas live in the *Parked: containerization & expansions* milestone. Planning lives in GitHub milestones and issues; PRs are reviewed on GitHub.

Dec 13, 2026 · George Herde

## Summary

We're building a local tool that turns one very large image into a macOS dynamic wallpaper "tour": a sequence of crops, each shown at a set hour of the day. The user picks the crops on a deep-zoom view of the image. The tool exports the cropped PNGs plus a JSON file, and [wallpapper](https://github.com/mczachurski/wallpapper) turns those into the `.heic` that macOS uses.

The NASA Roman Space Telescope [first images](https://science.nasa.gov/mission/roman-space-telescope/first-images/) (December 2026) are what it's designed around. The Carina Nebula mosaic is about a billion pixels, which is enough for dozens of sharp 5K crops. Any large image should work.

The tool fills a gap next to Equinox: Equinox assembles wallpapers from finished images, and this tool makes those images from one huge source.

## Status and next session

Design is in progress; no code has been written. The screens live on the [workflow mock canvas](https://claude.ai/artifact/XyUyNGwgK3wjQ8eRa1g3XH), which has two pages: Workflow and Archive.

**Settled so far:** Option A architecture (local server, job runner, browser UI), the workspace folder, every image going through the tile job, the v2 editor (full-bleed image, solid islands, tool bar, minimap top right, filmstrip with Present and Review), option B metadata label on frame click, the Library as a page with a sources table (2B), the tile job as a page with a side panel (3A), export as a dialog over review (6B), the review storyboard with Stills only as the default, dark theme with a blue accent kept apart from the frame palette, MIT licence, no rehosting of NASA images, and the 24-frame figure as unverified guidance.

**Pick up next time:**

- [x] Library: 2B, a page with a sources table (picked 2026-12-14).
- [x] Tile job: 3A, a page with a side panel, chosen to keep the app's own machine use low while tiling runs.
- [x] Export: 6B, a dialog over review; no extra page.
- [x] Move the picks into the Workflow page, and archive the rest.
- [ ] Run a Claude in Chrome pass on the canvas at several window sizes.
- [ ] Then the design system pass.

## Goals and non-goals

Version 1 is finished when a user can go from a raw NASA image to a valid wallpapper input folder without leaving the tool.

**Goals**

- Open and smoothly browse images up to about a billion pixels.
- Pick the output size, and keep every frame at that aspect ratio.
- Place frames by panning and zooming a selection box; add, remove and reorder them.
- Show each frame's scale, and warn when a crop would have to be enlarged.
- Save and reopen a tour from a tour.json file, with work in progress surviving a page refresh.
- Export full-quality PNG crops plus `wallpapper.json` in time-of-day mode.

**Non-goals for v1**

- Building the `.heic`. wallpapper does that, on macOS.
- Solar (sun position) and light/dark appearance modes.
- Setting or scheduling the desktop picture.
- Downloading NASA images inside the app. The user supplies the source file.
- Packaging as a signed, standalone Mac app.

## Data contract

There are two files. The project file (`tour.json`) is ours and is the source of truth. `wallpapper.json` is generated from it on export, in the format wallpapper expects. Whatever the UI ends up as (browser, Electron or native), these two files stay the same.

### Project file: `tour.json`

```json
{
  "schemaVersion": 1,
  "name": "Orion tour",
  "source": {
    "path": "sources/orion-nebula.tif",
    "width": 40000,
    "height": 25000,
    "sha256": "…",
    "credit": "NASA, STScI, Caltech/IPAC",
    "url": "https://science.nasa.gov/asset/roman/orion-nebula/"
  },
  "output": { "width": 5120, "height": 2880, "format": "png" },
  "mode": "time",
  "frames": [
    {
      "id": "f01",
      "label": "frame_1",
      "rect": { "x": 12000, "y": 8000, "w": 6400, "h": 3600 },
      "time": "06:00:00",
      "isPrimary": true
    }
  ]
}
```

(The `width` and `height` above are placeholders; the real Orion source is 55320 × 57844, see `examples/orion-nebula/`. Frame labels in examples and fixtures are always placeholders like `frame_1`: names only matter in the tour interface, and a made-up name could be mistaken for a real feature name.)

Rules:

- `rect` is in source-image pixels, so the same tour can be exported at any output size.
- `rect.h` should equal `rect.w × output.height / output.width`. The UI keeps new frames to it. A frame more than 1 px off gets a warning, not a block: changing the output size can put every frame off-ratio at once, and stills exports don't mind. In a dynamic wallpaper an off-ratio frame may be stretched to fit.
- The order of `frames` is the tour order. Frame ids never change once created, so reordering doesn't change file names.
- `isPrimary: true` marks the still macOS shows before the schedule takes over. Only a dynamic wallpaper uses it, so it's optional: with no frame marked, the first one is primary, and nothing is written until the user picks another. If a file edited by hand marks several, the first of them counts (decided 2026-12-23).
- A tour can be saved while it's being built: with no frames yet. That rule is checked in `rules.ts` rather than the schema, and it blocks export, not saving (decided 2026-12-14).
- Scale = `rect.w / output.width` source pixels per output pixel. Below 1.0, the crop is being enlarged, so the UI warns.
- `source.sha256` is optional. Example tours include it so users can verify they have the exact source. Other tours match their source by pixel size and file size (`source.fileSize`, in bytes).
- A frame's `rect` lies inside the source image. Frame ids are file-name safe (letters, digits, `-` and `_`), since each frame exports as `<id>.png`.
- [`schema/tour.schema.json`](../schema/tour.schema.json) is the contract. The rules above that a schema can't express live in `src/shared/tour/rules.ts`; the UI and the server use the same validator.

### Export: `wallpapper.json` + frames

Export writes a folder:

```
export/carina-tour/
  f01.png
  f02.png
  …
  wallpapper.json
  CREDITS.txt
  export.json
```

`wallpapper.json` uses wallpapper's time format, in tour order:

```json
[
  { "fileName": "f01.png", "isPrimary": true,  "isForLight": false, "isForDark": false, "time": "06:00:00" },
  { "fileName": "f02.png", "isPrimary": false, "isForLight": false, "isForDark": false, "time": "07:00:00" }
]
```

Then the user runs wallpapper on their Mac: `wallpapper -i wallpapper.json -o carina-tour.heic`. Image paths resolve relative to the JSON file. `-q` sets HEIC quality (default 1.0). wallpapper holds every frame in memory while building, about 180 MB per 5K frame. See [docs/research/wallpapper.md](research/wallpapper.md).

The export job crops each frame from the original source, never from the tiles, resizes it to the output size and writes it as `exports/<tour>/<id>.png`. Each PNG carries the source credit in its metadata (XMP `dc:rights` and EXIF Copyright). The folder is written to a temporary name and renamed into place, so an export folder is always complete. libvips decodes a striped TIFF from the top for every crop, so a crop near the bottom of a tall source reads nearly the whole file (28 s at row 50,000 of the Orion TIFF). Crops therefore run four at a time, deepest first: the eight-frame Orion export takes 40 s instead of about 130 s.

### Time assignment

wallpapper's README says only the hour of each `time` really matters. So by default the tool spreads frames evenly across the day, starting at 00:00, and rounds each to the hour. Times set by hand can use minutes, since wallpapper 1.9.0 stores transitions to the minute and drops seconds (see [docs/research/wallpapper.md](research/wallpapper.md)); `tour.json` writes every time as `HH:MM:00`. A frame with no `time` gets its spread time on export, so a tour that never had times set still exports as an even spread. Every tour is in time mode: "Stills only" on the review page is a view, not a different file. If two frames land in the same hour, the tool shows a warning, not a block. The user can dismiss it, or set times by hand. If macOS changes frames at most once an hour, a tour gains little beyond 24 frames. That behaviour is unverified (see research questions), so 24 is guidance shown in a warning, not a limit the tool enforces. More are allowed, but macOS may not show them all.

### Output size estimates

The tool tells the user how much disk space each step will take before it runs, and updates the numbers as real files are written.

| Output | How it's estimated |
| --- | --- |
| Tile cache | Source pixels × 4/3 (the pyramid's extra levels) × an average bytes-per-pixel for compressed tiles. Updated from the real cache size after the first build. |
| Exported frames | Output pixels × frame count × a bytes-per-pixel figure for the chosen format. After the first frame is written, the tool uses its real size to re-estimate the rest. |
| Finished HEIC | Frame count × an average size per frame, starting from our measured build: 12.9 MB per 5K frame at wallpapper's default quality (see [docs/research/wallpapper.md](research/wallpapper.md)). Apple's Mojave HEIC (16 frames, 114 MB, about 7 MB per frame) is the comparison point. Replaced by real builds as they happen. |

The bytes-per-pixel starting figures come from the research questions below and get replaced with measured values as the tool is used.

For the NASA sources, the tile cache numbers are measured rather than estimated. A benchmark (see research questions) tiles each source at several sizes and records build time and cache size, and the app ships those figures. The formula is only used for images a user brings themselves.

## Architecture

Version 1 is a small local Node server plus a page in the user's normal browser. Electron is deferred: it would wrap the same code later without changing the data contract.

```mermaid
---
title: Heavy work runs in short-lived jobs; the server only serves files
---
flowchart LR
  subgraph Browser
    V[OpenSeadragon viewer<br/><small>loads only visible tiles</small>]
    E[Tour editor<br/><small>frames, order, progress</small>]
  end
  subgraph Server[Local Node server]
    S[Static files + API<br/><small>serves tiles, saves tours</small>]
    J[Job runner<br/><small>one job at a time</small>]
  end
  subgraph Disk[Project folder]
    C[Source + tile cache]
    T[tour.json<br/><small>the data contract</small>]
  end
  subgraph Jobs[Jobs: child processes that exit when done]
    TJ[Tile job - sharp]
    EJ[Export job - sharp]
  end
  Browser <-- HTTP / progress --> Server
  Server <-- files --> Disk
  J -- starts --> Jobs
  Jobs <-- read, write --> Disk
  EJ -- writes --> X[Export folder<br/><small>PNGs + wallpapper.json</small>]
  X --> W[wallpapper on the Mac<br/><small>builds the .heic</small>]
  W --> M[macOS wallpaper<br/><small>a new frame each hour</small>]
```

The browser draws the UI and only ever loads tiles. The server does all the pixel work with sharp (libvips), which streams the huge file instead of loading it into memory.

The server itself never does heavy pixel work. Tiling and export run as jobs: the server's job runner starts each one as a child process, which uses sharp, reports progress and exits when done. The tile job writes the pyramid to disk once: a `.dzi` description file plus a folder of JPEG tiles, one subfolder per zoom level. From then on the server serves those as plain files with an ETag, and OpenSeadragon requests each tile by URL as the user pans and zooms. A rebuild swaps the new cache in with two renames, the old folder aside and the new one in; the tile route opens each file before sending it and, between the renames, takes it from the folder moved aside, so a viewer open during a rebuild never gets a missing tile. The export job crops full-quality frames from the original.

### Job runner and the user workflow

The job runner starts each tile or export job as a child process running the same code as the `tile` and `export` commands. It streams the job's progress to the browser over server-sent events. One job runs at a time, and each process exits when finished, freeing its memory.

1. The user opens the app.
2. The server works in one workspace folder, a setting read when it starts (see Settings below). Without it, the workspace is `workspace/` in the checkout, which git ignores. The app stores nothing between runs (decided 2026-12-14). The app opens on the Library, which lists the source images inside the workspace. A browser can't pass a file path to the server, and uploading a multi-GB file to your own machine would be wasteful.

   The server creates four fixed subfolders: `sources/` (the Library lists images at any depth here, so `source.path` reads like `sources/orion-nebula/Full-Res-For-Print.tif`; a large image can be a link to a file elsewhere, but links to folders aren't followed, so the Library never walks outside `sources/`: decided 2026-12-14), `tiles/` (one cache per source, see below), `tours/<name>/tour.json` and `exports/<name>/`.
3. The user picks an image.
4. If the image has no tile cache, the job runner starts a tile job. Every image takes this path, whatever its size.
5. The app shows a progress bar and an estimated time remaining. The tile job screen stays light so the machine's CPU and memory go to the job: a static page with no image preview or animation, and progress updates throttled to about once a second.
6. When the tiles are ready, the app opens the image in the tour editor on its own.
7. The user adds frames in the editor. Each new frame gets a thumbnail and goes at the end of the filmstrip.
8. The user clicks "Review frames". The editor closes, freeing the viewer's memory, and the storyboard page opens: reorder, name, primary frame and timing.
9. The user clicks "Export". The job runner starts an export job from `tour.json`.
10. The app shows a progress bar, then opens the export folder.

### Settings

A few things can be set: the workspace, the port and the disconnected timeout. The [README](../README.md#settings) lists them with their defaults. `src/shared/settings.ts` is the only place they are read, so the server, the jobs and the commands always agree (decided 2026-12-24):

- **Where from:** the environment variable, else an optional `config.json` at the top of the checkout, else the default. Variables come first so that a single run, a test or `npm run review` can differ without touching the file. The file can't live in the workspace, because it says where the workspace is.
- **The workspace is a full path**, in both places, so it means the same folder wherever it's read. A relative path or `~` in the file is refused.
- **Only people write the file.** The app reads it when it starts and never changes it, so it still stores nothing between runs. It is plain JSON, like the tours.
- **Mistakes stop the start.** A bad value, or a name that isn't a setting, is reported with where it was found, and nothing runs. Guessing could mean working in the wrong folder.
- **Development settings** (`WT_DEV`, and `WT_PROGRESS_MS` from the server to its jobs) are read in the same place but only from the environment.

### Browser vs Electron

|  | Local server + browser | Electron |
| --- | --- | --- |
| Runs sharp (native image library) | Yes, in the server | Yes, in the main process |
| File access | Server reads and writes the project folder directly | Native file dialogs and drag-and-drop with real paths |
| Setup | `npm start`, then open `localhost` | Double-click an app |
| Size and upkeep | Small; just Node | About 150 MB per build, plus Chromium updates |
| Mac app feel (dock icon, menus) | No | Yes |

A plain browser page can't run sharp, and Chrome's file access API is limited. Pairing the page with a local server fixes both, and it's the quickest to build and debug. Electron's real advantages are packaging and native polish, which can wait. Because the UI talks to the server over HTTP, an Electron shell can later start the same server and load the same page.

### Running it: native or Docker

The server can run natively (`npm start`) or in Docker, so users don't have to install Node. Both are supported, and the benchmark decides which one the README recommends.

- **How Docker works here:** the container runs the Node server and sharp. The project folder on the Mac (sources, `tour.json`, exports) is mounted into it, and the UI is served on `localhost`. sharp has prebuilt Linux binaries for both Intel and Apple silicon.
- **No limit on images processed:** Docker Hub's rate limits only apply to pulling container images, which happens once. Processing image files inside a container isn't limited.
- **Slow file access on macOS:** Docker on a Mac runs inside a Linux virtual machine, and files shared from the Mac are slower to read and write. The tile cache is tens of thousands of small files, so it goes in a Docker volume inside the VM. Sources, tours and exports stay on the shared folder.
- **Memory:** Docker Desktop caps the VM's memory. libvips streams images rather than loading them whole, so this should be fine, but the benchmark checks it.
- **wallpapper still runs on the Mac.** It only works on macOS, so it can't go in the container.

### Tile cache as a separate build step

Tiling is its own command, separate from running the app. Each source is tiled once, and its cache is a static asset any project or tour can reuse.

How a tile build runs: libvips reads the source in horizontal strips rather than loading it whole. It cuts the full-resolution level into 512-pixel JPEG tiles, then halves the image again and again, cutting each smaller level into tiles, until the whole image fits in one tile. It finishes by writing the `.dzi` file that describes the levels.

Tiles are 512 px rather than sharp's default of 256 (decided 2026-12-14, before any release). In OpenSeadragon on the Orion source, a screen needed 66 tile requests instead of 231, each zoom step loaded about 3.5 times faster, and panning was smoother. The cache was a quarter of the files, about the same size, and built 25% faster. JPEG quality stays at 80 with no overlap: quality 90 with an overlap of 1 doubled the disk size with no visible speed difference. A cache built with other settings is marked stale. It still works, and the app offers a rebuild. A Playwright test (`tests/e2e/tile-perf.spec.ts`) keeps checking that the chosen size needs far fewer requests per screen and loads faster than 256 px. The tile job is a child process that exits when the cache is done, so tiling uses no memory once the cache exists. Day to day, the app only serves tiles as plain files, which takes little memory.

- **One command, two ways to run it:** `npm run tile -- <source>` natively, or `docker compose run --rm app tile <source>`. Both run the same code. In the app, the job runner starts the same code as a child process whenever a source has no cache, both natively and in Docker. The command is for building caches ahead of time or in a script.
- **Keyed by source, cheaply:** each cache lives at `tiles/<source name>-<width>x<height>/` and holds `image.dzi`, the `image_files/` tile folders and a `manifest.json`. The manifest records the source's path, file size, modification time and pixel size, plus the tile settings, the sharp and libvips versions, and the build's time, size, file count and peak memory. In normal use nothing is hashed: the app compares pixel size and file size, which is instant, to confirm a tour and its cache still match the source, and warns if they don't. The exporter reads frame positions from `tour.json` and crops the original, never the tiles.
- **Hashes are opt-in:** the export dialog has a "Record fingerprints" checkbox, off by default and always on for example tours. When it's checked, the exporter hashes the source and each frame (SHA-256) and writes the hashes to tour.json, to an export.json manifest in the export folder, and to each PNG's metadata. Anyone can then confirm a tour's input and outputs, for example a user or CI checking an example. Whether the hashes can also go inside the finished HEIC is a research question, since wallpapper writes that file's metadata. `tile --verify` computes the hash on request.
  - A frame's hash covers its pixels, not its PNG file: SHA-256 of the image as 8-bit RGB, row by row, with no header (decided 2026-12-14). A file can't contain its own file hash, but it can contain its pixel hash, and PNG encoder differences don't change it. export.json also lists each PNG file's hash. export.json is written on every export, with the hashes only when fingerprints are on.
- **Docker is one container.** The app, its job runner and the child jobs all run in one container, with the tiles folder mounted read-write. Jobs exit when they finish, so the container's memory limit only has to cover the peak of a tile build. Between jobs the app is a light file server.
- **Cache management:** the cache panel and a `tile --list` / `tile --prune` command read the manifests to show each cache's size and to clear caches that no tour uses.

Costs of this design, and how each is handled:

- **An extra step:** users have to tile before they can edit, so first use is slower to set up. Mitigation: the app finds missing caches and starts a tile job itself, showing progress and time remaining. The setup script and README quickstart take new users through their first tile build (see Documentation and setup).
- **Hashing is slow for huge files:** avoided. Normal use matches sources by pixel size and file size, and only example verification computes a SHA-256, on request.
- **Stale caches:** a change to tile settings or the sharp/libvips version can leave old caches out of step. Mitigation: the manifest records both, and the app offers a rebuild when they don't match.
- **Half-finished caches:** the app could read a cache while the tiler is still writing it. Mitigation: the tiler writes to a temporary folder and renames it into place when done. Only a folder with a finished manifest counts as a cache.
- **Hidden disk usage in Docker:** a named volume lives inside Docker Desktop's VM. It isn't visible in Finder, and the VM's disk image doesn't always shrink after files are deleted. Mitigation: `tile --list` / `--prune` report and clear usage, and the README explains reclaiming space in Docker Desktop. Users who want caches visible can bind-mount a folder instead and accept slower writes.
- **Small images:** a phone panorama tiles in seconds. It still goes through the same path as every image, with no size threshold or special case: "Open" starts the tile job, and the editor opens on its own when the tiles are ready.

The benchmark's results go in a sizing table in the README. These are the columns, to be filled with measured values:

| Source | Scale | Run mode | Tile build time | Cache size | Files | Peak memory | Suggested Docker memory limit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Carina Nebula Complex | 100% | Native |  |  |  |  | n/a |
| Carina Nebula Complex | 100% | Docker |  |  |  |  |  |

### HTTPS

By default the server listens on `127.0.0.1` only, over plain HTTP. Browsers treat `localhost` as a secure context, so every browser API the UI needs works without a certificate. HTTPS only matters if the UI is opened from another machine (for example, served from a homelab box). The options:

- **mkcert:** creates a locally trusted certificate for `localhost` or a LAN hostname, which the server loads directly. Good for local development.
- **Caddy in front:** a reverse proxy that handles TLS itself, using its own local certificate authority on a LAN or a public certificate on a real domain. This is the easy option in Docker Compose.
- **Tailscale Serve:** if the box is on a tailnet, `tailscale serve` gives the server a valid HTTPS address on the tailnet, with no ports opened to the internet.

The server never binds to `0.0.0.0` unless the user turns that on, and remote use always goes through one of the options above.

## Version 1 features

The workflow goes in a straight line: import, set the output size, place frames, order and time them, export.

1. **Import a source image.** The user picks a file, and the server cuts it into a deep-zoom tile pyramid (DZI) once. A progress bar shows while it runs. Tiles are cached next to the project, so reopening is instant. A cache panel shows each source's cache size, and can rebuild or clear a cache. Clearing never touches the source image or the tour.
2. **Pick the output size.** Presets: 5K (5120 × 2880), 4K (3840 × 2160), 16" MacBook Pro (3456 × 2234), 14" MacBook Pro (3024 × 1964), 1440p (2560 × 1440) and 1080p (1920 × 1080); the last two were added 2026-12-14. A custom width and height are also allowed. Changing the size later reshapes every frame around its centre.
3. **Place frames.** A selection box with a locked aspect ratio sits over the OpenSeadragon viewer. The user drags to move it and scrolls or drags a corner to resize it, then clicks "Add frame". Existing frames show as numbered outlines on the image, and clicking one selects it.
4. **Check the scale.** Each frame shows source pixels per output pixel, and how much of the full image it covers. A frame below 1.0 gets a warning badge, because it would be enlarged and look soft.
5. **Order and time.** A filmstrip along the bottom shows each frame as a thumbnail, in tour order. The user drags to reorder, renames, marks the primary frame and deletes frames. Times are filled in evenly by default and can be edited, with a warning when two frames share an hour.
6. **Preview.** A slideshow plays the tour with crossfades, so the user can see the transitions before building the HEIC.
7. **Save and open.** `tour.json` saves to disk automatically. The editor's current state (selected frame, viewer position, unsaved edits) is also kept in localStorage, so a page refresh never loses work. Users can open or import any tour.json file directly, and recent projects are listed on start.

   Each tour lives at `tours/<name>/tour.json`, where the folder name comes from the tour's name when it's created and doesn't change on rename. Every save is checked against the schema, and a file that fails it is never written. Each save also names the version of the file it was edited from. If the file has changed since, for example because another tab saved it, the save is refused and the current file comes back so the user can choose (decided 2026-12-14). Saves replace the file in one step, so a crash never leaves half a file.
8. **Export.** The server crops each frame from the original at full quality, resizes it to the output size and writes the PNGs (with the estimated total size shown before export starts) and `wallpapper.json`. Progress is shown per frame.

### Web app

Decided 2026-12-14, when M2 started:

- **Plain TypeScript and the DOM, no UI framework.** Each screen is a function that draws into the page and is torn down through an `AbortSignal` when the user leaves it. This adds no dependency and suits OpenSeadragon's imperative API. Elements are built with a small helper (`h.div(…)`) whose tag is a property name, so the lint rule against hard-coded text still checks every text child.
- **Hash routing** (`#/`, `#/tile/<source>`, `#/tours/<name>`, `…/review`, `…/export`). The server only serves `index.html`, and every screen survives a reload.
- **No workspace chooser.** The workspace is set only by the `workspace` setting (see Job runner and the user workflow), so screen 1 of the canvas becomes the Library's first-run state. When `sources/` is empty, the Library says where the workspace is, what goes in `sources/` and how to start with a different folder.
- **Provisional tokens.** Colours, type and spacing come from the canvas as CSS variables in `src/web/tokens.css`, with system fonts rather than a web font request. The frame palette grows from the canvas's three colours to eight, leaving a gap around the accent blue and the warning amber. The design system pass reviews and adjusts them.
- **New tour.** "New tour" in the Library, or the editor opening after a tile job, creates the tour straight away, named after the source with 5K output. The name and size can be changed in the editor. The tour's folder name comes from that first name.

- **Lost contact.** When the page can't reach the server for 10 s, one notice shared by every screen says "Disconnected from the server", with the address to check, a sign that it is trying again and a "Try now" button, so nobody refreshes a page that still works. It clears by itself. Editing goes on meanwhile, and a save that failed is tried again until it works. The page asks `/api/health` every few seconds, and a job's event stream carries a heartbeat, so a quiet job isn't taken for a lost one. The `disconnectTimeout` setting changes the 10 s (decided 2026-12-23).

### Editor layout

The editor is for taking high-quality frames. Timing waits until export, and a user can stop at stills without ever making a HEIC. The image fills the whole screen, edge to edge, and every control is a small, solid, fixed element with a minimal border: the floating islands of mock 4A, with 4B's out-of-the-way placement and 4C's title and tool bar. Panels can't be hidden. The canvas's "Editor alternates" page holds the three mocks this direction comes from.

- **Title, top centre (from 4C):** tour name, output size and the image credit, which moves up beside the name.
- **Minimap, top right:** the whole image, the current view and every frame as a marker. Kept off the bottom so the screen isn't bottom-heavy.
- **Tools (from 4C):** Pan only moves the view around the tiles. Add Frame clicks and drags a box to make a new frame, with the aspect ratio always locked to the output size, since frames that don't match it get a warning on review. There is no unlock; holding Shift draws or resizes the frame from its centre. Hovering an existing frame shows a pointer cursor meaning "click to select", whatever tool is active. Hover doesn't react mid-drag, so a new frame or a pan can cross an existing frame. Edge panning is on by default.
- **Clicking a frame:** a few actions such as zoom to fit, nudge and info (coordinates, scale), plus an optional name; frames start as numbers. Shown as a minimal metadata label (option B): coordinates, source size and scale along the frame's edge, with small icon actions above it. No primary flag or timing here: those belong to the review step.
- **Filmstrip, bottom:** ordered thumbnails, no timeline. A new frame goes at the end. Click a thumbnail to pan and zoom so that frame fills about 80% of the window, the same way every time; drag thumbnails to reorder. "Present" (pans and zooms through the frames in order, like a slideshow) and "Review frames" sit at the strip's end.
- **Frame colours:** each frame gets its own colour from a fixed sequential palette that matches the UI, the same on the image, the filmstrip and the minimap, so you can find a frame at a glance. Not user-chosen, since frames never appear in the export. Adaptive colours could replace the fixed palette later.
- **Look:** dark only, solid panels with no blur (cheap to draw, and they keep the focus on the image). Small dark elements with edge lines, in the spirit of NASA constellation charts. Blue (#6EA8FE) is reserved for buttons and links, kept apart from the frame palette so frames never look like controls.
- **Mouse first, with a starter set of shortcuts:** V pan, F add frame, arrow keys nudge the selected frame by 1 source pixel (Shift for 10), `[` and `]` select the previous and next frame, Delete removes the selected frame, Esc deselects. Shortcuts never fire while typing in a field. The look-and-feel review, once OpenSeadragon is running, can change these and settles exact drag behaviour.
- **Panels:** fixed in place and always shown, so there is no per-tour or global panel layout to remember.
- **Later ideas:** a "play tour" mode that pans from frame to frame like a slideshow, possibly built as an OpenSeadragon plugin (research question below), and frame colours that adapt to each image, in the spirit of Android's adaptive icons ([reference](https://developer.android.com/develop/ui/compose/system/icon_design_adaptive), [licence](https://developer.android.com/license)). The Milky Way core is noticeably lighter than the other images, so fixed colours may not suit every source.

### Editor tools: designed now, built later

These go into the design but aren't part of the first implementation.

- **Fit whole image / zoom to 100%:** quick jumps out to the whole image and in to true detail.
- **Rule-of-thirds toggle:** guide lines drawn inside frames.
- **Undo / redo:** for creating, moving and deleting frames, with the standard shortcuts.
- **Pixel peek (frame action):** shows the selected frame at its true output resolution, to judge sharpness.
- **Duplicate (frame action):** an exact copy at the same position and size, so it can be nudged a few pixels at the same scale.

### Screen sizes

The mocks are drawn at 1280 × 800, a typical laptop window. The app targets desktop browsers from 1024 × 640 up to 4K. Below about 1024 px wide, bars wrap onto a second line instead of squeezing their buttons. Phones aren't a target.

Full-window screens (the editor, and review with the export dialog over it) fit a 1024 × 640 window without the page scrolling: their minimum height is no more than about 480 px. Anything drawn over the image, such as frame outlines and labels, is positioned relative to the image, never in fixed pixels, so it stays in place as the window grows. Both came out of the Claude in Chrome pass on the canvas (#14).

### Review and export

Export takes two steps, on the review page, which doesn't run OpenSeadragon. It works from the thumbnails alone, so the viewer's memory is freed.

1. **Review (storyboard):** every frame as a card showing its thumbnail, number or name, coordinates, scale and estimated file size. The user reorders cards, renames frames, marks the primary frame and sets timing. "Spread" assigns times evenly (24 frames recommended), and times can also be set by hand. Guidance warnings, never blocks: in Dynamic wallpaper mode, a tour with more than 24 frames gets a short note that macOS may not show every frame. A frame or export far above a standard size (for example beyond 6K output, or an estimated export of several GB) gets a note in the same style, giving the size and suggesting a smaller output. People are free to build big, but we point out the disk and time cost. "Stills only" is the default, since building a HEIC needs macOS and wallpapper. It hides timing, the primary frame and "Spread". Switching to "Dynamic wallpaper" shows them, with the first frame as the primary one until the user picks another.
2. **Finish:** "Export" opens a dialog over the review page (6B) with the frame format, the estimated size against free space, and "Record fingerprints". "Start export" runs the export job and shows its progress in the dialog, then a finished state with "Show export folder". For a dynamic wallpaper, the finished state also gives the `wallpapper` command that builds the HEIC, with full paths and a Copy button. It writes the HEIC next to the export folder (`exports/<tour>.heic`), because exporting again replaces the folder. Review stays behind the dialog and can't be edited while the job reads `tour.json`.

## Platform constraints

These are known limits from research. They shape the design.

| Constraint | What it means for the tool | Source |
| --- | --- | --- |
| Dynamic wallpapers fade between still images. They don't move | A tour is a series of dissolves. Heavily overlapping crops ghost during the fade, so the preview should show this | macOS behaviour |
| Only the hour of each `time` really counts | About 24 frames at most per time-based tour. Warn when two frames share an hour | [wallpapper README](https://github.com/mczachurski/wallpapper) |
| wallpapper documents no limit on image count, size or format | Limits have to be found by testing (see research questions) | [wallpapper README](https://github.com/mczachurski/wallpapper) |
| Apple's original Mojave dynamic wallpaper: 16 images in a 114 MB HEIC | A known safe reference point for frame count and file size | [MacRumors thread](https://forums.macrumors.com/threads/q-is-dynamic-desktop-picture-limited.2121531) |
| Browser canvases can't hold or crop a billion-pixel image (about 16–32k px per side at most) | All cropping happens on the server with sharp. The browser only ever sees tiles | Browser limits |
| Folder auto-rotate seems to have changed in macOS Tahoe | Don't rely on built-in rotation to switch between tours | [Apple Community thread](https://origin-discussions2-us-dr-prz.apple.com/thread/256166669) |
| Aerial video wallpapers (like Golden Gate) can't be added to | Out of scope. This tool only makes HEIC tours | macOS behaviour |

## Source images

Six of the seven Roman first images are stills that can be used as sources. The pixel size and format columns get filled in during the research step. Details come from NASA's [first images page](https://science.nasa.gov/mission/roman-space-telescope/first-images/).

| Image | What it is | Usable | Pixel size | Format |
| --- | --- | --- | --- | --- |
| [Carina Nebula Complex](https://science.nasa.gov/asset/roman/carina-nebula-complex/) | 1.3-billion-pixel mosaic of a star-forming region, about 2.5 million stars (per the Planetary Society) | Yes, primary target | 45680 × 28406 (100%); NASA also offers 50%, 25% and cropped versions | TIF 2.1 GB; JPG 1.24 GB at 100%, 355 MB at 50%, 103 MB at 25%. No checksums published |
| [Galactic center (Milky Way core)](https://science.nasa.gov/asset/roman/galactic-center/) | Mosaic of 28 fields of view, about 300 million stars | Yes |  |  |
| [Large Magellanic Cloud](https://science.nasa.gov/asset/roman/large-magellanic-cloud/) | All eight filters, about 28 hours of imaging, 2.5 TB of data | Yes |  |  |
| [Orion Nebula](https://science.nasa.gov/asset/roman/orion-nebula/) | Eight fields of view stitched together | Yes |  |  |
| [Fornax A](https://science.nasa.gov/asset/roman/fornax-a/) | Panoramic view of the galaxy NGC 1316 | Yes |  |  |
| [Abell 3128](https://science.nasa.gov/asset/roman/abell-3128/) | Deep field of a galaxy cluster; the only image with spectra | Yes |  |  |
| Beta Carinae | Coronagraph video of a nearby star | No: video, nothing to crop | n/a | MP4 |

Beta Carinae is listed for completeness. Its asset page link hasn't been found yet.

The Carina asset page offers the image at 100%, 50% and 25%, plus cropped versions, so the tiling benchmark can use NASA's own downsized files rather than making its own. NASA publishes no MD5 or SHA checksums for these files, so the hashes recorded in example tours are our own, computed from the file as downloaded.

## Licensing and image use

The tool's code is MIT-licensed and the repo is public. The NASA images are separate: they generally carry no US copyright, but they come with conditions from [NASA's image and media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/).

- **Credit every image.** Each source's credit line (usually "NASA, STScI, Caltech/IPAC") goes in `tour.json`, with a link to the image's page. The user adds both on the review page, or from the export dialog, which warns when a tour has no credit but never blocks the export. Export writes a `CREDITS.txt` next to the frames. The credit is also built into the app itself: it shows in the viewer whenever an image is open, in the tour preview, and in each exported PNG's metadata. Every item in examples/ carries it too: in its tour.json, in a credit line under the contact sheet and the GIF, and in its README.
- **No NASA branding.** No NASA logo or insignia in the app, the README or exported files, and nothing that suggests NASA endorses the project.
- **Check each caption.** Before using a source, check its asset page for a third-party copyright notice. If there is one, don't use that image without permission.
- **No rehosting of NASA images.** The sources already have stable homes, so the project is not a CDN for them. The repo and app never host source images, tiles or full-resolution frames. They link to the NASA asset pages, and users download sources themselves. One exception: each minor and major release attaches a sample HEIC tour as a GitHub release asset, with its credit.
- **An `examples/` folder shows what the tool makes.** One or two examples, each with its `tour.json` (the input), a reduced-size contact sheet of its frames (`scripts/contact-sheet.ts`), and a reduced-size animated GIF of the finished tour (the result). Each example carries its image credit.
- **Commercial use is out of scope.** Selling tours or the app would need a separate check of NASA's commercial-use rules first.

### AI usage disclosure

The project says plainly that it was designed and built with help from Claude, Anthropic's AI assistant, and that the linked projects, not its own explanations, are the authority. The disclosure appears in three places: the README's References section, the tile job screen's side panel, under the "How tiling works" explainer and the "Built on" links, and the foot of the Library.

The Library repeats the side panel's "Built on" links, NASA image credit and disclosure, because a small image tiles before anyone can read them there. It is a section of the page rather than a window behind a link, so it is found without looking for it (decided 2026-12-25). Both screens draw it from `src/web/components/credits.ts`.

### Third-party libraries

Image processing goes through sharp (Apache-2.0), which installs prebuilt libvips binaries (LGPL-3.0-or-later) along with other libraries under permissive and LGPL licenses. sharp loads libvips as a separate shared library, so the project's own code stays MIT.

- **Notices for every dependency, whatever its license requires.** The repo keeps a `THIRD_PARTY_NOTICES` file listing each dependency, its license and where its source lives, with the full license texts. It sits in the source repo for reference, even though npm users download dependencies directly from their publishers.
- **Generated in CI.** A license-checking step regenerates the notices file and fails the build if a dependency's license isn't on an allowed list (for example, a GPL or AGPL package).
- **Distributed builds carry the notices.** The Docker image (and any future Electron app) includes the notices file and the sharp-libvips license texts, and keeps libvips as a shared library. libvips is never linked statically.
- **Dependabot keeps it current.** Dependabot watches npm packages, the Docker base image and GitHub Actions. Every Dependabot pull request runs the license check, so notices are regenerated whenever a dependency changes.

## Research questions

Each of these needs a quick experiment on a real Mac before the tool depends on the answer.

- [ ] **How many frames can one HEIC hold, and how big can it get?** Build test tours of 16, 24, 48 and 96 frames at 5K with wallpapper. Record build time, file size, memory use while building, and whether macOS shows every frame.
- [ ] **Does a dynamic HEIC keep its schedule inside an auto-rotating folder?** Put two tour HEICs in one folder with Auto-Rotate on. Check whether each runs its own tour or only shows its primary frame. Test on the current macOS (Tahoe).
- [ ] **Do frames that share an hour show at all?** Give two frames times in the same hour and see whether macOS shows both, one, or skips ahead.
- [ ] **How bad is ghosting between overlapping frames?** Compare tours with 0%, 25% and 50% overlap between neighbours, to set a sensible overlap warning in the UI.
- [ ] **How big are the real NASA source files?** Find full-resolution downloads for Carina and the Milky Way core (Roman asset pages, or stitched deep-zoom tiles from versa.stsci.edu). Record their pixel sizes and formats, and how long sharp takes to tile them.
- [x] **Check wallpapper's command-line flags and whether it reads PNGs at 5K and up without trouble.** Done in [docs/research/wallpapper.md](research/wallpapper.md). Flags are `-i`, `-o` and `-q`. 5K and 8K PNGs read fine. Memory, about 180 MB per 5K frame, is the limit. Times keep minutes.

* [ ] **What are the realistic quality limits when cropping?** Compare output formats (PNG, JPEG, HEIC quality levels), resampling methods in sharp, and how far a crop can be enlarged before the softness is visible on a Retina display. Record bytes per pixel for each format, to feed the size estimates.
* [ ] **How big are Apple's own dynamic wallpapers?** Check the pixel size, frame count and file size of the HEICs that ship with current macOS. Mojave's was 114 MB for 16 frames. These set a target for our output.
* [ ] **What happens with smaller sources, like a phone panorama?** Find the smallest source that still gives sharp wallpaper frames. Test a fallback "slices" mode: ordered strips at the source's full height, side by side across the panorama, each scaled to the output size, so the tour pans along the image.

- [ ] **Benchmark tiling with the real NASA sources.** Tile each source at full size, 50% and 25%, both natively and in Docker. Record build time, cache size, file count and peak memory, plus utilization over the whole run: CPU, memory and disk I/O for the tile job process, and for the app and browser with the tile job screen open. The same set of scaled sources is reused for the cropping quality tests, and the results become the size and time figures the app shows and the recommendations in the README.

* [ ] **Can custom metadata go in the HEIC?** wallpapper writes the HEIC and its Apple wallpaper metadata, and offers no way to add other fields. Test whether metadata in the input PNGs survives into the HEIC. If it doesn't, test adding an XMP block afterwards (for example with exiftool) and check that macOS still reads the file as a dynamic wallpaper. Image credits would use the same mechanism.

- [ ] **Can a "play tour" be an OpenSeadragon plugin?** Look at [OpenSeadragon](https://openseadragon.github.io/)'s plugin list and plugin interface for an existing tour or animated-viewport plugin. If none exists, decide whether to build one as a separate library that pans and zooms smoothly between a list of rectangles.

* [ ] **Verify the one-frame-per-hour assumption.** The 24-frame guidance rests on a single line in wallpapper's README: its time field note says the hour matters most. The README doesn't explain why its examples give minutes and seconds, or how macOS actually switches frames. Test whether macOS honours minutes, for example by setting frames at 10:00, 10:15 and 10:30 and watching the changes, and read Apple's wallpaper metadata if it's documented anywhere. Update the warning on the review page to match.

- [ ] **Can Playwright MCP help write the tests?** Try [Playwright MCP](https://playwright.dev/docs/getting-started-mcp) with Claude for drafting and maintaining the end-to-end tests and the viewport screenshots.

## Documentation and setup

The docs and scripts are part of the product: they're how the extra tiling step, the Docker choice and the Mac-only HEIC step stay easy. Each one is written against the same commands the app uses, so the docs and the code can't drift apart.

| Deliverable | What it covers |
| --- | --- |
| README quickstart | From a fresh clone to a first tour in about five commands: choose native or Docker, download one NASA source from its asset page, tile it, open the app, export. Includes the sizing table and a References section: the projects it's built on (OpenSeadragon, sharp, libvips, wallpapper), NASA image credits, and an AI usage disclosure. |
| Setup script (`scripts/setup`) | Checks prerequisites (Node or Docker, free disk space against the estimate for the chosen source), picks the run mode, and runs the first tile build with progress shown. |
| `doctor` command | Re-checks the environment at any time: versions, Docker memory limit, cache health, stale or half-written caches, and disk usage. |
| Runbook: building the HEIC | The step on the Mac: installing wallpapper, the exact command flags, checking the result, and setting it as the wallpaper. |
| Runbook: tile caches | Building, listing, pruning and rebuilding caches. Reclaiming disk space in Docker Desktop. |
| Runbook: releases | Cutting a version, building the sample HEIC and attaching it, regenerating `THIRD_PARTY_NOTICES`. Written: [docs/runbooks/releases.md](runbooks/releases.md). The release workflow runs the checks, tags, and creates a draft GitHub release; the HEIC is attached by hand before publishing. |

CI runs the quickstart's commands against a small test image, so a change that breaks the docs fails the build.

### Testing

- **Playwright end-to-end tests in CI:** walk the main flow against the real server. Each test starts the app on its own temporary workspace (there's no in-app choice: the workspace comes from `WORKSPACE`), adds a small generated test image to `sources/`, then opens it, tiles it, adds frames, reviews and exports stills.
- **Viewport matrix:** run the flow and take screenshots at 1024 × 640, 1280 × 800, 1440 × 900, 1920 × 1080 and 2560 × 1440. Bars must wrap, not squeeze, and nothing may overflow. Tests take review screenshots at 1280 × 800 and 1024 × 640 at states they have checked; on a pull request CI uploads them as a gallery and comments a table of the ones the change touches (see CONTRIBUTING.md). They are for review, not compared against a baseline.
- **Browsers:** Chrome, Firefox and Safari are supported. Chromium runs the UI tests at every size in the matrix; Firefox and WebKit (Safari's engine, at 2× like a Retina Mac) run them once at 1280 × 800, to check behaviour matches. Screenshots come from Chromium only.
- **Behaviour checks:** output mode toggle (stills is the default), frame reordering, warnings that can be dismissed, tile and export job progress (using a fake job runner for speed), and the credit and AI disclosure present on their screens.
- **Tile performance:** `npm run e2e:tile-perf` compares 256 px tiles with today's settings in OpenSeadragon. Run it on the laptop when changing tile settings or updating OpenSeadragon or sharp, and put the numbers in the PR. CI runs it too (weekly, by hand, and on PRs that change the tile settings or the lock file), but only as a guard that the 512 px decision still holds: runners draw in software with no GPU, so their load times look worse than real and they can't measure pan smoothness (every pan frame there takes over 33 ms). Request counts are exact on both.
- **Exploratory review:** a Claude in Chrome pass on a running build, resizing the window and clicking through, to catch what scripted tests miss.

### Interface text and localization

Every piece of text a user sees is built for translation from the first screen, and every string has a tracked review status.

- **Strings live in message files, never in components.** UI text goes in `locales/en.json`, keyed by screen and purpose (for example `tileJob.explainer.body`). Components look strings up through an i18n library that supports ICU plurals and variables (FormatJS or i18next). Numbers, sizes, dates and times are formatted for the user's locale.
- **A lint rule blocks hard-coded text.** CI fails if a component contains a literal user-facing string, so nothing skips the message file.
- **A strings checklist.** `locales/strings-review.md` lists every key with its screen, its status (Draft, Reviewed, Changed since review) and who reviewed it. A CI script regenerates the list from `en.json`, adds new keys as Draft, and moves edited keys back to "Changed since review".
- **Strings that need extra care are marked.** The AI disclosure, NASA credits, licence text and warnings carry a tag in the checklist, so they're reviewed before every release.
- **Translation comes later.** Adding a language means adding `locales/<lang>.json`. The checklist then gains a column per language.

## Later iterations

These come after the creator works from start to finish.

- **Display scheduling.** A launchd job sets the desktop picture each day with one line of `osascript` (`tell application "System Events" to set picture of every desktop to …`). Example: Carina on Monday, Milky Way core on Tuesday. Each HEIC still runs its own tour through the day. The tool would write the launchd file.
- **Several tours per image.** Because the NASA images are so big, one source can hold several tours (for example, a pillars tour and a star-cluster tour of Carina). The project file would hold several frame lists, each exported as its own HEIC.
- **Electron wrapper.** Wrap the same server and UI as a desktop app. Electron starts the server, runs the same jobs, and replaces the in-app file browser with a native file dialog.
- **Solar mode.** Assign frames by sun position instead of clock time.
- **Direct HEIC export.** Write the HEIC in-process and drop the wallpapper step. This needs native macOS code, so it only makes sense if the tool moves to Electron or Swift.

* **Import from HEIC (stretch).** Open an existing dynamic wallpaper, read its frames and schedule from the embedded metadata, and turn it into an editable tour.

- **Hosted wrapper (out of scope).** A Docker Compose setup with separate app and worker services, behind cloudflared on George's NAS, so friends can use it. This would be a separate wrapper around this project, not part of it, and possibly not released publicly.

* **Library previews.** A small whole-image preview for each source, made from the tile cache the same way frame thumbnails are.

## Handoff to the homelab manager

This is a new project repo, not part of homelab: homelab only holds machine setup. The homelab manager sets up the repo with the standard settings and hands the milestones to its subsessions.

**Repo**

- New public, MIT-licensed repo under `pans-library`. The name is open; `roman-wallpaper` is a placeholder. It includes an examples/ folder (see Licensing and image use).
- Semantic versioning, starting at 0.0.1 while the tool is being built, so each milestone gets its own version tag. Each minor and major release attaches a sample HEIC as a release asset. Release assets can be up to 2 GiB each, with no limit on a release's total size, and they stay out of Git history.
- Dependency management from the start: Dependabot for npm, Docker and GitHub Actions, plus the CI license check that generates `THIRD_PARTY_NOTICES` (see Third-party libraries).
- Interface text from day one: i18n message files, the lint rule against hard-coded strings, and the strings review checklist (see Interface text and localization). A release can't ship while any tagged string is still Draft or "Changed since review".
- Stack: TypeScript, current Node LTS, Fastify for the local server, sharp for tiling and cropping, OpenSeadragon and Vite for the UI, Vitest for tests.
- A JSON Schema for `tour.json` lives in the repo and is the contract. Both the UI and the exporter validate against it.
- Development and CI can run on Linux. Only the final wallpapper → HEIC step needs a Mac.

**Milestones**

| Milestone | Scope | Done when |
| --- | --- | --- |
| M0 Contract | `tour.json` schema, example tours, the converter from `tour.json` to `wallpapper.json`, time assignment | Schema tests pass, and the converter's output matches checked-in example files |
| M1 Server | Import and tile with sharp, serve DZI tiles, save and load projects, the crop exporter | Exporting a synthetic test grid image gives crops that match the expected pixels exactly |
| M2 Viewer | OpenSeadragon viewer, output size presets, aspect-locked selector, frame outlines | A user can place, move and resize frames on a billion-pixel image without lag |
| M3 Tour editing | Frame list with drag reorder, times, primary flag, scale warnings, crossfade preview | A full tour can be built, saved, reopened and exported from the UI alone |
| M4 Mac check | George runs wallpapper on an export and sets the HEIC as his wallpaper | The tour plays on a real Mac. Results feed the research questions |

Work happens in pull requests reviewed through George's usual flow on argus.
