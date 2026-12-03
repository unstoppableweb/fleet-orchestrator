import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";

setDefaultTimeout(60_000);
afterAll(removeTemps);
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseConfig } from "../src/config";
import { configReview, persistReports } from "../src/reports";
import { redact } from "../src/text";
import { emptyState, snapshot, STATUSES, testConfig } from "./helpers";
import { freePort, removeTemps, tmpDir } from "./helpers";

const GH = "ghp_" + "P0o9I8u7Y6t5R4e3W2q1L0k9J8h7";

describe("escaped quotes stay inside a quoted secret", () => {
  test.each([[String.raw`{"token":"abc\"defghijklmn"}`, "defghijklmn"], [String.raw`password="x\"yz secret rest"`, "secret rest"]])("%s", (t, rest) => {
    expect(redact(t)).not.toContain(rest);
  });
});

describe("the report cache is redacted and private to this account", () => {
  test("a seat role with a credential is cached as [redacted], with mode 600 in a 700 folder", () => {
    const c = testConfig();
    c.seats[0].role = `lead ${GH}`;
    const r = configReview(c, snapshot(), emptyState(), [], [], [], STATUSES, "2030-09-20");
    const dir = join(tmpDir("sup-cache-"), "reports");
    persistReports([r], dir);
    const f = join(dir, "config.review-2030-09-20.json");
    expect(readFileSync(f, "utf8")).not.toContain(GH);
    expect(statSync(f).mode & 0o777).toBe(0o600);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
  });
});

describe("a bad config value is never echoed", () => {
  test("the duration error names the field, not the value", () => {
    expect(() => parseConfig({ board: { user: "u" }, interval: `token=${GH}` })).toThrow("interval");
    try { parseConfig({ board: { user: "u" }, interval: `token=${GH}` }); } catch (e) { expect(String(e)).not.toContain(GH); }
  });
  test("main prints a redacted config error", () => {
    const dir = tmpDir("sup-cfg-");
    const conf = join(dir, "c.yaml");
    writeFileSync(conf, `seats:\n  - { name: x, session: "token=${GH}" }\n`);
    const r = Bun.spawnSync([process.execPath, "run", join(import.meta.dir, "..", "src", "main.ts"), "--once", "--config", conf, "--state-dir", join(dir, "s"), "--log-dir", join(dir, "l")]);
    expect(r.exitCode).toBe(64);
    expect(r.stderr.toString() + r.stdout.toString()).not.toContain(GH);
  });
});
