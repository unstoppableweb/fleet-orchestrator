import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";

setDefaultTimeout(60_000);
afterAll(removeTemps);
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cliWriter, withUpdates } from "../src/board";
import { runChecks } from "../src/checks";
import { rebuild } from "../src/lifecycle";
import { clip, redact, REDACT_MAX } from "../src/text";

describe("additional credential forms", () => {
  const apiKey = "AIza" + "fake_-0".repeat(5);
  const jwt = "eyJfakehead.fakebody." + "fake_-".repeat(800);
  test.each([
    ["API key", `before ${apiKey} after`, "before [redacted] after"],
    ["API key in a URL", `https://example.test/?key=${apiKey}&page=1`, "https://example.test/?key=[redacted]&page=1"],
    ["API key in a Bearer credential", `Bearer fake.${apiKey}.fake`, "Bearer [redacted]"],
    ["ordinary identifier", "AIzaExample", "AIzaExample"],
    ["password abbreviation", "pwd=fake value|next", "pwd=[redacted]|next"],
    ["password option", "--pwd='fake value' next", "--pwd=[redacted] next"],
    ["compound token label", "pwd_token=fake", "pwd_token=[redacted]"],
    ["quoted password abbreviation", '{"Pwd":"fake value"}', '{"Pwd":[redacted]}'],
    ["working directory command", "run pwd here", "run pwd here"],
    ["long JWT signature", `${jwt}. next`, "[redacted]. next"],
  ])("checks %s", (_name, input, expected) => {
    expect(redact(input)).toBe(expected);
  });
});
import { emptyState, FakeBoard, fakeRunner, finding, H, NOW, saved, snapshot, STATUSES, step, testConfig } from "./helpers";
import { freePort, removeTemps, tmpDir } from "./helpers";
import { apply } from "../src/board";
import { hygiene } from "../src/reports";
import { toScheduled, toSession } from "../src/gather";

const cfg = testConfig();
const Q = "session.quiet:lead-a";
const EV = ["seat:lead-a", "fleet"];
const GH = "ghp_" + "Z9y8X7w6V5u4T3s2R1q0P9o8N7m6";
const SECRET = "token=" + "supersecretvalue123";

describe("the log and the console are redacted", () => {
  test("a dry run whose daemon error carries a credential prints and logs no credential", () => {
    const dir = tmpDir("sup-redact-");
    const fake = join(dir, "fake.sh");
    // Fixed shell text: the error text comes from a file under $HOME (the supervisor sets HOME to paths.home).
    writeFileSync(join(dir, "err.txt"), `daemon down: ${SECRET} ${GH}\n`);
    writeFileSync(fake, `#!/bin/sh\ncat "$HOME/err.txt" >&2\nexit 3\n`, { mode: 0o755 });
    const conf = join(dir, "c.yaml");
    writeFileSync(conf, Bun.YAML.stringify({ ...(Bun.YAML.parse(readFileSync(join(import.meta.dir, "fixtures", "config.yaml"), "utf8")) as any), paths: { fleet: fake, board: fake, path: "/usr/bin:/bin", home: dir } }));
    const r = Bun.spawnSync([process.execPath, "run", join(import.meta.dir, "..", "src", "main.ts"), "--dry-run", "--verbose", "--config", conf, "--state-dir", join(dir, "s"), "--log-dir", join(dir, "l")]);
    const out = r.stdout.toString() + r.stderr.toString();
    expect(out).toContain("[redacted]");
    expect(out).not.toContain("supersecretvalue123");
    expect(out).not.toContain(GH);
  });
});

