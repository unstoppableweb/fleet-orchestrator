# fleet-rs, in brief

This page tells an orchestrator agent what fleet-rs is and how it behaves, so you can predict it. It is an orientation, not a command reference. For exact commands and flags, read the public skills in fleet-rs: [`fleet-cli`](https://github.com/unstoppableweb/fleet-rs/blob/main/skills/fleet-cli/SKILL.md) and [`fleet-mcp`](https://github.com/unstoppableweb/fleet-rs/blob/main/skills/fleet-mcp/SKILL.md). The design contract is `docs/ARCHITECTURE.md` in the fleet-rs repository.

> fleet-rs changes fast. If this page and `fleet --help` do not agree, trust `--help` and the skills. The "Unconfirmed" section at the end lists what this page could not check.

## What it is

fleet-rs is a **meta-harness**. It does not replace coding agents such as Claude Code, Codex or Agent Client Protocol (ACP) agents. It runs them side by side, each in a git worktree, and lets them start other agents (delegation), also across providers.

- **One daemon (`fleetd`) per data root.** The data root is `$FLEET_HOME`. The default is `~/.fleet`. Never write into it by hand (see [AGENTS.md](../AGENTS.md), "Rules that are not negotiable").
- **Thin clients.** The `fleet` command, the desktop app and the MCP server (`fleet serve mcp`) all talk to the same daemon. A session that you start from the CLI also shows in the app, and the other way round.
- **Agents outlive clients.** Close the app or the terminal, and the agents keep working.
- **Version checks.** `fleet status` warns when the running daemon is older than the CLI. A stale daemon looks like a bug: check this before you debug a missing feature. `fleet daemon restart` interrupts running turns. Sessions that can resume are parked, and the next message starts a new turn.

## The domain

```text
project      a repository that fleet knows (fleet keeps its own bare mirror)
 └ worktree  a git checkout of it: "owned" (fleet created it) or "attached" (the user's own checkout)
    └ session   one agent conversation = one tab: harness, model, effort, permission mode, state
       └ delegates   child sessions that a session started with its fleet_delegate tool
```

- **Ids are typed strings:** `prj_…`, `wt_…`, `ses_…`, `req_…` (an approval request). A session is always named by its full id. Copy ids from `--json` output, never from a cut table.
- **Owned and attached worktrees.** fleet creates, recycles and removes owned worktrees. It never moves, rewrites or deletes an attached checkout.
- **Register a project from its remote URL** when agents must push and open PRs. A project added from a local path can give its worktrees a local `origin`. See the `fleet-cli` skill, "Projects".

## Sessions

**States:** `starting`, `idle`, `running`, `awaiting-approval`, `parked`, `stopped`, `failed`.

| State | What it means for you |
|---|---|
| `idle` | Between turns. It does **not** mean the last turn worked: a failed or interrupted turn also ends `idle`. Read the last-turn outcome (`fleet session show`, or the LAST TURN column of `fleet session list`) |
| `idle+bg` | The agent waits on background work of its own (a shell job or a subagent). It is not finished. Only some harnesses report this |
| `running` | A turn runs. A plain `send` to it is refused, not queued. Steer it, or send with `--steer` |
| `awaiting-approval` | It waits for a permission prompt or a question. Nothing moves until someone answers |
| `parked` | Its process is released. The next send resumes it |
| `stopped` | Its agent ended. A send or `fleet session resume` brings it back when the harness can resume |

**Permission modes:** `ask` (the default), `accept-edits`, `plan`, `full-access`.
- fleet never raises a session's mode by itself. An authorized explicit change (`fleet session set --mode`, see `fleet-cli`) can raise it, and can restart the session.
- A delegate never has a higher mode than its parent.
- An agent can answer another session's permission request only from `full-access`, and only for a session within its reach. Send any other request to a human.
- In `ask` or `accept-edits`, shell commands can wait for an approval that nobody gives. A session that waits with `--wait` and nobody approving waits forever.

**Lifecycle commands** (see `fleet-cli`, "Lifecycle"): `interrupt` ends the running turn; `park` frees the process and keeps the session; `stop` ends the agent; `resume` brings a stopped or parked session back with no turn sent; `fork` makes a new session from a settled one; `compact` summarizes a session's history in place to free context.

- `stop` without `--tree` leaves delegates running. `fleet session tree <session-id>` shows them.
- Parking does not stop delegates.
- An idle session is parked by the daemon after a set time (`--idle-park-after` in `fleet daemon limits`).

## Delegation

Every live session gets session tools from the daemon: `fleet_delegate`, `fleet_delegate_output`, `fleet_delegates`, `fleet_delegate_message`, `fleet_delegate_stop`, `fleet_send_message`, `fleet_sessions` and more (the exact list is in `fleet-cli`, "Delegation"; the arguments are in the `fleet-mcp` skill).

- **Do not poll.** A delegate runs in the background. Its parent gets a completion notice. Notices travel one level up.
- **The notice can wait for the parent's turn to end.** A parent that blocks its own turn (for example on a harness's own built-in wait tool) can hold its children's notices. Look at `REPORTED` in `fleet session delegates <session-id>`.
- **Delegation is scoped to the caller's project.** `fleet_delegate {worktree: "new"}` makes a worktree of the caller's project, with a generated branch name. To put work into another repository, create a worktree and a session there with the CLI, or start a project lead there.
- **Limits** (defaults; read the real values with `fleet daemon limits`): depth 10; 64 delegates running at once per tree (more wait in a queue); 4,096 delegations per tree over its whole life; 256 live sessions daemon-wide; idle park after 15 minutes. A delegation that hits the per-tree concurrency limit or the live-session limit waits in a queue. Other limits (depth, lifetime, a full queue) refuse it with an error.
- **A long-lived lead should start its top-level workers as root sessions with the CLI,** not as delegates. Otherwise every worker and every review under it counts against one tree's lifetime limit.
- **An agent cannot loosen a limit.** From an agent session, `fleet daemon limits set` can only tighten one. Ask your user to raise a limit.

