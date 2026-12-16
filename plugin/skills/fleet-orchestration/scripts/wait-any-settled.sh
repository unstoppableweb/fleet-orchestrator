#!/usr/bin/env bash
# wait-any-settled.sh <interval_s> <max_s> <settle_s> <ses> [<ses>...]
# Exit 0 when any listed root's whole tree has been quiet for at least <settle_s> seconds after
# having been busy. Quiet means: every session of the tree is idle, parked, stopped or failed;
# the root has no background work; and no delegation of the root is queued, starting or running.
# Exit 1 for bad arguments, 2 if a root failed, 3 if a session in a watched tree awaits approval,
# 4 at <max_s>, or 5 if a root is missing from the session list.
# Quiet is not done: read the root's transcript tail and its PR.
# A read that fails or has an unexpected shape counts as busy (never as quiet).
# Works with bash 3.2 (the macOS default): plain strings, no associative arrays.
set -euo pipefail
[ "$#" -ge 4 ] || { echo "usage: wait-any-settled.sh <interval_s> <max_s> <settle_s> <ses>..."; exit 1; }
interval=$1 max=$2 settle=$3; shift 3
# Check numbers before any arithmetic: bash evaluates text in $(( )) as an expression.
for v in "interval_s:$interval:1" "max_s:$max:1" "settle_s:$settle:0"; do
  IFS=: read -r name val min <<<"$v"
  [[ $val =~ ^(0|[1-9][0-9]{0,6})$ ]] && [ "$val" -ge "$min" ] || { echo "$name must be a whole number >= $min (got: $val)"; exit 1; }
done
end=$(( $(date +%s) + max )); busy_seen=" "; idle_since=" "
shape='type=="array" and all(.[]; (.id|type)=="string" and (.state.state|type)=="string" and has("root"))'
has_bg() { # <ses>: 0 when it has background work, or on any read error
  local bg
  bg=$(fleet --json session show "$1" 2>/dev/null | jq -r '(.background // false) as $b
    | if ($b|type)=="array" or ($b|type)=="object" then ($b|length>0) else ($b != false) end' 2>/dev/null) || return 0
  [ "$bg" = false ] || return 0
  return 1
}
tree_busy() { # <root>: 0 when any session of the tree has background work, a delegation is live,
              # or on any read error or unknown tree shape
  local q id
  for id in $(jq -r --arg r "$1" '.[]|select(.root==$r or .id==$r)|.id' <<<"$list"); do
    has_bg "$id" && return 0
  done
  q=$(fleet session tree "$1" --json 2>/dev/null | jq -e --arg r "$1" 'if (type=="object" or type=="array") and any(..; . == $r)
    then [.. | objects | select(has("status")) | select(.status=="queued" or .status=="starting" or .status=="running")] | length
    else error("unknown tree shape") end' 2>/dev/null) || return 0
  [ "$q" = 0 ] || return 0
  return 1
}
while :; do
  now=$(date +%s)
  [ "$now" -ge "$end" ] && { echo "timeout"; exit 4; }
  list=$(fleet session list --json 2>/dev/null) && jq -e "$shape" >/dev/null 2>&1 <<<"$list" || { sleep "$interval"; continue; }
  # Approvals first, in every session of every tree, so a quiet root never hides one.
  for r in "$@"; do
    a=$(jq -r --arg r "$r" '[.[]|select((.root==$r or .id==$r) and (.state.state=="awaiting_approval" or .state.state=="awaiting-approval"))|.id]|join(" ")' <<<"$list")
    [ -n "$a" ] && { echo "approval: $r ($a)"; exit 3; }
    st=$(jq -r --arg r "$r" '.[]|select(.id==$r)|.state.state' <<<"$list")
    [ -z "$st" ] && { echo "missing: $r (not in the session list)"; exit 5; }
    [ "$st" = "failed" ] && { echo "failed: $r"; exit 2; }
  done
  for r in "$@"; do
    st=$(jq -r --arg r "$r" '.[]|select(.id==$r)|.state.state' <<<"$list")
    busy=$(jq --arg r "$r" '[.[]|select((.root==$r or .id==$r) and ((.state.state|IN("idle","parked","stopped","failed"))|not))]|length' <<<"$list")
    if [ "$busy" -eq 0 ] && tree_busy "$r"; then busy=1; fi
    if [ "$busy" -gt 0 ]; then
      case "$busy_seen" in *" $r "*) ;; *) busy_seen="$busy_seen$r ";; esac
      idle_since=$(echo "$idle_since" | sed "s/ $r:[0-9]*//")
    else
      case "$busy_seen" in *" $r "*) ;; *) continue;; esac
      t=$(echo "$idle_since" | grep -o " $r:[0-9]*" | cut -d: -f2 || true)
      if [ -z "$t" ]; then idle_since="$idle_since $r:$now"
      elif [ $(( now - t )) -ge "$settle" ]; then echo "settled: $r ($st, quiet $(( now - t ))s)"; exit 0; fi
    fi
  done
  sleep "$interval"
done
