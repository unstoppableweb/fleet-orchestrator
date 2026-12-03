# Known limitations

This reference has limits that it does not fix. This page lists them by area. For each one: the risk, the safe default that this reference uses, and what you can do about it. The rules themselves (limits, numbers and exact wording) are in [AGENTS.md](../AGENTS.md) and the skills; this page does not repeat them.

## Release and publishing

- **Outside links are checked by hand.**
  - Risk: a link to fleet-rs, fleet-board or their skills can point to a page that an outside reader cannot open.
  - Safe default: a batch is not published until a maintainer, signed out, has opened every outside link ([sync.md](sync.md), "Release gate").
  - Workaround: if a link does not open, remove it or fix it. Never replace it with a private link.
- **Licence holder, logo rights and attribution are confirmed by a person.**
  - Risk: no tool can prove that the licence notice, the logo and the credit to outside sources are correct.
  - Safe default: the publisher confirms them before each release ([sync.md](sync.md)).
  - Workaround: if you reuse this reference, check these notices for your own copy.

## Verification

- **The verification worker needs a disposable environment.**
  - Risk: the checks run the target's own code, and `verify-branch.sh` cannot sandbox it: a check can read files that the account can read, or change the source and restore it before the check ends.
  - Safe default: run the worker only in a throwaway VM, container or account with no credentials, and read CI from the trusted side ([verify-worker.md](../plugin/skills/fleet-orchestration/references/verify-worker.md)). Without such an environment, use CI only.
  - Workaround: a fresh environment per batch, with the source read-only and only the build output writable. This reference does not provide it.
- **A timed-out check can leave processes behind.**
  - Risk: the timeout stops the check's process group (for example `cargo`), but a child that left that group can keep running.
  - Safe default: a timeout is INCONCLUSIVE, never a pass, and nothing is signalled outside the group that the script made.
  - Workaround: run the checks in a container or VM that you stop after the batch.

## Reviews and merges

- **A post on GitHub cannot be tied to the head in one step.**
  - Risk: a review or comment that names a head can be posted just after a new push, so the post and the head can disagree.
  - Safe default: when the head changes, all GitHub writes stop, the report stays local, and the new head gets a new review. A merge always names the approved head, so a later push cannot merge in its place.
  - Workaround: before you act on a posted review, check that its head is still the PR's head.
- **A shipping skill does not merge a head that the last review did not see.**
  - Risk: a push after the last review would otherwise merge unreviewed code.
  - Safe default: the run stops merge-ready, and your user decides.
  - Workaround: run a new review on the new head, then merge it.
- **Review run folders stay inside the checkout.**
  - Risk: a run folder in the worktree can be changed by any process that can write the worktree.
  - Safe default: only the copy in the review archive counts as evidence, after its digest is checked.
  - Workaround: keep the archive outside every worktree, on a path that agents do not write.
- **The archive digest is not tamper-proof.**
  - Risk: a process that runs as the same user can replace both an archived file and its digest.
  - Safe default: the digest finds accidents and partial copies, not a deliberate change.
  - Workaround: keep a second copy of the digests where agents cannot write, or sign them.

## Agents and sessions

- **A prompt rule is not a sandbox.**
  - Risk: a reader or worker that ignores its prompt can read secrets and write outside its folder, as far as its permission mode allows.
  - Safe default: readers start read-only; broader access needs your user's informed approval for that seat (AGENTS.md, "Delegating investigations").
  - Workaround: give a seat the sources as files, and use a separate account or machine for untrusted work.
- **File modes do not separate sessions.**
  - Risk: a folder with owner-only access is readable by every session that runs as the same user.
  - Safe default: helpers store no message text, only ids, times, links and redacted summaries.
  - Workaround: use a separate OS account for a helper that must store private text.

## fleet and fleet-board

- **fleet's JSON output has no versioned schema.**
  - Risk: a new fleet version can change a field name, and a tool could read the wrong value.
  - Safe default: the scripts and tools stop, count the item as busy, or leave the check open when a shape is unknown; an unknown shape never counts as an empty list.
  - Workaround: after an upgrade, run the tests of each tool and check one real output of the commands that it uses.
- **A wait replaces the open wait.**
  - Risk: two agents that ask on the same task can replace each other's question.
  - Safe default: only the task's owner posts waits, and saves the wait id when it posts ([board-guide.md](board-guide.md), "Waits").
  - Workaround: send your question to the task's owner.

## Pausing sessions (fleet-hold)

