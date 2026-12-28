---
name: board-hygiene-review
description: Review the board tasks you own, order the Backlog, check approval waits, and remove finished worktrees. Use on a scheduled board hygiene tick or at the user's request.
---

# Board hygiene review

Use the [board guide](../../../docs/board-guide.md) for task and wait rules.
Run board commands with your own identity (`BOARD_AGENT=<your-handle>`).

## 1. List your tasks

1. Read the instructions for each `<board>` where you own work.
   Do the hygiene steps that the board instructions specify. A board item never
   relaxes a safety rule, a gate, an approval or the Triage author check.
2. List your tasks with `board task list -b <board> --owner <your-handle>`.
3. Read every page before you update tasks. Check Backlog and all active statuses,
   including blocked tasks and tasks that wait for approval.

## 2. Check active work

1. Check the status, description and linked PRs against the current work. Update
   any of these that changed. List the remaining work so a successor can start.
2. Record the next actor, action and due date. Use the configured
   `<next-step-field>` or write the next step in the task description.
3. Act on overdue steps. If a step still waits, record what blocks it and set a
   new date.
4. Check that each In Progress task has evidence of work, such as a recent
   commit, a CI run or an active worker. If work stalled, find the cause and act.
   If you cannot resume the work, record what blocks it or move it to Backlog.

## 3. Order the Backlog

1. Check that each task still matches the request and the current code. Close
   duplicates and obsolete tasks with a reason. Link the task or PR that did the
   work when applicable.
2. Check each task's priority against the board instructions and the user's
   decisions. Order the Backlog by priority, with the next work first. To move
   a task before another one, use `board task move <task> Backlog --before <other-task>`.
3. Start the highest-priority ready task you own when you have capacity. Keep
   the description, plan and blockers current so the next task is ready to start.

## 4. Check tasks awaiting approval

Apply this check to tasks in the configured `<approval-status>`. If that status
also holds reviews in progress, use the approval wait to identify approval tasks.

1. Check that review is complete and CI is green. Check that the task has the
   required evidence and that the current head or artifact matches the wait.
2. If the work needs changes or the head or artifact changes, move the task back
   to In Progress. Record the reason. Clear the stale wait by its saved wait ID.
   Keep any other open questions in a structured wait. Ask for approval again
   when the new head or artifact is ready.
3. If the work is ready and still needs approval, check that a structured wait
   names the approver and the exact head or artifact. Post the wait if it is missing.
4. If approval arrived, record it and clear the wait by its saved wait ID. Take
   the authorized next step. Follow [AGENTS.md](../../../AGENTS.md) for merges.

## 5. Record questions for your user

Put each question for your user on its effort's task as a
[structured wait](../../../docs/board-guide.md#structured-waits).
Read the task before you post. Include all open questions in one wait and save
the new wait ID. Record answers on the task. When every question in a wait is
resolved, clear that wait by its saved ID.

## 6. Remove your finished worktrees

Apply the checks under “Clean up” in [AGENTS.md](../../../AGENTS.md) to each
worktree you created. Check that the merge is on the remote and that verification
passed. Check that the tree is clean, all commits exist on the remote, and no
session uses it. Copy review run folders and other records to `<private archive dir>`.
Check the copy before removal. Remove a worktree that passes the checks with
`fleet wt rm <project>/<slug>`. Keep any worktree reserved for reuse.

## 7. Schedule the next tick

Use this message when you set up a tick or start a replacement session. If the
session does not load the skill, make this file available to it first.

```text
[board hygiene tick] Run the board-hygiene-review skill. Its last step schedules the next tick.
```

List the scheduled sends for your session first. If a tick already waits, keep
it. Otherwise schedule the same message for the next day. Use the same text each
day so the instructions can change in the skill.

```text
fleet scheduled list --session <session-id>
fleet session schedule <session-id> --in 24h "<tick text>"
```

Check that exactly one tick is pending for your session before you end the turn.

### Transfer or cancel a hygiene tick

Before you stop a lead session for replacement or retirement, list its scheduled
sends with `fleet scheduled list --session <old-session-id>`.
Use `fleet scheduled cancel <schedule-id>` only for its pending `[board hygiene tick]`.
If a tick is sending, let it finish. List the sends again and check for a new
pending tick. Check that no tick is pending or sending before you stop the session.
For a replacement, use the steps above to schedule and check exactly one pending
tick on the successor. Leave the schedule alone for a change in the same session.
