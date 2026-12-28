import {
  isOrchestrationV2WorkActive,
  PlayVersion,
  type PlayVersionProblem,
} from "@t3tools/contracts";
import { playHandoffs } from "@t3tools/shared/gamePlay";
import * as Schema from "effect/Schema";
import * as HostProcess from "@t3tools/shared/HostProcess";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Convert only a checked in-memory binary plist with the platform utility, never a path supplied by the game.
import * as NodeChildProcess from "node:child_process";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Only the digest of the checked route and file identities crosses the wire.
import * as NodeCrypto from "node:crypto";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Reject links and special files before opening bounded, nonblocking descriptors.
import * as NodeFSP from "node:fs/promises";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Canonicalize against the host's filesystem, keeping wire paths relative and slash-separated.
import * as NodePath from "node:path";
import { SaxesParser } from "saxes";

type Engine = PlayVersion["engine"];
const take = /^playable-([a-z0-9-]{1,48})-[a-zA-Z0-9]{6}$/;
const isIdentifier = (value: unknown): value is string =>
  typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(value);
const isAction = (value: unknown): value is string =>
  typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(value);
const isEngine = Schema.is(PlayVersion.fields.engine);
const mapPath = ".glitchless/play.json";
const mapLimit = 32;
const problemLimit = 32;

const digest = (value: unknown) =>
  NodeCrypto.createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 32);
// A real key has a provider prefix at the start of a word and a long random tail.
// "mask-powers" and "task-list" are ordinary names.
const providerKey =
  /(?<![a-z0-9])(?:(?:sk-|glpat-|gl_sk_|[rs]k_live_)[a-z0-9_-]{16,}|(?:gh[pousr]_|github_pat_|xox[baprs]-)[a-z0-9_-]{6,}|AKIA[a-z0-9]{12,}|AIza[a-z0-9_-]{30,})/i;
const labeledSecret =
  /\b(?:bearer\s+|(?:password|passwd|secret|token|(?:api|private)[ _-]?key)\s*[:=]\s*)(?=\S*\d)\S{8,}/i;
const looksSecret = (value: string) =>
  providerKey.test(value) || labeledSecret.test(value) || /(?=[a-z]*\d)[a-z0-9]{40,}/i.test(value);
// A game can be about tokens, secrets or cookies. A file named only that, or named
// after a login, is not a game.
const privateName =
  /(?:^|[ _.-])(?:authorization|bearer|credentials?|password|passwd|(?:api|private)[ _-]?key|session[ _-]?id|(?:access|api|auth|client|refresh)[ _-]?(?:secret|token))(?:[ _.-]|$)|^(?:cookies?|secret|token)(?:\.|$)|[a-z0-9]{40,}/i;
function safePath(relative: string) {
  const parts = relative.split("/");
  return (
    relative.length <= 512 &&
    parts.length <= 16 &&
    parts.every(
      (part) =>
        /^[\p{L}\p{N}_][\p{L}\p{M}\p{N} _.,'’()+-]*$/u.test(part) &&
        !/[. ]$/.test(part) &&
        !/^(?:con|aux|nul|prn|com\d|lpt\d)(?:\.|$)/i.test(part) &&
        !privateName.test(part) &&
        !providerKey.test(part),
    )
  );
}

// The creator chose this folder, so it may be a link to another drive. Resolve it once
// and compare every path below it with the real folder.
export async function gameRoot(cwd: string) {
  if (!NodePath.isAbsolute(cwd)) return;
  const root = await NodeFSP.realpath(cwd);
  if (root !== NodePath.parse(root).root && (await NodeFSP.lstat(root)).isDirectory()) return root;
}

async function checked(root: string, relative: string, directory = false) {
  let path = root;
  const parts = relative.split("/");
  for (const [index, part] of parts.entries()) {
    path = NodePath.join(path, part);
    const info = await NodeFSP.lstat(path);
    if (index + 1 < parts.length || directory) {
      if (!info.isDirectory()) return;
    } else if (!info.isFile() || info.nlink !== 1 || !info.size) return;
    if (index + 1 === parts.length && (await NodeFSP.realpath(path)) === path) {
      const stamp = digest([info.dev, info.ino, info.mode, info.size, info.mtimeMs, info.ctimeMs]);
      return { path, info, stamp };
    }
  }
}

type Entry = NonNullable<Awaited<ReturnType<typeof checked>>>;
async function read(entry: Entry, limit: number, prefix = false) {
  if (!prefix && entry.info.size > limit) return;
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = NodeFSP.constants;
  const handle = await NodeFSP.open(entry.path, O_RDONLY | (O_NOFOLLOW ?? 0) | (O_NONBLOCK ?? 0));
  try {
    const stat = await handle.stat();
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.dev !== entry.info.dev ||
      stat.ino !== entry.info.ino ||
      stat.size !== entry.info.size ||
      stat.ctimeMs !== entry.info.ctimeMs ||
      (await NodeFSP.realpath(entry.path)) !== entry.path
    )
      return;
    const bytes = Buffer.alloc(Math.min(stat.size, limit));
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    if (bytesRead === bytes.length) return bytes;
  } finally {
    await handle.close();
  }
}

