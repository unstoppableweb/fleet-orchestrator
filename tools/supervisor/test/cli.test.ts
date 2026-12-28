// End-to-end runs of src/main.ts against fake `fleet` and `board` CLIs. No real CLI is called.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { freePort, removeTemps, tmpDir } from "./helpers";

setDefaultTimeout(60_000);

const ROOT = join(import.meta.dir, "..");
const MAIN = join(ROOT, "src", "main.ts");
const EXAMPLE = join(ROOT, "orchestration.example.yaml");
const GH = "ghp_" + "M1n2B3v4C5x6Z7l8K9j0H1g2F3d4";
const H = 3.6e6;

// Read-only subcommands the supervisor may call. Anything else fails the test.
const FLEET_OK = [/^--json daemon status$/, /^--json session show ses_[0-9a-z]+$/, /^--json scheduled list( --all --session ses_[0-9a-z]+)?$/,
  /^--json session list( --state awaiting-approval)?$/, /^status$/, /^--json project list$/];
const BOARD_OK = [/^--json daemon status$/, /^--json board list /, /^--json status list -b health$/, /^--json task list /, /^--json agent (show|list) /,
  /^--json task find /, /^--json task history /, /^--json task show /, /^--json task create /, /^--json task update /, /^--json task move /];

let dir = "";
let fakeBin = "";
const lockPort = freePort();

// The fake CLIs are fixed shell text. They find their log and answer files through $HOME, which the
// supervisor sets to paths.home (the test folder). No path or answer text is put into the shell text.
// Each call also checks the daemon paths: FLEETD_BIN and BOARDD_BIN must name the same absent file.
const CHECK_DAEMON = `case "$FLEETD_BIN" in /nonexistent/supervisor-never-starts-daemons-*) ;; *) echo "FLEETD_BIN unset" >&2; exit 98 ;; esac
[ "$FLEETD_BIN" = "$BOARDD_BIN" ] && [ ! -e "$FLEETD_BIN" ] || { echo "bad daemon path" >&2; exit 98; }
printf '%s\n' "$FLEETD_BIN" >> "$HOME/daemon-env.log"`;
function shim(name: "fleet" | "board", body: string) {
  const p = join(fakeBin, name);
  writeFileSync(p, `#!/bin/sh\nprintf '%s\\n' "$*" >> "$HOME/${name}.log"\n${CHECK_DAEMON}\n${body}\n`, { mode: 0o755 });
  return p;
}
const answer = (name: string, value: unknown) => writeFileSync(join(dir, "resp", name), typeof value === "string" ? value : JSON.stringify(value));

function writeConfig(over: Record<string, unknown> = {}) {
  const conf = join(mkdtempSync(join(dir, "run-")), "orchestration.yaml");
  writeFileSync(conf, Bun.YAML.stringify({
    board: { slug: "health", identity: "supervisor", user: "user-example" },
    paths: { fleet: join(fakeBin, "fleet"), board: join(fakeBin, "board"), path: "/usr/bin:/bin", home: dir },
    lock_port: lockPort,
    lifecycle: { open_after_loops: 1 },
    seats: [{ name: "lead-a", session: "ses_testa", identity: "lead-a", role: "lead", quiet: [{ after: "1h", severity: "warn" }] }],
    ...over,
  }));
  return conf;
}

const runMain = (args: string[]) => {
  const r = Bun.spawnSync([process.execPath, "run", MAIN, ...args]);
  return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
};

beforeAll(() => {
  // The folder name has spaces, quotes and a dollar sign: no path may be read as shell text.
  dir = tmpDir(`sup-cli- q'"$HOME x-`);
  fakeBin = join(dir, "bin");
  mkdirSync(fakeBin);
  mkdirSync(join(dir, "resp"));
  const now = Date.now();
  answer("session.json", { id: "ses_testa", title: "Lead A", state: { state: "idle" }, last_active_at: now - 20 * H, depth: 0 });
  answer("waiting.json", [{ id: "ses_testw", title: `ping @mallory ${GH}`, state: { state: "awaiting_approval" }, last_active_at: now - 2 * H, depth: 1 }]);
  answer("statuses.json", { statuses: ["Open", "Acknowledged", "Resolved", "Dismissed"].map((name, i) => ({ id: `sts_${i}`, name, category: i < 2 ? "queued" : "done" })) });
  shim("fleet", `case "$*" in
  "--json daemon status") echo '{"state":"running"}' ;;
  "--json session show "*) cat "$HOME/resp/session.json" ;;
  "--json scheduled list"*) echo '[]' ;;
  "--json session list --state awaiting-approval") cat "$HOME/resp/waiting.json" ;;
  "--json session list") echo '[]' ;;
  "--json project list") echo '[]' ;;
  "status") echo 'pid 1' ;;
  *) echo FORBIDDEN >&2; exit 99 ;;
esac`);
  shim("board", `case "$*" in
  "--json daemon status") echo '{}' ;;
  "--json board list "*) echo '{"items":[{"id":"brd_h","slug":"health"}]}' ;;
  "--json status list -b health") cat "$HOME/resp/statuses.json" ;;
  "--json task list "*|"--json task find "*|"--json agent list "*) echo '{"items":[]}' ;;
  "--json agent show "*) echo '{"agent":{"name":"lead-a","kind":"agent","state":"active","delivery":{"reachable":true,"state":"ok"}}}' ;;
  "--json task create "*) cat >> "$HOME/board.stdin"; echo '{"item":{"id":"tsk_1","number":1}}' ;;
  *) echo FORBIDDEN >&2; exit 99 ;;
esac`);
});
afterAll(removeTemps);

