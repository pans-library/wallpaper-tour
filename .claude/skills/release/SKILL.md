---
name: release
description: Prepare and check a release once a milestone's pull requests have merged — find what still blocks the milestone, write the summary, run the release checks as a dry run, then verify the tag and draft release after the maintainer's real run. Use when the maintainer asks for a release, a release dry run, or to check a release that just ran.
---

# Prepare and check a release

The whole process, and why each check exists, is in [docs/runbooks/releases.md](../../../docs/runbooks/releases.md). Releases are cut by the **release** workflow, never by a hand-made tag: `v*` tags can't be deleted or moved once pushed. The maintainer closes the milestone, starts the real run, approves it and publishes the draft. This skill covers the rest.

## Before

1. Every pull request in the milestone is merged. List what's still open in it (`gh issue list --milestone "<title>" --state open`).
2. An open issue that only the release itself can verify (the workflow's own first run, say) can't stop the milestone closing: point it out, so the maintainer moves it to the next milestone and closes it after.
3. `main`'s latest `ci` and `e2e` runs have passed (they're checked against that commit).

## The summary

One line on what the milestone delivered, **only what goes in the brackets**: the tag message is `vX.Y.Z: <milestone> milestone (<summary>)`, and the workflow adds everything outside them. Give it to the maintainer on its own, ready to paste. Never the whole line from a dry run's output; the checks refuse a summary that repeats the version or milestone, since a tag message is permanent.

## Dry run

`npm run release -- vX.Y.Z --summary "<summary>" --dry-run` runs every check and tags nothing. It only reads from GitHub, so it works with any token that can read the repository (`GH_TOKEN=…`). Report each ✓ and ✗; before the milestone is closed, only that check should fail.

## After the real run

- The run waited at "Waiting for review" until approved, and ran from `main`.
- The tag is annotated (`git cat-file -t vX.Y.Z` is `tag`), its message is in the format above, the tagger is whoever started the run, and `git ls-remote --tags origin` points it at the intended commit.
- The draft release is titled `vX.Y.Z: <milestone>`, opens with the summary, and lists the pull requests merged since the previous version.
- From v0.1.0, the draft also needs the sample HEIC (runbook, "Minor and major releases").

Report anything off. The release notes can be edited; the tag can't.