describe("redaction before truncation, and quoted values", () => {
  test("a cut never leaves a fragment", () => {
    const t = "x".repeat(80) + " " + GH;
    expect(clip(t, 90)).not.toContain("ghp_");
    expect(t.slice(0, 90)).toContain("ghp_"); // what a plain slice would have kept
  });
  test("quoted labelled values", () => {
    for (const v of [`password="my secret pass"`, `api_key='wwww1111wwww'`, `secret: "s3cr3t-value"`]) expect(redact(v)).toContain("[redacted]");
    expect(redact(`password="my secret pass"`)).not.toContain("my secret");
  });

  test("keeps only terminal punctuation after a mask on a second pass", () => {
    const rows = [
      ['[{"token":"fake value"}]', '[{"token":[redacted]}]'],
      ["token='fake value'.|secret=`fake value`!?\r\nnext", "token=[redacted].|secret=[redacted]!?\r\nnext"],
      ['token="fake value")\u2028secret="fake value";\u2029next', 'token=[redacted])\u2028secret=[redacted];\u2029next'],
      ["token=[redacted].fake", "token=[redacted]"],
      ["token=fake[redacted].", "token=[redacted]"],
      ["token=fake.", "token=[redacted]"],
    ];
    for (const [input, expected] of rows) {
      const first = redact(input);
      expect(first).toBe(expected);
      expect(redact(first)).toBe(expected);
    }
  });

  test("redacts text at the cap and replaces longer text before clipping", () => {
    const prefix = "x".repeat(65_536 - GH.length - 1) + " ";
    const atLimit = prefix + GH;
    expect(atLimit.length).toBe(REDACT_MAX);
    expect(redact(atLimit)).toBe(prefix + "[redacted]");
    expect(redact(atLimit + "!")).toBe("[text too long to redact]");
    expect(clip(atLimit + "!", 10)).toBe("[text too ");
  });
});

const fakeKey = "AKIA" + "FAKE".repeat(4);
const fakeKeyStart = "-----BEGIN " + "PRIVATE KEY-----";
const fakeKeyEnd = "-----END " + "PRIVATE KEY-----";
const fakeBlock = `${fakeKeyStart}fake${fakeKeyEnd}`;
const at = "@";

test.each([
  ["Bearer", `Bearer fakeprefix.${fakeKey}.fakesuffix`, "Bearer [redacted]"],
  ["Basic", `Authorization: Basic fake+${fakeKey}/fake`, "Authorization: Basic [redacted]"],
  ["URL inside quotes", "token=`https://fake`" + at + "example.test", "token=[redacted]" + at + "example.test"],
  ["overlapping URL", `token='https://fake:it'sfake${at}example.test/' end`, `token=[redacted]${at}example.test/' end`],
  ["label text", "token=`fake value secret=` end", "token=[redacted]"],
  ["unpaired punctuation", "stray ` then token=`fake value` end", "stray ` then token=[redacted] end"],
  ["adjacent assignments", "token=`fake one`secret=` fake two` end", "token=[redacted]secret=[redacted] end"],
  ["multiple lines", "token=`fake\nvalue` end", "token=[redacted]"],
  ["open backtick", "token=`fake value\nmore fake text", "token=[redacted]"],
  ["open double quote", 'password="fake value\nmore fake text', "password=[redacted]"],
  ["backtick on next line", "token=`fake value\nmore fake text` end", "token=[redacted]"],
  ["double quote on next line", 'password="fake value\r\nmore fake text" end', "password=[redacted]"],
  ["open single quote", "secret='fake value", "secret=[redacted]"],
  ["pipe", "token=fakevalue|password=`fake text` end", "token=[redacted]|password=[redacted] end"],
  ["spaced pipes", "token=fake123| secret=fake1234|\tpassword=`fake text`", "token=[redacted]| secret=[redacted]|\tpassword=[redacted]"],
  ["double-quoted key", 'token=fake123| "secret":"fake value"', 'token=[redacted]| "secret":[redacted]'],
  ["JSON key on prior line", '{"token" \r\n\t: "fake value"}', '{"token" \r\n\t: [redacted]}'],
  ["single-quoted key", "token=fake1234| 'secret':'fake value'", "token=[redacted]| 'secret':[redacted]"],
  ["literal pipe", "token=fakevalue|more end", "token=[redacted]|more end"],
  ["bare line break", "token=fake value end\r\nnext line", "token=[redacted]\r\nnext line"],
  ["escaped backtick", "token=`fake\\` value` end", "token=[redacted] end"],
  ["authority", `https://fake:it'sfake${at}example.test/`, `https://[redacted]${at}example.test/`],
  ["angle brackets", `<https://example.test>${at}fake`, `<https://example.test>${at}fake`],
  ["overlap", `token=\`Bearer fake.${fakeKey}.fake\` end`, "token=[redacted] end"],
  ["after code", "`example`token=` fake value` end", "`example`token=[redacted] end"],
  ["after spaced code", "` example`token=`fake value` end", "` example`token=[redacted] end"],
  ["code without a value", "`set token=` then continue", "`set token=[redacted]"],
  ["code with a value", "`token=fakevalue=` then continue", "`token=[redacted]"],
  ["empty backticks", "token=`` and secret=`` end", "token=[redacted] and secret=[redacted] end"],
  ["empty assignment", 'token= password="fake value" end', "token= [redacted]"],
  ["empty before quoted key", 'token= "password": "fake value" end', 'token= [redacted]: [redacted] end'],
  ["joined assignments", 'token=fakevaluepassword="fake value" end', "token=[redacted]"],
  ["joined backticks", "password=fakevaluesecret=`fake value` end", "password=[redacted]"],
  ["spaced delimiter", 'token=fakevaluepassword ="fake value" end', "token=[redacted]"],
  ["quoted assignment", 'token=fakevalue|"password=fakevalue"', 'token=[redacted]|"password=[redacted]'],
  ["padded value", "token= fakesecretvalue=", "token= [redacted]"],
  ["quoted status", 'token=fakevalue= "status" end|next', "token=[redacted]|next"],
  ["assignment in code", "token=fakevalue|`password='fake value'` end", "token=[redacted]|`password=[redacted]` end"],
  ["touching", `before ${fakeBlock}${fakeBlock} end`, "before [redacted] end"],
  ["extended overlap", `token="fake ${fakeKeyStart}" fake${fakeKeyEnd}${fakeBlock} end`, "token=[redacted] end"],
  ["label in userinfo", `https://token:fakevalue${at}example.test/path`, "https://[redacted]"],
  ["field after URL", `https://example.test|token=fake${at}fakevalue`, "https://example.test|token=[redacted]"],
  ["Bearer suffix", "Bearer fakevalue.bearer ordinaryword", "Bearer [redacted] ordinaryword"],
])("masks the original range: %s", (_name, input, expected) => {
  expect(redact(input)).toBe(expected);
});

