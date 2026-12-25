// oxlint-disable effecttsgo/node-builtin-import -- Exercises the native file engine on real folders.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { GameSyncFile } from "@t3tools/contracts";
import { afterEach, expect, it } from "vite-plus/test";

import {
  acceptsPath,
  applyChanges,
  type HashCache,
  missingContents,
  packContents,
  planChanges,
  scanGame,
  unpackContents,
} from "./gameFiles.ts";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await NodeFSP.rm(root, { recursive: true, force: true });
});

async function game(files: Record<string, string> = {}) {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "game-sync-"));
  roots.push(root);
  const cache: HashCache = new Map();
  const write = async (changed: Record<string, string>) => {
    for (const [path, text] of Object.entries(changed)) {
      const file = NodePath.join(root, path);
      await NodeFSP.mkdir(NodePath.dirname(file), { recursive: true });
      await NodeFSP.writeFile(file, text);
    }
  };
  await write(files);
  return {
    root,
    cache,
    write,
    scan: (only?: string) => scanGame(root, cache, { only }),
    read: (path: string) =>
      NodeFSP.readFile(NodePath.join(root, path), "utf8").catch(() => undefined),
    remove: (path: string) => NodeFSP.rm(NodePath.join(root, path)),
  };
}
type Game = Awaited<ReturnType<typeof game>>;

/** One sync as the service runs it. Returns the next base and what stayed behind. */
async function sync(from: Game, to: Game, base: ReadonlyMap<string, GameSyncFile>, aside?: string) {
  const { files } = await from.scan();
  const { files: current } = await to.scan();
  const offered = Array.from(files.values(), (file) => ({
    ...file,
    ...(base.has(file.path) ? { base: base.get(file.path)!.hash } : {}),
  }));
  const removed = Array.from(base.values()).flatMap((file) =>
    files.has(file.path) ? [] : [{ path: file.path, base: file.hash }],
  );
  const changes = planChanges(current, offered, removed);
  const missing = await missingContents(to.root, current, [...changes.write, ...changes.conflicts]);
  await unpackContents(
    to.root,
    packContents(
      Array.from(missing, ([hash, size]) => ({
        hash,
        size,
        from: NodePath.join(from.root, offered.find((file) => file.hash === hash)!.path),
      })),
    ),
    missing,
  );
  const { late } = await applyChanges(to.root, current, changes, to.cache, { aside });
  return { files, sent: missing.size, kept: [...changes.conflicts, ...late].map((f) => f.path) };
}

it("copies a whole game and leaves secrets, history and engine caches behind", async () => {
  const here = await game({
    "Night.uproject": "{}",
    "Content/Maps/Night Lights.umap": "map",
    "Content/empty.txt": "",
    "Content/copy.umap": "map",
    "Intermediate/a.obj": "cache",
    "Saved/Logs/x.log": "log",
    "Binaries/Win64/Night.exe": "built",
    "Builds/Windows/Night/Night.uproject": "{}",
    "Builds/Windows/Night/Binaries/Win64/Night.exe": "packaged",
    "Plugins/Tool/Tool.uplugin": "{}",
    "Plugins/Tool/Binaries/Win64/Tool.dll": "ships with the plugin",
    "Plugins/Tool/Intermediate/b.obj": "cache",
    ".git/HEAD": "ref",
    ".env": "SECRET=1",
    ".env.local": "SECRET=2",
    "node_modules/a/index.js": "installed",
  });
  await NodeFSP.symlink("/etc/hosts", NodePath.join(here.root, "Content/link"));
  const there = await game();
  await sync(here, there, new Map());
  const { files } = await there.scan();
  expect([...files.keys()].toSorted()).toEqual([
    "Builds/Windows/Night/Binaries/Win64/Night.exe",
    "Builds/Windows/Night/Night.uproject",
    "Content/Maps/Night Lights.umap",
    "Content/copy.umap",
    "Content/empty.txt",
    "Night.uproject",
    "Plugins/Tool/Binaries/Win64/Tool.dll",
    "Plugins/Tool/Tool.uplugin",
  ]);
  expect(await there.read("Content/copy.umap")).toBe("map");
});

it("sends only what changed and keeps the other computer's engine cache", async () => {
  const here = await game({ "project.godot": "", "a.gd": "1", "b.gd": "2" });
  const there = await game();
  const first = await sync(here, there, new Map());
  await there.write({ ".godot/imported.bin": "warm" });
  await here.write({ "a.gd": "one" });
  await here.remove("b.gd");
  const second = await sync(here, there, first.files);
  expect(second.sent).toBe(1);
  expect(await there.read("a.gd")).toBe("one");
  expect(await there.read("b.gd")).toBeUndefined();
  expect(await there.read(".godot/imported.bin")).toBe("warm");
});

