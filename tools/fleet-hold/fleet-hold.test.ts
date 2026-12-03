import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync, copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync,
  symlinkSync, writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import fleet from "./fixtures/fleet.json";
import board from "./fixtures/board.json";

const directories: string[] = [];
const store = join(realpathSync(homedir()), ".fleet", "repos");
const stores = [store];
if (process.env.FLEET_HOME) stores.push(resolve(process.env.FLEET_HOME, "repos"));
const storePaths = stores.flatMap(path => existsSync(path) ? [path, realpathSync(path)] : [path]);
function refuseStore(candidate: string, roots = storePaths) {
  if (roots.some(root => candidate === root || candidate.startsWith(`${root}${sep}`))) {
    throw new Error("Test writes must not target the fleet repository store.");
  }
}

// Some tests wait through retry windows and start the tool many times.
setDefaultTimeout(60_000);
// Temp folders go under /tmp: Bun can start slowly under the per-user temp folder on some machines.
const tmp = realpathSync(existsSync("/tmp") ? "/tmp" : tmpdir());
refuseStore(tmp);
const prefix = join(tmp, "fleet-hold-test-");
function removeOwn(dir: string) {
  if (!realpathSync(dir).startsWith(prefix) || dirname(dir) !== tmp) throw new Error("Invalid test directory.");
  rmSync(dir, { recursive: true, force: true });
}
afterEach(() => { for (const dir of directories.splice(0)) removeOwn(dir); });

// The fake fleet and board CLIs are created once per test file. The shell text is fixed:
// the Bun path comes from the FAKE_BUN environment value, never from text in the script.
let shims = "";
beforeAll(() => {
  shims = mkdtempSync(join(tmp, "fleet-hold-test-shims-"));
  copyFileSync(join(import.meta.dir, "fixtures", "shim.ts"), join(shims, "shim.ts"));
  for (const cli of ["fleet", "board"] as const) {
    writeFileSync(join(shims, cli), `#!/bin/sh\nexec "$FAKE_BUN" "$(dirname "$0")/shim.ts" ${cli} "$@"\n`, { mode: 0o700 });
  }
});
afterAll(() => { if (shims) removeOwn(shims); });

const IDENTITY = "test-identity";
const LEAD = ["--only-title", "^Work lead$", "--unsafe-change-delivery"];
// Lifting a hold that changed board delivery needs the same explicit flag.
const UNSAFE = "--unsafe-change-delivery";

function setup(folder = "fleet-hold-test-") {
  const dir = mkdtempSync(join(tmp, folder));
  directories.push(dir);
  const tool = join(dir, "fleet-hold");
  const fixture = join(dir, "data.json");
  const state = join(dir, ".local", "state", "fleet-hold");
  copyFileSync(join(import.meta.dir, "fleet-hold"), tool);
  chmodSync(tool, 0o700);
  copyFileSync(join(import.meta.dir, "config.example.json"), join(dir, "config.example.json"));
  const write = (data: object) => writeFileSync(fixture, JSON.stringify(data));
  write({ ...structuredClone(fleet), ...structuredClone(board), calls: [] });
  const data = () => JSON.parse(readFileSync(fixture, "utf8"));
  const edit = (update: (db: any) => void) => { const db = data(); update(db); write(db); };
  const runAt = (executable: string, args: string[], fleetHome?: string) => {
    // A timeout: a command that blocks (for example on a FIFO) fails the test instead of hanging it.
    const result = spawnSync(process.execPath, [executable, ...args], { encoding: "utf8", timeout: 20_000, env: {
      PATH: `${shims}:${process.env.PATH}`, HOME: dir, FAKE_DATA: fixture, FAKE_BUN: process.execPath,
      BOARD_AGENT: IDENTITY, BOARD_AGENT_TOKEN: "fixture-board-marker", FLEET_SESSION_CREDENTIAL: "fixture-fleet-marker",
      ...(fleetHome ? { FLEET_HOME: fleetHome } : {}),
    } });
    return { exit: result.status, out: result.stdout, err: result.stderr };
  };
  // Tests apply changes unless they pass --dry-run; the tool itself defaults to a dry run.
  const run = (...args: string[]) => runAt(tool, args[0] === "status" ? args : [...args, "--apply"]);
  const runDefault = (...args: string[]) => runAt(tool, args);
  const hold = (...options: string[]) => run("hold", "sample", "--reason", "Pause new work.", "--settle", "0", ...options);
  const ledger = () => JSON.parse(readFileSync(join(state, "sample.json"), "utf8"));
  const changes = (target: string) => data().calls.filter(call => call.cli === "fleet" && call.target === target);
  return { hold, run, runDefault, runAt, data, edit, state, ledger, dir, tool, changes };
}

