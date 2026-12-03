#!/usr/bin/env python3
"""Read filesystem metadata. Write three reports from one bounded scan."""
import argparse
import datetime as dt
import fnmatch
import hashlib
import json
import os
from pathlib import Path
import stat
import sys
import time
import uuid

HERE = Path(__file__).absolute().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE))
import report
import safeio
from report import category, write_reports


def utc():
    return dt.datetime.now(dt.timezone.utc).isoformat()


def within(path, root):
    return path == root or path.startswith(root.rstrip(os.sep) + os.sep)


def open_directory(path):
    """Reject symlinks in all directory components, including the root."""
    fd = os.open(os.sep, os.O_RDONLY | os.O_DIRECTORY)
    try:
        for part in Path(path).parts[1:]:
            new = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            os.close(fd)
            fd = new
        return fd
    except BaseException:
        os.close(fd)
        raise


def make_private_output(output):
    """Create a NEW report folder (mode 0700) and return its descriptor. The parent path is walked one
    component at a time from / (safeio.py): a missing parent is created only after the folder above it
    passed, and no link is followed except root's system links."""
    try:
        return safeio.make_private_dir(output)
    except FileExistsError:
        raise SystemExit('disk-usage: the output folder exists. Choose a new path.')
    except (safeio.UnsafePath, OSError) as exc:
        raise SystemExit(f'disk-usage: the output folder path is not safe: {exc}')


