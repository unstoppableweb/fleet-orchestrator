#!/usr/bin/env bun
// supervisor: orchestration health monitor. Read-only on fleet; writes only its own tasks on the health board.
// Usage: bun run src/main.ts [--once] [--dry-run] [--verbose] [--force-reports]
//        [--config FILE] [--interval DUR] [--state-dir DIR] [--log-dir DIR]
import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { apply, cliWriter, describeAction, type AnyAction } from "./board";
import { runChecks } from "./checks";
import { dur, loadConfig, type Config } from "./config";
import { gather, listAgents, listProjects, makeRunner, resolvedByUs, toSession, validSession, type Runner } from "./gather";
import { emptyState, plan, rebuild, VERSION, type State } from "./lifecycle";
import { configReview, currentPeriod, hygiene, persistReports } from "./reports";
import { appendPrivate, privateDir, privateSize, readPrivate, renamePrivate, writeAtomic } from "./safefs";
import { redact } from "./text";

export const EXIT = { ok: 0, error: 1, locked: 2, board_down: 3, fleet_down: 4, usage: 64 } as const;
const ROOT = realpathSync(resolve(dirname(import.meta.path), ".."));

const USAGE = "usage: bun run src/main.ts [--once] [--dry-run] [--verbose] [--force-reports] [--config FILE] [--interval DUR] [--state-dir DIR] [--log-dir DIR]";
let opt: Record<string, any>;
try {
  opt = parseArgs({
    options: {
      once: { type: "boolean" }, "dry-run": { type: "boolean" }, verbose: { type: "boolean" }, "force-reports": { type: "boolean" },
      config: { type: "string" }, interval: { type: "string" }, "state-dir": { type: "string" }, "log-dir": { type: "string" }, help: { type: "boolean" },
    },
  }).values;
} catch {
  console.error(USAGE); // a fixed message: never echo an argument back
  process.exit(64);
}
if (opt.help) {
  console.log(USAGE);
  process.exit(EXIT.ok);
}
const dry = !!opt["dry-run"];
const stateDir = resolve(opt["state-dir"] ?? join(ROOT, "state"));
const logDir = resolve(opt["log-dir"] ?? join(ROOT, "logs"));
const statePath = join(stateDir, "state.json");
const logPath = join(logDir, "supervisor.log");

let cfg: Config;
try {
  const path = resolve(opt.config ?? join(ROOT, "orchestration.yaml"));
  if (basename(path) === "orchestration.example.yaml") throw new Error("refused: this is the example map. Copy it to orchestration.yaml and edit it");
  if (!existsSync(path)) throw new Error(`no ${basename(path)}: copy orchestration.example.yaml to orchestration.yaml next to it, then put your seats, boards and handles in it`);
  cfg = loadConfig(path);
  if (opt.interval) cfg.interval = dur(opt.interval, "--interval");
} catch (e) {
  console.error(redact(`config error: ${(e as Error).message}`));
  process.exit(EXIT.usage);
}
// Only after the config is valid: both folders must be private folders (mode 0700) of this account (safefs.ts).
if (!dry) {
  try {
    privateDir(stateDir);
    privateDir(logDir);
  } catch (e) {
    console.error(`unsafe folder: ${(e as Error).message}`);
    process.exit(64);
  }
}

function log(msg: string) {
  const line = `${new Date().toISOString()} ${redact(msg)}`; // the log and the console get the same redaction as the board
  if (dry || opt.verbose || process.stdout.isTTY) console.log(line);
  if (dry) return;
  try {
    if (privateSize(logPath) > 5 * 1024 * 1024) {
      for (let i = 2; i >= 1; i--) renamePrivate(`${logPath}.${i}`, `${logPath}.${i + 1}`);
      renamePrivate(logPath, `${logPath}.1`);
    }
    appendPrivate(logPath, line + "\n");
  } catch (e) {
    // Logging never stops the loop. An unsafe log file is reported on stderr and left alone.
    console.error(`log not written: ${(e as Error).message}`);
  }
}

