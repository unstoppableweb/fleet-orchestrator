# Example: add a dark-mode toggle to the settings page

> **This is an invented example.** It shows the format of a queue item. `example-app` is not a real project, and the task numbers are invented. Real items live only in your private orchestrator repository.

- Queued: 15 January, 10:40, by the orchestrator
- Project: example-app
- Board task: task #12 on the example-app board
- Status: blocked (on the settings refactor, task #9)
- Merge: full (the example assumes a repository that lets workers merge after review)
- Brief attachment: `att_example`, sha256 `<64 hex from the upload>`, uploader `<your-handle>`

## The request (word for word)
> Add a dark-mode toggle to the settings page. It should remember the choice.

## Routing
Small, well-defined change: the "small change" row of `config/routing.md`, with the single-PR shipping skill. No phases.

## Brief
Attached to the board task (task #12 on the example-app board).

## Dependencies and conflicts
- The settings refactor (task #9) changes `src/settings/page.tsx`. Start this item after it merges.
- Keep clear of `src/theme/` until the refactor lands.

## Launch
```bash
# First run the attachment check of queue/README.md ("Launch") for att_example: it checks the
# id, the uploader and the sha256, downloads the brief to "$run/brief.md", and stops on a mismatch.
# Read that file in full. Then:
MODEL="the small-change model from config/routing.md"   # set this first
fleet wt new example-app --slug dark-toggle --branch "example/$(date +%F)-dark-toggle" --json > "$run/wt.json"
fleet wt label example-app/dark-toggle "Dark-mode toggle"
ses=$(fleet session new --harness codex --worktree example-app/dark-toggle --model "$MODEL" --effort high \
  --mode full-access --title "Dark-mode toggle" --json | jq -er .id)
fleet session send "$ses" - --json < "$run/brief.md"
```
Then add the session to the backstop watcher. The plugins come from the project's selection.

## Notes
The user prefers the toggle under "Appearance", not under "General".
