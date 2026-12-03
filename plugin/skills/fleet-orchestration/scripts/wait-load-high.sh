#!/usr/bin/env bash
# wait-load-high.sh <threshold> <consecutive_minutes> <max_s>
# Exit 0 when the 5-minute load has stayed above <threshold> for at least N minutes of elapsed time
# (N >= 1; measured from the first sample above it, so it needs N+1 samples one minute apart)
# (time to pause heavy workers); exit 4 at <max_s>; exit 1 on a bad argument or no load reading.
# Linux and macOS (see load5.sh).
# On exit 0 it counts the running processes whose names match WATCH_PROCS
# (an extended regex; default: common Rust build processes). It only reads; it signals nothing.
set -uo pipefail
t=${1:?threshold} n=${2:?minutes} max=${3:?max_s}; since=''
unit=${LOAD_UNIT_S:-60}   # seconds per minute; only tests change it
# Check numbers before any arithmetic: bash evaluates text in $(( )) as an expression.
num() { [[ $2 =~ ^(0|[1-9][0-9]{0,6})$ ]] && [ "$2" -ge 1 ] || { echo "$1 must be a whole number of 1 or more (got: $2)"; exit 1; }; }
num minutes "$n"; num max_s "$max"; num LOAD_UNIT_S "$unit"
[[ $t =~ ^[0-9]{1,4}(\.[0-9]{1,3})?$ ]] || { echo "threshold must be a number such as 16 or 16.5 (got: $t)"; exit 1; }
end=$(( $(date +%s) + max ))
here=$(cd "$(dirname "$0")" && pwd)
procs=${WATCH_PROCS:-'^(rustc|clippy-driver|cargo)$'}
while [ "$(date +%s)" -lt "$end" ]; do
  l=$("$here/load5.sh") || { echo "cannot read the load"; exit 1; }
  case "$l" in ''|*[!0-9.]*) echo "bad load value: $l"; exit 1;; esac
  now=$(date +%s)
  if awk -v l="$l" -v t="$t" 'BEGIN{exit !(l > t)}'; then since=${since:-$now}; else since=''; fi
  if [ -n "$since" ] && [ $(( now - since )) -ge $(( n * unit )) ]; then
    echo "load5 $l above $t for ${n}m"
    ps -Ao comm | sed 's#.*/##' | grep -E "$procs" | sort | uniq -c
    exit 0
  fi
  sleep "$unit"
done
echo timeout; exit 4
