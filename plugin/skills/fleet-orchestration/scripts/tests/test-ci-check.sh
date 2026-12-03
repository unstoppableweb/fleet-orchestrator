#!/usr/bin/env bash
# Shell tests for ci-check.sh. A fake `gh` in a mktemp folder answers from files; no network.
# Run: bash tests/test-ci-check.sh
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
t=$(mktemp -d /tmp/citest.XXXXXX)
pass=0 failn=0
ok() { pass=$((pass+1)); echo "ok   $1"; }
bad() { failn=$((failn+1)); echo "FAIL $1"; }
mkdir -p "${t:?}/bin"
cat > "$t/bin/gh" <<'EOF'
#!/usr/bin/env bash
echo "$*" >> "$G/calls"
case "$1 $2" in
  "api repos/example-org/example-app/branches/main") cat "$G/tip";;
  "run list") wf=''; prev=''; for a in "$@"; do [ "$prev" = --workflow ] && wf=$a; prev=$a; done
              if [ "$wf" = ci ]; then cat "$G/runs.json"; else echo '[]'; fi;;
  "run view") cat "$G/view-$3.json";;
  *) exit 1;;
esac
EOF
chmod +x "$t/bin/gh"
export PATH="$t/bin:$PATH" CI_POLL_S=1 CI_DEADLINE_S=3
[ "$(command -v gh)" = "$t/bin/gh" ] || { echo "the fake gh is not first on PATH; stopping"; exit 1; }
sha=1111111111111111111111111111111111111111
other=2222222222222222222222222222222222222222
fresh() { G=$(mktemp -d "$t/g.XXXXXX"); export G; : > "$G/calls"; echo "$sha" > "$G/tip"; }
r() { printf '{"databaseId":%s,"headSha":"%s","headBranch":"%s","event":"%s"}' "$1" "$2" "$3" "$4"; }
view() { printf '{"status":"%s","conclusion":"%s","headSha":"%s","attempt":1}' "$2" "$3" "$4" > "$G/view-$1.json"; }
run() { rc=0; out=$(bash "$here/ci-check.sh" "$@" 2>&1) || rc=$?; }

fresh; echo "[$(r 7 $sha main push)]" > "$G/runs.json"; view 7 completed success "$sha"
run example-org/example-app main "$sha" ci
[ "$rc" -eq 0 ] && grep -q GREEN <<<"$out" && ok "a successful run on the SHA is GREEN" || bad "green: rc=$rc $out"

fresh; echo "$other" > "$G/tip"; echo "[$(r 7 $sha main push)]" > "$G/runs.json"; view 7 completed success "$sha"
run example-org/example-app main "$sha" ci
[ "$rc" -eq 3 ] && grep -q 'moved' <<<"$out" && ok "a moved branch is INCONCLUSIVE" || bad "moved: rc=$rc $out"

fresh; echo "[$(r 8 $sha main push),$(r 7 $sha main push)]" > "$G/runs.json"
view 8 completed cancelled "$sha"; view 7 completed success "$sha"
run example-org/example-app main "$sha" ci
[ "$rc" -eq 3 ] && ok "a newer cancelled run is not hidden by an older success" || bad "cancelled newest: rc=$rc $out"

fresh; echo "[$(r 9 $sha main push),$(r 7 $sha main push)]" > "$G/runs.json"
view 9 completed success "$sha"; view 7 completed failure "$sha"
run example-org/example-app main "$sha" ci
[ "$rc" -eq 0 ] && ok "the newest run decides, not an older failed one" || bad "newest wins: rc=$rc $out"

fresh; echo "[$(r 7 $sha main push)]" > "$G/runs.json"; view 7 completed failure "$sha"
run example-org/example-app main "$sha" ci
[ "$rc" -eq 1 ] && grep -q RED <<<"$out" && ok "a failed run is RED" || bad "red: rc=$rc $out"

fresh; echo "[$(r 7 $sha other push),$(r 8 $sha main pull_request),$(r 9 $other main push)]" > "$G/runs.json"
view 7 completed success "$sha"; view 8 completed success "$sha"; view 9 completed success "$other"
run example-org/example-app main "$sha" ci
[ "$rc" -eq 3 ] && ok "runs for another branch, event or SHA do not count" || bad "filter: rc=$rc $out"

fresh; echo "[$(r 7 $sha main push)]" > "$G/runs.json"; view 7 completed success "$other"
run example-org/example-app main "$sha" ci
[ "$rc" -eq 3 ] && ok "a run view for another SHA is INCONCLUSIVE" || bad "view sha: rc=$rc $out"

fresh; echo "[$(r 7 $sha main push)]" > "$G/runs.json"; view 7 in_progress "" "$sha"; s0=$(date +%s)
run example-org/example-app main "$sha" ci
[ "$rc" -eq 3 ] && [ $(( $(date +%s) - s0 )) -lt 30 ] && ok "a run that does not end before the deadline is INCONCLUSIVE" || bad "deadline: rc=$rc $out"

fresh; echo "[$(r 7 $sha main push)]" > "$G/runs.json"; view 7 completed success "$sha"
run example-org/example-app main "$sha" ci other-workflow-without-file
[ "$rc" -eq 3 ] && ok "every named workflow needs its own evidence" || bad "two workflows: rc=$rc $out"

fresh
run example-org/example-app main "${sha:0:12}" ci
[ "$rc" -eq 2 ] && ! grep -q 'run list' "$G/calls" && ok "a short SHA is refused" || bad "short: rc=$rc $out"
rc=0; out=$(CI_DEADLINE_S='BASH_VERSINFO[$(touch '"$t"'/pwned)]' bash "$here/ci-check.sh" example-org/example-app main "$sha" ci 2>&1) || rc=$?
[ "$rc" -eq 2 ] && [ ! -e "$t/pwned" ] && ok "a non-numeric deadline is refused, never evaluated" || bad "deadline arg: rc=$rc $out"

echo "passed $pass, failed $failn (scratch: $t)"
[ "$failn" -eq 0 ]
