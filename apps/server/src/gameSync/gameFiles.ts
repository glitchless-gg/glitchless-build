// oxlint-disable effecttsgo/node-builtin-import -- A game is tens of thousands of files and many gigabytes; this walks, hashes and streams them with native handles.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { GameSyncError, type GameSyncFile, type GameSyncOffer } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

/** Received contents wait here, on the game's own disk, so placing one is a rename. */
const STAGE = ".glitchless/runs/sync";
/** Versions a sync would otherwise have replaced or deleted. */
export const SET_ASIDE = ".glitchless/other-computer";
/** The same for a friend's versions. */
export const FRIEND_ASIDE = ".glitchless/from-friend";

const MAX_FILES = 250_000;
const HASHERS = 4;
const READ_BYTES = 1024 * 1024;
const HEADER_BYTES = 72;

/** Unchanged files are not read again: a second sync of a large game takes seconds. */
export type HashCache = Map<string, { size: number; mtimeMs: number; hash: string }>;

export const isGameSyncError = Schema.is(GameSyncError);

const code = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code;
const isGone = (error: unknown) => code(error) === "ENOENT" || code(error) === "ENOTDIR";

const fileProblem = (path: string, error: unknown) =>
  code(error) === "ENOSPC"
    ? new GameSyncError({ reason: "disk_full", message: "The disk is full." })
    : new GameSyncError({
        reason: "failed",
        message:
          code(error) === "EBUSY" || code(error) === "EPERM" || code(error) === "EACCES"
            ? `Could not open ${path}. Close the program using it, then try again.`
            : `Could not copy ${path}.`,
      });

