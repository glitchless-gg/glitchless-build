import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { EnvironmentId, ProjectId, type GameCardResponse } from "@t3tools/contracts";
import { GameContext } from "./gameContext";
import { GameCover } from "./GameCover";
import { saveCover } from "./coverStore";
import type { SetupGuide } from "./useSetupChoices";
import type { SetupArtProvider } from "./useSetupArt";
import { GameWalkthrough } from "./GameWalkthrough";
import { nativeImageTool } from "./gameBrief";

const button = (name: string | RegExp) => page.getByRole("button", { name });
function mountGuide() {
  const insert = vi.fn();
  const focus = vi.fn();
  return { insert, focus, view: <GameWalkthrough insert={insert} focusComposer={focus} /> };
}
it("turns one idea into a short editable mockup request on a narrow screen", async () => {
  const { innerWidth, innerHeight } = window;
  await using _reset = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
  await page.viewport(375, 800);
  const guide = mountGuide();
  await using screen = await render(guide.view);
  await screen.getByRole("button", { name: "Guided setup" }).click();
  await expect.element(button("Try a mockup first")).not.toBeInTheDocument();
  await button("Defend a mythical shrine with towers").click();
  await button("Place a tower at a bend").click();
  await button("Isometric").click();
  await button("After dark").click();
  await button(/Mood.*After dark/).click();
  await button("Golden hour").click();
  expect(guide.insert).not.toHaveBeenCalled();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(375);
  await button("Try a mockup first").click();
  expect(guide.insert).toHaveBeenCalledOnce();
  expect(guide.insert.mock.calls[0]?.[0]).toContain("HTML mockup");
  expect(guide.insert.mock.calls[0]?.[0]).toContain("mythical shrine");
  expect(guide.insert.mock.calls[0]?.[0]).toContain("Place a tower at a bend");
  expect(guide.insert.mock.calls[0]?.[0]).toContain("Isometric");
  expect(guide.insert.mock.calls[0]?.[0]).toContain("Golden hour");
  expect(guide.insert.mock.calls[0]?.[0]).not.toContain("After dark");
  expect(guide.focus).toHaveBeenCalledOnce();
});
it("can leave guided setup and focus a blank prompt", async () => {
  const guide = mountGuide();
  await using screen = await render(guide.view);
  await screen.getByRole("button", { name: "Guided setup" }).click();
  await button("Back").click();
  await button("Just prompt").click();
  expect(guide.focus).toHaveBeenCalledOnce();
  expect(guide.insert).not.toHaveBeenCalled();
});

it("offers the native image preference with a supported provider and leaves paid use unapproved", async () => {
  const insert = vi.fn();
  await using screen = await render(
    <GameWalkthrough
      insert={insert}
      focusComposer={vi.fn()}
      imageTool={nativeImageTool("antigravity", [])}
    />,
  );
  await screen.getByRole("button", { name: "Guided setup" }).click();
  await page.getByRole("combobox", { name: "Dimensions" }).selectOptions("3D");
  await page.getByRole("combobox", { name: "Players" }).selectOptions("coop");
  await button("Race through a city at sunset").click();
  await button("Drift around a hairpin").click();
  await button("Chase camera").click();
  await button("Skip").click();
  const select = page.getByRole("combobox", { name: /Game art/ });
  await expect.element(select).toHaveValue("ask");
  await select.selectOptions(page.getByRole("option", { name: "Let Glitchy illustrate" }));
  await expect.element(select).toHaveValue("native");
  await button("Build the first playable").click();
  expect(insert.mock.calls[0]?.[0]).toContain("3D · Co-op");
  expect(insert.mock.calls[0]?.[0]).toContain("Nano Banana if included");
  expect(insert.mock.calls[0]?.[0]).toContain("the connected tool’s default");
  expect(insert.mock.calls[0]?.[0]).toContain("Ask before any extra cost");
});

it("keeps a typed idea editable offline without assigning it a stock theme", async () => {
  const guide = mountGuide();
  await using screen = await render(guide.view);
  await screen.getByRole("button", { name: "Guided setup" }).click();
  await page.getByRole("textbox").fill("Underwater tower defense");
  await button("Next").click();
  await expect.element(page.getByText(/Connect a model for suggestions/)).toBeVisible();
  await expect.element(button("Reroute the first wave")).not.toBeInTheDocument();
  await page.getByRole("textbox").fill("Reroute the first wave");
  await button("Next").click();
  await page.getByRole("textbox").fill("Top down");
  await button("Next").click();
  await button("Skip").click();
  await button(/Idea.*Underwater/).click();
  await button("Run a ramen shop for ghosts").click();
  await button("Discover a secret recipe").click();
  await button("Skip").click();
  await button("Skip").click();
  await button("Build the first playable").click();
  expect(guide.insert.mock.calls[0]?.[0]).toContain("secret recipe");
  expect(guide.insert.mock.calls[0]?.[0]).not.toMatch(/Underwater|Reroute|Top down/);
});

