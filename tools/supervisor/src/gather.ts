// Read-only collection of fleet and board state into one snapshot.
// The only write paths to the board are in board.ts.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { Config } from "./config";
import { clip, redact } from "./text";

export interface RunResult { code: number; stdout: string; stderr: string }
export type Runner = (bin: string, args: string[], opts?: { stdin?: string; admin?: boolean; timeout?: number; boardIdentity?: boolean }) => Promise<RunResult>;

/**
 * A daemon path that does not exist: a fresh name under /nonexistent, which only an administrator
 * could create. Every CLI call gets it as FLEETD_BIN and BOARDD_BIN, so a daemon start that uses
 * these variables fails and starts nothing. Reads of a running daemon do not use them.
 */
export const NO_DAEMON_BIN = `/nonexistent/supervisor-never-starts-daemons-${randomUUID()}`;

/** Most bytes kept from one stream of one CLI call. More output makes the call fail. */
export const MAX_OUTPUT = 16 * 1024 * 1024;

// Reads the whole stream but keeps at most `limit` bytes. It keeps reading past the limit (and drops
// the rest), so the child is never cut off; null means the output was too large.
export async function readCapped(stream: ReadableStream<Uint8Array>, limit: number): Promise<string | null> {
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    // Copy the bytes so a short view does not retain its backing buffer.
    if (size <= limit) parts.push(new Uint8Array(value));
  }
  return size > limit ? null : Buffer.concat(parts).toString("utf8");
}

/** The environment of every CLI call. This is the only place that builds it. */
export function childEnv(cfg: Config, bin: string, opts: { admin?: boolean; boardIdentity?: boolean } = {}): Record<string, string> {
  const env: Record<string, string> = {
    HOME: cfg.paths.home, PATH: cfg.paths.path, BOARD_NOTICE: "0", LANG: "en_US.UTF-8",
    // Never start a daemon on purpose: a start that uses these paths fails, because the file does not exist.
    FLEETD_BIN: NO_DAEMON_BIN, BOARDD_BIN: NO_DAEMON_BIN,
  };
  if (cfg.paths.fleet_home) env.FLEET_HOME = cfg.paths.fleet_home;
  if (cfg.paths.board_home) env.BOARD_HOME = cfg.paths.board_home;
  for (const k of ["USER", "TMPDIR"]) if (process.env[k]) env[k] = process.env[k]!;
  // Local-administrator reads (delivery health of other agents) run with no identity selected.
  if ((bin === cfg.paths.board || opts.boardIdentity) && !opts.admin) env.BOARD_AGENT = cfg.board.identity;
  return env;
}

/**
 * Spawns a CLI with an allow-listed environment (never the caller's fleet session variables).
 * A call that passes its deadline is left to finish: the supervisor never signals a process. While it
 * still runs, every new call to the same CLI fails at once, so hung calls never pile up.
 */
