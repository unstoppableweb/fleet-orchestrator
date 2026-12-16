# fleet-skills

Shipping skills for coding agents that [fleet-rs](https://github.com/unstoppableweb/fleet-rs) runs in git worktrees. A worker uses them to take a task from code to a reviewed, merged pull request (PR). An orchestrator names them in the worker's brief. The links to other repositories work after the repositories are public.

## What it has

| Skill | What it does |
|---|---|
| [`fleet-speed-run`](skills/fleet-speed-run/SKILL.md) | Does one task, then commits, pushes, opens the PR, reviews it with `multi-track-review`, handles comments and CI, and merges. With `--no-merge`, it stops at a merge-ready PR. |
| [`fleet-phased-speedrun`](skills/fleet-phased-speedrun/SKILL.md) | Plans a large task as release-safe phases in a planning folder of the repository, then ships each phase to a PR with `fleet-speed-run`. With `--no-merge`, it leaves a stack of merge-ready PRs. |
| [`fleet-mini-swarm`](skills/fleet-mini-swarm/SKILL.md) | Makes the worker a root agent. It plans, has a proof reader from another model family check the plan, and runs the slices through fleet's delegation tools, all in its own worktree. |
| [`fleet-merge-stacked-prs`](skills/fleet-merge-stacked-prs/SKILL.md) | Folds a stack of dependent PRs into one feature branch with merge commits, and opens one PR to the original base. With `--no-merge`, it leaves that PR open. |
| `multi-track-review` | Reviews a PR with several independent tracks and posts one report with a score from 0 to 10. Its finish says whether the PR is approved. The speed runs call it for every PR. |
| [`board-hygiene-review`](skills/board-hygiene-review/SKILL.md) | Reviews the board tasks you own, orders the Backlog, checks approval waits and removes finished worktrees; runs on a scheduled daily tick. |

Each skill runs **only when your user explicitly asks for it**. A brief that names a skill must say that your user asked for it.

## What the skills need

- **A git and PR helper.** The skills call these commands of the [`fleet-git`](../fleet-git/README.md) plugin: `open-pr`, `merge-pr`, `handle-pr-comments`, `handle-pr-checks` and `handle-merge-conflicts`. You can swap in your own plugin if it has commands with the same names and the same behavior.
- **`git`, and `gh` signed in to GitHub** (`gh auth status`).
- **fleet-rs.** The skills use the `fleet` command and the delegation tools that fleet gives to every session it runs (`fleet_delegate` and the others). See the `fleet-cli` and `fleet-mcp` skills in fleet's built-in `fleet-tools` plugin.
- **The review-run limit.** The skills do not set their own limit. They use the one policy in the orchestrator's [`AGENTS.md`](../AGENTS.md), "The review-run limit". The worker's brief carries it.

## Install

```bash
fleet plugin add <path>/fleet-skills
fleet plugin add <path>/fleet-git
fleet project plugins <project> --enable fleet-skills
fleet project plugins <project> --enable fleet-git
```

Enable them on the project (`fleet project plugins <project> --enable <name>`). A `--plugin` list replaces the project's selection, so this reference does not use it for workers. See the `fleet-cli` skill for the full plugin commands.

- **Claude Code** loads the skills and shows the `fleet-git` commands as slash commands (`/fleet-git:open-pr`).
- **Codex** loads the skills. It sees plugin commands as prompt files, so a Codex worker reads the command file and follows it: `<plugin folder>/commands/<name>.md`.

## Models

Some skills pick models for delegates (a proof reader, sub-planners, workers). They use the rows of your routing table (`config/routing.md`, made from [`config/routing.example.md`](../config/routing.example.md)). Model names change. Check `fleet harnesses` for the names your machine accepts.

## License

MIT. See [LICENSE](../LICENSE).
