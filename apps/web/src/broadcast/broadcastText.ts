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

type Span = { start: number; end: number };

export function privateSpans(text: string, labels: readonly string[] = []): Span[] {
  if (!text) return [];
  const spans: Span[] = [];
  // Computer names come from the local connection catalog. They can include a
  // person's name. Match them literally, even when a label contains punctuation.
  for (const label of labels) {
    if (!label) continue;
    let index = text.indexOf(label);
    while (index >= 0) {
      spans.push({ start: index, end: index + label.length });
      index = text.indexOf(label, index + label.length);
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
