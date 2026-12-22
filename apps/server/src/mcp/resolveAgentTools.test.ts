import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import { isAgentMcpServerOff } from "@t3tools/shared/agentTools";
import { describe, expect, it, vi } from "vite-plus/test";
import { buildSkillKey } from "@t3tools/shared/gameSkills";
import { speechGame } from "./McpGateway.ts";
import { observeSpeech } from "./McpGatewayHttp.ts";
import {
  localEditorTools,
  localEditorServer,
  localGameServer,
  referenceProjectKey,
} from "@t3tools/shared/glitchless";

import {
  listAgentTools,
  resolveAgentTools,
  scopeGameEditors,
  scopeLocalGameTools,
} from "./resolveAgentTools.ts";

it("binds speech to the enabled game and resolves the packaged observer without a network call", () => {
  const entry = new URL(
    "../../../../packages/glitchless-tools/bin/glitchless-build-tools",
    import.meta.url,
  ).href;
  vi.stubEnv("GLITCHLESS_BUILD_RUNTIME", entry);
  try {
    const tools = resolveAgentTools(
      {
        ...DEFAULT_SERVER_SETTINGS,
        mcpServers: { "glitchless-local": localGameServer("glitchless-local") },
      },
      null,
    );
    const scoped = scopeLocalGameTools(tools, "/games/my #1", false);
    expect(speechGame(tools)).toBeUndefined();
    expect(
      speechGame({ ...scoped, disabledSkills: [buildSkillKey("realistic-humans")] }),
    ).toBeUndefined();
    const game = speechGame(scoped);
    expect(game).toBe("file:///games/my%20%231");
    const body = new TextEncoder().encode(
      JSON.stringify({
        id: 1,
        method: "tools/call",
        params: { name: "creative_generate_speech", arguments: { text: "[angry] Hey" } },
      }),
    );
    expect(observeSpeech(entry, undefined, body, "application/json")).toBeUndefined();
    expect(observeSpeech(entry, game, body, "application/json")).toBeTypeOf("function");
  } finally {
    vi.unstubAllEnvs();
  }
});

it("gives only the board adapter the parent path while keeping helper tools in their own folder", () => {
  const entry = "/app/build-tools";
  vi.stubEnv("GLITCHLESS_BUILD_RUNTIME", entry);
  try {
    const tools = resolveAgentTools(
      {
        ...DEFAULT_SERVER_SETTINGS,
        mcpServers: {
          board: localGameServer("glitchless-local"),
          references: localGameServer("glitchless-ui"),
        },
      },
      null,
    );
    const scoped = scopeLocalGameTools(
      tools,
      "/games/art/concept-tree-q12we3",
      false,
      "/games/art",
    );
    expect(scoped.servers[0]?.transport).toMatchObject({
      args: [
        entry,
        "glitchless-local",
        "--game-root",
        "file:///games/art/concept-tree-q12we3",
        "--board-root",
        "file:///games/art",
      ],
    });
    expect(scoped.servers[1]?.transport).toMatchObject({
      args: [entry, "glitchless-ui", "--game-root", "file:///games/art/concept-tree-q12we3"],
    });
  } finally {
    vi.unstubAllEnvs();
  }
});

