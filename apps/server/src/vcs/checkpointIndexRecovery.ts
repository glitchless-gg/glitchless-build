// oxlint-disable effecttsgo/node-builtin-import -- FileSystem has no statfs.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import type { VcsError } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Hash from "effect/Hash";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { isProcessAlive } from "../serverRuntimeState.ts";
import type { StaleCaptureIndex } from "./checkpointCaptureIndex.ts";
import type * as VcsDriver from "./VcsDriver.ts";

/**
 * A run reads every unsaved file of a huge folder and stores it. Someone can turn it on or off for a
 * repository. While nobody has, repeated timeouts turn it on, if what it would store is modest.
 */
export const TIMEOUTS_BEFORE_AUTOMATIC = 3;

/** Tests shrink these; a batch is also the most one interruption can lose. */
export const Limits = Context.Reference("t3/vcs/checkpointIndexRecovery/Limits", {
  defaultValue: () => ({
    batchBytes: 512 * 1024 * 1024,
    batchFiles: 2_000,
    /** Left free on top of everything still to be stored, on each disk that receives it. */
    minFreeBytes: 20 * 1024 ** 3,
    automaticMaxBytes: 10 * 1024 ** 3,
    maxRunMs: 60 * 60 * 1000,
    /** Pause after each batch, as a share of the time it took. */
    pauseShare: 0.5,
    /** Four captures' time limits, so one that a warm disk cache would let finish still runs. */
    hopelessMs: 4 * 30_000,
  }),
});

const REST_MS = 60 * 60 * 1000;

export interface Run {
  readonly cwd: string;
  /** Started because captures kept timing out, not because someone turned it on. */
  readonly automatic: boolean;
  readonly startedAt: number;
  /** The folders left out when it listed its files. */
  skipped: ReadonlyArray<string>;
  bytesLeft: number | undefined;
  filesLeft: number | undefined;
  /** The least time staging the rest could take, at this run's own speed. */
  msLeft: number;
  readonly hopelessMs: number;
  savedFiles: number;
  /** Why the run ended early; undefined once it staged everything it listed. */
  stopped: string | undefined;
}

const Report = Schema.Struct({
  cwd: Schema.String,
  state: Schema.Literals(["running", "finished", "stopped"]),
  reason: Schema.NullOr(Schema.String),
  automatic: Schema.Boolean,
  savedFiles: Schema.Number,
  filesLeft: Schema.NullOr(Schema.Number),
  bytesLeft: Schema.NullOr(Schema.Number),
  updatedAt: Schema.Number,
  pid: Schema.Number,
});
const ReportJson = Schema.fromJsonString(Report);
const encodeReport = Schema.encodeSync(ReportJson);
const decodeReport = Schema.decodeUnknownOption(ReportJson);
const REPORT_FILE = "t3-checkpoint-repair.json";

/** Kept in the repository, so the last result is still there after a restart. */
export const writeReport = Effect.fnUntraced(function* (
  gitCommonDir: string,
  run: Run,
  live: boolean,
) {
  const updatedAt = yield* Clock.currentTimeMillis;
  const json = encodeReport({
    cwd: run.cwd,
    state: live ? "running" : run.stopped === undefined ? "finished" : "stopped",
    reason: live ? null : (run.stopped ?? null),
    automatic: run.automatic,
    savedFiles: run.savedFiles,
    filesLeft: run.filesLeft ?? null,
    bytesLeft: run.bytesLeft ?? null,
    updatedAt,
    pid: process.pid,
  });
  const file = NodePath.join(gitCommonDir, REPORT_FILE);
  const draft = `${file}.${process.pid}`;
  // It only informs people, so a run never fails over it.
  yield* Effect.promise(() =>
    NodeFSP.writeFile(draft, json)
      .then(() => NodeFSP.rename(draft, file))
      .catch(() => undefined),
  );
});

/** The repository's latest run. One whose server is gone was interrupted, whatever it last wrote. */
export const readReport = (gitCommonDir: string) =>
  Effect.promise(() =>
    NodeFSP.readFile(NodePath.join(gitCommonDir, REPORT_FILE), "utf8").catch(() => ""),
  ).pipe(
    Effect.map((json) =>
      Option.map(decodeReport(json), (report) =>
        report.state === "running" && !isProcessAlive(report.pid)
          ? { ...report, state: "stopped" as const, reason: "interrupted" }
          : report,
      ),
    ),
  );

export interface RecoveryFile {
  readonly path: string;
  readonly bytes: number;
}

/**
 * Attribute files go first, all together: one staged later than the files it converts would make
 * the index stale, and the run would start over.
 */
export const batchesOf = (
  files: ReadonlyArray<RecoveryFile>,
  limits: { readonly batchBytes: number; readonly batchFiles: number },
) => {
  const isAttributes = (file: RecoveryFile) => /(?:^|\/)\.gitattributes$/.test(file.path);
  let batch = files.filter(isAttributes);
  let bytes = 0;
  const batches = [batch];
  for (const file of files) {
    if (isAttributes(file)) continue;
    if (
      batch.length > 0 &&
      (batch.length >= limits.batchFiles || bytes + file.bytes > limits.batchBytes)
    ) {
      batch = [];
      bytes = 0;
      batches.push(batch);
    }
    batch.push(file);
    bytes += file.bytes;
  }
  return batches.filter((entry) => entry.length > 0);
};

