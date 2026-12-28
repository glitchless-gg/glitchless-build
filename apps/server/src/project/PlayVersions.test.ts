import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { PlayVersion } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Exercise actual host hard links, symlinks and executable mode bits in one disposable directory.
import * as NodeFSP from "node:fs/promises";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Compare the launcher's canonical absolute paths with the host paths used to create fixtures.
import * as NodePath from "node:path";
import {
  checkPlayMap,
  describePlayProblem,
  discoverPlayVersions,
  nativeGameEntry,
  playsNatively,
  webGameEntry,
  webPlayStatus,
} from "./PlayVersions.ts";

const discover = (cwd: string, platform?: NodeJS.Platform) =>
  discoverPlayVersions(cwd, platform).then(({ versions }) => versions);

const project = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const cwd = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "play-versions-" }));
  const path = (relative: string) => NodePath.join(cwd, relative);
  const write = async (relative: string, data: string | Buffer, mode = 0o600) => {
    await NodeFSP.mkdir(NodePath.dirname(path(relative)), { recursive: true });
    await NodeFSP.writeFile(path(relative), data, { mode });
  };
  const configure = (config: unknown) => write(".glitchless/play.json", JSON.stringify(config));
  return { cwd, path, write, configure };
});

const godot = 'run/main_scene="res://scenes/Main.tscn"';
const page = { id: "arcade", name: "Arcade", engine: "web", path: "web/Arcade.html" };
const valid = Schema.is(PlayVersion);

it.effect("checks only the selected web entry and confines version helpers to their own game", () =>
  project.pipe(
    Effect.flatMap(({ cwd, write, path, configure }) =>
      Effect.promise(async () => {
        const folder = "playable-version-2-ABC123";
        const entry = folder + "/index.html";
        for (const file of ["index.html", entry, page.path, "private/index.html"])
          await write(file, "<button>Play</button>");
        expect(await webGameEntry(cwd, entry)).toBe(entry);
        expect(await webGameEntry(cwd, "index.html", folder)).toBe(entry);
        expect(await webGameEntry(cwd, entry, folder)).toBe(entry);
        expect(await webGameEntry(cwd, page.path)).toBeUndefined();
        await configure({ versions: [page] });
        expect(await webGameEntry(cwd, page.path)).toBe(page.path);
        expect(await webGameEntry(cwd, page.path, folder)).toBeUndefined();
        const worker = { glitchlessFolder: folder, completedAt: null };
        const opus = { ...page, id: "opus", name: "Opus · Round 2", path: entry };
        await configure({ default: opus.id, versions: [page, opus] });
        expect(await webPlayStatus(cwd, entry, [{ ...worker, status: "running" }])).toEqual({
          active: false,
          inactive: expect.stringContaining("still working"),
        });
        expect(await webPlayStatus(cwd, entry, [{ ...worker, status: "completed" }])).toEqual({
          active: true,
        });
        expect((await webPlayStatus(cwd, page.path, [])).inactive).toMatch(/another default/);
        const saved = Math.floor((await NodeFSP.stat(path(".glitchless/play.json"))).mtimeMs);
        const stopped = (completedAt: number) => [
          {
            ...worker,
            status: "cancelled" as const,
            completedAt: DateTime.makeUnsafe(completedAt),
          },
        ];
        // Listed before the helper was stopped: maybe half written. Saved again after: offered.
        expect(await webPlayStatus(cwd, entry, stopped(saved + 1000))).toEqual({
          active: false,
          inactive: expect.stringContaining("save play.json again"),
        });
        expect(await checkPlayMap(cwd, stopped(saved + 1000))).toEqual({
          listed: ["arcade"],
          skipped: [],
          hidden: [expect.stringMatching(/^Opus · Round 2: its helper stopped/)],
        });
        expect(await webPlayStatus(cwd, entry, stopped(saved - 1000))).toEqual({ active: true });
        expect(await checkPlayMap(cwd, stopped(saved - 1000))).toEqual({
          listed: ["arcade", "opus"],
          skipped: [],
        });
        await configure({ default: page.id, versions: [page, opus] });
        expect((await webPlayStatus(cwd, entry, [{ ...worker, status: "completed" }])).active).toBe(
          false,
        );
        expect(await webGameEntry(cwd, "playable-version-1-ABC123/index.html")).toBeUndefined();
        expect(await webGameEntry(cwd, "private/index.html")).toBeUndefined();
        expect(await webGameEntry(cwd, "../index.html")).toBeUndefined();
        expect(await webGameEntry(cwd, "index.html", "private")).toBeUndefined();
        expect(await webGameEntry(cwd, "index.html", "../" + folder)).toBeUndefined();
        if (HostProcess.Platform.defaultValue() !== "win32") {
          await NodeFSP.symlink(path("private"), path("playable-link-ABC123"), "dir");
          expect(await webGameEntry(cwd, "playable-link-ABC123/index.html")).toBeUndefined();
        }
      }),
    ),
    Effect.provide(NodeServices.layer),
  ),
);

