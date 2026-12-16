#!/usr/bin/env bash
# verify-branch.sh <worktree> <checks-file> <label> <target-sha> [<included-sha>...]
# Full local check of one exact commit in a dedicated verification worktree. It does not fetch and
# does not read CI: the trusted side fetches the commit before, and reads CI with ci-check.sh.
# A full verdict needs exit 0 from BOTH scripts for the same SHA (references/verify-worker.md).
#
# Trust (read this first):
# - <checks-file> is the approved check list. It must be OUTSIDE the worktree (the script refuses
#   a path inside it), and it is read once, before the checkout. Write it from the trusted base
#   (your repo-dev skill), never from the branch under test. Each check line runs as shell code,
#   so only lines you wrote belong there.
# - The checks build and run the target's code (build scripts, tests). The script cannot sandbox
#   that code. It removes most environment variables (tokens), gives the checks a new empty HOME
#   (CHECK_HOME to choose one), and closes stdin. Run it only in a disposable environment with no
#   credentials and no write access to anything you keep (for example a throwaway VM or
#   container, or a user account with no tokens). The checks after it can only detect a change
#   that is still there when a check ends: code that changes and restores the source in one check
#   is not detected.
#
# What it does:
# - Refuses: a <target-sha> that is not a full 40-hex SHA; a label with characters other than
#   A-Z a-z 0-9 . _ -; a checks file inside the worktree or a symlink; a CHECK_TIMEOUT that is
#   not a whole number from 1 to 999999 (no leading zero); a worktree with changes; a check list
#   with no check. Blank lines, whitespace-only lines and comments (# after leading spaces) are
#   not checks. A line that is only ':' or 'true' does no work and is refused.
# - Checks out <target-sha> (it must already be in the repository: fetch it first).
# - Before checkout, checks that each included SHA is a commit in the target's history.
#   A commit outside that history is RED. Missing Git evidence is INCONCLUSIVE.
# - Runs each check in order with `bash -e -o pipefail -c`, stdin from /dev/null, a timeout
#   (CHECK_TIMEOUT seconds, default 3600) in its own process group, and output to one private log
#   that the script opens once (a new mktemp -d folder, under LOG_PARENT when set).
# - After EACH check: HEAD must still be <target-sha>, and `git status --porcelain` must be empty
#   (ignored build output is allowed). Otherwise it stops INCONCLUSIVE.
# Exit 0 = GREEN (local checks only); 1 = RED (a check failed); 2 = REFUSED (bad input, nothing
# verified); 3 = INCONCLUSIVE (evidence missing or partial: never treat it as GREEN).
set -uo pipefail
refuse() { echo "REFUSED: $*"; exit 2; }
inconclusive() { echo "INCONCLUSIVE: $*"; exit 3; }
[ "$#" -ge 4 ] || refuse "usage: verify-branch.sh <worktree> <checks-file> <label> <target-sha> [<included-sha>...]"
wt=$1 checks=$2 label=$3 sha=$4
shift 4
[[ $sha =~ ^[0-9a-f]{40}$ ]] || refuse "target SHA must be 40 lowercase hex characters"
for included in "$@"; do
  [[ $included =~ ^[0-9a-f]{40}$ ]] || refuse "included SHA must be 40 lowercase hex characters"
