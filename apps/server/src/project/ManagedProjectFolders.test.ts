import { assert, it } from "@effect/vitest";
import { inspectGameEntries } from "./GameDesignAssets.ts";
import { GameSdks } from "./GameSdks.ts";
import { createPlaytestKit, inspectStarter, starterPage } from "./NewGame.ts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  CommandId,
  ProjectId,
  ThreadId,
  VcsProcessSpawnError,
  VcsProcessTimeoutError,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as GitManager from "../git/GitManager.ts";
import * as GitWorkflow from "../git/GitWorkflowService.ts";
import * as RuntimeLayer from "../orchestration-v2/runtimeLayer.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as ProjectEnrichmentService from "./ProjectEnrichmentService.ts";
import * as ProjectFaviconResolver from "./ProjectFaviconResolver.ts";
import * as ProjectService from "./ProjectService.ts";
import * as RepositoryIdentityResolver from "./RepositoryIdentityResolver.ts";
import * as ManagedProjectFolders from "./ManagedProjectFolders.ts";

const layerGitWorkflow = (vcsProcess?: Layer.Layer<VcsProcess.VcsProcess>) =>
  GitWorkflow.layer.pipe(
    Layer.provide(VcsDriverRegistry.layer.pipe(Layer.provide(vcsProcess ?? VcsProcess.layer))),
    Layer.provide(Layer.mock(GitManager.GitManager)({})),
  );

const layerEnrichment = ProjectEnrichmentService.layer.pipe(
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
);

const layerRealGit = GitVcsDriver.layer.pipe(Layer.provide(VcsProcess.layer));

interface HarnessOptions {
  readonly vcsProcess?: Layer.Layer<VcsProcess.VcsProcess>;
  readonly git?: typeof layerRealGit;
  readonly projects?: (
    real: ProjectService.ProjectService["Service"],
  ) => ProjectService.ProjectService["Service"];
}

const layer = (baseDir: string, options?: HarnessOptions) =>
  ManagedProjectFolders.layer.pipe(
    Layer.provide(
      options?.projects === undefined
        ? Layer.empty
        : Layer.effect(
            ProjectService.ProjectService,
            ProjectService.ProjectService.pipe(Effect.map(options.projects)),
          ),
    ),
    Layer.provideMerge(RuntimeLayer.layerProjectService),
    Layer.provideMerge(layerEnrichment),
    Layer.provideMerge(WorkspacePaths.layer),
    Layer.provideMerge(layerGitWorkflow(options?.vcsProcess)),
    Layer.provideMerge(options?.git ?? layerRealGit),
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provideMerge(ServerSettings.layerTest()),
    Layer.provideMerge(ServerConfig.layerTest(baseDir, baseDir)),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

const withScratch = <A, E>(
  body: (input: {
    readonly baseDir: string;
  }) => Effect.Effect<
    A,
    E,
    | ManagedProjectFolders.ManagedProjectFolders
    | ProjectService.ProjectService
    | NodeServices.NodeServices
    | Scope.Scope
  >,
  options?: HarnessOptions,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-managed-folders-" });
    return yield* body({ baseDir }).pipe(Effect.provide(layer(baseDir, options)));
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

const git = (cwd: string, args: ReadonlyArray<string>) =>
  ProcessRunner.ProcessRunner.pipe(
    Effect.flatMap((runner) => runner.run({ command: "git", args: ["-C", cwd, ...args] })),
    Effect.provide(ProcessRunner.layer),
  );

const requireRoot = Effect.gen(function* () {
  const scratch = yield* ManagedProjectFolders.ManagedProjectFolders;
  return Option.getOrThrow(yield* scratch.scratchRoot);
});

it.effect("offers a Scratch folder when Git is not installed", () =>
  withScratch(
    ({ baseDir }) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        assert.equal(yield* requireRoot, path.resolve(baseDir, "scratch"));
      }),
    {
      vcsProcess: Layer.succeed(VcsProcess.VcsProcess, {
        run: (input) =>
          Effect.fail(
            new VcsProcessSpawnError({
              operation: input.operation,
              command: input.command,
              cwd: input.cwd,
              cause: PlatformError.systemError({
                _tag: "NotFound",
                module: "ChildProcess",
                method: "spawn",
                syscall: `spawn ${input.command}`,
              }),
            }),
          ),
      }),
    },
  ),
);

