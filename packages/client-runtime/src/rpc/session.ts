import { msg } from "gt-i18n";
import { translatableDetail } from "../errors/translatable.ts";
import {
  type EnvironmentId,
  applyServerProviderCheckStamps,
  applyServerProviderDeltas,
  applyUsageLimitSourceCheckStamps,
  gameRecordDigest,
  gameRecordsOf,
  SERVER_SETTINGS_DEFAULTS_DIGEST,
  type GameRecords,
  type ServerConfig,
  type ServerConfigStreamEvent,
  type ServerProvider,
  type ServerSettings,
  type UsageLimitSourceSnapshot,
  WsSubscribeServerConfigRpc,
  WS_METHODS,
} from "@t3tools/contracts";
import { KEYBINDINGS_DEFAULTS_DIGEST } from "@t3tools/shared/keybindings";
import {
  DEFAULT_SOCKET_ACK_WINDOW,
  joinSocketFrameParts,
  SOCKET_ACK_WINDOW_QUERY_PARAM,
  SOCKET_BYTE_WINDOWED_STREAMS,
  SOCKET_FRAME_PARTS_QUERY_PARAM,
} from "@t3tools/shared/socketFrameParts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type * as Rpc from "effect/rpc/Rpc";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcClientError from "effect/rpc/RpcClientError";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";

import { makeWsRpcProtocolClient, PING_TIMEOUT, type WsRpcProtocolClient } from "./protocol.ts";
import { NETWORK_BLOCKING_HINT, UNRESPONSIVE_HOST_HINT } from "../errors/network.ts";
import type {
  ConnectionAttemptError,
  ConnectionTarget,
  ConnectionTransientError,
  PreparedConnection,
} from "../connection/model.ts";
import {
  ConnectionBlockedError,
  ConnectionTransientError as ConnectionTransientErrorClass,
} from "../connection/model.ts";
import {
  applyServerConfigProjection,
  expandServerConfigStreamEvent,
  type ServerConfigProjection,
  withoutEnvironmentThemes,
} from "../state/serverConfigProjection.ts";
import { environmentMismatchError } from "../connection/errors.ts";
import { recordServerClock } from "../clock.ts";
import * as Persistence from "../platform/persistence.ts";

const SOCKET_OPEN_TIMEOUT = "15 seconds";
// Storage has as long as the socket takes to open, plus this. A slow link leaves it plenty of time,
// and on a fast one the records are quicker to send again than to wait for.
const HELD_GAME_RECORDS_GRACE = "100 millis";
// Longer than a 400 kbit/s, 300 ms link takes to send 22 games' settings (6 seconds), which can be
// queued ahead of a saved change, so only a change that is not coming runs into it.
const SAVED_SETTINGS_TIMEOUT = "8 seconds";
const DEFAULT_PING_INTERVAL = Duration.seconds(5);
const CLIENT_PING_FRAME = '{"_tag":"Ping"}';

const minBigInt = (a: bigint, b: bigint) => (a < b ? a : b);
const maxBigInt = (a: bigint, b: bigint) => (a > b ? a : b);

function resolveAckWindow(advertised: number | undefined): number {
  if (advertised === undefined) return 1;
  return Math.max(1, Math.min(Math.floor(advertised), DEFAULT_SOCKET_ACK_WINDOW));
}

function withIdleOnlyClientPings(
  socket: Socket.Socket,
  clock: Clock.Clock,
  options: {
    readonly pingInterval: Duration.Duration;
    readonly pingTimeout: Duration.Duration;
    readonly onPingTimeout: () => void;
  },
): Socket.Socket {
  const intervalMillis = Duration.toMillis(options.pingInterval);
  const timeoutMillis = Duration.toMillis(options.pingTimeout);
  if (!Number.isFinite(intervalMillis) || intervalMillis <= 0 || !Number.isFinite(timeoutMillis)) {
    return socket;
  }
  const intervalNanos = Duration.toNanosUnsafe(options.pingInterval);
  const timeoutNanos = Duration.toNanosUnsafe(options.pingTimeout);
  const probeReplyWindowNanos = minBigInt(intervalNanos, timeoutNanos);
  return Socket.make({
    reader: Effect.gen(function* () {
      const reader = yield* socket.reader;
      const writer = yield* socket.writer;
      const timedOut = yield* Deferred.make<never, Socket.SocketError>();
      let lastInboundNanos = clock.monotonicTimeNanosUnsafe();
      let firstPingSentNanos: bigint | undefined;
      let lastPingSentNanos: bigint | undefined;

      // Only arm ping timeout once a Ping frame is actually sent, so suppressed
      // ticks or background-tab timer throttling never time out an unprobed socket.
      const pingLoop = Effect.gen(function* () {
        for (;;) {
          const now = clock.monotonicTimeNanosUnsafe();
          if (firstPingSentNanos !== undefined) {
            const timeoutAt = maxBigInt(
              lastInboundNanos + timeoutNanos,
              firstPingSentNanos + probeReplyWindowNanos,
            );
            if (now >= timeoutAt) {
              yield* Deferred.fail(
                timedOut,
                new Socket.SocketError({
                  reason: new Socket.SocketReadError({
                    cause: new Error("ping timeout"),
                  }),
                }),
              );
              return;
            }
            const nextPingAt = (lastPingSentNanos ?? firstPingSentNanos) + intervalNanos;
            if (now >= nextPingAt) {
              lastPingSentNanos = now;
              yield* writer.write(CLIENT_PING_FRAME).pipe(Effect.ignore);
              continue;
            }
            yield* Effect.sleep(Duration.nanos(minBigInt(timeoutAt, nextPingAt) - now));
            continue;
          }

          const nextPingAt = lastInboundNanos + intervalNanos;
          if (now < nextPingAt) {
            yield* Effect.sleep(Duration.nanos(nextPingAt - now));
            continue;
          }
          firstPingSentNanos = now;
          lastPingSentNanos = now;
          yield* writer.write(CLIENT_PING_FRAME).pipe(Effect.ignore);
        }
      });

      yield* Effect.forkScoped(pingLoop);

      return {
        upgrade: reader.upgrade,
        pull: Effect.raceFirst(
          Effect.tap(reader.pull, () =>
            Effect.sync(() => {
              lastInboundNanos = clock.monotonicTimeNanosUnsafe();
              firstPingSentNanos = undefined;
              lastPingSentNanos = undefined;
            }),
          ),
          Deferred.await(timedOut).pipe(Effect.tapError(() => Effect.sync(options.onPingTimeout))),
        ),
      };
    }),
    writer: socket.writer,
  });
}

