import { isOrchestrationV2WorkActive, type PlayVersion } from "@t3tools/contracts";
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
const identifier = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/));
const fields = {
  id: identifier,
  name: Schema.String.check(
    Schema.isMaxLength(80),
    Schema.isPattern(/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,'’_!&()+:·–—-]*$/u),
  ),
  engine: Schema.Literals(["web", "godot", "unity", "unreal", "roblox", "custom"]),
};
const friendlyName = Schema.is(fields.name);
const decodeManifest = Schema.decodeUnknownSync(
  Schema.Struct({
    default: Schema.optionalKey(identifier),
    versions: Schema.Array(
      Schema.Union([
        Schema.Struct({ ...fields, path: Schema.String.check(Schema.isMaxLength(512)) }),
        Schema.Struct({
          ...fields,
          action: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/)),
        }),
      ]),
    ).check(Schema.isMaxLength(32)),
  }),
);

const digest = (value: unknown) =>
  NodeCrypto.createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 32);
// Unlike chat text these values are public identifiers, labels or file names.
// Reject credential-like names before reading a candidate or returning it.
const sensitive =
  /(?:^|[ _.-])(?:authorization|bearer|cookies?|credentials?|password|passwd|secret|token|(?:api|private)[ _-]?key|session[ _-]?id)(?:[ _.-]|$)|(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA)[a-z0-9_-]{6,}|[a-z0-9]{40,}/i;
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
        !sensitive.test(part),
    )
  );
}

async function gameRoot(cwd: string) {
  if (!NodePath.isAbsolute(cwd) || !(await NodeFSP.lstat(cwd)).isDirectory()) return;
  const root = await NodeFSP.realpath(cwd);
  if (root !== NodePath.parse(root).root) return root;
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

async function manifest(root: string) {
  const file = await checked(root, ".glitchless/play.json");
  const bytes = file && (await read(file, 32 * 1024));
  if (!file || !bytes) return;
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const config = decodeManifest(JSON.parse(text), { onExcessProperty: "error" });
  const ids = new Set<string>();
  for (const version of config.versions) {
    if (
      ids.has(version.id) ||
      version.name !== version.name.trim() ||
      sensitive.test(version.name) ||
      sensitive.test(version.id) ||
      ("path" in version ? !safePath(version.path) : sensitive.test(version.action))
    )
      return;
    ids.add(version.id);
  }
  if (config.default && !ids.has(config.default)) return;
  return { ...config, stamp: digest([text, file.stamp]) };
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
      const title = (label ?? (marker ? "Main game" : NodePath.parse(name).name)).trim();
      if (!friendlyName(title) || sensitive.test(title)) continue;
      const id = engine + "-" + (!folder && marker ? "main" : digest(path).slice(0, 16));
      yield { id, name: title, engine, path };
    }
  }
}

async function* routes(
  root: string,
  platform = HostProcess.Platform.defaultValue(),
): AsyncGenerator<PlayVersion> {
  const config = await manifest(root).catch(() => undefined);
  const paths = new Set<string>();
  const ids = new Set<string>();
  const resolve = async (route: Route) => {
    if (ids.has(route.id) || (route.path && paths.has(route.path))) return;
    const target =
      route.action ??
      (await inspect(root, route.engine, route.path, platform).catch(() => undefined));
    if (!target) return;
    ids.add(route.id);
    if (route.path) paths.add(route.path);
    return { ...route, stamp: digest([root, config?.stamp, route, target]) };
  };
  for (const version of config?.versions ?? []) {
    const route = await resolve({
      ...version,
      path: "path" in version ? version.path : "",
      ...(version.id === config?.default ? { preferred: true } : {}),
    });
    if (route) yield route;
  }
  let budget = 128;
  for await (const candidate of automatic(root)) {
    const route = await resolve(candidate);
    if (route) yield route;
    if (ids.size === 64 || --budget === 0) break;
  }
}

export async function discoverPlayVersions(
  cwd: string,
  platform = HostProcess.Platform.defaultValue(),
): Promise<PlayVersion[]> {
  const root = await gameRoot(cwd).catch(() => undefined);
  const versions: PlayVersion[] = [];
  if (root) for await (const route of routes(root, platform)) versions.push(route);
  return versions;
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
  const config = await manifest(root).catch(() => undefined);
  if (config?.versions.some((v) => v.engine === "web" && "path" in v && v.path === entry))
    return entry;
}

// Re-read the map after the probe. Never treat file creation, a requested
// default, or a probe of a worker's scratch version alone as a handoff.
export async function activeWebDefault(
  cwd: string,
  path: string,
  assignments: Parameters<typeof playHandoffs>[0],
) {
  const root = await gameRoot(cwd).catch(() => undefined);
  if (!root) return false;
  const config = await manifest(root).catch(() => undefined);
  if (!config?.default) return false;
  const selected = config.versions.find(
    (v) => "path" in v && v.path === path && v.engine === "web",
  );
  if (selected?.id !== config.default) return false;
  const entry = await checked(root, path).catch(() => undefined);
  if (!entry) return false;
  if (
    assignments.some(
      (job) =>
        isOrchestrationV2WorkActive(job.status) &&
        job.glitchlessSharedWriter &&
        !job.glitchlessRole,
    )
  )
    return false;
  const folder = path.split("/")[0];
  const assigned = assignments.some((item) => item.glitchlessFolder === folder);
  const takePath = assigned ? folder + "/index.html" : path;
  return playHandoffs(assignments).available(
    takePath,
    takePath === path ? Math.floor(entry.info.mtimeMs) : 0,
  );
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
