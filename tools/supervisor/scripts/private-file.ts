// Path checks for scripts/render-plist.sh, with the rules of src/safefs.ts. Paths are arguments, never shell text.
// Usage: bun scripts/private-file.ts check-dir <dir>      exit 0: an existing private folder of this account (0700)
//        bun scripts/private-file.ts check-log <file>     exit 0: missing, or a private regular file with one name
//        bun scripts/private-file.ts create <file> <mode> write stdin to a NEW file (octal mode, for example 644)
//                                                         in an existing private folder; any existing entry is refused
// Exit 1 with one line on stderr when a check fails; 64 for bad arguments.
import { closeSync, constants as C, fchmodSync, openSync, readFileSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import { privateDir, privateSize } from "../src/safefs";

const [cmd, path, mode] = process.argv.slice(2);
try {
  if (cmd === "check-dir" && path) {
    if (!privateDir(path, false)) throw new Error(`${path} does not exist`);
  } else if (cmd === "check-log" && path) {
    privateSize(path);
  } else if (cmd === "create" && path && /^[0-7]{3}$/.test(mode ?? "")) {
    if (!privateDir(dirname(path), false)) throw new Error(`the folder of ${path} does not exist`);
    const data = readFileSync(0);
    const fd = openSync(path, C.O_WRONLY | C.O_CREAT | C.O_EXCL | C.O_NOFOLLOW, 0o600);
    try {
      writeSync(fd, data);
      fchmodSync(fd, parseInt(mode!, 8)); // the exact mode, whatever the umask
    } finally {
      closeSync(fd);
    }
  } else {
    console.error("usage: bun scripts/private-file.ts check-dir <dir> | check-log <file> | create <file> <mode>");
    process.exit(64);
  }
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
