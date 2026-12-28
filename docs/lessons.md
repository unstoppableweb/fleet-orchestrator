# Lessons

General lessons for an orchestrator that runs many coding agents on one machine. Each lesson describes a failure mode that can happen in such a setup. Treat each one as a risk to guard against, not as a record of events. Read them before your first integration.

Each lesson has three parts:
- **Situation:** when it applies.
- **Rule:** what to do.
- **Why:** what goes wrong without it.

The rules in [AGENTS.md](../AGENTS.md) win if a lesson here seems to disagree with them. The review-run limit is defined only in AGENTS.md, "The review-run limit".

## Builds and machine resources

1. **Count heavy jobs together.**
   Situation: a build, a test run and review fan-outs start at about the same time.
   Rule: count every heavy job machine-wide before each start, and check the limits again for each one.
   Why: each start can pass its own check, but the costs add up and push memory past a safe level.

2. **Memory warns before load does.**
   Situation: you decide whether the machine has room.
   Rule: check free memory (and compressed memory, where the OS reports it) as well as the load average.
   Why: a burst of processes can use all memory in seconds while the load average still looks normal. Memory exhaustion can freeze the desktop.

3. **Cap test-runner workers.**
   Situation: a test runner picks its worker count from the core count.
   Rule: always pass an explicit worker cap, and keep heavy local test suites within the heavy-job cap.
   Why: on a machine with many cores, one uncapped run can start a very large number of processes.

4. **After a hold, check memory first.**
   Situation: you resume work after a pressure hold.
   Rule: read free memory before load.
   Why: load falls fast when jobs end; memory pressure stays until the large processes exit.

5. **Size the load limit to the machine.**
   Situation: you set a load threshold.
   Rule: compare the load average to the core count, and tune the limit from what you observe.
   Why: a limit that is too low keeps work queued for hours while the machine copes well.

6. **Not all load is yours.**
   Situation: load is high and you want to blame the builds.
   Rule: list the top processes by CPU first.
   Why: OS indexing, security scans of new binaries, virtual machines and leaked test daemons can be the real cause.

7. **One build cache per worktree.**
   Situation: agents build a compiled language.
   Rule: use one build output folder per worktree, never one per agent or per task. Reuse warm worktrees.
   Why: each cold build folder can be very large. Many of them fill the disk fast, and then every tool fails.

8. **Remove finished worktrees promptly.**
   Situation: a PR merged, CI on the merge commit is green, and your local verification passed.
   Rule: remove its worktree through the tool, unless a queued task will reuse it warm.
   Why: finished worktrees with full build folders fill the disk faster than active work does.

9. **Watch disk as a trend.**
   Situation: a long session runs many builds.
   Rule: sample free disk on a schedule, not only at start-up. Warn at one floor, and stop new builds at a lower one.
   Why: free disk can fall fast during a long session, and nobody sees it.

10. **Agents do not delete build folders.**
    Situation: disk is low.
    Rule: propose a clean-up with evidence (path, size, owner, live sessions, git state). Act only with your user's go, and never while a build uses the folder.
    Why: a delete during a build gives confusing "missing file" errors, and some data cannot be rebuilt.

11. **Delete in small batches.**
    Situation: a clean-up removes a very large number of files.
    Rule: delete in bounded batches with pauses between them.
    Why: a very large delete can leave OS services such as file-event watching in a bad state, and tests that use them can then fail on the whole machine.

12. **Incremental build data grows without limit.**
    Situation: worktrees build incrementally for a long time.
    Rule: let one-shot builds (verification, gates) turn incremental compilation off. Clean old incremental data only through an approved clean-up (lesson 10).
    Why: some build tools never remove old incremental data.

13. **Do not build a second source tree into a worktree's build folder.**
    Situation: you need an older build of the same project.
    Rule: use a separate worktree or clone with its own build folder, or a prebuilt binary.
    Why: the build tool can reuse artifacts across the two trees, and the worktree then links stale code.

14. **A tool that wraps a command pins the real binary.**
    Situation: two tools both wrap the same command (for example a build-slot shim and a cache shim).
    Rule: each wrapper calls the real binary by a fixed path and guards against calling itself.
    Why: two wrappers can call each other in a loop and start processes without end.

15. **Count real processes, not command lines.**
    Situation: a script counts running builds.
    Rule: match the exact process name, not a pattern over full command lines.
    Why: a pattern also matches waiting shells and wrappers, and the count never falls.

16. **Only one gated launcher at a time.**
    Situation: several launchers each wait for load to drop.
    Rule: arm one launcher at a time.
    Why: when load dips, all of them start together and push load straight back up.