function loadState(): State | null {
  if (dry && !existsSync(stateDir)) return null;
  const text = readPrivate(statePath); // an unsafe state file throws: the loop logs an error and writes nothing
  if (text === undefined) return null;
  try {
    const s = JSON.parse(text);
    return s?.version === 1 ? { ...emptyState(), ...s } : null;
  } catch {
    return null;
  }
}
function saveState(s: State) {
  if (dry) return;
  writeAtomic(statePath, JSON.stringify(s, null, 1));
}

// Single instance: a listening socket on a loopback port. The kernel gives it to one process only
// and frees it when that process exits, so there is no stale lock and no takeover race.
let lockServer: { stop: (force?: boolean) => void } | null = null;
function lock(): boolean {
  try {
    lockServer = Bun.listen({ hostname: "127.0.0.1", port: cfg.lock_port, socket: { open(s) { s.end(); }, data() {} } });
    return true;
  } catch {
    return false;
  }
}
const unlock = () => { lockServer?.stop(true); lockServer = null; };

async function fullSessions(run: Runner) {
  const r = await run(cfg.paths.fleet, ["--json", "session", "list"]);
  if (r.code !== 0) return null;
  try {
    const rows = JSON.parse(r.stdout);
    return Array.isArray(rows) && rows.every(validSession) ? rows.map(toSession) : null;
  } catch {
    return null;
  }
}

