import { EditorConnectionRequest, McpServerConfig } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import {
  gameOAuth,
  gameProviders,
  gameServer,
  initialBuildSettings,
  isGamePreset,
  localEditorServer,
  localEditorState,
  localEditorTools,
  localGameTools,
  requestsCharacterMotion,
} from "./glitchless.ts";

const isEditorRequest = Schema.is(EditorConnectionRequest);
const isMcpConfig = Schema.is(McpServerConfig);

it("keeps hosted Uthana opt-in and preserves custom servers and credentials", () => {
  const provider = gameProviders.find(({ id }) => id === "uthana")!;
  expect(Object.hasOwn(initialBuildSettings().mcpServers, provider.id)).toBe(false);
  const config = gameServer(provider);
  expect(config.transport).toEqual({
    type: "http",
    url: "https://mcp.uthana.com/mcp",
    headers: [],
  });
  expect(isGamePreset(config, provider)).toBe(true);
  if (config.transport.type !== "http") throw new Error("Expected hosted Uthana");
  for (const transport of [
    { ...config.transport, url: provider.url + "/custom" },
    { ...config.transport, oauth: { clientId: "private-app" } },
    { ...config.transport, headers: [{ name: "custom", value: "test", sensitive: false }] },
  ]) {
    expect(isGamePreset({ ...config, transport }, provider)).toBe(false);
  }
});

it("distinguishes character motion from unrelated animation and video", () => {
  for (const text of [
    "Animate an NPC",
    "Auto-rig this mesh",
    "Mocap from this clip",
    "Video to motion",
    "Retarget this FBX",
    "Generate a walk cycle",
  ])
    expect(requestsCharacterMotion(text), text).toBe(true);
  for (const text of [
    "Animate a button",
    "Menu animations",
    "Animate the character's mouth",
    "Trim this video",
    "Make a character",
    "Fix camera motion",
    "Retarget the enemies",
  ])
    expect(requestsCharacterMotion(text), text).toBe(false);
});

describe("local editor tools", () => {
  const [roblox, unreal, unity, godot, blender, aseprite] = localEditorTools;

  it("keeps the six editors out of first-run, bundled servers and OAuth presets", () => {
    expect(gameProviders.map(({ id }) => id)).toEqual([
      "glitchless",
      "suno",
      "elevenlabs",
      "fal",
      "tripo",
      "meshy",
      "uthana",
    ]);
    expect(localGameTools).toEqual(["glitchless-local", "glitchless-ui"]);
    expect(localEditorTools.map(({ id }) => id)).toEqual([
      "roblox-studio",
      "unreal-mcp",
      "unity-mcp",
      "godot-mcp",
      "blender-mcp",
      "aseprite-mcp",
    ]);
    expect([roblox.engineKey, unreal.engineKey, unity.engineKey, godot.engineKey]).toEqual([
      "roblox",
      "unreal",
      "unity",
      "godot",
    ]);
    expect([blender.category, aseprite.category]).toEqual(["editor", "editor"]);
    for (const tool of localEditorTools) {
      expect(Object.hasOwn(initialBuildSettings().mcpServers, tool.id)).toBe(false);
      expect(Object.hasOwn(gameOAuth, tool.id)).toBe(false);
      expect(new URL(tool.docs).protocol).toBe("https:");
      expect(tool.setup.length).toBeGreaterThan(0);
    }
  });

  it("only offers installed or credential-free loopback bridges", () => {
    for (const tool of localEditorTools) {
      const config = localEditorServer(tool, "darwin");
      expect(isEditorRequest({ id: tool.id, action: "connect" })).toBe(true);
      expect(isMcpConfig(config)).toBe(true);
      expect(config?.transport).toEqual(
        tool.bridge === "http"
          ? { type: "http", url: tool.url, headers: [] }
          : tool.bridge === "native"
            ? { type: "stdio", command: "glitchless-build-tools", args: [tool.id], env: [] }
            : {
                type: "stdio",
                command: "/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP",
                args: [],
                env: [],
              },
      );
      if (tool.bridge === "http") expect(new URL(tool.url).hostname).toBe("127.0.0.1");
    }
    expect(localEditorServer(roblox, "windows")).toBeUndefined();
    expect(localEditorServer(roblox, "linux")).toBeUndefined();
    expect(isEditorRequest({ id: "http://localhost:8000", action: "connect" })).toBe(false);
  });

  it("distinguishes built-in editors from one another and protects modified args, aliases and env", () => {
    const configs = initialBuildSettings().mcpServers;
    for (const tool of [godot, blender, aseprite]) {
      const preset = localEditorServer(tool, "darwin");
      if (preset?.transport.type !== "stdio") throw new Error("Missing native bridge");
      const state = (transport: McpServerConfig["transport"]) =>
        localEditorState(tool, "darwin", {
          ...configs,
          [tool.id]: { enabled: true, transport },
        });
      expect(localEditorState(tool, "darwin", configs)).toBe("missing");
      expect(localEditorState(tool, "darwin", { mine: preset })).toBe("custom");
      expect(state(preset.transport)).toBe("configured");
      expect(state({ ...preset.transport, args: [tool.id, "extra"] })).toBe("custom");
      expect(state({ ...preset.transport, args: ["glitchless-local"] })).toBe("custom");
      expect(
        state({ ...preset.transport, env: [{ name: "CUSTOM", value: "1", sensitive: false }] }),
      ).toBe("custom");
    }
  });

  it("leaves same-name servers, aliases, credentials and modified transports with their owner", () => {
    const studio = localEditorServer(roblox, "darwin");
    const http = localEditorServer(unity, "linux");
    if (studio?.transport.type !== "stdio" || http?.transport.type !== "http")
      throw new Error("Missing preset");
    const variable = { name: "local", value: "test", sensitive: false };
    for (const transport of [
      { ...studio.transport, command: "my-studio" },
      { ...studio.transport, args: ["custom"] },
      { ...studio.transport, env: [variable] },
      http.transport,
    ])
      expect(
        localEditorState(roblox, "darwin", { [roblox.id]: { enabled: false, transport } }),
      ).toBe("custom");
    for (const transport of [
      { ...http.transport, headers: [variable] },
      { ...http.transport, url: http.transport.url + "/alternate" },
      { ...http.transport, oauth: { clientId: "private-app" } },
      studio.transport,
    ])
      expect(localEditorState(unity, "linux", { [unity.id]: { enabled: true, transport } })).toBe(
        "custom",
      );
    expect(localEditorState(blender, "linux", { [blender.id]: studio })).toBe("custom");
    expect(localEditorState(unity, "linux", { Unity_MCP: studio })).toBe("custom");
    expect(localEditorState(unity, "linux", { UnityMCP: studio })).toBe("custom");
    expect(localEditorState(blender, "darwin", { blender: studio })).toBe("custom");
    expect(localEditorState(unity, "linux", { mine: http })).toBe("custom");
    expect(localEditorState(roblox, "darwin", { mine: studio })).toBe("custom");
    expect(localEditorState(roblox, "linux", { [roblox.id]: studio })).toBe("custom");
    expect(localEditorState(roblox, "darwin", { [roblox.id]: studio })).toBe("configured");
    expect(localEditorState(unity, "linux", { [unity.id]: { ...http, enabled: false } })).toBe(
      "off",
    );
    expect(localEditorState(unity, "linux", {})).toBe("missing");
  });
});
