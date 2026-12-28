// Pure checks: snapshot + config -> findings, plus the scopes that were evaluated.
// A tracked issue clears only when its scope was evaluated and it was not found again.
import type { Config, Seat, Severity } from "./config";
import { sevRank } from "./config";
import { clip } from "./text";
import { waitSince, type AgentInfo, type Item, type Session, type Snapshot } from "./gather";

export interface Finding {
  key: string; // stable: <check>:<subject>
  check: string;
  scope: string;
  seat?: string;
  severity: Severity;
  title: string;
  summary: string;
  evidence: string[];
  action: string;
  fingerprint: string; // changes only when the evidence changes materially
}

export interface CheckResult { findings: Finding[]; evaluated: Set<string> }

export function ago(ms: number): string {
  const m = Math.round(ms / 6e4);
  if (m < 90) return `${m}m`;
  const h = ms / 3.6e6;
  return h < 48 ? `${Math.round(h)}h` : `${Math.round(h / 24)}d`;
}
const iso = (t?: number) => (t ? new Date(t).toISOString().replace(/\.\d+Z$/, "Z") : "unknown");

const SEAT_CHECKS = ["session.missing", "session.state", "session.approval", "session.quiet", "background.missing"];

/** The scope a key belongs to; a key clears only when its scope was evaluated this loop. */
export function scopeOf(key: string): string {
  const i = key.indexOf(":");
  const check = key.slice(0, i);
  const subject = key.slice(i + 1);
  if (SEAT_CHECKS.includes(check)) return `seat:${subject}`; // needs only the seat's session read
  if (check === "schedule.missing" || check === "schedule.overdue") return `schedule:${subject}`; // also needs the scheduled-send list
  if (check === "identity.disabled") return `identity:${subject}`; // needs the agent read
  if (check.startsWith("delivery.")) return `delivery:${subject}`; // needs visible delivery data
  if (check === "board.triage") return key; // one Triage read per board
  if (check === "fleet.unreachable") return "fleet";
  return check;
}

function f(p: Omit<Finding, "fingerprint" | "scope"> & { fingerprint?: string; scope?: string }): Finding {
  return { ...p, scope: scopeOf(p.key), fingerprint: p.fingerprint ?? p.severity };
}

/** Item refs only; a PRIVATE title stays out of the health board. */
const isPrivate = (i: Item) => /^\s*PRIVATE:/i.test(i.title);
/**
 * Other boards' tasks appear on the health board by reference only, never with their title: a title can
 * hold private or secret text, and a later rename (for example to PRIVATE) could not remove an old copy.
 * A PRIVATE task also shows no owner or age.
 */
export function itemLabel(i: Item, slug: string): string {
  return `${slug}#${i.number}`;
}

