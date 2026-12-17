---
name: next-pr
description: Bring the next pull request up to date after one merges — rebase it onto main (from its old base if it was stacked), stamp and record string reviews, tag its tests and add screenshots, run the checks the change calls for, push, mark it ready and rewrite its description. Use when the maintainer says a PR merged and names the next one to update ("145 merged, update 131").
---

# Update the next PR after a merge

The repo squash-merges, so a merged PR's commits never reach `main` as they were: the next PR has to be rebased, and the string reviews it carries get stamped against the squash commit. Do these in order; stop and say so if a step needs the maintainer.

## 1. Rebase onto main

- `git fetch origin`, check the PR out at its pushed head (`git checkout -B <branch> origin/<branch>`), note that sha for the lease.
- Its own commits: `git log <old-base>..origin/<branch>`. A PR stacked on one that just merged sits on that PR's **old** head, which never reached `main`: rebase with `git rebase --onto origin/main <old-base-sha>`, not a plain rebase.
- Conflicts:
  - `locales/strings-review.md` is generated: take `main`'s copy (`git checkout --ours`), run `npm run strings`, add it.
  - A spec both sides changed: start from `main`'s version and re-apply this PR's tests to it in `main`'s layout (tags, describes), rather than merging hunks. Check afterwards that every test the PR added is still there.
  - Anything else: resolve it, and say in the PR what changed and why.
- If the branch is checked out in another worktree, rebase in a temporary detached worktree and push `HEAD:<branch>`; remove the worktree after.

## 2. Strings

- `npm run strings`, then `node scripts/strings-review.ts --check --require-stamps`. The stamps for the PR that just merged land here; commit them (`chore(strings): stamp … reviewed in #N`) unless the rebase already folded them in.
- A reviewer's 👍 on `locales/en.json` means: set every row the PR adds or changes to `Awaiting merge`, reviewer's login, `#<this PR>` (CONTRIBUTING.md). If they asked for it "in the next PR", the PR has merged: record it here with the merged PR's number, and `npm run strings` stamps it `Reviewed` straight away.

## 3. Tests and screenshots

- Every UI test is tagged with its screen (`@library`, `@editor`, `@tile-job`, …) or `@app`; `tests/unit/e2e-tags.test.ts` fails otherwise. A screen's tests, failure states included, live in its own spec.
- Add `screen(page, 'Title')` or `screenFlow` (`tests/e2e/fixtures/screen.ts`) at the states a reviewer should see, right after the test has checked them. Titles are unique, one line, no `›`.
- Look at a couple of the screenshots locally (`SCREENS=1` with the 1280 × 800 and 1024 × 640 projects, then `node scripts/screens.ts`) before pushing; they have caught real layout bugs.

## 4. Checks, by what changed

- Always: `npm run typecheck && npm run lint && npm test` (check lint's exit code: Prettier prints `[warn]`, not "error").
- Clean rebase, nothing else changed: push and let CI run e2e.
- Conflicts in code or tests: also run the specs touched.
- New code or fixes: the full `npm run e2e` before pushing.
- If port 4317 is taken by a review server, point a throwaway Playwright config at another port, and delete it before linting.

## 5. Push and hand over

- `git push --force-with-lease=<branch>:<old-sha> origin <branch>`.
- `gh pr ready <N>` if it was a draft; its base should already be `main` (GitHub retargets when the old base branch is deleted).
- Rewrite the description: "Based on `main` after #X merged" instead of any "Stacked on …" line; what the rebase changed; replace screenshot placeholders with "see the screenshots comment below"; update string counts and test numbers.
- Watch CI to the end and read the bot's screenshots comment: the new screenshots should be listed, and nothing "may be missing".
- The other stacked PRs stay as they are until each is next.
