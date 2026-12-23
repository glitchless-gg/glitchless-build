import { RegistryContext } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  AuthStandardClientScopes,
  DEFAULT_CLIENT_SETTINGS,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  type ServerProvider,
  ThreadId,
  type AuthSessionState,
  type McpServers,
  type McpGatewayServers,
} from "@t3tools/contracts";
import {
  gameProviders,
  gameServer,
  initialBuildSettings,
  localEditorTools,
} from "@t3tools/shared/glitchless";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import type { ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { act, render, stubGlobal } from "../../../test/render";
import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import { chooseAudioDestination } from "~/speech/voiceConsent";
import { setBroadcastMode } from "~/broadcast/broadcastMode";
import { serverEnvironment } from "~/state/server";
import { localEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { initializeBuildUsage, useBuildUsage } from "../../buildUsage";
import { threadEnvironment } from "~/state/threads";
import { environmentSession } from "~/state/session";
import { GameContext } from "../games/gameContext";
import { CrewPicker, StudioCrewPicker } from "../games/CrewPicker";
import { gameCrewKey, readSavedCrew } from "../games/crewChoice";
import { LiveCrew } from "../games/LiveCrew";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { McpSignInCard } from "../chat/McpSignInCard";
import { GameTools } from "./GameTools";
import { GameToolsPrompt } from "./GameToolsPrompt";
import { GameToolsWelcome } from "./GameToolsWelcome";
import { SignInGuide } from "./SignInGuide";
import { NewProjectSummary, type NewProjectRequest } from "../CommandPaletteAddProject";
import {
  markNewGame,
  readyNewGame,
  dismissNewGame,
  completeFirstBuild,
  isFirstBuild,
  getFirstIdea,
} from "../games/newGameStart";

import { StreamSetupPanel } from "./StreamSetup";

const environmentId = EnvironmentId.make("local-tools");
const game = {
  id: ProjectId.make("level"),
  environmentId,
  title: "Orchard",
  workspaceRoot: "/work/orchard",
  repositoryIdentity: null,
  defaultModelSelection: null,
  createdAt: "2026-03-01T00:00:00.000Z",
  updatedAt: "2026-03-01T00:00:00.000Z",
  scripts: [],
};
const button = (name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" });
const section = () => button(/Engine & editor tools/);
const setup = (name: string) => button("Setup guide for " + name);
const viewport = async (width: number) => {
  const { innerWidth, innerHeight } = window;
  await page.viewport(width, 844);
  return { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
};

function tools(
  extra: McpServers = {},
  projectServers: McpServers = {},
  servers: McpGatewayServers["servers"] = [],
  local = environmentId,
) {
  const initial = initialBuildSettings();
  const fixed = { skipInitialRun: true };
  const registry = AtomRegistry.make({
    // Keep the seeded session through the async catalog load. Dispose after every test.
    defaultIdleTTL: 60_000,
    initialValues: [
      Atom.initialValue(localEnvironmentIdAtom, local, fixed),
      Atom.initialValue(
        serverEnvironment.settingsValueAtom(environmentId),
        {
          ...DEFAULT_SERVER_SETTINGS,
          ...initial,
          mcpServers: { ...initial.mcpServers, ...extra },
          projectSettingsOverrides: { [game.id]: { mcpServers: projectServers } },
        },
        fixed,
      ),
      Atom.initialValue(
        environmentSession.sessionStateAtom(environmentId),
        AsyncResult.success<AuthSessionState>({
          authenticated: true,
          scopes: AuthStandardClientScopes,
          auth: {
            policy: "remote-reachable",
            bootstrapMethods: ["one-time-token"],
            sessionMethods: ["bearer-access-token"],
            sessionCookieName: "t3_session",
          },
        }),
        fixed,
      ),
      Atom.initialValue(
        serverEnvironment.mcpGatewayServers({ environmentId, input: {} }),
        AsyncResult.success({ enabled: true, servers }),
        fixed,
      ),
    ],
  });
  const release = registry.mount(environmentSession.sessionStateAtom(environmentId));
  return {
    registry,
    [Symbol.dispose]: () => {
      release();
      registry.dispose();
    },
    panel: (child: ReactNode, preferredEngine = "Roblox") => (
      <RegistryContext.Provider value={registry}>
        <GameContext
          value={{
            game,
            preferredEngine,
            project: "web",
            threadRef: scopeThreadRef(environmentId, ThreadId.make("game")),
          }}
        >
          {child}
        </GameContext>
      </RegistryContext.Provider>
    ),
  };
}

it("reports only signed-in local presets once after consent, without custom names", async () => {
  const record = vi.fn(async () => {});
  using _bridge = stubGlobal("desktopBridge", {
    getBuildUsage: async () => "disabled",
    setBuildUsage: async (share: boolean) => (share ? "enabled" : "disabled"),
    recordBuildUsage: record,
  });
  await act(async () => initializeBuildUsage());
  function Panel() {
    const usage = useBuildUsage();
    return (
      <>
        <button onClick={() => void usage.setSharing(usage.state !== "enabled")}>
          Toggle usage
        </button>
        <GameTools environmentId={environmentId} />
      </>
    );
  }
  const configs = {
    privateAlias: gameServer(gameProviders[5]),
    tripo: gameServer(gameProviders[1]),
    fal: gameServer(gameProviders[3]),
  };
  const servers = [
    { name: "privateAlias", summary: gameProviders[5].url, signIn: "signed-in" },
    { name: "tripo", summary: gameProviders[4].url, signIn: "signed-in" },
    { name: "fal", summary: gameProviders[3].url, signIn: "signed-out" },
  ] as const;
  using remote = tools(configs, {}, servers, EnvironmentId.make("another-host"));
  using local = tools(configs, {}, servers);
  await using screen = await render(local.panel(<Panel />));
  expect(record).not.toHaveBeenCalled();
  await screen.rerender(remote.panel(<Panel />));
  await button("Toggle usage").click();
  expect(record).not.toHaveBeenCalled();
  await screen.rerender(local.panel(<Panel />));
  await screen.rerender(local.panel(<div />));
  await screen.rerender(local.panel(<Panel />));
  expect(record).toHaveBeenCalledExactlyOnceWith({
    type: "integration_connected",
    integration: "Meshy",
  });
  await button("Toggle usage").click();
});

it.each([1320, 375])(
  "clears resolved Meshy warnings and dismisses only one notice at %i px",
  async (width) => {
    await using _viewport = await viewport(width);
    using _clear = {
      [Symbol.dispose]: () => localStorage.removeItem("glitchless-build:hidden-sign-in-warnings"),
    };
    const signedInHere = Atom.make(false);
    using _signIn = vi.spyOn(threadEnvironment, "mcpSignedInAtom").mockReturnValue(signedInHere);
    const message = "The meshy MCP server needs a sign-in before Claude can use it.";
    const notice = (id: string | null) => (
      <McpSignInCard
        environmentId={environmentId}
        threadId={ThreadId.make("game")}
        providerThreadId={ProviderThreadId.make("claude")}
        server="meshy"
        noticeAt={1}
        warning={id ? { id, message } : null}
      />
    );
    using host = tools();
    using connected = tools({}, {}, [{ name: "meshy", summary: "Meshy", signIn: "signed-in" }]);
    await using screen = await render(host.panel(notice("first")));
    await expect.element(button("Sign in to meshy")).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await button("Dismiss warning").click();
    expect(screen.container.textContent).not.toContain(message);
    await screen.rerender(host.panel(<div />));
    await screen.rerender(host.panel(notice("first")));
    expect(screen.container.textContent).not.toContain(message);
    await screen.rerender(host.panel(notice("second")));
    await expect.element(screen.getByText(message)).toBeVisible();
    await act(() => host.registry.set(signedInHere, true));
    expect(screen.container.textContent).not.toContain(message);
    expect(screen.container.textContent).not.toContain("Signed in");
    await screen.rerender(connected.panel(notice("second")));
    expect(screen.container.textContent).not.toContain(message);
    await screen.rerender(connected.panel(notice(null)));
    await expect.element(screen.getByText("Signed in to meshy")).toBeVisible();
  },
);

it.each([1320, 375])(
  "offers Free + Build before sign-in without guessing a connected workspace's plan at %i px",
  async (width) => {
    await using _viewport = await viewport(width);
    const cloud = gameProviders[0];
    using host = tools({}, {}, [{ name: cloud.id, summary: cloud.url, signIn: "signed-out" }]);
    await using screen = await render(host.panel(<GameTools environmentId={environmentId} />));
    await expect.element(button("Connect Glitchless")).toBeEnabled();
    await expect.element(screen.getByText(/5 games with Free \+ Build/)).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await screen.rerender(host.panel(<SignInGuide provider={cloud} />));
    await expect.element(screen.getByText(/5 games sharing 5,000 play sessions/)).toBeVisible();
    expect(screen.container.textContent).toContain("Usage sharing is optional");
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    using connected = tools({}, {}, [{ name: cloud.id, summary: cloud.url, signIn: "signed-in" }]);
    await screen.rerender(connected.panel(<GameTools environmentId={environmentId} />));
    await expect.element(button("Disconnect")).toBeEnabled();
    expect(screen.container.textContent).not.toContain("Free + Build");
  },
);

it.each([1320, 375])(
  "offers ElevenLabs access renewal without removing the current grant at %i px",
  async (width) => {
    await using _viewport = await viewport(width);
    const eleven = gameProviders[2];
    using host = tools({ elevenlabs: gameServer(eleven) }, {}, [
      { name: eleven.id, summary: eleven.url, signIn: "signed-in" },
    ]);
    await using screen = await render(host.panel(<GameTools environmentId={environmentId} />));
    await expect.element(button("Update access")).toBeEnabled();
    await expect.element(button("Disconnect")).toBeEnabled();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await screen.rerender(host.panel(<GameTools environmentId={environmentId} readOnly />));
    expect(button("Update access").all()).toHaveLength(0);
    await screen.rerender(host.panel(<SignInGuide provider={eleven} />));
    await expect.element(screen.getByText(/Flows for sound effects/)).toBeVisible();
    expect(screen.container.textContent).toContain("write access to agents, ads and webhooks");
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  },
);

it.each([1320, 375])(
  "keeps creative tools optional until a creator connects them at %i px",
  async (width) => {
    await using _viewport = await viewport(width);
    using host = tools();
    await using screen = await render(
      host.panel(<GameToolsWelcome environmentId={environmentId} />),
    );
    expect(screen.container.textContent).not.toContain("Suno");
    expect(screen.container.textContent).not.toContain("Uthana");
    await screen.getByRole("button", { name: /Optional game tools/ }).click();
    await expect.element(screen.getByText("Creative tools", { exact: true })).toBeVisible();
    for (const tool of gameProviders) expect(screen.container.textContent).toContain(tool.name);
    await expect.element(button("Connect Uthana")).toBeEnabled();
    expect(screen.container.textContent).not.toContain("Open Uthana file portal");
    expect(screen.container.textContent).not.toContain("Engine & editor tools");
    expect(screen.container.textContent).not.toContain("Game skills");
    expect(screen.container.textContent).not.toContain("Check stream setup");
    for (const tool of localEditorTools)
      expect(screen.container.textContent).not.toContain(tool.name);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);

    const uthana = gameProviders.find((provider) => provider.id === "uthana")!;
    await screen.rerender(host.panel(<SignInGuide provider={uthana} />));
    await expect.element(screen.getByText("uthana.com", { exact: true })).toBeVisible();
    await expect.element(screen.getByText(/read and change your Uthana characters/)).toBeVisible();
    using connected = tools({ uthana: gameServer(uthana) }, {}, [
      { name: "uthana", summary: uthana.url, signIn: "signed-in" },
    ]);
    await screen.rerender(connected.panel(<GameTools environmentId={environmentId} />));
    await screen.getByText("Use your own video or character").click();
    const openExternal = vi.fn().mockResolvedValue(true);
    using _desktop = stubGlobal("desktopBridge", { openExternal });
    await button("Open Uthana file portal").click();
    expect(openExternal).toHaveBeenCalledExactlyOnceWith("https://mcp.uthana.com/files");
    await button("Disconnect").click();
    await expect.element(screen.getByText(/Disconnect Uthana for all projects/)).toBeVisible();
    await button("Cancel").click();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  },
);

it.each([1320, 375])(
  "checks the current thread, protects login on air, applies tools only when idle at %i px",
  async (width) => {
    await using _viewport = await viewport(width);
    const open = vi.fn().mockResolvedValue(true);
    const signIn = vi.fn().mockResolvedValue("sign-in");
    using _restore = {
      [Symbol.dispose]() {
        setBroadcastMode(false);
      },
    };
    const run = vi.fn().mockResolvedValue({
      action: "check",
      supported: true,
      model: "Neon",
      tools: [
        { id: "suno", state: "refresh" },
        { id: "elevenlabs", state: "sign-in" },
        { id: "meshy", state: "loaded" },
        { id: "uthana", state: "available" },
      ],
      butler: "signed-in",
    });
    setBroadcastMode(true);
    await using screen = await render(
      <StreamSetupPanel run={run} readSignIn={signIn} openBrowser={open} />,
    );
    const check = button("Check stream setup");
    expect(run).not.toHaveBeenCalled();
    await check.click();
    expect(run).toHaveBeenCalledExactlyOnceWith("check");
    await expect.element(screen.getByText("Check off air")).toBeVisible();
    await expect.element(screen.getByText("In this thread")).toBeVisible();
    await expect.element(screen.getByText("Uthana", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("Apply new tools", { exact: true })).toBeVisible();
    await expect.element(button("Sign in off air")).not.toBeInTheDocument();
    expect(signIn).not.toHaveBeenCalled();
    await act(async () => setBroadcastMode(false));
    await check.click();
    await expect.element(button("Sign in off air")).toBeVisible();
    expect(signIn).toHaveBeenCalledOnce();
    await button("Sign in off air").click();
    expect(open).toHaveBeenCalledOnce();
    await screen.getByText("How to verify an itch.io release").click();
    for (const phase of ["Uploaded ·", "Processed ·", "Public version verified ·"]) {
      await expect.element(screen.getByText(phase, { exact: false })).toBeVisible();
    }
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    for (const applied of [false, true]) {
      run.mockResolvedValueOnce({ action: "apply", applied });
      await button("Apply new tools to thread").click();
      expect(run).toHaveBeenLastCalledWith("apply");
      await expect
        .element(screen.getByText(applied ? /Your next message uses/ : /The agent is busy/))
        .toBeVisible();
    }
  },
);

it.each([1280, 375])("lets creators inspect bundled guides at %i px", async (width) => {
  await using _viewport = await viewport(width);
  using host = tools();
  await using screen = await render(
    host.panel(<GameTools environmentId={environmentId} showSkills />),
  );
  const craft = screen.getByText("Hypercook", { exact: true });
  await craft.click();
  await expect.element(screen.getByText("$hypercook", { exact: true })).toBeVisible();
  await expect.element(screen.getByText(/high time and token use/)).toBeVisible();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  await craft.click();
  const people = screen.getByText("Realistic humans", { exact: true });
  await people.click();
  await expect.element(screen.getByText("$realistic-humans", { exact: true })).toBeVisible();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  await people.click();
  const guide = screen.getByText("Publish to itch.io", { exact: true });
  await guide.click();
  await expect.element(screen.getByText("$itch-publish", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Update the listing", { exact: true })).toBeVisible();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  await guide.click();
  await expect.element(screen.getByText("$itch-publish", { exact: true })).not.toBeVisible();
});

it.each([1280, 375])(
  "pins the current engine and protects custom servers at %i px",
  async (width) => {
    await using _viewport = await viewport(width);
    using host = tools({
      "unity-mcp": {
        enabled: true,
        transport: { type: "stdio", command: "user-config", args: [], env: [] },
      },
    });
    await using screen = await render(
      host.panel(<GameTools environmentId={environmentId} showEditors />, "Unity"),
    );
    await expect.element(button("Check stream setup")).toBeVisible();
    await expect.element(button("Apply new tools to thread")).toBeVisible();
    await expect.element(section()).toHaveAttribute("aria-expanded", "false");
    await section().click();
    await expect.element(setup("Unity")).toBeVisible();
    expect(screen.container.querySelector('button[aria-label^="Setup guide for"]')).toBe(
      setup("Unity").element(),
    );
    await expect.element(screen.getByText("For this game")).toBeVisible();
    await setup("Unity").click();
    await expect.element(screen.getByText("Custom", { exact: true })).toBeVisible();
    const details = document.getElementById(
      setup("Unity").element().getAttribute("aria-controls") ?? "",
    );
    expect(details?.textContent).toContain("custom server");
    expect(details?.textContent).not.toContain("Connect");
    expect(details?.textContent).not.toContain("Turn off");
    expect(details?.textContent).not.toContain("Add server");
    await setup("Unreal Engine").click();
    await expect.element(screen.getByText("http://127.0.0.1:8000/mcp")).toBeVisible();
    await expect.element(setup("Unity")).toHaveAttribute("aria-expanded", "false");
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await section().click();
    await expect.element(section()).toHaveAttribute("aria-expanded", "false");
  },
);

it.each([1280, 375])(
  "opens one contextual setup card from a game thread at %i px",
  async (width) => {
    await using _viewport = await viewport(width);
    const hints = "glitchless.suggestions." + JSON.stringify([environmentId, game.id]);
    using _clear = { [Symbol.dispose]: () => localStorage.removeItem(hints) };
    using host = tools();
    const prompt = (text: string, engine: string, simple = false) =>
      host.panel(
        <GameToolsPrompt
          simple={simple}
          environmentId={environmentId}
          projectId={game.id}
          driver="codex"
          prompt={text}
          fresh={false}
          insert={vi.fn()}
          focusComposer={vi.fn()}
        />,
        engine,
      );
    await using screen = await render(prompt("Make a kart", "Three.js"));
    expect(screen.container.textContent).not.toContain(" MCP");
    await screen.rerender(prompt("$hypercook this scene", "Three.js"));
    await expect.element(screen.getByText("Hypercook", { exact: true })).toBeVisible();
    await screen.rerender(
      prompt("Want you to hypercook our Tamari and Kamari game", "Three.js", true),
    );
    await expect.element(screen.getByText("Hypercook", { exact: true })).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await screen.rerender(prompt("Make a 3D platformer", "Three.js", true));
    expect(screen.container.textContent).not.toContain("Hypercook");
    await screen.rerender(prompt("Make a 3D platformer", "Three.js"));
    expect(screen.container.textContent).not.toContain("Hypercook");
    await expect.element(button("Try Tripo")).toBeVisible();
    expect(screen.container.textContent).not.toContain("Try Meshy");
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await screen.rerender(prompt("Offline 3D platformer", "Three.js"));
    await expect.element(button("Try Tripo")).not.toBeInTheDocument();
    await screen.rerender(prompt("Motion capture for my hero", "Three.js"));
    await button("Try Uthana").click();
    await expect.element(button("Connect Uthana")).toHaveFocus();
    expect(button("Connect Uthana").element().getBoundingClientRect().bottom).toBeLessThanOrEqual(
      window.innerHeight,
    );
    await button("Close").click();
    await button("Not now").click();
    await screen.rerender(prompt("Retarget a walk cycle", "Three.js"));
    await expect.element(button("Try Uthana")).not.toBeInTheDocument();
    await screen.rerender(prompt("Make a kart", "Roblox"));
    await expect.element(button("Connect Roblox Studio MCP")).toBeVisible();
    await button("Not now").click();
    await screen.rerender(prompt("Test the kart", "Roblox"));
    await expect.element(button("Connect Roblox Studio MCP")).not.toBeInTheDocument();
    await screen.rerender(prompt("Use Roblox Studio", "Roblox"));
    await expect.element(button("Connect Roblox Studio MCP")).toBeVisible();
    await button("Not now").click();
    await expect.element(button("Connect Roblox Studio MCP")).not.toBeInTheDocument();
    await screen.rerender(prompt("Use Tripo", "Roblox"));
    const request = screen.getByText("Connect Tripo in Game tools.");
    await expect.element(request).toBeVisible();
    await button("Not now").click();
    await screen.rerender(prompt("Use Tripo for characters", "Roblox"));
    await expect.element(request).not.toBeInTheDocument();
    await screen.rerender(prompt("", "Roblox"));
    await screen.rerender(prompt("Use Tripo", "Roblox"));
    await expect.element(request).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await screen.rerender(prompt("Use Blender and Aseprite", "Roblox"));
    expect(screen.getByRole("button", { name: /^Connect .* MCP$/ }).all()).toHaveLength(1);
    expect(screen.container.textContent).not.toContain("Connect Aseprite");
    expect(screen.container.textContent).not.toContain("Connect Roblox");
    await button("Connect Blender MCP").click();
    await expect.element(setup("Blender")).toHaveAttribute("aria-expanded", "true");
    await expect.element(setup("Roblox Studio")).toHaveAttribute("aria-expanded", "false");
    for (const name of ["Blender", "Godot", "Aseprite"])
      await expect.element(button("Connect " + name)).toBeEnabled();
    await expect.element(button("Add server")).not.toBeInTheDocument();
    await expect
      .poll(() => setup("Blender").element().getBoundingClientRect().bottom)
      .toBeLessThan(window.innerHeight);
    const dialog = page.getByRole("dialog").element();
    expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth + 1);
    expect(dialog.textContent).toContain("installed Blender");
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  },
);

it("keeps localized editor guides readable and read-only at phone width", async () => {
  await using _viewport = await viewport(375);
  using host = tools();
  await using screen = await render(
    host.panel(
      <GameTools environmentId={environmentId} showEditors readOnly focusEditor="unreal-mcp" />,
      "Unreal",
    ),
    { locale: "de" },
  );
  await expect
    .element(button("Einrichtung von Unreal Engine"))
    .toHaveAttribute("aria-expanded", "true");
  await expect.element(screen.getByText("Für dieses Spiel")).toBeVisible();
  await expect.element(screen.getByText(/Aktiviere ab UE 5\.8/)).toBeVisible();
  await expect.element(button("Anleitung öffnen")).toBeVisible();
  const guide = document.getElementById(
    button("Einrichtung von Unreal Engine").element().getAttribute("aria-controls") ?? "",
  );
  expect(guide?.querySelectorAll("button")).toHaveLength(1);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(375);
});

it("does not nudge over project-owned bridges or thread opt-outs", async () => {
  using host = tools(
    {},
    {
      "roblox-studio": {
        enabled: true,
        transport: { type: "stdio", command: "my-bridge", args: [], env: [] },
      },
    },
  );
  const prompt = (text: string) =>
    host.panel(
      <GameToolsPrompt
        environmentId={environmentId}
        projectId={game.id}
        driver="codex"
        prompt={text}
        fresh={false}
        insert={vi.fn()}
        focusComposer={vi.fn()}
        overrides={{ mcpServers: { "blender-mcp": false } }}
      />,
    );
  await using screen = await render(prompt("Edit a place in Roblox Studio"));
  expect(screen.container.textContent).not.toContain("Connect Roblox Studio");
  await screen.rerender(prompt("Use Blender to clean up the mesh"));
  expect(screen.container.textContent).not.toContain("Connect Blender");
  await screen.rerender(host.panel(<GameTools environmentId={environmentId} showEditors />));
  await section().click();
  await setup("Roblox Studio").click();
  await expect.element(screen.getByText("Custom", { exact: true })).toBeVisible();
  await expect.element(button("Add server")).not.toBeInTheDocument();
});

it.each([1320, 375])(
  "launches a game from a single idea without losing settings or resending on remount at %i px",
  async (width) => {
    await using _viewport = await viewport(width);
    using host = tools();
    const create = vi.fn<(request: NewProjectRequest) => void>();
    const begin = vi.fn<(message: string) => void>();
    const insert = vi.fn();
    const account = (id: string, displayName: string, slugs: string[]): ServerProvider => ({
      instanceId: ProviderInstanceId.make(id),
      driver: ProviderDriverKind.make(id),
      displayName,
      enabled: true,
      installed: true,
      status: "ready",
      version: null,
      auth: { status: "authenticated" },
      checkedAt: "2026-12-21T00:00:00.000Z",
      models: slugs.map((slug) => ({ slug, name: slug, isCustom: false, capabilities: null })),
      slashCommands: [],
      skills: [],
    });
    const claude = account("claudeAgent", "Claude", [
      "claude-opus-5-5",
      "claude-opus-5-6",
      "claude-sonnet-5-6",
    ]);
    const codex = account("codex", "Codex", ["gpt-6.3-astra"]);
    const lead = { instanceId: claude.instanceId, model: "claude-opus-5-6" };
    const idea = "Make a moon racer in Godot";
    const mode = width === 375 ? "guided" : "prompt";
    const previous = getClientSettings();
    const context = new AudioContext();
    await using _dispose = {
      [Symbol.asyncDispose]: async () => {
        dismissNewGame(environmentId, game.id);
        completeFirstBuild(environmentId, game.id);
        chooseAudioDestination(null);
        __setClientSettingsForTests(previous);
        await context.close();
      },
    };
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    // A real signal for the meter, connected only to the recorder.
    const tone = context.createOscillator();
    const recording = context.createMediaStreamDestination();
    tone.connect(recording);
    tone.start();
    using _mic = vi
      .spyOn(navigator.mediaDevices, "getUserMedia")
      .mockResolvedValue(recording.stream);
    using _device = stubGlobal("desktopBridge", {
      getClientPlatform: () => "darwin",
      getLocalEnvironmentEnabled: () => false,
      getLocalEnvironmentBootstraps: () => [],
      appleSpeech: {
        supportedLocales: async () => ["en-US"],
        prepare: async () => ({ ok: true, value: "en-US" }),
        transcribe: async () => ({ ok: true, value: "All right, let’s make a moon racer" }),
      },
    });
    chooseAudioDestination({ kind: "device" });
    await using screen = await render(
      host.panel(
        <div className="w-full max-w-xl">
          <NewProjectSummary
            providers={[claude, codex]}
            environmentId={environmentId}
            projectsRoot="/games"
            environments={[]}
            targets={[]}
            creating={false}
            disabled={false}
            onEnvironmentChange={vi.fn()}
            onSubmit={create}
            back={vi.fn()}
            close={vi.fn()}
            onExisting={undefined}
          />
        </div>,
      ),
    );
    const field = screen.getByRole("textbox", { name: "What do you want to make?" });
    await expect.element(field).toHaveFocus();
    await button("Start voice input").click();
    await expect.element(screen.getByText("Recording", { exact: true })).toBeVisible();
    const meter = screen.container.querySelector<HTMLCanvasElement>('[role="status"] canvas')!;
    expect(meter.getBoundingClientRect().width).toBeGreaterThan(40);
    await context.resume();
    await vi.waitFor(
      () => {
        // Audio should extend above the flat line at the middle of the meter.
        const pixels = meter
          .getContext("2d")!
          .getImageData(0, 0, meter.width, Math.floor(meter.height * 0.4)).data;
        expect(pixels.some((v, index) => index % 4 === 3 && v > 0)).toBe(true);
      },
      { timeout: 3000 },
    );
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await button("Stop voice input").click();
    await expect.element(field).toHaveValue("All right, let’s make a moon racer");
    expect(meter.isConnected).toBe(false);
    await screen.getByText("Options", { exact: true }).click();
    await screen.getByRole("combobox", { name: "Lead model" }).click();
    await page.getByRole("option", { name: /claude-opus-5-6/ }).click();
    await button("Worker models").click();
    await expect.element(button("Opus 5.6")).toHaveAttribute("aria-pressed", "true");
    await expect.element(button("Astra 6.3")).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("combobox", { name: "Story and dialogue" }).click();
    await page.getByRole("option", { name: /Sonnet 5.6/ }).click();
    await page.getByRole("combobox", { name: "Game Historian" }).click();
    await page.getByRole("option", { name: /Astra 6.3/ }).click();
    await button("Save").click();
    await expect.element(button("Worker models")).toHaveAttribute("title", "Astra 6.3 + Opus 5.6");
    await expect.element(button("Browser")).toHaveAttribute("aria-pressed", "true");
    await expect
      .element(screen.getByRole("textbox", { name: "Game name" }))
      .toHaveValue("Moon Racer");
    await field.fill(idea);
    await expect.element(button("Godot")).toHaveAttribute("aria-pressed", "true");
    const name = screen.getByRole("textbox", { name: "Game name" });
    await expect.element(name).toHaveValue("Moon Racer");
    await name.fill("Saturn Run");
    await button("Unity").click();
    await screen.getByRole("checkbox", { name: "Include Glitchless" }).click();
    await expect.element(screen.getByText("/games/saturn-run")).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await screen
      .getByRole("button", { name: mode === "guided" ? /Guided setup/ : /Just prompt/ })
      .click();
    expect(create).toHaveBeenCalledExactlyOnceWith({
      name: "Saturn Run",
      start: {
        idea,
        engine: "unity",
        mode,
        lead,
        crew: {
          mode: "swarm",
          writer: { instanceId: codex.instanceId, model: "gpt-6.3-astra" },
          storyWriter: { instanceId: claude.instanceId, model: "claude-sonnet-5-6" },
          workers: [
            { instanceId: codex.instanceId, model: "gpt-6.3-astra" },
            { instanceId: claude.instanceId, model: "claude-opus-5-6" },
          ],
        },
      },
      includeGlitchless: false,
      publishTo: null,
    });
    markNewGame(environmentId, game.id, create.mock.calls[0]![0].start);
    const prompt = host.panel(
      <GameToolsPrompt
        simple
        environmentId={environmentId}
        projectId={game.id}
        driver="claudeAgent"
        selectedInstanceId={lead.instanceId}
        selectedModel={lead.model}
        prompt=""
        fresh
        begin={begin}
        insert={insert}
        focusComposer={vi.fn()}
      />,
      "Unity",
    );
    await screen.rerender(prompt);
    expect(begin).not.toHaveBeenCalled();
    readyNewGame(environmentId, game.id);
    await vi.waitFor(() => expect(begin).toHaveBeenCalledOnce());
    expect(begin.mock.calls[0]![0]).toEqual(
      mode === "guided"
        ? expect.stringContaining(idea + "\nUnity\nAsk 2–3 clickable questions")
        : idea,
    );
    expect(insert).not.toHaveBeenCalled();
    expect(isFirstBuild(environmentId, game.id)).toBe(true);
    expect(getFirstIdea(environmentId, game.id)).toBe(idea);
    await screen.rerender(<div />);
    await screen.rerender(prompt);
    expect(begin).toHaveBeenCalledOnce();
    markNewGame(environmentId, game.id, {
      ...create.mock.calls[0]![0].start,
      lead: { ...lead, instanceId: codex.instanceId },
    });
    readyNewGame(environmentId, game.id);
    await screen.rerender(
      host.panel(
        <GameToolsPrompt
          simple
          environmentId={environmentId}
          projectId={game.id}
          driver="claudeAgent"
          selectedInstanceId={lead.instanceId}
          selectedModel={lead.model}
          prompt=""
          fresh
          begin={begin}
          insert={insert}
          focusComposer={vi.fn()}
        />,
        "Unity",
      ),
    );
    await vi.waitFor(() => expect(insert).toHaveBeenCalledOnce());
    expect(begin).toHaveBeenCalledOnce();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  },
);

it("keeps the crew's controls out of the chat bar while a panel shows them", async () => {
  using host = tools();
  const target = gameCrewKey(environmentId, game.id);
  using _clear = { [Symbol.dispose]: () => localStorage.removeItem(target) };
  const providers = deriveProviderInstanceEntries(
    [
      ["codex", "gpt-6.3-astra"],
      ["claudeAgent", "claude-opus-5-6"],
    ].map(([id, slug]) => ({
      instanceId: ProviderInstanceId.make(id!),
      driver: ProviderDriverKind.make(id!),
      displayName: id!,
      enabled: true,
      installed: true,
      status: "ready" as const,
      version: null,
      auth: { status: "authenticated" as const },
      checkedAt: "2026-12-21T00:00:00.000Z",
      models: [{ slug: slug!, name: slug!, isCustom: false, capabilities: null }],
      slashCommands: [],
      skills: [],
    })),
  );
  const view = (panel: "rail" | "closed", accounts = providers, onStudio?: () => void) => {
    const shared = {
      target,
      providers: accounts,
      lead: providers[0]!.instanceId,
      leadModel: "gpt-6.3-astra",
    };
    return host.panel(
      <GameContext
        value={{
          game,
          threadRef: null,
          showRail: panel === "rail",
          onStoryboard: vi.fn(),
          onStudio,
          crewModels: (
            <StudioCrewPicker
              {...shared}
              settings={{ ...DEFAULT_SERVER_SETTINGS, ...DEFAULT_CLIENT_SETTINGS }}
            />
          ),
        }}
      >
        {panel === "rail" && (
          <aside aria-label="Panel">
            <LiveCrew rail models />
          </aside>
        )}
        <section aria-label="Chat bar">
          <GameToolsPrompt
            environmentId={environmentId}
            projectId={game.id}
            driver="codex"
            providers={accounts}
            selectedInstanceId={shared.lead}
            selectedModel={shared.leadModel}
            prompt=""
            fresh={false}
            team={{ mode: "swarm" }}
            crew={<CrewPicker {...shared} modelOptionsByInstance={new Map()} />}
            insert={vi.fn()}
            focusComposer={vi.fn()}
          />
        </section>
      </GameContext>,
    );
  };
  await using screen = await render(view("rail"));
  const chat = screen.getByRole("region", { name: "Chat bar" });
  const panel = screen.getByRole("complementary", { name: "Panel" });
  expect(chat.element().childElementCount).toBe(0);
  await panel.getByRole("button", { name: /^Worker models/ }).click();
  await button("Astra 6.3").click();
  await button("Save").click();
  expect(readSavedCrew(target)?.workers).toEqual([
    { instanceId: "claudeAgent", model: "claude-opus-5-6" },
  ]);
  await expect
    .element(panel.getByRole("button", { name: "Worker models" }))
    .toHaveAttribute("title", expect.stringContaining("Opus"));
  // A lost worker blocks sending, even with the panel's crew section collapsed.
  await panel.getByRole("button", { name: /^Crew studio Glitchy/ }).click();
  await expect.element(panel.getByRole("button", { name: /^Worker/ })).not.toBeInTheDocument();
  await screen.rerender(view("rail", providers.slice(0, 1)));
  await expect.element(chat.getByRole("button", { name: /Crew unavailable/ })).toBeVisible();
  await panel.getByRole("button", { name: /^Crew studio Glitchy/ }).click();
  await screen.rerender(view("closed"));
  await expect.element(chat.getByRole("button", { name: /^Worker models/ })).toBeVisible();
  await screen.rerender(view("closed", providers, vi.fn()));
  await expect.element(chat.getByRole("button", { name: "Crew studio" })).toBeVisible();
  await expect.element(chat.getByRole("button", { name: "Game design" })).toBeVisible();
  await expect.element(chat.getByRole("button", { name: /^Worker/ })).not.toBeInTheDocument();
});
