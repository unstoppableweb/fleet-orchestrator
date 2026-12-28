import { describe, expect, setDefaultTimeout, test } from "bun:test";

setDefaultTimeout(60_000);
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runChecks } from "../src/checks";
import { loadConfig, parseConfig } from "../src/config";
import { gather } from "../src/gather";
import { ref, fakeRunner, fx, H, NOW, snapshot, testConfig } from "./helpers";

describe("waits by recipient", () => {
  const cfg = testConfig();
  const key = "board.user_waits";
  const other = { agent: { id: "agent_other", name: "reviewer-example" }, wait_id: "wait_other", since: NOW - 72 * H, question_preview: "" };
  const user = { agent: { id: "agent_user", name: cfg.board.user }, wait_id: "wait_user", since: NOW - 48 * H, question_preview: "" };
  const task = { ...snapshot().board.waits![0], status_id: "active", waiting_on: other.agent, waiting_since: other.since };

  test("uses the age of the requested recipient's wait", () => {
    const s = snapshot();
    s.board.waits = [{ ...task, waits: [other, { ...user, since: NOW - H }] }];
    const recent = runChecks(cfg, s);
    expect(recent.evaluated.has(key)).toBe(true);
    expect(recent.findings.filter(f => f.check === key)).toEqual([]);

    s.board.waits = [{ ...task, waits: [other, user] }];
    const overdue = runChecks(cfg, s);
    expect(overdue.findings.find(f => f.check === key)?.evidence[0]).toContain("(2d)");
  });

  test.each([
    ["null list", null],
    ["empty list", []],
    ["missing recipient", [other]],
    ["duplicate recipient", [other, user, { ...user, wait_id: "wait_duplicate" }]],
    ["invalid time", [other, { ...user, since: 0 }]],
    ["conflicting legacy fields", [user, other]],
  ])("leaves the check unevaluated (%s)", (_name, waits) => {
    const s = snapshot();
    s.board.waits = [{ ...task, waits }];
    const result = runChecks(cfg, s);
    expect(result.evaluated.has(key)).toBe(false);
    expect(result.findings.filter(f => f.check === key)).toEqual([]);
  });

  test("gather accepts a complete wait read and rejects a partial read", async () => {
    const read = (waits: unknown) => fakeRunner([
      [/daemon status/, { code: 0, stdout: "{}" }],
      [/task find --waiting-on/, { code: 0, stdout: JSON.stringify({ items: [{ ...task, waits }] }) }],
    ]).run;
    expect((await gather(cfg, read([other, user]), NOW)).board.waits).toHaveLength(1);
    expect((await gather(cfg, read([other]), NOW)).board.waits).toBeNull();
  });
});

describe("config", () => {
  test("the example map parses, but loadConfig refuses its example session ids", () => {
    const path = join(import.meta.dir, "..", "orchestration.example.yaml");
    const c = parseConfig(Bun.YAML.parse(readFileSync(path, "utf8")));
    expect(c.seats.map((s) => s.name)).toEqual(["orchestrator", "lead-example", "worker-example"]);
    expect(c.seats[1].schedule!.match).toBe("[lead-example tick]");
    expect(c.board.user).toBe("user-example");
    expect(() => loadConfig(path)).toThrow("example session ids");
  });
  test("bad values fail with the field name", () => {
    expect(() => parseConfig({ interval: "5 minutes", board: { user: "u" } })).toThrow("interval");
    expect(() => parseConfig({})).toThrow("board.user");
    expect(() => parseConfig({ board: { user: "u" }, seats: [{ name: "x", session: "nope" }] })).toThrow("seats[0].session");
    expect(() => parseConfig({ board: { user: "u" }, seats: [{ name: "x", session: "ses_testa", quiet: [{ after: "1h", severity: "bad" }] }] })).toThrow("severity");
  });
});

