# Repositories (example)

In your private orchestrator repository (GETTING-STARTED Step 0), copy this file to `config/repos.md`, then fill it with your user (GETTING-STARTED Steps 2 and 6). [AGENTS.md](../AGENTS.md) reads it as `<config/repos.md>`. Put the rules for each repository in that board's instructions too.

## Repositories

One row per repository. The row for `example-app` is **an invented example. Delete it** when you add your first real row.

| Field | `example-app` *(example: delete)* | `<project>` |
|---|---|---|
| fleet project slug | `example-app` | `<fill in>` |
| Repository URL | `https://github.com/<owner>/example-app` | `<fill in>` |
| Default (integration) branch | `main` | `<fill in>` |
| Board | `example-app` | `<fill in>` |
| Merge policy | merge queue, squash; workers add PRs with `gh pr merge <PR-URL> --auto --match-head-commit <reviewed head>` | `<fill in>` (queue or direct, and the strategy) |
| Approval rule | the user approves each merge into `main`; no approval for PRs that change only tests or only docs | `<fill in>` |
| Review tier | from `config/routing.md`; routine PRs get the standard review | `<fill in>` |
| Test plan needed for | changes larger than one PR | `<fill in>` |
| Test policy (which tests are committed; put it in briefs) | the repository's own rule, for example a regression test for every bug fix | `<fill in>` |
| Verify commands | `make lint && make test` | `<fill in>` |
| Build and test caveats | one optional component is not built in CI: build and test it locally before the merge | `<fill in>` |
| The repository's own rules | `AGENTS.md` at the root | `<fill in>` |
| Public-bound (no internal board ids or local paths in PR titles, squash text or code comments) | no | `<fill in>` (yes or no) |

How to fill it:
- Read the branch rules first: `gh api repos/<owner>/<repo>/rules/branches/<branch>` and `gh api repos/<owner>/<repo>/branches/<branch>/protection`. If what GitHub shows does not match what your user tells you, stop and tell your user. Do not change branch protection yourself.
- "Approval rule" sets the review-run limit (AGENTS.md, "The review-run limit"): a PR into the integration branch that needs an approval has no run limit.
- List each class of PR that needs no approval, and how you check that a PR is in that class (for example: every changed file is a test file, and no assertion is removed or loosened).

## Conventions for all repositories

| Convention | Value | Example |
|---|---|---|
| Branch prefix (public-safe, not a personal handle) | `<fill in>` | `dev` gives `dev/YYYY-MM-DD-fix-login` |
| Plugins for every top-level worker (your user enables them on each project; workers inherit them) | `<fill in>` | a shipping-skills plugin, a git and PR plugin |
| Worker permission mode | `<fill in>` (GETTING-STARTED Step 8) | `full-access` |
| Writing style for board text and reports | `<fill in>` | short, plain sentences; one idea each |
| Queue folder for briefed work that waits | `<fill in>` | `queue/` |
