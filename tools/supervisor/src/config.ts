// Load orchestration.yaml, fill defaults, and validate it.
import { readFileSync } from "node:fs";

export type Severity = "info" | "warn" | "error" | "critical";
export const SEVERITIES: Severity[] = ["info", "warn", "error", "critical"];
export const PRIORITY: Record<Severity, string> = { info: "low", warn: "medium", error: "high", critical: "urgent" };
export const sevRank = (s: Severity) => SEVERITIES.indexOf(s);

export interface Threshold { after: number; severity: Severity }

export interface ScheduleExpect {
  enabled: boolean;
  within: number; // a pending send must be due within this many ms
  match?: string; // optional substring of the scheduled text
  skip_when_state: string[]; // do not check while the session is in one of these states
  severity: Severity;
  note?: string;
}

export interface Seat {
  name: string;
  session: string;
  identity?: string;
  role: string;
  enabled: boolean;
  ok_states: string[];
  fail_states: string[];
  fail_severity: Severity;
  awaiting_approval_after: number;
  quiet: Threshold[];
  quiet_skip_states: string[];
  schedule?: ScheduleExpect;
  background?: { enabled: boolean; states: string[]; severity: Severity };
  delivery: { enabled: boolean; max_age: number | null; severity: Severity };
  note?: string;
}

export interface BoardThresholds {
  stale_after: number;
  stale_severity: Severity;
  triage_after: number;
  user_wait_after: number;
  disabled_owner: boolean;
}

export interface Config {
  interval: number;
  command_timeout: number;
  lock_port: number;
  paths: { fleet: string; board: string; path: string; home: string; fleet_home?: string; board_home?: string };
  board: { slug: string; identity: string; user: string; delivery_read: "admin" | "self"; delivery_read_reason?: string };
  reports: { include_titles: boolean };
  lifecycle: {
    open_after_loops: number;
    open_after_loops_critical: number;
    clear_after_loops: number;
    still_open_comment: number;
    max_new_per_loop: number;
    dismissed_quiet: number | null;
  };
  machine: { enabled: boolean; awaiting_approval_after: number; severity: Severity };
  config_review: { enabled: boolean; at: string; long_running_after: number };
  hygiene: { enabled: boolean; weekday: string; at: string; stopped_after: number; attach_over: number; exempt: { session: string; reason?: string }[] };
  board_checks: { enabled: boolean; skip: string[]; defaults: BoardThresholds; boards: Record<string, BoardThresholds> };
  seats: Seat[];
}

const UNITS: Record<string, number> = { ms: 1, s: 1e3, m: 6e4, h: 3.6e6, d: 8.64e7 };
const SESSION_ID = /^ses_[0-9a-z]{1,64}$/;
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

export function dur(v: unknown, field: string): number {
  if (typeof v === "number") return v;
  const m = typeof v === "string" ? /^(\d+(?:\.\d+)?)(ms|s|m|h|d)$/.exec(v.trim()) : null;
  if (!m) throw new Error(`${field}: expected a duration like 30m, 6h or 1d`); // never echo the value: it could be a secret
  return Number(m[1]) * UNITS[m[2]];
}

const optDur = (v: unknown, field: string) => (v === null || v === undefined ? null : dur(v, field));

function sev(v: unknown, field: string, dflt: Severity): Severity {
  if (v === undefined) return dflt;
  if (!SEVERITIES.includes(v as Severity)) throw new Error(`${field}: severity must be one of ${SEVERITIES.join(", ")}`);
  return v as Severity;
}

const strs = (v: unknown, dflt: string[]): string[] => (Array.isArray(v) ? v.map(String) : dflt);

function thresholds(raw: any, base: BoardThresholds, f: string): BoardThresholds {
  raw ??= {};
  return {
    stale_after: raw.stale_after !== undefined ? dur(raw.stale_after, `${f}.stale_after`) : base.stale_after,
    stale_severity: sev(raw.stale_severity, `${f}.stale_severity`, base.stale_severity),
    triage_after: raw.triage_after !== undefined ? dur(raw.triage_after, `${f}.triage_after`) : base.triage_after,
    user_wait_after: raw.user_wait_after !== undefined ? dur(raw.user_wait_after, `${f}.user_wait_after`) : base.user_wait_after,
    disabled_owner: raw.disabled_owner ?? base.disabled_owner,
  };
}

