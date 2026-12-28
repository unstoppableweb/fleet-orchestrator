# Worker brief template

Copy this into a scratch file, fill it in, append [worker-rules.md](worker-rules.md), and send it as the session's first message (`fleet session send <ses> - --wait < <brief-file>`). Screen the brief (`AGENTS.md`, "Screen before you post"), then attach it to the effort's board task. Delete sections that do not apply. Keep the task-specific part (everything above the worker rules) short, for example under about 8 KB: precise beats long. The worker rules add about 20 KB. Give the worker every reference it needs as text in the brief or as a file in its worktree: a link that works for you may not work for it. When a test plan is required, include the rules from [test-plan.md](test-plan.md).

```markdown
You are working in <repository>, in the git worktree that is your current directory
(branch <branch prefix>/<YYYY-MM-DD>-<description>). <One sentence on what the product is.>

## Read first
- <the repository's agent docs, for example AGENTS.md and the docs it points to>
- <the design or architecture docs for the area you touch>
- Skills to apply: <names>

## The task
<What to build or fix, in your user's terms. Quote your user if it helps.>

Structure <independent parts with parallel workers | coupled parts with one worker>. <Give the reason.>
Milestones <MVP first, then fast follow and clean up as needed>. <List only work needed for this milestone.>

## What is already known
<The diagnosis with `path:line` pointers, what was ruled out, live evidence. Do not make the
worker find it again.>

## Design decisions already made
<Constraints: compatibility, no new dependency, which approach was chosen and why.>

## Release bar (large efforts only)
<What "done" means, agreed with your user before code. List the blocking items. A later change
to this bar is a decision of your user, recorded on the task. A defect found on the integration
branch during the work is recorded as "blocks <effort>" (with a reason) or "hardening" (its own
priority), never added silently.>

## Parallel phases (phased efforts only)
<Mark which phases are independent. Independent phases start in parallel by default; name the
dependencies of the others.>

## Size
<If the first review would see more than <large-PR size> added lines (from your routing
config), split the PR first, or record why not on the task.>

## Scope
- Yours: <files or modules>.
- Not yours: <files another worker owns>. Flag issues there instead of fixing them.
- Out of scope: <adjacent problems>. Flag, do not fix.

## Tests
<What must be covered: integration against a real repository, a regression test that fails
without the fix, headless captures for UI. A new timing-sensitive test in a risky area
(concurrency, lifecycle, signals, queues) runs many times under load before merge.>
Test plan: <required | not required> (see the worker rules).
- Shared-state fixes: <state owner, readers and permitted transitions>. Specify a test that uses synchronization points to force the order. Do not use sleeps. Check that it fails before the fix and passes after it. Follow the repository's test storage rules.
- Desktop access: <none | exact task and scope that the user explicitly approved and recorded on the task>. Specify isolated headless checks separately. They use no access to the user's screen, keyboard or pointer.

## Verification (run all, read the output)
<Copy the exact commands from the repository's repo-dev skill, in order, with their traps.>
- Run every build and test in the foreground with an explicit timeout.
- Rerun a failure alone before you conclude anything.

## How to work and ship
Board identity and write scope: <assigned identity and permitted writes | none>.
If you have no assigned identity, send your results to your parent. If you cannot send, include them in your final reply.
Your user granted the following skills for this task, with this scope: <push | open a PR |
merge | stop at merge-ready>. <Keep this line only when your user gave that grant for this
task. Without it, remove the shipping skills below and ask the worker to report instead.>
- Review posting <on or off, with the permitted reports and destinations>. Merge authority <who may merge and when>.
- Gate requirements <copy the applicable rules from the orchestrator's `AGENTS.md`, section "5. Gate">.
- Review-run limits <copy the applicable rules from "The review-run limit" and the values from the orchestrator's `SETUP.md`>.
- <Loosely defined or large work only:> Implement it with the `fleet-mini-swarm` skill. You are
  the root agent in this worktree.
- Ship it with <ONE of:>
  - the `fleet-speed-run` skill <add `--no-merge` if your user does not want it merged>.
  - the `fleet-phased-speedrun` skill <add `--no-merge`>. <With --no-merge:> When the stack
    of PRs is ready and unmerged, run `fleet-merge-stacked-prs --no-merge`. It folds the stack
    into one feature PR and does not merge it.
  - <Unclear scope:> whichever of the two fits after you investigate. Choose phased only when
    the work really has sequenced, separately verifiable phases.
- Merge rule for this repository: <for example "through the merge queue with
  `gh pr merge <PR> --auto --match-head-commit <reviewed head>`" or "stop merge-ready; your
  user approves each merge">. A merge always names the reviewed or approved head.
- PRs target <integration branch>. Never push to it directly.
- Before merging, follow the repository's rule for an out-of-date branch. With a merge queue,
  merge the integration branch in only on a real conflict. Without one, if it moved and touches
  the same files, merge it in, run the affected checks, and push.
- Commits follow <the repository's commit rules>.
- Before each push or post, check commit messages, PR text, reviews, comments, docs and test names.
  Apply the receiving repository's style and public disclosure rules. Do not post secrets, personal data, or unredacted security reproduction steps publicly (copy any repo-specific screening rules from the orchestrator's AGENTS.md into this brief).
- Tell the orchestrator when your PR merges, when you are blocked, or when a decision is
  needed. The command and the notice shape are in the worker rules.

## Report back
Use the report shape in the worker rules ("Report with a verification record"). Also:
- the PR URL(s): merged, or merge-ready. For phased work, the stack in order and the folded PR;
- the review score and how each validated finding was handled;
- the review-run limit from this brief and whether the review reached it;
- anything you flagged but did not fix;
- screenshots or artifacts, with their paths.

<Then the full worker rules.>
```

## Notes

- **Review fixes.** Send the findings to the same session as a follow-up, in the same shape minus "Read first".
- **Model, effort and skills** come from your routing table (your copy of `config/routing.example.md`, "Work routing"). The mode comes from `AGENTS.md`, "Autonomy". The plugins are the project's selection, which your user sets from your copy of `config/repos.example.md`, "Conventions for all repositories". Start the worker without `--plugin`: it replaces the project's selection.
- **Research workers** get the same shape. If they change nothing, there is nothing to ship.
- **A lead session** (topology B) gets the `project-leads` skill's template instead.
- **Reviewers** get the `review-gate` skill's brief, not this one.
- **Before each launch,** check the task part for unfilled placeholders (the fleet-orchestration skill, section 3, has the command and the rule). A clean scan is not a filled brief: read the whole brief once.
