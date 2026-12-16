#!/usr/bin/env bash
# Shell tests for the watcher, delivery, park, load and launch scripts. A fake `fleet` and a fake
# load5.sh in a mktemp folder; no real fleet commands. Run: bash tests/test-scripts.sh
# Setup fails closed: any failed fixture step stops the run, and the fake `fleet` must be the one
# found first on PATH, or no case runs.
set -euo pipefail
src=$(cd "$(dirname "$0")/.." && pwd)
t=$(mktemp -d /tmp/fstest.XXXXXX)
pass=0 failn=0
ok() { pass=$((pass+1)); echo "ok   $1"; }
bad() { failn=$((failn+1)); echo "FAIL $1"; }
mkdir -p "${t:?}/bin" "$t/s"
cp "$src"/*.sh "$t/s/"
printf '#!/bin/sh\ncat "%s/load"\n' "$t" > "$t/s/load5.sh"
chmod +x "$t/s/load5.sh"
# Fake fleet: answers from files in $F; logs every call to $F/calls and every sent body to $F/sent.
cat > "$t/bin/fleet" <<'EOF'
#!/usr/bin/env bash
[ "${1:-}" = --json ] && shift
echo "$*" >> "$F/calls"
case "$1 $2" in
  "session list") n=$(( $(cat "$F/n" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$F/n"
                  if [ -f "$F/list-$n.json" ]; then cat "$F/list-$n.json"; else cat "$F/list.json"; fi;;
  "session show") cat "$F/show-$3.json" &&
                    if [ -f "$F/show-$3-next.json" ]; then mv "$F/show-$3-next.json" "$F/show-$3.json"; fi;;
  "session tree") k=$(( $(cat "$F/tn" 2>/dev/null || echo 0) + 1 )); echo "$k" > "$F/tn"
                  if [ -f "$F/tree-$k.json" ]; then cat "$F/tree-$k.json"; else cat "$F/tree.json"; fi;;
  "session send") cat >> "$F/sent"
                  if [ -f "$F/send-refused" ]; then exit 5; fi
                  f=$(cat "$F/send-fails" 2>/dev/null || echo 0)
                  if [ "$f" -gt 0 ]; then echo $((f-1)) > "$F/send-fails"; echo "connection reset" >&2; exit 1; fi
                  if [ -f "$F/receipt.json" ]; then cat "$F/receipt.json"; else echo '{"ok":true}'; fi;;
  "session park") [ ! -f "$F/park-refused" ];;
  "session new") if [ -f "$F/new.json" ]; then cat "$F/new.json"; else echo '{"id":"ses_new"}'; fi;;
  "wt new") echo '{"worktree":{"slug":"w1","path":"/tmp/x"}}';;
  "wt label") ;;
  *) exit 1;;
esac
EOF
chmod +x "$t/bin/fleet"
export PATH="$t/bin:$PATH"
[ "$(command -v fleet)" = "$t/bin/fleet" ] || { echo "the fake fleet is not first on PATH; stopping"; exit 1; }
fresh() { F=$(mktemp -d "$t/f.XXXXXX"); export F; : > "$F/calls"; echo '{"id":"ses_r","delegates":[]}' > "$F/tree.json"; }
sess() { printf '{"id":"%s","root":%s,"depth":%s,"state":{"state":"%s"}}' "$1" "$2" "$3" "$4"; }
# run <cmd...>: sets out and rc; never trips set -e.
run() { rc=0; out=$("$@" 2>&1) || rc=$?; }
evil='BASH_VERSINFO[$(touch '"$t"'/pwned)]'

# Numeric arguments are checked before any arithmetic: an expression is never evaluated.
fresh; echo "[$(sess ses_r null 0 idle)]" > "$F/list.json"; echo '{"state":{"state":"idle"}}' > "$F/show-ses_r.json"
echo hi > "$t/msg"; echo 1 > "$t/load"
run bash "$t/s/deliver-when-idle.sh" ses_r "$t/msg" "$evil"
run bash "$t/s/park-tree-when-settled.sh" ses_r "$evil"
run bash "$t/s/wait-any-settled.sh" 1 "$evil" 1 ses_r
run bash "$t/s/wait-settled.sh" ses_r 1 "$evil"
run bash "$t/s/wait-load-high.sh" 1 1 "$evil"
run env DELIVER_INTERVAL_S="$evil" bash "$t/s/deliver-when-idle.sh" ses_r "$t/msg" 2
[ ! -e "$t/pwned" ] && ok "numeric arguments are never evaluated as expressions" || bad "an argument ran a command"
run bash "$t/s/wait-settled.sh" ses_r 0 5
[ "$rc" -eq 1 ] && ok "a zero interval is refused" || bad "zero interval rc=$rc $out"

# wait-load-high: N minutes means N minutes of elapsed time, not N samples.
echo 9 > "$t/load"; s0=$(date +%s)
run env LOAD_UNIT_S=1 bash "$t/s/wait-load-high.sh" 1 2 20; el=$(( $(date +%s) - s0 ))
[ "$rc" -eq 0 ] && [ "$el" -ge 2 ] && ok "wait-load-high waits the full window" || bad "wait-load-high rc=$rc elapsed=$el"

# Use one clock for the load samples and elapsed time. The dip at t=2 resets the timer.
mkdir "$t/clock-bin"
printf '#!/bin/sh\ncat "$F/tick"\n' > "$t/clock-bin/date"
printf '#!/bin/sh\necho "$(( $(cat "$F/tick") + $1 ))" > "$F/tick"\n' > "$t/clock-bin/sleep"
cat > "$t/s/load5.sh" <<'EOF'
#!/bin/sh
case "$(cat "$F/tick")" in 2) echo 0;; *) echo 9;; esac
EOF
chmod +x "$t/clock-bin/date" "$t/clock-bin/sleep"
fresh; echo 0 > "$F/tick"
run env PATH="$t/clock-bin:$PATH" LOAD_UNIT_S=1 bash "$t/s/wait-load-high.sh" 1 2 10
[ "$rc" -eq 0 ] && [ "$(cat "$F/tick")" -eq 5 ] && ok "wait-load-high restarts the clock after a dip" || bad "load dip rc=$rc tick=$(cat "$F/tick") $out"
printf '#!/bin/sh\ncat "%s/load"\n' "$t" > "$t/s/load5.sh"

# wait-any-settled: an approval in a delegate is reported.
fresh; echo "[$(sess ses_r null 0 idle),$(sess ses_c '"ses_r"' 1 awaiting_approval)]" > "$F/list.json"
run bash "$t/s/wait-any-settled.sh" 1 4 1 ses_r
[ "$rc" -eq 3 ] && ok "wait-any-settled reports a delegate's approval" || bad "any-settled approval rc=$rc $out"

# Distinguish a missing root from a failed root using valid session lists.
fresh; echo '[]' > "$F/list.json"
run bash "$t/s/wait-any-settled.sh" 1 4 1 ses_r
[ "$rc" -eq 5 ] && grep -q '^missing: ses_r' <<<"$out" && ok "wait-any-settled reports a missing root" || bad "any-settled missing rc=$rc $out"
echo "[$(sess ses_r null 0 failed)]" > "$F/list.json"
run bash "$t/s/wait-any-settled.sh" 1 4 1 ses_r
[ "$rc" -eq 2 ] && grep -q '^failed: ses_r' <<<"$out" && ok "wait-any-settled reports a failed root" || bad "any-settled failed rc=$rc $out"

# wait-any-settled: background work keeps a quiet root unsettled.
fresh; echo "[$(sess ses_r null 0 running)]" > "$F/list-1.json"; echo "[$(sess ses_r null 0 idle)]" > "$F/list.json"
echo '{"state":{"state":"idle"},"background":[{"id":"job1"}]}' > "$F/show-ses_r.json"
run bash "$t/s/wait-any-settled.sh" 1 4 1 ses_r
[ "$rc" -eq 4 ] && ok "wait-any-settled: background work is not settled" || bad "any-settled bg rc=$rc $out"
echo '{"state":{"state":"idle"},"background":[]}' > "$F/show-ses_r.json"; rm -f "$F/n"
run bash "$t/s/wait-any-settled.sh" 1 6 1 ses_r
[ "$rc" -eq 0 ] && ok "wait-any-settled settles with no background work" || bad "any-settled quiet rc=$rc $out"

# wait-any-settled: a delegate's own background work also keeps the tree busy.
fresh; echo "[$(sess ses_r null 0 running),$(sess ses_c '"ses_r"' 1 running)]" > "$F/list-1.json"
echo "[$(sess ses_r null 0 idle),$(sess ses_c '"ses_r"' 1 idle)]" > "$F/list.json"
echo '{"state":{"state":"idle"},"background":[]}' > "$F/show-ses_r.json"
echo '{"state":{"state":"idle"},"background":[{"id":"job2"}]}' > "$F/show-ses_c.json"
run bash "$t/s/wait-any-settled.sh" 1 4 1 ses_r
[ "$rc" -eq 4 ] && ok "wait-any-settled: a delegate's background work is not settled" || bad "any-settled child bg rc=$rc $out"

# wait-any-settled: a tree that does not name the root is unknown, so it is busy.
fresh; echo "[$(sess ses_r null 0 running)]" > "$F/list-1.json"; echo "[$(sess ses_r null 0 idle)]" > "$F/list.json"
echo '{"state":{"state":"idle"},"background":[]}' > "$F/show-ses_r.json"; echo '{}' > "$F/tree.json"
run bash "$t/s/wait-any-settled.sh" 1 4 1 ses_r
[ "$rc" -eq 4 ] && ok "wait-any-settled: an unknown tree shape is not settled" || bad "any-settled {} rc=$rc $out"

# wait-settled: an empty background list is no background work (jq treats [] as true).
fresh; echo '{"state":{"state":"idle"},"background":[]}' > "$F/show-ses_r.json"
run bash "$t/s/wait-settled.sh" ses_r 1 5
[ "$rc" -eq 0 ] && ok "wait-settled: empty background list settles" || bad "settled [] rc=$rc $out"
echo '{}' > "$F/tree.json"
run bash "$t/s/wait-settled.sh" ses_r 1 3
[ "$rc" -eq 4 ] && ok "wait-settled: a tree that does not name the root is not settled" || bad "settled {} rc=$rc $out"
echo 'not json' > "$F/tree.json"
run bash "$t/s/wait-settled.sh" ses_r 1 3
[ "$rc" -eq 4 ] && ok "wait-settled: unreadable tree output is not settled" || bad "settled bad json rc=$rc $out"
echo '{"state":{"state":"idle"},"background":null}' > "$F/show-ses_r.json"
echo '{"id":"ses_r","delegates":[{"status":"awaiting_approval"}]}' > "$F/tree.json"
run bash "$t/s/wait-settled.sh" ses_r 1 5
[ "$rc" -eq 3 ] && ok "wait-settled reports a delegate's approval" || bad "settled approval rc=$rc $out"

# deliver-when-idle: a lost answer is retried with the same key; it sends the snapshot it took.
fresh; echo '{"state":{"state":"idle"}}' > "$F/show-ses_r.json"; echo original > "$t/msg"; echo 2 > "$F/send-fails"
run env DELIVER_INTERVAL_S=1 bash "$t/s/deliver-when-idle.sh" ses_r "$t/msg" 10
keys=$(grep -o -- '--idempotency-key [^ ]*' "$F/calls" | sort -u | wc -l | tr -d ' ')
[ "$rc" -eq 0 ] && [ "$(grep -c 'session send' "$F/calls")" -eq 3 ] && [ "$keys" -eq 1 ] \
  && ok "deliver-when-idle retries a failed send with one key" || bad "deliver retry rc=$rc keys=$keys $out"
fresh; echo '{"state":{"state":"idle"}}' > "$F/show-ses_r.json"; echo 9 > "$F/send-fails"
run env DELIVER_INTERVAL_S=1 DELIVER_RETRIES=2 bash "$t/s/deliver-when-idle.sh" ses_r "$t/msg" 10
[ "$rc" -eq 1 ] && grep -q 'DELIVER_KEY=' <<<"$out" && ok "deliver-when-idle stops after its retries and prints the key" || bad "deliver give up rc=$rc $out"
fresh; echo '{"state":{"state":"idle"}}' > "$F/show-ses_r.json"
run env DELIVER_INTERVAL_S=1 DELIVER_KEY=keep-1 bash "$t/s/deliver-when-idle.sh" ses_r "$t/msg" 5
[ "$rc" -eq 0 ] && grep -q -- '--idempotency-key keep-1' "$F/calls" && ok "deliver-when-idle reuses a given key" || bad "deliver key rc=$rc $out"
fresh; echo '{"state":{"state":"idle"}}' > "$F/show-ses_r.json"
echo '{"status":"queued","queue_position":2}' > "$F/receipt.json"
run env DELIVER_INTERVAL_S=1 bash "$t/s/deliver-when-idle.sh" ses_r "$t/msg" 5
[ "$rc" -eq 0 ] && grep -q '^queued for ses_r' <<<"$out" && ! grep -q '^accepted by' <<<"$out" \
  && ok "deliver-when-idle reports a queued receipt" || bad "deliver queued rc=$rc $out"
fresh; echo '{"state":{"state":"idle"}}' > "$F/show-ses_r.json"; touch "$F/send-refused"
run env DELIVER_INTERVAL_S=1 DELIVER_RETRIES=2 bash "$t/s/deliver-when-idle.sh" ses_r "$t/msg" 10
[ "$rc" -eq 1 ] && [ "$(grep -c '^session send' "$F/calls")" -eq 1 ] && grep -q 'refused' <<<"$out" \
  && ok "deliver-when-idle stops on a permanent refusal" || bad "deliver refusal rc=$rc $out"
ln -s "$t/msg" "$t/msg-link"
run env DELIVER_INTERVAL_S=1 bash "$t/s/deliver-when-idle.sh" ses_r "$t/msg-link" 5
[ "$rc" -eq 1 ] && ok "deliver-when-idle refuses a symlinked message file" || bad "deliver link rc=$rc $out"
fresh; echo '{"state":{"state":"running"}}' > "$F/show-ses_r.json"; echo original > "$t/msg"
( sleep 2; echo changed > "$t/msg"; echo '{"state":{"state":"idle"}}' > "$F/show-ses_r.json" ) &
run env DELIVER_INTERVAL_S=1 bash "$t/s/deliver-when-idle.sh" ses_r "$t/msg" 10; wait
[ "$rc" -eq 0 ] && [ "$(cat "$F/sent")" = original ] && ok "deliver-when-idle sends the bytes it read at start" || bad "deliver snapshot rc=$rc sent=$(cat "$F/sent" 2>/dev/null)"

# park-tree-when-settled: a list without .depth stops it; it never parks a guessed tree.
fresh; echo '[{"id":"ses_r","root":null,"state":{"state":"idle"}}]' > "$F/list.json"
run bash "$t/s/park-tree-when-settled.sh" ses_r 3
[ "$rc" -eq 1 ] && ! grep -q 'session park' "$F/calls" && ok "park-tree refuses an unknown list shape" || bad "park shape rc=$rc $out"
fresh; echo "[$(sess ses_r null 0 idle),$(sess ses_c '"ses_r"' 1 idle)]" > "$F/list.json"
run bash "$t/s/park-tree-when-settled.sh" ses_c 3
[ "$rc" -eq 1 ] && ! grep -q 'session park' "$F/calls" && ok "park-tree refuses an id that is not a tree root" || bad "park non-root rc=$rc $out"
fresh; echo "[$(sess ses_r null 0 idle),$(sess ses_c '"ses_r"' 1 idle)]" > "$F/list-1.json"
echo "[$(sess ses_r null 0 parked),$(sess ses_c '"ses_r"' 1 parked)]" > "$F/list.json"
echo '{"state":{"state":"idle"},"background":[]}' > "$F/show-ses_r.json"; echo '{"state":{"state":"idle"},"background":[]}' > "$F/show-ses_c.json"
run bash "$t/s/park-tree-when-settled.sh" ses_r 3
[ "$rc" -eq 0 ] && [ "$(grep -c 'session park' "$F/calls")" -eq 2 ] && ok "park-tree parks a quiet tree and checks the result" || bad "park ok rc=$rc $out"
fresh; echo "[$(sess ses_r null 0 idle)]" > "$F/list-1.json"; echo "[$(sess ses_r null 0 parked)]" > "$F/list.json"
echo '{"state":{"state":"idle"},"background":[]}' > "$F/show-ses_r.json"; touch "$F/park-refused"
run bash "$t/s/park-tree-when-settled.sh" ses_r 3
[ "$rc" -eq 1 ] && grep -q '^could not park ses_r' <<<"$out" && ok "park-tree reports a failed park" || bad "park refusal rc=$rc $out"
fresh; echo "[$(sess ses_r null 0 idle)]" > "$F/list.json"
echo '{"state":{"state":"idle"},"background":[]}' > "$F/show-ses_r.json"
echo '{"state":{"state":"running"}}' > "$F/show-ses_r-next.json"
run bash "$t/s/park-tree-when-settled.sh" ses_r 3
[ "$rc" -eq 1 ] && grep -q '^skip ses_r' <<<"$out" && ! grep -q '^session park' "$F/calls" \
  && ok "park-tree skips a session that becomes busy before park" || bad "park busy before call rc=$rc $out"
fresh; echo "[$(sess ses_r null 0 idle)]" > "$F/list-1.json"; echo "[$(sess ses_r null 0 parked)]" > "$F/list.json"
echo '{"state":{"state":"idle"},"background":[]}' > "$F/show-ses_r.json"
echo '{"id":"ses_r","delegates":[{"status":"queued"}]}' > "$F/tree-2.json"
run bash "$t/s/park-tree-when-settled.sh" ses_r 3
[ "$rc" -eq 1 ] && ok "park-tree reports work queued while it parked" || bad "park late queue rc=$rc $out"
fresh; echo "[$(sess ses_r null 0 idle)]" > "$F/list.json"
echo '{"state":{"state":"idle"},"background":[{"id":"j"}]}' > "$F/show-ses_r.json"
run bash "$t/s/park-tree-when-settled.sh" ses_r 2
[ "$rc" -eq 4 ] && ! grep -q 'session park' "$F/calls" && ok "park-tree waits while a session has background work" || bad "park bg rc=$rc $out"

# launch-when-clear: no gate or no shared lock means no launch; a gate that says no blocks.
fresh; echo 1 > "$t/load"; echo brief > "$t/brief.md"
export BRANCH_PREFIX=example WORKER_MODE=accept-edits LAUNCH_LOCK="$t/lock" LAUNCH_INTERVAL_S=1 LAUNCH_HOLD_S=0
run env -u GATE_EXE bash "$t/s/launch-when-clear.sh" p w1 h m e L "$t/brief.md" 5 3
[ "$rc" -ne 0 ] && ! grep -q launched <<<"$out" && ok "launch-when-clear refuses without a gate" || bad "launch no gate rc=$rc $out"
printf '#!/bin/sh\nexit 1\n' > "$t/gate-no"; chmod +x "$t/gate-no"
printf '#!/bin/sh\nexit 0\n' > "$t/gate-yes"; chmod +x "$t/gate-yes"
run env -u LAUNCH_LOCK GATE_EXE="$t/gate-yes" bash "$t/s/launch-when-clear.sh" p w1 h m e L "$t/brief.md" 5 3
[ "$rc" -eq 1 ] && ! grep -q 'session new' "$F/calls" && ok "launch-when-clear refuses without a shared lock path" || bad "launch no lock rc=$rc $out"
run env GATE_EXE="$t/gate-no" bash "$t/s/launch-when-clear.sh" p w1 h m e L "$t/brief.md" 5 2
[ "$rc" -eq 4 ] && [ ! -d "$t/lock" ] && ok "launch-when-clear waits while the gate says no, and frees its lock" || bad "launch gate no rc=$rc $out"
run env GATE_EXE="$t/gate-yes" EXTRA_PLUGINS=b bash "$t/s/launch-when-clear.sh" p w1 h m e L "$t/brief.md" 5 3
[ "$rc" -eq 1 ] && ! grep -q 'session new' "$F/calls" && ok "launch-when-clear refuses EXTRA_PLUGINS" || bad "launch extra rc=$rc $out"
run env GATE_EXE="$t/gate-yes" bash "$t/s/launch-when-clear.sh" p w1 h m e L "$t/brief.md" 5 "$evil"
[ "$rc" -eq 1 ] && [ ! -e "$t/pwned" ] && ok "launch-when-clear refuses a non-numeric wait" || bad "launch evil rc=$rc $out"
ln -s "$t/brief.md" "$t/brief-link"
run env GATE_EXE="$t/gate-yes" bash "$t/s/launch-when-clear.sh" p w1 h m e L "$t/brief-link" 5 3
[ "$rc" -eq 1 ] && ! grep -q 'session new' "$F/calls" && ok "launch-when-clear refuses a symlinked brief" || bad "launch link rc=$rc $out"
fresh; echo '{}' > "$F/new.json"
run env GATE_EXE="$t/gate-yes" bash "$t/s/launch-when-clear.sh" p w1 h m e L "$t/brief.md" 5 3
[ "$rc" -eq 1 ] && grep -q '^session new' "$F/calls" && ! grep -q '^session send' "$F/calls" && [ ! -d "$t/lock" ] \
  && ok "launch-when-clear stops before sending if the session ID is missing" || bad "launch no ID rc=$rc $out"
# The gate changes the brief while the launcher waits: the launcher sends the bytes it read first.
fresh
printf '#!/bin/sh\necho changed > "%s"\nexit 0\n' "$t/brief.md" > "$t/gate-edit"; chmod +x "$t/gate-edit"
echo brief > "$t/brief.md"; s0=$(date +%s)
run env GATE_EXE="$t/gate-edit" LAUNCH_HOLD_S=2 bash "$t/s/launch-when-clear.sh" p w1 h m e L "$t/brief.md" 5 3
el=$(( $(date +%s) - s0 ))
[ "$rc" -eq 0 ] && grep -q 'launched w1 as ses_new' <<<"$out" && [ "$(cat "$F/sent")" = brief ] \
  && ! grep -q -- '--plugin' "$F/calls" && [ ! -d "$t/lock" ] && [ "$el" -ge 2 ] \
  && ok "launch-when-clear sends its snapshot, keeps project plugins and holds the lock" || bad "launch ok rc=$rc el=$el sent=$(cat "$F/sent" 2>/dev/null) $out"

echo "passed $pass, failed $failn (scratch: $t)"
[ "$failn" -eq 0 ]
