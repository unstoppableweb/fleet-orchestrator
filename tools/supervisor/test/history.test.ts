import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";

setDefaultTimeout(60_000);
afterAll(removeTemps);
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cliWriter } from "../src/board";
import { runChecks, deliveryFromChannels } from "../src/checks";
import { resolvedByUs, toAgent, toScheduled, toSession } from "../src/gather";
import { configReview, hygiene, persistReports } from "../src/reports";
import { redact } from "../src/text";
import { ref, emptyState, FakeBoard, fakeRunner, finding, H, NOW, snapshot, STATUSES, step, testConfig } from "./helpers";
import { freePort, removeTemps, tmpDir } from "./helpers";

const cfg = testConfig();
const Q = "session.quiet:lead-a";
const EV = ["seat:lead-a", "fleet"];
const GH = "ghp_" + "Q1w2E3r4T5y6U7i8O9p0A1s2D3f4";

describe("redact the whole text before any cut or split", () => {
  test("a board CLI error with a credential near the cut", async () => {
    const { run } = fakeRunner([[/./, { code: 1, stderr: "e".repeat(280) + " " + GH }]]);
    const err = await cliWriter(cfg, run, "brd_h").create({ title: "t", description: "d", priority: "low", fields: {}, idempotencyKey: "k" }).catch((e) => String(e));
    expect(err).not.toContain("ghp_");
  });
  test("a scheduled-send error with a semicolon inside a quoted secret", () => {
    const s = toScheduled({ id: "sch_1", session: "s", due_at: 0, state: "failed", error: { code: "conflict", message: `password="ab;cdefghij" was refused` } });
    expect(s.error).not.toContain("cdefghij");
  });
});

describe("env variable names and JSON keys", () => {
  test.each([
    [`GH_TOKEN=aaaaaaaa11111111`, "aaaaaaaa11111111"],
    [`OPENAI_API_KEY: zzzzzzzz99999999`, "zzzzzzzz99999999"],
    [`{"token":"qqqqqq111111"}`, "qqqqqq111111"],
    [`{"api_key": "wwww1111wwww"}`, "wwww1111wwww"],
    [`Authorization: Bearer aaa.bbb.ccc1111`, "aaa.bbb.ccc1111"],
  ])("%s", (text, secret) => {
    expect(redact(text)).not.toContain(secret);
  });
  test("ordinary words stay", () => {
    for (const t of ["token handling is fine", "monitor tick", "the secret is out"]) expect(redact(t)).toBe(t);
  });
});

describe("other boards' titles never reach the health board", () => {
  test("evidence lines carry references only", () => {
    const ev = runChecks(cfg, snapshot()).findings.filter((f) => f.check.startsWith("board.")).flatMap((f) => f.evidence).join("\n");
    for (const title of ["Old work", "secret thing", "New request", "Owner decision", "Orphan"]) expect(ev).not.toContain(title);
  });
});

describe("who resolved comes from the board's history", () => {
  test("a person reopens our resolved task, then resolves it: never reopened by the supervisor", async () => {
    const board = new FakeBoard();
    const state = emptyState();
    await step(cfg, board, state, [finding(Q)], EV, NOW);
    await step(cfg, board, state, [finding(Q)], EV, NOW + 1);
    await step(cfg, board, state, [], EV, NOW + 2);
    await step(cfg, board, state, [], EV, NOW + 3);
    expect(board.status("tsk_1")).toBe("Resolved");
    board.human("tsk_1", "Open");
    await step(cfg, board, state, [], EV, NOW + 4);
    board.human("tsk_1", "Resolved");
    await step(cfg, board, state, [finding(Q)], EV, NOW + 5);
    const r = await step(cfg, board, state, [finding(Q)], EV, NOW + 6);
    expect(r.writes.filter((w) => w.includes("move"))).toEqual([]);
    expect(state.issues[Q].mode).toBe("quiet");
  });
  test("resolvedByUs reads the last move to Resolved and compares its actor with the creator", async () => {
    const ev = (actor: string, to: string) => ({ kind: "item_moved", actor, data: { changes: [{ field: "status", to: { name: to } }] } });
    const { run } = fakeRunner([
      [/history tsk_a/, { code: 0, stdout: JSON.stringify({ items: [ev("agt_sup", "Resolved"), ev("agt_person", "Open"), ev("agt_person", "Resolved")] }) }],
      [/history tsk_b --limit 500 --after p2/, { code: 0, stdout: JSON.stringify({ items: [ev("agt_sup", "Resolved")] }) }],
      [/history tsk_b/, { code: 0, stdout: JSON.stringify({ items: [ev("agt_person", "Resolved")], next: "p2" }) }],
      [/history tsk_c/, { code: 1, stderr: "boom" }],
    ]);
    const it = (id: string) => ({ id, number: 1, board_id: "b", title: "", created_at: 0, updated_at: 0, created_by: { id: "agt_sup", name: "supervisor" } });
    const m = await resolvedByUs(cfg, run, [it("tsk_a"), it("tsk_b"), it("tsk_c")]);
    expect(m.get("tsk_a")).toBe(false);
    expect(m.get("tsk_b")).toBe(true); // the last page decides
    expect(m.has("tsk_c")).toBe(false); // unknown: treated as "not us" by the lifecycle
  });
  test("the documented event shape: the moved card's status_id, ordered by seq", async () => {
    const ev = (seq: number, actor: string, status: string) => ({ kind: "item_moved", seq, actor, data: { item: { id: "tsk_d", status_id: status }, from_status: "sts_x" } });
    const { run } = fakeRunner([[/history tsk_d/, { code: 0, stdout: JSON.stringify({ items: [ev(9, "agt_sup", "sts_res"), ev(3, "agt_person", "sts_res")] }) }]]);
    const it = { id: "tsk_d", number: 1, board_id: "b", title: "", created_at: 0, updated_at: 0, created_by: { id: "agt_sup", name: "supervisor" } };
    expect((await resolvedByUs(cfg, run, [it], "sts_res")).get("tsk_d")).toBe(true);
    expect((await resolvedByUs(cfg, run, [it], "sts_other")).get("tsk_d")).toBe(false);
  });
});

