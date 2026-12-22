# Cookbook

Copy-paste recipes. Each one needs `jq`. Replace every `<placeholder>`. Commands can change between fleet-rs and fleet-board releases: when a command here does not match `fleet --help` or `board --help`, trust `--help`.

## A worker from scratch

Save it as a script in your run folder and run it with `bash`, so the first failure stops the whole recipe (not only one line):

```bash
#!/usr/bin/env bash
set -euo pipefail
run=$(mktemp -d)                    # scratch for this launch; attach what matters to the board task
fleet wt new <project> --slug <slug> --branch "<branch prefix>/$(date +%F)-<slug>" --json > "$run/wt.json"
slug=$(jq -er .worktree.slug "$run/wt.json")     # -e: a missing field stops the recipe
[ "$slug" = "<slug>" ] || { echo "fleet made worktree $slug, not <slug>"; exit 1; }
wt_path=$(jq -er .worktree.path "$run/wt.json")
fleet wt label <project>/<slug> "<Short label>"
# No --plugin: the session inherits the project's plugin selection and its disabled skills.
ses=$(fleet session new --harness <harness> --worktree <project>/<slug> \
  --model <model> --effort <effort> --mode <mode> \
  --title "<Short label>" --json | jq -er .id)
echo "$ses $wt_path" > "$run/session.txt"
# In the background. Read the last line, not only the exit code:
fleet session send "$ses" - --wait --json < <brief-file> > "$run/worker.log" 2> "$run/worker.err"
tail -1 "$run/worker.log"   # {"type":"result",...} = the turn ended; {"status":"queued",...} = only accepted
```

The JSON field names (`.worktree.slug`, `.worktree.path`, `.id`) are not a versioned contract. Check them once on your version (`fleet wt new --help`, and one `--json` output in a throwaway data root). The `-e` flag makes a missing field stop the recipe.

## Read what it said

```bash
fleet session transcript "$ses"       # read the last assistant message
fleet session show "$ses"             # state, model, effort, mode, worktree, background work
git -C "$wt_path" log --oneline origin/<integration-branch>..HEAD
git -C "$wt_path" diff --stat origin/<integration-branch>...HEAD
```

## Follow-up to the same worker (review findings)

```bash
fleet session send "$ses" - --wait --json < <fixes-file> > "$run/worker-2.log" 2> "$run/worker-2.err"
```

## Approvals

```bash
fleet session list --state awaiting-approval --json | jq -r '.[] | "\(.id) \(.title)"'
grep 'approval requested' "$run/worker.err"       # the req_ id and the commands to answer it
fleet session approve "$ses" <req-id>              # the first allowing option
fleet session deny "$ses" <req-id> -m "use a throwaway FLEET_HOME instead"
```

## Is anything still going?

```bash
fleet session list --state running --json | jq -r '.[] | "\(.id) \(.title)"'
fleet session tree "$ses"                 # delegates, with status and phase
fleet watch --session "$ses" --json       # live events
```

## Watch CI

Check whether the PR has conflicts. A conflict can prevent CI from starting.

```bash
gh pr view <PR> --json mergeable,mergeStateStatus
gh run watch <run-id> --exit-status --interval <seconds>
```

Use a long interval to preserve the shared API quota. Use a background watcher that sends a notice when CI ends. If GitHub reports a rate limit, wait until its reset time before the next call.

## Clean up

Choose ONE of the two.

```bash
fleet session park "$ses"                 # A: keep the worker and its worktree for later messages
```

B: remove it, only when every check of `AGENTS.md`, loop step 7, passes (merged with the merge commit on the remote, CI green, verified, records copied):

```bash
fleet session tree "$ses"                       # nothing queued or running
git -C "$wt_path" status --short --ignored      # read it: tracked, untracked and ignored files
git -C "$wt_path" log --branches --not --remotes --oneline   # must print nothing: no unpushed commit
fleet session stop "$ses" --tree
fleet wt rm <project>/<slug>
```

If any check fails, keep the worktree and ask your user.