test("requires a filter and excludes the orchestrator unless requested", () => {
  const fixture = setup();
  expect(fixture.hold().exit).toBe(1);
  expect(fixture.hold("--only-title=").exit).toBe(1);
  expect(existsSync(fixture.state)).toBe(false);
  const dry = fixture.hold("--all", "--dry-run");
  expect(dry.exit).toBe(0);
  expect(dry.out).not.toContain("ses_orch");
  expect(fixture.hold("--all", "--include-self", "--dry-run").out).toContain("ses_orch");
  expect(fixture.hold("--keep", "ses_typo").exit).toBe(1);
  expect(fixture.hold("--all", "--self", "ses_typo", "--dry-run").exit).toBe(1);
});

test("combines filters and passes each selected ID as its own argument", () => {
  const fixture = setup();
  const res = fixture.hold("--harness", "claude", "--harness", "codex", "--project", "demo",
    "--only-title", "^Work", "--keep-title", "approval|background", "--keep", "ses_keepchild");
  expect(res.exit).toBe(0);
  expect(Object.keys(fixture.ledger().sessions).sort()).toEqual(["ses_codex", "ses_first", "ses_second"]);
  expect(fixture.data().calls.filter(call => call.cli === "fleet").map(call => [call.verb, call.target])).toEqual([
    ["send", "ses_first"], ["park", "ses_second"], ["park", "ses_codex"],
  ]);
  expect(fixture.data().calls.some(call => call.cli === "board")).toBe(false);
  expect(fixture.hold("--root", "ses_keep", "--keep", "ses_keepsibling", "--dry-run").out).not.toContain("ses_keep");
});

test("saves the route once, removes only the parked wake state, keeps the identity, and restores", () => {
  const fixture = setup();
  expect(fixture.hold(...LEAD).exit).toBe(0);
  const original = fixture.ledger().delivery.worker.original;
  const oldSpec = "fleet:ses_first,wake=running|idle|parked|stopped,content=summary,quiet=30,format=json,escalate=human";
  const heldSpec = oldSpec.replace("wake=running|idle|parked|stopped", "wake=running|idle|stopped");
  const update = fixture.data().calls.find(call => call.cli === "board");
  expect(update.options).toEqual(["--deliver", heldSpec, "--yes"]);
  expect(update.as).toBe(IDENTITY);
  // A retry with other filters is refused; a retry with the same filters keeps the saved route.
  const other = fixture.hold("--only-title", "^Work (lead|other project)$", "--unsafe-change-delivery");
  expect(other).toMatchObject({ exit: 1, err: expect.stringContaining("already has other filters") });
  expect(Object.keys(fixture.ledger().sessions)).toEqual(["ses_first"]);
  expect(fixture.hold(...LEAD).exit).toBe(0);
  expect(fixture.ledger().delivery.worker.original).toEqual(original);
  expect(fixture.data().calls.filter(call => call.verb === "send")).toHaveLength(1);
  expect(fixture.run("lift", "sample")).toMatchObject({ exit: 1, err: expect.stringContaining(UNSAFE) });
  expect(fixture.run("lift", "sample", UNSAFE).exit).toBe(0);
  const restore = fixture.data().calls.filter(call => call.cli === "board").at(-1);
  expect(restore.options).toEqual(["--deliver", oldSpec, "--yes"]);
  expect(restore.as).toBe(IDENTITY);
  expect(fixture.ledger().phase).toBe("lifted");
});

test("without --unsafe-change-delivery the hold changes no board route", () => {
  const fixture = setup();
  const res = fixture.hold("--only-title", "^Work lead$");
  expect(res.exit).toBe(0);
  expect(res.out).toContain("Board delivery not changed: worker");
  expect(fixture.data().calls.some(call => call.cli === "board")).toBe(false);
  expect(fixture.ledger().delivery).toEqual({});
});