done
[[ $label =~ ^[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}$ ]] || refuse "label may hold only A-Z a-z 0-9 . _ - and may not start with a dot"
tmo=${CHECK_TIMEOUT:-3600}
[[ $tmo =~ ^[1-9][0-9]{0,5}$ ]] || refuse "CHECK_TIMEOUT must be a whole number of seconds from 1 to 999999"
[ -f "$checks" ] && [ ! -L "$checks" ] || refuse "checks file missing or a symlink: $checks"
checks_dir=$(cd "$(dirname "$checks")" && pwd -P) || refuse "cannot resolve $checks"
top=$(cd "$wt" && git rev-parse --show-toplevel 2>/dev/null) || refuse "not a git worktree: $wt"
top=$(cd "$top" && pwd -P)
case "$checks_dir/" in "$top"/*) refuse "checks file is inside the worktree; keep it outside";; esac
cmds=()
while IFS= read -r line || [ -n "$line" ]; do
  trimmed=$(printf '%s' "$line" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')
  case "$trimmed" in ''|'#'*) continue;; ':'|'true') refuse "a check that does no work: '$trimmed'";; esac
  cmds+=("$trimmed")
done < "$checks"
[ "${#cmds[@]}" -gt 0 ] || refuse "check list has no check"
cd "$top" || refuse "cannot enter $top"
st=$(git status --porcelain </dev/null) || refuse "git status failed"
[ -z "$st" ] || refuse "worktree has changes"
git cat-file -e "$sha^{commit}" 2>/dev/null </dev/null || inconclusive "$sha is not in this repository; fetch it first"
for included in "$@"; do
  kind=$(git cat-file -t "$included" 2>/dev/null </dev/null) || inconclusive "included SHA $included is missing"
  [ "$kind" = commit ] || refuse "included SHA $included is not a commit"
  ancestry_rc=0
  git merge-base --is-ancestor "$included" "$sha" </dev/null || ancestry_rc=$?
  case "$ancestry_rc" in
    0) ;;
    1) echo "RED: $included is not in the history of $sha"; exit 1;;
    *) inconclusive "cannot check whether $included is in the history of $sha";;
  esac
done
git checkout -q --detach "$sha" </dev/null || inconclusive "checkout of $sha failed"
umask 077
run=$(mktemp -d "${LOG_PARENT:-${TMPDIR:-/tmp}}/verify-$label.XXXXXX") || refuse "cannot make a run folder"
log="$run/verify.log"
# Open the log once, exclusively (noclobber), and keep the descriptor: later writes never reopen
# the path, so a check that replaces the path cannot redirect them.
set -o noclobber
exec 3> "$log" || refuse "cannot create $log"
set +o noclobber
home=${CHECK_HOME:-$run/home}
mkdir -p "$home" || refuse "cannot make $home"
echo "HEAD $sha"; echo "log $log"; echo "start $(date +%H:%M)"
# Run argv with a time limit, in a new process group that only this code made, so the limit
# also stops the check's own children. shortcut: perl is the portable timer on macOS and Linux.
with_timeout() {
  perl -e '$t = shift; $p = fork; die "fork" unless defined $p;
    if (!$p) { setpgrp(0, 0) or exit 125; exec @ARGV or exit 127 }
    die "bad child pid" unless defined $p && $p > 1;
    # The only signal path. It runs only inside the ALRM handler, while waitpid below has not
    # returned, so the child is not reaped yet: its pid and group cannot belong to another program.
    # It signals the group only if that group is still the one the child made (group id == pid).
    sub sigdown { my $g = getpgrp($p); kill $_[0], -$p if defined $g && $g == $p }
    $SIG{ALRM} = sub { sigdown("TERM"); sleep 2; sigdown("KILL"); waitpid($p, 0); exit 124 };
    alarm $t; waitpid($p, 0); alarm 0; exit($? & 127 ? 128 + ($? & 127) : $? >> 8)' "$tmo" "$@"
}
keep_env=(PATH="$PATH" HOME="$home" LANG="${LANG:-C}" TMPDIR="${TMPDIR:-/tmp}")
for v in CARGO_HOME RUSTUP_HOME CARGO_TARGET_DIR CARGO_BUILD_JOBS CARGO_INCREMENTAL; do
  [ -n "${!v:-}" ] && keep_env+=("$v=${!v}")
done
fail=0
for cmd in "${cmds[@]}"; do
  echo "=== $cmd" >&3 || inconclusive "cannot write the log"
  # The check text comes from the approved list outside the checkout, passed as one argument.
  with_timeout env -i "${keep_env[@]}" bash -e -o pipefail -c "$cmd" >&3 2>&3 3>&- </dev/null; rc=$?
  echo "check rc=$rc: $cmd"
  [ "$rc" -eq 124 ] && inconclusive "a check timed out after ${tmo}s: $cmd"
  [ "$rc" -eq 125 ] && inconclusive "could not make a process group for: $cmd"
  [ "$rc" -ne 0 ] && fail=1
  now=$(git rev-parse HEAD 2>/dev/null </dev/null)
  [ "$now" = "$sha" ] || inconclusive "HEAD changed during the checks (now $now)"
  st=$(git status --porcelain </dev/null) || inconclusive "git status failed after: $cmd"
  [ -z "$st" ] || inconclusive "a check changed the tree ($cmd): $(printf '%s' "$st" | head -c 300)"
done
if [ "$fail" -ne 0 ]; then echo "RED"; exit 1; fi
echo "GREEN (local checks on $sha)"