function sampleSheet(): GameCardResponse {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  ["red", "blue", "lime", "orange"].forEach((color, i) => {
    ctx.fillStyle = color;
    ctx.fillRect((i % 2) * 256, Math.floor(i / 2) * 256, 256, 256);
  });
  return { type: "ready", mime: "image/png", image: canvas.toDataURL().split(",")[1]! };
}

it("uses one sheet per confirmed step and saves only the chosen library cover", async () => {
  const game = {
    id: ProjectId.make("art"),
    environmentId: EnvironmentId.make("card-test"),
    title: "Custom",
    workspaceRoot: "/local/game",
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    scripts: [],
  };
  await using _clear = { [Symbol.asyncDispose]: () => saveCover([game], null) };
  const insert = vi.fn();
  const generate = vi.fn<SetupArtProvider["generate"]>(async () => sampleSheet());
  await using screen = await render(
    <GameContext value={{ game, threadRef: null }}>
      <div data-testid="library">
        <GameCover game={game} />
      </div>
      <GameWalkthrough
        insert={insert}
        focusComposer={vi.fn()}
        cardArt={{ key: "first", name: "Codex", generate }}
      />
    </GameContext>,
  );
  await screen.getByRole("button", { name: "Guided setup" }).click();
  const toggle = page.getByRole("checkbox", { name: /Glitchy illustrates/ });
  await expect.element(toggle).toBeChecked();
  expect(generate).not.toHaveBeenCalled();
  await button("Defend a mythical shrine with towers").click();
  const image = (choice: string) => button(choice).element().querySelector("img");
  await expect.poll(() => image("Place a tower at a bend")?.src).toMatch(/^data:image/);
  const colors = [
    "Place a tower at a bend",
    "Combine two divine powers",
    "Reroute the first wave",
  ].map((choice) => image(choice)?.src);
  expect(new Set(colors).size).toBe(3);
  expect(generate).toHaveBeenCalledWith(
    expect.objectContaining({ stage: "move", idea: "Defend a mythical shrine with towers" }),
  );
  await button("Place a tower at a bend").click();
  await expect.poll(() => image("Isometric")?.src).toBe(colors[1]);
  await button("Back").click();
  await expect.element(button("Place a tower at a bend")).toBeVisible();
  expect(image("Place a tower at a bend")?.src).toBe(colors[0]);
  await button("Place a tower at a bend").click();
  await button("Isometric").click();
  await expect.poll(() => image("Golden hour")?.src).toBe(colors[0]);
  await button("After dark").click();
  expect(generate).toHaveBeenCalledTimes(3);
  expect(generate.mock.calls[2]?.[0].direction).toContain("Isometric");
  const library = screen.getByTestId("library").element();
  expect(library.querySelector("img")).toBeNull();
  await button("Use as box art").click();
  await expect.element(button("Saved")).toBeDisabled();
  expect(library.querySelector("img")?.src).toMatch(/^data:image/);
  expect(colors).not.toContain(library.querySelector("img")?.src);
  await button("Build the first playable").click();
  expect(insert.mock.calls[0]?.[0]).toContain("Ask before generating artwork");
  expect(insert.mock.calls[0]?.[0]).not.toMatch(/data:image|Flare|\/local\/game/);
});

it("keeps setup usable and stops generating if the connected account hits a limit", async () => {
  const generate = vi.fn<SetupArtProvider["generate"]>(async () => ({ type: "limit" }));
  const insert = vi.fn();
  await using screen = await render(
    <GameWalkthrough
      insert={insert}
      focusComposer={vi.fn()}
      cardArt={{ key: "test", name: "Codex", generate }}
    />,
  );
  await screen.getByRole("button", { name: "Guided setup" }).click();

  await button("Race through a city at sunset").click();
  await expect.element(page.getByText(/Glitchy’s image limit/)).toBeVisible();
  await button("Drift around a hairpin").click();
  await button("Skip").click();
  await button("Skip").click();
  await button("Try a mockup first").click();
  expect(generate).toHaveBeenCalledOnce();
  expect(insert).toHaveBeenCalledOnce();
});