test("refuses a route that wakes only parked sessions instead of disabling it", () => {
  const fixture = setup();
  fixture.edit(db => { db.routes.worker[0].wake = ["parked"]; });
  const res = fixture.hold(...LEAD);
  expect(res).toMatchObject({ exit: 1, err: expect.stringContaining("wakes only parked sessions") });
  expect(fixture.data().calls).toHaveLength(0);
});

test("retries park, sends the fixed message once, and re-parks after a wake", () => {
  const fixture = setup();
  fixture.edit(db => { db.wake = "ses_second"; });
  expect(fixture.hold("--root", "ses_first", "--harness", "claude", "--settle", "1", "--enforce", "2").exit).toBe(0);
  const calls = fixture.data().calls;
  expect(calls.filter(call => call.verb === "park" && call.target === "ses_second")).toHaveLength(2);
  expect(calls.filter(call => call.verb === "send").map(call => call.target)).toEqual(["ses_first", "ses_bg"]);
  const input = calls.find(call => call.verb === "send").input;
  expect(input).toContain("Finish the current command.");
  expect(input).not.toContain("Pause new work.");
  expect(JSON.stringify(fixture.ledger())).not.toContain("Pause new work.");
  expect(fixture.ledger().sessions.ses_first).toMatchObject({ action: "parked", parkedByHold: true });
  expect(fixture.run("status", "sample").out).toContain("has background work");
  expect(fixture.run("status", "sample").out).toContain("awaiting approval");
});

test("stops only Claude delegates that match the full selection", () => {
  const fixture = setup();
  fixture.edit(db => {
    const child = db.sessions.find(row => row.id === "ses_second");
    db.spawn = { ...child, id: "ses_new" };
    db.sessions.push({ ...child, id: "ses_grandchild", parent: child.id });
    db.sessions.find(row => row.id === "ses_approval").state.state = "parked";
  });
  const options = ["--root", "ses_first", "--harness", "claude", "--stop-delegates"];
  expect(fixture.hold(...options, "--dry-run").out).toContain("ses_second: would stop delegate");
  expect(fixture.data().calls).toHaveLength(0);
  expect(fixture.hold(...options, "--enforce", "1").exit).toBe(0);
  const stops = fixture.data().calls.filter(call => call.verb === "stop");
  expect(stops.map(call => call.target)).toEqual(["ses_second", "ses_bg", "ses_approval", "ses_grandchild", "ses_new"]);
  expect(stops.every(call => call.options.length === 0)).toBe(true);
  expect(fixture.changes("ses_codex")).toEqual([]);
  expect(fixture.run("lift", "sample", "--resume", "--message", "Continue.").exit).toBe(0);
  expect(fixture.data().calls.filter(call => call.verb === "send").map(call => call.target)).toEqual(["ses_first", "ses_first"]);
});

test("an excluded child gets no stop, park, steer or route change, also when it starts during enforcement", () => {
  const fixture = setup();
  fixture.edit(db => {
    const child = db.sessions.find(row => row.id === "ses_second");
    db.spawn = { ...child, id: "ses_late", title: "Unrelated late child", state: { state: "running" } };
    db.routes.track = [{ kind: "fleet", session: "ses_second", wake: ["idle", "parked"], content: "notice" }];
    db.routes.late = [{ kind: "fleet", session: "ses_late", wake: ["idle", "parked"], content: "notice" }];
  });
  expect(fixture.hold(...LEAD, "--stop-delegates", "--enforce", "1").exit).toBe(0);
  const calls = fixture.data().calls;
  expect(calls.filter(call => call.cli === "fleet").every(call => call.target === "ses_first")).toBe(true);
  expect(calls.filter(call => call.cli === "board").map(call => call.target)).toEqual(["worker"]);
  for (const target of ["ses_second", "ses_bg", "ses_approval", "ses_late"]) expect(fixture.changes(target)).toEqual([]);
  expect(Object.keys(fixture.ledger().sessions)).toEqual(["ses_first"]);
});

