import type { ExecutionEnvironmentPlatformOs, McpServerConfig } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { hashTelemetryId } from "./telemetryId.ts";

export const gameProviders = [
  { id: "glitchless", name: "Glitchless", url: "https://api.glitchless.gg/mcp" },
  { id: "suno", name: "Suno", url: "https://api.suno.com/mcp" },
  { id: "elevenlabs", name: "ElevenLabs", url: "https://api.elevenlabs.io/v1/mcp" },
  { id: "fal", name: "fal", url: "https://mcp.fal.ai/mcp-relay" },
  { id: "tripo", name: "Tripo", url: "https://msapi.tripo3d.ai/mcp" },
  { id: "meshy", name: "Meshy", url: "https://mcp.meshy.ai/mcp" },
  { id: "uthana", name: "Uthana", url: "https://mcp.uthana.com/mcp" },
] as const;

export type GameProvider = (typeof gameProviders)[number];

// Share intent detection between optional connection suggestions and the
// motion guide. Menu animation and ordinary video editing need neither.
export function requestsCharacterMotion(text: string) {
  return (
    /\b(?:mo[ -]?cap|motion[ -]capture|(?:text|video)[ -]to[ -]motion|auto[ -]?rig(?:ging)?|character (?:animations?|motion)|(?:walk|run) cycles?|locomotion|retarget(?:ing|ed)? (?:\w+ ){0,3}(?:motions?|animations?|clips?))\b/i.test(
      text,
    ) ||
    (!/\b(?:mouth|facial|face|lip[ -]?sync|eyes?|hair|voice|talking|speak|expressions?)\b/i.test(
      text,
    ) &&
      /\b(?:animate|animating|rig|rigging|animations?|movement|motion|retarget(?:ing|ed)?)\b/i.test(
        text,
      ) &&
      /\b(?:avatars?|characters?|npcs?|humanoids?|skeletons?|fbx|glb|bvh)\b/i.test(text))
  );
}

export const buildRedirect = "http://127.0.0.1:7192/glitchless-oauth.html";
export const buildClient = {
  clientId: "https://www.glitchless.gg/glitchless-build-oauth.json",
  issuer: "https://api.us.elevenlabs.io",
};

// Keep the client, callback and provider endpoints together. A Build preset must
// never silently downgrade from a domain identity to a new anonymous registration.
export const gameOAuth = {
  glitchless: {
    issuer: "https://api.glitchless.gg",
    page: "https://app.glitchless.gg/oauth/authorize",
    token: "https://api.glitchless.gg/oauth/token",
    // Cloud pins our public document locally without fetching its own domain.
  },
  suno: {
    issuer: "https://studio-api-prod.suno.com/api/v2/external/oauth",
    page: "https://studio-api-prod.suno.com/api/v2/external/oauth/authorize/",
    token: "https://studio-api-prod.suno.com/api/v2/external/oauth/token/",
  },
  elevenlabs: {
    issuer: buildClient.issuer,
    page: "https://elevenlabs.io/app/oauth/authorize",
    token: "https://api.us.elevenlabs.io/v1/oauth/token",
  },
  fal: {
    issuer: "https://authkit.fal.ai",
    page: "https://authkit.fal.ai/oauth2/authorize",
    token: "https://authkit.fal.ai/oauth2/token",
  },
  tripo: {
    issuer: "https://oauth.tripo3d.ai",
    page: "https://oauth.tripo3d.ai/oauth2/auth",
    token: "https://oauth.tripo3d.ai/oauth2/token",
    registration: "https://oauth.tripo3d.ai/oauth2/register",
  },
  meshy: {
    issuer: "https://api.meshy.ai",
    page: "https://www.meshy.ai/oauth/authorize",
    token: "https://api.meshy.ai/openapi/oauth/token",
    // Meshy advertises client documents but answers ours with invalid_client.
    registration: "https://api.meshy.ai/openapi/oauth/register",
  },
  uthana: {
    issuer: "https://uthana.com",
    page: "https://uthana.com/oauth/authorize",
    token: "https://uthana.com/oauth/token",
    registration: "https://uthana.com/oauth/register",
  },
} as const satisfies Record<
  GameProvider["id"],
  {
    issuer: string;
    page: string;
    token: string;
    registration?: string;
  }
>;

export function buildSignInMethod(
  provider: GameProvider,
  discovery: {
    readonly issuer: string;
    readonly authorizationEndpoint: string;
    readonly tokenEndpoint: string;
    readonly registrationEndpoint: string | undefined;
    readonly supportsClientDocument: boolean;
  },
) {
  const expected = gameOAuth[provider.id];
  if (
    discovery.issuer.replace(/\/$/u, "") !== expected.issuer ||
    discovery.authorizationEndpoint !== expected.page ||
    discovery.tokenEndpoint !== expected.token
  )
    return null;
  if ("registration" in expected) {
    return expected.registration === discovery.registrationEndpoint ? "register" : null;
  }
  return discovery.supportsClientDocument ? "document" : null;
}

