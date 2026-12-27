import type { ProjectUndoFolder, ProjectUndoScan } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as CheckpointLeftOut from "../vcs/checkpointLeftOut.ts";
import { CREW_SCRATCH_PATH } from "../vcs/checkpointCaptureIndex.ts";
import * as UndoGit from "./undoGit.ts";

const LIST_LIMIT_MS = 20_000;
const READ_LIMIT_MS = 10_000;
const MAX_LIST_BYTES = 64 * 1024 * 1024;
const FILES_AT_ONCE = 64;
const MAX_DEPTH = 4;
const MAX_FOLDERS = 8;
const LARGE_BYTES = 20 * 1024 * 1024;
/** A folder that is nearly all one folder inside it is named by that one. */
const MOSTLY = 0.8;

const KINDS = [
  ["snapshot", /(?:^|[-_. ])(?:snapshots?|backups?|bak|old|archives?|archived)(?:[-_. ]|\d|$)/i],
  ["work-copy", /(?:^|[-_. ])(?:cop(?:y|ies)|clones?|worktrees?|scratch|te?mp)(?:[-_. ]|\d|$)/i],
  ["renders", /(?:^|[-_. ])(?:\w*renders?|captures?|recordings?|screenshots?)(?:[-_. ]|\d|$)/i],
  ["cache", /cache|^(?:deriveddata|node_modules|intermediate|dist|build|builds)$/i],
] as const;

const kindOf = (folder: string) => {
  // `WorkCopy` and `UndoBackup` read as the words they are made of.
  const name = folder.slice(folder.lastIndexOf("/") + 1).replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  return KINDS.find(([, pattern]) => pattern.test(name))?.[0] ?? null;
};

/** A copied file can keep the time of the one it came from, but not when it was made. */
const changedAt = ({ mtime, birthtime }: FileSystem.File.Info) =>
  Math.max(
    ...[mtime, birthtime].map(Option.match({ onNone: () => 0, onSome: (at) => at.getTime() })),
  );

interface Size {
  bytes: number;
  files: number;
}

/** The folders worth telling someone about: those that look disposable, then the largest others. */
const pickFolders = (sizes: ReadonlyMap<string, Size>): ReadonlyArray<ProjectUndoFolder> => {
  const large = [...sizes].filter(([, size]) => size.bytes >= LARGE_BYTES);
  const picked = new Map<string, ProjectUndoFolder>();
  const add = (path: string, size: Size, kind: ProjectUndoFolder["kind"]) =>
    picked.set(path, { path, bytes: size.bytes, files: size.files, kind });
  for (const [path, size] of large.toSorted(([a], [b]) => a.length - b.length)) {
    const kind = kindOf(path);
    if (kind !== null && !CheckpointLeftOut.isInside([...picked.keys()], path)) {
      add(path, size, kind);
    }
  }
  const childrenOf = (folder: string) =>
    large.filter(([path]) => path.slice(0, path.lastIndexOf("/")) === folder);
  for (let [path, size] of large.filter(([path]) => !path.includes("/"))) {
    for (;;) {
      const inner = childrenOf(path).find(([, child]) => child.bytes >= size.bytes * MOSTLY);
      if (inner === undefined) break;
      [path, size] = inner;
    }
    const inside = [...picked.values()].filter((folder) => folder.path.startsWith(`${path}/`));
    const named = inside.reduce((sum, folder) => sum + folder.bytes, 0);
    if (!CheckpointLeftOut.isInside([...picked.keys()], path) && named < size.bytes / 2) {
      add(path, size, null);
    }
  }
  return [...picked.values()].toSorted((a, b) => b.bytes - a.bytes).slice(0, MAX_FOLDERS);
};

/** What Git does not hold in `cwd`, by folder, and how much of it no checkpoint has saved yet. */
export const scan = Effect.fn("ProjectUndo.scan")(function* (input: {
  readonly cwd: string;
  /** Engine caches, which are never saved and need no one's attention. */
  readonly ignored: ReadonlyArray<string>;
  readonly skipped: ReadonlyArray<string>;
  /** When the last good checkpoint was taken, in epoch milliseconds. */
  readonly savedAt: number | null;
}) {
  const { git } = yield* UndoGit.reader("ProjectUndo.scan", input.cwd);
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const listed = yield* git(["ls-files", "-z", "--others", "--modified", "--exclude-standard"], {
    timeoutMs: LIST_LIMIT_MS,
    maxOutputBytes: MAX_LIST_BYTES,
    outputMode: "truncate",
    appendTruncationMarker: false,
  });
  const files = [...new Set(listed.stdout.split("\0"))].filter(
    (file) =>
      file !== "" &&
      // A repository inside this one keeps its own history.
      !file.endsWith("/") &&
      !CREW_SCRATCH_PATH.test(file) &&
      !CheckpointLeftOut.isInside(input.ignored, file),
  );
  const deadline = (yield* Clock.currentTimeMillis) + READ_LIMIT_MS;
  let partial = listed.stdoutTruncated;
  let waitingBytes = 0;
  let waitingFiles = 0;
  const sizes = new Map<string, Size>();
  const skippedBytes = new Map(input.skipped.map((folder) => [folder, 0]));
  for (let start = 0; start < files.length; start += FILES_AT_ONCE) {
    if ((yield* Clock.currentTimeMillis) > deadline) {
      partial = true;
      break;
    }
    const batch = files.slice(start, start + FILES_AT_ONCE);
    const infos = yield* Effect.forEach(
      batch,
      (file) =>
        fileSystem.lstat(path.join(input.cwd, file)).pipe(Effect.orElseSucceed(() => undefined)),
      { concurrency: "unbounded" },
    );
    batch.forEach((file, index) => {
      const info = infos[index];
      if (info === undefined || info.type === "Directory") return;
      const bytes = Number(info.size);
      const skipped = input.skipped.find((folder) => file.startsWith(`${folder}/`));
      if (skipped !== undefined) {
        skippedBytes.set(skipped, skippedBytes.get(skipped)! + bytes);
        return;
      }
      if (input.savedAt === null || changedAt(info) > input.savedAt) {
        waitingBytes += bytes;
        waitingFiles += 1;
      }
      let depth = 0;
      for (
        let end = file.indexOf("/");
        end !== -1 && depth < MAX_DEPTH;
        end = file.indexOf("/", end + 1)
      ) {
        const folder = file.slice(0, end);
        const size = sizes.get(folder) ?? { bytes: 0, files: 0 };
        size.bytes += bytes;
        size.files += 1;
        sizes.set(folder, size);
        depth += 1;
      }
    });
  }
  const found: ProjectUndoScan = {
    scannedAt: DateTime.formatIso(yield* DateTime.now),
    partial,
    waitingBytes,
    waitingFiles,
    folders: pickFolders(sizes),
  };
  return { found, skippedBytes };
});
