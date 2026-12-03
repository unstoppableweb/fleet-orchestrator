#!/usr/bin/env python3
"""Compare the free space of one disk with the warn and stop limits in the config.

Prints one JSON line. Exit 0 = OK. Exit 1 = WARN (free space is below warn_free_percent).
Exit 2 = STOP (free space is below stop_free_percent: start no new builds).
The check reads statvfs for one path. It does not scan folders and does not delete anything.
Works on macOS and Linux.
"""
import argparse
import json
import os
from pathlib import Path
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).absolute().parent))
import report


def status(path, warn, stop):
    v = os.statvfs(path)
    total = v.f_blocks * v.f_frsize
    available = v.f_bavail * v.f_frsize
    ratio = 100 * available / total if total else 0.0
    # Compare the exact ratio. Round only for display.
    level = 'STOP' if ratio < stop else 'WARN' if ratio < warn else 'OK'
    return dict(level=level, path=path, available_bytes=available, capacity_bytes=total,
                available_percent=round(ratio, 1), warn_free_percent=warn, stop_free_percent=stop)


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--path', help='A folder on the disk to check. Default: check.path in the config.')
    p.add_argument('--config', help='Config file. Default: $DISK_USAGE_CONFIG, else config.json, else config.example.json.')
    a = p.parse_args(argv)
    cfg = report.load_config(a.config)['check']
    result = status(os.path.expanduser(a.path or cfg['path']), cfg['warn_free_percent'], cfg['stop_free_percent'])
    print(json.dumps(result))
    return {'OK': 0, 'WARN': 1, 'STOP': 2}[result['level']]


if __name__ == '__main__':
    sys.exit(main())