test("a session renamed out of the filters before an action gets no stop, park, steer or route change", () => {
  const fixture = setup();
  fixture.edit(db => {
    db.renameOnShow = { ses_first: "Private lead", ses_second: "Private track" };
    db.routes.track = [{ kind: "fleet", session: "ses_second", wake: ["idle", "parked"], content: "notice" }];
  });
  const res = fixture.hold("--root", "ses_first", "--harness", "claude", "--only-title", "^Work",
    "--stop-delegates", "--unsafe-change-delivery", "--enforce", "1");
  expect(res.exit).toBe(0);
  expect(fixture.changes("ses_first")).toEqual([]);
  expect(fixture.changes("ses_second")).toEqual([]);
  expect(fixture.data().calls.filter(call => call.cli === "board")).toEqual([]);
  expect(fixture.ledger().sessions.ses_second.issue).toBe("no longer matches the filters");
  expect(fixture.ledger().delivery).toEqual({});
});

test("refuses a hold that overlaps another active hold, and allows it after the lift", () => {
  const fixture = setup();
  expect(fixture.hold("--root", "ses_first", "--harness", "claude").exit).toBe(0);
  const calls = fixture.data().calls.length;
  const second = fixture.run("hold", "second", "--reason", "Pause.", "--settle", "0", "--only-title", "^Work lead$");
  expect(second).toMatchObject({ exit: 1, err: expect.stringContaining("is in hold sample") });
  expect(fixture.data().calls).toHaveLength(calls);
  expect(fixture.run("lift", "sample").exit).toBe(0);
  expect(fixture.run("hold", "second", "--reason", "Pause.", "--settle", "0", "--only-title", "^Work lead$").exit).toBe(0);
});

test("dry runs do not write state or mutate either CLI", () => {
  const fixture = setup();
  expect(fixture.hold(...LEAD, "--dry-run").out).toContain("Would remove the parked wake state from board delivery: worker");
  expect(existsSync(fixture.state)).toBe(false);
  expect(fixture.data().calls).toHaveLength(0);
  expect(fixture.hold(...LEAD).exit).toBe(0);
  const before = fixture.ledger();
  const calls = fixture.data().calls;
  expect(fixture.run("status", "sample", "--dry-run").out).toContain("sample: held");
  const preview = fixture.run("lift", "sample", "--resume", "--message", "Continue.", UNSAFE, "--dry-run");
  expect(preview.exit).toBe(0);
  expect(preview.out).toContain("Would restore");
  expect(fixture.data().calls).toEqual(calls);
  expect(fixture.ledger()).toEqual(before);
});

test("hold and lift without --apply are dry runs", () => {
  const fixture = setup();
  const res = fixture.runDefault("hold", "sample", "--reason", "Pause new work.", "--all", "--settle", "0");
  expect(res.exit).toBe(0);
  expect(res.out).toContain("Dry run: no change was made.");
  expect(existsSync(fixture.state)).toBe(false);
  expect(fixture.data().calls).toHaveLength(0);
  expect(fixture.hold("--only-title", "^Work lead$").exit).toBe(0);
  const calls = fixture.data().calls;
  expect(fixture.runDefault("lift", "sample", "--resume").out).toContain("would mark lifted");
  expect(fixture.data().calls).toEqual(calls);
  expect(fixture.ledger().phase).toBe("held");
});

test("lift without resume messages live sessions but leaves parked sessions alone", () => {
  const fixture = setup();
  expect(fixture.hold("--root", "ses_first", "--harness", "claude").exit).toBe(0);
  const before = fixture.data().calls.length;
  expect(fixture.run("lift", "sample", "--message", "Continue.").exit).toBe(0);
  const sends = fixture.data().calls.slice(before).filter(call => call.verb === "send");
  expect(sends.map(call => call.target)).toEqual(["ses_first", "ses_bg", "ses_approval"]);
  expect(sends.every(call => call.options.at(-1) === "idle,running,awaiting-approval")).toBe(true);
  expect(fixture.data().sessions.find(row => row.id === "ses_second").state.state).toBe("parked");
});

test("lift with resume and no message resumes only sessions that the hold parked", () => {
  const fixture = setup();
  expect(fixture.hold("--root", "ses_first", "--harness", "claude").exit).toBe(0);
  const before = fixture.data().calls.length;
  expect(fixture.run("lift", "sample", "--resume").exit).toBe(0);
  expect(fixture.data().calls.slice(before).filter(call => call.cli === "fleet").map(call => [call.verb, call.target])).toEqual([
    ["resume", "ses_second"],
  ]);
});