it.effect(
  "offers newer numbered builds first even in a fresh thread with no recorded handoffs",
  () =>
    project.pipe(
      Effect.flatMap(({ cwd, write, configure }) =>
        Effect.promise(async () => {
          const folder = (n: number) => `playable-version-${n}-ABC123`;
          await write("index.html", "<button>Play</button>");
          expect(await playsNatively(cwd)).toBe(false);
          for (const number of [1, 2, 10]) {
            await write(folder(number) + "/project.godot", godot);
            await write(folder(number) + "/scenes/Main.tscn", "[gd_scene format=3]");
          }
          const list = () => discover(cwd).then((items) => items.map((item) => item.name));
          expect(await list()).toEqual(["Version 10", "Version 2", "Version 1"]);
          await configure({
            default: "day",
            versions: [
              { id: "day", name: "Daylight", engine: "godot", path: folder(1) + "/project.godot" },
            ],
          });
          expect(await list()).toEqual(["Daylight", "Version 10", "Version 2"]);
          expect(await playsNatively(cwd)).toBe(true);
          await write(page.path, "<button>Play</button>");
          await configure({ default: page.id, versions: [page] });
          expect(await playsNatively(cwd)).toBe(false);
        }),
      ),
      Effect.provide(NodeServices.layer),
    ),
);

