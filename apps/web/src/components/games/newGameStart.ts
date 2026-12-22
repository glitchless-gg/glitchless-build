import type { GameEngine, ModelSelection, GlitchlessCrew } from "@t3tools/contracts";
import { newGameUsage } from "./gameUsage";

export type GameLineup = {
  lead?: ModelSelection;
  crew?: GlitchlessCrew;
};

export type NewGameStart = GameLineup & {
  idea: string;
  engine: GameEngine;
  mode: "guided" | "prompt";
};

const engines: ReadonlyArray<[GameEngine, RegExp]> = [
  ["web", /\b(?:browser|three\.?js|webgl|html5|phaser|web game)\b/i],
  ["godot", /\bgodot\b/i],
  ["roblox", /\broblox(?: studio)?\b(?![- ](?:style|like)\b)/i],
  ["unity", /\bunity(?:3d)?\b/i],
  ["unreal", /\b(?:unreal(?: engine)?|ue[45])\b(?![- ](?:style|like)\b)/i],
];

export function suggestedEngine(idea: string): GameEngine {
  return engines.find(([, pattern]) => pattern.test(idea))?.[0] ?? "web";
}

// The suggestion becomes a folder and a README heading. Check the original text before
// splitting on punctuation, which can turn a path, email or phone number into ordinary words.
function hasPrivateReference(text: string) {
  const normalized = text.normalize("NFKC");
  return (
    /@|\\|\/\S|\bwww\.|\.(?!js\b)[a-z]{2,63}\b/iu.test(normalized) ||
    /(?:\p{Nd}[\s().‐–-]*){6}\p{Nd}/u.test(normalized)
  );
}

function explicitGameName(title: string) {
  const name = title.trim();
  if (name.length > 60 || /[\p{Cc}\p{Bidi_Control}<>[\]]/u.test(name)) return "";
  return /[\p{L}\p{N}]/u.test(name) && !hasPrivateReference(name) ? name : "";
}

// An empty suggestion lets the dialog use its localized fallback. Manual names bypass this.
export function suggestedGameName(idea: string) {
  const text = idea.trim();
  const marker =
    /(?:^|\s)(?:(call|name) (?:it|this game)|called|named|titled|llamad[ao])(?:\s*[:：]\s*|\s+)/iu.exec(
      text,
    );
  const prefix = marker ? text.slice(0, marker.index).trim() : text;
  if (marker && /(?:\bnot|\bnever|n['’]t)\s*$/i.test(prefix)) return "";

  // "A game about a frog named Sam" names the frog. Keep the subject for the fallback.
  const subjectBeforeName = prefix
    .replace(/[,;:.!?…]+$/u, "")
    .replace(
      /\s+(?:in|using|for|with)\s+(?:godot|unity|unreal(?: engine)?|roblox(?: studio)?|the browser)(?:\s+\d+(?:\.\d+)*)?$/iu,
      "",
    );
  const namesGame =
    marker &&
    (marker[1] ||
      !prefix ||
      /\b(?:game|racer|platformer|runner|shooter|project|adventure|simulator|puzzle|pinball|rpg|fps|roguelike|juego)$/iu.test(
        subjectBeforeName,
      ));
  const candidate = namesGame ? text.slice(marker.index + marker[0].length) : text;
  const quoted =
    /^(?:"([^"]+)"|“([^”]+)”|'(.+?)'(?!\p{L})|‘(.+?)’(?!\p{L})|「([^」]+)」|«([^»]+)»)/u.exec(
      candidate,
    );
  const title = quoted?.slice(1).find(Boolean);
  if (title) return explicitGameName(title);

  if (/^["“'‘「«]/u.test(candidate) || hasPrivateReference(text)) return "";
  if (namesGame) {
    // Preserve prepositions in titles like "Lost in Space" while dropping an engine hint.
    const name = candidate.split(
      /[,.!?;\n]|\s+(?:in (?:godot|unity|unreal|roblox|the browser)|using|with|where|that|and make)\b/iu,
    )[0]!;
    return name.split(/\s+/).length <= 7 ? explicitGameName(name) : "";
  }
  const subject = prefix
    // Only discard speech fillers before a request. "All Right Racing" is a valid title.
    .replace(
      /^(?:(?:um+|uh+|erm+|yeah|bro|chat|all\s*right|ok(?:ay)?|so|well|hey(?: glitchy)?)[\s,!.…:–—-]+)+(?=(?:i(?:['’]d)?|let['’]?s|make|build|create|please|can|could|we|give)\s)/i,
      "",
    )
    .replace(
      /^(?:(?:please|i(?:['’]d)? (?:want|like)(?: to)?|could you|can you|let['’]?s|create|make|build|me|a|an|the|game about|game where(?: you)?)\s+)+/i,
      "",
    )
    .split(/[,.!?;\n]|\s+(?:in|using|with|for|on|where|that)\s+/i)[0]!;
  if (/^(?:game|make|build|create|please|can you)$/i.test(subject.trim())) return "";
  const words = subject.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}_'’-]*/gu)?.slice(0, 5) ?? [];
  return words
    .map((word) => word.replace(/^\p{Ll}/u, (c) => c.toUpperCase()))
    .join(" ")
    .slice(0, 60)
    .replace(/[\ud800-\udbff]$/, "")
    .trim();
}

const pending = new Map<string, { start?: NewGameStart; ready: boolean; review?: boolean }>();
const firstBuilds = new Map<string, string>();
const listeners = new Set<() => void>();
const key = (environment: string, id: string) => JSON.stringify([environment, id]);

export function markNewGame(environment: string, id: string, start?: NewGameStart) {
  const game = key(environment, id);
  pending.set(game, { ...(start ? { start } : {}), ready: !start });
  firstBuilds.set(game, start?.idea ?? "");
}

export function isNewGame(environment: string, id: string) {
  return pending.has(key(environment, id));
}

// A project can mount before its new draft receives the selected agent. Release
// the pending message only after selection, and consume once across remounts.
export function readyNewGame(environment: string, id: string, review = false) {
  const game = key(environment, id);
  const value = pending.get(game);
  if (!value?.start) return;
  newGameUsage(id, value.start.engine);
  pending.set(game, { ...value, ready: true, ...(review ? { review } : {}) });
  for (const notify of listeners) notify();
}

export function subscribeNewGame(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}

export function pendingNewGame(environment: string, id: string) {
  return pending.get(key(environment, id));
}

export function dismissNewGame(environment: string, id: string) {
  pending.delete(key(environment, id));
}

export function isFirstBuild(environment: string, id: string) {
  return firstBuilds.has(key(environment, id));
}

export function getFirstIdea(environment: string, id: string) {
  return firstBuilds.get(key(environment, id)) || undefined;
}

export function completeFirstBuild(environment: string, id: string) {
  firstBuilds.delete(key(environment, id));
  for (const notify of listeners) notify();
}
