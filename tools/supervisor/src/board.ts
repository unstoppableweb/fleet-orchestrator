// The only code that writes anything: tasks on the health board, as the supervisor identity.
// It uses only writes that the board can refuse when the task changed since the check: task create,
// and task update and task move with --if-version. It never uses comment add or attach add, because the
// board CLI cannot bind those to a board or a version (a moved task could take the write to another board).
import type { Config } from "./config";
import { cardWaits, type Item, type Runner } from "./gather";
import type { Action, State, TaskInput } from "./lifecycle";
import { ours } from "./lifecycle";
import type { ReportAction } from "./reports";
import { clip, scrub } from "./text";
export { noMentions, redact, scrub } from "./text";

type Patch = { title?: string; description?: string; priority?: string; fields?: Record<string, string> };

/** What a write expects to find: the task is ours with this key, and (if given) still in this status. */
export type Expect = { key: string; status?: string };

/** Every method except create re-reads the task right before it writes and checks the board, the creator, the key and the status. */
export interface BoardWriter {
  create(input: TaskInput): Promise<{ id: string; number: number }>;
  update(id: string, e: Expect, p: Patch): Promise<void>;
  /** Adds one dated line to the task's "Updates" section (a version-guarded description update, not a comment). */
  note(id: string, e: Expect, text: string): Promise<void>;
  move(id: string, e: Expect, status: string, message: string): Promise<void>;
}

const FOOT = "\n---\nsupervisor footer (do not edit)";
const UPDATES = /\n\n\*\*Updates\*\*\n([\s\S]*?)\n(?=\n---\nsupervisor footer)/;

/** Puts the "Updates" lines of `prev` (plus `add`, the newest 10 kept) into `desc`, above the footer. */
export function withUpdates(desc: string, prev: string | undefined, add?: string): string {
  const lines = (UPDATES.exec(prev ?? "")?.[1] ?? "").split("\n").filter(Boolean);
  if (add) lines.push(add);
  const base = desc.replace(UPDATES, "");
  const keep = lines.slice(-10);
  if (!keep.length) return base;
  const i = base.indexOf(FOOT);
  const block = `\n\n**Updates**\n${keep.join("\n")}\n`;
  return i < 0 ? `${base.trimEnd()}${block}` : `${base.slice(0, i).trimEnd()}${block}${base.slice(i)}`;
}

export function cliWriter(cfg: Config, run: Runner, healthBoardId: string, now: () => number = Date.now): BoardWriter {
  const B = cfg.paths.board;
  const call = async (args: string[], stdin?: string) => {
    const r = await run(B, ["--json", ...args], { stdin });
    if (args[0] === "task" && args[1] === "show" && r.code !== 0) throw new Error(`board task show exit ${r.code}`);
    if (r.code !== 0) throw new Error(`board ${args.slice(0, 2).join(" ")} exit ${r.code}: ${clip((r.stderr || r.stdout).trim(), 300)}`); // redact, then cut
    try { return r.stdout ? JSON.parse(r.stdout) : {}; }
    catch { throw new Error(`board ${args.slice(0, 2).join(" ")}: invalid JSON`); }
  };
  const fieldArgs = (flag: string, f?: Record<string, string>) => Object.entries(f ?? {}).flatMap(([k, v]) => [flag, `${k}=${v}`]);
  // Re-read the task right before the write. Every write passes --if-version from this read, so any
  // change after it (a move to another board, a status change by a person) makes the board refuse the write.
  const guard = async (id: string, e: Expect): Promise<Item & { version: number; description?: string }> => {
    const t = (await call(["task", "show", id])).item;
    if (t?.board_id !== healthBoardId || !ours(cfg, t, e.key)) throw new Error(`refused: ${id} is not a ${cfg.board.identity} task with key ${e.key} on ${cfg.board.slug}`);
    if (e.status && t.status_id !== e.status) throw new Error(`refused: ${id} changed status since this loop read it. The next loop syncs.`);
    return t;
  };
  const write = (id: string, t: { version: number }, p: Patch) =>
    call(["task", "update", id, "--if-version", String(t.version), ...(p.title ? ["--title", scrub(p.title)] : []), ...(p.priority ? ["--priority", p.priority] : []),
      ...(p.description !== undefined ? ["--description", "-"] : []), ...fieldArgs("--set-field", p.fields)], p.description === undefined ? undefined : scrub(p.description));
  return {
    async create(i) {
      const j = await call(["task", "create", scrub(i.title), "-b", healthBoardId, "--status", "Open", "--description", "-", "--priority", i.priority,
        "--creator-level", "none", "--idempotency-key", i.idempotencyKey, ...fieldArgs("--field", i.fields)], scrub(i.description));
      const item = j.item ?? j.task ?? j;
      return { id: item.id, number: item.number };
    },
    async update(id, e, p) {
      const t = await guard(id, e);
      // A new description keeps the task's "Updates" lines.
      await write(id, t, p.description === undefined ? p : { ...p, description: withUpdates(p.description, t.description) });
    },
    async note(id, e, text) {
      const t = await guard(id, e);
      const line = `- ${new Date(now()).toISOString().replace(/\.\d+Z$/, "Z")} ${text}`;
      await write(id, t, { description: withUpdates(t.description ?? "", t.description, line) });
    },
    async move(id, e, status, message) {
      const t = await guard(id, e);
      if (!cardWaits(t)) throw new Error(`refused: unreadable waits on ${id}`);
      await call(["task", "move", id, status, "--if-version", String(t.version), "--message", "-"], scrub(message));
    },
  };
}

