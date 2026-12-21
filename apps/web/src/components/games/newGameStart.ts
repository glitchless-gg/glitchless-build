import type { GameEngine } from "@t3tools/contracts";
import { newGameUsage } from "./gameUsage";

export type NewGameStart = {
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

// Keep this suggestion local. The idea should never go to a name generator
// or become an entire sentence in a project's folder name.
export function suggestedGameName(idea: string) {
  const named = idea.match(/\b(?:called|named)\s+["“]([^"”\n]{1,60})["”]/i)?.[1];
  const subject =
    named ??
    idea
      .trim()
      // A spoken lead-in is not the name. Leave titles like “All Right Racing” intact.
      .replace(
        /^(?:(?:all\s*right|ok(?:ay)?|so|well|hey(?: glitchy)?)[\s,!.…:–—-]+)+(?=(?:i(?:['’]d)?|let['’]?s|make|build|create|please|can|could|we|give)\s)/i,
        "",
      )
      .replace(
        /^(?:(?:please|i(?:['’]d)? (?:want|like)(?: to)?|could you|can you|let['’]?s|create|make|build|me|a|an|the|game about|game where)\s+)+/i,
        "",
      )
      .split(/[,.!?;\n]|\s+(?:in|using|with|for|on|where|that)\s+/i)[0]!;
  const words = subject.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}_'’-]*/gu)?.slice(0, 5) ?? [];
  return words
    .map((word) => word.replace(/^\p{Ll}/u, (c) => c.toUpperCase()))
    .join(" ")
    .slice(0, 60)
    .replace(/[\ud800-\udbff]$/, "")
    .trim();
}

const pending = new Map<string, { start?: NewGameStart; ready: boolean }>();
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
export function readyNewGame(environment: string, id: string) {
  const game = key(environment, id);
  const value = pending.get(game);
  if (!value?.start) return;
  newGameUsage(id, value.start.engine);
  pending.set(game, { ...value, ready: true });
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
