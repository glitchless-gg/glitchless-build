// oxlint-disable effecttsgo/node-builtin-import -- Two games on disk and a real Git remote, compared as friends would find them.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { CommandId, type GameFriendsAction, ProjectId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import * as ProjectUndo from "../checkpointing/ProjectUndo.ts";
import * as ServerConfig from "../config.ts";
import * as GitManager from "../git/GitManager.ts";
import * as GitWorkflow from "../git/GitWorkflowService.ts";
import * as RuntimeLayer from "../orchestration-v2/runtimeLayer.ts";
import * as ProcessRunner from "../processRunner.ts";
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
import * as GameFriends from "./GameFriends.ts";
import * as GitHubAccess from "./GitHubAccess.ts";
import * as Shared from "./sharedFiles.ts";

const gameId = ProjectId.make("project:night-lights");
const MB = 1024 * 1024;

const temp = (name: string) =>
  Effect.acquireRelease(
    Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), name))),
    (folder) => Effect.promise(() => NodeFSP.rm(folder, { recursive: true, force: true })),
  );
const write = (root: string, files: Record<string, string | Uint8Array>) =>
  Effect.promise(async () => {
    for (const [path, text] of Object.entries(files)) {
      const file = NodePath.join(root, path);
      await NodeFSP.mkdir(NodePath.dirname(file), { recursive: true });
      await NodeFSP.writeFile(file, text);
    }
  });
const read = (root: string, path: string) =>
  Effect.promise(() => NodeFSP.readFile(NodePath.join(root, path), "utf8").catch(() => undefined));
const remove = (root: string, path: string) =>
  Effect.promise(() => NodeFSP.rm(NodePath.join(root, path)));

const git = Effect.fn("git")(
  function* (args: ReadonlyArray<string>, cwd?: string) {
    const processes = yield* ProcessRunner.ProcessRunner;
    const { code, stdout, stderr } = yield* processes.run({ command: "git", args, cwd });
    if (code !== 0) return yield* Effect.die(stderr);
    return stdout;
  },
  Effect.provide(ProcessRunner.layer.pipe(Layer.provide(NodeServices.layer))),
  Effect.orDie,
);

/** GitHub as far as this feature sees it, with a bare repository on disk behind each name. */
const makeGitHub = Effect.fn("makeGitHub")(function* () {
  const folder = yield* temp("friends-github-");
  const repositories = new Map<
    string,
    { private: boolean; description: string; owner: string; members: Set<string> }
  >();
  const invitations = new Map<number, { repository: string; to: string }>();
  const remote = (name: string) => NodePath.join(folder, `${name.replace("/", "--")}.git`);
  const describe = (name: string) => {
    const { owner, description, ...rest } = repositories.get(name)!;
    return { full_name: name, private: rest.private, description, owner: { login: owner } };
  };
  const signedIn = (account: GitHubAccess.GitHubAccount) =>
    Layer.succeed(GitHubAccess.GitHubAccess, {
      git: Effect.succeed("git"),
      canInstallGit: false,
      installGit: Effect.void,
      account: Effect.succeed(account),
      signIn: () => Effect.void,
      remote: (name) => Effect.succeed({ url: remote(name), config: [], env: {} }),
      api: Effect.fn("api")(function* ({ method, path, body }) {
        const missing = GitHubAccess.refuse("not_found", "Missing");
        const [, name, rest = ""] = /^repos\/([^/]+\/[^/?]+)\/?(.*)$/.exec(path) ?? [];
        if (path === "user/repos" && method === "POST") {
          const full = `${account.login}/${String(body?.name)}`;
          repositories.set(full, {
            private: body?.private === true,
            description: String(body?.description),
            owner: account.login,
            members: new Set([account.login]),
          });
          yield* git(["init", "--quiet", "--bare", remote(full)]);
          return describe(full);
        }
        if (path.startsWith("user/repository_invitations")) {
          const id = Number(path.split("/")[2]);
          if (method === "PATCH") {
            const invitation = invitations.get(id);
            if (invitation?.to !== account.login) return yield* missing;
            repositories.get(invitation.repository)!.members.add(account.login);
            invitations.delete(id);
            return null;
          }
          return Array.from(invitations).flatMap(([invite, { repository, to }]) =>
            to === account.login
              ? [
                  {
                    id: invite,
                    repository: describe(repository),
                    inviter: { login: repository.split("/")[0]! },
                  },
                ]
              : [],
          );
        }
        if (path.startsWith("user/repos?"))
          return Array.from(repositories.keys())
            .filter((full) => repositories.get(full)!.members.has(account.login))
            .map(describe);
        const found = name === undefined ? undefined : repositories.get(name);
        if (name === undefined || !found?.members.has(account.login)) return yield* missing;
        if (rest === "") return describe(name);
        if (method === "PUT") {
          invitations.set(invitations.size + 1, {
            repository: name,
            to: rest.replace("collaborators/", ""),
          });
          return null;
        }
        if (method === "DELETE") {
          found.members.delete(rest.replace("collaborators/", ""));
          return null;
        }
        if (rest.startsWith("collaborators"))
          return Array.from(found.members, (login) => ({ login }));
        if (rest.startsWith("invitations"))
          return Array.from(invitations).flatMap(([id, { repository, to }]) =>
            repository === name ? [{ id, invitee: { login: to } }] : [],
          );
        const sha = yield* git(["-C", remote(name), "rev-parse", "main"]);
        return { sha: sha.trim() };
      }),
    });
  return { signedIn, repositories, remote };
});