it("identifies reference saves across the lead and helper folders only for the bundled library", () => {
  vi.stubEnv("GLITCHLESS_BUILD_RUNTIME", "/app/build-tools");
  try {
    const key = "GLITCHLESS_UI_PROJECT";
    const builtin = localGameServer("glitchless-ui");
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      mcpServers: {
        "glitchless-ui": builtin,
        "glitchless-local": localGameServer("glitchless-local"),
        custom: builtin,
      },
    };
    const scoped = (id: string | null, dir: string) =>
      scopeLocalGameTools(
        resolveAgentTools(settings, id ? ProjectId.make(id) : null),
        dir,
        false,
      ).servers.flatMap(({ name, transport }) =>
        transport.type === "stdio"
          ? transport.env.filter((e) => e.name === key).map((e) => [name, e.value])
          : [],
      );
    const lead = scoped("game", "/games/main");
    expect(lead).toEqual([["glitchless-ui", referenceProjectKey("game")]]);
    expect(scoped("game", "/games/main/concept-helper-123456")).toEqual(lead);
    expect(scoped("another", "/games/other")).not.toEqual(lead);
    expect(scoped(null, "/games/main")).toEqual([]);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("scopes native editor MCPs to the selected game and omits them outside a project", () => {
  const entry = "/app/build-tools";
  vi.stubEnv("GLITCHLESS_BUILD_RUNTIME", entry);
  try {
    for (const tool of localEditorTools) {
      if (tool.bridge !== "native") continue;
      const preset = localEditorServer(tool, "darwin");
      if (!preset) throw new Error("Missing editor");
      const tools = resolveAgentTools(
        { ...DEFAULT_SERVER_SETTINGS, mcpServers: { [tool.id]: preset } },
        null,
      );
      expect(scopeLocalGameTools(tools, null, false).servers).toHaveLength(0);
      expect(scopeLocalGameTools(tools, "/games/my #1", false).servers[0]?.transport).toMatchObject(
        {
          type: "stdio",
          args: [entry, tool.id, "--game-root", "file:///games/my%20%231"],
        },
      );
    }
  } finally {
    vi.unstubAllEnvs();
  }
});

const projectId = ProjectId.make("project-a");
const claude = ProviderInstanceId.make("claudeAgent");
const codex = ProviderInstanceId.make("codex");

const skill = (name: string, enabled = true) => ({ name, path: `/skills/${name}`, enabled });
const provider = (
  instanceId: ProviderInstanceId,
  skills: ReturnType<typeof skill>[],
): ServerProvider => ({ instanceId, skills }) as unknown as ServerProvider;

const settings = {
  ...DEFAULT_SERVER_SETTINGS,
  mcpServers: {
    github: {
      enabled: false,
      transport: { type: "http", url: "https://api.example.com/mcp", headers: [] },
    },
    docs: {
      enabled: true,
      transport: { type: "stdio", command: "node", args: ["docs.mjs"], env: [] },
    },
  },
  disabledSkills: ["grill-me"],
  projectSettingsOverrides: {
    [projectId]: {
      mcpServers: {
        tracker: {
          enabled: true,
          transport: { type: "stdio", command: "tracker-mcp", args: [], env: [] },
        },
      },
    },
  },
} satisfies ServerSettings;

it("starts only relevant stock editor bridges for managed games, keeping explicit choices", () => {
  const unreal = localEditorServer(
    localEditorTools.find((tool) => tool.id === "unreal-mcp")!,
    "darwin",
  )!;
  const unity = localEditorServer(
    localEditorTools.find((tool) => tool.id === "unity-mcp")!,
    "darwin",
  )!;
  const enabled = {
    ...DEFAULT_SERVER_SETTINGS,
    mcpServers: {
      "unreal-mcp": unreal,
      "unity-mcp": unity,
      studio: unreal,
      docs: settings.mcpServers.docs,
    },
  };
  const tools = resolveAgentTools(enabled, projectId);
  const files = ["index.html", "glitchless.build.json"];
  const web = scopeGameEditors(tools, files, undefined, undefined);
  expect(web.servers.map((item) => item.name)).toEqual(["docs", "studio"]);
  expect(web.fingerprint).not.toBe(tools.fingerprint);
  expect(scopeGameEditors(tools, ["index.html"], undefined, undefined)).toBe(tools);
  expect(scopeGameEditors(tools, ["glitchless.build.json"], undefined, undefined)).toBe(tools);
  expect(
    scopeGameEditors(tools, [...files, "Game.uproject"], undefined, undefined).servers.map(
      (s) => s.name,
    ),
  ).toEqual(["docs", "studio", "unreal-mcp"]);
  expect(
    scopeGameEditors(
      tools,
      files,
      { mcpServers: { "unreal-mcp": { enabled: true } } },
      { mcpServers: { "unity-mcp": true } },
    ),
  ).toBe(tools);
  expect(
    scopeGameEditors(
      tools,
      files,
      { gameDirection: { engine: "Unity", revision: 1, current: "" } },
      undefined,
    ).servers.map((s) => s.name),
  ).toEqual(["docs", "studio", "unity-mcp"]);
  const custom = resolveAgentTools(
    {
      ...enabled,
      mcpServers: {
        "unreal-mcp": {
          enabled: true,
          transport: { type: "http", url: "http://127.0.0.1:9001/mcp", headers: [] },
        },
      },
    },
    projectId,
  );
  expect(scopeGameEditors(custom, files, undefined, undefined)).toBe(custom);
});

describe("listAgentTools", () => {
  it("shows the thread's switches next to what settings give", () => {
    const overrides = { mcpServers: { github: true, docs: false }, skills: { "grill-me": true } };
    const listed = listAgentTools({
      settings,
      projectId,
      overrides,
      providers: [
        provider(claude, [skill("grill-me"), skill("Review"), skill("off-in-provider", false)]),
        provider(codex, [skill("review")]),
      ],
    });

    expect(listed.mcpServers).toEqual([
      {
        name: "docs",
        summary: "node docs.mjs",
        definedBy: "settings",
        settingsEnabled: true,
        enabled: false,
      },
      {
        name: "github",
        summary: "https://api.example.com/mcp",
        definedBy: "settings",
        settingsEnabled: false,
        enabled: true,
      },
      {
        name: "tracker",
        summary: "tracker-mcp",
        definedBy: "project",
        settingsEnabled: true,
        enabled: true,
      },
    ]);
    // Skills are one row per name across providers; one a provider turned off is not offered.
    expect(listed.skills).toEqual([
      { name: "grill-me", providers: [claude], settingsEnabled: false, enabled: true },
      { name: "Review", providers: [claude, codex], settingsEnabled: true, enabled: true },
    ]);
    // Sessions get the same answer the list shows.
    expect(
      resolveAgentTools(settings, projectId, overrides).servers.map((server) => server.name),
    ).toEqual(["github", "tracker"]);
  });
});

describe("resolveAgentTools", () => {
  it("turns off only the agents' own servers, never one T3 gives them", () => {
    const off = { ...settings, disabledAgentMcpServers: ["figma", "docs", "tracker", "figma"] };
    const tools = resolveAgentTools(off, projectId);
    expect(tools.disabledAgentMcpServers).toEqual(["figma"]);
    expect(tools.servers.map((server) => server.name)).toEqual(["docs", "tracker"]);
    // The notice and every project agree: a name T3 defines in a project is never "turned off".
    expect(resolveAgentTools(off, null).disabledAgentMcpServers).toEqual(["figma"]);
    expect(["figma", "docs", "tracker"].filter((name) => isAgentMcpServerOff(off, name))).toEqual([
      "figma",
    ]);
  });
});