export interface RpcSession {
  readonly client: WsRpcProtocolClient;
  readonly initialConfig: Effect.Effect<ServerConfig, ConnectionAttemptError>;
  readonly subscribeServerConfig: (
    input?: ServerConfigSubscriptionInput,
  ) => ServerConfigSubscription;
  readonly ready: Effect.Effect<void, ConnectionAttemptError>;
  readonly probe: Effect.Effect<void, ConnectionAttemptError>;
  /** Frames received so far: proof the socket is alive that needs no reply. */
  readonly inboundFrames: Effect.Effect<number>;
  /** Whether a request went out after the last frame came in. */
  readonly awaitingReply: Effect.Effect<boolean>;
  readonly closed: Effect.Effect<never, ConnectionAttemptError>;
}

export interface RpcSessionOptions {
  readonly omitKeybindings?: boolean;
  readonly keybindingsOverridesOnly?: boolean;
  readonly sparseSettings?: boolean;
  readonly environmentThemes?: boolean | ((target: ConnectionTarget) => boolean);
  readonly usageLimitSources?: boolean;
  readonly hostPressure?: boolean;
  readonly usageLimitsCommand?: boolean;
  readonly providerCatalogsOnDemand?: boolean;
  readonly providerCatalogDigests?: boolean;
  readonly providerStatusDeltas?: boolean;
  readonly modelCapabilityProfiles?: boolean;
  readonly pingInterval?: Duration.Input;
  readonly onInitialConfig?: () => void;
}

export class RpcSessionFactory extends Context.Service<
  RpcSessionFactory,
  {
    readonly connect: (
      connection: PreparedConnection,
    ) => Effect.Effect<RpcSession, ConnectionAttemptError, Scope.Scope>;
  }
>()("@t3tools/client-runtime/rpc/session/RpcSessionFactory") {}

type InitialConfigError = Effect.Error<
  ReturnType<WsRpcProtocolClient[typeof WS_METHODS.serverGetConfig]>
>;
type ProbeError = Effect.Error<ReturnType<WsRpcProtocolClient[typeof WS_METHODS.serverProbe]>>;
type ServerConfigSubscriptionError =
  | Rpc.ErrorExit<typeof WsSubscribeServerConfigRpc>
  | RpcClientError.RpcClientError;
type ServerConfigSubscription = Stream.Stream<
  ServerConfigStreamEvent,
  ServerConfigSubscriptionError
>;
type ServerConfigSubscriptionInput = Parameters<
  WsRpcProtocolClient[typeof WS_METHODS.subscribeServerConfig]
>[0];
type EnvironmentThemesUpdatedEvent = Extract<
  ServerConfigStreamEvent,
  { readonly type: "environmentThemesUpdated" }
>;
type UsageLimitSourcesUpdatedEvent = Extract<
  ServerConfigStreamEvent,
  { readonly type: "usageLimitSourcesUpdated" }
>;
type HostPressureUpdatedEvent = Extract<
  ServerConfigStreamEvent,
  { readonly type: "hostPressureUpdated" }
>;

interface ServerConfigReplayState {
  readonly projection: ServerConfigProjection;
  readonly revision: number;
  readonly themesEvent: EnvironmentThemesUpdatedEvent | undefined;
  readonly sourcesEvent: UsageLimitSourcesUpdatedEvent | undefined;
  readonly pressureEvent: HostPressureUpdatedEvent | undefined;
}

interface BufferedServerConfigEvent {
  readonly event: ServerConfigStreamEvent;
  readonly replay: ServerConfigReplayState;
  readonly revision: number;
}

function serverConfigReplayEvents(
  state: ServerConfigReplayState,
): ReadonlyArray<ServerConfigStreamEvent> {
  const snapshot = {
    version: 1 as const,
    type: "snapshot" as const,
    config: withoutEnvironmentThemes(state.projection.config),
  };
  return [
    snapshot,
    ...(state.themesEvent === undefined ? [] : [state.themesEvent]),
    ...(state.sourcesEvent === undefined ? [] : [state.sourcesEvent]),
    ...(state.pressureEvent === undefined ? [] : [state.pressureEvent]),
  ];
}

