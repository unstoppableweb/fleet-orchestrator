// Rolling report tasks: each run closes the open one with the same key and creates a new one.
//   config.review     daily: a nudge to tune the map and thresholds
//   hygiene.sessions  weekly: stopped sessions to consider removing (a suggestion only)
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./config";
import { PRIORITY } from "./config";
import { ago } from "./checks";
import type { AgentInfo, Item, Session, Snapshot } from "./gather";
import type { State, TaskInput } from "./lifecycle";
import { FIELD, footer, ours, statusName } from "./lifecycle";
import { createExclusive, privateDir, readPrivate } from "./safefs";
import { clip, redact, scrub } from "./text";

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const pad = (n: number) => String(n).padStart(2, "0");
export const localDay = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
/**
 * Session titles and project names are free text and can hold private words. The board copy gets them
 * only when reports.include_titles is true; then one line each, without Markdown marks. The local CSV keeps them.
 */
export const titleText = (cfg: Config, title?: string) =>
  cfg.reports.include_titles && title ? ` "${clip(title.replace(/[\r\n]+/g, " ").replace(/[`*_[\]<>#|]/g, ""), 70)}"` : "";
const isoT = (t?: number) => (t ? new Date(t).toISOString().replace(/\.\d+Z$/, "Z") : "unknown");

/** The period id of the latest scheduled run at or before now, or null if none is due yet today. */
export function currentPeriod(now: number, at: string, weekday?: string): string | null {
  const [h, m] = at.split(":").map(Number);
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  if (weekday) {
    const want = WEEKDAYS.indexOf(weekday.slice(0, 3).toLowerCase());
    let back = (d.getDay() - want + 7) % 7;
    if (back === 0 && d.getTime() > now) back = 7;
    d.setDate(d.getDate() - back);
    return localDay(d.getTime());
  }
  return d.getTime() <= now ? localDay(now) : null;
}

export interface ReportAction {
  kind: "report";
  key: string;
  period: string;
  input: TaskInput;
  attach?: { name: string; content: string; path?: string }; // a local CSV (never uploaded); path set by persistReports
  close: { id: string; ref: string }[]; // open tasks of earlier periods only
  existing?: { id: string; number: number; status_id?: string; fields: Record<string, string> }; // this period's task, from an earlier partial run
}

export function reportAction(cfg: Config, key: string, period: string, title: string, body: string, tasks: Item[], statuses: { id: string; name: string }[], now: number, attach?: ReportAction["attach"]): ReportAction {
  const mine = tasks.filter((t) => ours(cfg, t, key));
  const period_ = (t: Item) => t.fields?.["supervisor.period"] ?? "";
  const existing = mine.filter((t) => period_(t) === period).sort((a, b) => b.created_at - a.created_at)[0];
  const open = mine.filter((t) => period_(t) < period && !["Resolved", "Dismissed"].includes(statusName(cfg, statuses, t)));
  return {
    kind: "report", key, period,
    input: {
      title, description: body + footer(key, key, undefined, now, now), priority: PRIORITY.info,
      fields: { [FIELD.key]: key, [FIELD.check]: key, [FIELD.severity]: "info", "supervisor.period": period, [FIELD.first]: isoT(now) },
      idempotencyKey: `sup-${key}-${period}`,
    },
    attach,
    close: open.map((t) => ({ id: t.id, ref: `${cfg.board.slug}#${t.number}` })),
    existing: existing && { id: existing.id, number: existing.number, status_id: existing.status_id, fields: { ...(existing.fields ?? {}) } },
  };
}

function seatLine(cfg: Config, s: Config["seats"][number]): string {
  const e: string[] = [`states ok: ${s.ok_states.join("/")}`];
  if (s.quiet.length) e.push(`quiet: ${s.quiet.map((q) => `${ago(q.after)}->${q.severity}`).join(", ")}${s.quiet_skip_states.length ? ` (not while ${s.quiet_skip_states.join("/")})` : ""}`);
  if (s.schedule) e.push(`schedule${s.schedule.enabled ? "" : " (DISABLED)"}: due within ${ago(s.schedule.within)}${s.schedule.match ? ` matching "${s.schedule.match}"` : ""}${s.schedule.skip_when_state.length ? ` unless ${s.schedule.skip_when_state.join("/")}` : ""}`);
  if (s.background) e.push(`background${s.background.enabled ? "" : " (DISABLED)"} while ${s.background.states.join("/")}`);
  if (s.identity) e.push(`delivery ${s.delivery.enabled ? "checked" : "not checked"}${s.delivery.max_age ? `, max age ${ago(s.delivery.max_age)}` : ""}`);
  return `- **${s.name}**${s.enabled ? "" : " (DISABLED)"} \`${s.session}\` ${s.identity ? `(${s.identity}) ` : ""}— ${s.role}. ${e.join(". ")}.`;
}