// The desktop bridge opens only the provider's sign-in page for its own resource.
export function buildAuthorizationRequest(value: string) {
  if (value.length > 16_384 || !URL.canParse(value)) return null;
  const url = new URL(value);
  const single = (key: string) => {
    const values = url.searchParams.getAll(key);
    return values.length === 1 ? values[0] : undefined;
  };
  const provider = gameProviders.find((p) => p.url === single("resource"));
  const state = single("state");
  if (
    !provider ||
    url.username ||
    url.password ||
    url.hash ||
    url.origin + url.pathname !== gameOAuth[provider.id].page ||
    single("redirect_uri") !== buildRedirect ||
    single("response_type") !== "code" ||
    !single("client_id") ||
    (!("registration" in gameOAuth[provider.id]) && single("client_id") !== buildClient.clientId) ||
    single("code_challenge_method") !== "S256" ||
    !/^[\w-]{43}$/u.test(single("code_challenge") ?? "") ||
    !state ||
    !/^[\w-]{22,128}$/u.test(state)
  )
    return null;
  return { authorizationUrl: url.href, redirectUri: buildRedirect, state, provider };
}

export function buildScopes(
  url: string,
  advertised: readonly string[],
  clientId = buildClient.clientId,
) {
  const provider = gameProviders.find((entry) => entry.url === url);
  if (provider?.id === "glitchless") {
    return advertised.filter((scope) => ["read", "dashboard", "manage"].includes(scope));
  }
  if (provider?.id === "elevenlabs" && clientId !== buildClient.clientId) {
    // Keep the existing permission set for independently registered clients.
    return advertised.filter((scope) =>
      [
        "text_to_speech",
        "voice_generation",
        "speech_history_read",
        "user_read",
        "offline_access",
      ].includes(scope),
    );
  }
  if (!provider) return advertised;
  // Request each advertised creative MCP scope once. One metadata entry must
  // contain one OAuth scope token. No list (Meshy) uses the provider's default.
  return [...new Set(advertised.filter((scope) => /^[\x21\x23-\x5b\x5d-\x7e]+$/u.test(scope)))];
}

export function isGamePreset(config: McpServerConfig, provider: GameProvider) {
  const { transport } = config;
  return (
    transport.type === "http" &&
    transport.url === provider.url &&
    transport.headers.length === 0 &&
    (provider.id === "elevenlabs"
      ? transport.oauth?.clientId === buildClient.clientId &&
        transport.oauth.issuer === buildClient.issuer &&
        !transport.oauth.clientSecret &&
        !transport.oauth.tokenEndpoint
      : !transport.oauth)
  );
}

export function gameServer(provider: GameProvider): McpServerConfig {
  return {
    enabled: true,
    transport: {
      type: "http",
      url: provider.url,
      headers: [],
      ...(provider.id === "elevenlabs" ? { oauth: buildClient } : {}),
    },
  };
}

export const localGameTools = ["glitchless-local", "glitchless-ui"] as const;

// The local References viewer and every helper share this opaque key.
// Neither project paths nor thread IDs need to travel with saved captures.
export const referenceProjectKey = (id: string) => hashTelemetryId("references:" + id);

// All six connections are opt-in. Native adapters use the installed editors on
// the environment machine without a package runner, download or editor plug-in.
export const localEditorTools = [
  {
    id: "roblox-studio",
    name: "Roblox Studio",
    category: "engine",
    engineKey: "roblox",
    description: msg("Inspect places and test changes in Studio."),
    docs: "https://create.roblox.com/docs/studio/mcp",
    setup: msg(
      "Open a place. In Assistant, choose … → Manage MCP Servers and enable Studio as an MCP server. Keep Studio open.",
    ),
    bridge: "studio",
  },
  {
    id: "unreal-mcp",
    name: "Unreal Engine",
    category: "engine",
    engineKey: "unreal",
    description: msg("Work on levels and assets in Unreal Editor."),
    docs: "https://dev.epicgames.com/documentation/en-us/unreal-engine/unreal-mcp-in-unreal-editor?application_version=5.8",
    setup: msg(
      "In UE 5.8 or later, enable Unreal MCP and the toolsets you need in Plugins. Restart the editor and check Auto Start Server under Model Context Protocol in Editor Preferences.",
    ),
    bridge: "http",
    url: "http://127.0.0.1:8000/mcp",
  },
  {
    id: "unity-mcp",
    name: "Unity",
    category: "engine",
    engineKey: "unity",
    description: msg("Edit scenes and inspect objects in Unity."),
    docs: "https://coplaydev.github.io/unity-mcp/getting-started/install",
    setup: msg(
      "Follow CoplayDev’s guide to add MCP for Unity. In Window → MCP for Unity, start the local HTTP server and check the address.",
    ),
    bridge: "http",
    url: "http://127.0.0.1:8080/mcp",
  },
  {
    id: "godot-mcp",
    name: "Godot",
    category: "engine",
    engineKey: "godot",
    description: msg("Run a Godot project and read its debug output."),
    docs: "https://docs.godotengine.org/en/stable/tutorials/editor/command_line_tutorial.html",
    setup: msg(
      "Build uses your installed Godot 4 to check scripts and run short, muted playtests. No plug-in needed.",
    ),
    bridge: "native",
    tool: "godot_project",
  },
  {
    id: "blender-mcp",
    name: "Blender",
    category: "editor",
    description: msg("Inspect scenes, simplify meshes and export 3D models."),
    docs: "https://docs.blender.org/manual/en/latest/advanced/command_line/arguments.html",
    setup: msg(
      "Build uses your installed Blender in the background. It works on files in your game and leaves your open scene alone.",
    ),
    bridge: "native",
    tool: "blender_scene",
  },
  {
    id: "aseprite-mcp",
    name: "Aseprite",
    category: "editor",
    description: msg("Inspect layers and export animations as sprite sheets."),
    docs: "https://www.aseprite.org/docs/cli/",
    setup: msg(
      "Build uses your installed Aseprite to work with sprite files in your game. No plug-in needed.",
    ),
    bridge: "native",
    tool: "aseprite_sprite",
  },
] as const;

