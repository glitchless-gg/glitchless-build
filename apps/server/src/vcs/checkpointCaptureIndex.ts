import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Hash from "effect/Hash";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type { VcsError } from "@t3tools/contracts";

import type * as VcsDriver from "./VcsDriver.ts";
import * as CheckpointLeftOut from "./checkpointLeftOut.ts";
import * as VcsProcess from "./VcsProcess.ts";

/**
 * Each checkpoint scope keeps the scratch index of its last capture, in the common Git directory, so
 * the next `git add` trusts the stat data of files it already hashed. Scopes share the latest one of a
 * folder: hashing a large folder in one capture never finishes, so a new scope would never get one.
 */
const DIRECTORY = "t3-checkpoint-indexes";
// Archived threads stop capturing; their indexes age out instead of waiting for a delete.
const IDLE_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_INDEXES = 32;
// Each index tried costs a comparison with HEAD, so a run of unusable ones ends in a rebuild.
const MAX_CLAIM_ATTEMPTS = 2;
// A timeout says the machine or the new files are slow, not that the index is wrong, and a large
// folder cannot be rebuilt in time. But a sound index can lag so far behind a branch switch that a
// rebuild from the user's index is quicker, so timeouts in a row still lead to one, unless the
// folder's last rebuild ran out of time as well.
const TIMEOUTS_BEFORE_REBUILD = 2;
const LIST_MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
/**
 * Crews keep playtest recordings and other scratch here, in the game and in each build's copy.
 * It can reach gigabytes, so checkpoints neither save it nor touch it when restoring.
 */
export const CREW_SCRATCH_GLOB = "**/.glitchless/runs/";
export const CREW_SCRATCH_PATH = /(?:^|\/)\.glitchless\/runs\//;

const operation = VcsProcess.CHECKPOINT_CAPTURE_OPERATION;

const Meta = Schema.Struct({
  scope: Schema.String,
  cwd: Schema.String,
  tree: Schema.String,
  fingerprint: Schema.String,
});
const MetaJson = Schema.fromJsonString(Meta);
const decodeMeta = Schema.decodeEffect(MetaJson);
const encodeMeta = Schema.encodeEffect(MetaJson);

/** Engine caches a capture skips but for the files Git tracks there; from the working-tree root. */
export interface LeftOut {
  readonly folders: ReadonlyArray<string>;
  readonly tracked: ReadonlySet<string>;
}
const isLeftOut = ({ folders, tracked }: LeftOut, entryPath: string) =>
  CheckpointLeftOut.isInside(folders, entryPath) && !tracked.has(entryPath);

/** The capture index no longer matches what a rebuilt index would stage; capture again without it. */
export class StaleCaptureIndex extends Schema.TaggedError<StaleCaptureIndex>()(
  "StaleCaptureIndex",
  {},
) {}

/** Refs of one scope differ only in their last segment, the ordinal. */
const scopeOf = (checkpointRef: string) =>
  checkpointRef.slice(0, checkpointRef.lastIndexOf("/") + 1);

const hex = (value: string) => (Hash.string(value) >>> 0).toString(16).padStart(8, "0");

/** Names every capture index of a scope, whatever folder it captured. */
export const scopeDirectoryPrefix = (scopeRefPrefix: string) => `${hex(scopeRefPrefix)}-`;

/** The rest of the name: the captured folder, whatever scope captured it. */
const folderOf = (entry: string) => entry.slice(entry.indexOf("-") + 1);

export const storeRoot = (path: Path.Path, gitCommonDir: string) =>
  path.join(gitCommonDir, DIRECTORY);

/** Removes the capture indexes of scopes whose refs were deleted. */
export const removeForScopes = Effect.fn("GitVcsDriver.checkpoints.removeCaptureIndexes")(
  function* (
    fileSystem: FileSystem.FileSystem,
    path: Path.Path,
    gitCommonDir: string,
    scopeRefPrefixes: Iterable<string>,
  ) {
    const root = storeRoot(path, gitCommonDir);
    const prefixes = [...scopeRefPrefixes].map(scopeDirectoryPrefix);
    const entries = yield* fileSystem.readDirectory(root);
    yield* Effect.forEach(
      entries.filter((entry) => prefixes.some((prefix) => entry.startsWith(prefix))),
      (entry) => fileSystem.remove(path.join(root, entry), { recursive: true, force: true }),
      { discard: true },
    );
  },
  (effect) => Effect.ignore(effect),
);

