import {
  GAME_SYNC_BLOB_ROUTE,
  GAME_SYNC_COMMIT_ROUTE,
  GAME_SYNC_FILE_ROUTE,
  GAME_SYNC_MANIFEST_ROUTE,
  GAME_SYNC_PLAN_ROUTE,
  GameSyncCommitRequest,
  GameSyncError,
  GameSyncFilesRequest,
  GameSyncManifestRequest,
  GameSyncPlanRequest,
} from "@t3tools/contracts";
import * as NodeHttpServerRequest from "@effect/platform-node/NodeHttpServerRequest";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { allowLongUpload } from "../httpResponseErrorGuard.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GameSync from "./GameSync.ts";

/** A quarter of a million files, listed. */
const MAX_LIST_BYTES = 96 * 1024 * 1024;
/** `no-transform` keeps compression away from packed art and builds, which only slows them. */
const HEADERS = { "cache-control": "no-store, no-transform" };

const encodeError = Schema.encodeSync(GameSyncError);
const refusal = (status: number, error: GameSyncError) =>
  HttpServerResponse.jsonUnsafe(encodeError(error), { status, headers: HEADERS });

/**
 * Admits a full-access link and nothing else: no browser, no agent's own credential. Such a link
 * already runs commands here as this user, so writing a game's files gives it nothing more.
 */
const admitted = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const denied = new GameSyncError({
    reason: "access",
    message: "That computer does not accept games from this one. Connect it again in Studio.",
  });
  if (request.headers.origin !== undefined) return yield* denied;
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const { managedPolicy } = yield* ServerSettings.ServerSettingsService;
  const client = yield* auth.authenticateMcpClient(request).pipe(Effect.mapError(() => denied));
  const ceiling = managedPolicy?.limits?.maxRuntimeMode;
  if (
    !client.peerLink ||
    client.access !== "full-access" ||
    managedPolicy?.limits?.linkedEnvironments === false ||
    (ceiling !== undefined && ceiling !== "full-access")
  )
    return yield* denied;
  return request;
});

const answer = <R>(run: Effect.Effect<HttpServerResponse.HttpServerResponse, GameSyncError, R>) =>
  run.pipe(
    Effect.catch((error) => Effect.succeed(refusal(error.reason === "access" ? 403 : 409, error))),
  );

const body = <A, I>(request: HttpServerRequest.HttpServerRequest, schema: Schema.Codec<A, I>) =>
  request.json.pipe(
    Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(MAX_LIST_BYTES)),
    Effect.flatMap(Schema.decodeUnknownEffect(schema)),
    Effect.tapError((cause) => Effect.logWarning("Unreadable game copy request", { cause })),
    Effect.mapError(
      () =>
        new GameSyncError({ reason: "failed", message: "The copy request was not understood." }),
    ),
  );

const jsonRoute = <A, I, B>(
  route: `/${string}`,
  schema: Schema.Codec<A, I>,
  handle: (input: A) => Effect.Effect<B, GameSyncError>,
) =>
  HttpRouter.add(
    "POST",
    route,
    answer(
      Effect.gen(function* () {
        const request = yield* admitted;
        const result = yield* handle(yield* body(request, schema));
        return HttpServerResponse.jsonUnsafe(result, { headers: HEADERS });
      }),
    ),
  );

type Receive = GameSync.GameSync["Service"]["receive"];

const blobRoute = (receive: Receive) =>
  HttpRouter.add(
    "POST",
    GAME_SYNC_BLOB_ROUTE,
    answer(
      Effect.gen(function* () {
        const request = yield* admitted;
        const syncId = new URLSearchParams(request.url.split("?", 2)[1] ?? "").get("sync") ?? "";
        // One packaged map can outlast the server's usual request time.
        allowLongUpload(NodeHttpServerRequest.toIncomingMessage(request));
        yield* receive.store(syncId, Stream.toAsyncIterable(request.stream));
        return HttpServerResponse.jsonUnsafe({}, { headers: HEADERS });
      }),
    ),
  );

const fileRoute = (receive: Receive) =>
  HttpRouter.add(
    "POST",
    GAME_SYNC_FILE_ROUTE,
    answer(
      Effect.gen(function* () {
        const request = yield* admitted;
        const packed = yield* receive.contents(yield* body(request, GameSyncFilesRequest));
        return HttpServerResponse.stream(
          Stream.fromAsyncIterable(packed, (cause) => cause),
          { contentType: "application/octet-stream", headers: HEADERS },
        );
      }),
    ),
  );

/**
 * What a computer serves of its games to the computers linked to it. The service is read as the
 * routes are built, so a server that leaves it out fails to start instead of failing each copy.
 */
export const layer = Layer.unwrap(
  Effect.map(GameSync.GameSync, ({ receive }) =>
    Layer.mergeAll(
      jsonRoute(GAME_SYNC_PLAN_ROUTE, GameSyncPlanRequest, receive.plan),
      blobRoute(receive),
      jsonRoute(GAME_SYNC_COMMIT_ROUTE, GameSyncCommitRequest, receive.commit),
      jsonRoute(GAME_SYNC_MANIFEST_ROUTE, GameSyncManifestRequest, receive.manifest),
      fileRoute(receive),
    ),
  ),
);
