# Runbook: releases

Each milestone is a version: the milestone's title ends in it, for example "M1 Server (v0.0.3)". A release is an annotated tag on `main`. v0.0.1 to v0.0.3 were cut by hand; this workflow does the same steps, with checks.

## Cutting a release

1. Merge the milestone's last pull request. ⚑ strings must already be Reviewed.
2. Close the milestone on GitHub once it has no open issues. Closing it is the maintainer's call.
3. In GitHub: **Actions → release → Run workflow**, on `main`, with:
   - **version**, e.g. `v0.0.4` (the milestone titled "… (v0.0.4)");
   - **summary**, one line on what the milestone delivered, which goes in the tag message as `v0.0.4: M2 Viewer milestone (<summary>)`;
   - **Dry run** left on the first time: the `check` job runs every check and tags nothing.
4. Run it again with Dry run off. The `check` job runs first; the `release` job then waits for approval if the `release` environment has required reviewers (see below), then tags and creates the release.
5. Open the draft release, check the notes, attach the sample HEIC for a minor or major release, and publish it.

The workflow uses the repository's own `GITHUB_TOKEN`, not anyone's personal token. The tagger is whoever ran it.

Locally, `npm run release -- vX.Y.Z --summary "…" --dry-run` runs the same checks. Without `--dry-run` it would tag and release with your own GitHub login; use the workflow instead.

The checks, all before anything is written (nothing is tagged if one fails):

| Check                                                                                       | Why                                                                       |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| The version is `vX.Y.Z` and isn't tagged yet                                                | Tags aren't moved once pushed.                                            |
| The milestone titled `… (vX.Y.Z)` is closed with no open issues                             | A version is a finished milestone.                                        |
| The `ci` and `e2e` workflows passed on the commit                                           | `main` can be red for a moment right after a merge.                       |
| No ⚑ string in `locales/strings-review.md` is Draft, Awaiting merge or Changed since review | docs/design.md: a release can't ship while a tagged string is unreviewed. |
| `THIRD_PARTY_NOTICES` is up to date                                                         | Distributed code carries its notices.                                     |

Then: the annotated tag, pushed and confirmed on `origin`, and a **draft** GitHub release titled `vX.Y.Z: <milestone>`. Its notes open with the summary, and GitHub lists the pull requests merged since the previous version below it. Drafts aren't public until published.

## Protection

- **Release tags are permanent:** the "release tags are permanent" ruleset stops `refs/tags/v*` from being deleted, moved or force-updated, with no bypass. Creating new tags is allowed, which is what the workflow does.
- **Approval gate (optional):** give the `release` environment (Settings → Environments → release) a required reviewer. The `release` job then pauses after the checks until a reviewer approves it in the run's page, and only then tags. Add "Deployment branches: main" there too, so only `main` can use it.

## Minor and major releases

From v0.1.0 on, each minor and major release also carries a sample HEIC tour, with its credit. The draft release has a hidden reminder in its notes. Building it stays on a Mac, since wallpapper is macOS-only and source images aren't hosted anywhere a runner could fetch them:

1. Export an example tour with "Record fingerprints" on, and build the HEIC with wallpapper.
2. Attach the HEIC and the export's `CREDITS.txt` to the draft release, then publish it.

Release assets stay out of Git history. NASA images are never rehosted: only the finished HEIC, with its credit, is attached.

## Not covered yet

- `package.json`'s `version` stays `0.0.0`; nothing reads it yet.
- Building and attaching the sample HEIC isn't automated.
- v0.0.1 to v0.0.3 have tags but no GitHub releases.
