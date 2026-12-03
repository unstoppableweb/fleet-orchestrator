import { describe, expect, setDefaultTimeout, test } from "bun:test";

setDefaultTimeout(60_000);
import { parseFooter, rebuild } from "../src/lifecycle";
import { configReview, currentPeriod, hygiene } from "../src/reports";
import { toSession } from "../src/gather";
import { ref, emptyState, FakeBoard, finding, H, NOW, snapshot, STATUSES, step, testConfig } from "./helpers";
import { saved } from "./helpers";

const cfg = testConfig();
const Q = "session.quiet:lead-a";
const EV = ["seat:lead-a", "fleet"];

async function opened(board = new FakeBoard(), state = emptyState(), sev: "warn" | "error" = "warn") {
  await step(cfg, board, state, [finding(Q, sev)], EV, NOW);
  await step(cfg, board, state, [finding(Q, sev)], EV, NOW + 5 * 6e4);
  return { board, state, id: state.issues[Q].taskId };
}

describe("issue lifecycle", () => {
  test("opens only after the condition holds for open_after_loops (flap guard)", async () => {
    const board = new FakeBoard();
    const state = emptyState();
    expect((await step(cfg, board, state, [finding(Q)], EV, NOW)).writes).toEqual([]);
    expect((await step(cfg, board, state, [finding(Q)], EV, NOW + 1)).writes).toEqual(["create tsk_1 " + Q]);
    const t = board.tasks.get("tsk_1")!;
    expect(t.priority).toBe("medium");
    expect(parseFooter(t.description)!.key).toBe(Q);
    expect(t.fields!["supervisor.key"]).toBe(Q);
  });
  test("a one-loop blip never opens a task", async () => {
    const board = new FakeBoard();
    const state = emptyState();
    await step(cfg, board, state, [finding(Q)], EV, NOW);
    await step(cfg, board, state, [], EV, NOW + 1);
    await step(cfg, board, state, [finding(Q)], EV, NOW + 2);
    expect(board.log).toEqual([]);
  });
  test("critical opens on the first loop", async () => {
    const board = new FakeBoard();
    await step(cfg, board, emptyState(), [finding("fleet.unreachable:fleetd", "critical")], ["fleet"], NOW);
    expect(board.tasks.get("tsk_1")!.priority).toBe("urgent");
  });
  test("no write while nothing material changes; one update on a severity change; a still-open comment after 6h", async () => {
    const { board, state, id } = await opened();
    expect((await step(cfg, board, state, [finding(Q)], EV, NOW + H)).writes).toEqual([]);
    expect((await step(cfg, board, state, [finding(Q, "error")], EV, NOW + 2 * H)).writes).toEqual([`update ${id}`, `note ${id}`]);
    expect(board.tasks.get(id)!.priority).toBe("high");
    expect((await step(cfg, board, state, [finding(Q, "error")], EV, NOW + 3 * H)).writes).toEqual([]);
    expect((await step(cfg, board, state, [finding(Q, "error")], EV, NOW + 9 * H)).writes).toEqual([`note ${id}`]);
  });
  test("resolves after clear_after_loops clear loops; an unevaluated scope never clears", async () => {
    const { board, state, id } = await opened();
    await step(cfg, board, state, [], ["fleet"], NOW + H); // seat not evaluated (for example fleet was down)
    await step(cfg, board, state, [], ["fleet"], NOW + 2 * H);
    expect(board.status(id)).toBe("Open");
    expect((await step(cfg, board, state, [], EV, NOW + 3 * H)).writes).toEqual([]);
    expect((await step(cfg, board, state, [], EV, NOW + 4 * H)).writes).toEqual([`note ${id}`, `move ${id} Resolved`]);
  });
  test("a resolved issue that comes back is reopened, not duplicated", async () => {
    const { board, state, id } = await opened();
    await step(cfg, board, state, [], EV, NOW + H);
    await step(cfg, board, state, [], EV, NOW + 2 * H);
    await step(cfg, board, state, [finding(Q)], EV, NOW + 3 * H);
    const r = await step(cfg, board, state, [finding(Q)], EV, NOW + 4 * H);
    expect(r.writes).toEqual([`update ${id}`, `note ${id}`, `move ${id} Open`]);
    expect(board.tasks.size).toBe(1);
    expect(state.issues[Q].history.map((h) => h.ev)).toContain("reopened");
  });
  test("Dismissed stays quiet while the condition holds, and a new task opens only after it clears and comes back", async () => {
    const { board, state, id } = await opened();
    board.human(id, "Dismissed");
    for (let i = 1; i <= 4; i++) expect((await step(cfg, board, state, [finding(Q, "error")], EV, NOW + i * H)).writes).toEqual([]);
    await step(cfg, board, state, [], EV, NOW + 5 * H);
    await step(cfg, board, state, [], EV, NOW + 6 * H);
    expect(board.status(id)).toBe("Dismissed");
    await step(cfg, board, state, [finding(Q)], EV, NOW + 7 * H);
    const r = await step(cfg, board, state, [finding(Q)], EV, NOW + 8 * H);
    expect(r.writes).toEqual(["create tsk_2 " + Q]);
    expect(board.status(id)).toBe("Dismissed");
    expect(board.tasks.get("tsk_2")!.description).toContain(`health#${board.tasks.get(id)!.number}`);
  });
  test("Dismissed comes back after dismissed_quiet even if it never cleared", async () => {
    const { board, state, id } = await opened();
    board.human(id, "Dismissed");
    await step(cfg, board, state, [finding(Q)], EV, NOW + H);
    await step(cfg, board, state, [finding(Q)], EV, NOW + 8 * 24 * H);
    const r = await step(cfg, board, state, [finding(Q)], EV, NOW + 8 * 24 * H + 1);
    expect(r.writes).toEqual(["create tsk_2 " + Q]);
  });
  test("Acknowledged is kept while it holds and resolved when it clears", async () => {
    const { board, state, id } = await opened();
    board.human(id, "Acknowledged");
    expect((await step(cfg, board, state, [finding(Q)], EV, NOW + H)).writes).toEqual([]);
    expect(board.status(id)).toBe("Acknowledged");
    await step(cfg, board, state, [], EV, NOW + 2 * H);
    await step(cfg, board, state, [], EV, NOW + 3 * H);
    expect(board.status(id)).toBe("Resolved");
  });
  test("caps new tasks per loop; the most severe go first and the rest follow next loop", async () => {
    const board = new FakeBoard();
    const state = emptyState();
    const many = Array.from({ length: 8 }, (_, i) => finding(`board.stale:b${i}`, i === 7 ? "error" : "warn"));
    await step(cfg, board, state, many, ["board.stale"], NOW);
    const r = await step(cfg, board, state, many, ["board.stale"], NOW + 1);
    expect(r.writes).toHaveLength(5);
    expect(r.writes[0]).toContain("board.stale:b7");
    expect(r.deferred).toHaveLength(3);
    expect((await step(cfg, board, state, many, ["board.stale"], NOW + 2)).writes).toHaveLength(3);
  });
  test("never touches a task it did not create", async () => {
    const { board, state, id } = await opened();
    board.tasks.get(id)!.created_by = { name: "someone-else" };
    const r = await step(cfg, board, state, [finding(Q, "error")], EV, NOW + H);
    expect(r.writes).toEqual([]);
    expect(r.notes.join()).toContain("not ours");
  });
  test("a failed board write leaves the state unchanged, so the next loop retries", async () => {
    const board = new FakeBoard();
    const state = emptyState();
    await step(cfg, board, state, [finding(Q)], EV, NOW);
    board.fail = true;
    await step(cfg, board, state, [finding(Q)], EV, NOW + 1);
    expect(state.issues[Q]).toBeUndefined();
    board.fail = false;
    expect((await step(cfg, board, state, [finding(Q)], EV, NOW + 2)).writes).toEqual(["create tsk_1 " + Q]);
  });
  test("state rebuilds from the board footers and fields, with no duplicate task", async () => {
    const { board, id } = await opened();
    const fresh = rebuild(cfg, board.list(), STATUSES);
    expect(fresh.issues[Q].taskId).toBe(id);
    expect(fresh.issues[Q].scope).toBe("seat:lead-a");
    const r = await step(cfg, board, fresh, [finding(Q)], EV, NOW + H);
    expect(r.writes.filter((w) => w.startsWith("create"))).toEqual([]);
  });
});

