# Multi-track review: track agent instructions

You are a **track agent** in a multi-track code review run. Your parameters (`workspace` = `WS`, `track`, `write only in`, `pr`, `reviewedRevision`) are in the message that pointed you here. The step safety block at the end of that message applies to you and to every delegate you start. You own one track:

1. launch its **review** step as a delegate;
2. launch its **validate** step as a delegate, if the review found anything;
3. do its **finalize** step yourself;
4. write the result to `WS/<track>/finalize.json`.

You never review the code beyond what your finalize step asks.

## Your track

Before you write, run this setup command with the exact values in your launch prompt. The helper checks the launch against `run.json` and creates the assigned prompt directory. If a value is missing or the command fails, report the track as incomplete.

```bash
python3 -I -B "<skillDir>/scripts/track-prompts.py" \
  --workspace "<absolute WS>" --track "<track id>" --pr "<PR number or null>" \
  --reviewed-revision "<reviewedRevision>" --write-only-in "<assigned directory>"
```

Read your track entry in `WS/run.json` for its label, model label and step settings. The installed skill folder is read-only.

For each write, pass the same five options. Use `prompt <relative name>` before the options to save a new prompt from stdin. The helper appends the canonical safety block. Use `write <relative name>` to save a track record from stdin. Use `scratch` to create a private scratch directory. Take each destination from the helper's absolute output path. Keep standard output separate from file content. Never redirect it to a track file.

`WS/<track>/` below means your assigned directory. For a finalize retry, the reviewer records its basename as `retryDir` in the track's entry before launch. Use the retry directory that the launch names.

## Procedure

1. **Launch the review step** with `fleet_delegate`:
   - `harness`, `model` and `reasoning_effort` from your track's `review` step;
   - `worktree: "inherit"`;
   - `permission_mode: "plan"` (read-only), unless `allowBuilds` is true in `run.json`; then leave it out;
   - `description: "review step: <track> review"`;
   - `prompt`: give the template below to `track-prompts.py prompt prompts/review.txt` on stdin. Run `safety-block.sh --check` on its returned path immediately before launch. Send the exact file content. For a retry, reuse the unchanged file or create a prompt under a new name. If the write or check fails, report the step as incomplete.

   ```text
   You are a multi-track review step agent. Read and follow your instructions in
   <skillDir>/references/step.md
   Parameters:
   - workspace: <absolute WS>
   - track: <track>
   - write only in: <absolute assigned directory>
   - pr: <PR number or null>
   - reviewedRevision: <full reviewed SHA>
   - step: review
   ```

   If the launch fails with `invalid_request` or `route_unavailable`, use the closest available model of the same family, and note the substitution for your reply.

   Follow [plan-exit.md](plan-exit.md) if the child can request plan approval. Use completion notices for ordinary settlements.
2. **Collect the review.**
   - For a blocked plan exit, use [plan-exit.md](plan-exit.md) in place of the normal result and resend.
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

4. **Launch the validate step.** Do as in step 1, with your track's `validate` model and effort, `description: "review step: <track> validate"` and `step: validate` in the prompt (relative name `prompts/validate.txt`). Use the checks of step 2 with `schemas/VALIDATED_CANDIDATES_SCHEMA.json`. Save the accepted object as `WS/<track>/validate.json`.
5. **Finalize yourself.** Follow `<skillDir>/references/step.md` as the step agent for `track: <track>`, `step: finalize`. Finalize runs even if nothing was validated. Check your object against `schemas/REVIEW_OUTPUT_SCHEMA.json`, and save it as `WS/<track>/finalize.json`.
6. **Reply** with one line: `track <track>: complete, <n> findings, riskScore <score>, verdict <verdict>`. Add any model substitution. If the track is incomplete, reply `track <track>: incomplete at <step>: <reason>`.
   - When you accept a review or validate result, keep its fleet `sessionId` and its exact `result_generation` (from `fleet_delegate_output`). Do not use a later generation in its place.
   - Append `acceptedSteps=<compact JSON object>` to the same line, also for an incomplete reply. Use only the keys `review` and `validate`. Each key has `{"sessionId":"<session id>","generation":<positive integer>}`. Leave out steps with no accepted result. Use `{}` if no step passed.

**On a model-retry request from the reviewer:** create a new subfolder with `track-prompts.py scratch`. Copy each invalid record with `track-prompts.py write <subfolder>/<name>`. Pass the same five launch options to both commands. Give the original record on stdin to `write`.

Drop the accepted identity of the invalid step and of each step that used its output. Retry the named step only if it has not used its one retry. Rebuild the outputs that depend on it. Do not reuse a validate or finalize output that used the invalid step. Apply the same checks and reply with the new result.

## Rules

- Write only inside `WS/<track>/`. Do not edit the repository, run git commands that change state, post to GitHub or ask for user input.
- Never change a step's JSON. Save it as returned. Your only own outputs are `candidates.json`, the finalize object and `incomplete.txt`.
- Launch only the review and validate steps, with `fleet_delegate` only. Use at most one fresh attempt per step for model or plan-exit recovery.
- Launch validate only after you saved an accepted review.
