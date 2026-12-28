# Multi-track review: tiers

The reviewer and the shipping skills use this one rule. Your user maps risk classes to review depth in `config/routing.md`, "Review tiers". When that table asks for more than this rule (for example `full` for every PR of a class), the table wins. It can raise the tier, never lower it below this rule.

## The tiers

| Tier | Tracks | Use |
| --- | --- | --- |
| `full` | All six tracks, plus custom tracks | Risky PRs (the triggers below), and every PR when you are not sure |
| `standard` | `methodical-b` and `security-b`, plus custom tracks | Routine or small PRs with no trigger |

`standard` keeps one general track and one security track. If your own review data shows that another pair finds more, change the pair in your copy of this skill and record why.

Your orchestrator's independent gates (AGENTS.md, loop step 5) do not change with the tier.

## The rule

`full` is the default. Choose `standard` only when **every** check below says no. If one check says yes, or you are not sure, use `full`.

### A. Risk areas

Use `full` when the change **touches one of these areas in behavior**, whatever the file names and words are:

1. security, authentication or tokens;
2. permissions or caller classification (who may do what, and how a caller is identified);
3. process lifecycle or signals (spawn, kill, reap, process groups);
4. data deletion or redaction;
5. migrations or store formats (what is written to disk or a database, and how old data is read);
6. wire or protocol contracts (messages, APIs, CLI or JSON output that other programs read);
7. concurrency primitives (locks, atomics, queues, leases, channels, task cancellation);
8. CI and release config (workflows, release scripts, build and toolchain config, dependency manifests and lock files).

"Touches" includes indirect changes. Examples:
- A field type changes in a message struct, and no word like `wire` is in the diff (area 6).
- A new `subprocess.Popen(args)` call in a job runner (area 3).
- A guard, a condition or an early return changes in front of an unchanged privileged or destructive operation (areas 2 and 4).
- A default, a timeout or an error path changes in code that one of the areas uses.

**To decide that no area is touched, you must:**
- read the **whole** diff, not only the stat or the file list;
- read enough context around each changed hunk to know what the code does: the callers, the guards, the data it writes, and what reads its output;
- do this again **before every run**, on the whole current diff. A fix since the last run can bring in a new area.

### B. Other triggers

- **Forced.** The caller asks for `full`, or marks the PR risky. A phase file that says `Review tier: full` counts as a mark.
- **Your user's table.** `config/routing.md`, "Review tiers", asks for `full` for the PR's risk class.
- **Earlier rule tier full.** An earlier run of this PR had `ruleTier: full`. A PR never goes down from a rule tier of `full`.
- **Earlier critical finding.** An earlier run of this PR had a critical finding.
- **Doubt.** You cannot read the whole diff, or you are not sure.

### C. Extra signals

These signals only add reasons for `full`. **No match does not mean `standard`**: checks A and B decide that.

- **Paths.** A changed path contains a pattern from the table below (case-insensitive).
- **Words.** An added or removed line contains a word from the table below (case-insensitive).

A match is enough for `full`, even when it looks unrelated (for example `token` in a lexer test).

