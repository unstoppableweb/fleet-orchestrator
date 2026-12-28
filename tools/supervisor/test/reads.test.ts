import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";

setDefaultTimeout(60_000);
afterAll(removeTemps);
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { apply, cliWriter, noMentions } from "../src/board";
import { runChecks } from "../src/checks";
import { gather, makeRunner, readCapped } from "../src/gather";
import { csv, configReview, hygiene } from "../src/reports";
import { toSession } from "../src/gather";
import { ref, emptyState, FakeBoard, fakeRunner, finding, H, NOW, snapshot, STATUSES, step, testConfig } from "./helpers";
import { freePort, removeTemps, tmpDir } from "./helpers";
import { saved } from "./helpers";

const cfg = testConfig();
const Q = "session.quiet:lead-a";
const EV = ["seat:lead-a", "fleet"];

async function opened() {
  const board = new FakeBoard();
  const state = emptyState();
  await step(cfg, board, state, [finding(Q)], EV, NOW);
  await step(cfg, board, state, [finding(Q)], EV, NOW + 1);
  return { board, state, id: state.issues[Q].taskId };
}

test("copies short views from a reused buffer and drains overflow", async () => {
  const expected = "aé!".repeat(16);
  const bytes = new TextEncoder().encode(expected);

  for (const limit of [bytes.length, bytes.length - 1]) {
    const buffer = Buffer.alloc(4096);
    const view = buffer.subarray(5, 6);
    let offset = 0;
    let drained = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset === bytes.length) {
          drained = true;
          controller.close();
          return;
        }
        view[0] = bytes[offset++];
        controller.enqueue(view);
      },
    }, { highWaterMark: 0 });

    expect(await readCapped(stream, limit)).toBe(limit === bytes.length ? expected : null);
    expect(drained).toBe(true);
  }
});

describe("never start a daemon", () => {
  test("the runner passes an allow-listed environment: no fleet session variables", async () => {
    const out = tmpDir("sup-env-");
    const script = join(out, "env.sh");
    writeFileSync(script, `#!/bin/sh\nprintf '%s|%s|%s' "$FLEET_SESSION_ID" "$BOARD_NOTICE" "$BOARD_AGENT"\n`, { mode: 0o755 });
    process.env.FLEET_SESSION_ID = "ses_noleak";
    const r = await makeRunner({ ...cfg, paths: { ...cfg.paths, path: "/usr/bin:/bin" } })(script, []);
    expect(r.stdout).toBe("|0|");
    delete process.env.FLEET_SESSION_ID;
  });
  test("a daemon that is still starting counts as down", async () => {
    const { run, calls } = fakeRunner([[/^fleet --json daemon status/, { code: 0, stdout: '{"state":"starting","pid":5}' }], [/^board --json daemon status/, { code: 3 }]]);
    const s = await gather(cfg, run, NOW);
    expect(s.fleet.up).toBe(false);
    expect(calls.filter((c) => c.startsWith("fleet"))).toHaveLength(1);
  });
});

describe("a failed read never clears an issue", () => {
  test("no scheduled-send list: the schedule scope is not evaluated", () => {
    const s = snapshot();
    s.fleet.scheduled = null;
    const r = runChecks(cfg, s);
    expect(r.evaluated.has("schedule:ticker-a")).toBe(false);
    expect(r.evaluated.has("seat:ticker-a")).toBe(true);
  });
  test("delivery not visible: the delivery scope is not evaluated", () => {
    const s = snapshot();
    Object.assign(s.board.agents["unreach-id"], { delivery: null, channels: undefined });
    const r = runChecks(cfg, s);
    expect(r.evaluated.has("delivery:unreach")).toBe(false);
    expect(r.evaluated.has("identity:unreach")).toBe(true);
  });
  test("a board whose Triage read failed is not evaluated; the others are", () => {
    const s = snapshot();
    delete s.board.triage.work;
    const r = runChecks(cfg, s);
    expect(r.evaluated.has("board.triage:work")).toBe(false);
    expect(r.evaluated.has("board.triage:quiet")).toBe(true);
  });
  test("an open schedule issue stays open while the list cannot be read", async () => {
    const board = new FakeBoard();
    const state = emptyState();
    const K = "schedule.missing:ticker-a";
    await step(cfg, board, state, [finding(K, "error")], ["schedule:ticker-a"], NOW);
    await step(cfg, board, state, [finding(K, "error")], ["schedule:ticker-a"], NOW + 1);
    for (let i = 2; i < 6; i++) await step(cfg, board, state, [], ["seat:ticker-a", "fleet"], NOW + i);
    expect(board.status(state.issues[K].taskId)).toBe("Open");
  });
});

