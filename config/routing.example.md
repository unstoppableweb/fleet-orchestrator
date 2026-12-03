# Routing (example)

In your private orchestrator repository (GETTING-STARTED Step 0), copy this file to `config/routing.md`, then fill each `<fill in>` cell with your user (GETTING-STARTED Step 4). [AGENTS.md](../AGENTS.md) reads it as `<config/routing.md>`.

Use only harness, model and effort names that `fleet harnesses` lists on your machine. Model names change. Check the table again when a model is retired or a new one arrives.

## Work routing

One row per size of work. "Extra skills" are skills the worker must use for that size (for example a swarm skill that splits a large task between delegates).

| Work size | Harness | Model | Effort | Extra skills |
|---|---|---|---|---|
| Small, well-defined fix | `<fill in>` | `<fill in>` | `<fill in>` | `<fill in>` |
| Quick research or lookup | `<fill in>` | `<fill in>` | `<fill in>` | `<fill in>` |
| Medium, well-defined change | `<fill in>` | `<fill in>` | `<fill in>` | `<fill in>` |
| Medium-large, loosely defined change | `<fill in>` | `<fill in>` | `<fill in>` | `<fill in>` |
| Large change | `<fill in>` | `<fill in>` | `<fill in>` | `<fill in>` |

How to choose:
- Give the small, well-defined rows a fast, cheap model at a high effort. The task is clear, so speed matters more than judgment.
- Give the loosely defined and large rows your strongest model. These rows need planning and judgment.
- Use more than one model family when you can. Then a reviewer or a proof reader can be from a different family than the author.

## Proof readers and independent reviewers

| Seat | Harness | Model | Effort | Mode |
|---|---|---|---|---|
| Proof reader for research (a different model family from the researcher) | `<fill in>` | `<fill in>` | `<fill in>` | the least mode that reaches its sources, read-only by prompt |
| Independent gate reviewer | `<fill in>` | `<fill in>` | `<fill in>` | `plan` |
| Second gate reviewer for high risk (a second model family) | `<fill in>` | `<fill in>` | `<fill in>` | `plan` |

## Review tiers

One row per risk class. "Review depth" is what runs on each PR of that class: for example a standard review (a few review tracks), a full review (all tracks of a multi-track review), and an independent gate before or after the merge (AGENTS.md, loop step 5).

| Risk class | Review depth | Example |
|---|---|---|
| Routine change | `<fill in>` | a small feature, a refactor in one module |
| Tests or docs only | `<fill in>` | a new test, a typo fix |
| Security, permissions, secrets | `<fill in>` | an auth check, a token store |
| Data deletion, migrations, store formats | `<fill in>` | a schema migration, a clean-up job |
| Process lifecycle, signals, concurrency | `<fill in>` | starting or stopping child processes, a lock |

The review-run limit (when a review stops) is in AGENTS.md, "The review-run limit". Record your values for it in `SETUP.md`.

| Setting | Value |
|---|---|
| Large-PR size: split a PR above this many added lines before its first review | `<fill in>` (example: 3,000) |

## When a harness is down

When a harness cannot run (for example its login fails, or its provider has an outage):

1. Use the fallback that you recorded below. It must keep the cost limit, the permission mode and a reviewer from a different family than the author. If no fallback fits, stop that work and ask your user.

   | Harness down | Fallback harness | Fallback model | Effort |
   |---|---|---|---|
   | `<fill in>` | `<fill in>` | `<fill in>` | `<fill in>` |

2. Say so on each affected board task and in your report to your user.
3. Go back to the normal row when the harness works again. Do not wait silently.
