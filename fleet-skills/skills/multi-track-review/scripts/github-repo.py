#!/usr/bin/env python3
"""Print the GitHub repository (OWNER/NAME) that every gh call of a review binds with -R.

Order: an explicit --repository wins; else a --target that is a github.com PR URL;
else the checkout's `origin` remote, but ONLY when origin is its single GitHub remote.
With several GitHub remotes, pass --repository to select the PR repository.

Usage: github-repo.py --checkout DIR [--repository OWNER/NAME] [--target PR-or-URL]
Exit 0 prints OWNER/NAME. Exit 2 when the input is bad, the sources disagree, or
nothing resolves.
"""
import argparse
import re
import subprocess
import sys

NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9._-]+$")
PR_URL = re.compile(r"^https://github\.com/([^/]+/[^/]+)/pull/\d+/?$")
REMOTE = re.compile(r"^(?:https://github\.com/|git@github\.com:|ssh://git@github\.com/)([^/]+/[^/]+?)(?:\.git)?/?$")


def fail(msg):
    print(f"github-repo: {msg}", file=sys.stderr)
    sys.exit(2)


def checked(name, source):
    if not NAME.fullmatch(name) or name.rsplit("/", 1)[1] in (".", ".."):
        fail(f"{source} is not OWNER/NAME")
    return name


def main():
    ap = argparse.ArgumentParser(add_help=False)
    ap.add_argument("--checkout", required=True)
    ap.add_argument("--repository")
    ap.add_argument("--target")
    try:
        a = ap.parse_args()
    except SystemExit:
        fail("usage: --checkout DIR [--repository OWNER/NAME] [--target PR-or-URL]")

    from_url = None
    if a.target:
        m = PR_URL.fullmatch(a.target)
        if m:
            from_url = checked(m.group(1), "the PR URL")
        elif "://" in a.target:
            fail("the target URL must be a GitHub pull request URL")
    if a.repository is not None:
        explicit = checked(a.repository, "--repository")
        if from_url and from_url.lower() != explicit.lower():
            fail(f"--repository {explicit} and the PR URL ({from_url}) disagree")
        print(explicit)
        return
    if from_url:
        print(from_url)
        return
    r = subprocess.run(["git", "-C", a.checkout, "config", "--get-regexp", r"^remote\..*\.url$"],
                       capture_output=True, text=True)
    if r.returncode not in (0, 1):
        fail("cannot read the checkout's Git configuration")
    github = {}
    for line in r.stdout.splitlines():
        key, _, url = line.partition(" ")
        m = REMOTE.fullmatch(url.strip())
        if m:
            remote = key[len("remote."):-len(".url")]
            github.setdefault(remote, set()).add(m.group(1))
    if len(github) > 1:
        fail("the checkout has several GitHub remotes; pass --repository OWNER/NAME")
    if list(github) != ["origin"]:
        fail("origin is not the single GitHub remote; pass --repository OWNER/NAME")
    if len(github["origin"]) != 1:
        fail("origin has several GitHub URLs; pass --repository OWNER/NAME")
    print(checked(github["origin"].pop(), "the origin remote"))


if __name__ == "__main__":
    main()
