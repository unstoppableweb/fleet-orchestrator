# supervisor

The supervisor monitors the health of your orchestration. It reads fleet and fleet-board, compares them with a map of your long-running sessions (the "seats", in `orchestration.yaml`), and files issues on a board named **`health`** as the board identity **`supervisor`**. Your user watches that board. The orchestrator also watches it and acts on each issue.

It is a Bun program. Run it in the background with a service manager (launchd on macOS, or a systemd user unit on Linux), outside fleet.

## Requirements

- [Bun](https://bun.sh). Tested with Bun 1.3. Run `bun install --frozen-lockfile` in this folder before you run the type check.
- The `fleet` CLI from fleet-rs and the `board` CLI from fleet-board. The calls it makes are in "CLI calls" below.
- A `health` board and a `supervisor` identity (see "Set up the health board").
- macOS or Linux.

## What it does and does not do

- It is **read only on fleet**. It never sends, steers, parks, stops, resumes, schedules, approves or answers anything. It never sends a signal to a process.
- It **does not start a daemon on purpose.** Three measures work together:
  - Each loop calls `fleet daemon status` and `board daemon status` first (these never start a daemon) and makes no other call to a daemon that is down or still starting. It probes fleet again just before `fleet status` (which starts fleetd when it is down). When that second probe fails, every fleet reading of the loop is dropped, `fleet status` is not called, and the loop reports fleet as down (exit 4 with `--once`).
  - While it collects data, the first call that fails because the daemon went away stops all later calls to that daemon in the loop.
  - Every CLI call gets `FLEETD_BIN` and `BOARDD_BIN` set to a path that does not exist (a new random name under `/nonexistent` for each run; the supervisor refuses to call a CLI if that path exists). Reads of a running daemon do not use them.
  - **Why this works.** In the current sources, both CLIs choose the daemon program in this order: an explicit command-line option, then the variable (`$FLEETD_BIN` or `$BOARDD_BIN`), then a program next to the CLI, then `PATH`. The variable is used as given, so a path that does not exist makes the start fail with an error, and nothing starts. The supervisor never passes an explicit daemon option, so the variable always wins. A test checks both: the variables are set on every call, and no call has a daemon option.
  - **Limits.** This protection depends on that resolution order in the current sources. The tests use fake CLIs: they check only that the supervisor passes these variables, not how a real CLI resolves them. They do not qualify a fleet or board version. Before unattended use, and after each upgrade of either CLI, check the resolution order yourself (in the release notes or the source of the version you run), with a throwaway data root. The public `board-cli` skill does not list `BOARDD_BIN`; the fleet-board source does. A daemon that restarts by itself (for example, from a service manager) is not controlled by the supervisor. For the board, the `board-cli` skill documents a `launchd.json` marker in the board data root that blocks every client auto-start; use it if you run boardd from launchd.
- **Timeouts send no signal.** A CLI call that passes `command_timeout` is left to finish, and the loop treats it as failed. Until it ends, every new call to that CLI fails at once (the error names the CLI), so hung calls never pile up. The supervisor keeps at most 16 MiB of each output stream of a call; a call with more output fails.
- **Response shapes.** It checks the fields it uses: a session read must have `id` (the seat's id) and `state`; scheduled sends need `id`, `session`, `due_at` and `state`; board lists need an `items` array, and every row must have the fields of its kind (a task: `id`, `number`, `board_id`, `status_id`, `created_at`, `updated_at`; a board: `id`, `slug`; an agent: `name`; a history event: `kind`). A response of another shape leaves that check unevaluated (an open issue stays open); it never counts as an empty list. Some fields that it reads (`last_active_at`, `created_at`, `project_id`, `worktree_id`, `due_at`, `attachment_count`) are not in the public CLI skills. Check them with your versions.
- **Board waits.** The supervisor reads each recipient's wait and its own start time from `waits[]`. It uses the single wait fields only when the list is absent. An invalid list or a missing requested recipient leaves the wait check unevaluated. An invalid list also prevents a task move.
- It **writes only to the `health` board** (the board in `board.slug`; creates name the board by the id that the loop read), as `supervisor`, and only to tasks that it created. The `supervisor` identity is for this program only: do not use it for anything else. It uses `task create`, `task update` and `task move`. Right before each update or move it reads the task again (`task show`) and checks the board, the creator, the `supervisor.key` field and the status that the loop read. The write then uses `--if-version`, so the board refuses it if the task changed. If a person moved the task, the write is refused and the next loop syncs. The supervisor rewrites the description of its own tasks: write your notes as comments, not in the description.
- Notes go into an **Updates** section of the task description, not into comments. It never uses `comment add` or `attach add`, because these cannot be bound to a version.
- Board writes cause ordinary board notices. Identities that watch or subscribe to the health board get them, and a `fleet:` delivery channel can then wake their sessions. That is the intended way for the orchestrator to learn about an issue.
- **Copied text cannot make a board mention.** Every `@` in text that it writes becomes a full-width `＠`.
- **Copied text is redacted.** The supervisor replaces recognized credentials with `[redacted]` before shortening copied text. It also redacts board text, CSV cells, logs and console output. It replaces input longer than 65,536 characters with `[text too long to redact]`. Credentials in unknown formats can pass through.

  The patterns cover GitHub, OpenAI-style, Slack and AWS keys, JWTs, private keys, Basic and Bearer authorization credentials, and URL userinfo. They also cover native board agent tokens. The `bat_` prefix can follow letters or digits, and matching is case-insensitive. The pattern covers clipped tokens with at least 16 base32 characters and tokens wrapped across a line break.

  The patterns also cover API keys that start with `AIza` and the full signature of a recognized JWT. The supervisor treats `pwd` as a password label.

  Credential labels such as `token`, `password`, `api_key` and `secret` also match within longer names and JSON keys. Double quotes, single quotes and backticks can enclose a value. Escaped quotes stay inside the value. If the value has no closing quote on the same line, redaction continues through the end of the text. An unquoted value extends to the next pipe, line break or end of text.

  Only board text changes `@` to prevent mentions. Logs, console output and local CSV files keep `@`. CSV cells that start with `=`, `+`, `-`, `@` or a tab get a leading `'`, so a spreadsheet shows them as text.
- **Tasks of other boards appear by reference only** (the board slug, `#` and the task number, with its age and owner), never with their title. A task whose title starts with `PRIVATE:` shows only its reference.
- It **writes files only** in its state folder (`state/`: state, report copies and CSV files) and its log folder (`logs/`). `--state-dir` and `--log-dir` move them. It checks a folder path one component at a time from `/`: each folder above is this account's or root's and not writable by others (unless sticky), and the only link it follows is a link that root owns and that is not the last component (such as `/tmp` on macOS). The last folder must be this account's, with mode 0700. It creates a missing component (mode 0700) only after the folder above it passed, and only after the config is valid. It refuses any other folder (exit 64). Each file is mode 600. New files are created exclusively without following links; the state file is replaced through a new temp file and a rename. Before it reads, appends to or rotates a file, it checks that the file is a regular file of this account with one name and mode 600 (not a link). It opens files without blocking on a FIFO. An unsafe log file is reported on stderr and left alone. Limit: Bun has no `openat`, so a process of this same account can still change a folder between two checks. The checks stop links and files of other accounts; they are not a boundary against your own processes.
- It reads delivery health **as `supervisor` by default** (`board.delivery_read: self`): it then sees only identities that share a board with it. `admin` reads other identities' delivery health as the local administrator. That is a read, but a privileged one: it needs `board.delivery_read_reason`. Any other value is refused.
- **Session titles and project names stay off the board by default.** Every board write follows this: the daily and weekly reports and the approval alert list session ids, states and ages. `reports.include_titles: true` adds the titles of sessions outside the map (also in the approval alert) and project names (one line each, Markdown marks removed). The local CSV keeps them.
- **Data roots.** Set `paths.fleet_home` and `paths.board_home` when your fleet or board uses a data root that is not the default. The supervisor passes them as `FLEET_HOME` and `BOARD_HOME`. Without them, the CLIs use their default roots, and the supervisor could read (and report on) another installation. Only these config values set the roots: the CLI environment is an allow list, so a `FLEET_HOME` of the shell that started the supervisor is not passed on. Limit: the supervisor cannot prove which daemon answers on that root. A process of your own account that takes over the socket would be read as fleet or board.
- One loop makes about 12 short CLI calls, plus one per board (its Triage read) and one to three per seat. It reads no transcripts. It reads the full session list only for the daily and weekly reports.

## Checks

| Check id | Subject | Default severity | Condition |
|---|---|---|---|
| `fleet.unreachable` | fleetd | critical | `fleet daemon status` fails, or every seat read fails. One issue, not one per seat |
| `session.missing` | seat | error | fleet has no session with the seat's id |
| `session.state` | seat | error (warn for an unknown state) | the session is in a `fail_states` state, or in a state that is not in `ok_states` |
| `session.approval` | seat | error | the seat waits on a tool approval longer than `awaiting_approval_after` |
| `session.quiet` | seat | from `quiet` | no activity (`last_active_at`) for longer than a threshold. The highest threshold that is passed sets the severity |
| `schedule.missing` | seat | from `schedule.severity` | no pending scheduled send to the seat (that contains `match`, if set) is due within `within`. Skipped while the seat is in a `skip_when_state` state. The evidence shows the last sends and their errors |
| `schedule.overdue` | seat | from `schedule.severity` | no send is due in the window, and a pending send is overdue by more than one loop interval (at least 5 minutes): fleet did not deliver it. A send counts as due only when it is not later than `within` and not overdue |
| `background.missing` | seat | warn | the seat has no background work while it is in one of `background.states` |
| `identity.disabled` | seat | error | the seat's board identity is disabled or expired |
| `delivery.unreachable` | seat | error | the identity's board delivery is not reachable |
| `delivery.stale` | seat | warn | the last delivery is older than `delivery.max_age` (off by default) |
| `delivery.session_mismatch` | seat | error | the identity's `fleet:` channel points at a session that is not the seat's session |
| `board.stale` | board | warn | In Progress or In Review tasks with no update, owner activity or move for `stale_after` |
| `board.triage` | board | warn | items in Triage for longer than `triage_after` |
| `board.user_waits` | board | info | waits on your user (`board.user`) older than `user_wait_after` |
| `board.disabled_owner` | board | warn | open tasks owned by a disabled or expired identity |
| `fleet.awaiting_approval` | all | warn | any session that is not a seat in awaiting_approval for longer than `machine.awaiting_approval_after` |
| `fleet.status_warning` | fleetd | warn | `fleet status` prints a warning line (for example, fleetd is older than the CLI) |

Board checks make one issue per board, with the task list in the evidence. If the board daemon is down, the supervisor cannot file anything: it logs `CRITICAL board unreachable` and `--once` exits 3.

Disk space is not checked here. Use [`../disk-usage/check.py`](../disk-usage/) for that.

## Issue lifecycle

- Each issue has a stable key, `<check id>:<subject>` (for example `schedule.missing:lead-example`). Severity sets the priority: info = low, warn = medium, error = high, critical = urgent.
- **Open:** a task opens in **Open** when the condition holds for `open_after_loops` loops (default 2; critical: 1). At most `max_new_per_loop` (5) new issue tasks open in one loop (reports are not counted); the most severe go first and the rest wait for the next loop.
- **Update:** while the condition holds, the task changes only when the severity or the evidence changes materially (an update and one note). A "Still open" note comes at most every `still_open_comment` (6h).
- **Resolve:** when the condition is absent for `clear_after_loops` (2) loops in a row, the supervisor adds a note and moves the task to **Resolved**. A check that could not run never clears an issue, and it breaks a clear streak. Each check has its own scope: for example, a failed scheduled-send list leaves `schedule.missing` open, and a failed Triage read of one board leaves only that board's issue open.
- **Return:** if a Resolved issue comes back for `open_after_loops` loops, the supervisor moves the same task back to Open. When a Resolved task changed on the board since the last loop (its `updated_at` differs), the supervisor reads its history first. If a person made the last move to Resolved (for example, they reopened and closed it between two loops), or the history cannot be read, the task becomes quiet and is never reopened.
- **People:** **Acknowledged** is kept; the task still moves to Resolved when the condition clears. **Dismissed** (or Resolved by a person while the condition holds) stays quiet. A new task opens only when the condition clears and comes back, or after `dismissed_quiet` (7d in the example; left out, there is no time limit). The supervisor never moves a Dismissed task.
- **Seats and boards that are not checked:** when a seat is disabled or removed from the map, or a board is in `board_checks.skip`, its open issues resolve after the clear loops. When a check family is disabled (`machine.enabled`, `board_checks.enabled`), or a seat has no identity, its open issues resolve too.
- **Tracking:** each task has fields (`supervisor.key`, `supervisor.check`, `supervisor.seat`, `supervisor.severity`, `supervisor.fingerprint`, `supervisor.first_seen`) and a footer in its description. Do not edit them. The local state is `state/state.json`. If the file is lost, the supervisor rebuilds it from the board. Who resolved a task comes from the board's history (`task history`): the actor of the last `item_moved` event whose card is in the Resolved status. The supervisor reopens only a task that it resolved itself. A task that a person resolved, or one whose history cannot be read, is treated like Dismissed.
- A failed board write leaves the state as it was, so the next loop tries again. If a create worked but its reply was lost, the next loop finds the task with that key and tracks it ("adopted"). It does not file a second task.

## Rolling reports

| Key | When | What |
|---|---|---|
| `config.review` | every day at `config_review.at` (local time) | a nudge to review the map: each seat and its expectations, the thresholds, the issues of the last day that were Dismissed or flapped, seats with no live session, live top-level sessions older than `long_running_after` (and active in the last 3 days) that are not in the map, and top-level agent identities that are not disabled or expired and are not in the map |
| `hygiene.sessions` | every week on `hygiene.weekday` at `hygiene.at` | fleet sessions that are `stopped` with no activity for `stopped_after` (7d): id, last activity, and whether the folder still exists (title and project only with `reports.include_titles`). Above `attach_over` rows, the task lists the oldest ones, and the full list is a local CSV file (`state/reports/stopped-sessions-<period>.csv`). It is not uploaded. Sessions in `hygiene.exempt` are never listed. **A suggestion only: the supervisor never removes anything** |

Each run creates one new task (info, priority low). Then it adds the note "Replaced by health#N." to each open task of an earlier period with the same key and moves it to Resolved. The whole report is saved under `state/reports/` (already redacted) the first time the period is planned. If a run stops part-way, or the state file is lost, the next run finds this period's task and does only the missing steps, so a period does not get a second task (unless someone deletes its task).

## Set up the health board

Do this once, with your user. The commands are from the `board-cli` skill of fleet-board.

1. Register the identity as the local administrator (no `BOARD_AGENT` set): `board agent register supervisor --kind agent`. It needs no delivery channel. The supervisor selects it with `BOARD_AGENT=supervisor` on its board calls, as the same user account that registered it (see the `board-cli` skill for how identities and credentials are selected).
2. As yourself, create the board with the four statuses it uses:
   ```bash
   board board create health --name "Health" \
     --task-status Open:queued --task-status Acknowledged:active \
     --task-status Resolved:done --task-status Dismissed:done
   board board add-member health supervisor
   board board add-member health <user-handle> --role admin
   board board watch health
   ```
3. Copy the map and edit it: `cp orchestration.example.yaml orchestration.yaml`. Put in your user's handle (`board.user`) and one entry per seat (`fleet --json session list` gives the ids; `board agent show <handle>` the identities). The supervisor refuses to run without `orchestration.yaml`, on the example file, or while a `ses_example…` id is left.
4. Check it: `bun run dry-run`. Read the findings. It writes nothing.

## Run it

Run these in this folder.

| Command | What it does |
|---|---|
| `bun run dry-run` | One loop. It prints the findings and the actions and writes nothing (no board writes, no state, no log file). Add `--verbose` to print each new task's description, or `--force-reports` to plan the reports of the current period again (a daily report is due only after its time of day) |
| `bun run once` | One real loop |
| `bun run start` | The loop in the foreground (interval from the config, default 5m). The service runs this |
| `bun run test` | The tests: invented fixtures, a fake board and fake `fleet` and `board` CLIs. No real CLI is called. Temp folders go under `/tmp` and each test file removes the folders it created; lock ports are picked free for each run |
| `bun run typecheck` | Check TypeScript types |

Options: `--config FILE`, `--interval DUR`, `--state-dir DIR`, `--log-dir DIR`.

Exit codes (`--once` and `--dry-run`): 0 OK; 1 an error or a failed board write; 2 another supervisor holds the lock; 3 the board daemon is down; 4 fleetd is down; 64 a configuration or usage error (this includes a missing `orchestration.yaml`). The loop mode does not exit on errors. It logs them and tries again on the next loop.

Only one supervisor runs at a time. The lock is a listening socket on `127.0.0.1:47391` (config `lock_port`). The kernel gives the port to one process only and frees it when that process stops, so a lock is never stale. If another program uses the port, change `lock_port` (an integer from 1 to 65535; 0 is refused, because it would give each process its own port). The lock is per port: two supervisors with different `lock_port` values can both run, so use one `lock_port` for each state folder. `--dry-run` takes no lock.

Logs: `logs/supervisor.log` (rotates at 5 MB, keeps 3 old files). The config is read only at start: restart the service after you change `orchestration.yaml`.

## Run it as a service

### macOS (launchd)

`service/supervisor.plist.template` is a launchd user-agent template. `scripts/render-plist.sh` fills it in. It renders in a new private staging folder, then creates one new file (mode 644), the path that you give, with an exclusive create that never follows a link. The output folder must exist and be a private folder of yours (mode 0700, the same path checks as above). It refuses a path that exists, and never overwrites a file.

**The service logs are outside the supervisor's protections.** launchd opens `StandardOutPath` and `StandardErrorPath` itself, before the supervisor starts, and follows links. The TypeScript checks cannot cover these two files. So the script refuses to render unless the log folder (`SUPERVISOR_LOG_DIR`, an absolute path, else `logs/` in this folder) already exists as a private folder of yours with no link in its path, and each of `service.out.log` and `service.err.log` is missing or a private regular file. It prints the `mkdir -m 700` command to create the folder. This is a check at render time only: keep the folder private, and check it again before each `launchctl bootstrap`. It never calls `launchctl`; it prints the next commands for you to run, with each path quoted for the shell.

```bash
mkdir -m 700 -- logs                           # once: the service log folder must exist and be private
out="$(mktemp -d)/local.supervisor.plist"     # a new private folder: not a fixed name in a shared folder
bash scripts/render-plist.sh "$out" local.supervisor   # label is optional
# then read the file, and run the commands that the script printed:
#   cp -n -- <the file> ~/Library/LaunchAgents/local.supervisor.plist
#   launchctl bootstrap gui/"$(id -u)" ~/Library/LaunchAgents/local.supervisor.plist
```

`cp -n` never replaces an installed file. To replace an installed service with the same label, first stop it (`launchctl bootout`), read the old file, and remove it yourself. That is a separate step.

The plist runs `bun run src/main.ts` in this folder (with the `bun` found when you rendered it), with `HOME` and the `PATH` of the shell that rendered it (set `SUPERVISOR_PATH` to choose another). The supervisor itself calls `fleet` and `board` at `paths.fleet` and `paths.board` (default: `.local/bin/fleet` and `.cargo/bin/board` in the home folder), and gives them `paths.path` as their `PATH`. Set these in the map when your CLIs are elsewhere. Restart after a config change: `launchctl kickstart -k gui/$(id -u)/local.supervisor`. Stop: `launchctl bootout gui/$(id -u)/local.supervisor`.

### Linux (systemd user unit) — UNVERIFIED

This example was not tested. Check it against your system's systemd documentation before you use it. Replace each `<placeholder>`.

```ini
# ~/.config/systemd/user/supervisor.service
[Unit]
Description=Orchestration health monitor (supervisor)

[Service]
WorkingDirectory=<path to this folder>
ExecStart=<path to bun> run src/main.ts
Environment=PATH=<folders with fleet, board and bun>:/usr/bin:/bin
Restart=always
RestartSec=60
Nice=10

[Install]
WantedBy=default.target
```

Then: `systemctl --user daemon-reload`, `systemctl --user enable --now supervisor`.

## CLI calls

Every call is in the public CLI skills: `fleet-cli` (fleet-rs) and `board-cli` (fleet-board).

| Call | Changes state? | When |
|---|---|---|
| `fleet --json daemon status` | no | each loop, first |
| `fleet --json session show <id>` | no | each loop, per enabled seat |
| `fleet --json scheduled list`, `... --all --session <id>` | no | each loop; the second per seat with a schedule |
| `fleet --json session list --state awaiting-approval` | no | each loop (`machine.enabled`) |
| `fleet status` | no (it starts fleetd if it is down; the supervisor calls it only right after a new `daemon status` says up) | each loop (`machine.enabled`) |
| `fleet --json session list`, `fleet --json project list` | no | daily and weekly reports |
| `board --json daemon status` | no | each loop |
| `board --json board list`, `status list -b health`, `task list ...`, `task find ...`, `agent show <handle>`, `agent list` (lists read every page with `--after`) | no | each loop (`agent list`: daily report) |
| `board --json task history <id>`, `task show <id>` | no | before a reopen decision; before each write |
| `board --json task create ... -b <health board id>` | yes, health board only | a new issue or report |
| `board --json task update <id> --if-version N ...`, `task move <id> <status> --if-version N ...` | yes, own health tasks only | updates, notes, resolve, reopen |

## Configuration

`orchestration.example.yaml` has a comment on every key. Durations: `90s`, `30m`, `6h`, `1d`. Severities: `info`, `warn`, `error`, `critical`.

### Add a seat

1. Find the session id and the identity: `fleet --json session show <session-id>` and `board agent show <handle>`.
2. Add an entry under `seats:` (see `lead-example` in the example for every option).
3. Run `bun run dry-run`, read the findings, then restart the service.

To stop checking a seat, set `enabled: false` on it (keep the entry and a comment that says why). When a seat gets a new session, change `session:`, and fix its board delivery too (`delivery.session_mismatch` shows the difference).
