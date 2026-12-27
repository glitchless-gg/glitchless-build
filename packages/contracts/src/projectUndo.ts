import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { NonNegativeInt, PositiveInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** `ask` saves only when someone asks for a point by name; `off` saves none at all by itself. */
export const ProjectUndoMode = Schema.Literals(["on", "ask", "off"]);
export type ProjectUndoMode = typeof ProjectUndoMode.Type;

export const ProjectUndoActor = Schema.Literals(["person", "glitchy", "build"]);
export type ProjectUndoActor = typeof ProjectUndoActor.Type;

/** What a clean-up leaves. It runs only when someone asks. */
export const ProjectUndoKeep = Schema.Struct({
  unit: Schema.Literals(["checkpoints", "days"]),
  amount: PositiveInt.check(Schema.isLessThanOrEqualTo(100_000)),
});
export type ProjectUndoKeep = typeof ProjectUndoKeep.Type;

export const PROJECT_UNDO_NAME_MAX_LENGTH = 80;
export const ProjectUndoPointName = TrimmedNonEmptyString.check(
  Schema.isMaxLength(PROJECT_UNDO_NAME_MAX_LENGTH),
);
const ProjectUndoPointId = Schema.String.check(Schema.isPattern(/^[0-9a-z]{1,32}$/));
/** From the project's folder, `/`-separated. */
const Folder = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(1_024));
const Folders = Schema.Array(Folder).check(Schema.isMinLength(1), Schema.isMaxLength(50));

export const ProjectUndoFolder = Schema.Struct({
  path: Schema.String,
  bytes: Schema.Number,
  files: NonNegativeInt,
  /** Why it is worth skipping, or null when it is only large. */
  kind: Schema.NullOr(Schema.Literals(["work-copy", "snapshot", "renders", "cache"])),
});
export type ProjectUndoFolder = typeof ProjectUndoFolder.Type;

export const ProjectUndoScan = Schema.Struct({
  scannedAt: Schema.String,
  /** The folder was too large to read in the time allowed, so every number is a minimum. */
  partial: Schema.Boolean,
  waitingBytes: Schema.Number,
  waitingFiles: NonNegativeInt,
  /** Largest first. */
  folders: Schema.Array(ProjectUndoFolder),
});
export type ProjectUndoScan = typeof ProjectUndoScan.Type;

export const ProjectUndoPoint = Schema.Struct({
  id: ProjectUndoPointId,
  name: Schema.String,
  by: ProjectUndoActor,
  savedAt: Schema.String,
});
export type ProjectUndoPoint = typeof ProjectUndoPoint.Type;

export const ProjectUndo = Schema.Struct({
  mode: ProjectUndoMode,
  keep: Schema.NullOr(ProjectUndoKeep),
  repair: Schema.Struct({
    /** Null: nobody has chosen, so it turns on after repeated timeouts. */
    enabled: Schema.NullOr(Schema.Boolean),
    turnedOnBy: Schema.NullOr(ProjectUndoActor),
    lastRun: Schema.NullOr(
      Schema.Struct({
        state: Schema.Literals(["running", "finished", "stopped"]),
        reason: Schema.NullOr(Schema.String),
        savedFiles: Schema.Number,
        filesLeft: Schema.NullOr(Schema.Number),
        bytesLeft: Schema.NullOr(Schema.Number),
        updatedAt: Schema.String,
      }),
    ),
  }),
  health: Schema.Struct({
    lastGoodAt: Schema.NullOr(Schema.String),
    lastFailureAt: Schema.NullOr(Schema.String),
    failuresToday: NonNegativeInt,
    failuresInRow: NonNegativeInt,
    checkpoints: NonNegativeInt,
  }),
  /** Nothing in these can be undone. */
  skipped: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      temporary: Schema.Boolean,
      merged: Schema.Boolean,
      exists: Schema.Boolean,
      bytes: Schema.NullOr(Schema.Number),
    }),
  ),
  /** Points kept under a name, newest first. No clean-up removes one. */
  points: Schema.Array(ProjectUndoPoint),
  scan: Schema.NullOr(ProjectUndoScan),
});
export type ProjectUndo = typeof ProjectUndo.Type;

export const ProjectUndoProblem = Schema.Literals([
  "no-repository",
  "invalid-folder",
  "busy",
  "not-found",
  "nothing-to-keep",
  "tracked-files",
  "has-repository",
  "too-large",
  "timed-out",
  "failed",
]);
export type ProjectUndoProblem = typeof ProjectUndoProblem.Type;

export const ProjectUndoStatusInput = Schema.Struct({
  /** Reads the project's folders for up to half a minute to find what is waiting and large. */
  scan: Schema.optionalKey(Schema.Boolean),
});

export const ProjectUndoStatusResult = Schema.Union([
  Schema.Struct({ outcome: Schema.Literal("ready"), undo: ProjectUndo }),
  Schema.Struct({ outcome: Schema.Literal("problem"), problem: ProjectUndoProblem }),
]);
export type ProjectUndoStatusResult = typeof ProjectUndoStatusResult.Type;

export const ProjectUndoChange = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("settings"),
    mode: Schema.optionalKey(ProjectUndoMode),
    /** Null goes back to deciding by itself. */
    repair: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
    keep: Schema.optionalKey(Schema.NullOr(ProjectUndoKeep)),
  }),
  Schema.Struct({
    type: Schema.Literal("skip"),
    folders: Folders,
    temporary: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({ type: Schema.Literal("unskip"), folders: Folders }),
  Schema.Struct({ type: Schema.Literal("merged"), folders: Folders }),
  Schema.Struct({ type: Schema.Literal("save"), name: ProjectUndoPointName }),
  Schema.Struct({ type: Schema.Literal("restore"), id: ProjectUndoPointId }),
  Schema.Struct({ type: Schema.Literal("forget"), id: ProjectUndoPointId }),
  Schema.Struct({ type: Schema.Literal("clean-up"), preview: Schema.optionalKey(Schema.Boolean) }),
  Schema.Struct({ type: Schema.Literal("delete-folder"), folder: Folder }),
]);
export type ProjectUndoChange = typeof ProjectUndoChange.Type;

export const ProjectUndoChangeResult = Schema.Union([
  Schema.Struct({
    outcome: Schema.Literal("done"),
    undo: ProjectUndo,
    /** Checkpoints a clean-up removed, or would. */
    removed: NonNegativeInt.pipe(Schema.withDecodingDefault(Effect.succeed(0))),
    freedBytes: Schema.Number.pipe(Schema.withDecodingDefault(Effect.succeed(0))),
  }),
  Schema.Struct({ outcome: Schema.Literal("problem"), problem: ProjectUndoProblem }),
]);
export type ProjectUndoChangeResult = typeof ProjectUndoChangeResult.Type;
