import { RegistryContext } from "@effect/atom-react";
import { Atom, AtomRegistry } from "effect/reactivity";
import { useState } from "react";
import { serverEnvironment } from "~/state/server";
import type { GameTheme } from "@t3tools/shared/glitchlessLook";
import { GameScene, gameStyles } from "./GameScene";
import { GameAppearance } from "./GameAppearance";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  NodeId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import ChatMarkdown from "../ChatMarkdown";
import { GameContext } from "./gameContext";
import { CrewThemeButton } from "./CrewThemesPanel";
import { CrewEntrance } from "./CrewStudio";
import {
  onCrewThemeChange,
  removeCrewTheme,
  astroCats,
  parseCrewTheme,
  pondParty,
  saveCrewTheme,
  selectCrewTheme,
  themeKey,
} from "./crewThemes";

const game = {
  id: ProjectId.make("demo"),
  environmentId: EnvironmentId.make("studio"),
  title: "Orchard",
  workspaceRoot: "/work/orchard",
  repositoryIdentity: null,
  defaultModelSelection: null,
  createdAt: "2026-03-01T00:00:00.000Z",
  updatedAt: "2026-03-01T00:00:00.000Z",
  scripts: [],
};
const threadRef = scopeThreadRef(game.environmentId, ThreadId.make("worker"));
const custom = {
  ...pondParty,
  name: "A tiny pond",
  calls: { cook: "Hop to it!", swarm: "Frog party!" },
};

function isolatedThemes() {
  const old = localStorage.getItem(themeKey);
  localStorage.removeItem(themeKey);
  return {
    [Symbol.dispose]: () => {
      if (old === null) localStorage.removeItem(themeKey);
      else localStorage.setItem(themeKey, old);
    },
  };
}

it("accepts bounded inert sprites and short phrases, never external art or executable extras", () => {
  for (const item of [astroCats, pondParty, custom])
    expect(parseCrewTheme(JSON.stringify(item))).toEqual(item);
  for (const input of [
    { script: "console.log(1)" },
    { name: "https://example.org" },
    { tag: "1234567" },
    { calls: { ...custom.calls, cook: "a@b.example" } },
    { lines: { lead: ["<svg>", "done"] } },
    { lines: { lead: ["sk-testkey", "done"] } },
    { mascot: { ...custom.mascot, rows: Array(8).fill("11111119") } },
    { mascot: { ...custom.mascot, working: Array(8).fill("11111111") } },
    { mascot: { ...custom.mascot, done: Array(12).fill("............") } },
    { mascot: { ...custom.mascot, src: "file:///demo" } },
    { accent: "url(https://example.org)" },
    { effect: "flash" },
  ])
    expect(parseCrewTheme(JSON.stringify({ ...custom, ...input }))).toBeNull();
  expect(parseCrewTheme(" ".repeat(13000) + JSON.stringify(custom))).toBeNull();
  expect(parseCrewTheme("not JSON")).toBeNull();
});