17. **Artificial load is shared load.**
    Situation: a worker runs tests under extra load to prove a fix.
    Rule: cap the extra load, run only the targeted tests, and always clean up with a trap.
    Why: on a shared machine, artificial load slows every other worker.

18. **Shared locks need an owner and an end.**
    Situation: several workers share a machine-wide lock.
    Rule: take locks only through the shared scripts, with an owner and an expiry. Report a foreign or expired lock.
    Why: a hand-written lock file can stop every worker, and nobody knows whose it is.

## Tests and verification

19. **Never chain a push after tests.**
    Situation: you run tests and then push.
    Rule: run the tests, read the result, then push in a separate step.
    Why: a chained push skips your reading of the result, and can send a red tree.

20. **Write test output to a file, then read the summary.**
    Situation: a test run makes a lot of output.
    Rule: save the full output to a file, and record the test command's exit status. Read the pass and fail counts from the file. Never cut test output with `head` or `tail` before you read the result.
    Why: a cut output can hide the one failure, and the report then says "pass".

21. **A pass report names its counts.**
    Situation: a worker reports that tests pass.
    Rule: ask for the counts it read (for example "250 passed, 0 failed, exit 0").
    Why: "passes" alone is not evidence.

22. **Do not stop at the first failing test binary.**
    Situation: a test command stops at the first failure.
    Rule: use the runner's "no fail fast" option for a gate run, and sum all the result lines.
    Why: one flake can hide real failures behind it.

23. **Verify a settled tree.**
    Situation: someone merges into a checkout while you test it.
    Rule: verify in a dedicated worktree, at an exact commit that you fetched and checked.
    Why: a build of a tree that changes mid-run gives false failures.

24. **Workers report green; you verify.**
    Situation: a worker says its slice passes.
    Rule: verify the merged integration branch yourself, and watch CI on the merge commit.
    Why: a report can be right about the worker's own run and wrong about the merged tree.

25. **Check CI after every push.**
    Situation: local tests pass.
    Rule: watch CI on the pushed head and report each job by name.
    Why: green locally is not green in CI.

26. **Wait for the event, not for a state that is already true.**
    Situation: a test waits for a session or job to be idle.
    Rule: wait for the event that marks the end of the step.
    Why: "idle" is true before the step starts as well as after it ends, and slower CI runners expose the race.

27. **Rerun a failure alone before you call it load.**
    Situation: a test fails on a busy machine.
    Rule: rerun it alone several times. Treat a wrong value or state as real until its owner shows otherwise.
    Why: some "load flakes" are real races.

28. **Spawn timeouts in a cluster are usually environmental.**
    Situation: many tests that start processes time out together under heavy load.
    Rule: rerun those test binaries alone before you report anything.
    Why: OS scans of new binaries and heavy load slow every process start.

29. **Stress new timing-sensitive tests.**
    Situation: a PR adds a timing-sensitive test in a risky area (concurrency, lifecycle, signals, queues).
    Rule: repeat that test under load before the merge, within the heavy-job cap. A failure is a defect, not a reason to rerun.
    Why: a flaky test that merges costs every later PR.

30. **Clean up leaked test daemons.**
    Situation: a test run fails or times out.
    Rule: check for daemons that the tests started and did not stop. Stop each one with its own stop command, pointed at its test data root.
    Why: leaked daemons use memory and CPU for hours.

31. **Test fixtures never use process ids that a signal can reach.**
    Situation: a test needs a fake process id.
    Rule: signal-sending code signals only a live child that it started and has not reaped, or a process group that it created for that child, in one central check. A pid greater than 1 alone does not prove ownership. Fixtures never use special pids such as 0 or -1. Mutation and red checks of signal-sending code do not run on your user's machine.
    Why: pid 0 means the caller's own process group, and -1 means every process that the caller may signal. A stale pid can belong to another program.

32. **Mutation scripts restore with absolute paths.**
    Situation: a red check changes a source file and restores it later.
    Rule: use absolute paths in the restore trap, compare a checksum after the restore, and never commit while a mutation is in place.
    Why: a relative path after a `cd` makes the restore do nothing.

## Git and merging

33. **Push what a new worker needs before you start it.**
    Situation: a new worker depends on a change.
    Rule: push the change first. Agent worktrees branch from the remote.
    Why: the worker otherwise builds on a stale base.

34. **Two green PRs can make the integration branch red.**
    Situation: two PRs touch related code, and there is no merge queue.
    Rule: use a merge queue (or require up-to-date branches). Without one, merge the integration branch into a PR before its merge when anything merged since its last CI run.
    When a fix reaches the base branch, identify the merge commit that CI tested.
    Check that its base parent includes the fix. If the check fails, get a fresh
    integration result with the repository's approved procedure.
    Why: each PR's CI is valid only against the base it ran on.