function seat(raw: any, d: any, i: number): Seat {
  const f = `seats[${i}]`;
  const g = (k: string) => (raw[k] !== undefined ? raw[k] : d[k]);
  if (!raw.name || !/^[a-z0-9][a-z0-9-]*$/.test(raw.name)) throw new Error(`${f}.name: use lower-case letters, digits and '-'`);
  if (!SESSION_ID.test(String(raw.session ?? ""))) throw new Error(`${f}.session: expected a fleet session id (ses_…)`);
  const quiet = (g("quiet") ?? []).map((t: any, j: number) => ({
    after: dur(t.after, `${f}.quiet[${j}].after`),
    severity: sev(t.severity, `${f}.quiet[${j}].severity`, "warn"),
  }));
  const s = raw.schedule;
  const bg = raw.background;
  const dl = { ...(d.delivery ?? {}), ...(raw.delivery ?? {}) };
  return {
    name: raw.name,
    session: raw.session,
    identity: raw.identity ?? undefined,
    role: raw.role ?? "seat",
    enabled: raw.enabled ?? true,
    ok_states: strs(g("ok_states"), ["running", "idle", "parked"]),
    fail_states: strs(g("fail_states"), ["failed", "stopped"]),
    fail_severity: sev(g("fail_severity"), `${f}.fail_severity`, "error"),
    awaiting_approval_after: dur(g("awaiting_approval_after") ?? "30m", `${f}.awaiting_approval_after`),
    quiet: quiet.sort((a: Threshold, b: Threshold) => a.after - b.after),
    quiet_skip_states: strs(g("quiet_skip_states"), []),
    schedule: s
      ? {
          enabled: s.enabled ?? true,
          within: dur(s.within, `${f}.schedule.within`),
          match: s.match,
          skip_when_state: strs(s.skip_when_state, []),
          severity: sev(s.severity, `${f}.schedule.severity`, "warn"),
          note: s.note,
        }
      : undefined,
    background: bg
      ? { enabled: bg.enabled ?? true, states: strs(bg.states, ["running"]), severity: sev(bg.severity, `${f}.background.severity`, "warn") }
      : undefined,
    delivery: {
      enabled: (dl.enabled ?? true) && !!raw.identity,
      max_age: optDur(dl.max_age, `${f}.delivery.max_age`),
      severity: sev(dl.severity, `${f}.delivery.severity`, "error"),
    },
    note: raw.note,
  };
}