it.each([1280, 375])(
  "previews without applying, switches, remixes and restores Glitchy at %i px",
  async (width) => {
    const { innerWidth, innerHeight } = window;
    await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 812);
    using _library = isolatedThemes();
    const onDraft = vi.fn<(text: string) => boolean>(() => true);
    const onDrafted = vi.fn();
    const view = () => (
      <GameContext value={{ game, threadRef, onDraft }}>
        <CrewThemeButton onDrafted={onDrafted} />
      </GameContext>
    );
    await using screen = await render(view());
    const open = () => screen.getByRole("button", { name: "Crew themes" }).click();
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await open();
    await expect.element(button("Glitchy")).toHaveAttribute("aria-current", "true");
    await button("Astro Cats").click();
    await expect.element(page.getByText("Purr engines on")).toBeVisible();
    expect(localStorage.getItem(themeKey)).toBeNull();
    await button("Done").click();
    await expect.element(page.getByText("All paws clear!")).toBeVisible();
    const canvas = document.querySelector<HTMLCanvasElement>(
      '[data-crew="preview"] canvas[data-pose="done"]',
    )!;
    expect(canvas.width).toBe(14);
    expect(canvas.getContext("2d")!.getImageData(2, 0, 1, 1).data[3]).toBe(255);
    await button("Cooking").click();
    const banner = () => document.querySelector('[data-crew="demo"] strong');
    expect(banner()?.textContent).toBe("Ignition!");
    await button("Swarm").click();
    expect(banner()?.textContent).toBe("Launch the fleet!");
    expect(document.querySelectorAll('[data-crew="preview"] [data-crew="room"]')).toHaveLength(1);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    const modal = page.getByRole("dialog").element();
    expect(modal.scrollWidth).toBeLessThanOrEqual(modal.clientWidth + 1);
    await button("Use theme").click();
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await screen.rerender(<div />);
    await screen.rerender(view());
    await open();
    await expect.element(button("Astro Cats")).toHaveAttribute("aria-current", "true");
    await page.getByRole("textbox").fill("Make these purple.");
    await button("Open draft").click();
    expect(onDrafted).toHaveBeenCalledOnce();
    expect(onDraft).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("$crew-theme"));
    expect(onDraft.mock.calls[0]![0]).toContain("Make these purple.");
    expect(onDraft.mock.calls[0]![0]).toContain("Astro Cats");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await open();
    await button("Glitchy").click();
    await button("Use theme").click();
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(themeKey)!)).toEqual({ selected: "glitchy", saved: [] });
  },
);

it("only shows a completed proposal in its own game thread and saves on click", async () => {
  using _library = isolatedThemes();
  const fence = "\u0060\u0060\u0060";
  const text = [fence + "glitchless-crew-theme", JSON.stringify(custom), fence].join("\n");
  const proposal = (same: boolean, isStreaming = false) => (
    <GameContext value={{ game, threadRef }}>
      <ChatMarkdown
        cwd={undefined}
        text={text}
        isStreaming={isStreaming}
        threadRef={same ? threadRef : scopeThreadRef(game.environmentId, ThreadId.make("other"))}
      />
    </GameContext>
  );
  await using screen = await render(proposal(false));
  const save = screen.getByRole("button", { name: "Save and use" });
  expect(save.elements()).toHaveLength(0);
  await screen.rerender(proposal(true, true));
  expect(save.elements()).toHaveLength(0);
  await screen.rerender(proposal(true));
  await expect.element(save).toBeVisible();
  expect(localStorage.getItem(themeKey)).toBeNull();
  await save.click();
  await expect.element(screen.getByRole("button", { name: "Active" })).toBeDisabled();
  expect(saveCrewTheme(custom)).toBe(true);
  expect(JSON.parse(localStorage.getItem(themeKey)!).saved).toHaveLength(1);
  await screen.getByRole("button", { name: "Crew themes" }).click();
  await page.getByRole("button", { name: "Remove theme" }).click();
  await page.getByRole("button", { name: "Remove theme" }).click();
  await expect
    .element(page.getByRole("button", { name: "Glitchy" }))
    .toHaveAttribute("aria-current", "true");
  await userEvent.keyboard("{Escape}");
  await expect.element(save).toBeVisible();
  expect(JSON.parse(localStorage.getItem(themeKey)!).saved).toHaveLength(0);
});

it("reviews imported packs before activation and exports only the chosen design", async () => {
  using _library = isolatedThemes();
  await using screen = await render(<CrewThemeButton />);
  await screen.getByRole("button", { name: "Crew themes" }).click();
  const file = document.querySelector<HTMLInputElement>('input[aria-label="Import crew theme"]')!;
  const upload = (text: string) =>
    userEvent.upload(file, new File([text], "crew.json", { type: "application/json" }));
  await upload(JSON.stringify({ ...custom, script: "not allowed" }));
  await expect
    .element(page.getByText("Choose a valid crew theme JSON file up to 12 KB."))
    .toBeVisible();
  await upload(JSON.stringify(custom));
  await expect.element(page.getByText("A tiny pond", { exact: true })).toBeVisible();
  expect(
    page.getByText("Choose a valid crew theme JSON file up to 12 KB.").elements(),
  ).toHaveLength(0);
  expect(localStorage.getItem(themeKey)).toBeNull();
  let download = "";
  let url = "";
  using _download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    download = this.download;
    url = this.href;
  });
  await page.getByRole("button", { name: "Export crew theme" }).click();
  expect(download).toBe("A tiny pond-crew.json");
  try {
    expect(await (await fetch(url)).json()).toEqual(custom);
  } finally {
    URL.revokeObjectURL(url);
  }
  expect(localStorage.getItem(themeKey)).toBeNull();
  await page.getByRole("button", { name: "Save and use" }).click();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  const library = JSON.parse(localStorage.getItem(themeKey)!);
  expect(library.saved).toHaveLength(1);
  expect(library.selected).toBe(library.saved[0].id);
});

