#!/usr/bin/env python3
"""Tests for github-repo.py, including a checkout with two GitHub remotes.

Run: python3 -I scripts/github-repo.test.py (no network; each case uses its own temp repo).
"""
import os
import subprocess
import sys
import tempfile
import unittest

SCRIPT = os.path.join(os.path.dirname(os.path.realpath(__file__)), "github-repo.py")
SSH_USER = "git"


def git(repo, *args):
    subprocess.run(["git", "-C", repo, *args], check=True, capture_output=True)


def run3(checkout, *args):
    r = subprocess.run([sys.executable, "-I", SCRIPT, "--checkout", checkout, *args],
                       capture_output=True, text=True)
    return r.returncode, r.stdout.strip(), r.stderr


def run(checkout, *args):
    return run3(checkout, *args)[:2]


class GithubRepo(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.repo = self.tmp.name
        git(self.repo, "init", "-q")

    def tearDown(self):
        self.tmp.cleanup()

    def two_remotes(self):
        # Mark the second remote as the default for GitHub CLI.
        git(self.repo, "remote", "add", "origin", "https://github.com/example-owner/sample-repo.git")
        git(self.repo, "remote", "add", "upstream", f"{SSH_USER}@github.com:example-fork/sample-repo.git")
        git(self.repo, "config", "remote.upstream.gh-resolved", "base")

    def test_two_remotes_without_repository_stop(self):
        self.two_remotes()
        code, out, err = run3(self.repo, "--target", "72")
        self.assertEqual((code, out), (2, ""))
        self.assertIn("pass --repository", err)

    def test_single_github_remote_not_origin_stops(self):
        git(self.repo, "remote", "add", "origin", "/some/local/mirror")
        git(self.repo, "remote", "add", "upstream", "https://github.com/example-owner/sample-repo.git")
        self.assertEqual(run(self.repo, "--target", "72")[0], 2)

    def test_single_github_origin_is_used(self):
        git(self.repo, "remote", "add", "origin", "https://github.com/example-owner/sample-repo.git")
        git(self.repo, "remote", "add", "mirror", "/some/local/mirror")
        self.assertEqual(run(self.repo, "--target", "72"), (0, "example-owner/sample-repo"))

    def test_pr_url_wins_over_origin(self):
        self.two_remotes()
        url = "https://github.com/example-fork/sample-repo/pull/72"
        self.assertEqual(run(self.repo, "--target", url), (0, "example-fork/sample-repo"))

    def test_explicit_repository_wins(self):
        self.two_remotes()
        self.assertEqual(run(self.repo, "--repository", "example-owner/sample-repo", "--target", "72"),
                         (0, "example-owner/sample-repo"))

    def test_explicit_and_url_disagree_stops(self):
        self.two_remotes()
        url = "https://github.com/example-fork/sample-repo/pull/72"
        self.assertEqual(run(self.repo, "--repository", "example-owner/sample-repo", "--target", url)[0], 2)

    def test_invalid_url_does_not_fall_back_to_origin(self):
        git(self.repo, "remote", "add", "origin", "https://github.com/example-owner/sample-repo.git")
        url = "https://github.com/example-owner/sample-repo/issues/72"
        self.assertEqual(run(self.repo, "--target", url), (2, ""))

    def test_ssh_origin_parses(self):
        git(self.repo, "remote", "add", "origin", f"ssh://{SSH_USER}@github.com/example-owner/another-repo.git")
        self.assertEqual(run(self.repo), (0, "example-owner/another-repo"))

    def test_no_github_origin_stops(self):
        git(self.repo, "remote", "add", "origin", "/some/local/mirror")
        self.assertEqual(run(self.repo, "--target", "72")[0], 2)

    def test_multiple_origin_urls_stop(self):
        git(self.repo, "remote", "add", "origin", "https://github.com/example-owner/sample-repo.git")
        git(self.repo, "config", "--add", "remote.origin.url", "https://github.com/example-fork/sample-repo.git")
        self.assertEqual(run(self.repo, "--target", "72"), (2, ""))

    def test_bad_explicit_name_stops(self):
        self.assertEqual(run(self.repo, "--repository", "not a repo")[0], 2)


if __name__ == "__main__":
    unittest.main()
