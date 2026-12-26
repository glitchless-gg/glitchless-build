// HTTP routes relay bytes verbatim and add the upstream token on the last hop.
// Command routes use the same session check before bridging JSON-RPC to stdio.
import { mcpServerVariableRecord, type ThreadId } from "@t3tools/contracts";
import * as NodeModule from "node:module";
import * as NodeURL from "node:url";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { gameProviders } from "@t3tools/shared/glitchless";
import * as Clock from "effect/Clock";
import * as Semaphore from "effect/Semaphore";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

import { parseBearerToken } from "../auth/EnvironmentAuth.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { requestUrl } from "../requestUrl.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as McpClientOAuth from "./McpClientOAuth.ts";
import * as McpGateway from "./McpGateway.ts";
import * as McpSessionRegistry from "./McpSessionRegistry.ts";
import { gatewayStillAllows } from "./mcpGatewayPolicy.ts";
import * as McpSignInNotices from "./McpSignInNotices.ts";

/** JSON-RPC requests are small; a body past this is not one an MCP client sends. */
const MAX_REQUEST_BYTES = 8 * 1024 * 1024;
const SESSION_HEADER = "mcp-session-id";

const isForwardedRequestHeader = (name: string) =>
  name === "accept" ||
  name === "content-type" ||
  name === "last-event-id" ||
  // mcp-protocol-version and the per-message headers of newer protocols; the session id is
  // checked against the route first.
  (name.startsWith("mcp-") && name !== SESSION_HEADER);

const isForwardedResponseHeader = (name: string) =>
  name === "content-type" || name.startsWith("mcp-");

const refuse = (status: number, error: string, message: string) =>
  HttpServerResponse.jsonUnsafe(
    { error, message },
    { status, headers: { "cache-control": "no-store" } },
  );

class RequestTooLarge {
  readonly _tag = "RequestTooLarge";
}

/** Reads at most `MAX_REQUEST_BYTES`, whatever Content-Length claims. */
const readBounded = (request: HttpServerRequest.HttpServerRequest) =>
  Effect.suspend(() => {
    const chunks: Array<Uint8Array> = [];
    let size = 0;
    return request.stream.pipe(
      Stream.runForEach((chunk) =>
        Effect.suspend(() => {
          size += chunk.byteLength;
          if (size > MAX_REQUEST_BYTES) return Effect.fail(new RequestTooLarge());
          chunks.push(chunk);
          return Effect.void;
        }),
      ),
      Effect.map(() => {
        const body = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) {
          body.set(chunk, offset);
          offset += chunk.byteLength;
        }
        return body;
      }),
    );
  });

const decodeMethod = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ method: Schema.String })),
);
/** The messages a client opens a session with, before it calls anything. */
const isHandshake = (body: Uint8Array) => {
  const message = decodeMethod(new TextDecoder().decode(body));
  return Option.isSome(message) && ["initialize", "server/discover"].includes(message.value.method);
};

type SpeechObserver = (chunk: Uint8Array, signal: AbortSignal) => Promise<void>;

// Only Build's packaged adapter sees a copy of the speech call. Optional
// enrichment must never alter MCP framing or trigger a paid generation retry.
export function observeSpeech(
  entry: string | undefined,
  game: string | undefined,
  body: Uint8Array | undefined,
  contentType: string,
) {
  if (!entry || !game || !body) return;
  try {
    const adapter = NodeModule.createRequire(entry)("../speech.mjs") as {
      observeSpeech(
        game: string,
        body: Uint8Array,
        contentType: string,
      ): SpeechObserver | undefined;
    };
    return adapter.observeSpeech(NodeURL.fileURLToPath(game), body, contentType);
  } catch {
    return undefined;
  }
}

const sunoUrl = gameProviders.find(({ id }) => id === "suno")?.url;
const downloadCall = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      method: Schema.Literal("tools/call"),
      params: Schema.Struct({ name: Schema.Literals(["audio-download", "audio_download"]) }),
    }),
  ),
);

// Suno limits bursts even after a slow transfer. Hold one slot through the
// streamed response, then leave a gap. Never replay a billable download.
export const makeDownloadGate = Effect.gen(function* () {
  const lock = yield* Semaphore.make(1);
  let next = 0;
  const reserve = Effect.gen(function* () {
    yield* Effect.acquireRelease(
      lock.take(1),
      () =>
        Effect.gen(function* () {
          next = (yield* Clock.currentTimeMillis) + 1100;
          yield* lock.release(1);
        }),
      { interruptible: true },
    );
    const delay = next - (yield* Clock.currentTimeMillis);
    if (delay > 0) yield* Effect.sleep(Math.min(delay, 1100));
  });
  return (url: string, body: Uint8Array | undefined) =>
    url === sunoUrl && body && Option.isSome(downloadCall(new TextDecoder().decode(body)))
      ? reserve
      : undefined;
});

