#!/usr/bin/env bash
# Print the step safety block after a check of its pinned sha256,
# or check the block at the end of a prompt. Only its final LF may be absent.
#   safety-block.sh                   print the canonical block
#   safety-block.sh --append <file>   append the canonical block on its own line
#   safety-block.sh --check <file>    check the end of the prompt
set -euo pipefail

dir="$(cd "$(dirname "$0")/.." && pwd)"
block="$dir/references/step-safety.txt"
want="$(cut -d' ' -f1 "$dir/scripts/step-safety.sha256")"
sum() { shasum -a 256 | cut -d' ' -f1; }
usage() { echo "usage: $0 [--append <prompt-file> | --check <prompt-file>]" >&2; exit 2; }

have="$(sum < "$block")"
if [ "$have" != "$want" ]; then
  echo "step-safety.txt changed: sha256 $have, pinned $want" >&2
  exit 1
fi

case "${1:-}" in
  "")
    [ "$#" = 0 ] || usage
    cat "$block"
    ;;
  --append)
    [ "$#" = 2 ] && [ -f "$2" ] || usage
    {
      if [ -s "$2" ] && [ "$(tail -c 1 "$2" | od -An -c | tr -d ' ')" != '\n' ]; then
        printf '\n'
      fi
      cat "$block"
    } >> "$2"
    ;;
  --check)
    [ "$#" = 2 ] && [ -f "$2" ] || usage
    size="$(wc -c < "$block" | tr -d ' ')"
    if [ "$(tail -c "$size" "$2" | sum)" != "$want" ]; then
      size="$((size - 1))"
      if [ "$({ tail -c "$size" "$2"; printf '\n'; } | sum)" != "$want" ]; then
        echo "$2 does not end with the step safety block (only one missing final LF is allowed)" >&2
        exit 1
      fi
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
    usage
    ;;
esac
