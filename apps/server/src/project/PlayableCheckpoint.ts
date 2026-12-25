import type { PlayableCheckpoint, PlayableRequest, PlayableSnapshot } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import {
  mediaFileRevision,
  openMediaFile,
  readMediaFileHeader,
  readFileRevision,
} from "../assets/MediaFile.ts";
import { WorkspacePreviewRevisions } from "../assets/WorkspacePreviewRevisions.ts";
import { makeIsServerInternalPath } from "../auth/serverInternalPaths.ts";
import { VcsProcess, WORKSPACE_GIT_HARDENED_CONFIG_ARGS } from "../vcs/VcsProcess.ts";
import { inspectStarter, starterPage } from "./NewGame.ts";

const ref = "refs/glitchless/playables";
const maxFile = 64 * 1024 * 1024;
const maxTotal = 512 * 1024 * 1024;
const limit = 4096;
const copyConcurrency = 8;

// Studio can list a whole library without spawning Git, opening previews or walking game trees.
// This is a hint only. The play action must still validate the commit and its files.
export const playableHead = Effect.fn("PlayableCheckpoint.head")(
  function* (projectsRoot: string, project: string) {
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    if (path.dirname(path.resolve(project)) !== path.resolve(projectsRoot)) return;
    const cwd = path.join(yield* fs.realPath(projectsRoot), path.basename(project));
    if ((yield* fs.realPath(project)) !== cwd) return;
    const read = (name: string, limit: number) =>
      Effect.scoped(
        Effect.gen(function* () {
          const file = path.join(cwd, ".git", name);
          if ((yield* fs.realPath(file)) !== file) return;
          const opened = yield* openMediaFile(file);
          if (!opened || opened.info.nlink !== 1n || opened.info.size > BigInt(limit)) return;
          const bytes = yield* readMediaFileHeader(file, opened, Number(opened.info.size));
          return new TextDecoder().decode(bytes);
        }),
      );
    const loose = yield* fs.exists(path.join(cwd, ".git", ref));
    const commit = loose
      ? /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.exec((yield* read(ref, 66))?.trim() ?? "")?.[0]
      : /^([a-f0-9]{40}|[a-f0-9]{64}) refs\/glitchless\/playables$/m.exec(
          (yield* read("packed-refs", 1024 * 1024)) ?? "",
        )?.[1];
    if (!commit) return;
    const starter = yield* inspectStarter(path, projectsRoot, project, ["glitchless.build.json"]);
    if (starter?.engine === "web" || starter?.engine === "undecided") return commit;
  },
  Effect.orElseSucceed(() => undefined),
);

function safePart(part: string) {
  return (
    /^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*$/u.test(part) &&
    !/[. ]$/.test(part) &&
    !/^node_modules(?:[_. -]|$)/i.test(part)
  );
}

// A file the game loads or names is part of it, whatever it is called. Files found by looking
// through a folder may be the creator's own, so these names stay out.
const looksPrivate = (name: string) =>
  /(?:^|\/)(?:credentials?|secrets?|private|passwords?)(?:[_. /-]|$)/i.test(name);

// Older versions of Build hide the whole history if it has an entry they refuse.
const refusedEntry =
  /(?:^|\/)(?:credentials?|secrets?|private|passwords?|tokens?|auth|config|keys?)(?:[_. /-]|$)/i;

function safeEntry(name: string) {
  const parts = name.split("/");
  return (
    name.length <= 240 &&
    parts.length <= 9 &&
    parts.at(-1) === "index.html" &&
    !refusedEntry.test(name) &&
    parts.every(safePart)
  );
}

function safeName(name: string) {
  return (
    name.length <= 240 &&
    name.split("/").every(safePart) &&
    (name === "index.html" ||
      /\.(?:m?js|css|ttf|woff2?|otf|glb|vrm|avif|gif|ico|jpe?g|png|svg|webp|m4v|mp4|ogv|webm|aac|flac|m4a|mp3|oga|ogg|opus|wav)$/i.test(
        name,
      ))
  );
}

type Result = {
  history: readonly PlayableCheckpoint[];
  snapshot?: PlayableSnapshot;
  restored?: string;
  stale?: boolean;
};

const mediaFolders = [
  "assets",
  "art",
  "audio",
  "images",
  "models",
  "sounds",
  "sprites",
  "textures",
];
const isCode = /\.(?:m?js|css|html)$/i;
// Build makes a playable folder for one version, so everything in it is that game. Any other folder
// may hold the creator's own files, so take only what the page links to.
const ownsFolder = (base: string) => /^playable-[^/\\]+$/.test(base);
// Screenshots from playtests aren't part of the game.
const isCapture = (name: string) => name.startsWith("captures/");