export function configReview(cfg: Config, snap: Snapshot, state: State, agents: AgentInfo[] | null, all: Session[] | null, tasks: Item[], statuses: { id: string; name: string }[], period: string): ReportAction {
  const now = snap.now;
  const L: string[] = [
    "Daily nudge: review the supervisor's map and thresholds in `orchestration.yaml`. Change what is wrong. Then move this task to Resolved. The next review replaces it.",
    "", "## Seats and expectations", ...cfg.seats.map((s) => seatLine(cfg, s)),
    "", "## Thresholds",
    `- Board defaults: stale after ${ago(cfg.board_checks.defaults.stale_after)} (${cfg.board_checks.defaults.stale_severity}), Triage after ${ago(cfg.board_checks.defaults.triage_after)}, waits on ${cfg.board.user} after ${ago(cfg.board_checks.defaults.user_wait_after)}, disabled owners ${cfg.board_checks.defaults.disabled_owner ? "on" : "off"}.`,
    ...Object.entries(cfg.board_checks.boards).map(([b, t]) => `- ${b}: stale after ${ago(t.stale_after)}, Triage after ${ago(t.triage_after)}, waits on ${cfg.board.user} after ${ago(t.user_wait_after)}.`),
    `- Lifecycle: open after ${cfg.lifecycle.open_after_loops} loops (critical ${cfg.lifecycle.open_after_loops_critical}), resolve after ${cfg.lifecycle.clear_after_loops} clear loops, at most ${cfg.lifecycle.max_new_per_loop} new issues per loop, still-open comment every ${ago(cfg.lifecycle.still_open_comment)}, Dismissed quiet ${cfg.lifecycle.dismissed_quiet ? ago(cfg.lifecycle.dismissed_quiet) : "until it clears and comes back"}.`,
    `- Loop interval: ${ago(cfg.interval)}. Machine checks: ${cfg.machine.enabled ? `on (approvals after ${ago(cfg.machine.awaiting_approval_after)})` : "off"}.`,
  ];
  const day = 8.64e7;
  const noisy = Object.entries(state.issues)
    .map(([k, t]) => ({ k, t, ev: t.history.filter((h) => now - h.at < day && ["dismissed", "closed-by-person", "reopened"].includes(h.ev)) }))
    .filter((x) => x.ev.length);
  L.push("", "## Issues of the last day that were Dismissed or flapped");
  L.push(...(noisy.length ? noisy.map((x) => `- ${x.t.ref} \`${x.k}\`: ${x.ev.map((h) => `${h.ev} ${isoT(h.at)}`).join(", ")}`) : ["- None."]));

  const dead = cfg.seats.filter((s) => s.enabled).map((s) => ({ s, x: snap.fleet.sessions[s.session] }))
    .filter(({ x }) => x && ("missing" in x || ("state" in x && ["stopped", "failed"].includes(x.state))));
  L.push("", "## Seats in the map with no live session");
  L.push(...(!snap.fleet.up ? ["- Not checked: fleet was not reachable."] : dead.length ? dead.map(({ s, x }) => `- ${s.name} \`${s.session}\`: ${"missing" in x! ? "not found" : (x as Session).state}`) : ["- None."]));

  const mapped = new Set(cfg.seats.map((s) => s.session));
  L.push("", `## Live top-level sessions older than ${ago(cfg.config_review.long_running_after)} that are not in the map`);
  if (!all) L.push("- Not checked: the session list could not be read.");
  else {
    const extra = all.filter((s) => s.depth === 0 && ["running", "idle", "parked", "awaiting_approval"].includes(s.state) && !mapped.has(s.id)
      && s.created_at && now - s.created_at >= cfg.config_review.long_running_after && s.last_active_at && now - s.last_active_at < 3 * day)
      .sort((a, b) => (b.last_active_at ?? 0) - (a.last_active_at ?? 0));
    L.push(...(extra.length ? extra.slice(0, 30).map((s) => `- \`${s.id}\`${titleText(cfg, s.title)} — ${s.state}, age ${ago(now - s.created_at!)}, active ${ago(now - s.last_active_at!)} ago`) : ["- None."]));
    if (extra.length > 30) L.push(`- … and ${extra.length - 30} more.`);
  }
  const ids = new Set(cfg.seats.map((s) => s.identity).filter(Boolean));
  L.push("", "## Active board identities that are not in the map");
  if (!agents) L.push("- Not checked: the agent list could not be read.");
  else {
    const extra = agents.filter((a) => a.kind === "agent" && a.state !== "disabled" && a.state !== "expired" && !a.parent && !ids.has(a.name) && a.name !== cfg.board.identity);
    L.push(...(extra.length ? extra.map((a) => `- ${a.name} (${a.state})`) : ["- None."]));
  }
  return reportAction(cfg, "config.review", period, `Review the supervisor configuration (${period})`, L.join("\n"), tasks, statuses, now);
}