/** One person's computer: its real project list and folders, on a home of its own. */
const computer = Effect.fn("computer")(function* (gitHub: Layer.Layer<GitHubAccess.GitHubAccess>) {
  const home = yield* temp("friends-home-");
  const saves: string[] = [];
  const context = yield* Layer.build(
    GameFriends.layer.pipe(
      Layer.provide(gitHub),
      Layer.provide(
        Layer.succeed(ProjectUndo.ProjectUndo, {
          status: () => Effect.die("unused"),
          approvalNeeded: () => Effect.die("unused"),
          notice: () => Effect.undefined,
          askLater: () => Effect.die("unused"),
          laterAnswer: () => Effect.die("unused"),
          change: (_, change) =>
            Effect.sync(() => {
              if (change.type === "save") saves.push(change.name);
              return { outcome: "problem", problem: "no-repository" };
            }),
        }),
      ),
      Layer.provideMerge(ManagedProjectFolders.layer),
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
    ),
  );
  const friends = Context.get(context, GameFriends.GameFriends);
  const projects = Context.get(context, ProjectService.ProjectService);
  /** Starts a long action and waits for its result, as a window showing it would. */
  const finish = Effect.fn("finish")(function* (
    action: Extract<GameFriendsAction, { type: "share" | "join" }>,
  ) {
    yield* friends.act(action);
    const last = yield* friends.watch(action.type === "join" ? undefined : action.projectId).pipe(
      Stream.filter(({ job }) => job !== null && job.progress.type !== "working"),
      Stream.runHead,
    );
    const progress = Option.getOrThrow(last).job!.progress;
    if (progress.type !== "done") return yield* Effect.die(progress);
    return progress;
  });
  return { home, friends, projects, finish, saves };
});

const setUp = Effect.fn("setUp")(function* (files: Record<string, string | Uint8Array>) {
  const github = yield* makeGitHub();
  const ana = yield* computer(github.signedIn({ login: "ana", id: 1 }));
  const ben = yield* computer(github.signedIn({ login: "ben", id: 2 }));
  const game = NodePath.join(ana.home, "night-lights");
  yield* write(game, files);
  yield* git(["init", "--quiet", game]);
  yield* ana.projects.create({
    commandId: CommandId.make("create"),
    projectId: gameId,
    title: "Night Lights",
    workspaceRoot: game,
  });
  yield* ana.finish({ type: "share", projectId: gameId, friend: "ben" });
  const [offer] = yield* ben.friends.offers;
  const joined = yield* ben.finish({ type: "join", ...offer! });
  const project = Option.getOrThrow(yield* ben.projects.getById(joined.projectId));
  return {
    github,
    ana: { ...ana, game, id: gameId },
    ben: { ...ben, game: project.workspaceRoot, id: joined.projectId, title: project.title, offer },
  };
});

