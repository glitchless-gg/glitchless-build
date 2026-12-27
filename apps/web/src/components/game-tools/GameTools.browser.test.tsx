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
  type ServerProvider,
  ThreadId,
  type AuthSessionState,
  type McpServers,
  type McpGatewayServers,
} from "@t3tools/contracts";
import { gameProviders, gameServer, initialBuildSettings } from "@t3tools/shared/glitchless";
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
import { environmentSession } from "~/state/session";
import { GameContext } from "../games/gameContext";
import { GameTools } from "./GameTools";
import { GameToolsPrompt } from "./GameToolsPrompt";
import { HypercookToggle } from "../chat/HypercookToggle";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { selectGameSkills } from "@t3tools/shared/gameSkills";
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

it("switches Hypercook on and off in the message, and leaves a request in the creator's own words alone", async () => {
  using host = tools();
  const draft = DraftId.make("hypercook-draft");
  const { setPrompt } = useComposerDraftStore.getState();
  using _draft = { [Symbol.dispose]: () => setPrompt(draft, "") };
  const prompt = () => useComposerDraftStore.getState().getComposerDraft(draft)?.prompt ?? "";
  await using _screen = await render(
    host.panel(
      <HypercookToggle
        environmentId={environmentId}
        projectId={game.id}
        driver={ProviderDriverKind.make("claudeAgent")}
        overrides={undefined}
        draft={draft}
        onPromptEdit={(edit) => setPrompt(draft, edit(prompt()))}
      />,
    ),
  );
  const toggle = button("Hypercook");
  const pressed = (on: boolean) =>
    expect.element(toggle).toHaveAttribute("aria-pressed", String(on));
  await act(async () => setPrompt(draft, "Polish the boss fight"));
  await pressed(false);
  await toggle.click();
  await pressed(true);
  const [skill] = selectGameSkills({ text: prompt(), driver: "claudeAgent", disabled: [] });
  expect(skill).toBe("hypercook");
  await toggle.click();
  await pressed(false);
  expect(prompt()).toBe("Polish the boss fight");
  await act(async () => setPrompt(draft, "Work overnight on the boss fight"));
  await pressed(true);
  await expect.element(toggle).toHaveAttribute("aria-disabled", "true");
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
