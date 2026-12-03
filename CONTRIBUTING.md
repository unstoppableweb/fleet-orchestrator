# Contributing to fleet-orchestrator

Thank you for your interest. fleet-orchestrator is experimental early software, so its files can still change. Open an issue before a large change, so that we can agree on the design first.

## Where the files come from

Most files in this repository are exported from an internal setup that the maintainers use every day. When we accept your change, we can apply it again in that internal setup, and the next export brings it back here. Because of this:
- the merged text can differ a little from your pull request;
- an export can change a file that you also changed. We merge such changes by hand.

## Pull requests

- Keep each pull request to one change.
- Keep the text general. Do not add names of people, companies, private projects, machine paths, session ids or secrets. Use placeholders such as `<your-repo>`.
- Do not invent commands or flags. Check each `fleet` or `board` command against the CLI skills of fleet-rs and fleet-board, or against `--help`.
- Write a short commit subject in the imperative mood (this repository's style: at most 83 characters, with no period at the end). In the body, say why you made the change.
- Say in the pull request how you checked the change. For a script, say on which OS you ran it.
- A maintainer reviews every pull request before it merges.

## Security

Do not report security problems in public issues. See `SECURITY.md`.
