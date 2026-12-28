import type { ProjectId, ServerSettings, ThreadToolOverrides } from "@t3tools/contracts";
import { applyThreadToolOverrides } from "@t3tools/shared/agentTools";
import {
  gameProviders,
  isGamePreset,
  localEditorServer,
  localEditorState,
  localEditorTools,
} from "@t3tools/shared/glitchless";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { McpClient, McpProtocol } from "effect/ai";
import { FetchHttpClient, HttpClient } from "effect/http";
import { ChildProcessSpawner } from "effect/process";
import { checkBridge } from "./EditorConnection.ts";
import { McpClientOAuth } from "./McpClientOAuth.ts";

// A nonempty catalog from the exact preset confirms discovery, never entitlement to a paid call.
const listCatalog = Effect.fn("GameToolProbe.listCatalog")(
  function* (
    url: string,
    token: string,
    protocol:
      | typeof McpProtocol.v2025_06_18
      | typeof McpProtocol.v2025_11_25
      | typeof McpProtocol.v2025_03_26,
  ) {
    const channel = yield* McpClient.http({
      url,
      protocol,
      maxMessageBytes: 2_097_152,
      headers: { Authorization: "Bearer " + token },
    });
    const client = yield* McpClient.make({
      name: "glitchless-build",
      version: "1.0.0",
      timeout: "4 seconds",
    }).pipe(Effect.provideService(McpClient.Transport, channel));
    const tools = yield* client.listTools({ limits: { maxPages: 8, maxItems: 1000 } });
    return tools.length ? ("available" as const) : ("unavailable" as const);
  },
  Effect.scoped,
  Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error", credentials: "omit" }),
  Effect.provideService(HttpClient.TracerPropagationEnabled, false),
  Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
);

// The provider can negotiate a different revision than Build's preflight.
// Only retry an incompatible read-only handshake, within the same deadline.
const discover = Effect.fn("GameToolProbe.discover")(
  function* (url: string, token: string) {
    for (const protocol of [
      McpProtocol.v2025_06_18,
      McpProtocol.v2025_11_25,
      McpProtocol.v2025_03_26,
    ]) {
      const result = yield* listCatalog(url, token, protocol).pipe(
        Effect.catchIf(
          ({ reason }) =>
            reason._tag === "UnsupportedError" ||
            // Tripo answers a revision it does not speak with a bare 400 instead of its own revision.
            (reason._tag === "HttpError" && reason.status === 400),
          () => Effect.succeed("incompatible" as const),
        ),
      );
      if (result !== "incompatible") return result;
    }
    return "unavailable" as const;
  },
  Effect.catch(({ reason }) =>
    Effect.succeed(
      reason._tag === "HttpError" && (reason.status === 401 || reason.status === 403)
        ? ("sign-in" as const)
        : ("unavailable" as const),
    ),
  ),
);

export const gameToolProbeWithAuth = Effect.fn("GameToolProbe.make")(function* (
  accessToken: McpClientOAuth["Service"]["accessToken"] | undefined,
) {
  const http = yield* Effect.serviceOption(HttpClient.HttpClient);
  const spawner = yield* Effect.serviceOption(ChildProcessSpawner.ChildProcessSpawner);
  const os = (yield* HostProcess.Platform) === "darwin" ? "darwin" : "unknown";
  return Effect.fn("GameToolProbe.check")(function* (
    settings: ServerSettings,
    projectId: ProjectId | null,
    tool: string,
    overrides?: ThreadToolOverrides,
  ) {
    const { mcpServers } = applyThreadToolOverrides(
      resolveProjectSettings(settings, projectId).settings,
      overrides,
    );
    const editor = localEditorTools.find((entry) => entry.id === tool);
    if (editor) {
      const preset = localEditorServer(editor, os);
      const state = localEditorState(editor, os, mcpServers);
      if (state === "custom") return { state, server: tool } as const;
      if (!preset || state !== "configured") return { state: "off", server: tool } as const;
      if (Option.isNone(spawner) || Option.isNone(http))
        return { state: "unavailable", server: tool } as const;
      const ready = yield* checkBridge(editor, preset.transport).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner.value),
        Effect.provideService(HttpClient.HttpClient, http.value),
      );
      return { state: ready ? "available" : "unavailable", server: tool } as const;
    }
    const provider = gameProviders.find(({ id }) => id === tool);
    if (!provider) return { state: "unavailable", server: tool } as const;
    const server = Object.hasOwn(mcpServers, tool)
      ? tool
      : (Object.keys(mcpServers).find((key) => {
          const transport = mcpServers[key]?.transport;
          return transport?.type === "http" && transport.url === provider.url;
        }) ?? tool);
    const config = mcpServers[server];
    if (config && !isGamePreset(config, provider)) return { state: "custom", server } as const;
    if (!config?.enabled || !settings.mcpGatewayEnabled) return { state: "off", server } as const;
    if (!accessToken || Option.isNone(http)) return { state: "unavailable", server } as const;
    const state = yield* accessToken({ name: server, transport: config.transport }).pipe(
      Effect.flatMap((token) =>
        token ? discover(provider.url, token) : Effect.succeed("sign-in" as const),
      ),
      Effect.provideService(HttpClient.HttpClient, http.value),
      Effect.timeout("7 seconds"),
      Effect.orElseSucceed(() => "unavailable" as const),
    );
    return { state, server };
  });
});

export const makeGameToolProbe = Effect.gen(function* () {
  const oauth = yield* Effect.serviceOption(McpClientOAuth);
  return yield* gameToolProbeWithAuth(Option.getOrUndefined(oauth)?.accessToken);
});