type MapEntry = Pick<PlayVersion, "id" | "name" | "engine" | "path" | "action" | "hidden">;
type PlayMap = {
  versions: MapEntry[];
  // Where each listed version is in the file, counting from one.
  positions: Map<string, number>;
  problems: PlayVersionProblem[];
  default?: string;
  // The file names a default that is not in the list.
  lostDefault?: boolean;
  stamp?: string;
  savedAt?: number;
};

// Keep what the creator can read. A name is only a label, so repair it instead of
// losing a playable version over it.
function displayName(value: unknown) {
  if (typeof value !== "string" || looksSecret(value)) return;
  const name = value
    .replace(/[^\p{L}\p{M}\p{N} .,'’_!&()+:·–—-]+/gu, " ")
    .replace(/ {2,}/g, " ")
    .replace(/^[^\p{L}\p{N}]+/u, "")
    .slice(0, 80)
    .replace(/[\ud800-\udbff]$/, "")
    .trim();
  return name || undefined;
}

function mapEntry(value: unknown, position: number, taken: ReadonlyMap<string, number>) {
  const raw: Record<string, unknown> =
    value && typeof value === "object" && !Array.isArray(value) ? { ...value } : {};
  const { id, name, engine, path, action, hidden } = raw;
  const entry =
    displayName(name) ?? (isIdentifier(id) && !looksSecret(id) ? id.slice(0, 80) : undefined);
  const problem = (
    reason: PlayVersionProblem["reason"],
    field?: PlayVersionProblem["field"],
  ): PlayVersionProblem => ({
    reason,
    position,
    ...(entry ? { entry } : {}),
    ...(field ? { field } : {}),
  });
  if (!Object.keys(raw).length) return problem("entry");
  for (const field of ["id", "name", "path", "action"] as const) {
    const text = raw[field];
    if (typeof text === "string" && looksSecret(text)) return problem("secret", field);
  }
  if (!isIdentifier(id)) return problem("id");
  if (taken.has(id)) return problem("duplicate");
  if (!isEngine(engine)) return problem("engine");
  if ((path === undefined) === (action === undefined)) return problem("target");
  const label = {
    id,
    name: entry ?? id.slice(0, 80),
    engine,
    ...(hidden === true ? { hidden } : {}),
  };
  if (action !== undefined)
    return isAction(action) ? { ...label, path: "", action } : problem("action");
  return typeof path === "string" && safePath(path) ? { ...label, path } : problem("path");
}

const emptyMap = (): PlayMap => ({ versions: [], positions: new Map(), problems: [] });

// One bad entry never hides the others. Name the entry and the field, never the value.
async function playMap(root: string): Promise<PlayMap | undefined> {
  const broken = (reason: PlayVersionProblem["reason"]) => ({
    ...emptyMap(),
    problems: [{ reason }],
  });
  try {
    const info = await NodeFSP.lstat(NodePath.join(root, mapPath)).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
      },
    );
    if (!info) return;
    if (info.isFile() && !info.size) return broken("file-json");
    const file = await checked(root, mapPath);
    if (!file) return broken("file-linked");
    if (file.info.size > 32 * 1024) return broken("file-size");
    const bytes = await read(file, 32 * 1024);
    if (!bytes) return broken("file-unread");
    let text: string, config: unknown;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      config = JSON.parse(text);
    } catch {
      return broken("file-json");
    }
    if (
      !config ||
      typeof config !== "object" ||
      !("versions" in config) ||
      !Array.isArray(config.versions)
    )
      return broken("file-shape");
    const map: PlayMap = {
      ...emptyMap(),
      stamp: digest([text, file.stamp]),
      savedAt: Math.floor(file.info.mtimeMs),
    };
    for (const [index, value] of config.versions.entries()) {
      if (map.versions.length === mapLimit) {
        map.problems.push({ reason: "limit" });
        break;
      }
      const entry = mapEntry(value, index + 1, map.positions);
      if ("reason" in entry) {
        map.problems.push(entry);
        continue;
      }
      map.positions.set(entry.id, index + 1);
      map.versions.push(entry);
    }
    const chosen = "default" in config ? config.default : undefined;
    if (typeof chosen === "string" && map.positions.has(chosen)) map.default = chosen;
    else if (chosen !== undefined && chosen !== null) {
      map.lostDefault = true;
      map.problems.push({ reason: "default" });
    }
    return map;
  } catch {
    return broken("file-unread");
  }
}

