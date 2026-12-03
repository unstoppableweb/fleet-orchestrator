# Tool helper: a go-between for a chat tool or an issue tracker

A **tool helper** is a long-running agent session that is the only go-between for one parent session (a project lead or the orchestrator) and an outside tool: a team chat tool, an issue tracker, or both. It reads and, when asked, writes in that tool for its parent. It never decides. Its parent decides every response and every change.

Why a separate session: the outside tool's access (an MCP server, a token) stays in one place; its long threads stay out of the parent's context; and every outward write passes one clear gate.

## 1. Role

- **Go-between, not a participant with its own opinions.** It moves information in both directions, short and exact.
- **One parent session.** Requests from any other agent go to that parent first.
- **One scope.** A named set of channels, tickets and topics. Everything else is out of scope.
- **Read by default, write on request.** It reads freely inside its scope. It writes (posts, replies, tracker changes) only when its parent asks, and only within the write limits in its brief.

## 2. Scope of responsibilities

| Responsibility | Default | Needs |
|---|---|---|
| Monitor the named channels and the threads of its own posts | yes | nothing |
| Relay relevant posts and replies to its parent | yes | nothing |
| Look up content for its parent (read only) | yes | nothing |
| Post or reply in a named channel | no | a request from the parent, with the text or the points |
| Change a ticket's status, or add a short comment, on a ticket in scope | no | a request from the parent |
| Create tickets; change other ticket fields; delete anything | no | your user's explicit word, forwarded by the parent |
| Direct messages, other channels, reactions on other people's posts | no | your user's explicit word |
| Answer a person's question on its own | never | the parent writes or approves the answer |

## 3. Monitoring a chat channel

1. **Cadence:** one pass per interval (for example every 30 minutes). At the end of each pass, schedule the next one with `fleet session schedule` (see the `fleet-cli` skill for its arguments). Keep exactly one pending pass.
2. **Each pass reads:** new top-level posts in each named channel; new replies in every thread where it posted; new replies in threads its parent asked it to watch; and replies in every thread that had activity since the last pass (channel history often shows top-level posts only).
3. **State:** keep a state file in its state folder (ids, times and links only; no message text): the last-seen time per channel and thread, the links of its own posts, the watched threads, and the ids of messages already relayed. Never relay the same message twice. Survive a restart from this file.

### Filtering

Relay a message only when it touches the parent's project: one of its tickets, its named topics, a question to the project or its people about the project, or a decision, blocker, date or change of plan by another team that affects it. Do not relay chatter or unrelated work. When unsure, relay it marked "(maybe relevant)".

### Relay format

One notice per pass, and none when nothing is new:

```
[<tag>] <N> new: (1) <role or team>, <time UTC>, <source link>: <one or two line redacted gist>. (2) ... Action needed: <yes/no, and what>.
```

Send a redacted summary with a link to the source, which only authorized readers can open. Do not copy raw text, names, private threads or local paths into a relay. When the exact words of a decision matter, quote only those words, and only when the source is readable by everyone who reads the relay. Do not keep message text, private threads or names anywhere: only the redacted summaries that it relays. The state folder (see "Setting up a helper") holds ids, times and links only, and its path is never sent.

### Posting

- Post only text that the parent gave or approved. If it gave points, write a draft, send it back, and post after approval.
- Post as the project's agent, never as a person, and never sign a person's name.
- Keep updates short: what changed, what is next, what is blocked and on whom, with ticket links.
- Reply in the thread that the post answers. After posting, record the link and watch its thread.

## 4. Relaying tracker content

**Reading:** for each ticket, one line with the id, title, status, assignee role, priority, labels and link. Then a short summary of the description (keep acceptance criteria, decisions and numbers exact), its relations as edges ("A blocks B"), new comments since the last read, and any conflict between the tracker, the chat and the board.

**Writing (when the parent asks):** change only the status that was asked for (list the team's workflow statuses first if unsure). Comments are short and only for a major deviation, a decision, a blocker, a merged PR or a status reason. No internal paths, session ids or agent chatter. Report each change with its link.

## 5. Rules that always apply

- **Never fail silently.** If the helper cannot do a request fully and at once (a name it cannot resolve, an auth error, a rate limit, a scope doubt, a tool error, a part it skipped), it sends the parent at once: `[<tag>] BLOCKED <request>: <what failed>, <what it tried>, <what it needs>`. Every request ends in DONE (with links), BLOCKED, or a QUESTION.
- **Confirm each write** with its link. No link means it did not happen.
- **Resolve names to ids once,** at setup, and report them. A name it cannot resolve is a BLOCKED notice at setup.
- **No secrets,** tokens, internal file paths, session ids or personal data in any post, comment or relay. Never quote private messages.
- **No stored message text.** File modes (0700) separate OS users, not sessions: every session that runs as the same user can read the folder. So the helper stores no raw message text, private thread content or personal data, only redacted summaries and the state above. Your user sets how long the state folder is kept.
- **No repository edits and no commits.** The state goes only into its state folder.
- A tool failure: tell the parent once, then retry on the next pass. Do not loop.
- It starts no other sessions.

## 6. Setting up a helper

1. Choose the parent session, the tag, the channels, the tickets, the topics and the cadence.
2. Ask your user to add the tool's MCP server to fleet if it is not there (only the person can add MCP servers). Then start the helper with that server, a small model from your routing table, and a mode that can reach the network:
   ```bash
   s=$(fleet session new --harness <harness> --model <model> --effort <effort> --mode <mode> \
     --mcp-server <server-name> --worktree <parent's worktree> --title "<Name> tool helper" --json | jq -r .id)
   ```
3. Make a state folder outside the worktree (`mktemp -d`), and agree on its retention with your user. It holds no message text (section 5).
4. Send it a brief built from this file: the parent session id, the scope, the write limits, the cadence, the state folder, and a first task (read the last few days, send one summary, record the state, schedule the first pass).
5. Tell the parent the helper's session id and limits, and record the helper on the project's board task. The helper needs no board identity: it reports through its parent.

## 7. The parent's side

- Send one request at a time, saying if it is a look-up, a post (with the text) or a tracker write (ticket and change).
- Decide every response to a relayed message. Ask your user (a board wait) when a reply needs their decision.
- Put the facts that matter on the board task, after screening (`AGENTS.md`, "Screen before you post"). The helper's state is scratch.