const RESERVED = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;
/** A name every platform can hold, so a game never half-arrives on Windows. */
const portable = (name: string) =>
  name !== "" &&
  name !== "." &&
  name !== ".." &&
  !/[\x00-\x1f\x7f<>:"/\\|?*]/.test(name) &&
  !/[. ]$/.test(name) &&
  !RESERVED.test(name);

/** Never copied, in any folder: history, secrets, installed packages and this feature's own files. */
const skippedAnywhere = (name: string) => {
  const lower = name.toLowerCase();
  return (
    lower === ".git" ||
    lower === ".t3" ||
    lower === "node_modules" ||
    lower === ".ds_store" ||
    lower === "thumbs.db" ||
    lower === ".vite" ||
    lower === ".parcel-cache" ||
    lower === ".glitchless-art" ||
    (/^\.env(?:\.|$)/.test(lower) && lower !== ".env.example")
  );
};
const skippedPath = (path: string) =>
  /(?:^|\/)\.glitchless\/(?:runs|other-computer|from-friend)(?:\/|$)/i.test(path) ||
  /(?:^|\/)\.next\/cache(?:\/|$)/i.test(path);

/** Folders an engine rebuilds. Each computer keeps its own, so the next build there is warm. */
function engineCaches(names: readonly string[]): ReadonlySet<string> {
  const lower = new Set(names.map((name) => name.toLowerCase()));
  const has = (suffix: string) => names.some((name) => name.toLowerCase().endsWith(suffix));
  if (has(".uproject"))
    return new Set(["intermediate", "deriveddatacache", "saved", "binaries", ".vs"]);
  // A plugin may ship compiled binaries without source, so those travel.
  if (has(".uplugin")) return new Set(["intermediate"]);
  if (lower.has("projectsettings") && lower.has("assets"))
    return new Set(["library", "temp", "obj", "logs", ".vs"]);
  if (lower.has("project.godot")) return new Set([".godot", ".import"]);
  return new Set();
}

/** Whether a path from the other computer may be written inside a game. */
export const acceptsPath = (path: string) => {
  const parts = path.split("/");
  return (
    parts.length <= 64 &&
    parts.every((part) => portable(part) && !skippedAnywhere(part)) &&
    !skippedPath(path)
  );
};

/** Reads through the caller's buffer: a new one per file costs far more than hashing a small file. */
async function hashFile(path: string, buffer: Buffer): Promise<string> {
  const hash = NodeCrypto.createHash("sha256");
  const file = await NodeFSP.open(path);
  try {
    for (;;) {
      const { bytesRead } = await file.read(buffer);
      if (bytesRead === 0) return hash.digest("hex");
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally {
    await file.close();
  }
}

/** `worker` is below `limit`, and no two items share one at the same time. */
async function eachLimit<A>(
  items: Iterable<A>,
  limit: number,
  run: (item: A, worker: number) => Promise<void>,
) {
  const queue = items[Symbol.iterator]();
  let failed = false;
  await Promise.all(
    Array.from({ length: limit }, async (_, worker) => {
      for (let next = queue.next(); !next.done && !failed; next = queue.next())
        await run(next.value, worker).catch((error: unknown) => {
          failed = true;
          throw error;
        });
    }),
  );
}

/**
 * Every file of the game with its hash. An unreadable folder or file fails the whole scan: read
 * as missing, it would look deleted and be deleted on the other computer too.
 */
export async function scanGame(
  root: string,
  cache: HashCache,
  options: { readonly only?: string | undefined; readonly signal?: AbortSignal } = {},
): Promise<{ readonly files: Map<string, GameSyncFile>; readonly skipped: number }> {
  const found: string[] = [];
  let skipped = 0;
  const walk = async (folder: string): Promise<void> => {
    options.signal?.throwIfAborted();
    const entries = await NodeFSP.readdir(NodePath.join(root, folder), {
      withFileTypes: true,
    }).catch((error: unknown) => {
      if (folder !== "" && isGone(error)) return [];
      throw fileProblem(folder || "the game folder", error);
    });
    // A packaged Unreal game keeps its .exe in Binaries beside a .uproject, like a project does.
    const caches = /(?:^|\/)builds(?:\/|$)/i.test(folder)
      ? new Set<string>()
      : engineCaches(entries.map((entry) => entry.name));
    const spelled = new Set<string>();
    for (const entry of entries.toSorted((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
      if (skippedAnywhere(entry.name) || skippedPath(path)) continue;
      if (entry.isDirectory()) {
        if (caches.has(entry.name.toLowerCase())) continue;
        if (
          options.only !== undefined &&
          !`${options.only}/`.startsWith(`${path}/`) &&
          !path.startsWith(`${options.only}/`)
        )
          continue;
      } else if (options.only !== undefined && !path.startsWith(`${options.only}/`)) continue;
      const lower = entry.name.toLowerCase();
      // Links can lead outside the game, and two spellings of one name cannot exist on Windows.
      if (entry.isSymbolicLink() || !portable(entry.name) || spelled.has(lower)) {
        skipped += 1;
        continue;
      }
      spelled.add(lower);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) {
        found.push(path);
        if (found.length > MAX_FILES)
          throw new GameSyncError({
            reason: "too_many_files",
            message: `This game has more than ${MAX_FILES.toLocaleString("en-US")} files.`,
          });
      }
    }
  };
  await walk("");
  const seen = new Map<string, { stat: NodeFS.Stats; hash: string }>();
  const buffers = Array.from({ length: HASHERS }, () => Buffer.allocUnsafe(READ_BYTES));
  await eachLimit(found, HASHERS, async (path, worker) => {
    options.signal?.throwIfAborted();
    const full = NodePath.join(root, path);
    const gone = (error: unknown) => {
      if (isGone(error)) return undefined;
      throw fileProblem(path, error);
    };
    const stat = await NodeFSP.lstat(full).catch(gone);
    if (!stat?.isFile()) return;
    const known = cache.get(path);
    if (known?.size === stat.size && known.mtimeMs === stat.mtimeMs) {
      seen.set(path, { stat, hash: known.hash });
      return;
    }
    const hash = await hashFile(full, buffers[worker]!).catch(gone);
    if (hash === undefined) return;
    seen.set(path, { stat, hash });
    cache.set(path, { size: stat.size, mtimeMs: stat.mtimeMs, hash });
  });
  if (options.only === undefined)
    for (const path of cache.keys()) if (!seen.has(path)) cache.delete(path);
  const files = new Map<string, GameSyncFile>();
  for (const path of found) {
    const file = seen.get(path);
    if (file !== undefined)
      files.set(path, {
        path,
        size: file.stat.size,
        hash: file.hash,
        ...((file.stat.mode & 0o111) !== 0 ? { executable: true } : {}),
      });
  }
  return { files, skipped };
}

export interface GameChanges {
  readonly write: readonly GameSyncOffer[];
  readonly remove: readonly string[];
  /** Changed on both computers. The receiving one keeps its own. */
  readonly conflicts: readonly GameSyncOffer[];
}

/** What a sync does to the receiving game. `current` is that game now. */
export function planChanges(
  current: ReadonlyMap<string, GameSyncFile>,
  offered: readonly GameSyncOffer[],
  removed: readonly { readonly path: string; readonly base: string }[],
): GameChanges {
  const spelled = new Map<string, GameSyncFile>();
  for (const file of current.values()) spelled.set(file.path.toLowerCase(), file);
  // A file renamed only in letter case is one file on Windows and macOS: never delete it as the old name.
  const offeredNames = new Set(offered.map((file) => file.path.toLowerCase()));
  const write: GameSyncOffer[] = [];
  const conflicts: GameSyncOffer[] = [];
  for (const file of offered) {
    const here = current.get(file.path) ?? spelled.get(file.path.toLowerCase());
    if (here === undefined) {
      // Deleted here and untouched there: the deletion stands.
      if (file.hash !== file.base) write.push(file);
    } else if (here.hash === file.hash || file.hash === file.base) continue;
    else if (here.hash === file.base) write.push(file);
    else conflicts.push(file);
  }
  return {
    write,
    conflicts,
    remove: removed.flatMap(({ path, base }) =>
      current.get(path)?.hash === base && !offeredNames.has(path.toLowerCase()) ? [path] : [],
    ),
  };
}

const stagePath = (root: string, hash: string) => NodePath.join(root, STAGE, hash);

/** Contents to ask for: not in the game already and not left by an interrupted sync. */
export async function missingContents(
  root: string,
  current: ReadonlyMap<string, GameSyncFile>,
  wanted: readonly GameSyncFile[],
): Promise<Map<string, number>> {
  const here = new Set(Array.from(current.values(), (file) => file.hash));
  const missing = new Map<string, number>();
  await eachLimit(wanted, 16, async (file) => {
    if (here.has(file.hash) || missing.has(file.hash)) return;
    const staged = await NodeFSP.stat(stagePath(root, file.hash)).catch(() => undefined);
    if (staged?.size !== file.size) missing.set(file.hash, file.size);
  });
  let bytes = 0;
  for (const size of missing.values()) bytes += size;
  await requireRoom(root, bytes);
  return missing;
}

export async function requireRoom(root: string, bytes: number): Promise<void> {
  const disk = await NodeFSP.statfs(root).catch(() => undefined);
  // Leave a gigabyte: a full system disk stops far more than this copy.
  if (disk && bytes > 0 && disk.bavail * disk.bsize < bytes + 1024 ** 3)
    throw new GameSyncError({
      reason: "disk_full",
      message: `This game needs ${Math.ceil(bytes / 1024 ** 3)} GB more free space.`,
    });
}

/** Moves a file already on the game's disk to where `applyChanges` looks for contents. */
export async function stageFile(
  root: string,
  from: string,
): Promise<{ hash: string; size: number }> {
  await NodeFSP.mkdir(NodePath.join(root, STAGE), { recursive: true });
  const hash = await hashFile(from, Buffer.allocUnsafe(READ_BYTES));
  const { size } = await NodeFSP.stat(from);
  await NodeFSP.rename(from, stagePath(root, hash));
  return { hash, size };
}

/** One body carries many files: small files one by one would spend the copy on round trips. */
export async function* packContents(
  files: readonly { readonly from: string; readonly hash: string; readonly size: number }[],
): AsyncGenerator<Uint8Array> {
  for (const file of files) {
    const header = Buffer.alloc(HEADER_BYTES);
    header.write(file.hash, 0, "latin1");
    header.writeBigUInt64BE(BigInt(file.size), 64);
    yield header;
    if (file.size === 0) continue;
    let left = file.size;
    for await (const chunk of NodeFS.createReadStream(file.from, {
      end: file.size - 1,
      highWaterMark: 256 * 1024,
    })) {
      left -= (chunk as Buffer).length;
      yield chunk as Buffer;
    }
    if (left !== 0)
      throw new GameSyncError({
        reason: "changed",
        message: "A file changed while it was being copied.",
      });
  }
}

/** Stores a packed body, checking every file against the hash that asked for it. */
export async function unpackContents(
  root: string,
  body: AsyncIterable<Uint8Array>,
  expected: ReadonlyMap<string, number>,
  onBytes: (bytes: number) => void = () => undefined,
): Promise<void> {
  await NodeFSP.mkdir(NodePath.join(root, STAGE), { recursive: true });
  let header = Buffer.alloc(0);
  let open:
    | {
        hash: string;
        left: number;
        part: string;
        handle: NodeFSP.FileHandle;
        sum: NodeCrypto.Hash;
      }
    | undefined;
  const finish = async () => {
    if (!open || open.left > 0) return;
    const done = open;
    await done.handle.close();
    open = undefined;
    if (done.sum.digest("hex") !== done.hash) {
      await NodeFSP.rm(done.part, { force: true });
      throw new GameSyncError({
        reason: "changed",
        message: "A file changed while it was being copied.",
      });
    }
    await NodeFSP.rename(done.part, stagePath(root, done.hash));
  };
  try {
    for await (const received of body) {
      let chunk = Buffer.from(received.buffer, received.byteOffset, received.byteLength);
      while (chunk.length > 0) {
        if (!open) {
          const need = HEADER_BYTES - header.length;
          header = Buffer.concat([header, chunk.subarray(0, need)]);
          chunk = chunk.subarray(need);
          if (header.length < HEADER_BYTES) break;
          const hash = header.toString("latin1", 0, 64);
          const size = Number(header.readBigUInt64BE(64));
          header = Buffer.alloc(0);
          if (expected.get(hash) !== size)
            throw new GameSyncError({
              reason: "changed",
              message: "The other computer sent an unexpected file.",
            });
          const part = `${stagePath(root, hash)}.${NodeCrypto.randomUUID()}`;
          open = {
            hash,
            left: size,
            part,
            handle: await NodeFSP.open(part, "wx"),
            sum: NodeCrypto.createHash("sha256"),
          };
        } else {
          const bytes = chunk.subarray(0, open.left);
          chunk = chunk.subarray(bytes.length);
          await open.handle.writeFile(bytes);
          open.sum.update(bytes);
          open.left -= bytes.length;
          onBytes(bytes.length);
        }
        await finish();
      }
    }
    if (open || header.length > 0)
      throw new GameSyncError({
        reason: "failed",
        message: "The connection dropped during the copy.",
      });
  } catch (error) {
    if (open) {
      await open.handle.close().catch(() => undefined);
      await NodeFSP.rm(open.part, { force: true }).catch(() => undefined);
    }
    throw isGameSyncError(error) || code(error) !== "ENOSPC"
      ? error
      : fileProblem("the game", error);
  }
}

/** Creates the folders of `path`, refusing to pass through a link that leads out of the game. */
async function safeParent(root: string, path: string, checked: Set<string>) {
  let folder = root;
  for (const part of path.split("/").slice(0, -1)) {
    folder = NodePath.join(folder, part);
    if (checked.has(folder)) continue;
    await NodeFSP.mkdir(folder).catch((error: unknown) => {
      if (code(error) !== "EEXIST") throw fileProblem(path, error);
    });
    if (!(await NodeFSP.lstat(folder)).isDirectory())
      throw new GameSyncError({
        reason: "failed",
        message: `${path} is behind a link, so it was not changed.`,
      });
    checked.add(folder);
  }
}

/**
 * Applies staged contents. Safe to repeat after a failure: files already in place match and are
 * left alone. Each target is checked again, so an edit made since the scan is never replaced.
 */
export async function applyChanges(
  root: string,
  current: ReadonlyMap<string, GameSyncFile>,
  changes: GameChanges,
  cache: HashCache,
  options: {
    /** Where conflicting and deleted versions go, or undefined to only leave conflicts alone. */
    readonly aside?: string | undefined;
  } = {},
): Promise<{ readonly late: readonly GameSyncOffer[] }> {
  const checked = new Set<string>();
  const uses = new Map<string, number>();
  const needed = [...changes.write, ...(options.aside ? changes.conflicts : [])];
  for (const file of needed) uses.set(file.hash, (uses.get(file.hash) ?? 0) + 1);
  const byHash = new Map<string, string>();
  for (const file of current.values()) byHash.set(file.hash, file.path);
  const place = async (file: GameSyncOffer, target: string) => {
    await safeParent(root, target, checked);
    const to = NodePath.join(root, target);
    const staged = stagePath(root, file.hash);
    const part = `${stagePath(root, file.hash)}.${NodeCrypto.randomUUID()}`;
    try {
      const left = (uses.get(file.hash) ?? 1) - 1;
      uses.set(file.hash, left);
      if (left === 0) await NodeFSP.rename(staged, part);
      else await NodeFSP.copyFile(staged, part, NodeFS.constants.COPYFILE_FICLONE);
      await NodeFSP.chmod(
        part,
        file.executable || current.get(file.path)?.executable ? 0o755 : 0o644,
      );
      await NodeFSP.rename(part, to);
    } catch (error) {
      await NodeFSP.rm(part, { force: true }).catch(() => undefined);
      throw isGameSyncError(error) ? error : fileProblem(target, error);
    }
  };
  /** Whether the file is still what the scan saw. */
  const unchanged = async (path: string) => {
    const known = cache.get(path);
    const stat = await NodeFSP.lstat(NodePath.join(root, path)).catch(() => undefined);
    return current.has(path)
      ? stat?.size === known?.size && stat?.mtimeMs === known?.mtimeMs
      : stat === undefined;
  };
  const late: GameSyncOffer[] = [];
  // Contents copied from a file that a later step replaces must be taken first.
  const fromGame = needed.filter((file) => byHash.has(file.hash));
  if (fromGame.length > 0) {
    await NodeFSP.mkdir(NodePath.join(root, STAGE), { recursive: true });
    const buffer = Buffer.allocUnsafe(READ_BYTES);
    for (const file of fromGame) {
      const staged = stagePath(root, file.hash);
      if (await NodeFSP.stat(staged).catch(() => undefined)) continue;
      await NodeFSP.copyFile(
        NodePath.join(root, byHash.get(file.hash)!),
        staged,
        NodeFS.constants.COPYFILE_FICLONE,
      ).catch((error: unknown) => {
        throw fileProblem(file.path, error);
      });
      if ((await hashFile(staged, buffer)) !== file.hash) {
        await NodeFSP.rm(staged, { force: true });
        throw new GameSyncError({
          reason: "changed",
          message: "A file changed while it was being copied.",
        });
      }
    }
  }
  for (const path of changes.remove) {
    if (!(await unchanged(path))) continue;
    const from = NodePath.join(root, path);
    try {
      await safeParent(root, path, checked);
      if (options.aside) {
        const target = `${options.aside}/removed/${path}`;
        await safeParent(root, target, checked);
        await NodeFSP.rename(from, NodePath.join(root, target));
      } else await NodeFSP.rm(from, { force: true });
      cache.delete(path);
    } catch (error) {
      throw isGameSyncError(error) ? error : fileProblem(path, error);
    }
  }
  for (const file of changes.write) {
    if (!(await unchanged(file.path))) {
      late.push(file);
      if (options.aside) await place(file, `${options.aside}/${file.path}`);
      continue;
    }
    await place(file, file.path);
    const stat = await NodeFSP.stat(NodePath.join(root, file.path));
    cache.set(file.path, { size: stat.size, mtimeMs: stat.mtimeMs, hash: file.hash });
  }
  if (options.aside) {
    for (const file of changes.conflicts) await place(file, `${options.aside}/${file.path}`);
    // Kept to compare by hand, never to commit with the game. No folder means nothing was kept.
    const kept = NodePath.dirname(NodePath.join(root, options.aside));
    await NodeFSP.writeFile(NodePath.join(kept, ".gitignore"), "*\n").catch((error: unknown) => {
      if (!isGone(error)) throw error;
    });
  }
  return { late };
}

/** Clears received contents once a sync is applied. */
export const clearStage = (root: string) =>
  NodeFSP.rm(NodePath.join(root, STAGE), { recursive: true, force: true }).catch(() => undefined);

/** Where a file the other computer asked for is, unless a link stands in its way. */
export async function readablePath(root: string, path: string): Promise<string> {
  let at = root;
  const parts = path.split("/");
  for (const [index, part] of parts.entries()) {
    at = NodePath.join(at, part);
    const stat = await NodeFSP.lstat(at).catch(() => undefined);
    if (index === parts.length - 1 ? !stat?.isFile() : !stat?.isDirectory())
      throw new GameSyncError({
        reason: "changed",
        message: "A file changed while it was being copied.",
      });
  }
  return at;
}

/** Claims a new folder for a game that arrives here, beside the ones Build made. */
export async function claimFolder(parent: string, name: string): Promise<string> {
  await NodeFSP.mkdir(parent, { recursive: true });
  for (let attempt = 1; attempt <= 100; attempt += 1) {
    const folder = NodePath.join(parent, attempt === 1 ? name : `${name}-${attempt}`);
    const claimed = await NodeFSP.mkdir(folder).then(
      () => true,
      (error: unknown) => {
        if (code(error) === "EEXIST") return false;
        throw fileProblem("the games folder", error);
      },
    );
    if (claimed) return folder;
  }
  throw new GameSyncError({
    reason: "failed",
    message: "Every folder name for this game is taken.",
  });
}

export const readState = (path: string) =>
  NodeFSP.readFile(path, "utf8").catch((error: unknown) => {
    if (isGone(error)) return undefined;
    throw error;
  });

/** Written whole or not at all: half a record of what was synced would look like deletions. */
export async function writeState(path: string, text: string) {
  await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true });
  const part = `${path}.${NodeCrypto.randomUUID()}`;
  try {
    await NodeFSP.writeFile(part, text);
    await NodeFSP.rename(part, path);
  } catch (error) {
    await NodeFSP.rm(part, { force: true }).catch(() => undefined);
    throw error;
  }
}

export const isFolder = (path: string) =>
  NodeFSP.stat(path).then(
    (stat) => stat.isDirectory(),
    () => false,
  );

export const isPresent = (path: string) =>
  NodeFSP.lstat(path).then(
    () => true,
    () => false,
  );

export const ensureFolder = async (path: string) => {
  await NodeFSP.mkdir(path, { recursive: true });
};

export const copyInside = (from: string, to: string) =>
  NodeFSP.copyFile(from, to, NodeFS.constants.COPYFILE_FICLONE);

export const sourceKey = (...parts: readonly string[]) =>
  NodeCrypto.createHash("sha256").update(parts.join("\0")).digest("hex").slice(0, 32);
