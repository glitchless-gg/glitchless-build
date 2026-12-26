import type { ProjectListEntriesInput, ProjectListEntriesResult } from "@t3tools/contracts";
import { discoverPlayVersions, gameRoot } from "./PlayVersions.ts";
import { inspectStarter } from "./NewGame.ts";
import { inspectGameTech } from "./GameTech.ts";
import { GAME_BOARD_PATH_LIMIT, GameDesignImage, GameDesignVersion } from "@t3tools/contracts";
import { resolveDesignImage, type WriterReport } from "@t3tools/shared/gameDirection";
import * as Effect from "effect/Effect";
import type * as Path from "effect/Path";
import * as Schema from "effect/Schema";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Require regular files and lstat every path segment, including hidden art directories.
import * as NodeFSP from "node:fs/promises";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Canonical paths must use the host filesystem's native separators.
import * as NodePath from "node:path";

const allowed = Schema.is(Schema.Union([GameDesignImage, GameDesignVersion]));
const isVersion = Schema.is(GameDesignVersion);
const isImage = Schema.is(GameDesignImage);

// Chat text is read more strictly than a file name: a short made-up key is dropped too.
export const privateText =
  /(?:bearer|token|password|passwd|secret|api[ _-]?key|authorization|credentials?|private[ _-]?key|session[ _-]?id|cookies?)\b|(?<![a-z0-9])(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA)[a-z0-9_-]{6,}|[a-z0-9_+-]{40,}|https?:|file:|data:|@|\\|[<>]|(?:^|\s)\$\w+|\.env\b/iu;

// "secret-level" and "token_hunt" are places in a game. "secret.png", "secret-key" and
// "access-token" may show something private.
const gameWord =
  /(?<!(?:access|api|auth|client|refresh)[ _-]?)(?<![a-z])(?:secret|token|cookie)[ _-](?=[a-z]{3})(?!(?:api|access|auth|keys?|token|secret|value)\b)/giu;

export function privateFile(path: string) {
  // Build named the playable folder, so its length says nothing about a key.
  const name = path
    .replace(/^playable-([a-z0-9-]{1,48})-[a-zA-Z0-9]{6}(?=\/)/, "$1")
    .replace(gameWord, "");
  const words = name.replaceAll("_", " ");
  return privateText.test(name) || privateText.test(words) || /\bprivate\b/i.test(words);
}

// Only inspect the game's designated capture and art folders. Never
// follow a redirect or recursively walk source trees on a workspace change.
async function namesIn(root: string, dir: string, folders = false) {
  const target = NodePath.join(root, dir);
  const names: string[] = [];
  try {
    if ((await NodeFSP.realpath(target)) !== target) return [];
    let budget = 256;
    for await (const item of await NodeFSP.opendir(target)) {
      if (folders ? item.isDirectory() : item.isFile()) names.push(item.name);
      if (--budget === 0) break;
    }
  } catch {
    return [];
  }
  return names;
}

async function ordinaryFile(root: string, name: string) {
  const target = NodePath.join(root, name);
  try {
    if ((await NodeFSP.realpath(target)) !== target) return;
    const st = await NodeFSP.lstat(target);
    if (st.isFile() && st.nlink === 1 && st.size > 0 && st.size <= 12 * 1024 * 1024)
      return st.mtimeMs;
  } catch {
    return;
  }
}

async function storyFiles(root: string, dir: string, art = false) {
  const choices = (await namesIn(root, dir))
    .filter(
      (name) =>
        !privateFile(name) &&
        isImage(dir + "/" + name) &&
        (art
          ? /[-_]preview\./i.test(name)
          : /^(?:\d{1,3}[a-z]?[-_ ]|(?:opening|action|payoff|gameplay|playtest|frame|screenshot)[._ -])/i.test(
              name,
            )),
    )
    .sort()
    .slice(0, 12);
  const images = [];
  for (const name of choices) {
    const path = dir + "/" + name;
    const time = await ordinaryFile(root, path);
    if (time !== undefined) images.push({ path, time, name });
  }
  return images;
}

// Do not combine different versions into a fictional sequence. A creator's
// chosen version takes precedence, even if a different take was edited later.
export const storyVisuals = Effect.fn("storyVisuals")(function* (cwd: string, version?: string) {
  const root = yield* Effect.promise(() => gameRoot(cwd).catch(() => undefined));
  if (!root) return [];
  const versions =
    version && isVersion(version)
      ? [version]
      : [
          "index.html",
          ...(yield* Effect.promise(() => namesIn(root, "", true)))
            .map((name) => name + "/index.html")
            .filter(isVersion)
            .slice(0, 8),
        ];
  const shots = yield* Effect.forEach(
    versions,
    (file) =>
      Effect.promise(async () => {
        const prefix = file.slice(0, file.lastIndexOf("/") + 1);
        const slug = prefix.replace(/^playable-/, "").replace(/-[a-zA-Z0-9]{6}\/$/, "");
        if (prefix && (privateFile(slug) || !(await ordinaryFile(root, file)))) return [];
        return storyFiles(root, prefix + "captures");
      }),
    { concurrency: 3 },
  );
  const latest = (files: (typeof shots)[number]) => Math.max(0, ...files.map((f) => f.time));
  const sequence = shots.sort((a, b) => latest(b) - latest(a))[0] ?? [];
  const main = ["opening", "action", "payoff"]
    .map((action) =>
      sequence.find(
        (f) =>
          f.name
            .replace(/^\d+[-_ ]/, "")
            .split(".")[0]
            ?.toLowerCase() === action,
      ),
    )
    .filter((f) => f !== undefined);
  const models = yield* Effect.promise(() => storyFiles(root, "art/models/previews", true));
  return [...(main.length === 3 ? main : sequence.slice(0, 3)), ...models.slice(0, 2)].map(
    (i) => i.path,
  );
});

