import { workingCrewRows } from "../chat/threadSubagentsPanel.logic";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { act, fakeTimers, render } from "../../../test/render";
import { CrewRoom, CrewEntrance, CrewStudio, IdleCrewToggle } from "./CrewStudio";

it("keeps waiting helpers visible, explains what's needed and opens the correct task", async () => {
  const open = vi.fn();
  const waiting = {
    key: "a",
    sortTimeMs: 1,
    active: true,
    title: "Pause menu",
    status: "waiting",
    open,
  } as const;
  const failed = {
    key: "b",
    sortTimeMs: 3,
    active: false,
    title: "Jump",
    status: "failed",
    open: vi.fn(),
  } as const;
  const done = { ...failed, key: "c", sortTimeMs: 2, title: "Music", status: "completed" } as const;
  const room = (attention: "approval" | "user_input" | null) => (
    <CrewRoom mode="auto" effect="quiet" rows={[done, failed, { ...waiting, attention }]} />
  );
  await using screen = await render(room("approval"));
  const labels = () =>
    Array.from(screen.container.querySelectorAll("button"), (b) => b.getAttribute("aria-label"));
  expect(labels()).toEqual([
    "Open helper for Music",
    "Open helper for Pause menu · Needs approval",
    "Open helper for Jump · Failed",
  ]);
  await screen.getByRole("button", { name: /Needs approval/ }).click();
  expect(open).toHaveBeenCalledOnce();
  expect(failed.open).not.toHaveBeenCalled();
  await screen.rerender(room("user_input"));
  expect(labels()[1]).toContain("Needs input");
  await screen.rerender(room(null));
  expect(labels()[1]).toContain("Waiting");
  const studio = (rows: React.ComponentProps<typeof CrewStudio>["rows"]) => (
    <CrewStudio mode="auto" rows={rows} starts={undefined} leadBusy />
  );
  await screen.rerender(studio([waiting, failed, done]));
  await expect.element(screen.getByText("1 waiting")).toBeVisible();
  const next = { ...waiting, key: "next", status: "pending" } as const;
  await screen.rerender(studio([next]));
  await expect.element(screen.getByText("1 queued")).toBeVisible();
  await screen.rerender(studio([waiting, { ...next, status: "running" }]));
  await expect.element(screen.getByText("1 running · 1 waiting")).toBeVisible();
  await screen.rerender(<CrewRoom mode="auto" rows={[]} effect="quiet" />);
  expect(labels()).toEqual([]);
  expect(screen.container.querySelectorAll('[data-crew="bot"]')).toHaveLength(1);
});

it.each([1280, 375])("wraps a large swarm within the studio panel at %i px", async (width) => {
  const { innerWidth, innerHeight } = window;
  await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
  await page.viewport(width, 812);
  const helpers = Array.from({ length: 12 }, (_, i) => ({
    key: String(i).padStart(2, "0"),
    title: "Artist " + (i + 1),
    status: "running" as const,
    active: true,
    sortTimeMs: i,
    open: vi.fn(),
  }));
  await using screen = await render(
    <div style={{ maxWidth: width === 375 ? "100%" : 304 }}>
      <CrewStudio mode="swarm" rows={helpers} starts={12} leadBusy />
    </div>,
  );
  const room = screen.container.querySelector<HTMLElement>('[data-crew="room"]')!;
  const bounds = room.getBoundingClientRect();
  const stations = [...room.querySelectorAll('[data-crew="station"]')];
  expect(stations).toHaveLength(13);
  expect(room.parentElement!.scrollWidth).toBeLessThanOrEqual(room.parentElement!.clientWidth);
  const boxes = stations.map((s) => s.getBoundingClientRect());
  expect(new Set(boxes.map((b) => Math.round(b.top))).size).toBe(3);
  for (const box of boxes) {
    expect(box.left).toBeGreaterThanOrEqual(bounds.left - 1);
    expect(box.right).toBeLessThanOrEqual(bounds.right + 1);
    expect(box.bottom).toBeLessThanOrEqual(bounds.bottom + 1);
  }
  const center = bounds.left + bounds.width / 2;
  const lead = stations
    .find((station) => !station.querySelector("button"))!
    .getBoundingClientRect();
  expect(lead.top).toBeCloseTo(boxes[0]!.top, 0);
  expect(lead.left + lead.width / 2).toBeCloseTo(center, 0);
  expect((boxes.at(-3)!.left + boxes.at(-1)!.right) / 2).toBeCloseTo(center, 0);
  await screen.getByRole("button", { name: "Open helper for Artist 12" }).click();
  expect(helpers.at(-1)!.open).toHaveBeenCalledOnce();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
});

