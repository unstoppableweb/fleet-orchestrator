#!/usr/bin/env bash
# deliver-when-idle.sh <ses> <message-file> [max_s=6900]: send the message once the session is
# idle or parked. fleet checks the state itself (--if-state), so a session that started a new
# turn or waits on an approval is not sent to.
# The message file must be a regular file (not a symlink). The script reads it ONCE at start into
# a private snapshot, and every attempt sends those same bytes, so a later change to the file
# never changes what is sent.
# Every attempt uses the same idempotency key, so a retry after a lost answer cannot send twice.
# The key is printed. To run the script again for the same message after it stopped, pass the
# same key in DELIVER_KEY, so the daemon can match the retry to the first send.
# A permanent refusal (fleet exit 5) stops the script at once. A state mismatch (fleet exit 4)
# waits for the session again. Other send failures get up to DELIVER_RETRIES retries (default 2).
# Exit 0 = the daemon accepted the message (it can still be queued; this does not prove that the
# agent read it: check its next turn); 1 = refused, failed or bad arguments; 4 = timeout.
set -u
# Check numbers before any arithmetic: bash evaluates text in $(( )) as an expression.
num() { [[ $2 =~ ^(0|[1-9][0-9]{0,6})$ ]] && [ "$2" -ge "$3" ] || { echo "$1 must be a whole number >= $3 (got: $2)"; exit 1; }; }
ses=${1:?session} file=${2:?message-file} max=${3:-6900}
every=${DELIVER_INTERVAL_S:-30} retries=${DELIVER_RETRIES:-2}
num max_s "$max" 1; num DELIVER_INTERVAL_S "$every" 1; num DELIVER_RETRIES "$retries" 0
key=${DELIVER_KEY:-"deliver-$(date +%s)-$$-$RANDOM"}
[[ $key =~ ^[A-Za-z0-9._-]{1,100}$ ]] || { echo "DELIVER_KEY may hold only A-Z a-z 0-9 . _ - (1 to 100)"; exit 1; }
[ -f "$file" ] && [ ! -L "$file" ] && [ -s "$file" ] || { echo "message file missing, empty, not a regular file, or a symlink: $file"; exit 1; }
umask 077
snap=$(mktemp -d "${TMPDIR:-/tmp}/deliver.XXXXXX") || { echo "cannot make a private folder"; exit 1; }
cat < "$file" > "$snap/message" || { echo "cannot read $file"; exit 1; }
echo "key $key (snapshot $snap/message)"
end=$(( $(date +%s) + max ))
state() { fleet --json session show "$ses" 2>/dev/null | jq -r '.state.state // empty' 2>/dev/null; }
failures=0
while [ "$(date +%s)" -lt "$end" ]; do
  case "$(state)" in
    idle|parked)
      receipt=$(fleet session send "$ses" - --if-state idle,parked --idempotency-key "$key" --json < "$snap/message" 2>&1); rc=$?
      case "$rc" in
        0)
          if jq -e '.status == "queued"' >/dev/null 2>&1 <<<"$receipt"; then
            echo "queued for $ses at $(date +%H:%M) (key $key): $receipt"
          else
            echo "accepted by $ses at $(date +%H:%M) (key $key): $receipt"
          fi
          exit 0;;
        4) ;; # The session left idle or parked. Wait without counting a send failure.
        5) echo "send to $ses refused as unsupported (fleet exit 5)"; exit 1;;
        *)
          failures=$((failures + 1))
          if [ "$failures" -gt "$retries" ]; then
            echo "send to $ses failed $failures times; stopped. To try again later, run with DELIVER_KEY=$key: $(printf %s "$receipt" | head -c 400)"
            exit 1
          fi;;
      esac;;
    failed) echo "$ses failed; not sent"; exit 1;;
  esac
  sleep "$every"
done
echo "not delivered to $ses (not idle or parked before the deadline; key $key)"; exit 4