/** False too when a disk cannot be read: a run must never be what fills it. */
export const hasRoom = (directories: ReadonlyArray<string>, bytes: number) =>
  Effect.forEach(directories, (directory) =>
    Effect.promise(() =>
      NodeFSP.statfs(directory).then(
        (disk) => disk.bavail * disk.bsize >= bytes,
        () => false,
      ),
    ),
  ).pipe(Effect.map((enough) => enough.every(Boolean)));

const OBJECTS_PREFIX = "tmp_objdir-t3-recovery-";
const hostTag = (hostname: string) => (Hash.string(hostname) >>> 0).toString(16);

/** Names a run's private objects after the server that owns them. Git's gc knows `tmp_objdir-`. */
export const privateObjectsPrefix = (hostname: string) =>
  `${OBJECTS_PREFIX}${hostTag(hostname)}-${process.pid}-`;

/**
 * Removes what runs of servers killed on this machine left behind. Captures use another name. Each
 * folder is renamed first: were its owner alive after all, that run would find all of its objects
 * gone at once and fail before saving an index, never publish a part of them.
 */
export const removeLeftovers = (objects: string, hostname: string) =>
  Effect.promise(async () => {
    const mine = `${OBJECTS_PREFIX}${hostTag(hostname)}-`;
    for (const name of await NodeFSP.readdir(objects)) {
      const owner = name.startsWith(mine) ? /^(\d+)-/.exec(name.slice(mine.length)) : null;
      if (owner === null || isProcessAlive(Number(owner[1]))) continue;
      const leftover = NodePath.join(objects, name);
      if (!(await NodeFSP.lstat(leftover)).isDirectory()) continue;
      const doomed = NodePath.join(objects, `${privateObjectsPrefix(hostname)}${name}`);
      await NodeFSP.rename(leftover, doomed);
      await NodeFSP.rm(doomed, { recursive: true, force: true });
    }
  }).pipe(Effect.catchDefect(() => Effect.void));

/**
 * A folder too large to hash within one capture's time limit never gets the saved index that would
 * make its captures quick. After a capture times out this builds that index in the background, one
 * folder at a time, where that is turned on: it makes no checkpoint, moves no ref and takes no
 * workspace lock.
 */
export const make = Effect.fnUntraced(function* (
  /** Undefined while nobody has chosen. */
  readChoice: (cwd: string) => Effect.Effect<boolean | undefined>,
  extend: (
    input: VcsDriver.VcsCaptureCheckpointInput,
    run: Run,
  ) => Effect.Effect<void, VcsError | StaleCaptureIndex>,
  ended: (run: Run) => Effect.Effect<void>,
) {
  const scope = yield* Effect.scope;
  let running: Run | undefined;
  const restUntil = new Map<string, number>();
  const timeouts = new Map<string, number>();

  const attempt = Effect.fnUntraced(function* (input: VcsDriver.VcsCaptureCheckpointInput) {
    const choice = yield* readChoice(input.cwd);
    const seen = timeouts.get(input.cwd) ?? 0;
    if (choice === false || (choice === undefined && seen < TIMEOUTS_BEFORE_AUTOMATIC)) {
      return yield* Effect.logInfo("checkpoint index recovery not started", {
        cwd: input.cwd,
        reason: choice === false ? "turned off" : `${seen} timeouts in a row`,
      });
    }
    const { maxRunMs, hopelessMs } = yield* Limits;
    const now = yield* Clock.currentTimeMillis;
    // Nothing may yield between this check and the claim below.
    if (running !== undefined || now < (restUntil.get(input.cwd) ?? 0)) return;
    const run: Run = {
      cwd: input.cwd,
      automatic: choice === undefined,
      startedAt: now,
      skipped: [],
      bytesLeft: undefined,
      filesLeft: undefined,
      msLeft: 0,
      hopelessMs,
      savedFiles: 0,
      stopped: "interrupted",
    };
    running = run;
    yield* Effect.logInfo("checkpoint index recovery started", {
      cwd: input.cwd,
      automatic: run.automatic,
    }).pipe(
      Effect.andThen(extend(input, run)),
      Effect.timeoutOption(maxRunMs),
      Effect.tap((outcome) =>
        Effect.sync(() => {
          if (Option.isNone(outcome)) run.stopped = "time limit";
        }),
      ),
      Effect.catch((error) =>
        Effect.sync(() => {
          run.stopped = error._tag;
        }),
      ),
      Effect.andThen(Effect.suspend(() => ended(run))),
      Effect.andThen(
        Effect.suspend(() =>
          Effect.logInfo("checkpoint index recovery ended", {
            cwd: input.cwd,
            savedFiles: run.savedFiles,
            stopped: run.stopped ?? "finished",
          }),
        ),
      ),
      Effect.ensuring(
        Effect.gen(function* () {
          running = undefined;
          // Only a run that did all it could, or was turned off, may be followed at once.
          if (run.stopped === "turned off") return;
          if (run.stopped === undefined && run.savedFiles > 0) return;
          restUntil.set(input.cwd, (yield* Clock.currentTimeMillis) + REST_MS);
        }),
      ),
    );
  });

  return {
    /** Returns at once: whether recovery is on must not cost the failed capture a wait. */
    start: (input: VcsDriver.VcsCaptureCheckpointInput) =>
      Effect.suspend(() => {
        timeouts.set(input.cwd, (timeouts.get(input.cwd) ?? 0) + 1);
        return Effect.forkIn(attempt(input), scope);
      }),
    succeeded: (cwd: string) => {
      timeouts.delete(cwd);
    },
    /** The run a capture of the folder would certainly run out of time beside, if any. */
    hopeless: (cwd: string) =>
      running?.cwd === cwd && running.msLeft > running.hopelessMs ? running : undefined,
  };
});