it.effect("waits out timed-out Git checks until Git answers", () =>
  Effect.gen(function* () {
    const secondCheckFailed = yield* Deferred.make<void>();
    let calls = 0;
    const slowAtStartup = Layer.effect(
      VcsProcess.VcsProcess,
      Effect.gen(function* () {
        const real = yield* VcsProcess.VcsProcess;
        return {
          run: (input) =>
            ++calls > 2
              ? real.run(input)
              : Effect.fail(
                  new VcsProcessTimeoutError({
                    operation: input.operation,
                    command: input.command,
                    cwd: input.cwd,
                    timeoutMs: 5_000,
                  }),
                ).pipe(
                  Effect.ensuring(
                    calls === 2 ? Deferred.succeed(secondCheckFailed, undefined) : Effect.void,
                  ),
                ),
        } satisfies VcsProcess.VcsProcess["Service"];
      }),
    ).pipe(Layer.provide(VcsProcess.layer), Layer.provide(NodeServices.layer));
    yield* withScratch(
      ({ baseDir }) =>
        Effect.gen(function* () {
          const path = yield* Path.Path;
          const scratch = yield* ManagedProjectFolders.ManagedProjectFolders;
          assert.isTrue(Option.isNone(yield* scratch.scratchRoot));
          const settled = yield* Effect.forkChild(scratch.settledScratchRoot);
          yield* Deferred.await(secondCheckFailed);
          yield* TestClock.adjust("1 second");
          assert.deepEqual(
            yield* Fiber.join(settled),
            Option.some(path.resolve(baseDir, "scratch")),
          );
        }),
      { vcsProcess: slowAtStartup },
    );
  }),
);

it.effect("creates one Scratch project, even for concurrent first requests", () =>
  withScratch(() =>
    Effect.gen(function* () {
      const scratch = yield* ManagedProjectFolders.ManagedProjectFolders;
      const projects = yield* ProjectService.ProjectService;
      const racers = yield* Effect.all(
        Array.from({ length: 8 }, () => scratch.ensureScratchProject),
        { concurrency: "unbounded" },
      );
      const again = yield* scratch.ensureScratchProject;
      assert.deepEqual(
        new Set(racers.map((result) => result.projectId)),
        new Set([again.projectId]),
      );

      const snapshot = yield* projects.snapshot;
      const root = yield* requireRoot;
      const scratchProjects = snapshot.projects.filter((project) => project.workspaceRoot === root);
      assert.lengthOf(scratchProjects, 1);
      assert.equal(scratchProjects[0]?.title, "No project");
      assert.deepEqual(scratchProjects[0]?.projectIcon, {
        kind: "lucide",
        name: "message-square-dashed",
        color: "gray",
      });
    }),
  ),
);

it.effect("gives each Scratch thread its own folder, named from its message", () =>
  withScratch(() =>
    Effect.gen(function* () {
      const scratch = yield* ManagedProjectFolders.ManagedProjectFolders;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { projectId } = yield* scratch.ensureScratchProject;
      const root = yield* requireRoot;
      const text = "Convert these PNGs to WebP, please!";
      const first = Option.getOrThrow(
        yield* scratch.folderForThread({
          projectId,
          threadId: ThreadId.make("thread:a:0123456789abcdef"),
          text,
        }),
      );
      const second = Option.getOrThrow(
        yield* scratch.folderForThread({
          projectId,
          threadId: ThreadId.make("thread:b:0123456789abcdef"),
          text,
        }),
      );

      const third = Option.getOrThrow(
        yield* scratch.folderForThread({
          projectId,
          threadId: ThreadId.make("thread:b0123456789abcdef"),
          text,
        }),
      );

      assert.equal(new Set([first, second, third]).size, 3);
      for (const folder of [first, second, third]) {
        assert.equal(path.dirname(folder), root);
        assert.match(path.basename(folder), /^\d{4}-\d{2}-\d{2}-convert-these-pngs-to-webp-/);
        assert.isTrue(yield* fileSystem.exists(folder));
      }

      const pasted = Option.getOrThrow(
        yield* scratch.folderForThread({
          projectId,
          threadId: ThreadId.make("thread-pasted"),
          text: `${"word ".repeat(10_000)}../../etc`,
        }),
      );
      assert.equal(path.dirname(pasted), root);
      assert.isAtMost(path.basename(pasted).length, 80);

      const accented = Option.getOrThrow(
        yield* scratch.folderForThread({
          projectId,
          threadId: ThreadId.make("thread-diacritics"),
          text: "tìm kiếm skill",
        }),
      );
      assert.match(path.basename(accented), /^\d{4}-\d{2}-\d{2}-tim-kiem-skill-/);
    }),
  ),
);