test("does not log or save unsupported route settings or a credential argument", () => {
  const fixture = setup();
  const secret = "untrusted-route-value";
  fixture.edit(db => { db.routes.worker[0].secret = secret; });
  const res = fixture.hold(...LEAD);
  expect(res.exit).toBe(1);
  expect(`${res.out}${res.err}${JSON.stringify(fixture.ledger())}`).not.toContain(secret);
  expect(fixture.data().calls).toHaveLength(0);
  const token = "ghp_TEST_NOT_A_REAL_CREDENTIAL";
  const refused = fixture.run("hold", "credential", "--reason", token, "--all");
  expect(refused.exit).toBe(1);
  expect(`${refused.out}${refused.err}`).not.toContain(token);
  expect(fixture.run("hold", "long", "--reason", "x".repeat(201), "--all").exit).toBe(1);
});

test("a failed board update leaves the original settings available for retry", () => {
  const fixture = setup();
  fixture.edit(db => { db.failUpdate = true; });
  expect(fixture.hold(...LEAD).exit).toBe(1);
  const original = fixture.ledger().delivery.worker.original;
  expect(fixture.data().calls.filter(call => call.cli === "fleet")).toHaveLength(0);
  fixture.edit(db => { db.failUpdate = false; });
  expect(fixture.hold(...LEAD).exit).toBe(0);
  expect(fixture.ledger().delivery.worker.original).toEqual(original);
  expect(fixture.run("lift", "sample", UNSAFE).exit).toBe(0);
});

test("refuses to overwrite board changes made outside the hold", () => {
  const fixture = setup();
  expect(fixture.hold(...LEAD).exit).toBe(0);
  fixture.edit(db => { db.routes.worker[0].quiet_secs = 120; });
  const before = fixture.data().calls;
  const lift = fixture.run("lift", "sample", UNSAFE);
  expect(lift.exit).toBe(1);
  expect(lift.err).toContain("changed outside this hold");
  expect(fixture.ledger().phase).toBe("held");
  expect(fixture.data().calls).toEqual(before);
});

test("hold and lift refuse route replacement when it would replace sibling routes", () => {
  const fixture = setup();
  const sibling = { kind: "fleet", session: "ses_other", wake: ["parked"], content: "notice", quiet_secs: 12 };
  const addSibling = () => fixture.edit(db => { db.routes.worker.push(sibling); });
  addSibling();
  expect(fixture.hold(...LEAD)).toMatchObject({ exit: 1, err: expect.stringContaining("replacing other routes") });
  expect(fixture.data().calls).toHaveLength(0);

  fixture.edit(db => { db.routes.worker.pop(); });
  expect(fixture.hold(...LEAD).exit).toBe(0);
  addSibling();
  const before = fixture.data().calls;
  expect(fixture.run("lift", "sample", UNSAFE)).toMatchObject({ exit: 1, err: expect.stringContaining("replacing other routes") });
  expect(fixture.data().calls).toEqual(before);
  expect(fixture.ledger().phase).toBe("held");
});

test("refuses a linked state folder, a state folder in a git work tree, and a shared folder", () => {
  const fixture = setup();
  const forbidden = join(store, "some-repository.git", "test.log");
  expect(() => refuseStore(forbidden)).toThrow("Test writes must not target the fleet repository store.");
  const other = join(fixture.dir, "other");
  mkdirSync(other, { mode: 0o700 });
  mkdirSync(dirname(fixture.state), { recursive: true });
  symlinkSync(other, fixture.state);
  const linked = fixture.hold("--all");
  expect(linked).toMatchObject({ exit: 1, err: expect.stringContaining("not a link") });
  expect(existsSync(join(other, "sample.json"))).toBe(false);

  mkdirSync(join(fixture.dir, "repo", ".git"), { recursive: true });
  const inRepo = join(fixture.dir, "repo", "state");
  const repo = fixture.hold("--all", "--state-dir", inRepo);
  expect(repo).toMatchObject({ exit: 1, err: expect.stringContaining("git work tree") });
  expect(existsSync(inRepo)).toBe(false);

  const shared = join(fixture.dir, "shared");
  mkdirSync(shared, { mode: 0o755 });
  chmodSync(shared, 0o755);
  expect(fixture.hold("--all", "--state-dir", shared)).toMatchObject({ exit: 1, err: expect.stringContaining("mode 0700") });
  expect(fixture.data().calls).toHaveLength(0);
});