const isSocketErrorReason = Schema.is(Socket.SocketErrorReason);
const PING_TIMEOUT_DURATION = Duration.fromInputUnsafe(PING_TIMEOUT);
const PING_TIMEOUT_SECONDS = Duration.toSeconds(PING_TIMEOUT);

function mapSessionRpcError(
  error: InitialConfigError | ProbeError | ServerConfigSubscriptionError | ConnectionAttemptError,
  via: "relay" | "direct",
  socketFailure: () => ConnectionTransientError,
): ConnectionAttemptError {
  switch (error._tag) {
    case "ConnectionBlockedError":
    case "ConnectionTransientError":
      return error;
    case "EnvironmentAuthorizationError":
      return new ConnectionBlockedError({
        reason: "permission",
        detail: error.message,
        hop: "server",
        via,
      });
    case "KeybindingsConfigParseError":
    case "ServerSettingsError":
      return new ConnectionTransientErrorClass({
        reason: "remote-unavailable",
        detail: error.message,
        hop: "server",
        via,
      });
    case "RpcClientError":
      return isSocketErrorReason(error.reason)
        ? socketFailure()
        : new ConnectionTransientErrorClass({
            reason: "transport",
            detail: error.message,
            ...socketFailureLocation(via),
          });
  }
}

/** Over T3 Connect the relay already reached the host, so a socket that drops failed between this device and the tunnel. */
function socketFailureLocation(via: "relay" | "direct") {
  return { hop: via === "relay" ? "tunnel" : "server", via } as const;
}