it.effect("leaves threads in other projects alone", () =>
  withScratch(({ baseDir }) =>
    Effect.gen(function* () {
      const scratch = yield* ManagedProjectFolders.ManagedProjectFolders;
      const projects = yield* ProjectService.ProjectService;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { projectId: scratchId } = yield* scratch.ensureScratchProject;
      const other = yield* projects.create({
        commandId: CommandId.make("command:other"),
        projectId: ProjectId.make("project:other"),
        title: "Other",
        workspaceRoot: path.join(baseDir, "other"),
        createWorkspaceRootIfMissing: true,
      });

      const folder = yield* scratch.folderForThread({
        projectId: other.id,
        threadId: ThreadId.make("thread-other"),
        text: "Hello",
      });
      assert.isTrue(Option.isNone(folder));
      assert.deepEqual(yield* fileSystem.readDirectory(yield* requireRoot), []);
      assert.isTrue(yield* scratch.isScratchProject(scratchId));
      assert.isFalse(yield* scratch.isScratchProject(other.id));
    }),
  ),
);

const GIT_IDENTITY_KEYS = [
  "GIT_AUTHOR_NAME",
  "GIT_AUTHOR_EMAIL",
  "GIT_COMMITTER_NAME",
  "GIT_COMMITTER_EMAIL",
  "EMAIL",
  "GIT_CONFIG_GLOBAL",
  "GIT_CONFIG_NOSYSTEM",
] as const;

const withGitEnv = <A, E, R>(
  env: Partial<Record<(typeof GIT_IDENTITY_KEYS)[number], string>>,
  effect: Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const emptyConfig = yield* fileSystem.makeTempFileScoped({ prefix: "t3-gitconfig-" });
    const hostEnv: NodeJS.ProcessEnv = { ...(yield* HostProcess.Environment) };
    for (const key of GIT_IDENTITY_KEYS) delete hostEnv[key];
    return yield* effect.pipe(
      Effect.provideService(HostProcess.Environment, {
        ...hostEnv,
        GIT_CONFIG_GLOBAL: emptyConfig,
        GIT_CONFIG_NOSYSTEM: "1",
        ...env,
      }),
    );
  });

const TEST_IDENTITY = {
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@test.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@test.com",
};

const gitOutput = (cwd: string, args: ReadonlyArray<string>) =>
  git(cwd, args).pipe(Effect.map((result) => result.stdout.trim()));

