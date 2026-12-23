import { RegistryContext } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  GameSyncError,
  ProjectId,
  ThreadId,
  type GameComputers,
  type HostResourcesSnapshot,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { act, fakeTimers, render } from "../../../test/render";
import {
  installBroadcastMode,
  setBroadcastComputerLabels,
  setBroadcastMode,
} from "../../broadcast/broadcastMode";
import appCss from "../../index.css?inline";
import { buildSidebarProjectSnapshots } from "../../sidebarProjectGrouping";
import { projectEnvironment } from "../../state/projects";
import { serverEnvironment } from "../../state/server";
import { environmentThreadShells } from "../../state/threads";
import { makeThreadFixture } from "../../test-fixtures";
import { StudioTour } from "../onboarding/StudioTour";
import { SidebarProvider } from "../ui/sidebar";
import { ToastProvider } from "../ui/toast";
import { seedComputers } from "./computersFixture";
import { saveLook } from "./coverStore";
import { GameSync } from "./GameSync";
import { StudioView } from "./StudioView";
import { studioLayoutKey } from "./studioLayout";

function sampleStudio(stack: DisposableStack) {
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  stack.defer(() => style.remove());
  const environmentId = EnvironmentId.make("local");
  const projects = ["Midnight", "Reef", "Valley", "Tower", "Summit"].map((title) => ({
    id: ProjectId.make(title),
    title,
    environmentId,
    workspaceRoot: "/private-demos/" + title,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-12-21T08:00:00Z",
    updatedAt: "2026-12-21T08:00:00Z",
    scripts: [],
  }));
  const groups = buildSidebarProjectSnapshots({
    projects,
    primaryEnvironmentId: environmentId,
    resolveEnvironmentLabel: () => null,
    settings: { sidebarProjectGroupingMode: "repository", sidebarProjectGroupingOverrides: {} },
  });
  const games = groups.map((game, index) => ({
    game,
    thread: makeThreadFixture({
      environmentId,
      projectId: game.id,
      id: ThreadId.make("turn-" + index),
      title: "Unannounced map",
    }),
    status: "attention" as const,
    notice: "input" as const,
    helpers: 2,
    cooking: true,
  }));
  const queue = games.map(({ game, thread }) => ({
    game,
    thread,
    key: thread.id,
    kind: "input" as const,
  }));
  const reset = () => {
    localStorage.removeItem(studioLayoutKey);
    localStorage.removeItem("glitchless-build:studio:mask-names");
    setBroadcastMode(false);
  };
  reset();
  stack.defer(reset);
  return { games, projects, queue };
}

it("shows game names on stream, protects private details and keeps aliases optional", async () => {
  using stack = new DisposableStack();
  const { games, projects, queue } = sampleStudio(stack);
  const pathGame = games[2]!.game;
  const privatePath = "/private-demos/Valley";
  const broadcastGames = games.map((entry) =>
    entry.game === pathGame
      ? { ...entry, game: { ...entry.game, displayName: privatePath } }
      : entry,
  );
  const { innerWidth, innerHeight } = window;
  await using _reset = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
  await page.viewport(1280, 800);
  await using screen = await render(
    <SidebarProvider style={{ "--workspace-controls-left": "90px" } as React.CSSProperties}>
      <StudioView games={broadcastGames} queue={queue} />
    </SidebarProvider>,
    { router: "/studio" },
  );
  await expect.element(screen.getByText("5 cooking")).toBeVisible();
  await expect.element(screen.getByText("10 helpers")).toBeVisible();
  await expect.element(screen.getByText("Unannounced map").first()).toBeVisible();
  await screen.getByRole("button", { name: "Show all" }).click();
  setBroadcastMode(true);
  await expect.element(screen.getByText("Broadcast mode")).toBeVisible();
  const back = screen.getByRole("button", { name: "Back" }).element();
  expect(back.getBoundingClientRect().left).toBeGreaterThanOrEqual(90);
  for (const name of projects.map((p, i) => (i === 2 ? "Game 03" : p.title))) {
    await expect
      .element(screen.getByRole("region", { name: "Games" }).getByText(name))
      .toBeVisible();
  }
  for (const secret of ["Unannounced map", "/private-demos/"]) {
    expect(screen.container.innerHTML).not.toContain(secret);
  }
  const cards = screen.getByRole("region", { name: "Games" });
  await expect.element(cards.getByText("Waiting for your answer").first()).toBeVisible();
  await screen.getByRole("button", { name: "Hide names" }).click();
  await expect.element(screen.getByRole("button", { name: "Show names" })).toBeVisible();
  for (const secret of ["Unannounced map", "/private-demos/", ...projects.map((p) => p.title)]) {
    expect(screen.container.innerHTML).not.toContain(secret);
  }
  await page.viewport(375, 812);
  const main = screen.getByRole("main").element();
  expect(main.scrollWidth).toBeLessThanOrEqual(main.clientWidth);
  const last = screen
    .getByRole("region", { name: "Inbox" })
    .getByRole("button", { name: /Game 05.*Answer/ });
  await last.click();
  await vi.waitFor(() => expect(screen.router!.state.location.pathname).toBe("/local/turn-4"));
});

