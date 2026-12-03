#!/usr/bin/env bash
# Shell test for link-skills.sh, in a mktemp copy of the layout. Run: bash scripts/tests/test-link-skills.sh
set -euo pipefail
src=$(cd "$(dirname "$0")/.." && pwd)
t=$(mktemp -d /tmp/lstest.XXXXXX)
pass=0 failn=0
ok() { pass=$((pass+1)); echo "ok   $1"; }
bad() { failn=$((failn+1)); echo "FAIL $1"; }
layout() { # <dir>: a repository copy with one real skill
  mkdir -p "$1/scripts" "$1/plugin/skills/good"
  cp "$src/link-skills.sh" "$1/scripts/"
  echo skill > "$1/plugin/skills/good/SKILL.md"
}
mkdir -p "${t:?}/outside/evil"; echo evil > "$t/outside/evil/SKILL.md"

layout "$t/a"; ln -s "$t/outside/evil" "$t/a/plugin/skills/evil"
rc=0; out=$(bash "$t/a/scripts/link-skills.sh" 2>&1) || rc=$?
[ -L "$t/a/.claude/skills/good" ] && [ ! -e "$t/a/.claude/skills/evil" ] && [ ! -L "$t/a/.claude/skills/evil" ] \
  && ok "a real skill is linked, a symlinked skill is not" || bad "skill link: rc=$rc $out"

layout "$t/b"; mv "$t/b/plugin/skills" "$t/b/real-skills"; ln -s "$t/b/real-skills" "$t/b/plugin/skills"
rc=0; out=$(bash "$t/b/scripts/link-skills.sh" 2>&1) || rc=$?
[ "$rc" -ne 0 ] && [ ! -e "$t/b/.claude/skills/good" ] && ok "a symlinked plugin/skills folder is refused" || bad "skills dir: rc=$rc $out"

layout "$t/c"; mv "$t/c/plugin" "$t/c/real-plugin"; ln -s "$t/c/real-plugin" "$t/c/plugin"
rc=0; out=$(bash "$t/c/scripts/link-skills.sh" 2>&1) || rc=$?
[ "$rc" -ne 0 ] && [ ! -e "$t/c/.claude/skills/good" ] && ok "a symlinked plugin folder is refused" || bad "plugin dir: rc=$rc $out"

layout "$t/d"; rm "$t/d/plugin/skills/good/SKILL.md"; ln -s "$t/outside/evil/SKILL.md" "$t/d/plugin/skills/good/SKILL.md"
rc=0; out=$(bash "$t/d/scripts/link-skills.sh" 2>&1) || rc=$?
[ ! -e "$t/d/.claude/skills/good" ] && ok "a skill whose SKILL.md is a symlink is not linked" || bad "entry link: rc=$rc $out"

echo "passed $pass, failed $failn (scratch: $t)"
[ "$failn" -eq 0 ]