function seatChecks(cfg: Config, seat: Seat, snap: Snapshot, out: Finding[], ev: Set<string>) {
  const scope = `seat:${seat.name}`;
  const raw = snap.fleet.sessions[seat.session];
  if (!snap.fleet.up || !raw || "error" in raw) return; // not evaluated: keep current issues as they are
  ev.add(scope);
  const label = `${seat.name} (${seat.session})`;
  if ("missing" in raw) {
    out.push(f({ key: `session.missing:${seat.name}`, check: "session.missing", scope, seat: seat.name, severity: seat.fail_severity,
      title: `${seat.name}: session not found in fleet`, summary: `fleet has no session ${seat.session} for seat ${seat.name}.`,
      evidence: [`fleet session show ${seat.session}: not found`], action: "Find the seat's new session id. Put it in orchestration.yaml. If the seat is not used, set enabled: false." }));
    return;
  }
  const s = raw as Session;
  const now = snap.now;
  const idle = s.last_active_at ? now - s.last_active_at : Infinity;
  if (seat.fail_states.includes(s.state)) {
    out.push(f({ key: `session.state:${seat.name}`, check: "session.state", scope, seat: seat.name, severity: seat.fail_severity,
      title: `${seat.name}: session is ${s.state}`, summary: `Seat ${label} is in state ${s.state}.`,
      evidence: [`state: ${s.state}`, `last active: ${iso(s.last_active_at)} (${ago(idle)} ago)`],
      action: "Resume or replace the seat's session. If the session id changes, update orchestration.yaml.", fingerprint: `${seat.fail_severity}:${s.state}` }));
  } else if (s.state === "awaiting_approval" && idle >= seat.awaiting_approval_after) {
    out.push(f({ key: `session.approval:${seat.name}`, check: "session.approval", scope, seat: seat.name, severity: "error",
      title: `${seat.name}: waits on an approval for about ${ago(idle)}`, summary: `Seat ${label} waits on a tool approval that nobody answered.`,
      evidence: [`state: awaiting_approval since about ${iso(s.last_active_at)}`, `pending approvals: ${(s.pending_approvals ?? []).length}`],
      action: "The seat's parent approves or denies the request (fleet session approve or deny), or answers an agent question (fleet session answer). If the step is stuck, the parent stops it and starts it again." }));
  } else if (!seat.ok_states.includes(s.state) && s.state !== "awaiting_approval") {
    out.push(f({ key: `session.state:${seat.name}`, check: "session.state", scope, seat: seat.name, severity: "warn",
      title: `${seat.name}: unexpected state ${s.state}`, summary: `Seat ${label} is in state ${s.state}, which the map does not allow.`,
      evidence: [`state: ${s.state}`, `allowed: ${seat.ok_states.join(", ")}`], action: "Check the session. If the state is correct, add it to ok_states.",
      fingerprint: `warn:${s.state}` }));
  }

  if (seat.quiet.length && !seat.quiet_skip_states.includes(s.state)) {
    const hit = [...seat.quiet].reverse().find((t) => idle >= t.after);
    if (hit) out.push(f({ key: `session.quiet:${seat.name}`, check: "session.quiet", scope, seat: seat.name, severity: hit.severity,
      title: `${seat.name}: no activity for ${ago(idle)}`, summary: `Seat ${label} had no activity for more than ${ago(hit.after)}.`,
      evidence: [`last active: ${iso(s.last_active_at)} (${ago(idle)} ago)`, `state: ${s.state}`, `threshold: ${ago(hit.after)} -> ${hit.severity}`],
      action: "Make sure that the seat still does its job. Read the end of its transcript, or send it a short check." }));
  }

  const sch = seat.schedule;
  // A disabled or skipped expectation is evaluated as "holds"; a failed list read is not evaluated.
  if (!sch?.enabled || sch.skip_when_state.includes(s.state)) ev.add(`schedule:${seat.name}`);
  else if (snap.fleet.scheduled) {
    ev.add(`schedule:${seat.name}`);
    const mine = snap.fleet.scheduled.filter((x) => x.session === seat.session && (x.state === "pending" || x.state === "sending"));
    const matching = mine.filter((x) => !sch.match || x.text.includes(sch.match));
    // A send counts only when it is due in the window: not later than `within`, and not overdue.
    // A pending send that is overdue by more than one loop interval (at least 5 minutes) is stuck.
    const grace = Math.max(cfg.interval, 5 * 60_000);
    const overdue = matching.filter((x) => x.due_at < now - grace);
    const ok = matching.some((x) => x.due_at - now <= sch.within && x.due_at >= now - grace);
    if (!ok && overdue.length) {
      const oldest = overdue.map((x) => x.due_at).sort((a, b) => a - b)[0];
      out.push(f({ key: `schedule.overdue:${seat.name}`, check: "schedule.overdue", scope, seat: seat.name, severity: sch.severity,
        title: `${seat.name}: a scheduled send is overdue by ${ago(now - oldest)}`,
        summary: `Seat ${label} has ${overdue.length} pending scheduled send(s) that fleet did not deliver on time, and no send due in the next ${ago(sch.within)}.`,
        evidence: [`overdue sends: ${overdue.length}`, `oldest due: ${iso(oldest)} (${ago(now - oldest)} ago)`, `session state: ${s.state}`],
        action: "Check the scheduled sends of the seat (fleet scheduled list). A stuck send is fleet's problem: tell your user. Then re-arm the send.",
        fingerprint: `${sch.severity}:overdue` }));
    } else if (!ok) {
      const next = matching.map((x) => x.due_at).sort()[0];
      out.push(f({ key: `schedule.missing:${seat.name}`, check: "schedule.missing", scope, seat: seat.name, severity: sch.severity,
        title: `${seat.name}: no scheduled send due within ${ago(sch.within)}`,
        summary: `Seat ${label} must have a pending scheduled send${sch.match ? ` that contains "${sch.match}"` : ""}, due within ${ago(sch.within)}. It has none.`,
        evidence: [`pending sends to this session: ${mine.length}`, `matching: ${matching.length}`, next ? `next matching due: ${iso(next)}` : "next matching due: none", `session state: ${s.state}`,
          ...(snap.fleet.recentSends[seat.session] ?? []).filter((x) => x.state !== "pending").slice(0, 2)
            .map((x) => `earlier send ${x.id}: ${x.state} (due ${iso(x.due_at)})${x.error ? ` — ${x.error}` : ""}`)],
        action: "Tell the seat to re-arm its self-scheduled send (fleet session schedule). If the expectation is wrong, change it in orchestration.yaml.",
        fingerprint: `${sch.severity}:${matching.length > 0}` }));
    }
  }

  const bg = seat.background;
  if (bg?.enabled && bg.states.includes(s.state) && !(s.background?.length)) {
    out.push(f({ key: `background.missing:${seat.name}`, check: "background.missing", scope, seat: seat.name, severity: bg.severity,
      title: `${seat.name}: no background work while ${s.state}`, summary: `Seat ${label} must have background work while ${bg.states.join("/")}. It has none.`,
      evidence: [`state: ${s.state}`, "background: none"], action: "Tell the seat to re-arm its background watcher." }));
  }
}

