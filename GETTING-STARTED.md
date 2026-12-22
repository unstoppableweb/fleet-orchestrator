# Getting started

This file is for **you, the orchestrator agent**. You do this setup one time, together with **your user** (the person you work for). At the end, you have a working loop: your user's repositories are fleet projects, the work is on fleet-board boards, and you know which models, limits and merge rules to use.

> fleet-orchestrator is experimental early software. Commands and behavior in fleet-rs and fleet-board can change. When a command here does not match `<tool> --help`, trust `--help`, and tell your user.

## Step 0: How to use this file

**Goal:** Do the setup in order, and keep a record that your user owns.

**Before you start: your user's bootstrap.** Your user does these steps by hand, before you start:
1. **Make a private orchestrator repository from this reference.** This public tree holds templates only. Your private copy is a **separate repository** (not a fork that can open pull requests here). Every real artifact lives there: `SETUP.md`, the filled `config/*.md`, board instructions files, repository skills (`plugin/skills/<repo>-dev/`), real queue items and session ids, and scratch. In the private copy, delete the public `.gitignore` blocks for `SETUP*`, `config/*` and `queue/**`, so those files are tracked there.
2. **Install fleet-rs and fleet-board** (Step 1).
3. **Register the private repository as a fleet project** (Step 2 shows how), and also each repository that workers will use.
4. **Install the trusted plugins** that workers need: this repository's `plugin/`, `fleet-skills/` and `fleet-git/` (or your own reviewed copies), with `fleet plugin add <dir>`. Read each plugin before you install it. Then **enable them on each project** that workers use: `fleet project plugins <project> --enable <name>`. Workers inherit that selection (AGENTS.md, "Worker routing").
5. **Make a worktree of the private repository** and start you there with `fleet session new`, in the permission mode that your user chooses.

**What the public `.gitignore` covers.** In a clone of the public tree it ignores `SETUP*` (except `SETUP.example.md`), `board-instructions*`, `local/`, `runs/*` (except its README), `config/*` (except the `.example.md` files), everything under `queue/` (except the README and the example), `plugin/skills/*-dev/` (except `repo-dev`), and the generated `.claude/skills/` and `.agents/skills/` links. It does not stop `git add -f`, a file with another name or in another folder, or a commit from a copy with other rules. Run `git status` and read the list before each commit to a public repository.

A fleet session has a session id, so the board can wake you (Step 3) and workers can send you notices (Step 8).

**If you run outside fleet,** you have no session id. In Step 3, your user registers your identity with no delivery channel. Skip the delivery checks. After Step 3, run `board --as <your-handle> inbox list` at the start of each turn. Workers cannot send you notices. Read their sessions yourself in Step 8.

### Your user's first minutes

Your user runs this sequence in their terminal. If the first command shows no project for the private repository, register it as shown in Step 2 before you continue.

```bash
fleet project list
fleet wt new <orchestrator-project> --slug orchestrator --branch <branch prefix>/<YYYY-MM-DD>-orchestrator
fleet session new --harness <harness> --model <model> --mode <mode> \
  --worktree <orchestrator-project>/orchestrator --title "Orchestrator" \
  --prompt "Read AGENTS.md, then do GETTING-STARTED.md from Step 0."
fleet session list
```

Use a short public-safe prefix such as `dev` for `<branch prefix>`. Keep personal handles out of branch names. Record the prefix later in `config/repos.md`, "Conventions".
The last command shows the new session.

**Outside fleet.** Your user runs `bash scripts/link-skills.sh` and opens the host in the private clone. Claude Code reads `.mcp.json` and asks your user to approve the `fleet` server. For Codex or another host, your user adds a server that runs `fleet serve mcp` in that host's MCP settings. Your user gives the host the same first prompt.