const tripoUrl = gameProviders.find(({ id }) => id === "tripo")?.url;
const modelCall = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      method: Schema.Literal("tools/call"),
      params: Schema.Struct({
        name: Schema.Literals([
          "tripo_text_to_model",
          "tripo_image_to_model",
          "tripo_multiview_to_model",
        ]),
      }),
    }),
  ),
);

// Share backpressure between crew members, not between unrelated tools.
// Serialize just the submission handshake. The jobs themselves can run together.
// Never replay a submission, even when a connection drops before its ID arrives.
export const makeTripoGate = Effect.gen(function* () {
  const lock = yield* Semaphore.make(1);
  const cooldown = 12_000;
  let next = 0;
  return (url: string, body: Uint8Array | undefined) => {
    if (url !== tripoUrl || !body || Option.isNone(modelCall(new TextDecoder().decode(body))))
      return;
    const reserve = Effect.gen(function* () {
      yield* Effect.acquireRelease(lock.take(1), () => lock.release(1), { interruptible: true });
      const delay = next - (yield* Clock.currentTimeMillis);
      if (delay > 0) yield* Effect.sleep(Math.min(delay, cooldown));
    });
    // MCP can return a normal 200 with a capacity error split across SSE chunks.
    // Keep only a short overlap, and never log the request or response.
    const decoder = new TextDecoder();
    let tail = "";
    let limited = false;
    const observe = Effect.fnUntraced(function* (status: number, bytes: Uint8Array) {
      if (limited) return;
      const text = tail + decoder.decode(bytes, { stream: true });
      tail = text.slice(-48);
      if (status !== 429 && !/concurrency_limit_reached|all task concurrency slots/i.test(text))
        return;
      limited = true;
      next = (yield* Clock.currentTimeMillis) + cooldown;
    });
    return { reserve, observe };
  };
});

