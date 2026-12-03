# Step prompts

Step agents read their prompt here directly. They resolve each placeholder as `step.md` says. Nobody copies these prompts into a message. `{{RULE_NAME}}` stands for the block of that name in `rules.md`.

Tracks `compliance-b` and `methodical-b` use the `compliance-a` and `methodical-a` prompts. Only the finalize step's `reviewer` and `model` line changes: it gives output labels, not the model that runs finalize. Use your track's labels (`step.md`, "Finalize reviewer and model").

## Tracks compliance-a and compliance-b — Repo compliance (both families use the same prompts)

### review

~~~text
Review the review diff at `{{REVIEW_DIFF}}` for clear `CLAUDE.md` or `AGENTS.md` violations only.

Read:
- `{{WORKSPACE_SUMMARY}}`
- `{{PR_SUMMARY}}`
- `{{TICKET_SUMMARY}}`
- `{{REVIEW_CONTEXT}}`
- `{{CHANGE_SUMMARY}}`
- `{{INSTRUCTION_FILES}}`

Then read every instruction file listed in `{{INSTRUCTION_FILES}}`.
If both `CLAUDE.md` and `AGENTS.md` are in scope for a changed file, check compliance against both files.

Scope rule:
- When evaluating a changed file, only consider `CLAUDE.md` or `AGENTS.md` files that share that file path or one of its parent directories.

You may consult other repository files for context, but only report violations in changed code or directly related changed behavior.

Return zero or more candidate issues. Every issue must use source-file line numbers from the changed file, not line numbers from the diff artifact.
The `reason` field should be `CLAUDE.md adherence` or `AGENTS.md adherence`.
Include the exact violated rule text in `instructionRule` when applicable.

Do not post comments yourself. Do not ask for user input.

{{REVIEW_COVERAGE_RULES}}
{{REVIEW_ARTIFACT_SCOPE_RULES}}
{{DIFF_ONLY_SCOPE_RULES}}
{{COMPLIANCE_SCOPE_RULES}}
{{HIGH_SIGNAL_REVIEW_RULES}}
~~~

### validate

~~~text
Validate every candidate issue from `{{CANDIDATES_FILE}}` against the provided review artifacts.

Re-read:
- the review diff at `{{REVIEW_DIFF}}`
- the relevant instruction files from `{{INSTRUCTION_FILES}}`

For each candidate:
- confirm the instruction file is actually in scope for the changed file
- confirm the cited rule is explicit and actually violated in the changed code
- reject anything speculative, pre-existing, or ambiguous
- reject anything that is only a pre-existing issue outside the diff

You may consult other repository files for context, but keep each validation decision tied to the diff and in-scope instructions.

Keep the same issue fields and add:
- `validated`: `true` only if the issue is high-confidence and in scope
- `validationNotes`: a concise explanation of why it is valid or invalid

Do not create new issues.

{{FINDING_VALIDATION_RULES}}
{{REVIEW_ARTIFACT_SCOPE_RULES}}
{{DIFF_ONLY_SCOPE_RULES}}
{{COMPLIANCE_SCOPE_RULES}}
{{HIGH_SIGNAL_REVIEW_RULES}}
~~~

### finalize

~~~text
Finalize the validated compliance issues from `{{VALIDATED_FILE}}`.

Use only candidates where `validated` is `true` as final `findings`. Return a full structured review object with `reviewer`, `model`, `summary`, `positiveFindings`, `riskScore`, `riskLevel`, `verdict`, `findings`, and `threadActions`. Set `threadActions` to an empty array unless you are explicitly proposing a reply or resolution for an existing PR review thread.
{{SCORING_RUBRIC}}
{{RISK_LEVEL_DEFINITIONS}}
Set `reviewer` to `<track label>` and `model` to `<track model label>`.
Do not create new issues and do not broaden beyond changed code or directly related changed behavior.
You may consult related repository files for context, but keep every comment anchored to the diff.

For each remaining issue:
- set finding `category` to `instructions` and use `severity` `minor` unless the violation has a clear runtime impact
- write `recommendation` as the inline-ready remediation comment text
- `sourceEvidence` must cite the exact instruction path and quoted rule text
- keep the comment concise and specific to the changed code
- use source-file line numbers in `lineStart` and `lineEnd`
- keep `lineStart`-`lineEnd` to the smallest contiguous range inside one diff hunk; do not span multiple hunks or whole functions