it("announces real launches in the saved voice without replaying on a theme switch", async () => {
  using _library = isolatedThemes();
  expect(selectCrewTheme("astro")).toBe(true);
  await using screen = await render(<CrewEntrance runId="idle" active={0} />);
  await screen.rerender(<CrewEntrance runId="working" active={3} />);
  const launch = () => document.querySelector('[data-crew="launch"]');
  await expect.poll(() => launch()?.textContent).toContain("Launch the fleet!");
  expect(launch()?.getAttribute("data-effect")).toBe("warp");
  await screen.rerender(<CrewEntrance runId="working" active={0} />);
  expect(selectCrewTheme("pond")).toBe(true);
  await screen.rerender(<CrewEntrance runId="working" active={0} />);
  expect(launch()).toBeNull();
});

it("resets OBS consent only when the active pack changes, even across a quick switch back", () => {
  using _library = isolatedThemes();
  expect(saveCrewTheme(custom)).toBe(true);
  const id = JSON.parse(localStorage.getItem(themeKey)!).selected;
  selectCrewTheme("astro");
  const changed = vi.fn();
  const stop = onCrewThemeChange(changed);
  try {
    expect(removeCrewTheme(id)).toBe(true);
    expect(removeCrewTheme(id)).toBe(false);
    expect(removeCrewTheme("astro")).toBe(false);
    expect(changed).not.toHaveBeenCalled();
    selectCrewTheme("pond");
    selectCrewTheme("astro");
    expect(changed).toHaveBeenCalledTimes(2);
  } finally {
    stop();
  }
});

