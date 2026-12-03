#!/usr/bin/env python3
"""Count heavy jobs on this machine and decide if a new heavy job may start.

Commands:
  count [-v]   Print the number of heavy jobs that run now (with -v, list them first).
               Exit 0 = complete count. Exit 3 = some evidence was unreadable (reasons on stderr);
               the number is then only a lower bound.
  check [-v]   Read load, memory and the heavy-job count. Compare them with the limits.
               Exit 0 = GO (a heavy job may start). Exit 1 = WAIT.

A heavy job is one of these:
  - a review fan-out: a fleet session whose title matches a "reviewer" pattern. It counts
    while the reviewer or any of its "review_child" descendants runs;
  - a fleet session whose title matches a "single" pattern (a gate, a model read), while it runs;
  - a local command started through heavy-register.sh, while its process is alive.

Config: --config PATH, else config.json next to this script, else config.example.json.
Keys in the chosen file replace the defaults in config.example.json (one level deep).

GO is not a reservation. Two callers can each see the same last free slot. Serialize your
heavy starts (one launcher) when that matters. A missing or unreadable reading gives WAIT, never GO:
a failed session list, a session row with no id or state, an unreadable or invalid registration, an
unsafe registration folder, a failed process query, or a failed machine probe.

The tool only reads. It never stops, signals or changes a session or a process.
"""
import argparse
import importlib.util
import json
import os
import platform
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location('heavy_gate_safepath', os.path.join(HERE, 'safepath.py'))
safepath = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(safepath)


def load_config(path=None):
    with open(os.path.join(HERE, 'config.example.json')) as f:
        cfg = json.load(f)
    if path and not os.path.exists(path):
        raise SystemExit(f'heavy-gate: config file not found: {path}')
    path = path or os.path.join(HERE, 'config.json')
    if os.path.exists(path):
        with open(path) as f:
            user = json.load(f)
        for key, value in user.items():
            if isinstance(value, dict) and isinstance(cfg.get(key), dict):
                cfg[key].update(value)
            else:
                cfg[key] = value
    return cfg