it.effect("starts a named project as a committed repository, and suffixes a taken name", () =>
  withScratch(({ baseDir }) =>
    withGitEnv(
      TEST_IDENTITY,
      Effect.gen(function* () {
        const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
        const projects = yield* ProjectService.ProjectService;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = path.resolve(baseDir, "projects");
        assert.equal(folders.namedProjectsRoot, root);
        const attributes = path.join(baseDir, "crlf.gitattributes");
        const crlfConfig = path.join(baseDir, "crlf.gitconfig");
        yield* fileSystem.writeFileString(attributes, "* text=auto eol=crlf\n");
        yield* git(baseDir, ["config", "--file", crlfConfig, "core.safecrlf", "true"]);
        yield* git(baseDir, ["config", "--file", crlfConfig, "core.attributesFile", attributes]);
        (yield* HostProcess.Environment).GIT_CONFIG_GLOBAL = crlfConfig;

        const first = yield* folders.createNamedProject({ name: "Pinball Stats" });
        const second = yield* folders.createNamedProject({ name: "pinball stats" });

        assert.equal(first.workspaceRoot, path.join(root, "pinball-stats"));
        assert.equal(second.workspaceRoot, path.join(root, "pinball-stats-2"));
        assert.isUndefined(first.commitError);
        const project = Option.getOrThrow(yield* projects.getById(first.projectId));
        assert.equal(project.title, "Pinball Stats");
        assert.equal(project.workspaceRoot, first.workspaceRoot);

        const readme = yield* fileSystem.readFileString(
          path.join(first.workspaceRoot, "README.md"),
        );
        assert.include(readme, "# Pinball Stats");
        const initial = first.workspaceRoot;
        const inspect = Effect.fnUntraced(function* () {
          return yield* inspectStarter(
            path,
            root,
            initial,
            yield* fileSystem.readDirectory(initial),
          );
        });
        assert.deepEqual(yield* inspect(), { engine: "web", status: "starter" });
        const linked = path.join(root, "moved-to-a-drive");
        yield* fileSystem.symlink(initial, linked);
        assert.deepEqual(yield* inspectStarter(path, root, linked), {
          engine: "web",
          status: "starter",
        });
        yield* fileSystem.remove(linked);
        const withCover = yield* inspectGameEntries(
          path,
          root,
          {
            cwd: initial,
            directoryPath: "",
            designAssets: ["art/cover.png"],
            storyVersion: "latest",
          },
          {
            truncated: false,
            entries: (yield* fileSystem.readDirectory(initial)).map((name) => ({
              path: name,
              kind: "file" as const,
            })),
          },
        );
        assert.deepEqual(withCover.gameStarter, { engine: "web", status: "starter" });
        assert.deepEqual(withCover.designAssets, []);
        assert.deepEqual(withCover.storyVisuals, []);
        const tracked = yield* gitOutput(initial, ["ls-files"]);
        assert.include(tracked, "assets/glitchless.js");
        assert.include(tracked, "AGENTS.md");
        const guide = yield* fileSystem.readFileString(path.join(initial, "AGENTS.md"));
        assert.include(guide, "current assignment");
        assert.include(guide, ".glitchless/play.json");
        assert.notMatch(guide, /Claude|Opus|Astra|Codex|Sonnet|Neon/i);
        assert.isBelow(guide.trim().split(/\s+/).length, 100);
        const bootstrap = yield* fileSystem.readFileString(
          path.join(initial, "glitchless.build.js"),
        );
        assert.include(bootstrap, "intake: null");
        assert.include(bootstrap, "bridge: false");
        // Exercise key handling in NewGame.test. Check the scaffold includes both local relays.
        assert.include(bootstrap, "event.isTrusted");
        assert.include(bootstrap, '"glitchless-build:review"');
        assert.include(bootstrap, '"glitchless-build:cover"');
        assert.notMatch(bootstrap, /postMessage\(\s*event\s*[,)]/);
        assert.notInclude(bootstrap, "https://");
        const version = yield* fileSystem.makeTempDirectory({
          directory: initial,
          prefix: "playable-",
        });
        assert.deepEqual(
          yield* createPlaytestKit(fileSystem, path, version, "web", yield* GameSdks),
          ["assets/glitchless.js", "glitchless.build.js"],
        );
        assert.equal(
          yield* fileSystem.readFileString(path.join(version, "glitchless.build.js")),
          bootstrap,
        );
        assert.equal(
          yield* fileSystem.readFileString(path.join(version, "assets/glitchless.js")),
          yield* fileSystem.readFileString(path.join(initial, "assets/glitchless.js")),
        );
        assert.isFalse(yield* fileSystem.exists(path.join(version, "index.html")));
        assert.isFalse(yield* fileSystem.exists(path.join(version, "AGENTS.md")));
        yield* fileSystem.remove(version, { recursive: true });
        assert.isUndefined(
          yield* inspectStarter(path, baseDir, initial, yield* fileSystem.readDirectory(initial)),
        );
        assert.notInclude(readme, "t3.codes");
        const ignore = yield* fileSystem.readFileString(
          path.join(first.workspaceRoot, ".gitignore"),
        );
        assert.include(ignore, "/.glitchless-art/");
        assert.include(ignore, ".env");
        assert.equal(
          yield* gitOutput(first.workspaceRoot, ["check-ignore", ".glitchless-art/cover.png"]),
          ".glitchless-art/cover.png",
        );
        assert.include(readme, `src="assets/icon.svg"`);
        const icon = yield* fileSystem.readFileString(
          path.join(first.workspaceRoot, "assets", "icon.svg"),
        );
        assert.include(icon, ">PS</text>");
        assert.equal(
          yield* gitOutput(first.workspaceRoot, ["log", "--format=%s"]),
          "Initial commit",
        );
        assert.equal(
          yield* gitOutput(first.workspaceRoot, ["rev-parse", "--abbrev-ref", "HEAD"]),
          "main",
        );
        assert.equal(yield* gitOutput(first.workspaceRoot, ["status", "--porcelain"]), "");
        const page = path.join(initial, "index.html");
        yield* fileSystem.writeFileString(page, starterPage.replace("New game", "Pinball game"));
        assert.equal((yield* inspect())?.status, "linked");
        yield* fileSystem.writeFileString(
          page,
          '<!-- <script src="./assets/glitchless.js"></script><script src="./glitchless.build.js"></script> -->',
        );
        assert.equal((yield* inspect())?.status, "missing");
        yield* fileSystem.writeFileString(page, starterPage);
        yield* fileSystem.remove(path.join(initial, "glitchless.build.js"));
        assert.equal((yield* inspect())?.status, "missing");
        const disabled = yield* folders.createNamedProject({
          name: "No kit",
          includeGlitchless: false,
          gameEngine: "web",
        });
        assert.isFalse(
          yield* fileSystem.exists(path.join(disabled.workspaceRoot, "glitchless.build.js")),
        );
        assert.isFalse(yield* fileSystem.exists(path.join(disabled.workspaceRoot, "index.html")));
        for (const engine of ["undecided", "custom"] as const) {
          const { workspaceRoot } = yield* folders.createNamedProject({
            name: "Open " + engine,
            gameEngine: engine,
            includeGlitchless: true,
          });
          const entries = yield* fileSystem.readDirectory(workspaceRoot);
          assert.isTrue(entries.includes("AGENTS.md"));
          assert.isFalse(entries.includes("index.html"));
          assert.isFalse(entries.includes("glitchless.build.js"));
          assert.deepEqual(yield* inspectStarter(path, root, workspaceRoot, entries), {
            engine,
            status: "deferred",
          });
        }
        for (const [engine, entry] of [
          ["godot", "addons/glitchless/glitchless.gd"],
          ["unity", "Packages/gg.glitchless.sdk/Runtime/Glitchless.cs"],
          ["unreal", "Plugins/Glitchless/Glitchless.uplugin"],
          ["roblox", "src/ReplicatedStorage/Glitchless/init.luau"],
        ] as const) {
          const game = yield* folders.createNamedProject({
            name: "Starter " + engine,
            gameEngine: engine,
          });
          assert.isUndefined(game.commitError);
          const status = yield* inspectStarter(
            path,
            root,
            game.workspaceRoot,
            yield* fileSystem.readDirectory(game.workspaceRoot),
          );
          assert.deepEqual(status, { engine, status: "native" });
          const tracked = yield* gitOutput(game.workspaceRoot, ["ls-files"]);
          assert.include(tracked, entry);
          assert.include(tracked, "GLITCHLESS-PLAYTEST.md");
          if (engine === "unity") {
            const menu = yield* fileSystem.readFileString(
              path.join(game.workspaceRoot, "Assets/GlitchlessPlaytest.cs"),
            );
            assert.match(menu, /^#define GLITCHLESS_GAME_SDK/);
          }
          const guide = yield* fileSystem.readFileString(
            path.join(game.workspaceRoot, "GLITCHLESS-PLAYTEST.md"),
          );
          assert.isTrue(guide.startsWith("<!-- build-playtest:" + engine + ":"));
          const version = yield* fileSystem.makeTempDirectory({
            directory: game.workspaceRoot,
            prefix: "playable-",
          });
          const seeded = yield* createPlaytestKit(
            fileSystem,
            path,
            version,
            engine,
            yield* GameSdks,
          );
          assert.include(seeded, entry);
          if (engine === "godot") {
            assert.include(
              yield* fileSystem.readFileString(path.join(version, "override.cfg")),
              'GlitchlessPlaytest="*res://addons/glitchless_playtest/playtest.gd"',
            );
            assert.isFalse(yield* fileSystem.exists(path.join(version, "project.godot")));
            // Exports ignore override.cfg, so the guide has the crew register the autoload too.
            assert.include(
              guide,
              '[autoload]\nGlitchlessPlaytest="*res://addons/glitchless_playtest/playtest.gd"',
            );
          }
          assert.equal(
            yield* fileSystem.readFileString(path.join(version, entry)),
            yield* fileSystem.readFileString(path.join(game.workspaceRoot, entry)),
          );
          const local = yield* fileSystem.readFileString(
            path.join(version, "GLITCHLESS-PLAYTEST.md"),
          );
          assert.isTrue(local.startsWith("<!-- build-playtest:" + engine + ":"));
          assert.notEqual(local.split("\n")[0], guide.split("\n")[0]);
          if (engine === "unity") {
            assert.match(
              yield* fileSystem.readFileString(path.join(version, "Assets/GlitchlessPlaytest.cs")),
              /^#define GLITCHLESS_GAME_SDK/,
            );
          }
          assert.isFalse(yield* fileSystem.exists(path.join(game.workspaceRoot, "index.html")));
        }
      }),
    ),
  ),
);

it.effect("starts a local game with its SDK on an empty PATH without Git", () =>
  withScratch(({ baseDir }) =>
    Effect.gen(function* () {
      const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
      const projects = yield* ProjectService.ProjectService;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const game = yield* folders.createNamedProject({ name: "First game", gameEngine: "web" });
      assert.include(game.commitError ?? "", "Install Git");
      assert.isTrue(Option.isSome(yield* projects.getById(game.projectId)));
      assert.isFalse(yield* fs.exists(path.join(game.workspaceRoot, ".git")));
      for (const file of ["index.html", "assets/glitchless.js", "glitchless.build.js"]) {
        assert.isTrue(yield* fs.exists(path.join(game.workspaceRoot, file)));
      }
      const generic = yield* Effect.flip(
        folders.createNamedProject({ name: "Generic", includeGlitchless: false }),
      );
      assert.include(generic.message, "Install Git");
      assert.isFalse(yield* fs.exists(path.join(baseDir, "projects", "generic")));
    }).pipe(Effect.provideService(HostProcess.Environment, { PATH: baseDir })),
  ),
);

it.effect("recognizes the Mac Git launcher without hiding other initialization errors", () => {
  let stderr = "xcode-select: note: No developer tools were found, requesting install.";
  return withScratch(
    ({ baseDir }) =>
      Effect.gen(function* () {
        const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const game = yield* folders.createNamedProject({ name: "Moon", gameEngine: "web" });
        assert.include(game.commitError ?? "", "Command Line Tools");
        assert.isTrue(yield* fs.exists(path.join(game.workspaceRoot, "index.html")));
        stderr = "fatal: Invalid initial branch name";
        const error = yield* Effect.flip(
          folders.createNamedProject({ name: "Star", gameEngine: "web" }),
        );
        assert.equal(error._tag, "NamedProjectFolderError");
        assert.include(error.message, "Git installation");
        assert.isFalse(yield* fs.exists(path.join(baseDir, "projects", "star")));
      }),
    {
      git: Layer.mock(GitVcsDriver.GitVcsDriver)({
        readConfigValue: () => Effect.succeed(null),
        execute: (input) => {
          assert.equal(input.operation, "ManagedProjectFolders.init");
          return Effect.succeed({
            exitCode: ChildProcessSpawner.ExitCode(1),
            stdout: "",
            stderr,
            stdoutTruncated: false,
            stderrTruncated: false,
          });
        },
      }),
    },
  );
});

it.effect("makes a first local save without a Git account, preferences or global changes", () =>
  withScratch(() =>
    withGitEnv(
      {},
      Effect.gen(function* () {
        const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
        const fs = yield* FileSystem.FileSystem;
        const configFile = (yield* HostProcess.Environment).GIT_CONFIG_GLOBAL!;
        const game = yield* folders.createNamedProject({
          name: "Pocket Game",
          gameEngine: "godot",
          includeGlitchless: false,
        });
        assert.isUndefined(game.commitError);
        const root = game.workspaceRoot;
        assert.equal(
          yield* gitOutput(root, ["log", "-1", "--format=%an <%ae>"]),
          "Glitchless Build <build@glitchless.invalid>",
        );
        assert.equal(yield* gitOutput(root, ["status", "--porcelain"]), "");
        assert.equal(yield* gitOutput(root, ["remote"]), "");
        assert.equal(yield* fs.readFileString(configFile), "");
        assert.notInclude(
          yield* fs.readFileString((yield* Path.Path).join(root, ".git/config")),
          "glitchless.invalid",
        );
        for (const f of [
          ".godot/imported/a.ctex",
          "node_modules/cache/index.js",
          ".glitchless/runs/film.mp4",
          "playable-one/.glitchless/runs/film.mp4",
        ]) {
          assert.equal(yield* gitOutput(root, ["check-ignore", f]), f);
        }
        yield* fs.writeFileString(
          configFile,
          "[user]\nname = Game Creator\nemail = player@example.invalid\n",
        );
        const next = yield* folders.createNamedProject({
          name: "Pocket Game Two",
          gameEngine: "unity",
        });
        assert.isUndefined(next.commitError);
        assert.equal(
          yield* gitOutput(next.workspaceRoot, ["log", "-1", "--format=%an <%ae>"]),
          "Game Creator <player@example.invalid>",
        );
        assert.equal(
          yield* gitOutput(next.workspaceRoot, ["check-ignore", "Library/metadata/cache"]),
          "Library/metadata/cache",
        );
      }),
    ),
  ),
);

it.effect("keeps a named project and reports why when Git cannot commit", () =>
  withScratch(({ baseDir }) =>
    withGitEnv(
      {},
      Effect.gen(function* () {
        const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
        const projects = yield* ProjectService.ProjectService;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        yield* fileSystem.writeFileString(
          path.join(baseDir, "no-identity.gitconfig"),
          "[user]\n\tuseConfigOnly = true\n",
        );
        (yield* HostProcess.Environment).GIT_CONFIG_GLOBAL = path.join(
          baseDir,
          "no-identity.gitconfig",
        );

        const result = yield* folders.createNamedProject({ name: "No Identity" });

        assert.include(result.commitError ?? "", "Git needs your name and email");
        assert.isTrue(Option.isSome(yield* projects.getById(result.projectId)));
        assert.isTrue(yield* fileSystem.exists(path.join(result.workspaceRoot, "README.md")));
        assert.isTrue(yield* fileSystem.exists(path.join(result.workspaceRoot, ".git")));
      }),
    ),
  ),
);

it.effect(
  "removes an unowned named project folder on interrupt before commit so retry reuses the slug",
  () =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>();
      let attempts = 0;
      yield* withScratch(
        ({ baseDir }) =>
          withGitEnv(
            TEST_IDENTITY,
            Effect.gen(function* () {
              const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
              const fileSystem = yield* FileSystem.FileSystem;
              const path = yield* Path.Path;
              const expectedFolder = path.resolve(baseDir, "projects", "pinball-stats");

              const fiber = yield* folders
                .createNamedProject({ name: "Pinball Stats" })
                .pipe(Effect.forkChild);
              yield* Deferred.await(entered);
              yield* Fiber.interrupt(fiber);

              const exit = yield* Fiber.await(fiber);
              assert.isTrue(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));
              assert.isFalse(yield* fileSystem.exists(expectedFolder));

              const retried = yield* folders.createNamedProject({ name: "Pinball Stats" });
              assert.equal(retried.workspaceRoot, expectedFolder);
              assert.isTrue(yield* fileSystem.exists(expectedFolder));
            }),
          ),
        {
          projects: (real) => ({
            ...real,
            create: (input) => {
              attempts += 1;
              return attempts === 1
                ? Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never))
                : real.create(input);
            },
          }),
        },
      );
    }),
);

