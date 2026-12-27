import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as CheckpointCaptureIndex from "../vcs/checkpointCaptureIndex.ts";
import * as UndoGit from "./undoGit.ts";

// Git renews an object's time when something writes the same content again, so one this old is not
// about to be used by a command that is running now.
export const SETTLED_MS = 10 * 60_000;
const FILES_AT_ONCE = 32;

export interface Reclaimable {
  /** Relative to the object store, each after whatever refers to it. */
  readonly files: ReadonlyArray<string>;
  readonly bytes: number;
}

/**
 * The object files only `refs` hold. Everything else that can still reach an object keeps it: other
 * refs, reflogs, each worktree's HEAD and staged files, and the saved capture indexes, which Git
 * knows nothing about. Packed objects stay until Git repacks. Undefined when there are too many.
 */
export const findReclaimable = Effect.fn("ProjectUndo.findReclaimable")(function* (input: {
  readonly cwd: string;
  readonly gitCommonDir: string;
  readonly refs: ReadonlySet<string>;
}) {
  const { git, streamLines } = yield* UndoGit.reader("ProjectUndo.findReclaimable", input.cwd);
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const kept: string[] = [];
  yield* streamLines(["for-each-ref", "--format=%(refname)"], (ref) => {
    if (!input.refs.has(ref)) kept.push(ref);
  });
  const heads = (yield* git(["worktree", "list", "--porcelain"])).stdout.matchAll(
    /^HEAD ([0-9a-f]*[1-9a-f][0-9a-f]*)$/gm,
  );
  for (const [, head] of heads) kept.push(head!);

  const held = new Set<string>();
  const store = CheckpointCaptureIndex.storeRoot(path, input.gitCommonDir);
  const indexes = yield* fileSystem.readDirectory(store).pipe(
    Effect.catchTags({
      PlatformError: (error) =>
        error.reason._tag === "NotFound" ? Effect.succeed([]) : Effect.fail(error),
    }),
  );
  const trees = new Set<string>();
  for (const entry of indexes) {
    for (const name of yield* fileSystem.readDirectory(path.join(store, entry))) {
      const tree = /^index\.([0-9a-f]{40,64})$/.exec(name)?.[1];
      if (tree === undefined) continue;
      trees.add(tree);
      yield* streamLines(
        ["ls-files", "--stage"],
        (line) => {
          const oid = line.split(" ", 2)[1];
          if (oid !== undefined) held.add(oid);
        },
        {
          env: { GIT_NO_LAZY_FETCH: "1", GIT_INDEX_FILE: path.join(store, entry, name) },
        },
      );
    }
  }
  if (trees.size > 0) {
    yield* streamLines(
      ["cat-file", "--batch-check=%(objecttype) %(objectname)"],
      (line) => {
        if (line.startsWith("tree ")) kept.push(line.slice(5));
      },
      { stdin: `${[...trees].join("\n")}\n` },
    );
  }

  const only = new Set<string>();
  let tooMany = false;
  const listObjects = (
    args: ReadonlyArray<string>,
    revisions: ReadonlyArray<string>,
    read: (oid: string) => void,
  ) =>
    streamLines(
      ["rev-list", "--objects", "--missing=allow-any", ...args, "--stdin"],
      (line) => {
        const end = line.indexOf(" ");
        read(end === -1 ? line : line.slice(0, end));
      },
      { stdin: `${revisions.join("\n")}\n` },
    );
  yield* listObjects([], [...input.refs, ...kept.map((name) => `^${name}`)], (oid) => {
    if (only.size < UndoGit.MAX_OBJECTS) only.add(oid);
    else tooMany = true;
  });
  if (tooMany) return undefined;
  // ^ leaves out the commits but not every file in them.
  yield* listObjects(["--reflog", "--indexed-objects"], kept, (oid) => {
    only.delete(oid);
  });
  for (const oid of held) only.delete(oid);

  const settledBefore = (yield* Clock.currentTimeMillis) - SETTLED_MS;
  const objects = [...only];
  const files: string[] = [];
  let bytes = 0;
  for (let start = 0; start < objects.length; start += FILES_AT_ONCE) {
    const batch = objects
      .slice(start, start + FILES_AT_ONCE)
      .map((oid) => path.join(oid.slice(0, 2), oid.slice(2)));
    const infos = yield* Effect.forEach(
      batch,
      (file) =>
        fileSystem
          .lstat(path.join(input.gitCommonDir, "objects", file))
          .pipe(Effect.orElseSucceed(() => undefined)),
      { concurrency: "unbounded" },
    );
    batch.forEach((file, index) => {
      const info = infos[index];
      if (info?.type !== "File" || Option.isNone(info.mtime)) return;
      if (info.mtime.value.getTime() > settledBefore) return;
      files.push(file);
      bytes += Number(info.size);
    });
  }
  return { files, bytes } satisfies Reclaimable;
});

/** Deletes them in order, so stopping halfway leaves nothing that refers to a missing object. */
export const reclaim = Effect.fn("ProjectUndo.reclaim")(function* (
  gitCommonDir: string,
  { files }: Reclaimable,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  let bytes = 0;
  for (const file of files) {
    const target = path.join(gitCommonDir, "objects", file);
    bytes += yield* fileSystem.lstat(target).pipe(
      Effect.flatMap(({ size }) => Effect.as(fileSystem.remove(target), Number(size))),
      Effect.orElseSucceed(() => 0),
    );
  }
  return bytes;
});
