// Issue lifecycle on the health board: open, update, resolve, reopen, quiet (Dismissed).
// Pure planning: plan() returns actions; each action carries a commit() that updates
// the state only after the board write succeeds.
import type { Config } from "./config";
import { PRIORITY, sevRank } from "./config";
import type { Finding } from "./checks";
import { ago, scopeOf } from "./checks";
import type { Item } from "./gather";

export const VERSION = "0.1.0";
export const REPORT_KEYS = ["config.review", "hygiene.sessions"];
export const FIELD = { key: "supervisor.key", check: "supervisor.check", seat: "supervisor.seat", severity: "supervisor.severity", fp: "supervisor.fingerprint", first: "supervisor.first_seen" };

export interface Tracked {
  taskId: string;
  ref: string; // health#N
  check: string;
  scope: string;
  severity: string;
  fingerprint: string;
  title: string;
  mode: "open" | "resolved" | "quiet";
  firstSeen: number;
  lastSeen: number;
  lastNote: number; // last update or comment
  clearCount: number;
  holdCount: number; // loops seen while resolved/quiet (reopen hysteresis)
  clearedWhileQuiet?: boolean;
  quietSince?: number;
  /** The task's updated_at when this state last synced it. A different value means someone may have moved it. */
  seen?: number;
  history: { at: number; ev: string }[];
}

export interface State {
  version: 1;
  issues: Record<string, Tracked>;
  pending: Record<string, { count: number; firstSeen: number; scope: string }>;
  periodic: Record<string, string>; // report key -> last period id (day or ISO week)
}

export const emptyState = (): State => ({ version: 1, issues: {}, pending: {}, periodic: {} });

export interface TaskInput { title: string; description: string; priority: string; fields: Record<string, string>; idempotencyKey: string }
export type Action =
  | { kind: "create"; key: string; input: TaskInput; attach?: { name: string; content: string }; commit: (s: State, r: { id: string; number: number }) => void }
  | { kind: "update"; key: string; taskId: string; ref: string; title?: string; description?: string; priority?: string; fields?: Record<string, string>; comment?: string; commit: (s: State) => void }
  | { kind: "comment"; key: string; taskId: string; ref: string; body: string; commit: (s: State) => void }
  | { kind: "move"; key: string; taskId: string; ref: string; status: string; message: string; also?: Omit<Extract<Action, { kind: "update" }>, "kind" | "commit" | "key" | "taskId" | "ref">; commit: (s: State) => void };

const isoT = (t: number) => new Date(t).toISOString().replace(/\.\d+Z$/, "Z");
const pushHist = (t: Tracked, at: number, ev: string) => { t.history = [...t.history, { at, ev }].slice(-50); };

export function footer(key: string, check: string, seat: string | undefined, firstSeen: number, now: number): string {
  return ["", "---", "supervisor footer (do not edit)", "```", `key: ${key}`, `check: ${check}`, `seat: ${seat ?? "-"}`,
    `first_seen: ${isoT(firstSeen)}`, `updated: ${isoT(now)}`, `version: supervisor ${VERSION}`, "```"].join("\n");
}

export function parseFooter(desc: string | undefined): Record<string, string> | null {
  const m = /supervisor footer \(do not edit\)\n```\n([\s\S]*?)\n```/.exec(desc ?? "");
  if (!m) return null;
  return Object.fromEntries(m[1].split("\n").map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 1).trim()]));
}

export function describe(fd: Finding, firstSeen: number, now: number): string {
  return [`**What:** ${fd.summary}`, `**Severity:** ${fd.severity} (priority ${PRIORITY[fd.severity]})`,
    `**Since:** ${isoT(firstSeen)} (${ago(now - firstSeen)} ago)`, "", "**Evidence**", ...fd.evidence.map((e) => `- ${e}`),
    "", "**What to do**", fd.action, footer(fd.key, fd.check, fd.seat, firstSeen, now)].join("\n");
}

/** The state and the task field keep a short hash of the fingerprint, so a rebuilt state compares equal. */
export const fpHash = (fp: string) => Bun.hash(fp).toString(16);

const fields = (fd: Finding, firstSeen: number): Record<string, string> => ({
  [FIELD.key]: fd.key, [FIELD.check]: fd.check, [FIELD.seat]: fd.seat ?? "-", [FIELD.severity]: fd.severity,
  [FIELD.fp]: fpHash(fd.fingerprint), [FIELD.first]: isoT(firstSeen),
});

