import { assert, it } from "@effect/vitest";
import { DEFAULT_SERVER_SETTINGS, McpServerName } from "@t3tools/contracts";
import { localGameServer } from "@t3tools/shared/glitchless";
import { vi } from "vite-plus/test";

import { gatewayStillAllows } from "./mcpGatewayPolicy.ts";
import { resolveAgentTools, scopeLocalGameTools } from "./resolveAgentTools.ts";

const settingsWith = (url: string, authorization: string) => ({
  ...DEFAULT_SERVER_SETTINGS,
  mcpGatewayEnabled: true,
  mcpServers: {
    [McpServerName.make("notes")]: {
      enabled: true,
      transport: {
        type: "http" as const,
        url,
        headers: [{ name: "Authorization", value: authorization, sensitive: true }],
      },
    },
  },
});

const routed = {
  name: McpServerName.make("notes"),
  transport: {
    type: "http" as const,
    url: "https://notes.example/mcp",
    headers: [{ name: "Authorization", value: "Bearer abc123", sensitive: true }],
  },
};

it("allows a route whose config is the configured one with its references expanded", () => {
  const thread = { projectId: null };
  // Sessions route the expanded config; settings keep the references.
  assert.isTrue(
    gatewayStillAllows(settingsWith("${NOTES_URL}", "Bearer ${TOKEN}"), thread, routed),
  );
  assert.isTrue(
    gatewayStillAllows(settingsWith("https://notes.example/mcp", "Bearer abc123"), thread, routed),
  );
  // A changed literal ends the route, as before.
  assert.isFalse(
    gatewayStillAllows(settingsWith("https://notes.example/mcp", "Bearer other"), thread, routed),
  );
  assert.isFalse(
    gatewayStillAllows(settingsWith("${NOTES_URL}", "Token ${TOKEN}"), thread, routed),
  );
});

it("allows Build's own tools in the folder their session gave them", () => {
  vi.stubEnv("GLITCHLESS_BUILD_RUNTIME", "/app/build-tools");
  try {
    const thread = { projectId: null };
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      mcpGatewayEnabled: true,
      mcpServers: {
        "glitchless-local": localGameServer("glitchless-local"),
        "glitchless-ui": localGameServer("glitchless-ui"),
      },
    };
    const commands = (boardRoot?: string) =>
      scopeLocalGameTools(
        resolveAgentTools(settings, null),
        "/games/lake/art",
        false,
        boardRoot,
      ).servers.flatMap(({ name, transport }) =>
        transport.type === "stdio" ? [{ name, transport }] : [],
      );
    const off = {
      ...settings,
      mcpServers: {
        "glitchless-local": { ...localGameServer("glitchless-local"), enabled: false },
        "glitchless-ui": localGameServer("glitchless-local"),
      },
    };
    for (const command of [...commands(), ...commands("/games/lake")]) {
      assert.include(command.transport.args, "--game-root");
      assert.isTrue(gatewayStillAllows(settings, thread, command), command.name);
      assert.isFalse(gatewayStillAllows(off, thread, command), command.name);
      const { transport } = command;
      const ticket = { name: "GLITCHLESS_BOARD_SESSION", value: "1:a", sensitive: true };
      const hosted = { ...transport, env: [...transport.env, ticket] };
      assert.isTrue(gatewayStillAllows(settings, thread, { ...command, transport: hosted }));
      const added = { ...transport, args: [...transport.args, "--other"] };
      assert.isFalse(gatewayStillAllows(settings, thread, { ...command, transport: added }));
    }
  } finally {
    vi.unstubAllEnvs();
  }
});
