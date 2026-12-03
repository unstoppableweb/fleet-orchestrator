# runs/

**Scratch only. Never durable.** Only this README is in git.

The orchestrator may keep working copies here: drafts of briefs before they are sent, session ids, logs, raw review output, copies of screenshots. Git ignores everything in this folder except this file. Never force-add a file from it.

Anything that a successor needs goes **on the board task**, as a comment or an attachment, after the screening in `AGENTS.md` ("Screen before you post"). The orchestrator or lead that posts it reads all of it first. A file that holds a live security defect, reproduction or attack steps, a secret or personal data does not go on the board: the task gets a neutral reference, and the file goes to the sensitive-report channel in `SETUP.md`. This covers:
- plans and briefs;
- research reports and proof-read notes;
- test plans and their results;
- review reports and gate verdicts;
- decisions.

Durable rules and procedures belong in `AGENTS.md`, the skills and `docs/`.

Nothing here may be cited as the record of anything. Remove scratch files when no active session needs them.