const idea = "Bowling but potato themed!!!";
const moves = [
  { label: "Roll a russet", hint: "Send a potato wobbling into carrot pins." },
  { label: "Hook a curly fry", hint: "Bend around the butter." },
  { label: "Launch the mash", hint: "Fling it at ketchup bottles." },
];
const demo: SetupGuide["generate"] = async ({ stage }) => ({
  type: "ready",
  options:
    stage === "move"
      ? moves
      : (stage === "view"
          ? ["Above the fry", "At pin level", "Down the lane"]
          : ["Clay spuds", "Diner lights", "Rustic potato patch"]
        ).map((label) => ({ label, hint: "Keep the fry in focus." })),
});

it("suggests after confirmation, carries the selected action and framing into art and the draft, and caches Back", async () => {
  const generate = vi.fn(demo);
  const draw = vi.fn<SetupArtProvider["generate"]>(async () => sampleSheet());
  const insert = vi.fn();
  await using screen = await render(
    <GameWalkthrough
      insert={insert}
      focusComposer={vi.fn()}
      guide={{ generate, key: "writer", name: "Astra" }}
      cardArt={{ key: "artist", name: "Codex", generate: draw }}
    />,
  );
  await screen.getByRole("button", { name: "Guided setup" }).click();

  await page.getByRole("textbox").fill(idea);
  expect(generate).not.toHaveBeenCalled();
  expect(draw).not.toHaveBeenCalled();
  await button("Next").click();
  await expect.element(button("Hook a curly fry")).toBeVisible();
  await expect.poll(() => draw.mock.calls.length).toBe(1);
  expect(generate.mock.calls[0]?.[0]).toEqual({
    idea,
    stage: "move",
    direction: "2D · Single player",
  });
  expect(draw.mock.calls[0]?.[0].options[1]).toBe("Hook a curly fry · Bend around the butter.");
  await button("Hook a curly fry").click();
  await expect.element(button("Above the fry")).toBeVisible();
  expect(generate.mock.calls[1]?.[0].direction).toContain("Bend around the butter.");
  await button("Back").click();
  await button("Hook a curly fry").click();
  await button("Above the fry").click();
  await button("Clay spuds").click();
  expect(generate).toHaveBeenCalledTimes(3);
  expect(generate.mock.calls[2]?.[0].direction).toContain("Camera: Above the fry");
  await button("Try a mockup first").click();
  expect(insert.mock.calls[0]?.[0]).toContain(idea);
  expect(insert.mock.calls[0]?.[0]).toContain("Bend around the butter.");
  expect(insert.mock.calls[0]?.[0]).toContain("Clay spuds");
});

it("discards stale suggestions after changing the idea and avoids stock images and art requests on failure", async () => {
  const slow = Promise.withResolvers<Awaited<ReturnType<SetupGuide["generate"]>>>();
  const generate = vi
    .fn(demo)
    .mockReturnValueOnce(slow.promise)
    .mockResolvedValueOnce({ type: "unavailable" });
  const draw = vi
    .fn<SetupArtProvider["generate"]>(async () => sampleSheet())
    .mockResolvedValueOnce({ type: "busy" });
  await using screen = await render(
    <GameWalkthrough
      insert={vi.fn()}
      focusComposer={vi.fn()}
      guide={{ generate, key: "writer", name: "Neon" }}
      cardArt={{ key: "art", name: "Codex", generate: draw }}
    />,
  );
  await screen.getByRole("button", { name: "Guided setup" }).click();

  await button("Run a ramen shop for ghosts").click();
  await expect.poll(() => generate.mock.calls.length).toBe(1);
  await button("Back").click();
  await page.getByRole("textbox").fill(idea);
  await button("Next").click();
  await expect.element(button("Try again")).toBeVisible();
  slow.resolve({ type: "ready", options: moves.map((o) => ({ ...o, label: o.label + " old" })) });
  await expect.element(button(/old$/)).not.toBeInTheDocument();
  await expect.element(button("Master one movement")).not.toBeInTheDocument();
  expect(draw).not.toHaveBeenCalled();
  await button("Try again").click();
  await expect.element(button("Retry art")).toBeVisible();
  expect(button("Roll a russet").element().querySelector("img,[style*=covers]")).toBeNull();
  await button("Retry art").click();
  await expect
    .poll(() => button("Roll a russet").element().querySelector("img")?.src)
    .toMatch(/^data:image/);
  expect(draw).toHaveBeenCalledTimes(2);
});

