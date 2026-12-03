#!/usr/bin/env bash
# Print the step safety block after a check of its pinned sha256,
# or check that a prompt file ends with the exact block.
#   safety-block.sh                  print the block (append it to a prompt file)
#   safety-block.sh --check <file>   exit 0 only if <file> ends with the exact block
set -euo pipefail

dir="$(cd "$(dirname "$0")/.." && pwd)"
block="$dir/references/step-safety.txt"
want="$(cut -d' ' -f1 "$dir/scripts/step-safety.sha256")"
sum() { shasum -a 256 | cut -d' ' -f1; }

have="$(sum < "$block")"
if [ "$have" != "$want" ]; then
  echo "step-safety.txt changed: sha256 $have, pinned $want" >&2
  exit 1
fi

case "${1:-}" in
  "")
    cat "$block"
    ;;
  --check)
    [ -f "${2:-}" ] || { echo "usage: $0 --check <prompt-file>" >&2; exit 2; }
    size="$(wc -c < "$block" | tr -d ' ')"
    if [ "$(tail -c "$size" "$2" | sum)" != "$want" ]; then
      echo "$2 does not end with the exact step safety block" >&2
      exit 1
    fi
    # The block must start on its own line: the byte before it is a newline, or there is none.
    total="$(wc -c < "$2" | tr -d ' ')"
    if [ "$total" -gt "$size" ] && [ "$(tail -c "$((size + 1))" "$2" | head -c 1 | od -An -c | tr -d ' ')" != '\n' ]; then
      echo "$2: the step safety block does not start on its own line" >&2
      exit 1
    fi
    echo "ok $want"
    ;;
  *)
    echo "usage: $0 [--check <prompt-file>]" >&2
    exit 2
    ;;
esac