it("shows local box art and current goals on stream until the creator opts out", async () => {
  using stack = new DisposableStack();
  const { games, projects } = sampleStudio(stack);
  const game = projects[0]!;
  const settings = serverEnvironment.settingsValueAtom(game.environmentId);
  const quest = {
    phase: "Playtest",
    objective: "Try the shortcut in /private-demos/Midnight",
    done: false,
  };
  const finished = { ...quest, objective: "Beat the tutorial", done: true };
  const saved = { revision: 1, current: "Private notes", ideas: [{ text: "Add a night race" }] };
  const registry = AtomRegistry.make({
    initialValues: [
      Atom.initialValue(
        settings,
        {
          ...DEFAULT_SERVER_SETTINGS,
          projectSettingsOverrides: {
            [game.id]: { gameDirection: { ...saved, quest } },
            [projects[1]!.id]: { gameDirection: { ...saved, quest: finished } },
            [projects[2]!.id]: { gameDirection: { ...saved, quest: finished } },
          },
        },
        { skipInitialRun: true },
      ),
    ],
  });
  stack.defer(() => registry.dispose());
  stack.defer(registry.mount(settings));
  await saveLook([game], { automatic: "forest" });
  await using _art = { [Symbol.asyncDispose]: () => saveLook([game], { automatic: null }) };
  setBroadcastMode(true);
  await using screen = await render(
    <RegistryContext value={registry}>
      <SidebarProvider>
        <StudioView
          games={games.map((entry, index) => ({
            ...entry,
            helpers: 0,
            cooking: false,
            notice: undefined,
            status: index === 2 ? "ready" : "idle",
          }))}
          queue={[]}
        />
      </SidebarProvider>
    </RegistryContext>,
    { router: "/studio" },
  );
  const cards = screen.getByRole("region", { name: "Games" }).getByRole("listitem");
  const first = () => cards.first().element();
  await vi.waitFor(() => expect(first().innerHTML).toContain("covers.webp"));
  expect(first().textContent).toContain("Next Try the shortcut in ••••");
  expect(cards.elements()[1]!.textContent).toContain("Idea Add a night race");
  expect(cards.elements()[2]!.textContent).toContain("Review changes");
  for (const hidden of ["/private-demos/", "Private notes", "Beat the tutorial"]) {
    expect(screen.container.innerHTML).not.toContain(hidden);
  }
  await screen.getByRole("button", { name: "Hide names" }).click();
  await expect.element(screen.getByText("Game 01")).toBeVisible();
  for (const hidden of ["Try the shortcut", "Add a night race"]) {
    expect(screen.container.innerHTML).not.toContain(hidden);
  }
  // The art is what a streamer is showing. Only the words are private.
  expect(first().innerHTML).toContain("covers.webp");
  await screen.getByRole("button", { name: "Show names" }).click();
  await vi.waitFor(() => expect(first().innerHTML).toContain("covers.webp"));
  expect(first().textContent).toContain("Try the shortcut");
});