function localLinks(path: Path.Path, name: string, text: string) {
  const parent = path.dirname(name);
  return Array.from(
    text.matchAll(
      /["'`(=]([\p{L}\p{N}_. -][\p{L}\p{N}_. /-]{0,239}\.[a-z0-9]{2,5})(?=["'`)#?\s>])/giu,
    ),
    (match) => path.join(parent, match[1]!).split(path.sep).join("/"),
  ).filter(safeName);
}

const emptyEntry = (text: string) =>
  !text.trim() || text.replaceAll("\r\n", "\n").trim() === starterPage.trim();

// An unfinished build has no trustworthy request trace yet. Follow local links
// from its entry and include late-loaded game media, never the whole checkout.
const snapshotWorkingTree = Effect.fn("PlayableCheckpoint.snapshotWorkingTree")(function* (
  owner: string,
  cwd: string,
  sourcePath: string,
  ignored: (relative: string[]) => Effect.Effect<ReadonlySet<string> | null>,
) {
  if (!safeEntry(sourcePath)) return null;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const internal = yield* makeIsServerInternalPath;
  const base = path.dirname(sourcePath);
  const root = path.join(cwd, base);
  if ((yield* fs.realPath(root)) !== root || (yield* internal(root))) return null;
  const preview = yield* WorkspacePreviewRevisions;
  const lease = yield* preview.snapshots.begin(owner, cwd, "wip", sourcePath);
  if (!lease) return null;
  const pending = new Set(["index.html"]);
  const seen = new Set<string>();
  const directories = ownsFolder(base) ? [""] : [...mediaFolders];
  let scanned = 0;
  for (const folder of directories) {
    const directory = path.join(root, folder);
    if (
      !(yield* fs.exists(directory)) ||
      (yield* fs.realPath(directory)) !== directory ||
      (yield* internal(directory)) ||
      (yield* fs.stat(directory)).type !== "Directory"
    )
      continue;
    for (const file of yield* fs.readDirectory(directory)) {
      if (++scanned > limit * 8) return null;
      const name = folder ? folder + "/" + file : file;
      if (
        !safePart(file) ||
        looksPrivate(file) ||
        name.length > 240 ||
        (!folder && file === "captures")
      )
        continue;
      if (safeName(name) && (ownsFolder(base) || !isCode.test(name))) pending.add(name);
      else if (!file.includes(".") && folder.split("/").length < 8) directories.push(name);
    }
  }
  let bytes = 0;
  const versions = new Map<string, string>();
  const stale = { history: [], stale: true } satisfies Result;
  while (pending.size) {
    if (pending.size + seen.size > limit) return null;
    const names = Array.from(pending);
    pending.clear();
    const toRelative = (name: string) => path.join(base, name).split(path.sep).join("/");
    const skip = yield* ignored(names.map(toRelative));
    if (!skip) return null;
    for (const name of names) {
      if (seen.has(name)) continue;
      seen.add(name);
      const file = path.join(root, name);
      if (skip.has(toRelative(name)) || !(yield* fs.exists(file)) || (yield* internal(file)))
        continue;
      const result = yield* Effect.scoped(
        Effect.gen(function* () {
          const opened = yield* openMediaFile(file);
          if (!opened || opened.info.nlink !== 1n) return "skip";
          const size = Number(opened.info.size);
          bytes += size;
          if (size > maxFile || bytes > maxTotal || !lease.reserve(size)) return "limit";
          const data = yield* readMediaFileHeader(file, opened, size);
          if (data.byteLength !== size) return "stale";
          versions.set(file, mediaFileRevision(opened.info));
          if (isCode.test(name)) {
            const text = new TextDecoder().decode(data);
            if (name === "index.html" && emptyEntry(text)) return "starter";
            for (const link of localLinks(path, name, text)) {
              if (!seen.has(link)) pending.add(link);
              if (pending.size > limit) return "limit";
            }
          }
          const dest = path.join(lease.cwd, name);
          yield* fs.makeDirectory(path.dirname(dest), { recursive: true });
          yield* fs.writeFile(dest, data, { flag: "wx", mode: 0o400 });
          return "ok";
        }),
      );
      if (result === "stale") return stale;
      if (result !== "ok" && result !== "skip") return null;
    }
  }
  if (!versions.has(path.join(root, "index.html"))) return null;
  for (const [file, version] of versions)
    if ((yield* readFileRevision(file)) !== version) return stale;
  return { history: [], snapshot: yield* lease.publish } satisfies Result;
});

// A playable is an independent Git history. Never mark a creator's edits staged,
// touch their branch, run hooks/filters or check anything out over their game.
export const playableCheckpoint = Effect.fn("PlayableCheckpoint.apply")(
  function* (
    projectsRoot: string,
    project: string,
    request: Exclude<PlayableRequest, { action: "check" }>,
  ) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const git = yield* VcsProcess;
    const preview = yield* WorkspacePreviewRevisions;
    if (request.action === "release") {
      yield* preview.snapshots.release(project, request.id);
      return { history: [] } satisfies Result;
    }
    const cwd = yield* fs.realPath(project);
    if (path.join(yield* fs.realPath(path.dirname(project)), path.basename(project)) !== cwd)
      return null;
    if (request.action !== "snapshot") {
      const starter = yield* inspectStarter(path, projectsRoot, project, ["glitchless.build.json"]);
      if (!starter || (starter.engine !== "web" && starter.engine !== "undecided")) return null;
      if (path.dirname(cwd) !== (yield* fs.realPath(projectsRoot))) return null;
    }
    const dotGit = path.join(cwd, ".git");
    if (request.action === "snapshot" && !(yield* fs.exists(dotGit)))
      return yield* snapshotWorkingTree(project, cwd, request.path, () =>
        Effect.succeed(new Set<string>()),
      );
    if ((yield* fs.realPath(dotGit)) !== dotGit || (yield* fs.stat(dotGit)).type !== "Directory")
      return null;
    const temp = yield* fs.makeTempDirectoryScoped({ prefix: "glitchless-playable-" });
    const run = (
      args: string[],
      options: {
        stdin?: string;
        stdinBytes?: Uint8Array;
        onStdoutChunk?: (chunk: Uint8Array) => void;
        allowNonZeroExit?: boolean;
        outputMode?: "truncate";
      } = {},
    ) =>
      git
        .run({
          ...options,
          operation: "PlayableCheckpoint",
          command: "git",
          cwd,
          args: [
            ...WORKSPACE_GIT_HARDENED_CONFIG_ARGS,
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "commit.gpgSign=false",
            "--no-replace-objects",
            "--git-dir=" + dotGit,
            "--work-tree=" + cwd,
            ...args,
          ],
          env: {
            GIT_INDEX_FILE: path.join(temp, "index"),
            GIT_OPTIONAL_LOCKS: "0",
            GIT_TERMINAL_PROMPT: "0",
            GIT_NO_LAZY_FETCH: "1",
            GIT_AUTHOR_NAME: "Glitchless Build",
            GIT_AUTHOR_EMAIL: "build@localhost",
            GIT_COMMITTER_NAME: "Glitchless Build",
            GIT_COMMITTER_EMAIL: "build@localhost",
          },
          outputMode: options.outputMode ?? "error",
        })
        .pipe(Effect.map((r) => (r.exitCode > 1 ? "error" : r.stdout)));
    if (request.action === "snapshot")
      return yield* snapshotWorkingTree(project, cwd, request.path, (relative) =>
        run(["check-ignore", "--no-index", "--stdin", "-z"], {
          stdin: relative.join("\0") + "\0",
          allowNonZeroExit: true,
        }).pipe(
          Effect.map((value) => (value === "error" ? null : new Set(value.split("\0")))),
          Effect.orElseSucceed(() => null),
        ),
      );
    const tip = (yield* run(["for-each-ref", "--format=%(refname) %(objectname)", ref])).trim();
    const history: PlayableCheckpoint[] = [];
    let previousTree: string | undefined;
    if (tip) {
      // A save number counts checkpoints, not game versions. Read each original
      // entry alongside its subject, including saves made by older clients.
      const log = yield* run([
        "log",
        "--first-parent",
        "-40",
        "-z",
        "--format=%H %T %s%x00%b",
        ref,
      ]);
      const records = log.split("\0");
      for (let i = 0; i + 1 < records.length; i += 2) {
        const match =
          /^([a-f0-9]{40,64}) ([a-f0-9]{40,64}) Playable #(\d{1,8})(?: (v\d{1,5}(?:\.\d{1,5}){1,3}))?$/.exec(
            records[i]!,
          );
        const sourcePath = /^Glitchless-Entry: (.+)$/m.exec(records[i + 1]!)?.[1] ?? "index.html";
        if (!match || !safeEntry(sourcePath)) return null;
        previousTree ??= match[2];
        history.push({
          commit: match[1]!,
          number: Number(match[3]),
          sourcePath,
          ...(match[4] ? { version: match[4] } : {}),
        });
      }
      if (tip !== ref + " " + history[0]?.commit) return null;
    }
    if (request.action === "history") return { history } satisfies Result;
    if (request.action === "restore" || request.action === "play") {
      const saved = history.find((item) => item.commit === request.commit);
      if (!saved?.sourcePath) return null;
      const tree = yield* run(["ls-tree", "-l", "-r", "-z", request.commit]);
      const files: { name: string; id: string; size: number }[] = [];
      let total = 0;
      for (const entry of tree.split("\0").filter(Boolean)) {
        const item = /^100644 blob ([a-f0-9]{40,64}) +(\d+)\t(.+)$/.exec(entry);
        if (!item || !safeName(item[3]!) || files.length >= limit) return null;
        const size = Number(item[2]);
        total += size;
        if (size > maxFile || total > maxTotal) return null;
        files.push({ id: item[1]!, name: item[3]!, size });
      }
      if (!files.some((f) => f.name === "index.html")) return null;
      const lease =
        request.action === "play"
          ? yield* preview.snapshots.begin(project, cwd, "tested", saved.sourcePath)
          : null;
      if (request.action === "play" && !lease?.reserve(total)) return null;
      const directory =
        lease?.cwd ??
        (yield* fs.makeTempDirectory({
          directory: cwd,
          prefix: "playable-recovery-",
        }));
      // Workspace discovery considers a recovery playable only once index.html exists.
      const copyFile = Effect.fnUntraced(function* (file: (typeof files)[number]) {
        const chunks: Uint8Array[] = [];
        let length = 0;
        yield* run(["cat-file", "blob", file.id], {
          outputMode: "truncate",
          onStdoutChunk: (chunk) => {
            length += chunk.length;
            if (length <= file.size) chunks.push(chunk);
          },
        });
        if (length !== file.size) return false;
        const destination = path.join(directory, file.name);
        const parent = path.dirname(destination);
        yield* fs.makeDirectory(parent, { recursive: true });
        if ((yield* fs.realPath(parent)) !== parent) return false;
        const staged =
          !lease && file.name === "index.html" ? path.join(directory, ".index.tmp") : destination;
        yield* fs.writeFile(staged, Buffer.concat(chunks), {
          flag: "wx",
          ...(lease ? { mode: 0o400 } : {}),
        });
        if (destination !== staged) {
          yield* fs.link(staged, destination);
          yield* fs.remove(staged).pipe(Effect.ignore);
        }
        return true;
      });
      const [entry, rest] = [true, false].map((first) =>
        files.filter((file) => (file.name === "index.html") === first),
      );
      for (const batch of [rest!, entry!]) {
        const copied = yield* Effect.forEach(batch, copyFile, { concurrency: copyConcurrency });
        if (copied.includes(false)) return null;
      }
      if (lease) return { history, snapshot: yield* lease.publish } satisfies Result;
      return { history, restored: path.basename(directory) + "/index.html" } satisfies Result;
    }
    // One unreadable entry hides every older copy, so never save a path history would refuse.
    if (!safeEntry(request.path)) return null;
    const document = { workspaceRoot: cwd, entryRelativePath: path.normalize(request.path) };
    const observed = yield* preview.filesAt(document, request.revision);
    const stale = { history, stale: true } satisfies Result;
    if (!observed || !observed.get(document.entryRelativePath)) return stale;
    const base = path.dirname(document.entryRelativePath);
    const directory = path.join(cwd, base);
    if ((yield* fs.realPath(directory)) !== directory) return null;
    const paths = new Set<string>();
    for (const [relative, revision] of observed) {
      // Old entries no longer requested by this version may have been deleted.
      if (!revision) continue;
      const name = path.relative(directory, path.join(cwd, relative)).split(path.sep).join("/");
      if (!safeName(name)) return null;
      paths.add(name);
    }
    // A later level can load its code and media only after the first screen. Under our
    // empty private index --others includes files tracked in the real index.
    // Reading either the real index or HEAD would sweep in deleted assets.
    const media = yield* run([
      "ls-files",
      "--others",
      "--exclude-standard",
      "-z",
      "--",
      ...(ownsFolder(base) ? [base] : mediaFolders.map((folder) => path.join(base, folder))),
    ]);
    for (const relative of media.split("\0").filter(Boolean)) {
      const name = path.relative(directory, path.join(cwd, relative)).split(path.sep).join("/");
      if (
        safeName(name) &&
        !looksPrivate(name) &&
        !isCapture(name) &&
        (ownsFolder(base) || !isCode.test(name))
      )
        paths.add(name);
    }
    const toRelative = (name: string) => path.join(base, name).split(path.sep).join("/");
    let unread = [...paths].filter((name) => isCode.test(name));
    while (unread.length && paths.size <= limit) {
      const links = new Map<string, string>();
      for (const name of unread) {
        const text = yield* fs.readFileString(path.join(directory, name));
        for (const link of localLinks(path, name, text))
          if (!paths.has(link) && (yield* fs.exists(path.join(directory, link))))
            links.set(toRelative(link), link);
      }
      if (!links.size) break;
      const skipped = yield* run(["check-ignore", "--no-index", "--stdin", "-z"], {
        stdin: [...links.keys()].join("\0") + "\0",
        allowNonZeroExit: true,
      });
      for (const relative of skipped.split("\0")) links.delete(relative);
      unread = [...links.values()].filter((name) => isCode.test(name));
      for (const link of links.values()) paths.add(link);
    }
    if (paths.size > limit) return null;
    const selected = [...paths].map((name) => ({
      name,
      relative: toRelative(name),
    }));
    const ignored = yield* run(["check-ignore", "--no-index", "--stdin", "-z"], {
      stdin: selected.map((f) => f.relative + "\0").join(""),
      allowNonZeroExit: true,
    });
    if (ignored) return null;
    const index: string[] = [];
    const dependencies = new Map<string, string>();
    let bytes = 0;
    const save = ({ name, relative }: (typeof selected)[number]) => {
      const file = path.join(cwd, relative);
      return Effect.scoped(
        Effect.gen(function* () {
          const opened = yield* openMediaFile(file);
          if (!opened || opened.info.nlink !== 1n || opened.info.size > BigInt(maxFile))
            return null;
          if (
            observed.has(path.normalize(relative)) &&
            observed.get(path.normalize(relative)) !== mediaFileRevision(opened.info)
          )
            return null;
          if (!observed.has(path.normalize(relative)))
            dependencies.set(file, mediaFileRevision(opened.info));
          const size = Number(opened.info.size);
          bytes += size;
          if (bytes > maxTotal) return null;
          const data = yield* readMediaFileHeader(file, opened, size);
          if (data.length !== size) return null;
          if (name === "index.html" && emptyEntry(new TextDecoder().decode(data))) return null;
          return (yield* run(["hash-object", "--no-filters", "-w", "--stdin"], {
            stdinBytes: data,
          })).trim();
        }),
      );
    };
    const blobs = yield* Effect.forEach(selected, save, { concurrency: copyConcurrency });
    for (const [i, blob] of blobs.entries()) {
      if (!blob) return null;
      index.push("100644 " + blob + "\t" + selected[i]!.name + "\0");
    }
    yield* run(["update-index", "-z", "--index-info"], { stdin: index.join("") });
    const tree = (yield* run(["write-tree"])).trim();
    for (const [file, revision] of dependencies)
      if ((yield* readFileRevision(file)) !== revision) return stale;
    if (!(yield* preview.filesAt(document, request.revision))) return stale;
    const previous = history[0]?.commit;
    if (tree === previousTree && previous && history[0]?.sourcePath === request.path)
      return { history } satisfies Result;
    const number = (history[0]?.number ?? 0) + 1;
    const version = request.version ? "v" + request.version.replace(/^v/, "") : undefined;
    const title = "Playable #" + number + (version ? " " + version : "");
    const commit = (yield* run([
      "commit-tree",
      tree,
      ...(previous ? ["-p", previous] : []),
      "-m",
      title,
      ...(request.path === "index.html" ? [] : ["-m", "Glitchless-Entry: " + request.path]),
    ])).trim();
    yield* run(["update-ref", "--no-deref", ref, commit, previous ?? "0".repeat(commit.length)]);
    return {
      history: [
        { commit, number, sourcePath: request.path, ...(version ? { version } : {}) },
        ...history,
      ].slice(0, 40),
    } satisfies Result;
  },
  Effect.scoped,
  Effect.orElseSucceed(() => null),
);
