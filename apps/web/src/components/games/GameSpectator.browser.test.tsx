import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { EnvironmentId, type SpectatorCommand } from "@t3tools/contracts";
import {
  SpectatorControls,
  SpectatorReactions,
  SpectatorSession,
  useGameSpectator,
} from "./GameSpectator";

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