const GOOD = ["ok", "retrying"];
export function deliveryFromChannels(ch: AgentInfo["channels"]): AgentInfo["delivery"] {
  if (!ch) return null;
  if (!ch.length) return { reachable: false, state: "no_channel" };
  const last = ch.map((c) => c.last).filter((x): x is { result: string; at: number } => !!x).sort((x, y) => y.at - x.at)[0];
  const bad = ch.find((c) => !GOOD.includes(c.state ?? "ok"));
  return { reachable: !bad, state: bad?.state ?? "ok", last };
}

function deliveryChecks(seat: Seat, snap: Snapshot, out: Finding[], ev: Set<string>) {
  if (!seat.identity) {
    // No identity in the map: nothing to check, so old identity and delivery issues resolve.
    ev.add(`identity:${seat.name}`).add(`delivery:${seat.name}`);
    return;
  }
  if (!snap.board.up) return;
  const a = snap.board.agents[seat.identity];
  if (!a || "error" in a) return;
  ev.add(`identity:${seat.name}`);
  const base = { seat: seat.name };
  if (a.state === "disabled" || a.state === "expired") {
    out.push(f({ ...base, key: `identity.disabled:${seat.name}`, check: "identity.disabled", severity: "error",
      title: `${seat.name}: board identity ${seat.identity} is ${a.state}`, summary: `The map expects identity ${seat.identity} to be active. It is ${a.state}.`,
      evidence: [`agent state: ${a.state}`], action: "Register a new identity for the seat. Then update orchestration.yaml." }));
    return;
  }
  if (!seat.delivery.enabled) {
    ev.add(`delivery:${seat.name}`);
    return;
  }
  // The aggregate field if the board returns it, else the same summary from the channel list.
  const d = a.delivery ?? deliveryFromChannels(a.channels);
  if (!d) return; // delivery is not visible to this reader: not evaluated, no claim either way
  ev.add(`delivery:${seat.name}`);
  if (!d.reachable || !GOOD.includes(d.state)) {
    out.push(f({ ...base, key: `delivery.unreachable:${seat.name}`, check: "delivery.unreachable", severity: seat.delivery.severity,
      title: `${seat.name}: board delivery to ${seat.identity} is ${d.state}`, summary: `Board notices to ${seat.identity} do not reach its session.`,
      evidence: [`delivery: reachable=${d.reachable} state=${d.state}`, d.last ? `last: ${d.last.result} at ${iso(d.last.at)}` : "last: none"],
      action: `Run \`board agent show ${seat.identity}\`. Then run \`board agent test-delivery ${seat.identity}\`. If the seat has a new session, repoint the delivery channel to it.`,
      fingerprint: `${seat.delivery.severity}:${d.state}` }));
  } else if (seat.delivery.max_age !== null && d.last && snap.now - d.last.at > seat.delivery.max_age) {
    // No last-delivery time from the board means the age is unknown, never "stale".
    out.push(f({ ...base, key: `delivery.stale:${seat.name}`, check: "delivery.stale", severity: "warn",
      title: `${seat.name}: no board delivery for ${d.last ? ago(snap.now - d.last.at) : "ever"}`,
      summary: `The last board delivery to ${seat.identity} is older than ${ago(seat.delivery.max_age)}.`,
      evidence: [d.last ? `last: ${d.last.result} at ${iso(d.last.at)}` : "last: none"], action: "Make sure that the identity still gets work. If this is normal, increase delivery.max_age." }));
  }
  const fleetCh = (a.channels ?? []).filter((c) => c.kind === "fleet" && c.session);
  if (fleetCh.length && !fleetCh.some((c) => c.session === seat.session)) {
    out.push(f({ ...base, key: `delivery.session_mismatch:${seat.name}`, check: "delivery.session_mismatch", severity: "error",
      title: `${seat.name}: board delivery points at another session`,
      summary: `Identity ${seat.identity} delivers to ${fleetCh.map((c) => c.session).join(", ")}, but the map says the seat is ${seat.session}.`,
      evidence: fleetCh.map((c) => `fleet channel -> ${c.session} (${c.state})`),
      action: "If the map is correct, repoint the delivery to the seat's session (board agent update --deliver). If the map is wrong, change the session id in orchestration.yaml.",
      fingerprint: fleetCh.map((c) => c.session).sort().join(",") }));
  }
}