/** One CSV cell. A cell that a spreadsheet could read as a formula gets a leading quote, so it stays text. */
export const csv = (v: unknown) => {
  let s = redact(String(v ?? ""));
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function hygiene(cfg: Config, now: number, all: Session[], projects: Record<string, string>, tasks: Item[], statuses: { id: string; name: string }[], period: string, exists: (p: string) => boolean = existsSync): ReportAction {
  const H = cfg.hygiene;
  const exempt = new Set(H.exempt.map((e) => e.session));
  const rows = all
    .filter((s) => s.state === "stopped" && !exempt.has(s.id) && s.last_active_at && now - s.last_active_at > H.stopped_after)
    .sort((a, b) => (a.last_active_at ?? 0) - (b.last_active_at ?? 0))
    .map((s) => ({ id: s.id, title: clip(s.title, 120), project: (s.project_id && projects[s.project_id]) || "-", cwd: s.cwd ?? "-", last: s.last_active_at!, wt: s.cwd ? (exists(s.cwd) ? "yes" : "no") : "-" }));
  const line = (r: (typeof rows)[number]) => `- \`${r.id}\`${titleText(cfg, r.title)}${cfg.reports.include_titles ? ` — ${r.project}` : ""}, last active ${isoT(r.last)} (${ago(now - r.last)} ago), worktree exists: ${r.wt}`;
  const big = rows.length > H.attach_over;
  const body = [
    `Weekly hygiene: ${rows.length} fleet session(s) are stopped and had no activity for more than ${ago(H.stopped_after)}. Consider removing them. This list is a suggestion only: the supervisor never removes anything.`,
    `Exempt sessions (config \`hygiene.exempt\`): ${H.exempt.length}. To stop a session from being listed, add its id there with a reason.`,
    // The full list stays on this machine: the board cannot bind an upload to the health board (see board.ts).
    "", big ? `## The oldest ${H.attach_over} (the full list is in state/reports/stopped-sessions-${period}.csv on the supervisor's machine)` : "## Sessions", ...(rows.length ? rows.slice(0, big ? H.attach_over : rows.length).map(line) : ["- None."]),
  ].join("\n");
  const attach = { name: `stopped-sessions-${period}.csv`, content: ["id,title,project,cwd,last_active,worktree_exists", ...rows.map((r) => [r.id, r.title, r.project, r.cwd, isoT(r.last), r.wt].map(csv).join(","))].join("\n") + "\n" };
  return reportAction(cfg, "hygiene.sessions", period, `Stopped sessions to consider removing (${period}): ${rows.length}`, body, tasks, statuses, now, attach);
}


/**
 * Saves each report's whole payload (title, text, fields, CSV) once per period, before the first create,
 * and reuses it: until the task exists a retry creates the same report. The CSV stays a local file.
 */
export function persistReports(actions: { kind: string }[], dir: string): void {
  privateDir(dir); // this account only, mode 0700, no link
  for (const x of actions) {
    if (x.kind !== "report") continue;
    const a = x as ReportAction;
    const saved = join(dir, `${a.key}-${a.period}.json`);
    // The cache holds the same redacted text that the board gets. Existing files are checked before a read.
    const cached = readPrivate(saved);
    if (cached === undefined) createExclusive(saved, JSON.stringify({ input: { ...a.input, title: scrub(a.input.title), description: scrub(a.input.description) } }));
    else if (!a.existing) a.input = JSON.parse(cached).input;
    if (!a.attach) continue;
    const path = join(dir, a.attach.name);
    const csvText = readPrivate(path);
    if (csvText !== undefined) a.attach.content = csvText;
    else createExclusive(path, a.attach.content); // cells are already redacted (csv())
    a.attach.path = path;
  }
}