describe("Dismissed", () => {
  test("clears must be consecutive: miss, hit, miss does not count as cleared", async () => {
    const { board, state, id } = await opened();
    board.human(id, "Dismissed");
    await step(cfg, board, state, [finding(Q)], EV, NOW + H);
    await step(cfg, board, state, [], EV, NOW + 2 * H);
    await step(cfg, board, state, [finding(Q)], EV, NOW + 3 * H);
    await step(cfg, board, state, [], EV, NOW + 4 * H);
    expect(state.issues[Q].clearedWhileQuiet).toBeFalsy();
    await step(cfg, board, state, [finding(Q)], EV, NOW + 5 * H);
    expect((await step(cfg, board, state, [finding(Q)], EV, NOW + 6 * H)).writes).toEqual([]);
    expect(board.tasks.size).toBe(1);
  });
  test("a task the supervisor resolved and a person then dismissed is never reopened", async () => {
    const { board, state, id } = await opened();
    await step(cfg, board, state, [], EV, NOW + H);
    await step(cfg, board, state, [], EV, NOW + 2 * H);
    expect(board.status(id)).toBe("Resolved");
    board.human(id, "Dismissed");
    await step(cfg, board, state, [finding(Q)], EV, NOW + 3 * H);
    const r = await step(cfg, board, state, [finding(Q)], EV, NOW + 4 * H);
    expect(r.writes).toEqual([]);
    expect(board.status(id)).toBe("Dismissed");
    expect(state.issues[Q].mode).toBe("quiet");
  });
});

describe("a create whose reply was lost", () => {
  test("is adopted on the next loop, never filed twice", async () => {
    const board = new FakeBoard();
    const state = emptyState();
    const real = board.create.bind(board);
    board.create = async (i) => { await real(i); throw new Error("timeout: outcome unknown"); };
    await step(cfg, board, state, [finding(Q)], EV, NOW);
    await step(cfg, board, state, [finding(Q)], EV, NOW + 1);
    expect(board.tasks.size).toBe(1);
    expect(state.issues[Q]).toBeUndefined();
    board.create = real;
    const r = await step(cfg, board, state, [finding(Q)], EV, NOW + 2);
    expect(r.notes.join()).toContain(`adopted ${ref("health", 1)}`);
    expect(r.writes.filter((w) => w.startsWith("create"))).toEqual([]);
    expect(board.tasks.size).toBe(1);
  });
});

describe("a partial rolling report resumes", () => {
  test("a create whose reply was lost: the retry resumes that task and closes only earlier periods", async () => {
    const board = new FakeBoard();
    const state = emptyState();
    const all = [1, 2, 3].map((n) => toSession({ id: `ses_test${n}`, title: `S${n}`, state: { state: "stopped" }, last_active_at: NOW - 10 * 24 * H }));
    await apply(cfg, board, [saved(hygiene(cfg, NOW, all, {}, [], STATUSES, "2030-09-09", () => true))], state, new Map(), () => {}, () => {}); // last week's, still open
    const real = board.create.bind(board);
    board.create = async (i) => { await real(i); throw new Error("timeout"); };
    await apply(cfg, board, [saved(hygiene(cfg, NOW, all, {}, board.list(), STATUSES, "2030-09-16", () => true))], state, new Map(board.list().map((t) => [t.id, t])), () => {}, () => {});
    expect(state.periodic["hygiene.sessions"]).toBe("2030-09-09");
    board.create = real;
    const r2 = saved(hygiene(cfg, NOW, all, {}, board.list(), STATUSES, "2030-09-16", () => true));
    expect(r2.existing?.number).toBe(2);
    expect(r2.close.map((c) => c.id)).toEqual(["tsk_1"]); // never its own period
    await apply(cfg, board, [r2], state, new Map(board.list().map((t) => [t.id, t])), () => {}, () => {});
    expect(board.tasks.size).toBe(2);
    expect(board.status("tsk_1")).toBe("Resolved");
    expect(board.tasks.get("tsk_1")!.comments).toEqual([`Replaced by ${ref("health", 2)}.`]);
    expect(state.periodic["hygiene.sessions"]).toBe("2030-09-16");
  });
});

