# How this repository is kept current

This repository is a reference. It is exported from a working setup that the maintainers use every day. It is not the place where that work happens.

## What gets published

- The maintainers publish noteworthy changes from time to time, in batches.
- A change is noteworthy when it helps a reader of this repository: a new or changed rule, skill, template, script or lesson that applies to other setups.
- Changes that apply only to one team, one machine or one project stay out.
- There is no fixed schedule, and no promise of one.

## How a batch is checked

Every batch passes these steps before it is published:

1. The changed files are written again in general terms: roles instead of people, placeholders instead of real values.
2. A pattern scan looks for names, ids, local paths, dates and similar details. Any hit stops the batch until it is fixed.
3. A secret scanner checks the exported tree.
4. A reviewer reads the whole exported tree for details that a pattern cannot find.
5. A maintainer reviews the batch and confirms it before it is published.
6. **Release gate.** A batch is not published until a maintainer, signed out (no privileged access), has opened every outside link in it and seen the expected page: the fleet-rs and fleet-board repositories and their README and skill links (in `README.md`, `GETTING-STARTED.md`, `docs/board-guide.md` and `docs/fleet-overview.md`), and the private vulnerability report page in `SECURITY.md`. A link that does not open blocks the release: fix it or remove it, and never replace it with a private link.
7. The publisher confirms the license holder and year, the rights to the logo, and the attribution of outside sources, before each release.

The batch then arrives here as one change, from the maintainers. Limits that a batch does not fix are listed in [known-limitations.md](known-limitations.md).

## History

This repository has no history of the internal work. Its history starts with the export. A commit here describes what changed in general words. It does not point to internal tasks or discussions.

## Contributions

Contributions are welcome through pull requests. See [CONTRIBUTING.md](../CONTRIBUTING.md).

- A maintainer reviews each pull request.
- An accepted change can also be applied to the internal setup, so that the next batch keeps it.
- Because of this, the published text can differ a little from your pull request, and a later batch can change a file that you also changed.

## If you find a problem

If you find a private detail or a secret in this repository, do not open a public issue. Follow [SECURITY.md](../SECURITY.md).
