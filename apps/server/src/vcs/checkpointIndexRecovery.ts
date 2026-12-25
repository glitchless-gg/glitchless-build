// oxlint-disable effecttsgo/node-builtin-import -- FileSystem has no statfs.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import type { VcsError } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Hash from "effect/Hash";
import * as Option from "effect/Option";

import { isProcessAlive } from "../serverRuntimeState.ts";
import type { StaleCaptureIndex } from "./checkpointCaptureIndex.ts";
import type * as VcsDriver from "./VcsDriver.ts";

/**
 * Off unless `git config glitchless.checkpointRecovery true`, for one repository or with --global: a
 * run reads every unsaved file of a huge folder and can store gigabytes, so its owner decides.
 */
export const CONFIG_KEY = "glitchless.checkpointRecovery";

/** Tests shrink these; a batch is also the most one interruption can lose. */
export const Limits = Context.Reference("t3/vcs/checkpointIndexRecovery/Limits", {
  defaultValue: () => ({
    batchBytes: 512 * 1024 * 1024,
    batchFiles: 2_000,
    /** Left free on top of everything still to be stored, on each disk that receives it. */
    minFreeBytes: 20 * 1024 ** 3,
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
  /** The least time staging the rest could take, at this run's own speed. */
  msLeft: number;
  readonly hopelessMs: number;
  savedFiles: number;
  /** Why the run ended early; undefined once it staged everything it listed. */
  stopped: string | undefined;
}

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
  isEnabled: (cwd: string) => Effect.Effect<boolean>,
  extend: (
    input: VcsDriver.VcsCaptureCheckpointInput,
    run: Run,
  ) => Effect.Effect<void, VcsError | StaleCaptureIndex>,
) {
  const scope = yield* Effect.scope;
  let running: Run | undefined;
  const restUntil = new Map<string, number>();
  const toldOff = new Set<string>();

  const attempt = Effect.fnUntraced(function* (input: VcsDriver.VcsCaptureCheckpointInput) {
    if (!(yield* isEnabled(input.cwd))) {
      if (toldOff.has(input.cwd)) return;
      toldOff.add(input.cwd);
      return yield* Effect.logInfo("checkpoint index recovery is off for this folder", {
        cwd: input.cwd,
        turnOnWith: `git config ${CONFIG_KEY} true`,
      });
    }
    const { maxRunMs, hopelessMs } = yield* Limits;
    const now = yield* Clock.currentTimeMillis;
    // Nothing may yield between this check and the claim below.
    if (running !== undefined || now < (restUntil.get(input.cwd) ?? 0)) return;
    const run: Run = {
      cwd: input.cwd,
      msLeft: 0,
      hopelessMs,
      savedFiles: 0,
      stopped: "interrupted",
    };
    running = run;
    yield* Effect.logInfo("checkpoint index recovery started", {
      cwd: input.cwd,
      turnOffWith: `git config ${CONFIG_KEY} false`,
    }).pipe(
      Effect.andThen(extend(input, run)),
      Effect.timeoutOption(maxRunMs),
      Effect.tap((ended) =>
        Effect.sync(() => {
          if (Option.isNone(ended)) run.stopped = "time limit";
        }),
      ),
      Effect.catch((error) =>
        Effect.sync(() => {
          run.stopped = error._tag;
        }),
      ),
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
    start: (input: VcsDriver.VcsCaptureCheckpointInput) => Effect.forkIn(attempt(input), scope),
    /** Whether a capture of the folder would certainly run out of time while this still works. */
    hopeless: (cwd: string) => running?.cwd === cwd && running.msLeft > running.hopelessMs,
  };
});
