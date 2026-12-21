import {
  type EditorConnectionRequest,
  type EditorConnectionResult,
  type McpServerConfig,
  type ServerSettings,
  ServerSettingsError,
  isManagedSettingPath,
} from "@t3tools/contracts";
import {
  localEditorServer,
  localEditorState,
  localEditorTools,
  type LocalEditorTool,
} from "@t3tools/shared/glitchless";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import { McpClient, McpProtocol } from "effect/ai";
import { FetchHttpClient, HttpClient } from "effect/http";
import { ChildProcess } from "effect/process";
import type { ServerSettingsService } from "../serverSettings.ts";

// Only the catalog supplies transports. Never execute a saved command, send a credential,
// follow a redirect or call an editor tool to discover whether the bridge is available.
export function checkBridge(tool: LocalEditorTool, transport: McpServerConfig["transport"]) {
  const protocol = McpProtocol.v2025_06_18;
  return Effect.gen(function* () {
    const env = yield* HostProcess.Environment;
    const native = tool.bridge === "native";
    const entry = env.GLITCHLESS_BUILD_RUNTIME;
    if (native && !entry) return false;
    const runtime = yield* HostProcess.ExecutablePath;
    const channel = yield* transport.type === "http"
      ? McpClient.http({ url: transport.url, protocol, maxMessageBytes: 2_097_152 })
      : McpClient.stdio({
          command: ChildProcess.make(
            native ? runtime : transport.command,
            native && entry ? [entry, tool.id] : [],
            {
              shell: false,
              extendEnv: false,
              env: {
                HOME: env.HOME,
                TMPDIR: env.TMPDIR,
                PATH: "/usr/bin:/bin",
                ...(native ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
              },
              cwd: "/",
              stderr: "ignore",
            },
          ),
          protocol,
          maxMessageBytes: 2_097_152,
        });
    const client = yield* McpClient.make({
      name: "glitchless-build",
      version: "1.0.0",
      timeout: "4 seconds",
    }).pipe(Effect.provideService(McpClient.Transport, channel));
    const tools = yield* client.listTools({ limits: { maxPages: 8, maxItems: 1000 } });
    if (native)
      return client.serverInfo?.name === tool.id && tools.some((item) => item.name === tool.tool);
    if (tool.id === "roblox-studio")
      return tools.some((item) => item.name === "list_roblox_studios");
    if (tools.length === 0) return false;
    // Both ports are common dev-server defaults. Require the published MCP identity,
    // not a substring such as "unity" (also present in "community").
    const expected = tool.id === "unity-mcp" ? "mcp-for-unity-server" : "unreal-mcp";
    return client.serverInfo?.name === expected;
  }).pipe(
    Effect.scoped,
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error", credentials: "omit" }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
    Effect.timeout("6 seconds"),
    Effect.orElseSucceed(() => false),
  );
}

export const editorConnection = Effect.fn("EditorConnection.run")(function* (
  settings: ServerSettingsService["Service"],
  input: EditorConnectionRequest,
) {
  const tool = localEditorTools.find((entry) => entry.id === input.id);
  if (!tool) return { state: "missing" } as const;
  const os = (yield* HostProcess.Platform) === "darwin" ? "darwin" : "unknown";
  const preset = localEditorServer(tool, os);
  const read = (current: ServerSettings) => localEditorState(tool, os, current.mcpServers);
  const state = read(yield* settings.getSettings);
  if (state === "custom" || !preset) return { state: "custom" } as const;
  const policy = settings.managedPolicy;
  if (policy && isManagedSettingPath(policy, "mcpServers." + tool.id)) {
    return yield* new ServerSettingsError({
      settingsPath: "",
      operation: "write-managed-setting",
      managedSetting: "mcpServers." + tool.id,
      managedBy: policy.organization,
    });
  }
  if (input.action === "disable" || input.action === "check") {
    if (state !== "configured") return { state } as const;
  }
  const enabled = input.action !== "disable";
  if (enabled && !(yield* checkBridge(tool, preset.transport)))
    return { state: "offline" } as const;
  if (!enabled || state !== "configured") {
    yield* settings.updateSettings(
      { mcpServers: { [tool.id]: { ...preset, enabled } } },
      (current) => read(current) === state,
    );
  } else if (read(yield* settings.getSettings) !== state) return { state: "custom" } as const;
  return { state: enabled ? "connected" : "off" } satisfies EditorConnectionResult;
});
