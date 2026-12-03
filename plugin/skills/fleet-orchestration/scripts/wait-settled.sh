#!/usr/bin/env bash
# Wait until a fleet session *tree* has settled: the root is not running and
# none of its delegates is running, on two checks in a row.
#
# Why: a mini-swarm root or a speed run (multi-track-review) launches
# delegates, ends its turn, and is woken by their completion notices. A
# `fleet session send --wait` returns when the *first* turn ends, long before
# the work is done.
#
# Usage: wait-settled.sh <ses_id> [interval_s=60] [max_s=6900]
# Run it in the background. Exit codes:
#   0  settled: the root is idle/parked/stopped, has no background work, and no delegate is
#      queued, starting, running or waiting
#   2  the root failed
#   3  the root or a delegate waits on an approval
#   4  timed out
#   1  bad arguments
# A read that fails or has an unexpected shape never counts as settled. The tree output must be
# JSON that names the root session id; a tree without it is unknown, so it is busy.
set -uo pipefail
ses=${1:?usage: wait-settled.sh <ses_id> [interval_s] [max_s]}
interval=${2:-60}
max=${3:-6900}   # start it again after exit 4
# Check numbers before any arithmetic: bash evaluates text in $(( )) as an expression.
for v in "interval_s:$interval" "max_s:$max"; do
  [[ ${v#*:} =~ ^[1-9][0-9]{0,6}$ ]] || { echo "${v%%:*} must be a whole number of 1 or more (got: ${v#*:})"; exit 1; }
done
start=$(date +%s)
quiet=0

while :; do
  root=$(fleet session show "$ses" --json 2>/dev/null)
  state=$(jq -r '.state.state // .state // "unknown"' <<<"$root")
  # jq treats [] and {} as true, so test the length.
  bg=$(jq -r '(.background // false) as $b | if ($b|type)=="array" or ($b|type)=="object"
    then (if ($b|length)>0 then "yes" else "no" end) elif $b == false then "no" else "yes" end' <<<"$root" 2>/dev/null) || bg=unknown
  tree=$(fleet session tree "$ses" --json 2>/dev/null) || tree=''
  jq -e --arg s "$ses" '(type=="object" or type=="array") and any(..; . == $s)' >/dev/null 2>&1 <<<"$tree" || tree=''
  busy=$(jq -e '[.. | objects | select(has("status")) | select(.status != "completed" and .status != "failed" and .status != "stopped" and .status != "cancelled" and .status != "canceled")] | length' <<<"$tree" 2>/dev/null) || busy=unknown
  [ -n "$tree" ] || busy=unknown
  waiting=$(jq '[.. | objects | select(((.status? // "")|tostring|test("awaiting")) or ((.state? // "")|tostring|test("awaiting")))] | length' <<<"$tree" 2>/dev/null) || waiting=0
  [ -n "$tree" ] || waiting=0
  [ "$waiting" = 0 ] || { echo "a delegate awaits approval"; exit 3; }

  case "$state" in
    failed) echo "root failed"; exit 2 ;;
    awaiting-approval|awaiting_approval) echo "root awaits approval"; exit 3 ;;
  esac

  if [[ "$state" =~ ^(idle|parked|stopped)$ && "$bg" == "no" && "$busy" == "0" ]]; then
    quiet=$((quiet + 1))
    if (( quiet >= 2 )); then
      echo "settled: state=$state after $(( $(date +%s) - start ))s"
      exit 0
    fi
  else
    quiet=0
  fi

  if (( $(date +%s) - start > max )); then
    echo "timeout: state=$state bg=$bg busy_delegates=$busy"
    exit 4
  fi
  sleep "$interval"
done
