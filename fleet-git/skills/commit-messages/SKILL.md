---
name: commit-messages
description: >-
  Default commit message format. Apply when you write a commit message
  (git commit). A repository's own commit rules win over these defaults.
user-invocable: false
---

# Commit messages

First, look for the repository's own commit rules (`AGENTS.md`,
`CONTRIBUTING.md`, a commit-message skill in the repository, or a
commit lint config). If they exist, follow them, and ignore the
defaults below where they differ.

## Defaults

```
<subject: what changed, in the imperative>

<body: why the change is needed, and anything a reviewer must know>
```

- **Subject**: at most 72 characters (the repository can change this
  limit). Say what changed, not which files changed. No period at the
  end.
- **Blank line** between the subject and the body.
- **Body**: say why. Name the problem, the cause, and the effect of the
  change. Add how you checked it when that is not clear. Wrap lines at
  about 72 characters.
- A trivial change (a typo) can have no body.
- No secrets, tokens, private URLs or local machine paths.
- Add attribution or trailer lines only when the repository or the
  requester asks for them.
- If there is nothing to commit, say so and stop. Do not make an empty
  commit.

## Example (invented)

An invented example. The change and its reason are made up to show the shape only.

```
Add a timeout to the example report upload

Without a limit, a stalled upload could hold the worker until someone
stopped it. A 30-second timeout ends the call and reports the error, so
the next task can start.
```
