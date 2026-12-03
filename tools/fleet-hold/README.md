# fleet-hold

Pause a selected set of fleet sessions, and stop board notices from waking them while the hold lasts.
Lift the hold later and restore the board delivery settings that the hold changed.

Use it when your user asks to pause some work: for example, all Claude sessions except two efforts,
or every session in one project, while the machine is under pressure or a harness has a problem.

## Requirements

- [Bun](https://bun.sh). Tested with Bun 1.3. The tool is one Bun TypeScript file.
- The `fleet` CLI from fleet-rs on `PATH`: `session list` (with repeated `--state`), `session show`, `session park`, `session send`,
  `session resume`, `session stop` and `project list`, all with `--json`.
- The `board` CLI from fleet-board on `PATH`: `agent list` (with `--after <token>`), `agent show`, and `agent update` (only with `--unsafe-change-delivery`).
  The tool runs it with your own environment and board identity. It never removes the identity to get local-administrator access.
- macOS or Linux. The tool adds `~/.local/bin` and `~/.cargo/bin` to `PATH` when it calls the CLIs.
- **Response fields.** The tool reads these fields: sessions `id`, `state.state`, `harness.kind`, `title`, `parent`, `root`, `project_id`, `worktree_id`;
  board agents `name`, `state`, `delivery_channels` (`session`, `wake`, `content`, `quiet_secs`, `format`, `escalate_to`); the list token `next`.
  The public CLI skills do not document all of these fields. Treat them as specific to the versions you checked, not as safe defaults.
  The tool stops when a row has another shape, and refuses `--project` when no session row has `project_id`.
  A missing field never widens a selection: a child row (with `parent`) that has no `root` is never selected (its tree is unknown),
  a row with no `project_id` does not match `--project`, and a row with no `title` is never selected while `--keep-title` is set.

## Dry run is the default

`hold` and `lift` only print what they would do. They change nothing and write no state. A preview still reads from the `fleet` and `board` CLIs.
Add `--apply` to make the changes. `--dry-run` forces a dry run, also when `--apply` is present.
`status` only reads.

## Examples

Preview a hold of all Claude sessions except two trees. Replace the invented ids with yours:

```sh
./fleet-hold hold claude-pause --harness claude \
  --keep ses_example1 --keep ses_example2 \
  --reason 'Your user paused Claude work.'
```

Read the preview. Then add `--apply`. Check the hold, then lift it:

```sh
./fleet-hold hold claude-pause --harness claude --keep ses_example1 --keep ses_example2 \
  --reason 'Your user paused Claude work.' --apply
./fleet-hold status claude-pause
./fleet-hold lift claude-pause --resume --message 'The hold is lifted. Continue.'          # preview
./fleet-hold lift claude-pause --resume --message 'The hold is lifted. Continue.' --apply
```

Run `./fleet-hold --help` for every option.

## Behavior

- **Filters combine with AND.** Repeated `--harness` values match any listed harness. Each `--keep` id excludes its whole root tree.
  `--keep-title` and `--only-title` take regular expressions for session titles. `--root` selects one tree. `--project` selects a project slug.
  A hold needs at least one filter, or `--all`. Use `--all` only when you mean every live session.
- **A hold never acts on a session that its filters do not match.** Before each action (stop, park, steer, route change, lift message, resume)
  the tool reads the session again (`fleet session show`) and applies the full filter set that the hold saved: harness, titles, project, root,
  keeps and the orchestrator. After a refused park it reads the session again before the hold message.
  A session that no longer matches (for example, it was renamed) gets no action, and `status` shows "no longer matches the filters".
  The ledger alone never proves that a session belongs to a hold. A `--keep` id that does not exist (or whose tree is unknown) stops a hold;
  a lift then sends no message and resumes nothing.
- **The orchestrator is protected.** The tool finds the session whose title is `self.title` in the project `self.project` (see Configuration) and never holds it.
  Auto-detection also needs that session to run in a fleet worktree. If the tool cannot find the session, pass `--self <id>` (the id must exist). To include it, pass `--include-self` on both `hold` and `lift`.
- **Parking.** Idle sessions are parked. A running session, or an idle session that refuses to park, gets at most one hold message
  (the fixed `hold_message` from the config). Approvals stay pending. Some sessions (for example ACP sessions) can refuse steering.
- **The reason is never shown.** `--reason` (200 characters or fewer) is required, but it is not printed, not sent to sessions and not saved.
  Record why you paused work where your team tracks work.
- **Timing.** `--settle` sets the park retry window in seconds (default 1800). `--enforce` keeps checking for sessions that wake (default: the `--settle` value).
  Use `--settle 0 --enforce 0` for one pass. After the command ends, other messages can still wake a session. Run the same hold id again to enforce again.
- **`--stop-delegates` can interrupt work.** It stops (with `fleet session stop`) Claude sessions whose parent is held, including sessions that start during enforcement.
  Each one must also match the full filter set itself. A child that waits for an approval and matches the filters is stopped too.
  Kept trees, trees with a `--keep-title` match and the orchestrator are never touched. The tool never stops a root session. Lift does not restart a stopped delegate.
- **Board delivery changes only with `--unsafe-change-delivery`. It is unsafe and off by default.** `board agent update` has no conditional form.
  The tool reads the route again just before each update or restore and refuses when the route changed, but a change that someone makes in the short time
  between that read and the update is lost. Use the flag only when nobody else changes that identity's delivery during the hold.
  Without it, the hold changes no route and prints each identity that can still wake a held session. A safer workaround: change the route yourself with `board agent update`.
  With it, the tool saves the route, then removes only the `parked` wake state from routes to held sessions, so a notice does not wake a parked session.
  It never adds a wake state. It refuses a route that wakes only parked sessions (removing the state would disable the route).
  Notices stay in the inbox. The tool refuses to change an identity with more than one route and refuses unknown route settings.
  Changing another identity's route can need more permission than your identity has. Then the update is denied and the hold stops: ask the user or an administrator. The tool never retries as another identity.
- **Lift** restores the saved delivery routes first. A lift of a hold that changed routes needs `--unsafe-change-delivery` too.
  A restore goes back only from the held route (or the route read just before an unfinished update) to the saved original. With `--resume` it resumes only sessions that this hold parked itself, and that are still parked from that park:
  when a parked session wakes and the hold cannot park it again, the hold drops its claim. A parked state that the hold did not cause proves nothing.
  `--message` without `--resume` messages only live sessions.
  Lift does not restart stopped delegates. After a lift is complete, run `fleet session resume <id>` yourself for any session you still want to resume.
- **One hold per session.** A hold refuses a session or a board identity that another active hold (same state folder) covers. Lift that hold first.
- **The filters of a hold ID are fixed.** Running the same hold ID again with the same filters enforces again and keeps the earlier members.
  The same ID with other filters is refused. Use a new ID.
- **State** is outside the checkout: `--state-dir <dir>`, else `$FLEET_HOLD_STATE_DIR`, else `$XDG_STATE_HOME/fleet-hold`, else `~/.local/state/fleet-hold`.
  The folder must be a folder that you own, with mode exactly 0700, outside every git work tree and outside fleet's repository store.
  The tool checks the path one component at a time from `/`: each folder above it is yours or root's and not writable by others (unless sticky),
  and the only link it follows is a link that root owns (such as `/tmp` on macOS). It creates a missing component (mode 0700) only after the folder above it passed.
  Each hold is `<id>.json` (mode 0600). Before it uses a ledger, the tool opens it without following links or blocking on a FIFO, and checks that it is a private
  regular file that you own, with one link, the expected schema (no unknown keys) and only the changes a hold makes. Otherwise it stops and changes nothing.
  One hold or lift runs at a time (`.lock` in the state folder). If an interrupted command leaves `.lock`, remove only that file,
  and only after you confirm that no hold or lift runs. The tool removes the lock only when it is still the file that the tool created (same inode and a random token).
  Limit: Bun has no `unlinkat`, so a process that runs as you can still replace the lock between that check and the removal. The 0700 folder keeps other users out.
- Do not put credentials in reasons, messages or filters. The tool refuses text that looks like a token.

## Safety

- It never sends a signal to a process itself and never stops a process by name or pattern. It acts only through the `fleet` and `board` CLIs, one session id per call. `fleet session stop` (with `--stop-delegates` only) asks fleet to stop that one session.
- It deletes no files except its own lock file in the state folder. It writes each ledger to a new temp file, then renames it.

## Configuration

The tool reads `config.example.json`, then replaces its keys with the keys in `config.json` next to the tool, if that file exists. Git ignores `config.json`.

| Key | Default | Meaning |
|---|---|---|
| `self.title` | `ORCHESTRATOR` | Title of the orchestrator session to protect |
| `self.project` | `orchestrator` | fleet project slug of that session |
| `hold_message` | A short "finish, write state, stop" text | The fixed message sent to sessions that do not park |

## How the orchestrator uses it

1. Your user asks for a pause. The orchestrator writes the filters and runs the hold without `--apply`.
2. It shows the preview to your user, or checks it against the request. Then it runs the same command with `--apply`.
3. It records the hold id where your team tracks work, and runs `status` when it needs to.
4. When your user lifts the pause, it previews the lift, then runs it with `--apply`.

## Self-test

```sh
cd fleet-hold
bun test
```

The test file sets a 60-second limit for each test (`setDefaultTimeout`), because some tests wait through retry windows and start the tool many times.

The tests run against fake `fleet` and `board` CLIs (`fixtures/shim.ts`, invented sessions in `fixtures/fleet.json`).
They do not call the real CLIs and change no live state. Each test copies the tool into its own temp folder, keeps its state folder there, and deletes only that folder.
The fake CLIs are created once per run in one shared temp folder, and the tool is started through the Bun binary. No path is put into shell text.
The temp folders are under `/tmp` (else the system temp folder), because Bun can start slowly under a per-user temp folder.
