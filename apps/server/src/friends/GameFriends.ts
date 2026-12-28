import {
  CommandId,
  type GameFriendsAction,
  type GameFriendsError,
  type GameFriendsJob,
  type GameFriendsOffer,
  type GameFriendsPerson,
  type GameFriendsPreview,
  type GameFriendsSetup,
  type GameFriendsShare,
  type GameFriendsView,
  type GameSyncFile,
  type GameSyncOffer,
  ProjectId,
} from "@t3tools/contracts";
import { newProjectFolderName } from "@t3tools/shared/path";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ProjectUndo from "../checkpointing/ProjectUndo.ts";
import * as ServerConfig from "../config.ts";
import * as Files from "../gameSync/gameFiles.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as GitHubAccess from "./GitHubAccess.ts";
import * as Shared from "./sharedFiles.ts";

const { refuse } = GitHubAccess;

const GIT_TIMEOUT = Duration.minutes(5);
const TRANSFER_TIMEOUT = Duration.hours(3);
const MAX_LIST_BYTES = 128 * 1024 * 1024;
const HASH_BATCH = 500;
const REFRESH_AFTER_MS = 2 * 60 * 1000;
/** While an invite is unanswered, someone is likely watching for the answer. */
const REFRESH_INVITED_AFTER_MS = 20 * 1000;
const LOOK_AGAIN = Duration.seconds(25);
/** How a shared copy is recognised among a person's other repositories. */
const MARK = " · shared with Glitchless Build";
const BASE = "refs/friends/base";
const THEIRS = "refs/friends/theirs";
/** This game as it was before the last time a friend's changes went in. */
const BEFORE = "refs/friends/before";

const ShareRecord = Schema.Struct({
  projectId: ProjectId,
  repository: Schema.String,
  owner: Schema.Boolean,
  syncedAt: Schema.NullOr(Schema.String),
  /** Agent settings a friend changed that nobody here has answered for. */
  held: Schema.Array(Schema.String),
  /** Asked for before the first upload finished, so nobody is invited to an empty game. */
  inviting: Schema.NullOr(Schema.String),
});
type ShareRecord = typeof ShareRecord.Type;
const recordJson = Schema.fromJsonString(ShareRecord);
const decodeRecord = Schema.decodeUnknownEffect(recordJson);
const encodeRecord = Schema.encodeEffect(recordJson);

const Repository = Schema.Struct({
  full_name: Schema.String,
  private: Schema.Boolean,
  description: Schema.NullOr(Schema.String),
  owner: Schema.Struct({ login: Schema.String }),
});
const Invitation = Schema.Struct({
  id: Schema.Number,
  repository: Repository,
  inviter: Schema.NullOr(Schema.Struct({ login: Schema.String })),
});
const decodeRepository = Schema.decodeUnknownEffect(Repository);
const decodeRepositories = Schema.decodeUnknownEffect(Schema.Array(Repository));
const decodeInvitations = Schema.decodeUnknownEffect(Schema.Array(Invitation));
const decodePerson = Schema.decodeUnknownEffect(
  Schema.Struct({ login: Schema.String, name: Schema.NullOr(Schema.String) }),
);
const decodeMembers = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ login: Schema.String })),
);
const decodePending = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Number,
      invitee: Schema.NullOr(Schema.Struct({ login: Schema.String })),
    }),
  ),
);
const decodeTip = Schema.decodeUnknownEffect(Schema.Struct({ sha: Schema.String }));

/** Something other than a refusal: a full stack for the log, plain words for the player. */
class FileFailure extends Schema.TaggedError<FileFailure>()("FileFailure", {
  cause: Schema.Defect(),
}) {}

type Progress = GameFriendsJob["progress"];
type Step = Extract<Progress, { type: "working" }>["step"];
type Outcome = Omit<Extract<Progress, { type: "done" }>, "type">;
type Tell = (step: Step, percent?: number) => Effect.Effect<void>;

const quiet: Outcome = {
  changed: 0,
  merged: 0,
  clashes: [],
  folder: null,
  saved: false,
  projectId: ProjectId.make("none"),
};

/**
 * Builds one game with friends through a private GitHub repository Build makes and fills. The
 * shared history lives beside Build's own data, so the game's Git, remotes and undo stay as they
 * are. Nothing is sent or fetched into a game until someone asks.
 */
export class GameFriends extends Context.Service<
  GameFriends,
  {
    readonly watch: (projectId: ProjectId | undefined) => Stream.Stream<GameFriendsView>;
    /** Runs quick changes, and starts long ones, which go on when the window closes. */
    readonly act: (action: GameFriendsAction) => Effect.Effect<void, GameFriendsError>;
    readonly preview: (projectId: ProjectId) => Effect.Effect<GameFriendsPreview, GameFriendsError>;
    readonly find: (name: string) => Effect.Effect<GameFriendsPerson, GameFriendsError>;
    /** Games friends shared with the signed-in person that are not on this computer. */
    readonly offers: Effect.Effect<ReadonlyArray<GameFriendsOffer>, GameFriendsError>;
    /** For agents: does the same as `act` and waits for the result. */
    readonly run: (
      action: Extract<GameFriendsAction, { type: "send" | "get" }>,
    ) => Effect.Effect<Outcome, GameFriendsError>;
    readonly status: (projectId: ProjectId) => Effect.Effect<GameFriendsView>;
  }