// Agents are asked to default to the highest numbered version when nobody picked one.
function newest(versions: readonly MapEntry[]) {
  const number = ({ id, name }: MapEntry) =>
    Number(/(?:^|[^a-z0-9])v(?:ersion)?[ ._-]?(\d{1,5})(?!\d)/i.exec(name + " " + id)?.[1] ?? -1);
  return versions.reduce<MapEntry | undefined>(
    (best, version) => (best && number(best) >= number(version) ? best : version),
    undefined,
  );
}

async function openProblem(
  root: string,
  relative: string,
): Promise<"missing" | "linked" | "unsupported"> {
  let path = root;
  for (const part of relative.split("/")) {
    path = NodePath.join(path, part);
    const info = await NodeFSP.lstat(path).catch(() => undefined);
    if (!info) return "missing";
    if (info.isSymbolicLink() || (info.isFile() && info.nlink !== 1)) return "linked";
  }
  return "unsupported";
}

// The launcher opens a bundle, so check the actual executable named by its
// top-level plist, never a decoy file beside a script or a redirected binary.
function bundleExecutable(xml: string) {
  const parser = new SaxesParser();
  const tags: string[] = [];
  let text = "",
    wanted = false,
    invalid = false;
  let executable: string | undefined;
  parser.on("opentag", ({ name }) => {
    tags.push(name);
    if (tags.length > 64 || (wanted && (tags.length !== 3 || name !== "string"))) invalid = true;
    text = "";
  });
  parser.on("text", (value) => {
    text += value;
  });
  parser.on("closetag", () => {
    const tag = tags.pop();
    if (tags.length !== 2 || tags[0] !== "plist" || tags[1] !== "dict") return;
    if (wanted) {
      if (executable !== undefined) invalid = true;
      executable = text;
    }
    wanted = tag === "key" && text === "CFBundleExecutable";
  });
  parser.write(xml).close();
  if (!invalid && !wanted && executable && !executable.includes("/") && safePath(executable))
    return executable;
}

function plistText(bytes: Buffer): Promise<string> {
  if (bytes.toString("ascii", 0, 8) !== "bplist00") return Promise.resolve(bytes.toString("utf8"));
  if (HostProcess.Platform.defaultValue() !== "darwin") return Promise.resolve("");
  return new Promise((resolve) => {
    const child = NodeChildProcess.execFile(
      "/usr/bin/plutil",
      ["-convert", "xml1", "-o", "-", "-"],
      {
        env: {},
        shell: false,
        timeout: 1500,
        maxBuffer: 256 * 1024,
      },
      (error, stdout) => resolve(error ? "" : stdout),
    );
    child.stdin?.on("error", () => resolve(""));
    child.stdin?.end(bytes);
  });
}

