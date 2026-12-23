import { RegistryContext } from "@effect/atom-react";
import { DEFAULT_SERVER_SETTINGS, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { setBroadcastMode } from "../../broadcast/broadcastMode";
import appCss from "../../index.css?inline";
import { buildSidebarProjectSnapshots } from "../../sidebarProjectGrouping";
import { serverEnvironment } from "../../state/server";
import { makeThreadFixture } from "../../test-fixtures";
import { StudioTour } from "../onboarding/StudioTour";
import { SidebarProvider } from "../ui/sidebar";
import { saveLook } from "./coverStore";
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
  for (const hidden of ["covers.webp", "Try the shortcut", "Add a night race"]) {
    expect(screen.container.innerHTML).not.toContain(hidden);
  }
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
