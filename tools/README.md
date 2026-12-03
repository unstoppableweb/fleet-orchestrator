# Tools

Four small tools help the orchestrator keep the machine safe while many agents work.
Each tool works with no code edits. Put your machine's values in its config file.

| Tool | What it does | Use it when | Needs |
|---|---|---|---|
| [heavy-gate](heavy-gate/) | Counts heavy jobs (review fan-outs, gates, registered builds and test runs) across all fleet sessions. Compares load, memory and the count with your limits: GO or WAIT. | Before every heavy start: a build, a full test run, a review fan-out | Python 3.8+, `fleet` CLI |
| [fleet-hold](fleet-hold/) | Pauses a filtered set of fleet sessions. With `--unsafe-change-delivery` (a route change that can lose a concurrent edit), also keeps board notices from waking them. Lift restores the board routes and, with `--resume`, resumes the sessions it parked. Dry run by default. | Your user asks to pause some work, or the machine needs a quiet period | Bun, `fleet` and `board` CLIs |
| [disk-usage](disk-usage/) | Checks free space against warn and stop limits. Scans folders you name (metadata only) and writes JSON, Markdown and HTML reports. | Before heavy starts (the check), and when free space is low or drops fast (the scan) | Python 3.9+ |
| [supervisor](supervisor/) | Monitors the health of the orchestration: compares fleet sessions, scheduled sends, board identities and boards with a map of your seats, and files issues on a `health` board. Read only on fleet. | Always, as a background service, after GETTING-STARTED Step 3 | Bun, `fleet` and `board` CLIs, a `health` board |

All four run on macOS and Linux. Each README says which parts differ between the two.

## How the orchestrator uses them

The machine-limits step in [GETTING-STARTED.md](../GETTING-STARTED.md) gives the numbers. These tools apply them:

1. **Before a heavy start**, run `heavy-gate/heavy-gate.py check` and `disk-usage/check.py`.
   Start only when both say GO or OK. Otherwise queue the work and check again when a job ends.
2. **Workers** wrap local heavy commands in `heavy-gate/heavy-register.sh`, so the count sees them.
3. **When the disk is low**, give a delegate a bounded `disk-usage/scan.py` run over the worktree folder.
   Read its `report.md`. Propose clean-ups to your user with the evidence. The tools never delete anything.
4. **Watch the `health` board.** The supervisor files an issue when a seat stops, goes quiet, loses its schedule or its board delivery, or when boards have stale, untriaged or waiting work. Move each issue to Acknowledged when someone is on it, or Dismissed when it is a false positive, and tune `supervisor/orchestration.yaml`.
5. **When your user asks for a pause**, preview `fleet-hold hold ...`, check the list, then run it again with `--apply`.

## Common rules

- Copy `config.example.json` to `config.json` next to the tool and edit it (supervisor: `orchestration.example.yaml` to `orchestration.yaml`). Git ignores the copies.
- No tool deletes your data or sends a signal to a process itself. The supervisor writes only to its own tasks on the `health` board. fleet-hold changes sessions only through the `fleet` CLI, one session id at a time, and only sessions that match all its filters (`--stop-delegates` asks fleet to stop sessions).
- The tools delete only their own registration, lock and temp files. The self-tests also delete the temp folders they create.
- Reports, state and logs stay local and private: folders with mode 0700, files with mode 0600, no link followed. fleet-hold keeps its state outside the checkout (`~/.local/state/fleet-hold` by default). The other tools use `reports/`, `state/`, `logs/` and `running/` next to the tool. Git ignores them.
  Each tool checks a folder path one component at a time and follows no link except a link that root owns (such as `/tmp` on macOS).
  These checks stop links and files of other users; a process that runs as you can still race them.
  One exception: launchd opens the supervisor's two service log files itself, outside these checks (see the supervisor README).

## Self-tests

Each self-test uses invented data and a temp folder. None reads your live sessions or scans your files.

Run these in this folder:

```sh
python3 -B heavy-gate/test_heavy_gate.py
(cd fleet-hold && bun test)
python3 -I disk-usage/test_disk_usage.py
(cd supervisor && bun test)
```

The temp folders are under `/tmp`. Some test folder names have spaces, quotes and a `$`, to show that no path is read as shell text.
