const links =
  /\b(?:https?|wss?|ftp|postgres(?:ql)?|mongodb(?:\+srv)?|redis|mysql):\/\/[^\s<>"']+/gi;
const privateLink =
  /[@?#]|:\/\/(?:localhost\b|(?:\d{1,3}\.){3}\d{1,3}\b|\[|[\w.-]+\.(?:ts\.net|local|localhost|lan|internal|home\.arpa)(?=[:/]|$))|:\/\/hooks\.|\/(?:webhooks?|share|shared_invite|invites?|join)\/[^/]/i;
// Links that grant access by themselves often carry the key as a long random path segment.
const keyInPath =
  /\/(?:(?=[\w~-]*\d)(?=[\w~-]*[a-z])(?=[\w~-]*[A-Z])[\w~-]{24,}|[\da-f]{32,}(?![\w-]))/;

// Prices are part of a game. Only mask amounts tied to someone's usage or finances.
const billingLabel =
  /\b(?:balance(?: due)?|amount due|(?:api|token|usage|model|total|monthly) costs?|invoice(?: total)?|billing(?: total)?|payments?|paid|charged|spend(?:ing)?|spent|payouts?|earnings|revenue|salary|income|deposits?|withdrawals?)\b(?:\s+(?:is|was|of))?[\s:=·]*/
    .source;
const amount = /\d(?:[\d,.\u00a0\u202f]*\d)?/.source;
const currency = /(?:US\$|\$US|[$€£]|USD|EUR|GBP)/.source;
const billedAmount = new RegExp(
  String.raw`(${billingLabel})[+-]?(?:${currency}\s?[+-]?${amount}|${amount}\s?${currency})`,
  "gi",
);

// Folder names can hold spaces. Read on past one only while the same path visibly continues, so the
// words after a finished path stay readable. The bound keeps the scan linear on long lines.
const spacedPath = (start: string, slash: string) =>
  new RegExp(
    String.raw`${start}(?:[^\s"'\x60<>\])},]|(?<![,;!?]) (?! )[^\r\n"'\x60<>|:*?,;\\/]{1,64}${slash})+`,
    "gi",
  );

/** The optional capture keeps an assignment's label readable. Match offsets are DOM UTF-16 offsets. */
const patterns = [
  // Private links (including the local OBS source), credentials in URLs and signed queries.
  links,
  /(?<![\p{L}\p{N}_.%+-])[\p{L}\p{N}_.%+-]+@[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*/gu,
  /\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g,
  /(?<![\da-f:])(?:(?:[\da-f]{1,4}:){7}[\da-f]{1,4}|(?:[\da-f]{1,4}:){0,6}[\da-f]{1,4}::[\da-f:.]*|::[\da-f][\da-f:.]*)(?:%[\w.-]+)?(?![\da-f:])/gi,
  /(?<=["'\x60])(?:\/(?!\/)|~[/\\]|[a-z]:[/\\]|\\\\)[^"'\x60\r\n]+/gi,
  /(?:\/Users|\/home|\b[a-z]:\\Users)[/\\][^/\\\r\n"'\x60]{1,128}[/\\][^\s"'\x60<>\])},]+/gi,
  /(?:\bfile:\/\/|~[/\\]|\b[a-z]:[/\\]|\\\\[\w.-]+\\|(?<![\w/:])\/(?=[^/\s]+\/))(?:\\ |[^\s"'\x60<>\])},])+/gi,
  spacedPath(String.raw`(?:\b[a-z]:\\|\\\\[\w.-]+\\)`, String.raw`\\`),
  spacedPath(String.raw`\b[a-z]:/(?!/)`, "/"),
  // Shared folders. A "//" comment has a space or no second slash, and a web host has a dot.
  /(?<![\w:/\\])\/\/(?:(?:[\w-]+\.)+(?:ts\.net|local|lan|internal|home\.arpa)|(?:\d{1,3}\.){3}\d{1,3}|[\w-]+)(?::\d+)?\/[^\s/"'\x60<>\])},][^\s"'\x60<>\])},]*/gi,
  /\b(?:smb|cifs|afp|nfs|ssh|sftp):\/\/[^\s<>"'\x60]+/gi,
  /(?<![\w.-])(?:[\w-]+\.)+ts\.net(?![\w-])(?::\d+)?(?:\/[^\s"'\x60<>\])},]*)?/gi,
  // Common provider and source control tokens, even without a label.
  /\b(?:sk[-_]|pk_(?:live|test)_|rk_(?:live|test)_|gl_sk_|gh[pousr]_|github_pat_|xox[baprs]-|glpat-|npm_|hf_|cog_)[\w+/-]+/gi,
  /\b(?:(?:AKIA|ASIA)[A-Z\d]{4,}|AIza[\w-]{4,})/g,
  /\b(?:READ|SUPERVISED|EDITS|AUTO|FULL)-[A-Z2-9]{8,}\b/g,
  /\beyJ[\w-]{4,}\.[\w.-]+/g,
  /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z]+ )?PRIVATE KEY-----|$)/g,
  /(\b(?:set-cookie|cookie|authorization)["']?\s*:\s*)[^\r\n]+/gi,
  /(\bBearer\s+)[\w.+/~=-]+/gi,
  /(\b[\w-]{0,64}(?:api[ _-]?key|access[ _-]?key(?:[ _-]?id)?|secret(?:[ _-]?key)?|auth|pass(?:word|wd|phrase)|token|pwd|session[ _-]?id|(?:pairing|device|sign[ -]?in|verification|one[ -]?time)[ _-]?code)["']?\s*[:=]\s*|--(?:api-key|token|password|secret)\s+)(?:"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|[^\s,;}\]]+)/gi,
  /(\b(?:(?:account|customer)[ _-]?(?:id|number|no)|routing[ _-]?number|card ending(?: in)?|cvv|cvc)\b\.?["']?\s*[:=#]?\s*["']?)[\w-]+/gi,
  /(\biban\b\s*[:=#]?\s*)[a-z]{2}\d{2}(?:[ -]?[a-z\d]{4}){1,7}(?:[ -]?[a-z\d]{1,3})?/gi,
  /\b\d(?:[ -]?\d){12,18}\b/g,
  billedAmount,
];

// Computer names come from the local connection catalog and can include a person's name. Tools
// print them in any letter case. This runs on every changed block, so compile each list once.
const labelPatterns = new WeakMap<readonly string[], RegExp | null>();
function labelPattern(labels: readonly string[]) {
  let pattern = labelPatterns.get(labels);
  if (pattern === undefined) {
    const names = labels
      .filter(Boolean)
      .toSorted((a, b) => b.length - a.length)
      .map((name) => name.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&"));
    pattern = names.length
      ? new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${names.join("|")})(?![\p{L}\p{N}])`, "giu")
      : null;
    labelPatterns.set(labels, pattern);
  }
  return pattern;
}

type Span = { start: number; end: number };

/**
 * `pieces` are where elements split the text on screen. A name alone in its own piece counts even
 * when the text runs on beside it, as in a row that reads "MidnightSWARM-1" but shows two labels.
 */
export function privateSpans(
  text: string,
  labels: readonly string[] = [],
  pieces: readonly Span[] = [],
): Span[] {
  if (!text) return [];
  const spans: Span[] = [];
  const names = labelPattern(labels);
  if (names) {
    for (const { start, end } of [{ start: 0, end: text.length }, ...pieces]) {
      for (const hit of text.slice(start, end).matchAll(names))
        spans.push({ start: start + hit.index, end: start + hit.index + hit[0].length });
    }
  }
  for (const pattern of patterns) {
    for (const hit of text.matchAll(pattern)) {
      if (pattern === links && !privateLink.test(hit[0]) && !keyInPath.test(hit[0])) continue;
      spans.push({ start: hit.index + (hit[1]?.length ?? 0), end: hit.index + hit[0].length });
    }
  }
  if (spans.length < 2) return spans;
  const merged: Span[] = [];
  for (const span of spans.sort((a, b) => a.start - b.start)) {
    const previous = merged.at(-1);
    if (previous && span.start <= previous.end) previous.end = Math.max(previous.end, span.end);
    else merged.push(span);
  }
  return merged;
}

export function redactBroadcastText(text: string, labels: readonly string[] = []): string {
  let cursor = 0;
  let result = "";
  for (const { start, end } of privateSpans(text, labels)) {
    result += text.slice(cursor, start) + "••••";
    cursor = end;
  }
  return result + text.slice(cursor);
}
