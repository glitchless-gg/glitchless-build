import type { SpeechCustomWords } from "@t3tools/contracts";

// Speech models have not heard of these services, and write what the names sound like.
const NAMES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\btrip[\s-]?i\.?o\b/gi, "Tripo"],
  [/\b(?:11|eleven)[\s-]?(?:labs?|laughs?)\b/gi, "ElevenLabs"],
  [/\bnano[\s-]?banana\b/gi, "Nano Banana"],
];
const NAMED = /\b(?:Tripo|ElevenLabs|Nano Banana|Meshy|Suno|fal\.ai)\b/;

const FAL = "(?:foul|fol|fao|spal)";
// "Foul" is also a rule in sports games, so it needs the shape of a service in the sentence.
const FAL_USED = new RegExp(
  `\\b(us(?:e|ing)|on|with|from|via|through)\\s+(?:a\\s+)?${FAL}\\b(?=\\s*(?:[.,;:!?]|$)|\\s+(?:and|or|to|for|if|instead|again|right|now|i|we|you|it|credits?|models?|api)\\b)`,
  "gi",
);
const FAL_PAID = new RegExp(`\\b((?:spend(?:ing)?|credits)\\s+(?:\\w+\\s+)?on)\\s+${FAL}\\b`, "gi");

/** Restores the names of asset services in dictated text. The person's own dictionary wins. */
export function restoreServiceNames(text: string, words: SpeechCustomWords): string {
  const own = new Set(
    words.flatMap(({ term, aliases }) => [term, ...aliases].map((word) => word.toLowerCase())),
  );
  if ([...own].some((word) => new RegExp(`^${FAL}$`).test(word))) own.add("fal");
  let result = text;
  for (const [heard, name] of NAMES)
    result = result.replace(heard, (match) => (own.has(match.toLowerCase()) ? match : name));
  if (own.has("fal")) return result;
  result = result.replace(FAL_PAID, "$1 fal");
  if (!NAMED.test(result)) return result;
  return result.replace(/\bunfoul\b/gi, "on fal").replace(FAL_USED, "$1 fal");
}
