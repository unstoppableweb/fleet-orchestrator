#!/usr/bin/env bash
# Shell tests for verify-branch.sh. A local git repository and a fake `gh` (which must never be
# called) in a mktemp folder; no network, no fleet or board commands. Git runs with no global or
# system config, so the caller's hooks and settings do not apply.
# Run: bash tests/test-verify-branch.sh
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
t=$(mktemp -d /tmp/vbtest.XXXXXX)
pass=0 failn=0
ok() { pass=$((pass+1)); echo "ok   $1"; }
bad() { failn=$((failn+1)); echo "FAIL $1"; }
mkdir -p "${t:?}/bin" "$t/home"
printf '#!/bin/sh\ntouch "%s/gh-called"\nexit 1\n' "$t" > "$t/bin/gh"
chmod +x "$t/bin/gh"
export PATH="$t/bin:$PATH" LOG_PARENT="$t" HOME="$t/home" GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
[ "$(command -v gh)" = "$t/bin/gh" ] || { echo "the fake gh is not first on PATH; stopping"; exit 1; }
git init -q "$t/wt"
printf 'target/\n' > "$t/wt/.gitignore"; printf 'one\n' > "$t/wt/file.txt"
git -C "$t/wt" add .gitignore file.txt
git -C "$t/wt" -c user.name=t -c user.email=nobody commit -q -m one
sha=$(git -C "$t/wt" rev-parse HEAD)
other=0000000000000000000000000000000000000001
run() { rc=0; out=$(bash "$here/verify-branch.sh" "$@" 2>&1) || rc=$?; }
reset_wt() { git -C "$t/wt" checkout -q --detach "$sha"; git -C "$t/wt" reset -q --hard "$sha"; git -C "$t/wt" clean -q -fd; }
check() { printf '%s\n' "$@" > "$t/checks.txt"; }

check 'git rev-parse HEAD'
run "$t/wt" "$t/checks.txt" a "$sha"
[ "$rc" -eq 0 ] && grep -q GREEN <<<"$out" && ok "a real check on the SHA is GREEN" || bad "green: rc=$rc $out"

batch_sha=$(git -C "$t/wt" -c user.name=t -c user.email=nobody commit -q --allow-empty -m batch && git -C "$t/wt" rev-parse HEAD)
check 'git rev-parse HEAD'
run "$t/wt" "$t/checks.txt" batch "$batch_sha" "$sha" "$batch_sha"
[ "$rc" -eq 0 ] && grep -q "^GREEN (local checks on $batch_sha)" <<<"$out" \
  && ok "the batch accepts an ancestor and the target itself" || bad "included: rc=$rc $out"

git -C "$t/wt" checkout -q --detach "$sha"
git -C "$t/wt" -c user.name=t -c user.email=nobody commit -q --allow-empty -m side
side_sha=$(git -C "$t/wt" rev-parse HEAD)
check "touch '$t/unexpected-check'"
run "$t/wt" "$t/checks.txt" batch "$batch_sha" "$sha" "$side_sha"
[ "$rc" -eq 1 ] && grep -q '^RED:' <<<"$out" && [ ! -e "$t/unexpected-check" ] \
  && ok "the batch rejects a commit outside the target's history before checks run" || bad "excluded: rc=$rc $out"
run "$t/wt" "$t/checks.txt" batch "$batch_sha" "$other"
[ "$rc" -eq 3 ] && grep -q '^INCONCLUSIVE: included SHA' <<<"$out" && [ ! -e "$t/unexpected-check" ] \
  && ok "the batch reports a missing included commit as INCONCLUSIVE" || bad "missing included: rc=$rc $out"
run "$t/wt" "$t/checks.txt" batch "$batch_sha" "${sha:0:12}"
[ "$rc" -eq 2 ] && grep -q '^REFUSED: included SHA' <<<"$out" && [ ! -e "$t/unexpected-check" ] \
  && ok "the batch refuses an abbreviated included SHA" || bad "short included: rc=$rc $out"
reset_wt

printf '# only a comment\n\n   \n\t# indented comment\n' > "$t/empty.txt"
run "$t/wt" "$t/empty.txt" b "$sha"
[ "$rc" -eq 2 ] && ! grep -q GREEN <<<"$out" && ok "blank, whitespace and comment lines are no checks" || bad "empty: rc=$rc $out"

check ':' 'true'
run "$t/wt" "$t/checks.txt" c "$sha"
[ "$rc" -eq 2 ] && ok "a check that does no work is refused" || bad "no-op: rc=$rc $out"

run "$t/wt" "$t/checks.txt" d "${sha:0:12}"
[ "$rc" -eq 2 ] && ok "a short SHA is refused" || bad "short SHA: rc=$rc $out"

check 'git rev-parse HEAD'
run "$t/wt" "$t/checks.txt" e "$other"
[ "$rc" -eq 3 ] && ! grep -q GREEN <<<"$out" && ok "a SHA that is not in the repository is INCONCLUSIVE" || bad "missing SHA: rc=$rc $out"