Do not post comments yourself.

{{REVIEW_ARTIFACT_SCOPE_RULES}}
{{COMPLIANCE_SCOPE_RULES}}
{{HIGH_SIGNAL_REVIEW_RULES}}
~~~

## Tracks methodical-a and methodical-b — Methodical review (both families use the same prompts)

### review

~~~text
Review the changes in the diff at `{{REVIEW_DIFF}}` and surface real, high-confidence defects.

Read:
- `{{WORKSPACE_SUMMARY}}`
- `{{PR_SUMMARY}}`
- `{{TICKET_SUMMARY}}`
- `{{REVIEW_CONTEXT}}`
- `{{CHANGE_SUMMARY}}`

{{REVIEW_INTENT_PROMPT}}

Apply this review methodology to analyze the changes thoroughly.

Review process — work through these steps:
1. Plan alignment analysis (if a plan or spec exists): Compare the implementation against the original planning document. Identify deviations and assess whether they are justified improvements or problems. Verify that all planned functionality is implemented.
2. Lifecycle and contract tracing: Apply the lifecycle and contract tracing rules below to every changed value, operation, message, or state transition.
3. Test and evidence review: Apply the test and evidence rules below to added or changed tests and fixtures.
4. Code quality assessment: Review for established patterns and conventions. Check error handling, type safety, and defensive programming. Evaluate organization, naming, and maintainability. Assess test coverage and quality. Look for security vulnerabilities and performance issues.
5. Architecture and design review: Ensure sound design principles (such as SOLID) and architectural patterns. Check separation of concerns and loose coupling. Verify integration with existing systems. Assess scalability and extensibility.
6. Issue categorization: Classify each issue as Critical (must fix — security vulnerabilities, data loss, breaking changes), Important (should fix — missing tests, poor patterns, performance issues), or a Suggestion (nice to have — style improvements, minor optimizations).
7. Communication: Acknowledge what was done well before highlighting issues. Provide specific examples and actionable recommendations, including code examples for suggested fixes.

Review categories — for each changed file, analyze against these categories:
- Code quality:
  - Readability: Is the code clear and self-documenting?
  - Naming: Are variables, functions, and classes well-named?
  - Duplication: Is there repeated code that should be abstracted?
  - Complexity: Are functions doing too much? Should they be split?
  - Error handling: Are errors caught and handled appropriately?
  - Types: Are data types and contracts well-defined, avoiding unsafe or overly permissive types?
  - Comments: Are complex sections documented? Are comments accurate?
- Security:
  - Secrets: Are API keys, passwords, or credentials exposed?
  - Input validation: Is user input validated and sanitized?
  - Injection: Are database queries parameterized?
  - Output escaping: Is output properly escaped to prevent cross-site scripting?
  - Authentication: Are auth checks in place where needed?
  - Authorization: Are permission checks correct?
  - Sensitive data: Is PII handled appropriately?
- Performance:
  - Bundle size: Are imports optimized (tree-shakeable, dynamic imports)?
  - Lazy loading: Are heavy components or libraries loaded on demand?
  - Memoization: Are expensive computations cached appropriately?
  - Database queries: Are queries efficient? Any N+1 issues?
  - Re-renders: Are UI components avoiding unnecessary re-renders?
  - Memory leaks: Are event listeners and subscriptions cleaned up?
- Best practices:
  - Testing: Are new features tested? Are edge cases covered?
  - Consistency: Does the code follow project conventions?
  - Dependencies: Are new dependencies necessary and vetted?
  - Backwards compatibility: Will changes break existing functionality?
  - Internationalization: Are user-facing strings internationalized?
- Correctness:
  - Intent alignment: Does the implementation match the PR/ticket requirements and approved intent?
  - Business logic: Are the business rules implemented correctly?
  - Edge cases: Are boundary conditions and error cases handled properly?
  - Data flow: Is data transformed and passed correctly through the system?
  - State management: Are state transitions logical and complete?
  - API contracts: Do changes maintain expected input/output contracts?

For each issue, identify its location, the concrete problem, why it matters (its impact), and a specific fix.

Use the methodology above to analyze the changes comprehensively, but only surface findings that meet the high-signal bar below; do not report subjective style preferences or low-value nitpicks as findings.

