# Multi-track review: run records

This file gives the rules for cost records, candidate ids, defect records and shadow comparisons. The JSON shapes are in `../schemas/`. These records never change a review judgment or a score.

## 1. Cost records

**Live scope.** The reviewer records these slots in `WS/cost-summary.json`:

| Slot | Recorded by |
| --- | --- |
| Each track agent (this covers its finalize step, which runs in the track agent's session) | the reviewer |
| The prior-finding verification delegate | the reviewer |
| The reviewer itself | the reviewer, from the caller's data (`SKILL.md`, step 5) |

The review and validate steps are not in the live summary. After the run, `fleet_session_usage` can read their native token reports by session id (the `fleet_session_usage` tool in the public `fleet-mcp` skill of your fleet-rs version; if your version does not report a step's usage, record it as unavailable).

**Token usage.** Do not collect token counts during the run. Set `usage` to `null`, `usageSource` to `unavailable` and `usageUnavailableReason` to `token usage is not collected during review`. **Never estimate tokens** from text length.

**Structured records only.** Never write raw session data, transcripts, plans, approval payloads or provider output to disk, anywhere in the run, scratch, retry folders or archives. Extract the fields that this file names in memory, then write only those fields.

**One record per live slot** (`schemas/STEP_COST_RECORD.json`):

- `sessionId`: the session id that `fleet_delegate` returned for the launch that ran. `null` when no launch succeeded.
- `harness`, `model`, `effort`: the settings in effect after any substitution. Put a substitution in `substitution` (`"<asked> -> <used>: <error>"`).
- `attempts`: one entry for **each failed launch or invalid model attempt**, in order: `harness`, `model`, `effort`, `launchedAt`, `failedAt`, `error` (for example `invalid_request: <accepted values>`, or `INVALID` with the expected and actual settings) and `sessionId` (`null` when no session was made). `relaunches` is the number of entries.
- A slot where no launch succeeded: `outcome: "launch_failed"`, `sessionId: null`, the last attempt's harness, model and effort, and every failed launch in `attempts`.
- `launchedAt`: the UTC time just before the `fleet_delegate` call that ran. `settledAt`: the UTC time when you saw its completion notice. Get a time with `python3 -c 'import datetime; print(datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00","Z"))'`.
- `elapsedMs`: `settledAt` minus `launchedAt`. It includes queue and wait time.
- `queueMs`: the time from launch until the delegate's first turn started, when fleet shows it. Otherwise `null`.
- **Waiting (reviewer only):** `waitIntervals` is the reviewer's own waiting time, as `{from, to}` pairs, from the end of its turn to its wake. `waitMs` is the length of the **union** of the intervals (count each moment once). `childElapsedMsSum` is the sum of the delegates' `elapsedMs`. Parallel delegates overlap, so it is not wall time: never use it as `waitMs`. For track agents, set `waitMs` and `childElapsedMsSum` to `null` and leave out `waitIntervals`. The reviewer keeps its own fields as `reviewerSelf` until the caller sends its data.
- `retries`: the number of follow-up messages that you sent to it.
- `outcome`: `complete`, `incomplete` or `launch_failed`.

**Count each session once** when you sum a total.

## 2. Candidate ids

Every review candidate gets a **candidate id** that stays the same through validation, finalize and synthesis.

- **Format:** `<track>#c<n>`, where `<n>` is the candidate's position in `review.json` `issues`, from 1. Example: `security-b#c3`.
- The track agent writes `WS/<track>/candidates.json` after it saves `review.json` (`track.md`, step 2). The validate step reads it as `{{CANDIDATES_FILE}}` and copies each `candidateId`. The finalize step lists the `candidateIds` that each finding came from (`step.md`).

## 3. Defect ids and track attribution

The reviewer gives every unified finding a **defect id**, after synthesis and before rendering.

- **Format:** `R<run>-D<nn>`, where `<run>` is the run number and `<nn>` is the finding's 2-digit position. Example: `R2-D03`.
- **Reuse an earlier id** when the finding is the same defect as a prior finding (the same defect, trigger, failure and fix; the same file is not enough). The verification step copies the prior `defectId` (`step.md`).
- On each unified finding, add `defectId`, `candidateIds` (every track candidate merged into it) and `reportedByTracks` (the track ids of those candidates). `reportedBy` keeps the tracks' reviewer labels.
- Write one entry in `WS/defects.json` (`schemas/DEFECT_LEDGER.json`) for each candidate in the checked `candidates.json` (else the checked `review.json`, with ids by section 2).
- Match checked validation issues by `candidateId`. If a validation issue has no id, use `filePath`, `startLine` and `title`, only if they name one candidate.
- Set `trackOutcome` from the checked files:
  - `finding`: a checked finalize finding lists the candidate id.
  - `rejected_in_validation`: the matching validation issue has `validated: false`. Keep its `validationNotes` as the reason.
  - `dropped_in_finalize`: validation accepted it and no checked finalize finding lists its id. Use this only when each finalize finding has a nonempty `candidateIds` array with only known ids (a result with no findings counts as complete).
  - `missing_from_validation`: the checked validation output has no match.
  - `not_validated`: the track stopped before validation.
  - `null`: the evidence does not show an outcome. Give the reason: `finalize attribution incomplete` or `no checked finalize result`.
- Match each candidate id to the unified findings, and record the `defectId` when a finding lists it. If synthesis dropped a track finding, record the reason or `no reason given`. Never leave out a rejected candidate.
- **Prior-finding dispositions** (`prior-verification.json`): keep each `disposition` as given. Do not count them all as one "fixed" number.

In the report, each finding shows its defect id and its tracks: `**R2-D03** · important · reported by: methodical-b, security-b`.

## 4. Cost summary

After synthesis, the reviewer writes `WS/cost-summary.json` (`schemas/RUN_COST_SUMMARY.json`) and `WS/cost-summary.md`:

- `tier`, `tierReason`, `ruleTier`, `ruleReason` and `shadow`;
- `includesTrackSteps: false`. Include the track agents, the verification delegate and the reviewer. Leave `reviewer` as `null` until the caller sends its data. Use `steps: []` for each track: the empty array does not mean that no steps ran;
- per track and in total: usage summed by session, `elapsedMs` summed, and the counts of retries, relaunches and failed attempts. Wall time runs from the first launch to the last settlement;
- `recordsWithoutUsage`: the number of included records with `usage: null`. Keep token totals `null` when no record has token counts, and say why in `cost-summary.md`.

In `cost-summary.md`, give one row per track and one total row, and say that the totals leave out the review and validate steps. Never post it to the PR.

## 5. Shadow comparison (`shadow: yes` only)

A shadow run runs the `full` tracks. After the defect ledger, the reviewer writes `WS/shadow.json` (`schemas/SHADOW_COMPARISON.json`):

- `ruleTier` and `ruleReason`: the tier that `tiers.md` chooses for this diff, without the shadow.
- `standardTracks`: `methodical-b`, `security-b` and the custom tracks of this run.
- For each unified finding: `defectId`, `severity`, `category`, `reportedByTracks`, and `standardWouldReport` (`true` when one or more of its tracks is a standard track).
- `exclusiveTo`: for each track, the defect ids that only that track reported. With it you can measure what a smaller track set would lose.
- `lostIfStandard`: the counts by severity of findings with `standardWouldReport: false`, and their defect ids.
- `standardCost` and `fullCost`: usage and elapsed time summed over the standard track agents and over all track agents, from the live cost summary, with `includesTrackSteps: false`. Keep unknown token sums `null`.

Notes:
- The comparison does not guess a standard-tier score or verdict. It lists findings only.
- The posted report, the PR description, the score and the verdict are those of a normal full run. They never mention the shadow, the rule tier or a trial (`tiers.md`, "Shadow runs"). A shadow run never posts its comparison.
- Use `--archive-dir`, so the shadow records stay when the worktree is removed.