test.each(["?", "#"])("preserves the URL after %s", (delimiter) => {
  const url = `https://example.test${delimiter}name=fake${at}example.test`;
  expect(redact(url)).toBe(url);
});

describe("redact the whole text before any cut or split", () => {
  const GH = "ghp_" + "Q1w2E3r4T5y6U7i8O9p0A1s2D3f4";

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
    [`GH_TOKEN=fakefakefakefake`, "fakefakefakefake"],
    [`OPENAI_API_KEY: dummydummy`, "dummydummy"],
    [`{"token":"exampleexample"}`, "exampleexample"],
    [`{"api_key": "samplesample"}`, "samplesample"],
    [`Authorization: Bearer abc.def.ghi1234`, "abc.def.ghi1234"],
  ])("%s", (text, secret) => {
    expect(redact(text)).not.toContain(secret);
  });
  test.each([
    ["token=`fake value`", "token=[redacted]"],
    ["password: `fakevalue one  two` done", "password: [redacted] done"],
    ["token=`fake one` and secret=`fake two`", "token=[redacted] and secret=[redacted]"],
    ["`token=` then password=`fakevalue two`", "`token=[redacted]"],
    ["token=`fake value`|Bearer fakevalue", "token=[redacted]|Bearer [redacted]"],
    ["token=`fake one`|secret=`fake two`", "token=[redacted]|secret=[redacted]"],
  ])("redacts each quoted value in %s", (text, expected) => {
    expect(redact(text)).toBe(expected);
  });
  test("ordinary words stay", () => {
    for (const t of ["token handling is fine", "disk-monitor tick", "the secret is out"]) expect(redact(t)).toBe(t);
  });
});

