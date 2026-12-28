#!/usr/bin/env bash
# wait-any-settled.sh <interval_s> <max_s> <settle_s> <ses> [<ses>...]
# Exit 0 when any listed root's whole tree has been quiet for at least <settle_s> seconds. Quiet
# means: every session of the tree is idle, parked, stopped or failed; no session of it has
# background work; no delegation of the root is queued, starting or running; and no session of it
# was active between two looks. The first word of the line says how it became quiet:
#   settled            it was busy before
#   at rest at start   it was never seen busy: its work was over, or it did not start yet
#   usage limit        its root stopped at a usage limit
# After a send, use a <settle_s> of 20 or more: the turn can start some seconds after the send.
# Exit 1 for bad arguments, 2 if a root failed, 3 if a session in a watched tree awaits approval,
# 4 at <max_s>, 5 if a root is missing from the session list, or 6 if fleet does not answer: each
# read of the session list failed for WAIT_SILENT_S seconds (120), so at least two reads.
# Quiet is not done: read the root's transcript tail and its PR.
# A read that fails or has an unexpected shape counts as busy (never as quiet). A call of fleet
# ends after WAIT_CALL_S seconds (30) and has then failed. This needs perl; without it, no limit.
# Works with bash 3.2 (the macOS default): plain strings, no associative arrays.
set -euo pipefail
[ "$#" -ge 4 ] || { echo "usage: wait-any-settled.sh <interval_s> <max_s> <settle_s> <ses>..."; exit 1; }
interval=$1 max=$2 settle=$3; shift 3
call_s=${WAIT_CALL_S:-30} silent_s=${WAIT_SILENT_S:-120}
# Check numbers before any arithmetic: bash evaluates text in $(( )) as an expression.
for v in "interval_s:$interval:1" "max_s:$max:1" "settle_s:$settle:0" "WAIT_CALL_S:$call_s:1" "WAIT_SILENT_S:$silent_s:1"; do
  IFS=: read -r name val min <<<"$v"
  [[ $val =~ ^(0|[1-9][0-9]{0,6})$ ]] && [ "$val" -ge "$min" ] || { echo "$name must be a whole number >= $min (got: $val)"; exit 1; }
done
# An id goes into sed and case patterns.
for r in "$@"; do [[ $r =~ ^ses_[A-Za-z0-9]+$ ]] || { echo "not a session id: $r"; exit 1; }; done
end=$(( $(date +%s) + max )); busy_seen=" "; idle_since=" "; silent_since=""
# Only the watched trees, because the whole list can be very long.
trees='if type=="array" and all(.[]; (.id|type)=="string" and (.state.state|type)=="string" and has("root"))
  then [.[] | select(.id==$ARGS.positional[] or .root==$ARGS.positional[])] | unique_by(.id) else "bad shape" end'
fleet_call() { # fleet with a limit: the alarm stays with the process when perl becomes fleet
  if command -v perl >/dev/null; then perl -e 'alarm shift; exec @ARGV; exit 127' "$call_s" fleet "$@"; else fleet "$@"; fi
}
has_bg() { # <ses>: 0 when it has background work, or on any read error
  local bg
  bg=$(fleet_call --json session show "$1" 2>/dev/null | jq -r '(.background // false) as $b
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
  q=$(fleet_call session tree "$1" --json 2>/dev/null | jq -e --arg r "$1" 'if (type=="object" or type=="array") and any(..; . == $r)
    then [.. | objects | select(has("status")) | select(.status=="queued" or .status=="starting" or .status=="running")] | length
    else error("unknown tree shape") end' 2>/dev/null) || return 0
  [ "$q" = 0 ] || return 0
  return 1
}
while :; do
  now=$(date +%s)
  [ "$now" -ge "$end" ] && { echo "timeout"; exit 4; }
  if list=$({ fleet_call session list --json | jq -c "$trees" --args "$@"; } 2>/dev/null) && [ -n "$list" ]; then silent_since=""
  else
    now=$(date +%s); : "${silent_since:=$now}"
    [ $(( now - silent_since )) -ge "$silent_s" ] && { echo "no answer: fleet gave no session list for $(( now - silent_since ))s"; exit 6; }
    sleep "$interval"; continue
  fi
  [ "$list" = '"bad shape"' ] && { sleep "$interval"; continue; }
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
    # A turn that ran between two looks moved the time of the last activity.
    seen=$(jq -c --arg r "$r" '[.[]|select(.root==$r or .id==$r)|[.id,.last_active_at]]' <<<"$list" | cksum | tr ' ' -)
    case "$idle_since" in *" $r:"*":$seen "*) ;; *" $r:"*) busy=1;; esac
    if [ "$busy" -gt 0 ]; then
      case "$busy_seen" in *" $r "*) ;; *) busy_seen="$busy_seen$r ";; esac
      idle_since=$(echo "$idle_since" | sed "s/ $r:[^ ]*//")
    else
      t=$(echo "$idle_since" | grep -o " $r:[0-9]*" | cut -d: -f2 || true)
      if [ -z "$t" ]; then idle_since="$idle_since$r:$now:$seen "
      elif [ $(( now - t )) -ge "$settle" ]; then
        case "$busy_seen" in *" $r "*) word=settled;; *) word="at rest at start";; esac
        [ "$(jq -r --arg r "$r" '.[]|select(.id==$r)|.interrupted.cause' <<<"$list")" = usage_limit ] && word="usage limit"
        echo "$word: $r ($st, quiet $(( now - t ))s)"; exit 0
      fi
    fi
  done
  sleep "$interval"
done