## Reuse a warm worktree for the next task

Reuse is safe only when nothing can still write into the worktree. A queued delegate or an old session that resumes would start in the new task's checkout. Use fleet's guarded reuse only (see the `fleet-cli` skill, "Reusing worktrees"). On a version without it, make a fresh worktree. Never fake reuse with a branch switch: ignored files and old sessions stay.

```bash
fleet session tree "$old"                                    # nothing queued or running under the old root
fleet session stop "$old" --tree                             # every session there stopped
git -C "$wt_path" status --short --ignored                   # read it: reuse removes untracked and ignored files
git -C "$wt_path" log --branches --not --remotes --oneline   # must print nothing: no unpushed commit
# Copy review folders and reports that only this worktree holds to their archive, and check the copy.
fleet wt recycle <project>/<slug>
fleet wt new <project> --reuse --branch "<branch prefix>/$(date +%F)-<next-task>" --json > "$run/wt.json"
slug=$(jq -r .worktree.slug "$run/wt.json")                  # use the slug fleet returns
```

Then start the new session with `--worktree <project>/$slug`.

## Board updates

Run these as your own board identity (`export BOARD_AGENT=<your-handle>`). A separate command runner may not inherit `BOARD_AGENT`, so give `--as <your-handle>` on each board command or start the line with `BOARD_AGENT=<your-handle>`.

```bash
board task list -b <board>
board task create "<whole effort>" -b <board> --owner <your-handle> --status Queued --description - < <description-file>
board task move <task> "In Progress" --message "<who / what>"
board task update <task> --add-pr <PR-URL>
board attach add <task> <brief-file>
board comment add <task> - --attach <report-file> < <overview-file>
board task ask <task> <user-handle> - < <question-file>     # a plain wait on your user
board task ask <task> <user-handle> --questions <file.json>   # a structured wait with options
board task show <task> --json > <run-folder>/wait.json      # right after you ask: read the wait once
WAIT_ID=$(jq -er '.item.wait_id | select(type == "string" and . != "")' <run-folder>/wait.json) && printf '%s\n' "$WAIT_ID" > <run-folder>/wait-id
board task show <task>                                      # read the card: your question, waiting on your user
board task ask <task> --clear --wait <saved-wait-id>         # clear only the wait you posted
```

Save the wait id when you post the wait, not when the answer comes: by then another wait can have replaced it. The id is at `.item.wait_id`. The `jq -er` step fails when the id is missing or empty. After it, read the card once more (`board task show <task>`): the open question must be the one you just asked, and it must wait on your user. If either step fails, save no id and ask again. If the clear says the wait is gone (`conflict/wait_cleared`), read the task again. Do not pass the task owner again as `--subscriber`: the board rejects it. Check exact flags with `board <command> --help` and fleet-board's `board-cli` skill.

## Practice without tokens

Run it in a subshell, so the throwaway `FLEET_HOME` never leaks into your real commands. It stops at the first error, so no command runs against your real data root:

```bash
(
  set -euo pipefail
  root=$(mktemp -d /tmp/fl.XXXX)                 # short path: socket paths have a length limit
  case "$root" in /tmp/fl.*) [ -d "$root" ] && [ -z "$(ls -A "$root")" ] ;; *) false ;; esac
  export FLEET_HOME=$root
  echo "FLEET_HOME=$FLEET_HOME"
  repo=$(mktemp -d)
  git -C "$repo" init -q
  git -C "$repo" -c user.name=practice -c user.email=practice@example.invalid commit -q --allow-empty -m init
  fleet project add "$repo" --name scratch
  fleet wt new scratch --slug t1
  ses=$(fleet session new --harness fake --worktree scratch/t1 --json | jq -r .id)
  echo hello | fleet session send "$ses" - --wait   # the fake harness echoes the prompt
)
```

When you are done, stop that daemon. `fleet daemon stop` is for the person only, so ask your user to run it with the `FLEET_HOME` that the subshell printed. The `fleet-cli` skill ("Practising safely") has the details.