it.effect("preserves an owned named project folder when interrupted after commit", () =>
  Effect.gen(function* () {
    const committed = yield* Deferred.make<void>();
    yield* withScratch(
      ({ baseDir }) =>
        withGitEnv(
          TEST_IDENTITY,
          Effect.gen(function* () {
            const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
            const projects = yield* ProjectService.ProjectService;
            const fileSystem = yield* FileSystem.FileSystem;
            const path = yield* Path.Path;
            const expectedFolder = path.resolve(baseDir, "projects", "pinball-stats");

            const fiber = yield* folders
              .createNamedProject({ name: "Pinball Stats" })
              .pipe(Effect.forkChild);
            yield* Deferred.await(committed);
            yield* Fiber.interrupt(fiber);

            const exit = yield* Fiber.await(fiber);
            assert.isTrue(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));
            assert.isTrue(yield* fileSystem.exists(expectedFolder));
            assert.isTrue(Option.isSome(yield* projects.getByWorkspaceRoot(expectedFolder)));
          }),
        ),
      {
        projects: (real) => ({
          ...real,
          create: (input) =>
            real.create(input).pipe(
              Effect.tap(() => Deferred.succeed(committed, undefined)),
              Effect.andThen(Effect.never),
            ),
        }),
      },
    );
  }),
);