mkdir -p "$t/wt/.git/x"; check 'git rev-parse HEAD'; cp "$t/checks.txt" "$t/wt/.git/x/checks.txt"
run "$t/wt" "$t/wt/.git/x/checks.txt" f "$sha"
[ "$rc" -eq 2 ] && grep -q 'inside the worktree' <<<"$out" && ok "a checks file inside the tree is refused" || bad "inside tree: rc=$rc $out"

check 'false | cat'
run "$t/wt" "$t/checks.txt" g "$sha"
[ "$rc" -eq 1 ] && ok "a failing stage of a pipeline is RED" || bad "pipefail: rc=$rc $out"

check 'false; git rev-parse HEAD'
run "$t/wt" "$t/checks.txt" h "$sha"
[ "$rc" -eq 1 ] && ok "a failing command before a passing one is RED" || bad "errexit: rc=$rc $out"

check 'echo changed >> file.txt' 'git rev-parse HEAD'
run "$t/wt" "$t/checks.txt" i "$sha"; reset_wt
[ "$rc" -eq 3 ] && grep -q 'changed the tree' <<<"$out" && ok "a check that edits a tracked file is INCONCLUSIVE" || bad "dirty: rc=$rc $out"

check 'touch new-file' 'git rev-parse HEAD'
run "$t/wt" "$t/checks.txt" j "$sha"; reset_wt
[ "$rc" -eq 3 ] && ok "a check that adds an untracked file is INCONCLUSIVE" || bad "untracked: rc=$rc $out"

check 'mkdir -p target && touch target/out' 'git rev-parse HEAD'
run "$t/wt" "$t/checks.txt" k "$sha"; reset_wt
[ "$rc" -eq 0 ] && ok "ignored build output is allowed" || bad "ignored: rc=$rc $out"

check 'git -c user.name=t -c user.email=nobody commit -q --allow-empty -m two'
run "$t/wt" "$t/checks.txt" l "$sha"; reset_wt
[ "$rc" -eq 3 ] && grep -q 'HEAD changed' <<<"$out" && ok "a check that moves HEAD is INCONCLUSIVE" || bad "head: rc=$rc $out"

printf 'cat >/dev/null\ntouch %s/marker\n' "$t" > "$t/stdin.txt"
run "$t/wt" "$t/stdin.txt" m "$sha"
[ -f "$t/marker" ] && ok "a check that reads stdin does not eat later checks" || bad "stdin: rc=$rc $out"

check 'sleep 30'
rc=0; out=$(CHECK_TIMEOUT=1 bash "$here/verify-branch.sh" "$t/wt" "$t/checks.txt" n "$sha" 2>&1) || rc=$?
[ "$rc" -eq 3 ] && grep -q 'timed out' <<<"$out" && ok "a check that runs past its timeout is INCONCLUSIVE" || bad "timeout: rc=$rc $out"

check 'git rev-parse HEAD'
rc=0; out=$(CHECK_TIMEOUT=00 bash "$here/verify-branch.sh" "$t/wt" "$t/checks.txt" o "$sha" 2>&1) || rc=$?
[ "$rc" -eq 2 ] && ok "a zero timeout written as 00 is refused" || bad "timeout 00: rc=$rc $out"

# The timeout stops the check's whole group: the check and the background child it started.
# The test sends no signal itself; each process writes a marker only if it outlives the limit.
check "(sleep 3; touch $t/grandchild-survived) & sleep 3; touch $t/child-survived"
rc=0; out=$(CHECK_TIMEOUT=1 bash "$here/verify-branch.sh" "$t/wt" "$t/checks.txt" p "$sha" 2>&1) || rc=$?
sleep 5
[ "$rc" -eq 3 ] && grep -q 'check rc=124' <<<"$out" && [ ! -e "$t/child-survived" ] && [ ! -e "$t/grandchild-survived" ] \
  && ok "the timeout gives 124 and stops the check and its child" || bad "group timeout: rc=$rc $out"

check 'exit 7'
run "$t/wt" "$t/checks.txt" q "$sha"
[ "$rc" -eq 1 ] && grep -q 'check rc=7' <<<"$out" && ok "a check that ends in time keeps its own exit code" || bad "exit code: rc=$rc $out"

check 'test -z "${GH_TOKEN:-}"' 'test "$HOME" != "'"$t/home"'"'
rc=0; out=$(GH_TOKEN=fake-not-a-secret bash "$here/verify-branch.sh" "$t/wt" "$t/checks.txt" r "$sha" 2>&1) || rc=$?
[ "$rc" -eq 0 ] && ok "checks see no token variables and not the caller's HOME" || bad "env: rc=$rc $out"

[ ! -e "$t/gh-called" ] && ok "verify-branch never calls gh" || bad "gh was called"

echo "passed $pass, failed $failn (scratch: $t)"
[ "$failn" -eq 0 ]
