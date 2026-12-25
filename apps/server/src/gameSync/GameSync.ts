import {
  CommandId,
  type EnvironmentId,
  GAME_SYNC_BLOB_ROUTE,
  GAME_SYNC_COMMIT_ROUTE,
  GAME_SYNC_FILE_ROUTE,
  GAME_SYNC_MANIFEST_ROUTE,
  GAME_SYNC_PLAN_ROUTE,
  type GameComputers,
  type GameDirection,
  GameSyncCommitted,
  type GameSyncCommitRequest,
  GameSyncError,
  GameSyncFile,
  type GameSyncFilesRequest,
  GameSyncHash,
  type GameSyncInput,
  GameSyncManifest,
  type GameSyncManifestRequest,
  type GameSyncOffer,
  GameSyncPlan,
  type GameSyncPlanRequest,
  type GameSyncProgress,
  ProjectId,
} from "@t3tools/contracts";
import { newProjectFolderName } from "@t3tools/shared/path";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as Files from "./gameFiles.ts";

/** Files share a request up to this size; a larger file travels alone. */
const BATCH_BYTES = 32 * 1024 * 1024;
const BATCH_FILES = 2_000;
const TRANSFERS = 3;
/** Scanning a large game for the first time reads all of it. */
const ANSWER_TIMEOUT = Duration.minutes(30);
/** A batch slower than this is a dead connection rather than a slow one. */
const batchTimeout = (bytes: number) => Duration.seconds(120 + bytes / 100_000);
const PROGRESS_INTERVAL_MS = 250;

/** What this computer last agreed on with one other about one game folder. */
const SentCopy = Schema.Struct({
  projectId: ProjectId,
  environmentId: Schema.String,
  remoteProjectId: ProjectId,
  /** Set for a copy of a chat's own checkout, which the game itself does not list. */
  checkout: Schema.optionalKey(Schema.Boolean),
  syncedAt: Schema.String,
  files: Schema.Array(GameSyncFile),
});
type SentCopy = typeof SentCopy.Type;
/** A game another computer sent here. */
const ReceivedCopy = Schema.Struct({
  folder: Schema.String,
  /** Absent until the first copy arrived whole. */
  projectId: Schema.optionalKey(ProjectId),
});
type ReceivedCopy = typeof ReceivedCopy.Type;

const jsonOf = <S extends Schema.Codec<unknown, unknown>>(schema: S) => ({
  decode: Schema.decodeUnknownEffect(Schema.fromJsonString(schema)),
  encode: Schema.encodeEffect(Schema.fromJsonString(schema)),
});
const sentJson = jsonOf(SentCopy);
const receivedJson = jsonOf(ReceivedCopy);
const decodeRefusal = Schema.decodeUnknownOption(GameSyncError);
const isHash = Schema.is(GameSyncHash);

export interface GameSyncResult {
  readonly remoteProjectId: ProjectId;
  readonly changed: number;
  readonly conflicts: readonly string[];
  readonly conflictFolder?: string;
  readonly skipped?: number;
}
interface CopyInput {
  readonly projectId: ProjectId;
  readonly environmentId: EnvironmentId;
  /** A chat's own checkout, when it does not work in the game folder itself. */
  readonly checkout?: string | undefined;
}

/**
 * Copies games between linked computers. The computer that owns the game starts every copy and
 * alone remembers what both agreed on, so the other one never acts on stale notes. Either side
 * keeps a file it changed itself.
 */