describe("the writer", () => {
  const item = (board: string, by = "supervisor") => JSON.stringify({ item: { id: "tsk_1", number: 1, board_id: board, version: 7, created_by: { name: by }, fields: { "supervisor.key": Q } } });
  test("refuses a move when the wait list is invalid", async () => {
    const shown = JSON.parse(item("brd_h"));
    shown.item.waits = null;
    const { run, calls } = fakeRunner([[/task show/, { code: 0, stdout: JSON.stringify(shown) }]]);
    const w = cliWriter(cfg, run, "brd_h");
    await expect(w.move("tsk_1", { key: Q }, "Resolved", "Cleared")).rejects.toThrow("unreadable waits");
    expect(calls.filter(c => c.includes("task move"))).toEqual([]);
  });
  test("no copied text can become a mention", async () => {
    const { run, calls, stdins } = fakeRunner([[/task create/, { code: 0, stdout: '{"item":{"id":"tsk_1","number":1}}' }], [/task show/, { code: 0, stdout: item("brd_h") }], [/./, { code: 0, stdout: "{}" }]]);
    const w = cliWriter(cfg, run, "brd_h");
    await w.create({ title: "x @mallory", description: `evidence: ${ref("work", 2)} ping @mallory`, priority: "low", fields: {}, idempotencyKey: "k" });
    await w.note("tsk_1", { key: Q }, "Still open. @mallory");
    await w.move("tsk_1", { key: Q }, "Resolved", "Cleared @mallory");
    expect([...calls, ...stdins].join("\n")).not.toContain("@mallory");
    expect(stdins[0]).toContain("＠mallory");
    expect(calls.find((c) => c.includes("task move"))).toContain("--if-version 7");
    expect(noMentions("a@b")).toBe("a＠b");
  });
  test("refuses a write to a task that moved to another board or is not ours", async () => {
    for (const body of [item("brd_other"), item("brd_h", "someone-else")]) {
      const { run, calls } = fakeRunner([[/task show/, { code: 0, stdout: body }], [/./, { code: 0, stdout: "{}" }]]);
      const w = cliWriter(cfg, run, "brd_h");
      await expect(w.update("tsk_1", { key: Q }, { description: "x" })).rejects.toThrow("refused");
      await expect(w.note("tsk_1", { key: Q }, "x")).rejects.toThrow("refused");
      expect(calls.filter((c) => /task update|comment add/.test(c))).toEqual([]);
    }
  });
});

describe("CSV cells", () => {
  test("formula-leading values stay text", () => {
    expect(csv("=HYPERLINK(\"x\")")).toBe(`"'=HYPERLINK(""x"")"`);
    for (const v of ["+1", "-1", "@SUM(A1)", "\tx"]) expect(csv(v).replace(/^"/, "").startsWith("'")).toBe(true);
    expect(csv("plain, text")).toBe('"plain, text"');
  });
});

describe("one supervisor at a time", () => {
  test("a second supervisor exits 2 while the lock port is held", async () => {
    const dir = tmpDir("sup-lock-");
    const port = freePort();
    const conf = join(dir, "c.yaml");
    writeFileSync(conf, Bun.YAML.stringify({ ...Bun.YAML.parse(await Bun.file(join(import.meta.dir, "fixtures", "config.yaml")).text()) as object, lock_port: port, config_review: { enabled: false }, hygiene: { enabled: false } }));
    const main = join(import.meta.dir, "..", "src", "main.ts");
    const args = ["--once", "--config", conf, "--state-dir", join(dir, "s"), "--log-dir", join(dir, "l")];
    // This test holds the port itself, the way a running supervisor does, and closes it without any signal.
    const holder = Bun.listen({ hostname: "127.0.0.1", port, socket: { open(s) { s.end(); }, data() {} } });
    try {
      expect(Bun.spawnSync([process.execPath, "run", main, ...args]).exitCode).toBe(2);
    } finally {
      holder.stop(true);
    }
    expect(Bun.spawnSync([process.execPath, "run", main, ...args]).exitCode).not.toBe(2); // the lock is free again
  });
});

describe("timeouts send no signal", () => {
  test("a call past its deadline returns 124 at once and blocks new calls to that CLI until it ends", async () => {
    const dir = tmpDir("sup-slow-");
    const slow = join(dir, "slow.sh");
    writeFileSync(slow, `#!/bin/sh\nsleep 2\necho done\n`, { mode: 0o755 });
    const run = makeRunner({ ...cfg, command_timeout: 200, paths: { ...cfg.paths, path: "/usr/bin:/bin" } });
    const t0 = Date.now();
    const first = await run(slow, []);
    expect(first.code).toBe(124);
    expect(Date.now() - t0).toBeLessThan(1500);
    expect((await run(slow, [])).stderr).toContain("still runs");
    await Bun.sleep(2500); // the first call ends by itself
    expect((await run(slow, [], { timeout: 5000 })).stdout.trim()).toBe("done");
  });
});
