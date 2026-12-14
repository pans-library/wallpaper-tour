# wallpapper: command-line flags and large PNG input

Research for #22. Tested 2026-12-14 with wallpapper 1.9.0 (Homebrew, `mczachurski/wallpapper` tap) on macOS 27.2.1, Apple M2 Pro, 16 GB.

## Summary

- Build command for the runbook, run from the export folder:

  ```bash
  wallpapper -i wallpapper.json -o carina-tour.heic
  ```

  Image paths in `wallpapper.json` resolve relative to the JSON file, not the working directory, so `wallpapper -i export/carina-tour/wallpapper.json -o …` works from anywhere.

- PNGs at 5K and 8K read without trouble. Memory is the limit: wallpapper holds every frame while it builds, at about 180 MB per 5K frame.
- `time` keeps **minutes** and drops seconds. Our hour-rounding is a choice, not something wallpapper requires.
- `-q` (quality, default 1.0) is the main size knob. At 1.0, a real 5K Orion frame came to about 13 MB. At 0.9 it was about 3 MB.

## Flags

`wallpapper -h` (1.9.0):

| Flag        | Meaning                                                            |
| ----------- | ------------------------------------------------------------------ |
| `-i <json>` | Input JSON describing the wallpaper                                |
| `-o <file>` | Output file; default `output.heic` in the working directory        |
| `-q <0–1>`  | HEIC quality; default 1.0                                          |
| `-e <heic>` | Print the metadata of an existing HEIC (with `-o`, save its plist) |
| `-h`, `-v`  | Help, version. `--help` is not recognised.                         |

Exit status is 1 on errors: a missing image, or a `time` that isn't `HH:mm:ss`. The checks below printed `exit=1`.

`wallpapper-exif` builds solar or time JSON from photo EXIF. We don't need it.

## JSON format, time mode

The format the converter emits (#33), in tour order:

```json
[
  {
    "fileName": "f01.png",
    "isPrimary": true,
    "isForLight": false,
    "isForDark": false,
    "time": "00:00:00"
  }
]
```

What a build plus `wallpapper -e` showed:

| Input                                              | Result                                                                                                                         |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `time` `"10:15:00"` and `"10:30:45"`               | Stored as day fractions 0.42708 (10:15) and 0.4375 (10:30). Minutes kept, seconds dropped.                                     |
| `time` `"07:30"` or `"25:00"`                      | Rejected: `Cannot decode date string`, exit 1. It must be `HH:mm:ss`.                                                          |
| No `00:00:00` entry                                | wallpapper adds a midnight transition showing the **last** frame, so the tour wraps round. A spread from 00:00 always has one. |
| Times out of order                                 | Accepted. The metadata is sorted by time.                                                                                      |
| `isForLight` / `isForDark` omitted, or all `false` | Both appearance slots point at the primary image. Writing `false` explicitly gives the same HEIC.                              |
| No `isPrimary: true`                               | Accepted silently. The first frame becomes the primary.                                                                        |
| Two `isPrimary: true`                              | Accepted silently. The **last** one wins. That is why the exporter enforces exactly one.                                       |
| Frames of different pixel sizes                    | Accepted silently. The exporter keeps every frame at the output size.                                                          |
| `fileName` missing on disk                         | `Could not read image …`, exit 1, and no HEIC is written.                                                                      |

## Large PNG input

The test frames were synthetic (random noise, so the PNGs compress badly and the timings are worst case), 4 frames per build. `/usr/bin/time -l` gave wall time and peak memory footprint:

| Frames | Size        | `-q` | Build time | Peak memory | HEIC size |
| ------ | ----------- | ---- | ---------- | ----------- | --------- |
| 4      | 5120 × 2880 | 1.0  | 1.4 s      | 768 MB      | 109 MB    |
| 4      | 5120 × 2880 | 0.9  | 1.1 s      | 598 MB      | 35 MB     |
| 12     | 5120 × 2880 | 1.0  | 4.4 s      | 2.1 GB      | 327 MB    |
| 12     | 5120 × 2880 | 0.9  | 2.9 s      | 1.7 GB      | 104 MB    |
| 4      | 7680 × 4320 | 1.0  | 3.6 s      | 1.6 GB      | 245 MB    |
| 4      | 7680 × 4320 | 0.9  | 2.0 s      | 1.3 GB      | 78 MB     |

Real content, three 5120 × 2880 crops from the Roman Orion Nebula source (`Full-Res-For-Print.tif`, 55320 × 57844), two at 1:1 and one downscaled 2:1:

| `-q` | Build time | Peak memory | HEIC size | Per frame |
| ---- | ---------- | ----------- | --------- | --------- |
| 1.0  | 1.2 s      | 551 MB      | 38.7 MB   | 12.9 MB   |
| 0.9  | 0.9 s      | 486 MB      | 8.8 MB    | 2.9 MB    |
| 0.8  | 0.9 s      | 484 MB      | 4.3 MB    | 1.4 MB    |

The same crops as PNG (sharp defaults) took 0.94, 1.90 and 1.84 bytes per pixel, so 13.8 MB, 28.0 MB and 27.2 MB per 5K frame. The 1:1 crop of the bright centre compressed best.

Takeaways:

- Memory grows with frame count, at about 180 MB per 5K frame. A 24-frame 5K tour needs about 4.3 GB, and 96 frames about 17 GB, which is more than this 16 GB Mac has. The frame-count research question (16/24/48/96 frames) should record memory, and the review page's "far above a standard size" note may need a memory figure too.
- At `-q 1.0` the HEIC is about the size of the PNGs. 0.9 is roughly 4× smaller. Apple's Mojave HEIC (16 frames, 114 MB, about 7 MB per frame) sits between the two. Which quality to recommend depends on the visual comparison in the cropping-quality research question. Until then the runbook leaves `-q` at its default, 1.0.
- Build time is small next to the export itself: a few seconds against about 5–15 s per 5K crop from the TIFF.

## Not answered here

- Whether macOS honours minutes when it switches frames. wallpapper stores them, but whether the desktop switches at 10:15 is still the "Verify the one-frame-per-hour assumption" question.
- Whether macOS shows every frame of a 48- or 96-frame tour.