function boardChecks(cfg: Config, snap: Snapshot, out: Finding[], ev: Set<string>) {
  const b = snap.board;
  if (!cfg.board_checks.enabled) {
    for (const c of ["board.stale", "board.user_waits", "board.disabled_owner", "board.triage:*"]) ev.add(c); // disabled: nothing holds
    return;
  }
  if (!b.up || !b.boards) return;
  const slug = new Map(b.boards.map((x) => [x.id, x.slug]));
  const th = (s: string) => cfg.board_checks.boards[s] ?? cfg.board_checks.defaults;
  const skip = (s: string | undefined) => !s || s === cfg.board.slug || cfg.board_checks.skip.includes(s);
  const group = (items: Item[]) => {
    const m = new Map<string, Item[]>();
    for (const i of items) {
      const s = slug.get(i.board_id);
      if (skip(s)) continue;
      m.set(s!, [...(m.get(s!) ?? []), i]);
    }
    return m;
  };
  const lastAct = (i: Item) => Math.max(i.updated_at ?? 0, i.owner_active_at ?? 0, i.status_changed_at ?? 0);
  const emit = (check: string, s: string, items: Item[], severity: Severity, title: string, summary: string, action: string, age: (i: Item) => number) => {
    if (!items.length) return;
    const sorted = [...items].sort((x, y) => x.number - y.number);
    out.push(f({ key: `${check}:${s}`, check, scope: `${check}`, severity, title: `${s}: ${title.replace("{n}", String(items.length))}`, summary,
      evidence: sorted.slice(0, 25).map((i) => isPrivate(i) ? itemLabel(i, s) : `${itemLabel(i, s)} (${ago(snap.now - age(i))})${i.owner ? ` owner ${i.owner.name}` : ""}`)
        .concat(sorted.length > 25 ? [`… and ${sorted.length - 25} more`] : []),
      action, fingerprint: `${severity}:${sorted.map((i) => `${i.number}${isPrivate(i) ? "p" : ""}`).join(",")}` })); // a task that turns PRIVATE is a material change
  };

  if (b.active) {
    ev.add("board.stale");
    for (const [s, items] of group(b.active)) {
      const t = th(s);
      const stale = items.filter((i) => snap.now - lastAct(i) >= t.stale_after);
      emit("board.stale", s, stale, t.stale_severity, "{n} active task(s) with no activity",
        `These In Progress or In Review tasks had no update, owner activity or status change for ${ago(t.stale_after)} or more.`,
        "Ask each owner for a status. If a task is in the wrong column, move it.", lastAct);
    }
  }
  for (const [s, items] of Object.entries(b.triage)) {
    if (skip(s)) continue;
    ev.add(`board.triage:${s}`); // only boards whose Triage read succeeded
    {
      const t = th(s);
      const old = items.filter((i) => snap.now - (i.status_changed_at ?? i.created_at) >= t.triage_after);
      emit("board.triage", s, old, "warn", "{n} Triage item(s) not handled",
        `These items stayed in Triage for ${ago(t.triage_after)} or more.`, "Turn each item into a clean task, or close it.",
        (i) => i.status_changed_at ?? i.created_at);
    }
  }
  const userSince = new Map(b.waits?.map(item => [item, waitSince(item, cfg.board.user)]));
  if (b.waits && ![...userSince.values()].includes(null)) {
    ev.add("board.user_waits");
    for (const [s, items] of group(b.waits)) {
      const t = th(s);
      const old = items.filter((i) => snap.now - userSince.get(i)! >= t.user_wait_after);
      emit("board.user_waits", s, old, "info", `{n} wait(s) on ${cfg.board.user} older than ${ago(t.user_wait_after)}`,
        `These tasks wait on ${cfg.board.user}. This is information, not an error.`, "Your user answers when ready. The orchestrator keeps the list short.",
        (i) => userSince.get(i)!);
    }
  }
  if (b.disabledOwned) {
    ev.add("board.disabled_owner");
    for (const [s, items] of group(b.disabledOwned.filter((i) => i.status_category !== "done"))) {
      if (!th(s).disabled_owner) continue;
      emit("board.disabled_owner", s, items, "warn", "{n} open task(s) owned by a disabled identity",
        "A disabled or expired identity still owns these open tasks.", "Give each task to an active owner. If a task is not necessary, close it.", (i) => i.updated_at);
    }
  }
}

