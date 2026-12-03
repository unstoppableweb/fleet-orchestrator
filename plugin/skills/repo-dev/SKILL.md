---
name: repo-dev
description: >-
  TEMPLATE. Copy this skill once per repository that you orchestrate, rename
  the folder and the name to <repo>-dev, and fill in every value. Use the copy
  when you plan, brief, review or integrate work in that repository: its map,
  the rules every brief must carry, the exact verification commands and their
  traps, how work lands, and the docs that must move with the code.
---

# <repo>: development guide for the orchestrator (TEMPLATE)

**How to use this template:**
0. **Work in your private orchestrator repository** (GETTING-STARTED Step 0), never in a public clone. Your copy holds real URLs, checkout paths, owners and rules. Never put them into a file that a public repository tracks. In a clone of the public reference, `plugin/skills/<repo>-dev/` is git-ignored, so a copy there stays local.
1. Copy the folder `plugin/skills/repo-dev/` to `plugin/skills/<repo>-dev/`.
2. Set `name: <repo>-dev` in the front matter (it must equal the folder name), and rewrite the description for that repository.
3. Replace every `<fill in>`. Write "unknown" where you do not know yet, and ask your user.
4. Delete this "How to use" block and the example at the end.
5. Run `scripts/link-skills.sh` from the repository root, so your harness finds the new skill.

Keep this file short. Link to the repository's own docs for detail; copy only what a brief must carry.

## Repo map

| | |
|---|---|
| What it is | <fill in: one sentence> |
| Git URL | <fill in> |
| fleet project name | <fill in> |
| Integration branch | <fill in: for example main> |
| Local checkout of your user (read-only for agents) | <fill in, or "none"> |
| The repository's own agent rules | <fill in: for example AGENTS.md and the docs it points to> |
| Default plugins of the fleet project | <fill in: `fleet project plugins <project>`> |

**Layout** (the parts a slice is cut along):

| Path | What lives there | Owner or notes |
|---|---|---|
| <fill in> | <fill in> | <fill in> |

## Rules every brief must carry

Copy these into every brief for this repository, next to the shared worker rules.

- <fill in: the rules from the repository's agent docs that workers miss most often>
- <fill in: commit message rules (subject length, body, trailers)>
- <fill in: test policy (what gets a committed test, what is proven with scratch tests)>
- <fill in: files or areas that only one worker at a time may touch>

## Verification commands (and their traps)

The exact commands, in order. The verification worker runs the same list (put it in its checks file).

| Step | Command | Trap |
|---|---|---|
| Format | <fill in> | <fill in> |
| Build | <fill in> | <fill in: for example a binary that tests need first> |
| Lint | <fill in> | <fill in> |
| Tests | <fill in> | <fill in: load-sensitive tests; run a failure again alone> |
| Code CI never builds | <fill in, or "none"> | <fill in> |

- Narrow commands for fast iteration: <fill in>.
- Caps for parallel test runners on this machine: <fill in, from your machine limits>.

## How work lands (merge flow)

| | |
|---|---|
| Who may merge | <fill in: the worker after review and green CI, or only after your user approves> |
| How | <fill in: merge queue or direct; squash, merge commit or rebase> |
| Command | <fill in: for example `gh pr merge <PR> --auto --match-head-commit <reviewed head>`> |
| Required checks | <fill in> |
| Exceptions that need no approval | <fill in: for example tests-only or planning-docs-only PRs, or "none"> |
| After the merge | <fill in: who verifies the integration branch, which CI to watch, whether a daemon must be rebuilt> |

Never use `--admin` to skip the queue or the checks. Never push to the integration branch directly.

## Docs that must move with the code

| When the change touches | Update in the same PR |
|---|---|
| <fill in> | <fill in> |

## Example (an example only; delete it in your copy)

```markdown
| Integration branch | main |
| Format | `cargo fmt --all --check` | none |
| Build  | `cargo build -p server` | example trap: tests that need a fresh server binary fail on a stale one |
| Lint   | `cargo clippy --workspace --all-targets -- -D warnings` | none |
| Tests  | `cargo test --workspace --no-fail-fast` | example trap: timing-sensitive tests can fail under load; rerun alone |
| How    | merge queue, squash | `gh pr merge <PR> --auto --match-head-commit <reviewed head>` |
| When the change touches the CLI | update the CLI docs and its skill |
```