35. **A required check must always report.**
    Situation: you set up a merge queue with a required check.
    Rule: the check runs on both PR and merge-queue events, with no path filter, and is not a job that a condition can skip.
    Why: a check that does not report blocks the queue forever.

36. **Delete a branch only after its merge is confirmed.**
    Situation: a script merges a PR and deletes its branch.
    Rule: submit the merge, then check that the host shows the PR merged, with its merge commit, and that no open PR uses the branch as its base. Also check that you created the branch for that PR and that the remote branch is still at the PR's head; a reused name holds other work. Delete the branch only then. A successful command is not enough: auto-merge or a place in a merge queue is not a merge.
    Why: if the merge fails or only waits in a queue, a delete still runs, and the host closes the PR.

37. **Required checks may not start on a conflicting PR.**
    Situation: a worker waits for CI before it merges.
    Rule: check that the PR is mergeable before it waits.
    Why: when a PR becomes conflicting, its checks may never run, so a worker that waits for CI waits forever.

38. **Two PRs that fix each other's red check deadlock.**
    Situation: PR A fails on a bug that B fixes, and B fails on a bug that A fixes.
    Rule: fold the smaller fix into the other PR, review the combined change, and merge it under the normal checks and approvals. Close the smaller PR.
    Why: each worker waits for the other to land.

39. **Resolve a conflict with both intents.**
    Situation: two slices changed the same function.
    Rule: keep both changes in the resolution, then rerun both slices' tests.
    Why: picking one side drops a feature without an error.

40. **Never create or delete git lock files to control a job.**
    Situation: you want to stop a planned commit.
    Rule: put the commit in its own step with its own go, and stop a job through its own handle.
    Why: a fake lock file can block or break other users of the worktree.

41. **Recursive deletes only on paths you made.**
    Situation: a script deletes a folder.
    Rule: delete only a folder that the script made itself with `mktemp -d`, through that variable, never a typed path and never a parent of it. Never delete a harness's own temp or data folders.
    Why: a wrong path deletes other sessions' data.

42. **An empty variable must stop the command.**
    Situation: a multi-step shell command uses a path from a variable.
    Rule: run it with `set -euo pipefail`, check the folder exists after `mktemp`, and write paths as `"${d:?}"/…`.
    Why: an empty variable turns `$d/*` into `/*`.

43. **Know your shell's word splitting.**
    Situation: a script loops over a list in a variable.
    Rule: use arrays, or a bash script, and check the first output. Pass flags literally, never through an unquoted variable.
    Why: some shells (for example zsh) do not split unquoted variables, so a list becomes one item.

44. **No bare `@name` in hosted text.**
    Situation: a PR comment, review or issue contains `@word`.
    Rule: put it in backticks unless you mean to notify that real account.
    Why: the host notifies whoever owns that name, and an edit cannot call the notice back.

## Reviews and gates

45. **A PR at the review limit with low scores gets an independent gate.**
    Situation: a PR ended its review at the limit with low scores.
    Rule: hold the merge and run an independent gate that does not see the earlier reviews (AGENTS.md, loop step 5). Its HOLD findings go back to the worker in the same PR.
    Why: an independent reader can find serious defects that many runs of the same review missed.

46. **A review with a missing model family cannot pass.**
    Situation: one harness is down and a multi-model review runs without it.
    Rule: use the fallback from `<config/routing.md>`, judge each run against the model coverage it requires, and ask your user before you count short runs toward the limit.
    Why: a review that misses a required model family may cap its own score, so no PR can pass.

47. **A rule in a brief is not a guard.**
    Situation: a brief tells a review step to use a named model or a named tool.
    Rule: check the result (the model that actually ran, the tool that was used), and rerun a step that broke the rule.
    Why: agents sometimes ignore a brief rule; only a check finds it.

48. **Keep plan documents short and decision-shaped.**
    Situation: a long plan document goes through full review.
    Rule: move details that a phase decides better into a "decided in phase N" list. Review the plan with a proof reader and one standard review; put the full review on the code.
    Why: a plan has no tests, so a reviewer can always find one more edge, and each fix adds new surface.

49. **Read every gate verdict when it lands.**
    Situation: you start a gate reviewer.
    Rule: add its session to your backstop watcher at once, keep it there until you saved its verdict, and use a short settle time for one-shot reviewers. When you re-arm the watcher, start from the list of open gates.
    Why: a gate reader sends no notice when it ends; it only goes idle, and leads wait for hours.

