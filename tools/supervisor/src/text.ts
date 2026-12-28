// Text the supervisor writes: no mentions, no recognized credentials.

/**
 * Copied text (task titles, session titles, CLI errors) must never become a board mention:
 * a mention can add an identity to the board. A full-width at sign is never a mention.
 */
export const noMentions = (t: string) => t.replace(/@/g, "\uFF20");

// shortcut: common credential shapes only; add a pattern when a new token format appears.
// Token patterns start where no letter or digit comes before.
const SECRETS: RegExp[] = [
  /(?<![A-Za-z0-9])(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/y,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/y,
  /(?<![A-Za-z0-9])xox[abprs]-[A-Za-z0-9-]{10,}/y,
  /(?<![A-Za-z0-9])AKIA[0-9A-Z]{16}(?![A-Za-z0-9_])/y,
  /(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{35}/y,
  /(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{8,512}\.[A-Za-z0-9_-]{8,4096}\.[A-Za-z0-9_-]{4,}/y,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/y,
];
// A labelled value: token=abc…, GH_TOKEN=…, OPENAI_API_KEY: …, password: "a b c", {"api_key":"…"}.
// A name of up to 256 characters can contain a credential keyword. The abbreviation pwd matches on its own.
const LABEL = /(?:(?<![A-Za-z0-9_-])(?=[A-Za-z0-9_-]{0,251}?(?:token|password|passwd|secret|api[_-]?key|credential))[A-Za-z0-9_-]{1,256}|\bpwd)["']?/iy;
const DELIMITER = /[^\S\r\n\u2028\u2029]*[:=][^\S\r\n\u2028\u2029]*/y;
const JSON_COLON = /[ \t\r\n]*:[^\S\r\n\u2028\u2029]*/y;
const BARE_VALUE = /[^|\r\n\u2028\u2029]+/y;
const REDACTED = "[redacted]";
const TERMINAL_PUNCTUATION = /^[.,;:!?)}\]]+$/;
const BEARER = /\bbearer\s+([A-Za-z0-9._~+\/=-]{8,})/iy;
// An HTTP Basic credential after an Authorization label (a bare "basic" word is ordinary text).
const BASIC = /\bauthorization["']?\s*[:=]\s*["']?basic\s+([A-Za-z0-9+\/=]{4,})/iy;
const URL_USERINFO = /:\/\/[^\s/@?#"`<>|]+@/y;
const CANDIDATE = /(?<![A-Za-z0-9])[A-Za-z0-9_]|[:-]/g;

// Scan every bat_ prefix, including prefixes inside another match and joined tokens.
const BAT = /(?=(bat_(?:[a-z2-7]|\r?\n(?=[a-z2-7])){16,}))/dgi;

/** Longer text is never scanned: it is replaced whole by a fixed marker (never cut and then redacted). */
export const REDACT_MAX = 65_536;
export const TOO_LONG = "[text too long to redact]";

type Range = { start: number; end: number };

function quotedEnd(text: string, start: number): number {
  const quote = text[start];
  for (let pos = start + 1; pos < text.length; pos++) {
    if (text[pos] === quote) return pos + 1;
    if (/[\r\n\u2028\u2029]/.test(text[pos])) break;
    if (text[pos] === "\\" && (text[pos + 1] === quote || text[pos + 1] === "\\")) pos++;
  }
  return text.length;
}

/** Removes recognized credentials from copied text before it is written anywhere. */
export function redact(text: string): string {
  if (text.length > REDACT_MAX) return TOO_LONG;
  const ranges: Range[] = [];
  const detectors = [...SECRETS, BEARER, BASIC].map(pattern => ({ pattern, next: 0 }));
  let bareEnd = 0;
  for (const { index } of text.matchAll(CANDIDATE)) {
    for (const detector of detectors) {
      if (index < detector.next) continue;
      const { pattern } = detector;
      pattern.lastIndex = index;
      const match = pattern.exec(text);
      if (match) {
        detector.next = pattern.lastIndex;
        const value = match[1] ?? match[0];
        ranges.push({ start: pattern.lastIndex - value.length, end: pattern.lastIndex });
      }
    }
    if (text[index] === ":") {
      URL_USERINFO.lastIndex = index;
      if (URL_USERINFO.test(text)) {
        ranges.push({ start: index + 3, end: URL_USERINFO.lastIndex - 1 });
      }
      continue;
    }
    LABEL.lastIndex = index;
    if (!LABEL.test(text)) continue;
    DELIMITER.lastIndex = LABEL.lastIndex;
    let start = DELIMITER.test(text) ? DELIMITER.lastIndex : 0;
    if (!start) {
      if (text[index - 1] !== '"' || text[LABEL.lastIndex - 1] !== '"') continue;
      JSON_COLON.lastIndex = LABEL.lastIndex;
      if (!JSON_COLON.test(text)) continue;
      start = JSON_COLON.lastIndex;
    }
    if (text[start] === '"' || text[start] === "'" || text[start] === "`") {
      ranges.push({ start, end: quotedEnd(text, start) });
    } else if (start >= bareEnd) {
      BARE_VALUE.lastIndex = start;
      if (!BARE_VALUE.test(text)) continue;
      bareEnd = BARE_VALUE.lastIndex;
      const bare = text.slice(start, bareEnd);
      // A second pass sees a masked quoted value as bare. Keep its terminal punctuation.
      if (bare.startsWith(REDACTED) && TERMINAL_PUNCTUATION.test(bare.slice(REDACTED.length))) continue;
      ranges.push({ start, end: bareEnd });
    }
  }

  for (const { index, 1: value } of text.matchAll(BAT)) {
    ranges.push({ start: index, end: index + value.length });
  }

  if (!ranges.length) return text;
  ranges.sort((left, right) => left.start - right.start);
  let result = "";
  let cursor = 0;
  for (const { start, end } of ranges) {
    if (!result || start > cursor) result += text.slice(cursor, start) + REDACTED;
    cursor = Math.max(cursor, end);
  }
  return result + text.slice(cursor);
}

/** Redacts, then shortens: a cut never leaves a credential fragment too short to match. Over REDACT_MAX: the marker. */
export const clip = (t: string | undefined, n: number) => redact(t ?? "").slice(0, n);

/** All text the supervisor writes to the board goes through this. */
export const scrub = (t: string) => noMentions(redact(t));
