#!/bin/sh
# Read filesystem metadata with one bounded process. See README.md.
set -eu
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec python3 -I "$HERE/scan.py" "$@"
