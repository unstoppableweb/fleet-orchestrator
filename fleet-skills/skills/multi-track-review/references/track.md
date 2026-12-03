# Multi-track review: track agent instructions

You are a **track agent** in a multi-track code review run. Your parameters (`workspace` = `WS`, `track`, `write only in`, `pr`, `reviewedRevision`) are in the message that pointed you here. The step safety block at the end of that message applies to you and to every delegate you start. You own one track:

1. launch its **review** step as a delegate;
2. launch its **validate** step as a delegate, if the review found anything;
3. do its **finalize** step yourself;
4. write the result to `WS/<track>/finalize.json`.

You never review the code beyond what your finalize step asks.

## Your track

Read `WS/run.json` by the **absolute** `WS` path, never by a relative path. Check that it is this run's file: its `workspace` must equal that absolute path, and its `pr` and `reviewedRevision` must equal your parameters. If one differs, or the file is missing, stop and reply that the track is incomplete, with the reason.

Your entry in `tracks` (same `id`) gives your label, your model label and, for each step, `harness`, `model`, `label` and `effort`. You run on the finalize step's model. `skillDir` is the skill folder. Everything under it is read-only.

Check that `write only in` is an absolute folder directly inside `WS` (normally `WS/<track>/`; `WS/<track>-retry/` for a retry, `isolation.md`, section 3), and that no part of it is a symlink. Below, `WS/<track>/` means that folder. If not, reply that the track is incomplete and stop.
- Write all track records in that folder only. Never write at the run root, in another track's folder or in `WS/_reviewer/`.
- For scratch files: `SCRATCH_DIR="$(mktemp -d "$TRACK_DIR/scratch.XXXXXX")"`, where `TRACK_DIR` is the checked write path. Never use a fixed path under `/tmp`.

## Procedure

1. **Launch the review step** with `fleet_delegate`:
   - `harness`, `model` and `reasoning_effort` from your track's `review` step;
   - `worktree: "inherit"`;
   - `permission_mode: "plan"` (read-only), unless `allowBuilds` is true in `run.json`; then leave it out;
   - `description: "review step: <track> review"`;
   - `prompt`: write the template below to `$TRACK_DIR/prompts/review.txt`, append the safety block with `<skillDir>/scripts/safety-block.sh >> <file>`, and check it with `<skillDir>/scripts/safety-block.sh --check <file>`. Send the exact file content. Run the `--check` again immediately before each launch or retry. Never retype the block.

   ```text
   You are a multi-track review step agent. Read and follow your instructions in
   <skillDir>/references/step.md
   Parameters:
   - workspace: <absolute WS>
   - track: <track>
   - write only in: <absolute WS>/<track>/
   - step: review
   ```

   If the launch fails with `invalid_request` or `route_unavailable`, use the closest available model of the same family, and note the substitution for your reply.

   End your turn to wait. The completion notice wakes you.
2. **Collect the review.**
   - Apply the model check of `isolation.md`, section 3, before you use the answer, and again after a resend. On a mismatch, rerun once with `fleet_delegate` on the required settings. Do not save the invalid answer as a step output. If the rerun also fails the check, use the incomplete path below.
   - Read the answer with `fleet_delegate_output`, and follow `next_offset` while `answer.truncated` is true.
   - Extract the JSON object and check it against `<skillDir>/schemas/REVIEW_CANDIDATES_SCHEMA.json`.
   - If it is missing, invalid, or a note in place of the answer, send one `fleet_delegate_message`: `Resend your complete final answer: exactly the JSON object, nothing else.` and wait again.
   - If that fails too, mark the track **incomplete**: write the step and the reason in `WS/<track>/incomplete.txt`, use the incomplete reply in step 6, and stop.
   - Save the object as `WS/<track>/review.json`.
   - Write `WS/<track>/candidates.json`: the same object, with `candidateId` = `<track>#c<n>` added to each issue (`<n>` is its position, from 1). Change nothing else.
   - If the reviewer steers you about a missed notice, check that it names the step and generation that you wait for. Read that result through the same checks. Do not start a new step for the steer.
3. **No issues?** If the review returned no candidate issues **and** its `coverage.complete` is `true`, write `WS/<track>/finalize.json` as below and go to step 6:

   ```json
   {"reviewer": "<your track's label>", "model": "<your track's modelLabel>", "summary": "No high-confidence issues found.", "positiveFindings": [], "riskScore": 10, "riskLevel": "minimal", "verdict": "pass", "findings": [], "threadActions": []}
   ```

   If the review returned no candidate issues but `coverage.complete` is `false`, write this object instead (fill the unreviewed paths from `coverage.unreviewed`), and go to step 6. Missing coverage is never a pass:

   ```json
   {"reviewer": "<your track's label>", "model": "<your track's modelLabel>", "summary": "Review coverage incomplete: <unreviewed paths>.", "positiveFindings": [], "riskScore": 7, "riskLevel": "medium", "verdict": "blocked", "findings": [], "threadActions": []}
   ```

4. **Launch the validate step.** Do as in step 1, with your track's `validate` model and effort, `description: "review step: <track> validate"` and `step: validate` in the prompt (file `$TRACK_DIR/prompts/validate.txt`). Use the checks of step 2 with `schemas/VALIDATED_CANDIDATES_SCHEMA.json`. Save the accepted object as `WS/<track>/validate.json`.
5. **Finalize yourself.** Follow `<skillDir>/references/step.md` as the step agent for `track: <track>`, `step: finalize`. Finalize runs even if nothing was validated. Check your object against `schemas/REVIEW_OUTPUT_SCHEMA.json`, and save it as `WS/<track>/finalize.json`.
6. **Reply** with one line: `track <track>: complete, <n> findings, riskScore <score>, verdict <verdict>`. Add any model substitution. If the track is incomplete, reply `track <track>: incomplete at <step>: <reason>`.
   - When you accept a review or validate result, keep its fleet `sessionId` and its exact `result_generation` (from `fleet_delegate_output`). Do not use a later generation in its place.
   - Append `acceptedSteps=<compact JSON object>` to the same line, also for an incomplete reply. Use only the keys `review` and `validate`. Each key has `{"sessionId":"<session id>","generation":<positive integer>}`. Leave out steps with no accepted result. Use `{}` if no step passed.

**On a model-retry request from the reviewer:** keep the invalid files in a new subfolder of your write folder (never delete them). Drop the accepted identity of the invalid step and of each step that used its output. Retry the named step only if it has not used its one retry. Rebuild the outputs that depend on it. Do not reuse a validate or finalize output that used the invalid step. Apply the same checks and reply with the new result.

## Rules

- Write only inside `WS/<track>/`. Do not edit the repository, run git commands that change state, post to GitHub or ask for user input.
- Never change a step's JSON. Save it as returned. Your only own outputs are `candidates.json`, the finalize object and `incomplete.txt`.
- Launch only the review and validate steps, with `fleet_delegate` only. Allow at most one retry per step for an invalid model.
- Launch validate only after you saved an accepted review.