50. **One gate worktree, one gate at a time.**
    Situation: you reuse a worktree for several gates.
    Rule: before you change its checkout, check that no reviewer in it is still running. Give parallel gates their own worktrees.
    Why: a running reviewer would read the wrong code.

51. **Copy review run folders before you remove a worktree.**
    Situation: review output lives inside a worktree.
    Rule: copy it to a durable archive, check the copy, and link it from the board task before removal. Keep nothing that must last in a temp folder.
    Why: the review history is lost with the worktree, and the OS clears temp folders.

## Sessions and delegation

52. **Workers start empty.**
    Situation: you write a brief.
    Rule: put the diagnosis, file pointers, what is ruled out, the scope fence, the exact verify commands and the deliverable into it.
    Why: "fix the bug in X" costs a full rediscovery pass.

53. **A wait on the first turn is not a wait on the work.**
    Situation: you start a worker with a "wait" option.
    Rule: wait on the whole session tree with a watcher, not on the first turn.
    Why: shipping and swarm workers end their first turn once their delegates start, and finish much later.

54. **Background commands have a time limit.**
    Situation: you arm a long background watcher.
    Rule: give it a timeout below the harness's limit and re-arm it when it ends.
    Why: the harness ends long background commands, and the watch stops without a word.

55. **Builds and tests run in the foreground with timeouts.**
    Situation: a worker runs a long build or test.
    Rule: run it in the foreground with an explicit timeout; no detached background runs.
    Why: an agent can wait forever on a background job whose notice never comes.

56. **A session waiting on approval blocks its whole tree.**
    Situation: a session shows `awaiting-approval` for a long time.
    Rule: sweep for such sessions at each turn. Do not start delegates in a mode where every shell command needs an approval; use the mode your user allowed, restricted by the prompt, or a plan mode for a reader that runs no commands.
    Why: nobody sees the prompt, and the parents wait for hours.

57. **A read-only reviewer in plan mode can end in a plan-approval prompt.**
    Situation: a plan-mode reviewer finishes.
    Rule: read its report from the pending approval or the transcript, then deny it and stop the session. Tell review steps not to request a plan exit.
    Why: the session waits on an approval that nobody answers.

58. **A harness's own wait tool can deadlock a delegate tree.**
    Situation: an agent starts fleet delegates and then calls its harness's built-in wait.
    Rule: tell agents to end their turn and wait for notices. If a tree stalls with a parent in a built-in wait, interrupt the parent.
    Why: delegate notices arrive only after the parent's turn ends.

59. **The last-active time can lag.**
    Situation: a session looks stalled.
    Rule: read its transcript tail and the processes in its worktree before you call it stalled.
    Why: some harnesses update activity only at turn boundaries.

60. **A send to a running session is refused, not queued.**
    Situation: you send to a session that may be busy, parked or stopped.
    Rule: use the CLI (`fleet session send` with `--steer` and `--if-state`). It steers a running session and resumes a parked one. An agent's session-tool message is different: it can be held until the receiver's next turn, and it does not reopen a stopped session. If a session-tool message reports a held delivery, send again with the CLI.
    Why: a held message waits for a turn that may never come.

61. **Check a notice's time before you call it lost.**
    Situation: a delegate just finished and you have no notice yet.
    Rule: wait a moment and check again.
    Why: notices are batched, and a send in that window conflicts with the starting turn.

62. **A worker that goes idle "waiting for CI" is never woken.**
    Situation: a worker says it will merge when CI is green, then ends its turn.
    Rule: tell workers to watch CI with a watcher that wakes them. When a worker goes idle with an open PR, check the PR.
    Why: nothing wakes an idle agent when CI ends.

63. **Reserve a heavy-job slot when you grant it.**
    Situation: you gave a worker a go to start a review.
    Rule: count the slot as taken from the moment you grant it, with an expiry (for example 15 minutes). Release it when the worker reports the end, or when the expiry passes with no "started" notice.
    Why: between the go and the start, another grant could pass the same free slot, and the machine-wide cap breaks.

64. **A broadcast can replace pending reports.**
    Situation: you send one question to every worker.
    Rule: ask them to resend their last pending report after they answer, and check each worker's last status line soon after.
    Why: a worker that only answers your question can drop the report it was about to send.

65. **Long-lived leads start workers as root sessions.**
    Situation: a lead runs for days and starts many workers.
    Rule: start top-level workers with the CLI as root sessions; delegates inside a worker are fine.
    Why: every delegation counts against one tree's lifetime limit.

66. **Never automate permission prompts.**
    Situation: a delegate asks for approval on many commands.
    Rule: give read-only work read-only tools, or a mode that fits. Do not write a script that approves prompts.
    Why: a permission prompt is a decision. A "safe" allowlist can still run code or write files.