class Scanner:
    def __init__(self, args):
        self.args = args
        self.start = time.monotonic()
        self.seen = set()
        self.entries = []
        self.errors = []
        self.skips = {}
        self.stop = None
        self.categories = {}

    def error(self, path, operation, exc):
        self.errors.append({'path': path, 'operation': operation, 'errno': exc.errno})

    def limit(self):
        if len(self.entries) >= self.args.max_entries:
            self.stop = 'max_entries'
        elif time.monotonic() - self.start >= self.args.max_seconds:
            self.stop = 'max_seconds'
        return self.stop

    def skip(self, reason):
        self.skips[reason] = self.skips.get(reason, 0) + 1

    def excluded(self, path):
        return within(path, self.args.output) or any(
            fnmatch.fnmatchcase(path, pattern) or fnmatch.fnmatchcase(os.path.basename(path), pattern)
            for pattern in self.args.exclude)

    def visit(self, path, st, depth, root_device, parent_fd=None, name=None):
        if self.limit():
            return None
        kind = 'directory' if stat.S_ISDIR(st.st_mode) else (
            'file' if stat.S_ISREG(st.st_mode) else 'symlink' if stat.S_ISLNK(st.st_mode) else 'special')
        inode = (st.st_dev, st.st_ino)
        duplicate = inode in self.seen
        self.seen.add(inode)
        apparent = 0 if duplicate else st.st_size
        allocated = 0 if duplicate else getattr(st, 'st_blocks', 0) * 512
        row = dict(path=path, kind=kind, depth=depth, apparent_bytes=apparent,
                   allocated_bytes=allocated, own_apparent_bytes=apparent, own_allocated_bytes=allocated,
                   observed_size_bytes=st.st_size, mtime_ns=st.st_mtime_ns,
                   duplicate_inode=duplicate, partial=False, category=category(path))
        self.entries.append(row)
        cat = self.categories.setdefault(row['category'], dict(apparent_bytes=0, allocated_bytes=0, entries=0))
        cat['apparent_bytes'] += apparent
        cat['allocated_bytes'] += allocated
        cat['entries'] += 1
        if kind != 'directory' or duplicate:
            return row
        if depth >= self.args.max_depth:
            self.skip('max_depth')
            row['partial'] = True
            return row
        fd = None
        try:
            fd = open_directory(path) if parent_fd is None else os.open(
                name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent_fd)
            opened = os.fstat(fd)
            if (opened.st_dev, opened.st_ino) != inode:
                self.skip('directory_changed')
                row['partial'] = True
                return row
            with os.scandir(fd) as iterator:
                for entry in iterator:
                    if self.limit():
                        row['partial'] = True
                        break
                    child_path = os.path.join(path, entry.name)
                    if self.excluded(child_path):
                        self.skip('excluded')
                        row['partial'] = True
                        continue
                    try:
                        child_st = entry.stat(follow_symlinks=False)
                    except OSError as exc:
                        self.error(child_path, 'lstat', exc)
                        row['partial'] = True
                        continue
                    if not self.args.cross_device and child_st.st_dev != root_device:
                        self.skip('other_device')
                        row['partial'] = True
                        continue
                    child = self.visit(child_path, child_st, depth + 1, root_device, fd, entry.name)
                    if child:
                        row['apparent_bytes'] += child['apparent_bytes']
                        row['allocated_bytes'] += child['allocated_bytes']
                        row['partial'] |= child['partial']
                    else:
                        row['partial'] = True
        except OSError as exc:
            self.error(path, 'scandir', exc)
            row['partial'] = True
        finally:
            if fd is not None:
                os.close(fd)
        return row

    def run(self):
        roots, volumes = [], []
        for path in self.args.root:
            root = dict(path=path, status='unscanned', apparent_bytes=0, allocated_bytes=0, partial=True)
            roots.append(root)
            if self.excluded(path):
                self.skip('excluded')
                root['status'] = 'excluded'
                continue
            if self.limit():
                root['status'] = self.stop
                continue
            try:
                # Open parents without links before lstat or capacity queries.
                parent = open_directory(os.path.dirname(path))
                try:
                    st = os.stat(os.path.basename(path) or '.', dir_fd=parent, follow_symlinks=False)
                    volume_fd = None
                    try:
                        if stat.S_ISDIR(st.st_mode):
                            volume_fd = os.open(os.path.basename(path) or '.',
                                os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
                        v = os.fstatvfs(volume_fd if volume_fd is not None else parent)
                    finally:
                        if volume_fd is not None:
                            os.close(volume_fd)
                    volumes.append(dict(root=path, device=st.st_dev,
                        capacity_bytes=v.f_blocks * v.f_frsize,
                        free_bytes=v.f_bfree * v.f_frsize,
                        available_bytes=v.f_bavail * v.f_frsize,
                        used_bytes=(v.f_blocks - v.f_bfree) * v.f_frsize))
                    row = self.visit(path, st, 0, st.st_dev, parent, os.path.basename(path) or '.')
                finally:
                    os.close(parent)
                if row:
                    root.update({k: row[k] for k in ('apparent_bytes', 'allocated_bytes', 'partial')})
                    root['status'] = 'partial' if row['partial'] else 'complete'
            except OSError as exc:
                self.error(path, 'root_lstat', exc)
                root['status'] = 'error'
        return roots, volumes


def positive(value):
    n = int(value)
    if n < 1:
        raise argparse.ArgumentTypeError('Use an integer greater than zero.')
    return n


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--root', action='append', required=True, help='Repeat for disjoint roots. No default home scan.')
    p.add_argument('--output', help='New report directory. Existing directories are rejected.')
    p.add_argument('--max-depth', type=positive, default=12, help='Traversal depth, 1 to 128. Default: 12.')
    p.add_argument('--report-depth', type=positive, default=3, help='Directory display depth. Default: 3.')
    p.add_argument('--exclude', action='append', default=[], help='Case-sensitive glob for an absolute path or basename.')
    p.add_argument('--max-entries', type=positive, default=100000)
    p.add_argument('--max-seconds', type=positive, default=30, help='Cooperative time limit. A system call can exceed it.')
    p.add_argument('--top', type=positive, default=50, help='File and directory display limit. Maximum: 1000.')
    p.add_argument('--cross-device', action='store_true', help='Permit traversal onto other devices.')
    p.add_argument('--config', help='Config file. Default: $DISK_USAGE_CONFIG, else config.json, else config.example.json.')
    args = p.parse_args(argv)
    if args.config:
        report.CONFIG = report.load_config(args.config)
    if args.max_depth > 128 or args.top > 1000:
        p.error('--max-depth must be <=128. --top must be <=1000.')
    args.root = [os.path.abspath(os.path.expanduser(r)) for r in args.root]
    for i, root in enumerate(args.root):
        if any(within(root, other) or within(other, root) for other in args.root[:i]):
            p.error('Roots overlap or repeat. Use one parent root, or use disjoint roots.')
    args.output = os.path.abspath(os.path.expanduser(args.output or str(
        HERE / report.CONFIG.get('reports_dir', 'reports') / (dt.datetime.now().strftime('%Y%m%d-%H%M%S-') + uuid.uuid4().hex[:8]))))
    if any(within(root, args.output) for root in args.root):
        p.error('A scan root cannot be the output directory or a child of it.')
    out_fd = make_private_output(args.output)
    print('disk-usage: the report holds the scanned paths and this command line. Keep it private.', file=sys.stderr)
    started = utc()
    scan = Scanner(args)
    roots, volumes = scan.run()
    data = dict(schema_version=1, scan_id=uuid.uuid4().hex, started_at=started, finished_at=utc(),
        duration_seconds=round(time.monotonic() - scan.start, 6), roots=roots, volumes=volumes,
        options=vars(args), accounting={
            'allocated': 'st_blocks * 512 bytes. Missing st_blocks gives zero with a warning.',
            'apparent': 'lstat st_size bytes, including directory and symlink metadata.',
            'hard_links': 'Count each (device, inode) once across all roots. First encountered path receives bytes.',
            'directory_totals': 'Include descendants. Do not add ancestor and descendant totals.',
            'volume_totals': 'Capacity uses statvfs. Do not add repeated devices or shared APFS container capacity.'},
        limitations=[
            'The scan reads metadata only. It does not read file contents.',
            'The scan never follows directory symlinks, including links in root path components.',
            'Results are a live observation, not an atomic filesystem snapshot.',
            'Partial totals are lower bounds for the selected scope. Exclusions remove bytes from that scope.',
            'Time limits are cooperative. A filesystem call can exceed the time limit.',
            'APFS clones, compression, snapshots, purgeable space, and shared containers prevent physical byte reconciliation.',
            'Categories use path rules. They do not identify file contents or suggest deletion.',
            'Missing st_blocks produces zero allocated bytes on unsupported platforms.'
        ], errors=scan.errors, skipped=scan.skips, stop_reason=scan.stop,
        categories=[dict(name=name, **counts) for name, counts in scan.categories.items()],
        totals=dict(apparent_bytes=sum(r['apparent_bytes'] for r in roots),
                    allocated_bytes=sum(r['allocated_bytes'] for r in roots), entries=len(scan.entries),
                    partial=any(r['partial'] for r in roots)), entries=scan.entries,
        provenance=dict(command=[sys.executable, '-I', str(HERE / 'scan.py'), *(argv if argv is not None else sys.argv[1:])],
            python=sys.version.split()[0],
            utility_sha256={n: hashlib.sha256((HERE / n).read_bytes()).hexdigest()
                            for n in ('scan.sh', 'scan.py', 'report.py', 'safeio.py', 'manifest.py', 'compare_manifests.py', 'check.py')}))
    try:
        write_reports(data, out_fd)  # through the folder descriptor: a renamed or replaced path is never followed
    finally:
        os.close(out_fd)
    print(json.dumps(dict(output=args.output, **data['totals'], errors=len(scan.errors), stop_reason=scan.stop)))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