it.live("shares a game privately without secrets, ignored files or anything over 100 MB", () =>
  Effect.gen(function* () {
    const { github, ana, ben } = yield* setUp({
      "index.html": "<h1>Night Lights</h1>",
      "art/hero one.png": new Uint8Array([0, 255, 1, 254]),
      ".env": "KEY=1",
      "server.pem": "private",
      ".gitignore": "/export/\n",
      "export/old.html": "old",
      ".glitchless/board/notes.json": "{}",
      "movie.bin": new Uint8Array(101 * MB),
    });
    expect(ben.offer).toMatchObject({ title: "Night Lights", from: "ana" });
    expect(ben.title).toBe("Night Lights");
    expect(yield* read(ben.game, "index.html")).toBe("<h1>Night Lights</h1>");
    expect(
      yield* Effect.promise(() => NodeFSP.readFile(NodePath.join(ben.game, "art/hero one.png"))),
    ).toEqual(Buffer.from([0, 255, 1, 254]));
    const remote = github.remote("ana/night-lights");
    const sent = yield* git(["-C", remote, "ls-tree", "-r", "--name-only", "main"]);
    expect(sent.trim().split("\n").toSorted()).toEqual([
      ".gitignore",
      "art/hero one.png",
      "index.html",
    ]);
    expect(github.repositories.get("ana/night-lights")?.private).toBe(true);
    // Their real email stays theirs, and the game's own Git is not touched.
    expect((yield* git(["-C", remote, "log", "--format=%ae%ce", "main"])).trim()).toBe(
      "1+ana@users.noreply.github.com1+ana@users.noreply.github.com",
    );
    expect(yield* git(["remote"], ana.game)).toBe("");
    expect(yield* git(["for-each-ref"], ana.game)).toBe("");
    expect(yield* ana.friends.preview(gameId)).toMatchObject({
      files: 3,
      tooLarge: [{ path: "movie.bin", size: 101 * MB }],
    });
  }),
);

it.live("puts both people's work together and never replaces what cannot be combined", () =>
  Effect.gen(function* () {
    const code = ["speed = 1", "", "", "jump = 1", "", "", "lives = 3", ""].join("\n");
    const { ana, ben } = yield* setUp({
      "game.js": code,
      "level.tscn": "a\nb\nc\nd\n",
      "art/hero.png": "hero",
      "old.js": "old",
      "kept.js": "kept",
    });
    yield* write(ben.game, {
      "game.js": code.replace("lives = 3", "lives = 9"),
      "level.tscn": "a\nb\nc\nBEN\n",
      "art/hero.png": "ben hero",
      "new.js": "new",
    });
    yield* remove(ben.game, "old.js");
    yield* remove(ben.game, "kept.js");
    expect(yield* ben.friends.run({ type: "send", projectId: ben.id })).toMatchObject({
      changed: 6,
    });
    yield* write(ana.game, {
      "game.js": code.replace("speed = 1", "speed = 5"),
      "level.tscn": "ANA\nb\nc\nd\n",
      "art/hero.png": "ana hero",
      "kept.js": "ana changed this",
    });

    const refused = yield* ana.friends.run({ type: "send", projectId: gameId }).pipe(Effect.flip);
    expect(refused.reason).toBe("behind");
    const got = yield* ana.friends.run({ type: "get", projectId: gameId });

    expect(got).toMatchObject({ merged: 1, saved: false });
    expect([...got.clashes].toSorted()).toEqual(["art/hero.png", "level.tscn"]);
    expect(ana.saves).toHaveLength(1);
    expect(yield* read(ana.game, "game.js")).toBe(
      code.replace("speed = 1", "speed = 5").replace("lives = 3", "lives = 9"),
    );
    expect(yield* read(ana.game, "art/hero.png")).toBe("ana hero");
    expect(yield* read(ana.game, `${got.folder}/art/hero.png`)).toBe("ben hero");
    expect(yield* read(ana.game, "new.js")).toBe("new");
    expect(yield* read(ana.game, "old.js")).toBeUndefined();
    expect(yield* read(ana.game, `${got.folder}/removed/old.js`)).toBe("old");
    expect(yield* read(ana.game, "kept.js")).toBe("ana changed this");

    yield* ana.friends.run({ type: "send", projectId: gameId });
    yield* ben.friends.run({ type: "get", projectId: ben.id });
    expect(yield* read(ben.game, "game.js")).toBe(yield* read(ana.game, "game.js"));
    expect(yield* read(ben.game, "kept.js")).toBe("ana changed this");
    expect((yield* ana.friends.run({ type: "get", projectId: gameId })).changed).toBe(0);
  }),
);

it.live("holds a friend's agent settings back until a person accepts them", () =>
  Effect.gen(function* () {
    const { ana, ben } = yield* setUp({
      "index.html": "game",
      "CLAUDE.md": "ana's rules",
      ".claude/settings.json": '{"hooks":{}}',
      "tools/.mcp.json": "{}",
    });
    const held = [".claude/settings.json", "CLAUDE.md", "tools/.mcp.json"];
    expect((yield* ben.friends.status(ben.id)).share?.held).toEqual(held);
    for (const path of held) expect(yield* read(ben.game, path)).toBeUndefined();

    // Sending meanwhile must not read as deleting them for ana.
    yield* write(ben.game, { "index.html": "ben's game" });
    yield* ben.friends.run({ type: "send", projectId: ben.id });
    yield* ana.friends.run({ type: "get", projectId: gameId });
    expect(yield* read(ana.game, "index.html")).toBe("ben's game");
    expect(yield* read(ana.game, "CLAUDE.md")).toBe("ana's rules");
    expect((yield* ana.friends.status(gameId)).share?.held).toEqual([]);

    // Only what was shown is accepted, even if more is waiting.
    yield* ben.friends.act({
      type: "settle-held",
      projectId: ben.id,
      use: true,
      paths: ["CLAUDE.md"],
    });
    expect(yield* read(ben.game, "CLAUDE.md")).toBe("ana's rules");
    expect(yield* read(ben.game, ".claude/settings.json")).toBeUndefined();
    expect((yield* ben.friends.status(ben.id)).share?.held).toEqual([
      ".claude/settings.json",
      "tools/.mcp.json",
    ]);
  }),
);

