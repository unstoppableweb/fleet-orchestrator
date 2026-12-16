"""Self-test for heavy-gate. Uses fixture sessions, fake machine numbers and a temp folder.
It does not call fleet and does not read live fleet sessions or memory figures.
It reads process metadata with `ps` (for the registration checks).
Run from the repository root: python3 -B tools/heavy-gate/test_heavy_gate.py
"""
import contextlib
import importlib.util
import io
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('heavy_gate', os.path.join(HERE, 'heavy-gate.py'))
hg = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hg)
SESSIONS = os.path.join(HERE, 'fixtures', 'sessions.json')
TMP_ROOT = os.path.realpath('/tmp' if os.path.isdir('/tmp') else tempfile.gettempdir())
# A temp folder name with spaces, quotes and a dollar sign: no path may be read as shell text.
PREFIX = 'heavy-gate-test- q\'"$HOME x-'


class HeavyGateTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix=PREFIX, dir=TMP_ROOT)
        os.environ['HEAVY_GATE_RUNNING_DIR'] = os.path.join(self.tmp, 'running')
        # A copy of the script in the oddly named folder, so the script's own path is odd too.
        self.script = os.path.join(self.tmp, 'heavy-register.sh')
        shutil.copy(os.path.join(HERE, 'heavy-register.sh'), self.script)
        shutil.copy(os.path.join(HERE, 'safepath.py'), os.path.join(self.tmp, 'safepath.py'))

    def tearDown(self):
        os.environ.pop('HEAVY_GATE_RUNNING_DIR', None)
        # Containment check: delete only our own mktemp folder.
        assert os.path.basename(self.tmp).startswith(PREFIX)
        assert os.path.dirname(self.tmp) == TMP_ROOT
        shutil.rmtree(self.tmp)

    def run_main(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = hg.main(list(args))
        return code, out.getvalue()

    def machine(self, **over):
        m = dict(cores=16, ram_bytes=64 * 2**30, load5=5.0, free_percent=60, compressed_percent=10)
        m.update(over)
        path = os.path.join(self.tmp, 'machine.json')
        with open(path, 'w') as f:
            json.dump(m, f)
        return path

    def test_count_fixture(self):
        # PR 12 review counts (its track runs). PR 13 does not (nothing runs). The gate counts.
        code, out = self.run_main('count', '-v', '--sessions', SESSIONS)
        self.assertEqual(code, 0)
        lines = out.strip().splitlines()
        self.assertEqual(lines[-1], '2')
        self.assertIn('review: example-project PR 12', lines)
        self.assertIn('Gate: example-project PR 14', lines)

    def test_local_registration(self):
        reg = os.environ['HEAVY_GATE_RUNNING_DIR']
        os.makedirs(reg, mode=0o700)
        with open(os.path.join(reg, 'alive.1.job'), 'w') as f:
            f.write(f'{os.getpid()} alive\n')
        # A finished process gives a pid that is no longer alive.
        dead_pid = subprocess.Popen(['true'])
        dead_pid.wait()
        with open(os.path.join(reg, 'dead.2.job'), 'w') as f:
            f.write(f'{dead_pid.pid} dead\n')
        _, out = self.run_main('count', '-v', '--sessions', SESSIONS)
        self.assertIn('local: alive.1', out)
        self.assertNotIn('dead', out)
        self.assertEqual(out.strip().splitlines()[-1], '3')

    def test_register_script(self):
        reg = os.environ['HEAVY_GATE_RUNNING_DIR']
        # Paths go in as positional arguments to fixed shell text.
        r = subprocess.run(['bash', self.script, 'build-1', '--', 'sh', '-c', 'ls -- "$1"', 'sh', reg],
                           capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertRegex(r.stdout, r'build-1\.\d+\.[0-9a-f]+\.job')
        self.assertEqual(os.listdir(reg), [])  # removed after the command
        self.assertEqual(stat.S_IMODE(os.stat(reg).st_mode), 0o700)
        bad = subprocess.run(['bash', self.script, 'bad/label', '--', 'true'], capture_output=True)
        self.assertEqual(bad.returncode, 2)

    def test_register_refuses_shared_or_linked_folder(self):
        reg = os.environ['HEAVY_GATE_RUNNING_DIR']
        os.makedirs(reg)
        os.chmod(reg, 0o755)
        r = subprocess.run(['bash', self.script, 'x', '--', 'true'], capture_output=True, text=True)
        self.assertEqual(r.returncode, 2)
        self.assertIn('mode 0700', r.stderr)
        os.rmdir(reg)
        other = os.path.join(self.tmp, 'other')
        os.mkdir(other, 0o700)
        os.symlink(other, reg)
        r = subprocess.run(['bash', self.script, 'x', '--', 'true'], capture_output=True, text=True)
        self.assertEqual(r.returncode, 2)
        self.assertEqual(os.listdir(other), [])

    def test_register_keeps_a_replaced_file(self):
        reg = os.environ['HEAVY_GATE_RUNNING_DIR']
        # The command replaces the registration with another file; cleanup must not delete it.
        fixed = 'for f in "$1"/x.*.job; do printf other > "$f.new"; mv -f -- "$f.new" "$f"; done'
        r = subprocess.run(['bash', self.script, 'x', '--', 'sh', '-c', fixed, 'sh', reg],
                           capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(len(os.listdir(reg)), 1)

    def test_unregister_takes_only_a_generated_basename(self):
        reg = os.environ['HEAVY_GATE_RUNNING_DIR']
        os.makedirs(reg, mode=0o700)
        out = os.path.join(self.tmp, 'outside')
        os.mkdir(out, 0o700)
        victim = os.path.join(out, 'x.1.0123abcd.job')
        open(victim, 'w').close()
        ino = str(os.stat(victim).st_ino)
        os.symlink(out, os.path.join(reg, 'a'))
        os.symlink(victim, os.path.join(reg, 'x.2.0123abcd.job'))
        tool = os.path.join(self.tmp, 'safepath.py')
        for name in (victim, '../outside/x.1.0123abcd.job', 'a/x.1.0123abcd.job', 'x.2.0123abcd.job',
                     '', '.', '..', 'x.1.0123abcd.job/', 'x.1.0123abcd.job.bak'):  # argv cannot carry a NUL
            r = subprocess.run(['python3', '-I', tool, 'unregister', reg, name, ino], capture_output=True, text=True)
            self.assertNotEqual(r.returncode, 0, name)
            self.assertTrue(os.path.exists(victim), name)
        bad_ino = subprocess.run(['python3', '-I', tool, 'unregister', reg, 'x.1.0123abcd.job', '\u00b2'],
                                 capture_output=True, text=True)
        self.assertEqual(bad_ino.returncode, 2, bad_ino.stderr)
        made = subprocess.run(['python3', '-I', tool, 'register', reg, 'x', '7'], capture_output=True, text=True)
        name, ino = made.stdout.split()
        r = subprocess.run(['python3', '-I', tool, 'unregister', reg, name, ino], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(sorted(os.listdir(reg)), ['a', 'x.2.0123abcd.job'])

    def test_check_go_and_wait(self):
        code, out = self.run_main('check', '--sessions', SESSIONS, '--machine', self.machine())
        self.assertEqual(code, 0, out)
        self.assertEqual(json.loads(out)['limits']['max_heavy_jobs'], 4)  # min(64/16, 16/4)
        for over, reason in [(dict(load5=20.0), 'load5'), (dict(free_percent=10), 'free memory'),
                             (dict(compressed_percent=50), 'compressed'), (dict(cores=4), 'heavy jobs')]:
            code, out = self.run_main('check', '--sessions', SESSIONS, '--machine', self.machine(**over))
            self.assertEqual(code, 1, over)
            self.assertTrue(any(reason in r for r in json.loads(out)['reasons']), out)

    def test_missing_compressed_waits_except_on_linux(self):
        code, out = self.run_main('check', '--sessions', SESSIONS,
                                  '--machine', self.machine(system='Linux', compressed_percent=None))
        self.assertEqual(code, 0, out)
        for system in ('Darwin', None):
            code, out = self.run_main('check', '--sessions', SESSIONS,
                                      '--machine', self.machine(system=system, compressed_percent=None))
            self.assertEqual(code, 1, out)
            self.assertIn('compressed memory reading not available', json.loads(out)['reasons'])

    def test_unknown_parent_still_counts(self):
        with open(SESSIONS) as f:
            rows = json.load(f)
        # The track of PR 12 runs, but its reviewer is missing from the list.
        rows = [r for r in rows if r['id'] != 'ses_example1']
        path = os.path.join(self.tmp, 'sessions.json')
        with open(path, 'w') as f:
            json.dump(rows, f)
        _, out = self.run_main('count', '-v', '--sessions', path)
        self.assertIn('review track: correctness', out)
        self.assertEqual(out.strip().splitlines()[-1], '2')

    def test_missing_free_memory_waits_and_missing_config_fails(self):
        code, out = self.run_main('check', '--sessions', SESSIONS, '--machine', self.machine(free_percent=None))
        self.assertEqual(code, 1)
        self.assertIn('free memory reading not available', json.loads(out)['reasons'])
        with self.assertRaises(SystemExit):
            hg.load_config(os.path.join(self.tmp, 'missing.json'))

    def test_create_exclusive_refuses_existing_link(self):
        reg = os.environ['HEAVY_GATE_RUNNING_DIR']
        os.makedirs(reg, mode=0o700)
        os.symlink(os.path.join(self.tmp, 'target'), os.path.join(reg, 'x.1.job'))
        dfd = hg.safepath.open_dir(reg)
        try:
            with self.assertRaises(FileExistsError):
                hg.safepath.create_exclusive(dfd, 'x.1.job', '1 x\n')
        finally:
            os.close(dfd)
        self.assertFalse(os.path.exists(os.path.join(self.tmp, 'target')))
        self.assertEqual(sorted(os.listdir(reg)), ['x.1.job'])  # no temp file left

    def register(self, *cmd, env=None):
        return subprocess.run(['bash', self.script, 'x', '--', *(cmd or ['true'])],
                              capture_output=True, text=True, env=env)

    def mine(self, *args):
        return subprocess.run(['bash', self.script, '--mine', *args],
                              capture_output=True, text=True)

    def test_mine_returns_live_ancestor_registrations(self):
        directory = os.environ['HEAVY_GATE_RUNNING_DIR']
        result = self.register('bash', self.script, 'x', '--', 'bash', self.script, '--mine', 'x')
        self.assertEqual(result.returncode, 0, result.stderr)
        paths = result.stdout.splitlines()
        self.assertEqual(len(set(paths)), 2)
        for path in paths:
            self.assertEqual(os.path.dirname(path), directory)
            self.assertTrue(path.endswith('.job'), path)
        self.assertEqual(os.listdir(directory), [])
        self.assertEqual(self.mine('x').returncode, 1)

    def test_mine_filters_by_record_and_process(self):
        directory = os.environ['HEAVY_GATE_RUNNING_DIR']
        os.mkdir(directory, 0o700)
        # A pipe keeps the sibling alive until the lookup terminates.
        with subprocess.Popen(['cat'], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL) as sibling:
            try:
                finished = subprocess.Popen(['true'])
                finished.wait()
                for name, record in (
                    ('sibling.job', f'{sibling.pid} x'),
                    ('finished.job', f'{finished.pid} x'),
                    ('other-label.job', f'{os.getpid()} y'),
                    ('invalid.job', f'{os.getpid()} x extra'),
                ):
                    with open(os.path.join(directory, name), 'w') as f:
                        f.write(record + '\n')
                valid = os.path.join(directory, 'example.job')
                with open(valid, 'w') as f:
                    f.write(f'{os.getpid()} x\n')
                os.symlink(valid, os.path.join(directory, 'link.job'))
                os.mkfifo(os.path.join(directory, 'pipe.job'))
                result = self.mine('x')
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(result.stdout.splitlines(), [valid])
            finally:
                sibling.stdin.close()

    def test_mine_checks_arguments_and_folder(self):
        for args in ((), ('',), ('bad/label',), ('.hidden',), ('x', 'extra')):
            with self.subTest(args=args):
                self.assertEqual(self.mine(*args).returncode, 2)
        self.assertEqual(self.mine('x').returncode, 1)
        directory = os.environ['HEAVY_GATE_RUNNING_DIR']
        os.symlink(self.tmp, directory)
        result = self.mine('x')
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertEqual(result.stdout, '')

    def test_register_checks_full_mode_ancestors_and_file_mode(self):
        # M-16: mode 0500 is not 0700; a link in an ancestor is refused; the record is 0600 under umask 0.
        reg = os.environ['HEAVY_GATE_RUNNING_DIR']
        os.makedirs(reg, mode=0o700)
        os.chmod(reg, 0o500)
        self.assertEqual(self.register().returncode, 2)
        os.chmod(reg, 0o700)
        real = os.path.join(self.tmp, 'real')
        os.makedirs(os.path.join(real, 'running'), mode=0o700)
        os.symlink(real, os.path.join(self.tmp, 'linked'))
        env = dict(os.environ, HEAVY_GATE_RUNNING_DIR=os.path.join(self.tmp, 'linked', 'running'))
        r = self.register(env=env)
        self.assertEqual(r.returncode, 2, r.stderr)
        self.assertIn('is a link', r.stderr)
        fixed = 'umask 0; exec bash "$1" x -- sh -c \'stat -f %Lp "$1"/x.*.job 2>/dev/null || stat -c %a "$1"/x.*.job\' sh "$2"'
        r = subprocess.run(['bash', '-c', fixed, 'bash', self.script, reg], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.strip(), '600')

    def check(self, sessions=SESSIONS, **over):
        code, out = self.run_main('check', '--sessions', sessions, '--machine', self.machine(**over))
        return code, json.loads(out)

    def test_unreadable_or_invalid_registration_waits(self):
        # M-10: evidence that cannot be read gives WAIT, never a smaller count.
        reg = os.environ['HEAVY_GATE_RUNNING_DIR']
        os.makedirs(reg, mode=0o700)
        bad = os.path.join(reg, 'x.1.job')
        with open(bad, 'w') as f:
            f.write('not-a-pid x\n')
        code, out = self.check()
        self.assertEqual(code, 1, out)
        self.assertTrue(any('x.1.job' in r for r in out['reasons']), out)
        os.chmod(bad, 0)
        self.assertEqual(self.check()[0], 1)
        os.chmod(bad, 0o600)
        os.unlink(bad)
        os.mkfifo(bad)  # a FIFO must not block the read
        self.assertEqual(self.check()[0], 1)
        code, out = self.run_main('count', '--sessions', SESSIONS)
        self.assertEqual(code, 3)

    def test_shared_registration_folder_waits(self):
        reg = os.environ['HEAVY_GATE_RUNNING_DIR']
        os.makedirs(reg)
        os.chmod(reg, 0o755)
        code, out = self.check()
        self.assertEqual(code, 1)
        self.assertTrue(any('registration folder' in r for r in out['reasons']), out)

    def test_process_query_error_waits(self):
        reg = os.environ['HEAVY_GATE_RUNNING_DIR']
        os.makedirs(reg, mode=0o700)
        with open(os.path.join(reg, 'x.1.job'), 'w') as f:
            f.write(f'{os.getpid()} x\n')
        with mock.patch.object(hg.subprocess, 'run', side_effect=OSError('no ps')):
            code, out = self.check()
        self.assertEqual(code, 1)
        self.assertTrue(any('process query failed' in r for r in out['reasons']), out)

    def test_session_without_state_or_list_failure_waits(self):
        path = os.path.join(self.tmp, 'sessions.json')
        with open(path, 'w') as f:
            json.dump([{'id': 'ses_example9', 'title': 'Gate: x'}], f)
        code, out = self.check(path)
        self.assertEqual(code, 1)
        self.assertTrue(any('no id or no state' in r for r in out['reasons']), out)
        with open(path, 'w') as f:
            f.write('{not json')
        code, out = self.check(path)
        self.assertEqual(code, 1)
        self.assertTrue(any('session list not available' in r for r in out['reasons']), out)

    def darwin(self, outputs):
        def run(cmd, **kw):
            out = outputs[cmd[0]]
            if isinstance(out, Exception):
                raise out
            return subprocess.CompletedProcess(cmd, 0, out, '')
        return mock.patch.multiple(hg, platform=mock.Mock(system=lambda: 'Darwin'),
                                   subprocess=mock.Mock(run=run, CalledProcessError=subprocess.CalledProcessError,
                                                        CompletedProcess=subprocess.CompletedProcess))

    def test_failed_probe_gives_structured_wait(self):
        # B-26: a failing probe gives WAIT JSON, not a traceback.
        outs = {'sysctl': subprocess.CalledProcessError(1, 'sysctl'), 'memory_pressure': 'free percentage: 80%',
                'vm_stat': 'page size of 16384 bytes\nPages occupied by compressor: 10\n'}
        with self.darwin(outs):
            m = hg.read_machine()
        self.assertIsNone(m['ram_bytes'])
        self.assertIsNone(m['compressed_percent'])
        lim = hg.limits_for(hg.load_config(), m)
        why = hg.decide(m, 0, lim)
        self.assertIn('compressed memory reading not available', why)
        self.assertIn('heavy-job cap unknown (RAM reading not available)', why)

    def test_compare_unrounded_values(self):
        # M-15: 35.04% compressed is above a 35% limit, even though it rounds to 35.0.
        ram = 100 * 2**30
        pages = int(0.3504 * ram / 16384) + 1
        outs = {'sysctl': str(ram), 'memory_pressure': 'free percentage: 80%',
                'vm_stat': f'page size of 16384 bytes\nPages occupied by compressor: {pages}\n'}
        with self.darwin(outs):
            m = hg.read_machine()
        lim = hg.limits_for(hg.load_config(), m)
        self.assertTrue(any(r.startswith('compressed memory') for r in hg.decide(m, 0, lim)), m)

    def test_user_config_overrides(self):
        cfg = os.path.join(self.tmp, 'config.json')
        with open(cfg, 'w') as f:
            json.dump({'limits': {'max_heavy_jobs': 2}}, f)
        code, out = self.run_main('check', '--config', cfg, '--sessions', SESSIONS, '--machine', self.machine())
        self.assertEqual(code, 1)
        self.assertEqual(json.loads(out)['limits']['min_free_percent'], 25)  # default kept


if __name__ == '__main__':
    sys.dont_write_bytecode = True
    unittest.main(verbosity=1)