/**
 * The value Git uses for `key` in `git config --null --get-regexp` output: the last one, as local
 * config follows global and system. Null marks a key written without a value.
 */
export const lastConfigValue = (stdout: string, key: string) => {
  let value: string | null | undefined;
  for (const record of stdout.split("\0")) {
    const newline = record.indexOf("\n");
    if ((newline === -1 ? record : record.slice(0, newline)) === key)
      value = newline === -1 ? null : record.slice(newline + 1);
  }
  return value;
};

/**
 * Git's boolean rules: a valueless key is true, an empty value false, and an integer true unless
 * zero. Integers parse as strtoimax base 0 does (leading space, 0x hex, 0 octal), then a k/m/g unit.
 */
export const gitBool = (value: string | null) => {
  if (value === null) return true;
  if (/^(?:true|yes|on)$/i.test(value)) return true;
  const integer = /^\s*[+-]?(?:0x([\da-f]+)|([1-9]\d*|0[0-7]*))[kmg]?$/i.exec(value);
  return integer !== null && /[1-9a-f]/i.test(integer[1] ?? integer[2]!);
};

const statSignature = (fileSystem: FileSystem.FileSystem, file: string) =>
  fileSystem.stat(file).pipe(
    Effect.map(
      (info) =>
        `${Option.match(info.mtime, { onNone: () => "", onSome: (at) => at.getTime() })}:${info.size}:${Option.getOrElse(info.ino, () => "")}`,
    ),
    Effect.orElseSucceed(() => "-"),
  );

