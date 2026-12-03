# disk-usage

Measure where disk space goes, and check free space against your limits.
Agents that build in many worktrees fill a disk fast: build output, dependencies and caches grow in each worktree.

- `check.py`: one fast free-space check for one disk. Use it before each heavy start.
- `scan.py` (or `scan.sh`): a bounded metadata scan of folders you name. It writes three reports from one scan.
- `manifest.py`, `compare_manifests.py`: export the files of a scan and compare two scans.

## Requirements

- Python 3.9 or later. Standard library only.
- macOS or Linux. The scanner needs POSIX directory file descriptors and `O_NOFOLLOW`. It does not run on Windows.
- `check.py` uses `os.statvfs`. It works on macOS and Linux.
- Linux and macOS both work for scans. Some notes are macOS-only: APFS clones, snapshots and purgeable space make physical bytes inexact.

## Safety

- **The tools never delete anything.** They contain no cleanup command. They do not suggest what to delete.
- Scans read metadata only (`lstat`, `statvfs`) under the roots. They never open the contents of scanned files and never send data over a network. (The scan reads its own script files to record their hashes.)
- Scans never follow directory symlinks under a root, also not in the parent folders of a root. The `check.py` path is used as given; use a real path for it.
- A scan creates only its new output folder, with mode 0700, and its report files with mode 0600 (new files only, no link followed).
  An output folder that exists is refused. `safeio.py` walks the output path one component at a time from `/` with folder descriptors:
  it creates a missing parent (mode 0700) only after the folder above it passed, and it refuses a link, except a link that root owns
  and that is not the last component (such as `/tmp` on macOS). Each component must be yours or root's and not writable by others (unless sticky).
  The reports are written through the descriptor of the new folder, so a later rename or link at that path is never followed.
  Limit: a process that runs as you can still change a folder between two checks; the checks stop links and files of other users.
- Reports contain your scanned paths and the full command line, including `--exclude` patterns. The scan prints a warning about this.
  Keep reports local and private. Git ignores `reports/`.

## Free-space check

```sh
python3 -I check.py                    # uses check.path from the config
python3 -I check.py --path /some/disk/path
```

It prints one JSON line. Exit 0 = OK, 1 = WARN (below `warn_free_percent`), 2 = STOP (below `stop_free_percent`: start no new builds).
It uses the space available to your user (`f_bavail`), as a percent of the disk.
It compares the exact percent with the limits. The output rounds the percent to one decimal place for display only.

## Scan

```sh
sh scan.sh --root "$HOME/.fleet/worktrees" --max-depth 8 --report-depth 3 \
  --max-entries 100000 --max-seconds 30 --top 50 --exclude .git
python3 -I scan.py --help
```

Name every root. There is no default home scan. Use a new output folder for each scan (the default is a new folder under `reports/`).
The command prints the output path and totals as JSON. It does not open a browser.

| Option | Meaning | Default |
| --- | --- | --- |
| `--root PATH` | A file or folder to scan. Repeat for disjoint roots. | Required |
| `--output PATH` | A new report folder. A folder that exists fails. | A new folder under `reports/` |
| `--max-depth N` | Stop at depth N. The root has depth 0. Maximum 128. | 12 |
| `--report-depth N` | Folders shown in the HTML, through depth N. Does not limit the scan. | 3 |
| `--max-entries N` | Stop after N entries across all roots. | 100000 |
| `--max-seconds N` | Stop after N seconds, at the next metadata call. | 30 |
| `--exclude GLOB` | Skip matching absolute paths or basenames. Repeat as needed. | None |
| `--top N` | Folders and files per byte measure in the HTML. Maximum 1000. | 50 |
| `--cross-device` | Allow the scan onto another device. | Off |
| `--config PATH` | Config file. | See Configuration |

Notes:
- Roots must not overlap. The output folder is always excluded.
- A root path with a symlink in a parent folder is refused. Use the physical path (on macOS, `/private/tmp`, not `/tmp`).
- Glob matching is case-sensitive, and `*` can match `/`. A basename pattern such as `target` excludes that name at any depth.

### Reports

Each scan writes `report.json` (all entries, schema version 1), `report.md` (for agents) and `report.html` (a self-contained page with no network requests).