describe("one saved payload per report period", () => {
  test("a retry before the task exists reuses the first title, text and CSV", () => {
    const dir = tmpDir("sup-payload-");
    const ses = (n: number, title = `S${n}`) => toSession({ id: `ses_test${n}`, title, state: { state: "stopped" }, last_active_at: NOW - 10 * 24 * H });
    const first = hygiene(cfg, NOW, [ses(1), ses(2), ses(3)], {}, [], STATUSES, "2030-09-16", () => true);
    persistReports([first], dir);
    const retry = hygiene(cfg, NOW, [ses(1)], {}, [], STATUSES, "2030-09-16", () => true);
    persistReports([retry], dir);
    expect(retry.input.title).toBe(first.input.title);
    expect(retry.input.description).toBe(first.input.description);
    expect(retry.attach!.content).toBe(first.attach!.content);
    expect(existsSync(retry.attach!.path!)).toBe(true);
    const review = configReview(cfg, snapshot(), emptyState(), [], [], [], STATUSES, "2030-09-20");
    persistReports([review], dir);
    expect(JSON.parse(readFileSync(join(dir, "config.review-2030-09-20.json"), "utf8")).input.title).toBe(review.input.title);
  });
});

describe("a loop that skips the lifecycle breaks clear streaks", () => {
  test("board down: reset saved clear streaks", () => {
    const dir = tmpDir("sup-streak-");
    const fake = join(dir, "fake.sh");
    writeFileSync(fake, `#!/bin/sh\nexit 3\n`, { mode: 0o755 });
    const conf = join(dir, "c.yaml");
    writeFileSync(conf, Bun.YAML.stringify({ ...(Bun.YAML.parse(readFileSync(join(import.meta.dir, "fixtures", "config.yaml"), "utf8")) as any), lock_port: freePort(), paths: { fleet: fake, board: fake, path: "/usr/bin:/bin", home: dir } }));
    const st = emptyState();
    st.issues[Q] = { taskId: "tsk_1", ref: `${ref("health", 1)}`, check: "session.quiet", scope: "seat:lead-a", severity: "warn", fingerprint: "", title: "t", mode: "open", firstSeen: 0, lastSeen: 0, lastNote: 0, clearCount: 1, holdCount: 0, history: [] };
    const sd = join(dir, "s");
    mkdirSync(sd, { mode: 0o700 });
    writeFileSync(join(sd, "state.json"), JSON.stringify(st), { mode: 0o600 });
    const r = Bun.spawnSync([process.execPath, "run", join(import.meta.dir, "..", "src", "main.ts"), "--once", "--config", conf, "--state-dir", sd, "--log-dir", join(dir, "l")]);
    expect(r.exitCode).toBe(3);
    const saved = JSON.parse(readFileSync(join(sd, "state.json"), "utf8"));
    expect(saved.issues[Q]).toMatchObject({ mode: "open", clearCount: 0 });
  });
});

describe("identities", () => {
  test("an administrator read with no channel list means no channels", () => {
    const a = toAgent({ name: "x", state: "active" }, true);
    expect(a.channels).toEqual([]);
    expect(deliveryFromChannels(a.channels)).toEqual({ reachable: false, state: "no_channel" });
    expect(toAgent({ name: "x", state: "active" }).channels).toBeUndefined(); // a self read cannot tell
  });
  test("an identity past its expiry, or with expired presence, is expired", () => {
    expect(toAgent({ name: "x", state: "active", expires_at: Date.now() - 1000 }).state).toBe("expired");
    expect(toAgent({ name: "x", state: "active", presence: { state: "expired" } }).state).toBe("expired");
    expect(toAgent({ name: "x", state: "active", expires_at: Date.now() + 60_000 }).state).toBe("active");
  });
});
