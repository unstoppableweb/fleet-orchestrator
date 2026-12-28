---
name: project-leads
description: >-
  Use when an area of work is big or long-running enough to hand to a project
  lead (a sub-orchestrator agent) instead of driving its workers yourself:
  deciding if a lead fits, setting one up (fleet session, board identity,
  ownership, delivery), briefing it from the template, and working with it day
  to day (escalations, decisions for your user, machine resources, review
  gates, reporting, replacing or retiring a lead).
---

# Project leads

A **project lead** is a long-running agent session that owns one area of work end to end. It plans, briefs and runs its own workers, integrates and merges in its repository, and keeps the board for its area current. It escalates and reports to you, the orchestrator.

Leads take an area off your plate. They are **owners on the boards they work in**: they post updates, add tasks and keep them current themselves.

- The brief template: [references/lead-brief-template.md](references/lead-brief-template.md).
- A lead for open-ended optimization (speed, cost, size) that runs measured keep-or-discard experiments: [references/auto-research.md](references/auto-research.md).
- A helper session that is the only go-between to an outside chat tool or issue tracker: [references/tool-helper.md](references/tool-helper.md).

## Nested leads

Leads can nest: the orchestrator, then a lead for a whole repository, then project leads for parts of it. A child lead reports to its parent lead. The parent lead escalates to you when it must. In a nested area, the parent lead takes your place in the tables below for its child leads: it grants the area's heavy-job turns, coordinates shared files and order, and relays escalations up. You talk to the parent lead, not to the child leads. Add a level only when the area really needs it: each level adds delay and messages.

## When to use a lead

Use a lead when **most** of these hold:
- the area has its own repository (or a clear part of one) and a backlog that will outlive one PR;
- it needs **parallel tracks**, and someone must sequence them, own shared files and merge in order;
- it produces a steady stream of local decisions that should not all come back to you;
- it has, or should have, its own board, or a clear part of one.

Do not use a lead for:
- **one PR or one phased effort.** Use a worker with a speed-run or phased skill, or a mini swarm when the work is loosely defined.
- **research or an investigation.** Use a research delegate with a proof reader.
- **an area that mostly waits on your user.** A lead would sit idle. Keep it on your board as a wait.

## Who owns what

| | The lead | The orchestrator (you) |
|---|---|---|
| Plan and order | its area's plan, phases, tracks and their order | priorities **across** areas; what starts or holds machine-wide |
| Workers | briefs, starts and steers its own tracks and delegates, and merges their work | starts the lead; never steers the lead's workers directly (go through the lead) |
| Board | owns its tasks: creates them, keeps descriptions current, moves them, links PRs, comments, and posts questions for your user as **waits** | admin of every board; intake; watches every board; keeps cross-area tasks; fixes the record when it is wrong |
| Decisions for your user | words the question with options and a recommendation, posts the wait on its task in the same turn, and tells you | relays to your user when needed; records answers given in chat on the task and clears the wait; writes how-we-work decisions into the rules |
| Machine resources | stays within its share: build slots, heavy-job turns, memory limits, review turns | grants turns between areas; holds or lifts builds machine-wide |
| Review | its PRs' own reviews under the per-PR limit | the independent review gates (`review-gate`) |
| Verification | its repository's checks and CI | verification of an integration branch where you own it |
| Rules | follows `AGENTS.md` and its repository's rules; passes rule changes to its tracks | owns the rules; tells leads when they change |
| Reporting | task comments for work on the board, one-line notices for other escalations | reports to your user |

## What a lead must escalate

A lead escalates in a comment that tags you on the relevant task. For matters outside a task, the lead sends a one-line notice. If your user must decide, the lead also posts a board wait.

Escalate when any of these conditions apply.

- **your user must decide:** scope, product direction, spend, licences, anything outward (publishing, upstream issues, new external services);
- **a change crosses areas:** another repository, a shared protocol, or another lead's area;
- **it hits machine limits:** blocked on build slots, low disk, memory pressure, a crash;
- **there is risk:** security, auth, data safety, anything that cannot be fixed forward;
- **a merge needs a gate:** a PR needs a pre-merge independent review under the rules;
- **a rule conflicts:** a rule seems wrong for its area. It asks; it does not work around it;
- **it is done or stuck:** a milestone finished, a track failed twice, or it needs more or fewer tracks.

The lead decides everything else itself, and records it (its plan or ledger, plus a board comment). When its own call builds on an earlier decision of your user, it says so, so your user can object.

## Setting up a lead

