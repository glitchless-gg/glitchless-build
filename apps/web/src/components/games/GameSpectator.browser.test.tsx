import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { EnvironmentId, type SpectatorCommand } from "@t3tools/contracts";
import {
  SpectatorControls,
  SpectatorReactions,
  SpectatorSession,
  useGameSpectator,
  useSpectatorCorner,
} from "./GameSpectator";

it.each([1280, 375])(
  "shares session stats only after opt-in independently of desks at %i px",
  async (width) => {
    const { innerWidth, innerHeight } = window;
    await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 812);
    const view = {
      live: true,
      follow: false,
      desks: false,
      corner: "tl" as const,
      setCorner: vi.fn(),
      themeOption: { name: "Astro Cats", checked: false, change: vi.fn() },
      stats: false,
      setStats: vi.fn(),
      pending: false,
      url: "http://127.0.0.1:18213/view/",
      shared: { phase: "Art", objective: "Light the cave", done: false },
      setDesks: vi.fn(),
      hideQuest: vi.fn(),
      clearHud: vi.fn(),
      start: vi.fn(),
      show: vi.fn(),
      setFollow: vi.fn(),
      stop: vi.fn(),
      celebrate: vi.fn(),
    };
    await using screen = await render(<SpectatorControls view={view} />);
    const link = screen.getByRole("textbox", { name: "Spectator view" });
    await expect.element(link).toHaveValue("127.0.0.1:18213/••••");
    const clipboardData = new DataTransfer();
    link
      .element()
      .dispatchEvent(
        new ClipboardEvent("copy", { clipboardData, bubbles: true, cancelable: true }),
      );
    expect(clipboardData.getData("text/plain")).toBe(view.url);
    const share = screen.getByRole("checkbox", { name: /Share Astro Cats bots/ });
    await expect.element(share).not.toBeChecked();
    await share.click();
    expect(view.themeOption.change).toHaveBeenCalledWith(true);
    expect(view.setStats).not.toHaveBeenCalled();
    expect(view.setDesks).not.toHaveBeenCalled();
    await screen.rerender(
      <SpectatorControls view={{ ...view, themeOption: { ...view.themeOption, checked: true } }} />,
    );
    await share.click();
    expect(view.themeOption.change).toHaveBeenLastCalledWith(false);
    const option = screen.getByRole("checkbox", { name: "Show animated crew desks" });
    await expect.element(option).not.toBeChecked();
    await option.click();
    expect(view.setDesks).toHaveBeenCalledWith(true);
    expect(view.setFollow).not.toHaveBeenCalled();
    await screen.rerender(<SpectatorControls view={{ ...view, desks: true }} />);
    await expect.element(option).toBeChecked();
    await option.click();
    expect(view.setDesks).toHaveBeenLastCalledWith(false);
    const stats = screen.getByRole("checkbox", {
      name: "Show session stats (time, tokens & est. cost)",
    });
    await expect.element(stats).not.toBeChecked();
    expect(view.setStats).not.toHaveBeenCalled();
    await stats.click();
    expect(view.setStats).toHaveBeenCalledWith(true);
    await screen.rerender(<SpectatorControls view={{ ...view, stats: true }} />);
    await expect.element(stats).toBeChecked();
    await expect.element(screen.getByText(/Reported activity in this chat/)).toBeVisible();
    await expect.element(screen.getByText(/Pair with Glitchless Stream/)).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await stats.click();
    expect(view.setStats).toHaveBeenLastCalledWith(false);
    expect(view.setFollow).not.toHaveBeenCalled();
    await expect
      .element(screen.getByRole("button", { name: "Top left" }))
      .toHaveAttribute("aria-pressed", "true");
    await screen.getByRole("button", { name: "Bottom right" }).click();
    expect(view.setCorner).toHaveBeenCalledWith("br");
    await expect.element(screen.getByText("Let’s cook!")).not.toBeInTheDocument();
    await screen.rerender(<SpectatorReactions view={{ ...view, live: false }} />);
    await expect.element(screen.getByText("Chat’s idea!")).not.toBeInTheDocument();
    await screen.rerender(<SpectatorReactions view={view} />);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await expect.element(screen.getByRole("textbox")).not.toBeInTheDocument();
    for (const label of ["Let’s cook!", "Chat’s idea!", "Playtest time!"])
      await screen.getByRole("button", { name: label }).click();
    await screen.getByRole("button", { name: "Reactions only" }).click();
    expect(view.clearHud).toHaveBeenCalledOnce();
    expect(view.celebrate.mock.calls).toEqual([["cook"], ["chat"], ["play"]]);
  },
);

it("remembers only the corner between sessions and rejects an unknown preference", async () => {
  function Demo() {
    const { corner, setCorner } = useSpectatorCorner();
    return (
      <button type="button" onClick={() => setCorner("bl")}>
        {corner}
      </button>
    );
  }
  const key = "glitchless-build:spectator-corner";
  const before = localStorage.getItem(key);
  try {
    localStorage.setItem(key, "invalid");
    await using screen = await render(<Demo key="first" />);
    await screen.getByRole("button", { name: "tl" }).click();
    await screen.rerender(<Demo key="next" />);
    await expect.element(screen.getByRole("button", { name: "bl" })).toBeVisible();
  } finally {
    if (before === null) localStorage.removeItem(key);
    else localStorage.setItem(key, before);
  }
});