test("refuses a linked, shared, foreign-owner or altered ledger before any action", () => {
  const fixture = setup();
  expect(fixture.hold(...LEAD).exit).toBe(0);
  const ledgerFile = join(fixture.state, "sample.json");
  const good = readFileSync(ledgerFile, "utf8");
  const calls = fixture.data().calls;
  const refused = (text: string) => {
    for (const args of [["status", "sample"], ["lift", "sample", "--resume", "--message", "Go."]]) {
      expect(fixture.run(...args)).toMatchObject({ exit: 1, err: expect.stringContaining(text) });
    }
    expect(fixture.data().calls).toEqual(calls);
  };

  const elsewhere = join(fixture.dir, "planted.json");
  writeFileSync(elsewhere, good, { mode: 0o600 });
  rmSync(ledgerFile);
  symlinkSync(elsewhere, ledgerFile);
  refused("not a link");

  rmSync(ledgerFile);
  writeFileSync(ledgerFile, good, { mode: 0o644 });
  chmodSync(ledgerFile, 0o644);
  refused("private regular file");

  // A second name for the ledger (both names in the test folder): a file with two names is refused.
  rmSync(ledgerFile);
  rmSync(elsewhere);
  writeFileSync(elsewhere, good, { mode: 0o600 });
  linkSync(elsewhere, ledgerFile);
  refused("private regular file");
  // The check for another user's file is not tested: a test cannot create such a file without root.

  rmSync(ledgerFile);
  const altered = JSON.parse(good);
  altered.delivery.worker.held[0].wake.push("parked");
  writeFileSync(ledgerFile, JSON.stringify(altered), { mode: 0o600 });
  refused("Invalid hold state");
});

test("runs from a folder whose name has spaces, quotes and a dollar sign", () => {
  const fixture = setup(`fleet-hold-test- q'"$HOME x-`);
  expect(fixture.hold(...LEAD).exit).toBe(0);
  expect(fixture.run("lift", "sample", UNSAFE).exit).toBe(0);
  expect(fixture.ledger().phase).toBe("lifted");
});

test.each([".fleet", "custom-fleet-home"])("the tool refuses state writes in a resolved %s repository store", home => {
  const fixture = setup();
  const fleetHome = join(fixture.dir, home);
  const fakeStore = join(fixture.dir, "mock-repository-store");
  mkdirSync(fleetHome);
  mkdirSync(fakeStore);
  symlinkSync(fakeStore, join(fleetHome, "repos"));
  const stateDir = join(fakeStore, "holds");
  const res = fixture.runAt(fixture.tool, ["hold", "sample", "--all", "--reason", "Test store protection.",
    "--state-dir", stateDir, "--apply"], home === ".fleet" ? undefined : fleetHome);
  expect(res.exit).toBe(1);
  expect(res.err).toContain("Cannot write state in the fleet repository store");
  expect(existsSync(stateDir)).toBe(false);
  expect(fixture.data().calls).toHaveLength(0);
});

// --- second-round fixes ---

test("B-19: the reason is never printed", () => {
  const fixture = setup();
  const res = fixture.run("hold", "sample", "--reason", "Private reason text.", "--settle", "0", "--only-title", "^Work lead$");
  expect(res.exit).toBe(0);
  expect(`${res.out}${res.err}`).not.toContain("Private reason text.");
});

test("B-02: after a refused park the steer checks the full selection again", () => {
  const fixture = setup();
  fixture.edit(db => { db.renameOnPark = { ses_bg: "Private background" }; });
  expect(fixture.hold("--root", "ses_first", "--only-title", "^Work").exit).toBe(0);
  expect(fixture.changes("ses_bg").map(call => call.verb)).toEqual(["park"]);
  expect(fixture.ledger().sessions.ses_bg.issue).toBe("no longer matches the filters");
});

test("B-02: lift messages and resumes only sessions that still match the saved filters", () => {
  const fixture = setup();
  expect(fixture.hold("--root", "ses_first", "--harness", "claude", "--only-title", "^Work").exit).toBe(0);
  fixture.edit(db => {
    db.sessions.find(row => row.id === "ses_bg").title = "Private background";
    db.sessions.find(row => row.id === "ses_second").harness.kind = "codex";
  });
  const before = fixture.data().calls.length;
  expect(fixture.run("lift", "sample", "--resume", "--message", "Continue.").exit).toBe(0);
  const targets = fixture.data().calls.slice(before).filter(call => call.cli === "fleet").map(call => call.target);
  expect(targets).not.toContain("ses_bg");
  expect(targets).not.toContain("ses_second");
  expect(targets).toContain("ses_first");
});

