// Second-round fixes: each test failed before its fix. Invented data only; temp folders under /tmp.
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, existsSync, linkSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runChecks } from "../src/checks";
import { parseConfig } from "../src/config";
import { gather, type Runner } from "../src/gather";
import { privateDir, privateSize } from "../src/safefs";
import { redact } from "../src/text";
import { emptyState, FakeBoard, finding, H, NOW, removeTemps, snapshot, step, testConfig, tmpDir } from "./helpers";

setDefaultTimeout(60_000);
afterAll(removeTemps);

describe("M-04: the approval alert follows reports.include_titles", () => {
  const stuck = () => {
    const snap = snapshot();
    snap.fleet.awaiting = [{ id: "ses_testz", title: "Invented private title", state: "awaiting_approval", last_active_at: NOW - 30 * H, depth: 1 } as any];
    return snap;
  };
  const alert = (include: boolean) => runChecks(testConfig({ reports: { include_titles: include } }), stuck()).findings
    .find((f) => f.key === "fleet.awaiting_approval:all")!;
  test("default: the session id only, no title", () => {
    const a = alert(false);
    expect(a.evidence.join("\n")).toContain("ses_testz");
    expect(JSON.stringify(a)).not.toContain("Invented private title");
  });
  test("include_titles: true adds the title", () => {
    expect(alert(true).evidence.join("\n")).toContain("Invented private title");
  });
});

describe("M-05: native board tokens are redacted without a label or a word boundary", () => {
  const token = "bat_" + "Q7".repeat(26); // invented: bat_ and 52 base32 characters
  test.each([
    ["alone", token],
    ["after letters", `xyz${token}`],
    ["after digits, in JSON", `{"note":"9${token}"}`],
    ["lower case", token.toLowerCase()],
    ["wrapped across a line break", `${token.slice(0, 30)}\n${token.slice(30)}`],
  ])("%s", (_name, text) => {
    const out = redact(text);
    expect(out).toContain("[redacted]");
    expect(out).not.toContain(token.slice(4, 24));
    expect(out.toLowerCase()).not.toContain(token.slice(4, 24).toLowerCase());
  });
  test("a clipped token (20 characters) is still redacted", () => {
    expect(redact(token.slice(0, 24))).toBe("[redacted]");
  });
});

describe("M-12: a person who reopens and closes a resolved task between loops wins", () => {
  const cfg = testConfig();
  const Q = "session.quiet:lead-a";
  const EV = ["seat:lead-a", "fleet"];
  test("the supervisor does not reopen that task", async () => {
    const board = new FakeBoard();
    const state = emptyState();
    await step(cfg, board, state, [finding(Q)], EV, NOW);
    await step(cfg, board, state, [finding(Q)], EV, NOW + 1);
    const id = state.issues[Q].taskId;
    await step(cfg, board, state, [], EV, NOW + H);
    await step(cfg, board, state, [], EV, NOW + 2 * H);
    expect(board.status(id)).toBe("Resolved");
    expect(state.issues[Q].mode).toBe("resolved");
    board.human(id, "Open");
    board.human(id, "Resolved");
    await step(cfg, board, state, [finding(Q)], EV, NOW + 3 * H);
    const r = await step(cfg, board, state, [finding(Q)], EV, NOW + 4 * H);
    expect(r.writes.filter((w) => w.startsWith(`move ${id}`))).toEqual([]);
    expect(board.status(id)).toBe("Resolved");
    expect(state.issues[Q].mode).toBe("quiet");
  });
});

describe("M-13: lock_port", () => {
  test.each([0, -1, 65536, 1.5, "47391"])("%p is refused", (port) => {
    expect(() => testConfig({ lock_port: port })).toThrow("lock_port");
  });
  test("a valid port is kept", () => {
    expect(testConfig({ lock_port: 47400 }).lock_port).toBe(47400);
  });
});