it("brings work back without replacing what changed here", async () => {
  const here = await game({ "same.js": "0", "both.js": "0", "gone.js": "0", "mine.js": "0" });
  const there = await game();
  const { files: base } = await sync(here, there, new Map());
  await there.write({ "same.js": "theirs", "both.js": "theirs", "new.js": "new" });
  await there.remove("gone.js");
  await here.write({ "both.js": "ours", "mine.js": "ours" });
  const back = await sync(there, here, base, ".glitchless/other-computer/now");
  expect(back.kept).toEqual(["both.js"]);
  expect(await here.read("same.js")).toBe("theirs");
  expect(await here.read("new.js")).toBe("new");
  expect(await here.read("both.js")).toBe("ours");
  expect(await here.read("mine.js")).toBe("ours");
  expect(await here.read(".glitchless/other-computer/now/both.js")).toBe("theirs");
  expect(await here.read(".glitchless/other-computer/.gitignore")).toBe("*\n");
  // A deletion made there is recoverable here.
  expect(await here.read("gone.js")).toBeUndefined();
  expect(await here.read(".glitchless/other-computer/now/removed/gone.js")).toBe("0");
  // The version kept here wins from then on, instead of conflicting for ever.
  const again = await sync(here, there, back.files);
  expect(again.kept).toEqual([]);
  expect(await there.read("both.js")).toBe("ours");
  expect(await there.read("mine.js")).toBe("ours");
});

it("never replaces an edit made while the copy was running", async () => {
  const here = await game({ "a.js": "0" });
  const there = await game({ "a.js": "from there" });
  const { files: current } = await here.scan();
  const { files } = await there.scan();
  const offer = { ...files.get("a.js")!, base: current.get("a.js")!.hash };
  const changes = planChanges(current, [offer], []);
  const missing = await missingContents(here.root, current, changes.write);
  await unpackContents(
    here.root,
    packContents([{ ...offer, from: NodePath.join(there.root, "a.js") }]),
    missing,
  );
  await here.write({ "a.js": "typed just now" });
  const { late } = await applyChanges(here.root, current, changes, here.cache, {
    aside: ".glitchless/other-computer/now",
  });
  expect(late.map((file) => file.path)).toEqual(["a.js"]);
  expect(await here.read("a.js")).toBe("typed just now");
  expect(await here.read(".glitchless/other-computer/now/a.js")).toBe("from there");
});

it("keeps a file renamed only in letter case", async () => {
  const here = await game({ "hero.png": "art" });
  const there = await game();
  const { files: base } = await sync(here, there, new Map());
  await NodeFSP.rename(NodePath.join(here.root, "hero.png"), NodePath.join(here.root, "Hero.png"));
  await sync(here, there, base);
  expect(await there.read("hero.png")).toBe("art");
});

it("swaps two files' contents without losing either", async () => {
  const here = await game({ "a.js": "A", "b.js": "B" });
  const there = await game();
  const { files: base } = await sync(here, there, new Map());
  await here.write({ "a.js": "B", "b.js": "A" });
  await sync(here, there, base);
  expect([await there.read("a.js"), await there.read("b.js")]).toEqual(["B", "A"]);
});

it("refuses damaged, unexpected and cut-off contents", async () => {
  const here = await game({ "a.js": "hello" });
  const there = await game();
  const file = (await here.scan()).files.get("a.js")!;
  const from = NodePath.join(here.root, "a.js");
  const packed: Uint8Array[] = [];
  for await (const chunk of packContents([{ ...file, from }])) packed.push(Buffer.from(chunk));
  const body = Buffer.concat(packed);
  const feed = async function* (bytes: Buffer) {
    // One byte at a time crosses every boundary a network can split on.
    for (const byte of bytes) yield Buffer.from([byte]);
  };
  const expected = new Map([[file.hash, file.size]]);
  await expect(unpackContents(there.root, feed(body), new Map())).rejects.toThrow("unexpected");
  await expect(unpackContents(there.root, feed(body.subarray(0, -1)), expected)).rejects.toThrow(
    "dropped",
  );
  const damaged = Buffer.from(body);
  damaged[damaged.length - 1]! ^= 1;
  await expect(unpackContents(there.root, feed(damaged), expected)).rejects.toThrow("changed");
  await unpackContents(there.root, feed(body), expected);
  expect((await missingContents(there.root, new Map(), [file])).size).toBe(0);
});

it("does not write through a link that leaves the game", async () => {
  const here = await game({ "art/a.png": "x" });
  const there = await game();
  const outside = await game();
  await NodeFSP.symlink(outside.root, NodePath.join(there.root, "art"));
  await expect(sync(here, there, new Map())).rejects.toThrow("behind a link");
  expect(await outside.read("a.png")).toBeUndefined();
});

it("fails instead of reporting an unreadable folder or file as deleted", async () => {
  const here = await game({ "art/a.png": "x" });
  await NodeFSP.chmod(NodePath.join(here.root, "art"), 0);
  await expect(here.scan()).rejects.toThrow("Could not open art");
  await NodeFSP.chmod(NodePath.join(here.root, "art"), 0o755);
  await NodeFSP.chmod(NodePath.join(here.root, "art/a.png"), 0);
  await expect(here.scan()).rejects.toThrow("Could not open art/a.png");
});

it("accepts only paths inside the game", () => {
  for (const path of ["a.js", "Content/Night Lights.umap", ".glitchless/play.json", ".env.example"])
    expect(acceptsPath(path)).toBe(true);
  for (const path of [
    "../a",
    "/etc/passwd",
    "a//b",
    "a/../b",
    "C:/a",
    "a\\b",
    ".git/hooks/post-commit",
    "sub/.GIT/config",
    ".env",
    "con",
    "a. ",
    "a\u0000b",
    ".glitchless/runs/sync/x",
    "",
  ])
    expect(acceptsPath(path)).toBe(false);
});
