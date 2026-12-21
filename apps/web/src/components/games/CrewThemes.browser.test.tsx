import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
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
