# Machine limits (example)

In your private orchestrator repository (GETTING-STARTED Step 0), copy this file to `config/machine-limits.md`, then fill it with your user (GETTING-STARTED Step 5). [AGENTS.md](../AGENTS.md) reads it as `<config/machine-limits.md>` before every heavy start (loop step 3).

These numbers are starting guesses. Tune them after a few days of observation, and write each change here with the reason.

## Your machine

| Item | Value |
|---|---|
| CPU cores | `<fill in>` |
| RAM | `<fill in>` |
| Disk that holds the worktrees and build output (path) | `<fill in>` |
| Disk size | `<fill in>` |
| Does your user also use this machine for other work while agents run? | `<fill in>` |

## Read the current numbers

- **macOS:**
  - cores: `sysctl -n hw.ncpu`
  - RAM in bytes: `sysctl -n hw.memsize`
  - load (1, 5 and 15 minutes): `sysctl -n vm.loadavg`. Use the middle number, the 5-minute load.
  - free memory: `memory_pressure -Q` (it prints a free percentage)
  - compressed memory: `vm_stat`. Take "Pages occupied by compressor" × the page size that `vm_stat` prints, and divide by RAM. Use "occupied", not "stored" (the stored number is the size before compression).
  - free disk: `df -h <path>`
- **Linux:**
  - cores: `nproc`
  - RAM and free memory: `free -g`. Use the "available" column as free memory. Near a threshold, read `free -m` for more precision.
  - load: `cat /proc/loadavg`. The second number is the 5-minute load.
  - free disk: `df -h <path>`
- For `df`, use a path on the disk that holds the worktrees.
- `fleet build-slots` shows who holds fleet's build slots for Rust builds. To change the slot count, run `fleet --help` and read fleet's configuration docs.

## Limits

Round each count down, and never use less than 1. The last column is an example for a machine with 16 cores and 64 GB of RAM.

| Limit | Rule | Your number | 16 cores, 64 GB |
|---|---|---|---|
| 5-minute load limit for new heavy starts | about 1 × cores | `<fill in>` | 16 |
| Start a heavy job only when free memory is at least | 25% | `<fill in>` | 16 GB |
| Stop starting heavy jobs when free memory is below | 20% | `<fill in>` | 13 GB |
| macOS only: compressed memory cap | 35% of RAM | `<fill in>` | 22 GB |
| Heavy jobs at once (builds, full test runs, review fan-outs) | min(RAM in GB / 16, cores / 4) | `<fill in>` | 4 |
| Build slots (example: 8 jobs each) | cores / 8 | `<fill in>` | 2 |
| Disk: warn below | about 20% of the disk | `<fill in>` | your number |
| Disk: stop new builds below | about 10% of the disk | `<fill in>` | your number |

If your user uses the machine for other work, take one heavy job and one build slot off (but keep at least 1).

## How to read each number

- **Load limit.** When the 5-minute load is above it, start no new heavy job. Running jobs finish.
- **Free memory floors.** The "start" floor is higher than the "stop" floor, so the gate does not flip on and off. After a stop, start again only when free memory is back above the start floor in two readings about a minute apart.
- **Compressed memory cap (macOS).** High compressed memory means the machine is short of RAM even when free memory looks fine. Above the cap, start nothing heavy.
- **Heavy jobs at once.** Count across the whole machine, not per area. A single read-only reviewer is light and does not count.
- **Build slots.** At most this many heavy builds run at once, each with a fixed job count (for Rust, `CARGO_BUILD_JOBS`; 8 is an example: set it for your machine). Workers run build, lint and tests one after another.
- **Disk.** Below the warn line, tell your user. Below the stop line, start no new builds and ask your user with a board wait.
- **Launcher gate and lock** (for `launch-when-clear.sh`). `GATE_EXE`: `<fill in: the absolute path of your reviewed gate program>`. `LAUNCH_LOCK`: `<fill in: one absolute lock path that every launcher on this machine uses>`. `LAUNCH_HOLD_S`: `<fill in; default 600>` seconds, long enough for a new worker to register its heavy job. On a disk WARN, the gate says `<fill in: WAIT (default) or GO>`.

## Change log

| Date | Change | Reason |
|---|---|---|
| `<fill in>` | `<fill in>` | `<fill in>` |
