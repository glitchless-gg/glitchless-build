import { RunId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import "~/index.css";
import { fakeTimers, render } from "../../../test/render";
import { GameWorkStatus } from "./GameWorkStatus";

const runId = RunId.make("current");
const base = {
  runId,
  startedAt: "2026-04-08T16:02:00.000Z",
  starting: false,
  waiting: false,
  approval: false,
  question: false,
  compacting: false,
  plan: null,
  activity: undefined,
};

it("keeps a solo timer without a plan, distinguishes waits and hides private command text", async () => {
  using _clock = fakeTimers();
  vi.setSystemTime(new Date("2026-04-08T16:02:16.000Z"));
  await using view = await render(<GameWorkStatus {...base} starting />);
  const line = () => view.container.textContent ?? "";
  expect(line()).toContain("Starting");
  await view.rerender(<GameWorkStatus {...base} />);
  expect(line()).toContain("Working16s");
  vi.advanceTimersByTime(2000);
  expect(line()).toContain("Working18s");
  expect(line()).not.toContain("/");
  const cmd = {
    runId,
    status: "running",
    type: "command_execution",
    input: "cat >> level.js <<'END'\nlet unreleased = true;\nEND",
  } as const;
  await view.rerender(<GameWorkStatus {...base} activity={cmd} />);
  expect(line()).toContain("Running a command");
  expect(line()).not.toContain("level.js");
  expect(line()).not.toContain("unreleased");
  await view.rerender(<GameWorkStatus {...base} activity={{ ...cmd, input: "pnpm test" }} />);
  expect(line()).toContain("Running tests");
  for (const [state, label] of [
    ["waiting", "Waiting"],
    ["approval", "Needs approval"],
    ["question", "Needs input"],
  ] as const) {
    await view.rerender(<GameWorkStatus {...base} {...{ [state]: true }} activity={cmd} />);
    expect(line()).toEqual(label);
  }
});