describe("native board agent tokens", () => {
  const bat = "bat_" + "Z7".repeat(26);
  test.each([
    ["after letters", `prefix${bat} end`, "prefix[redacted] end"],
    ["after digits", `{"note":"9${bat}"}`, '{"note":"9[redacted]"}'],
    ["joined tokens", bat + bat.toUpperCase(), "[redacted]"],
    ["clipped token", `prefix${bat.slice(0, 20)} end`, "prefix[redacted] end"],
    ["wrapped token overlapping a labelled value", `token=9${bat.slice(0, 20)}\r\n${bat.slice(20)} end`, "token=[redacted] end"],
  ])("redacts a board token %s", (_name, input, expected) => {
    expect(redact(input)).toBe(expected);
  });
});

describe("every board write can be refused by the board", () => {
  const show = (status = "sts_1") => JSON.stringify({ item: { id: "tsk_1", board_id: "brd_h", version: 9, status_id: status, description: "d\n\n---\nsupervisor footer (do not edit)\n```\nkey: k\n```", created_by: { name: "supervisor" }, fields: { "supervisor.key": Q } } });
  test("notes are version-guarded description updates; no comment add or attach add exists", async () => {
    const { run, calls, stdins } = fakeRunner([[/task show/, { code: 0, stdout: show() }], [/./, { code: 0, stdout: "{}" }]]);
    const w = cliWriter(cfg, run, "brd_h", () => NOW);
    await w.note("tsk_1", { key: Q, status: "sts_1" }, "Still open.");
    await w.move("tsk_1", { key: Q, status: "sts_1" }, "Resolved", "Cleared.");
    expect(calls.filter((c) => /comment add|attach add/.test(c))).toEqual([]);
    for (const c of calls.filter((c) => /task (update|move)/.test(c))) expect(c).toContain("--if-version 9");
    expect(stdins[0]).toContain("**Updates**\n- 2030-09-20T15:00:00Z Still open.");
    expect(stdins[0].indexOf("**Updates**")).toBeLessThan(stdins[0].indexOf("supervisor footer"));
    expect(Object.keys(w).sort()).toEqual(["create", "move", "note", "update"]);
  });
  test("a note is refused when a person changed the status", async () => {
    const { run, calls } = fakeRunner([[/task show/, { code: 0, stdout: show("sts_4") }], [/./, { code: 0, stdout: "{}" }]]);
    await expect(cliWriter(cfg, run, "brd_h").note("tsk_1", { key: Q, status: "sts_1" }, "x")).rejects.toThrow("changed status");
    expect(calls.filter((c) => c.includes("task update"))).toEqual([]);
  });
  test("an update keeps the Updates lines, and only the newest 10", () => {
    let d = "body\n\n---\nsupervisor footer (do not edit)\n```\nkey: k\n```";
    for (let n = 1; n <= 12; n++) d = withUpdates(d, d, `- line ${n}`);
    const fresh = withUpdates("new body\n\n---\nsupervisor footer (do not edit)\n```\nkey: k\n```", d);
    expect(fresh).toContain("new body");
    expect(fresh).toContain("- line 12");
    expect(fresh).not.toContain("- line 2\n");
    expect(fresh.match(/\*\*Updates\*\*/g)).toHaveLength(1);
  });
});

