import type {
  ExecutionEnvironmentPlatformOs,
  McpGatewayServers,
  McpServerConfig,
} from "@t3tools/contracts";
import {
  isGamePreset,
  gameProviders,
  localEditorTools,
  localEditorState,
  requestsCharacterMotion,
  type GameProvider,
  type LocalEditorTool,
} from "@t3tools/shared/glitchless";

type Servers = Readonly<Record<string, McpServerConfig>>;

export function connectionFor(
  provider: GameProvider,
  configs: Servers,
  gateway: McpGatewayServers | null,
) {
  // Never treat an identically named custom server as the official provider, or change its grant.
  const key = Object.hasOwn(configs, provider.id)
    ? provider.id
    : (Object.keys(configs).find((name) => {
        const t = configs[name]?.transport;
        return t?.type === "http" && t.url === provider.url;
      }) ?? provider.id);
  const config = configs[key];
  const server = gateway?.servers.find((entry) => entry.name === key);
  if (!config) return { key, state: "available" } as const;
  if (!isGamePreset(config, provider)) return { key, state: "custom" } as const;
  if (!config.enabled) return { key, state: "off" } as const;
  if (!server || !gateway?.enabled || server.unavailable || server.summary !== provider.url) {
    return { key, state: "pending" } as const;
  }
  return { key, state: server.signIn } as const;
}

const mentions = {
  // The app name, cover format and bundled MCP tools work without cloud sign-in.
  glitchless:
    /\bglitchless\b(?![ -]+(?:build|ui|look|board|deck|local|playbots?|playtests?)\b)|\bglitchless_(?!(?:board|deck|playtest|local)\b)[a-z_]+\b/i,
  suno: /\bsuno\b/i,
  elevenlabs: /\b(?:eleven|11)\s*labs\b/i,
  fal: /\bfal(?:\.ai)?\b/i,
  tripo: /\b(?:tripo(?:3d)?|trip\s?io)\b/i,
  meshy: /\bmeshy\b/i,
  uthana: /\buthana\b/i,
};

// Explicit names take priority. Describe optional tools in terms of the
// thing a creator wants to make, without treating the suggestion as consent.
export function requestedProviders(text: string, suggest = false) {
  const named = gameProviders.filter(({ id }) => mentions[id].test(text));
  if (
    !suggest ||
    named.length ||
    /\b(?:no|without|skip|avoid|disable|don't|don’t|existing|offline|synthesi[sz]ed)\b/i.test(text)
  )
    return named;
  // A walk cycle for a 3D character can use its current model. A whole game may need both.
  const needsMotion = requestsCharacterMotion(text);
  const needsModels =
    /\b3d (?:assets?|platformer|adventure|racing game|game|environments?)\b/i.test(text) ||
    (!needsMotion && /\b3d (?:models?|characters?)\b/i.test(text));
  const needs = {
    glitchless: false,
    suno: /\b(?:music|soundtrack|theme song|bgm)\b/i.test(text),
    elevenlabs: /\b(?:voices?|voice[ -]?overs?|narration|sound effects?|sfx)\b/i.test(text),
    fal: /\b(?:concept art|sprite sheets?|background art|illustrations?|generate (?:an? )?image)\b/i.test(
      text,
    ),
    tripo: needsModels || /\btext[ -]to[ -]3d\b/i.test(text),
    meshy: needsModels || /\b(?:image[ -]to[ -]3d|retexture)\b/i.test(text),
    uthana: needsMotion,
  };
  return gameProviders.filter(({ id }) => needs[id]);
}

const editorNames = {
  "roblox-studio": /\broblox[\s_-]+(?:studio|mcp)\b/i,
  "unreal-mcp": /\b(?:unreal(?:[\s_-]+engine)?|ue[45])\b/i,
  "unity-mcp": /\bunity(?:[\s_-]+editor)?\b/i,
  "godot-mcp": /\bgodot\b/i,
  "blender-mcp": /\bblender\b/i,
  "aseprite-mcp": /\baseprite\b/i,
};

/** A newer choice (including Browser or a custom engine) supersedes the starter kit. */
export function gameEditorEngine(
  game?: {
    preferredEngine?: string | undefined;
    starter?: { engine: string } | undefined;
    project?: string | undefined;
  } | null,
) {
  const starter = game?.starter?.engine;
  return (
    game?.preferredEngine?.trim() || (starter && starter !== "undecided" ? starter : game?.project)
  );
}

export function editorForEngine(engine?: string | null) {
  const key = engine?.trim().toLowerCase();
  return localEditorTools.find(
    (tool) =>
      tool.category === "engine" &&
      (key === tool.engineKey || (!!key && editorNames[tool.id].exec(key)?.index === 0)),
  );
}

/** An explicit editor takes priority over the default for this game. */
export function requestedEditorTools(text: string, engine?: string | null) {
  const mentioned = localEditorTools
    .map((tool) => ({ tool, at: text.search(editorNames[tool.id]) }))
    .filter(({ at }) => at !== -1)
    .sort((a, b) => a.at - b.at)
    .map(({ tool }) => tool);
  const pinned = editorForEngine(engine);
  return mentioned.length || !pinned ? mentioned : [pinned];
}

export function missingEditor(
  requested: readonly LocalEditorTool[],
  os: ExecutionEnvironmentPlatformOs,
  configs: Servers,
  gateway: McpGatewayServers | null,
) {
  return requested.find((tool) => {
    const state = localEditorState(tool, os, configs);
    if (state === "custom") return false;
    if (state !== "configured") return true;
    // A gateway listing doesn't launch stdio. Avoid prompting again for a saved bridge.
    return (
      tool.bridge === "http" &&
      gateway?.servers.some(
        (server) =>
          server.name === tool.id && server.summary === tool.url && server.signIn === "unreachable",
      )
    );
  });
}
