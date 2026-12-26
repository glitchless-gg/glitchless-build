import * as Schema from "effect/Schema";

import { NonNegativeInt, ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const WrappedYear = Schema.Int.check(Schema.isBetween({ minimum: 2025, maximum: 2199 }));

/** Who made a model, or for other labs' models the agent that ran it. */
export const WrappedFamily = Schema.Literals([
  "claude",
  "codex",
  "gemini",
  "cursor",
  "opencode",
  "kiro",
  "muse",
  "pi",
  "fx",
  "other",
]);
export type WrappedFamily = typeof WrappedFamily.Type;

export const WrappedModel = Schema.Struct({ name: TrimmedNonEmptyString, family: WrappedFamily });
export type WrappedModel = typeof WrappedModel.Type;

export const WrappedGenre = Schema.Literals([
  "action",
  "adventure",
  "cards",
  "fighting",
  "horror",
  "party",
  "platformer",
  "puzzle",
  "racing",
  "rhythm",
  "roguelike",
  "rpg",
  "shooter",
  "simulation",
  "sports",
  "strategy",
  "other",
]);
export type WrappedGenre = typeof WrappedGenre.Type;

export const WrappedEngine = Schema.Literals([
  "web",
  "godot",
  "unity",
  "unreal",
  "roblox",
  "other",
]);
export type WrappedEngine = typeof WrappedEngine.Type;

export const WrappedRole = Schema.Literals(["builder", "artist", "writer", "researcher", "helper"]);
export type WrappedRole = typeof WrappedRole.Type;

const WrappedIndex = NonNegativeInt;
const WrappedMillis = NonNegativeInt;
const yes = Schema.optionalKey(Schema.Literal(1));

const WrappedGame = Schema.Struct({
  id: ProjectId,
  /** Absent once the project is deleted. A project's own title can be its folder name. */
  title: Schema.optionalKey(TrimmedNonEmptyString),
  /** The name its design gives the game, so never a folder name. */
  designTitle: Schema.optionalKey(TrimmedNonEmptyString),
  genre: Schema.optionalKey(WrappedGenre),
  engine: Schema.optionalKey(WrappedEngine),
  /** The first chat someone started for it in the window, kept after that chat is deleted. */
  startedAt: Schema.optionalKey(WrappedMillis),
});

/** Counts nothing else on the computer keeps. They start when this file was first written. */
export const WrappedTallyGame = Schema.Struct({
  id: ProjectId,
  genre: Schema.optionalKey(WrappedGenre),
  engine: Schema.optionalKey(WrappedEngine),
  plays: NonNegativeInt,
  /** Playtests whose length is known, and their total seconds. */
  timedPlays: NonNegativeInt,
  seconds: NonNegativeInt,
  voice: NonNegativeInt,
  typed: NonNegativeInt,
  otherNotes: NonNegativeInt,
  quests: NonNegativeInt,
});
export type WrappedTallyGame = typeof WrappedTallyGame.Type;

export const WrappedTally = Schema.Struct({
  /** One per file, so a copied or twice-linked computer counts once. */
  id: Schema.String,
  since: WrappedMillis,
  games: Schema.Array(WrappedTallyGame),
});
export type WrappedTally = typeof WrappedTally.Type;

/**
 * What happened on one computer in and just around a year. The server does not know the viewer's
 * time zone, so it sends times and the client trims them. It holds no prompt text, paths or
 * unlisted model names.
 */
export const WrappedHistory = Schema.Struct({
  year: WrappedYear,
  /** When Build was first used on this computer, in any year. */
  startedAt: Schema.NullOr(WrappedMillis),
  games: Schema.Array(WrappedGame),
  threads: Schema.Array(Schema.Struct({ id: Schema.String, g: Schema.optionalKey(WrappedIndex) })),
  models: Schema.Array(WrappedModel),
  prompts: Schema.Array(
    Schema.Struct({
      t: WrappedIndex,
      at: WrappedMillis,
      f: WrappedFamily,
      m: Schema.optionalKey(WrappedIndex),
      /** Sent from a playtest or review as feedback on the game. */
      note: yes,
      /** Set for answers to agents and slash commands. */
      untyped: yes,
    }),
  ),
  /** Tasks helpers finished. `v` numbers the playable version it worked on. */
  tasks: Schema.Array(
    Schema.Struct({
      t: WrappedIndex,
      at: WrappedMillis,
      f: WrappedFamily,
      r: WrappedRole,
      v: Schema.optionalKey(WrappedIndex),
    }),
  ),
  /**
   * The most agents at once on each UTC day that had more than one. A year of turns is
   * megabytes, so computers send peaks rather than every start and end.
   */
  peaks: Schema.Array(Schema.Tuple([WrappedMillis, NonNegativeInt])),
  tally: Schema.optionalKey(WrappedTally),
});
export type WrappedHistory = typeof WrappedHistory.Type;

export const WrappedHistoryInput = Schema.Struct({ year: WrappedYear });
export type WrappedHistoryInput = typeof WrappedHistoryInput.Type;

/** Kept on the game's own computer and never reported anywhere. */
export const WrappedSignal = Schema.Union([
  Schema.Struct({ type: Schema.Literal("play"), game: ProjectId }),
  Schema.Struct({
    type: Schema.Literal("play_time"),
    game: ProjectId,
    session: Schema.String.check(Schema.isUUID()),
    /** The playtest's length so far, so a repeated or lost report cannot add time twice. */
    seconds: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 86_400 })),
  }),
  Schema.Struct({
    type: Schema.Literal("feedback"),
    game: ProjectId,
    input: Schema.Literals(["Voice", "Text", "Other"]),
  }),
]);
export type WrappedSignal = typeof WrappedSignal.Type;

export class WrappedReadError extends Schema.TaggedError<WrappedReadError>()("WrappedReadError", {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return "Failed to read this year's history.";
  }
}