describe("rolling reports", () => {
  test("periods: daily after the local time, weekly on the last scheduled day", () => {
    const d = new Date(2030, 8, 20, 8, 59); // Friday 08:59 local
    expect(currentPeriod(d.getTime(), "09:00")).toBeNull();
    expect(currentPeriod(new Date(2030, 8, 20, 9, 0).getTime(), "09:00")).toBe("2030-09-20");
    expect(currentPeriod(d.getTime(), "09:30", "mon")).toBe("2030-09-16");
    expect(currentPeriod(new Date(2030, 8, 23, 9, 0).getTime(), "09:30", "mon")).toBe("2030-09-16"); // Monday before 09:30
    expect(currentPeriod(new Date(2030, 8, 23, 9, 31).getTime(), "09:30", "mon")).toBe("2030-09-23");
  });
  test("config.review closes the open review and creates one new task", async () => {
    const board = new FakeBoard();
    const state = emptyState();
    const snap = snapshot();
    const first = configReview(cfg, snap, state, [], [], board.list(), STATUSES, "2030-09-19");
    await step(cfg, board, state, [], [], NOW); // no-op loop
    const { apply } = await import("../src/board");
    await apply(cfg, board, [first], state, new Map(board.list().map((t) => [t.id, t])), () => {}, () => {});
    const second = configReview(cfg, snap, state, [{ name: "stray", kind: "agent", state: "active" }], [toSession({ id: "ses_tests", title: "Long one", state: { state: "idle" }, depth: 0, created_at: NOW - 48 * H, last_active_at: NOW - H })], board.list(), STATUSES, "2030-09-20");
    expect(second.close.map((c) => c.id)).toEqual(["tsk_1"]);
    await apply(cfg, board, [second], state, new Map(board.list().map((t) => [t.id, t])), () => {}, () => {});
    expect(board.status("tsk_1")).toBe("Resolved");
    expect(board.tasks.get("tsk_1")!.comments.at(-1)).toBe(`Replaced by ${ref("health", 2)}.`);
    expect(board.status("tsk_2")).toBe("Open");
    expect(board.tasks.get("tsk_2")!.priority).toBe("low");
    expect(state.periodic["config.review"]).toBe("2030-09-20");
    const d = board.tasks.get("tsk_2")!.description;
    for (const s of ["lead-a", "## Thresholds", "gone `ses_", "`ses_tests`", "- stray (active)"]) expect(d).toContain(s);
    expect(d).not.toContain("Long one"); // titles stay off the board by default (reports.include_titles)
    // After a lost state file the same period resumes the existing task: no second task.
    const again = configReview(cfg, snap, emptyState(), [], [], board.list(), STATUSES, "2030-09-20");
    expect(again.existing?.id).toBe("tsk_2");
    expect(again.close).toEqual([]);
  });
  test("hygiene lists only old stopped sessions, honours exemptions, and keeps a long list as a local CSV", async () => {
    const s = (c: string, state: string, daysIdle: number) => toSession({ id: `ses_test${c}`, title: `S ${c}`, state: { state }, depth: 1, project_id: "prj_1", cwd: `/wt/${c}`, last_active_at: NOW - daysIdle * 24 * H });
    const all = [s("a", "stopped", 10), s("b", "stopped", 8), s("c", "stopped", 9), s("d", "parked", 30), s("e", "stopped", 2), s("k", "stopped", 30)];
    const r = saved(hygiene(cfg, NOW, all, { prj_1: "proj" }, [], STATUSES, "2030-09-16", (p) => p === "/wt/a"));
    expect(r.input.title).toContain(": 3");
    expect(r.input.description).toContain("`ses_testa`");
    expect(r.input.description).not.toContain("S a"); // titles and project names stay local by default
    expect(r.input.description).not.toContain("proj");
    expect(r.input.description).not.toContain("ses_testk"); // exempt
    expect(r.input.description).not.toContain("ses_testd");
    expect(r.attach!.content).toContain("S a"); // the local CSV keeps the title
    expect(r.attach!.content.split("\n")[1]).toContain("ses_testa"); // oldest first
    expect(r.attach!.content).toContain(",yes");
    const board = new FakeBoard();
    const { apply } = await import("../src/board");
    await apply(cfg, board, [r], emptyState(), new Map(), () => {}, () => {});
    expect(board.log).toEqual(["create tsk_1 hygiene.sessions"]); // the CSV stays a local file
    expect(board.tasks.get("tsk_1")!.description).toContain("state/reports/stopped-sessions-2030-09-16.csv");
  });
});