## Harnesses

`fleet harnesses` lists what this daemon can run, with models and efforts. `fleet harnesses show <harness>` shows one, with its settings.

| Harness | Notes |
|---|---|
| `claude` | Claude Code. **By default fleet starts it with no setting sources,** so it reads no `CLAUDE.md` and no project skills. Check `fleet harnesses show claude`. If `project` is off, every brief tells the worker to read `AGENTS.md` first |
| `codex` | Codex, through its app-server |
| `acp` | ACP agents, picked with `--agent <id>` |
| `fake` | A scripted echo agent. Use it to practise commands for free (`fleet-cli`, "Practising safely") |

Model names change. Treat any model name in this repository as an example.

## Plugins

A plugin is a folder with skills, commands, agents or MCP servers. `fleet plugin add <dir-or-url>` copies it into a sealed store.
- Enable plugins per project (`fleet project plugins <project> --enable <name>`) for new sessions, or per session (`fleet session new … --plugin a,b`).
- `--plugin` on a new session **replaces** the project's default list (the docs do not say that it keeps the project's disabled skills). This reference starts workers without `--plugin`, so they inherit the project's selection.
- fleet translates plugins between the Claude and Codex layouts. Codex may see a plugin's commands as commands, not skills.
- fleet ships a built-in `fleet-tools` plugin with the `fleet-cli` and `fleet-mcp` skills. It is off by default.

See `fleet-cli`, "Plugins, endpoints, import", and its reference `plugins-endpoints-import.md`.

## Worktrees and builds

- **New worktree:** `fleet wt new <project> --slug <slug> --branch <branch>`.
- **Warm reuse:** mark a finished worktree recyclable (`fleet wt recycle <project>/<slug>`), then `fleet wt new <project> --reuse --branch <branch>`. The build cache stays warm. Reuse removes untracked and ignored files that the project does not keep. See `fleet-cli`, "Reusing worktrees".
- **Groups and labels** help your user find work: `fleet wt label`, `fleet group set`, `fleet wt group`.
- **Build slots (Rust).** For a fleet-run agent, `cargo` is a fleet shim. Compiling commands take one of a few machine-wide slots and can print `fleet: waiting for a build slot` first. That is not a hang. `fleet build-slots` shows who holds the slots. The shim also sets a default job count and turns incremental builds off by default. Your user's own terminal is not affected.

## Interfaces

- **CLI:** every command takes `--json`. Add it whenever you parse output.
- **Management MCP:** `fleet serve mcp` (stdio, or `--http`). This repository registers it in [`.mcp.json`](../.mcp.json).
- **Session tools:** injected into every fleet-run session (see "Delegation").
- **Event stream:** `fleet watch --json`.
- **Messages to a session in another project:** use the CLI (`fleet session send <session-id> - --steer --if-state idle,running,parked`). The session-scoped message tool reaches only your own project. A send with `--steer` and `parked` in `--if-state` also wakes a parked session.

## Practise first

Use a throwaway data root, and the `fake` harness, before you drive real agents:

Run it in a subshell, so the throwaway root never leaks into your shell. It stops at the first error:

```bash
(
  set -euo pipefail
  root=$(mktemp -d /tmp/fl.XXXX)                 # keep the path short: the socket path has a length limit
  case "$root" in /tmp/fl.*) [ -d "$root" ] && [ -z "$(ls -A "$root")" ] ;; *) false ;; esac
  export FLEET_HOME=$root
  echo "FLEET_HOME=$FLEET_HOME"
  fleet project add "$PWD" --name scratch       # a local repository; fleet does not change it
  fleet wt new scratch --slug t1
  fleet session new --harness fake --worktree scratch/t1 --prompt "hello" --wait
)
```

Then give your user the `FLEET_HOME` path that it printed. `fleet daemon stop` is for the person only: your user stops that daemon with the same `FLEET_HOME`.

## Unconfirmed

These are not checked against the public skills. Run `fleet --help` before you rely on them.
- Which platforms are supported, and how well.
- How the desktop app shows status, groups and pins.
