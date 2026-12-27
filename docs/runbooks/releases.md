# Runbook: releases

Each milestone is a version: the milestone's title ends in it, for example "M1 Server (v0.0.3)". A release is an annotated tag on `main`. v0.0.1 to v0.0.3 were cut by hand; this workflow does the same steps, with checks.

## Cutting a release

1. Merge the milestone's last pull request. ⚑ strings must already be Reviewed.
2. Close the milestone on GitHub once it has no open issues. Closing it is the maintainer's call. An issue that only the release itself can verify (the release workflow's own first run, say) moves to the next milestone first, and is closed once the release has shown it holds.
3. In GitHub: **Actions → release → Run workflow**, on `main`, with:
   - **version**, e.g. `v0.0.4` (the milestone titled "… (v0.0.4)");
   - **summary**, one line on what the milestone delivered, which goes in the tag message as `v0.0.4: M2 Viewer milestone (<summary>)`. Only the part in brackets: the workflow adds the version and milestone. Don't paste the whole line from a dry run's output; the checks refuse a summary that repeats them, because a tag message can't be changed later;
   - **Dry run** left on the first time: the `check` job runs every check and tags nothing.
4. Run it again with Dry run off. The `check` job runs first; the `release` job then waits for approval (see below), then tags and creates the release.
5. Open the draft release, check the notes, attach any files (see "Attaching a HEIC"), and publish it. **Publishing locks the attached files:** they can't be added, replaced or removed afterwards.

The workflow uses the repository's own `GITHUB_TOKEN`, not anyone's personal token. The tagger is whoever ran it.

Locally, `npm run release -- vX.Y.Z --summary "…" --dry-run` runs the same checks. They only read from GitHub, so any token that can read the repository will do (`GH_TOKEN=…`). Without `--dry-run` it would tag and release with your own GitHub login; use the workflow instead.

The checks, all before anything is written (nothing is tagged if one fails):

| Check                                                                                       | Why                                                                       |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| The version is `vX.Y.Z` and isn't tagged yet                                                | Tags aren't moved once pushed.                                            |
| The summary doesn't repeat the version or milestone                                         | The tag message adds them, and it can't be edited later.                  |
| The milestone titled `… (vX.Y.Z)` is closed with no open issues                             | A version is a finished milestone.                                        |
| The `ci` and `e2e` workflows passed on the commit                                           | `main` can be red for a moment right after a merge.                       |
| No ⚑ string in `locales/strings-review.md` is Draft, Awaiting merge or Changed since review | docs/design.md: a release can't ship while a tagged string is unreviewed. |
| `THIRD_PARTY_NOTICES` is up to date                                                         | Distributed code carries its notices.                                     |

Then: the annotated tag, pushed and confirmed on `origin`, and a **draft** GitHub release titled `vX.Y.Z: <milestone>`. Its notes open with the summary, and GitHub lists the pull requests merged since the previous version below it. Drafts aren't public until published.

## Attaching a HEIC

Attach files while the release is still a draft. Before publishing:

1. Open the `CREDITS.txt` you attached. It must name whose image it is, with a link to the image's page. If it says "none recorded", add the credit on the tour's review page, export again, and replace the file in the draft.
2. Check that the release notes credit the image too.

If a release is published with a wrong file, put the correction in its notes, which can still be edited. Don't delete the release: its version can't be used again.

## Protection

- **Published releases are locked:** the repository uses GitHub's immutable releases. The tag and attached files can't be changed after publishing; the title and notes can (found on v0.0.5, whose `CREDITS.txt` has no credit).
- **Release tags are permanent:** the "release tags are permanent" ruleset stops `refs/tags/v*` from being deleted, moved or force-updated, with no bypass (tried on v0.0.4: both refused with GH013). Creating new tags is allowed, which is what the workflow does.
- **Approval gate:** the `release` environment (Settings → Environments → release) has a required reviewer, @blackpan2, with self-review allowed, and only `main` may use it. The `release` job pauses after the checks at "Waiting for review"; approve it on the run's page to tag, or reject to stop with nothing tagged.

## Minor and major releases

From v0.1.0 on, each minor and major release also carries a sample HEIC tour, with its credit. The draft release has a hidden reminder in its notes. Building it stays on a Mac, since wallpapper is macOS-only and source images aren't hosted anywhere a runner could fetch them:

1. Export an example tour with "Record fingerprints" on, and build the HEIC with wallpapper.
2. Attach the HEIC and the export's `CREDITS.txt` to the draft release, check them as in "Attaching a HEIC", then publish it.

Release assets stay out of Git history. NASA images are never rehosted: only the finished HEIC, with its credit, is attached.

## Not covered yet

- `package.json`'s `version` stays `0.0.0`; nothing reads it yet.
- Building and attaching the sample HEIC isn't automated.
- v0.0.1 to v0.0.3 have tags but no GitHub releases.