export function makeRunner(cfg: Config): Runner {
  const hung = new Set<string>();
  return async (bin, args, opts = {}) => {
    const name = bin.split("/").pop();
    if (hung.has(bin)) return { code: 124, stdout: "", stderr: `${name}: an earlier call still runs past its deadline` };
    if (existsSync(NO_DAEMON_BIN)) return { code: 127, stdout: "", stderr: `refused: ${NO_DAEMON_BIN} exists` };
    const env = childEnv(cfg, bin, opts);
    try {
      const p = Bun.spawn([bin, ...args], {
        env,
        stdin: opts.stdin !== undefined ? new TextEncoder().encode(opts.stdin) : "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });
      const ms = opts.timeout ?? cfg.command_timeout;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<null>((r) => { timer = setTimeout(() => r(null), ms); });
      const done = await Promise.race([Promise.all([readCapped(p.stdout, MAX_OUTPUT), readCapped(p.stderr, MAX_OUTPUT), p.exited]), late]);
      clearTimeout(timer);
      if (!done) {
        hung.add(bin);
        p.exited.finally(() => hung.delete(bin));
        return { code: 124, stdout: "", stderr: `${name}: timed out after ${ms} ms (left to finish; no signal is sent)` };
      }
      const [stdout, stderr, code] = done;
      if (stdout === null || stderr === null) return { code: 125, stdout: "", stderr: `${name}: output larger than ${MAX_OUTPUT} bytes` };
      return { code, stdout, stderr };
    } catch (e) {
      return { code: 127, stdout: "", stderr: String(e) };
    }
  };
}

export interface Session {
  id: string;
  title?: string;
  state: string; // normalized: running, idle, parked, awaiting_approval, stopped, failed, ...
  last_active_at?: number;
  created_at?: number;
  depth?: number;
  project_id?: string;
  cwd?: string;
  worktree_id?: string;
  background?: { id: string; description?: string; started_at?: number }[] | null;
  pending_approvals?: unknown[];
}
export interface Scheduled { id: string; session: string; due_at: number; state: string; text: string; created_at?: number; error?: string }
export interface Item {
  id: string;
  number: number;
  board_id: string;
  title: string;
  status_id?: string;
  status_category?: string;
  created_by?: { id?: string; name: string };
  owner?: { name: string; state?: string };
  owner_active_at?: number;
  updated_at: number;
  status_changed_at?: number;
  created_at: number;
  waiting_on?: { name: string; id?: string };
  waiting_by?: { name: string; id?: string };
  waiting_since?: number;
  wait_id?: string;
  waits?: unknown;
  fields?: Record<string, string> | null;
  attachment_count?: number;
}

type CardWait = { on: string; since?: number };

/** Read the full list when present. A malformed list makes the read incomplete. */
export function cardWaits(item: Item): CardWait[] | null {
  const valid = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
  if (!Object.hasOwn(item, "waits")) {
    if (!item.waiting_on) return [];
    return valid(item.waiting_on.name) ? [{ on: item.waiting_on.name, since: item.waiting_since }] : null;
  }
  if (!Array.isArray(item.waits)) return null;

  const waits: CardWait[] = [];
  const recipients = new Set<string>();
  const ids = new Set<string>();
  for (const wait of item.waits) {
    if (!valid(wait?.agent?.name) || !valid(wait.agent.id) || !valid(wait.wait_id)
      || !Number.isSafeInteger(wait.since) || wait.since <= 0 || typeof wait.question_preview !== "string"
      || (wait.asker !== undefined && (!valid(wait.asker?.name) || !valid(wait.asker.id)))
      || recipients.has(wait.agent.id) || ids.has(wait.wait_id) || waits.some(other => other.on === wait.agent.name)) return null;
    recipients.add(wait.agent.id);
    ids.add(wait.wait_id);
    waits.push({ on: wait.agent.name, since: wait.since });
  }

  // If the response also has legacy fields, they must describe the first wait.
  const first = item.waits[0];
  const matches = (ref: Item["waiting_on"], expected: Item["waiting_on"]) => ref === undefined ||
    (valid(ref?.name) && ref.name === expected?.name && (ref.id === undefined || ref.id === expected.id));
  if (!matches(item.waiting_on, first?.agent) || !matches(item.waiting_by, first?.asker)
    || (item.wait_id !== undefined && item.wait_id !== first?.wait_id)
    || (item.waiting_since !== undefined && item.waiting_since !== first?.since)) return null;
  return waits;
}

export function waitSince(item: Item, identity: string): number | null {
  const since = cardWaits(item)?.find(wait => wait.on === identity)?.since;
  return typeof since === "number" && Number.isSafeInteger(since) && since > 0 ? since : null;
}

export interface AgentInfo {
  name: string;
  kind?: string;
  state: string; // active, disabled, expired
  parent?: string | null;
  delivery?: { reachable: boolean; state: string; last?: { result: string; at: number } } | null;
  channels?: { kind: string; session?: string; state?: string; last?: { result: string; at: number } }[]; // undefined: not visible
}

export interface Snapshot {
  now: number;
  fleet: {
    up: boolean;
    error?: string;
    sessions: Record<string, Session | { missing: true } | { error: string }>;
    scheduled: Scheduled[] | null;
    recentSends: Record<string, Scheduled[]>; // last sends (any state) per scheduled seat, newest first
    awaiting: Session[] | null;
    statusWarnings: string[] | null;
  };
  board: {
    up: boolean;
    error?: string;
    boards: { id: string; slug: string }[] | null;
    statuses: Record<string, { id: string; name: string; category: string }[]>; // health board only
    healthTasks: Item[] | null;
    agents: Record<string, AgentInfo | { error: string }>;
    active: Item[] | null; // active + review categories, all boards
    triage: Record<string, Item[]>; // per board slug; absent = not read
    waits: Item[] | null;
    disabledOwned: Item[] | null;
  };
}

const json = (r: RunResult) => JSON.parse(r.stdout);
const parsed = (r: RunResult): any => { try { return json(r); } catch { return undefined; } };
/** The session fields the checks need. Other fields are optional. */
export const validSession = (raw: any): boolean => !!raw && typeof raw === "object" && typeof raw.id === "string" && raw.state != null
  && ["last_active_at", "created_at", "depth"].every((k) => raw[k] == null || typeof raw[k] === "number");
const validScheduled = (raw: any): boolean => !!raw && typeof raw === "object" && typeof raw.id === "string" && typeof raw.session === "string"
  && typeof raw.due_at === "number" && typeof raw.state === "string";
/** null when the list has another shape: the schedule scope then stays unevaluated. */
function scheduledList(raw: any): Scheduled[] | null {
  return Array.isArray(raw) && raw.every(validScheduled) ? raw.map(toScheduled) : null;
}
function isStarting(r: RunResult): boolean {
  try { return /starting/i.test(String(json(r)?.state ?? json(r)?.daemon?.state ?? "")); } catch { return /starting/i.test(r.stdout); }
}
const errText = (r: RunResult) => clip(redact((r.stderr || r.stdout).trim()).split("\n").slice(-2).join(" "), 300); // redact the whole text first
export const normState = (s: unknown) => String((s as any)?.state ?? s ?? "unknown").replace(/-/g, "_");

export function toSession(raw: any): Session {
  return {
    id: raw.id,
    title: raw.title === undefined ? undefined : redact(raw.title), // redacted on the way in, before any cut
    state: normState(raw.state),
    last_active_at: raw.last_active_at,
    created_at: raw.created_at,
    depth: raw.depth,
    project_id: raw.project_id,
    cwd: raw.cwd,
    worktree_id: raw.worktree_id ?? undefined,
    background: raw.background ?? null,
    pending_approvals: raw.pending_approvals ?? [],
  };
}

export function toScheduled(raw: any): Scheduled {
  const text = (raw.input?.content ?? []).map((c: any) => c.text ?? "").join("\n");
  const error = raw.error ? `${raw.error.code ?? "error"}: ${clip(redact(String(raw.error.message ?? "")).split(";")[0], 120)}` : undefined;
  return { id: raw.id, session: raw.session, due_at: raw.due_at, state: raw.state, text, created_at: raw.created_at, error };
}

/** admin: the read was the local administrator's, so a missing channel list means "no channels". */
export function toAgent(raw: any, admin = false): AgentInfo {
  const dead = [raw.state, raw.presence?.state].find((s) => s === "disabled" || s === "expired");
  const expired = typeof raw.expires_at === "number" && raw.expires_at <= Date.now();
  return {
    name: raw.name,
    kind: raw.kind,
    state: dead ?? (expired ? "expired" : raw.state ?? raw.presence?.state ?? "unknown"),
    parent: raw.parent?.name ?? null,
    delivery: raw.delivery ?? null,
    channels: (raw.delivery_channels ?? (admin ? [] : undefined))?.map((c: any) => ({ kind: c.kind, session: c.session, state: c.state, last: c.last_delivery ? { result: c.last_delivery.result, at: c.last_delivery.at } : undefined })),
  };
}

// Row checks for each kind of board list. A row that fails its check makes the whole list unreadable.
const str = (v: unknown) => typeof v === "string" && v.length > 0;
const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
export const ROW = {
  task: (i: any) => str(i.id) && num(i.number) && str(i.board_id) && str(i.status_id) && num(i.created_at) && num(i.updated_at)
    && (i.title === undefined || typeof i.title === "string") && (i.fields == null || (typeof i.fields === "object" && !Array.isArray(i.fields))),
  board: (i: any) => str(i.id) && str(i.slug),
  agent: (i: any) => str(i.name),
  event: (i: any) => str(i.kind),
};

/**
 * Reads every page of a board list. Every row must pass `valid` (see ROW). null when any page fails, a
 * row has another shape, or pages remain after max; [] when missingOk and the first read says "not found" (exit 5).
 */
async function pages(call: (args: string[]) => Promise<RunResult>, args: string[], valid: (i: any) => boolean, opts: { max?: number; missingOk?: boolean } = {}): Promise<Item[] | null> {
  const out: Item[] = [];
  let after: string | undefined;
  for (let i = 0; i < (opts.max ?? 20); i++) {
    const r = await call([...args, ...(after ? ["--after", after] : [])]);
    if (r.code === 5 && opts.missingOk && i === 0) return [];
    if (r.code !== 0) return null;
    let j: any;
    try { j = json(r); } catch { return null; }
    // A changed response shape leaves the scope unevaluated: it never reads as an empty list.
    if (!j || typeof j !== "object" || !Array.isArray(j.items) || j.items.some((i: any) => !i || typeof i !== "object" || Array.isArray(i) || !valid(i))
      || (j.next != null && (typeof j.next !== "string" || j.next === after))) return null;
    out.push(...j.items.map((i: Item) => ({ ...i, title: redact(typeof i.title === "string" ? i.title : "") }))); // redacted on the way in
    if (!j.next) return out;
    after = j.next;
  }
  return null; // pages remain: an incomplete list is never treated as complete
}

export async function gather(cfg: Config, run: Runner, now: number): Promise<Snapshot> {
  const F = cfg.paths.fleet;
  const B = cfg.paths.board;
  // If a daemon goes away after its probe, the first failed call marks it down and every later call
  // to it is skipped. A call between the stop and that first failure gets FLEETD_BIN and BOARDD_BIN
  // set to NO_DAEMON_BIN, so a start that uses them fails (see makeRunner).
  const LOST = /could not reach or start|failed to launch|is not running/i;
  const guarded = (bin: string, side: "fleet" | "board") => async (args: string[], o?: { admin?: boolean }): Promise<RunResult> => {
    if (!snap[side].up) return { code: 1, stdout: "", stderr: `${side} is down` };
    const r = await run(bin, args, o);
    if (r.code !== 0 && LOST.test(r.stderr)) {
      snap[side].up = false;
      snap[side].error = `${side} went away during the loop: ${errText(r)}`;
    }
    return r;
  };
  const fr = guarded(F, "fleet");
  const br = guarded(B, "board");
  const snap: Snapshot = {
    now,
    fleet: { up: false, sessions: {}, scheduled: null, recentSends: {}, awaiting: null, statusWarnings: null },
    board: { up: false, boards: null, statuses: {}, healthTasks: null, agents: {}, active: null, triage: {}, waits: null, disabledOwned: null },
  };

  // fleet: `daemon status` never starts the daemon; skip every other fleet call when it is down.
  const ds = await run(F, ["--json", "daemon", "status"]);
  snap.fleet.up = ds.code === 0 && !isStarting(ds); // a starting daemon is not ready yet
  if (!snap.fleet.up) snap.fleet.error = `fleet daemon status exit ${ds.code}: ${errText(ds)}`;
  if (snap.fleet.up) {
    for (const s of cfg.seats.filter((s) => s.enabled)) {
      const r = await fr(["--json", "session", "show", s.session]);
      const row = r.code === 0 ? parsed(r) : undefined;
      if (r.code === 0 && !(validSession(row) && row.id === s.session)) snap.fleet.sessions[s.session] = { error: "unexpected session response shape" };
      else if (r.code === 0) snap.fleet.sessions[s.session] = toSession(row);
      else if (/not found|no such session|unknown session/i.test(r.stderr + r.stdout)) snap.fleet.sessions[s.session] = { missing: true };
      else snap.fleet.sessions[s.session] = { error: errText(r) };
    }
    const sc = await fr(["--json", "scheduled", "list"]);
    snap.fleet.scheduled = sc.code === 0 ? scheduledList(parsed(sc)) : null;
    for (const s of cfg.seats.filter((s) => s.enabled && s.schedule?.enabled)) {
      const r = await fr(["--json", "scheduled", "list", "--all", "--session", s.session]);
      const list = r.code === 0 ? scheduledList(parsed(r)) : null;
      if (list) snap.fleet.recentSends[s.session] = list.sort((a: Scheduled, b: Scheduled) => (b.created_at ?? 0) - (a.created_at ?? 0)).slice(0, 3);
    }
    if (cfg.machine.enabled) {
      const aw = await fr(["--json", "session", "list", "--state", "awaiting-approval"]);
      const awRows = aw.code === 0 ? parsed(aw) : null;
      snap.fleet.awaiting = Array.isArray(awRows) && awRows.every(validSession) ? awRows.map(toSession) : null;
      // `fleet status` starts fleetd when it is down. Probe again just before it, in the same chain.
      const again = snap.fleet.up ? await run(F, ["--json", "daemon", "status"]) : null;
      if (!again || again.code !== 0 || isStarting(again)) {
        // fleet went away (or the probe failed) during the loop: every fleet reading of this loop is void.
        snap.fleet = { up: false, sessions: {}, scheduled: null, recentSends: {}, awaiting: null, statusWarnings: null,
          error: again ? `fleet went away during the loop: daemon status exit ${again.code}: ${errText(again)}` : "fleet went away during the loop" };
      } else {
        const st = await fr(["status"]);
        // fleet prints its notes (for example "fleetd is older than this CLI") on stderr.
        snap.fleet.statusWarnings = st.code === 0
          // Redact the whole text before the split, so a multi-line credential cannot leave a fragment.
          ? redact(`${st.stderr}\n${st.stdout}`).split("\n").map((l) => l.trim()).filter((l) => /\b(warn(ing)?|older|newer|mismatch|restart)\b/i.test(l)).slice(0, 10)
          : null;
      }
    }
  }

  // board: `daemon status` never starts boardd.
  const bs = await run(B, ["--json", "daemon", "status"]);
  snap.board.up = bs.code === 0 && !isStarting(bs);
  if (!snap.board.up) {
    snap.board.error = `board daemon status exit ${bs.code}: ${errText(bs)}`;
    return snap;
  }
  const bl = (await pages(br, ["--json", "board", "list", "--limit", "500"], ROW.board)) as unknown as { id: string; slug: string }[] | null;
  snap.board.boards = bl && bl.map((b) => ({ id: b.id, slug: b.slug }));
  const hs = await br(["--json", "status", "list", "-b", cfg.board.slug]);
  const hsBody = hs.code === 0 ? parsed(hs) : undefined;
  if (Array.isArray(hsBody?.statuses)) snap.board.statuses[cfg.board.slug] = hsBody.statuses;
  snap.board.healthTasks = await pages(br, ["--json", "task", "list", "-b", cfg.board.slug, "--limit", "500"], ROW.task);

  for (const s of cfg.seats.filter((s) => s.enabled && s.identity)) {
    const r = await br(["--json", "agent", "show", s.identity!], { admin: cfg.board.delivery_read === "admin" });
    const agent = r.code === 0 ? parsed(r)?.agent : undefined;
    snap.board.agents[s.identity!] = r.code !== 0 ? { error: errText(r) }
      : agent && typeof agent === "object" && agent.name === s.identity ? toAgent(agent, cfg.board.delivery_read === "admin")
      : { error: "unexpected agent response shape" };
  }

  if (cfg.board_checks.enabled) {
    const act = await pages(br, ["--json", "task", "list", "--all-boards", "--category", "active", "--limit", "200"], ROW.task);
    const rev = await pages(br, ["--json", "task", "list", "--all-boards", "--category", "review", "--limit", "200"], ROW.task);
    snap.board.active = act && rev ? [...act, ...rev] : null;
    for (const b of snap.board.boards ?? []) {
      if (cfg.board_checks.skip.includes(b.slug)) continue;
      // Every page, or the board stays unevaluated. Exit 5: the board has no Triage status.
      const items = await pages(br, ["--json", "task", "list", "-b", b.slug, "--status", "Triage", "--limit", "500"], ROW.task, { missingOk: true });
      if (items) snap.board.triage[b.slug] = items;
    }
    snap.board.waits = await pages(br, ["--json", "task", "find", "--waiting-on", cfg.board.user, "--limit", "500"], ROW.task);
    if (snap.board.waits?.some(item => waitSince(item, cfg.board.user) === null)) snap.board.waits = null;
    snap.board.disabledOwned = await pages(br, ["--json", "task", "find", "--owner-state", "disabled", "--limit", "500"], ROW.task);
  }
  return snap;
}

/**
 * Who made each task's last move to Resolved, from the board's own history (authoritative, also when
 * the reply to our move was lost). true: the task's creator (the supervisor). Unknown counts as "not us".
 */
export async function resolvedByUs(cfg: Config, run: Runner, items: Item[], resolvedStatus?: string): Promise<Map<string, boolean>> {
  const out = new Map<string, boolean>();
  const call = (args: string[]) => run(cfg.paths.board, args);
  for (const i of items) {
    const events = (await pages(call, ["--json", "task", "history", i.id, "--limit", "500"], ROW.event)) as unknown as { kind: string; seq?: number; actor?: string; data?: any }[] | null;
    if (!events) continue;
    // The destination status is the moved card's status_id; a `changes` list, when present, names it too.
    const toResolved = (d: any) => (!!resolvedStatus && d?.item?.status_id === resolvedStatus)
      || (d?.changes ?? []).some((c: any) => c.field === "status" && c.to?.name === "Resolved");
    const last = events.filter((e) => e.kind === "item_moved" && toResolved(e.data)).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0)).at(-1);
    out.set(i.id, !!last && !!i.created_by?.id && last.actor === i.created_by.id);
  }
  return out;
}

/** Project id -> slug, read only for the weekly hygiene report. */
export async function listProjects(cfg: Config, run: Runner): Promise<Record<string, string>> {
  const r = await run(cfg.paths.fleet, ["--json", "project", "list"]);
  const rows = r.code === 0 ? parsed(r) : null;
  if (!Array.isArray(rows)) return {};
  return Object.fromEntries(rows.filter((p: any) => p && typeof p.id === "string").map((p: any) => [p.id, String(p.slug ?? p.name ?? p.id)]));
}

/** The agent list, read only for the daily configuration review. */
export async function listAgents(cfg: Config, run: Runner): Promise<AgentInfo[] | null> {
  const items = await pages((a) => run(cfg.paths.board, a), ["--json", "agent", "list", "--limit", "500"], ROW.agent);
  return items && (items as unknown[]).map((a) => toAgent(a, cfg.board.delivery_read === "admin"));
}