describe("uncertain writes", () => {
  test("a replacement whose reply was lost, then dismissed by a person, is adopted, not filed again", async () => {
    const board = new FakeBoard();
    const state = emptyState();
    await step(cfg, board, state, [finding(Q)], EV, NOW);
    await step(cfg, board, state, [finding(Q)], EV, NOW + 1);
    board.human("tsk_1", "Dismissed");
    await step(cfg, board, state, [finding(Q)], EV, NOW + 2);
    await step(cfg, board, state, [], EV, NOW + 3);
    await step(cfg, board, state, [], EV, NOW + 4); // cleared while quiet
    const real = board.create.bind(board);
    board.create = async (i) => { await real(i); throw new Error("timeout"); };
    await step(cfg, board, state, [finding(Q)], EV, NOW + 5);
    await step(cfg, board, state, [finding(Q)], EV, NOW + 6); // the replacement tsk_2 exists; its reply was lost
    board.create = real;
    board.human("tsk_2", "Dismissed");
    const r = await step(cfg, board, state, [finding(Q)], EV, NOW + 7);
    expect(r.writes.filter((w) => w.startsWith("create"))).toEqual([]);
    expect(board.tasks.size).toBe(2);
    expect(state.issues[Q].taskId).toBe("tsk_2");
  });
  test("a resolve whose reply was lost is still known as ours, and the same task reopens", async () => {
    const board = new FakeBoard();
    const state = emptyState();
    await step(cfg, board, state, [finding(Q)], EV, NOW);
    await step(cfg, board, state, [finding(Q)], EV, NOW + 1);
    await step(cfg, board, state, [], EV, NOW + 2);
    const realMove = board.move.bind(board);
    board.move = async (...a: Parameters<FakeBoard["move"]>) => { await realMove(...a); throw new Error("timeout"); };
    await step(cfg, board, state, [], EV, NOW + 3); // the move went through, its reply did not
    board.move = realMove;
    expect(board.status("tsk_1")).toBe("Resolved");
    await step(cfg, board, state, [], EV, NOW + 4);
    expect(state.issues[Q].mode).toBe("resolved");
    expect(rebuild(cfg, board.list(), STATUSES, board.resolvedBy()).issues[Q].mode).toBe("resolved");
    await step(cfg, board, state, [finding(Q)], EV, NOW + 5);
    await step(cfg, board, state, [finding(Q)], EV, NOW + 6);
    expect(board.status("tsk_1")).toBe("Open");
    expect(board.tasks.size).toBe(1);
  });
});

describe("delivery and privacy", () => {
  test("an empty channel list is unreachable; no last delivery time is not stale", () => {
    const s = snapshot();
    Object.assign(s.board.agents["lead-a"], { delivery: null, channels: [] });
    const c = testConfig();
    c.seats.find((x) => x.name === "unreach")!.delivery.max_age = 60_000;
    Object.assign(s.board.agents["unreach-id"], { delivery: { reachable: true, state: "ok" } });
    const keys = runChecks(c, s).findings.map((f) => f.key);
    expect(keys).toContain("delivery.unreachable:lead-a");
    expect(keys).not.toContain("delivery.stale:unreach");
  });
  test("a task that turns PRIVATE changes the fingerprint", () => {
    const a = runChecks(cfg, snapshot()).findings.find((f) => f.key === "board.stale:work")!.fingerprint;
    const s = snapshot();
    s.board.active!.find((i) => i.number === 2)!.title = "PRIVATE: now private";
    const b = runChecks(cfg, s).findings.find((f) => f.key === "board.stale:work")!.fingerprint;
    expect(a).not.toBe(b);
  });
});

describe("clear streaks and disabled families", () => {
  test("clear, failed read, clear does not resolve", async () => {
    const board = new FakeBoard();
    const state = emptyState();
    await step(cfg, board, state, [finding(Q)], EV, NOW);
    await step(cfg, board, state, [finding(Q)], EV, NOW + 1);
    await step(cfg, board, state, [], EV, NOW + 2);
    await step(cfg, board, state, [], ["fleet"], NOW + 3); // seat not readable
    await step(cfg, board, state, [], EV, NOW + 4);
    expect(board.status("tsk_1")).toBe("Open");
    await step(cfg, board, state, [], EV, NOW + 5);
    expect(board.status("tsk_1")).toBe("Resolved");
  });
  test("disabled machine and board checks, and a seat with no identity, are evaluated", () => {
    const c = testConfig({ machine: { enabled: false }, board_checks: { enabled: false } });
    const ev = runChecks(c, snapshot()).evaluated;
    for (const x of ["fleet.awaiting_approval", "fleet.status_warning", "board.stale", "board.user_waits", "board.disabled_owner", "board.triage:*", "identity:ticker-a", "delivery:ticker-a"]) expect(ev.has(x)).toBe(true);
  });
  test("an open board.triage issue resolves when board checks are disabled", async () => {
    const board = new FakeBoard();
    const state = emptyState();
    const K = "board.triage:work";
    await step(cfg, board, state, [finding(K)], [K], NOW);
    await step(cfg, board, state, [finding(K)], [K], NOW + 1);
    await step(cfg, board, state, [], ["board.triage:*"], NOW + 2);
    await step(cfg, board, state, [], ["board.triage:*"], NOW + 3);
    expect(board.status("tsk_1")).toBe("Resolved");
  });
});