describe("a map is required", () => {
  test("no orchestration.yaml: exit 64 with a message that says to copy the example", () => {
    // Test-owned state and log paths: a rejected config must create neither (B-40).
    const own = mkdtempSync(join(dir, "own-"));
    const r = runMain(["--once", "--config", join(dir, "nothing-here", "orchestration.yaml"), "--state-dir", join(own, "state"), "--log-dir", join(own, "logs")]);
    expect(r.code).toBe(64);
    expect(r.out).toContain("copy orchestration.example.yaml to orchestration.yaml");
    expect(existsSync(join(own, "state"))).toBe(false);
    expect(existsSync(join(own, "logs"))).toBe(false);
  });
  test("the example file itself is refused", () => {
    const r = runMain(["--dry-run", "--config", EXAMPLE]);
    expect(r.code).toBe(64);
    expect(r.out).toContain("example map");
  });
  test("a copy of the example with its invented session ids is refused", () => {
    const d = mkdtempSync(join(dir, "copy-"));
    copyFileSync(EXAMPLE, join(d, "orchestration.yaml"));
    const r = runMain(["--dry-run", "--config", join(d, "orchestration.yaml")]);
    expect(r.code).toBe(64);
    expect(r.out).toContain("example session ids");
    expect(existsSync(join(dir, "fleet.log"))).toBe(false); // no CLI was called
  });
});

describe("one real loop against fake CLIs", () => {
  let res: { code: number; out: string };
  const lines = (name: string) => (existsSync(join(dir, `${name}.log`)) ? readFileSync(join(dir, `${name}.log`), "utf8").trim().split("\n") : []);
  beforeAll(() => {
    // include_titles: the approval alert then copies the session title, so the mention and credential checks below have text to check.
    const conf = writeConfig({ reports: { include_titles: true } });
    res = runMain(["--once", "--force-reports", "--config", conf, "--state-dir", join(dirname(conf), "state"), "--log-dir", join(dirname(conf), "logs")]);
  });

  test("the loop succeeds and files issues", () => {
    expect(res.code).toBe(0);
    expect(lines("board").filter((l) => l.startsWith("--json task create")).length).toBeGreaterThanOrEqual(3); // quiet seat, approvals, two reports
  });
  test("every fleet call is a read; nothing that changes fleet is called", () => {
    const fleet = lines("fleet");
    expect(fleet.length).toBeGreaterThan(0);
    expect(fleet.filter((l) => !FLEET_OK.some((re) => re.test(l)))).toEqual([]);
  });
  test("board calls are reads, or writes to the health board", () => {
    const board = lines("board");
    expect(board.filter((l) => !BOARD_OK.some((re) => re.test(l)))).toEqual([]);
    for (const l of board.filter((x) => x.startsWith("--json task create"))) expect(l).toContain(" -b brd_h ");
    expect(board.filter((l) => /comment add|attach add|task delete/.test(l))).toEqual([]);
  });
  test("every CLI call got FLEETD_BIN and BOARDD_BIN set to one absent path", () => {
    const env = existsSync(join(dir, "daemon-env.log")) ? readFileSync(join(dir, "daemon-env.log"), "utf8").trim().split("\n") : [];
    expect(env.length).toBe(lines("fleet").length + lines("board").length);
    expect(new Set(env).size).toBe(1);
    expect(res.out).not.toContain("exit 98");
  });
  test("no call passes an explicit daemon option, so FLEETD_BIN and BOARDD_BIN decide", () => {
    const argv = [...lines("fleet"), ...lines("board")];
    expect(argv.length).toBeGreaterThan(0);
    expect(argv.filter((l) => /(^|\s)--(fleetd|boardd|daemon)[\w-]*/.test(l) || /\b(fleetd|boardd)\b/.test(l))).toEqual([]);
  });
  test("copied text makes no mention and carries no credential", () => {
    const written = readFileSync(join(dir, "board.stdin"), "utf8") + lines("board").join("\n");
    expect(written).toContain("＠mallory");
    expect(written).not.toContain("@mallory");
    expect(written).not.toContain(GH);
    expect(res.out).not.toContain(GH);
  });
});

