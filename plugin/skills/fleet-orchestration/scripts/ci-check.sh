#!/usr/bin/env bash
# ci-check.sh <owner/repo> <branch> <target-sha> <workflow>...
# CI evidence for one exact commit of <branch>. Run it in the TRUSTED process that holds the
# GitHub credentials (you, or a session with no part in the checks), never inside the
# verification environment that runs the target's code (verify-branch.sh).
#
# What it does:
# - Refuses (exit 2): a bad repo, branch or SHA; no <workflow>; a CI_DEADLINE_S, CI_POLL_S that is
#   not a whole number of 1 or more; a CI_EVENT with characters other than a-z and _.
# - The branch tip on GitHub must be <target-sha>; otherwise INCONCLUSIVE (the branch moved).
# - For each <workflow>: the runs with headSha == <target-sha>, headBranch == <branch> and
#   event == CI_EVENT (default push). The NEWEST such run (highest run id) decides, with its
#   latest attempt. Older runs are reported, but they do not count.
# - It waits for that run to complete, until CI_DEADLINE_S (default 7200) for all workflows
#   together, reading every CI_POLL_S seconds (default 60).
# - Conclusion success = pass; failure, timed_out or startup_failure = RED; anything else
#   (cancelled, skipped, neutral, action_required, stale, missing, a view for another SHA, no
#   run, the deadline) = INCONCLUSIVE.
# Exit 0 = GREEN (every workflow passed); 1 = RED; 2 = REFUSED; 3 = INCONCLUSIVE (never GREEN).
set -uo pipefail
refuse() { echo "REFUSED: $*"; exit 2; }
inconclusive() { echo "INCONCLUSIVE: $*"; exit 3; }
[ "$#" -ge 4 ] || refuse "usage: ci-check.sh <owner/repo> <branch> <target-sha> <workflow>..."
repo=$1 branch=$2 sha=$3; shift 3
[[ $repo =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || refuse "repo must be owner/name"
[[ $branch =~ ^[A-Za-z0-9._/-]{1,200}$ && $branch != *..* && $branch != /* ]] || refuse "bad branch name"
[[ $sha =~ ^[0-9a-f]{40}$ ]] || refuse "target SHA must be 40 lowercase hex characters"
deadline=${CI_DEADLINE_S:-7200} poll=${CI_POLL_S:-60} event=${CI_EVENT:-push}
# Check numbers before any arithmetic: bash evaluates text in $(( )) as an expression.
[[ $deadline =~ ^[1-9][0-9]{0,6}$ ]] || refuse "CI_DEADLINE_S must be a whole number of 1 or more"
[[ $poll =~ ^[1-9][0-9]{0,5}$ ]] || refuse "CI_POLL_S must be a whole number of 1 or more"
[[ $event =~ ^[a-z_]{1,40}$ ]] || refuse "CI_EVENT may hold only a-z and _"
end=$(( $(date +%s) + deadline ))
tip=$(gh api "repos/$repo/branches/$branch" --jq .commit.sha </dev/null 2>/dev/null) || inconclusive "cannot read the tip of $branch"
[ "$tip" = "$sha" ] || inconclusive "$branch is at ${tip:-unknown}, not $sha (the branch moved)"
red=0 missing=0
for wf in "$@"; do
  runs=$(gh run list -R "$repo" --commit "$sha" --workflow "$wf" --branch "$branch" --event "$event" -L 100 \
    --json databaseId,headSha,headBranch,event </dev/null 2>/dev/null) || { echo "CI $wf: cannot list runs"; missing=1; continue; }
  ids=$(jq -r --arg s "$sha" --arg b "$branch" --arg e "$event" \
    '[.[] | select(.headSha == $s and .headBranch == $b and .event == $e) | .databaseId] | sort | reverse | .[]' <<<"$runs" 2>/dev/null) \
    || { echo "CI $wf: unreadable run list"; missing=1; continue; }
  id=$(printf '%s\n' "$ids" | head -1)
  [[ $id =~ ^[0-9]+$ ]] || { echo "CI $wf: no $event run on $branch at $sha"; missing=1; continue; }
  older=$(printf '%s\n' "$ids" | sed 1d | paste -sd' ' -)
  [ -z "$older" ] || echo "CI $wf: older runs $older do not count; run $id decides"
  c=''
  while :; do
    view=$(gh run view "$id" -R "$repo" --json status,conclusion,headSha,attempt </dev/null 2>/dev/null) || view=''
    c=$(jq -r --arg s "$sha" 'if .headSha != $s then "wrong-sha" elif .status == "completed" then .conclusion else "" end' <<<"$view" 2>/dev/null) || c=unreadable
    [ -n "$c" ] && break
    [ "$(date +%s)" -lt "$end" ] || { c=deadline; break; }
    sleep "$poll"
  done
  echo "CI $wf run $id: $c"
  case "$c" in
    success) ;;
    failure|timed_out|startup_failure) red=1;;
    *) missing=1;;
  esac
done
[ "$red" -eq 0 ] || { echo "RED"; exit 1; }
[ "$missing" -eq 0 ] || inconclusive "a required workflow has no successful newest run on $sha"
echo "GREEN (CI on $sha)"
