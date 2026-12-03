// Test helpers: a fake health board and a fixture snapshot. No real CLI is called.
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { apply, type BoardWriter } from "../src/board";
import type { Finding } from "../src/checks";
import { scopeOf } from "../src/checks";
import { parseConfig, type Config } from "../src/config";
import type { Item, Runner, Snapshot } from "../src/gather";
import { toAgent, toScheduled, toSession } from "../src/gather";
import { emptyState, plan, type State } from "../src/lifecycle";

export const fx = (name: string) => JSON.parse(readFileSync(join(import.meta.dir, "fixtures", name), "utf8"));
export const NOW = Date.parse("2030-09-20T15:00:00Z");
export const H = 3.6e6;
/** A task reference such as the board prints it (slug, hash, number). */
export const ref = (board: string, n: number) => `${board}#${n}`;

export const STATUSES = ["Triage", "Open", "Acknowledged", "Resolved", "Dismissed"].map((name, i) => ({ id: `sts_${i}`, name, category: ["backlog", "queued", "active", "done", "done"][i] }));
const sid = (name: string) => STATUSES.find((s) => s.name === name)!.id;

export function testConfig(over: Record<string, unknown> = {}): Config {
  return parseConfig({ ...Bun.YAML.parse(readFileSync(join(import.meta.dir, "fixtures", "config.yaml"), "utf8")) as object, ...over });
}

export class FakeBoard implements BoardWriter {
  tasks = new Map<string, Item & { description: string; comments: string[]; attachments: string[] }>();
  log: string[] = [];
  n = 0;
  fail = false;
  async create(i: { title: string; description: string; priority: string; fields: Record<string, string> }) {
    if (this.fail) throw new Error("board down");
    const id = `tsk_${++this.n}`;
    this.tasks.set(id, { id, number: this.n, board_id: "brd_health", title: i.title, status_id: sid("Open"), created_by: { name: "supervisor" },
      created_at: NOW + this.n, updated_at: NOW + this.n, fields: { ...i.fields }, description: i.description, comments: [], attachments: [], priority: i.priority } as any);
    this.log.push(`create ${id} ${i.fields["supervisor.key"]}`);
    return { id, number: this.n };
  }
  async update(id: string, _key: string, p: { title?: string; description?: string; priority?: string; fields?: Record<string, string> }) {
    const t = this.tasks.get(id)!;
    Object.assign(t, { ...(p.title ? { title: p.title } : {}), ...(p.description ? { description: p.description } : {}), ...(p.priority ? { priority: p.priority } : {}) });
    t.fields = { ...t.fields, ...(p.fields ?? {}) };
    this.log.push(`update ${id}`);
  }
  async note(id: string, _e: unknown, text: string) { this.tasks.get(id)!.comments.push(text); this.log.push(`note ${id}`); }
  mover = new Map<string, string>(); // like the board's history: who made the last move
  async move(id: string, _key: string, status: string, _message: string) { const t = this.tasks.get(id)!; t.status_id = sid(status); t.updated_at += 1; this.mover.set(id, "supervisor"); this.log.push(`move ${id} ${status}`); }
  /** A person changes a task's status. */
  human(id: string, status: string) { const t = this.tasks.get(id)!; t.status_id = sid(status); t.updated_at += 1; this.mover.set(id, "person"); }
  /** What main.ts reads from the board's history: was the last move to Resolved the supervisor's? */
  resolvedBy() { return new Map([...this.tasks.keys()].filter((id) => this.status(id) === "Resolved").map((id) => [id, this.mover.get(id) === "supervisor"])); }
  status(id: string) { return STATUSES.find((s) => s.id === this.tasks.get(id)!.status_id)!.name; }
  list(): Item[] { return [...this.tasks.values()]; }
}

/** Tests stand in for main.ts, which saves each report CSV and sets its path. */
export function saved<T extends { attach?: { name: string; path?: string } }>(a: T): T {
  if (a.attach) a.attach.path = `/saved/${a.attach.name}`;
  return a;
}

export function finding(key: string, severity: Finding["severity"] = "warn", fingerprint?: string): Finding {
  return { key, check: key.split(":")[0], scope: scopeOf(key), seat: key.split(":")[1], severity, title: `t ${key}`, summary: "s", evidence: ["e"], action: "a", fingerprint: fingerprint ?? severity };
}

/** Runs one planned+applied loop against the fake board. */
export async function step(cfg: Config, board: FakeBoard, state: State, findings: Finding[], evaluated: string[], now: number) {
  const tasks = new Map(board.list().map((t) => [t.id, t]));
  const before = board.log.length;
  const r = plan({ cfg, state, findings, evaluated: new Set(evaluated), tasks, statuses: STATUSES, now, resolvedBy: board.resolvedBy() });
  await apply(cfg, board, r.actions, state, tasks, () => {}, () => {});
  return { ...r, writes: board.log.slice(before) };
}

export { emptyState };

/** A snapshot built from the invented CLI JSON in fixtures/ (it has the shape of the CLI output). */
export function snapshot(): Snapshot {
  const raw = fx("snapshot.json");
  return {
    now: NOW,
    fleet: {
      up: true,
      sessions: Object.fromEntries(Object.entries(raw.sessions).map(([k, v]: [string, any]) => [k, v.missing || v.error ? v : toSession(v)])),
      scheduled: raw.scheduled.map(toScheduled),
      recentSends: { [raw.failed_send.session]: [toScheduled(raw.failed_send)] },
      awaiting: raw.awaiting.map(toSession),
      statusWarnings: [],
    },
    board: {
      up: true,
      boards: raw.boards,
      statuses: { health: STATUSES },
      healthTasks: [],
      agents: Object.fromEntries(Object.entries(raw.agents).map(([k, v]) => [k, toAgent(v)])),
      active: raw.active,
      triage: raw.triage,
      waits: raw.waits,
      disabledOwned: raw.disabled_owned,
    },
  };
}

/** A runner that answers from a table of "bin args" prefixes and records every call. */
export function fakeRunner(table: [RegExp, { code: number; stdout?: string; stderr?: string }][]) {
  const calls: string[] = [];
  const stdins: string[] = [];
  const run: Runner = async (bin, args, opts) => {
    const line = `${bin.split("/").pop()} ${args.join(" ")}`;
    calls.push(line);
    if (opts?.stdin !== undefined) stdins.push(opts.stdin);
    const hit = table.find(([re]) => re.test(line));
    return hit ? { code: hit[1].code, stdout: hit[1].stdout ?? "", stderr: hit[1].stderr ?? "" } : { code: 1, stdout: "", stderr: "no fixture" };
  };
  return { run, calls, stdins };
}

// Temp folders: under the real path of /tmp (Bun can start slowly under a per-user temp folder; the
// supervisor refuses folder paths with a link, and /tmp is a link on macOS). Each test file removes
// only the folders that it created, with afterAll(removeTemps).
const TMP = realpathSync(existsSync("/tmp") ? "/tmp" : require("node:os").tmpdir());
const made: string[] = [];
export function tmpDir(prefix: string): string {
  const d = mkdtempSync(join(TMP, prefix));
  made.push(d);
  return d;
}
export function removeTemps() {
  for (const d of made.splice(0)) {
    if (dirname(d) !== TMP) throw new Error("not a test folder");
    rmSync(d, { recursive: true, force: true });
  }
}

/** A loopback port that is free now. The caller uses it soon; another process could take it first. */
export function freePort(): number {
  const s = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const port = s.port;
  s.stop(true);
  return port;
}