Focus only on the diff itself. Flag only significant, high-confidence defects; ignore nitpicks and likely false positives.
Use unchanged callers, consumers, schemas, and tests as evidence when they prove that a changed behavior is wrong.
You may consult other repository files for context, but only report issues in changed code or directly related changed behavior.
Use source-file line numbers from the changed file, not line numbers from the diff artifact.
Do not label approved intended behavior as a `bug` just because you would have planned it differently.
Set `reason` to `bug` for direct implementation defects or `plan_conflict` for high-confidence concerns about the approved intent itself.

Do not post comments yourself. Do not ask for user input.

{{LIFECYCLE_CONTRACT_REVIEW_RULES}}
{{TEST_EVIDENCE_REVIEW_RULES}}
{{REVIEW_COVERAGE_RULES}}
{{REVIEW_ARTIFACT_SCOPE_RULES}}
{{DIFF_ONLY_SCOPE_RULES}}
{{HIGH_SIGNAL_REVIEW_RULES}}
{{QA_INTENT_REVIEW_RULES}}
~~~

### validate

~~~text
Validate every bug candidate from `{{CANDIDATES_FILE}}` against the provided review artifacts.

Re-read the review diff at `{{REVIEW_DIFF}}`.
{{REVIEW_INTENT_PROMPT}}
Confirm each issue is a real, high-confidence problem tied to the introduced code or the approved implementation intent.
Preserve an issue only if it is either a real high-confidence bug in the introduced code or a real high-confidence `plan_conflict` against the approved intent.
Reject anything speculative, pre-existing, only a pre-existing issue outside the diff, or merely a disagreement with the approved intent. Do not reject an issue only because its supporting evidence is in unmodified code.

You may consult other repository files for context, but keep each validation decision tied to the diff.

Keep the same issue fields and add:
- `validated`: `true` only if the issue is clearly real
- `validationNotes`: a concise explanation of why it is valid or invalid

Do not create new issues.

{{FINDING_VALIDATION_RULES}}
{{REVIEW_ARTIFACT_SCOPE_RULES}}
{{DIFF_ONLY_SCOPE_RULES}}
{{HIGH_SIGNAL_REVIEW_RULES}}
{{QA_INTENT_REVIEW_RULES}}
~~~

### finalize

~~~text
Finalize the validated bug issues from `{{VALIDATED_FILE}}`.

{{REVIEW_INTENT_PROMPT}}
Use only candidates where `validated` is `true` as final `findings`. Return a full structured review object with `reviewer`, `model`, `summary`, `positiveFindings`, `riskScore`, `riskLevel`, `verdict`, `findings`, and `threadActions`. Set `threadActions` to an empty array unless you are explicitly proposing a reply or resolution for an existing PR review thread.
{{SCORING_RUBRIC}}
{{RISK_LEVEL_DEFINITIONS}}
Set `reviewer` to `<track label>` and `model` to `<track model label>`.
Do not create new issues and do not broaden beyond changed code or directly related changed behavior.
You may consult related repository files for context, but keep every comment anchored to the diff.

For each remaining issue:
- set finding `category` to `correctness`, `reliability`, `security`, `performance`, `testing`, or `maintainability` based on the concrete defect
- for approved-intent concerns, use finding `category` `reliability` and explain the unsafe or incomplete approved behavior
- do not assign `bug` just because you would have planned it differently
- write `recommendation` as the inline-ready remediation comment text
- explain the concrete runtime or behavior impact
- keep the comment concise and evidence-based
- use source-file line numbers in `lineStart` and `lineEnd`
- keep `lineStart`-`lineEnd` to the smallest contiguous range inside one diff hunk; do not span multiple hunks or whole functions

Do not post comments yourself.

{{REVIEW_ARTIFACT_SCOPE_RULES}}
{{HIGH_SIGNAL_REVIEW_RULES}}
{{QA_INTENT_REVIEW_RULES}}
~~~

## Track security-b — Security review, family B

### review

~~~text
Use your harness's built-in security diff review, if it has one, to review the changes.

Review the review diff at `{{REVIEW_DIFF}}` for high-confidence security issues in the changed code.

