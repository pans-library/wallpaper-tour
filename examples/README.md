# Example tours

Each folder holds a `tour.json` for a public source image. The images are not in this repository: NASA images are linked, never rehosted. Download the source and put it where `source.path` says, relative to your workspace folder.

The workspace is `workspace/` in the checkout unless `WORKSPACE` says otherwise, so the Orion TIFF goes at `workspace/sources/orion-nebula/Full-Res-For-Print.tif`. Git ignores `workspace/` and image files under `examples/`, so sources can't be committed by accident.

## Orion Nebula (`orion-nebula/`)

Eight 5K frames (5120 × 2880) spread across the Nancy Grace Roman Space Telescope's Orion Nebula mosaic, from north to south; `frame_5`, on the bright core, is the primary frame. Labels are placeholders (`frame_1` to `frame_8`), not feature names. Every frame is at scale 1.1 or above, so nothing is enlarged.

- Source: [science.nasa.gov/asset/roman/orion-nebula](https://science.nasa.gov/asset/roman/orion-nebula/), released December 7, 2026.
- Credit: Image: NASA, STScI, Caltech/IPAC; Image Processing: Joseph DePasquale (STScI), Robert Hurt (Caltech/IPAC), Alyssa Pagan (STScI), Dario Fadda (STScI), Maxime Rizzo (NASA-GSFC)

![The eight frames of the Orion Nebula tour, frame_1 to frame_8, two per row](orion-nebula/contact-sheet.jpg)

_Image: NASA, STScI, Caltech/IPAC; Image Processing: Joseph DePasquale (STScI), Robert Hurt (Caltech/IPAC), Alyssa Pagan (STScI), Dario Fadda (STScI), Maxime Rizzo (NASA-GSFC)_

The contact sheet is reduced to 640 px per frame and was made from a real export with `node scripts/contact-sheet.ts <export-folder> examples/orion-nebula/contact-sheet.jpg`. The full-size frames and HEIC are never committed.

The tour is drawn on the **Full Res (For Print)** TIFF, the file its `sha256` matches. The **100%** JPEG has the same pixel size, so the same rectangles work on it, but its checksum differs.

| Download                   | Pixels        | Bytes         | SHA-256                                                            |
| -------------------------- | ------------- | ------------- | ------------------------------------------------------------------ |
| Full Res (For Print), TIFF | 55320 × 57844 | 5,021,126,673 | `3d3ca872e310bd2211ed93c1dcc70946b008c62f9c54732e0f2568a814d8a9f9` |
| 100%, JPEG                 | 55320 × 57844 | 197,178,216   | `4f3656acf4ef44a7868d1a36b2325053617fb6351c99c705efe8b7c4730b5280` |

Checksums were measured on the files downloaded 2026-12-14. Check yours with `shasum -a 256 <file>`.

> [!WARNING]
> Don't open the full-resolution files in Preview: at 3.2 gigapixels it runs out of memory.
