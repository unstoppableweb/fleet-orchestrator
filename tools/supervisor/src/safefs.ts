// Private files for state, logs and report caches: no link is followed, and nothing is written
// into a folder or a file that another account could change.
// Limit: node has no openat or unlinkat. These checks stop planted links and files of other accounts.
// A process of this same account can still change a folder between two checks: they are not a boundary
// against this account's own processes.
import { randomBytes } from "node:crypto";
import { closeSync, constants as C, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";

const uid = process.getuid?.() ?? -1;

export class UnsafePath extends Error {}

/**
 * Checks the folder path one component at a time from "/". A component must be a folder of this account
 * or of root, and not writable by others unless sticky. Only a link that root owns, and that is not the
 * last component, is followed (system links such as /tmp or /var on macOS); any other link is refused.
 * With create (the default), a missing component is made (mode 0700) only after the folder above it
 * passed. The last folder must be this account's, with no group or other access.
 * Returns false when a component is missing and create is false.
 */
export function privateDir(dir: string, create = true): boolean {
  const abs = resolve(dir);
  const parts = abs.split(sep).filter(Boolean);
  let cur: string = sep;
  for (const [i, part] of parts.entries()) {
    cur = join(cur, part);
    const last = i === parts.length - 1;
    let st = lstatSync(cur, { throwIfNoEntry: false });
    if (!st) {
      if (!create) return false;
      mkdirSync(cur, { mode: 0o700 }); // one component, never recursive
      st = lstatSync(cur);
    }
    if (st.isSymbolicLink()) {
      if (last) throw new UnsafePath(`${basename(abs)}: not a folder (a link is refused)`);
      if (st.uid !== 0) throw new UnsafePath(`${basename(abs)}: the path has a link in it (${part}); use the real path`);
      continue;
    }
    if (!st.isDirectory()) throw new UnsafePath(`${basename(abs)}: not a folder (${part})`);
    if (st.uid !== uid && st.uid !== 0) throw new UnsafePath(`${basename(abs)}: ${part} belongs to another account`);
    if (!last && (st.mode & 0o022) !== 0 && (st.mode & 0o1000) === 0) throw new UnsafePath(`${basename(abs)}: ${part} is writable by others`);
  }
  const fd = openSync(abs, C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW);
  try {
    const st = fstatSync(fd);
    if (st.uid !== uid || (st.mode & 0o077) !== 0) throw new UnsafePath(`${basename(abs)}: the folder must be yours with mode 0700`);
  } finally {
    closeSync(fd);
  }
  return true;
}

/** A regular file of this account, no group or other access, one name. */
function isPrivateFile(st: { isFile(): boolean; uid: number; mode: number; nlink: number }) {
  return st.isFile() && st.uid === uid && (st.mode & 0o077) === 0 && st.nlink === 1;
}

function checkFd(fd: number, name: string) {
  if (!isPrivateFile(fstatSync(fd))) {
    closeSync(fd);
    throw new UnsafePath(`${name}: must be a private regular file of this account`);
  }
}

/** Reads a private file. undefined when it (or its folder) does not exist. Never follows a link or blocks on a FIFO. */
export function readPrivate(path: string): string | undefined {
  if (!privateDir(dirname(path), false)) return undefined; // a read creates nothing
  let fd: number;
  try {
    fd = openSync(path, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new UnsafePath(`${basename(path)}: cannot open it without following a link`);
  }
  checkFd(fd, basename(path));
  try {
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}

/** Creates a new file (mode 0600). Fails when any file or link has that name. */
export function createExclusive(path: string, text: string): void {
  privateDir(dirname(path));
  const fd = openSync(path, C.O_WRONLY | C.O_CREAT | C.O_EXCL | C.O_NOFOLLOW, 0o600);
  try {
    writeSync(fd, text);
  } finally {
    closeSync(fd);
  }
}

/** Replaces a file: writes a new temp file exclusively, then renames it over the old name. */
export function writeAtomic(path: string, text: string): void {
  const temp = join(dirname(path), `.${basename(path)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
  createExclusive(temp, text);
  renameSync(temp, path);
}

/** Appends to a private file, and creates it (mode 0600) when it is missing. Never blocks on a FIFO. */
export function appendPrivate(path: string, text: string): void {
  privateDir(dirname(path));
  const fd = openSync(path, C.O_WRONLY | C.O_APPEND | C.O_CREAT | C.O_NOFOLLOW | C.O_NONBLOCK, 0o600);
  checkFd(fd, basename(path));
  try {
    writeSync(fd, text);
  } finally {
    closeSync(fd);
  }
}

/** The size of a private file, or 0 when it is missing. A link, a foreign or shared file, or a file with two names is refused. */
export function privateSize(path: string): number {
  const st = lstatSync(path, { throwIfNoEntry: false });
  if (!st) return 0;
  if (st.isSymbolicLink() || !isPrivateFile(st)) throw new UnsafePath(`${basename(path)}: must be a private regular file of this account`);
  return st.size;
}

/** Renames a private file (log rotation). Both names get the private-file checks; a missing file is skipped. */
export function renamePrivate(from: string, to: string): void {
  if (!lstatSync(from, { throwIfNoEntry: false })) return;
  privateSize(from);
  if (lstatSync(to, { throwIfNoEntry: false })) privateSize(to);
  renameSync(from, to);
}
