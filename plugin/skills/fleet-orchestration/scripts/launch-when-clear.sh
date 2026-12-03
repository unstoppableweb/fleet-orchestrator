#!/usr/bin/env bash
# launch-when-clear.sh <project> <slug> <harness> <model> <effort> <label> <brief-file> <load_max> [max_wait_s=6900]
# Wait until the 5-minute load is below <load_max> AND the gate program says GO, then create the
# worktree and session, send the brief, and print the session id.
# Exit 4 if the machine does not clear within max_wait_s; exit 1 on any refusal or launch error.
# Environment:
#   BRANCH_PREFIX  required; your public-safe branch prefix (AGENTS.md, "Branches")
#   WORKER_MODE    required; the worker permission mode from AGENTS.md, "Autonomy"
#   GATE_EXE       required; the absolute path of a trusted executable, run with no arguments.
#                  Exit 0 = GO; any other exit = WAIT. It must check memory, disk and the
#                  machine-wide heavy-job count (load alone is not enough), and exit non-zero
#                  when it cannot measure. The fleet-orchestration skill (section 3b) has an example.
#   LAUNCH_LOCK    required; the absolute path of the lock folder. Every launcher on this machine
#                  must use the same path (record it in your machine limits). The lock is held
#                  from the gate check until LAUNCH_HOLD_S seconds after the brief is sent, so the
#                  new worker can register its heavy job before the next launcher checks the gate.
#   LAUNCH_HOLD_S  optional; seconds to keep the lock after the launch (default 600; 0 = none)
# The session uses the project's plugin selection (`fleet project plugins`). There is no option to
# add plugins here: your user enables them on the project, so disabled skills stay disabled.
# The brief must be a regular file (not a symlink). It is read once, before the wait, into a
# private snapshot, and the snapshot is what is sent.
# Outputs (brief snapshot, wt.json, session.id) go to a new private folder (mktemp -d); its path is printed.
set -euo pipefail
[ "$#" -ge 8 ] || { echo "usage: launch-when-clear.sh <project> <slug> <harness> <model> <effort> <label> <brief-file> <load_max> [max_wait_s]"; exit 1; }
project=$1 slug=$2 harness=$3 model=$4 effort=$5 label=$6 brief=$7 load_max=$8
max=${9:-6900} every=${LAUNCH_INTERVAL_S:-120} hold=${LAUNCH_HOLD_S:-600}
# Check numbers before any arithmetic: bash evaluates text in $(( )) as an expression.
num() { [[ $2 =~ ^(0|[1-9][0-9]{0,6})$ ]] && [ "$2" -ge "$3" ] || { echo "$1 must be a whole number >= $3 (got: $2)"; exit 1; }; }
num max_wait_s "$max" 1; num LAUNCH_INTERVAL_S "$every" 1; num LAUNCH_HOLD_S "$hold" 0
[[ $load_max =~ ^[0-9]{1,4}(\.[0-9]{1,3})?$ ]] || { echo "load_max must be a number such as 16 or 16.5"; exit 1; }
prefix=${BRANCH_PREFIX:?set BRANCH_PREFIX}
mode=${WORKER_MODE:?set WORKER_MODE}
gate=${GATE_EXE:?set GATE_EXE to a trusted gate executable}
lock=${LAUNCH_LOCK:?set LAUNCH_LOCK to the one lock path that every launcher on this machine uses}
[ -z "${EXTRA_PLUGINS:-}" ] || { echo "EXTRA_PLUGINS is not supported: ask your user to enable the plugins on the project"; exit 1; }
case "$gate" in /*) ;; *) echo "GATE_EXE must be an absolute path"; exit 1;; esac
case "$lock" in /*) ;; *) echo "LAUNCH_LOCK must be an absolute path"; exit 1;; esac
[ -x "$gate" ] && [ -f "$gate" ] || { echo "GATE_EXE is not an executable file: $gate"; exit 1; }
case "$slug" in *[!a-z0-9-]*|''|-*) echo "slug may hold only a-z 0-9 -"; exit 1;; esac
[ -f "$brief" ] && [ ! -L "$brief" ] && [ -s "$brief" ] || { echo "brief missing, empty, not a regular file, or a symlink: $brief"; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)
umask 077
out=$(mktemp -d "${TMPDIR:-/tmp}/launch-$slug.XXXXXX")
set -o noclobber
cat < "$brief" > "$out/brief.md"
end=$(( $(date +%s) + max ))
held=0
trap '[ "$held" -eq 1 ] && rmdir "$lock" 2>/dev/null; true' EXIT
while :; do
  [ "$(date +%s)" -lt "$end" ] || { echo "machine not clear before the deadline (or $lock is stale); $slug not launched"; exit 4; }
  if mkdir "$lock" 2>/dev/null; then
    held=1
    l=$("$here/load5.sh" 2>/dev/null) || l=''
    case "$l" in ''|*[!0-9.]*) l='' ;; esac
    if [ -n "$l" ] && awk -v l="$l" -v m="$load_max" 'BEGIN{exit !(l < m)}' && "$gate" </dev/null; then break; fi
    rmdir "$lock"; held=0
  fi
  sleep "$every"
done
branch="$prefix/$(date +%Y-%m-%d)-$slug"
fleet wt new "$project" --slug "$slug" --branch "$branch" --json > "$out/wt.json"
got=$(jq -r '.worktree.slug // empty' "$out/wt.json")
[ "$got" = "$slug" ] || { echo "fleet returned worktree '$got', not $slug; stopping (see $out/wt.json)"; exit 1; }
fleet wt label "$project/$slug" "$label" >/dev/null
ses=$(fleet session new --harness "$harness" --worktree "$project/$slug" --model "$model" --effort "$effort" \
  --mode "$mode" --title "$label" --json | jq -r .id)
case "$ses" in ses_*) ;; *) echo "session not created (worktree $project/$slug exists; remove or reuse it)"; exit 1;; esac
echo "$ses" > "$out/session.id"
fleet session send "$ses" - --json < "$out/brief.md" | tail -1
echo "launched $slug as $ses at $(date +%H:%M) (5-min load $l); outputs in $out"
[ "$hold" -eq 0 ] || { echo "holding $lock for ${hold}s so the worker can register its heavy job"; sleep "$hold"; }
