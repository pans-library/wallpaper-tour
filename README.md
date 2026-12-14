# wallpaper-tour

Turn one extremely large image into a macOS dynamic wallpaper "tour": a sequence of crops, each shown at a set hour of the day. You pick the crops on a deep-zoom view; the tool exports full-quality PNGs plus a `wallpapper.json`, and [wallpapper](https://github.com/mczachurski/wallpapper) builds the `.heic`.

Designed around the NASA Roman Space Telescope first images, but any large image works. Runs locally on your Mac.

> **Status:** early development. See the [milestones](https://github.com/pans-library/wallpaper-tour/milestones) and [design doc](docs/design.md).

## Quickstart

_Coming in M4._ Development for now:

```bash
npm ci
npm run build
npm start   # http://127.0.0.1:4317
```

The server works in `workspace/` in the checkout; set `WORKSPACE=/some/folder` to use another. Put source images under its `sources/` folder.

Requires Node 26 (see `.nvmrc`). Building the HEIC needs macOS and wallpapper.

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