const DONE = ["Resolved", "Dismissed"];
/** Task id -> true when the board's history shows that the supervisor made the last move to Resolved. */
export type ResolvedBy = Map<string, boolean>;
const byUs = (t: Item, name: string, rb: ResolvedBy) => name === "Resolved" && rb.get(t.id) === true;

function track(cfg: Config, k: string, t: Item, name: string, now: number, ev: string, rb: ResolvedBy): Tracked {
  return {
    taskId: t.id, ref: `${cfg.board.slug}#${t.number}`, check: t.fields![FIELD.check] ?? k.split(":")[0], scope: scopeOf(k),
    severity: t.fields![FIELD.severity] ?? "warn", fingerprint: t.fields![FIELD.fp] ?? "", title: t.title,
    // Only a task whose last move to Resolved the board records as the supervisor's is "resolved".
    // Any other closed task (Dismissed, Resolved by a person, or unknown) is quiet: it is never reopened.
    mode: byUs(t, name, rb) ? "resolved" : DONE.includes(name) ? "quiet" : "open",
    firstSeen: Date.parse(t.fields![FIELD.first] ?? "") || t.created_at, lastSeen: t.updated_at, lastNote: t.updated_at, clearCount: 0, holdCount: 0,
    quietSince: DONE.includes(name) ? t.updated_at : undefined, history: [{ at: now, ev }],
  };
}

/** A health task is ours only if the supervisor created it and its key field matches. */
export function ours(cfg: Config, task: Item | undefined, key?: string): boolean {
  return !!task && task.created_by?.name === cfg.board.identity && !!task.fields?.[FIELD.key] && (!key || task.fields[FIELD.key] === key);
}

export function statusName(cfg: Config, statuses: { id: string; name: string }[], task: Item): string {
  return statuses.find((s) => s.id === task.status_id)?.name ?? "unknown";
}

/** Rebuilds tracking from the board when the state file is lost. */
export function rebuild(cfg: Config, tasks: Item[], statuses: { id: string; name: string }[], rb: ResolvedBy = new Map()): State {
  const st = emptyState();
  const latest = new Map<string, Item>();
  for (const t of tasks) {
    if (!ours(cfg, t)) continue;
    const k = t.fields![FIELD.key];
    if (REPORT_KEYS.includes(k)) continue; // reports reconcile by period on their next run
    if (!latest.has(k) || latest.get(k)!.created_at < t.created_at) latest.set(k, t);
  }
  for (const [k, t] of latest) st.issues[k] = track(cfg, k, t, statusName(cfg, statuses, t), Date.now(), "rebuilt", rb);
  return st;
}

export interface PlanInput {
  cfg: Config;
  state: State; // mutated in place for counters; board-dependent changes go through commit()
  findings: Finding[];
  evaluated: Set<string>;
  tasks: Map<string, Item>; // health tasks by id
  statuses: { id: string; name: string }[];
  now: number;
  resolvedBy?: ResolvedBy; // from the board's history: Resolved tasks that state tracks as open, or that changed since the last sync
}

