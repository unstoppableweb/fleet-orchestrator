#!/usr/bin/env bash
# Run a local heavy job (a build, a full test run) so that heavy-gate.py counts it.
# Usage: heavy-register.sh <label> -- <command> [args...]
# While the command runs, one file <dir>/<label>.<pid>.<random>.job (mode 0600) holds "<pid> <label>".
# <pid> is this script's pid (the command is its child). The file name is not a contract; read the content.
# <dir> is $HEAVY_GATE_RUNNING_DIR, else running/ next to this script. safepath.py checks every component
# of <dir> (no link except root's system links; the last folder is yours with mode 0700), creates the file
# exclusively, and at the end removes it only when it is still the same file (same inode, yours, not a link).
# Exit: the command's exit code; 2 for a usage error or an unsafe folder.
set -euo pipefail
label="${1:?usage: heavy-register.sh <label> -- <command> [args...]}"; shift
[ "${1:-}" = "--" ] && shift
[ "$#" -gt 0 ] || { echo "heavy-register.sh: no command" >&2; exit 2; }
case "$label" in *[!A-Za-z0-9._-]* | .*) echo "heavy-register.sh: label must use only [A-Za-z0-9._-] and not start with \".\"" >&2; exit 2;; esac
here="$(cd "$(dirname "$0")" && pwd)"
dir="${HEAVY_GATE_RUNNING_DIR:-$here/running}"
reg="$(python3 -I "$here/safepath.py" register "$dir" "$label" "$$")" || exit 2
name="${reg% *}" ino="${reg##* }"
cleanup() { python3 -I "$here/safepath.py" unregister "$dir" "$name" "$ino" || true; }
trap cleanup EXIT
"$@"
