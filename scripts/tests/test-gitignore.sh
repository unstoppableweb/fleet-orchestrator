#!/usr/bin/env bash
# Checks the public .gitignore in a mktemp repository: real artifacts are ignored, templates are not.
# Run: bash scripts/tests/test-gitignore.sh [<gitignore-file>]
set -euo pipefail
src=$(cd "$(dirname "$0")/../.." && pwd)
gi=${1:-$src/.gitignore}
t=$(mktemp -d /tmp/gitest.XXXXXX)
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
git init -q "${t:?}/r"; cp "$gi" "$t/r/.gitignore"
pass=0 failn=0
ign() { if git -C "$t/r" check-ignore -q --no-index "$1"; then pass=$((pass+1)); else failn=$((failn+1)); echo "FAIL not ignored: $1"; fi; }
keep() { if git -C "$t/r" check-ignore -q --no-index "$1"; then failn=$((failn+1)); echo "FAIL ignored: $1"; else pass=$((pass+1)); fi; }
for p in SETUP.md SETUP-notes.txt board-instructions-app.md local/x runs/brief.md config/repos.md config/notes.txt \
  queue/2030-01-01-x.md queue/done/2030-01-01-x.md queue/done/sub/x.txt queue/x.txt \
  plugin/skills/app-dev/SKILL.md .claude/skills/app-dev .agents/skills/app-dev .claude/skills/fleet-orchestration; do ign "$p"; done
for p in runs/README.md config/repos.example.md queue/README.md queue/example-item.md \
  plugin/skills/repo-dev/SKILL.md plugin/skills/fleet-orchestration/SKILL.md AGENTS.md; do keep "$p"; done
status=0
git -C "$t/r" check-ignore -q --no-index SETUP.example.md || status=$?
if [ "$status" -eq 1 ]; then
  pass=$((pass+1))
else
  failn=$((failn+1))
  echo "FAIL expected status 1 for SETUP.example.md, got $status"
fi
echo "passed $pass, failed $failn (scratch: $t)"
[ "$failn" -eq 0 ]
