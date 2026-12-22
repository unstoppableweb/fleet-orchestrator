<p align="center"><img alt="fleet-orchestrator logo" src="docs/assets/fleet-orchestrator.png" width="200"></p>

# fleet-orchestrator

> **Experimental early software.** This project is under active development and is not ready for production use. Interfaces, data formats and behavior can change without notice, and a release can contain bugs that lose data. Use it at your own risk.

New here? Start with [GETTING-STARTED.md](GETTING-STARTED.md).

## What it is

fleet-orchestrator is a reference setup for an **orchestrator agent**. The orchestrator is a coding agent that plans work, writes briefs, starts worker agents, watches them, gates their work with reviews, and reports to its user. It does not write most of the product code itself.

This repository gives that agent:

- instructions: the loop it follows and the rules it keeps;
- skills: procedures for fan-out, review gates and project leads;
- templates: briefs, test plans and configuration examples;
- tools: small programs that check machine load, disk space and the health of the setup, and pause sessions.

It is a worked example. Copy it, then change it to fit your repositories, your models and your machine.

## How it relates to fleet-rs and fleet-board

- [fleet-rs](https://github.com/unstoppableweb/fleet-rs) is the engine. Its daemon runs coding agents (for example Claude Code and Codex) in git worktrees. You drive it with the `fleet` command or its MCP server.
- [fleet-board](https://github.com/unstoppableweb/fleet-board) is the board. It is an agent-first kanban board. Agents and humans use it to own tasks, ask questions and hand off work. You drive it with the `board` command.

This repository does not contain either tool. It shows one way to use them together: fleet-rs runs the agents, and fleet-board holds the record of the work.

## What is in this repository

| Path | What it is |
|---|---|
| [`README.md`](README.md) | This file |
| [`GETTING-STARTED.md`](GETTING-STARTED.md) | A one-time setup that the orchestrator agent does with its user |
| [`SETUP.example.md`](SETUP.example.md) | A template for your private setup record |
| [`AGENTS.md`](AGENTS.md) | The orchestrator's loop and rules, with placeholders for your values |
| [`config/`](config/) | Configuration templates (`*.example.md`): routing, machine limits, repositories. This tree holds templates only: keep your filled copies and other real artifacts in your own private orchestrator repository (GETTING-STARTED Step 0) |
| [`plugin/`](plugin/) | The `fleet-orchestrator` plugin: skills for fan-out, review gates, project leads, and a per-repository template |
| [`fleet-skills/`](fleet-skills/) | The `fleet-skills` worker plugin: shipping skills (speed run, phased speed run, mini swarm, stacked-PR merge, multi-track review) |
| [`fleet-git/`](fleet-git/) | The `fleet-git` worker plugin: git and pull request commands and skills that the shipping skills use |
| [`scripts/link-skills.sh`](scripts/link-skills.sh) | Links the plugin's skills into `.claude/skills/` and `.agents/skills/`; it never follows a symlinked source |
| [`scripts/tests/`](scripts/tests/) | Tests for `link-skills.sh` and for the public `.gitignore` (`bash scripts/tests/<name>.sh`) |
| [`docs/`](docs/) | Background notes, board practice and general lessons |
| [`docs/multi-device-ssh.md`](docs/multi-device-ssh.md) | How to use a central board from another machine over SSH |
| [`queue/`](queue/) | Briefed work that waits for machine room, with one invented example |
| [`runs/`](runs/) | Scratch folder; git ignores everything except its README |
| [`docs/sync.md`](docs/sync.md) | How the maintainers export changes into this repository |
| [`docs/known-limitations.md`](docs/known-limitations.md) | Known limits of this reference, with safe defaults and workarounds |
| [`tools/`](tools/) | Helper tools: [`heavy-gate/`](tools/heavy-gate/) (machine-load and heavy-job check), [`fleet-hold/`](tools/fleet-hold/) (pause a set of sessions), [`disk-usage/`](tools/disk-usage/) (free-space check and scans), [`supervisor/`](tools/supervisor/) (health monitor) |
| [`docs/assets/`](docs/assets/) | The logo |
| [`LICENSE`](LICENSE) | The MIT license |
| [`SECURITY.md`](SECURITY.md) | How to report a security problem |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | How to contribute |

## How we keep it current

The maintainers use a fuller version of this setup every day. From time to time, with no fixed schedule, they export the changes that are useful to others into this repository. They remove the parts that are specific to one team, one machine or one project. [`docs/sync.md`](docs/sync.md) describes the process.

Because of this, a file here can change without a pull request in this repository. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. See [LICENSE](LICENSE).
