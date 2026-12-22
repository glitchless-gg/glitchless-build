import {
  EnvironmentId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationV2Subagent,
} from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { GameContext } from "./gameContext";
import { GamePlayProvider } from "./GamePlay";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { fakeTimers, render } from "../../../test/render";
import * as DateTime from "effect/DateTime";
import { estimateHandoff, GameWorkStatus } from "./GameWorkStatus";

const runId = RunId.make("current");
const other = RunId.make("previous");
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
it.each([1320, 375])(
  "shows progress toward Play and keeps the last build usable at %i px",
  async (width) => {
    const { innerWidth, innerHeight } = window;
    await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 820);
    const environmentId = EnvironmentId.make("env-test");
    const game = {
      id: ProjectId.make("field"),
      environmentId,
      title: "Field",
      workspaceRoot: "/game",
      defaultModelSelection: null,
      repositoryIdentity: null,
      createdAt: base.startedAt,
      updatedAt: base.startedAt,
      scripts: [],
    };
    const run = vi.fn();
    const view = (
      lastBuild?: string,
      first?: "writing" | "snapshot" | "checking",
      research?: OrchestrationV2Subagent[],
    ) => (
      <GameContext
        value={{
          game,
          threadRef: scopeThreadRef(environmentId, ThreadId.make("test")),
          research,
          lastBuild,
          firstBuild: first
            ? { idea: "Game", revision: "1", path: first === "checking" ? "index.html" : undefined }
            : undefined,
          snapshotPath: first && first !== "writing" ? "index.html" : null,
        }}
      >
        <GamePlayProvider
          enabled
          cwd={game.workspaceRoot}
          isServerThread
          scripts={[]}
          canOperateTerminal
          canOperateThread
          previewTabId={null}
          onRun={run}
          saveProjectScript={vi.fn()}
          updateProjectScript={vi.fn()}
          deleteProjectScript={vi.fn()}
        >
          <GameWorkStatus {...base} />
        </GamePlayProvider>
      </GameContext>
    );
    await using screen = await render(view(undefined, "writing"));
    const bar = screen.getByRole("progressbar", { name: "First playable" });
    await expect.element(bar).toHaveAttribute("aria-valuetext", "Building");
    await screen.rerender(view(undefined, "snapshot"));
    await expect.element(bar).toHaveAttribute("aria-valuetext", "Snapshot");
    await screen.rerender(view(undefined, "checking"));
    await expect.element(bar).toHaveAttribute("aria-valuetext", "Load check");
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await screen.rerender(view());
    await expect.element(bar).not.toBeInTheDocument();
    const now = DateTime.makeUnsafe(base.startedAt);
    const take = (status: OrchestrationV2Subagent["status"]): OrchestrationV2Subagent => ({
      id: NodeId.make(status),
      threadId: ThreadId.make("test"),
      runId,
      parentNodeId: NodeId.make("parent"),
      origin: "app_owned",
      createdBy: "agent",
      driver: ProviderDriverKind.make("codex"),
      providerInstanceId: ProviderInstanceId.make("codex"),
      providerThreadId: null,
      childThreadId: null,
      nativeTaskRef: null,
      prompt: "Build a version",
      title: "Version",
      model: null,
      status,
      result: null,
      startedAt: now,
      updatedAt: now,
      completedAt: status === "running" ? null : now,
      glitchlessFolder: "playable-a-ABC123",
    });
    await screen.rerender(
      view(undefined, undefined, [
        take("completed"),
        take("running"),
        take("interrupted"),
        take("failed"),
        take("cancelled"),
      ]),
    );
    const handoffs = screen.getByRole("progressbar", { name: "Builder handoffs" });
    await expect.element(handoffs).toHaveAttribute("aria-valuenow", "1");
    await expect.element(handoffs).toHaveAttribute("aria-valuemax", "2");
    const retry = {
      ...take("completed"),
      runId: RunId.make("retry"),
      glitchlessFolder: "playable-astra-DEF123",
      completedAt: DateTime.makeUnsafe("2026-04-08T16:04:00.000Z"),
    };
    await screen.rerender(
      view(undefined, undefined, [
        {
          ...take("completed"),
          id: NodeId.make("old"),
          runId: other,
          completedAt: DateTime.makeUnsafe("2026-04-08T16:01:00.000Z"),
        },
        take("running"),
        { ...take("running"), id: NodeId.make("second"), glitchlessFolder: "playable-b-ABC456" },
        take("failed"),
        retry,
      ]),
    );
    await expect.element(handoffs).toHaveAttribute("aria-valuenow", "1");
    await expect.element(handoffs).toHaveAttribute("aria-valuemax", "3");
    await expect.element(screen.getByText("1 of 3 builds delivered")).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    const launch = screen.getByRole("button", { name: "Play last build" });
    await expect.element(launch).not.toBeInTheDocument();
    await screen.rerender(view("playable-a-ABC123/index.html"));
    await launch.click();
    await expect.element(page.getByRole("dialog")).toBeVisible();
    expect(run).not.toHaveBeenCalled();
  },
);

it("only estimates from comparable prior builds, never a sibling, failed take or asset job", () => {
  const task = {
    runId,
    status: "running",
    glitchlessFolder: "playable-a-123456",
    startedAt: DateTime.makeUnsafe(1000000),
    completedAt: null,
  } as const;
  const prior = {
    ...task,
    runId: other,
    status: "completed",
    startedAt: DateTime.makeUnsafe(10000),
    completedAt: DateTime.makeUnsafe(160000),
  } as const;
  const source = [
    task,
    prior,
    { ...prior, runId },
    { ...prior, status: "failed" as const },
    { ...prior, glitchlessFolder: "concept-artist-123456" },
  ];
  expect(estimateHandoff(source)).toBeUndefined();
  expect(estimateHandoff([...source, { ...prior, completedAt: DateTime.makeUnsafe(220000) }])).toBe(
    1180000,
  );
  expect(
    estimateHandoff([...source, { ...prior, completedAt: DateTime.makeUnsafe(900000) }]),
  ).toBeUndefined();
});

const plan = {
  runId,
  steps: [
    { id: "one", text: "Place a tower", status: "completed" },
    { id: "two", text: "Balance the waves", status: "running" },
    { id: "three", text: "Check the reward", status: "pending" },
  ],
} as const;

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

it("opens the current plan, shows only real progress, and ignores other assignments", async () => {
  await using view = await render(<GameWorkStatus {...base} plan={plan} />);
  expect(view.container.textContent).toContain("Balance the waves");
  expect(view.container.textContent).toContain("1/3");
  const progress = view.getByRole("progressbar");
  await expect.element(progress).toHaveAttribute("aria-valuenow", "1");
  await expect.element(progress).toHaveAttribute("aria-valuemax", "3");
  await view.getByRole("button", { name: /View tasks, 1 of 3/ }).click();
  await expect.element(page.getByText("Check the reward", { exact: false })).toBeVisible();
  await view.getByRole("button", { name: /View tasks/ }).click();
  await view.rerender(
    <GameWorkStatus
      {...base}
      plan={plan}
      runId={other}
      activity={{ type: "file_change", status: "running", runId }}
    />,
  );
  await expect.element(progress).not.toBeInTheDocument();
  expect(view.container.textContent).not.toMatch(/Balance the waves|Editing files|1\/3/);
  await view.rerender(
    <GameWorkStatus {...base} plan={plan} runId={null} startedAt={null} starting />,
  );
  expect(view.container.textContent).toEqual("Starting");
});