export class GameSync extends Context.Service<
  GameSync,
  {
    readonly send: (input: CopyInput) => Effect.Effect<GameSyncResult, GameSyncError>;
    /** Copies back what changed there; `only` limits it to one helper's folder. */
    readonly bring: (
      input: CopyInput & { readonly only?: string | undefined },
    ) => Effect.Effect<GameSyncResult, GameSyncError>;
    /** Starts a copy that outlives the window that asked. */
    readonly start: (input: GameSyncInput) => Effect.Effect<void, GameSyncError>;
    readonly computers: (projectId: ProjectId) => Stream.Stream<GameComputers>;
    /** The receiving side, for a full-access link's session. */
    readonly receive: {
      readonly plan: (request: GameSyncPlanRequest) => Effect.Effect<GameSyncPlan, GameSyncError>;
      readonly store: (
        syncId: string,
        body: AsyncIterable<Uint8Array>,
      ) => Effect.Effect<void, GameSyncError>;
      readonly commit: (
        request: typeof GameSyncCommitRequest.Type,
      ) => Effect.Effect<GameSyncCommitted, GameSyncError>;
      readonly manifest: (
        request: typeof GameSyncManifestRequest.Type,
      ) => Effect.Effect<GameSyncManifest, GameSyncError>;
      readonly contents: (
        request: typeof GameSyncFilesRequest.Type,
      ) => Effect.Effect<AsyncIterable<Uint8Array>, GameSyncError>;
    };
  }
>()("t3/gameSync/GameSync") {}

const refuse = (reason: GameSyncError["reason"], message: string) =>
  new GameSyncError({ reason, message });

/** Something other than a refusal: a full stack for the log, plain words for the player. */
class CopyFailure extends Schema.TaggedError<CopyFailure>()("CopyFailure", {
  cause: Schema.Defect(),
}) {}

const attempt = <A>(run: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => (Files.isGameSyncError(cause) ? cause : new CopyFailure({ cause })),
  }).pipe(
    Effect.catchTags({
      CopyFailure: ({ cause }) =>
        Effect.logWarning("A game copy failed", { cause }).pipe(
          Effect.andThen(Effect.fail(refuse("failed", "The copy stopped. Try again."))),
        ),
    }),
  );