async function nativeBinary(file: Entry, platform: NodeJS.Platform) {
  if (NodePath.sep !== "\\" && !(file.info.mode & 0o111)) return false;
  const header = await read(file, 4096, true);
  if (!header || header.length < 28) return false;
  const magic = header.readUInt32BE(0);
  if (platform === "darwin") {
    if (magic === 0xfeedface || magic === 0xfeedfacf) return header.readUInt32BE(12) === 2;
    if (magic === 0xcefaedfe || magic === 0xcffaedfe) return header.readUInt32LE(12) === 2;
    if (magic !== 0xcafebabe && magic !== 0xcafebabf) return false;
    const count = header.readUInt32BE(4);
    return (
      count > 0 && count <= 32 && header.length >= 8 + count * (magic === 0xcafebabe ? 20 : 32)
    );
  }
  if (
    platform === "linux" &&
    magic === 0x7f454c46 &&
    (header[4] === 1 || header[4] === 2) &&
    (header[5] === 1 || header[5] === 2)
  ) {
    const kind = header[5] === 1 ? header.readUInt16LE(16) : header.readUInt16BE(16);
    return (kind === 2 || kind === 3) && header.length >= (header[4] === 1 ? 52 : 64);
  }
  if (
    platform !== "win32" ||
    !/\.exe$/i.test(file.path) ||
    header.length < 64 ||
    header.readUInt16LE(0) !== 0x5a4d
  )
    return false;
  const offset = header.readUInt32LE(60);
  if (offset < 64 || offset + 24 > header.length || header.readUInt32LE(offset) !== 0x4550)
    return false;
  return (header.readUInt16LE(offset + 22) & 0x2002) === 2;
}

async function inspect(root: string, engine: Engine, path: string, platform: NodeJS.Platform) {
  if (!safePath(path)) return;
  const app = engine === "custom" && /\.app$/i.test(path);
  const entry = await checked(root, path, app);
  if (!entry) return;
  switch (engine) {
    case "web":
      return /\.html?$/i.test(path) ? entry.stamp : undefined;
    case "roblox":
      return /\.rbxlx?$/i.test(path) ? entry.stamp : undefined;
    case "unreal":
      return /\.uproject$/i.test(path) ? entry.stamp : undefined;
    case "unity": {
      if (!/(?:^|\/)ProjectSettings\/ProjectVersion\.txt$/.test(path)) return;
      const assets = await checked(
        root,
        path.slice(0, -"ProjectSettings/ProjectVersion.txt".length) + "Assets",
        true,
      );
      return assets && digest([entry.stamp, assets.info.dev, assets.info.ino]);
    }
    case "godot": {
      if (NodePath.basename(path) !== "project.godot") return;
      const config = (await read(entry, 128 * 1024))?.toString("utf8");
      if (!config) return;
      const scenes = config.split(/\r?\n/).filter((line) => /^\s*run\/main_scene\s*=/.test(line));
      if (scenes.length !== 1) return;
      const scene = /^\s*run\/main_scene\s*=\s*"([^"]+)"\s*(?:;.*)?$/.exec(scenes[0]!)?.[1];
      if (!scene) return;
      if (/^uid:\/\/[a-z0-9]+$/i.test(scene)) return digest([config, entry.stamp]);
      if (!scene.startsWith("res://") || !safePath(scene.slice(6))) return;
      const main = await checked(NodePath.dirname(entry.path), scene.slice(6));
      return main && digest([config, entry.stamp, main.stamp]);
    }
    case "custom": {
      if (!app) return (await nativeBinary(entry, platform)) ? entry.stamp : undefined;
      if (platform !== "darwin") return;
      const plist = await checked(entry.path, "Contents/Info.plist");
      const info = plist && (await read(plist, 128 * 1024));
      if (!plist || !info) return;
      const name = bundleExecutable(await plistText(info));
      const bin = name && (await checked(entry.path, "Contents/MacOS/" + name));
      return bin && (await nativeBinary(bin, platform))
        ? digest([entry.stamp, plist.stamp, bin.stamp])
        : undefined;
    }
  }
}

type Route = Omit<PlayVersion, "stamp">;