describe("checks", () => {
  const cfg = testConfig();
  const { findings, evaluated } = runChecks(cfg, snapshot());
  const by = Object.fromEntries(findings.map((f) => [f.key, f]));

  test("finds exactly the expected issues", () => {
    expect(Object.keys(by).sort()).toEqual([
      "background.missing:lead-a", "board.disabled_owner:work", "board.stale:work", "board.triage:work", "board.user_waits:work",
      "delivery.session_mismatch:mismatch", "delivery.unreachable:unreach", "fleet.awaiting_approval:all", "identity.disabled:old",
      "schedule.missing:ticker-a", "session.approval:approver", "session.missing:gone", "session.quiet:lead-a", "session.state:broken",
    ]);
  });
  test("severities follow the map", () => {
    expect(by["session.quiet:lead-a"].severity).toBe("warn"); // 13h idle: past 12h, before 48h
    expect(by["schedule.missing:ticker-a"].severity).toBe("error");
    expect(by["board.user_waits:work"].severity).toBe("info");
  });
  test("schedule evidence names the last failed send", () => {
    expect(by["schedule.missing:ticker-a"].evidence.join("\n")).toContain("sch_0: failed");
  });
  test("board issues group per board, skip the health board, and hide PRIVATE titles", () => {
    const ev = by["board.stale:work"].evidence.join("\n");
    expect(ev).toContain(`${ref("work", 2)} (`);
    expect(ev).not.toContain("Old work"); // titles never reach the health board
    expect(ev.split("\n")).toContain(`${ref("work", 3)}`);
    expect(ev).not.toContain("secret");
    expect(ev).not.toContain("#1 ");
    expect(by["board.disabled_owner:work"].evidence.join()).not.toContain("#7");
  });
  test("awaiting approval skips seats and fresh sessions", () => {
    expect(by["fleet.awaiting_approval:all"].evidence).toHaveLength(1);
    expect(by["fleet.awaiting_approval:all"].evidence[0]).toContain("ses_testx");
  });
  test("a disabled seat is evaluated with no finding, so its old issues resolve", () => {
    for (const p of ["seat", "schedule", "identity", "delivery"]) expect(evaluated.has(`${p}:frozen`)).toBe(true);
    expect(findings.some((f) => f.key.endsWith(":frozen"))).toBe(false);
    expect(evaluated.has("seat:lead-a")).toBe(true);
  });
  test("fleet down gives one critical and evaluates no seat", () => {
    const s = snapshot();
    s.fleet = { ...s.fleet, up: false, error: "exit 3" };
    const r = runChecks(cfg, s);
    expect(r.findings.filter((f) => f.check.startsWith("session") || f.check.startsWith("schedule"))).toHaveLength(0);
    expect(r.findings.find((f) => f.key === "fleet.unreachable:fleetd")!.severity).toBe("critical");
    expect([...r.evaluated].some((e) => e.startsWith("seat:") && e !== "seat:frozen")).toBe(false);
  });
  test("every session read failing is one critical, not one issue per seat", () => {
    const s = snapshot();
    for (const k of Object.keys(s.fleet.sessions)) s.fleet.sessions[k] = { error: "socket closed" };
    const r = runChecks(cfg, s);
    expect(r.findings.filter((f) => f.severity === "critical")).toHaveLength(1);
    expect(r.findings.filter((f) => f.key.startsWith("session."))).toHaveLength(0);
  });
  test("schedule check is skipped while the session runs", () => {
    const s = snapshot();
    (s.fleet.sessions["ses_testb"] as any).state = "running";
    expect(runChecks(cfg, s).findings.some((f) => f.key === "schedule.missing:ticker-a")).toBe(false);
  });
});

describe("gather (fake CLI)", () => {
  const cfg = testConfig();
  test("fleet down: no other fleet call is made (nothing auto-starts fleetd)", async () => {
    const { run, calls } = fakeRunner([[/^fleet --json daemon status/, { code: 3, stderr: "not running" }], [/^board --json daemon status/, { code: 3 }]]);
    const s = await gather(cfg, run, NOW);
    expect(s.fleet.up).toBe(false);
    expect(s.board.up).toBe(false);
    expect(calls.filter((c) => c.startsWith("fleet"))).toEqual(["fleet --json daemon status"]);
    expect(calls.filter((c) => c.startsWith("board"))).toEqual(["board --json daemon status"]);
  });
  test("parses session show, scheduled list and agent show", async () => {
    const raw = fx("snapshot.json");
    const a = "ses_testa";
    const { run, calls } = fakeRunner([
      [/daemon status/, { code: 0, stdout: "{}" }],
      [new RegExp(`session show ${a}`), { code: 0, stdout: JSON.stringify(raw.sessions[a]) }],
      [/session show/, { code: 1, stderr: "fleet: session not found" }],
      [/scheduled list --all/, { code: 0, stdout: JSON.stringify([raw.failed_send]) }],
      [/scheduled list/, { code: 0, stdout: JSON.stringify(raw.scheduled) }],
      [/agent show lead-a/, { code: 0, stdout: JSON.stringify({ agent: raw.agents["lead-a"] }) }],
      [/board list/, { code: 0, stdout: JSON.stringify({ items: raw.boards }) }],
      [/status list/, { code: 0, stdout: JSON.stringify({ statuses: [] }) }],
      [/task list -b health/, { code: 0, stdout: JSON.stringify({ items: [] }) }],
      [/--status Triage/, { code: 5, stderr: "status not found" }],
      [/task (list|find)/, { code: 0, stdout: JSON.stringify({ items: [] }) }],
      [/session list/, { code: 0, stdout: "[]" }],
      [/^fleet status/, { code: 0, stdout: "pid 1\nsubscriber resets 0\n", stderr: "fleet: note: fleetd is older than this CLI; restart it\n" }],
    ]);
    const s = await gather(cfg, run, NOW);
    expect((s.fleet.sessions[a] as any).state).toBe("running");
    expect(s.fleet.sessions["ses_testc"]).toEqual({ missing: true });
    expect(s.fleet.scheduled![0].text).toBe("[tick] monitor pass");
    expect(s.fleet.recentSends["ses_testb"][0].error).toContain("conflict");
    expect((s.board.agents["lead-a"] as any).channels[0].session).toBe(a);
    expect(s.fleet.statusWarnings).toEqual(["fleet: note: fleetd is older than this CLI; restart it"]);
    expect(s.board.triage.work).toEqual([]);
    // read-only: no command that changes fleet or the board
    expect(calls.filter((c) => /\b(send|steer|park|stop|resume|schedule |answer|create|update|move|comment|attach)\b/.test(c))).toEqual([]);
  });
});
