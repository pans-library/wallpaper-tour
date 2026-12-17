# Contributing

- Plans live in GitHub milestones and issues; design decisions in [docs/design.md](docs/design.md).
- Branch from `main` and open a pull request. PRs are squash-merged; write the PR title as the commit message, e.g. `feat(viewer): add frame outlines`.
- Before pushing: `npm run typecheck && npm run lint && npm test`.
- Screenshots of the UI come from the e2e tests: call `screen(page, 'Title')` (or `screenFlow` for a few steps shown as an animation, from `tests/e2e/fixtures/screen.ts`) at a state the test has checked, and tag the test with its screen (`{ tag: '@library' }`). On a pull request, CI uploads a gallery of all of them at 1280 × 800 and 1024 × 640 (kept 90 days; opening it needs a GitHub sign-in) and `github-actions[bot]` comments a table of the ones the change touches: tests it adds or edits, screens whose code it changes, screenshots that show a string it adds, edits or removes in `locales/en.json` (the e2e run records which keys each screenshot drew), or all of them for shared interface code or a changed string no screenshot shows. The `screenshots:all` label highlights everything, `no-screenshots` skips the comment; re-run the Chromium e2e job (`playwright (chromium)`) after changing labels. Locally, `npm run screens` writes the same gallery to `screens/screenshots.html`.
- To try a pull request in the browser: `npm run review -- <PR number>`. It checks the PR out in its own folder next to this one, builds it and starts the server on a free port, with this checkout's sources and tile caches and a copy of its tours. `npm run review -- --clean <PR number>` removes the folder, and `npm run review -- --clean all` removes every PR's folder.
- User-facing text goes in `locales/en.json`, never in components. Run `npm run strings` after changing it.
- Reviewing strings: in the PR, set the row in `locales/strings-review.md` to `Awaiting merge` with your GitHub login and `#<PR>`. Squash merging assigns the commit hash only on `main`, so the next PR runs `git fetch origin main && npm run strings`, which stamps the commit and marks the row `Reviewed`. CI fails on pull requests until that's done (not on `main` or Dependabot PRs).
- After changing dependencies, run `npm run notices`.
- Code, comments and test names explain themselves: write the reason in a comment rather than pointing at an issue (`#102`). Issues can be edited later; the code on `main` is the source of truth. Issue numbers belong in PR descriptions and commit messages.
- Releases: run the **release** workflow (Actions tab) after the milestone is closed. It tags and creates a draft GitHub release. See [docs/runbooks/releases.md](docs/runbooks/releases.md).
- Never commit source images, tile caches or exports. NASA images are linked, not rehosted.

This project is designed and built with help from Claude, Anthropic's AI assistant.