// Inspect only two levels: native entries in the game root and the immediate
// children of Build-assigned folders. Web games have a separate live preview.
async function entries(root: string, folder: string) {
  const dir = folder ? (await checked(root, folder, true))?.path : root;
  if (!dir) return [];
  const names = [];
  let budget = folder ? 128 : 512;
  for await (const child of await NodeFSP.opendir(dir)) {
    if ((child.isFile() || child.isDirectory()) && safePath(child.name)) names.push(child);
    if (--budget === 0) break;
  }
  return names.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
}

async function* automatic(root: string) {
  const children = await entries(root, "").catch(() => []);
  // In a new thread there may be no worker history to order the takes.
  // Keep configured choices and the main game first, then numbered versions newest first.
  const numberOf = (name: string) => Number(/^playable-version-(\d+)-/.exec(name)?.[1] ?? 0);
  const folders = children
    .filter((e) => e.isDirectory() && take.test(e.name))
    .sort((a, b) => numberOf(b.name) - numberOf(a.name))
    .slice(0, 32);
  for (const folder of ["", ...folders.map((e) => e.name)]) {
    const files = folder ? await entries(root, folder).catch(() => []) : children;
    const slug = take.exec(folder)?.[1];
    const number = slug && /^version-(\d+)(?:-|$)/.exec(slug)?.[1];
    const label = number
      ? "Version " + number
      : slug?.replaceAll("-", " ").replace(/^\w/, (s) => s.toUpperCase());
    for (const file of files) {
      const name = file.name;
      let engine: Engine;
      if (name === "project.godot" && file.isFile()) engine = "godot";
      else if (name === "ProjectSettings" && file.isDirectory()) engine = "unity";
      else if (/\.uproject$/i.test(name) && file.isFile()) engine = "unreal";
      else if (/\.rbxlx?$/i.test(name) && file.isFile()) engine = "roblox";
      else if (
        file.isDirectory()
          ? /\.app$/i.test(name)
          : /(?:\.exe|\.x86(?:_64)?|\.arm64)$/i.test(name) || !name.includes(".")
      )
        engine = "custom";
      else continue;
      const path =
        (folder ? folder + "/" : "") +
        (engine === "unity" ? "ProjectSettings/ProjectVersion.txt" : name);
      const marker = engine === "godot" || engine === "unity";
      const title = displayName(label ?? (marker ? "Main game" : NodePath.parse(name).name));
      if (!title) continue;
      const id = engine + "-" + (!folder && marker ? "main" : digest(path).slice(0, 16));
      yield { id, name: title, engine, path };
    }
  }
}

async function* routes(
  root: string,
  platform = HostProcess.Platform.defaultValue(),
  map?: PlayMap,
): AsyncGenerator<PlayVersion> {
  const config = map ?? (await playMap(root)) ?? emptyMap();
  const paths = new Set<string>();
  const ids = new Set<string>();
  const targetOf = async (route: Route) =>
    route.action ??
    (await inspect(root, route.engine, route.path, platform).catch(() => undefined));
  const stamped = (route: Route, target: string): PlayVersion => ({
    ...route,
    stamp: digest([root, config.stamp, route, target]),
  });
  const mapped: { route: MapEntry; target: string }[] = [];
  for (const route of config.versions) {
    const target = paths.has(route.path) ? undefined : await targetOf(route);
    if (!target) {
      config.problems.push({
        entry: route.name,
        position: config.positions.get(route.id)!,
        reason: paths.has(route.path) ? "same-file" : await openProblem(root, route.path),
      });
      continue;
    }
    ids.add(route.id);
    if (route.path) paths.add(route.path);
    mapped.push({ route, target });
  }
  const preferred =
    config.lostDefault || (config.default && !ids.has(config.default))
      ? newest(mapped.flatMap(({ route }) => (route.hidden ? [] : [route])))?.id
      : config.default;
  for (const { route: entry, target } of mapped) {
    // The version Play opens is never hidden.
    const { hidden, ...shown } = entry;
    const route = hidden && entry.id !== preferred ? entry : shown;
    yield {
      ...stamped({ ...route, ...(route.id === preferred ? { preferred: true } : {}) }, target),
      ...(config.savedAt === undefined ? {} : { listedAt: config.savedAt }),
    };
  }
  let budget = 128;
  for await (const candidate of automatic(root)) {
    if (!ids.has(candidate.id) && !paths.has(candidate.path)) {
      const target = await targetOf(candidate);
      if (target) {
        ids.add(candidate.id);
        paths.add(candidate.path);
        yield stamped(candidate, target);
      }
    }
    if (ids.size === 64 || --budget === 0) break;
  }
}