it.effect(
  "merges named versions first and only finds complete native projects in the root and assigned folders",
  () =>
    project.pipe(
      Effect.flatMap(({ cwd, path, write, configure }) =>
        Effect.promise(async () => {
          const first = "playable-version-1-moon-XYZ123";
          const second = "playable-river-ABC789";
          await write("project.godot", 'run/main_scene="uid://a123456"');
          await write(first + "/project.godot", godot);
          await write(first + "/scenes/Main.tscn", "[gd_scene format=3]");
          await write(second + "/Assets/Level.unity", "asset");
          await write(
            second + "/ProjectSettings/ProjectVersion.txt",
            "m_EditorVersion: 2022.3.10f1",
          );
          await write("Orbit.uproject", "{}");
          await write("Race.rbxlx", "<roblox/>");
          await write("playable-broken-abc123/project.godot", godot);
          await write("playable-missing-abc123/ProjectSettings/ProjectVersion.txt", "v1");
          await write("playable-unassigned/Demo.rbxl", "fixture");
          await write("nested/Other.uproject", "{}");
          await write("api_key.rbxl", "not a route");
          await write("index.html", "<title>Browser game</title>");
          await write(page.path, "<title>Arcade</title>");
          const found = await discover(cwd);
          expect(found).toHaveLength(5);
          expect(found.every(valid)).toBe(true);
          expect(found).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ id: "godot-main", path: "project.godot", engine: "godot" }),
              expect.objectContaining({
                name: "Version 1",
                path: first + "/project.godot",
                engine: "godot",
              }),
              expect.objectContaining({
                name: "River",
                path: second + "/ProjectSettings/ProjectVersion.txt",
                engine: "unity",
              }),
              expect.objectContaining({ name: "Orbit", engine: "unreal" }),
              expect.objectContaining({ name: "Race", engine: "roblox" }),
            ]),
          );
          for (const version of found)
            expect(await nativeGameEntry(cwd, version)).toEqual({
              engine: version.engine,
              entry: path(version.path),
            });
          const direct = {
            id: "moon",
            name: "Moon bridge",
            path: first + "/project.godot",
            engine: "godot",
          };
          const action = { id: "test", name: "Test build", engine: "custom", action: "play-debug" };
          await configure({ default: "moon", versions: [page, direct, action] });
          const merged = await discover(cwd);
          expect(merged).toHaveLength(7);
          expect(merged.slice(0, 3)).toMatchObject([
            page,
            { ...direct, preferred: true },
            { ...action, path: "" },
          ]);
          expect(merged).toEqual(await discover(cwd));
          expect(await nativeGameEntry(cwd, merged[0]!)).toBeNull();
          expect(await nativeGameEntry(cwd, merged[2]!)).toBeNull();
          expect(await nativeGameEntry(cwd, merged[1]!)).toEqual({
            engine: "godot",
            entry: path(direct.path),
          });
          await write(first + "/scenes/Main.tscn", "changed scene");
          expect(await nativeGameEntry(cwd, merged[1]!)).toBeNull();
          const renewed = (await discover(cwd))[1]!;
          await configure({ versions: [{ ...direct, name: "New name" }] });
          expect(await nativeGameEntry(cwd, renewed)).toBeNull();
        }),
      ),
      Effect.provide(NodeServices.layer),
    ),
);

