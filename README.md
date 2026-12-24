# wallpaper-tour

Turn one extremely large image into a macOS dynamic wallpaper "tour": a sequence of crops, each shown at a set hour of the day. You pick the crops on a deep-zoom view; the tool exports full-quality PNGs plus a `wallpapper.json`, and [wallpapper](https://github.com/mczachurski/wallpapper) builds the `.heic`.

Designed around the NASA Roman Space Telescope first images, but any large image works. Runs locally on your Mac.

> **Status:** early development. See the [milestones](https://github.com/pans-library/wallpaper-tour/milestones) and [design doc](docs/design.md).

## Quickstart

_The full walkthrough comes in M4._ For now:

1. Put a source image under `workspace/sources/`, for example the Orion Nebula TIFF from [examples/](examples/README.md) at `workspace/sources/orion-nebula/Full-Res-For-Print.tif`. The workspace is `workspace/` in the checkout; [Settings](#settings) says how to use another folder.
2. Run the setup script. It checks Node, installs dependencies, checks the workspace and free disk space, and builds the source's tile cache with progress shown:

   ```bash
   scripts/setup
   ```

3. Start the app:

   ```bash
   npm run build && npm start   # http://127.0.0.1:4317
   ```

`npm run doctor` re-checks everything at any time: versions, free disk space, tile caches that are out of date or half-written, and tours that don't open. Folders left half-written by jobs that didn't finish are removed when the app starts, and `npm run doctor -- --fix` removes them too; a tile cache or export a stopped rebuild had moved aside is put back instead. `npm run tile -- --list` shows each tile cache.

## Settings

All optional. Set one for a single run with its environment variable (`PORT=5000 npm start`), or keep it in a `config.json` at the top of the checkout, which git ignores:

```json
{
  "workspace": "~/Pictures/tours",
  "port": 4317,
  "disconnectTimeout": 10
}
```

| In `config.json`    | Variable             | Default                      | What it sets                                                                                                                                           |
| ------------------- | -------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `workspace`         | `WORKSPACE`          | `workspace/` in the checkout | The folder that holds sources, tile caches, tours and exports. A relative path starts from `config.json`, or for the variable from the current folder. |
| `port`              | `PORT`               | `4317`                       | The port the app is served on, from 1 to 65535.                                                                                                        |
| `disconnectTimeout` | `DISCONNECT_TIMEOUT` | `10`                         | Seconds without an answer before a page says it is disconnected from the server, from 1 to 3600.                                                       |

A variable wins over the file. Restart the app after a change. With a value it can't use, or a name it doesn't know, the app says which and doesn't start.

## Requirements

- [Node.js](https://nodejs.org/en/download) 26 or later (see `.nvmrc`). `scripts/setup` and `npm run doctor` check the version.
- Only for building the HEIC: macOS and [wallpapper](https://github.com/mczachurski/wallpapper#build-and-install). `npm run doctor` says whether it's installed.

## Sizing

Measured tile build figures (filled in by the tiling benchmark):

| Source                | Scale | Tile build time | Cache size | Files | Peak memory |
| --------------------- | ----- | --------------- | ---------- | ----- | ----------- |
| Carina Nebula Complex | 100%  |                 |            |       |             |

## Image credits

NASA images are not hosted here; download sources from their NASA asset pages. Credit each image as its page asks (usually "NASA, STScI, Caltech/IPAC"). This project is not endorsed by NASA.

## References

- [OpenSeadragon](https://openseadragon.github.io/) — deep-zoom viewer
- [sharp](https://sharp.pixelplumbing.com/) and [libvips](https://www.libvips.org/) — tiling and cropping
- [wallpapper](https://github.com/mczachurski/wallpapper) — builds the HEIC on macOS

**AI usage:** this project was designed and built with help from Claude, Anthropic's AI assistant. The linked projects, not this project's own explanations, are the authority when it comes to descriptions of their functionality.

## License

MIT. Third-party notices are in [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
