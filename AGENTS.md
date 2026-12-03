# Agent Instructions

<!-- pr-standards:start -->
## Pull Requests and Commits

- **One request, one PR.** Keep each PR focused on a single change. Don't bundle unrelated fixes or leave half-explored approaches behind.
- **Titles:** conventional-commit format in plain language that describes the user-visible result, e.g. `fix(web): new threads no longer spike CPU`.
- **Body:**
  1. **Problem:** one or two sentences.
  2. **Fix:** how it was fixed.
  3. **Evidence:** what was checked and how (see below).
  4. **Made with:** the model and harness that did the work (e.g. `Claude Opus 5.5 via Claude Code`, `GPT via Codex`, `Kimi-K3 via Pi`).
- **Evidence:**
  - UI changes need before and after screenshots.
  - Motion, animation or timing changes need a short video or GIF.
  - Performance changes need real measured numbers from a running app (before vs. after), not estimates.
  - Upload the evidence to the PR itself, not just a local path.
- **Verify outcomes, not mocks.** Prefer checking the running app, real APIs or integration tests over unit tests on mocked data. Add tests to catch regressions, not to pad coverage.
- **Babysitting:** after opening a PR, read the CI and review-bot feedback, fix real issues, and push again. Stay quiet when nothing has changed. Stop when checks are green on the latest commit.
- **Product direction is the human's call.** Agents implement. They don't decide on new features or scope. If a change would expand scope, ask first.
<!-- pr-standards:end -->