export function parseConfig(raw: any): Config {
  if (!raw || typeof raw !== "object") throw new Error("config: empty or not a map");
  const p = raw.paths ?? {};
  const home = p.home ?? process.env.HOME ?? "";
  const bc = raw.board_checks ?? {};
  const bdef = thresholds(bc.defaults, { stale_after: 8.64e7, stale_severity: "warn", triage_after: 4.32e7, user_wait_after: 8.64e7, disabled_owner: true }, "board_checks.defaults");
  const boards: Record<string, BoardThresholds> = {};
  for (const [slug, v] of Object.entries(bc.boards ?? {})) boards[slug] = thresholds(v, bdef, `board_checks.boards.${slug}`);
  const lc = raw.lifecycle ?? {};
  const m = raw.machine ?? {};
  const cr = raw.config_review ?? {};
  const seats = (raw.seats ?? []).map((s: any, i: number) => seat(s, raw.seat_defaults ?? {}, i));
  const names = new Set<string>();
  for (const s of seats) {
    if (names.has(s.name)) throw new Error(`seats: duplicate name ${s.name}`);
    names.add(s.name);
  }
  const hhmm = (v: unknown, f: string) => {
    const s = String(v);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) throw new Error(`${f}: expected HH:MM (local time)`);
    return s;
  };
  const hy = raw.hygiene ?? {};
  const weekday = String(hy.weekday ?? "mon").toLowerCase().slice(0, 3);
  if (!WEEKDAYS.includes(weekday)) throw new Error("hygiene.weekday: expected a day name such as mon");
  if (raw.board?.user === undefined) throw new Error("board.user: required (your user's board handle; waits on it are counted)");
  const deliveryRead = raw.board?.delivery_read ?? "self";
  if (deliveryRead !== "self" && deliveryRead !== "admin") throw new Error("board.delivery_read: expected self or admin");
  const deliveryReason = raw.board?.delivery_read_reason;
  if (deliveryRead === "admin" && !(typeof deliveryReason === "string" && deliveryReason.trim())) {
    throw new Error("board.delivery_read: admin needs board.delivery_read_reason (why the supervisor reads as the local administrator)");
  }
  const absolute = (v: unknown, f: string) => {
    if (v === undefined) return undefined;
    if (typeof v !== "string" || !v.startsWith("/")) throw new Error(`${f}: expected an absolute path`);
    return v;
  };
  // Port 0 would give each process its own free port: two supervisors could then both "hold" the lock.
  const port = (v: unknown) => {
    if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 65535) throw new Error("lock_port: expected an integer from 1 to 65535");
    return v;
  };
  const includeTitles = raw.reports?.include_titles ?? false;
  if (typeof includeTitles !== "boolean") throw new Error("reports.include_titles: expected true or false");
  return {
    interval: dur(raw.interval ?? "5m", "interval"),
    command_timeout: dur(raw.command_timeout ?? "30s", "command_timeout"),
    lock_port: port(raw.lock_port ?? 47391),
    paths: {
      fleet: p.fleet ?? `${home}/.local/bin/fleet`,
      board: p.board ?? `${home}/.cargo/bin/board`,
      path: p.path ?? `${home}/.local/bin:${home}/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin`,
      home,
      fleet_home: absolute(p.fleet_home, "paths.fleet_home"),
      board_home: absolute(p.board_home, "paths.board_home"),
    },
    board: {
      slug: raw.board?.slug ?? "health",
      identity: raw.board?.identity ?? "supervisor",
      user: String(raw.board.user),
      delivery_read: deliveryRead,
      ...(deliveryRead === "admin" ? { delivery_read_reason: deliveryReason } : {}),
    },
    reports: { include_titles: includeTitles },
    lifecycle: {
      open_after_loops: lc.open_after_loops ?? 2,
      open_after_loops_critical: lc.open_after_loops_critical ?? 1,
      clear_after_loops: lc.clear_after_loops ?? 2,
      still_open_comment: dur(lc.still_open_comment ?? "6h", "lifecycle.still_open_comment"),
      max_new_per_loop: lc.max_new_per_loop ?? 5,
      dismissed_quiet: optDur(lc.dismissed_quiet, "lifecycle.dismissed_quiet"),
    },
    machine: {
      enabled: m.enabled ?? true,
      awaiting_approval_after: dur(m.awaiting_approval_after ?? "30m", "machine.awaiting_approval_after"),
      severity: sev(m.severity, "machine.severity", "warn"),
    },
    config_review: {
      enabled: cr.enabled ?? true,
      at: hhmm(cr.at ?? "09:00", "config_review.at"),
      long_running_after: dur(cr.long_running_after ?? "24h", "config_review.long_running_after"),
    },
    hygiene: {
      enabled: hy.enabled ?? true,
      weekday,
      at: hhmm(hy.at ?? "09:30", "hygiene.at"),
      stopped_after: dur(hy.stopped_after ?? "7d", "hygiene.stopped_after"),
      attach_over: hy.attach_over ?? 20,
      exempt: (hy.exempt ?? []).map((e: any, i: number) => {
        const session = typeof e === "string" ? e : e?.session;
        if (!SESSION_ID.test(String(session))) throw new Error(`hygiene.exempt[${i}]: expected a session id`);
        return { session, reason: e?.reason };
      }),
    },
    board_checks: { enabled: bc.enabled ?? true, skip: strs(bc.skip, []), defaults: bdef, boards },
    seats,
  };
}

/** The example map has invented session ids. The supervisor refuses to run on it. */
export const EXAMPLE_SESSION = /^ses_example/;

export function loadConfig(path: string): Config {
  const cfg = parseConfig(Bun.YAML.parse(readFileSync(path, "utf8")));
  if (cfg.seats.some((s) => EXAMPLE_SESSION.test(s.session))) {
    throw new Error("seats: replace the example session ids (ses_example…) with your seats' real session ids");
  }
  return cfg;
}