export async function loop(run: Runner): Promise<number> {
  const now = Date.now();
  const snap = await gather(cfg, run, now);
  const { findings, evaluated } = runChecks(cfg, snap);
  log(`loop: supervisor ${VERSION}, fleet ${snap.fleet.up ? "up" : "DOWN"}, board ${snap.board.up ? "up" : "DOWN"}, ${findings.length} finding(s)`);
  for (const fd of findings) log(`  finding [${fd.severity}] ${fd.key}: ${fd.title}`);
  // A loop that cannot run the lifecycle is a failed observation of every issue: it breaks clear streaks.
  const breakStreaks = () => {
    const st = loadState();
    if (!st) return;
    for (const t of Object.values(st.issues)) t.clearCount = 0;
    saveState(st);
  };
  if (!snap.board.up) {
    log(`CRITICAL board unreachable. Nothing filed: ${snap.board.error}`);
    breakStreaks();
    return EXIT.board_down;
  }
  const statuses = snap.board.statuses[cfg.board.slug];
  if (!snap.board.healthTasks || !statuses) {
    log(`ERROR cannot read the ${cfg.board.slug} board. The lifecycle is skipped this loop.`);
    breakStreaks();
    return EXIT.error;
  }
  const tasks = new Map(snap.board.healthTasks.map((t) => [t.id, t]));
  let state = loadState();
  // Ask the board's history who resolved a task, only where local state cannot tell: the latest
  // Resolved task per key, unless state knows it as resolved or quiet AND it did not change since the
  // last sync (a person can reopen and close it again between two loops).
  const latest = new Map<string, (typeof snap.board.healthTasks)[number]>();
  for (const t of snap.board.healthTasks) {
    const k = t.fields?.["supervisor.key"];
    if (k && t.created_by?.name === cfg.board.identity && (!latest.has(k) || latest.get(k)!.created_at < t.created_at)) latest.set(k, t);
  }
  const resolvedId = statuses.find((s) => s.name === "Resolved")?.id;
  const known = (k: string, t: (typeof snap.board.healthTasks)[number]) => {
    const x = state?.issues[k];
    return x?.taskId === t.id && x.mode !== "open" && x.seen === t.updated_at;
  };
  const ask = [...latest.entries()].filter(([k, t]) => t.status_id === resolvedId && !known(k, t)).map(([, t]) => t);
  const resolvedBy = ask.length ? await resolvedByUs(cfg, run, ask, resolvedId) : new Map<string, boolean>();
  if (!state) {
    state = rebuild(cfg, snap.board.healthTasks, statuses, resolvedBy);
    log(`state rebuilt from the board: ${Object.keys(state.issues).length} issue(s)`);
  }
  const { actions, deferred, notes } = plan({ cfg, state, findings, evaluated, tasks, statuses, now, resolvedBy });
  notes.forEach((n) => log(`  note: ${n}`));
  if (deferred.length) log(`  cap reached. Deferred to the next loop: ${deferred.join(", ")}`);
  for (const [k, p] of Object.entries(state.pending)) if (!actions.some((a) => a.key === k)) log(`  pending ${k}: seen ${p.count} loop(s). A task opens at ${cfg.lifecycle.open_after_loops} (critical: ${cfg.lifecycle.open_after_loops_critical})`);

  const all: AnyAction[] = [...actions];
  const force = !!opt["force-reports"];
  if (snap.fleet.up) {
    let sessions: Awaited<ReturnType<typeof fullSessions>> | undefined;
    const cr = cfg.config_review.enabled && currentPeriod(now, cfg.config_review.at);
    if (cr && (force || state.periodic["config.review"] !== cr)) {
      sessions ??= await fullSessions(run);
      all.push(configReview(cfg, snap, state, await listAgents(cfg, run), sessions, snap.board.healthTasks, statuses, cr));
    }
    const hy = cfg.hygiene.enabled && currentPeriod(now, cfg.hygiene.at, cfg.hygiene.weekday);
    if (hy && (force || state.periodic["hygiene.sessions"] !== hy)) {
      sessions ??= await fullSessions(run);
      if (sessions) all.push(hygiene(cfg, now, sessions, await listProjects(cfg, run), snap.board.healthTasks, statuses, hy));
      else log("  hygiene skipped: the session list could not be read");
    }
  }

  if (dry) {
    console.log(`\nDRY RUN: ${all.length} action(s). Nothing is written.`);
    for (const a of all) {
      console.log(redact(`- ${describeAction(a)}`));
      if (opt.verbose && (a.kind === "create" || a.kind === "report")) console.log(redact(a.input.description).replace(/^/gm, "    | "));
    }
    return snap.fleet.up ? EXIT.ok : EXIT.fleet_down;
  }
  saveState(state);
  persistReports(all, join(stateDir, "reports"));
  const healthId = snap.board.boards?.find((b) => b.slug === cfg.board.slug)?.id;
  if (!healthId) {
    log(`ERROR the ${cfg.board.slug} board id is unknown. No write this loop.`);
    return EXIT.error;
  }
  const failed = await apply(cfg, cliWriter(cfg, run, healthId), all, state, tasks, () => saveState(state!), log);
  saveState(state);
  log(`loop done: ${all.length - failed} action(s) applied, ${failed} failed`);
  return failed ? EXIT.error : snap.fleet.up ? EXIT.ok : EXIT.fleet_down;
}

async function main() {
  if (!dry && !lock()) {
    console.error(`another supervisor runs: 127.0.0.1:${cfg.lock_port} is in use (config lock_port)`);
    process.exit(EXIT.locked);
  }
  // These handlers only receive signals from the service manager; the supervisor sends none.
  const stop = () => { unlock(); process.exit(EXIT.ok); };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  const run = makeRunner(cfg);
  if (opt.once || dry) {
    let code: number = EXIT.error;
    try { code = await loop(run); } catch (e) { log(`ERROR ${(e as Error).stack ?? e}`); }
    unlock();
    process.exit(code);
  }
  log(`supervisor ${VERSION} started, interval ${cfg.interval / 1000}s`);
  for (;;) {
    const t0 = Date.now();
    try { await loop(run); } catch (e) { log(`ERROR ${(e as Error).stack ?? e}`); }
    await Bun.sleep(Math.max(1000, cfg.interval - (Date.now() - t0)));
  }
}

if (import.meta.main) await main();
