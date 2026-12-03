#!/bin/bash
# Render the launchd plist for the supervisor. It creates ONE new file: the path you give.
# It never calls launchctl, never overwrites or replaces a file, and deletes only its own staging folder.
# Usage: bash scripts/render-plist.sh <output.plist> [label]
#   The output folder must exist and be a private folder of yours (mode 0700), for example "$(mktemp -d)".
#   label defaults to local.supervisor. PATH in the plist is this shell's PATH unless SUPERVISOR_PATH is set.
#   The service log folder is SUPERVISOR_LOG_DIR (an absolute path), else logs/ next to src/. It must already
#   exist as a private folder of yours (mode 0700, no link in its path): launchd opens the two log files itself.
set -euo pipefail
unset CDPATH

OUT="${1:-}"
LABEL="${2:-local.supervisor}"
if [ -z "$OUT" ]; then sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; exit 64; fi
[[ "$LABEL" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "refused: the label may hold only letters, digits, '.', '_' and '-'" >&2; exit 64; }
{ [ -e "$OUT" ] || [ -L "$OUT" ]; } && { echo "refused: the output path exists. Choose a new path." >&2; exit 1; }
SUP="$(cd "$(dirname "$0")/.." && pwd)"
BUN="$(command -v bun)" || { echo "bun is not on PATH" >&2; exit 1; }
LOGS="${SUPERVISOR_LOG_DIR:-$SUP/logs}"
case "$LOGS" in /*) ;; *) echo "refused: SUPERVISOR_LOG_DIR must be an absolute path" >&2; exit 64;; esac
# launchd opens StandardOutPath and StandardErrorPath before the supervisor starts, and follows links.
# So the log folder must already be a private real folder, and each log file missing or a private file.
if ! "$BUN" "$SUP/scripts/private-file.ts" check-dir "$LOGS" >/dev/null; then
  echo "refused: the log folder must exist as a private folder of yours (mode 0700), with no link in its path." >&2
  printf 'Create it yourself, then run this again:  mkdir -m 700 -- %q\n' "$LOGS" >&2
  exit 1
fi
for f in service.out.log service.err.log; do
  "$BUN" "$SUP/scripts/private-file.ts" check-log "$LOGS/$f" >/dev/null \
    || { echo "refused: $f in the log folder is not a private regular file of yours. Check it." >&2; exit 1; }
done
# A value for the plist: XML-escaped, then escaped for a sed replacement (the delimiter is #).
esc() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' -e 's/[\\#&]/\\&/g'; }

# A new private staging folder (mktemp -d makes it with mode 0700). The trap removes only this folder.
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/supervisor-plist.XXXXXX")"
trap 'rm -rf -- "$STAGE"' EXIT
TMP="$STAGE/rendered.plist"
sed -e "s#__LABEL__#$(esc "$LABEL")#g" -e "s#__BUN__#$(esc "$BUN")#g" -e "s#__SUPERVISOR_DIR__#$(esc "$SUP")#g" \
  -e "s#__LOG_DIR__#$(esc "$LOGS")#g" -e "s#__HOME__#$(esc "$HOME")#g" -e "s#__PATH__#$(esc "${SUPERVISOR_PATH:-$PATH}")#g" \
  "$SUP/service/supervisor.plist.template" > "$TMP"
if grep -q '__[A-Z_]*__' "$TMP"; then echo "a placeholder is left. Nothing was written." >&2; exit 1; fi
if command -v plutil >/dev/null && ! plutil -lint "$TMP" >/dev/null; then echo "the rendered plist is not valid. Nothing was written." >&2; exit 1; fi
# Exclusive create (O_EXCL, no link followed) in a checked private folder: never overwrites or writes through a link.
if ! "$BUN" "$SUP/scripts/private-file.ts" create "$OUT" 644 < "$TMP"; then
  echo "refused: cannot create the output as a new file in a private folder of yours. Nothing was written." >&2; exit 1
fi
DEST="$HOME/Library/LaunchAgents/$LABEL.plist"
echo "wrote the plist (read it before you install it)"
echo "next steps (run them yourself):"
printf '  cp -n -- %q %q\n' "$OUT" "$DEST"
printf '  launchctl bootstrap gui/"$(id -u)" %q\n' "$DEST"
echo "cp -n never replaces an installed file. To replace an installed service with this label, first stop it"
echo "(launchctl bootout), read the old file, and remove it yourself. That is a separate step."
echo "launchd opens the two log files itself and follows links. Keep the log folder private, and check it before each load."
