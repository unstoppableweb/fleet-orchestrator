"""Export observed file metadata from a scan. Do not scan or read file contents.

Usage: python3 -I manifest.py REPORT.json --output MANIFEST.jsonl
JSON lines preserve unusual filenames. The input is opened without following a link. The output is a NEW
file (mode 0600) in an existing private folder of yours (mode 0700); an existing file is never truncated.
Without --output, the lines go to stdout.
"""
import argparse
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).absolute().parent))
import safeio


def lines(path):
    with safeio.open_input(path) as f:
        data = json.load(f)
    if data['schema_version'] != 1:
        raise ValueError('Unsupported scan schema version.')
    return [json.dumps(dict(path=r['path'], size=r['observed_size_bytes'], mtime=r['mtime_ns'],
                            kind=r['kind'], scan_id=data['scan_id'], partial=data['totals']['partial']), ensure_ascii=True)
            for r in data['entries'] if r['kind'] != 'directory']


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('report')
    p.add_argument('--output', help='new file in a private folder (default: stdout)')
    a = p.parse_args(argv)
    out = lines(a.report)  # read and check the whole input before any output exists
    with (safeio.create_output(a.output) if a.output else open(sys.stdout.fileno(), 'w', closefd=False)) as f:
        for line in out:
            f.write(line + '\n')
    return 0


if __name__ == '__main__':
    sys.exit(main())
