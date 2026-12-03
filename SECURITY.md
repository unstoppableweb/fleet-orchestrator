# Security policy

fleet-orchestrator is [experimental](README.md). It has no supported releases. We handle security reports on a best-effort basis, and any fix lands on `main`.

## Report a vulnerability

Do not open a public issue, pull request or discussion for a security problem.

Report it privately with GitHub's private vulnerability reporting: open the repository's **Security** tab and click **Report a vulnerability** (or go to `https://github.com/unstoppableweb/fleet-orchestrator/security/advisories/new`).

If the **Report a vulnerability** button is not there, open a public issue that asks for a private contact. Put no details of the problem in that issue. Never send sensitive details to a public issue.

Include:
- what the problem is and what an attacker can do with it;
- the steps to reproduce it, with the commit, the OS and its version;
- any logs or output that show it. Remove tokens, passwords and other secrets first.

We try to answer, but we cannot promise a time, a fix or an advisory. If we publish an advisory, we credit you only if you ask us to.

## Scope

This repository holds instructions, skills, templates and small tools. These are in scope:
- a tool or script here that deletes, overwrites or sends data outside what it says it does;
- a tool or script here that sends a signal to a process that it did not start;
- an instruction or template here that tells an agent to expose secrets or to bypass a permission check.

Problems in fleet-rs or fleet-board themselves belong to those projects. Report them through their own security policies.