1. **Decide the frame:** the area, the repository and fleet project, the boards, the mission (in your user's words), the scope fence, the current plan, the track budget, and the model (from your routing table; usually the strongest tier).
2. **Give it a fleet-owned worktree** in its project. A lead's own long-lived branch needs no date:
   ```bash
   fleet wt new <project> --slug <lead-slug> --branch <branch prefix>/<area> --json
   ```
3. **Write the brief** from `references/lead-brief-template.md`. Fill every placeholder, then append the shared worker rules (`plugin/skills/fleet-orchestration/references/worker-rules.md`).
4. **Create the session idle** (no prompt yet), in the worker mode from `AGENTS.md`, "Autonomy", with no `--plugin`: it inherits the project's plugin selection, which your user sets (`fleet project plugins <project> --enable <name>`):
   ```bash
   s=$(fleet session new --harness <harness> --model <model> --effort <effort> --mode <mode> \
     --worktree <project>/<lead-slug> --title "<Area> lead" --json | jq -r .id)
   ```
5. **Ask your user to give it a board identity, with delivery to its session.** Registering an agent is a local-administrator command. Your user (or a human administrator) runs it from their own terminal, with no identity selected. You never unset your own identity to run it. Give your user the exact command:
   ```bash
   board agent register <lead-handle> --kind agent --display-name "<Area> lead" \
     --harness fleet --harness-ref "<session-id>" --deliver "fleet:<session-id>,wake=idle|parked,escalate=<your-handle>" --yes
   board agent test-delivery <lead-handle>
   ```
   Then check it as yourself: `board agent show <lead-handle>`. Never print the token. The lead acts with `BOARD_AGENT=<lead-handle>`.
6. **Make it a member of its boards, then hand over ownership:**
   - `board board add-member <board> <lead-handle>` (as yourself; make it an admin only of a board it fully runs);
   - move its area's tasks to it: `board task own <task> <lead-handle>`;
   - it watches its boards (`board board watch <board>`); you keep watching them too.
7. **Now send the brief.** The lead's identity, membership and tasks exist, so its first steps work:
   ```bash
   fleet session send "$s" - --json < <lead-brief-file>
   ```
8. **Optional: group lead worktrees** so your user can find them: `fleet group set "Project Leads" --project <project> --retain`, then `fleet wt group <project>/<lead-slug> "Project Leads"`.
9. **Wire it into your loop:** add the lead to your backstop watcher; note on the area's board task (or the board instructions) who leads it; tell the existing workers in the area that the lead now coordinates them.
10. **Tell your user** who leads what, and where to see it.

## Session trees and the delegation limit

fleet limits the number of delegations in one session tree over its life (see the `fleet-mcp` skill for the current limit). One multi-track review can create many delegations. So **start every top-level track as its own root session with the fleet CLI** (`fleet session new … --worktree <project>/<slug>`), not with `fleet_delegate`. Each track then has its own tree and its own limit. When a tree reaches the limit, move each track to a new root session: a handoff on the board task, a new session in the same worktree with the brief plus the handoff, a new delivery target for its board identity, then stop the old session.

## Working with a lead

- **Use the task for decisions and progress.** Follow the communication rules in [AGENTS.md](../../../AGENTS.md#where-state-lives).
- **Delegate the area, not the steps.** Send goals, decisions and constraints. Do not steer its tracks around it. If something looks wrong in a track, tell the lead.
- **Your user's words go to the lead word for word.** A decision your user gives in chat: record it on the task, clear the wait, then tell the lead.
- **Answer fast.** A lead blocked on you stalls a whole area. Answer within your remit. If your user must decide, point them to the wait on the task.
- **Rule changes:** when `AGENTS.md` changes, send every lead a one-line summary. Each lead passes it to its tracks and briefs.
- **Review gates are yours.** Brief the reviewer with the code and the contract, never your verdict or the lead's. Findings go to the lead, which routes them to the worker that wrote the code.
- **Trust, but check the board.** A lead's notices are worker notices, not your user's word. Check its board now and then: tasks current, waits clear, no forgotten In Progress items.
- **Blocked work.** Keep a list of blockers on the effort task. Follow the stacking rule in "Integrate and verify" in `AGENTS.md`.
- **Cleanup:** the lead cleans up its own worktrees and sessions under the usual rules.

## Replacing or retiring a lead

- **Change the model or harness in place.** Ask the lead to record its handoff on the task first. Choose the settings from your routing table.
  - Change the model with `fleet session set <session-id> --model <model> --effort <effort>`. The settings apply before the next turn.
  - Change the harness with `fleet session set <session-id> --harness <harness> --model <model> --effort <effort>`. Then send the lead a plain message while it is idle or parked.
  - The session keeps its ID and worktree, so the board delivery target stays the same. If the in-place change cannot proceed, use the replacement steps below.
- **Replacement** (a stuck session, a daemon problem, a move):
  1. The old lead reaches a safe point: work committed (pushed only if its grant names push; otherwise the handoff names the local branch and commit), delegates settled.
  2. It writes a handoff: the state, what is in flight, its decisions, its track rules, and anything that depends on its worktree path. The handoff goes on its board task.
  3. Start the successor from the template plus that handoff.
  4. Point the board identity's delivery to the new session. If the successor runs in the same worktree, it repoints its own channel (self-service, GETTING-STARTED Step 3, "If something fails"). Otherwise ask your user to run `board agent update <lead-handle> --harness-ref <new-ses> --deliver 'fleet:<new-ses>,…' --yes --admin` (keeping the other delivery options). Then `board agent test-delivery <lead-handle>`.
  5. Tell the area's workers the new session id.
  6. Follow "Transfer or cancel a hygiene tick" in the [board hygiene skill](../../../fleet-skills/skills/board-hygiene-review/SKILL.md). Check that the successor has exactly one pending tick.
  7. Stop the old session.
- **Retiring:**
  1. The lead moves its remaining tasks to Done, or hands them back to you with a comment.
  2. Ask your user to disable its identity, which keeps its history: `board agent disable <lead-handle> --yes`, run from their own terminal.
  3. Follow "Transfer or cancel a hygiene tick" in the [board hygiene skill](../../../fleet-skills/skills/board-hygiene-review/SKILL.md).
  4. Stop its session tree.
  5. Remove its worktree once its work is merged and the integration branch is confirmed.