it.each([1320, 375])("keeps the creator's Studio layout on reopen at %i px", async (width) => {
  using stack = new DisposableStack();
  const { games, queue } = sampleStudio(stack);
  const { innerWidth, innerHeight } = window;
  await using _reset = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
  await page.viewport(width, 812);
  const studio = (key: string) => (
    <SidebarProvider>
      <StudioView key={key} games={games} queue={queue} />
    </SidebarProvider>
  );
  await using screen = await render(studio("first"), { router: "/studio" });
  const button = (name: string | RegExp) => screen.getByRole("button", { name });
  const first = () => screen.getByRole("region", { name: "Games" }).getByRole("listitem").first();
  await button("Organize").click();
  await button("Hide Reef from Studio").click();
  await expect.element(button(/Show hidden/)).toBeVisible();
  expect(screen.container.innerHTML).not.toContain("Reef");
  await expect.element(screen.getByText("4 cooking")).toBeVisible();
  await button("Move Summit to top").click();
  await vi.waitFor(() => expect(first().element().textContent).toContain("Summit"));
  await button("Move Summit down").click();
  await vi.waitFor(() => expect(first().element().textContent).toContain("Midnight"));
  await button("Move Summit up").click();
  await button("Done").click();
  await screen.rerender(studio("reopened"));
  await vi.waitFor(() => expect(first().element().textContent).toContain("Summit"));
  expect(screen.container.innerHTML).not.toContain("Reef");
  await button(/Show hidden/).click();
  await expect.element(button("Show Reef in Studio")).toBeVisible();
  setBroadcastMode(true);
  await expect.element(button("Hide names")).toBeVisible();
  expect(screen.container.innerHTML).not.toContain("Reef");
  await button(/Show hidden/).click();
  await button("Show Reef in Studio").click();
  await expect.element(screen.getByText("5 cooking")).toBeVisible();
  await expect.element(button(/Show hidden/)).not.toBeInTheDocument();
  const cards = screen.getByRole("region", { name: "Games" }).getByRole("listitem").elements();
  expect(cards[1]!.textContent).toContain("Reef");
  await button("Organize").click();
  const main = screen.getByRole("main").element();
  expect(main.scrollWidth).toBeLessThanOrEqual(main.clientWidth);
  expect(screen.router!.state.location.pathname).toBe("/studio");
});

it.each([1320, 375])("tours the live Studio and game panel at %i px", async (width) => {
  using stack = new DisposableStack();
  const { games, queue } = sampleStudio(stack);
  const { innerWidth, innerHeight } = window;
  await using _reset = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
  await page.viewport(width, 820);
  await using screen = await render(
    <SidebarProvider>
      <StudioTour from="app" games={games} queue={queue} />
    </SidebarProvider>,
    { router: "/settings/tools" },
  );
  await screen.router!.navigate({ to: "/studio" });
  const card = page.getByRole("dialog");
  for (const [title, target] of [
    ["Studio shows every game", "Studio"],
    ["Leave games cooking", "Neon Rush (sample)"],
    ["Meet your crew", "Worker models"],
    ["Play and give feedback", "Play v2"],
    ["Connect your tools", "MCP servers"],
    ["Start with an idea", "Add game"],
  ] as const) {
    await expect.element(card.getByRole("heading", { name: title })).toBeVisible();
    const ring = document.querySelector("[data-tour-spotlight]")!.getBoundingClientRect();
    await vi.waitFor(() => {
      const box = card.element().getBoundingClientRect();
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(width);
      expect(box.bottom).toBeLessThanOrEqual(820);
    });
    const [shown] = [...screen.container.querySelectorAll("[data-tour] *, [data-tour]")]
      .filter((el) => el.textContent?.trim() === target)
      .map((el) => el.getBoundingClientRect());
    expect(shown!.top).toBeGreaterThanOrEqual(ring.top);
    expect(shown!.bottom).toBeLessThanOrEqual(ring.bottom);
    if (title !== "Start with an idea") await card.getByRole("button", { name: "Next" }).click();
  }
  await card.getByRole("button", { name: "Back" }).click();
  await expect.element(card.getByRole("heading", { name: "Connect your tools" })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(screen.router!.state.location.pathname).toBe("/settings/tools"));
});

const local = EnvironmentId.make("local");
const swarm = EnvironmentId.make("swarm");
const load = (cpuUtilization: number): HostResourcesSnapshot => ({
  sampledAt: 0,
  cpuUtilization,
  cpuCount: 16,
  availableMemoryBytes: 8,
  totalMemoryBytes: 32,
});