describe("scripts/render-plist.sh", () => {
  const script = join(ROOT, "scripts", "render-plist.sh");
  let bin = "";
  let logs = "";
  beforeAll(() => {
    bin = mkdtempSync(join(dir, "svc-bin-"));
    logs = mkdtempSync(join(dir, "svc-logs-")); // a private folder (mkdtemp makes it 0700)
    // A launchctl that records any call: the script must never run it. Fixed shell text.
    writeFileSync(join(bin, "launchctl"), `#!/bin/sh\ntouch "$(dirname "$0")/launchctl-called"\n`, { mode: 0o755 });
  });
  const render = (out: string, home = "/tmp/some one & co", logDir = logs) => Bun.spawnSync(["bash", script, out, "test.supervisor"], {
    env: { HOME: home, PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, TMPDIR: dir, SUPERVISOR_LOG_DIR: logDir },
  });

  test("writes one valid plist with every placeholder filled, and calls no launchctl", () => {
    const out = join(mkdtempSync(join(dir, "svc-")), "test.supervisor.plist");
    const r = render(out);
    expect(r.exitCode).toBe(0);
    const xml = readFileSync(out, "utf8");
    expect(xml).not.toMatch(/__[A-Z_]+__/);
    expect(xml).toContain("<string>test.supervisor</string>");
    expect(xml).toContain("/tmp/some one &amp; co");
    expect(xml).toContain(`${ROOT}/src/main.ts`);
    const printed = r.stdout.toString();
    expect(printed).toContain("launchctl bootstrap"); // printed for the user, not run
    expect(printed).toContain("cp -n -- "); // never replaces an installed service
    expect(printed).not.toMatch(/^\s*cp -- /m);
    expect(existsSync(join(bin, "launchctl-called"))).toBe(false);
    expect(statSync(out).mode & 0o777).toBe(0o644);
  });
  test("the printed copy command quotes the paths for the shell", () => {
    // Both the output folder and HOME have a quote, spaces and a dollar sign (dir has them too).
    const out = join(mkdtempSync(join(dir, "svc- it's $x-")), "q.plist");
    const home = mkdtempSync(join(dir, "home- it's $x-"));
    mkdirSync(join(home, "Library", "LaunchAgents"), { recursive: true });
    const r = render(out, home);
    expect(r.exitCode).toBe(0);
    const cp = r.stdout.toString().split("\n").find((l) => l.trim().startsWith("cp -n -- "))!.trim();
    // Only the printed cp line runs, as data passed to fixed shell text.
    expect(Bun.spawnSync(["bash", "-c", 'eval "$1"', "bash", cp]).exitCode).toBe(0);
    expect(readFileSync(join(home, "Library", "LaunchAgents", "test.supervisor.plist"), "utf8")).toBe(readFileSync(out, "utf8"));
  });
  test("refuses to overwrite a file or to write through a link", () => {
    const out = join(mkdtempSync(join(dir, "svc-")), "keep.plist");
    writeFileSync(out, "mine");
    expect(render(out).exitCode).toBe(1);
    expect(readFileSync(out, "utf8")).toBe("mine");
    const target = join(mkdtempSync(join(dir, "svc-")), "target");
    const link = join(dirname(target), "link.plist");
    symlinkSync(target, link); // a dangling link: the script must not create the target through it
    expect(render(link).exitCode).toBe(1);
    expect(existsSync(target)).toBe(false);
  });
  test("B-09: refuses an output folder that is shared or has a link in its path", () => {
    const shared = mkdtempSync(join(dir, "svc-shared-"));
    chmodSync(shared, 0o755);
    expect(render(join(shared, "a.plist")).exitCode).toBe(1);
    expect(existsSync(join(shared, "a.plist"))).toBe(false);
    const real = mkdtempSync(join(dir, "svc-real-"));
    const linked = join(dir, `svc-linked-${Date.now()}`);
    symlinkSync(real, linked);
    expect(render(join(linked, "b.plist")).exitCode).toBe(1);
    expect(existsSync(join(real, "b.plist"))).toBe(false);
  });
  test("M-07: refuses a log folder that is missing, shared or linked, or a log file that is a link", () => {
    const out = () => join(mkdtempSync(join(dir, "svc-")), "x.plist");
    const missing = join(dir, `no-such-logs-${Date.now()}`);
    const r = render(out(), undefined, missing);
    expect(r.exitCode).toBe(1);
    expect(r.stderr.toString()).toContain("mkdir -m 700 --");
    expect(existsSync(missing)).toBe(false);
    const shared = mkdtempSync(join(dir, "svc-slogs-"));
    chmodSync(shared, 0o755);
    expect(render(out(), undefined, shared).exitCode).toBe(1);
    const linkedLogs = join(dir, `svc-llogs-${Date.now()}`);
    symlinkSync(logs, linkedLogs);
    expect(render(out(), undefined, linkedLogs).exitCode).toBe(1);
    const bad = mkdtempSync(join(dir, "svc-blogs-"));
    const target = join(mkdtempSync(join(dir, "svc-t-")), "elsewhere.log");
    symlinkSync(target, join(bad, "service.err.log"));
    expect(render(out(), undefined, bad).exitCode).toBe(1);
    expect(existsSync(target)).toBe(false);
  });
});
