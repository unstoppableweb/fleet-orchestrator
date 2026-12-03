# Multi-track review: isolation checks

These checks keep each run's files and models honest. They are checks, not a sandbox: they find many bad writes after the fact, but they do not stop them (for example a change to a tracked file). A failed check never gets fixed by a delete: the reviewer records it and reports it.

## 1. Run-folder integrity (reviewer)

- Only the reviewer writes files directly under `WS` (inputs, reports, records, `run.json`). `WS/_reviewer/` holds the reviewer's own files. Checked copies of track files go in `WS/_reviewer/accepted/<track id>/`.
- Keep a map of file name to sha256 (`shasum -a 256`) for each file that you write at the run root and for each checked copy. Keep the map in your own state. To keep it across turns, save it in a folder that you make with `mktemp -d "$WS/_reviewer/state.XXXXXX"` (inside your write path), and keep that path and the map's own hash in your own conversation state, not in a file. Check that hash before you load the map. Never rebuild a lost map from the files that it checks.
- Before an allowed rewrite of a root file, check the existing file against the map. Before a new file, check that its path does not exist.
- Check the entries directly under `WS` (also hidden ones) and everything under `WS/_reviewer/accepted/` against the map. Check the file type before you hash. A changed, missing, new, unreadable or non-regular file fails the check. Allow only the folders that you made. Do not follow symlinks. Check at each settlement, immediately before synthesis, and immediately before you post or reply.
- Each track writes only under its own `WS/<track id>/`. A track file at the run root fails the check. A track write into another track's folder or into `WS/_reviewer/` is a stray write (section 2).
- **On a failure,** stop the run. Reply `blocked: review incomplete`, with one completeness problem per affected path. Do not replace suspect files, post a report or return a score from them. If you already posted, tell the caller which review was posted.

## 2. Stray files (reviewer)

- Before the first launch, list the worktree's untracked files, including ignored ones: `git -C "$REPO" ls-files --others -z` (NUL-separated). Leave out paths inside this run's `WS`. Keep the first set and the latest good set.
- A harness may write its own lock or plan files (for example a lock file in the worktree's `.claude/` folder, or a plan file in its own data folder). Do not count them as stray, and do not edit or delete them. No other harness paths are exempt.
- Take the same snapshot at each settlement, before you accept an output or launch a retry, and when all delegates have settled. Report each path that was absent at launch and is new since the last snapshot. Keep earlier problems even if the files disappear. If the listing fails, record a completeness problem, and do not accept results that you could not check.
- Also run `git -C "$REPO" status --porcelain` and `git -C "$REPO" rev-parse HEAD` before the first launch and at each check. A new change to a tracked file is a stray write. A HEAD other than `reviewedRevision` is a completeness problem (`checkout changed`): the tracks did not read the reviewed commit.
- At each check, note other sessions in the worktree (`fleet --json session list --worktree <worktree id>`; take the worktree id of your own session from `fleet --json session list`). If the evidence names a track as the writer, mark that track `INVALID`. If not, mark each track that could have written in that interval `INVALID`. If another session could be the writer, or no delegate could be, record a completeness problem. Do not name a writer without evidence.
- Inside `WS/<track id>/`, a track may write only: `review.json`, `candidates.json`, `validate.json`, `finalize.json`, `incomplete.txt`, the `prompts/` folder, `scratch.*/` folders that it made with `mktemp -d`, and kept invalid attempts in a subfolder. Anything else is a stray file.
- A **raw dump** (a saved transcript, plan, approval payload or provider output) anywhere in `WS` is a stray file. Report its path. Do not open, copy, overwrite or delete it.
- Never move, delete or overwrite a stray file. List the exact paths and affected tracks as completeness problems. Do not score an invalid result, even if its JSON is valid.

## 3. Actual model (the agent that launched the delegate)

- Before you accept an output, match the delegate id and `result_generation` (from `fleet_delegate_output`) to its launch or follow-up. Read the actual harness, `model` and `reasoning_effort` from `fleet_delegates` (rows show them once the session exists and `settings_provisional` is not set). Also read `fleet_session_usage` for that session when it reports the model of its turns.
- Compare the actual harness, model and effort with the track table and `run.json`. Compare the runtime model, not the label in the step's JSON. A same-family substitution counts only if `fleet_delegate` refused the required settings. Record the refusal and the substitute. Missing evidence counts as a mismatch. Do not use the requested settings or the delegate's own words as proof.
- On a mismatch, mark the attempt `INVALID`. Record its session id and the expected and actual settings. Keep its output apart from accepted outputs. Rerun that step once with `fleet_delegate` on the required settings, and check the rerun. If the rerun fails too, record a completeness problem. Never score output from an invalid attempt.
- The track agent checks its review and validate steps. The reviewer checks finalize (the track agent's own session) and the shared verification. For review and validate, the reviewer also checks each `acceptedSteps` claim from the track's reply:
  1. List the track's children with `fleet_delegates {under: "<track agent id>"}`. The claimed session must be a child of that track, with the launch description of the claimed step.
  2. The claimed session's row in that list must show a finished state. The track agent, as the direct parent, collects the result itself (`fleet_delegate_output`). The reviewer does not read the output of a track's child.
  3. Check the actual model in that row as above.
  4. If an identity is missing, or your fleet version gives no documented way to check it (`SKILL.md`, the note under the tool list), mark the track incomplete: a completeness problem, never a pass. A review with no candidates needs no validate.
- If the reviewer finds a review or validate mismatch, it asks the track agent for the model retry (once per step). The track rebuilds the outputs that used the invalid step. If they do not pass on the next settlement, mark the track `INVALID`.
- An invalid finalize needs a new track agent, because the track agent does finalize. First confirm that the old agent and all its delegates have finished or are stopped (`fleet_delegates`; stop them with `fleet_delegate_stop {delegate, scope: "tree"}` if needed). If you cannot confirm it, mark the track incomplete. Keep the old folder: give the new track agent a new folder `WS/<track id>-retry/` and record the move in `run.json`. Never read old files as the retry's output.
