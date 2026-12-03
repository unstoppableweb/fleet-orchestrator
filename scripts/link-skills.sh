#!/usr/bin/env bash
# link-skills.sh: link each skill in plugin/skills/ into .claude/skills/ (Claude Code) and
# .agents/skills/ (Codex and other harnesses), as relative symlinks
# (.claude/skills/<name> -> ../../plugin/skills/<name>).
# Safe to run again: it creates a link only when nothing is at that path, and only reports
# paths that already exist. It never deletes or replaces anything.
# It never follows links on the source side: `plugin`, `plugin/skills`, a skill folder or its
# SKILL.md that is a symlink is refused, so a link always points at reviewed files in this tree.
# The generated links are git-ignored (.gitignore), so a repository skill's name stays local.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
cd "$root"
for part in plugin plugin/skills; do
  [ -d "$part" ] && [ ! -L "$part" ] || { echo "refusing: $part is missing or a symlink"; exit 1; }
done
for dir in .claude/skills .agents/skills; do
  # Refuse symlinked folders, so links are never written outside this repository.
  for part in "${dir%%/*}" "$dir"; do
    [ ! -L "$part" ] || { echo "refusing: $part is a symlink"; exit 1; }
  done
  mkdir -p "$dir"
  for skill in plugin/skills/*; do
    name=$(basename "$skill")
    if [ -L "$skill" ] || [ ! -d "$skill" ]; then echo "skipped $skill (not a real folder)"; continue; fi
    if [ -L "$skill/SKILL.md" ] || [ ! -f "$skill/SKILL.md" ]; then echo "skipped $skill (SKILL.md missing or a symlink)"; continue; fi
    case "$(cd "$skill" && pwd -P)/" in "$root/plugin/skills/$name/") ;; *) echo "skipped $skill (resolves outside plugin/skills)"; continue;; esac
    link="$dir/$name"
    target="../../plugin/skills/$name"
    if [ -L "$link" ]; then
      current=$(readlink "$link")
      if [ "$current" = "$target" ]; then echo "present $link"; else echo "differs $link -> $current (left as is)"; fi
    elif [ -e "$link" ]; then
      echo "exists  $link (not a link; left as is)"
    else
      ln -s "$target" "$link"
      echo "linked  $link -> $target"
    fi
  done
done