/** A runner whose second fleet `daemon status` fails, as if fleetd stopped during the loop. */
function stoppingFleet(): { run: Runner; calls: string[] } {
  const calls: string[] = [];
  let probes = 0;
  const run: Runner = async (bin, args) => {
    const line = `${bin.split("/").pop()} ${args.join(" ")}`;
    calls.push(line);
    if (line === "fleet --json daemon status") return ++probes === 1 ? { code: 0, stdout: "{}", stderr: "" } : { code: 3, stdout: "", stderr: "fleetd is not running" };
    if (line.startsWith("fleet ")) return { code: 0, stdout: line.includes("session show") ? "{}" : "[]", stderr: "" };
    return { code: 3, stdout: "", stderr: "board down" };
  };
  return { run, calls };
}

describe("M-14: a failed second fleet probe voids the fleet readings", () => {
  test("fleet is down, its readings are empty, and fleet status is not called", async () => {
    const { run, calls } = stoppingFleet();
    const s = await gather(testConfig(), run, NOW);
    expect(s.fleet.up).toBe(false);
    expect(s.fleet.awaiting).toBeNull();
    expect(s.fleet.scheduled).toBeNull();
    expect(s.fleet.sessions).toEqual({});
    expect(calls).not.toContain("fleet status");
  });
});

describe("B-30: a board list row with another shape leaves the scope unevaluated", () => {
  test("an empty object in the health task list gives no task list", async () => {
    const run: Runner = async (bin, args) => {
      const line = `${bin.split("/").pop()} ${args.join(" ")}`;
      if (line.startsWith("fleet")) return { code: 3, stdout: "", stderr: "down" };
      if (line.includes("daemon status")) return { code: 0, stdout: "{}", stderr: "" };
      if (line.includes("board list")) return { code: 0, stdout: JSON.stringify({ items: [{ id: "brd_h", slug: "health" }] }), stderr: "" };
      if (line.includes("task list -b health")) return { code: 0, stdout: JSON.stringify({ items: [{}] }), stderr: "" };
      return { code: 0, stdout: JSON.stringify({ items: [], statuses: [] }), stderr: "" };
    };
    const s = await gather(testConfig(), run, NOW);
    expect(s.board.boards).toEqual([{ id: "brd_h", slug: "health" }]);
    expect(s.board.healthTasks).toBeNull();
  });
});

describe("B-04 and M-24: safe folders and files", () => {
  test("a missing folder below a linked ancestor is not created", () => {
    const dir = tmpDir("sup-r2-");
    const other = join(dir, "other");
    mkdirSync(other, { mode: 0o700 });
    symlinkSync(other, join(dir, "link"));
    expect(() => privateDir(join(dir, "link", "new", "state"))).toThrow("link");
    expect(existsSync(join(other, "new"))).toBe(false);
  });
  test("rotation refuses a shared log file and a log file with two names", () => {
    const dir = tmpDir("sup-r2-");
    const shared = join(dir, "shared.log");
    writeFileSync(shared, "x", { mode: 0o600 });
    chmodSync(shared, 0o644);
    expect(() => privateSize(shared)).toThrow("private regular file");
    const one = join(dir, "one.log");
    writeFileSync(one, "x", { mode: 0o600 });
    linkSync(one, join(dir, "two.log"));
    expect(() => privateSize(one)).toThrow("private regular file");
  });
  test("a FIFO in place of the state file is refused without blocking", () => {
    const dir = tmpDir("sup-r2-");
    const state = join(dir, "state");
    mkdirSync(state, { mode: 0o700 });
    const fifo = join(state, "state.json");
    expect(Bun.spawnSync(["mkfifo", "-m", "600", fifo]).exitCode).toBe(0);
    // A child process with a deadline: a blocking open would hang this test file.
    const r = Bun.spawnSync([process.execPath, join(import.meta.dir, "fixtures", "read-private.ts"), fifo], { timeout: 15_000 });
    expect(r.exitCode).toBe(1);
    expect(r.stderr.toString()).toContain("private regular file");
  });
});
