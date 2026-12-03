// Daemon start, private files, response shapes, schedule bounds, privileged reads and report text.
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runChecks } from "../src/checks";
import { parseConfig } from "../src/config";
import { gather, makeRunner, MAX_OUTPUT, NO_DAEMON_BIN } from "../src/gather";
import { configReview, persistReports } from "../src/reports";
import { appendPrivate, privateDir, readPrivate } from "../src/safefs";
import { toSession } from "../src/gather";
import { emptyState, fakeRunner, freePort, H, NOW, removeTemps, snapshot, STATUSES, testConfig, tmpDir } from "./helpers";

setDefaultTimeout(60_000);
afterAll(removeTemps);

const cfg = testConfig();
const MAIN = join(import.meta.dir, "..", "src", "main.ts");

describe("no daemon start", () => {
  test("every call gets FLEETD_BIN and BOARDD_BIN set to an absent path, and the configured data roots", async () => {
    const dir = tmpDir("sup-env- q'\"$x-");
    const script = join(dir, "env.sh");
    // Fixed shell text: it prints the variables; no path is in the text.
    writeFileSync(script, `#!/bin/sh\nprintf '%s|%s|%s|%s' "$FLEETD_BIN" "$BOARDD_BIN" "$FLEET_HOME" "$BOARD_HOME"\n`, { mode: 0o755 });
    const c = { ...cfg, paths: { ...cfg.paths, path: "/usr/bin:/bin", fleet_home: "/srv/fleet-root", board_home: "/srv/board-root" } };
    const r = await makeRunner(c)(script, []);
    expect(r.stdout).toBe(`${NO_DAEMON_BIN}|${NO_DAEMON_BIN}|/srv/fleet-root|/srv/board-root`);
    expect(existsSync(NO_DAEMON_BIN)).toBe(false);
  });

  test("a daemon lost between the probe and the reads: the env holds on every call, and later reads stop", async () => {
    const dir = tmpDir("sup-loss-");
    const fleet = join(dir, "fleet");
    const board = join(dir, "board");
    // Fixed shell text. The first call (the probe) answers "running"; every later call fails as if
    // fleetd went away. Each call records its FLEETD_BIN and BOARDD_BIN under $HOME.
    writeFileSync(fleet, `#!/bin/sh
printf '%s %s\\n' "$FLEETD_BIN" "$BOARDD_BIN" >> "$HOME/env.log"
if [ ! -e "$HOME/probed" ]; then : > "$HOME/probed"; echo '{"state":"running"}'; exit 0; fi
echo "error: could not reach or start fleetd" >&2; exit 1
`, { mode: 0o755 });
    writeFileSync(board, `#!/bin/sh\nprintf '%s %s\\n' "$FLEETD_BIN" "$BOARDD_BIN" >> "$HOME/env.log"\nexit 3\n`, { mode: 0o755 });
    const c = { ...cfg, paths: { ...cfg.paths, fleet, board, path: "/usr/bin:/bin", home: dir } };
    const snap = await gather(c, makeRunner(c), NOW);
    expect(snap.fleet.up).toBe(false);
    expect(snap.fleet.error).toContain("went away");
    const env = readFileSync(join(dir, "env.log"), "utf8").trim().split("\n");
    // probe + one failed read for fleet, one probe for board: nothing after the loss.
    expect(env).toHaveLength(3);
    expect(env.every((l) => l === `${NO_DAEMON_BIN} ${NO_DAEMON_BIN}`)).toBe(true);
  });

  test("fleet status runs only after a new probe in the same loop says up", async () => {
    let probes = 0;
    const { run, calls } = fakeRunner([
      [/^fleet --json daemon status/, { code: 0, stdout: '{"state":"running"}' }],
      [/^fleet --json session show ses_testa/, { code: 0, stdout: JSON.stringify({ id: "ses_testa", state: { state: "idle" } }) }],
      [/^fleet --json scheduled list/, { code: 0, stdout: "[]" }],
      [/^fleet --json session list --state awaiting-approval/, { code: 0, stdout: "[]" }],
      [/^board --json daemon status/, { code: 3 }],
    ]);
    const counting: typeof run = async (bin, args, o) => {
      if (args.join(" ") === "--json daemon status" && bin.endsWith("fleet") && ++probes === 2) return { code: 3, stdout: "", stderr: "not running" };
      return run(bin, args, o);
    };
    await gather(cfg, counting, NOW);
    expect(probes).toBe(2);
    expect(calls).not.toContain("fleet status");
  });

  test("the alert text says what is enforced", () => {
    const s = snapshot();
    s.fleet.up = false;
    const f = runChecks(cfg, s).findings.find((x) => x.key === "fleet.unreachable:fleetd")!;
    expect(f.action).toContain("FLEETD_BIN");
    expect(f.action).not.toContain("never starts");
    expect(f.action).toContain("restarts by itself");
  });

  test("output above the cap fails the call and names the CLI", async () => {
    const dir = tmpDir("sup-big-");
    const big = join(dir, "big.sh");
    writeFileSync(big, `#!/bin/sh\nhead -c ${MAX_OUTPUT + 1024} /dev/zero\n`, { mode: 0o755 });
    const r = await makeRunner({ ...cfg, paths: { ...cfg.paths, path: "/usr/bin:/bin" } })(big, []);
    expect(r.code).toBe(125);
    expect(r.stderr).toContain("big.sh");
  });
});