export type AnyAction = Action | ReportAction;

export function describeAction(a: AnyAction): string {
  switch (a.kind) {
    case "create": return `CREATE [${a.input.priority}] ${a.input.title}  (${a.key})`;
    case "update": return `UPDATE ${a.ref} -> ${a.title ?? ""} [${a.priority ?? ""}]  (${a.key})${a.comment ? ` note: ${a.comment}` : ""}`;
    case "comment": return `NOTE ${a.ref}: ${a.body}  (${a.key})`;
    case "move": return `MOVE ${a.ref} -> ${a.status}: ${a.message}  (${a.key})`;
    case "report": return `REPORT ${a.key} ${a.period}: ${a.existing ? `RESUME health#${a.existing.number}` : `CREATE "${a.input.title}"`}${a.attach ? ` + local CSV ${a.attach.name}` : ""}; close ${a.close.map((c) => c.ref).join(", ") || "nothing"}`;
  }
}

/** Applies actions one at a time. A failed action leaves its state unchanged, so the next loop retries it. */
export async function apply(cfg: Config, w: BoardWriter, actions: AnyAction[], state: State, tasks: Map<string, Item>, save: () => void, log: (m: string) => void): Promise<number> {
  let failed = 0;
  for (const a of actions) {
    try {
      if (a.kind !== "create" && a.kind !== "report" && !ours(cfg, tasks.get(a.taskId), a.key)) {
        log(`SKIP ${a.ref}: not created by ${cfg.board.identity} with key ${a.key}`);
        continue;
      }
      const e: Expect = { key: a.key, status: a.kind === "create" || a.kind === "report" ? undefined : tasks.get(a.taskId)?.status_id };
      switch (a.kind) {
        case "create": {
          const r = await w.create(a.input);
          a.commit(state, r);
          break;
        }
        case "update":
          await w.update(a.taskId, e, { title: a.title, description: a.description, priority: a.priority, fields: a.fields });
          if (a.comment) await w.note(a.taskId, e, a.comment);
          a.commit(state);
          break;
        case "comment":
          await w.note(a.taskId, e, a.body);
          a.commit(state);
          break;
        case "move":
          if (a.also) await w.update(a.taskId, e, a.also);
          await w.note(a.taskId, e, a.message); // a move message lives only in history; people read the description
          await w.move(a.taskId, e, a.status, a.message);
          a.commit(state);
          break;
        case "report": {
          // Resumable: reuse this period's task if an earlier run created it, close only earlier
          // periods, and mark the period done only after every step worked.
          const r = a.existing ?? (await w.create(a.input));
          for (const c of a.close) {
            if (!ours(cfg, tasks.get(c.id), a.key)) continue;
            const msg = `Replaced by ${cfg.board.slug}#${r.number}.`;
            const ce: Expect = { key: a.key, status: tasks.get(c.id)!.status_id };
            await w.note(c.id, ce, msg);
            await w.move(c.id, ce, "Resolved", msg);
          }
          state.periodic[a.key] = a.period;
          break;
        }
      }
      log(`done: ${describeAction(a)}`);
      save();
    } catch (e) {
      failed++;
      log(`FAILED: ${describeAction(a)}: ${(e as Error).message}`);
    }
  }
  return failed;
}