it.effect(
  "keeps valid versions beside bad entries, says why, and never follows links or repeats a secret",
  () =>
    project.pipe(
      Effect.flatMap(({ cwd, path, write, configure }) =>
        Effect.promise(async () => {
          await write(page.path, "game");
          const night = { id: "night", name: "Night 2", engine: "web", path: "web/Night.html" };
          await write(night.path, "game");
          const configuration = { versions: [page] };
          const listing = async (config: unknown) => {
            await configure(config);
            const { versions, problems } = await discoverPlayVersions(cwd);
            expect(versions.every(valid)).toBe(true);
            return {
              names: versions.map((v) => v.name),
              preferred: versions.find((v) => v.preferred)?.id,
              problems,
            };
          };
          // Harmless: extra keys and labels that only need tidying keep their version.
          for (const [extra, name] of [
            [{ args: ["--x"], command: "start" }, "Arcade"],
            [{ name: "Long ".repeat(40) }, "Long ".repeat(16).trim()],
            [{ name: "  🚀 Arcade / beta " }, "Arcade beta"],
            [{ name: undefined }, "arcade"],
          ] as const)
            expect(await listing({ command: "start", versions: [{ ...page, ...extra }] })).toEqual({
              names: [name],
              preferred: undefined,
              problems: [],
            });
          // Ordinary game words are not secrets.
          for (const word of [
            "mask-powers",
            "task-list-for-players",
            "token-hunt",
            "secret-level",
          ]) {
            await write(word + "/index.html", "game");
            const built = { ...page, id: word, name: word, path: word + "/index.html" };
            const action = { id: "run-" + word, name: "Run", engine: "custom", action: word };
            expect(await listing({ default: word, versions: [built, action] })).toEqual({
              names: [word, "Run"],
              preferred: word,
              problems: [],
            });
          }
          const key = ["sk", "proj", "a1B2c3D4e5F6g7H8i9J0"].join("-");
          const bad = (extra: object) => ({ ...night, id: "bad", name: "Broken", ...extra });
          for (const [entry, reason, field] of [
            [bad({ action: "play" }), "target"],
            [bad({ path: undefined }), "target"],
            [bad({ id: "bad id" }), "id"],
            [bad({ id: page.id }), "duplicate"],
            [bad({ engine: "html" }), "engine"],
            [bad({ path: "web/../web/Night.html" }), "path"],
            [bad({ path: "https://example.org/index.html" }), "path"],
            [bad({ path: path(night.path) }), "path"],
            [bad({ path: "web/api_key.html" }), "path"],
            [bad({ path: "web/Gone.html" }), "missing"],
            [bad({ path: "web/Night.htm" }), "missing"],
            [bad({ path: page.path }), "same-file"],
            [bad({ path: undefined, action: "run --game" }), "action"],
            [bad({ id: key }), "secret", "id"],
            [bad({ path: "web/" + key + ".html" }), "secret", "path"],
            [bad({ path: undefined, action: "x-" + key }), "secret", "action"],
          ] as const) {
            const listed = await listing({ default: night.id, versions: [page, entry, night] });
            expect(listed).toEqual({
              names: ["Arcade", "Night 2"],
              preferred: "night",
              problems: [{ entry: "Broken", position: 2, reason, ...(field ? { field } : {}) }],
            });
            expect(listed.problems.map(describePlayProblem).join()).not.toContain(key);
          }
          expect(
            await listing({ versions: [page, { ...night, id: key, name: key }, null] }),
          ).toMatchObject({
            names: ["Arcade"],
            problems: [
              { position: 2, reason: "secret", field: "id" },
              { position: 3, reason: "entry" },
            ],
          });
          for (const lost of ["missing", "", 7, "sk-" + key])
            expect(await listing({ versions: [page, night], default: lost })).toEqual({
              names: ["Arcade", "Night 2"],
              preferred: "arcade",
              problems: [{ reason: "default" }],
            });
          expect(
            await listing({
              versions: [page, { ...night, name: "Version 2" }],
              default: "missing",
            }),
          ).toMatchObject({ preferred: "night" });
          expect(
            await listing({
              versions: [page, { ...night, path: "web/Gone.html" }],
              default: "night",
            }),
          ).toEqual({
            names: ["Arcade"],
            preferred: "arcade",
            problems: [{ entry: "Night 2", position: 2, reason: "missing" }],
          });
          const many = Array.from({ length: 33 }, (_, i) => ({
            id: "ver-" + i,
            name: "Run " + i,
            engine: "custom",
            action: "run",
          }));
          const full = await listing({ versions: many });
          expect(full.names).toHaveLength(32);
          expect(full.problems).toEqual([{ reason: "limit" }]);
          expect((await listing({ default: "x" })).problems).toEqual([{ reason: "file-shape" }]);
          const problems = () => discoverPlayVersions(cwd).then((found) => found.problems);
          await write(".glitchless/play.json", '{"versions":[}');
          expect(await problems()).toEqual([{ reason: "file-json" }]);
          await write(".glitchless/play.json", JSON.stringify(configuration) + " ".repeat(32768));
          expect(await problems()).toEqual([{ reason: "file-size" }]);
          expect(await discover(cwd)).toEqual([]);
          await write("manifest.json", JSON.stringify(configuration));
          await NodeFSP.unlink(path(".glitchless/play.json"));
          await NodeFSP.symlink(path("manifest.json"), path(".glitchless/play.json"));
          expect(await problems()).toEqual([{ reason: "file-linked" }]);
          expect(await discover(cwd)).toEqual([]);
          await NodeFSP.symlink(path("web"), path("playable-link-abc123"), "dir");
          await write("web/Other.rbxl", "fixture");
          await write(
            "playable-traversal-abc123/project.godot",
            'run/main_scene="res://../web/Arcade.html"',
          );
          await NodeFSP.link(path(page.path), path("Linked.rbxl"));
          expect(await discover(cwd)).toEqual([]);
          await write("Start.uproject", "{}");
          const [selected] = await discover(cwd);
          expect(selected?.engine).toBe("unreal");
          await NodeFSP.rename(path("Start.uproject"), path("renamed.json"));
          await NodeFSP.symlink(path("renamed.json"), path("Start.uproject"));
          expect(await nativeGameEntry(cwd, selected!)).toBeNull();
        }),
      ),
      Effect.provide(NodeServices.layer),
    ),
);

