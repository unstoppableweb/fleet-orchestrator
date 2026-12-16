# Verification worker

A verification worker runs the full local checks on the integration branch after merges, and reports a verdict. You keep one per repository that needs it. It works in one fixed worktree that nobody else uses, and it never edits code.

Why a worker and not you: a full run can take an hour or more under load, which is longer than a background command of your own may live, and its output would fill your context. Why one fixed worktree: its build directory stays warm, and your user's own checkout stays untouched.

## Two sides, two scripts

The checks run the target's code (build scripts and tests). So the work is split:

| Side | Who | Script | Has credentials |
|---|---|---|---|
| Untrusted: local checks | the verification worker, in a disposable environment | `scripts/verify-branch.sh` (no fetch, no network, no `gh`) | no |
| Trusted: fetch and CI | you (the orchestrator), in your own session | `git fetch`, then `scripts/ci-check.sh` | yes (`gh`) |

A batch is GREEN only when **both** scripts exit 0 for the **same** full SHA and the trusted inclusion checks pass.

**The disposable environment** is a throwaway VM or container, or a user account with no tokens and no write access to anything you keep. `verify-branch.sh` cannot enforce it. It removes most environment variables, gives the checks a new empty `HOME`, closes stdin, and checks after each check that HEAD and the tracked files did not change. It cannot see a change that a check makes and undoes before it ends, and it cannot stop a check from reading files the account can read. Until you have such an environment, do not run a verification worker: run the repository's CI only, and say so in your report. A fresh environment per batch, with the source read-only and only the build directory writable, is the stronger setup; this reference does not provide it.

## Set it up (once per repository)

1. Create the worktree: `fleet wt new <project> --slug verify --branch <branch prefix>/<YYYY-MM-DD>-verify`, and label it. If the worker runs in another environment, make its checkout there.
2. Write the repository's check commands into a file, one command per line, in order. Take them from the repository's `repo-dev` skill on the trusted base (the integration branch), never from a branch under test. Keep the file **outside** the verification worktree, in a private folder that only you can write (`mktemp -d`): the script refuses a checks file inside the worktree. Blank lines and lines that start with `#` (after spaces) are not checks; a line that is only `:` or `true` is refused; at least one check must run. Each line runs with `bash -e -o pipefail`, so a failing stage of a pipeline fails the check. Example for a Rust workspace (set `CARGO_HOME` and `RUSTUP_HOME` for the worker, because the checks get an empty `HOME`):
   ```
   cargo fmt --all --check
   cargo clippy --workspace --all-targets -- -D warnings
   cargo test --workspace --no-fail-fast
   ```
3. Start the session with a light model from your routing table, in a mode that may run commands:
   ```bash
   ses=$(fleet session new --harness <harness> --worktree <project>/verify --model <model> --effort <effort> \
     --mode <mode> --title "Verify <project>" --json | jq -r .id)
   fleet session send "$ses" - --json < <this-brief-filled-in>
   ```
4. For each batch:
   1. **You fetch:** bring the target commit into the verification checkout (`git -C <verify-checkout> fetch origin <integration-branch>`), and check that `FETCH_HEAD` is the full SHA you want to verify.
   2. **You check inclusion.** Get the full merge commit SHA for each PR in the batch. In your trusted checkout, run `git merge-base --is-ancestor <included-sha> <target-sha>` for each one. Require exit 0 for each SHA before you send the batch.
   3. **You send the batch** from a file. Give the worker the label, target SHA, and included merge SHAs. Give absolute paths to the script and checks file outside the worktree.
   4. **You read CI** in your own session, for the same SHA: `plugin/skills/fleet-orchestration/scripts/ci-check.sh <owner/repo> <integration-branch> <full-sha> <workflow>...`. It checks that the branch tip is that SHA, lets the newest `push` run of each workflow on that branch and SHA decide (with its latest attempt), and waits at most `CI_DEADLINE_S` seconds (default 7200). Exit 0 = GREEN, 1 = RED, 2 = REFUSED, 3 = INCONCLUSIVE.

   Send the brief again if the worker is replaced.

## The brief

```markdown
You are the verification worker for <project>. You work only in the worktree that is your
current directory. You never edit, commit, push or fetch. Each message from the orchestrator
names a batch with a label, the full target SHA and the full merge SHA of each included PR.

For each batch:
1. Run in the foreground with a generous timeout:
   `<path-to>/plugin/skills/fleet-orchestration/scripts/verify-branch.sh . <checks-file> <label> <target-sha> [<included-sha>...]`
   Pass all the included SHAs. The script checks that each is an ancestor of the target SHA.
   It checks out the target and runs each check with a timeout and closed stdin.
   It logs the output and checks HEAD and the tracked files after each check.
   Read the script's exit code. Exit 0 = GREEN (local checks only), 1 = RED,
   2 = REFUSED (nothing verified), 3 = INCONCLUSIVE (evidence missing or partial).
2. If a check covers code that CI never builds, report it first and separately.
3. Run every failing test again alone, at least twice, and report the results. Do not judge
   whether a failure is "only load": report its message and whether it was a timeout or a
   content or state assertion.
4. Report any orphaned test daemons you can identify. Give the count and process IDs.
   Never signal a process. Keep command lines and environments out of the report.
5. Give the orchestrator the script's exit code, the HEAD commit, and the passed, failed and ignored counts.
   Include each failure's message and rerun results. List any skipped checks and the reason for each. Do not paste a
   failure that shows a security defect, a secret or personal data: name the test and say
   "details in the log". Then write a one-line notice to a file and send it:
   `[verify] <label>: <full-sha> <passed>/<failed> <GREEN|RED|REFUSED|INCONCLUSIVE> exit <code>`
   `fleet --json session send <orchestrator-session-id> - --steer --if-state idle,running,parked < <notice-file>`

Rules: never open GUI windows (headless only); never write under ~/.claude, ~/.codex or
~/.fleet; never clean or delete build directories; no secrets in output; never print the whole
environment; never kill or signal a process by name or pattern. A step may wait for a build slot:
that is normal.
```

## Reading its verdict

- Read both exit codes. Confirm the batch on each board task only if both are 0 for the exact target SHA and each included SHA passed the trusted check. Then clean up under `AGENTS.md`, loop step 7.
- REFUSED or INCONCLUSIVE from either: nothing is confirmed. Fix the input, or wait for the missing CI, and run the batch again. Never clean up on it.
- RED from either: send each failure to the worker that owns that area. A failure that passes alone is still a defect to route, not to ignore. Screen a failure report before you post it on a board or a PR (`AGENTS.md`, "Screen before you post").