function machineChecks(cfg: Config, snap: Snapshot, out: Finding[], ev: Set<string>) {
  if (!cfg.machine.enabled) {
    ev.add("fleet.awaiting_approval").add("fleet.status_warning"); // disabled: nothing holds
    return;
  }
  if (!snap.fleet.up) return;
  if (snap.fleet.awaiting) {
    ev.add("fleet.awaiting_approval");
    const seatIds = new Set(cfg.seats.map((s) => s.session)); // seats have their own check
    const stuck = snap.fleet.awaiting.filter((s) => !seatIds.has(s.id) && s.last_active_at && snap.now - s.last_active_at >= cfg.machine.awaiting_approval_after)
      .sort((a, b) => a.id.localeCompare(b.id));
    if (stuck.length) out.push(f({ key: "fleet.awaiting_approval:all", check: "fleet.awaiting_approval", scope: "fleet.awaiting_approval", severity: cfg.machine.severity,
      title: `${stuck.length} session(s) wait on an approval for more than ${ago(cfg.machine.awaiting_approval_after)}`,
      summary: "These fleet sessions are in awaiting_approval. Nobody answered them.",
      // Session titles go to the board only with reports.include_titles (the same policy as the reports).
      evidence: stuck.slice(0, 25).map((s) => `${s.id}${cfg.reports.include_titles && s.title ? ` "${clip(s.title.replace(/[\r\n]+/g, " "), 60)}"` : ""} (${ago(snap.now - s.last_active_at!)}, depth ${s.depth ?? "?"})`),
      action: "Tell the parent of each session. The parent answers the approval or stops the session.",
      fingerprint: `${cfg.machine.severity}:${stuck.map((s) => s.id).join(",")}` }));
  }
  if (snap.fleet.statusWarnings) {
    ev.add("fleet.status_warning");
    if (snap.fleet.statusWarnings.length) out.push(f({ key: "fleet.status_warning:fleetd", check: "fleet.status_warning", scope: "fleet.status_warning", severity: "warn",
      title: "fleet status reports a warning", summary: "`fleet status` printed warnings (for example: fleetd is older than the CLI).",
      evidence: snap.fleet.statusWarnings.slice(0, 10), action: "Read `fleet status`. A restart of fleetd is your user's decision.",
      fingerprint: snap.fleet.statusWarnings.join("|") }));
  }
}

