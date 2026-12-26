import type { UndoHistoryUsage } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";

import * as CheckpointCaptureIndex from "../vcs/checkpointCaptureIndex.ts";
import { CHECKPOINT_REFS_PREFIX } from "../vcs/VcsDriver.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";

const operation = "UndoHistoryUsage.measure";
const TIME_LIMIT_MS = 60_000;
// Two million object names take about 100 MB of memory.
const MAX_OBJECTS = 2_000_000;
const CHECKPOINT_REFS = ["refs/t3/checkpoints", CHECKPOINT_REFS_PREFIX];
/** Git LFS keeps a pointer below this size in Git and the file itself outside it. */
const LFS_POINTER_MAX_BYTES = 1_024;
const LFS_POINTER =
  /version https:\/\/git-lfs\.github\.com\/spec\/v1\n(?:ext-[^\n]*\n)*oid sha256:([0-9a-f]{64})\nsize \d+\n/g;

// Reading a repository of many gigabytes keeps a disk busy; two at once would only slow each other.
const measuring = Semaphore.makeUnsafe(1);

/**
 * How much disk space a repository's checkpoints use that nothing else in it does. An estimate,
 * since a pack can store a file as its difference from another. It reads only.
 */
export const measure = Effect.fn("UndoHistoryUsage.measure")(
  function* (cwd: string) {
    const vcsProcess = yield* VcsProcess.VcsProcess;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const git = (args: ReadonlyArray<string>, options?: Partial<VcsProcess.VcsProcessInput>) =>
      vcsProcess.run({
        operation,
        command: "git",
        cwd,
        args,
        lowPriority: true,
        timeoutMs: TIME_LIMIT_MS,
        // A partial clone would download what it lacks to measure it.
        env: { GIT_NO_LAZY_FETCH: "1" },
        ...options,
      });
    /** Feeds output through `read` as it arrives, since it can be larger than memory allows. */
    const stream = (
      args: ReadonlyArray<string>,
      read: (text: string) => void,
      options?: Partial<VcsProcess.VcsProcessInput>,
    ) =>
      git(args, {
        ...options,
        maxOutputBytes: 1,
        outputMode: "truncate",
        onStdoutChunk: (chunk) => read(Buffer.from(chunk).toString("latin1")),
      });
    const streamLines = (
      args: ReadonlyArray<string>,
      readLine: (line: string) => void,
      options?: Partial<VcsProcess.VcsProcessInput>,
    ) => {
      let rest = "";
      return stream(
        args,
        (text) => {
          const lines = (rest + text).split("\n");
          rest = lines.pop() ?? "";
          for (const line of lines) readLine(line);
        },
        options,
      );
    };
    const sizeOf = (file: string) =>
      fileSystem.stat(file).pipe(
        Effect.map((info) => (info.type === "File" ? Number(info.size) : 0)),
        Effect.orElseSucceed(() => 0),
      );
    const sizeOfAll = (files: Iterable<string>) =>
      Effect.forEach(files, sizeOf, { concurrency: 32 }).pipe(
        Effect.map((sizes) => sizes.reduce((sum, size) => sum + size, 0)),
      );
    const sizeOfFolder = (folder: string) =>
      fileSystem.readDirectory(folder, { recursive: true }).pipe(
        Effect.orElseSucceed((): string[] => []),
        Effect.flatMap((names) => sizeOfAll(names.map((name) => path.join(folder, name)))),
      );

    const repository = yield* git(["rev-parse", "--git-common-dir"], { allowNonZeroExit: true });
    if (repository.exitCode !== 0) return { outcome: "no-repository" } as const;
    // Git reports a relative path from the folder's real location.
    const realCwd = yield* fileSystem.realPath(cwd);
    const gitCommonDir = path.resolve(realCwd, repository.stdout.replace(/\n$/, ""));

    let checkpointCount = 0;
    yield* streamLines(["for-each-ref", "--format=%(refname)", ...CHECKPOINT_REFS], () => {
      checkpointCount += 1;
    });

    const undoOnly = new Set<string>();
    if (checkpointCount > 0) {
      const checkpoints = CHECKPOINT_REFS.map((prefix) => `--glob=${prefix}/*`);
      // Branches, tags, remotes, stashes, other tools' refs, and each worktree's HEAD, reflog and
      // staged files.
      const everythingElse = [
        ...CHECKPOINT_REFS.map((prefix) => `--exclude=${prefix}/*`),
        "--all",
        "--reflog",
        "--indexed-objects",
      ];
      const listObjects = (revisions: ReadonlyArray<string>, read: (oid: string) => void) =>
        streamLines(["rev-list", "--objects", "--missing=allow-any", ...revisions], (line) => {
          const end = line.indexOf(" ");
          read(end === -1 ? line : line.slice(0, end));
        });
      let tooMany = false;
      yield* listObjects([...checkpoints, "--not", ...everythingElse], (oid) => {
        if (undoOnly.size < MAX_OBJECTS) undoOnly.add(oid);
        else tooMany = true;
      });
      if (tooMany) return { outcome: "too-large" } as const;
      // --not skips the commits themselves but not every file in them.
      if (undoOnly.size > 0) {
        yield* listObjects(everythingElse, (oid) => {
          undoOnly.delete(oid);
        });
      }
    }

    let gitBytes = 0;
    const possiblePointers: string[] = [];
    if (undoOnly.size > 0) {
      yield* streamLines(
        ["cat-file", "--batch-check=%(objecttype) %(objectsize) %(objectsize:disk) %(objectname)"],
        (line) => {
          const [type, size, diskSize, oid] = line.split(" ");
          if (oid === undefined) return;
          gitBytes += Number(diskSize);
          if (type === "blob" && Number(size) < LFS_POINTER_MAX_BYTES) possiblePointers.push(oid);
        },
        { stdin: `${[...undoOnly].join("\n")}\n` },
      );
    }

    const configured = yield* git(["config", "--null", "--get", "lfs.storage"], {
      allowNonZeroExit: true,
    });
    const lfsObjects = path.join(
      path.resolve(gitCommonDir, configured.stdout.split("\0", 1)[0] || "lfs"),
      "objects",
    );
    const lfsTotal = yield* sizeOfFolder(lfsObjects);
    const largeFiles = new Set<string>();
    if (lfsTotal > 0 && possiblePointers.length > 0) {
      let rest = "";
      yield* stream(
        ["cat-file", "--batch"],
        (text) => {
          const seen = rest + text;
          let end = 0;
          for (const match of seen.matchAll(LFS_POINTER)) {
            largeFiles.add(match[1]!);
            end = match.index + match[0].length;
          }
          rest = seen.slice(Math.max(end, seen.length - LFS_POINTER_MAX_BYTES));
        },
        { stdin: `${possiblePointers.join("\n")}\n` },
      );
    }
    const largeFileBytes = yield* sizeOfAll(
      Array.from(largeFiles, (oid) => path.join(lfsObjects, oid.slice(0, 2), oid.slice(2, 4), oid)),
    );
    const indexBytes = yield* sizeOfFolder(CheckpointCaptureIndex.storeRoot(path, gitCommonDir));

    const counted = (yield* git(["count-objects", "-v"])).stdout;
    const kibibytes = (key: string) =>
      Number(new RegExp(`^${key}: (\\d+)$`, "m").exec(counted)?.[1] ?? 0);
    const totalBytes = (kibibytes("size") + kibibytes("size-pack")) * 1_024 + lfsTotal + indexBytes;
    const undoBytes = gitBytes + largeFileBytes + indexBytes;
    return {
      outcome: "measured",
      checkpointCount,
      undoBytes,
      otherBytes: Math.max(0, totalBytes - undoBytes),
    } as const;
  },
  (effect, cwd) =>
    measuring.withPermits(1)(
      effect.pipe(
        Effect.timeoutOption(TIME_LIMIT_MS),
        Effect.map(Option.getOrElse((): UndoHistoryUsage => ({ outcome: "too-large" }))),
        Effect.catch((cause) =>
          cause._tag === "VcsProcessTimeoutError"
            ? Effect.succeed<UndoHistoryUsage>({ outcome: "too-large" })
            : Effect.logWarning("undo history could not be measured", { cwd, cause }).pipe(
                Effect.as<UndoHistoryUsage>({ outcome: "failed" }),
              ),
        ),
      ),
    ),
);