it.effect(
  "only offers native binaries and the bundle's named executable, never scripts or substitute links",
  () =>
    project.pipe(
      Effect.flatMap(({ cwd, path, write, configure }) =>
        Effect.promise(async () => {
          const elf = Buffer.alloc(64);
          elf.set([0x7f, 69, 76, 70, 2, 1]);
          elf.writeUInt16LE(2, 16);
          const mach = Buffer.alloc(32);
          mach.writeUInt32BE(0xcffaedfe);
          mach.writeUInt32LE(2, 12);
          const pe = Buffer.alloc(128);
          pe.write("MZ");
          pe.writeUInt32LE(64, 60);
          pe.write("PE", 64);
          pe.writeUInt16LE(2, 86);
          await write("test.exe", pe, 0o755);
          await write("racer", elf, 0o755);
          const run = "Garden.app/Contents/MacOS/Bloom";
          await write(
            "Garden.app/Contents/Info.plist",
            "<plist><dict><key>CFBundleExecutable</key><string>Bloom</string></dict></plist>",
          );
          await write(run, mach, 0o755);
          await write("Garden.app/Contents/MacOS/Decoy", mach, 0o755);
          await write("release/test.sh", "#!/bin/sh\nexit 0", 0o755);
          await write("release/Fake.exe", "MZ" + " ".repeat(100), 0o755);
          await configure({
            versions: [
              { id: "bad", name: "Shell", engine: "custom", path: "release/test.sh" },
              { id: "fake", name: "Fake", engine: "custom", path: "release/Fake.exe" },
            ],
          });
          await write("BloomNative", mach, 0o755);
          const list = async (platform: NodeJS.Platform) =>
            (await discover(cwd, platform)).map((v) => v.path).sort();
          expect(await list("linux")).toEqual(["racer"]);
          expect(await list("win32")).toEqual(["test.exe"]);
          expect(await list("darwin")).toEqual(["BloomNative", "Garden.app"]);
          if (HostProcess.Platform.defaultValue() === "darwin") {
            const bundle = (await discover(cwd)).find((v) => v.path.endsWith(".app"))!;
            expect(await nativeGameEntry(cwd, bundle)).toEqual({
              engine: "custom",
              entry: path("Garden.app"),
            });
            const binary = Buffer.from(
              "YnBsaXN0MDDRAQJfEBJDRkJ1bmRsZUV4ZWN1dGFibGVVQmxvb20ICyAAAAAAAAABAQAAAAAAAAADAAAAAAAAAAAAAAAAAAAAJg==",
              "base64",
            );
            await write("Garden.app/Contents/Info.plist", binary);
            expect(await list("darwin")).toEqual(["BloomNative", "Garden.app"]);
            expect(await nativeGameEntry(cwd, bundle)).toBeNull();
          }
          await write(run, "#!/bin/sh\nexit 0", 0o755);
          expect(await list("darwin")).toEqual(["BloomNative"]);
          await NodeFSP.unlink(path(run));
          await NodeFSP.symlink(path("Garden.app/Contents/MacOS/Decoy"), path(run));
          expect(await list("darwin")).toEqual(["BloomNative"]);
        }),
      ),
      Effect.provide(NodeServices.layer),
    ),
);