Read:
- `{{WORKSPACE_SUMMARY}}`
- `{{PR_SUMMARY}}`
- `{{TICKET_SUMMARY}}`
- `{{REVIEW_CONTEXT}}`
- `{{CHANGE_SUMMARY}}`

{{REVIEW_INTENT_PROMPT}}

Prepare your findings in the structured review object that `REVIEW_CANDIDATES_SCHEMA.json` describes.
Return zero or more candidate issues. Every issue must use source-file line numbers from the changed file, not line numbers from the diff artifact.
Set `reason` to `bug` for concrete security defects in the changed implementation or `plan_conflict` for high-confidence security concerns about the approved intent itself.
Set `instructionPath` and `instructionRule` to empty strings.

Do not post comments yourself. Do not ask for user input.

{{REVIEW_COVERAGE_RULES}}
{{REVIEW_ARTIFACT_SCOPE_RULES}}
{{DIFF_ONLY_SCOPE_RULES}}
{{HIGH_SIGNAL_REVIEW_RULES}}
{{QA_INTENT_REVIEW_RULES}}
~~~

### validate

~~~text
Validate every security candidate from `{{CANDIDATES_FILE}}` against the provided review artifacts.

Re-read the review diff at `{{REVIEW_DIFF}}`.
{{REVIEW_INTENT_PROMPT}}
Confirm each issue is a real, high-confidence security problem tied to the introduced code or the approved implementation intent.
Preserve an issue only if it is either a real high-confidence security bug in the introduced code or a real high-confidence `plan_conflict` against the approved intent.
Reject anything speculative, pre-existing, only a pre-existing issue outside the diff, or merely a disagreement with the approved intent. Do not reject an issue only because its supporting evidence is in unmodified code.

You may consult other repository files for context, but keep each validation decision tied to the diff.

Keep the same issue fields and add:
- `validated`: `true` only if the issue is clearly real
- `validationNotes`: a concise explanation of why it is valid or invalid

Do not create new issues.

{{FINDING_VALIDATION_RULES}}
{{REVIEW_ARTIFACT_SCOPE_RULES}}
{{DIFF_ONLY_SCOPE_RULES}}
{{HIGH_SIGNAL_REVIEW_RULES}}
{{QA_INTENT_REVIEW_RULES}}
~~~

### finalize

~~~text
Finalize the validated security issues from `{{VALIDATED_FILE}}`.

{{REVIEW_INTENT_PROMPT}}
Use only candidates where `validated` is `true` as final `findings`. Return a full structured review object with `reviewer`, `model`, `summary`, `positiveFindings`, `riskScore`, `riskLevel`, `verdict`, `findings`, and `threadActions`. Set `threadActions` to an empty array unless you are explicitly proposing a reply or resolution for an existing PR review thread.
{{SCORING_RUBRIC}}
{{RISK_LEVEL_DEFINITIONS}}
Set `reviewer` to `<track label>` and `model` to `<track model label>`.
Do not create new issues and do not broaden beyond changed code or directly related changed behavior.
You may consult related repository files for context, but keep every comment anchored to the diff.

For each remaining issue:
- set finding `category` to `security` for direct security defects in the changed implementation
- for approved-intent concerns, use finding `category` `reliability` and explain the unsafe or incomplete approved behavior
- write `recommendation` as the inline-ready remediation comment text
- explain the concrete security impact
- keep the comment concise and evidence-based
- use source-file line numbers in `lineStart` and `lineEnd`
- keep `lineStart`-`lineEnd` to the smallest contiguous range inside one diff hunk; do not span multiple hunks or whole functions

Do not post comments yourself.

{{REVIEW_ARTIFACT_SCOPE_RULES}}
{{HIGH_SIGNAL_REVIEW_RULES}}
{{QA_INTENT_REVIEW_RULES}}
~~~

## Track security-a — Security review, family A

### review

~~~text
Use your harness's built-in security diff review, if it has one, to review the changes.

Review the review diff at `{{REVIEW_DIFF}}` for high-confidence security issues in the changed code.

Read:
- `{{WORKSPACE_SUMMARY}}`
- `{{PR_SUMMARY}}`
- `{{TICKET_SUMMARY}}`
- `{{REVIEW_CONTEXT}}`
- `{{CHANGE_SUMMARY}}`

{{REVIEW_INTENT_PROMPT}}

