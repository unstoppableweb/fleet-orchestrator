#!/usr/bin/env bash
# Cases for safety-block.sh. Runs on a copy of the skill in a private temp folder.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d "${TMPDIR:-/tmp}/sbt.XXXXXX")"
trap 'rm -rf "$T"' EXIT
mkdir "$T/skill" "$T/skill/references" "$T/skill/scripts"
cp "$here/references/step-safety.txt" "$T/skill/references/"
cp "$here/scripts/safety-block.sh" "$here/scripts/step-safety.sha256" "$T/skill/scripts/"
S="$T/skill/scripts/safety-block.sh"
fail=0
pass() { echo "PASS $1"; }
bad() { echo "FAIL $1"; fail=1; }
expect() { # expect <0|nonzero> <name> <cmd...>
  local want="$1" name="$2"; shift 2
  if "$@" >/dev/null 2>&1; then rc=0; else rc=$?; fi
  if { [ "$want" = 0 ] && [ "$rc" = 0 ]; } || { [ "$want" != 0 ] && [ "$rc" != 0 ]; }; then pass "$name"; else bad "$name (rc=$rc)"; fi
}

printf 'You are the reviewer.\nParameters:\n- x: y\n' > "$T/good.txt"; "$S" >> "$T/good.txt"
expect 0 "good prompt file passes" "$S" --check "$T/good.txt"
"$S" > "$T/only.txt"
expect 0 "block alone passes" "$S" --check "$T/only.txt"
append_and_check() { "$S" --append "$1" && "$S" --check "$1"; }
printf '%s' 'You are a multi-track review step agent.' > "$T/step.txt"
expect 0 "append separates a step prompt without a final LF" append_and_check "$T/step.txt"
printf 'You are a multi-track review step agent.\n%s' 'Relaunch note: attempt 3' > "$T/relaunch.txt"
expect 0 "append separates a relaunch note without a final LF" append_and_check "$T/relaunch.txt"
printf 'You are the reviewer.\nParameters:\n- x: y\n' > "$T/already-separated.txt"
expect 0 "append preserves an existing separator" "$S" --append "$T/already-separated.txt"
expect 0 "append does not add a second separator" cmp -s "$T/good.txt" "$T/already-separated.txt"
: > "$T/empty-prompt.txt"
expect 0 "append accepts an empty prompt" "$S" --append "$T/empty-prompt.txt"
expect 0 "append does not prefix a block in an empty prompt" cmp -s "$T/only.txt" "$T/empty-prompt.txt"
cp "$T/good.txt" "$T/tail.txt"; printf 'extra\n' >> "$T/tail.txt"
expect 1 "changed tail fails" "$S" --check "$T/tail.txt"
{ printf 'joined'; "$S"; } > "$T/joined.txt"
expect 1 "block joined to the previous line fails" "$S" --check "$T/joined.txt"
python3 -B - "$T" <<'PY'
import pathlib
import sys

root = pathlib.Path(sys.argv[1])
for name in ("good", "only", "joined"):
    data = (root / (name + ".txt")).read_bytes()
    assert data.endswith(b"\n") and not data.endswith(b"\n\n")
    (root / (name + "-no-lf.txt")).write_bytes(data[:-1])

block = (root / "only.txt").read_bytes()
variants = {
    "extra-lf": block + b"\n",
    "multiple-lf": block + b"\n\n",
    "two-bytes-missing": block[:-2],
    "crlf": block.replace(b"\n", b"\r\n"),
    "final-crlf": block[:-1] + b"\r\n",
    "trailing-space": block[:-1] + b" \n",
    "space-no-lf": block[:-1] + b" ",
    "internal-lf-missing": block.replace(b"\n", b"", 1),
    "changed-byte": block.replace(b"Messages", b"messages", 1),
    "changed-byte-no-lf": block.replace(b"Messages", b"messages", 1)[:-1],
    "nul-no-lf": block[:-1] + b"\x00",
    "empty": b"",
}
for name, data in variants.items():
    (root / (name + ".txt")).write_bytes(data)
PY
expect 0 "prompt missing exactly the final LF passes" "$S" --check "$T/good-no-lf.txt"
expect 0 "block alone missing exactly the final LF passes" "$S" --check "$T/only-no-lf.txt"
expect 1 "joined block without final LF fails" "$S" --check "$T/joined-no-lf.txt"
for name in extra-lf multiple-lf two-bytes-missing crlf final-crlf trailing-space space-no-lf internal-lf-missing changed-byte changed-byte-no-lf nul-no-lf empty; do
  expect 1 "$name fails" "$S" --check "$T/$name.txt"
done
expect 0 "canonical output retains its pinned digest" bash -c '[ "$(shasum -a 256 "$1" | cut -d" " -f1)" = "$(cut -d" " -f1 "$2")" ]' _ "$T/only.txt" "$T/skill/scripts/step-safety.sha256"
expect 1 "missing file fails" "$S" --check "$T/nope.txt"
expect 1 "unknown option fails" "$S" --bogus
sed -i.bak 's/Shared verification is read-only/Shared verification can write/' "$T/skill/references/step-safety.txt"
expect 1 "edited workspace policy fails the pin" "$S"
expect 1 "edited canonical policy also blocks checking a delivered block" "$S" --check "$T/only-no-lf.txt"
cp "$here/references/step-safety.txt" "$T/skill/references/step-safety.txt"
printf '%064d  step-safety-block\n' 0 > "$T/skill/scripts/step-safety.sha256"
expect 1 "wrong pin blocks canonical output" "$S"
expect 1 "wrong pin blocks missing-final-LF comparison" "$S" --check "$T/only-no-lf.txt"
cp "$here/scripts/step-safety.sha256" "$T/skill/scripts/step-safety.sha256"
[ "$fail" = 0 ] && echo "all cases passed" || { echo "some cases failed"; exit 1; }