it.effect("plays a game whose own folder is a link, and still refuses links inside it", () =>
  project.pipe(
    Effect.flatMap(({ path, write }) =>
      Effect.promise(async () => {
        if (HostProcess.Platform.defaultValue() === "win32") return;
        await write("drive/game/web/Arcade.html", "game");
        await write("drive/game/project.godot", godot);
        await write("drive/game/scenes/Main.tscn", "[gd_scene format=3]");
        await write("outside/index.html", "private");
        await write(
          "drive/game/.glitchless/play.json",
          JSON.stringify({
            default: page.id,
            versions: [page, { ...page, id: "out", name: "Outside", path: "out/index.html" }],
          }),
        );
        await NodeFSP.symlink(path("outside"), path("drive/game/out"));
        await NodeFSP.symlink(path("drive/game"), path("link"));
        const linked = path("link");
        const { versions, problems } = await discoverPlayVersions(linked);
        expect(versions.map((v) => v.path)).toEqual([page.path, "project.godot"]);
        expect(problems).toEqual([{ entry: "Outside", position: 2, reason: "linked" }]);
        expect(await nativeGameEntry(linked, versions[1]!)).toEqual({
          engine: "godot",
          entry: path("drive/game/project.godot"),
        });
        expect(await webGameEntry(linked, page.path)).toBe(page.path);
        expect(await webGameEntry(linked, "out/index.html")).toBeUndefined();
        expect(await webPlayStatus(linked, page.path, [])).toEqual({ active: true });
        await NodeFSP.rename(path("drive"), path("unplugged"));
        expect(await discoverPlayVersions(linked)).toEqual({ versions: [], problems: [] });
      }),
    ),
    Effect.provide(NodeServices.layer),
  ),
);

it.effect("tells agents which entries Play lists and which it skipped", () =>
  project.pipe(
    Effect.flatMap(({ cwd, write, configure }) =>
      Effect.promise(async () => {
        await write(page.path, "game");
        expect(await checkPlayMap(cwd)).toBeUndefined();
        await configure({
          versions: [{ ...page, path: "gone.html" }, { ...page, id: "a b" }, page],
        });
        expect(await checkPlayMap(cwd)).toEqual({
          listed: [],
          skipped: [
            "Entry 1 (Arcade): the file does not exist.",
            expect.stringMatching(/^Entry 2 \(Arcade\): id must start/),
            "Entry 3 (Arcade): an earlier entry already uses this id.",
          ],
        });
        await configure({ versions: [page] });
        expect(await checkPlayMap(cwd)).toEqual({ listed: ["arcade"], skipped: [] });
        const folder = "playable-version-1-ABC123";
        await write(folder + "/index.html", "game");
        const done = {
          glitchlessFolder: folder,
          status: "completed" as const,
          completedAt: DateTime.makeUnsafe(1000),
        };
        expect(await checkPlayMap(cwd, [done])).toEqual({
          listed: ["arcade"],
          skipped: [],
          unlisted: [folder + "/index.html"],
        });
        expect(await checkPlayMap(cwd, [{ ...done, status: "running" }])).toEqual({
          listed: ["arcade"],
          skipped: [],
        });
        const v1 = { ...page, id: "v1", name: "V1", path: folder + "/index.html", hidden: true };
        await configure({ default: page.id, versions: [v1, page] });
        expect(await checkPlayMap(cwd, [done])).toEqual({
          listed: ["arcade"],
          skipped: [],
          hidden: ["V1: hidden on request."],
        });
        // The version Play opens cannot be hidden, and a hidden one never becomes the fallback.
        await configure({ default: "v1", versions: [v1, page] });
        expect((await checkPlayMap(cwd, [done]))?.listed).toEqual(["v1", "arcade"]);
        await configure({ default: "gone", versions: [{ ...v1, name: "V9" }, page] });
        expect((await discover(cwd)).find((v) => v.preferred)?.id).toBe("arcade");
      }),
    ),
    Effect.provide(NodeServices.layer),
  ),
);
