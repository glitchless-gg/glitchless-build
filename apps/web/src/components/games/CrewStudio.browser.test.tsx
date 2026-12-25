import { expect, it, vi } from "vite-plus/test";
import "~/index.css";
import { render } from "../../../test/render";
import { CrewRoom, CrewStudio } from "./CrewStudio";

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
  await screen.getByRole("button", { name: "Open helper for Worker 0 · Needs approval" }).click();
  expect(open).toHaveBeenCalledOnce();
  await screen.getByRole("button", { name: /Show all/ }).click();
  expect(desks()).toBe(51);
  await screen.getByRole("button", { name: "Open helper for Worker 49" }).click();
  expect(open).toHaveBeenCalledTimes(2);
  await screen.getByRole("button", { name: "Show less" }).click();
  expect(desks()).toBe(15);
  await expect.element(screen.getByText("50 active")).toBeVisible();
});