it("keeps a big swarm compact without hiding approvals or limiting the roster", async () => {
  const open = vi.fn();
  const rows = Array.from({ length: 50 }, (_, i) => ({
    key: String(i),
    title: "Worker " + i,
    assignment: "Paint character " + i,
    sortTimeMs: i,
    active: true,
    status: "running" as const,
    open,
    attention: i === 0 ? ("approval" as const) : null,
  }));
  await using screen = await render(<CrewStudio mode="swarm" rows={rows} starts={50} leadBusy />);
  const desks = () => screen.container.querySelectorAll('[data-crew="station"]').length;
  expect(desks()).toBe(15);
  expect(screen.container.textContent).not.toMatch(/Full swarm|Chill/);
  await expect.element(screen.getByText("Paint character 0", { exact: true })).toBeVisible();
  expect(screen.container.textContent).not.toContain("Paint character 49");
  await screen.getByRole("button", { name: "Open helper for Worker 0 · Needs approval" }).click();
  expect(open).toHaveBeenCalledOnce();
  await screen.getByRole("button", { name: /Show all/ }).click();
  expect(desks()).toBe(51);
  await screen
    .getByRole("button", { name: /Builder · Building the game.*Paint character 49/ })
    .click();
  expect(open).toHaveBeenCalledTimes(2);
  await screen.getByRole("button", { name: "Show less" }).click();
  expect(desks()).toBe(15);
  await expect.element(screen.getByText("50 active")).toBeVisible();
});

it("signals a real swarm once, ignoring replay and Quiet", async () => {
  const key = "glitchless-build:studio-effect";
  const old = localStorage.getItem(key);
  const launch = () => document.querySelector('[data-crew="launch"]');
  try {
    localStorage.setItem(key, "rush");
    await using screen = await render(<CrewEntrance runId="past" active={3} />);
    expect(launch()).toBeNull();
    await screen.rerender(<CrewEntrance runId="cooking" active={1} cooking />);
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches && !document.hidden)
      expect(launch()?.textContent).toContain("Cooking");
    await screen.rerender(<CrewEntrance runId="new" active={1} />);
    expect(launch()).toBeNull();
    await screen.rerender(<CrewEntrance runId="new" active={3} />);
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches && !document.hidden)
      expect(launch()?.textContent).toContain("3 active");
    await screen.rerender(<CrewEntrance runId="new" active={0} />);
    expect(launch()).toBeNull();
    localStorage.setItem(key, "quiet");
    await screen.rerender(<CrewEntrance runId="extra" active={4} />);
    expect(launch()).toBeNull();
  } finally {
    if (old === null) localStorage.removeItem(key);
    else localStorage.setItem(key, old);
  }
});

