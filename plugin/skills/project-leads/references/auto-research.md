# Auto research: a project lead for measured optimization

An **auto research** lead is a project lead for open-ended optimization work: speed, memory, cost or size. Inside a total budget and an end condition that your user sets (section 5), it runs a loop of measured experiments: it proposes a change, has a delegate try it under a fixed measurement, keeps the change only if the measured result improves without harm, logs every result, and repeats. When a line of kept work is ready, it proposes a merge-ready PR with its evidence.

The lead drives the work through delegates, like every project lead. It does not edit product code itself.

## 1. The source method

The pattern comes from [karpathy/autoresearch](https://github.com/karpathy/autoresearch). Its rules, from that repository's `README.md` and `program.md`, are background only: they describe the source, not what a lead in fleet may do. Section 2 and the brief set that, and the budget and the end condition always apply.

- **One editable surface.** The agent edits one file. The data, the evaluation and the constants are read-only, so the agent cannot change how it is scored.
- **A human-written program.** The human does not edit code. The human writes the agent's instructions, and the agent follows them.
- **A fixed budget per experiment.** Every run gets the same wall-clock budget, so runs are comparable whatever the change. A run past the cap is a failure.
- **One ground-truth metric,** computed by the fixed evaluation code.
- **The first run is always the baseline.**
- **Keep or discard.** If the metric improved, keep the commit. If it is equal or worse, reset to where you started.
- **A results log.** One row per run, kept or not: the commit, the metric, peak memory, the status (`keep`, `discard`, `crash`), and a short description.
- **Simplicity.** All else equal, simpler is better. A tiny gain that adds hacky code is not worth it; a gain (or no loss) from deleting code is kept.
- **Crashes.** Fix a trivial cause and run again. If the idea is broken, log `crash` and move on.
- **Never stop** (in the source; a fleet lead stops at its budget or end condition). Do not pause to ask the human if you should continue. When ideas run out, think harder: read the code again, combine near-misses, try bolder ideas.

## 2. How it maps to fleet

| The source method | An auto research lead in fleet |
|---|---|
| One agent edits one file | The **lead plans and decides**; **delegates** run each experiment in their own worktrees |
| The human-written program | The lead's **program**: its brief, plus a program file it keeps with its plan (goals, metrics, budgets, the fenced areas, the current hypotheses). Your user's words in the brief always win |
| Read-only evaluation | The **measurement harness** (scenarios, drivers, budgets, comparators) is fixed *during an experiment*. The lead may improve the harness, but only as its own change: validated by itself (a repeated baseline shows the same result and noise before and after), never mixed into a candidate's experiment, and reviewed like any PR |
| A fixed time budget | A **fixed measurement recipe per experiment**: the named scenarios, the repeat count, the machine (a local headless run within the machine limits, or a matched pair on one CI runner), and a time cap |
| One metric | The **named metrics with budgets**. Set the primary metric and the minimum effect before each experiment |
| Keep if better | Use a matched baseline from the same recipe. Record the effect size and the measured noise. Mark a result inside the noise as `inconclusive`. Keep a change only if it meets the minimum effect, exceeds the noise and passes every guard. Preserve UX and behavior. Keep memory and the other metrics within their budgets. Confirm these results with one fresh run on a new sample before keeping the change |
| The results log | The **experiment ledger**: one row per run: date, worktree and commit, hypothesis, recipe, primary metric (baseline → candidate, noise), guards, status (`keep`, `discard`, `crash`, `inconclusive`), a one-line note. It is summarized on the board task |
| Simplicity | The same rule |
| Never stop | **Never idle, but yield.** The lead always has an experiment, a profile or a harness improvement in progress, but it stays within its resource share and pauses for higher-priority work when the machine is busy. It does not ask whether to continue inside its budget. It stops at the total budget or the end condition (see below) |
| The human reads the log | Each kept line becomes a **merge-ready PR with evidence** (before and after numbers, the noise, the recipe, the guards, captures where the UI changes), sent through the normal review, gate and approval rules |

## 3. The loop

1. **Profile and discover.** Profile the target with the harness. Record the largest measured costs.
2. **Fan out research.** Give read-only delegates different questions to investigate in parallel. Use the profile, the code and prior experiments as sources. For example, ask whether repeated decoding slows a file import. Ask each delegate for a hypothesis, the code to change, the metric, the expected effect, the risk and the size.
3. **Vet.** Combine the candidate lists and remove duplicates. Rank candidates by expected gain, risk and simplicity. Drop any that would change UX or behavior. Check for overlap with other areas' work first (section 4).
4. **Baseline.** Before the first experiment on a line, run the recipe on the unchanged base. Run it again when the base or the harness changes.
5. **Experiment through a delegate.** One delegate per experiment, in its own worktree and branch. It applies one change, runs the recipe, reads the metric and the guards, and reports the numbers. Small, one-idea changes only.
6. **Keep or discard** by the rule above, and log the row.
7. **Combine and simplify.** When several kept changes stack, measure them together again, and remove what no longer earns its cost.
8. **Propose.** When a line has a clear, measured gain, prepare one merge-ready PR (or a stack) with the evidence.
9. **Repeat.** When ideas run out: profile again, read the hot code again, combine near-misses, try a bolder idea, or improve the harness to see more.

## 4. Boundaries

- **Scope fence:** the brief names the focus. Findings outside it are **relayed, not worked**: the lead sends them to its parent with the evidence, and the parent decides who does them.
- **Overlap:** before an experiment touches code that another area owns or changes, the lead checks with its parent.
- **No UX or behavior change** unless your user asks for it. A performance gain that needs a UX trade-off becomes a question for your user, with options.
- **Resources:** the lead and its delegates follow the machine limits and the priority order. Long-running optimization must never starve other areas: at most one heavy job of its own at a time unless the orchestrator allows more.
- **No machine-wide pauses** for measurements without your user's word. Prefer a matched pair (baseline and candidate on the same runner) over a quiet machine.
- **Merges** follow the repository's rules: reviews, gates and approvals. The lead's PRs are not exempt.

## 5. What the brief must contain

- Your user's words, the focus, the scope fence and the priority.
- The metrics and budgets, and the measurement recipes.
- The harness rules (fixed during an experiment; improved only as separate, validated changes).
- The keep-or-discard rule, the simplicity rule and the ledger format.
- The coordination rules (parent, other areas, relays).
- The resource share and the merge rules.
- A **total budget** for the whole effort (wall-clock time, paid model runs, CI cost), an **end condition** (a target, a number of experiments with no gain, or a date), and who decides a renewal. The lead stops when any limit is reached, reports, and waits for your user's renewal decision.
- The rule to never idle and never ask whether to continue inside those limits, and to report in short notices.
