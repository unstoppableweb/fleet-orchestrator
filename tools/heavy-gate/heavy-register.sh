#!/usr/bin/env bash
# Run a local heavy job (a build, a full test run) so that heavy-gate.py counts it.
# Usage: heavy-register.sh <label> -- <command> [args...]
#        heavy-register.sh --mine <label>
# While the command runs, one private .job file in <dir> holds "<pid> <label>".
# <pid> is this script's pid. The command runs as its child.
# From the command or a descendant, use --mine to find registrations by label and process ancestry.
# It prints one absolute path per match. The file name can change.
# Lookup exits with 0 for a match, 1 for no match, or 2 if it cannot run safely.
# <dir> is $HEAVY_GATE_RUNNING_DIR, else running/ next to this script. safepath.py checks every component
# of <dir> (no link except root's system links; the last folder is yours with mode 0700), creates the file
# exclusively, and at the end removes it only when it is still the same file (same inode, yours, not a link).
# Exit: the command's exit code; 2 for a usage error or an unsafe folder.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
dir="${HEAVY_GATE_RUNNING_DIR:-$here/running}"
if [ "${1:-}" = --mine ]; then
  if [ "$#" -ne 2 ]; then
    echo "usage: heavy-register.sh --mine <label>" >&2
    exit 2
  fi
  exec python3 -I -B - "$here" "$dir" "$2" "$PPID" <<'PY'
import os
import subprocess
import sys

here, directory, label, caller = sys.argv[1:]
sys.path.insert(0, here)
import safepath

if not safepath.LABEL.fullmatch(label):
    print('heavy-register.sh: invalid label', file=sys.stderr)
    sys.exit(2)

directory = os.path.abspath(directory)
try:
    fd = safepath.open_dir(directory)
except FileNotFoundError:
    sys.exit(1)
except (OSError, safepath.UnsafePath) as error:
    print(f'heavy-register.sh: {error}', file=sys.stderr)
    sys.exit(2)

try:
    processes = subprocess.check_output(['ps', '-axo', 'pid=,ppid='], text=True)
    parents = dict(row.split() for row in processes.splitlines())
    ancestors = set()
    pid = caller
    while pid in parents and pid != '1' and len(ancestors) < 64:
        if pid in ancestors:
            break
        ancestors.add(pid)
        pid = parents[pid]

    found = False
    for name in sorted(os.listdir(fd)):
        if not name.endswith('.job'):
            continue
        try:
            fields = safepath.read_own(fd, name).split()
        except (OSError, safepath.UnsafePath, UnicodeDecodeError):
            continue
        if len(fields) == 2 and fields[0] in ancestors and fields[1] == label:
            print(os.path.join(directory, name))
            found = True
except (OSError, subprocess.CalledProcessError, ValueError) as error:
    print(f'heavy-register.sh: {error}', file=sys.stderr)
    sys.exit(2)
finally:
    os.close(fd)
sys.exit(0 if found else 1)
PY
fi
label="${1:?usage: heavy-register.sh <label> -- <command> [args...]}"; shift
[ "${1:-}" = "--" ] && shift
[ "$#" -gt 0 ] || { echo "heavy-register.sh: no command" >&2; exit 2; }
case "$label" in *[!A-Za-z0-9._-]* | .*) echo "heavy-register.sh: label must use only [A-Za-z0-9._-] and not start with \".\"" >&2; exit 2;; esac
reg="$(python3 -I "$here/safepath.py" register "$dir" "$label" "$$")" || exit 2
name="${reg% *}" ino="${reg##* }"
cleanup() { python3 -I "$here/safepath.py" unregister "$dir" "$name" "$ino" || true; }
trap cleanup EXIT
"$@"
