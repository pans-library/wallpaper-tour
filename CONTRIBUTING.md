# Contributing

- Plans live in GitHub milestones and issues; design decisions in [docs/design.md](docs/design.md).
- Branch from `main` and open a pull request. PRs are squash-merged; write the PR title as the commit message, e.g. `feat(viewer): add frame outlines`.
- Before pushing: `npm run typecheck && npm run lint && npm test`.
- User-facing text goes in `locales/en.json`, never in components. Run `npm run strings` after changing it.
- After changing dependencies, run `npm run notices`.
- Never commit source images, tile caches or exports. NASA images are linked, not rehosted.

This project is designed and built with help from Claude, Anthropic's AI assistant.