it.each([1280, 375])("celebrates a late swarm once after cooking at %ipx", async (width) => {
  const { innerWidth, innerHeight } = window;
  await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
  await page.viewport(width, 812);
  using _clock = fakeTimers();
  const key = "glitchless-build:studio-effect";
  const old = localStorage.getItem(key);
  const media = window.matchMedia.bind(window);
  let reduced = false;
  using _motion = vi
    .spyOn(window, "matchMedia")
    .mockImplementation((query) =>
      media(query === "(prefers-reduced-motion: reduce)" ? (reduced ? "all" : "not all") : query),
    );
  const stage = (active: number, runId = "first") => (
    <CrewEntrance runId={active ? runId : undefined} active={active} cooking={active > 0} />
  );
  const launch = () => document.querySelector('[data-crew="launch"]');
  try {
    localStorage.setItem(key, "rush");
    await using screen = await render(stage(0), { router: false });
    await screen.rerender(stage(1));
    expect(launch()?.textContent).toContain("Cooking");
    const heading = launch()!.querySelector("strong")!;
    expect(heading.offsetHeight).toBeLessThanOrEqual(
      Math.ceil(parseFloat(getComputedStyle(heading).lineHeight)),
    );
    expect(heading.scrollWidth).toBeLessThanOrEqual(heading.clientWidth + 1);
    await act(() => vi.advanceTimersByTime(3_000));
    expect(launch()).toBeNull();
    await screen.rerender(stage(2));
    const swarm = launch();
    expect(swarm?.textContent).toContain("Swarm");
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await screen.rerender(stage(3));
    expect(launch()).toBe(swarm);
    await screen.rerender(stage(1));
    expect(launch()).toBeNull();
    await screen.rerender(stage(0));
    await screen.rerender(stage(3));
    expect(launch()).toBeNull();
    await screen.rerender(stage(1, "second"));
    expect(launch()?.textContent).toContain("Cooking");
    reduced = true;
    await screen.rerender(stage(2, "second"));
    expect(launch()).toBeNull();
    reduced = false;
    await screen.rerender(stage(2, "first"));
    expect(launch()).toBeNull();
  } finally {
    if (old === null) localStorage.removeItem(key);
    else localStorage.setItem(key, old);
  }
});

it.each([1280, 375])(
  "folds nine idle artists even under a live lead, preserving action and ancestry at %i px",
  async (width) => {
    const { innerWidth, innerHeight } = window;
    await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 812);
    const team = [
      { depth: 0, title: "Art swarm", keep: true },
      ...Array.from({ length: 9 }, (_, i) => ({ depth: 1, title: "Icon " + i, keep: false })),
      { depth: 0, title: "Parent", keep: false },
      { depth: 1, title: "Nested", keep: false },
      { depth: 2, title: "Needs input", keep: true },
      { depth: 1, title: "Finished sibling", keep: false },
      { depth: 0, title: "Failed", keep: true },
    ];
    function Roster({ wake = false }: { wake?: boolean }) {
      const [expanded, toggle] = useState(false);
      const visible = workingCrewRows(team, (row) => row.keep || (wake && row.title === "Icon 1"));
      return (
        <>
          <IdleCrewToggle
            count={team.length - visible.length}
            expanded={expanded}
            onToggle={() => toggle(!expanded)}
          />
          {(expanded ? team : visible).map((row) => (
            <div key={row.title}>{row.title}</div>
          ))}
        </>
      );
    }
    await using screen = await render(<Roster />);
    await expect.element(screen.getByText("Needs input")).toBeVisible();
    await expect.element(screen.getByText("Nested")).toBeVisible();
    await expect.element(screen.getByText("Parent")).toBeVisible();
    await expect.element(screen.getByText("Failed")).toBeVisible();
    await expect.element(screen.getByText("Icon 1")).not.toBeInTheDocument();
    const show = screen.getByRole("button", { name: /Show idle agents/ });
    expect(show.element().textContent).toMatch(/10$/);
    await show.click();
    await expect.element(screen.getByText("Icon 1")).toBeVisible();
    await screen.getByRole("button", { name: /Hide idle agents/ }).click();
    await screen.rerender(<Roster wake />);
    await expect.element(screen.getByText("Icon 1")).toBeVisible();
    expect(show.element().textContent).toMatch(/9$/);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  },
);