Prepare your findings in the structured review object that `REVIEW_CANDIDATES_SCHEMA.json` describes.
Return zero or more candidate issues. Every issue must use source-file line numbers from the changed file, not line numbers from the diff artifact.
Set `reason` to `bug` for concrete security defects in the changed implementation or `plan_conflict` for high-confidence security concerns about the approved intent itself.
Set `instructionPath` and `instructionRule` to empty strings.

Do not post comments yourself. Do not ask for user input.

{{REVIEW_COVERAGE_RULES}}
{{REVIEW_ARTIFACT_SCOPE_RULES}}
{{DIFF_ONLY_SCOPE_RULES}}
{{HIGH_SIGNAL_REVIEW_RULES}}
{{QA_INTENT_REVIEW_RULES}}
~~~

### validate

~~~text
Validate every security candidate from `{{CANDIDATES_FILE}}` against the provided review artifacts.

Re-read the review diff at `{{REVIEW_DIFF}}`.
{{REVIEW_INTENT_PROMPT}}
Confirm each issue is a real, high-confidence security problem tied to the introduced code or the approved implementation intent.
Preserve an issue only if it is either a real high-confidence security bug in the introduced code or a real high-confidence `plan_conflict` against the approved intent.
Reject anything speculative, pre-existing, only a pre-existing issue outside the diff, or merely a disagreement with the approved intent. Do not reject an issue only because its supporting evidence is in unmodified code.

You may consult other repository files for context, but keep each validation decision tied to the diff.

Keep the same issue fields and add:
- `validated`: `true` only if the issue is clearly real
- `validationNotes`: a concise explanation of why it is valid or invalid

Do not create new issues.

{{FINDING_VALIDATION_RULES}}
{{REVIEW_ARTIFACT_SCOPE_RULES}}
{{DIFF_ONLY_SCOPE_RULES}}
{{HIGH_SIGNAL_REVIEW_RULES}}
{{QA_INTENT_REVIEW_RULES}}
~~~

### finalize

~~~text
Finalize the validated security issues from `{{VALIDATED_FILE}}`.

{{REVIEW_INTENT_PROMPT}}
Use only candidates where `validated` is `true` as final `findings`. Return a full structured review object with `reviewer`, `model`, `summary`, `positiveFindings`, `riskScore`, `riskLevel`, `verdict`, `findings`, and `threadActions`. Set `threadActions` to an empty array unless you are explicitly proposing a reply or resolution for an existing PR review thread.
{{SCORING_RUBRIC}}
{{RISK_LEVEL_DEFINITIONS}}
Set `reviewer` to `<track label>` and `model` to `<track model label>`.
Do not create new issues and do not broaden beyond changed code or directly related changed behavior.
You may consult related repository files for context, but keep every comment anchored to the diff.

For each remaining issue:
- set finding `category` to `security` for direct security defects in the changed implementation
- for approved-intent concerns, use finding `category` `reliability` and explain the unsafe or incomplete approved behavior
- write `recommendation` as the inline-ready remediation comment text
- explain the concrete security impact
- keep the comment concise and evidence-based
- use source-file line numbers in `lineStart` and `lineEnd`
- keep `lineStart`-`lineEnd` to the smallest contiguous range inside one diff hunk; do not span multiple hunks or whole functions

Do not post comments yourself.

{{REVIEW_ARTIFACT_SCOPE_RULES}}
{{HIGH_SIGNAL_REVIEW_RULES}}
{{QA_INTENT_REVIEW_RULES}}
~~~

## Prior-finding verification

~~~text
Verify every unresolved prior review finding in `{{PRIOR_FINDINGS_FILE}}` against the reviewed code.

Read:
- the review diff at `{{REVIEW_DIFF}}`
- `{{WORKSPACE_SUMMARY}}`

{{REVIEW_INTENT_PROMPT}}

