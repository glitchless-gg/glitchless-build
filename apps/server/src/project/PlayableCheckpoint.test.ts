import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  AuthSourceControlWriteScope,
  PlayableRequest,
  VcsProcessExitError,
  clientRpcRequiredScopes,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Revisions from "../assets/WorkspacePreviewRevisions.ts";
import * as ServerConfig from "../config.ts";
import * as Processes from "../vcs/VcsProcess.ts";
import { retireArtistFolder, starterPage } from "./NewGame.ts";
import { playableCheckpoint, playableHead } from "./PlayableCheckpoint.ts";

const acceptsRequest = Schema.is(PlayableRequest);
const layer = Layer.mergeAll(
  Processes.layer,
  Revisions.layer,
  ServerConfig.layerTest(process.cwd(), { prefix: "playable-test-" }),
).pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));
it.effect(
  "cuts only verified independent playables, deduplicates and restores a copy beside later work",
  () =>
    Effect.gen(function* () {
      expect(clientRpcRequiredScopes(WS_METHODS.projectsPlayable, undefined)).toEqual([
        AuthSourceControlWriteScope,
        AuthFilesystemReadScope,
        AuthFilesystemWriteScope,
      ]);
      expect(clientRpcRequiredScopes(WS_METHODS.projectsPlayableHeads, undefined)).toEqual(
        clientRpcRequiredScopes(WS_METHODS.projectsPlayable, undefined),
      );
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      const cwd = path.join(root, "game");
      const processes = yield* Processes.VcsProcess;
      const git = (...args: string[]) =>
        processes
          .run({ cwd, command: "git", args, operation: "fixture" })
          .pipe(Effect.map((r) => r.stdout.trim()));
      const write = (name: string, content: string) =>
        fs.writeFileString(path.join(cwd, name), content);
      yield* fs.makeDirectory(cwd);
      yield* git("init", "-q");
      yield* write("glitchless.build.json", '{"engine":"web","includeGlitchless":false}');
      yield* git("add", "glitchless.build.json");
      yield* git(
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=game@localhost",
        "-c",
        "commit.gpgSign=false",
        "-c",
        "core.hooksPath=/dev/null",
        "commit",
        "-qm",
        "Initial",
      );
      const head = yield* git("rev-parse", "HEAD");
      yield* write("index.html", "play one");
      yield* write("game.js", 'load(); const next = () => import("./level2.js")');
      yield* write("level2.js", 'import "./built.js"; import "./secret-room.js"');
      yield* write("secret-room.js", 'import "./config.js"');
      yield* write("config.js", "speed = 7");
      yield* write("built.js", "ignored");
      yield* write("creator.js", "my pending work");
      yield* git("add", "creator.js");
      yield* write(".env", "test only");
      yield* fs.makeDirectory(path.join(cwd, "art"));
      yield* fs.makeDirectory(path.join(cwd, "audio"));
      const glb = new Uint8Array([1, 22, 0, 251, 188, 204, 115]);
      yield* fs.writeFile(path.join(cwd, "art/tree.glb"), glb);
      yield* write("audio/later.ogg", "later");
      yield* write("audio/gone.ogg", "removed");
      yield* git("add", "audio/later.ogg", "audio/gone.ogg");
      yield* fs.remove(path.join(cwd, "audio/gone.ogg"));
      yield* write("art/private.png", "private");
      yield* fs.makeDirectory(path.join(cwd, "sprites"));
      yield* write("sprites/boss.png", "later");
      yield* write("sprites/key.png", "later");
      yield* write("art/excluded.png", "ignored");
      yield* write(".gitignore", "art/excluded.png\nbuilt.js");
      const index = yield* git("ls-files", "--stage");
      const preview = yield* Revisions.WorkspacePreviewRevisions;
      const document = { workspaceRoot: cwd, entryRelativePath: "index.html" };
      const revision = (yield* preview.revision(document))!;
      yield* preview.observe(document, "game.js");
      yield* preview.observe(document, "art/tree.glb");
      yield* preview.observe(document, "config.js");
      const save = (revision: string, version: string) =>
        playableCheckpoint(root, cwd, { action: "save", revision, version, path: "index.html" });
      expect(yield* playableHead(root, cwd)).toBeUndefined();
      const first = yield* save(revision, "0.3.1");
      expect(first?.history[0]).toMatchObject({ number: 1, version: "v0.3.1" });
      expect(yield* playableHead(root, cwd)).toBe(first?.history[0]?.commit);
      expect(yield* playableHead(path.dirname(root), cwd)).toBeUndefined();
      yield* git("pack-refs", "--all");
      expect(yield* playableHead(root, cwd)).toBe(first?.history[0]?.commit);
      yield* write("glitchless.build.json", '{"engine":"godot","includeGlitchless":false}');
      expect(yield* playableHead(root, cwd)).toBeUndefined();
      yield* write("glitchless.build.json", '{"engine":"web","includeGlitchless":false}');
      expect((yield* save(revision, "0.3.1"))?.history).toEqual(first?.history);
      yield* write("index.html", "play two");
      expect(yield* save(revision, "0.3.1")).toMatchObject({ stale: true });
      const next = (yield* preview.revision(document))!;
      const interrupted = yield* save(next, "v0.3.2").pipe(
        Effect.provideService(Processes.VcsProcess, {
          run: (input) =>
            input.args.includes("update-ref")
              ? Effect.fail(
                  new VcsProcessExitError({
                    operation: input.operation,
                    command: input.command,
                    cwd: input.cwd,
                    exitCode: 128,
                    detail: "No space left on device",
                  }),
                )
              : processes.run(input),
        }),
      );
      expect(interrupted).toBeNull();
      expect((yield* playableCheckpoint(root, cwd, { action: "history" }))?.history).toEqual(
        first?.history,
      );
      expect(yield* fs.readFileString(path.join(cwd, "index.html"))).toBe("play two");
      expect(yield* fs.readFileString(path.join(cwd, "creator.js"))).toBe("my pending work");
      expect(yield* git("ls-files", "--stage")).toBe(index);
      const second = yield* save(next, "v0.3.2");
      expect(second?.history).toHaveLength(2);
      expect(second?.history[0]).toMatchObject({ number: 2, version: "v0.3.2" });
      expect(yield* git("rev-parse", "HEAD")).toBe(head);
      expect(yield* git("ls-files", "--stage")).toBe(index);
      expect(yield* git("ls-tree", "-r", "--name-only", first!.history[0]!.commit)).toBe(
        "art/tree.glb\naudio/later.ogg\nconfig.js\ngame.js\nindex.html\nlevel2.js\nsecret-room.js\nsprites/boss.png\nsprites/key.png",
      );
      expect(yield* playableCheckpoint(root, cwd, { action: "restore", commit: head })).toBeNull();
      expect(yield* playableCheckpoint(root, cwd, { action: "play", commit: head })).toBeNull();
      const tested = yield* playableCheckpoint(root, cwd, {
        action: "play",
        commit: first!.history[0]!.commit,
      });
      expect(tested).toMatchObject({ snapshot: { kind: "tested", sourcePath: "index.html" } });
      if (!tested || !("snapshot" in tested)) return;
      const prior = tested.snapshot;
      expect(prior.cwd.startsWith(cwd)).toBe(false);
      expect(yield* fs.readFileString(path.join(prior.cwd, prior.path))).toBe("play one");
      expect(Array.from(yield* fs.readFile(path.join(prior.cwd, "art/tree.glb")))).toEqual(
        Array.from(glb),
      );
      yield* write("index.html", '<script src="./game.js"></script>');
      const wip = yield* playableCheckpoint(root, cwd, { action: "snapshot", path: "index.html" });
      expect(wip).toMatchObject({ snapshot: { kind: "wip", sourcePath: "index.html" } });
      if (!wip || !("snapshot" in wip)) return;
      const current = wip.snapshot;
      expect(current.cwd).not.toBe(prior.cwd);
      expect((yield* fs.readDirectory(current.cwd)).toSorted()).toEqual([
        "art",
        "audio",
        "config.js",
        "game.js",
        "index.html",
        "level2.js",
        "secret-room.js",
        "sprites",
      ]);
      expect(yield* fs.readDirectory(path.join(current.cwd, "art"))).toEqual(["tree.glb"]);
      yield* write("game.js", "edited()");
      expect(yield* fs.readFileString(path.join(current.cwd, "game.js"))).toContain("load()");
      expect(yield* fs.readFileString(path.join(prior.cwd, "game.js"))).toContain("load()");
      yield* playableCheckpoint(root, root, { action: "release", id: current.id });
      expect(yield* fs.exists(current.cwd)).toBe(true);
      yield* playableCheckpoint(root, cwd, { action: "release", id: current.id });
      expect(yield* fs.exists(current.cwd)).toBe(false);
      expect(yield* fs.exists(prior.cwd)).toBe(true);
      expect((yield* fs.readDirectory(cwd)).some((name) => name.startsWith("playable-"))).toBe(
        false,
      );
      yield* write("index.html", "creator's own later work");
      const recovered = yield* playableCheckpoint(root, cwd, {
        action: "restore",
        commit: first!.history[0]!.commit,
      });
      expect(recovered).toHaveProperty("restored");
      if (!recovered || !("restored" in recovered)) return;
      expect(recovered.restored).toMatch(/^playable-recovery-[a-zA-Z0-9]{6}\/index\.html$/);
      const copy = path.join(cwd, recovered.restored);
      expect(yield* fs.readFileString(copy)).toBe("play one");
      expect(Array.from(yield* fs.readFile(path.join(path.dirname(copy), "art/tree.glb")))).toEqual(
        Array.from(glb),
      );
      expect(yield* fs.readFileString(path.join(cwd, "index.html"))).toBe(
        "creator's own later work",
      );
      expect(yield* git("ls-files", "--stage")).toBe(index);
      yield* fs.makeDirectory(path.join(cwd, "art", "nested"));
      yield* write("art/nested/tree2.png", "blocked link");
      yield* preview.observe(document, "art/nested/tree2.png");
      yield* fs.rename(path.join(cwd, "art", "nested"), path.join(cwd, "outside"));
      yield* fs.symlink(path.join(cwd, "outside"), path.join(cwd, "art/nested"));
      expect(yield* save((yield* preview.revision(document))!, "0.3.3")).toBeNull();
      yield* fs.remove(path.join(cwd, "art/nested"));
      yield* fs.symlink(path.join(cwd, "creator.js"), path.join(cwd, "art/link.png"));
      expect(yield* save((yield* preview.revision(document))!, "0.3.3")).toBeNull();
      expect((yield* playableCheckpoint(root, cwd, { action: "history" }))?.history).toEqual(
        second?.history,
      );
    }).pipe(Effect.scoped, Effect.provide(layer)),
);
it.effect(
  "rejects SDK shells, preserves the selected prototype path and plays its verified revision",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      const cwd = path.join(root, "game");
      const folder = "playable-version-9-workshop";
      const entryRelativePath = folder + "/index.html";
      yield* fs.makeDirectory(path.join(cwd, folder), { recursive: true });
      yield* (yield* Processes.VcsProcess).run({
        cwd,
        command: "git",
        args: ["init", "-q"],
        operation: "fixture",
      });
      yield* fs.writeFileString(
        path.join(cwd, "glitchless.build.json"),
        '{"engine":"web","includeGlitchless":false}',
      );
      yield* fs.writeFileString(path.join(cwd, "index.html"), starterPage);
      expect(
        yield* playableCheckpoint(root, cwd, { action: "snapshot", path: "index.html" }),
      ).toBeNull();
      yield* fs.writeFileString(path.join(cwd, entryRelativePath), "playable");
      // Files the first screen never asks for: a level's code, its art, and enough to pass 512.
      const inFolder = (name: string) => path.join(cwd, folder, name);
      for (const name of ["boss", "assets", "captures"]) yield* fs.makeDirectory(inFolder(name));
      yield* fs.writeFileString(inFolder("boss/stage.js"), 'import "../secret-room.js"');
      yield* fs.writeFileString(inFolder("secret-room.js"), "level()");
      yield* fs.writeFileString(inFolder("secret-notes.js"), "private");
      yield* fs.writeFileString(inFolder("captures/shot.png"), "playtest");
      yield* fs.writeFileString(inFolder(".env"), "private");
      yield* Effect.forEach(Array.from({ length: 520 }), (_, i) =>
        fs.writeFileString(inFolder("assets/" + i + ".png"), "art " + i),
      );
      const wip = yield* playableCheckpoint(root, cwd, {
        action: "snapshot",
        path: entryRelativePath,
      });
      expect(wip).toMatchObject({ snapshot: { kind: "wip" } });
      if (!wip || !("snapshot" in wip)) return;
      const preview = yield* Revisions.WorkspacePreviewRevisions;
      const revision = (yield* preview.revision({
        workspaceRoot: cwd,
        entryRelativePath: path.normalize(entryRelativePath),
      }))!;
      const request = { action: "save" as const, revision, path: entryRelativePath };
      expect(acceptsRequest(request)).toBe(true);
      const save = yield* playableCheckpoint(root, cwd, request);
      expect(
        yield* playableCheckpoint(root, cwd, {
          action: "save",
          revision,
          path: "private/index.html",
        }),
      ).toBeNull();
      expect(save?.history.length).toBe(1);
      // The creator moves the game to another drive and leaves a link in its place.
      const drive = path.join(yield* fs.realPath(yield* fs.makeTempDirectoryScoped()), "game");
      yield* fs.rename(cwd, drive);
      yield* fs.symlink(drive, cwd);
      expect(yield* playableHead(root, cwd)).toBe(save!.history[0]!.commit);
      expect(save?.history[0]?.sourcePath).toBe(entryRelativePath);
      yield* fs.remove(path.join(cwd, folder), { recursive: true });
      const copy = yield* playableCheckpoint(root, cwd, {
        action: "play",
        commit: save!.history[0]!.commit,
      });
      expect(copy).toMatchObject({
        snapshot: { kind: "tested", sourcePath: entryRelativePath, path: "index.html" },
      });
      if (!copy || !("snapshot" in copy)) return;
      expect(yield* fs.readFileString(path.join(copy.snapshot.cwd, "index.html"))).toBe("playable");
      for (const { cwd: copied } of [copy.snapshot, wip.snapshot]) {
        expect((yield* fs.readDirectory(copied)).toSorted()).toEqual([
          "assets",
          "boss",
          "index.html",
          "secret-room.js",
        ]);
        expect(yield* fs.readFileString(path.join(copied, "secret-room.js"))).toBe("level()");
        expect(yield* fs.readDirectory(path.join(copied, "assets"))).toHaveLength(520);
      }
      expect(yield* fs.readFileString(path.join(cwd, "index.html"))).toBe(starterPage);
      const saveRoot = Effect.fn("Fixture.saveRoot")(function* () {
        const path = "index.html";
        const revision = (yield* preview.revision({
          workspaceRoot: drive,
          entryRelativePath: path,
        }))!;
        return yield* playableCheckpoint(root, cwd, { action: "save", revision, path });
      });
      expect(yield* saveRoot()).toBeNull();
      yield* fs.writeFileString(path.join(cwd, "index.html"), "playable");
      const promotion = yield* saveRoot();
      expect(promotion?.history).toHaveLength(2);
      expect(promotion?.history.map((item) => item.sourcePath)).toEqual([
        "index.html",
        entryRelativePath,
      ]);
      expect(
        yield* playableCheckpoint(root, cwd, {
          action: "play",
          commit: promotion!.history[0]!.commit,
        }),
      ).toMatchObject({
        snapshot: { kind: "tested", sourcePath: "index.html" },
      });
    }).pipe(Effect.scoped, Effect.provide(layer)),
);
it.effect("retires only empty scoped artist folders, leaving real work and links alone", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const cwd = yield* fs.makeTempDirectoryScoped();
    for (const name of ["concept-swarm-qwerty", "concept-trees-QAZ123", "other"])
      yield* fs.makeDirectory(path.join(cwd, name));
    yield* fs.writeFileString(path.join(cwd, "concept-trees-QAZ123", "keep.png"), "keep");
    yield* fs.symlink(path.join(cwd, "other"), path.join(cwd, "concept-link-ABC123"));
    for (const name of [
      "concept-swarm-qwerty",
      "concept-trees-QAZ123",
      "concept-link-ABC123",
      "other",
      "../other",
    ])
      yield* retireArtistFolder(path, cwd, name);
    expect((yield* fs.readDirectory(cwd)).toSorted()).toEqual([
      "concept-link-ABC123",
      "concept-trees-QAZ123",
      "other",
    ]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
