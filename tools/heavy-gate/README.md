# heavy-gate

Count the heavy jobs that run on this machine. Decide if a new heavy job may start.

A heavy job uses a lot of CPU or memory: a review fan-out, a gate, a full build, a full test run.
Agents that each count only their own jobs can start too many at once.
This tool counts across all fleet sessions and all registered local jobs.

## Requirements

- Python 3.8 or later. Standard library only.
- Bash, for `heavy-register.sh`.
- The `fleet` CLI from fleet-rs on `PATH`, with `fleet --json session list` and `fleet --json session show <id>`.
  Not needed when you pass `--sessions <file>`.
- macOS or Linux.
  - macOS: free memory comes from `memory_pressure -Q`. Compressed memory comes from `vm_stat` and `sysctl -n hw.memsize`.
  - Linux: free memory comes from `MemAvailable` in `/proc/meminfo`. Linux has no compressed-memory figure, so that check is skipped.
  - Load: the 5-minute load average on both (`os.getloadavg()`).

## Commands

```sh
python3 heavy-gate.py count        # prints the number of heavy jobs; exit 3 = incomplete count
python3 heavy-gate.py count -v     # lists each heavy job, then the number
python3 heavy-gate.py check        # one JSON line; exit 0 = GO, exit 1 = WAIT
python3 heavy-gate.py --help
```

`check` gives WAIT when one of these is true:
- the 5-minute load is above `max_load5`;
- free memory is below `min_free_percent`;
- compressed memory is above `max_compressed_percent` (macOS only);
- a reading that the check needs is not available (load; free memory; compressed memory on macOS; RAM when `max_heavy_jobs` is `null`);
- the heavy-job count is not complete: the session list failed or is not a list, a session row has no id or no state, the registration folder is not safe (see "Safety"), a registration is unreadable or invalid (also a FIFO or a file of another user), or the `ps` query failed;
- the heavy-job count is at or above `max_heavy_jobs`.

`check` compares the unrounded readings with the limits. Only the printed JSON is rounded.
`count` prints the number it could establish. When some evidence was unreadable, it prints the reasons on stderr and exits 3: the number is then only a lower bound.

GO is not a reservation. Two callers that check at the same time can each see the same last free slot.
When that matters, let one launcher start the heavy jobs, one at a time.

The JSON line has `verdict`, `reasons`, `heavy_jobs`, `machine` and `limits`.

Register a local heavy job (not a fleet session) so that it counts while it runs:

```sh
./heavy-register.sh build-api -- cargo build --release
```

The script writes one file in `running/` (mode 0600, content `<pid> <label>`) and removes that file when the command ends.
The file name is `<label>.<pid>.<random>.job`. It is not a contract: read the content, not the name.
It removes the file only when the name is still the regular file of yours with the inode that it created.
Set `HEAVY_GATE_RUNNING_DIR` to use another folder. Use the same value for `heavy-gate.py`.
The folder must be a folder that you own with mode exactly 0700. `safepath.py` checks the path one component at a time from `/`:
each component is a folder of yours or of root, not writable by others (unless sticky), and no link except a link that root owns (such as `/tmp` on macOS).
The script creates missing components with mode 0700, and refuses any other folder (exit 2).
A registration counts only while its process is alive. The tool checks this with `ps -p <pid>`.

## What counts as heavy

The tool reads session titles. Name your sessions so that the patterns match:

| Key in `titles` | Default patterns | Counts as |
|---|---|---|
| `reviewer` | `^review` (but not `review track` or `review step`), `review run` | One job while the reviewer or any `review_child` session below it runs |
| `review_child` | `^review (track\|step)` | Part of its reviewer's job. The tool walks up to the reviewer |
| `single` | `^gate`, `^model read` | One job while it runs |

A reviewer often waits idle while its tracks work. That is why a review counts while any part of its tree runs.

Limits of the count:
- The walk up the tree stops at a session whose title matches neither pattern. A running review below such a session is not counted.
- When a parent lookup fails, or the walk passes 20 steps, the running part counts as its own job. The count can then be too high, never too low.
- A registration counts while a process with its pid exists. If the system reuses that pid, a stale registration can count until that process ends.
- When a reading or part of the count is not available, `check` gives WAIT (see the list above). On Linux, `check` needs `/proc/meminfo` with `MemAvailable`; `ps` must exist when registrations exist.

## Configuration

1. `--config <path>`, if you give it. A missing file is an error.
2. Else `config.json` next to the script, if it exists. Git ignores it.
3. Else only `config.example.json`.

The tool always loads `config.example.json` first. Keys in your file replace its keys, one level deep.
Copy the example to `config.json` and edit it.

The default limits follow the machine-limits step in GETTING-STARTED.md:

| Key | Default | Meaning |
|---|---|---|
| `max_load5` | `null` = number of cores | Highest 5-minute load for a new heavy start |
| `min_free_percent` | 25 | Lowest free memory % for a new heavy start |
| `max_compressed_percent` | 35 | Highest compressed memory, % of RAM (macOS only) |
| `max_heavy_jobs` | `null` = min(RAM in GB / 16, cores / 4), at least 1 | Heavy jobs at once |

These are starting guesses, not measured values for your machine (the example config says the same). Calibrate them after you watch the machine for some days.

## How the orchestrator uses it

1. Before it starts a heavy job (or gives an agent a GO for one), it runs `heavy-gate.py check`.
2. On GO, it starts the job. On WAIT, it queues the work and checks again when a job ends.
3. Workers wrap local heavy commands in `heavy-register.sh`, so the next `check` sees them.

The tool is advisory. It does not stop anything. Agents and the orchestrator must run it.

## Safety

- The tool only reads. It never stops, parks or messages a session.
- It never sends a signal to a process. It never stops a process by name or pattern.
- `heavy-register.sh` creates its registration file only when no file or link has that name, in a private folder that you own, and deletes only that file. It runs the command you give it, as you.
- Both tools open the registration folder and its files through folder descriptors, without following a link, and never block on a FIFO.
- Limit: the checks stop links and files of other users. A process that runs as you can still replace the registration between the inode check and the removal. The checks are not a boundary against your own processes.

## Self-test

From the repository root:

```sh
python3 -B tools/heavy-gate/test_heavy_gate.py
```

It uses `fixtures/sessions.json` (invented sessions), fake machine numbers and a temp folder under `/tmp`.
The temp folder name has spaces, quotes and a `$`, to show that no path is read as shell text.
It does not call `fleet` and does not read your live sessions or memory figures. It reads process metadata with `ps`.