export function runChecks(cfg: Config, snap: Snapshot): CheckResult {
  const out: Finding[] = [];
  const ev = new Set<string>(["fleet"]);
  if (!snap.fleet.up) {
    // One critical instead of one issue per seat; seat issues stay as they are.
    out.push(f({ key: "fleet.unreachable:fleetd", check: "fleet.unreachable", scope: "fleet", severity: "critical",
      title: "fleet daemon is not reachable", summary: "`fleet daemon status` failed. The supervisor cannot read any session.",
      evidence: [snap.fleet.error ?? "no detail"], action: "Your user runs `fleet daemon status`, then `fleet status`. The supervisor does not start fleetd: its calls set FLEETD_BIN to a path that does not exist and pass no explicit daemon option, so in the current fleet sources a start attempt fails. It does not control a fleetd that restarts by itself (for example, from a service manager)." }));
  } else {
    const seats = cfg.seats.filter((s) => s.enabled);
    const errs = seats.filter((s) => "error" in (snap.fleet.sessions[s.session] ?? { error: "" }));
    if (seats.length && errs.length === seats.length) {
      out.push(f({ key: "fleet.unreachable:fleetd", check: "fleet.unreachable", scope: "fleet", severity: "critical",
        title: "fleet does not answer session reads", summary: "fleetd runs, but every `fleet session show` failed.",
        evidence: errs.slice(0, 3).map((s) => `${s.name}: ${(snap.fleet.sessions[s.session] as { error: string }).error}`),
        action: "Your user checks fleetd. The supervisor never restarts it." }));
    }
  }
  // A disabled seat or a skipped board has nothing to check: its scopes are evaluated with no
  // finding, so its open issues resolve. A failed read stays unevaluated.
  for (const s of cfg.seats.filter((s) => !s.enabled)) for (const p of ["seat", "schedule", "identity", "delivery"]) ev.add(`${p}:${s.name}`);
  for (const b of [...cfg.board_checks.skip, cfg.board.slug]) ev.add(`board.triage:${b}`);
  for (const s of cfg.seats.filter((s) => s.enabled)) {
    seatChecks(cfg, s, snap, out, ev);
    deliveryChecks(s, snap, out, ev);
  }
  boardChecks(cfg, snap, out, ev);
  machineChecks(cfg, snap, out, ev);
  out.sort((a, b) => sevRank(b.severity) - sevRank(a.severity) || a.key.localeCompare(b.key));
  return { findings: out, evaluated: ev };
}
