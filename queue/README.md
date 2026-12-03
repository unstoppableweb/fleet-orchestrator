# queue/

Work that is planned and briefed, but not started yet, because the machine has no room ([AGENTS.md](../AGENTS.md), loop step 3). Queue items hold your user's words, launch details and session ids. **Keep real items only in your private orchestrator repository** (GETTING-STARTED Step 0), where the folder is tracked, so the work survives a lost context or a new orchestrator session. In a clone of the public reference, `.gitignore` ignores everything under `queue/` (also `queue/done/`) except this README and the example; your private repository does not use that rule (GETTING-STARTED Step 0).

The board holds the state. The queue file holds the launch details. Every queued item also has a task on its effort's board, in the Queued status.

## The life of an item

1. **Queue it.** Write `queue/<yyyy-mm-dd>-<slug>.md` in the format below, in your private repository. Screen the brief, attach it to the board task with `--json`, and record in the item the attachment id, its `sha256` and its uploader (your own handle) from that output. Commit the file there.
2. **Start it.** When the machine has room again (the limits in `<config/machine-limits.md>`), take the oldest ready item. Prefer a warm, finished worktree of the same project over a new one. Run its launch commands.
3. **Move it.** Move the file to `queue/done/`, add the session id and the start time, and commit (in your private repository). Move the board task to In Progress.
4. **Order.** Oldest first, unless an item's dependencies are not met yet (for example, it touches files that a running worker owns).
5. **Blocked items** stay here with `Status: blocked (<on what>)`. The board task carries the same wait, so your user sees it.

Your queue folder can have another name. Record it in `<config/repos.md>`, "Conventions".

## Item format

See [`example-item.md`](example-item.md) for a filled example.

````markdown
# <title>

- Queued: <yyyy-mm-dd hh:mm>, by <who>
- Project: <fleet project slug>
- Board task: <task>
- Status: queued | ready | blocked (<on what>) | started <session-id> at <time>
- Merge: full | no-merge
- Brief attachment: <attachment-id>, sha256 <64 hex>, uploader <your-handle>

## The request (word for word)
> ...

## Routing
<harness, model and effort from <config/routing.md>, the shipping skill, and why>

## Brief
Attached to the board task (the durable copy). The id, digest and uploader above bind the
launch to the brief that was approved.

## Dependencies and conflicts
<running or queued work it overlaps, files to keep clear of, what must land first>

## Launch
Save it as a script and run it with `bash`, so any failed check stops it:
```bash
#!/usr/bin/env bash
set -euo pipefail
id=<attachment-id> want=<recorded sha256> me=<your-handle>
run=$(mktemp -d)
# 1. The attachment must be the one recorded at queue time: same id, same uploader, same digest.
board attach list <task> --json > "$run/attachments.json"
jq -e --arg id "$id" --arg me "$me" --arg h "$want" \
  'any(.items[]; .id == $id and .uploader.name == $me and .sha256 == $h)' "$run/attachments.json" >/dev/null \
  || { echo "attachment $id does not match the queue record; stop and ask your user"; exit 1; }
# 2. Download it to a new file that you created (the board checks the digest on download), and check again.
board attach get "$id" -o "$run/brief.md"
[ "$(shasum -a 256 "$run/brief.md" | cut -d' ' -f1)" = "$want" ] || { echo "digest mismatch"; exit 1; }
echo "Read $run/brief.md now. Send it only if it is the brief you approved."
```
Read the downloaded brief in full. Only then start the worker, in the same run folder:
```bash
fleet wt new <project> --slug <slug> --branch "<branch prefix>/$(date +%F)-<slug>" --json > "$run/wt.json"
# or reuse a warm, recycled worktree:
# fleet wt new <project> --reuse --branch "<branch prefix>/$(date +%F)-<slug>" --json > "$run/wt.json"
slug=$(jq -er .worktree.slug "$run/wt.json")  # use the slug fleet returns: reuse can pick another one
fleet wt label <project>/"$slug" "<label>"
ses=$(fleet session new --harness <harness> --worktree <project>/"$slug" --model <model> --effort <effort> \
  --mode <worker mode> --title "<label>" --json | jq -er .id)
fleet session send "$ses" - --json < "$run/brief.md"
```
Never pipe downloaded text straight into a session. The attachment list's field names (`.items[]`, `.id`, `.uploader.name`, `.sha256`) are from the `board-cli` reference `json.md`; check them on your version. Then add the session to your backstop watcher.

## Notes
<anything else the next orchestrator needs>
````

Workers start without `--plugin`, so they inherit the project's plugin selection (AGENTS.md, "Worker routing").