it("keeps chat, messages and controls readable across opposite app and game palettes", async () => {
  const ctx = document.createElement("canvas").getContext("2d")!;
  const luminance = (color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    const rgb = ctx.getImageData(0, 0, 1, 1).data;
    const linear = (channel: number) => {
      const c = channel / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return linear(rgb[0]!) * 0.2126 + linear(rgb[1]!) * 0.7152 + linear(rgb[2]!) * 0.0722;
  };
  const sample = (canvas: string) => (
    <div
      data-game-theme="active"
      style={gameStyles({ canvas, scene: "world", accent: "#2ee6a6", motion: false })}
    >
      <p className="text-foreground">Chat</p>
      <p className="bg-message text-message-foreground">Message</p>
      <p className="text-muted-foreground">Controls</p>
    </div>
  );
  await using screen = await render(
    <>
      {sample("#0b1222")}
      {sample("#f8f9fc")}
    </>,
  );
  for (const line of screen.container.querySelectorAll("p")) {
    const style = getComputedStyle(line);
    const surface =
      style.backgroundColor === "rgba(0, 0, 0, 0)"
        ? getComputedStyle(line.parentElement!).backgroundColor
        : style.backgroundColor;
    const fg = luminance(style.color);
    const bg = luminance(surface);
    expect(
      (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05),
      line.textContent,
    ).toBeGreaterThanOrEqual(4.45);
  }
});

it.each([1440, 375])(
  "follows the saved design and live crew only in Pixel world at %i px",
  async (width) => {
    const { innerWidth, innerHeight } = window;
    await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 812);
    using _library = isolatedThemes();
    const info = {
      ...DEFAULT_SERVER_SETTINGS,
      projectSettingsOverrides: {
        [game.id]: {
          gameDirection: {
            current: "A moonlit pond",
            revision: 1,
            design: {
              title: "Orchard",
              art: "Forest above the lake",
              genre: "Adventure",
              pitch: "Rescue the fireflies",
              objective: "Cross the water",
              mechanics: "Jump",
              decision: "Dusk",
              palette: ["#f3b577", "#32985c"],
              backdrop: {
                landscape: "city",
                sky: "rings",
                emblem: "...11.../..1221../.123321./..1221../...11.../...11.../...11.../........",
              } as const,
            },
          },
        },
      },
    };
    const registry = AtomRegistry.make({
      initialValues: [
        Atom.initialValue(serverEnvironment.settingsValueAtom(game.environmentId), info, {
          skipInitialRun: true,
        }),
      ],
    });
    using _registry = { [Symbol.dispose]: () => registry.dispose() };
    using _settings = {
      [Symbol.dispose]: registry.mount(serverEnvironment.settingsValueAtom(game.environmentId)),
    };
    const theme: GameTheme = { canvas: "#0b1222", accent: "#2ee6a6", scene: "world", motion: true };
    const helper = {
      id: NodeId.make("art"),
      title: "Private art brief",
      status: "running",
      origin: "app_owned",
      runId: RunId.make("lead-run"),
      completedAt: null,
      model: null,
    } as const;
    const view = (working: boolean, chosen = theme) => (
      <RegistryContext value={registry}>
        <GameContext
          value={{
            game,
            threadRef,
            leadBusy: working,
            helpers: working
              ? [
                  helper,
                  { ...helper, id: NodeId.make("story") },
                  { ...helper, id: NodeId.make("level") },
                  { ...helper, status: "completed", id: NodeId.make("finished") },
                ]
              : [],
          }}
        >
          <div
            className="relative h-[700px] w-full overflow-hidden"
            style={{ backgroundColor: theme.canvas }}
          >
            <GameScene theme={chosen} cover={null} />
          </div>
        </GameContext>
      </RegistryContext>
    );
    await using screen = await render(view(true));
    const world = () => screen.container.querySelector<HTMLElement>("[data-pixel-world]");
    const canvas = () => world()?.querySelector("canvas");
    expect(world()?.dataset.pixelWorld).toBe("city");
    expect(world()?.dataset.sky).toBe("rings");
    expect(world()?.style.getPropertyValue("--signal")).toBe("#f3b577");
    expect(world()?.querySelectorAll('[data-world-bot="running"]')).toHaveLength(4);
    expect(world()?.textContent).not.toContain(helper.title);
    expect(getComputedStyle(world()!).pointerEvents).toBe("none");
    await vi.waitFor(() => expect(canvas()?.height).toBeGreaterThan(150));
    expect(canvas()?.getContext("2d")?.getImageData(10, 10, 1, 1).data[3]).toBe(255);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await screen.rerender(view(true, { ...theme, landscape: "forest", motion: false }));
    expect(world()?.dataset.pixelWorld).toBe("forest");
    expect(world()?.dataset.sky).toBeUndefined();
    expect(world()?.getAnimations({ subtree: true })).toHaveLength(0);
    await vi.waitFor(() => expect(canvas()?.height).toBeGreaterThan(150));
    await screen.rerender(view(false, { ...theme, landscape: "volcano" }));
    expect(world()?.dataset.lead).toBe("idle");
    expect(world()?.querySelectorAll("[data-world-bot]")).toHaveLength(1);
    function Editor() {
      const [choice, setChoice] = useState<GameTheme | null>(null);
      return (
        <RegistryContext value={registry}>
          <div className="w-full max-w-md bg-background p-3 text-foreground">
            <GameAppearance game={game} theme={choice} cover={null} change={setChoice} />
          </div>
        </RegistryContext>
      );
    }
    await screen.rerender(<Editor />);
    expect(world()).toBeNull();
    const button = (name: string) => screen.getByRole("button", { name, exact: true });
    await button("Pixel world").click();
    expect(world()?.dataset.pixelWorld).toBe("city");
    expect(world()?.dataset.sky).toBe("rings");
    await button("Volcano").click();
    expect(world()?.dataset.pixelWorld).toBe("volcano");
    await button("Follow Historian").click();
    expect(world()?.dataset.pixelWorld).toBe("city");
    expect(world()?.dataset.sky).toBe("rings");
    await button("Stars").click();
    expect(world()).toBeNull();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  },
);
