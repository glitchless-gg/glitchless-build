import {
  AgentToolsListError,
  type OrchestrationV2AppThread,
  type ServerSettings,
  type StreamSetupInput,
  type StreamSetupResult,
} from "@t3tools/contracts";
import { gameProviders, localEditorTools } from "@t3tools/shared/glitchless";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveCommandPath } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { McpSignIn } from "../mcpApps/McpSignIn.ts";
import { ProviderSessionManagerV2 } from "../orchestration-v2/ProviderSessionManager.ts";
import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { ProviderInstanceRegistry } from "../provider/ProviderInstanceRegistry.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { makeGameToolProbe } from "./GameToolProbe.ts";
import { McpGateway } from "./McpGateway.ts";
import { gatewayStillAllows } from "./mcpGatewayPolicy.ts";

const isKey = Schema.is(Schema.Struct({ type: Schema.Literal("key") }));

// "butler login" opens a browser without a saved key. Only ask itch for credential status.
// No user-selected command or endpoint, cookies, profile data, redirects or request traces.
export const checkButler = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const env = yield* HostProcess.Environment;
  const home = yield* HostProcess.HomeDirectory;
  const mac = (yield* HostProcess.Platform) === "darwin";
  if (
    !(yield* resolveCommandPath("butler")) &&
    !(yield* resolveCommandPath(path.join(home, ".local", "bin", "butler")))
  )
    return "missing" as const;
  let token = env.BUTLER_API_KEY?.trim();
  if (!token) {
    const base = mac
      ? path.join(home, "Library", "Application Support")
      : path.join(home, ".config");
    const key = path.join(base, "itch", "butler_creds");
    if (!(yield* fs.exists(key))) return "sign-in" as const;
    const stat = yield* fs.stat(key);
    if (
      stat.type !== "File" ||
      stat.size > 4096n ||
      (yield* fs.realPath(key)) !== path.join(yield* fs.realPath(home), path.relative(home, key))
    )
      return "unavailable" as const;
    token = (yield* fs.readFileString(key)).trim();
  }
  if (!token || token.length > 4096 || /\s/u.test(token)) return "sign-in" as const;
  const client = yield* HttpClient.HttpClient;
  const response = yield* client.execute(
    HttpClientRequest.get("https://api.itch.io/credentials/info").pipe(
      HttpClientRequest.bearerToken(Redacted.make(token)),
    ),
  );
  if (response.status === 401 || response.status === 403) return "sign-in" as const;
  return response.status === 200 && isKey(yield* response.json)
    ? ("signed-in" as const)
    : ("unavailable" as const);
}).pipe(
  Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error", credentials: "omit" }),
  Effect.provideService(HttpClient.TracerPropagationEnabled, false),
  Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
  Effect.timeout("5 seconds"),
  Effect.orElseSucceed(() => "unavailable" as const),
);

/** Discovery is distinct from a live session seeing that server. Some providers
 * expose the latter directly and others only support a gateway route check. */
export const checkSessionTools = Effect.fn("StreamSetup.checkSessionTools")(function* (
  check: Effect.Success<typeof makeGameToolProbe>,
  settings: ServerSettings,
  { projectId, toolOverrides }: Pick<OrchestrationV2AppThread, "projectId" | "toolOverrides">,
  session?: {
    readonly routed: (server: string) => Effect.Effect<boolean>;
    readonly loaded: ((server: string) => Effect.Effect<boolean>) | undefined;
  },
) {
  const probe = Effect.fnUntraced(function* ({ id }: { id: string }) {
    const { state, server } = yield* check(settings, projectId, id, toolOverrides);
    if (state !== "available" || !session) return { id, state };
    if (gameProviders.some((p) => p.id === id) && !(yield* session.routed(server))) {
      return { id, state: "refresh" } as const;
    }
    if (!session.loaded) return { id, state };
    return { id, state: (yield* session.loaded(server)) ? "loaded" : "refresh" } as const;
  });
  const tools = yield* Effect.forEach([...gameProviders, ...localEditorTools], probe, {
    concurrency: 4,
  });
  return tools.filter(
    (tool) => tool.state !== "off" || gameProviders.some((p) => p.id === tool.id),
  );
});

export const makeStreamSetup = Effect.gen(function* () {
  const check = yield* makeGameToolProbe;
  const gateway = yield* Effect.serviceOption(McpGateway);
  const signIn = yield* McpSignIn;
  const instances = yield* ProviderInstanceRegistry;
  const threads = yield* ThreadManagementService;
  const sessions = yield* ProviderSessionManagerV2;
  const serverSettings = yield* ServerSettingsService;
  const host = yield* Effect.context<FileSystem.FileSystem | Path.Path | HttpClient.HttpClient>();
  const butler = checkButler.pipe(Effect.provide(host));

  return Effect.fn("StreamSetup.run")(
    function* ({ threadId, action }: StreamSetupInput) {
      if (action === "apply")
        return { action, applied: yield* signIn.applyThreadTools(threadId) } as const;
      const { thread, providerThreads } = yield* threads.getThreadRecords(threadId, [
        "providerThreads",
      ]);
      const { projectId, modelSelection } = thread;
      const { instanceId, model } = modelSelection;
      const instance = yield* instances.getInstance(instanceId);
      const supportsMcp =
        instance?.enabled &&
        (yield* threads.isProviderInstanceEnabledForProject({ instanceId, projectId })) &&
        (yield* instance.orchestrationAdapter.getCapabilities().pipe(
          Effect.map((c) => c.tools.supportsMcpTools),
          Effect.orElseSucceed(() => false),
        ));
      const snapshot = supportsMcp ? yield* instance.snapshot.getSnapshot : undefined;
      if (
        !snapshot?.installed ||
        !snapshot.enabled ||
        snapshot.status === "error" ||
        snapshot.status === "disabled" ||
        snapshot.availability === "unavailable" ||
        snapshot.auth.status === "unauthenticated"
      ) {
        return { action, model, supported: false, tools: [], butler: yield* butler } as const;
      }
      const current = providerThreads.find(
        (row) => row.id === thread.activeProviderThreadId && row.providerInstanceId === instanceId,
      );
      const runtime = current?.providerSessionId
        ? Option.getOrUndefined(yield* sessions.get(current.providerSessionId))
        : undefined;
      const settings = yield* serverSettings.getSettings;
      const apps = runtime?.mcpApps;
      const session =
        current && runtime
          ? {
              routed: Effect.fnUntraced(function* (server: string) {
                if (Option.isNone(gateway)) return false;
                const route = yield* gateway.value.signInTarget(threadId, instanceId, server);
                return (
                  !!route &&
                  gatewayStillAllows(settings, thread, route) &&
                  (yield* gateway.value.routes(threadId, server))
                );
              }),
              loaded: apps
                ? (server: string) =>
                    apps.listTools({ providerThread: current, server }).pipe(
                      Effect.map((tools) => tools.length > 0),
                      Effect.timeout("4 seconds"),
                      Effect.orElseSucceed(() => false),
                    )
                : undefined,
            }
          : undefined;
      const [tools, auth] = yield* Effect.all(
        [checkSessionTools(check, settings, thread, session), butler],
        { concurrency: "unbounded" },
      );
      return {
        action,
        supported: true,
        model,
        tools,
        butler: auth,
      } as const satisfies StreamSetupResult;
    },
    (effect) =>
      effect.pipe(
        Effect.tapError((cause) =>
          Effect.logWarning("Could not check stream tools", { cause: cause._tag }),
        ),
        Effect.mapError(
          () =>
            new AgentToolsListError({ message: "Could not check stream tools for this thread." }),
        ),
      ),
  );
});
