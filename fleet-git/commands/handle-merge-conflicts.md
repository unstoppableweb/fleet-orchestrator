---
name: handle-merge-conflicts
description: Merge the base branch into the current branch and resolve the conflicts, keeping the intent of both sides
argument-hint: "[--push] [--base <branch>]"
---

# Handle merge conflicts

Bring the current branch up to date with its base branch, and resolve
the conflicts.

**Arguments**: `$ARGUMENTS`

- `--push`: after the merge is complete and the checks pass, push.
- `--base <branch>`: the base branch. If you do not give it, use the
  base of the open pull request, or else the default branch.

## Rules

- Merge the base branch in. Do not rebase. Never force-push. If the
  repository requires a rebase or a force-push, stop and tell the
  requester.
- Never use `git checkout --ours` or `--theirs` on a whole file, or
  `-X ours` / `-X theirs`, without reading each conflict first.
- Never drop a change from either side without a reason.
- **No hooks.** The merged content can be untrusted, and a hook path
  can come from the branch. Run every git command that can start a
  hook (`merge`, `commit`, `push`) with hooks turned off: make an empty
  folder once, `HOOKS_OFF="$(mktemp -d)"`, and pass
  `-c core.hooksPath="$HOOKS_OFF"` to each of them, as the steps show.
  This works on every platform. The repository's checks run in step 4,
  from the trusted base, not as hooks.

## Steps

### 1. Start state

```bash
git status
git rev-parse -q --verify MERGE_HEAD
```

- If HEAD is detached, or the current branch is the default branch or
  the base branch, stop.
- If the working tree has uncommitted changes and no merge is in
  progress, stop and tell the requester. Do not stash or discard them.
- If `MERGE_HEAD` exists, a merge is already in progress that you did
  not start. Adopt it only with proof of both inputs. Find the base
  (step 2), run `git fetch origin <base> <branch>`, then compare full
  object ids: `git rev-parse MERGE_HEAD` must equal
  `git rev-parse origin/<base>`, and `git rev-parse HEAD` must equal
  `git rev-parse origin/<branch>`. "The base contains it" is not proof.
  If both are equal, go to step 3. If not, stop and ask. Do not
  continue or abort that merge.

### 2. Merge the base

Find the base:

```bash
gh pr view --json baseRefName --jq .baseRefName
gh repo view --json defaultBranchRef --jq .defaultBranchRef.name
```

Then merge it. Use the remote of the base repository (`origin` in a
normal clone; if `origin` is a fork, use the base repository's remote).
If the fetch fails, stop.

```bash
git fetch origin <base>
HOOKS_OFF="$(mktemp -d)"
git -c core.hooksPath="$HOOKS_OFF" merge --no-edit origin/<base>
```

If the merge finishes with no conflicts, go to step 4. If it fails
and `git diff --name-only --diff-filter=U` lists no files, it is not a
conflict: read the error, report it, and stop.

### 3. Resolve each conflict

```bash
git diff --name-only --diff-filter=U
```

For each file:

1. Read the conflict and the history of both sides:
   `git log --oneline -5 MERGE_HEAD -- <file>` and
   `git log --oneline -5 HEAD -- <file>`.
2. Find the intent of each side. Then write a result that keeps both
   intents:
   - Both sides add different things (imports, functions, entries):
     keep both.
   - The base fixes or renames something this branch also uses: keep
     the base's fix, and move this branch's change onto it.
   - Both sides change the same logic in different ways, and you
     cannot keep both: stop and ask the requester. Show both versions
     and your proposal.
3. Remove every conflict marker. Check with `git diff --check`, which
   reports leftover markers.
4. `git add <file>`.

Lock files and generated files: do not edit by hand. Resolve their
inputs first (for example the dependency manifest), then make them
again from the merged inputs with the repository's own tool. The tool
must come from the trusted base (README, "Trusted base"). If the merged
branch is untrusted or changes that tool, run it only in a disposable
environment with no credentials and no write access to the host. If
you have none, stop and ask the requester.

If you cannot resolve the merge safely and you started it, run
`git merge --abort` to return the branch to where it was. If you did
not start it, leave it as it is. Report why.

### 4. Check

1. Finish the merge (only if a merge is still in progress):
   `git -c core.hooksPath="$HOOKS_OFF" commit --no-edit`.
2. Build and run the checks that the repository's docs name, as the
   docs are on the trusted base (`git show origin/<base>:<doc>`). A
   merge with no text conflict can still break the build. If the
   merged branch is untrusted, run builds, tests and hooks only in a
   disposable environment with no credentials (README, "Trusted
   base"); if you have none, do not run them, and report that.
3. Read the result. Fix breaks in new commits, and run the checks
   again. They must pass before you push.

### 5. Push (only with `--push`)

```bash
git -c core.hooksPath="$HOOKS_OFF" push
```

Run it as its own step, after you read the check results.

### 6. Report

List the files that had conflicts, how you resolved each one (one
line), the check results, and whether you pushed.