>()("t3/friends/GameFriends") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const platform = yield* HostProcess.Platform;
  const github = yield* GitHubAccess.GitHubAccess;
  const processes = yield* ProcessRunner.ProcessRunner;
  const projects = yield* ProjectService.ProjectService;
  const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const undo = yield* ProjectUndo.ProjectUndo;
  const scope = yield* Scope.Scope;
  const state = path.join(config.stateDir, "friends", "games");

  const setup = yield* SubscriptionRef.make<GameFriendsSetup>({ type: "checking" });
  const jobs = new Map<ProjectId | "join", GameFriendsJob>();
  const remotes = new Map<
    ProjectId,
    { at: number; friends: GameFriendsShare["friends"]; tip: string | null }
  >();
  /** Moves whenever anything a view shows may have changed. */
  const changed = yield* SubscriptionRef.make(0);
  const touch = SubscriptionRef.update(changed, (count) => count + 1);

  const caches = new Map<string, Files.HashCache>();
  const cacheFor = (root: string) => {
    let cache = caches.get(root);
    if (!cache) caches.set(root, (cache = new Map()));
    return cache;
  };
  /** Git's name for contents already stored, by the hash the scan gives. */
  const stored = new Map<string, Map<string, string>>();

  const attempt = <A>(run: (signal: AbortSignal) => Promise<A>) =>
    Effect.tryPromise({
      try: run,
      catch: (cause) => (Files.isGameSyncError(cause) ? cause : new FileFailure({ cause })),
    }).pipe(
      Effect.catchTags({
        GameSyncError: ({ reason, message }) =>
          Effect.fail(
            refuse(
              reason === "disk_full" || reason === "missing_game" ? reason : "failed",
              message,
            ),
          ),
        FileFailure: ({ cause }) =>
          Effect.logWarning("Sharing a game failed", { cause }).pipe(
            Effect.andThen(Effect.fail(refuse("failed", "That did not work. Try again."))),
          ),
      }),
    );
  const unreadable = () => refuse("offline", "GitHub sent an answer Build could not read.");

  const folderOf = (projectId: ProjectId) => path.join(state, Files.sourceKey(projectId));
  const recordFile = (projectId: ProjectId) => path.join(folderOf(projectId), "share.json");
  const readRecord = Effect.fn("GameFriends.readRecord")(function* (projectId: ProjectId) {
    const text = yield* attempt(() => Files.readState(recordFile(projectId)));
    if (text === undefined) return undefined;
    return yield* decodeRecord(text).pipe(
      Effect.mapError(() => refuse("failed", "Build could not read how this game is shared.")),
    );
  });
  const saveRecord = Effect.fn("GameFriends.saveRecord")(function* (record: ShareRecord) {
    const text = yield* encodeRecord(record).pipe(Effect.orDie);
    yield* attempt(() => Files.writeState(recordFile(record.projectId), text));
    yield* touch;
  });

  const gameOf = Effect.fn("GameFriends.gameOf")(function* (projectId: ProjectId) {
    const project = yield* projects.getById(projectId).pipe(
      Effect.map(Option.getOrUndefined),
      Effect.orElseSucceed(() => undefined),
    );
    if (!project || project.deletedAt !== null)
      return yield* refuse("missing_game", "This game is no longer on this computer.");
    if (!(yield* attempt(() => Files.isFolder(project.workspaceRoot))))
      return yield* refuse("missing_game", "The game folder is unavailable.");
    return project;
  });

  interface GitOptions {
    readonly cwd?: string;
    readonly stdin?: string;
    readonly env?: NodeJS.ProcessEnv;
    readonly timeout?: Duration.Duration;
    readonly config?: ReadonlyArray<string>;
    readonly onStderr?: (text: string) => void;
    /** Exit codes that are an answer rather than a failure. */
    readonly allow?: ReadonlyArray<number>;
  }
  const command = Effect.fn("GameFriends.git")(function* (
    args: ReadonlyArray<string>,
    options: GitOptions,
  ) {
    const git = yield* github.git;
    if (git === null) return yield* refuse("no_git", "Git is not set up on this computer yet.");
    const { onStderr } = options;
    const result = yield* processes
      .run({
        command: git,
        args: [
          ...[
            "core.hooksPath=/dev/null",
            "core.fsmonitor=false",
            "core.longpaths=true",
            "core.quotePath=false",
            // Art barely shrinks, and searching big files for likenesses takes minutes.
            "core.bigFileThreshold=8m",
            "submodule.recurse=false",
            "gc.autoDetach=false",
            ...(options.config ?? []),
          ].flatMap((entry) => ["-c", entry]),
          ...args,
        ],
        cwd: options.cwd,
        env: {
          GIT_TERMINAL_PROMPT: "0",
          GCM_INTERACTIVE: "never",
          GIT_ASKPASS: "",
          SSH_ASKPASS: "",
          LC_ALL: "C",
          ...options.env,
        },
        ...(options.stdin === undefined ? {} : { stdin: options.stdin }),
        timeout: options.timeout ?? GIT_TIMEOUT,
        maxOutputBytes: MAX_LIST_BYTES,
        ...(onStderr === undefined
          ? {}
          : { onStderrChunk: (chunk) => onStderr(Buffer.from(chunk).toString("utf8")) }),
      })
      .pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Git did not finish for a shared game", { cause }).pipe(
            Effect.andThen(Effect.fail(refuse("failed", "That did not work. Try again."))),
          ),
        ),
      );
    if (result.code === 0 || options.allow?.includes(result.code ?? -1)) return result;
    yield* Effect.logWarning("Git refused a step for a shared game", {
      step: args.find((arg) => !arg.startsWith("-")),
      code: result.code,
      stderr: result.stderr.slice(-2000),
    });
    return yield* refuse("failed", "That did not work. Try again.");
  });

  /** The shared history of one game, apart from the game's own. */
  const openHistory = Effect.fn("GameFriends.openHistory")(function* (projectId: ProjectId) {
    const directory = path.join(folderOf(projectId), "history.git");
    const exists = yield* attempt(() => Files.isFolder(path.join(directory, "objects")));
    if (!exists) {
      yield* attempt(() => Files.ensureFolder(directory));
      yield* command(["init", "--quiet", "--bare", directory], {});
    }
    // Outranks any .gitattributes: no filter, line ending or helper ever runs on a friend's file.
    yield* attempt(() =>
      Files.writeState(
        path.join(directory, "info", "attributes"),
        "* -text -filter -ident -diff -merge -working-tree-encoding\n",
      ),
    );
    const git = (args: ReadonlyArray<string>, options: GitOptions = {}) =>
      command([`--git-dir=${directory}`, ...args], options);
    const resolve = (ref: string) =>
      git(["rev-parse", "--quiet", "--verify", `${ref}^{commit}`], { allow: [1] }).pipe(
        Effect.map(({ code, stdout }) => (code === 0 ? stdout.trim() : null)),
      );
    const treeOf = (commit: string | null) =>
      commit === null
        ? Effect.succeed<Shared.Tree>(new Map())
        : git(["ls-tree", "-r", "-l", "-z", "--full-tree", commit]).pipe(
            Effect.map(({ stdout }) => Shared.readTree(stdout)),
          );
    /** Runs with an index of its own, so steps never see each other's files. */
    const withIndex = <A, E, R>(
      entries: Iterable<readonly [name: string, entry: { mode: string; sha: string }]>,
      use: (env: NodeJS.ProcessEnv) => Effect.Effect<A, E, R>,
    ) =>
      Effect.acquireUseRelease(
        random.uuidV4().pipe(
          Effect.orDie,
          Effect.map((id) => path.join(directory, `index-${id}`)),
        ),
        (index) =>
          Effect.gen(function* () {
            const env = { GIT_INDEX_FILE: index };
            yield* git(["read-tree", "--empty"], { env });
            yield* git(["update-index", "-z", "--index-info"], {
              env,
              stdin: Array.from(
                entries,
                ([name, { mode, sha }]) => `${mode} ${sha}\t${name}\0`,
              ).join(""),
            });
            return yield* use(env);
          }),
        (index) => fileSystem.remove(index, { force: true }).pipe(Effect.ignore),
      );
    const commit = Effect.fn("GameFriends.commit")(function* (
      tree: ReadonlyMap<string, { mode: string; sha: string }>,
      parent: string | null,
      message: string,
      author: GitHubAccess.GitHubAccount,
    ) {
      const treeSha = yield* withIndex(tree, (env) => git(["write-tree"], { env }));
      const email = `${author.id}+${author.login}@users.noreply.github.com`;
      const made = yield* git(
        ["commit-tree", treeSha.stdout.trim(), ...(parent === null ? [] : ["-p", parent])],
        {
          stdin: message,
          env: {
            GIT_AUTHOR_NAME: author.login,
            GIT_AUTHOR_EMAIL: email,
            GIT_COMMITTER_NAME: author.login,
            GIT_COMMITTER_EMAIL: email,
          },
        },
      );
      return made.stdout.trim();
    });
    return { git, resolve, treeOf, withIndex, commit };
  });
  type History = Effect.Success<ReturnType<typeof openHistory>>;

  interface Snapshot {
    readonly here: ReadonlyMap<string, GameSyncFile>;
    readonly shared: ReadonlyMap<string, GameSyncFile>;
    readonly tooLarge: ReadonlyArray<{ readonly path: string; readonly size: number }>;
    readonly private: number;
  }
  const look = Effect.fn("GameFriends.look")(function* (root: string) {
    const { files: here } = yield* attempt((signal) =>
      Files.scanGame(root, cacheFor(root), { signal }),
    );
    const candidates = Array.from(here.values()).filter((file) => Shared.isShareable(file.path));
    const ignored = new Set<string>();
    if ((yield* attempt(() => Files.isPresent(path.join(root, ".git")))) && candidates.length > 0) {
      const { stdout } = yield* command(["check-ignore", "-z", "--stdin"], {
        cwd: root,
        stdin: candidates.map((file) => `${file.path}\0`).join(""),
        // 1 means nothing is ignored, 128 that this is not a repository Git can read.
        allow: [1, 128],
      });
      for (const name of stdout.split("\0")) if (name !== "") ignored.add(name);
    }
    const shared = new Map<string, GameSyncFile>();
    const tooLarge: { path: string; size: number }[] = [];
    for (const file of candidates) {
      if (ignored.has(file.path)) continue;
      if (file.size > Shared.MAX_FILE_BYTES) tooLarge.push({ path: file.path, size: file.size });
      else shared.set(file.path, file);
    }
    return {
      here,
      shared,
      tooLarge: tooLarge.toSorted((a, b) => b.size - a.size),
      private: here.size - candidates.length + ignored.size,
    } satisfies Snapshot;
  });

  /** Stores this game's files in the shared history and names each one as Git does. */
  const store = Effect.fn("GameFriends.store")(function* (
    history: History,
    projectId: ProjectId,
    root: string,
    snapshot: Snapshot,
    base: Shared.Tree,
    tell: Tell,
  ) {
    let known = stored.get(projectId);
    if (!known) stored.set(projectId, (known = new Map()));
    const names = known;
    const wanted = Array.from(snapshot.shared.values()).filter((file) => !names.has(file.hash));
    for (let at = 0; at < wanted.length; at += HASH_BATCH) {
      yield* tell("saving", Math.floor((at / wanted.length) * 100));
      const batch = wanted.slice(at, at + HASH_BATCH);
      const { stdout } = yield* history.git(
        ["hash-object", "-w", "--no-filters", "--stdin-paths"],
        {
          cwd: root,
          stdin: batch.map((file) => `${path.join(root, file.path)}\n`).join(""),
          timeout: Duration.minutes(30),
        },
      );
      const shas = stdout.split("\n");
      // A file saved between the scan and this read is stored under its new contents.
      batch.forEach((file, index) => names.set(file.hash, shas[index]!.trim()));
    }
    return new Map(
      Array.from(snapshot.shared.values(), (file) => {
        const sha = names.get(file.hash)!;
        const before = base.get(file.path);
        // Windows has no executable bit, so it keeps whatever the friend's computer said.
        const executable =
          before !== undefined && (before.sha === sha || platform === "win32")
            ? before.mode === "100755"
            : file.executable === true;
        return [file.path, { mode: executable ? "100755" : "100644", sha }] as const;
      }),
    );
  });

  const requireAccount = github.account.pipe(
    Effect.filterOrFail(
      (account) => account !== null,
      () => refuse("sign_in", "Connect to GitHub first."),
    ),
  );

  const repositoryOf = Effect.fn("GameFriends.repositoryOf")(function* (repository: string) {
    const found = yield* github
      .api({ method: "GET", path: `repos/${repository}` })
      .pipe(Effect.flatMap((json) => decodeRepository(json).pipe(Effect.mapError(unreadable))));
    if (!found.private)
      return yield* refuse(
        "public",
        "This shared copy is public on GitHub, so anyone could see it. Make it private there first.",
      );
    return found;
  });

  /** Turns Git's own percentages into progress. */
  const follow = (step: Step, tell: Tell, onText?: (text: string) => void) =>
    Effect.context<never>().pipe(
      Effect.map((services) => {
        const run = Effect.runForkWith(services);
        let last = -1;
        return (text: string) => {
          onText?.(text);
          const percent = /(?:Writing|Receiving) objects:\s+(\d+)%/g;
          for (const match of text.matchAll(percent)) {
            const next = Number(match[1]);
            if (next === last) continue;
            last = next;
            run(tell(step, next));
          }
        };
      }),
    );

  const lost = (stderr: string) =>
    /could not resolve|unable to access|timed out|connection|early EOF|hung up/i.test(stderr)
      ? refuse("offline", "Lost the connection to GitHub. Try again.")
      : refuse(
          "not_found",
          "Your GitHub account can’t open this shared game any more. Ask your friend to invite you again.",
        );

  const fetchTheirs = Effect.fn("GameFriends.fetchTheirs")(function* (
    history: History,
    repository: string,
    tell: Tell,
  ) {
    const remote = yield* github.remote(repository);
    const listed = yield* history.git(["ls-remote", remote.url, "refs/heads/main"], {
      env: remote.env,
      config: remote.config,
      allow: [128],
      timeout: Duration.minutes(2),
    });
    if (listed.code !== 0) return yield* lost(listed.stderr);
    if (listed.stdout.trim() === "") return null;
    const fetched = yield* history.git(
      ["fetch", "--progress", "--no-tags", "--depth=1", remote.url, `+refs/heads/main:${THEIRS}`],
      {
        env: remote.env,
        config: remote.config,
        timeout: TRANSFER_TIMEOUT,
        allow: [1, 128],
        onStderr: yield* follow("downloading", tell),
      },
    );
    if (fetched.code !== 0) return yield* lost(fetched.stderr);
    return yield* history.resolve(THEIRS);
  });

  const stamp = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const noteTip = (projectId: ProjectId, tip: string) => {
    const known = remotes.get(projectId);
    if (known) remotes.set(projectId, { ...known, tip });
  };

  const inviteTo = Effect.fn("GameFriends.inviteTo")(function* (
    repository: string,
    friend: string,
  ) {
    yield* github.api({
      method: "PUT",
      path: `repos/${repository}/collaborators/${friend}`,
      body: { permission: "push" },
    });
  });

  const refreshRemote = Effect.fn("GameFriends.refreshRemote")(function* (projectId: ProjectId) {
    const record = yield* readRecord(projectId);
    if (!record) return;
    const account = yield* github.account;
    if (account === null) return;
    const { repository } = record;
    const [members, pending, tip] = yield* Effect.all(
      [
        github
          .api({ method: "GET", path: `repos/${repository}/collaborators?per_page=100` })
          .pipe(Effect.flatMap(decodeMembers)),
        record.owner
          ? github
              .api({ method: "GET", path: `repos/${repository}/invitations?per_page=100` })
              .pipe(Effect.flatMap(decodePending))
          : Effect.succeed([]),
        github.api({ method: "GET", path: `repos/${repository}/commits/main` }).pipe(
          Effect.flatMap(decodeTip),
          Effect.map(({ sha }) => sha),
          // Nothing was uploaded yet.
          Effect.orElseSucceed(() => null),
        ),
      ],
      { concurrency: 3 },
    );
    remotes.set(projectId, {
      at: yield* Clock.currentTimeMillis,
      tip,
      friends: [
        ...members
          .filter(({ login }) => login !== account.login)
          .map(({ login }) => ({ login, joined: true })),
        ...pending.flatMap(({ invitee }) =>
          invitee === null ? [] : [{ login: invitee.login, joined: false }],
        ),
      ],
    });
    yield* touch;
  });

  const send = Effect.fn("GameFriends.send")(function* (projectId: ProjectId, tell: Tell) {
    const game = yield* gameOf(projectId);
    const record = yield* readRecord(projectId);
    if (!record) return yield* refuse("missing_game", "This game is not shared yet.");
    yield* tell("checking");
    const account = yield* requireAccount;
    yield* repositoryOf(record.repository);
    const history = yield* openHistory(projectId);
    const base = yield* history.resolve(BASE);
    const theirs = yield* fetchTheirs(history, record.repository, tell);
    if (theirs !== base)
      return yield* refuse("behind", "Your friend sent changes first. Get those, then send yours.");
    const root = game.workspaceRoot;
    const baseTree = yield* history.treeOf(base);
    const snapshot = yield* look(root);
    const mine = yield* store(history, projectId, root, snapshot, baseTree, tell);
    if (mine.size === 0)
      return yield* refuse("missing_game", "This game has no files to send yet.");
    const tree = new Map<string, { mode: string; sha: string }>(mine);
    const held = new Set(record.held);
    const accepted = Shared.acceptedTree(baseTree);
    for (const [file, entry] of baseTree) {
      if (held.has(file)) tree.set(file, entry);
      else if (
        !tree.has(file) &&
        // Left out here, or never possible here, is not the same as deleted.
        (!accepted.has(file) || (yield* attempt(() => Shared.isOnDisk(root, file))))
      )
        tree.set(file, entry);
    }
    for (const file of held) if (!baseTree.has(file)) tree.delete(file);
    let count = 0;
    for (const [file, { sha }] of tree) if (baseTree.get(file)?.sha !== sha) count += 1;
    for (const file of baseTree.keys()) if (!tree.has(file)) count += 1;
    if (count > 0) {
      const fresh = Array.from(snapshot.shared.values()).filter(
        (file) => baseTree.get(file.path)?.sha !== mine.get(file.path)?.sha,
      );
      if (fresh.reduce((sum, file) => sum + file.size, 0) > Shared.MAX_UPLOAD_BYTES)
        return yield* refuse("too_big", "This is more than GitHub takes at once (about 2 GB).");
      const commit = yield* history.commit(
        tree,
        base,
        `${base === null ? "Share" : "Update"} ${game.title}\n\nSent from Glitchless Build\n`,
        account,
      );
      yield* tell("uploading", 0);
      const remote = yield* github.remote(record.repository);
      const pushed = yield* history.git(
        ["push", "--progress", "--no-verify", remote.url, `${commit}:refs/heads/main`],
        {
          env: remote.env,
          config: remote.config,
          timeout: TRANSFER_TIMEOUT,
          allow: [1, 128],
          onStderr: yield* follow("uploading", tell),
        },
      );
      if (pushed.code !== 0) {
        if (/non-fast-forward|fetch first|stale info/i.test(pushed.stderr))
          return yield* refuse(
            "behind",
            "Your friend sent changes first. Get those, then send yours.",
          );
        if (/GH013|GH009|secret|push protection/i.test(pushed.stderr))
          return yield* refuse(
            "refused",
            "GitHub found a password or key in your game's files and stopped the upload. Ask Glitchy to move it into a .env file, then try again.",
          );
        return yield* lost(pushed.stderr);
      }
      yield* history.git(["update-ref", BASE, commit]);
      noteTip(projectId, commit);
    }
    // The friend is invited last, so they never open an empty game.
    if (record.inviting !== null) yield* inviteTo(record.repository, record.inviting);
    yield* saveRecord({ ...record, syncedAt: yield* stamp, inviting: null });
    if (record.inviting !== null) yield* refreshRemote(projectId).pipe(Effect.ignore);
    return { ...quiet, changed: count, projectId } satisfies Outcome;
  });

  /** Writes files out of the shared history to where the game copier picks contents up. */
  const unpack = Effect.fn("GameFriends.unpack")(function* (
    history: History,
    root: string,
    shas: ReadonlySet<string>,
    use: (folder: string) => Effect.Effect<void, GameFriendsError>,
  ) {
    const folder = path.join(
      root,
      ".glitchless",
      "runs",
      `friends-${yield* random.uuidV4().pipe(Effect.orDie)}`,
    );
    yield* Effect.acquireUseRelease(
      attempt(() => Files.ensureFolder(folder)),
      () =>
        Effect.gen(function* () {
          if (shas.size > 0)
            yield* history.withIndex(
              // Named by content, so nothing a friend chose is used as a path yet.
              Array.from(shas, (sha) => [sha, { mode: "100644", sha }] as const),
              (env) =>
                history.git([`--work-tree=${folder}`, "checkout-index", "--all", "--force"], {
                  env,
                  cwd: folder,
                  timeout: Duration.minutes(30),
                }),
            );
          yield* use(folder);
        }),
      () => fileSystem.remove(folder, { recursive: true, force: true }).pipe(Effect.ignore),
    );
  });

  const savePoint = (projectId: ProjectId, name: string) =>
    undo
      .change(projectId, { type: "save", name }, { by: "person" })
      .pipe(Effect.map((result) => result.outcome === "done"));

  /** Puts files from the shared history into the game. Only merges what both sides changed. */
  const place = Effect.fn("GameFriends.place")(function* (input: {
    readonly history: History;
    readonly root: string;
    readonly here: ReadonlyMap<string, GameSyncFile>;
    readonly mine: ReadonlyMap<string, { readonly sha: string }>;
    readonly write: ReadonlyMap<string, Shared.TreeEntry>;
    readonly remove: ReadonlyArray<string>;
    readonly both: Shared.Arrivals["both"];
  }) {
    const { history, root, here, mine, both } = input;
    const incoming = [
      ...input.write.values(),
      ...Array.from(both.values(), ({ theirs }) => theirs),
    ];
    yield* attempt(() =>
      Files.requireRoom(
        root,
        incoming.reduce((sum, { size }) => sum + size, 0),
      ),
    );
    const mergeable = Array.from(both).filter(
      ([file, { theirs, base }]) =>
        base !== undefined && mine.has(file) && Shared.isMergeable(file, theirs.size),
    );
    const shas = new Set(incoming.map(({ sha }) => sha));
    for (const [file, { base }] of mergeable) {
      shas.add(base!);
      shas.add(mine.get(file)!.sha);
    }
    const write: GameSyncOffer[] = [];
    const conflicts: GameSyncOffer[] = [];
    let merged = 0;
    yield* unpack(history, root, shas, (folder) =>
      Effect.gen(function* () {
        const settled = new Set<string>();
        for (const [index, [file, { theirs, base }]] of mergeable.entries()) {
          const result = path.join(folder, `merged-${index}`);
          yield* attempt(() => Files.copyInside(path.join(folder, mine.get(file)!.sha), result));
          const { code } = yield* history.git(
            [
              "merge-file",
              "--quiet",
              result,
              path.join(folder, base!),
              path.join(folder, theirs.sha),
            ],
            { allow: Array.from({ length: 255 }, (_, exit) => exit + 1) },
          );
          if (code !== 0 || !(yield* attempt(() => Shared.parsesStill(file, result)))) continue;
          const contents = yield* attempt(() => Files.stageFile(root, result));
          write.push({
            path: file,
            ...contents,
            ...(theirs.mode === "100755" ? { executable: true } : {}),
          });
          settled.add(file);
          merged += 1;
        }
        const contents = new Map<string, { hash: string; size: number }>();
        const offer = Effect.fnUntraced(function* (file: string, entry: Shared.TreeEntry) {
          let staged = contents.get(entry.sha);
          if (!staged) {
            staged = yield* attempt(() => Files.stageFile(root, path.join(folder, entry.sha)));
            contents.set(entry.sha, staged);
          }
          return {
            path: file,
            ...staged,
            ...(entry.mode === "100755" ? { executable: true } : {}),
          } satisfies GameSyncOffer;
        });
        for (const [file, entry] of input.write) write.push(yield* offer(file, entry));
        for (const [file, { theirs }] of both)
          if (!settled.has(file)) conflicts.push(yield* offer(file, theirs));
      }),
    );
    const now = yield* stamp;
    const aside = `${Files.FRIEND_ASIDE}/${now.slice(0, 19).replace(/[^0-9T]/g, "-")}`;
    const { late } = yield* attempt(() =>
      Files.applyChanges(root, here, { write, remove: input.remove, conflicts }, cacheFor(root), {
        aside,
      }),
    );
    yield* attempt(() => Files.clearStage(root));
    const clashes = [...conflicts, ...late].map((file) => file.path);
    return {
      changed: write.length - late.length + input.remove.length,
      merged,
      clashes,
      folder: clashes.length + input.remove.length > 0 ? aside : null,
    };
  });

  const get = Effect.fn("GameFriends.get")(function* (projectId: ProjectId, tell: Tell) {
    const game = yield* gameOf(projectId);
    const record = yield* readRecord(projectId);
    if (!record) return yield* refuse("missing_game", "This game is not shared yet.");
    yield* tell("checking");
    const account = yield* requireAccount;
    const history = yield* openHistory(projectId);
    const base = yield* history.resolve(BASE);
    const tip = yield* fetchTheirs(history, record.repository, tell);
    if (tip === null || tip === base) {
      yield* saveRecord({ ...record, syncedAt: yield* stamp });
      return { ...quiet, projectId } satisfies Outcome;
    }
    const root = game.workspaceRoot;
    const baseTree = Shared.acceptedTree(yield* history.treeOf(base));
    const theirs = Shared.acceptedTree(yield* history.treeOf(tip));
    // An emptied copy is a mistake on the other side, never a wish to delete this game.
    if (theirs.size === 0)
      return yield* refuse("missing_game", "The shared copy is empty, so nothing was changed.");
    const saved = yield* savePoint(projectId, "Before getting a friend's changes");
    const snapshot = yield* look(root);
    const mine = yield* store(history, projectId, root, snapshot, baseTree, tell);
    // Kept even where undo is off.
    const before = yield* history.commit(mine, base, "Before getting changes\n", account);
    yield* history.git(["update-ref", BEFORE, before]);
    yield* tell("placing");
    const plan = Shared.planArrivals({ base: baseTree, theirs, mine, here: snapshot.here });
    const placed = yield* place({ history, root, here: snapshot.here, mine, ...plan });
    yield* history.git(["update-ref", BASE, tip]);
    noteTip(projectId, tip);
    // An earlier question still stands unless the friend's version now matches this one.
    const held = new Set([...record.held, ...plan.held]);
    for (const file of held) if (theirs.get(file)?.sha === mine.get(file)?.sha) held.delete(file);
    yield* saveRecord({ ...record, syncedAt: yield* stamp, held: Array.from(held).toSorted() });
    return { ...placed, saved, projectId } satisfies Outcome;
  });

  const settleHeld = Effect.fn("GameFriends.settleHeld")(function* (
    projectId: ProjectId,
    paths: ReadonlyArray<string>,
    use: boolean,
  ) {
    const game = yield* gameOf(projectId);
    const record = yield* readRecord(projectId);
    if (!record) return;
    const answered = new Set(paths.filter((file) => record.held.includes(file)));
    if (use && answered.size > 0) {
      const root = game.workspaceRoot;
      const history = yield* openHistory(projectId);
      const theirs = Shared.acceptedTree(yield* history.treeOf(yield* history.resolve(BASE)));
      yield* savePoint(projectId, "Before using a friend's agent settings");
      const { here } = yield* look(root);
      const write = new Map<string, Shared.TreeEntry>();
      const remove: string[] = [];
      for (const file of answered) {
        const entry = theirs.get(file);
        if (entry) write.set(file, entry);
        else if (here.has(file)) remove.push(file);
      }
      yield* place({ history, root, here, mine: new Map(), write, remove, both: new Map() });
    }
    yield* saveRecord({ ...record, held: record.held.filter((file) => !answered.has(file)) });
  });

  const share = Effect.fn("GameFriends.share")(function* (
    projectId: ProjectId,
    friend: string,
    tell: Tell,
  ) {
    const game = yield* gameOf(projectId);
    yield* tell("checking");
    const account = yield* requireAccount;
    if (friend.toLowerCase() === account.login.toLowerCase())
      return yield* refuse("yourself", "That is your own GitHub name. Ask your friend for theirs.");
    const existing = yield* readRecord(projectId);
    if (!existing) {
      const name = newProjectFolderName(game.title);
      let made: typeof Repository.Type | undefined;
      for (let copy = 1; made === undefined && copy <= 20; copy += 1) {
        const wanted = copy === 1 ? name : `${name}-${copy}`;
        const taken = yield* github
          .api({ method: "GET", path: `repos/${account.login}/${wanted}` })
          .pipe(
            Effect.as(true),
            Effect.catchIf(
              (error) => error.reason === "not_found",
              () => Effect.succeed(false),
            ),
          );
        if (taken) continue;
        made = yield* github
          .api({
            method: "POST",
            path: "user/repos",
            body: {
              name: wanted,
              private: true,
              description: `${game.title.replaceAll(/[\x00-\x1f\x7f]/g, " ").slice(0, 200)}${MARK}`,
              has_issues: false,
              has_projects: false,
              has_wiki: false,
              auto_init: false,
            },
          })
          .pipe(Effect.flatMap((json) => decodeRepository(json).pipe(Effect.mapError(unreadable))));
      }
      if (made === undefined)
        return yield* refuse(
          "failed",
          "Build could not find a free name on GitHub. Rename the game.",
        );
      if (!made.private)
        return yield* refuse(
          "public",
          "GitHub did not make the shared copy private, so Build stopped.",
        );
      yield* saveRecord({
        projectId,
        repository: made.full_name,
        owner: true,
        syncedAt: null,
        held: [],
        inviting: friend,
      });
    } else yield* saveRecord({ ...existing, inviting: friend });
    return yield* send(projectId, tell);
  });

  /** Local history, so version checks and undo work there as for any game. */
  const startHistory = (cwd: string) =>
    command(["init", "--quiet", "--initial-branch=main"], { cwd }).pipe(
      Effect.andThen(
        command(
          [
            "commit",
            "--quiet",
            "--allow-empty",
            "--no-verify",
            "--message",
            "Joined a friend's game",
          ],
          {
            cwd,
            config: [
              "user.name=Glitchless Build",
              "user.email=build@glitchless.invalid",
              "commit.gpgsign=false",
            ],
          },
        ),
      ),
      Effect.ignore,
    );

  const records = Effect.gen(function* () {
    const names = yield* fileSystem
      .readDirectory(state)
      .pipe(Effect.orElseSucceed((): string[] => []));
    const found = yield* Effect.forEach(names, (name) =>
      attempt(() => Files.readState(path.join(state, name, "share.json"))).pipe(
        Effect.flatMap((text) => (text === undefined ? Effect.succeed(null) : decodeRecord(text))),
        Effect.orElseSucceed(() => null),
      ),
    );
    const alive = yield* Effect.forEach(found, (record) =>
      record === null
        ? Effect.succeed([])
        : gameOf(record.projectId).pipe(
            Effect.as([record]),
            Effect.orElseSucceed(() => []),
          ),
    );
    return alive.flat();
  });

  const join = Effect.fn("GameFriends.join")(function* (
    input: Extract<GameFriendsAction, { type: "join" }>,
    tell: Tell,
  ) {
    yield* tell("checking");
    const account = yield* requireAccount;
    if (input.invitation !== null)
      yield* (
        github
          .api({ method: "PATCH", path: `user/repository_invitations/${input.invitation}` })
          // Accepted on GitHub's own page a moment ago.
          .pipe(
            Effect.catchIf(
              (error) => error.reason === "not_found",
              () => Effect.void,
            ),
          )
      );
    const already = (yield* records).find(
      ({ repository }) => repository.toLowerCase() === input.repository.toLowerCase(),
    );
    // Invited back to a game that never left this computer.
    if (already) {
      yield* refreshRemote(already.projectId).pipe(Effect.ignore);
      return { ...quiet, projectId: already.projectId } satisfies Outcome;
    }
    const repository = yield* repositoryOf(input.repository);
    const projectId = ProjectId.make(yield* random.uuidV4().pipe(Effect.orDie));
    const discard = (folder: string) =>
      fileSystem.remove(folder, { recursive: true, force: true }).pipe(Effect.ignore);
    return yield* Effect.gen(function* () {
      const history = yield* openHistory(projectId);
      const tip = yield* fetchTheirs(history, repository.full_name, tell);
      if (tip === null)
        return yield* refuse(
          "missing_game",
          "Your friend's game has not finished uploading. Try again in a few minutes.",
        );
      const theirs = Shared.acceptedTree(yield* history.treeOf(tip));
      const root = yield* attempt(() =>
        Files.claimFolder(folders.namedProjectsRoot, newProjectFolderName(input.title)),
      );
      return yield* Effect.gen(function* () {
        yield* tell("placing");
        const held = Array.from(theirs.keys()).filter(Shared.steersAgents);
        const placed = yield* place({
          history,
          root,
          here: new Map(),
          mine: new Map(),
          write: new Map(Array.from(theirs).filter(([file]) => !Shared.steersAgents(file))),
          remove: [],
          both: new Map(),
        });
        yield* startHistory(root);
        yield* history.git(["update-ref", BASE, tip]);
        yield* saveRecord({
          projectId,
          repository: repository.full_name,
          owner: repository.owner.login.toLowerCase() === account.login.toLowerCase(),
          syncedAt: yield* stamp,
          held: held.toSorted(),
          inviting: null,
        });
        yield* projects
          .create({
            commandId: CommandId.make(`game-friends:${projectId}`),
            projectId,
            title: input.title,
            workspaceRoot: root,
          })
          .pipe(
            Effect.mapError(() => refuse("failed", "Build could not add the game. Try again.")),
          );
        return { ...placed, saved: false, projectId } satisfies Outcome;
      }).pipe(Effect.onError(() => discard(root)));
    }).pipe(Effect.onError(() => discard(folderOf(projectId))));
  });

  const checkSetup = Effect.gen(function* () {
    if ((yield* github.git) === null)
      return yield* SubscriptionRef.set(setup, {
        type: "needs-git",
        install: github.canInstallGit,
      });
    const account = yield* github.account;
    yield* SubscriptionRef.set(
      setup,
      account === null ? { type: "signed-out" } : { type: "ready", login: account.login },
    );
  }).pipe(
    Effect.catch((error) =>
      SubscriptionRef.set(setup, {
        type: "failed",
        reason: error.reason,
        message: error.message,
      }),
    ),
  );

  let signingIn: Fiber.Fiber<unknown, unknown> | undefined;
  const signIn = Effect.gen(function* () {
    if (signingIn) yield* Fiber.interrupt(signingIn);
    yield* SubscriptionRef.set(setup, { type: "preparing" });
    signingIn = yield* github
      .signIn(({ code, url }) => SubscriptionRef.set(setup, { type: "code", code, url }))
      .pipe(
        Effect.andThen(checkSetup),
        Effect.catch((error) =>
          SubscriptionRef.set(setup, {
            type: "failed",
            reason: error.reason,
            message: error.message,
          }),
        ),
        Effect.forkIn(scope),
      );
  });

  const installGit = Effect.gen(function* () {
    yield* SubscriptionRef.set(setup, { type: "installing-git" });
    yield* github.installGit;
    // Apple's installer runs on its own, so look until it is done or given up on.
    for (let tries = 0; tries < 240 && (yield* github.git) === null; tries += 1)
      yield* Effect.sleep("5 seconds");
    yield* checkSetup;
  }).pipe(
    Effect.catch((error) =>
      SubscriptionRef.set(setup, {
        type: "failed",
        reason: error.reason,
        message: error.message,
      }),
    ),
  );

  const isWorking = (key: ProjectId | "join") => jobs.get(key)?.progress.type === "working";

  /** One long step per game at a time, with its progress on every window that shows the game. */
  const track = Effect.fn("GameFriends.track")(function* (
    key: ProjectId | "join",
    action: GameFriendsJob["action"],
    run: (tell: Tell) => Effect.Effect<Outcome, GameFriendsError>,
  ) {
    if (isWorking(key)) return yield* refuse("busy", "This game is already being sent or updated.");
    const report = (progress: Progress) =>
      Effect.suspend(() => {
        jobs.set(key, { action, progress });
        return touch;
      });
    const tell: Tell = (step, percent) =>
      Effect.suspend(() =>
        isWorking(key) ? report({ type: "working", step, percent: percent ?? null }) : Effect.void,
      );
    yield* report({ type: "working", step: "checking", percent: null });
    return yield* run(tell).pipe(
      Effect.catchDefect((cause) =>
        Effect.logError("Sharing a game failed", { cause }).pipe(
          Effect.andThen(Effect.fail(refuse("failed", "That did not work. Try again."))),
        ),
      ),
      Effect.tap((outcome) => report({ type: "done", ...outcome })),
      Effect.tapError((error) =>
        Effect.gen(function* () {
          if (error.reason === "sign_in" || error.reason === "no_git") yield* checkSetup;
          yield* report({ type: "failed", reason: error.reason, message: error.message });
        }),
      ),
      Effect.onInterrupt(() =>
        report({ type: "failed", reason: "failed", message: "This was stopped. Try again." }),
      ),
    );
  });
  const start = (run: Effect.Effect<unknown, GameFriendsError>, key: ProjectId | "join") =>
    isWorking(key)
      ? Effect.fail(refuse("busy", "This game is already being sent or updated."))
      : run.pipe(Effect.ignore, Effect.forkIn(scope), Effect.asVoid);

  const run: GameFriends["Service"]["run"] = ({ type, projectId }) =>
    track(projectId, type, (tell) =>
      type === "send" ? send(projectId, tell) : get(projectId, tell),
    );

  const idle = (projectId: ProjectId) =>
    isWorking(projectId)
      ? Effect.fail(refuse("busy", "This game is already being sent or updated."))
      : Effect.void;

  const act: GameFriends["Service"]["act"] = Effect.fn("GameFriends.act")(function* (action) {
    switch (action.type) {
      case "refresh": {
        const { type } = yield* SubscriptionRef.get(setup);
        if (type !== "code" && type !== "preparing" && type !== "installing-git") yield* checkSetup;
        const { projectId } = action;
        if (projectId !== undefined)
          yield* refreshRemote(projectId).pipe(Effect.ignore, Effect.forkIn(scope));
        return;
      }
      case "seen": {
        const key = action.projectId ?? "join";
        if (isWorking(key)) return;
        jobs.delete(key);
        return yield* touch;
      }
      case "install-git":
        yield* installGit.pipe(Effect.forkIn(scope));
        return;
      case "sign-in":
        return yield* signIn;
      case "cancel-sign-in":
        if (signingIn) yield* Fiber.interrupt(signingIn);
        signingIn = undefined;
        return yield* checkSetup;
      case "share":
        return yield* start(
          track(action.projectId, "share", (tell) => share(action.projectId, action.friend, tell)),
          action.projectId,
        );
      case "send":
      case "get":
        return yield* start(run(action), action.projectId);
      case "join":
        return yield* start(
          track("join", "join", (tell) => join(action, tell)),
          "join",
        );
      case "invite": {
        const record = yield* readRecord(action.projectId);
        if (!record?.owner)
          return yield* refuse(
            "refused",
            "Only the person who shared the game can invite friends.",
          );
        yield* repositoryOf(record.repository);
        yield* inviteTo(record.repository, action.friend);
        return yield* refreshRemote(action.projectId).pipe(Effect.ignore);
      }
      case "remove": {
        const record = yield* readRecord(action.projectId);
        if (!record?.owner)
          return yield* refuse(
            "refused",
            "Only the person who shared the game can remove friends.",
          );
        const { repository } = record;
        const pending = yield* github
          .api({ method: "GET", path: `repos/${repository}/invitations?per_page=100` })
          .pipe(Effect.flatMap((json) => decodePending(json).pipe(Effect.mapError(unreadable))));
        const invitation = pending.find(
          ({ invitee }) => invitee?.login.toLowerCase() === action.friend.toLowerCase(),
        );
        yield* github.api({
          method: "DELETE",
          path:
            invitation === undefined
              ? `repos/${repository}/collaborators/${action.friend}`
              : `repos/${repository}/invitations/${invitation.id}`,
        });
        return yield* refreshRemote(action.projectId).pipe(Effect.ignore);
      }
      case "settle-held":
        yield* idle(action.projectId);
        return yield* settleHeld(action.projectId, action.paths, action.use);
      case "stop":
        yield* idle(action.projectId);
        yield* fileSystem
          .remove(folderOf(action.projectId), { recursive: true, force: true })
          .pipe(Effect.mapError(() => refuse("failed", "That did not work. Try again.")));
        jobs.delete(action.projectId);
        remotes.delete(action.projectId);
        stored.delete(action.projectId);
        return yield* touch;
    }
  });

  const shareOf = Effect.fn("GameFriends.shareOf")(function* (projectId: ProjectId) {
    const record = yield* readRecord(projectId);
    if (!record) return null;
    const remote = remotes.get(projectId);
    let waiting = false;
    if (remote?.tip && !isWorking(projectId)) {
      const history = yield* openHistory(projectId);
      waiting = (yield* history.resolve(BASE)) !== remote.tip;
    }
    return {
      repository: record.repository,
      owner: record.owner,
      friends: remote?.friends ?? [],
      syncedAt: record.syncedAt,
      waiting,
      held: record.held,
    } satisfies GameFriendsShare;
  });
  const viewOf = Effect.fn("GameFriends.viewOf")(function* (projectId: ProjectId | undefined) {
    return {
      setup: yield* SubscriptionRef.get(setup),
      share:
        projectId === undefined
          ? null
          : yield* shareOf(projectId).pipe(Effect.orElseSucceed(() => null)),
      job: jobs.get(projectId ?? "join") ?? null,
    } satisfies GameFriendsView;
  });

  /** Asks GitHub only about games already shared, and not again for a while. */
  const refreshStale = Effect.fn("GameFriends.refreshStale")(
    function* (projectId: ProjectId) {
      const last = remotes.get(projectId);
      const wait = last?.friends.some(({ joined }) => !joined)
        ? REFRESH_INVITED_AFTER_MS
        : REFRESH_AFTER_MS;
      if ((yield* Clock.currentTimeMillis) - (last?.at ?? 0) < wait) return;
      if ((yield* readRecord(projectId)) === undefined) return;
      // A window left open while Build restarted is still waiting for this.
      if ((yield* SubscriptionRef.get(setup)).type === "checking") yield* checkSetup;
      yield* refreshRemote(projectId);
    },
    (run) => Effect.ignore(run),
  );

  return GameFriends.of({
    act,
    run,
    status: Effect.fn("GameFriends.status")(function* (projectId) {
      yield* refreshStale(projectId);
      return yield* viewOf(projectId);
    }),
    watch: (projectId) =>
      Stream.unwrap(
        Effect.gen(function* () {
          // The join window is the only one without a game, and needs to know who is signed in.
          yield* (
            projectId === undefined
              ? act({ type: "refresh" })
              : // Shows a friend's new work on the game panel without anyone opening the window.
                refreshStale(projectId).pipe(Effect.repeat(Schedule.spaced(LOOK_AGAIN)))
          ).pipe(Effect.ignore, Effect.forkScoped);
          return Stream.merge(
            SubscriptionRef.changes(changed),
            SubscriptionRef.changes(setup),
          ).pipe(
            Stream.mapEffect(() => viewOf(projectId)),
            Stream.changesWith((a, b) => Equal.equals(a, b)),
          );
        }),
      ),
    preview: Effect.fn("GameFriends.preview")(function* (projectId) {
      const game = yield* gameOf(projectId);
      const snapshot = yield* look(game.workspaceRoot);
      let bytes = 0;
      for (const { size } of snapshot.shared.values()) bytes += size;
      return {
        files: snapshot.shared.size,
        bytes,
        tooLarge: snapshot.tooLarge,
        private: snapshot.private,
        fits: bytes <= Shared.MAX_UPLOAD_BYTES,
      };
    }),
    find: Effect.fn("GameFriends.find")(function* (name) {
      const account = yield* requireAccount;
      const person = yield* github
        .api({ method: "GET", path: `users/${encodeURIComponent(name)}` })
        .pipe(
          Effect.catchIf(
            (error) => error.reason === "not_found",
            () => Effect.fail(refuse("not_found", "No one on GitHub has that name.")),
          ),
          Effect.flatMap((json) => decodePerson(json).pipe(Effect.mapError(unreadable))),
        );
      if (person.login === account.login)
        return yield* refuse(
          "yourself",
          "That is your own GitHub name. Ask your friend for theirs.",
        );
      return person;
    }),
    offers: Effect.gen(function* () {
      yield* requireAccount;
      const [invitations, repositories, here] = yield* Effect.all(
        [
          github
            .api({ method: "GET", path: "user/repository_invitations?per_page=100" })
            .pipe(
              Effect.flatMap((json) => decodeInvitations(json).pipe(Effect.mapError(unreadable))),
            ),
          github
            .api({
              method: "GET",
              path: "user/repos?affiliation=owner,collaborator&visibility=private&sort=updated&per_page=100",
            })
            .pipe(
              Effect.flatMap((json) => decodeRepositories(json).pipe(Effect.mapError(unreadable))),
            ),
          records,
        ],
        { concurrency: 2 },
      );
      const known = new Set(here.map(({ repository }) => repository.toLowerCase()));
      const found: GameFriendsOffer[] = [];
      const add = (repository: typeof Repository.Type, from: string, invitation: number | null) => {
        const { full_name, description } = repository;
        if (!description?.endsWith(MARK)) return;
        // An unanswered invite counts even for a game that is here: it is the way back in.
        if (invitation === null && known.has(full_name.toLowerCase())) return;
        known.add(full_name.toLowerCase());
        found.push({
          repository: full_name,
          title: description.slice(0, -MARK.length).trim().slice(0, 200) || "Game",
          from,
          invitation,
        });
      };
      for (const { id, repository, inviter } of invitations)
        add(repository, inviter?.login ?? repository.owner.login, id);
      for (const repository of repositories) add(repository, repository.owner.login, null);
      return found;
    }).pipe(Effect.withSpan("GameFriends.offers")),
  });
});

export const layer = Layer.effect(GameFriends, make).pipe(Layer.provide(ProcessRunner.layer));