function Game({
  game,
  goal,
  active,
  main = true,
}: {
  game: string;
  goal?: string | undefined;
  active: number;
  main?: boolean;
}) {
  const spectator = useGameSpectator(
    EnvironmentId.make("local"),
    game,
    goal
      ? {
          current: "private notes",
          revision: 1,
          quest: { phase: "Build", objective: goal, done: false },
        }
      : undefined,
    active,
    { thread: game, turns: [], jobs: [], lead: active ? "working" : "idle" },
    main,
  );
  return (
    spectator && (
      <>
        <SpectatorControls view={spectator} />
        <SpectatorReactions view={spectator} />
      </>
    )
  );
}

it.each([1280, 375])(
  "holds one OBS link through game creation and keeps new objectives private at %i px",
  async (width) => {
    const { innerWidth, innerHeight } = window;
    await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 812);
    const frames: SpectatorCommand[] = [];
    const show = (game?: string, goal?: string, active = 0) => (
      <SpectatorSession
        environmentId={EnvironmentId.make("local")}
        control={async (_, input) => {
          frames.push(input);
          return input.display ? { port: 5392, id: input.session } : null;
        }}
      >
        {game && <Game key={game} game={game} goal={goal} active={active} />}
        <Game key="side" game="side" main={false} goal="side chat" active={19} />
      </SpectatorSession>
    );
    await using screen = await render(show("first", "Test the first wave", 2));
    const start = screen.getByRole("button", { name: "Start overlay" });
    const stop = screen.getByRole("button", { name: "Stop sharing" });
    const follow = screen.getByRole("checkbox", { name: "Share new quests automatically" });
    const desks = screen.getByRole("checkbox", { name: "Show animated crew desks" });
    const stats = screen.getByRole("checkbox", { name: /Show session stats/ });
    const latest = () => frames.at(-1)?.display;
    await start.click();
    await expect
      .element(screen.getByRole("textbox", { name: "Spectator view" }))
      .toHaveValue("127.0.0.1:5392/••••");
    expect(frames[0]?.display?.quest).toBeNull();
    expect(frames[0]?.display?.desks).toBeUndefined();
    expect(JSON.stringify(frames)).not.toContain("Test the first wave");
    await expect.element(screen.getByText("Reactions only")).toBeVisible();
    await expect.element(screen.getByRole("group", { name: "HUD corner" })).not.toBeInTheDocument();
    await screen.getByRole("button", { name: "Chat’s idea!" }).click();
    await expect.poll(() => latest()?.cheer).toBe(1);
    expect(latest()?.cheerKind).toBe("chat");
    await screen.getByRole("button", { name: "Show current quest" }).click();
    await expect.poll(() => latest()?.quest?.objective).toBe("Test the first wave");
    await screen.getByRole("button", { name: "Hide quest" }).click();
    await expect.poll(() => latest()?.quest).toBeNull();
    await follow.click();
    await desks.click();
    await stats.click();
    await expect.poll(() => latest()?.showStats).toBe(true);
    expect(latest()?.quest?.objective).toBe("Test the first wave");
    await screen.rerender(show());
    await expect.element(stop).toBeVisible();
    await expect.poll(() => latest()?.quest).toBeNull();
    expect(latest()?.active).toBe(0);
    expect(latest()?.stats).toBeUndefined();
    await screen.rerender(show("fresh", undefined, 3));
    await expect.element(desks).toBeChecked();
    await expect.element(follow).not.toBeChecked();
    await expect.element(stats).not.toBeChecked();
    await expect.poll(() => latest()?.active).toBe(3);
    expect(latest()?.crew?.[0]).toEqual({ role: "lead", state: "working" });
    await screen.rerender(show("fresh", "Unannounced project", 1));
    await expect.poll(() => latest()?.active).toBe(1);
    expect(latest()?.quest).toBeNull();
    expect(JSON.stringify(frames)).not.toMatch(/Unannounced|private notes|side chat/);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await screen.getByRole("button", { name: "Show current quest" }).click();
    await expect.poll(() => latest()?.quest?.objective).toBe("Unannounced project");
    await stats.click();
    await expect.poll(() => latest()?.showStats).toBe(true);
    await screen.getByRole("button", { name: "Reactions only" }).click();
    await expect.poll(() => latest()?.quest).toBeNull();
    expect(latest()?.desks).toBeUndefined();
    expect(latest()?.stats).toBeUndefined();
    expect(latest()?.crew).toBeUndefined();
    await screen.getByRole("button", { name: "Playtest time!" }).click();
    await expect.poll(() => latest()?.cheerKind).toBe("play");
    await screen.rerender(show("first", "Never automatically restored", 5));
    await expect.poll(() => latest()?.active).toBe(5);
    expect(latest()?.quest).toBeNull();
    expect(frames.filter((f) => f.open)).toHaveLength(1);
    expect(new Set(frames.map((f) => f.session)).size).toBe(1);
    expect(frames.every((f) => !!f.display)).toBe(true);
    await stop.click();
    await expect.poll(latest).toBeNull();
    await screen.rerender(show("blank"));
    await start.click();
    await expect.poll(() => latest()?.quest).toBeNull();
    expect(frames.at(-1)?.session).not.toBe(frames[0]?.session);
    await expect.element(desks).not.toBeChecked();
    await stop.click();
  },
);
