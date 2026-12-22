#!/usr/bin/env python3
"""Check track setup and keep track writes inside the assigned directory."""
import argparse
from contextlib import ExitStack
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys


TRACK_ID = re.compile(r'[a-z0-9][a-z0-9-]*')
BUILTIN_TRACKS = frozenset({
    'compliance-a', 'compliance-b', 'methodical-a', 'methodical-b',
    'security-a', 'security-b',
})


def identity_length(value):
    return len(value) if isinstance(value, str) else len(json.dumps(value))


def absolute(value):
    path = Path(value)
    if path.anchor != '/' or path == Path('/') or '..' in path.parts:
        raise ValueError('need an absolute non-root path without ..')
    return path


class Directories(ExitStack):
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW

    def open_fd(self, path, flags, **kwargs):
        fd = os.open(path, flags, **kwargs)
        self.callback(os.close, fd)
        return fd

    def open_directory(self, path):
        parent_fd = self.open_fd('/', self.flags)
        for component in path.parts[1:]:
            parent_fd = self.open_fd(component, self.flags, dir_fd=parent_fd)
        return parent_fd

    def ensure_child(self, parent_fd, name):
        try:
            os.mkdir(name, mode=0o700, dir_fd=parent_fd)
        except FileExistsError:
            pass
        return self.open_fd(name, self.flags, dir_fd=parent_fd)


def checked_assignment(args, paths):
    ws = absolute(args.workspace)
    if (args.track not in BUILTIN_TRACKS
            and not re.fullmatch(r'custom-[a-z0-9-]+', args.track)):
        raise ValueError('invalid track id')
    ws_fd = paths.open_directory(ws)
    run_fd = paths.open_fd('run.json', os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK,
                           dir_fd=ws_fd)
    if not stat.S_ISREG(os.fstat(run_fd).st_mode):
        raise ValueError('run.json must be a regular file')
    with open(run_fd, closefd=False) as source:
        run = json.load(source)
    if run['workspace'] != args.workspace:
        raise ValueError(f'run.json: workspace differs (expected length '
                         f'{identity_length(run["workspace"])}, received length '
                         f'{len(args.workspace)})')
    run_pr = 'null' if run['pr'] is None else str(run['pr'])
    if run_pr != args.pr:
        raise ValueError(f'run.json: pr differs (expected length {len(run_pr)}, '
                         f'received length {len(args.pr)})')
    revision = run['reviewedRevision']
    if revision != args.reviewed_revision:
        raise ValueError(f'run.json: reviewedRevision differs (expected length '
                         f'{identity_length(revision)}, received length '
                         f'{len(args.reviewed_revision)})')
    tracks = run['tracks']
    matches = [entry for entry in tracks if entry['id'] == args.track]
    if len(matches) != 1:
        raise ValueError('track must appear exactly once in run.json')
    expected = matches[0].get('retryDir', args.track)
    if expected != args.track:
        if expected != args.track + '-retry' or any(entry['id'] == expected for entry in tracks):
            raise ValueError('invalid retry directory in run.json')
    track_dir = ws / expected
    boundary = args.write_only_in
    assigned_dir = ws / boundary if TRACK_ID.fullmatch(boundary) else absolute(boundary)
    if assigned_dir != track_dir:
        raise ValueError('write boundary differs from launch workspace/track')
    return ws_fd, track_dir


def setup(args):
    with Directories() as paths:
        ws_fd, track_dir = checked_assignment(args, paths)
        # Create and open children relative to pinned directories, never re-resolve WS.
        track_fd = paths.ensure_child(ws_fd, track_dir.name)
        parent_fd = paths.ensure_child(track_fd, 'prompts')
        current_fd = paths.open_directory(track_dir / 'prompts')
        if not os.path.samestat(os.fstat(parent_fd), os.fstat(current_fd)):
            raise ValueError('prompt directory changed during setup')
    return track_dir


def track_output(args):
    scratch = args.action == 'scratch'
    prompt = args.action == 'prompt'
    with Directories() as paths:
        ws_fd, directory = checked_assignment(args, paths)
        # A concurrent rename can move an open directory outside the track.
        parent_fd = paths.open_fd(directory.name, paths.flags, dir_fd=ws_fd)
        if scratch:
            cwd_fd = paths.open_fd('.', paths.flags)
            try:
                os.fchdir(parent_fd)
                scratch_path = subprocess.check_output(
                    ['mktemp', '-d', './scratch.XXXXXXXX'], text=True
                ).strip()
            finally:
                os.fchdir(cwd_fd)
            name = Path(scratch_path).name
            scratch_fd = paths.open_fd(name, paths.flags, dir_fd=parent_fd)
            current_fd = paths.open_directory(directory / name)
            if not os.path.samestat(os.fstat(scratch_fd), os.fstat(current_fd)):
                raise ValueError('scratch directory changed during setup')
        else:
            name = Path(args.name)
            if not name.parts or name.anchor or '..' in name.parts:
                raise ValueError('need a relative file name without ..')
            target = directory / name
            if target.resolve() != target:
                raise ValueError('track destination must not contain a symlink')
            content = sys.stdin.buffer.read()
            if prompt:
                block = subprocess.check_output([str(Path(__file__).with_name('safety-block.sh'))])
                if content and not content.endswith(b'\n'):
                    content += b'\n'
                content += block
            for component in name.parts[:-1]:
                parent_fd = paths.ensure_child(parent_fd, component)
            flags = os.O_WRONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CREAT
            if prompt:
                flags |= os.O_EXCL
            fd = paths.open_fd(name.name, flags, mode=0o600, dir_fd=parent_fd)
            info = os.fstat(fd)
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                raise ValueError('track destination must be a regular file with one link')
            with open(fd, 'wb', closefd=False) as output:
                output.write(content)
                output.truncate()
    return directory / name


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    writing = len(sys.argv) > 1 and sys.argv[1] in ('write', 'prompt', 'scratch')
    if writing:
        parser.add_argument('action', choices=('write', 'prompt', 'scratch'))
        if sys.argv[1] != 'scratch':
            parser.add_argument('name')
    for name in ('workspace', 'track', 'pr', 'reviewed-revision'):
        parser.add_argument('--' + name, required=True)
    parser.add_argument('--write-only-in', required=True,
                        help='assigned track ID from the launch, or its absolute directory')
    args = parser.parse_args()
    try:
        print(track_output(args) if writing else setup(args))
    except (OSError, ValueError, KeyError, TypeError, RuntimeError, subprocess.CalledProcessError) as error:
        operation = 'write' if writing else 'prompt setup'
        print(f'track {operation} refused: {error}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