/** @public */
export const make = Effect.fn("RpcSessionFactory.make")(function* (
  options: RpcSessionOptions = {},
) {
  const webSocketConstructor = yield* Socket.WebSocketConstructor;
  const cache = yield* Persistence.EnvironmentCacheStore;
  // A reconnect names the records from memory: they are newer than the cache and already decoded.
  const lastSettings = new Map<EnvironmentId, ServerSettings>();
  const keybindingsOverridesOnly =
    options.omitKeybindings !== true && options.keybindingsOverridesOnly === true;
  const serverConfigInputFor = (target: ConnectionTarget): ServerConfigSubscriptionInput => {
    const environmentThemes =
      typeof options.environmentThemes === "function"
        ? options.environmentThemes(target)
        : options.environmentThemes === true;
    return {
      ...(options.omitKeybindings === true ? { omitKeybindings: true } : {}),
      ...(keybindingsOverridesOnly ? { keybindingsOverridesOnly: true } : {}),
      ...(options.sparseSettings === true ? { sparseSettings: true } : {}),
      ...(environmentThemes ? { environmentThemes: true } : {}),
      ...(options.usageLimitSources === true ? { usageLimitSources: true } : {}),
      ...(options.hostPressure === true ? { hostPressure: true } : {}),
      ...(options.usageLimitsCommand === true ? { usageLimitsCommand: true } : {}),
      ...(options.providerCatalogsOnDemand === true ? { providerCatalogsOnDemand: true } : {}),
      ...(options.providerCatalogDigests === true ? { providerCatalogDigests: true } : {}),
      ...(options.providerStatusDeltas === true ? { providerStatusDeltas: true } : {}),
      ...(options.modelCapabilityProfiles === true ? { modelCapabilityProfiles: true } : {}),
    };
  };
  // Config state merges fetched snapshots, discovery deltas, and check-stamp deltas back in,
  // so no subscriber needs them broadcast. An explicit `false` opts a subscriber out.
  const withSessionConfigDefaults = (
    input: ServerConfigSubscriptionInput,
  ): ServerConfigSubscriptionInput => ({
    ...input,
    discoveryDeltas: input.discoveryDeltas ?? true,
    checkStampDeltas: input.checkStampDeltas ?? true,
  });
  const withWireSubscriptionDefaults = (input: ServerConfigSubscriptionInput) => ({
    ...input,
    workspaceSnapshotsOnDemand: true,
    ...(input.omitKeybindings !== true &&
    input.keybindingsOverridesOnly === true &&
    input.keybindingsDefaultsDigest === undefined
      ? { keybindingsDefaultsDigest: KEYBINDINGS_DEFAULTS_DIGEST }
      : {}),
    ...(input.sparseSettings === true && input.settingsDefaultsDigest === undefined
      ? { settingsDefaultsDigest: SERVER_SETTINGS_DEFAULTS_DIGEST }
      : {}),
    ...(input.sparseSettings === true && input.projectSettingsDeltas === undefined
      ? { projectSettingsDeltas: true }
      : {}),
  });
  const normalizedSubscriptionInput = (input: ServerConfigSubscriptionInput) =>
    withWireSubscriptionDefaults(withSessionConfigDefaults(input));
  const pingInterval =
    options.pingInterval === undefined
      ? DEFAULT_PING_INTERVAL
      : Duration.fromInputUnsafe(options.pingInterval);
  const withoutDeltaOptions = (
    input: ServerConfigSubscriptionInput,
  ): ServerConfigSubscriptionInput => {
    const { providerStatusDeltas: _deltas, checkStampDeltas: _checkStamps, ...rest } = input;
    return rest;
  };

  const connect = Effect.fnUntraced(function* (connection: PreparedConnection) {
    const serverConfigInput = serverConfigInputFor(connection.target);
    const sessionWireSubscriptionInput = normalizedSubscriptionInput(serverConfigInput);
    const via = connection.target._tag === "RelayConnectionTarget" ? "relay" : "direct";
    yield* Effect.annotateCurrentSpan({
      "connection.environment.id": connection.environmentId,
    });

    const connected = yield* Deferred.make<void>();
    // Read while the socket opens. The config subscription waits for it, to name what it holds.
    const lastKnown = lastSettings.get(connection.environmentId);
    const loadGameRecords =
      lastKnown !== undefined
        ? Effect.succeed(gameRecordsOf(lastKnown))
        : cache.loadServerConfig(connection.environmentId).pipe(
            Effect.map(
              Option.match({
                onNone: (): GameRecords => ({}),
                onSome: (config) => gameRecordsOf(config.settings),
              }),
            ),
            Effect.catchCause(() => Effect.succeed<GameRecords>({})),
            Effect.raceFirst(
              Deferred.await(connected).pipe(
                Effect.andThen(Effect.sleep(HELD_GAME_RECORDS_GRACE)),
                Effect.as<GameRecords>({}),
              ),
            ),
          );
    const cachedGameRecords = yield* (
      options.sparseSettings === true ? loadGameRecords : Effect.succeed<GameRecords>({})
    ).pipe(Effect.forkScoped({ startImmediately: true }));
    const disconnected = yield* Deferred.make<never, ConnectionTransientError>();
    let pingTimedOut = false;
    const socketFailure = () =>
      new ConnectionTransientErrorClass({
        reason: "transport",
        // The network hint only fits a socket that never opened. Once it
        // opened, the path worked, and a host that goes quiet is more
        // often overloaded or asleep than blocked.
        ...(!Deferred.isDoneUnsafe(connected)
          ? translatableDetail(
              msg`${{ host: connection.label }} could not establish a WebSocket connection.`,
              ...(via === "relay" ? [NETWORK_BLOCKING_HINT] : []),
            )
          : pingTimedOut
            ? translatableDetail(
                msg`${{ host: connection.label }} stopped responding for ${{ seconds: String(PING_TIMEOUT_SECONDS) }}s.`,
                UNRESPONSIVE_HOST_HINT,
              )
            : translatableDetail(msg`${{ host: connection.label }} disconnected.`)),
        ...socketFailureLocation(via),
      });
    const mapRpcError = (error: Parameters<typeof mapSessionRpcError>[0]) =>
      mapSessionRpcError(error, via, socketFailure);
    let effectiveAckWindow = resolveAckWindow(connection.descriptor?.capabilities.wsAckWindow);
    const byteWindowedRequests = new Set<string>();
    const ackedChunksByRequest = new Map<string, number>();
    const hooks = RpcClient.ConnectionHooks.of({
      onConnect: Deferred.succeed(connected, undefined).pipe(Effect.asVoid),
      onDisconnect: Effect.suspend(() => {
        byteWindowedRequests.clear();
        ackedChunksByRequest.clear();
        return Deferred.fail(disconnected, socketFailure());
      }).pipe(Effect.asVoid),
    });
    // The protocol never reopens its socket, so every frame counted here came
    // from this session's one socket.
    let inboundFrames = 0;
    let awaitingReply = false;
    const countingWebSocketConstructor: typeof webSocketConstructor = (url, options) => {
      const socket = webSocketConstructor(url, options);
      socket.addEventListener("message", () => {
        inboundFrames += 1;
        awaitingReply = false;
      });
      return socket;
    };
    const socketUrl = new URL(connection.socketUrl);
    socketUrl.searchParams.set(SOCKET_FRAME_PARTS_QUERY_PARAM, "1");
    socketUrl.searchParams.set(SOCKET_ACK_WINDOW_QUERY_PARAM, String(DEFAULT_SOCKET_ACK_WINDOW));
    const layerSocket = Layer.effect(
      Socket.Socket,
      Effect.gen(function* () {
        const clock = yield* Clock.Clock;
        const socket = joinSocketFrameParts(yield* Effect.service(Socket.Socket));
        return withIdleOnlyClientPings(socket, clock, {
          pingInterval,
          pingTimeout: PING_TIMEOUT_DURATION,
          onPingTimeout: () => {
            pingTimedOut = true;
          },
        });
      }),
    ).pipe(
      Layer.provide(
        Socket.layerWebSocket(socketUrl.toString(), {
          openTimeout: SOCKET_OPEN_TIMEOUT,
          ...(connection.socketHeaders ? { headers: connection.socketHeaders } : {}),
        }),
      ),
      Layer.provide(Layer.succeed(Socket.WebSocketConstructor, countingWebSocketConstructor)),
    );
    const layerProtocol = Layer.effect(
      RpcClient.Protocol,
      RpcClient.makeProtocolSocket({
        // Owned by withIdleOnlyClientPings so idle suppression never arms a stale timeout.
        pingInterval: Duration.infinity,
        pingTimeout: Duration.infinity,
        retryTransientErrors: false,
        retryPolicy: Schedule.recurs(0),
      }).pipe(
        // Teardown sends an interrupt per open stream, and a write to a closed
        // socket waits out the client's 1s interrupt timeout before reconnecting.
        // Requests still go through, so they fail with the protocol error.
        Effect.map((protocol) => ({
          ...protocol,
          run: (clientId, handle) =>
            protocol.run(clientId, (message) =>
              Effect.suspend(() => {
                if (message._tag === "Chunk") {
                  const id = String(message.requestId);
                  if (!byteWindowedRequests.has(id) && !ackedChunksByRequest.has(id)) {
                    ackedChunksByRequest.set(id, 0);
                  }
                } else if (message._tag === "Exit") {
                  const id = String(message.requestId);
                  byteWindowedRequests.delete(id);
                  ackedChunksByRequest.delete(id);
                } else if (message._tag === "Defect" || message._tag === "ClientProtocolError") {
                  byteWindowedRequests.clear();
                  ackedChunksByRequest.clear();
                }
                return handle(message);
              }),
            ),
          send: (clientId, request, transferables) =>
            Effect.suspend(() => {
              if (request._tag === "Request") {
                awaitingReply = true;
                const id = String(request.id);
                if (SOCKET_BYTE_WINDOWED_STREAMS.has(request.tag)) {
                  byteWindowedRequests.add(id);
                }
                return protocol.send(clientId, request, transferables).pipe(
                  Effect.onError(() =>
                    Effect.sync(() => {
                      byteWindowedRequests.delete(id);
                      ackedChunksByRequest.delete(id);
                    }),
                  ),
                );
              }
              if (request._tag === "Interrupt") {
                const id = String(request.requestId);
                byteWindowedRequests.delete(id);
                ackedChunksByRequest.delete(id);
              }
              if (Deferred.isDoneUnsafe(disconnected)) {
                return Effect.void;
              }
              if (request._tag === "Ack") {
                const id = String(request.requestId);
                if (byteWindowedRequests.has(id)) {
                  return protocol.send(clientId, request, transferables);
                }
                if (effectiveAckWindow <= 1) {
                  if (ackedChunksByRequest.has(id)) {
                    ackedChunksByRequest.set(id, 0);
                  }
                  return protocol.send(clientId, request, transferables);
                }
                const ackedChunks = ackedChunksByRequest.get(id);
                if (ackedChunks === undefined) {
                  return Effect.void;
                }
                const nextAckedChunks = ackedChunks + 1;
                if (nextAckedChunks < effectiveAckWindow) {
                  ackedChunksByRequest.set(id, nextAckedChunks);
                  return Effect.void;
                }
                ackedChunksByRequest.set(id, 0);
              }
              return protocol.send(clientId, request, transferables);
            }),
        })),
      ),
    ).pipe(
      Layer.provide(
        Layer.mergeAll(
          layerSocket,
          RpcSerialization.layerJson,
          Layer.succeed(RpcClient.ConnectionHooks, hooks),
        ),
      ),
    );
    const protocolContext = yield* Layer.build(layerProtocol).pipe(
      Effect.withSpan("environment.websocket.connect"),
    );
    // Building the protocol only starts the socket; this span times the
    // handshake up to the first open, without making `connect` wait for it.
    yield* Deferred.await(connected).pipe(
      Effect.raceFirst(Deferred.await(disconnected)),
      Effect.withSpan("environment.websocket.open"),
      Effect.ignore,
      Effect.forkScoped,
    );
    const protocolClient = yield* makeWsRpcProtocolClient.pipe(Effect.provide(protocolContext));
    const initialConfigDeferred = yield* Deferred.make<ServerConfig>();
    const serverConfigExit = yield* Deferred.make<
      void,
      ServerConfigSubscriptionError | ConnectionAttemptError
    >();
    const configSubscriptionClosed = yield* Deferred.make<never, ConnectionAttemptError>();
    const serverConfigState = yield* Ref.make(Option.none<ServerConfigReplayState>());
    const serverConfigUpdates = yield* PubSub.sliding<BufferedServerConfigEvent>(64);
    const configSubscriptionEndedError = new ConnectionTransientErrorClass({
      reason: "remote-unavailable",
      detail: `${connection.label} config subscription ended.`,
    });
    // An interrupt while the session is not closing came from the server; it ends the subscription.
    let closingSession = false;
    const configRequestedAtMs = yield* Clock.currentTimeMillis;
    // The newest settings the config stream delivered with a revision. A save is acknowledged with
    // its revision, and its caller gets the settings once they arrive here.
    let arrivedSettings:
      | { readonly revision: number; readonly settings: ServerSettings }
      | undefined;
    const settingsWaiters = new Set<{
      readonly revision: number;
      readonly arrived: Deferred.Deferred<ServerSettings>;
    }>();
    let acknowledgesSaves = true;
    const sessionClosed = yield* Deferred.make<never>();
    const settingsArrived = (revision: number, settings: ServerSettings) => {
      if (arrivedSettings !== undefined && revision < arrivedSettings.revision) return;
      arrivedSettings = { revision, settings };
      for (const waiter of settingsWaiters) {
        if (waiter.revision <= revision)
          Deferred.doneUnsafe(waiter.arrived, Exit.succeed(settings));
      }
    };
    const openResolvedServerConfigStream = (
      input: ServerConfigSubscriptionInput,
    ): ServerConfigSubscription => {
      // Expand compact snapshots, keybindings, profiles, and settings first, then resolve
      // provider and check-stamp deltas against this stream's own settings, provider, and
      // usage-limit baselines so fetched catalogs never leak back in. A delta with no baseline
      // entry recovers once on the same socket with a full subscription without delta flags.
      const resolvedInput = withSessionConfigDefaults(input);
      const subscribeOnce = (
        requestInput: ServerConfigSubscriptionInput,
        canFallbackToFull: boolean,
      ): ServerConfigSubscription =>
        Stream.unwrap(
          Effect.gen(function* () {
            const heldGameRecords: GameRecords = canFallbackToFull
              ? yield* Fiber.join(cachedGameRecords)
              : {};
            const heldDigests = Object.entries(heldGameRecords).map(
              ([projectId, record]) => [projectId, gameRecordDigest(record)] as const,
            );
            let wireProviders: ReadonlyArray<ServerProvider> = [];
            let wireSettings: ServerConfig["settings"] | undefined;
            let wireUsageLimitSources: ReadonlyArray<UsageLimitSourceSnapshot> | undefined;
            let needsFullFallback = false;
            const resolved = protocolClient[WS_METHODS.subscribeServerConfig]({
              ...withWireSubscriptionDefaults(requestInput),
              ...(heldDigests.length === 0
                ? {}
                : { heldGameRecords: Object.fromEntries(heldDigests) }),
            }).pipe(
              Stream.map((wireEvent): ServerConfigStreamEvent | null => {
                if (
                  canFallbackToFull &&
                  wireEvent.type === "compactSnapshot" &&
                  wireEvent.config.heldGameRecords?.some(
                    (id) => !Object.hasOwn(heldGameRecords, id),
                  )
                ) {
                  needsFullFallback = true;
                  return null;
                }
                const expanded = expandServerConfigStreamEvent(
                  wireEvent,
                  wireSettings === undefined ? undefined : { settings: wireSettings },
                  heldGameRecords,
                );
                if (expanded.type === "snapshot") {
                  wireProviders = expanded.config.providers;
                  wireSettings = expanded.config.settings;
                  lastSettings.set(connection.environmentId, wireSettings);
                  if (
                    wireEvent.type === "compactSnapshot" &&
                    wireEvent.config.settingsRevision !== undefined
                  ) {
                    settingsArrived(wireEvent.config.settingsRevision, wireSettings);
                  }
                  return expanded;
                }
                if (expanded.type === "settingsUpdated") {
                  wireSettings = expanded.payload.settings;
                  lastSettings.set(connection.environmentId, wireSettings);
                  if (
                    wireEvent.type === "settingsPatched" &&
                    wireEvent.payload.revision !== undefined
                  ) {
                    settingsArrived(wireEvent.payload.revision, wireSettings);
                  }
                  return expanded;
                }
                if (expanded.type === "providerStatuses") {
                  wireProviders = expanded.payload.providers;
                  return expanded;
                }
                if (expanded.type === "usageLimitSourcesUpdated") {
                  wireUsageLimitSources = expanded.payload.sources;
                  return expanded;
                }
                if (expanded.type === "providerStatusDeltas") {
                  const rebuilt = applyServerProviderDeltas(
                    wireProviders,
                    expanded.payload.providers,
                  );
                  if (canFallbackToFull && rebuilt.length < expanded.payload.providers.length) {
                    needsFullFallback = true;
                    return null;
                  }
                  wireProviders = rebuilt;
                  return {
                    version: 1,
                    type: "providerStatuses",
                    payload: { providers: rebuilt },
                  };
                }
                if (expanded.type === "checkStampsUpdated") {
                  const providerStamps = expanded.payload.providers;
                  if (providerStamps !== undefined && providerStamps.length > 0) {
                    const knownProviders = new Set(
                      wireProviders.map((provider) => provider.instanceId),
                    );
                    if (
                      canFallbackToFull &&
                      providerStamps.some((stamp) => !knownProviders.has(stamp.instanceId))
                    ) {
                      needsFullFallback = true;
                      return null;
                    }
                    wireProviders = applyServerProviderCheckStamps(wireProviders, providerStamps);
                  }
                  const sourceStamps = expanded.payload.usageLimitSources;
                  if (sourceStamps !== undefined && sourceStamps.length > 0) {
                    const knownSources =
                      wireUsageLimitSources === undefined
                        ? null
                        : new Set(wireUsageLimitSources.map((source) => source.id));
                    if (
                      canFallbackToFull &&
                      (knownSources === null ||
                        sourceStamps.some((stamp) => !knownSources.has(stamp.id)))
                    ) {
                      needsFullFallback = true;
                      return null;
                    }
                    if (wireUsageLimitSources !== undefined) {
                      wireUsageLimitSources = applyUsageLimitSourceCheckStamps(
                        wireUsageLimitSources,
                        sourceStamps,
                      );
                    }
                  }
                  return expanded;
                }
                return expanded;
              }),
              Stream.takeWhile((event): event is ServerConfigStreamEvent => event !== null),
            );
            return Stream.concat(
              resolved,
              Stream.suspend(() =>
                needsFullFallback
                  ? subscribeOnce(withoutDeltaOptions(requestInput), false)
                  : Stream.empty,
              ),
            );
          }),
        );
      return subscribeOnce(
        resolvedInput,
        resolvedInput.providerStatusDeltas === true ||
          resolvedInput.checkStampDeltas === true ||
          resolvedInput.sparseSettings === true,
      );
    };
    const serverConfigSource = openResolvedServerConfigStream(serverConfigInput).pipe(
      Stream.runForEach((event) =>
        Effect.gen(function* () {
          const isInitialConfig =
            event.type === "snapshot" && !Deferred.isDoneUnsafe(initialConfigDeferred);
          if (isInitialConfig) {
            effectiveAckWindow = resolveAckWindow(
              event.config.environment.capabilities.wsAckWindow,
            );
            options.onInitialConfig?.();
          }
          const buffered = yield* Ref.modify(serverConfigState, (current) => {
            const projection = applyServerConfigProjection(
              Option.map(current, (state) => state.projection),
              event,
            );
            if (Option.isNone(projection)) {
              return [Option.none<BufferedServerConfigEvent>(), current] as const;
            }
            const previous = Option.getOrUndefined(current);
            const next = {
              projection: projection.value,
              revision: Option.match(current, {
                onNone: () => 1,
                onSome: (state) => state.revision + 1,
              }),
              themesEvent:
                event.type === "environmentThemesUpdated" ? event : previous?.themesEvent,
              sourcesEvent:
                event.type === "usageLimitSourcesUpdated"
                  ? event
                  : event.type === "checkStampsUpdated" &&
                      event.payload.usageLimitSources !== undefined &&
                      previous?.sourcesEvent !== undefined
                    ? {
                        version: 1 as const,
                        type: "usageLimitSourcesUpdated" as const,
                        payload: { sources: projection.value.config.usageLimitSources ?? [] },
                      }
                    : previous?.sourcesEvent,
              pressureEvent: event.type === "hostPressureUpdated" ? event : previous?.pressureEvent,
            } satisfies ServerConfigReplayState;
            return [
              Option.some({ event, replay: next, revision: next.revision }),
              Option.some(next),
            ] as const;
          });
          // Config subscribers wait for readiness and replay the first snapshot from the ref.
          if (!isInitialConfig && Option.isSome(buffered)) {
            yield* PubSub.publish(serverConfigUpdates, buffered.value);
          }
          if (event.type === "snapshot") {
            // Later snapshots may repeat the first one's serverTime. Record
            // before readiness so the first timers already use its clock.
            if (isInitialConfig) {
              const { serverTime } = event.config;
              recordServerClock(connection.environmentId, {
                serverTimeMs: serverTime === undefined ? undefined : Date.parse(serverTime),
                requestedAtMs: configRequestedAtMs,
                receivedAtMs: yield* Clock.currentTimeMillis,
              });
            }
            yield* Deferred.succeed(initialConfigDeferred, event.config);
          }
        }),
      ),
      // An unreadable first snapshot means the versions are incompatible. A later
      // unreadable update ends the session, and the reconnect's snapshot decides.
      Effect.catchDefect((defect) =>
        Schema.isSchemaError(defect)
          ? Effect.logWarning("Server configuration failed to decode.", {
              environmentId: connection.environmentId,
              issue: defect.message,
            }).pipe(
              Effect.andThen(
                Effect.fail(
                  Deferred.isDoneUnsafe(initialConfigDeferred)
                    ? new ConnectionTransientErrorClass({
                        reason: "remote-unavailable",
                        ...translatableDetail(
                          msg`${{ host: connection.label }} sent a server configuration update this client could not read.`,
                        ),
                        hop: "server",
                        via,
                      })
                    : new ConnectionBlockedError({
                        reason: "unsupported",
                        ...translatableDetail(
                          msg`${{ host: connection.label }} sent an incompatible server configuration.`,
                          msg("Update the client and server to compatible versions."),
                        ),
                        hop: "server",
                        via,
                      }),
                ),
              ),
            )
          : Effect.die(defect),
      ),
      Effect.onExit((exit) => {
        if (Exit.isSuccess(exit) || (Cause.hasInterruptsOnly(exit.cause) && !closingSession)) {
          return Effect.all([
            Deferred.succeed(serverConfigExit, undefined),
            Deferred.fail(configSubscriptionClosed, configSubscriptionEndedError),
          ]).pipe(Effect.asVoid);
        }
        if (Cause.hasInterruptsOnly(exit.cause)) {
          return Effect.void;
        }
        return Effect.all([
          Deferred.failCause(serverConfigExit, exit.cause),
          Deferred.failCause(configSubscriptionClosed, Cause.map(exit.cause, mapRpcError)),
        ]).pipe(Effect.asVoid);
      }),
    );
    yield* serverConfigSource.pipe(Effect.forkScoped);
    // Finalizers run in reverse, so this is set before the fork above is interrupted.
    yield* Effect.addFinalizer(() =>
      Effect.suspend(() => {
        closingSession = true;
        return Deferred.interrupt(sessionClosed);
      }),
    );
    const initialConfig = Effect.raceFirst(
      Deferred.await(initialConfigDeferred),
      Deferred.await(serverConfigExit).pipe(
        Effect.mapError(mapRpcError),
        Effect.flatMap(() => Effect.fail(configSubscriptionEndedError)),
      ),
    ).pipe(
      Effect.filterOrElse(
        (config) => config.environment.environmentId === connection.environmentId,
        (config) =>
          environmentMismatchError({
            expected: connection.environmentId,
            actual: config.environment.environmentId,
          }),
      ),
      Effect.withSpan("environment.initialSync"),
    );
    const serverConfigEvents = Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(serverConfigUpdates);
        const snapshot = yield* Ref.get(serverConfigState);
        if (Option.isNone(snapshot)) {
          return Stream.empty;
        }
        const updates = Stream.fromSubscription(subscription).pipe(
          Stream.filter((buffered) => buffered.revision > snapshot.value.revision),
          Stream.mapAccum(
            () => snapshot.value.revision,
            (revision, buffered) => [
              buffered.revision,
              buffered.revision === revision + 1
                ? [buffered.event]
                : serverConfigReplayEvents(buffered.replay),
            ],
          ),
        );
        const terminal = Stream.fromEffect(Deferred.await(serverConfigExit)).pipe(Stream.drain);
        return Stream.concat(
          Stream.fromIterable(serverConfigReplayEvents(snapshot.value)),
          Stream.merge(updates, terminal, { haltStrategy: "either" }),
        );
      }),
    ).pipe(
      Stream.catchCause((cause) => {
        if (Cause.hasInterruptsOnly(cause)) {
          return Stream.failCause(
            Cause.fromReasons<never>(cause.reasons.filter(Cause.isInterruptReason)),
          );
        }
        // The supervisor keeps the original cause. Shared durable consumers
        // need a transport-shaped failure so they wait for its replacement.
        return Stream.fail(
          new RpcClientError.RpcClientError({
            reason: new RpcClientError.RpcClientDefect({
              message: `${connection.label} config subscription failed.`,
              cause,
            }),
          }),
        );
      }),
    );
    const validatedInitialConfig = initialConfig.pipe(
      Effect.mapError(
        (cause) =>
          new RpcClientError.RpcClientError({
            reason: new RpcClientError.RpcClientDefect({
              message: `${connection.label} config subscription failed.`,
              cause,
            }),
          }),
      ),
    );
    const subscribeServerConfig = (input: ServerConfigSubscriptionInput = serverConfigInput) => {
      const wireInput = normalizedSubscriptionInput(input);
      return Stream.unwrap(
        validatedInitialConfig.pipe(
          Effect.as(
            Equal.equals(wireInput, sessionWireSubscriptionInput)
              ? serverConfigEvents
              : openResolvedServerConfigStream(input),
          ),
        ),
      );
    };
    const probe = initialConfig.pipe(
      Effect.flatMap(() =>
        Effect.gen(function* () {
          const requestedAtMs = yield* Clock.currentTimeMillis;
          const result = yield* protocolClient[WS_METHODS.serverProbe]({}).pipe(
            Effect.mapError(mapRpcError),
          );
          if (result.serverTime !== undefined) {
            recordServerClock(connection.environmentId, {
              serverTimeMs: Date.parse(result.serverTime),
              requestedAtMs,
              receivedAtMs: yield* Clock.currentTimeMillis,
            });
          }
        }),
      ),
      Effect.withSpan("clientRuntime.connection.rpcSession.probe"),
    );

    // The save happened, but this session cannot show it, so it fails like a dropped request.
    const savedSettingsLost = (cause: unknown) =>
      new RpcClientError.RpcClientError({
        reason: new RpcClientError.RpcClientDefect({
          message: `${connection.label} disconnected before the saved settings arrived.`,
          cause,
        }),
      });
    // Reads what the save left behind rather than saving again. The config stream keeps its own
    // baseline, so its next patch still applies.
    const readSavedSettings = Effect.sleep(SAVED_SETTINGS_TIMEOUT).pipe(
      Effect.andThen(
        Effect.suspend(() => {
          acknowledgesSaves = false;
          return Effect.logWarning("Saved settings did not arrive on the config stream.");
        }),
      ),
      Effect.andThen(protocolClient[WS_METHODS.serverGetSettings]({})),
      // An unreadable reply is a defect, and says nothing about the save either.
      Effect.catchCauseIf(
        (cause) => !Cause.hasInterruptsOnly(cause),
        (cause) => Effect.fail(savedSettingsLost(cause)),
      ),
    );
    const settingsAtRevision = (revision: number) =>
      Effect.suspend(() => {
        if (arrivedSettings !== undefined && arrivedSettings.revision >= revision) {
          return Effect.succeed(arrivedSettings.settings);
        }
        const waiter = { revision, arrived: Deferred.makeUnsafe<ServerSettings>() };
        settingsWaiters.add(waiter);
        return Deferred.await(waiter.arrived).pipe(
          Effect.raceFirst(readSavedSettings),
          Effect.raceFirst(
            Deferred.await(configSubscriptionClosed).pipe(Effect.mapError(savedSettingsLost)),
          ),
          Effect.raceFirst(Deferred.await(sessionClosed)),
          Effect.ensuring(Effect.sync(() => settingsWaiters.delete(waiter))),
        );
      });
    const client: WsRpcProtocolClient = {
      ...protocolClient,
      [WS_METHODS.serverUpdateSettings]: Effect.fnUntraced(function* (input) {
        // Only a server that numbers its settings changes knows how to acknowledge one.
        const reply = yield* protocolClient[WS_METHODS.serverUpdateSettings](
          arrivedSettings !== undefined && acknowledgesSaves
            ? { ...input, acknowledge: true }
            : input,
        );
        return "_tag" in reply ? yield* settingsAtRevision(reply.revision) : reply;
      }),
    };

    return {
      client,
      initialConfig,
      subscribeServerConfig,
      ready: initialConfig.pipe(Effect.asVoid),
      probe,
      inboundFrames: Effect.sync(() => inboundFrames),
      awaitingReply: Effect.sync(() => awaitingReply),
      // The config stream also fails on disconnect, and only it can report a decode failure.
      closed: Deferred.await(configSubscriptionClosed),
    } satisfies RpcSession;
  });

  return RpcSessionFactory.of({ connect });
});

export const layer = (options: RpcSessionOptions) => Layer.effect(RpcSessionFactory, make(options));