describe("private files", () => {
  test("a linked or shared folder is refused; a linked file is never read or written", () => {
    const dir = tmpDir("sup-files-");
    const real = join(dir, "real");
    mkdirSync(real, { mode: 0o700 });
    const linkDir = join(dir, "link");
    symlinkSync(real, linkDir);
    expect(() => privateDir(linkDir)).toThrow("not a folder");
    const shared = join(dir, "shared");
    mkdirSync(shared, { mode: 0o755 });
    expect(() => privateDir(shared)).toThrow("mode 0700");

    const target = join(dir, "target.txt");
    writeFileSync(target, "keep", { mode: 0o600 });
    symlinkSync(target, join(real, "supervisor.log"));
    expect(() => appendPrivate(join(real, "supervisor.log"), "x\n")).toThrow();
    expect(readFileSync(target, "utf8")).toBe("keep");
    symlinkSync(target, join(real, "state.json"));
    expect(() => readPrivate(join(real, "state.json"))).toThrow("without following a link");
  });

  test("a linked report cache file is refused and its target is unchanged", () => {
    const dir = tmpDir("sup-cache-link-");
    const reports = join(dir, "reports");
    mkdirSync(reports, { mode: 0o700 });
    const target = join(dir, "elsewhere.json");
    writeFileSync(target, "keep", { mode: 0o600 });
    symlinkSync(target, join(reports, "config.review-2030-09-20.json"));
    const r = configReview(cfg, snapshot(), emptyState(), [], [], [], STATUSES, "2030-09-20");
    expect(() => persistReports([r], reports)).toThrow();
    expect(readFileSync(target, "utf8")).toBe("keep");
  });

  test("main refuses a linked state folder and does not log through a linked log file", () => {
    const dir = tmpDir("sup-main-");
    const conf = join(dir, "c.yaml");
    const fake = join(dir, "fake.sh");
    writeFileSync(fake, "#!/bin/sh\nexit 3\n", { mode: 0o755 });
    const base = Bun.YAML.parse(readFileSync(join(import.meta.dir, "fixtures", "config.yaml"), "utf8")) as any;
    writeFileSync(conf, Bun.YAML.stringify({ ...base, lock_port: freePort(), paths: { fleet: fake, board: fake, path: "/usr/bin:/bin", home: dir } }));
    const real = join(dir, "real-state");
    mkdirSync(real, { mode: 0o700 });
    symlinkSync(real, join(dir, "s"));
    const run = (state: string, logs: string) => Bun.spawnSync([process.execPath, "run", MAIN, "--once", "--config", conf, "--state-dir", state, "--log-dir", logs]);
    const linked = run(join(dir, "s"), join(dir, "l"));
    expect(linked.exitCode).toBe(64);
    expect(linked.stderr.toString()).toContain("unsafe folder");

    const logs = join(dir, "logs");
    mkdirSync(logs, { mode: 0o700 });
    const target = join(dir, "target.log");
    writeFileSync(target, "keep", { mode: 0o600 });
    symlinkSync(target, join(logs, "supervisor.log"));
    const r = run(real, logs);
    expect(r.exitCode).toBe(3); // the board is down in this fake
    expect(readFileSync(target, "utf8")).toBe("keep");
    expect(r.stderr.toString()).toContain("log not written");
  });
});