- **Allocated bytes** = `st_blocks * 512`. **Apparent bytes** = `st_size`. Sparse files have large apparent and small allocated sizes.
- Each `(device, inode)` counts once. The first path seen gets the bytes. Other hard links count zero and carry a duplicate flag.
- Folder totals include their contents. Do not add a parent row and a child row.
- Category totals do not overlap. Each entry has one category.
- Volume rows come from `statvfs`. Do not add volume rows: roots can share a device. For a root that is a single file, the row shows the volume of its parent folder; on Linux a bind-mounted file can differ.
- **Partial** means the totals are lower bounds. Limits, exclusions, device boundaries and errors cause it. Check `totals.partial`, `errors` and the root status.
- A scan returns exit 0 also when it is partial. Bad arguments return exit 2.
- The scan is a live observation, not a snapshot. Files can change during the scan.
- "Hotspots" are folders with no child above 80% of their bytes.

## Categories

Categories label each entry by its path. They help you see what kind of data uses the space. They never mean "safe to delete".
The default rules, in order (first match wins):

| Category | Rule |
|---|---|
| `target-dirs` | a path component named `target` |
| `node_modules` | a path component named `node_modules` |
| `git-metadata` | a path component named `.git` |
| `worktrees` | under `~/.fleet/worktrees` (fleet's default; change it if you use another data root) |
| `caches` | under `~/.cache`, `~/Library/Caches`, `~/.cargo/registry`, `~/.npm` |
| `temp` | under `/private/tmp`, `/tmp`, `/var/tmp` |
| `other` | everything else (`other_category`) |

A rule has `parts` (path component names, at any depth) or `paths` (absolute prefixes; `~` is expanded; a trailing `*` matches any prefix).

## Configuration

1. `--config PATH`, if you give it. A missing file is an error.
2. Else `$DISK_USAGE_CONFIG`, if set. A missing file is an error.
3. Else `config.json` next to the scripts, if it exists. Git ignores it.
4. The tools always load `config.example.json` first. Keys in your file replace its keys, one level deep. A `categories` list replaces the whole list.

| Key | Default | Meaning |
|---|---|---|
| `categories` | see above | Category rules |
| `other_category` | `other` | Name for entries that match no rule |
| `check.path` | `~` | A folder on the disk that holds your worktrees and build output |
| `check.warn_free_percent` | 20 | WARN below this free % |
| `check.stop_free_percent` | 10 | STOP below this free % |
| `reports_dir` | `reports` | Default parent of new scan folders, relative to the scripts |

The limits match the machine-limits step in GETTING-STARTED.md. Change them to your user's numbers.

## Compare two scans

These commands read existing scans (RUN-A, then a later RUN-B). They do not scan again.

```sh
python3 -I manifest.py reports/RUN-A/report.json --output reports/RUN-A/manifest.jsonl
python3 -I manifest.py reports/RUN-B/report.json --output reports/RUN-B/manifest.jsonl
python3 -I compare_manifests.py reports/RUN-A/manifest.jsonl reports/RUN-B/manifest.jsonl \
  --output reports/RUN-B/compare-with-RUN-A.jsonl
```

Do not use a shell redirect (`>`): the shell truncates or creates the file before the tool checks anything.
`--output` creates a NEW file (mode 0600) in an existing private folder of yours (mode 0700; each scan folder is one).
It refuses an existing file or link, and it writes nothing until it has read and checked every input.
The tools open each input without following a link and refuse a file that is not a regular file. Without `--output`, they print to stdout.

Use scans of the same roots. Each old path is `same`, `updated`, `old_newer`, `metadata_conflict` or `old_only`, by size and modification time.
`metadata_conflict` means the same modification time with another size: neither file is known to be newer.
It does not compare contents. A path missing from a partial scan does not prove that the file is gone.
Each manifest can have at most one million rows.

## How the orchestrator uses it

1. Before each heavy start (a build, a full test run), it runs `check.py`. On STOP it starts no new builds and asks your user what to clean up.
2. On WARN, or when space drops fast, it has a delegate run a bounded `scan.py` over the worktree folder and read `report.md`.
3. It proposes clean-ups to your user with evidence (path, size, which worktree, whether a session still uses it).
   Removal goes through fleet (`fleet wt rm` for a finished worktree) or your user, never through these tools.

## Self-test

```sh
python3 -I test_disk_usage.py
```

It builds a small synthetic tree in a new temp folder under `/tmp` (sparse file, hard link, symlinks, unusual names, a denied folder),
scans only that tree, and deletes only that temp folder at the end, after a containment check.
