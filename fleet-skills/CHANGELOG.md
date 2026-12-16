# Changelog

## 0.2.0

- The shipping and stacked-PR skills check the recorded pull request identity before updates. Merges bind to the checked head.
- Multi-track review binds the repository before launch, prepares track prompts with write checks, and records terminal results. It also updates safety-block checks and plan-exit recovery.
- A merge verdict from the review gate names the full head commit SHA.
- The board hygiene skill guides scheduled checks of assigned work and open waits.

## 0.1.1

- `fleet-speed-run`, `fleet-phased-speedrun`: a review that ends at the review-run limit counts only with complete evidence: a posted review, `completeness.complete` `true`, every track of the tier finished, verdict not `blocked`. Zero findings from an incomplete run are not approval.

## 0.1.0

- First public release.
- `fleet-speed-run`: do one task, then commit, push, open the PR, review it with `multi-track-review`, handle comments and CI, and merge (or stop merge-ready with `--no-merge`).
- `fleet-phased-speedrun`: plan release-safe phases in the repository, then ship each phase to a PR with `fleet-speed-run`. With `--no-merge`, leave a stack of merge-ready PRs.
- `fleet-mini-swarm`: a root agent plans, has a proof reader from another model family check the plan, and runs the slices through fleet's delegation tools in its own worktree.
- `fleet-merge-stacked-prs`: fold a stack of PRs into one feature branch with merge commits and open one PR.
- `multi-track-review`: review a PR with several independent tracks and post one report with a score from 0 to 10.
- The pull-request steps call the `fleet-git` plugin's commands. A plugin with the same command names can replace it.
