#!/usr/bin/env python3
"""Run with python3 -I -B track-prompts.test.py; all fixtures are temporary."""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest
from unittest import mock


SCRIPT = Path(__file__).with_name('track-prompts.py')
sys.dont_write_bytecode = True
SPEC = importlib.util.spec_from_file_location('track_prompts', SCRIPT)
HELPER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(HELPER)


class TrackPromptsTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.ws = self.root / 'worktrees' / 'assigned' / 'run'
        self.ws.mkdir(parents=True)
        self.track = 'methodical-a'
        self.run = {'workspace': str(self.ws), 'pr': 42,
                    'reviewedRevision': 'a' * 40, 'tracks': [{'id': self.track}]}
        self.save_run()
        self.args = {'workspace': str(self.ws), 'track': self.track,
                     'write-only-in': str(self.ws / self.track), 'pr': '42',
                     'reviewed-revision': 'a' * 40}

    def save_run(self):
        (self.ws / 'run.json').write_text(json.dumps(self.run))

    def invoke(self, **changes):
        args = self.args | changes
        return subprocess.run([sys.executable, '-I', '-B', str(SCRIPT),
                               *[word for key, value in args.items()
                                 if value is not None
                                 for word in ('--' + key, value)]],
                              cwd=self.root, capture_output=True, text=True)

    def refused_without_writes(self, **changes):
        before = set(self.root.rglob('*'))
        result = self.invoke(**changes)
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertEqual(result.stdout, '')
        self.assertEqual(set(self.root.rglob('*')), before)
        return result

    def test_builtin_tracks_match_step_documentation(self):
        step = SCRIPT.parents[1] / 'references' / 'step.md'
        rows = step.read_text().splitlines()
        header = rows.index('| `track` | Section | Notes |')
        track_ids = set()
        for line in rows[header + 2:]:
            if not line.startswith('|'):
                break
            first_column = line.split('|')[1]
            first_column_ids = re.findall(r'`([^`]+)`', first_column)
            step_label = re.search(r'\(step `([^`]+)`\)', first_column)
            if step_label:
                first_column_ids.remove(step_label.group(1))
            track_ids.update(first_column_ids)
        documented = track_ids - {'custom-<id>', 'shared'}
        self.assertEqual(set(HELPER.BUILTIN_TRACKS), documented)

    def test_omitted_worktree_segment_creates_no_stray_parents(self):
        for track in ('methodical-a', 'security-a'):
            with self.subTest(track=track):
                self.run['tracks'] = [{'id': track}]
                self.save_run()
                wrong = self.root / 'worktrees' / 'run' / track
                self.refused_without_writes(track=track, **{'write-only-in': str(wrong)})
                self.assertFalse(wrong.parent.exists())
                self.assertFalse((self.ws / track).exists())

    def test_success_uses_returned_path_and_can_repeat(self):
        for _ in range(2):
            result = self.invoke()
            self.assertEqual(result.returncode, 0, result.stderr)
            track_dir = Path(result.stdout.rstrip('\n'))
            self.assertEqual(track_dir, self.ws / self.track)
            self.assertTrue((track_dir / 'prompts').is_dir())

    def track_output(self, action, directory, *names, content='step prompt', **changes):
        args = self.args | {'write-only-in': directory} | changes
        return subprocess.run([sys.executable, '-I', '-B', str(SCRIPT), action, *names,
                               *[word for key, value in args.items()
                                 if value is not None
                                 for word in ('--' + key, value)]],
                              cwd=self.root, input=content, capture_output=True, text=True)

    def test_nested_workspace_uses_one_absolute_path_for_all_actions(self):
        worktrees = self.root / 'worktrees'
        self.ws = worktrees / 'private' / 'checkout' / '.multi-track-review' / 'run'
        self.ws.mkdir(parents=True)
        self.run['workspace'] = self.args['workspace'] = str(self.ws)
        self.save_run()
        track_dir = self.ws / self.track
        for wrong_checkout in (worktrees / 'checkout', worktrees / 'private' / 'private' / 'checkout'):
            wrong = wrong_checkout / '.multi-track-review' / 'run' / self.track
            result = self.invoke(**{'write-only-in': str(wrong)})
            self.assertIn('write boundary differs from launch workspace/track', result.stderr)
            self.assertFalse(wrong.exists())
        self.assertFalse(track_dir.exists())

        result = self.invoke(**{'write-only-in': self.track})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(Path(result.stdout.strip()), track_dir)
        for action, names in (('prompt', ('prompts/review.txt',)),
                              ('write', ('incomplete.txt',)), ('scratch', ())):
            with self.subTest(action=action):
                result = self.track_output(action, self.track, *names)
                self.assertEqual(result.returncode, 0, result.stderr)
                target = Path(result.stdout.strip())
                self.assertTrue(target.is_relative_to(track_dir))
                self.assertTrue(target.exists())
        result = self.track_output('write', self.track, '../outside.txt')
        self.assertIn('relative file name', result.stderr)
        self.assertEqual(set(self.ws.iterdir()), {track_dir, self.ws / 'run.json'})

    def test_launch_boundary_rejects_a_valid_sibling_track(self):
        sibling = 'security-b'
        self.run['tracks'].append({'id': sibling})
        self.save_run()
        self.refused_without_writes(track=sibling, **{'write-only-in': None})
        self.refused_without_writes(track=sibling, **{'write-only-in': self.track})
        for track in (self.track, sibling):
            result = self.invoke(track=track, **{'write-only-in': track})
            self.assertEqual(result.returncode, 0, result.stderr)
        sibling_dir = self.ws / sibling
        record = sibling_dir / 'incomplete.txt'
        record.write_text('keep\n')
        for action, names in (('prompt', ('prompts/review.txt',)),
                              ('write', (record.name,)), ('scratch', ())):
            with self.subTest(action=action):
                before = set(self.ws.rglob('*'))
                result = self.track_output(action, self.track, *names, track=sibling)
                self.assertIn('write boundary differs from launch workspace/track', result.stderr)
                self.assertEqual(set(self.ws.rglob('*')), before)
                self.assertEqual(record.read_text(), 'keep\n')

    def assert_write_refused(self, directory, name, reason):
        before = set(self.root.rglob('*'))
        result = self.track_output('write', directory, name)
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertEqual(result.stdout, '')
        self.assertIn(reason, result.stderr)
        self.assertEqual(set(self.root.rglob('*')), before)

    def test_track_write_rejects_empty_directory(self):
        self.assert_write_refused('', 'incomplete.txt', 'absolute non-root path')

    def test_track_write_rejects_relative_directory(self):
        self.assert_write_refused('run/track', 'incomplete.txt', 'absolute non-root path')

    def test_track_actions_refuse_existing_directory_outside_assignment(self):
        self.assertEqual(self.invoke().returncode, 0)
        for action in ('write', 'prompt', 'scratch'):
            with self.subTest(action=action):
                before = set(self.root.rglob('*'))
                name = () if action == 'scratch' else (f'{action}.txt',)
                result = self.track_output(action, str(self.ws), *name)
                self.assertNotEqual(result.returncode, 0, result.stdout)
                self.assertIn('write boundary differs', result.stderr)
                self.assertEqual(set(self.root.rglob('*')), before)

    def test_track_write_checks_run_identity_and_membership(self):
        self.assertEqual(self.invoke().returncode, 0)
        unlisted_track = 'custom-unlisted'
        unlisted = self.ws / unlisted_track
        unlisted.mkdir()
        for directory, changes, reason in (
                (unlisted, {'track': unlisted_track}, 'track must appear exactly once'),
                (self.ws / self.track, {'pr': '43'},
                 'run.json: pr differs (expected length 2, received length 2)')):
            with self.subTest(changes=changes):
                result = self.track_output('write', directory, 'out.txt', **changes)
                self.assertNotEqual(result.returncode, 0, result.stdout)
                self.assertIn(reason, result.stderr)
                self.assertFalse((directory / 'out.txt').exists())

    def test_track_write_rejects_escaped_name(self):
        self.assertEqual(self.invoke().returncode, 0)
        for name in ('', '../outside.txt', str(self.root / 'outside.txt')):
            with self.subTest(name=name):
                self.assert_write_refused(str(self.ws / self.track), name, 'relative file name')

    def test_track_write_rejects_symlink_escape(self):
        self.assertEqual(self.invoke().returncode, 0)
        track_dir = self.ws / self.track
        outside = self.root / 'outside.txt'
        outside.write_text('keep\n')
        (track_dir / 'incomplete.txt').symlink_to(outside)
        (track_dir / 'aliased').symlink_to(self.root, target_is_directory=True)
        alias = self.root / 'track-alias'
        alias.symlink_to(track_dir, target_is_directory=True)
        for directory, name in ((track_dir, 'incomplete.txt'), (track_dir, 'aliased/outside.txt')):
            with self.subTest(directory=directory, name=name):
                self.assert_write_refused(str(directory), name, 'symlink')
        self.assert_write_refused(str(alias), 'review.json', 'write boundary differs')
        self.assertEqual(outside.read_text(), 'keep\n')

    def test_track_write_saves_prompt_and_failure_in_track(self):
        self.assertEqual(self.invoke().returncode, 0)
        track_dir = self.ws / self.track
        result = self.track_output('prompt', str(track_dir), 'prompts/review.txt')
        self.assertEqual(result.returncode, 0, result.stderr)
        prompt = track_dir / 'prompts' / 'review.txt'
        self.assertEqual(result.stdout, f'{prompt}\n')
        block = subprocess.check_output([str(SCRIPT.with_name('safety-block.sh'))])
        self.assertEqual(prompt.read_bytes(), b'step prompt\n' + block)
        for name in ('incomplete.txt', 'kept/review.json'):
            result = self.track_output('write', str(track_dir), name, content='track record\n')
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual((track_dir / name).read_text(), 'track record\n')
        self.assertFalse((self.root / 'review.txt').exists())
        self.assertFalse((self.root / 'incomplete.txt').exists())

    def test_track_scratch_stays_in_track(self):
        self.assertEqual(self.invoke().returncode, 0)
        track_dir = self.ws / self.track
        self.assertNotEqual(self.track_output('scratch', '').returncode, 0)
        result = self.track_output('scratch', str(track_dir))
        self.assertEqual(result.returncode, 0, result.stderr)
        scratch = Path(result.stdout.strip())
        self.assertEqual(scratch.parent, track_dir)
        self.assertTrue(scratch.is_dir())
        self.assertEqual(scratch.stat().st_mode & 0o777, 0o700)

    def test_prompt_does_not_overwrite_previous_launch(self):
        self.assertEqual(self.invoke().returncode, 0)
        track_dir = self.ws / self.track
        name = 'prompts/review.txt'
        result = self.track_output('prompt', str(track_dir), name)
        self.assertEqual(result.returncode, 0, result.stderr)
        original = (track_dir / name).read_bytes()
        result = self.track_output('prompt', str(track_dir), name, content='replacement')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((track_dir / name).read_bytes(), original)

    def test_invalid_launch_paths(self):
        for changes in ({'workspace': ''}, {'workspace': '/'}, {'workspace': '//'},
                        {'workspace': 'run'}, {'workspace': str(self.root / 'missing' / 'run')},
                        {'write-only-in': ''}, {'write-only-in': '/'},
                        {'write-only-in': str(self.ws)}, {'track': ''},
                        {'track': 'other-track'}, {'pr': '43'},
                        {'reviewed-revision': 'b' * 40}):
            with self.subTest(changes=changes):
                self.refused_without_writes(**changes)

    def test_unknown_builtin_in_run_is_refused_without_writes(self):
        track = 'methodical-unknown'
        self.run['tracks'] = [{'id': track}]
        self.save_run()
        result = self.refused_without_writes(track=track, **{'write-only-in': str(self.ws / track)})
        self.assertIn('invalid track id', result.stderr)

    def test_bare_custom_prefix_is_refused_without_writes(self):
        track = 'custom-'
        self.run['tracks'] = [{'id': track}]
        self.save_run()
        result = self.refused_without_writes(track=track, **{'write-only-in': str(self.ws / track)})
        self.assertIn('invalid track id', result.stderr)

    def test_retry_uses_only_the_recorded_directory(self):
        retry = self.track + '-retry'
        self.refused_without_writes(**{'write-only-in': retry})
        self.run['tracks'][0]['retryDir'] = retry
        self.save_run()
        self.refused_without_writes()
        result = self.invoke(**{'write-only-in': retry})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, f'{self.ws / retry}\n')
        result = self.track_output('prompt', retry, 'prompts/review.txt')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse((self.ws / self.track).exists())

    def test_retry_cannot_use_another_track_directory(self):
        retry = self.track + '-retry'
        self.run['tracks'][0]['retryDir'] = retry
        self.run['tracks'].append({'id': retry})
        self.save_run()
        self.refused_without_writes(**{'write-only-in': retry})

    def test_identity_mismatches_report_fields_and_lengths_without_values(self):
        cases = (
            ('workspace', str(self.root / 'expected-workspace'), self.args['workspace'], {}),
            ('pr', 84, '42', {'pr': '42'}),
            ('reviewedRevision', 'expected-revision-fixture', 'received-revision-fixture',
             {'reviewed-revision': 'received-revision-fixture'}),
        )
        for field, expected, received, changes in cases:
            with self.subTest(field=field):
                original = self.run[field]
                self.run[field] = expected
                self.save_run()
                result = self.refused_without_writes(**changes)
                expected_text = str(expected) if field == 'pr' else expected
                self.assertIn(
                    f'{field} differs (expected length {len(expected_text)}, '
                    f'received length {len(received)})',
                    result.stderr,
                )
                self.assertNotIn(str(expected), result.stderr)
                self.assertNotIn(received, result.stderr)
                self.run[field] = original
                self.save_run()
        (self.ws / 'run.json').unlink()
        self.refused_without_writes()

    def test_symlink_components(self):
        alias = self.root / 'alias'
        alias.symlink_to(self.ws, target_is_directory=True)
        self.refused_without_writes(workspace=str(alias),
                                    **{'write-only-in': str(alias / self.track)})
        track_dir = self.ws / self.track
        track_dir.symlink_to(self.root, target_is_directory=True)
        self.refused_without_writes()
        track_dir.unlink()
        track_dir.mkdir()
        (track_dir / 'prompts').symlink_to(self.root, target_is_directory=True)
        self.refused_without_writes()

    def test_non_directory_prompt_destination(self):
        track_dir = self.ws / self.track
        track_dir.mkdir()
        (track_dir / 'prompts').write_text('keep\n')
        self.refused_without_writes()
        self.assertEqual((track_dir / 'prompts').read_text(), 'keep\n')

    def test_run_symlink(self):
        run_file = self.ws / 'run.json'
        saved = self.root / 'saved-run.json'
        run_file.rename(saved)
        run_file.symlink_to(saved)
        self.refused_without_writes()

    def test_duplicate_track(self):
        self.run['tracks'] *= 2
        self.save_run()
        self.refused_without_writes()

    def test_branch_run_and_custom_track(self):
        for track in ('custom-review', 'custom-test--evidence-'):
            with self.subTest(track=track):
                self.run.update(pr=None, tracks=[{'id': track}])
                self.save_run()
                result = self.invoke(track=track, pr='null',
                                     **{'write-only-in': str(self.ws / track)})
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(result.stdout, f'{self.ws / track}\n')
                self.assertTrue((self.ws / track / 'prompts').is_dir())

    def setup_args(self):
        return argparse.Namespace(**{key.replace('-', '_'): value
                                     for key, value in self.args.items()})

    def test_parent_replacement_after_validation_keeps_mkdir_pinned(self):
        original_mkdir = os.mkdir
        pinned = self.root / 'pinned-assigned'
        original_identity = os.stat(self.ws)
        calls = []

        def mkdir(component, mode=0o777, *, dir_fd=None):
            # A deterministic, single-threaded fixture swap at the first write.
            self.assertTrue(load.called)
            self.assertIsNotNone(dir_fd)
            self.assertNotIn('/', component)
            if not calls:
                self.assertEqual(component, self.track)
                self.ws.parent.rename(pinned)
                original_mkdir(self.ws.parent)
                original_mkdir(self.ws)
                original_mkdir(self.ws / self.track)
                original_mkdir(self.ws / self.track / 'prompts')
                identity = os.fstat(dir_fd)
                self.assertEqual((identity.st_dev, identity.st_ino),
                                 (original_identity.st_dev, original_identity.st_ino))
            calls.append(component)
            return original_mkdir(component, mode, dir_fd=dir_fd)

        with mock.patch.object(HELPER.json, 'load', wraps=json.load) as load, \
                mock.patch.object(HELPER.os, 'mkdir', side_effect=mkdir):
            with self.assertRaisesRegex(ValueError, 'prompt directory changed during setup'):
                HELPER.setup(self.setup_args())
        self.assertEqual(calls, [self.track, 'prompts'])
        self.assertEqual(list((self.ws / self.track / 'prompts').iterdir()), [])
        self.assertTrue((pinned / 'run' / self.track / 'prompts').is_dir())

    def test_descriptors_close_on_success_and_failure(self):
        original_open = os.open
        for failure in ('none', 'validation', 'prompt-open'):
            with self.subTest(failure=failure):
                descriptors = []

                def opened(*args, **kwargs):
                    if failure == 'prompt-open' and args[0] == 'prompts':
                        raise OSError('fixture open failure')
                    fd = original_open(*args, **kwargs)
                    descriptors.append(fd)
                    return fd

                with mock.patch.object(HELPER.os, 'open', side_effect=opened):
                    if failure == 'validation':
                        with mock.patch.object(HELPER.json, 'load', side_effect=ValueError('fixture')):
                            with self.assertRaises(ValueError):
                                HELPER.setup(self.setup_args())
                    elif failure == 'prompt-open':
                        with self.assertRaises(OSError):
                            HELPER.setup(self.setup_args())
                    else:
                        HELPER.setup(self.setup_args())
                self.assertTrue(descriptors)
                for fd in descriptors:
                    with self.assertRaises(OSError):
                        os.fstat(fd)

    def test_run_must_be_regular_file(self):
        (self.ws / 'run.json').unlink()
        (self.ws / 'run.json').mkdir()
        self.refused_without_writes()


if __name__ == '__main__':
    unittest.main()
