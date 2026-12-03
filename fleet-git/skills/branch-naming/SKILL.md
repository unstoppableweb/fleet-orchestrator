---
name: branch-naming
description: >-
  Default branch name format. Apply when you create or rename a branch
  (git switch -c, git branch, git branch -m). A repository's own branch
  rules win over this default.
user-invocable: false
---

# Branch names

First, look for the repository's own branch rules (`AGENTS.md`,
`CONTRIBUTING.md`). If they exist, follow them.

## Default

```
<user>/<YYYY-MM-DD>-<description>
```

- `<user>`: the prefix your user chose. If there is none, use the
  signed-in GitHub login: `gh api user --jq .login`.
- `<YYYY-MM-DD>`: the date you create the branch.
- `<description>`: two to six words about the work, in lowercase, with
  hyphens. Use only `a-z`, `0-9` and `-`. No double hyphens, and no
  hyphen at the start or end. Keep it under 50 characters.

## Rules

- Make a new branch for each unit of work. Never commit work to the
  default branch.
- A tool that makes a branch name for you (for example a generated
  `fleet/<slug>` name) is fine to rename before the first push:
  `git branch -m <user>/<YYYY-MM-DD>-<description>`.
- Do not rename a branch that is already on the remote or has an open
  pull request.
- No tracker ids, people's names or private project names in a branch
  name unless the repository's rules ask for them.

## Examples

| Work | Branch |
|---|---|
| Add retry to the session lookup | `<user>/2027-01-15-session-lookup-retry` |
| Fix a typo in the README | `<user>/2027-01-15-readme-typo` |
