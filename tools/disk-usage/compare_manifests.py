"""Compare two bounded JSON-line manifests by path, size, and mtime.

Usage: python3 -I compare_manifests.py OLD.jsonl NEW.jsonl --output COMPARE.jsonl
This is a metadata check, not a content check.
Missing paths in partial scans do not prove that files are absent.
The inputs are opened without following a link. The output is a NEW file (mode 0600) in an existing
private folder of yours (mode 0700); an existing file is never truncated. Without --output, the lines go to stdout.
"""
import argparse
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).absolute().parent))
import safeio


def rows(path):
    with safeio.open_input(path) as f:
        records = []
        for line in f:
            if len(records) >= 1000000:
                raise ValueError('Manifest exceeds the comparison limit of 1000000 rows.')
            records.append(json.loads(line))
    return sorted((r['path'], r['size'], r['mtime']) for r in records)


def classify(old_rows, new_rows):
    """Merge-join two sorted lists. Classify each old path: same, updated, old_newer,
    metadata_conflict (same mtime, other size: neither is known to be newer) or old_only."""
    new = iter(new_rows)
    n = next(new, None)
    for rel, size, mtime in old_rows:
        while n is not None and n[0] < rel:
            n = next(new, None)
        if n is None or n[0] != rel:
            yield 'old_only', rel, size, mtime, None
        elif n[1] == size and n[2] == mtime:
            yield 'same', rel, size, mtime, n[2]
        elif n[2] > mtime:
            yield 'updated', rel, size, mtime, n[2]
        elif n[2] < mtime:
            yield 'old_newer', rel, size, mtime, n[2]
        else:
            yield 'metadata_conflict', rel, size, mtime, n[2]


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('old')
    p.add_argument('new')
    p.add_argument('--output', help='new file in a private folder (default: stdout)')
    a = p.parse_args(argv)
    old, new = rows(a.old), rows(a.new)  # read and check both inputs before any output exists
    with (safeio.create_output(a.output) if a.output else open(sys.stdout.fileno(), 'w', closefd=False)) as f:
        f.write(json.dumps({'warning': 'Metadata check only. Missing paths in partial scans do not prove absence.'}) + '\n')
        for kind, path, size, old_mtime, new_mtime in classify(old, new):
            f.write(json.dumps(dict(classification=kind, path=path, size=size, old_mtime=old_mtime, new_mtime=new_mtime)) + '\n')
    return 0


if __name__ == '__main__':
    sys.exit(main())