| Area | Path patterns | Words in changed lines |
| --- | --- | --- |
| Security, authentication, tokens | `auth`, `token`, `secret`, `credential`, `crypto`, `security`, `oauth`, `jwt`, `cert` | `auth`, `token`, `secret`, `credential`, `password`, `bearer`, `api_key`, `apikey`, `oauth`, `jwt`, `hmac`, `signature`, `encrypt`, `decrypt` |
| Permissions, caller classification | `permission`, `policy`, `acl`, `role`, `sandbox`, `approval` | `permission`, `allowlist`, `denylist`, `privilege`, `sudo`, `caller`, `is_owner`, `is_admin`, `trusted`, `sandbox`, `full-access` |
| Process lifecycle, signals | `process`, `spawn`, `signal`, `supervisor`, `daemon`, `reap` | `kill(`, `killpg`, `sigkill`, `sigterm`, `sigint`, `signal`, `command::new`, `std::process`, `child_process`, `.spawn()`, `setsid`, `process_group`, `detached`, `waitpid`, `reap`, `child.kill`, `pkill` |
| Data deletion, redaction | `delete`, `purge`, `/gc`, `cleanup`, `redact`, `retention` | `remove_dir_all`, `rm -rf`, `unlink`, `truncate`, `purge`, `redact`, `drop table`, `delete from`, `fs.rm` |
| Migrations, store formats | `migration`, `migrate`, `schema`, `store`, `/db/`, `database`, `.sql` | `migration`, `migrate`, `alter table`, `create table`, `schema_version`, `format_version`, `serde(rename`, `#[serde` |
| Wire or protocol contracts | `protocol`, `proto`, `wire`, `/api/`, `rpc`, `openapi`, `mcp` | `protocol_version`, `wire`, `rpc`, `breaking`, `#[non_exhaustive]` |
| Concurrency primitives | `/lock`, `_lock`, `-lock`, `locking`, `queue`, `concurren` | `mutex`, `rwlock`, `atomic`, `ordering::`, `semaphore`, `condvar`, `flock`, `select!`, `spawn_blocking`, `unsafe` |
| CI and release config | `.github/`, `.gitlab-ci`, `ci/`, `release`, `.goreleaser`, `dockerfile`, `makefile`, `justfile`, `deny.toml`, `rust-toolchain` | — |
| Dependencies | `Cargo.toml`, `Cargo.lock`, `package.json`, `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `go.mod`, `go.sum`, `requirements*.txt`, `pyproject.toml` | — |

The lists are incomplete on purpose: they are signals, not the rule. Add the words of your own stack in your copy.

## How to apply it

1. Read the whole diff and its context, and do checks A and B.
2. Run this from the repository for the signals of check C. Use the pinned base tip and reviewed head from preflight. With uncommitted changes in the review, also scan their part of `review.diff`. Compare the printed paths with the path table yourself. It prints facts only. It does not decide, and an empty result does not mean `standard`.

```bash
REV="<reviewedRevision>"
BASE_TIP="<base tip SHA>"
MB="$(git merge-base "$BASE_TIP" "$REV")" || exit 1
git -c diff.renames=true -c diff.renameLimit=1000 diff --no-ext-diff --no-textconv -M50% --shortstat "$MB" "$REV"
git -c diff.renames=true -c diff.renameLimit=1000 diff --no-ext-diff --no-textconv -M50% --name-only "$MB" "$REV"
git -c diff.renames=true -c diff.renameLimit=1000 diff --no-ext-diff --no-textconv -M50% "$MB" "$REV" | grep -E '^[+-]' | grep -vE '^(\+\+\+|---) ' \
  | grep -ioE 'auth|token|secret|credential|password|bearer|api_?key|oauth|jwt|hmac|signature|encrypt|decrypt|permission|allowlist|denylist|privilege|sudo|caller|is_owner|is_admin|trusted|sandbox|full-access|kill\(|killpg|sigkill|sigterm|sigint|signal|command::new|std::process|child_process|\.spawn\(\)|setsid|process_group|detached|waitpid|reap|child\.kill|pkill|remove_dir_all|rm -rf|unlink|truncate|purge|redact|drop table|delete from|fs\.rm|migration|migrate|alter table|create table|schema_version|format_version|serde\(rename|#\[serde|protocol_version|wire|rpc|breaking|non_exhaustive|mutex|rwlock|atomic|ordering::|semaphore|condvar|flock|select!|spawn_blocking|unsafe' \
  | tr 'A-Z' 'a-z' | sort | uniq -c
```

3. Write the tier and **one short reason** that names the trigger, for example:
   - `full: changes process lifecycle (new child kill path in src/daemon/signal.rs)`;
   - `full: forced by the caller`;
   - `standard: read the whole diff (84 lines, 3 files); no risk area, no signal`.

## Rule tier and effective tier

Every run records two tiers:
- **`ruleTier`**: the tier that this rule chooses, **without** the shadow option. A shadow run alone never makes it `full`.
- **`tier`**: the tier that ran. It is `full` when `ruleTier` is `full` or the run is a shadow run.

Check B uses the earlier runs' `ruleTier` and their findings, never their `tier`. So a shadow run does not push the next run to `full`. Read the earlier values only from the `run.json` and `unified-review.json` of the verified prior archive (`SKILL.md`, "Trusted inputs"). Each run records its own `ruleTier`, so a `full` rule tier passes from run to run. Records in `.multi-track-review/` of the checkout are not evidence. An earlier run with no `ruleTier` has rule tier `unknown`: do not treat it as `full` only because it ran full. Apply only its real escalations: a forced or risky mark in its PR or plan contract, and its critical findings.

## Full wins over a track list

When `ruleTier` is `full`, a `--tracks` list that leaves out one of the six tracks does not apply. The reviewer runs all six tracks plus custom tracks, and records `tracks list ignored: full required (<reason>)`. A subset never counts as a `full` review.

## Where the tier is stated

- The shipping skill writes the effective tier and its reason in the PR description: `Review tier: <tier> — <reason>`.
- The reviewer writes `tier` and `tierReason` in `run.json`, `unified-review.json`, `report.md` and `cost-summary.json`, and `ruleTier` and `ruleReason` in the artifacts only.

## Shadow runs

A shadow run (`--shadow`) always runs the `full` tracks. **It never changes the PR text or the report.**
- The PR line and the report show a normal full tier line: `Review tier: full — full: requested by the caller` when only the shadow made it `full`, or the real reason when `ruleTier` is `full`.
- `tierReason` never mentions the shadow, the rule tier or a trial.
- The shadow flag, `ruleTier`, `ruleReason` and the comparison stay in the artifacts only (`run.json`, `cost-summary.json`, `shadow.json`). See `records.md`, section 5.