export function plan({ cfg, state, findings, evaluated, tasks, statuses, now, resolvedBy = new Map() }: PlanInput): { actions: Action[]; deferred: string[]; notes: string[] } {
  const L = cfg.lifecycle;
  const actions: Action[] = [];
  const notes: string[] = [];
  const creates: { fd: Finding; act: Action }[] = [];
  const found = new Map(findings.map((x) => [x.key, x]));

  // 1. Sync with what people did on the board.
  for (const [key, t] of Object.entries(state.issues)) {
    const task = tasks.get(t.taskId);
    if (!task || !ours(cfg, task, key)) {
      notes.push(`${key}: ${t.ref} is gone or not ours. Tracking dropped.`);
      delete state.issues[key];
      continue;
    }
    const name = statusName(cfg, statuses, task);
    // Dismissed always means quiet, also for a task the supervisor resolved earlier. A Resolved task
    // that is still open here is ours only if its field says so (our move went through, its reply did not).
    if (name === "Resolved" && t.mode === "open" && byUs(task, name, resolvedBy)) {
      t.mode = "resolved"; t.clearCount = 0; t.holdCount = 0; pushHist(t, now, "resolved");
    } else if (name === "Resolved" && t.mode === "resolved" && task.updated_at !== t.seen && !byUs(task, name, resolvedBy)) {
      // The task changed since the last sync, and the history does not show that the supervisor made the
      // last move to Resolved (a person reopened and closed it between loops, or the history is missing).
      // Leave the task alone: quiet never reopens it.
      t.mode = "quiet"; t.quietSince = now; t.clearedWhileQuiet = false; t.holdCount = 0; t.clearCount = 0;
      pushHist(t, now, resolvedBy.has(task.id) ? "closed-by-person" : "history-unknown");
    } else if ((name === "Dismissed" && t.mode !== "quiet") || (name === "Resolved" && t.mode === "open")) {
      t.mode = "quiet"; t.quietSince = now; t.clearedWhileQuiet = false; t.holdCount = 0; t.clearCount = 0;
      pushHist(t, now, name === "Dismissed" ? "dismissed" : "closed-by-person");
    } else if (t.mode !== "open" && !DONE.includes(name)) {
      t.mode = "open"; t.clearCount = 0; pushHist(t, now, "reopened-by-person");
    }
    t.seen = task.updated_at;
  }
  // Adopt a task of ours that no entry tracks, so a retry never files a second task for the same key:
  // an open one (for example a create whose reply was lost), or a closed one created for a key
  // that is still pending (the reply was lost and a person closed the task before this loop).
  const tracked = new Set(Object.values(state.issues).map((t) => t.taskId));
  for (const task of [...tasks.values()].sort((a, b) => b.created_at - a.created_at)) {
    const k = task.fields?.[FIELD.key];
    if (!k || !ours(cfg, task, k) || REPORT_KEYS.includes(k) || tracked.has(task.id)) continue;
    const cur = state.issues[k];
    if (cur && (cur.mode === "open" || (tasks.get(cur.taskId)?.created_at ?? 0) >= task.created_at)) continue;
    const name = statusName(cfg, statuses, task);
    const forPending = !!state.pending[k] && task.created_at >= state.pending[k].firstSeen - 6e4;
    if (DONE.includes(name) && !forPending) continue;
    state.issues[k] = track(cfg, k, task, name, now, "adopted", resolvedBy);
    delete state.pending[k];
    notes.push(`${k}: adopted ${state.issues[k].ref}`);
  }

  const openAfter = (fd: Finding) => fd.severity === "critical" ? L.open_after_loops_critical : L.open_after_loops;

  const newTask = (fd: Finding, firstSeen: number, replaces?: string, reason = "The condition came back.") => {
    const desc = describe(fd, firstSeen, now) + (replaces ? `\n\nThe earlier issue ${replaces} was Dismissed or closed by a person. ${reason}` : "");
    creates.push({ fd, act: {
      kind: "create", key: fd.key,
      input: { title: fd.title, description: desc, priority: PRIORITY[fd.severity], fields: fields(fd, firstSeen), idempotencyKey: `sup-${fd.key}-${firstSeen}` },
      commit: (s, r) => {
        delete s.pending[fd.key];
        s.issues[fd.key] = { taskId: r.id, ref: `${cfg.board.slug}#${r.number}`, check: fd.check, scope: fd.scope, severity: fd.severity,
          fingerprint: fpHash(fd.fingerprint), title: fd.title, mode: "open", firstSeen, lastSeen: now, lastNote: now, clearCount: 0, holdCount: 0,
          history: [{ at: now, ev: "opened" }] };
      },
    } });
  };

  // 2. Conditions that hold now.
  for (const fd of findings) {
    const t = state.issues[fd.key];
    if (t) { t.scope = fd.scope; t.lastSeen = now; }
    if (t?.mode === "open") {
      t.clearCount = 0;
      const changed = t.severity !== fd.severity || t.fingerprint !== fpHash(fd.fingerprint);
      if (changed) {
        const what = t.severity !== fd.severity ? `Severity changed: ${t.severity} -> ${fd.severity}.` : "The evidence changed.";
        actions.push({ kind: "update", key: fd.key, taskId: t.taskId, ref: t.ref, title: fd.title, description: describe(fd, t.firstSeen, now),
          priority: PRIORITY[fd.severity], fields: fields(fd, t.firstSeen), comment: `${what} The description has the current evidence.`,
          commit: (s) => { const x = s.issues[fd.key]; if (!x) return; x.severity = fd.severity; x.fingerprint = fpHash(fd.fingerprint); x.title = fd.title; x.lastNote = now; pushHist(x, now, `changed:${fd.severity}`); } });
      } else if (now - t.lastNote >= L.still_open_comment) {
        actions.push({ kind: "comment", key: fd.key, taskId: t.taskId, ref: t.ref,
          body: `Still open (${ago(now - t.firstSeen)}). ${fd.evidence[0] ?? ""}`.trim(),
          commit: (s) => { const x = s.issues[fd.key]; if (x) x.lastNote = now; } });
      }
      continue;
    }
    if (t?.mode === "resolved") {
      t.holdCount += 1;
      if (t.holdCount >= openAfter(fd)) {
        actions.push({ kind: "move", key: fd.key, taskId: t.taskId, ref: t.ref, status: "Open", message: `The condition came back: ${fd.summary}`,
          also: { title: fd.title, description: describe(fd, t.firstSeen, now), priority: PRIORITY[fd.severity], fields: fields(fd, t.firstSeen) },
          commit: (s) => { const x = s.issues[fd.key]; if (!x) return; x.mode = "open"; x.holdCount = 0; x.clearCount = 0; x.severity = fd.severity; x.fingerprint = fpHash(fd.fingerprint); x.lastNote = now; pushHist(x, now, "reopened"); } });
      }
      continue;
    }
    if (t?.mode === "quiet") {
      t.clearCount = 0; // only consecutive clear loops count
      const expired = L.dismissed_quiet !== null && t.quietSince !== undefined && now - t.quietSince >= L.dismissed_quiet;
      if (t.clearedWhileQuiet || expired) {
        t.holdCount += 1;
        // A pending entry for the replacement too, so a lost create reply is adopted, not filed again.
        const p = (state.pending[fd.key] ??= { count: 0, firstSeen: now, scope: fd.scope });
        if (t.holdCount >= openAfter(fd)) newTask(fd, p.firstSeen, t.ref);
      }
      continue;
    }
    const p = (state.pending[fd.key] ??= { count: 0, firstSeen: now, scope: fd.scope });
    p.count += 1;
    if (p.count >= openAfter(fd)) newTask(fd, p.firstSeen);
  }

  // 3. Conditions that did not hold, in scopes that were evaluated. A seat that is no longer in the
  // map has nothing to check, so its issues count as evaluated and resolve.
  const seats = new Set(cfg.seats.map((x) => x.name));
  const gone = (scope: string) => /^(seat|schedule|identity|delivery):/.test(scope) && !seats.has(scope.slice(scope.indexOf(":") + 1));
  // "<family>:*" marks a whole check family as evaluated (it is disabled, so nothing holds).
  const isEval = (scope: string) => evaluated.has(scope) || evaluated.has(scope.replace(/:.*$/, ":*")) || gone(scope);
  for (const [key, t] of Object.entries(state.issues)) {
    if (found.has(key)) continue;
    if (!isEval(t.scope)) {
      t.clearCount = 0; // a failed read breaks a clear streak: only consecutive observed clears count
      continue;
    }
    t.holdCount = 0;
    if (t.mode === "open") {
      t.clearCount += 1;
      if (t.clearCount >= L.clear_after_loops) {
        actions.push({ kind: "move", key, taskId: t.taskId, ref: t.ref, status: "Resolved",
          message: `Cleared: the condition did not hold for ${t.clearCount} loops in a row (open for ${ago(now - t.firstSeen)}).`,
          commit: (s) => { const x = s.issues[key]; if (!x) return; x.mode = "resolved"; x.clearCount = 0; x.lastNote = now; pushHist(x, now, "resolved"); } });
      }
    } else if (t.mode === "quiet") {
      t.clearCount += 1;
      if (t.clearCount >= L.clear_after_loops) t.clearedWhileQuiet = true;
    }
  }
  for (const [key, p] of Object.entries(state.pending)) if (!found.has(key) && isEval(p.scope)) delete state.pending[key];

  // 4. Cap new tasks per loop; the most severe go first, the rest wait (still pending).
  creates.sort((a, b) => sevRank(b.fd.severity) - sevRank(a.fd.severity));
  const deferred: string[] = [];
  creates.forEach((c, i) => (i < L.max_new_per_loop ? actions.push(c.act) : deferred.push(c.fd.key)));
  return { actions, deferred, notes };
}