def fleet_json(*args):
    out = subprocess.run(['fleet', '--json', *args], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


def any_match(patterns, text):
    return any(re.search(p, text, re.I) for p in patterns)


def heavy_sessions(sessions, titles, use_fleet_show, problems):
    """Return the heavy jobs among the sessions (reviewer ids, single-job ids). Adds unreadable rows to problems."""
    if not isinstance(sessions, list):
        problems.append('session list is not a JSON list')
        return {}
    def readable(s):
        return (isinstance(s, dict) and isinstance(s.get('id'), str) and isinstance(s.get('state'), dict)
                and isinstance(s['state'].get('state'), str))
    if not all(readable(s) for s in sessions):
        problems.append(f'{sum(not readable(s) for s in sessions)} session row(s) with no id or no state')
    sessions = [s for s in sessions if readable(s)]
    by_id = {s['id']: s for s in sessions}
    parents = {}

    def parent_of(s):
        # Some fleet versions list no parent field; `fleet session show` has it.
        sid = s['id']
        if sid not in parents:
            p = s.get('parent')
            if p is None and use_fleet_show and s.get('depth', 0):
                try:
                    p = fleet_json('session', 'show', sid).get('parent')
                except (subprocess.CalledProcessError, ValueError, OSError):
                    p = None
            parents[sid] = p
        return parents[sid]

    def reviewer_of(s):
        start = s
        for _ in range(20):  # bound the walk; a tree deeper than 20 is not a review tree
            title = s.get('title') or ''
            if any_match(titles['review_child'], title):
                parent = by_id.get(parent_of(s))
                if parent is None:
                    # The parent is unknown (lookup failed or not listed). Count the highest known
                    # part of the tree on its own, so that a running job is never dropped from the count.
                    return s['id']
                s = parent
                continue
            return s['id'] if any_match(titles['reviewer'], title) else None
        return start['id']

    heavy = set()
    for s in sessions:
        if s['state']['state'] != 'running':
            continue
        if any_match(titles['single'], s.get('title') or ''):
            heavy.add(s['id'])
            continue
        r = reviewer_of(s)
        if r:
            heavy.add(r)
    return {h: by_id[h].get('title') or h for h in heavy}


def running_dir():
    return os.environ.get('HEAVY_GATE_RUNNING_DIR') or os.path.join(HERE, 'running')


def alive(pid):
    """True or False from `ps -p` (it only reads the process table; never a signal). None when unknown."""
    try:
        rc = subprocess.run(['ps', '-p', str(pid)], capture_output=True).returncode
    except OSError:
        return None
    return {0: True, 1: False}.get(rc)


def local_jobs(directory, problems):
    """Registrations written by heavy-register.sh whose process is still alive. Adds unreadable ones to problems."""
    jobs = {}
    try:
        dfd = safepath.open_dir(directory)
    except FileNotFoundError:
        return jobs  # no folder: nothing was ever registered
    except (safepath.UnsafePath, OSError) as e:
        problems.append(f'registration folder unusable: {e}')
        return jobs
    try:
        for name in sorted(os.listdir(dfd)):
            if not name.endswith('.job'):
                continue
            try:
                fields = safepath.read_own(dfd, name).split('\n')[0].split()
                pid, label = int(fields[0]), fields[1]
                if pid <= 0 or not name.startswith(label + '.'):
                    raise ValueError
            except FileNotFoundError:
                continue  # removed since the listing: that job has ended
            except (safepath.UnsafePath, OSError, ValueError, IndexError, UnicodeDecodeError):
                problems.append(f'registration {name} is unreadable or invalid')
                continue
            state = alive(pid)
            if state is None:
                problems.append(f'process query failed for registration {name}')
            elif state:
                jobs['local:' + name[:-4]] = 'local: ' + name[:-4]
    finally:
        os.close(dfd)
    return jobs


def _run(*cmd):
    return subprocess.run(list(cmd), capture_output=True, text=True, check=True).stdout


def read_machine():
    """Return cores, RAM, load5, free memory % and compressed memory % (None when not available).
    Each probe is separate: a failed probe leaves its value None (and check then gives WAIT). Values are
    not rounded here; only the printed JSON is rounded."""
    system = platform.system()
    m = dict(system=system, cores=os.cpu_count() or 1, load5=None, free_percent=None,
             compressed_percent=None, ram_bytes=None)
    try:
        m['load5'] = os.getloadavg()[1]
    except OSError:
        pass
    if system == 'Darwin':
        try:
            m['ram_bytes'] = int(_run('sysctl', '-n', 'hw.memsize')) or None
        except (OSError, subprocess.CalledProcessError, ValueError):
            pass
        try:
            hit = re.search(r'free percentage:\s*(\d+)%', _run('memory_pressure', '-Q'))
            m['free_percent'] = int(hit.group(1)) if hit else None
        except (OSError, subprocess.CalledProcessError):
            pass
        try:
            vm = _run('vm_stat')
            page = re.search(r'page size of (\d+) bytes', vm)
            comp = re.search(r'Pages occupied by compressor:\s*(\d+)', vm)
            if page and comp and m['ram_bytes']:
                m['compressed_percent'] = 100 * int(comp.group(1)) * int(page.group(1)) / m['ram_bytes']
        except (OSError, subprocess.CalledProcessError):
            pass
    elif system == 'Linux':
        try:
            info = {}
            with open('/proc/meminfo') as f:
                for line in f:
                    k, v = line.split(':', 1)
                    info[k] = int(v.split()[0]) * 1024
            if info.get('MemTotal'):
                m['ram_bytes'] = info['MemTotal']
                if 'MemAvailable' in info:
                    m['free_percent'] = 100 * info['MemAvailable'] / info['MemTotal']
        except (OSError, ValueError, IndexError):
            pass
        # Linux has no macOS-style compressor figure; the compressed check is skipped.
    return m


def limits_for(cfg, m):
    lim = {k: v for k, v in cfg['limits'].items() if not k.startswith('_')}
    if lim.get('max_load5') is None:
        lim['max_load5'] = m['cores']
    if lim.get('max_heavy_jobs') is None and m.get('ram_bytes'):
        ram_gb = m['ram_bytes'] / 2**30
        lim['max_heavy_jobs'] = max(1, int(min(ram_gb / 16, m['cores'] / 4)))
    return lim


def decide(m, count, lim, problems=()):
    """Return a list of reasons to wait. An empty list means GO. The comparisons use the unrounded values."""
    why = [f'heavy-job count incomplete: {p}' for p in problems]
    if m.get('load5') is None:
        why.append('load reading not available')
    elif m['load5'] > lim['max_load5']:
        why.append(f"load5 {m['load5']:.1f} > {lim['max_load5']}")
    if m['free_percent'] is None:
        why.append('free memory reading not available')
    elif m['free_percent'] < lim['min_free_percent']:
        why.append(f"free memory {m['free_percent']:.1f}% < {lim['min_free_percent']}%")
    if m['compressed_percent'] is None:
        # Only Linux has no compressed-memory figure. On macOS (or an unknown system) a missing reading waits.
        if m.get('system') != 'Linux':
            why.append('compressed memory reading not available')
    elif m['compressed_percent'] > lim['max_compressed_percent']:
        why.append(f"compressed memory {m['compressed_percent']:.2f}% > {lim['max_compressed_percent']}%")
    if lim.get('max_heavy_jobs') is None:
        why.append('heavy-job cap unknown (RAM reading not available)')
    elif count >= lim['max_heavy_jobs']:
        why.append(f"heavy jobs {count} >= cap {lim['max_heavy_jobs']}")
    return why


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('command', choices=['count', 'check'])
    p.add_argument('-v', '--verbose', action='store_true', help='list each heavy job')
    p.add_argument('--config', help='config file (default: config.json, else config.example.json)')
    p.add_argument('--sessions', help='read sessions from this JSON file, not from `fleet --json session list`')
    p.add_argument('--machine', help='read machine numbers from this JSON file, not from the system (for tests)')
    a = p.parse_args(argv)
    cfg = load_config(a.config)

    problems = []
    try:
        if a.sessions:
            with open(a.sessions) as f:
                sessions = json.load(f)
        else:
            sessions = fleet_json('session', 'list')
    except (OSError, ValueError, subprocess.CalledProcessError) as e:
        problems.append(f'session list not available ({type(e).__name__})')
        sessions = []
    jobs = heavy_sessions(sessions, cfg['titles'], use_fleet_show=not a.sessions, problems=problems)
    jobs.update(local_jobs(running_dir(), problems))
    if a.verbose:
        for title in sorted(jobs.values()):
            print(title)
    if a.command == 'count':
        for p in problems:
            print(f'heavy-gate: incomplete count: {p}', file=sys.stderr)
        print(len(jobs))
        return 3 if problems else 0

    if a.machine:
        with open(a.machine) as f:
            m = json.load(f)
    else:
        m = read_machine()
    lim = limits_for(cfg, m)
    why = decide(m, len(jobs), lim, problems)
    shown = {k: round(v, 2) if isinstance(v, float) else v for k, v in m.items()}
    print(json.dumps(dict(verdict='WAIT' if why else 'GO', reasons=why, heavy_jobs=len(jobs),
                          machine=shown, limits=lim)))
    return 1 if why else 0


if __name__ == '__main__':
    sys.exit(main())