it.each([1320, 375])(
  "names each computer, what dropped and which run went quiet at %i px",
  async (width) => {
    using stack = new DisposableStack();
    const { games, queue } = sampleStudio(stack);
    const { innerWidth, innerHeight } = window;
    await using _reset = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 812);
    const start = Date.parse("2026-12-21T09:00:00Z");
    const minutesAgo = (minutes: number) => new Date(start - minutes * 60_000).toISOString();
    // Studio's rows hold a running thread's time back, so all of these look an hour old there.
    const held = games.map((entry, index) => ({
      ...entry,
      thread: { ...entry.thread, updatedAt: minutesAgo(60) },
      status: index === 3 ? ("attention" as const) : ("working" as const),
      notice: index === 3 ? ("approval" as const) : undefined,
    }));
    const helper = scopeThreadRef(swarm, ThreadId.make("helper"));
    const working = held.map((entry, index) => {
      const lead = scopeThreadRef(local, entry.thread.id);
      return {
        ...entry,
        work: { lead: entry.thread, threads: index === 2 ? [lead, helper] : [lead], current: true },
      };
    });
    const offline = {
      ...working[4]!,
      status: "offline" as const,
      cooking: false,
      work: undefined,
      away: new Map([[EnvironmentId.make("mini"), { waiting: 2, cooking: true }]]),
    };
    // Midnight is silent, Reef streams, Valley's helper streams and Tower waits for an approval.
    const live = [12, 0, 60, 60].map((minutes, index) =>
      Atom.make({ ...held[index]!.thread, updatedAt: minutesAgo(minutes) }),
    );
    const helping = Atom.make({ ...held[2]!.thread, updatedAt: minutesAgo(1) });
    const shell = vi.spyOn(environmentThreadShells, "threadShellAtom");
    stack.defer(() => shell.mockRestore());
    shell.mockImplementation((ref) =>
      ref.threadId === helper.threadId
        ? helping
        : live[held.findIndex((entry) => entry.thread.id === ref.threadId)]!,
    );
    const resources = vi.spyOn(serverEnvironment, "liveHostResources");
    stack.defer(() => resources.mockRestore());
    const loads = [0.2, 0.91].map((cpu) => Atom.make(AsyncResult.success(load(cpu))));
    resources.mockImplementation(({ environmentId }) => loads[environmentId === swarm ? 1 : 0]!);
    const save = vi
      .spyOn(serverEnvironment.updateSettings, "run")
      .mockImplementation(() => Effect.never);
    stack.defer(() => save.mockRestore());
    const registry = AtomRegistry.make({
      initialValues: [
        ...seedComputers([
          { id: local, name: "Stream PC", settings: { heavyWorkEnvironmentId: swarm } },
          { id: swarm, name: "SWARM-1" },
          { id: EnvironmentId.make("mini"), name: "Old Mini", phase: "offline" },
        ]),
        Atom.initialValue(serverEnvironment.updateSettings.permissionAtom(local), true),
      ],
    });
    stack.defer(() => registry.dispose());
    const timers = stack.use(fakeTimers({ now: start }));
    await using screen = await render(
      <RegistryContext value={registry}>
        <SidebarProvider>
          <StudioView games={[...working.slice(0, 4), offline]} queue={queue.slice(3, 4)} />
        </SidebarProvider>
      </RegistryContext>,
      { router: "/studio" },
    );
    const computers = screen.getByRole("region", { name: "Computers" });
    const rows = () =>
      computers
        .getByRole("listitem")
        .elements()
        .map((row) => row.textContent);
    expect(rows()).toEqual([
      expect.stringMatching(/Stream PC.*Connected.*4 cooking.*CPU 20%.*Memory 75%/),
      expect.stringMatching(/SWARM-1.*Heavy work.*Connected.*1 cooking.*CPU 91%.*Turn off/),
      expect.stringMatching(/Old Mini.*Offline$/),
    ]);
    // An offline computer is never asked for its load.
    expect(resources.mock.calls.map(([target]) => target.environmentId)).not.toContain("mini");

    const inbox = screen.getByRole("region", { name: "Inbox" });
    await expect
      .element(inbox.getByText("Old Mini is offline. 2 things were waiting. 1 game was cooking."))
      .toBeVisible();
    expect(inbox.getByRole("button").elements()).toHaveLength(1);
    await expect.element(inbox.getByText("Stream PC")).toBeVisible();

    const quiet = () =>
      screen
        .getByRole("region", { name: "Games" })
        .getByRole("listitem")
        .elements()
        .map((card) => /No update for (\d+) min/.exec(card.textContent)?.[1]);
    expect(quiet()).toEqual(["12", undefined, undefined, undefined, undefined]);
    await act(() => vi.advanceTimersByTimeAsync(10 * 60_000));
    expect(quiet()).toEqual(["22", "10", "11", undefined, undefined]);
    // One new line of output clears it, without waiting for the next look.
    await act(() =>
      registry.set(live[0]!, {
        ...held[0]!.thread,
        updatedAt: new Date(start + 10 * 60_000).toISOString(),
      }),
    );
    expect(quiet()).toEqual([undefined, "10", "11", undefined, undefined]);
    expect(screen.container.textContent).not.toMatch(/stuck|stalled/i);
    const main = screen.getByRole("main").element();
    expect(main.scrollWidth).toBeLessThanOrEqual(main.clientWidth);

    // Nobody can see the load while the window is hidden, so nothing asks for it.
    using hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(computers.element().textContent).not.toContain("CPU");
    hidden.mockReturnValue("visible");
    await act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(computers.element().textContent).toContain("CPU 91%");

    timers[Symbol.dispose]();
    const names = ["Stream PC", "SWARM-1", "Old Mini"];
    stack.defer(installBroadcastMode(window));
    stack.defer(() => setBroadcastComputerLabels([]));
    setBroadcastComputerLabels(names);
    setBroadcastMode(true);
    await vi.waitFor(() => {
      const masked = [...(CSS.highlights.get("glitchless-broadcast") ?? [])].map(String);
      for (const name of names)
        expect(masked.filter((text) => text === name)).toHaveLength(
          screen.container.textContent.split(name).length - 1,
        );
    });
    setBroadcastMode(false);

    await computers.getByRole("button", { name: "Turn off heavy work" }).click();
    expect(save.mock.calls[0]?.[1]).toEqual({
      environmentId: local,
      input: { patch: { heavyWorkEnvironmentId: null } },
    });
    await screen.getByRole("button", { name: "Open chat" }).first().click();
    await vi.waitFor(() => expect(screen.router!.state.location.pathname).toBe("/local/turn-1"));
  },
);