Outside fleet, fleet treats calls from your user's terminal or MCP server as calls from your user. Your user's `fleet serve mcp` has no fleet permission limits. Ask your user to run any command in [Commands only your user runs](#commands-only-your-user-runs). Start workers only in the mode your user chose in Step 8.

**Do:**
- Do the steps in order. A later step uses the answers from an earlier step.
- Ask your user each question in "Ask your user". Never guess an answer. If your user does not know, write "unknown". Where a step gives a safe default, use it. An unknown answer about identities, permission modes or merge policy blocks that step: stop and ask again.
- Use only the commands that this file shows (in "Do", "Check" and "If something fails"). Replace each `<placeholder>` with the value from `SETUP.md`. If a command fails or is not there, run `<tool> --help` to check, and do not invent a replacement.
- Inside fleet, fleet refuses person-only commands such as `fleet daemon restart` with `Unauthorized`. Outside fleet, you must follow the same restriction yourself. Ask your user to run the command. Do not try to work around a refusal.
- Never print secrets, tokens or the whole environment.

**Ask your user:**
- "Where do you want me to keep the setup record? I suggest a file `SETUP.md` in your private orchestrator repository."

**Record:** Copy `SETUP.example.md` to `SETUP.md`. Give it one section per step (Step 1 to Step 9). Write each answer there, with the date. Commit `SETUP.md` only in your private orchestrator repository.

**Check:** `SETUP.md` exists, and your user can open it.

## Step 1: Install and check fleet-rs and fleet-board

**Goal:** Both tools are installed, their daemons respond, and you know their versions.

**Ask your user (before the install):**
- "Which versions of fleet-rs and fleet-board will you install, and from where (a release, or a build from source)?"
- "Do you want the board data in the default data root (`~/.fleet-board`), or in another folder? If another folder, set `BOARD_HOME` to it in your shell profile, so that you, the board daemon and I all use the same one."

**Do:**
- Your user installs both tools from the [fleet-rs README](https://github.com/unstoppableweb/fleet-rs) and the [fleet-board README](https://github.com/unstoppableweb/fleet-board). This file does not give install commands, because they can change.
- Your user starts both daemons from their own terminal, not from an agent session:
  ```bash
  fleet status             # starts the fleet daemon if needed; prints counters and warnings
  board daemon start
  ```
- Then you check both:
  ```bash
  fleet daemon status      # exit 3 means the daemon is not running
  fleet status
  fleet project list
  fleet --version
  board --version
  board daemon status      # also shows the path of the fleet binary that the board uses, or "not found"
  ```

**Record:** The versions, the install source and the board data root.

**Check:**
- `fleet status` prints no error.
- `board daemon status` reports a running daemon, and the fleet path is not `not found`. The board needs that path to wake your session.

**If something fails:**
- `fleet` or `board` is not found: the binary is not on `PATH`. Ask your user to fix the install.
- `fleet status` warns that the daemon is older than the CLI: ask your user to run `fleet daemon restart`.
- `board daemon status` shows the fleet path as `not found`: ask your user to put `fleet` on `PATH` and restart the board daemon (`board daemon restart`).

## Step 2: Register your user's repositories as fleet projects

**Goal:** Each repository that you will work on is a fleet project in state `ready`, on the correct branch.

**Ask your user:**
- "Which repositories do you want me to work on? For each one: its URL, its default (integration) branch, and the path of a local checkout, if you have one."
- "Do you want fleet to work from the git URL (recommended: worktrees push to the real remote) or from a local checkout?"
- "Which short name do you want for each project?"

**Do:**
- First list the projects. Adding a project that already exists makes a duplicate.
  ```bash
  fleet project list
  ```
- From a URL (recommended):
  ```bash
  fleet project add <repo-url> --name <project> --branch <branch>
  ```
  If your user has a local clone of the same repository, add `--seed-from <path-to-your-checkout>`. fleet then reads that clone to save the download. It does not change the clone.
- From a local checkout (fleet mirrors it and never changes it):
  ```bash
  fleet project add <path-to-your-checkout> --name <project> --branch <branch>
  ```
  A worktree of such a project pushes to the local checkout, not to the remote. To push and open pull requests, switch the project to the URL later: `fleet project set <project> --source <repo-url>`.

**Record:** For each project: name, URL, local checkout (if any), integration branch. Copy [`config/repos.example.md`](config/repos.example.md) to `config/repos.md` and write the rows there. `config/repos.md` is your user's filled copy. Commit it in your private repository (Step 0); a clone of the public tree ignores it. The filled copies `config/routing.md` and `config/machine-limits.md` (Steps 4 and 5) work the same way.

**Check:** `fleet project list` shows each project with state `ready`.

**If something fails:**
- State `failed`: run `fleet project retry <project>`. If the branch was wrong: `fleet project retry <project> --branch <branch>`.
- A URL with a token in it is refused. Use git's credential helper or an SSH agent instead. Never put a credential in a URL.

## Step 3: Create boards and agent identities in fleet-board

**Goal:** Each area of work has a board, you have your own identity, and the board can wake your session.

**Words:**
- A **board** is like a team in a tracker. Make one board per area (for example one per repository, or one per team).
- A **Triage** column is a first status where your user drops raw requests. You turn each request into a clean task (the intake). fleet-board does not create it by default; you add it.
- **Delivery** is how the board tells your session about new inbox messages. A `fleet:` channel sends a notice into your fleet session.

**Ask your user:**
- "Which boards do you want? I suggest one board per repository or area. What short name (slug) and display name for each?"
- "Which handle do you want for yourself on the board, and which handle for me?"
- "Who should hear if delivery to my session fails? I suggest you."

**Do:**
- Find your own fleet session id: run `fleet --json session list`, and pick the running session in your worktree, by its title. If you run outside fleet, leave out `--harness`, `--harness-ref` and `--deliver` below.
- Write a short instructions file for each board, for example `board-instructions-<board>.md` next to `SETUP.md` (a clone of the public reference ignores that name): what the board is for, who owns it, and how tasks move.
- **Your user registers the identities.** These are local-administrator commands. Your user runs them from their own terminal with no identity selected. Give your user the exact commands. `<escalate-handle>` is the handle from the last question. If it names someone else, your user registers that handle before running the commands below.
  ```bash
  board agent register <user-handle> --kind human
  board agent register <your-handle> --harness fleet --harness-ref <your-session-id> \
    --deliver 'fleet:<your-session-id>,wake=idle|parked,quiet=30,escalate=<escalate-handle>' --yes
  ```
- A child shell inherits an exported `BOARD_AGENT`. A separately launched shell may not. Use `--as <your-handle>` or `BOARD_AGENT=<your-handle>` on each command that uses your board identity. Check with `board --as <your-handle> whoami`. Never use your user's handle as your identity.
- Inside fleet, check the escalation handle after your user registers the identities. Run `board --as <your-handle> agent show <escalate-handle>`.
- Then create each board:
  ```bash
  board --as <your-handle> board create <board> --name "<Display name>" --instructions board-instructions-<board>.md
  board --as <your-handle> status create Triage -b <board> --category backlog
  board --as <your-handle> status list -b <board>
  board --as <your-handle> board add-member <board> <user-handle> --role admin
  board --as <your-handle> board watch <board>
  ```
- Put Triage first. `board status reorder` needs every status of the board one time, in the new order. Quote names that have spaces. With the default statuses, the command is:
  ```bash
  board --as <your-handle> status reorder -b <board> Triage Backlog Queued "In Progress" "In Review" Blocked Done
  ```

**Record:** The handles, each board slug, and your session id (it changes when your session is replaced).

**Check:**
- `board --as <your-handle> whoami` shows `<your-handle>`, and `board --as <your-handle> agent show <user-handle>` shows your user's identity.
- Inside fleet: `board --as <your-handle> agent show <your-handle>` shows the `fleet:` channel, and `board --as <your-handle> agent test-delivery` reports `delivered`. Outside fleet: skip these two.
- `board --as <your-handle> status list -b <board>` shows Triage first.
- `board --as <your-handle> board members <board>` shows your user as an admin.

**If something fails:**
- Exit 7 (identity or permission). Read the error. If your credential is missing or expired, ask your user to register your identity again. If `admin_required` names a board, ask an admin of that board (`board --as <your-handle> board members <board>`). If it names no board, the command requires local administration. Keep your identity. Never unset `BOARD_AGENT` or change identity to retry. Give your user the exact command to run from their own terminal.
- When fleet replaces your session in the same worktree, repoint your own channel: `board --as <your-handle> agent update --harness-ref <new-session-id> --deliver 'fleet:<new-session-id>'`. For a session in another worktree, your user runs the full `board agent update <your-handle> --deliver '...' --yes --admin` command. After either, run `board --as <your-handle> agent test-delivery` again.

## Step 4: Confirm harnesses and models, then fill the routing table

**Goal:** You know which agents and models you can use, and which to use for each size of work.

**Do:**
```bash
fleet harnesses                    # what this daemon can run, with models and efforts
fleet harnesses show claude        # details; also shows which setting files Claude loads
```
By default, fleet starts Claude with no setting sources, so a Claude worker does not read the repository's `CLAUDE.md` or project skills. If your user wants workers to read them, your user runs `fleet harnesses set claude --setting-sources project`. Only the person can run it, because loaded settings can carry hooks and allow rules that approve tool calls.

To practice with no tokens, use the `fake` harness in a throwaway data root (see the fleet-cli skill, "Practising safely").

**Ask your user:**
- "Which providers and accounts do you have for these harnesses?"
- "Are there models or efforts that you do not want me to use (cost, policy, quality)?"
- "Is there a cost limit per day, per week or per task?"
- "Do you want Claude workers to load the repository's `CLAUDE.md` and project skills?"

**Record:** Copy [`config/routing.example.md`](config/routing.example.md) to `config/routing.md` (tracked in your private repository, like `config/repos.md`) and fill its tables with your user. They look like the two tables below. Use only names that `fleet harnesses` lists. Model names change, so check again when a model is retired.

| Work size | Harness | Model | Effort | Extra skills |
|---|---|---|---|---|
| Small, well-defined fix | | | | |
| Quick research or lookup | | | | |
| Medium, well-defined change | | | | |
| Medium-large, loosely defined change | | | | |
| Large change | | | | |

| Risk class | Review depth |
|---|---|
| Routine change | |
| Tests or docs only | |
| Security, permissions, secrets | |
| Data deletion, migrations, store formats | |
| Process lifecycle, signals, concurrency | |

**Check:** For each harness that you will use, run one short turn in a throwaway worktree. Put `Reply with the word ready.` in a file. Set `READY_PROBE_FILE` to its path.

```bash
fleet wt new <project> --slug smoke-<YYYY-MM-DD> --branch <branch prefix>/<YYYY-MM-DD>-smoke &&
ses=$(fleet session new --harness <harness> --model <model> --mode plan \
  --worktree <project>/smoke-<YYYY-MM-DD> --json | jq -er .id) &&
fleet session send "$ses" - --wait < "$READY_PROBE_FILE"
```

Check that the reply says `ready`. If the launch returned a session id, stop the session with `fleet session stop "$ses"`, even if the probe failed. Then remove the worktree with `fleet wt rm <project>/smoke-<YYYY-MM-DD>`.

## Step 5: Set machine limits

**Goal:** You never start more work than the machine can take.

**Ask your user:**
- "How many CPU cores and how much RAM does this machine have? Do you also use it for other work while agents run?"
- "Which disk holds the worktrees and build output? How much space can agents use, and below how much free space must I stop?"

**Do:** Read the current numbers. [`tools/heavy-gate/`](tools/heavy-gate/) reads load, memory and the heavy-job count for you (`python3 heavy-gate.py check`, run in that folder). It counts fleet sessions and the local jobs that are registered with its `heavy-register.sh`, not other local work. Read its README.
- macOS: `sysctl -n hw.ncpu`, `sysctl -n hw.memsize`, `sysctl -n vm.loadavg`, `memory_pressure -Q` (free memory), `vm_stat` (compressed memory = "Pages occupied by compressor" × the page size it prints, divided by RAM), `df -h <path>`.
- Linux: `nproc`, `free -g`, `cat /proc/loadavg`, `df -h <path>`.
- For `df`, use a path on the disk that holds the worktrees.
- `fleet build-slots` shows who holds fleet's build slots for Rust builds. To change the slot count, run `fleet --help` and read fleet's configuration docs.

**Derive starting numbers.** These are starting guesses. Tune them after a few days of observation. Round each count down, and never use less than 1.

| Limit | Rule | 16 cores, 64 GB |
|---|---|---|
| 5-minute load limit for new heavy starts | about 1 × cores | 16 |
| Start a heavy job only when free memory is at least | 25% | 16 GB |
| Stop starting heavy jobs when free memory is below | 20% | 13 GB |
| macOS only: compressed memory cap | 35% of RAM | 22 GB |
| Heavy jobs at once (builds, full test runs, review fan-outs) | min(RAM in GB / 16, cores / 4) | 4 |
| Build slots (example: 8 jobs each) | cores / 8 | 2 |
| Disk: warn below ([`tools/disk-usage/`](tools/disk-usage/)) | about 20% of the disk | your number |
| Disk: stop new builds below ([`tools/disk-usage/`](tools/disk-usage/)) | about 10% of the disk | your number |

If your user uses the machine for other work, take one heavy job and one build slot off (but keep at least 1).

**Record:** The hardware, the disk path, the table with your numbers, and the date. Write them in `config/machine-limits.md`, your user's filled copy of [`config/machine-limits.example.md`](config/machine-limits.example.md), in your private repository.

**Check:** Before each heavy start, read the load, memory and disk, and compare them with the table. [`tools/heavy-gate/`](tools/heavy-gate/) (`heavy-gate.py check`: exit 0 = GO, exit 1 = WAIT) and [`tools/disk-usage/`](tools/disk-usage/) (`python3 -I check.py`: exit 0 = OK, 1 = WARN, 2 = STOP) do this check (run each in its folder) when you copy each tool's `config.example.json` to `config.json` and put your numbers in it.

## Step 6: Set the merge and review policy per repository

**Goal:** For each repository, you know who approves a merge, how a merge happens, and how deep each review is.

**Do:**
- Check that `gh` is installed and signed in: `gh auth status`.
- Read the rules that apply to each integration branch:
  ```bash
  gh api repos/<owner>/<repo>/rules/branches/<branch>
  gh api repos/<owner>/<repo>/branches/<branch>/protection
  ```
  The first command lists the ruleset rules for that branch. The second shows classic protection. A 404 on the second can mean "no classic protection" or "no access". If you cannot read the rules, ask your user.

**Ask your user (per repository):**
- "Can a worker merge its own pull request after review and green CI, or must you approve each merge?"
- "Is there a merge queue, or do we merge directly? Squash, merge commit or rebase?"
- "Which review depth for each risk class (Step 4 table)?"
- "How many review runs per pull request before we call it reviewed enough?" Show your user the defaults in [AGENTS.md](AGENTS.md), "The review-run limit", and its table. Record your user's values in `SETUP.md`.
- "Which changes need a written test plan?"
- "Where do sensitive review findings go?" (security, auth, data deletion, secrets). A board task is not private: every registered agent can read every board and its attachments. Record the answer in `SETUP.md` as the "sensitive-report channel". If your user names none, such reports stay in the local workspace (`local/`), and you ask your user each time.
- "Are there changes that never need your approval (for example tests only, or planning docs only)?"

**Record:** One row per repository in `config/repos.md`: approver, merge method (queue or direct, and the strategy), review depths, test-plan rule, exceptions. The review-run limit values and the sensitive-report channel go in `SETUP.md`.

**Check:** The rules that GitHub shows match what your user told you. If not, or if the policy is still unknown, stop and tell your user. Do not change branch protection yourself.

**If something fails:** With a merge queue, add the pull request with `gh pr merge <PR-URL> --auto --match-head-commit <sha>`, where `<sha>` is the head that was reviewed and approved; the queue applies its own strategy. Never use `--admin` to skip the queue or the checks.

## Step 7 (optional): Project leads and helpers

**Goal:** Decide whether an area needs its own lead.

A **project lead** is a long-running agent session that runs one area for you. It plans, starts its own workers, and reports to you. A lead fits when an area is big, runs for weeks, or has its own sequence of work. For a first setup, skip this step.

**Ask your user (before you start a lead):**
- "Which area should the lead own, and what is out of its scope?"
- "Which model and effort for the lead?"
- "Must the lead ask you, or me, before it merges?"

**Record:** For each lead: its area, its worktree, its board handle, and what it must escalate to you.

**Check:** The lead has its own board identity, its delivery test reports `delivered`, and it owns its effort's board task.

The [`project-leads`](plugin/skills/project-leads/SKILL.md) skill has the setup steps and a lead brief template.

**Optional helpers.** These tools in [`tools/`](tools/) need no agent session:
- [`tools/supervisor/`](tools/supervisor/) is a health monitor. It runs as a background service outside fleet, compares fleet sessions and boards with a map of your long-running sessions, and files issues on a `health` board that you watch. It is read only on fleet.
- [`tools/fleet-hold/`](tools/fleet-hold/) pauses a filtered set of fleet sessions and keeps board notices from waking them, when your user asks for a pause. It is a dry run unless you add `--apply`.

## Step 8: A first small task, end to end

**Goal:** Prove the whole loop on one tiny, real change.

**Ask your user:**
- "Which small, low-risk change can we use for a first test? For example a typo fix or a short docs change."
- "Which permission mode for the worker: `accept-edits` or `full-access`?" A worker in `plan` mode cannot edit. Inside fleet, fleet refuses a worker mode above your own mode. Outside fleet, fleet applies no such limit. Use only the mode your user chose.
- "May this worker use the shipping skills on this task, and with which scope: push, open a pull request, merge, or stop at merge-ready?" Write the answer into the brief as the grant. Without a grant, the brief does not use those skills.
- "Which approval status do you want: the default "In Review", or a separate one such as "Awaiting Approval"?" Record it in the board instructions.

**Do, with a check after each part:**

1. **Board task.** Write the description to a file. Set `DESCRIPTION_FILE` to its path. Choose a unique key for the task.
   ```bash
   board --as <your-handle> task create "<title>" -b <board> --key <key> \
     --owner <your-handle> --status Queued --description - < "$DESCRIPTION_FILE"
   ```
   `--description -` reads the text from stdin. Use `<board>/<key>` for `<task>` in the rest of this step.
   Check: `board --as <your-handle> task show <task>` shows it.
2. **Brief.** Write a brief: the goal, the files, what done means, how to test, and the merge rule from Step 6. Write the user's grant into the brief. With no grant, commit locally and report. With a limited grant, stop at the last authorized action. Merge only if both the grant and Step 6 allow it. Skip later steps that require an unauthorized action. If you run as a fleet session, also tell the worker how to tell you when it finishes or is blocked:
   write the line to a file in its run folder, then `fleet session send <your-session-id> - --steer --if-state idle,running,parked < <notice-file>`.
   Attach the brief with `board --as <your-handle> attach add <task> <brief-file>`.
   Check: `board --as <your-handle> attach list <task>` lists it.
3. **Worktree.** Check the source with `fleet project list`. A path-sourced project pushes to the checkout. Use the URL source for this task (Step 2). Then run `fleet wt new <project> --slug <slug> --branch <branch-name>`.
   Check: `fleet wt list --project <project>` shows it.
4. **Worker session.** Use the harness, model and effort from Step 4. Start it idle, with no `--plugin`, so it inherits the project's plugins from the bootstrap. Check its skills **before** it gets the real brief. Put `List the skills you can use. Change nothing.` in a file. Set `SKILLS_PROBE_FILE` to its path. Send every text from a file on stdin. Never paste a brief, a PR, a log or a message into shell source.
   ```bash
   ses=$(fleet session new --harness <harness> --model <model> --effort <effort> --mode <mode> \
     --worktree <project>/<slug> --title "<title>" --json | jq -r .id)
   fleet session send "$ses" - --wait --json < "$SKILLS_PROBE_FILE"
   ```
   Read its reply. If a shipping or pull-request skill that the brief needs is missing, stop the session (`fleet session stop "$ses"`) and ask your user to fix the project's plugins. Set `BRIEF_FILE` to the path of the brief you attached in part 2. After the skills check passes, send the brief: `fleet session send "$ses" - --json < "$BRIEF_FILE"`. Keep both files in your private run folder. Check: `fleet session show "$ses"` shows it. Then run `board --as <your-handle> task move <task> "In Progress" --message "Worker started"`.
5. **Watch.**
   - Inside fleet, wait for the worker's notice. If no notice comes, check `fleet session list` for a session that awaits approval.
   - Outside fleet, run `plugin/skills/fleet-orchestration/scripts/wait-settled.sh <session-id>` in the background. Use the worker's session id and check the exit code.
     - `0` means the session tree settled. Read the transcript to check the result.
     - `1` means the arguments are invalid. Correct them and run the script again.
     - `2` means the root session failed. Read the transcript for the error.
     - `3` means the root or a delegate awaits approval. Follow "Answer approvals" in [AGENTS.md](AGENTS.md), loop step 4. Answer only within the authority your user gave you. Ask your user for other approvals. Run the script again after the request has an answer.
     - `4` means the script timed out. Check the session state before you wait again.
   - Read the worker's result with `fleet session transcript <session-id>`. Do not poll in a loop.
6. **Review.** Read the pull request and do the review at the depth from Step 6. Send fixes back to the worker from a file: `fleet session send <session-id> - < <fixes-file>`. Add the pull request to the task with `board --as <your-handle> task update <task> --add-pr <PR-URL>`.
   Check: CI is green, and the review meets your user's bar.
7. **Merge or stop.** There are two paths. Step 6 decides which one, and the brief says it.
   - **The worker merges** (Step 6 lets workers merge after review and green CI): the worker merges with `--match-head-commit <reviewed head>`. You do not merge and ask nobody.
   - **Your user approves:** the worker stops merge-ready and does not merge. Move the task to the approval status that your user chose (`<approval status>`; the default is "In Review"), ask, and save the id of the wait you posted:
     ```bash
     board --as <your-handle> task move <task> "<approval status>" --message "Merge-ready"
     board --as <your-handle> task ask <task> <user-handle> - < <question-file>   # "Approve the merge of <PR-URL> at head <sha>?"
     board --as <your-handle> task show <task> --json > <run-folder>/wait.json   # read the wait once, right after you ask
     WAIT_ID=$(jq -er '.item.wait_id | select(type == "string" and . != "")' <run-folder>/wait.json) &&
       printf '%s\n' "$WAIT_ID" > <run-folder>/wait-id      # save this id in your run folder
     board --as <your-handle> task show <task>                                  # read the card: your question, waiting on your user
     ```
     If the `jq -er` step fails (no id), or the card does not show the question you just asked waiting on your user, save no id: ask again.
     Then end your turn. Only an explicit approval from your user, for that PR and that head, counts. A comment about something else is not an approval. When your user answers, record the answer on the task. Clear the wait by the id you saved (`board --as <your-handle> task ask <task> --clear --wait <saved-wait-id>`). If the board says that wait is gone (`conflict/wait_cleared`), clear nothing: read the task again. If your user approves, merge the approved head as described in AGENTS.md, loop step 6. If the head changed, the approval is void: ask again. If not approved, send the changes to the worker and go back to part 6.
   Check: `gh pr view <PR-URL>` shows `MERGED`.
8. **Verify and clean up.** After the merge is on the remote, update your local copy of the integration branch. If you have no local checkout, make a verification worktree from the integration branch.
   ```bash
   fleet wt new <project> --slug verify-<YYYY-MM-DD> --branch <branch prefix>/<YYYY-MM-DD>-verify --base <branch>
   ```
   Check that the checkout is at the merge commit. Run the repository's verify commands from `config/repos.md` there. Read the result and check that CI on the merge commit is green.
   Follow the cleanup checks in AGENTS.md, loop step 7. Stop the worker session tree with `fleet session stop <session-id> --tree`. Read `git status --short --ignored`, check for unpushed commits, and copy the records. If all checks pass, run `fleet wt rm <project>/<slug>`.
   If you made a verification worktree, apply the same checks and remove it with `fleet wt rm <project>/verify-<YYYY-MM-DD>`. If a check fails, keep the worktree and ask your user.
   Check: `fleet wt list --project <project>` no longer shows the removed worktrees.
9. **Report.** Tell your user what landed, with the pull request and the merge commit. After part 8 verifies the merge commit, run `board --as <your-handle> task move <task> Done --message "<summary>"`.

**Record:** Write the answers in `SETUP.md`. Record what was slow or unclear and what you will change.

## Step 9: What to do next

- Keep the board as the record. Each effort is one task with an owner and a full description. Put each question for your user on its task with `board --as <your-handle> task ask`.
- When your user decides how you work, write the decision into your rules file the same day.
- Read [AGENTS.md](AGENTS.md) for the full loop and rules, and [`docs/`](docs/) for board practice ([`docs/board-guide.md`](docs/board-guide.md)) and lessons ([`docs/lessons.md`](docs/lessons.md)).
- Check `SETUP.md` again when you add a repository, a model or a machine.

## Appendix: Commands your user runs

Use the commands in the referenced step for full options.

### Commands only your user runs

Never run these commands yourself, inside or outside fleet.

| Command | Step | Reason |
|---|---|---|
| `fleet plugin add <dir>` | Step 0 | User installs trusted plugins |
| `fleet project plugins <project> --enable <name>` | Step 0 | User enables trusted plugins |
| `fleet daemon restart` | Step 1 | User restarts fleetd after a version warning |
| `board daemon start` | Step 1 | User starts boardd |
| `board daemon restart` | Step 1 | User restarts boardd after a fleet path warning |
| `board agent register <user-handle> --kind human` | Step 3 | Local administrator command |
| `board agent register <your-handle>` | Step 3 | Local administrator command. Use the delivery options in Step 3 inside fleet. |
| `board agent update <your-handle> --deliver '<delivery-spec>' --yes --admin` | Step 3 | Local administrator command for another worktree |
| `fleet harnesses set claude --setting-sources project` | Step 4 | Optional user setting |
| `board agent register <lead-handle>` | Step 7, optional | Local administrator command. Use the options in the project leads skill. |
| `launchctl bootstrap gui/"$(id -u)" <plist-path>` | Step 7, optional | User starts the supervisor service on macOS |
| `systemctl --user enable --now supervisor` | Step 7, optional | User starts the supervisor service on Linux |

For lead registration, see the [project leads skill](plugin/skills/project-leads/SKILL.md). For service setup, see the [supervisor guide](tools/supervisor/README.md#run-it-as-a-service).

### Commands your user runs during bootstrap or when you lack access

| Command | Step | Reason |
|---|---|---|
| `fleet project list` | Steps 0 and 2 | Check for an existing project |
| `fleet project add <repo-url> --name <project> --branch <branch>` | Steps 0 and 2 | Register a project from its Git URL |
| `fleet project add <path-to-your-checkout> --name <project> --branch <branch>` | Steps 0 and 2, optional | Register a project from a local checkout |
| `fleet wt new <orchestrator-project> --slug orchestrator --branch <branch prefix>/<YYYY-MM-DD>-orchestrator` | Step 0 | Create the orchestrator worktree |
| `fleet session new --harness <harness> --model <model> --mode <mode> --worktree <orchestrator-project>/orchestrator --title "Orchestrator" --prompt "Read AGENTS.md, then do GETTING-STARTED.md from Step 0."` | Step 0 | Start the orchestrator session |
| `fleet session list` | Step 0 | Check the orchestrator session |
| `bash scripts/link-skills.sh` | Step 0, outside fleet | Link skills in the private clone |
| `fleet serve mcp` | Step 0, outside fleet | Set the server command in the host |
| `fleet status` | Step 1 | Check fleetd. During bootstrap this starts it if needed. |
| `gh auth status` | Step 6 | Check the GitHub credential |
| `gh api repos/<owner>/<repo>/rules/branches/<branch>` | Step 6 | Read the branch rules |
| `gh api repos/<owner>/<repo>/branches/<branch>/protection` | Step 6 | Read the branch protection settings |
