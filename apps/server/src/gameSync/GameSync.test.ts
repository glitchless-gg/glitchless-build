// oxlint-disable effecttsgo/node-builtin-import -- Two games on disk, compared as a player would find them.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { CommandId, type ExecutionEnvironmentDescriptor, ProjectId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";

import * as ServerConfig from "../config.ts";
import * as GitManager from "../git/GitManager.ts";
import * as GitWorkflow from "../git/GitWorkflowService.ts";
import * as RuntimeLayer from "../orchestration-v2/runtimeLayer.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import {
  descriptorOf,
  layerLinkingEnvironment,
  linkTo,
  servePeer,
} from "../peer/PeerLinks.testkit.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectEnrichmentService from "../project/ProjectEnrichmentService.ts";
import * as ProjectFaviconResolver from "../project/ProjectFaviconResolver.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as GameSync from "./GameSync.ts";
import * as GameSyncHttp from "./http.ts";

const laptop = descriptorOf("environment-laptop", "Laptop");
const tower = descriptorOf("environment-tower", "SWARM-1", { gameSync: true });
const gameId = ProjectId.make("project:night-lights");

const temp = (name: string) =>
  Effect.acquireRelease(
    Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), name))),
    (folder) => Effect.promise(() => NodeFSP.rm(folder, { recursive: true, force: true })),
  );
const write = (root: string, files: Record<string, string>) =>
  Effect.promise(async () => {
    for (const [path, text] of Object.entries(files)) {
      const file = NodePath.join(root, path);
      await NodeFSP.mkdir(NodePath.dirname(file), { recursive: true });
      await NodeFSP.writeFile(file, text);
    }
  });
const read = (root: string, path: string) =>
  Effect.promise(() => NodeFSP.readFile(NodePath.join(root, path), "utf8").catch(() => undefined));

/** One computer's games: its real project list, history and folders, on a home of its own. */
const layerGames = (home: string) =>
  ManagedProjectFolders.layer.pipe(
    Layer.provideMerge(RuntimeLayer.layerProjectService),
    Layer.provideMerge(
      ProjectEnrichmentService.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(RepositoryIdentityResolver.RepositoryIdentityResolver, {
              resolve: () => Effect.succeed(null),
            }),
            Layer.succeed(ProjectFaviconResolver.ProjectFaviconResolver, {
              invalidate: () => Effect.void,
              resolvePath: () => Effect.succeed(null),
            }),
          ),
        ),
      ),
    ),
    Layer.provideMerge(WorkspacePaths.layer),
    Layer.provideMerge(
      GitWorkflow.layer.pipe(
        Layer.provide(VcsDriverRegistry.layer.pipe(Layer.provide(VcsProcess.layer))),
        Layer.provide(Layer.succeed(GitManager.GitManager, {} as never)),
      ),
    ),
    Layer.provideMerge(GitVcsDriver.layer.pipe(Layer.provide(VcsProcess.layer))),
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provideMerge(ServerSettings.layerTest()),
    Layer.provideMerge(ServerConfig.layerTest(home, home)),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    Layer.fresh,
  );

/** One computer, able to copy games with the ones it is linked to. */
const computer = Effect.fn("computer")(function* (descriptor: ExecutionEnvironmentDescriptor) {
  const home = yield* temp("game-sync-");
  const games = yield* Layer.build(layerGames(home));
  const settings = Context.get(games, ServerSettings.ServerSettingsService);
  const linking = yield* Layer.build(
    layerLinkingEnvironment(
      descriptor,
      undefined,
      undefined,
      Layer.succeed(ServerSettings.ServerSettingsService, settings),
    ),
  );
  const sync = yield* Layer.build(
    GameSync.layer.pipe(
      Layer.provide(Layer.succeedContext(linking)),
      Layer.provide(Layer.succeedContext(games)),
      Layer.provide(FetchHttpClient.layer),
    ),
  );
  return {
    home,
    context: sync,
    sync: Context.get(sync, GameSync.GameSync),
    links: Context.get(linking, PeerLinks.PeerLinks),
    projects: Context.get(games, ProjectService.ProjectService),
    settings,
  };
});

/** This laptop with a game, linked to a second computer that has none. */
const setup = Effect.fn("setup")(function* (
  access: "full-access" | "auto" = "full-access",
  second = tower,
) {
  const here = yield* computer(laptop);
  const there = yield* computer(second);
  const root = NodePath.join(here.home, "Night Lights");
  yield* write(root, {
    "NightLights.uproject": "{}",
    "Content/Maps/City Block.umap": "map v1",
    "Source/Hero.cpp": "hero v1",
    "Intermediate/Hero.obj": "cache",
  });
  yield* here.projects.create({
    commandId: CommandId.make("command:night-lights"),
    projectId: gameId,
    title: "Night Lights",
    workspaceRoot: root,
  });
  const peer = yield* servePeer(second, Layer.empty, GameSyncHttp.layer).pipe(
    Effect.provide(there.context),
  );
  yield* linkTo(here.links, peer, access);
  const copyFolder = (projectId: ProjectId) =>
    there.projects
      .getById(projectId)
      .pipe(Effect.map((project) => Option.getOrThrow(project).workspaceRoot));
  return {
    peer,
    here,
    there,
    root,
    copyFolder,
    sync: here.sync,
    input: { projectId: gameId, environmentId: second.environmentId },
  };
});

const twoComputers = <A, E>(
  name: string,
  run: Effect.Effect<A, E, Scope.Scope | Layer.Success<typeof NodeHttpServer.layerTest>>,
) => it.live(name, () => run.pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)));