it("honors manual setup and never asks for suggestions while the creator types", async () => {
  const generate = vi.fn(demo);
  const insert = vi.fn();
  await using screen = await render(
    <GameWalkthrough
      insert={insert}
      focusComposer={vi.fn()}
      guide={{ generate, key: "writer", name: "Neon" }}
    />,
  );
  await screen.getByRole("button", { name: "Guided setup" }).click();
  await page.getByRole("checkbox", { name: /Glitchy suggests choices/ }).click();
  await page.getByRole("textbox").fill(idea);
  await button("Next").click();
  await page.getByRole("textbox").fill("Aim a sweet potato");
  await button("Next").click();
  await button("Skip").click();
  await button("Skip").click();
  await button("Interview me first").click();
  expect(insert.mock.calls[0]?.[0]).toContain("Aim a sweet potato");
  expect(generate).not.toHaveBeenCalled();
});

it("keeps the finished cover when later art is stopped, without ordering a second sheet", async () => {
  const draw = vi.fn<SetupArtProvider["generate"]>(async () => sampleSheet());
  const game = {
    id: ProjectId.make("cover22"),
    environmentId: EnvironmentId.make("tiny"),
    title: "Pins",
    workspaceRoot: "/game",
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    scripts: [],
  };
  await using screen = await render(
    <GameContext value={{ game, threadRef: null }}>
      <GameWalkthrough
        insert={vi.fn()}
        focusComposer={vi.fn()}
        guide={{ generate: demo, key: "writer", name: "Astra" }}
        cardArt={{ generate: draw, key: "art", name: "Codex" }}
      />
    </GameContext>,
  );
  await screen.getByRole("button", { name: "Guided setup" }).click();

  await page.getByRole("textbox").fill(idea);
  await button("Next").click();
  await expect.element(button("Hook a curly fry")).toBeVisible();
  await expect
    .poll(() => button("Hook a curly fry").element().querySelector("img")?.src)
    .toMatch(/^data:image/);
  await button("Hook a curly fry").click();
  await button("Stop new art").click();
  await button("Above the fry").click();
  await button("Clay spuds").click();
  await expect.element(button("Use as box art")).toBeVisible();
  expect(draw).toHaveBeenCalledOnce();
});

it("refreshes the first move for a new format and drops obsolete later answers", async () => {
  const generate = vi.fn(demo);
  const insert = vi.fn();
  await using screen = await render(
    <GameWalkthrough
      insert={insert}
      focusComposer={vi.fn()}
      guide={{ generate, key: "writer", name: "Neon" }}
    />,
  );
  await screen.getByRole("button", { name: "Guided setup" }).click();
  await page.getByRole("textbox").fill(idea);
  await button("Next").click();
  await button("Hook a curly fry").click();
  await button("Above the fry").click();
  await expect.element(button("Clay spuds")).toBeVisible();
  await page.getByRole("combobox", { name: "Players" }).selectOptions("coop");
  await button("Roll a russet").click();
  await button("Skip").click();
  await button("Skip").click();
  await button("Interview me first").click();
  expect(generate.mock.calls[3]?.[0]).toEqual({ stage: "move", idea, direction: "2D · Co-op" });
  expect(insert.mock.calls[0]?.[0]).toContain("Roll a russet");
  expect(insert.mock.calls[0]?.[0]).not.toContain("Above the fry");
});

it("takes the idea to the lead immediately without calling the optional card models", async () => {
  const begin = vi.fn(),
    generate = vi.fn();
  await using screen = await render(
    <GameWalkthrough
      insert={vi.fn()}
      focusComposer={vi.fn()}
      begin={begin}
      guide={{ key: "text", name: "Luna", generate }}
      cardArt={{ key: "images", name: "Codex", generate }}
    />,
  );
  await screen.getByRole("button", { name: "Guided setup" }).click();
  await expect.element(page.getByRole("checkbox", { name: "Glitchy illustrates" })).toBeChecked();
  await expect
    .element(page.getByRole("checkbox", { name: "Glitchy suggests choices" }))
    .toBeChecked();
  await button("Defend a mythical shrine with towers").click();
  expect(begin).not.toHaveBeenCalled();
  await page.getByRole("textbox").fill("Potato bowling");
  await button("Start with Glitchy").click();
  expect(generate).not.toHaveBeenCalled();
  expect(begin).toHaveBeenCalledOnce();
  expect(begin.mock.calls[0]?.[0]).toContain("Potato bowling");
  expect(begin.mock.calls[0]?.[0]).toContain("2–3 clickable questions together");
  expect(begin.mock.calls[0]?.[0]).toContain("one original concept image");
});