/** Splits contents into requests, largest first so the last ones finish together. */
function batches<A extends { readonly size: number }>(files: readonly A[]): A[][] {
  const out: A[][] = [];
  let open: A[] = [];
  let bytes = 0;
  for (const file of files.toSorted((a, b) => b.size - a.size)) {
    if (open.length > 0 && (bytes + file.size > BATCH_BYTES || open.length >= BATCH_FILES)) {
      out.push(open);
      open = [];
      bytes = 0;
    }
    open.push(file);
    bytes += file.size;
  }
  if (open.length > 0) out.push(open);
  return out;
}
const sizeOf = (files: readonly { readonly size: number }[]) =>
  files.reduce((sum, file) => sum + file.size, 0);

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const links = yield* PeerLinks.PeerLinks;
  const projects = yield* ProjectService.ProjectService;
  const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const settings = yield* ServerSettings.ServerSettingsService;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const httpClient = PeerLinks.withLinkToken(yield* HttpClient.HttpClient);
  const hereId = yield* ServerEnvironment.ServerEnvironment.pipe(
    Effect.flatMap((environment) => environment.getEnvironmentId),
  );
  const scope = yield* Scope.Scope;
  const state = path.join(config.stateDir, "game-sync");
  const caches = new Map<string, Files.HashCache>();
  const cacheFor = (root: string) => {
    let cache = caches.get(root);
    if (!cache) caches.set(root, (cache = new Map()));
    return cache;
  };
  const locks = new Map<string, Semaphore.Semaphore>();
  /** One copy of a game at a time: two would undo each other's notes. */
  const alone =
    (key: string) =>
    <A, E, R>(run: Effect.Effect<A, E, R>) =>
      Effect.suspend(() => {
        let lock = locks.get(key);
        if (!lock) locks.set(key, (lock = Semaphore.makeUnsafe(1)));
        return lock.withPermits(1)(run);
      });

  type Sync = GameComputers["syncs"][number];
  const running = yield* SubscriptionRef.make<ReadonlyMap<string, Sync & { projectId: ProjectId }>>(
    new Map(),
  );
  const report = (key: string, sync: (Sync & { projectId: ProjectId }) | undefined) =>
    SubscriptionRef.update(running, (syncs) => {
      const next = new Map(syncs);
      if (sync) next.set(key, sync);
      else next.delete(key);
      return next;
    });

  const gameOf = Effect.fn("GameSync.gameOf")(function* (input: CopyInput) {
    const project = yield* projects.getById(input.projectId).pipe(
      Effect.map(Option.getOrUndefined),
      Effect.orElseSucceed(() => undefined),
    );
    if (!project || project.deletedAt !== null || project.archivedAt != null)
      return yield* refuse("missing_game", "This game is no longer on this computer.");
    const root = input.checkout ?? project.workspaceRoot;
    if (!(yield* attempt(() => Files.isFolder(root))))
      return yield* refuse("missing_game", "The game folder is unavailable.");
    const checkout = root !== project.workspaceRoot;
    const source = Files.sourceKey(hereId, project.id, checkout ? root : "");
    return {
      project,
      root,
      checkout,
      source,
      record: path.join(state, "sent", `${source}-${Files.sourceKey(input.environmentId)}.json`),
    };
  });

  const connect = Effect.fn("GameSync.connect")(function* (environmentId: EnvironmentId) {
    const peer = yield* links
      .resolve(environmentId)
      .pipe(
        Effect.mapError((error) =>
          error.reason === "unreachable"
            ? refuse(
                "offline",
                "That computer is offline. Open Glitchless Build there, then try again.",
              )
            : error.reason === "incompatible"
              ? refuse("update_needed", "Update Glitchless Build on the other computer.")
              : refuse("not_linked", "Connect that computer again in Studio."),
        ),
      );
    if (peer.capabilities.gameSync !== true)
      return yield* refuse("update_needed", `Update Glitchless Build on ${peer.link.label}.`);
    if (peer.link.access !== "full-access")
      return yield* refuse(
        "access",
        `${peer.link.label} does not let this computer change files there. Connect it again in Studio.`,
      );
    return peer;
  });
  type Peer = Effect.Success<ReturnType<typeof connect>>;

  const answered = Effect.fn("GameSync.answered")(function* (
    peer: Peer,
    response: HttpClientResponse.HttpClientResponse,
  ) {
    if (response.status === 200) return response;
    const refusal = yield* response.json.pipe(
      Effect.map(decodeRefusal),
      Effect.orElseSucceed(() => Option.none<GameSyncError>()),
    );
    if (Option.isSome(refusal)) return yield* refusal.value;
    yield* Effect.logWarning("A linked computer refused a game copy", {
      computer: peer.link.label,
      status: response.status,
    });
    return yield* response.status === 404
      ? refuse("update_needed", `Update Glitchless Build on ${peer.link.label}.`)
      : response.status === 401 || response.status === 403
        ? refuse("access", `${peer.link.label} refused. Connect it again in Studio.`)
        : refuse("failed", `${peer.link.label} could not finish the copy. Try again.`);
  });
  const lost = (peer: Peer) =>
    refuse("offline", `Lost the connection to ${peer.link.label}. Try again to carry on.`);

  const post = (peer: Peer, route: string) =>
    HttpClientRequest.post(`${peer.url}${route}`).pipe(
      HttpClientRequest.setHeaders({ authorization: `Bearer ${peer.token}` }),
    );
  const ask = <A, I>(peer: Peer, route: string, body: unknown, schema: Schema.Codec<A, I>) =>
    post(peer, route).pipe(
      HttpClientRequest.bodyJsonUnsafe(body),
      httpClient.execute,
      Effect.mapError(() => lost(peer)),
      Effect.flatMap((response) => answered(peer, response)),
      Effect.flatMap((response) => response.json.pipe(Effect.mapError(() => lost(peer)))),
      Effect.flatMap((json) =>
        Schema.decodeUnknownEffect(schema)(json).pipe(
          Effect.mapError(() =>
            refuse("update_needed", `Update Glitchless Build on ${peer.link.label}.`),
          ),
        ),
      ),
      Effect.timeoutOrElse({ duration: ANSWER_TIMEOUT, orElse: () => Effect.fail(lost(peer)) }),
    );

  const readSent = Effect.fn("GameSync.readSent")(function* (file: string) {
    const text = yield* attempt(() => Files.readState(file));
    if (text === undefined) return undefined;
    // Without a readable record nothing is known to be agreed, which only ever keeps more files.
    return yield* sentJson.decode(text).pipe(Effect.orElseSucceed(() => undefined));
  });
  const saveSent = Effect.fn("GameSync.saveSent")(function* (file: string, copy: SentCopy) {
    const text = yield* sentJson.encode(copy).pipe(Effect.orDie);
    yield* attempt(() => Files.writeState(file, text));
  });

  type OnProgress = (progress: GameSyncProgress) => Effect.Effect<void>;
  const silent: OnProgress = () => Effect.void;
  const counter = (onProgress: OnProgress, files: number, bytes: number) => {
    let done = 0;
    let moved = 0;
    let last = 0;
    const tell = Effect.suspend(() =>
      onProgress({
        type: "copying",
        files: done,
        totalFiles: files,
        bytes: Math.min(moved, bytes),
        totalBytes: bytes,
      }),
    );
    return {
      add: (count: number) => {
        moved += count;
      },
      batch: (count: number) =>
        Effect.sync(() => {
          done += count;
        }).pipe(Effect.andThen(tell)),
      /** Reports while a batch runs: one file can be gigabytes. */
      during: <A, E, R>(run: Effect.Effect<A, E, R>) =>
        run.pipe(
          Effect.raceFirst(
            Effect.suspend(() => {
              if (moved === last) return Effect.void;
              last = moved;
              return tell;
            }).pipe(Effect.delay(PROGRESS_INTERVAL_MS), Effect.forever),
          ),
        ),
      tell,
    };
  };

  /** A file edited mid-copy fails its hash check; a fresh scan usually settles it. */
  const retryChanged = <A, R>(run: Effect.Effect<A, GameSyncError, R>) =>
    run.pipe(Effect.retry({ times: 2, while: (error) => error.reason === "changed" }));

  const sendWith = Effect.fn("GameSync.send")(function* (
    input: CopyInput,
    onProgress: OnProgress = silent,
  ) {
    const game = yield* gameOf(input);
    return yield* Effect.gen(function* () {
      yield* onProgress({ type: "checking" });
      const peer = yield* connect(input.environmentId);
      const before = yield* readSent(game.record);
      const base = new Map(before?.files.map((file) => [file.path, file]));
      const { files, skipped } = yield* attempt((signal) =>
        Files.scanGame(game.root, cacheFor(game.root), { signal }),
      );
      const direction = yield* directionOf(game.project.id);
      const plan = yield* ask(
        peer,
        GAME_SYNC_PLAN_ROUTE,
        {
          source: game.source,
          title: game.project.title.slice(0, 200),
          files: Array.from(files.values(), (file) => {
            const agreed = base.get(file.path)?.hash;
            return agreed === undefined ? file : { ...file, base: agreed };
          }),
          removed: Array.from(base.values()).flatMap((file) =>
            files.has(file.path) ? [] : [{ path: file.path, base: file.hash }],
          ),
          ...(direction === undefined ? {} : { direction }),
        } satisfies GameSyncPlanRequest,
        GameSyncPlan,
      );
      const byHash = new Map(Array.from(files.values(), (file) => [file.hash, file]));
      const wanted = plan.missing.flatMap((hash) => byHash.get(hash) ?? []);
      const count = counter(onProgress, wanted.length, sizeOf(wanted));
      yield* count.tell;
      yield* count.during(
        Effect.forEach(
          batches(wanted),
          (batch) =>
            post(peer, `${GAME_SYNC_BLOB_ROUTE}?sync=${encodeURIComponent(plan.syncId)}`).pipe(
              HttpClientRequest.bodyStream(
                Stream.fromAsyncIterable(
                  Files.packContents(
                    batch.map((file) => ({ ...file, from: path.join(game.root, file.path) })),
                  ),
                  (cause) => cause,
                ).pipe(Stream.tap((chunk) => Effect.sync(() => count.add(chunk.byteLength)))),
                { contentType: "application/octet-stream" },
              ),
              httpClient.execute,
              Effect.mapError(() => lost(peer)),
              Effect.flatMap((response) => answered(peer, response)),
              Effect.timeoutOrElse({
                duration: batchTimeout(sizeOf(batch)),
                orElse: () => Effect.fail(lost(peer)),
              }),
              Effect.andThen(count.batch(batch.length)),
            ),
          { concurrency: TRANSFERS, discard: true },
        ),
      );
      const committed = yield* ask(
        peer,
        GAME_SYNC_COMMIT_ROUTE,
        { syncId: plan.syncId } satisfies typeof GameSyncCommitRequest.Type,
        GameSyncCommitted,
      );
      const kept = new Set(committed.kept);
      yield* saveSent(game.record, {
        projectId: game.project.id,
        environmentId: input.environmentId,
        remoteProjectId: committed.projectId,
        ...(game.checkout ? { checkout: true } : {}),
        syncedAt: DateTime.formatIso(yield* DateTime.now),
        // A file kept there is still unresolved: what both last agreed on stays as it was.
        files: Array.from(files.values()).flatMap((file) =>
          kept.has(file.path) ? (base.get(file.path) ?? []) : file,
        ),
      });
      return {
        remoteProjectId: committed.projectId,
        changed: wanted.length,
        conflicts: committed.kept,
        ...(skipped > 0 ? { skipped } : {}),
      } satisfies GameSyncResult;
    }).pipe(retryChanged, alone(game.source));
  });

  const bringWith = Effect.fn("GameSync.bring")(function* (
    input: CopyInput & { readonly only?: string | undefined },
    onProgress: OnProgress = silent,
  ) {
    const game = yield* gameOf(input);
    return yield* Effect.gen(function* () {
      yield* onProgress({ type: "checking" });
      const peer = yield* connect(input.environmentId);
      const before = yield* readSent(game.record);
      if (!before)
        return yield* refuse("missing_game", `This game was not copied to ${peer.link.label} yet.`);
      const inScope = (file: string) =>
        input.only === undefined || file.startsWith(`${input.only}/`);
      const remote = yield* ask(
        peer,
        GAME_SYNC_MANIFEST_ROUTE,
        {
          source: game.source,
          ...(input.only === undefined ? {} : { only: input.only }),
        } satisfies typeof GameSyncManifestRequest.Type,
        GameSyncManifest,
      );
      const theirs = new Map(
        remote.files.flatMap((file) =>
          Files.acceptsPath(file.path) && inScope(file.path) ? [[file.path, file] as const] : [],
        ),
      );
      const base = new Map(
        before.files.flatMap((file) => (inScope(file.path) ? [[file.path, file] as const] : [])),
      );
      // An emptied copy is a lost disk or a cleared folder, never a wish to delete this game.
      if (theirs.size === 0 && base.size > 0)
        return yield* refuse("missing_game", `${peer.link.label} no longer has this game's files.`);
      const cache = cacheFor(game.root);
      const { files: current } = yield* attempt((signal) =>
        Files.scanGame(game.root, cache, { only: input.only, signal }),
      );
      const offered: GameSyncOffer[] = Array.from(theirs.values(), (file) => {
        const agreed = base.get(file.path)?.hash;
        return agreed === undefined ? file : { ...file, base: agreed };
      });
      const changes = Files.planChanges(
        current,
        offered,
        Array.from(base.values()).flatMap((file) =>
          theirs.has(file.path) ? [] : [{ path: file.path, base: file.hash }],
        ),
      );
      const incoming = [...changes.write, ...changes.conflicts];
      const missing = yield* attempt(() => Files.missingContents(game.root, current, incoming));
      const byHash = new Map(incoming.map((file) => [file.hash, file]));
      const wanted = Array.from(missing.keys()).flatMap((hash) => byHash.get(hash) ?? []);
      const count = counter(onProgress, wanted.length, sizeOf(wanted));
      yield* count.tell;
      yield* count.during(
        Effect.forEach(
          batches(wanted),
          (batch) =>
            Effect.gen(function* () {
              const response = yield* post(peer, GAME_SYNC_FILE_ROUTE).pipe(
                HttpClientRequest.bodyJsonUnsafe({
                  source: game.source,
                  files: batch.map(({ path, size, hash }) => ({ path, size, hash })),
                } satisfies typeof GameSyncFilesRequest.Type),
                HttpClient.withScope(httpClient).execute,
                Effect.mapError(() => lost(peer)),
                Effect.flatMap((response) => answered(peer, response)),
              );
              yield* attempt(() =>
                Files.unpackContents(
                  game.root,
                  Stream.toAsyncIterable(response.stream),
                  missing,
                  count.add,
                ),
              );
            }).pipe(
              Effect.scoped,
              Effect.timeoutOrElse({
                duration: batchTimeout(sizeOf(batch)),
                orElse: () => Effect.fail(lost(peer)),
              }),
              Effect.andThen(count.batch(batch.length)),
            ),
          { concurrency: TRANSFERS, discard: true },
        ),
      );
      const now = DateTime.formatIso(yield* DateTime.now);
      const aside = `${Files.SET_ASIDE}/${now.slice(0, 19).replace(/[^0-9T]/g, "-")}`;
      const { late } = yield* attempt(() =>
        Files.applyChanges(game.root, current, changes, cache, { aside }),
      );
      const conflicts = [...changes.conflicts, ...late].map((file) => file.path);
      yield* saveSent(game.record, {
        ...before,
        remoteProjectId: remote.projectId,
        syncedAt: now,
        // Their version was handed over, set aside or not, so from here this side's edits win.
        files: [...before.files.filter((file) => !inScope(file.path)), ...theirs.values()],
      });
      yield* attempt(() => Files.clearStage(game.root));
      return {
        remoteProjectId: remote.projectId,
        changed: changes.write.length - late.length + changes.remove.length,
        conflicts,
        ...(conflicts.length + changes.remove.length > 0 ? { conflictFolder: aside } : {}),
        ...(remote.skipped ? { skipped: remote.skipped } : {}),
      } satisfies GameSyncResult;
    }).pipe(retryChanged, alone(game.source));
  });

  /** The game's direction without its chat history, which stays here. */
  const directionOf = (projectId: ProjectId) =>
    settings.getSettings.pipe(
      Effect.map((current): GameDirection | undefined => {
        const saved = current.projectSettingsOverrides[projectId]?.gameDirection;
        if (!saved) return undefined;
        const { rounds: _rounds, historian: _historian, ...direction } = saved;
        return direction;
      }),
      Effect.orElseSucceed(() => undefined),
    );

  const start: GameSync["Service"]["start"] = Effect.fn("GameSync.start")(function* (input) {
    const key = `${input.projectId}:${input.environmentId}`;
    const about = {
      projectId: input.projectId,
      environmentId: input.environmentId,
      direction: input.direction,
    };
    const active = (yield* SubscriptionRef.get(running)).get(key)?.progress.type;
    if (active === "checking" || active === "copying")
      return yield* refuse("busy", "This game is already being copied.");
    yield* report(key, { ...about, progress: { type: "checking" } });
    const onProgress: OnProgress = (progress) => report(key, { ...about, progress });
    yield* (
      input.direction === "send" ? sendWith(input, onProgress) : bringWith(input, onProgress)
    ).pipe(
      Effect.flatMap((result) => onProgress({ type: "done", ...result })),
      Effect.catch((error) =>
        report(key, {
          ...about,
          progress: { type: "failed", reason: error.reason, message: error.message },
        }),
      ),
      Effect.catchCause((cause) =>
        Effect.logError("A game copy failed", { cause }).pipe(
          Effect.andThen(
            report(key, {
              ...about,
              progress: {
                type: "failed",
                reason: "failed",
                message: "The copy stopped. Try again.",
              },
            }),
          ),
        ),
      ),
      Effect.forkIn(scope),
    );
  });

  const copiesOf = Effect.fn("GameSync.copiesOf")(function* (projectId: ProjectId) {
    const known = yield* links.names.pipe(Effect.orElseSucceed(() => []));
    const source = Files.sourceKey(hereId, projectId, "");
    const copies = yield* Effect.forEach(known, ({ environmentId }) =>
      readSent(path.join(state, "sent", `${source}-${Files.sourceKey(environmentId)}.json`)).pipe(
        Effect.map((copy) =>
          copy
            ? [{ environmentId, remoteProjectId: copy.remoteProjectId, syncedAt: copy.syncedAt }]
            : [],
        ),
        Effect.orElseSucceed(() => []),
      ),
    );
    return copies.flat();
  });

  const computers: GameSync["Service"]["computers"] = (projectId) =>
    SubscriptionRef.changes(running).pipe(
      Stream.map((syncs) =>
        Array.from(syncs.values()).flatMap(({ projectId: owner, ...sync }) =>
          owner === projectId ? [sync] : [],
        ),
      ),
      Stream.changesWith(
        (a, b) => a.length === b.length && a.every((sync, i) => sync.progress === b[i]!.progress),
      ),
      // The record is read again only when a copy ends: it lists every file of the game.
      Stream.mapAccumEffect(
        () => ({ copies: undefined as GameComputers["copies"] | undefined, moving: false }),
        (last, syncs) =>
          Effect.gen(function* () {
            const moving = syncs.some(
              ({ progress }) => progress.type === "checking" || progress.type === "copying",
            );
            const copies =
              last.copies === undefined || last.moving !== moving || !moving
                ? yield* copiesOf(projectId)
                : last.copies;
            return [{ copies, moving }, [{ copies, syncs }]] as const;
          }),
      ),
    );

  interface Open {
    readonly source: string;
    readonly root: string;
    readonly received: ReceivedCopy;
    readonly title: string;
    readonly direction: GameDirection | undefined;
    readonly current: ReadonlyMap<string, GameSyncFile>;
    readonly changes: Files.GameChanges;
    readonly missing: ReadonlyMap<string, number>;
  }
  const open = new Map<string, Open>();
  const receivedFile = (source: string) => path.join(state, "received", `${source}.json`);

  const readReceived = Effect.fn("GameSync.readReceived")(function* (source: string) {
    const text = yield* attempt(() => Files.readState(receivedFile(source)));
    const copy =
      text === undefined
        ? undefined
        : yield* receivedJson.decode(text).pipe(Effect.orElseSucceed(() => undefined));
    if (!copy || !(yield* attempt(() => Files.isFolder(copy.folder)))) return undefined;
    if (copy.projectId === undefined) return copy;
    const project = yield* projects.getById(copy.projectId).pipe(
      Effect.map(Option.getOrUndefined),
      Effect.orElseSucceed(() => undefined),
    );
    // Removed from this computer on purpose: the next copy starts a new folder.
    return project && project.deletedAt === null && project.workspaceRoot === copy.folder
      ? copy
      : undefined;
  });
  const saveReceived = Effect.fn("GameSync.saveReceived")(function* (
    source: string,
    copy: ReceivedCopy,
  ) {
    const text = yield* receivedJson.encode(copy).pipe(Effect.orDie);
    yield* attempt(() => Files.writeState(receivedFile(source), text));
  });

  const plan: GameSync["Service"]["receive"]["plan"] = Effect.fn("GameSync.plan")((request) =>
    Effect.gen(function* () {
      if (request.files.some((file) => !Files.acceptsPath(file.path) || !isHash(file.hash)))
        return yield* refuse("failed", "The game has a file name this computer cannot hold.");
      let received = yield* readReceived(request.source);
      if (!received) {
        const folder = yield* attempt(() =>
          Files.claimFolder(folders.namedProjectsRoot, newProjectFolderName(request.title)),
        );
        received = { folder };
        yield* saveReceived(request.source, received);
      }
      const root = received.folder;
      const { files: current } = yield* attempt((signal) =>
        Files.scanGame(root, cacheFor(root), { signal }),
      );
      // Until a first copy arrived whole, a missing file is one that never came.
      const settled = received.projectId !== undefined;
      const changes = Files.planChanges(
        current,
        settled
          ? request.files
          : request.files.map(({ base: _base, ...file }): GameSyncOffer => file),
        settled ? request.removed.filter((file) => Files.acceptsPath(file.path)) : [],
      );
      const missing = yield* attempt(() => Files.missingContents(root, current, changes.write));
      for (const [id, other] of open) if (other.source === request.source) open.delete(id);
      const syncId = yield* random.uuidV4().pipe(Effect.orDie);
      open.set(syncId, {
        source: request.source,
        root,
        received,
        title: request.title,
        direction: request.direction,
        current,
        changes,
        missing,
      });
      return { syncId, missing: Array.from(missing.keys()) };
    }).pipe(alone(`in:${request.source}`)),
  );

  const opened = (syncId: string) =>
    Effect.suspend(() => {
      const sync = open.get(syncId);
      // Restarted, or a newer copy took over: starting again resumes from what arrived.
      return sync
        ? Effect.succeed(sync)
        : Effect.fail(refuse("changed", "The copy was interrupted. Try again."));
    });

  const store: GameSync["Service"]["receive"]["store"] = (syncId, body) =>
    opened(syncId).pipe(
      Effect.flatMap((sync) => attempt(() => Files.unpackContents(sync.root, body, sync.missing))),
    );

  /** Local history for the copy, so version checks and worktrees work there as for any game. */
  const startHistory = Effect.fn("GameSync.startHistory")(
    function* (cwd: string) {
      const run = (args: string[]) =>
        git.execute({ operation: "GameSync.history", cwd, args, timeoutMs: 30_000 });
      yield* run(["init", "--initial-branch=main"]);
      yield* run([
        "-c",
        "user.name=Glitchless Build",
        "-c",
        "user.email=build@glitchless.invalid",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "--allow-empty",
        "--no-verify",
        "--message",
        "Copied from another computer",
      ]);
    },
    Effect.ignoreCause({ log: true }),
  );

  const commit: GameSync["Service"]["receive"]["commit"] = Effect.fn("GameSync.commit")(function* ({
    syncId,
  }) {
    const sync = yield* opened(syncId);
    return yield* Effect.gen(function* () {
      const { late } = yield* attempt(() =>
        Files.applyChanges(sync.root, sync.current, sync.changes, cacheFor(sync.root)),
      );
      open.delete(syncId);
      let projectId = sync.received.projectId;
      if (projectId === undefined) {
        yield* startHistory(sync.root);
        const id = ProjectId.make(yield* random.uuidV4().pipe(Effect.orDie));
        yield* projects
          .create({
            commandId: CommandId.make(`game-sync:${id}`),
            projectId: id,
            title: sync.title,
            workspaceRoot: sync.root,
          })
          .pipe(
            Effect.mapError(() => refuse("failed", "The other computer could not add the game.")),
          );
        projectId = id;
        yield* saveReceived(sync.source, { ...sync.received, projectId });
      }
      if (sync.direction !== undefined)
        yield* settings
          .copyGameDirection(projectId, sync.direction)
          .pipe(Effect.ignoreCause({ log: true }));
      yield* attempt(() => Files.clearStage(sync.root));
      return {
        projectId,
        kept: [...sync.changes.conflicts, ...late].map((file) => file.path),
      };
    }).pipe(alone(`in:${sync.source}`));
  });

  const copyHere = Effect.fn("GameSync.copyHere")(function* (source: string) {
    const received = yield* readReceived(source);
    if (received?.projectId === undefined)
      return yield* refuse("missing_game", "The other computer no longer has this game.");
    return { root: received.folder, projectId: received.projectId };
  });

  const manifest: GameSync["Service"]["receive"]["manifest"] = Effect.fn("GameSync.manifest")(
    function* (request) {
      const copy = yield* copyHere(request.source);
      if (request.only !== undefined && !Files.acceptsPath(request.only))
        return yield* refuse("failed", "That folder is not part of the game.");
      const { files, skipped } = yield* attempt((signal) =>
        Files.scanGame(copy.root, cacheFor(copy.root), { only: request.only, signal }),
      );
      return {
        projectId: copy.projectId,
        files: Array.from(files.values()),
        ...(skipped > 0 ? { skipped } : {}),
      };
    },
  );

  const contents: GameSync["Service"]["receive"]["contents"] = Effect.fn("GameSync.contents")(
    function* (request) {
      const copy = yield* copyHere(request.source);
      if (request.files.some((file) => !Files.acceptsPath(file.path)))
        return yield* refuse("failed", "That file is not part of the game.");
      const files = yield* attempt(() =>
        Promise.all(
          request.files.map(async (file) => ({
            ...file,
            from: await Files.readablePath(copy.root, file.path),
          })),
        ),
      );
      return Files.packContents(files);
    },
  );

  return GameSync.of({
    send: sendWith,
    bring: bringWith,
    start,
    computers,
    receive: { plan, store, commit, manifest, contents },
  });
});

export const layer = Layer.effect(GameSync, make);