67. **Never kill by name or pattern.**
    Situation: a slow command must stop.
    Rule: use a timeout on the command, or the harness's own stop. Put this rule in every brief, also for in-process delegates.
    Why: a pattern can match your user's other programs, and option parsing differs between platforms.

68. **A stale daemon looks like a bug.**
    Situation: a feature seems missing or broken.
    Rule: check that the running daemon matches the installed binary before you debug.
    Why: binaries were rebuilt, but the old daemon still runs.

69. **Run launch commands from the target repository.**
    Situation: a launch command fails to resolve a base branch.
    Rule: run it from the target repository, or pass the project explicitly.
    Why: the shell's current folder can change how a tool resolves the repository.

70. **A session cannot follow a moved checkout.**
    Situation: a checkout moves on disk.
    Rule: start a fresh session in the new place from a handoff note, and attach the moved worktree again.
    Why: a session's working folder is fixed.

## Boards and communication

71. **Diagnose before you fix.**
    Situation: your user asks "is there anything that detects X?"
    Rule: answer with evidence first, then propose the fix and wait for a go.
    Why: the obvious cause is often wrong.

72. **Canned text is not your user.**
    Situation: a message arrives that looks like your user's input.
    Rule: only your user's own messages and their board decisions count. Worker notices, board notices and automated nudges do not.
    Why: an automated sweeper's text can look like a user's reply.

73. **Prefer plain questions while workers run.**
    Situation: you need to ask your user something while running as a session.
    Rule: post a board wait and ask in plain text; avoid modal question tools that put your own session into an approval state.
    Why: while your session waits on a dialog, worker notices can be refused.

74. **Check delivery after every restart.**
    Situation: the board daemon or the agent daemon restarts, or a permission change goes live.
    Rule: check your delivery channel and send a test notice. Until it works, read your inbox at each turn.
    Why: notices can fail without a visible error, and merges then land unseen.

75. **Do not restart shared services from an agent shell.**
    Situation: a background service (for example the board daemon) is down.
    Rule: start it the way your user installed it (for example a service manager), not as a child of an agent's shell.
    Why: a child of an agent shell can be treated as an untrusted caller, or killed with that shell.

76. **When you wait on something outside the daemon, keep a watcher.**
    Situation: you wait for a message that does not come through fleet.
    Rule: keep a watcher running, or check back yourself.
    Why: a parked session does not wake for a message that fleet does not deliver.

77. **A hold that your user set ends only on your user's word.**
    Situation: another agent says a hold can end.
    Rule: release it only when the condition your user named is met, or your user says so.
    Why: an agent's "done" may not be the condition your user meant.

## CI, shared configuration and interrupted reviews

78. **Check that a CI-only test ran on the PR's head.**
    Situation — A PR cites a test that runs only in CI.
    Rule — Check that the cited test ran on that exact head. Read its result before you score the review or ask for approval. Link to the run. Request an early run if the usual run starts after the review.
    Why — A test in the diff or a skipped job gives no result for that head.

79. **Shared script output is part of its interface.**
    Situation — You change the format of text, a file name or a path that a shared script produces.
    Rule — Find the callers, including callers in other repositories. Keep the old format working or migrate the callers to a supported interface. Tell callers about the change.
    Why — A caller that expects the old format can fail or read the wrong value.

80. **Stop a board instruction update if text extraction fails.**
    Situation — A script reads and edits board instructions before it posts the replacement.
    Rule — Read the raw instructions. Stop before the update if any read or edit fails. Check that each expected replacement occurred. Reject empty or unexpectedly short output. Compare the revisions after the update.
    Why — A failed step can otherwise replace all instructions with an empty or partial file.

81. **A fleet worktree shares its mirror's remote settings.**
    Situation — You need a different remote URL in one fleet worktree.
    Rule — Keep the configured remotes intact. Pass the URL directly to Git when you fetch or push. For a project-wide source change, use `fleet project set`.
    Why — `git remote set-url` changes the shared mirror's configuration. That can redirect fetches and pushes in every worktree of the project.

82. **Protect running reviews during plugin updates.**
    Situation — A review uses files from a plugin directory. An update can remove that directory while the review runs.
    Rule — Tell the affected leads and let their reviews finish before the update. If an infrastructure failure ends a run without a score, archive the failed attempt first. Retry with the same run number after the failure clears. Link the archived attempt in the new run's record. See [AGENTS.md](../AGENTS.md) for the review-run limit.
    Why — A running review can lose its files mid-run. The archive preserves the record of the interrupted attempt.
