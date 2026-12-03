#!/usr/bin/env bash
# park-tree-when-settled.sh <root_ses> [max_s=3600]: wait until no session in the root's tree is
# running, starting or awaiting approval or has background work, and no delegation of the root
# is queued, starting or running,
# then park every session in the tree that is idle (deepest first). Each session's state is read
# again right before its park, and the whole tree is checked again at the end.
# It reads these `fleet --json session list` fields: .id, .root, .depth, .state.state. A list
# without them stops the script (it never guesses a tree from a partial list). <root_ses> must be
# a tree root (its .root is null or itself). The `fleet session tree --json` output must name the
# root id; any other output counts as busy. After parking, both the list and the tree are read again.
# Exit 0 = every session of the tree is parked or stopped and nothing is queued; 1 = not (or bad
# arguments, or the list has an unknown shape); 4 = timeout.
set -uo pipefail
r=${1:?root session} max=${2:-3600}
# Check numbers before any arithmetic: bash evaluates text in $(( )) as an expression.
[[ $max =~ ^[1-9][0-9]{0,6}$ ]] || { echo "max_s must be a whole number of 1 or more (got: $max)"; exit 1; }
end=$(( $(date +%s) + max ))
shape='type=="array" and all(.[]; (.id|type)=="string" and (.state.state|type)=="string" and has("root") and (.depth|type)=="number")'
tree_q='[.[]|select(.root==$r or .id==$r)]'
read_list() {
  list=$(fleet --json session list 2>/dev/null) || return 1
  jq -e "$shape" >/dev/null 2>&1 <<<"$list" || { echo "unexpected session list shape; stopping"; exit 1; }
  jq -e --arg r "$r" 'any(.[]; .id==$r)' >/dev/null <<<"$list" || { echo "root $r is not in the session list"; exit 1; }
  jq -e --arg r "$r" 'any(.[]; .id==$r and (.root==null or .root==$r))' >/dev/null <<<"$list" || { echo "$r is not a tree root; give the root id"; exit 1; }
}
# live_work: prints the count of live delegations plus sessions with background work; prints 1 on
# any read error or unknown tree shape (never 0 by guess).
live_work() {
  local q id n=0 bg
  q=$(fleet session tree "$r" --json 2>/dev/null | jq -e --arg r "$r" 'if (type=="object" or type=="array") and any(..; . == $r)
    then [.. | objects | select(has("status")) | select(.status=="queued" or .status=="running" or .status=="starting")] | length
    else error("unknown tree shape") end' 2>/dev/null) || { echo 1; return; }
  for id in $(jq -r --arg r "$r" "$tree_q|.[].id" <<<"$list"); do
    bg=$(fleet --json session show "$id" 2>/dev/null | jq -r '(.background // false) as $b
      | if ($b|type)=="array" or ($b|type)=="object" then ($b|length>0) else ($b != false) end' 2>/dev/null) || bg=true
    [ "$bg" = false ] || n=$((n+1))
  done
  echo $((q + n))
}
while :; do
  if read_list; then
    busy=$(jq --arg r "$r" "$tree_q|map(select(.state.state|IN(\"running\",\"starting\",\"awaiting_approval\",\"awaiting-approval\")))|length" <<<"$list")
    queued=$(live_work)
    [ "$busy" = 0 ] && [ "$queued" = 0 ] && break
  fi
  [ "$(date +%s)" -ge "$end" ] && { echo "timeout: tree of $r still busy"; exit 4; }
  sleep 30
done
n=0 failed=0
for id in $(jq -r --arg r "$r" "$tree_q|map(select(.state.state!=\"stopped\" and .state.state!=\"parked\"))|sort_by(-.depth)|.[].id" <<<"$list"); do
  st=$(fleet --json session show "$id" 2>/dev/null | jq -r '.state.state // empty' 2>/dev/null)
  case "$st" in
    parked|stopped) continue;;
    idle) ;;
    *) echo "skip $id: it is now '${st:-unreadable}'"; failed=$((failed+1)); continue;;
  esac
  if fleet session park "$id" >/dev/null 2>&1; then n=$((n+1)); else failed=$((failed+1)); echo "could not park $id"; fi
done
read_list || { echo "cannot read the session list after parking"; exit 1; }
left=$(jq -r --arg r "$r" "$tree_q|map(select(.state.state!=\"stopped\" and .state.state!=\"parked\"))|.[].id" <<<"$list" | paste -sd' ' -)
late=$(fleet session tree "$r" --json 2>/dev/null | jq -e --arg r "$r" 'if (type=="object" or type=="array") and any(..; . == $r)
  then [.. | objects | select(has("status")) | select(.status=="queued" or .status=="running" or .status=="starting")] | length
  else error("unknown tree shape") end' 2>/dev/null) || late=unknown
echo "parked $n in $r; failed $failed${left:+; still not parked: $left}; live delegations after: $late"
[ "$failed" -eq 0 ] && [ -z "$left" ] && [ "$late" = 0 ]