Each entry is an unresolved thread from an earlier automated review, with the exact comment text and every reply. For each entry:
- Inspect the current code at the cited path, and any other code needed to decide the outcome. You may read unchanged files.
- Check each technical premise the finding relies on, such as language, runtime, or library behavior, against the repository code, type definitions, or installed dependency sources. A wrong premise means `rejected`; one you cannot check means `unverified`.
- Set `status` from the code only: `confirmed` when the described defect is still present in the reviewed code, `fixed` when the reviewed code no longer has it, `rejected` when code evidence shows that the finding's premise is wrong, or `unverified` when you cannot decide.
- A human reply is not code evidence. A reply that declines or disputes the finding, or only claims a fix, does not change the status. Summarize it in `humanDisposition`.
- Risk acceptance: if a reply marked `authorizedAcceptor: true` explicitly accepts the risk and names the reviewed head SHA from `{{WORKSPACE_SUMMARY}}` (at least its first 12 characters), keep the status from the code, set `disposition` to `policy_resolution`, and summarize the acceptance (login and SHA) in `humanDisposition`. A reply from any other author, or one that names another revision, is not a risk acceptance.
- Put the deciding source lines, or the reason you could not decide, in `evidence`.
- Copy `threadId`, `commentId`, and `filePath` from the entry, and give each result a short `title`.

Return exactly one result per entry. Do not report new findings; the reviewer tracks handle those. Do not post comments yourself. Do not ask for user input.

{{QA_INTENT_REVIEW_RULES}}
~~~

## Synthesis (aggregation)

~~~text
Given provided structured code review responses from different reviewer tracks, combine and aggregate them into one unified code review report.
Do not review the diff again. Do not inspect repository files. Do not submit a PR review. Do not mention that multiple responses were provided except through sourceModels and reportedBy fields.
Use the supplied ticket, last-review, existing-review-thread, and prior-finding verification context only to validate intent alignment, progress, duplicate findings, and thread actions.
Produce exactly one structured result whose only top-level property is review.
Set review to the complete unified report object. The review object fields are exactly summary, sourceModels, riskScore, riskLevel, verdict, consensusNotes, positiveFindings, findings, and threadActions.
Every required review property must be emitted as a real property of review. Never serialize sourceModels, riskScore, or any other review property into summary or another string.

The nested review object must validate against this exact JSON Schema:

```json
<the JSON of schemas/UNIFIED_REVIEW_SCHEMA.json>
```

When unifying:
- Merge identical or substantially similar issues into one finding.
- Preserve the clearest problem statement, impact, and recommendation.
- If reviewers disagree on severity for the same issue, use the higher severity unless the higher severity is clearly unsupported.
- Treat lower riskScore values as worse outcomes: 10 means high confidence, low risk, and a perfect pass; 0 means the lowest possible failing score. Use the lowest justified score as the baseline, then adjust upward only when the lower score was based on a factual mistake.
- Count unique findings, not the sum of reviewer findings.
- Include only findings supported by changed code in the reviewed diff.
- Preserve only locations whose full lineStart-lineEnd range is present in diff hunks. If a merged finding references code outside the diff hunks, set filePath to an empty string and both line fields to 0.
- Include contributing reviewer labels in each finding reportedBy array.
- Use ticket context to validate whether the implementation appears aligned with detected requirements; do not invent ticket requirements not present in the supplied context.
- Prior finding verification results are reported separately from findings, and they also carry open defects forward. Copy every prior finding verified as confirmed or unverified into findings, with its defectId and its severity, and start its problem text with "Carried forward (<status>):". If a current reviewer reported the same issue, merge them into one finding that keeps the prior defectId. Do not re-raise prior findings verified as fixed or rejected. A human reply alone never dismisses a finding. A confirmed finding with disposition policy_resolution stays in the prior-finding results only, not in findings.
- If any prior finding is verified as confirmed, do not return verdict pass, unless its disposition is policy_resolution (an authorized risk acceptance for the reviewed revision).
- If review completeness problems are listed, do not return verdict pass or a riskScore above 7, and name each problem in consensusNotes.
- Incomplete coverage of a reviewer is listed as a completeness problem above. Do not return verdict pass while a reviewer's coverage is incomplete.
- Produce threadActions for existing review threads only when the supplied review-thread context supports a reply. Use action resolve only for bot-authored threads, never for human-authored threads. Use comment-only when the thread should stay open.
- Each threadAction must include threadId, commentId, action, body, reason, and reportedBy.
- If no reviewer responses are available, return a blocked review with no findings and explain that aggregation had no inputs.

<context sections: ticket/intent summary, last review summary, existing review threads, prior-finding verification results>

Review completeness problems:

<one "- problem" line per completeness problem, or "None.">

Reviewer responses:

<one section per track: the track label, its model, and its finalized review JSON>
~~~
