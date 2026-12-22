# Setup record (example)

Copy this file to `SETUP.md`. `SETUP.md` is private. Commit it only in your private orchestrator repository.

Use [GETTING-STARTED.md](GETTING-STARTED.md). Date each answer as you record it.

## Step 0: How to use this file

| Item | Value |
|---|---|
| Setup record location | `<fill in>` |
| Orchestrator runs inside or outside fleet | `<fill in>` |
| Orchestrator permission mode | `<fill in>` |

## Step 1: Install and check fleet-rs and fleet-board

| Item | Value |
|---|---|
| fleet-rs version | `<fill in>` |
| fleet-rs install source | `<fill in>` |
| fleet-board version | `<fill in>` |
| fleet-board install source | `<fill in>` |
| Board data root (`BOARD_HOME`) | `<fill in>` |
| Board URL or socket | `<fill in>` |

## Step 2: Register your user's repositories as fleet projects

Record each project in the private copy of [the repository template](config/repos.example.md).

| Item | Value |
|---|---|
| Project source (Git URL or local checkout, per project) | `<fill in>` |

## Step 3: Create boards and agent identities in fleet-board

| Item | Value |
|---|---|
| User's board handle | `<fill in>` |
| Orchestrator's board handle | `<fill in>` |
| Board slug and display name (repeat for each board) | `<fill in>` |
| Handle to notify if delivery fails | `<fill in>` |
| Orchestrator session ID (inside fleet only) | `<fill in>` |
| Date the session ID was recorded | `<fill in>` |

## Step 4: Confirm harnesses and models, then fill the routing table

Record the routing choices in the private copy of [the routing template](config/routing.example.md).

| Item | Value |
|---|---|
| Available providers and accounts | `<fill in>` |
| Model or effort restrictions | `<fill in>` |
| Setting sources for workers (load project settings or use no setting sources) | `<fill in>` |
| Cost limit (amount and period) | `<fill in>` |

## Step 5: Set machine limits

Record the hardware, limits and date in the private copy of [the machine limits template](config/machine-limits.example.md).

## Step 6: Set the merge and review policy per repository

Record merge and review choices per repository in the private copy of [the repository template](config/repos.example.md).
The user can change the defaults in [the review-run limit](AGENTS.md#the-review-run-limit).

| Item | Value | Default |
|---|---|---|
| Score that ends the review | `<fill in>` | 8 |
| Maximum runs per pull request where the limit applies | `<fill in>` | 5 |
| More runs after a run scores 6 or 7 | `<fill in>` | 3 |
| Sensitive-report channel | `<fill in>` | |

## Step 7 (optional): Project leads and helpers

Repeat the lead rows for each lead.

| Item | Value |
|---|---|
| Lead area | `<fill in>` |
| Work outside the lead's scope | `<fill in>` |
| Lead model | `<fill in>` |
| Lead effort | `<fill in>` |
| Lead worktree | `<fill in>` |
| Lead board handle | `<fill in>` |
| Lead merge approver | `<fill in>` |
| Issues the lead must escalate | `<fill in>` |
| Helper tools to use | `<fill in>` |

## Step 8: A first small task, end to end

Write the shipping grant into the task's brief. Use the [brief template](plugin/skills/fleet-orchestration/references/brief-template.md) as a reference.
Record the approval status in the board instructions.

| Item | Value |
|---|---|
| First task | `<fill in>` |
| Worker permission mode | `<fill in>` |
| Shipping grant for the first task | `<fill in>` |
| Approval status | `<fill in>` |
| What was slow or unclear | `<fill in>` |
| What to change | `<fill in>` |

## Step 9: What to do next

| Item | Value |
|---|---|
| Last checked | `<fill in>` |
