import * as Schema from "effect/Schema";

import { EnvironmentId, NonNegativeInt, ProjectId } from "./baseSchemas.ts";
import { GameDirection } from "./settings.ts";

/**
 * Copies a whole game between linked computers, file by file. Git handoff stops at 50 MB and
 * leaves ignored files behind, and a game is often gigabytes with no remote.
 */
const GAME_SYNC_ROUTE_PREFIX = "/api/links/game";
export const GAME_SYNC_PLAN_ROUTE = `${GAME_SYNC_ROUTE_PREFIX}/plan`;
export const GAME_SYNC_BLOB_ROUTE = `${GAME_SYNC_ROUTE_PREFIX}/blob`;
export const GAME_SYNC_COMMIT_ROUTE = `${GAME_SYNC_ROUTE_PREFIX}/commit`;
export const GAME_SYNC_MANIFEST_ROUTE = `${GAME_SYNC_ROUTE_PREFIX}/manifest`;
export const GAME_SYNC_FILE_ROUTE = `${GAME_SYNC_ROUTE_PREFIX}/file`;

export const GameSyncHash = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));

export const GameSyncFile = Schema.Struct({
  /** Relative to the game folder, with forward slashes on every platform. */
  path: Schema.String.check(Schema.isMaxLength(1024)),
  size: NonNegativeInt,
  hash: GameSyncHash,
  executable: Schema.optionalKey(Schema.Boolean),
});
export type GameSyncFile = typeof GameSyncFile.Type;

/**
 * `base` is the content both computers last agreed on, which only the sending side remembers.
 * It tells a file the other computer changed apart from one that is merely old.
 */
export const GameSyncOffer = Schema.Struct({
  ...GameSyncFile.fields,
  base: Schema.optionalKey(GameSyncHash),
});
export type GameSyncOffer = typeof GameSyncOffer.Type;

export const GameSyncPlanRequest = Schema.Struct({
  /** Names one game folder on the sending computer. */
  source: Schema.String.check(Schema.isPattern(/^[a-f0-9]{32}$/)),
  title: Schema.String.check(Schema.isMaxLength(200)),
  files: Schema.Array(GameSyncOffer),
  removed: Schema.Array(Schema.Struct({ path: GameSyncFile.fields.path, base: GameSyncHash })),
  /** What the game is meant to be, so a crew there starts with the same direction. */
  direction: Schema.optionalKey(GameDirection),
});
export type GameSyncPlanRequest = typeof GameSyncPlanRequest.Type;

export const GameSyncPlan = Schema.Struct({
  syncId: Schema.String,
  /** Contents the other computer lacks. */
  missing: Schema.Array(GameSyncHash),
});
export type GameSyncPlan = typeof GameSyncPlan.Type;

export const GameSyncCommitted = Schema.Struct({
  projectId: ProjectId,
  /** Files the receiving computer changed too. Its version was kept. */
  kept: Schema.Array(Schema.String),
});
export type GameSyncCommitted = typeof GameSyncCommitted.Type;

/** Asks for a copy's files, or for one helper's folder of it. */
export const GameSyncManifestRequest = Schema.Struct({
  source: GameSyncPlanRequest.fields.source,
  only: Schema.optionalKey(GameSyncFile.fields.path),
});
export const GameSyncFilesRequest = Schema.Struct({
  source: GameSyncPlanRequest.fields.source,
  files: Schema.Array(GameSyncFile),
});
export const GameSyncCommitRequest = Schema.Struct({ syncId: Schema.String });

export const GameSyncManifest = Schema.Struct({
  projectId: ProjectId,
  files: Schema.Array(GameSyncFile),
  /** Links and names not every computer can hold, which stay behind. */
  skipped: Schema.optionalKey(NonNegativeInt),
});
export type GameSyncManifest = typeof GameSyncManifest.Type;

/** Why a copy did not finish. Files already sent are kept, so trying again resumes. */
export class GameSyncError extends Schema.TaggedError<GameSyncError>()("GameSyncError", {
  reason: Schema.Literals([
    "not_linked",
    "offline",
    "update_needed",
    "access",
    "busy",
    "disk_full",
    "too_many_files",
    "missing_game",
    "changed",
    "failed",
  ]),
  message: Schema.String,
}) {}

export const GameSyncInput = Schema.Struct({
  projectId: ProjectId,
  environmentId: EnvironmentId,
  /** `send` copies this game there; `bring` copies what changed there back here. */
  direction: Schema.Literals(["send", "bring"]),
});
export type GameSyncInput = typeof GameSyncInput.Type;

export const GameSyncProgress = Schema.Union([
  Schema.Struct({ type: Schema.Literal("checking") }),
  Schema.Struct({
    type: Schema.Literal("copying"),
    files: NonNegativeInt,
    totalFiles: NonNegativeInt,
    bytes: NonNegativeInt,
    totalBytes: NonNegativeInt,
  }),
  Schema.Struct({
    type: Schema.Literal("done"),
    /** The game's id on the linked computer. */
    remoteProjectId: ProjectId,
    changed: NonNegativeInt,
    /** Files both sides changed. The receiving side kept its own version of each. */
    conflicts: Schema.Array(Schema.String),
    /** Folder in the game holding the other versions, when files here were in conflict. */
    conflictFolder: Schema.optionalKey(Schema.String),
    /** Links and names not every computer can hold, which stayed behind. */
    skipped: Schema.optionalKey(NonNegativeInt),
  }),
]);
export type GameSyncProgress = typeof GameSyncProgress.Type;

/** A copy of a game on a linked computer. */
export const GameComputerCopy = Schema.Struct({
  environmentId: EnvironmentId,
  remoteProjectId: ProjectId,
  syncedAt: Schema.String,
});
export type GameComputerCopy = typeof GameComputerCopy.Type;

/**
 * Where a game also lives, and any copy in progress. A copy runs on the server, so it goes on
 * when the window that started it closes and every client sees the same progress.
 */
export const GameComputers = Schema.Struct({
  copies: Schema.Array(GameComputerCopy),
  syncs: Schema.Array(
    Schema.Struct({
      environmentId: EnvironmentId,
      direction: GameSyncInput.fields.direction,
      progress: Schema.Union([
        ...GameSyncProgress.members,
        Schema.Struct({
          type: Schema.Literal("failed"),
          reason: GameSyncError.fields.reason,
          message: Schema.String,
        }),
      ]),
    }),
  ),
});
export type GameComputers = typeof GameComputers.Type;
