import { describe, expect, setDefaultTimeout, test } from "bun:test";

setDefaultTimeout(60_000);
import { apply, cliWriter, redact, scrub } from "../src/board";
import { runChecks } from "../src/checks";
import { gather, toSession } from "../src/gather";
import { rebuild } from "../src/lifecycle";
import { csv, hygiene } from "../src/reports";
import { ref, emptyState, FakeBoard, fakeRunner, finding, H, NOW, snapshot, STATUSES, step, testConfig } from "./helpers";
import { saved } from "./helpers";

const cfg = testConfig();
const Q = "session.quiet:lead-a";
const EV = ["seat:lead-a", "fleet"];
const GH = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4";

describe("copied credentials are removed", () => {
  test("common token shapes and labelled secrets", () => {
    const t = `fix ${GH} and sk-${"x".repeat(20)} xoxb-${"1".repeat(12)} AKIA${"A".repeat(16)} token=supersecretvalue Bearer abcdefghijkl`;
    const r = redact(t);
    for (const bad of [GH, "sk-xxxx", "xoxb-1", "AKIAAAAA", "supersecretvalue", "abcdefghijkl"]) expect(r).not.toContain(bad);
    expect(r).toContain("fix [redacted]");
    expect(redact("monitor tick")).toBe("monitor tick"); // no false positive on ordinary words
  });
  test("the writer and the CSV both redact", async () => {
    const { run, stdins, calls } = fakeRunner([[/task create/, { code: 0, stdout: '{"item":{"id":"tsk_1","number":1}}' }]]);
    await cliWriter(cfg, run, "brd_h").create({ title: `t ${GH}`, description: `${ref("work", 2)} ${GH}`, priority: "low", fields: {}, idempotencyKey: "k" });
    expect([...stdins, ...calls].join("\n")).not.toContain(GH);
    expect(csv(`title ${GH}`)).not.toContain(GH);
    expect(scrub(`@x ${GH}`)).toBe("＠x [redacted]");
  });
});

describe("a write refuses a task whose status changed since the loop read it", () => {
  test("a person dismissed it after the snapshot", async () => {
    const show = JSON.stringify({ item: { id: "tsk_1", board_id: "brd_h", version: 3, status_id: "sts_4", created_by: { name: "supervisor" }, fields: { "supervisor.key": Q } } });
    const { run, calls } = fakeRunner([[/task show/, { code: 0, stdout: show }], [/./, { code: 0, stdout: "{}" }]]);
    const w = cliWriter(cfg, run, "brd_h");
    await expect(w.move("tsk_1", { key: Q, status: "sts_3" }, "Open", "back")).rejects.toThrow("changed status");
    expect(calls.filter((c) => c.includes("task move"))).toEqual([]);
  });
});


describe("delivery health from the channel list", () => {
  test("no aggregate field: a degraded channel is still found, and the mismatch check runs", () => {
    const s = snapshot();
    for (const a of Object.values(s.board.agents)) (a as any).delivery = null;
    const keys = runChecks(cfg, s).findings.map((f) => f.key);
    expect(keys).toContain("delivery.unreachable:unreach");
    expect(keys).toContain("delivery.session_mismatch:mismatch");
    expect(keys).not.toContain("delivery.unreachable:lead-a");
  });
});

describe("a rebuilt Resolved task is never reopened", () => {
  test("the board does not say who resolved it", async () => {
    const board = new FakeBoard();
    let state = emptyState();
    await step(cfg, board, state, [finding(Q)], EV, NOW);
    await step(cfg, board, state, [finding(Q)], EV, NOW + 1);
    board.human("tsk_1", "Resolved");
    state = rebuild(cfg, board.list(), STATUSES);
    expect(state.issues[Q].mode).toBe("quiet");
    await step(cfg, board, state, [finding(Q)], EV, NOW + H);
    expect((await step(cfg, board, state, [finding(Q)], EV, NOW + 2 * H)).writes).toEqual([]);
  });
});

describe("Triage pages", () => {
  test("a failed later page leaves the board unevaluated", async () => {
    const { run } = fakeRunner([
      [/^fleet --json daemon status/, { code: 3 }],
      [/daemon status/, { code: 0, stdout: "{}" }],
      [/board list/, { code: 0, stdout: JSON.stringify({ items: [{ id: "brd_w", slug: "work" }] }) }],
      [/--status Triage .*--after/, { code: 1, stderr: "boom" }],
      [/--status Triage/, { code: 0, stdout: JSON.stringify({ items: [], next: "p2" }) }],
      [/./, { code: 0, stdout: JSON.stringify({ items: [] }) }],
    ]);
    const s = await gather(testConfig({ seats: [] }), run, NOW);
    expect(s.board.triage.work).toBeUndefined();
  });
});

describe("a daemon that goes away mid-loop gets no more calls", () => {
  test("after the first 'could not reach or start', later fleet calls are skipped", async () => {
    const { run, calls } = fakeRunner([
      [/^fleet --json daemon status/, { code: 0, stdout: "{}" }],
      [/^fleet/, { code: 1, stderr: "fleet: could not reach or start the fleet daemon: failed to launch x" }],
      [/^board --json daemon status/, { code: 3 }],
    ]);
    const s = await gather(cfg, run, NOW);
    expect(s.fleet.up).toBe(false);
    expect(calls.filter((c) => c.startsWith("fleet"))).toHaveLength(2); // the probe and one failed read
  });
});

describe("more cases", () => {
  test("an issue of a seat removed from the map resolves", async () => {
    const board = new FakeBoard();
    const state = emptyState();
    const K = "session.quiet:retired";
    await step(cfg, board, state, [finding(K)], ["seat:retired"], NOW);
    await step(cfg, board, state, [finding(K)], ["seat:retired"], NOW + 1);
    await step(cfg, board, state, [], [], NOW + 2);
    await step(cfg, board, state, [], [], NOW + 3);
    expect(board.status(state.issues[K].taskId)).toBe("Resolved");
  });
  test("a lost create reply and a person who closed the task: adopted as quiet, never filed again", async () => {
    const board = new FakeBoard();
    const state = emptyState();
    const real = board.create.bind(board);
    board.create = async (i) => { await real(i); throw new Error("timeout"); };
    await step(cfg, board, state, [finding(Q)], EV, NOW);
    await step(cfg, board, state, [finding(Q)], EV, NOW + 1);
    board.create = real;
    board.human("tsk_1", "Dismissed");
    const r = await step(cfg, board, state, [finding(Q)], EV, NOW + 2);
    expect(r.writes).toEqual([]);
    expect(state.issues[Q].mode).toBe("quiet");
    expect(board.tasks.size).toBe(1);
  });
  test("a PRIVATE task's evidence line is only its reference", () => {
    const line = runChecks(cfg, snapshot()).findings.find((f) => f.key === "board.stale:work")!.evidence.find((e) => e.startsWith(`${ref("work", 3)}`));
    expect(line).toBe(`${ref("work", 3)}`);
  });
});