it("takes no links, submodules, secrets or paths outside the game from a friend", () => {
  const blob = { mode: "100644", sha: "a", size: 1 };
  const accepted = Shared.acceptedTree(
    new Map([
      ["main.gd", blob],
      ["Main.gd", blob],
      ["../escape.js", blob],
      [".git/hooks/post-checkout", blob],
      ["sub/.GIT/config", blob],
      [".env", blob],
      [".glitchless/runs/x", blob],
      ["link", { ...blob, mode: "120000" }],
      ["module", { ...blob, mode: "160000" }],
    ]),
  );
  expect(Array.from(accepted.keys())).toEqual(["main.gd"]);
});

it.live("lets a removed friend back into the copy they already have", () =>
  Effect.gen(function* () {
    const { github, ana, ben } = yield* setUp({ "game.js": "one" });
    yield* ana.friends.act({ type: "remove", projectId: gameId, friend: "ben" });
    expect(yield* ben.friends.offers).toEqual([]);
    yield* ana.friends.act({ type: "invite", projectId: gameId, friend: "ben" });
    const [offer] = yield* ben.friends.offers;
    yield* ben.friends.act({ type: "seen" });
    const back = yield* ben.finish({ type: "join", ...offer! });
    expect(back.projectId).toBe(ben.id);
    expect(github.repositories.get("ana/night-lights")?.members.has("ben")).toBe(true);
    expect(yield* ben.friends.offers).toEqual([]);
  }),
);

it.effect("reads the sign-in code however gh words it, and gives up when none comes", () =>
  Effect.gen(function* () {
    const home = yield* temp("friends-sign-in-");
    const signIn = Effect.fn("signIn")(function* (printed: string) {
      const started = yield* Deferred.make<void>();
      const code = yield* Deferred.make<string>();
      const github = yield* GitHubAccess.make.pipe(
        Effect.provideService(ProcessRunner.ProcessRunner, {
          run: ({ onStderrChunk, args, env }) =>
            Effect.sync(() => {
              // Otherwise signing in here can sign the person out of their own `gh`.
              expect(args).toContain("--insecure-storage");
              expect(env?.HOME).toBe(env?.GH_CONFIG_DIR);
              onStderrChunk?.(Buffer.from(printed));
            }).pipe(
              Effect.andThen(Deferred.succeed(started, undefined)),
              Effect.andThen(Effect.never),
            ),
        }),
        Effect.provideService(HostProcess.Platform, "darwin"),
        Effect.provide(
          Layer.mergeAll(
            ServerConfig.layerTest(home, home),
            NodeCrypto.layer,
            FetchHttpClient.layer,
          ).pipe(Layer.provideMerge(NodeServices.layer)),
        ),
      );
      const { stateDir } = yield* ServerConfig.ServerConfig.pipe(
        Effect.provide(ServerConfig.layerTest(home, home).pipe(Layer.provide(NodeServices.layer))),
      );
      yield* write(stateDir, { "tools/gh/2.108.0/bin/gh": "" });
      const fiber = yield* github
        .signIn((shown) => Deferred.succeed(code, shown.code).pipe(Effect.asVoid))
        .pipe(Effect.flip, Effect.forkScoped);
      yield* Deferred.await(started);
      return { code, fiber };
    });
    const copied = yield* signIn("! One-time code (AB12-CD34) copied to clipboard\n");
    expect(yield* Deferred.await(copied.code)).toBe("AB12-CD34");
    const manual = yield* signIn(
      "! Failed to copy one-time code to clipboard\n! First copy your one-time code: EF56-GH78\n",
    );
    expect(yield* Deferred.await(manual.code)).toBe("EF56-GH78");
    const silent = yield* signIn("! Something new\n");
    yield* TestClock.adjust("30 seconds");
    expect((yield* Fiber.join(silent.fiber)).reason).toBe("offline");
  }),
);