// Creator-requested edits can also pick up new art before the next handoff.
// Only return names. Keep the same restrictions as automatic story frames.
export const designArtFiles = (root: string) =>
  Effect.promise(async () =>
    (await namesIn(root, "art"))
      .filter((name) => !privateFile(name) && isImage("art/" + name))
      .sort()
      .slice(0, 12)
      .map((name) => "art/" + name),
  );

// Called at handoff and again when the board opens. A named file may have
// disappeared, been replaced by a symlink or live in a different checkout.
// This is discovery only. File reads still require the normal asset grant.
export const verifyDesignAssets = Effect.fn("verifyDesignAssets")(function* (
  path: Path.Path,
  cwd: string,
  names: readonly string[],
) {
  const root = yield* Effect.promise(() => NodeFSP.realpath(cwd).catch(() => null));
  if (!root) return [];
  const checks = yield* Effect.forEach(
    [...new Set(names)].slice(0, GAME_BOARD_PATH_LIMIT),
    (name) =>
      Effect.promise(async () => {
        if (!allowed(name)) return [];
        const parts = name.split("/");
        let file = root;
        for (const [i, part] of parts.entries()) {
          file = path.join(file, part);
          const stat = await NodeFSP.lstat(file).catch(() => null);
          if (i === parts.length - 1 ? !stat?.isFile() || stat.nlink !== 1 : !stat?.isDirectory())
            return [];
        }
        return (await NodeFSP.realpath(file).catch(() => null)) === file ? [name] : [];
      }),
    { concurrency: 4 },
  );
  return checks.flat();
});

export function verifiedReport(report: WriterReport, assets: readonly string[]): WriterReport {
  const { beats, version, cover: requestedCover, ...doc } = report;
  function resolve(name: string) {
    return resolveDesignImage(name, assets);
  }
  const cover = requestedCover && resolve(requestedCover);
  return {
    ...doc,
    ...(cover ? { cover } : {}),
    ...(report.round
      ? {
          round: {
            ...report.round,
            images: report.round.images.flatMap((image) => {
              const path = resolve(image.path);
              return path ? [{ ...image, path }] : [];
            }),
            options: report.round.options.map(({ version: file, ...option }) =>
              file && assets.includes(file) ? { ...option, version: file } : option,
            ),
          },
        }
      : {}),
    ...(report.storyboard
      ? {
          storyboard: {
            ...report.storyboard,
            images: [...new Set(report.storyboard.images.flatMap((image) => resolve(image) ?? []))],
          },
        }
      : {}),
    ...(version && assets.includes(version) ? { version } : {}),
    ...(beats
      ? {
          beats: beats.map(({ image: name, ...beat }) => {
            const image = name && resolve(name);
            return image ? { ...beat, image } : beat;
          }),
        }
      : {}),
  };
}

// Art, tech and launch discovery can be requested in the same root listing.
// A cover check must never turn the empty browser starter into a playable.
export const inspectGameEntries = Effect.fn("inspectGameEntries")(function* (
  path: Path.Path,
  projectsRoot: string,
  input: ProjectListEntriesInput,
  listing: ProjectListEntriesResult,
) {
  const { cwd, directoryPath, designAssets, storyVersion } = input;
  const starter =
    !directoryPath && !listing.truncated
      ? yield* inspectStarter(
          path,
          projectsRoot,
          cwd,
          listing.entries.map((entry) => entry.path),
        )
      : undefined;
  const visuals = directoryPath === "" && (designAssets?.length || storyVersion);
  const play =
    directoryPath === "" && (input.includePlayVersions || input.includeGameTech)
      ? yield* Effect.promise(() => discoverPlayVersions(cwd).catch(() => undefined))
      : undefined;
  return {
    ...listing,
    ...(starter ? { gameStarter: starter } : {}),
    ...(input.includePlayVersions && play
      ? {
          playVersions: play.versions,
          ...(play.problems.length ? { playProblems: play.problems } : {}),
        }
      : {}),
    ...(visuals ? { designAssets: yield* verifyDesignAssets(path, cwd, designAssets ?? []) } : {}),
    ...(visuals && storyVersion ? { storyVisuals: yield* storyVisuals(cwd, storyVersion) } : {}),
    ...(input.includeGameTech
      ? {
          gameTech: yield* inspectGameTech(
            path,
            cwd,
            directoryPath ?? "",
            listing.entries.filter((e) => !e.ignored).map((e) => path.basename(e.path)),
            play?.versions,
          ),
        }
      : {}),
  };
});