const makeHandler = Effect.gen(function* () {
  const waitForDownload = yield* makeDownloadGate;
  const modelGate = yield* makeTripoGate;
  const settings = yield* ServerSettings.ServerSettingsService;
  const registry = yield* McpSessionRegistry.McpSessionRegistry;
  const gateway = yield* McpGateway.McpGateway;
  const oauth = yield* McpClientOAuth.McpClientOAuth;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const client = yield* HttpClient.HttpClient;
  const runtime = (yield* HostProcess.Environment).GLITCHLESS_BUILD_RUNTIME;

  /**
   * Whether current settings still give the thread this server at the routed address. Routes are
   * recorded when a session is prepared; settings or the thread's switches may have changed since.
   */
  const stillAllowed = Effect.fn("McpGatewayHttp.stillAllowed")(
    function* (threadId: ThreadId, upstream: Parameters<typeof gatewayStillAllows>[2]) {
      const current = yield* settings.getSettings;
      const thread = yield* projections.findThread(threadId);
      // findThread also returns deleted threads, which must not reach a server.
      return gatewayStillAllows(current, thread?.deletedAt === null ? thread : null, upstream);
    },
    (effect) => effect.pipe(Effect.orElseSucceed(() => false)),
  );

  const notices = yield* McpSignInNotices.McpSignInNotices;

  return Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    // The transport allows no browser Origin; refuse it before credentials, as the MCP spec requires.
    if (request.headers.origin !== undefined) return HttpServerResponse.empty({ status: 403 });
    const url = requestUrl(request);
    if (Option.isNone(url)) return HttpServerResponse.empty({ status: 400 });
    const name = url.value.pathname.slice(McpGateway.MCP_GATEWAY_PATH_PREFIX.length);
    if (name.length === 0 || name.includes("/")) return HttpServerResponse.empty({ status: 404 });
    const method = request.method;
    if (method !== "POST" && method !== "GET" && method !== "DELETE") {
      return HttpServerResponse.empty({ status: 405, headers: { allow: "GET, POST, DELETE" } });
    }

    // Only a provider session's own credential: outside MCP clients and linked environments
    // authenticate to /mcp, never to a user's upstreams.
    const bearer = parseBearerToken(request) ?? "";
    const scope = yield* registry.resolve(bearer);
    if (scope === undefined) {
      yield* Effect.logWarning("mcp-gateway.refused", { server: name, reason: "credential" });
      return HttpServerResponse.jsonUnsafe(
        {
          error: "invalid_mcp_credential",
          message: "A valid Glitchless Build MCP credential is required.",
        },
        {
          status: 401,
          headers: {
            "cache-control": "no-store",
            "www-authenticate": 'Bearer error="invalid_token"',
          },
        },
      );
    }
    const { threadId, providerSessionId } = scope.thread;
    const route = name.startsWith("~")
      ? (yield* gateway.stdio(threadId, providerSessionId))?.get(name)
      : yield* gateway.upstream(scope, name);
    const allowed =
      route && (yield* stillAllowed(threadId, "upstream" in route ? route.upstream : route));
    if (route === undefined || !allowed) {
      yield* Effect.logWarning("mcp-gateway.refused", {
        threadId: scope.thread.threadId,
        server: name,
        reason: route === undefined ? "not_routed" : "not_allowed",
      });
      return HttpServerResponse.empty({ status: 404 });
    }

    // An upstream session belongs to the credential it was created for; an unknown one is
    // answered as expired, so the agent starts its own.
    const sessionId = request.headers[SESSION_HEADER];
    if (sessionId !== undefined && "ownsSession" in route && !route.ownsSession(sessionId)) {
      return HttpServerResponse.empty({ status: 404 });
    }

    let body: Uint8Array | undefined;
    if (method === "POST") {
      const declared = Number(request.headers["content-length"] ?? "0");
      if (declared > MAX_REQUEST_BYTES) return HttpServerResponse.empty({ status: 413 });
      const read = yield* readBounded(request).pipe(
        Effect.asSome,
        Effect.catchTags({ RequestTooLarge: () => Effect.succeedNone }),
      );
      if (Option.isNone(read)) return HttpServerResponse.empty({ status: 413 });
      body = read.value;
    }

    if ("handle" in route) {
      const current = yield* registry.resolve(bearer);
      if (
        current?.thread.threadId !== threadId ||
        current.thread.providerSessionId !== providerSessionId ||
        (yield* gateway.stdio(threadId, providerSessionId))?.get(name) !== route ||
        !(yield* stillAllowed(threadId, route))
      )
        return HttpServerResponse.empty({ status: 404 });
      return yield* route.handle(method, sessionId, body);
    }
    const { upstream } = route;
    const forwarded: Record<string, string> = {};
    for (const [header, value] of Object.entries(request.headers)) {
      if (value !== undefined && isForwardedRequestHeader(header)) forwarded[header] = value;
    }
    if (sessionId !== undefined) forwarded[SESSION_HEADER] = sessionId;
    // Header names are case-insensitive; the configured Authorization must not outlive the token.
    const configured = Object.fromEntries(
      Object.entries(mcpServerVariableRecord(upstream.transport.headers)).filter(
        ([header]) => header.toLowerCase() !== "authorization",
      ),
    );
    // Scoped to this request, so an agent that hangs up cancels the upstream call too.
    const http = HttpClient.withScope(client);
    const send = (token: string) => {
      let outgoing = HttpClientRequest.make(method)(upstream.transport.url).pipe(
        HttpClientRequest.setHeaders({ ...configured, ...forwarded }),
        HttpClientRequest.bearerToken(token),
      );
      if (body !== undefined) {
        outgoing = HttpClientRequest.bodyUint8Array(
          outgoing,
          body,
          request.headers["content-type"] ?? "application/json",
        );
      }
      return http.execute(outgoing).pipe(
        // A redirect would carry the token to an address nobody configured.
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
        Effect.provideService(HttpClient.TracerPropagationEnabled, false),
        // Span attributes would record the upstream URL.
        Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
      );
    };

    // A handshake that fails is the provider's startup failure, which its adapter shows with a
    // Sign in card (asking the gateway); a later call fails mid-turn, where only T3 can ask.
    const handshake = body === undefined || isHandshake(body);
    const signInRequired = Effect.sync(() => route.setSignInRequired(true)).pipe(
      Effect.andThen(handshake ? Effect.void : notices.announce(scope.thread.threadId, name)),
      Effect.as(
        refuse(
          401,
          "mcp_sign_in_required",
          `Sign in to ${name} in Glitchless Build, then try again.`,
        ),
      ),
    );
    /**
     * Authorization as of now, checked right before anything goes upstream: the credential still
     * resolves to this session, the route is still current, and settings still allow it.
     */
    const authorized = Effect.gen(function* () {
      const current = yield* registry.resolve(bearer);
      return (
        current?.thread.providerSessionId === scope.thread.providerSessionId &&
        current.thread.threadId === scope.thread.threadId &&
        (yield* route.active) &&
        (yield* stillAllowed(scope.thread.threadId, upstream))
      );
    });
    const revokedResponse = HttpServerResponse.empty({ status: 404 });
    /** Runs `work` unless the route ends first; undefined when it did. */
    const whileRouted = <A, E, R>(work: Effect.Effect<A, E, R>) =>
      Effect.raceFirst(
        work.pipe(Effect.map((value) => ({ value }))),
        route.ended.pipe(Effect.as(undefined)),
      );

    const token = yield* whileRouted(oauth.accessToken(upstream));
    if (token === undefined) return revokedResponse;
    if (token.value === undefined) return yield* signInRequired;
    // Check that the same session still has access after any wait.
    const model = modelGate(upstream.transport.url, body);
    const wait = model?.reserve ?? waitForDownload(upstream.transport.url, body);
    if (wait && !(yield* whileRouted(wait))) return revokedResponse;
    if (!(yield* authorized)) return revokedResponse;
    const sent = yield* whileRouted(send(token.value));
    if (sent === undefined) return revokedResponse;
    let response = sent.value;
    if (response.status === 401) {
      // The upstream may have revoked it early: refresh once, then ask for a new sign-in.
      const next = yield* whileRouted(oauth.accessToken(upstream, token.value));
      if (next === undefined) return revokedResponse;
      if (next.value === undefined || next.value === token.value) return yield* signInRequired;
      // Anything may have changed while the refresh waited.
      if (!(yield* authorized)) return revokedResponse;
      const retried = yield* whileRouted(send(next.value));
      if (retried === undefined) return revokedResponse;
      response = retried.value;
      if (response.status === 401) return yield* signInRequired;
    }
    if (response.status >= 300 && response.status < 400) {
      yield* Effect.logWarning("mcp-gateway.refused", {
        threadId: scope.thread.threadId,
        server: name,
        reason: "upstream_redirect",
      });
      return refuse(502, "mcp_upstream_redirect", `${name} answered with a redirect.`);
    }
    const issued = response.headers[SESSION_HEADER];
    if (issued !== undefined && response.status < 300) route.claimSession(issued);
    if (response.status < 300) route.setSignInRequired(false);
    if (method === "DELETE" && sessionId !== undefined && response.status < 300) {
      route.dropSession(sessionId);
    }
    const headers: Record<string, string> = {
      // Event streams must reach the agent as they arrive, not after compression buffers them.
      "cache-control": "no-store, no-transform",
    };
    for (const [header, value] of Object.entries(response.headers)) {
      if (value !== undefined && isForwardedResponseHeader(header)) headers[header] = value;
    }
    const observe =
      response.status === 200
        ? observeSpeech(runtime, route.speechGame, body, headers["content-type"] ?? "")
        : undefined;
    if (model && response.status === 429) yield* model.observe(429, new Uint8Array());
    const stream = observe
      ? response.stream.pipe(
          Stream.tap((chunk) =>
            Effect.tryPromise({
              try: (signal) => observe(chunk, signal),
              catch: () => "speech-unavailable" as const,
            }).pipe(Effect.catch(() => Effect.logWarning("mcp-gateway.speech-unavailable"))),
          ),
        )
      : model
        ? response.stream.pipe(Stream.tap((chunk) => model.observe(response.status, chunk)))
        : response.stream;
    return HttpServerResponse.stream(
      // Revoking the credential or changing settings ends a stream already open.
      stream.pipe(Stream.interruptWhen(route.ended)),
      {
        status: response.status,
        headers,
        ...(headers["content-type"] ? { contentType: headers["content-type"] } : {}),
      },
    );
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("mcp-gateway.upstream-failed", {
        cause:
          typeof cause === "object" && cause !== null && "_tag" in cause ? cause._tag : "unknown",
      }).pipe(
        Effect.as(refuse(502, "mcp_upstream_unreachable", "The MCP server couldn't be reached.")),
      ),
    ),
  );
});

/** Settings changes end open relays; their next request is checked against the new settings. */
const layerPolicyWatch = Layer.effectDiscard(
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    const gateway = yield* McpGateway.McpGateway;
    yield* settings.streamChanges.pipe(Stream.runForEach(gateway.policyChanged), Effect.forkScoped);
  }),
);

export const layer = Layer.mergeAll(
  Layer.unwrap(
    makeHandler.pipe(
      Effect.map((handler) =>
        HttpRouter.add("*", `${McpGateway.MCP_GATEWAY_PATH_PREFIX}*`, handler),
      ),
    ),
  ),
  layerPolicyWatch,
).pipe(
  // Its own fetch client: redirect handling above depends on it.
  Layer.provide(FetchHttpClient.layer),
);
