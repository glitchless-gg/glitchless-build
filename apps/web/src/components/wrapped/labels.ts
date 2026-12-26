import type { WrappedEngine, WrappedFamily, WrappedGenre, WrappedRole } from "@t3tools/contracts";
import { getProviderClient } from "@t3tools/client-runtime/provider-clients";
import type { WrappedGameSummary, WrappedMakerTitle } from "@t3tools/shared/wrappedReport";
import { useGT } from "gt-react";

import { useBroadcastMode } from "~/broadcast/broadcastMode";

/** The only way a slide names a game, so a broadcast never shows a private one. */
export function useGameName() {
  const gt = useGT();
  const isPrivate = useBroadcastMode();
  return (game: WrappedGameSummary) =>
    isPrivate ? gt`Secret game` : (game.title ?? gt`Untitled game`);
}

export function useGenreLabels(): Record<WrappedGenre, string> {
  const gt = useGT();
  return {
    action: gt({ context: "kind of game" })`Action`,
    adventure: gt({ context: "kind of game" })`Adventure`,
    cards: gt({ context: "kind of game" })`Cards`,
    fighting: gt({ context: "kind of game" })`Fighting`,
    horror: gt({ context: "kind of game" })`Horror`,
    party: gt({ context: "kind of game" })`Party`,
    platformer: gt({ context: "kind of game" })`Platformer`,
    puzzle: gt({ context: "kind of game" })`Puzzle`,
    racing: gt({ context: "kind of game" })`Racing`,
    rhythm: gt({ context: "kind of game" })`Rhythm`,
    roguelike: gt({ context: "kind of game" })`Roguelike`,
    rpg: gt({ context: "kind of game" })`RPG`,
    shooter: gt({ context: "kind of game" })`Shooter`,
    simulation: gt({ context: "kind of game" })`Simulation`,
    sports: gt({ context: "kind of game" })`Sports`,
    strategy: gt({ context: "kind of game" })`Strategy`,
    other: gt({ context: "kind of game" })`Something else`,
  };
}

export function useEngineLabels(): Record<WrappedEngine, string> {
  const gt = useGT();
  return {
    web: gt({ context: "where a game runs, next to engines such as Godot" })`Browser`,
    godot: "Godot",
    unity: "Unity",
    unreal: "Unreal",
    roblox: "Roblox",
    other: gt({ context: "game engine" })`Other`,
  };
}

export function useRoleLabels(): Record<WrappedRole, string> {
  const gt = useGT();
  return {
    builder: gt({ context: "helper agents by role" })`Builders`,
    artist: gt({ context: "helper agents by role" })`Artists`,
    writer: gt({ context: "helper agents by role" })`Writers`,
    researcher: gt({ context: "helper agents by role" })`Researchers`,
    helper: gt({ context: "helper agents by role" })`Helpers`,
  };
}

const PROVIDER_OF: Partial<Record<WrappedFamily, string>> = {
  claude: "claudeAgent",
  codex: "codex",
  cursor: "cursor",
  opencode: "opencode",
  kiro: "kiro",
  muse: "muse",
  pi: "pi",
  fx: "fx",
};

export function useFamilyName() {
  const gt = useGT();
  return (family: WrappedFamily) =>
    family === "gemini"
      ? "Gemini"
      : (getProviderClient(PROVIDER_OF[family])?.label ??
        gt({ context: "agents of other makers" })`Other`);
}

export const FAMILY_COLOR: Record<WrappedFamily, string> = {
  claude: "#ff9a6b",
  codex: "#f6f8fc",
  gemini: "#6ea0ff",
  cursor: "#5cd6c0",
  opencode: "#f2c14e",
  kiro: "#b48cff",
  muse: "#ff8db8",
  pi: "#a5d86e",
  fx: "#7dd3fc",
  other: "#9aa3b8",
};

/** Each reason has to hold for everyone who gets the title: see the scores in `wrappedReport`. */
export function useMakerTitles(): Record<
  WrappedMakerTitle,
  { readonly name: string; readonly reason: string }
> {
  const gt = useGT();
  return {
    playtester: {
      name: gt`The Playtester`,
      reason: gt`You played your builds several times for every day you worked.`,
    },
    noteTaker: {
      name: gt`The Note Taker`,
      reason: gt`You gave at least one note for every four messages you sent.`,
    },
    crewCaptain: {
      name: gt`The Crew Captain`,
      reason: gt`Your crew finished more tasks than you sent messages.`,
    },
    prototypeMachine: {
      name: gt`The Prototype Machine`,
      reason: gt`You had at least one playable version for every day you worked.`,
    },
    finisher: {
      name: gt`The Finisher`,
      reason: gt`You finished a quest at least every other day you worked.`,
    },
    nightShift: {
      name: gt`The Night Shift`,
      reason: gt`Much of your work happened after 10 at night.`,
    },
    earlyBird: {
      name: gt`The Early Bird`,
      reason: gt`Much of your work was done before 9 in the morning.`,
    },
    weekendBuilder: {
      name: gt`The Weekend Builder`,
      reason: gt`Most of your work happened on weekends.`,
    },
    devoted: {
      name: gt`The One-Game Maker`,
      reason: gt`Almost everything you did went into one game.`,
    },
    maker: {
      name: gt`The Game Maker`,
      reason: gt`You did a bit of everything.`,
    },
  };
}