it.each([1320, 375])("copies a game to another computer and back at %i px", async (width) => {
  using stack = new DisposableStack();
  const { games } = sampleStudio(stack);
  const { innerWidth, innerHeight } = window;
  await using _reset = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
  await page.viewport(width, 812);
  const status = Atom.make(AsyncResult.success<GameComputers>({ copies: [], syncs: [] }));
  const follow = vi.spyOn(projectEnvironment, "gameComputers").mockReturnValue(status);
  stack.defer(() => follow.mockRestore());
  const sync = vi
    .spyOn(projectEnvironment.syncGame, "run")
    .mockImplementationOnce(() =>
      Effect.fail(new GameSyncError({ reason: "offline", message: "SWARM-1 stopped answering." })),
    )
    .mockImplementation(() => Effect.void);
  stack.defer(() => sync.mockRestore());
  const permission = vi
    .spyOn(projectEnvironment.syncGame, "permissionAtom")
    .mockReturnValue(Atom.make(true));
  stack.defer(() => permission.mockRestore());
  const registry = AtomRegistry.make({
    initialValues: [
      ...seedComputers([
        { id: local, name: "Stream PC" },
        { id: swarm, name: "SWARM-1" },
        { id: EnvironmentId.make("old"), name: "Old PC", capabilities: { gameSync: false } },
        { id: EnvironmentId.make("mini"), name: "Mini", phase: "offline" },
      ]),
    ],
  });
  stack.defer(() => registry.dispose());
  await using screen = await render(
    <RegistryContext value={registry}>
      <ToastProvider>
        <SidebarProvider>
          <StudioView games={games.slice(0, 1)} queue={[]} />
        </SidebarProvider>
      </ToastProvider>
    </RegistryContext>,
    { router: "/studio" },
  );
  type Sync = GameComputers["syncs"][number];
  const report = (direction: Sync["direction"], progress: Sync["progress"]) =>
    act(() =>
      registry.set(
        status,
        AsyncResult.success<GameComputers>({
          copies: [
            {
              environmentId: swarm,
              remoteProjectId: ProjectId.make("remote-midnight"),
              syncedAt: "2026-12-21T09:00:00Z",
            },
          ],
          syncs: [{ environmentId: swarm, direction, progress }],
        }),
      ),
    );
  const dialog = page.getByRole("dialog");
  const button = (name: string) => dialog.getByRole("button", { name, exact: true });
  const more = screen.getByRole("button", { name: "More for Midnight" });
  const item = (name: string) => page.getByRole("menuitem", { name });

  // Studio can hold many games. None follows its copies until someone asks.
  expect(follow).not.toHaveBeenCalled();
  await more.click();
  await expect.element(item("Copy to SWARM-1")).toBeVisible();
  await expect.element(item("Update Glitchless Build on Old PC")).toBeDisabled();
  await expect.element(item("Copy to Mini")).not.toBeInTheDocument();
  await expect.element(item("Bring back changes from SWARM-1")).not.toBeInTheDocument();
  await item("Copy to SWARM-1").click();
  for (const fact of [
    "This computer keeps its own copy.",
    "Chat history stays here.",
    ".env files and engine caches are not copied.",
  ])
    await expect.element(dialog.getByText(fact)).toBeVisible();
  expect(sync).not.toHaveBeenCalled();
  await button("Copy game").click();
  await expect.element(dialog.getByText("SWARM-1 stopped answering.")).toBeVisible();
  await expect.element(dialog.getByText(/picks up where it stopped/)).toBeVisible();
  await button("Try again").click();
  const send = {
    environmentId: local,
    input: { projectId: "Midnight", environmentId: swarm, direction: "send" },
  };
  expect(sync.mock.calls.map(([, input]) => input)).toEqual([send, send]);
  await report("send", {
    type: "copying",
    files: 40,
    totalFiles: 80,
    bytes: 2 * 1024 ** 3,
    totalBytes: 8 * 1024 ** 3,
  });
  await expect.element(dialog.getByText("40 of 80 files · 2.00 GB of 8.00 GB")).toBeVisible();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  await button("Close").first().click();
  await screen.getByRole("button", { name: "Copying to SWARM-1 · 25%" }).click();
  await report("send", {
    type: "done",
    remoteProjectId: ProjectId.make("remote-midnight"),
    changed: 80,
    conflicts: [],
  });
  await expect.element(button("Open on SWARM-1")).toBeVisible();
  await button("Close").first().click();

  await more.click();
  await item("Bring back changes from SWARM-1").click();
  await button("Bring back changes").click();
  await vi.waitFor(() =>
    expect(sync.mock.calls.at(-1)?.[1].input).toEqual({ ...send.input, direction: "bring" }),
  );
  await report("bring", {
    type: "done",
    remoteProjectId: ProjectId.make("remote-midnight"),
    changed: 5,
    conflicts: ["Maps/Arena.umap", "Config/Input.ini", "Hero.uasset"],
    conflictFolder: "from-swarm",
  });
  await expect.element(dialog.getByText("5 files changed here.")).toBeVisible();
  await expect
    .element(dialog.getByText("You both changed 3 files. Yours are kept, theirs are in from-swarm"))
    .toBeVisible();
  setBroadcastMode(true);
  await expect.element(dialog.getByText(/in a separate folder in your game/)).toBeVisible();
  expect(document.body.textContent).not.toMatch(/from-swarm|Arena/);
  await report("bring", { type: "failed", reason: "failed", message: "Couldn’t read Arena.umap" });
  await expect.element(dialog.getByText("The copy didn’t finish.")).toBeVisible();
  await expect.element(button("Try again")).toBeVisible();
  expect(document.body.textContent).not.toContain("Arena");
  setBroadcastMode(false);
  await expect.element(dialog.getByText("Couldn’t read Arena.umap")).toBeVisible();

  // The game panel has the same choices, and shows a copy that another window started.
  await report("send", { type: "checking" });
  await screen.rerender(
    <RegistryContext value={registry}>
      <GameSync
        placement="rail"
        environmentId={local}
        projectId={ProjectId.make("Midnight")}
        name="Midnight"
      />
    </RegistryContext>,
  );
  await expect.element(screen.getByRole("button", { name: "Copying to SWARM-1…" })).toBeVisible();
  const mayChange = vi
    .spyOn(serverEnvironment.updateSettings, "permissionAtom")
    .mockReturnValue(Atom.make(true));
  stack.defer(() => mayChange.mockRestore());
  await screen.getByRole("button", { name: "Computers Heavy work off" }).click();
  await expect.element(item("Bring back changes from SWARM-1")).toBeVisible();
  const choice = (name: string) => page.getByRole("menuitemradio", { name });
  await expect.element(choice("This computer")).toBeChecked();
  await expect.element(choice("Old PC")).toBeDisabled();
  await expect.element(choice("Mini Offline")).toBeDisabled();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  await item("Add a computer").click();
  await expect.element(dialog.getByText("Use another computer from here")).toBeVisible();
});