test("B-33: a child without a root, or a row without a title under --keep-title, is never selected", () => {
  const fixture = setup();
  fixture.edit(db => {
    db.sessions.push({ id: "ses_orphan", parent: "ses_keep", title: "Work orphan", harness: { kind: "claude" },
      state: { state: "idle" }, project_id: "prj_demo" });
    db.sessions.push({ id: "ses_untitled", root: "ses_untitled", title: null, harness: { kind: "claude" },
      state: { state: "idle" }, project_id: "prj_demo" });
  });
  expect(fixture.hold("--only-title", "^Work", "--keep", "ses_keep").exit).toBe(0);
  expect(fixture.changes("ses_orphan")).toEqual([]);
  expect(fixture.run("lift", "sample").exit).toBe(0);
  const titles = fixture.run("hold", "titles", "--reason", "Pause.", "--settle", "0", "--project", "demo", "--keep-title", "exception");
  expect(titles.exit).toBe(0);
  expect(fixture.changes("ses_untitled")).toEqual([]);
  expect(fixture.changes("ses_orphan")).toEqual([]);
});

test("B-43: a woken session that refuses a park loses park ownership, and the ledger stays usable", () => {
  const fixture = setup();
  fixture.edit(db => { db.wake = "ses_second"; db.wakeBusy = true; });
  expect(fixture.hold("--root", "ses_first", "--harness", "claude", "--settle", "1", "--enforce", "2").exit).toBe(0);
  const entry = fixture.ledger().sessions.ses_second;
  expect(entry).toMatchObject({ action: "not parked", issue: "has background work" });
  expect(entry.parkedByHold).toBeUndefined();
  expect(fixture.run("status", "sample").exit).toBe(0);
  expect(fixture.run("lift", "sample", "--resume").exit).toBe(0);
  expect(fixture.changes("ses_second").map(call => call.verb)).not.toContain("resume");
});

test("B-13: a ledger whose previous route the hold did not make is refused", () => {
  const fixture = setup();
  expect(fixture.hold(...LEAD).exit).toBe(0);
  const ledgerFile = join(fixture.state, "sample.json");
  const altered = fixture.ledger();
  altered.delivery.worker.previous = [{ ...altered.delivery.worker.original[0], wake: ["idle"] }];
  rmSync(ledgerFile);
  writeFileSync(ledgerFile, JSON.stringify(altered), { mode: 0o600 });
  const calls = fixture.data().calls;
  expect(fixture.run("lift", "sample", UNSAFE)).toMatchObject({ exit: 1, err: expect.stringContaining("Invalid hold state") });
  expect(fixture.data().calls).toEqual(calls);
});

test("B-16: route changes need --unsafe-change-delivery; the old flag is refused", () => {
  const fixture = setup();
  expect(fixture.hold("--only-title", "^Work lead$", "--change-delivery").exit).toBe(1);
  expect(fixture.data().calls).toHaveLength(0);
});

test("M-24: a FIFO in place of the ledger is refused without blocking", () => {
  const fixture = setup();
  expect(fixture.hold("--only-title", "^Work lead$").exit).toBe(0);
  const ledgerFile = join(fixture.state, "sample.json");
  rmSync(ledgerFile);
  execFileSync("mkfifo", ["-m", "600", ledgerFile]);
  const res = fixture.run("status", "sample");
  expect(res.exit).toBe(1);
  expect(res.err).toContain("private regular file");
});

test("M-31: a missing state folder below a linked ancestor is not created", () => {
  const fixture = setup();
  const other = join(fixture.dir, "other");
  mkdirSync(other, { mode: 0o700 });
  symlinkSync(other, join(fixture.dir, "linked"));
  const res = fixture.hold("--all", "--state-dir", join(fixture.dir, "linked", "new", "state"));
  expect(res).toMatchObject({ exit: 1, err: expect.stringContaining("not a link") });
  expect(existsSync(join(other, "new"))).toBe(false);
});