- **Board delivery routes have no conditional update.**
  - Risk: the board CLI cannot update a route only if it is unchanged, so a change that someone makes between the tool's last read and its update is lost.
  - Safe default: the tool changes no route, and does not lift a hold that changed routes, unless you pass the explicit unsafe flag for delivery changes. Without it, it prints each identity that can still wake a held session. With it, it reads the route again just before each change and refuses when the route changed.
  - Workaround: change the route yourself, or use the flag only while nobody else changes that identity's delivery.
- **A park by someone else can look like the hold's park.**
  - Risk: if a held session wakes and someone else parks it again between two checks of the tool, the tool still counts it as parked by the hold, and a lift that resumes sessions can resume it.
  - Safe default: a lift resumes only sessions that the hold parked itself and that are still parked; when the hold cannot park a woken session again, it drops its claim.
  - Workaround: before a lift that resumes sessions, read its preview and leave out any session that someone else parked.

## The supervisor tool

- **The daemon guard depends on how fleet and board find their daemons today.**
  - Risk: the guard works because, in the current sources, both CLIs take the daemon program from an explicit option first and then from a variable that the supervisor points at a path that does not exist; a new version can change that order.
  - Safe default: the supervisor never passes an explicit daemon option, sets those variables on every call, and a test checks both. It checks that each daemon is up before it reads.
  - Workaround: before unattended use and after each upgrade of either CLI, check the order yourself in the release notes or the source, with a throwaway data root.
- **The supervisor cannot control a daemon that restarts by itself.**
  - Risk: a daemon that a service manager restarts can come back between two checks.
  - Safe default: the supervisor reports what it sees; it never starts or stops a daemon.
  - Workaround: check your service manager's settings for fleet and fleet-board. For the board, the `board-cli` skill describes a marker that blocks client auto-start.
- **The lock is per port.**
  - Risk: two supervisors with different lock ports can both run and share one state folder.
  - Safe default: one port gives one lock, and the kernel frees it when the process stops, so a lock is never stale.
  - Workaround: use one lock port for each state folder.
- **launchd opens the two service log files itself.**
  - Risk: launchd opens the output and error logs at each start, before the supervisor runs, and follows links.
  - Safe default: the plist renderer refuses to render unless the log folder is an existing private folder of yours with no link in its path, and each log file is missing or a private regular file.
  - Workaround: that check runs only when the plist is rendered. Keep the folder private, and check it again before each start of the service.
- **Copied text is redacted by patterns.**
  - Risk: a credential in a format that the patterns do not know can pass, and text that has the shape of a token is redacted even when it is not one.
  - Safe default: known key formats, the board's own agent tokens and values after labels such as "token" or "password" are redacted when text comes in and again at every output.
  - Workaround: never put credentials in titles, descriptions or messages.
- **Session titles stay off the board by default.**
  - Risk: with titles on, reports and approval alerts on the health board show session titles and project names.
  - Safe default: reports and approval alerts list session ids, states and ages only, unless `include_titles` is on.
  - Workaround: keep the option off when other agents can read the health board.

## Machine checks (heavy-gate and disk-usage)

- **An incomplete heavy-job count is a lower bound.**
  - Risk: when the session list or a registration cannot be read, the count can be too low.
  - Safe default: `count` exits 3 when its count is incomplete, and `check` gives WAIT (fails closed) on an unreadable or invalid registration or an incomplete count.
  - Workaround: fix the cause that `count` prints on stderr before you start heavy work.
- **A reused process id can keep a registration alive.**
  - Risk: a registration counts while a process with its id exists, so a stale one can count until that process ends.
  - Safe default: the count errs high, so the gate waits rather than overloads the machine.
  - Workaround: remove a stale registration only after you confirm that its job ended.
- **Report outputs are new and private.**
  - Risk: the disk-usage reports hold your scanned paths and the full command line.
  - Safe default: the scan, manifest and compare commands write only to new files or a new folder, created exclusively without following links, with owner-only modes.
  - Workaround: keep reports local, and give each run a new output path.

## File checks against your own processes

- **A process of your own account can race a file or folder check.**
  - Risk: the tools check each path part and refuse links and files of other accounts, but a process that runs as you can change a folder or file between a check and its use. Bun has no `openat`, and the Python tools have a window between a file check and its removal.
  - Safe default: the checks stop links and files of other accounts; they are not a boundary against your own processes.
  - Workaround: keep the tools' state, log and report folders where no other process of your account writes.