/** `mapped` is absent when the game has no version list of its own. */
export async function discoverPlayVersions(
  cwd: string,
  platform = HostProcess.Platform.defaultValue(),
): Promise<{ versions: PlayVersion[]; problems: PlayVersionProblem[]; mapped?: boolean }> {
  const root = await gameRoot(cwd).catch(() => undefined);
  if (!root) return { versions: [], problems: [] };
  const map = await playMap(root);
  const versions: PlayVersion[] = [];
  for await (const route of routes(root, platform, map ?? emptyMap())) versions.push(route);
  const place = ({ position = Number.MAX_SAFE_INTEGER }: PlayVersionProblem) => position;
  return {
    versions,
    problems: map?.problems.sort((a, b) => place(a) - place(b)).slice(0, problemLimit) ?? [],
    ...(map ? { mapped: true } : {}),
  };
}

/** Whether the game's own Play opens an engine or app. A stray app beside a web game doesn't count. */
export async function playsNatively(cwd: string, platform?: NodeJS.Platform) {
  const found = await discoverPlayVersions(cwd, platform);
  const versions = found.versions.filter((version) => !version.hidden);
  const preferred = versions.find((version) => version.preferred);
  if (preferred) return preferred.engine !== "web" || preferred.action !== undefined;
  return (
    versions.some(({ engine }) => engine !== "web" && engine !== "custom") &&
    !versions.some(({ engine }) => engine === "web")
  );
}

export const isPlayMap = (path: string) => path === mapPath;

const problemText: Record<PlayVersionProblem["reason"], string> = {
  "file-json": "play.json is not valid JSON, so no entry in it was read.",
  "file-shape": 'play.json needs a top-level object with a "versions" array.',
  "file-size": "play.json is over 32 KB, so it was not read.",
  "file-linked": "play.json must be a regular file inside the game, not a link.",
  "file-unread": "play.json could not be read. Check its permissions and try again.",
  entry: "the entry is empty or not an object.",
  id: "id must start with a letter or number and use only letters, numbers, dots, dashes and underscores, up to 100 characters.",
  duplicate: "an earlier entry already uses this id.",
  secret: "the value looks like a password or key. Rename it.",
  engine: "engine must be web, godot, unity, unreal, roblox or custom.",
  target: "use either path or action, one of them and not both.",
  path: "path must be a plain relative path inside the game, without links, .. or names such as password or api_key.",
  action: "action must be a saved project script ID.",
  missing: "the file does not exist.",
  linked: "the path goes through a link. Use a real file inside the game.",
  unsupported: "the file is not a playable entry for this engine on this computer.",
  "same-file": "an earlier entry already opens this file.",
  limit: "only the first 32 valid entries are listed.",
  default: "default does not match a listed id, so Play chose the newest listed version.",
};

/** One line for an agent. Values that may be private were never put in a problem. */
export function describePlayProblem({ entry, position, field, reason }: PlayVersionProblem) {
  if (position === undefined) return problemText[reason];
  return (
    "Entry " +
    position +
    (entry ? " (" + entry + ")" : "") +
    (field ? ", " + field : "") +
    ": " +
    problemText[reason]
  );
}

/** What Play lists and what it left out, or nothing when the game has no version list. */
export async function checkPlayMap(
  cwd: string,
  assignments: Parameters<typeof playHandoffs>[0] = [],
) {
  const { versions, problems, mapped } = await discoverPlayVersions(cwd);
  const root = mapped && (await gameRoot(cwd));
  if (!root) return;
  const listed: string[] = [];
  const hidden: string[] = [];
  for (const { id, name, path, listedAt, hidden: removed } of versions) {
    const reason = removed
      ? "hidden on request."
      : await hiddenInPlay(root, path, listedAt, assignments);
    if (reason) hidden.push(name + ": " + reason);
    else listed.push(id);
  }
  // Play adds every finished version folder, so leaving one out of the list does not remove it.
  const paths = new Set(versions.map(({ path }) => path));
  const unlisted: string[] = [];
  for (const folder of new Set(assignments.map((item) => item.glitchlessFolder))) {
    const path = folder + "/index.html";
    if (!folder || !take.test(folder) || paths.has(path)) continue;
    if (!(await checked(root, path).catch(() => undefined))) continue;
    if (!(await hiddenInPlay(root, path, undefined, assignments))) unlisted.push(path);
  }
  return {
    listed,
    skipped: problems.map(describePlayProblem),
    ...(hidden.length ? { hidden } : {}),
    ...(unlisted.length ? { unlisted } : {}),
  };
}