export const make = (
  execute: VcsDriver.VcsDriver["Service"]["execute"],
  fileSystem: FileSystem.FileSystem,
  path: Path.Path,
) => {
  const locate = (input: {
    readonly gitCommonDir: string;
    readonly checkpointRef: string;
    readonly cwd: string;
  }) => {
    const scope = scopeOf(input.checkpointRef);
    const directory = path.join(
      storeRoot(path, input.gitCommonDir),
      `${scopeDirectoryPrefix(scope)}${hex(input.cwd)}`,
    );
    return { scope, cwd: input.cwd, directory };
  };
  type Location = ReturnType<typeof locate>;

  /** Every index in the store, the latest saved first. */
  const listLatest = Effect.fnUntraced(function* (root: string) {
    const indexes = yield* Effect.forEach(yield* fileSystem.readDirectory(root), (entry) =>
      fileSystem.stat(path.join(root, entry)).pipe(
        Effect.map((info) => ({
          entry,
          at: Option.match(info.mtime, { onNone: () => 0, onSome: (at) => at.getTime() }),
        })),
        Effect.orElseSucceed(() => ({ entry, at: 0 })),
      ),
    );
    return indexes.toSorted((left, right) => right.at - left.at);
  });

  // By folder, how many captures in a row failed on its shared indexes. At the limit the next one
  // rebuilds, once; if that fails too, the one after starts from an index again.
  const failures = new Map<string, number>();
  const rebuildTimedOut = new Set<string>();
  const folderKey = ({ directory }: Location) =>
    path.join(path.dirname(directory), folderOf(path.basename(directory)));
  /** Notes that a capture from a kept index, or the check of one, failed. */
  const noteFailure = (location: Location, error: VcsError) =>
    Effect.sync(() => {
      // Neither storing nor publishing objects reads the index.
      if (error._tag === "VcsCheckpointStorageError") return;
      const key = folderKey(location);
      failures.set(
        key,
        error._tag === "VcsProcessTimeoutError"
          ? (failures.get(key) ?? 0) + 1
          : Number.POSITIVE_INFINITY,
      );
    });
  /** Notes that a capture that started without a kept index failed. */
  const noteRebuildFailure = (location: Location, error: VcsError) =>
    Effect.sync(() => {
      if (error._tag === "VcsProcessTimeoutError") rebuildTimedOut.add(folderKey(location));
    });
  const mustRebuild = (key: string) => {
    const failed = failures.get(key) ?? 0;
    return (
      failed === Number.POSITIVE_INFINITY ||
      (failed >= TIMEOUTS_BEFORE_REBUILD && !rebuildTimedOut.has(key))
    );
  };

  /**
   * What decides the blob `git add` records for a file whose stat is unchanged, outside the files
   * a capture stages: conversion config and attribute files above the folder or outside the tree.
   */
  const fingerprint = Effect.fn("GitVcsDriver.checkpoints.captureIndexFingerprint")(
    function* (input: {
      readonly cwd: string;
      readonly config: string;
      readonly gitCommonDir: string;
      readonly topLevel: string;
      readonly prefix: string;
      readonly hostEnv: NodeJS.ProcessEnv;
    }) {
      const { HOME: home, XDG_CONFIG_HOME: xdgConfigHome } = input.hostEnv;
      // Git expands ~, ~user and %(prefix) itself, so only a configured value costs a command.
      const globalAttributes =
        lastConfigValue(input.config, "core.attributesfile") === undefined
          ? xdgConfigHome
            ? path.join(xdgConfigHome, "git", "attributes")
            : home
              ? path.join(home, ".config", "git", "attributes")
              : ""
          : (yield* execute({
              operation,
              cwd: input.cwd,
              args: ["config", "--type=path", "--get", "core.attributesFile"],
              allowNonZeroExit: true,
            })).stdout.replace(/\n$/, "");
      // Files inside the folder are staged, so a change to a tracked or untracked .gitattributes
      // there shows in the tree; an ignored one above it, the root included, does not.
      const parents = [""];
      for (
        let end = input.prefix.indexOf("/");
        end !== -1;
        end = input.prefix.indexOf("/", end + 1)
      ) {
        if (end + 1 < input.prefix.length) parents.push(input.prefix.slice(0, end + 1));
      }
      const signatures = yield* Effect.forEach(
        [
          path.join(input.gitCommonDir, "info", "attributes"),
          // Git reads relative paths after moving to the working-tree root.
          globalAttributes === "" ? "" : path.resolve(input.topLevel, globalAttributes),
          ...parents.map((parent) => path.join(input.topLevel, parent, ".gitattributes")),
        ],
        (file) => (file === "" ? Effect.succeed("-") : statSignature(fileSystem, file)),
      );
      return `${input.config}\0${signatures.join("\0")}`;
    },
  );

  /** Whether a capture stages a path, given from the working-tree root. Undefined to rebuild. */
  const stagedPaths = (input: {
    readonly prefix: string;
    readonly excludePaths: ReadonlyArray<string>;
  }) => {
    const excluded = input.excludePaths.map(
      (entry) => `${input.prefix}${entry.replace(/^\.\//, "").replace(/\/+$/, "")}`,
    );
    if (excluded.some((entry) => entry === input.prefix || /(?:^|\/)\.\.(?:\/|$)/.test(entry))) {
      return undefined;
    }
    return (entryPath: string) =>
      entryPath.startsWith(input.prefix) &&
      !CREW_SCRATCH_PATH.test(entryPath.slice(input.prefix.length)) &&
      !excluded.some((entry) => entryPath === entry || entryPath.startsWith(`${entry}/`));
  };

  /**
   * Of captured paths HEAD lacks, the ones `git add -A` would leave out of a rebuilt index, where
   * they are untracked: it skips them once ignored, and stages a directory that became a
   * repository as one gitlink. Undefined when Git cannot say.
   */
  const noLongerStaged = Effect.fnUntraced(function* (
    topLevel: string,
    paths: ReadonlyArray<string>,
  ) {
    // ./ avoids leading : pathspec magic; check-ignore rejects --literal-pathspecs.
    const stdin = paths.map((entryPath) => `./${entryPath}\0`).join("");
    const ignored = yield* execute({
      operation,
      cwd: topLevel,
      args: ["check-ignore", "--no-index", "-z", "--stdin"],
      stdin,
      allowNonZeroExit: true,
      maxOutputBytes: Buffer.byteLength(stdin),
      outputMode: "error",
    });
    if (ignored.exitCode > 1) return undefined;
    const ignoredPaths = new Set(
      ignored.stdout.split("\0").map((entryPath) => entryPath.replace(/^\.\//, "")),
    );
    const directories = new Set<string>();
    for (const entryPath of paths) {
      for (
        let end = entryPath.lastIndexOf("/");
        end > 0 && !directories.has(entryPath.slice(0, end));
        end = entryPath.lastIndexOf("/", end - 1)
      ) {
        directories.add(entryPath.slice(0, end));
      }
    }
    const repositories = new Set<string>();
    yield* Effect.forEach(
      directories,
      (directory) =>
        fileSystem.exists(path.join(topLevel, directory, ".git")).pipe(
          Effect.map((exists) => {
            if (exists) repositories.add(directory);
          }),
        ),
      { concurrency: 64, discard: true },
    );
    const insideRepository = (entryPath: string) => {
      for (
        let end = entryPath.lastIndexOf("/");
        end > 0;
        end = entryPath.lastIndexOf("/", end - 1)
      ) {
        if (repositories.has(entryPath.slice(0, end))) return true;
      }
      return false;
    };
    return new Set(
      paths.filter((entryPath) => ignoredPaths.has(entryPath) || insideRepository(entryPath)),
    );
  });

  /**
   * Of captured paths HEAD lacks, the ones no longer spelled as on disk. Where the filesystem
   * ignores case or Unicode normalization, `git add -A` matches a renamed file to the kept entry
   * and keeps its old spelling; a rebuilt index records the new one.
   */
  const respelled = Effect.fn("GitVcsDriver.checkpoints.respelledCapturePaths")(function* (
    topLevel: string,
    paths: ReadonlyArray<string>,
    fingerprint: string,
    head: string,
  ) {
    // The fingerprint starts with the capture's Git config.
    const ignoreCase = lastConfigValue(fingerprint, "core.ignorecase");
    const precompose = lastConfigValue(fingerprint, "core.precomposeunicode");
    const ignoresCase = ignoreCase !== undefined && gitBool(ignoreCase);
    if (!ignoresCase && precompose === undefined) {
      return new Set<string>();
    }
    // Git reads names from disk as NFC then, so only a change beyond normalization respells.
    const normalize =
      precompose !== undefined && gitBool(precompose)
        ? (name: string) => name.normalize("NFC")
        : (name: string) => name;
    const directories = new Set([""]);
    for (const entryPath of paths) {
      for (let end = entryPath.indexOf("/"); end !== -1; end = entryPath.indexOf("/", end + 1)) {
        directories.add(entryPath.slice(0, end));
      }
    }
    const listings = new Map<string, Set<string>>();
    yield* Effect.forEach(
      directories,
      (directory) =>
        fileSystem.readDirectory(path.join(topLevel, directory)).pipe(
          Effect.map((names) => {
            listings.set(directory, new Set(names.map(normalize)));
          }),
          Effect.ignore,
        ),
      { concurrency: 64, discard: true },
    );
    const misspelled = (names: ReadonlyArray<string>, index: number) =>
      !listings.get(names.slice(0, index).join("/"))?.has(normalize(names[index] ?? ""));
    const suspects = paths.filter((entryPath) =>
      entryPath.split("/").some((_name, index, names) => misspelled(names, index)),
    );
    const folders = new Set<string>();
    for (const entryPath of suspects) {
      const names = entryPath.split("/");
      for (let index = 0; index < names.length - 1; index += 1) {
        if (misspelled(names, index)) folders.add(names.slice(0, index + 1).join("/"));
      }
    }
    if (folders.size === 0 || !ignoresCase) return new Set(suspects);
    // With core.ignorecase, Git spells a new file's folders as HEAD does, whatever the disk
    // says, so a folder HEAD tracks under this spelling is not a rename.
    const listed = yield* execute({
      operation,
      cwd: topLevel,
      args: ["ls-tree", "-d", "--name-only", "-z", head, "--", ...folders],
      env: { GIT_LITERAL_PATHSPECS: "1" },
      allowNonZeroExit: true,
      maxOutputBytes: LIST_MAX_OUTPUT_BYTES,
      outputMode: "truncate",
    });
    const tracked = new Set<string>();
    if (listed.exitCode === 0 && !listed.stdoutTruncated) {
      // A folder listed with one beneath it is reported only through the deeper one.
      for (const folder of listed.stdout.split("\0")) {
        for (let end = folder.length; end > 0; end = folder.lastIndexOf("/", end - 1)) {
          tracked.add(folder.slice(0, end));
        }
      }
    }
    return new Set(
      suspects.filter((entryPath) =>
        entryPath
          .split("/")
          .some(
            (_name, index, names) =>
              misspelled(names, index) &&
              (index === names.length - 1 || !tracked.has(names.slice(0, index + 1).join("/"))),
          ),
      ),
    );
  });

  interface ClaimInput {
    readonly location: Location;
    readonly fingerprint: string;
    readonly topLevel: string;
    readonly prefix: string;
    readonly excludePaths: ReadonlyArray<string>;
    readonly leftOut: LeftOut;
    readonly head: string;
    readonly indexFile: string;
    readonly env: NodeJS.ProcessEnv;
    readonly indexConfig: ReadonlyArray<string>;
    /** Never rebuilds because captures timed out: recovery extends the index they could not. */
    readonly despiteFailures: boolean;
  }

  /**
   * Makes the copied index of `tree` hold exactly what a rebuilt index would before `git add`:
   * HEAD outside the staged pathspec, and inside it every previously captured path that
   * `git add -A` would still stage, except a nested checkout HEAD does not track.
   * False to rebuild.
   */
  const reconcile = Effect.fn("GitVcsDriver.checkpoints.reconcileCaptureIndex")(
    function* (input: ClaimInput & { readonly tree: string }) {
      const staged = stagedPaths(input);
      if (staged === undefined) return false;

      const diff = yield* execute({
        operation,
        cwd: input.topLevel,
        args: [
          "diff-tree",
          "-r",
          "-z",
          "--raw",
          "--no-abbrev",
          "--no-renames",
          input.tree,
          input.head,
        ],
        maxOutputBytes: LIST_MAX_OUTPUT_BYTES,
        outputMode: "error",
      });
      // Records are ":<old mode> <new mode> <old oid> <new oid> <status> NUL <path> NUL".
      const fields = diff.stdout.split("\0");
      const updates: string[] = [];
      const candidates: Array<{ path: string; oid: string }> = [];
      const kept = new Set<string>();
      for (let field = 0; field + 1 < fields.length; field += 2) {
        const [oldMode = "", newMode = "", oldOid = "", newOid = ""] =
          fields[field]!.slice(1).split(" ");
        const entryPath = fields[field + 1]!;
        // U+FFFD marks a name that is not UTF-8 and so cannot be fed back to Git from here.
        if (entryPath.includes("�")) return false;
        if (
          !staged(entryPath) ||
          oldMode === "000000" ||
          // Saved before the folder was left out, or since untracked.
          isLeftOut(input.leftOut, entryPath) ||
          // A kept gitlink HEAD lacks makes add -A run git status inside that nested checkout.
          (oldMode === "160000" && newMode === "000000")
        ) {
          // HEAD's entry, as a rebuilt index holds it; add -A then decides as it would there.
          updates.push(
            newMode === "000000"
              ? `0 ${oldOid}\t${entryPath}`
              : `${newMode} ${newOid}\t${entryPath}`,
          );
        } else if (newMode === "000000") {
          candidates.push({ path: entryPath, oid: oldOid });
        } else if (oldMode !== "160000") {
          kept.add(oldOid);
        }
      }

      const candidatePaths = candidates.map((entry) => entry.path);
      // Only refs keep objects from gc; a blob whose checkpoint was deleted may be gone.
      const oids = new Set([...kept, ...candidates.map((entry) => entry.oid)]);
      const [dropped, renamed, objects] = yield* Effect.all(
        [
          candidates.length === 0
            ? Effect.succeed(new Set<string>())
            : noLongerStaged(input.topLevel, candidatePaths),
          candidates.length === 0
            ? Effect.succeed(new Set<string>())
            : respelled(input.topLevel, candidatePaths, input.fingerprint, input.head),
          oids.size === 0
            ? Effect.succeed("")
            : execute({
                operation,
                cwd: input.topLevel,
                args: ["cat-file", "--batch-check=%(objectname) %(objecttype)"],
                stdin: `${[...oids].join("\n")}\n`,
                maxOutputBytes: oids.size * 128,
                outputMode: "error",
              }).pipe(Effect.map((result) => result.stdout)),
        ],
        { concurrency: "unbounded" },
      );
      if (dropped === undefined) return false;
      for (const entry of candidates) {
        if (dropped.has(entry.path) || renamed.has(entry.path)) {
          updates.push(`0 ${entry.oid}\t${entry.path}`);
        } else {
          kept.add(entry.oid);
        }
      }
      const present = new Set(objects.split("\n"));
      for (const oid of kept) if (!present.has(`${oid} blob`)) return false;

      if (updates.length > 0) {
        // Restore the timestamp Git's racy check reads; update-index advances it.
        const { mtime } = yield* fileSystem.stat(input.indexFile);
        const indexTime = Option.isSome(mtime) ? Math.floor(mtime.value.getTime() / 1000) : 0;
        if (indexTime <= 0) return false;
        yield* execute({
          operation,
          cwd: input.topLevel,
          args: [...input.indexConfig, "update-index", "-z", "--index-info"],
          stdin: `${updates.join("\0")}\0`,
          env: input.env,
        });
        yield* fileSystem.utimes(input.indexFile, indexTime, indexTime);
      }
      return true;
    },
    // A check that runs out of time finds nothing wrong, and a rebuild would take longer still.
    Effect.catchIf(
      (error) => error._tag !== "VcsProcessTimeoutError",
      () => Effect.succeed(false),
    ),
  );

  /**
   * Copies the latest index any scope saved for this folder to `indexFile` and reconciles it. Every
   * index stays where it is until its scope's next capture replaces it, so one that fails costs no
   * scope its index. Returns the tree the index held, or undefined to rebuild.
   */
  const claim = Effect.fn("GitVcsDriver.checkpoints.claimCaptureIndex")(
    function* (input: ClaimInput) {
      const { directory, cwd } = input.location;
      const key = folderKey(input.location);
      if (!input.despiteFailures && mustRebuild(key)) {
        failures.delete(key);
        return undefined;
      }
      const root = path.dirname(directory);
      let attempts = 0;
      for (const { entry } of yield* listLatest(root)) {
        if (folderOf(entry) !== folderOf(path.basename(directory))) continue;
        const source = path.join(root, entry);
        const tree = yield* Effect.gen(function* () {
          const meta = yield* decodeMeta(
            yield* fileSystem.readFileString(path.join(source, "meta.json")),
          );
          if (meta.cwd !== cwd || meta.fingerprint !== input.fingerprint) return undefined;
          const saved = path.join(source, `index.${meta.tree}`);
          // Git's racy-entry check depends on the index's timestamp, so the copy must not look
          // newer. Read first: an index saved over this one meanwhile is newer still.
          const { mtime } = yield* fileSystem.stat(saved);
          const indexTime = Option.isSome(mtime)
            ? Math.floor((mtime.value.getTime() - 1) / 1000)
            : 0;
          if (indexTime <= 0) return undefined;
          yield* fileSystem.copyFile(saved, input.indexFile);
          yield* fileSystem.utimes(input.indexFile, indexTime, indexTime);
          return meta.tree;
        }).pipe(Effect.orElseSucceed(() => undefined));
        if (tree === undefined) continue;
        if (yield* reconcile({ ...input, tree })) return tree;
        yield* Effect.forEach(
          [input.indexFile, `${input.indexFile}.lock`],
          (file) => fileSystem.remove(file, { force: true }),
          { discard: true },
        );
        attempts += 1;
        if (attempts === MAX_CLAIM_ATTEMPTS) return undefined;
      }
      return undefined;
    },
    Effect.catchIf(
      (error) => error._tag !== "VcsProcessTimeoutError",
      () => Effect.undefined,
    ),
  );

  /**
   * Whether a capture now would write `tree` again: the scope's index is the one that wrote it,
   * and the `git add -A` of a capture would change nothing a rebuilt index would not also hold.
   * It only reads, so the index stays as it is for the next capture. False when Git cannot say.
   */
  const unchanged = Effect.fn("GitVcsDriver.checkpoints.captureIndexUnchanged")(
    function* <E>(input: {
      readonly location: Location;
      /** Read only once the index is known to be the tree's. */
      readonly fingerprint: Effect.Effect<string, E>;
      readonly topLevel: string;
      readonly prefix: string;
      readonly excludePaths: ReadonlyArray<string>;
      readonly leftOut: LeftOut;
      /** The commit the index was captured on. */
      readonly head: string;
      readonly tree: string;
      readonly indexConfig: ReadonlyArray<string>;
    }) {
      const { directory } = input.location;
      const meta = yield* decodeMeta(
        yield* fileSystem.readFileString(path.join(directory, "meta.json")),
      );
      if (
        meta.tree !== input.tree ||
        meta.scope !== input.location.scope ||
        meta.cwd !== input.location.cwd ||
        meta.fingerprint !== (yield* input.fingerprint)
      ) {
        return false;
      }
      const staged = stagedPaths(input);
      if (staged === undefined) return false;
      // The first column compares the index with HEAD, the second the files with the index.
      const status = yield* execute({
        operation,
        cwd: input.location.cwd,
        args: [
          ...input.indexConfig,
          "status",
          "--porcelain=v2",
          "--branch",
          "-z",
          "--no-renames",
          "--untracked-files=all",
          // A gitlink records the commit a nested checkout is on, not the files in it.
          "--ignore-submodules=dirty",
          "--",
          ".",
        ],
        // A status that refreshes the index would rewrite the timestamp its racy check reads.
        env: {
          GIT_INDEX_FILE: path.join(directory, `index.${meta.tree}`),
          GIT_OPTIONAL_LOCKS: "0",
        },
        maxOutputBytes: LIST_MAX_OUTPUT_BYTES,
        outputMode: "truncate",
      });
      if (status.stdoutTruncated) return false;
      let head: string | undefined;
      const added: string[] = [];
      const deleted: string[] = [];
      for (const record of status.stdout.split("\0")) {
        if (record === "") continue;
        if (record.startsWith("# ")) {
          if (record.startsWith("# branch.oid ")) head = record.slice(13);
          continue;
        }
        if (record.startsWith("? ")) {
          const entryPath = record.slice(2);
          if (staged(entryPath) && !isLeftOut(input.leftOut, entryPath)) return false;
          continue;
        }
        // "1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>"; an unmerged entry is a change.
        const fields = record.split(" ");
        if (fields[0] !== "1" || fields.length < 9) return false;
        const [, state = "", , , indexMode] = fields;
        const entryPath = fields.slice(8).join(" ");
        if (!staged(entryPath)) {
          // A capture holds HEAD's entry for a path it does not stage.
          if (state[0] !== ".") return false;
          continue;
        }
        if (state[1] !== "." || isLeftOut(input.leftOut, entryPath)) return false;
        if (state[0] !== "A" && state[0] !== "D") continue;
        // U+FFFD marks a name that is not UTF-8, which the checks below could not look up.
        if (entryPath.includes("\uFFFD")) return false;
        if (state[0] === "D") {
          deleted.push(entryPath);
          continue;
        }
        // A rebuilt index stages a nested checkout HEAD lacks afresh; claim drops it for that.
        if (indexMode === "160000") return false;
        added.push(entryPath);
      }
      if (head !== input.head) return false;
      // Status lists a file that came back as untracked, unless it is ignored; add -A stages it
      // either way, since HEAD tracks it.
      const restored = yield* Effect.forEach(
        deleted,
        (entryPath) => {
          const file = path.join(input.topLevel, entryPath);
          return fileSystem.exists(file).pipe(
            // A dangling symlink does not exist to a stat that follows it.
            Effect.flatMap((exists) =>
              exists ? Effect.succeed(true) : Effect.isSuccess(fileSystem.readLink(file)),
            ),
          );
        },
        { concurrency: 64 },
      );
      if (restored.includes(true)) return false;
      if (added.length === 0) return true;
      if ((yield* respelled(input.topLevel, added, meta.fingerprint, input.head)).size > 0)
        return false;
      return (yield* noLongerStaged(input.topLevel, added))?.size === 0;
    },
    Effect.orElseSucceed(() => false),
  );

  /** Throws a capture's index away when `git add` may have trusted stale conversion rules. */
  const attributesChanged = (input: {
    readonly cwd: string;
    readonly previousTree: string;
    readonly tree: string;
    /** The capture's environment, whose private object store holds the new tree. */
    readonly env: NodeJS.ProcessEnv;
  }) =>
    execute({
      operation,
      cwd: input.cwd,
      env: input.env,
      args: [
        "diff-tree",
        "-r",
        "-z",
        "--name-only",
        "--no-renames",
        input.previousTree,
        input.tree,
        "--",
        ":(top,glob)**/.gitattributes",
      ],
      maxOutputBytes: 1,
      outputMode: "truncate",
    }).pipe(Effect.map((result) => result.stdout.length > 0));

  /** Keeps a published capture's index, hard-linked before anything else rewrote it, for the next. */
  const save = Effect.fn("GitVcsDriver.checkpoints.saveCaptureIndex")(
    function* (input: {
      readonly location: Location;
      readonly indexFile: string;
      readonly tree: string;
      readonly fingerprint: string;
    }) {
      const { directory } = input.location;
      const root = path.dirname(directory);
      yield* fileSystem.makeDirectory(directory, { recursive: true });
      // Named by its tree, so a racing save can never pair one capture's index with another's meta.
      const indexName = `index.${input.tree}`;
      const metaFile = path.join(directory, "meta.json");
      // The same tree reuses the name, so the old meta must not vouch for the new index.
      yield* fileSystem.remove(metaFile, { force: true });
      yield* fileSystem.rename(input.indexFile, path.join(directory, indexName));
      yield* fileSystem.writeFileString(
        `${metaFile}.tmp`,
        yield* encodeMeta({
          scope: input.location.scope,
          cwd: input.location.cwd,
          tree: input.tree,
          fingerprint: input.fingerprint,
        }),
      );
      yield* fileSystem.rename(`${metaFile}.tmp`, metaFile);
      failures.delete(folderKey(input.location));
      rebuildTimedOut.delete(folderKey(input.location));
      yield* Effect.forEach(
        (yield* fileSystem.readDirectory(directory)).filter(
          (entry) => entry.startsWith("index.") && entry !== indexName,
        ),
        (entry) => fileSystem.remove(path.join(directory, entry), { force: true }),
        { discard: true },
      );

      const now = yield* Clock.currentTimeMillis;
      // Scopes can start from each other's index of a folder, so its latest goes last.
      const folders = new Set([folderOf(path.basename(directory))]);
      const latest: Array<{ entry: string; at: number }> = [];
      const spare: Array<{ entry: string; at: number }> = [];
      for (const other of yield* listLatest(root)) {
        if (other.entry === path.basename(directory)) continue;
        const folder = folderOf(other.entry);
        (folders.has(folder) ? spare : latest).push(other);
        folders.add(folder);
      }
      const stale = [...latest, ...spare].filter(
        (other, index) => index >= MAX_INDEXES - 1 || now - other.at > IDLE_MS,
      );
      yield* Effect.forEach(
        stale,
        ({ entry }) =>
          fileSystem
            .remove(path.join(root, entry), { recursive: true, force: true })
            .pipe(Effect.ignore),
        { discard: true },
      );
    },
    (effect, input) =>
      effect.pipe(
        Effect.ignore,
        Effect.ensuring(fileSystem.remove(input.indexFile, { force: true }).pipe(Effect.ignore)),
      ),
  );

  return {
    locate,
    fingerprint,
    claim,
    noteFailure,
    noteRebuildFailure,
    unchanged,
    attributesChanged,
    save,
  };
};