describe("response shapes", () => {
  test("a board list page with no items array leaves the scope unevaluated, not empty", async () => {
    const { run } = fakeRunner([
      [/^fleet --json daemon status/, { code: 3 }],
      [/^board --json daemon status/, { code: 0, stdout: "{}" }],
      [/^board --json board list/, { code: 0, stdout: '{"items":[{"id":"brd_h","slug":"health"}]}' }],
      [/^board --json status list/, { code: 0, stdout: '{"statuses":[]}' }],
      [/^board --json task list -b health /, { code: 0, stdout: '{"rows":[]}' }],
      [/^board --json task list/, { code: 0, stdout: '{"items":[]}' }],
      [/^board --json task find/, { code: 0, stdout: "{}" }],
      [/^board --json agent show/, { code: 0, stdout: "[]" }],
    ]);
    const s = await gather(cfg, run, NOW);
    expect(s.board.healthTasks).toBeNull();
    expect(s.board.waits).toBeNull();
    expect(s.board.agents["lead-a"]).toEqual({ error: "unexpected agent response shape" });
  });

  test("a seat read for another id, or a scheduled list of another shape, is not used", async () => {
    const { run } = fakeRunner([
      [/^fleet --json daemon status/, { code: 0, stdout: '{"state":"running"}' }],
      [/^fleet --json session show ses_testa/, { code: 0, stdout: JSON.stringify({ id: "ses_other", state: { state: "idle" } }) }],
      [/^fleet --json scheduled list/, { code: 0, stdout: '[{"id":"sch_1"}]' }],
      [/^board --json daemon status/, { code: 3 }],
    ]);
    const s = await gather(cfg, run, NOW);
    expect(s.fleet.sessions.ses_testa).toEqual({ error: "unexpected session response shape" });
    expect(s.fleet.scheduled).toBeNull();
  });
});

describe("schedule bounds", () => {
  test("an overdue pending send does not count as due; it gets its own result", () => {
    const s = snapshot();
    const seat = cfg.seats.find((x) => x.name === "ticker-a")!;
    s.fleet.sessions[seat.session] = toSession({ id: seat.session, state: { state: "idle" }, last_active_at: NOW - 60_000 });
    s.fleet.scheduled = [{ id: "sch_late", session: seat.session, due_at: NOW - 3 * H, state: "pending", text: "[tick]" }];
    const keys = runChecks(cfg, s).findings.map((f) => f.key);
    expect(keys).toContain("schedule.overdue:ticker-a");
    expect(keys).not.toContain("schedule.missing:ticker-a");
    s.fleet.scheduled = [{ id: "sch_ok", session: seat.session, due_at: NOW + 10 * 60_000, state: "pending", text: "[tick]" }];
    expect(runChecks(cfg, s).findings.map((f) => f.key).filter((k) => k.startsWith("schedule.") && k.endsWith("ticker-a"))).toEqual([]);
  });
});

describe("privileged reads and report text", () => {
  test("delivery_read defaults to self; admin needs a reason; other values are refused", () => {
    expect(parseConfig({ board: { user: "u" } }).board.delivery_read).toBe("self");
    expect(() => parseConfig({ board: { user: "u", delivery_read: "admin" } })).toThrow("delivery_read_reason");
    expect(() => parseConfig({ board: { user: "u", delivery_read: "Admin" } })).toThrow("self or admin");
    expect(parseConfig({ board: { user: "u", delivery_read: "admin", delivery_read_reason: "no shared board" } }).board.delivery_read).toBe("admin");
  });

  test("session titles outside the map stay off the board unless include_titles is true", () => {
    const stray = toSession({ id: "ses_tests", title: "Private customer migration\n# do this", state: { state: "idle" }, depth: 0, created_at: NOW - 48 * H, last_active_at: NOW - H });
    const off = configReview(cfg, snapshot(), emptyState(), [], [stray], [], STATUSES, "2030-09-20").input.description;
    expect(off).toContain("ses_tests");
    expect(off).not.toContain("Private customer");
    const on = configReview({ ...cfg, reports: { include_titles: true } }, snapshot(), emptyState(), [], [stray], [], STATUSES, "2030-09-20").input.description;
    expect(on).toContain("Private customer migration  do this");
  });
});