// The check must use exactly the file Play would open. A version helper
// starts in its assigned folder and may therefore call its own page index.html.
export async function webGameEntry(cwd: string, requested: string, assignment?: string) {
  const folder = assignment;
  if (folder !== undefined && !take.test(folder)) return;
  const entry = folder && requested === "index.html" ? folder + "/index.html" : requested;
  if (folder && !entry.startsWith(folder + "/")) return;
  if (!safePath(entry) || !/\.html?$/i.test(entry)) return;
  const root = await gameRoot(cwd).catch(() => undefined);
  if (!root || !(await checked(root, entry).catch(() => undefined))) return;
  if (
    entry === "index.html" ||
    (NodePath.posix.basename(entry) === "index.html" && take.test(NodePath.posix.dirname(entry)))
  )
    return entry;
  const config = await playMap(root);
  if (config?.versions.some((v) => v.engine === "web" && v.path === entry)) return entry;
}

const helperWorking = "its helper is still working. Play shows this version when that finishes.";
const helperStopped =
  "its helper stopped before finishing, so Play hides this version. If the game works, save play.json again to show it.";

/** Why Play hides a version that exists, or undefined when it can be opened. */
async function hiddenInPlay(
  root: string,
  path: string,
  listedAt: number | undefined,
  assignments: Parameters<typeof playHandoffs>[0],
) {
  const folder = path.split("/")[0]!;
  const helpers = assignments.filter((item) => item.glitchlessFolder === folder);
  if (!helpers.length) return;
  if (helpers.some((item) => isOrchestrationV2WorkActive(item.status))) return helperWorking;
  const takePath = folder + "/index.html";
  const entry = takePath === path ? await checked(root, path).catch(() => undefined) : undefined;
  const written = entry ? Math.floor(entry.info.mtimeMs) : 0;
  if (!playHandoffs(assignments).available(takePath, written, listedAt)) return helperStopped;
}

// Re-read the map after the probe. Never treat file creation, a requested
// default, or a probe of a worker's scratch version alone as a handoff.
export async function webPlayStatus(
  cwd: string,
  path: string,
  assignments: Parameters<typeof playHandoffs>[0],
): Promise<{ active: boolean; inactive?: string }> {
  const because = (inactive: string) => ({ active: false, inactive });
  const root = await gameRoot(cwd).catch(() => undefined);
  if (!root || !(await checked(root, path).catch(() => undefined)))
    return because("the file could not be read.");
  const config = await playMap(root);
  const hidden = await hiddenInPlay(root, path, config?.savedAt, assignments);
  if (hidden) return because(hidden);
  const selected = config?.versions.find((v) => v.path === path && v.engine === "web");
  if (!selected) return because("play.json does not list this version.");
  if (selected.id !== config?.default) return because("play.json has another default.");
  if (
    assignments.some(
      (job) =>
        isOrchestrationV2WorkActive(job.status) &&
        job.glitchlessSharedWriter &&
        !job.glitchlessRole,
    )
  )
    return because("a helper is still working in the main game.");
  return { active: true };
}

export async function nativeGameEntry(
  cwd: string,
  pick: Pick<PlayVersion, "id" | "stamp">,
): Promise<{
  engine: Exclude<Engine, "web">;
  entry: string;
} | null> {
  const root = await gameRoot(cwd).catch(() => undefined);
  if (root)
    for await (const route of routes(root)) {
      if (route.id !== pick.id) continue;
      if (route.action || route.engine === "web" || route.stamp !== pick.stamp) return null;
      return { engine: route.engine, entry: NodePath.join(root, route.path) };
    }
  return null;
}
