import type { WrappedEngine, WrappedFamily, WrappedGenre } from "@t3tools/contracts";

// The first match wins, so a kind that says more about a game comes before a broad one.
const GENRES: ReadonlyArray<readonly [WrappedGenre, RegExp]> = [
  ["cards", /\bcards?\b|\bdeck|\b[ct]cg\b/],
  ["rhythm", /\brhythm|\bmusic/],
  ["racing", /\brac(?:e|er|ers|ing)\b|\bkart|\bdriving\b/],
  ["sports", /\bsports?\b|\bsoccer|\bfootball|\bbasketball|\bgolf|\btennis|\bskat(?:e|ing)/],
  ["horror", /\bhorror/],
  ["platformer", /\bplatform/],
  ["puzzle", /\bpuzzl|\bmatch[- ]?3|\bsokoban/],
  ["party", /\bparty\b/],
  ["fighting", /\bfight|\bbrawl|\bduel|\bbeat[- ]?'?em/],
  ["shooter", /\bshoot|\bfps\b|\bbullet/],
  ["strategy", /\bstrateg|\btactic|\btower[- ]defen|\brts\b|\bmoba\b|\b4x\b|\bbattler/],
  ["roguelike", /\brogue/],
  ["rpg", /rpg\b|\brole[- ]?play/],
  ["simulation", /\bsim\b|\bsimulat|\btycoon|\bfarming|\bcity[- ]?build|\bmanagement/],
  ["adventure", /\badventur|\bmetroidvania|\bvisual novel|\bnarrative|\bexplor/],
  ["action", /\baction|\barcade|\bhack[- ]and[- ]slash|\bbattle royale|\brunner\b|\bsurvivor/],
];

/** The family of a saved design genre. Without one there is no answer, never a guess. */
export function wrappedGenreOf(genre: string | undefined): WrappedGenre | undefined {
  const text = genre?.trim().toLowerCase();
  if (!text) return undefined;
  return GENRES.find(([, pattern]) => pattern.test(text))?.[0] ?? "other";
}

/** Reads both a starter's engine id and the name someone typed. */
export function wrappedEngineOf(engine: string | null | undefined): WrappedEngine | undefined {
  const text = engine?.trim().toLowerCase();
  if (!text || text === "undecided" || text === "decide later") return undefined;
  if (/godot/.test(text)) return "godot";
  if (/unity/.test(text)) return "unity";
  if (/unreal|\bue ?[45]\b/.test(text)) return "unreal";
  if (/roblox/.test(text)) return "roblox";
  if (/\bweb\b|browser|\bhtml|\bthree(?:\.?js)?\b|phaser|babylon|playcanvas/.test(text))
    return "web";
  return "other";
}

const DRIVER_FAMILY: Readonly<Record<string, WrappedFamily>> = {
  claudeAgent: "claude",
  codex: "codex",
  antigravity: "gemini",
  cursor: "cursor",
  opencode: "opencode",
  kiro: "kiro",
  muse: "muse",
  pi: "pi",
  fx: "fx",
};

export function wrappedFamilyOf(driver: string | null, model: string): WrappedFamily {
  if (/claude/i.test(model)) return "claude";
  if (/gemini/i.test(model)) return "gemini";
  if (/gpt|codex/i.test(model)) return "codex";
  if (/grok/i.test(model)) return "cursor";
  if (/muse/i.test(model)) return "muse";
  return (driver !== null && DRIVER_FAMILY[driver]) || "other";
}

/** "Claude Opus 5.5" and "Gemini 3.8 Flash (High)" are "Opus 5.5" and "Gemini 3.8 Flash" here. */
export const wrappedModelName = (name: string) =>
  name
    .replace(/^Claude /u, "")
    .replace(/ \((?:Minimal|Low|Medium|High|Max)\)$/u, "")
    .replace(/^Gemini Neon$/u, "Gemini 4 Neon")
    .replace(
      /^(GPT-[\d.]+)((?:-[A-Z][a-z]+)+)$/u,
      (_, version: string, rest: string) => version + rest.replaceAll("-", " "),
    );
