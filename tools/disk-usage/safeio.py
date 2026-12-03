"""Safe folder and file access for the disk-usage tools: one folder component at a time, no link followed.

open_dir walks the path from / with a folder descriptor per component (O_NOFOLLOW). A component must be a
folder of this user or of root, and not writable by others unless sticky. A link is followed only when root
owns it and it is not the last component (system links such as /tmp or /var on macOS); any other link is
refused. Files are then opened relative to a folder descriptor, without following a link.

Limit: a process of the same user can still change an entry between two calls. These checks stop links and
files of other users; they are not a boundary against this user's own processes.
"""
import os
import stat

UID = os.getuid()
DIR_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW


class UnsafePath(Exception):
    pass


def open_dir(path, create=False):
    """Return a descriptor of the folder at path. With create, missing components are made (mode 0700),
    each one only after the folder above it passed the checks."""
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
                os.mkdir(part, 0o700, dir_fd=fd)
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
        return fd
    except BaseException:
        os.close(fd)
        raise


def require_private(fd, path):
    st = os.fstat(fd)
    if st.st_uid != UID or stat.S_IMODE(st.st_mode) & 0o077:
        raise UnsafePath(f'{path}: the folder must be yours, with no group or other access (mode 0700)')


def make_private_dir(path):
    """Create a NEW folder (mode 0700) at path; missing parents are made (0700). Return its descriptor.
    An existing folder or entry at path is refused."""
    parent, name = os.path.split(os.path.abspath(path))
    pfd = open_dir(parent, create=True)
    try:
        os.mkdir(name, 0o700, dir_fd=pfd)  # fails on any existing entry
        fd = os.open(name, DIR_FLAGS, dir_fd=pfd)
    finally:
        os.close(pfd)
    os.fchmod(fd, 0o700)
    require_private(fd, path)
    return fd


def create_file(dir_fd, name, mode=0o600):
    """A NEW regular file in the folder, opened for writing (text). An existing entry, also a link, is refused."""
    fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, mode, dir_fd=dir_fd)
    return os.fdopen(fd, 'w', encoding='utf-8')


def create_output(path):
    """A NEW file at path (mode 0600) in an existing private folder of yours. Nothing is truncated."""
    parent, name = os.path.split(os.path.abspath(path))
    dfd = open_dir(parent)
    try:
        require_private(dfd, parent)
        return create_file(dfd, name)
    finally:
        os.close(dfd)


def open_input(path):
    """Open an existing regular file for reading (text), without following a link or blocking on a FIFO."""
    parent, name = os.path.split(os.path.abspath(path))
    dfd = open_dir(parent)
    try:
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=dfd)
    finally:
        os.close(dfd)
    if not stat.S_ISREG(os.fstat(fd).st_mode):
        os.close(fd)
        raise UnsafePath(f'{path}: not a regular file')
    os.set_blocking(fd, True)
    return os.fdopen(fd, encoding='utf-8')