twoComputers(
  "sends a game to another computer and brings its work back",
  Effect.gen(function* () {
    const { here, there: other, root, copyFolder, sync, input } = yield* setup();
    const briefOn = (computer: typeof here, id: ProjectId) =>
      Effect.map(
        computer.settings.getSettings,
        (settings) => settings.projectSettingsOverrides[id]?.gameDirection,
      );
    const first = { current: "A short race", revision: 1 };
    const brief = { current: "An endless run", revision: 2, previous: first.current };
    for (const gameDirection of [first, brief])
      yield* here.settings.updateSettings({
        projectSettingsOverrides: { [gameId]: { gameDirection } },
      });
    yield* Effect.promise(() => NodeFSP.symlink("Hero.cpp", NodePath.join(root, "Source/Now.cpp")));
    const sent = yield* sync.send(input);
    expect(yield* briefOn(other, sent.remoteProjectId)).toEqual(brief);
    expect(sent).toMatchObject({ changed: 3, conflicts: [], skipped: 1 });
    const there = yield* copyFolder(sent.remoteProjectId);
    expect(yield* read(there, "Content/Maps/City Block.umap")).toBe("map v1");
    expect(yield* read(there, "Intermediate/Hero.obj")).toBeUndefined();

    // The other computer compiles and packages; this one keeps being edited.
    yield* write(there, {
      "Source/Hero.cpp": "hero v2",
      "Content/Maps/City Block.umap": "map from there",
      "Builds/Windows/NightLights.exe": "packaged",
      "Intermediate/Hero.obj": "their cache",
    });
    yield* write(root, { "Content/Maps/City Block.umap": "map from here" });
    yield* Effect.promise(async () => {
      for (const name of ["One.cpp", "Two.cpp"])
        await NodeFSP.symlink("Hero.cpp", NodePath.join(there, "Source", name));
    });
    const back = yield* sync.bring(input);
    expect(back.changed).toBe(2);
    expect(back.skipped).toBe(2);
    expect(back.conflicts).toEqual(["Content/Maps/City Block.umap"]);
    expect(yield* read(root, "Source/Hero.cpp")).toBe("hero v2");
    expect(yield* read(root, "Builds/Windows/NightLights.exe")).toBe("packaged");
    expect(yield* read(root, "Intermediate/Hero.obj")).toBe("cache");
    expect(yield* read(root, "Content/Maps/City Block.umap")).toBe("map from here");
    expect(yield* read(root, `${back.conflictFolder}/Content/Maps/City Block.umap`)).toBe(
      "map from there",
    );

    // Sending again uses the same copy, and only the map kept here travels. The brief there stays.
    yield* here.settings.updateSettings({
      projectSettingsOverrides: {
        [gameId]: { gameDirection: { current: "A maze", revision: 3, previous: brief.current } },
      },
    });
    const again = yield* sync.send(input);
    expect(again).toMatchObject({
      remoteProjectId: sent.remoteProjectId,
      changed: 1,
      conflicts: [],
    });
    expect(yield* read(there, "Content/Maps/City Block.umap")).toBe("map from here");
    expect(yield* briefOn(other, sent.remoteProjectId)).toEqual(brief);
  }),
);

twoComputers(
  "brings back one helper's folder and leaves the rest alone",
  Effect.gen(function* () {
    const { root, copyFolder, sync, input } = yield* setup();
    const { remoteProjectId } = yield* sync.send(input);
    const there = yield* copyFolder(remoteProjectId);
    yield* write(there, {
      "playable-night-AbC123/index.html": "play",
      "Source/Hero.cpp": "half finished by someone else",
    });
    yield* sync.bring({ ...input, only: "playable-night-AbC123" });
    expect(yield* read(root, "playable-night-AbC123/index.html")).toBe("play");
    expect(yield* read(root, "Source/Hero.cpp")).toBe("hero v1");
    yield* sync.bring(input);
    expect(yield* read(root, "Source/Hero.cpp")).toBe("half finished by someone else");
  }),
);

twoComputers(
  "never empties this game when the other copy is lost",
  Effect.gen(function* () {
    const { root, copyFolder, sync, input } = yield* setup();
    const { remoteProjectId } = yield* sync.send(input);
    const there = yield* copyFolder(remoteProjectId);
    yield* Effect.promise(async () => {
      for (const name of await NodeFSP.readdir(there))
        await NodeFSP.rm(NodePath.join(there, name), { recursive: true });
    });
    const error = yield* sync.bring(input).pipe(Effect.flip);
    expect(error.reason).toBe("missing_game");
    expect(yield* read(root, "Source/Hero.cpp")).toBe("hero v1");
  }),
);

twoComputers(
  "refuses a limited link and an older Build",
  Effect.gen(function* () {
    const limited = yield* setup("auto");
    expect((yield* limited.sync.send(limited.input).pipe(Effect.flip)).reason).toBe("access");
    const direct = yield* HttpClient.post(`${limited.peer.url}/api/links/game/plan`).pipe(
      Effect.provide(FetchHttpClient.layer),
    );
    expect(direct.status).toBe(403);
  }),
);

twoComputers(
  "asks to update an older Build",
  Effect.gen(function* () {
    const old = yield* setup("full-access", descriptorOf("environment-old", "Old PC"));
    const error = yield* old.sync.send(old.input).pipe(Effect.flip);
    expect(error).toMatchObject({
      reason: "update_needed",
      message: "Update Glitchless Build on Old PC.",
    });
  }),
);

twoComputers(
  "shows a copy started from Studio until it is done",
  Effect.gen(function* () {
    const { sync, input } = yield* setup();
    yield* sync.start({ ...input, direction: "send" });
    const last = yield* sync.computers(gameId).pipe(
      Stream.filter(({ syncs }) => syncs[0]?.progress.type === "done"),
      Stream.runHead,
    );
    expect(Option.getOrThrow(last).copies).toMatchObject([{ environmentId: tower.environmentId }]);
  }),
);
