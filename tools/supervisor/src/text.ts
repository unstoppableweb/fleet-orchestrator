// Text the supervisor writes: no mentions, no recognized credentials.

/**
 * Copied text (task titles, session titles, CLI errors) must never become a board mention:
 * a mention can add an identity to the board. A full-width at sign is never a mention.
 */
export const noMentions = (t: string) => t.replace(/@/g, "\uFF20");

// shortcut: common credential shapes only; add a pattern when a new token format appears.
const SECRETS: RegExp[] = [
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g,
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  // A native board agent token: bat_ and 52 base32 characters, any case. No word boundary: it can follow
  // a letter or digit. A shorter run (a clipped token) and a run wrapped across a line break are redacted too.
  /bat_(?:[a-z2-7]|\r?\n(?=[a-z2-7])){16,}/gi,
];
// A labelled value: token=abc…, GH_TOKEN=…, OPENAI_API_KEY: …, password: "a b c", {"api_key":"…"}.
// The label may be part of a longer name (env variables) and may end with a quote (JSON keys).
const LABELLED = /(?<![A-Za-z0-9])([A-Za-z0-9_-]*(?:token|password|passwd|secret|api[_-]?key|credential)[A-Za-z0-9_-]*)(["']?)(\s*[:=]\s*)("(?:[^"\\]|\\.){4,}"|'(?:[^'\\]|\\.){4,}'|[^\s"',;}]{8,})/gi; // quoted values may hold escaped quotes
const BEARER = /\b(bearer\s+)([A-Za-z0-9._~+\/=-]{8,})/gi;

/** Removes recognized credentials from copied text before it is written anywhere. */
export function redact(t: string): string {
  let out = t;
  for (const re of SECRETS) out = out.replace(re, "[redacted]");
  return out.replace(LABELLED, (_m, label, q, sep) => `${label}${q}${sep}[redacted]`).replace(BEARER, (_m, b) => `${b}[redacted]`);
}

/** Redacts, then shortens: a cut never leaves a credential fragment too short to match. */
export const clip = (t: string | undefined, n: number) => redact(t ?? "").slice(0, n);

/** All text the supervisor writes to the board goes through this. */
export const scrub = (t: string) => noMentions(redact(t));
