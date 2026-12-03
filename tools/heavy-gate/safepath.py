"""Safe folder and file access: one folder component at a time, no link followed.

open_dir walks the path from / with a folder descriptor per component (O_NOFOLLOW). A component must be a
folder of this user or of root, and not writable by others unless sticky. A link is followed only when root
owns it and it is not the last component (system links such as /tmp or /var on macOS); any other link is
refused. The last folder must be this user's, with mode 0700. Files are then opened relative to that
descriptor, without following a link.

Limit: these checks stop links and files of other users. A process of the same user can still replace an
entry between a check and the next call (for example between the inode check and the unlink in
unlink_verified). They are not a boundary against this user's own processes.

Command line (used by heavy-register.sh; paths are arguments, never shell text):
  python3 -I safepath.py register <dir> <label> <pid>   create <label>.<pid>.<random>.job; print "<name> <inode>"
  python3 -I safepath.py unregister <dir> <name> <inode> remove <name> only if it is still that inode
<name> must be a plain name that register makes (<label>.<pid>.<8 hex>.job), never a path.
Exit 0 = done, 2 = unsafe folder or bad arguments, 1 = not removed (the entry changed).
"""
import os
import re
import secrets
import stat
import sys

UID = os.getuid()
DIR_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
LABEL = re.compile(r'[A-Za-z0-9_-][A-Za-z0-9._-]*\Z')
JOB = re.compile(r'[A-Za-z0-9_-][A-Za-z0-9._-]*\.[0-9]+\.[0-9a-f]{8}\.job\Z', re.ASCII)  # names register makes
DIGITS = re.compile(r'[0-9]+\Z', re.ASCII)


class UnsafePath(Exception):
    pass


def open_dir(path, create=False):
    """Return a descriptor of the private folder at path. Missing components are created (0700) with create."""
    parts = [p for p in os.path.abspath(path).split('/') if p]
    fd = os.open('/', DIR_FLAGS)
    links = 0
    try:
        while parts:
            part = parts.pop(0)
            if part in ('.', '..'):
                raise UnsafePath(f'{path}: a link target with "." or ".." is refused')
            last = not parts
            try:
                st = os.lstat(part, dir_fd=fd)
            except FileNotFoundError:
                if not create:
                    raise
                os.mkdir(part, 0o700, dir_fd=fd)  # one component; checked below like the others
                st = os.lstat(part, dir_fd=fd)
            if stat.S_ISLNK(st.st_mode):
                links += 1
                if st.st_uid != 0 or last or links > 8:
                    raise UnsafePath(f'{path}: {part} is a link')
                target = os.readlink(part, dir_fd=fd)
                if target.startswith('/'):
                    os.close(fd)
                    fd = os.open('/', DIR_FLAGS)
                parts = [p for p in target.split('/') if p] + parts
                continue
            if not stat.S_ISDIR(st.st_mode):
                raise UnsafePath(f'{path}: {part} is not a folder')
            if st.st_uid not in (UID, 0):
                raise UnsafePath(f'{path}: {part} is owned by another user')
            if not last and st.st_mode & 0o022 and not st.st_mode & stat.S_ISVTX:
                raise UnsafePath(f'{path}: {part} is writable by others')
            nfd = os.open(part, DIR_FLAGS, dir_fd=fd)
            nst = os.fstat(nfd)
            os.close(fd)
            fd = nfd
            if (nst.st_dev, nst.st_ino) != (st.st_dev, st.st_ino):
                raise UnsafePath(f'{path}: {part} changed during the check')
        st = os.fstat(fd)
        if st.st_uid != UID or stat.S_IMODE(st.st_mode) != 0o700:
            raise UnsafePath(f'{path}: must be a folder that you own with mode 0700, not a link')
        return fd
    except BaseException:
        os.close(fd)
        raise


def create_exclusive(dfd, name, data):
    """Create dir/name (0600) with all of data, only if no entry has that name. Return its (dev, inode)."""
    tmp = f'.{name}.{secrets.token_hex(6)}.tmp'
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=dfd)
    try:
        os.write(fd, data.encode())
        st = os.fstat(fd)
    finally:
        os.close(fd)
    try:
        os.link(tmp, name, src_dir_fd=dfd, dst_dir_fd=dfd, follow_symlinks=False)  # fails on any entry
    finally:
        os.unlink(tmp, dir_fd=dfd)
    return st.st_dev, st.st_ino


def read_own(dfd, name, limit=4096):
    """Read dir/name: a regular file of this user, opened without following a link or blocking on a FIFO."""
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=dfd)
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_uid != UID:
            raise UnsafePath(f'{name}: not a regular file of this user')
        return os.read(fd, limit).decode()
    finally:
        os.close(fd)


def unlink_verified(dfd, name, ino):
    """Remove dir/name only when it is still the regular file of this user with that inode."""
    if not JOB.match(name):  # no "/", ".", ".." or NUL: name resolves only inside dfd
        raise UnsafePath(f'{name!r}: not a registration name')
    try:
        st = os.lstat(name, dir_fd=dfd)
    except FileNotFoundError:
        return False
    if not stat.S_ISREG(st.st_mode) or st.st_uid != UID or st.st_ino != ino:
        return False
    os.unlink(name, dir_fd=dfd)
    return True


def main(argv):
    if len(argv) == 4 and argv[0] == 'register':
        directory, label, pid = argv[1:]
        if not LABEL.match(label) or not pid.isdigit():
            print('heavy-register.sh: label must use only [A-Za-z0-9._-] and not start with "."', file=sys.stderr)
            return 2
        dfd = open_dir(directory, create=True)
        try:
            name = f'{label}.{pid}.{secrets.token_hex(4)}.job'
            _, ino = create_exclusive(dfd, name, f'{pid} {label}\n')
        finally:
            os.close(dfd)
        print(name, ino)
        return 0
    if len(argv) == 4 and argv[0] == 'unregister' and DIGITS.match(argv[3]):
        dfd = open_dir(argv[1])
        try:
            if unlink_verified(dfd, argv[2], int(argv[3])):
                return 0
        finally:
            os.close(dfd)
        print(f'heavy-register.sh: left {argv[2]} in place (not the entry this run created)', file=sys.stderr)
        return 1
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == '__main__':
    try:
        sys.exit(main(sys.argv[1:]))
    except (UnsafePath, OSError) as e:
        print(f'heavy-register.sh: {e}', file=sys.stderr)
        sys.exit(2)
