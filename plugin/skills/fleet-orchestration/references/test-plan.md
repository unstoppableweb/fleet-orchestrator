# Test plans (Arrange, Act, Assert)

For larger efforts, the worker that owns the change writes a test plan in one consistent format (Arrange, Act, Assert). The plan covers the changes and the regressions in the areas they touch. For UI work, it also covers a visual and usability inspection. The plan goes on the board task. When it is testable, a separate test delegate runs it to find bugs and reports them back to the worker.

## When it applies

**Applies to larger efforts that change how an application behaves:**
- new features;
- multi-PR or phased work;
- changes that cross modules or contracts (protocol, storage, security, lifecycle);
- new or reworked UI surfaces;
- behavior refactors with a real regression risk.

**Does not apply to:**
- quick fixes and small, targeted changes (most single-file fixes);
- flaky-test fixes, copy changes, config bumps;
- docs-only or comment-only changes, and CI or build plumbing with no runtime effect.

**When in doubt:** the brief says if a test plan is required. If it does not, the worker decides by this rule and says so in its PR.

## Phased and multi-PR work

- **Intermediate PRs (each phase or stacked PR):** keep the test pass **minimal**: a short Arrange/Act/Assert list of the phase's key changes and its most direct regressions, posted on the task as one comment. A test delegate runs it only when the phase is risky on its own.
- **The end of the sequence** (the last phase, or the folded PR): write the **full plan**: every change across the stack, the regression sweep over all impacted areas, edge and failure cases, and UX inspection for UI. A test delegate runs the full sweep before the final approval or merge, and the results go on the task.

## Who does what

1. **The task agent** (the worker that owns the change) writes the plan **before it asks for merge or approval**, ideally while the PR is in review. It updates the plan when the change grows.
2. **Screen it, then post it on the board task.** Whoever posts it (the worker, its lead or the orchestrator) reads all of it first (`AGENTS.md`, "Screen before you post"). A case that describes a live security defect, gives reproduction or attack steps, or holds a secret or personal data does not go on the board or a PR: post the plan with that case replaced by a neutral line ("case C3: details held by the sensitive-report channel"), and send the full case to the sensitive-report channel through the lead or the orchestrator.
   - a short plan goes in as **a comment**;
   - a long one gets **an overview comment with the plan attached** (`board comment add <task> - --attach test-plan.md < overview.md`);
   - **a worker with no board identity** saves `test-plan.md` in its worktree (untracked) and sends the path to its lead or the orchestrator, who attaches it.
3. **If it is testable, hand it to a separate test delegate** (`fleet_delegate {worktree: "inherit"}`, in a mode that can run the tests and is not above your own), preferably from **another model family** than the author. The delegate:
   - runs every case, headless only, within the machine limits;
   - **tries to break the change:** edge cases, odd input, order and timing, errors and recovery;
   - **reports each failure to the task agent:** the case id, the steps, the expected and actual results, the evidence (logs, screenshots), the severity, and whether it is a regression. It does not change the plan, and it **does not fix code**.
4. **The task agent** fixes the bugs, runs the failed cases again, screens the results the same way, and posts a short **results comment**: pass or fail per case, the bugs found and fixed, and anything deferred (with its task).

## Format

```markdown
# Test plan: <task> <title>

**Change:** <one or two lines: what changed and where (PR, commit)>
**Environment:** <build or commit, platform, data and fixtures, headless setup>
**Impacted areas (regression scope):** <modules and flows that share code or contracts with the change>

## A. Changes introduced
### A1. <name>
- **Arrange:** <the starting state: data, config, accounts, flags, what is open>
- **Act:** <the exact steps or commands>
- **Assert:** <the observable expected results: output, state, UI, logs, and what must NOT happen>

## B. Regression (impacted areas)
### B1. <existing behavior that must still work>
- **Arrange / Act / Assert** as above

## C. Edge and failure cases
### C1. <invalid input, concurrency, interruption, permission denied, offline, large data, ...>
- **Arrange / Act / Assert**

## D. Visual and UX inspection (UI work only; headless captures)
### D1. <surface or state>
- **Arrange:** <viewport sizes, light and dark theme, data volume (empty, typical, very long names),
  states (loading, empty, error, disabled, focus, hover)>
- **Act:** <navigate, open, interact; capture each state>
- **Assert:**
  - no overlap, clipping, mid-word wrapping or misalignment;
  - spacing and typography that follow the project's design rules;
  - contrast;
  - keyboard reachability, a visible focus ring and Esc behavior;
  - screen-reader labels;
  - clear copy;
  - no jank or flicker;
  - consistency with similar controls elsewhere.

## Results (filled in after the run)
| Case | Result | Notes / bug |
|---|---|---|
```

**Rules for good cases:**
- **One behavior per case.** The Act is concrete and repeatable. The Assert is observable: never "works correctly".
- **Name the regression scope from the code:** callers, shared helpers, the same contract or endpoint, the same UI component. Do not list only the obvious paths.
- **Cover negatives:** what must not happen, such as data loss, extra notifications, a focus steal, or secrets in output.
- **UI work** always has D cases, captured headless. **Never open real windows.** Attach screenshots, never traces, HAR files or network logs: they record auth headers and tokens.
- **Contracts:** where the change touches a committed contract (protocol, storage, security), the plan's cases match the committed tests, and say which committed test covers each one.

## For orchestrators and leads

- Every worker brief carries this rule, through the worker rules and the brief template.
- **Before you ask your user to approve, or let a PR merge,** check that the task has its test plan and a results comment, when the brief or this rule requires a plan. Missing ones go back to the task agent.
- Bugs that the test delegate finds are fixed in the same PR when they are in scope. Otherwise they become related tasks.
