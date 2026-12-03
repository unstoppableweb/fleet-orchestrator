"""Self-test with synthetic fixtures in a new temp folder. It never reads your real data.

Run: python3 -I test_disk_usage.py
The test deletes only its own temp folder, after a containment check.
"""
import contextlib
import hashlib
import io
import shutil
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

HERE = Path(__file__).absolute().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE))
import scan
import report
import check
from compare_manifests import classify

TMP_ROOT = os.path.realpath('/tmp' if os.path.isdir('/tmp') else tempfile.gettempdir())


class DiskUsageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # realpath: the scanner refuses symlinks in parent folders (macOS /var is a link).
        cls.base = Path(os.path.realpath(tempfile.mkdtemp(prefix='disk-usage-test-', dir=TMP_ROOT)))
        cls.root = cls.base / 'tree'
        cls.root.mkdir()
        (cls.root / 'nested').mkdir()
        (cls.root / 'nested' / 'small.txt').write_bytes(b'x' * 321)
        os.link(cls.root / 'nested' / 'small.txt', cls.root / 'hard link')
        (cls.root / 'space tab\tnewline\n`|&.txt').write_bytes(b'x' * 33)
        (cls.root / '<').mkdir()
        (cls.root / '<' / 'script><img src=x onerror=alert(1)>').write_bytes(b'x')
        odd = os.fsencode(cls.root) + b'/invalid-\xff'
        cls.invalid_utf8_supported = True
        try:
            fd = os.open(odd, os.O_CREAT | os.O_WRONLY, 0o600)
            os.close(fd)
        except OSError as exc:
            if exc.errno != 92:  # APFS rejects filenames that are not valid Unicode.
                raise
            cls.invalid_utf8_supported = False
        with (cls.root / 'sparse.bin').open('wb') as f:
            f.truncate(8 * 1024 * 1024)
        (cls.root / 'node_modules').mkdir()
        (cls.root / 'node_modules' / 'package').write_bytes(b'x' * 100)
        (cls.root / 'outside-link').symlink_to(cls.base, target_is_directory=True)
        (cls.root / 'cycle').symlink_to(cls.root, target_is_directory=True)
        (cls.root / 'broken').symlink_to(cls.base / 'missing')
        cls.number = 0

    @classmethod
    def tearDownClass(cls):
        assert cls.base.name.startswith('disk-usage-test-')
        assert cls.base.parent == Path(TMP_ROOT)
        for path, dirs, _ in os.walk(cls.base):
            for d in dirs:
                p = os.path.join(path, d)
                if not os.path.islink(p):
                    os.chmod(p, 0o700)
        shutil.rmtree(cls.base)

    def run_scan(self, *options, root=None):
        self.__class__.number += 1
        out = self.base / ('out-' + str(self.number))
        args = ['--root', str(root or self.root), '--output', str(out), *options]
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(scan.main(args), 0)
        return json.loads((out / 'report.json').read_text()), out

    def test_exact_accounting_and_symlinks(self):
        before = {}
        def observe(path):
            st = os.lstat(path)
            before[str(path)] = (st.st_size, st.st_mtime_ns, st.st_mode, st.st_ino)
            if stat.S_ISDIR(st.st_mode):
                for name in os.listdir(path):
                    observe(Path(path) / name)
        observe(self.root)
        data, out = self.run_scan()
        seen, allocated, apparent = set(), 0, 0
        for path in before:
            st = os.lstat(path)
            inode = (st.st_dev, st.st_ino)
            if inode not in seen:
                allocated += st.st_blocks * 512
                apparent += st.st_size
                seen.add(inode)
        self.assertEqual(data['totals']['allocated_bytes'], allocated)
        self.assertEqual(data['totals']['apparent_bytes'], apparent)
        self.assertEqual(data['totals']['entries'], len(before))
        self.assertFalse(data['totals']['partial'])
        self.assertEqual(sum(c['allocated_bytes'] for c in data['categories']), allocated)
        self.assertEqual(sum(c['apparent_bytes'] for c in data['categories']), apparent)
        self.assertEqual(len([r for r in data['entries'] if r['duplicate_inode']]), 1)
        for path, expected in before.items():
            st = os.lstat(path)
            self.assertEqual((st.st_size, st.st_mtime_ns, st.st_mode, st.st_ino), expected)
        for name in ('report.md', 'report.html'):
            self.assertIn(data['scan_id'], (out / name).read_text())
        sparse = next(r for r in data['entries'] if r['path'].endswith('sparse.bin'))
        self.assertEqual(sparse['apparent_bytes'], 8 * 1024 * 1024)
        self.assertLess(sparse['allocated_bytes'], sparse['apparent_bytes'])

    def test_limits_and_exclusion(self):
        data, _ = self.run_scan('--max-entries', '3')
        self.assertEqual(data['totals']['entries'], 3)
        self.assertTrue(data['totals']['partial'])
        self.assertEqual(data['stop_reason'], 'max_entries')
        data, _ = self.run_scan('--max-depth', '1')
        self.assertTrue(data['totals']['partial'])
        self.assertIn('max_depth', data['skipped'])
        data, _ = self.run_scan('--exclude', 'node_modules')
        self.assertTrue(data['totals']['partial'])
        self.assertFalse(any('/node_modules' in r['path'] for r in data['entries']))
        data, _ = self.run_scan('--exclude', str(self.root))
        self.assertEqual(data['roots'][0]['status'], 'excluded')
        self.assertEqual(data['totals']['entries'], 0)
        self.assertTrue(data['totals']['partial'])
        with mock.patch.object(scan.time, 'monotonic', side_effect=[0, 2, 2, 2]):
            data, _ = self.run_scan('--max-seconds', '1')
        self.assertEqual(data['stop_reason'], 'max_seconds')
        self.assertTrue(data['totals']['partial'])

    def test_invalid_and_overlapping_roots(self):
        for extra in [('--root', str(self.root)), ('--root', str(self.root / 'nested')),
                      ('--max-entries', '0'), ('--max-depth', '129'), ('--top', '1001')]:
            with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as raised:
                scan.main(['--root', str(self.root), *extra])
            self.assertEqual(raised.exception.code, 2)

    def test_limit_between_parent_and_child(self):
        real_visit = scan.Scanner.visit
        def stop_at_child(scanner, path, st, depth, root_device, *args):
            if depth == 1:
                scanner.stop = 'max_seconds'
            return real_visit(scanner, path, st, depth, root_device, *args)
        with mock.patch.object(scan.Scanner, 'visit', stop_at_child):
            data, _ = self.run_scan()
        self.assertTrue(data['totals']['partial'])
        self.assertEqual(data['roots'][0]['status'], 'partial')
        self.assertEqual(data['stop_reason'], 'max_seconds')

    def test_missing_root_and_symlink_parent(self):
        data, _ = self.run_scan(root=self.base / 'does not exist')
        self.assertEqual(data['roots'][0]['status'], 'error')
        self.assertEqual(data['totals']['entries'], 0)
        self.assertEqual(len(data['errors']), 1)
        data, _ = self.run_scan(root=self.root / 'outside-link' / 'tree')
        self.assertEqual(data['roots'][0]['status'], 'error')
        data, _ = self.run_scan(root=self.root / 'cycle')
        self.assertEqual(data['totals']['entries'], 1)
        self.assertEqual(data['entries'][0]['kind'], 'symlink')

    def test_multiple_roots_and_output_exclusion(self):
        other = self.base / 'other'
        other.mkdir()
        (other / 'one').write_bytes(b'abc')
        data, _ = self.run_scan('--root', str(other))
        self.assertEqual(len(data['roots']), 2)
        self.assertEqual(data['totals']['allocated_bytes'], sum(r['allocated_bytes'] for r in data['roots']))
        self.__class__.number += 1
        output = self.root / ('inside-report-' + str(self.number))
        with contextlib.redirect_stdout(io.StringIO()):
            scan.main(['--root', str(self.root), '--output', str(output)])
        data = json.loads((output / 'report.json').read_text())
        self.assertTrue(data['totals']['partial'])
        self.assertFalse(any(r['path'].startswith(str(output)) for r in data['entries']))

    def test_permissions_and_device_boundary(self):
        denied = self.base / 'denied-tree'
        denied.mkdir()
        child = denied / 'denied'
        child.mkdir()
        child.chmod(0)
        try:
            if os.geteuid() != 0:
                data, _ = self.run_scan(root=denied)
                self.assertTrue(data['totals']['partial'])
                self.assertTrue(data['errors'])
        finally:
            child.chmod(0o700)
        # A synthetic child metadata device exercises the boundary without a mount.
        real_visit = scan.Scanner.visit
        def differing_device(scanner, path, st, depth, root_device, *args):
            return real_visit(scanner, path, st, depth, root_device + 1, *args)
        with mock.patch.object(scan.Scanner, 'visit', differing_device):
            data, _ = self.run_scan()
        self.assertTrue(data['totals']['partial'])
        self.assertTrue(data['skipped']['other_device'])

    def test_html_safe_embedding(self):
        data, out = self.run_scan()
        if not self.invalid_utf8_supported:
            data['entries'][0]['path'] = '/synthetic/invalid-\udcff'
            out = self.base / 'synthetic-surrogate-render'
            fd = scan.make_private_output(str(out))
            try:
                report.write_reports(data, fd)
            finally:
                os.close(fd)
        page = (out / 'report.html').read_text()
        payload = page.split('<script id="scan-data" type="application/json">')[1].split('</script>')[0]
        embedded = json.loads(payload)
        self.assertEqual({k: v for k, v in embedded.items() if k != 'entries'},
                         {k: v for k, v in data.items() if k != 'entries'})
        self.assertTrue(all(r in data['entries'] for r in embedded['entries']))
        self.assertEqual(len(embedded['entries']), data['display_scope']['html_candidates'])
        self.assertNotIn('<', payload)
        self.assertNotIn('&', payload)
        self.assertNotIn('innerHTML', page)
        self.assertIn('\\udcff', payload)

    def test_manifest_and_comparison(self):
        data, out = self.run_scan()
        result = subprocess.run([sys.executable, '-I', str(HERE / 'manifest.py'), str(out / 'report.json')],
                                check=True, capture_output=True, text=True)
        rows = [json.loads(line) for line in result.stdout.splitlines()]
        self.assertEqual(len(rows), sum(r['kind'] != 'directory' for r in data['entries']))
        self.assertTrue(all(r['scan_id'] == data['scan_id'] for r in rows))
        old = [('a', 1, 10), ('b', 2, 10), ('c', 3, 10), ('d', 4, 20), ('e', 1, 30)]
        new = [('a', 1, 10), ('b', 5, 11), ('bb', 1, 1), ('d', 9, 15), ('e', 2, 30)]
        self.assertEqual([(k, p) for k, p, *_ in classify(old, new)],
                         [('same', 'a'), ('updated', 'b'), ('old_only', 'c'), ('old_newer', 'd'),
                          ('metadata_conflict', 'e')])

    def manifest(self, *args):
        return subprocess.run([sys.executable, '-I', str(HERE / 'manifest.py'), *map(str, args)],
                              capture_output=True, text=True)

    def test_m06_outputs_are_new_private_files_and_inputs_are_not_links(self):
        _, a = self.run_scan()
        _, b = self.run_scan()
        # The documented steps: both manifests, then the comparison, each into a new file.
        for out in (a, b):
            r = self.manifest(out / 'report.json', '--output', out / 'manifest.jsonl')
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(stat.S_IMODE((out / 'manifest.jsonl').stat().st_mode), 0o600)
        r = subprocess.run([sys.executable, '-I', str(HERE / 'compare_manifests.py'), str(a / 'manifest.jsonl'),
                            str(b / 'manifest.jsonl'), '--output', str(b / 'compare.jsonl')], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn('"classification": "same"', (b / 'compare.jsonl').read_text())
        # An existing output is never truncated, also when the input is bad.
        keep = b / 'keep.jsonl'
        keep.write_text('mine')
        self.assertNotEqual(self.manifest(a / 'report.json', '--output', keep).returncode, 0)
        self.assertNotEqual(self.manifest(self.base / 'missing.json', '--output', keep).returncode, 0)
        self.assertEqual(keep.read_text(), 'mine')
        # An output that is a link is not followed.
        target = self.base / 'link-target.jsonl'
        (b / 'link.jsonl').symlink_to(target)
        self.assertNotEqual(self.manifest(a / 'report.json', '--output', b / 'link.jsonl').returncode, 0)
        self.assertFalse(target.exists())
        # An output in a shared folder is refused.
        shared = self.base / 'shared-out'
        shared.mkdir(mode=0o755)
        os.chmod(shared, 0o755)
        self.assertNotEqual(self.manifest(a / 'report.json', '--output', shared / 'm.jsonl').returncode, 0)
        self.assertFalse((shared / 'm.jsonl').exists())
        # An input that is a link is refused.
        (b / 'linked-report.json').symlink_to(a / 'report.json')
        r = self.manifest(b / 'linked-report.json', '--output', b / 'from-link.jsonl')
        self.assertNotEqual(r.returncode, 0)
        self.assertFalse((b / 'from-link.jsonl').exists())

    def test_b27_no_parent_created_through_a_link_and_writes_follow_the_descriptor(self):
        real = self.base / 'b27-real'
        real.mkdir()
        (self.base / 'b27-link').symlink_to(real, target_is_directory=True)
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit):
                scan.main(['--root', str(self.root), '--output', str(self.base / 'b27-link' / 'new' / 'out')])
        self.assertEqual(os.listdir(real), [])
        # The report folder is renamed and its old name becomes a link: the reports still go to the real folder.
        data, _ = self.run_scan()
        out = self.base / 'b27-out'
        fd = scan.make_private_output(str(out))
        moved = self.base / 'b27-moved'
        os.rename(out, moved)
        elsewhere = self.base / 'b27-elsewhere'
        elsewhere.mkdir()
        out.symlink_to(elsewhere, target_is_directory=True)
        try:
            report.write_reports(data, fd)
        finally:
            os.close(fd)
        self.assertEqual(os.listdir(elsewhere), [])
        self.assertEqual(sorted(os.listdir(moved)), ['report.html', 'report.json', 'report.md'])

    def test_categories_from_config(self):
        cfg = self.base / 'categories.json'
        cfg.write_text(json.dumps({'categories': [{'name': 'nested-stuff', 'paths': [str(self.root / 'nested')]},
                                                  {'name': 'deps', 'parts': ['node_modules']}],
                                   'other_category': 'misc'}))
        data, _ = self.run_scan('--config', str(cfg))
        names = {r['path']: r['category'] for r in data['entries']}
        self.assertEqual(names[str(self.root / 'nested' / 'small.txt')], 'nested-stuff')
        self.assertEqual(names[str(self.root / 'node_modules' / 'package')], 'deps')
        self.assertEqual(names[str(self.root / 'sparse.bin')], 'misc')
        report.CONFIG = report.load_config()
        bad = self.base / 'bad.json'
        bad.write_text(json.dumps({'categories': [{'name': 'x'}]}))
        with self.assertRaises(ValueError):
            report.load_config(str(bad))

    def test_private_output_and_linked_parent(self):
        _, out = self.run_scan()
        self.assertEqual(stat.S_IMODE(out.stat().st_mode), 0o700)
        for name in ('report.json', 'report.md', 'report.html'):
            self.assertEqual(stat.S_IMODE((out / name).stat().st_mode), 0o600)
        real = self.base / 'real-parent'
        real.mkdir()
        linked = self.base / 'linked-parent'
        linked.symlink_to(real, target_is_directory=True)
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit):
                scan.main(['--root', str(self.root), '--output', str(linked / 'out')])
        self.assertEqual(os.listdir(real), [])

    def test_free_space_limit_uses_exact_ratio(self):
        # 9.996% free rounds to 10.0%, but it is below a 10% stop limit.
        fake = mock.Mock(f_blocks=100000, f_frsize=1, f_bavail=9996)
        with mock.patch.object(check.os, 'statvfs', return_value=fake):
            result = check.status('/fake', 20, 10)
        self.assertEqual(result['level'], 'STOP')
        self.assertEqual(result['available_percent'], 10.0)

    def test_free_space_check(self):
        for warn, stop, level in [(0, 0, 'OK'), (101, 0, 'WARN'), (101, 101, 'STOP')]:
            result = check.status(str(self.base), warn, stop)
            self.assertEqual(result['level'], level)
        cfg = self.base / 'check.json'
        cfg.write_text(json.dumps({'check': {'path': str(self.base), 'warn_free_percent': 101, 'stop_free_percent': 0}}))
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(check.main(['--config', str(cfg)]), 1)


if __name__ == '__main__':
    unittest.main(verbosity=2)