export type LocalEditorTool = (typeof localEditorTools)[number];

export function localEditorServer(
  tool: LocalEditorTool,
  os: ExecutionEnvironmentPlatformOs,
): McpServerConfig | undefined {
  if (tool.bridge === "http") {
    return { enabled: true, transport: { type: "http", url: tool.url, headers: [] } };
  }
  if (tool.bridge === "native") {
    return {
      enabled: true,
      transport: { type: "stdio", command: "glitchless-build-tools", args: [tool.id], env: [] },
    };
  }
  // The Windows helper is a shell script in the user's profile. Leave it to guided setup.
  if (tool.bridge === "studio" && os === "darwin") {
    return {
      enabled: true,
      transport: {
        type: "stdio",
        command: "/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP",
        args: [],
        env: [],
      },
    };
  }
  return undefined;
}

/** Aliases belong to their creator too. Never opt them into preset management. */
export function localEditorState(
  tool: LocalEditorTool,
  os: ExecutionEnvironmentPlatformOs,
  configs: Readonly<Record<string, McpServerConfig>>,
) {
  const preset = localEditorServer(tool, os)?.transport;
  const config = configs[tool.id];
  if (config) {
    const saved = config.transport;
    const exact =
      preset &&
      (saved.type === "http"
        ? preset.type === "http" &&
          saved.url === preset.url &&
          !saved.headers.length &&
          !saved.oauth
        : preset.type === "stdio" &&
          saved.command === preset.command &&
          saved.args.length === preset.args.length &&
          saved.args.every((arg, i) => arg === preset.args[i]) &&
          !saved.env.length);
    return !exact ? "custom" : config.enabled ? "configured" : "off";
  }
  for (const [name, { transport }] of Object.entries(configs)) {
    // Common names in editor guides include UnityMCP, Roblox_Studio and blender.
    const alias = name.toLowerCase().replace(/[-_]/g, "");
    if (alias === tool.id.replaceAll("-", "") || alias === tool.id.split("-")[0]) return "custom";
    if (
      preset?.type === "http" &&
      transport.type === "http" &&
      (transport.url === preset.url ||
        transport.url === preset.url.replace("127.0.0.1", "localhost"))
    )
      return "custom";
    if (
      preset?.type === "stdio" &&
      transport.type === "stdio" &&
      transport.command === preset.command &&
      (tool.bridge !== "native" || transport.args[0] === tool.id)
    )
      return "custom";
  }
  return "missing";
}

export function localGameServer(name: (typeof localGameTools)[number]): McpServerConfig {
  return {
    enabled: true,
    transport: { type: "stdio", command: "glitchless-build-tools", args: [name], env: [] },
  };
}

export function initialBuildSettings() {
  return {
    defaultRuntimeMode: "auto" as const,
    mcpGatewayEnabled: true,
    mcpServers: {
      glitchless: gameServer(gameProviders[0]),
      "glitchless-local": localGameServer("glitchless-local"),
      "glitchless-ui": localGameServer("glitchless-ui"),
    },
  };
}

/** An editor's connection is there only while the editor is open, so say that and not the transport error. */
export function editorNotOpen(server: string, error: string) {
  const editor = localEditorTools.find(({ id }) => id === server);
  return editor && /127\.0\.0\.1|localhost|initialize request|connection refused/i.test(error)
    ? `${editor.name} is not open, or its connection is off, so this chat cannot use its tools. Open the project in ${editor.name}, then send another message.`
    : undefined;
}
