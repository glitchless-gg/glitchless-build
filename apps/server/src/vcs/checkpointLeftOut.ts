import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import * as Schema from "effect/Schema";

/**
 * Game engines rebuild these folders and they can reach many gigabytes, so a checkpoint saves only
 * the files in them that Git tracks. A restore must then never remove or replace anything else in
 * them: no checkpoint could bring it back.
 */
const UNREAL_FOLDERS = ["DerivedDataCache", "Intermediate", "MovieRenders", "Saved"];
const UNITY_FOLDERS = ["Library", "Logs", "Recordings", "Temp"];
const GODOT_FOLDERS = [".godot"];

// A project sits in the checkpointed folder or up to two folders below it. Every capture looks, so
// the search is bounded by what it reads, not by time, and finds the same projects each time.
const MAX_DEPTH = 2;
const MAX_ENTRIES = 1_000;

export interface LeftOutFolders {
  /** Folders on disk now. */
  readonly present: ReadonlyArray<string>;
  /** The same and the ones the engine has yet to create, which a later restore must also keep. */
  readonly all: ReadonlyArray<string>;
}

const TRAILER = "T3-Left-Out";
const TRAILER_PATTERN = new RegExp(`^${TRAILER}: (\\[.*\\])$`, "m");
const Folders = Schema.fromJsonString(Schema.Array(Schema.String));
const decodeFolders = Schema.decodeUnknownEffect(Folders);

/** Recorded in the checkpoint, since the project file can be gone by the time it is restored. */
export const trailer = (folders: ReadonlyArray<string>) =>
  folders.length === 0
    ? ""
    : `\n\n${TRAILER}: ${JSON.stringify(folders).replace(
        /[^\x20-\x7e]/g,
        (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
      )}`;

export const parseTrailer = (message: string) => {
  const json = TRAILER_PATTERN.exec(message)?.[1];
  return json === undefined
    ? Effect.succeed<ReadonlyArray<string>>([])
    : decodeFolders(json).pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
};

/** Matches the project files `find` looks for, in what Git tracks or a checkpoint holds. */
export const PROJECT_FILE_PATHSPECS = [
  ":(top,glob)**/*.uproject",
  ":(top,glob)**/ProjectSettings/ProjectVersion.txt",
  ":(top,glob)**/project.godot",
];

/** The folders beside a project file, for a project whose file is no longer on disk. */
export const besideProjectFile = (projectFile: string) => {
  const folder = projectFile.replace(/(?:ProjectSettings\/)?[^/]*$/, "");
  const names = projectFile.endsWith(".uproject")
    ? UNREAL_FOLDERS
    : projectFile.endsWith("project.godot")
      ? GODOT_FOLDERS
      : UNITY_FOLDERS;
  return names.map((name) => `${folder}${name}`);
};

/** Whether a path is one of `folders` or inside one. */
export const isInside = (folders: ReadonlyArray<string>, entryPath: string) =>
  folders.some((folder) => entryPath === folder || entryPath.startsWith(`${folder}/`));

/** A `git clean -e` pattern for exactly this path from the working-tree root. */
export const cleanPattern = (folder: string) => `/${folder.replace(/[\\*?[]/g, "\\$&")}`;

/** Finds the folders, relative to `cwd`. Only an engine's project file beside one makes it count. */
export const find = Effect.fn("GitVcsDriver.checkpoints.findLeftOutFolders")(function* (
  fileSystem: FileSystem.FileSystem,
  path: Path.Path,
  cwd: string,
  excludePaths: ReadonlyArray<string>,
) {
  let entriesLeft = MAX_ENTRIES;
  const present: string[] = [];
  const all: string[] = [];
  const typeOf = (relative: string) =>
    fileSystem.lstat(path.join(cwd, relative)).pipe(
      Effect.map((info) => info.type),
      Effect.orElseSucceed(() => undefined),
    );
  const list = (relative: string) =>
    fileSystem.readDirectory(path.join(cwd, relative)).pipe(
      Effect.map((names) => names.toSorted()),
      Effect.orElseSucceed((): string[] => []),
    );
  const within = (folder: string, name: string) => (folder === "" ? name : `${folder}/${name}`);
  const add = Effect.fnUntraced(function* (folder: string, names: ReadonlyArray<string>) {
    for (const name of names) {
      const target = within(folder, name);
      const type = yield* typeOf(target);
      // A link to a cache elsewhere is one small entry, saved like any other.
      if (type !== undefined && type !== "Directory") continue;
      all.push(target);
      if (type === "Directory") present.push(target);
    }
  });
  const subfolders = Effect.fnUntraced(function* (folder: string, names: ReadonlyArray<string>) {
    const looked = names
      .filter((name) => !name.startsWith(".") && name !== "node_modules")
      .slice(0, entriesLeft);
    entriesLeft -= looked.length;
    const found = yield* Effect.forEach(
      looked,
      (name) =>
        Effect.map(typeOf(within(folder, name)), (type) => (type === "Directory" ? [name] : [])),
      { concurrency: 32 },
    );
    return found.flat().map((name) => within(folder, name));
  });

  // Unreal Build Tool leaves a receipt in each platform folder it writes. Without one, or without
  // the source to build again, the binaries may be the only copy.
  const addBuiltBinaries = Effect.fnUntraced(function* (
    project: string,
    names: ReadonlyArray<string>,
  ) {
    if (!names.includes("Source") || (yield* typeOf(within(project, "Binaries"))) !== "Directory")
      return;
    const binaries = within(project, "Binaries");
    for (const platform of yield* list(binaries)) {
      const built = (yield* list(within(binaries, platform))).some((name) =>
        /\.(?:modules|target)$/.test(name),
      );
      if (built) yield* add(binaries, [platform]);
    }
  });
  const addPlugins: (folder: string, depth: number) => Effect.Effect<void> = Effect.fnUntraced(
    function* (folder, depth) {
      const names = yield* list(folder);
      if (names.includes(".git")) return;
      if (names.some((name) => name.endsWith(".uplugin")))
        return yield* add(folder, ["Intermediate"]);
      if (depth === MAX_DEPTH) return;
      for (const child of yield* subfolders(folder, names)) yield* addPlugins(child, depth + 1);
    },
  );

  let level = [""];
  for (let depth = 0; depth <= MAX_DEPTH && level.length > 0; depth += 1) {
    const next: string[] = [];
    for (const folder of level) {
      if (folder !== "" && isInside(excludePaths, folder)) continue;
      const names = yield* list(folder);
      // A repository of its own keeps its own checkpoints.
      if (folder !== "" && names.includes(".git")) continue;
      if (names.some((name) => name.endsWith(".uproject"))) {
        yield* add(folder, UNREAL_FOLDERS);
        yield* addBuiltBinaries(folder, names);
        if ((yield* typeOf(within(folder, "Plugins"))) === "Directory")
          yield* addPlugins(within(folder, "Plugins"), 0);
      } else if (
        names.includes("Assets") &&
        names.includes("ProjectSettings") &&
        (yield* typeOf(within(folder, "ProjectSettings/ProjectVersion.txt"))) === "File"
      ) {
        yield* add(folder, UNITY_FOLDERS);
      } else if (names.includes("project.godot")) {
        yield* add(folder, GODOT_FOLDERS);
      } else if (depth < MAX_DEPTH) {
        next.push(...(yield* subfolders(folder, names)));
      }
    }
    level = next;
  }
  return { present, all } satisfies LeftOutFolders;
});
