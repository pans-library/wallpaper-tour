# Runbook: releases

Each milestone is a version: the milestone's title ends in it, for example "M1 Server (v0.0.3)". A release is an annotated tag on `main`. This is how v0.0.1 to v0.0.3 were cut, now as one command.

## Cutting a release

1. Merge the milestone's last pull request. The next pull request after a squash merge stamps the merged string reviews (`npm run strings`); a release doesn't need that, but ⚑ strings must already be Reviewed.
2. Close the milestone on GitHub once it has no open issues. Closing it is the maintainer's call.
3. Run a dry run, then the real thing:

   ```bash
   npm run release -- v0.0.4 --summary "OpenSeadragon viewer, output size presets, frame outlines" --dry-run
   npm run release -- v0.0.4 --summary "OpenSeadragon viewer, output size presets, frame outlines"
   ```

   `--summary` is one line on what the milestone delivered; it goes in the tag message as `v0.0.4: M2 Viewer milestone (<summary>)`. `--commit <sha>` tags another commit than `origin/main`.

The script checks everything before it writes anything, and tags nothing if a check fails:

| Check                                                                                       | Why                                                                       |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| The version is `vX.Y.Z` and isn't tagged yet                                                | Tags aren't moved once pushed.                                            |
| The milestone titled `… (vX.Y.Z)` is closed with no open issues                             | A version is a finished milestone.                                        |
| The `ci` and `e2e` workflows passed on the commit                                           | `main` can be red for a moment right after a merge.                       |
| No ⚑ string in `locales/strings-review.md` is Draft, Awaiting merge or Changed since review | docs/design.md: a release can't ship while a tagged string is unreviewed. |
| `THIRD_PARTY_NOTICES` is up to date                                                         | Distributed code carries its notices.                                     |

Then it creates the annotated tag (the tagger is your git identity), pushes it, and confirms the tag on `origin` points at the commit.

## Minor and major releases

From v0.1.0 on, each minor and major release also gets a GitHub release with a sample HEIC tour attached, with its credit. The script reminds you; attaching it is still by hand:

1. Export an example tour with "Record fingerprints" on, and build the HEIC with wallpapper on a Mac.
2. Create the GitHub release from the tag and attach the HEIC and the export's `CREDITS.txt`.

Release assets stay out of Git history. NASA images are never rehosted: only the finished HEIC, with its credit, is attached.

## Not covered yet

- `package.json`'s `version` stays `0.0.0`; nothing reads it yet.
- Building and attaching the sample HEIC isn't scripted.
