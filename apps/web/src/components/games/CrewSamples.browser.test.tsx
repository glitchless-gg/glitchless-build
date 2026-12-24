import { RegistryContext } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  EMPTY_ENVIRONMENT_THREAD_STATE,
  type EnvironmentThreadState,
} from "@t3tools/client-runtime/state/threads";
import {
  EnvironmentId,
  MessageId,
  NodeId,
  type OrchestrationV2TurnItem,
  PlanId,
  ProjectId,
  ThreadId,
  RunId,
  RuntimeRequestId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { act, render, stubGlobal } from "../../../test/render";
import { environmentThreadShells, environmentThreadStateAtom } from "~/state/threads";
import {
  makeStreamingTimelineFixture,
  makeThreadFixture,
  makeThreadProjectionFixture,
} from "~/test-fixtures";
import { GameContext } from "./gameContext";
import { CrewSamples, CrewReviewProvider } from "./CrewSamples";
import { GameRail, RailTools } from "./GameRail";
import { LiveCrew } from "./LiveCrew";
import { CrewStatus, CrewStudio } from "./CrewStudio";
import { useCrewStop } from "./CrewStop";
import { feedbackBuilder } from "./feedbackBuilder";
import { storyboardConcepts } from "./storyboard";
import { readBroadcastMode, setBroadcastMode } from "~/broadcast/broadcastMode";

it("only routes play feedback to the current local owner of the exact version", () => {
  const owner = makeThreadFixture({ id: ThreadId.make("owner") }).source;
  const child = {
    ...makeThreadFixture({
      id: ThreadId.make("child"),
      projectId: owner.projectId,
      lineage: {
        parentThreadId: owner.id,
        rootThreadId: owner.id,
        relationshipToParent: "subagent",
      },
    }).source,
    creationSource: "mcp" as const,
    runtimeMode: "auto" as const,
    interactionMode: "default" as const,
    glitchlessCrew: { mode: "solo" as const },
  };
  const lead = {
    ...owner,
    runtimeMode: "full-access" as const,
    interactionMode: "default" as const,
    glitchlessCrew: { mode: "swarm" as const, workers: [child.modelSelection] },
  };
  const task = {
    origin: "app_owned",
    status: "completed",
    glitchlessFolder: "playable-version-3-round-3-6qvbFn",
    childThreadId: child.id,
  } as const;
  const path = task.glitchlessFolder + "/index.html";
  expect(feedbackBuilder(path, lead, [task], [child])).toBe(child);
  expect(feedbackBuilder(path, lead, [{ ...task, status: "running" }], [child])).toBe(child);
  for (const other of ["index.html", "playable-version-3/index.html", path + "/../index.html"]) {
    expect(feedbackBuilder(other, lead, [task], [child])).toBeUndefined();
  }
  expect(
    feedbackBuilder(path, lead, [task, { ...task, status: "interrupted" }], [child]),
  ).toBeUndefined();
  for (const invalid of [
    { ...child, projectId: ProjectId.make("other") },
    { ...child, runtimeMode: "full-access" as const },
    { ...child, creationSource: "provider" as const },
    { ...child, archivedAt: child.createdAt },
  ])
    expect(feedbackBuilder(path, lead, [task], [invalid])).toBeUndefined();
});

it.each([1320, 375])("chooses who stops and ignores a stale lead at %i px", async (width) => {
  const original = [innerWidth, innerHeight] as const;
  await page.viewport(width, 820);
  await using _viewport = { [Symbol.asyncDispose]: () => page.viewport(...original) };
  const onStop = vi.fn();
  const lead = RunId.make("lead-run");
  function Controls({ run }: { run: RunId | null }) {
    const { request, dialog } = useCrewStop(run, onStop);
    return (
      <>
        <button onClick={request}>Stop</button>
        {dialog}
      </>
    );
  }
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await using screen = await render(<Controls run={lead} />);
  await button("Stop").click();
  await expect.element(button("Stop Glitchy")).toBeVisible();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  await button("Cancel").click();
  expect(onStop).not.toHaveBeenCalled();
  await button("Stop").click();
  await button("Stop Glitchy").click();
  expect(onStop).toHaveBeenCalledExactlyOnceWith(lead);
  await button("Stop").click();
  await button("Stop everyone").click();
  expect(onStop).toHaveBeenLastCalledWith(undefined);
  await button("Stop").click();
  await screen.rerender(<Controls run={RunId.make("different-run")} />);
  await expect.element(button("Stop everyone")).not.toBeInTheDocument();
  expect(onStop).toHaveBeenCalledTimes(2);
  await screen.rerender(<Controls run={null} />);
  await button("Stop").click();
  expect(onStop).toHaveBeenCalledTimes(3);
});

const game = {
  id: ProjectId.make("sample-game"),
  environmentId: EnvironmentId.make("crew-test"),
  title: "Orchard",
  workspaceRoot: "/work/orchard",
  repositoryIdentity: null,
  defaultModelSelection: null,
  createdAt: "2026-03-01T00:00:00.000Z",
  updatedAt: "2026-03-01T00:00:00.000Z",
  scripts: [],
};

function block(data: unknown) {
  return ["\u0060\u0060\u0060glitchless-sample", JSON.stringify(data), "\u0060\u0060\u0060"].join(
    "\n",
  );
}

it("counts valid samples, including late builders and named roles, and fits six at phone width", async () => {
  const { innerWidth, innerHeight } = window;
  await using _viewport = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
  await page.viewport(375, 780);
  const labels = [
    "Version 2",
    "Artist",
    "Gameplay",
    "Version 10",
    "Version 1",
    "A long name ".repeat(5),
  ];
  const valid = block({
    pixels: { colors: ["#000000", "#ffffff"], rows: Array(8).fill("00011100") },
  });
  const samples = ["No output", "Unsafe", "Unscoped", ...labels, "Seventh"].map((title, i) => ({
    title,
    id: NodeId.make("sample-" + i),
    model: null,
    result:
      [
        null,
        block({ image: "../crew-stolen.png" }),
        block({ image: ".glitchless-art/crew-a.webp" }),
      ][i] ?? (i === 0 ? null : valid),
    childThreadId: i === 2 ? null : ThreadId.make("worker-" + i),
  }));
  const onDraft = vi.fn(() => true);
  await using screen = await render(
    <GameContext value={{ game, threadRef: null, samples, onDraft }}>
      <CrewReviewProvider>
        <CrewSamples />
      </CrewReviewProvider>
    </GameContext>,
  );
  expect(screen.getByRole("button").elements()).toHaveLength(6);
  for (const label of labels)
    await expect
      .element(screen.getByRole("button", { name: "Review " + label.trim(), exact: true }))
      .toBeVisible();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(375);
  await screen.getByRole("button", { name: "Review Version 2" }).click();
  await page.getByRole("textbox").fill("Keep these colors");
  await page.getByRole("button", { name: "Draft feedback for the lead" }).click();
  expect(onDraft).toHaveBeenCalledWith(expect.stringContaining('"Version 2"'));
  expect(onDraft).toHaveBeenCalledWith(expect.stringContaining("Keep these colors"));
});

it.each([
  [1320, 280],
  [1320, 320],
  [375, 343],
])(
  "keeps game actions together without static drafts at %i px with a %i px panel",
  async (width, panelWidth) => {
    const { innerWidth, innerHeight } = window;
    await using _viewport = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 780);
    using _desktop = stubGlobal("desktopBridge", {
      devinCloud: async () => ({
        ok: true,
        state: { connected: true, persistent: true, sessions: [] },
      }),
    });
    const onStoryboard = vi.fn();
    const onCompare = vi.fn();
    const onSettings = vi.fn();
    const firstBuild = { idea: "A garden game", revision: "1", path: undefined };
    await using screen = await render(
      <GameContext
        value={{
          game,
          threadRef: null,
          firstBuild,
          onStoryboard,
          onCompare,
          onSettings,
          project: "web",
          onDraft: vi.fn(),
        }}
      >
        <div style={{ width: panelWidth }}>
          <GameRail compact={width !== 375} />
          <RailTools>{null}</RailTools>
        </div>
      </GameContext>,
    );
    const button = (name: string) => screen.getByRole("button", { name, exact: true });
    for (const name of ["Ask Glitchy", "Swarm 3 takes", "Explore the controls"]) {
      await expect.element(button(name)).not.toBeInTheDocument();
    }
    await expect.element(screen.getByLabelText("Crew studio")).toBeVisible();
    await expect.element(screen.getByText(game.title, { exact: true })).toBeVisible();
    const computers = button("Computers Add a computer");
    expect(computers.element().getBoundingClientRect().top).toBeGreaterThan(
      screen.getByLabelText("Crew studio").element().getBoundingClientRect().top,
    );
    await computers.click();
    await expect.element(page.getByRole("menuitem", { name: "Add a computer" })).toBeVisible();
    await page.getByRole("menuitem", { name: /Devin Cloud/ }).click();
    await expect.element(page.getByRole("dialog")).toBeVisible();
    await page.getByRole("button", { name: "Close" }).click();
    await screen.getByText("Tools", { exact: true }).click();
    for (const item of ["AI agents", "MCP servers", "Game tools"])
      await expect.element(button(item)).toBeVisible();
    await button("AI agents").click();
    expect(onSettings).toHaveBeenCalledWith("/settings/providers");
    await button("MCP servers").click();
    expect(onSettings).toHaveBeenLastCalledWith("/settings/tools");
    const design = button("Game design");
    await expect.element(button("Prototypes")).not.toBeInTheDocument();
    const label = screen.getByText("Game design", { exact: true }).element();
    expect(label.getBoundingClientRect().height).toBeLessThanOrEqual(
      parseFloat(getComputedStyle(label).lineHeight) + 1,
    );
    expect(design.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(
      width === 375 ? 44 : 36,
    );
    await design.click();
    expect(onStoryboard).toHaveBeenCalledOnce();
    expect(onCompare).not.toHaveBeenCalled();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  },
);

it("follows the active child run, on broadcast too, and never shows commands or other runs", async () => {
  const wasBroadcast = readBroadcastMode();
  using _restore = { [Symbol.dispose]: () => setBroadcastMode(wasBroadcast) };
  setBroadcastMode(false);
  const parent = scopeThreadRef(game.environmentId, ThreadId.make("crew-lead"));
  const { threadId, runId, historyRunId, base, visibleTurnItems } = makeStreamingTimelineFixture();
  const shell = makeThreadFixture({
    id: threadId,
    projectId: game.id,
    environmentId: game.environmentId,
    lineage: {
      rootThreadId: parent.threadId,
      parentThreadId: parent.threadId,
      relationshipToParent: "subagent",
    },
  }).source;
  const projection = makeThreadProjectionFixture();
  const plan = (id: RunId, done: boolean): OrchestrationV2TurnItem => ({
    ...base("plan-" + id, id, id === runId ? 9 : 2),
    type: "todo_list",
    planId: PlanId.make("plan-" + id),
    steps: [
      { id: "jump", text: "Tune jump height", status: done ? "completed" : "running" },
      { id: "test", text: "Verify landing", status: done ? "running" : "pending" },
    ],
  });
  const earlier = visibleTurnItems
    .filter(({ item }) => item.id !== "live-assistant-item")
    .map(({ item }) => item);
  earlier.splice(2, 0, plan(historyRunId, true));
  const state = (...updates: OrchestrationV2TurnItem[]) => {
    const turnItems = [...earlier, ...updates];
    return AsyncResult.success<EnvironmentThreadState>({
      ...EMPTY_ENVIRONMENT_THREAD_STATE,
      status: "live",
      data: Option.some({
        ...projection,
        thread: { ...projection.thread, id: threadId, projectId: game.id, lineage: shell.lineage },
        turnItems,
        visibleTurnItems: turnItems.map((item, position) => ({
          position,
          visibility: "local",
          sourceThreadId: threadId,
          sourceItemId: item.id,
          item,
        })),
      }),
    });
  };
  const detail = environmentThreadStateAtom(game.environmentId, threadId);
  const registry = AtomRegistry.make({
    initialValues: [
      Atom.initialValue(
        environmentThreadShells.descendantSubagentsAtom(parent),
        [{ ...shell, activeRunId: runId, status: "running" }],
        { skipInitialRun: true },
      ),
      Atom.initialValue(detail, state(), { skipInitialRun: true }),
    ],
  });
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  const helper = {
    id: NodeId.make("builder"),
    childThreadId: threadId,
    title: "Build the secret level",
    progress: "Placing platforms",
    status: "running",
    origin: "app_owned",
    runId: RunId.make("lead-run"),
    completedAt: null,
    model: null,
  } as const;
  await using screen = await render(
    <RegistryContext value={registry}>
      <GameContext value={{ game, threadRef: parent, helpers: [helper] }}>
        <LiveCrew rail />
      </GameContext>
    </RegistryContext>,
  );
  const update = (...items: OrchestrationV2TurnItem[]) =>
    act(() => registry.ensureNode(detail).setInitialValue(state(...items)));
  const reply = (text: string): OrchestrationV2TurnItem => ({
    ...base("reply", runId, 7),
    type: "assistant_message",
    messageId: MessageId.make("reply"),
    status: "running",
    completedAt: null,
    streaming: true,
    text,
  });
  const command = {
    ...base("command", runId, 8),
    type: "command_execution",
    status: "running",
    completedAt: null,
    input: "node private-build.js",
  } as const;
  await expect.element(screen.getByText(helper.progress)).toBeVisible();
  expect(screen.container.textContent).not.toMatch(/Done|Continue|Inspect|Verify landing|1\/2/);
  await update(reply("Raising platforms"));
  await expect.element(screen.getByText("Raising platforms")).toBeVisible();
  await update(reply("**Working…**"));
  await expect.element(screen.getByText(helper.progress)).toBeVisible();
  expect(screen.container.textContent).not.toContain("Working");
  const assistant = reply("Drafting a secret room");
  await update(assistant, command);
  await expect.element(screen.getByText("Drafting a secret room")).toBeVisible();
  await act(() => setBroadcastMode(true));
  await expect.element(screen.getByText(/Running a command/)).toBeVisible();
  await expect.element(screen.getByText("Drafting a secret room")).toBeVisible();
  expect(screen.container.innerHTML).not.toMatch(/private-build|Continue/);
  await act(() => setBroadcastMode(false));
  await update(assistant, command, plan(runId, false));
  await expect.element(screen.getByText("Tune jump height")).toBeVisible();
  expect(screen.container.textContent).toContain("Running a command · 0/2");
  expect(screen.container.innerHTML).not.toMatch(/private-build|Drafting a secret room|Continue/);
  await act(() => setBroadcastMode(true));
  await update(assistant, command, plan(runId, true));
  await expect.element(screen.getByText(/Running a command · 1\/2/)).toBeVisible();
  await expect.element(screen.getByText("Verify landing")).toBeVisible();
  expect(screen.container.innerHTML).not.toMatch(/private-build|Drafting a secret room|Continue/);
  const card = screen.getByRole("button", { name: /^Crew studio/ });
  await card.click();
  await expect.element(screen.getByText(helper.title)).not.toBeInTheDocument();
  await act(() =>
    registry.ensureNode(environmentThreadShells.descendantSubagentsAtom(parent)).setInitialValue([
      {
        ...shell,
        activeRunId: runId,
        status: "running",
        pendingRuntimeRequest: {
          id: RuntimeRequestId.make("approve"),
          kind: "command",
          createdAt: shell.createdAt,
        },
      },
    ]),
  );
  await expect.element(screen.getByText(helper.title)).toBeVisible();
  await expect.element(screen.getByText(/Needs approval/)).toBeVisible();
  await card.click();
});

it.each([1320, 375])(
  "shows the assigned change, actual guides and just this crew’s verified concept at %i px",
  async (width) => {
    const { innerWidth, innerHeight } = window;
    const wasBroadcast = readBroadcastMode();
    await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    using _restore = { [Symbol.dispose]: () => setBroadcastMode(wasBroadcast) };
    await page.viewport(width, 812);
    setBroadcastMode(false);
    const threadRef = scopeThreadRef(game.environmentId, ThreadId.make("crew-parent"));
    const folder = "concept-dusk-Y2pw9L";
    const concepts = new Set(
      storyboardConcepts([
        { path: folder, kind: "directory", concept: true },
        { path: "concept-stale-uJ8lk4", kind: "directory", concept: true },
        { path: "concept-secret-P5iPcn", kind: "directory", concept: true, ignored: true },
        { path: "concept-sketch-G1noRm", kind: "directory" },
        { path: "../concept-cross-y142Mp", kind: "directory", concept: true },
      ]).map((e) => e.path),
    );
    expect([...concepts]).toEqual([folder, "concept-stale-uJ8lk4"]);
    const runId = RunId.make("current");
    const active = {
      id: NodeId.make("artist"),
      title: "Dim the kitchen lights",
      progress: "Drawing the flame icons",
      status: "running",
      origin: "app_owned",
      runId,
      glitchlessRole: "artist",
      gameSkills: ["photoreal-scenes", "untrusted-skill"],
      completedAt: null,
      model: null,
    } as const;
    const samples = [folder, "concept-secret-P5iPcn", "concept-sketch-G1noRm"].map((name, i) => ({
      title: ["Twilight", "Hidden", "Absent"][i]!,
      id: NodeId.make("artist-" + i),
      childThreadId: ThreadId.make("artist-" + i),
      glitchlessFolder: name,
      model: null,
      result: null,
    }));
    const open = vi.fn(),
      onDraft = vi.fn(() => true),
      onStudio = vi.fn();
    const onQuestLog = vi.fn();
    const rows = [
      {
        key: "build",
        role: "builder",
        title: "Builder",
        assignment: "Open the back stairway",
        progress: "Setting up new jumps",
        gameSkills: ["hypercook", "first-playable"],
        status: "running",
        active: true,
        sortTimeMs: 1,
      },
      {
        key: "art",
        role: "artist",
        title: active.title,
        assignment: active.title,
        status: "waiting",
        attention: "approval",
        active: true,
        gameSkills: active.gameSkills,
        sortTimeMs: 2,
        open,
      },
      {
        key: "test",
        role: "gameplay",
        title: "Gameplay",
        assignment: "Check the route",
        status: "pending",
        active: true,
        sortTimeMs: 3,
      },
    ] as const;
    const panel = (studioOpen: boolean, failure?: string, craftRun = runId) => (
      <GameContext
        value={{
          game,
          threadRef,
          hypercookTurns: new Map([[craftRun, MessageId.make("twins")]]),
          helpers: [
            ...rows.map((row) => ({
              ...active,
              id: NodeId.make(row.key),
              title: row.assignment,
              gameSkills: "gameSkills" in row ? row.gameSkills : undefined,
              glitchlessRole: row.role === "builder" ? undefined : row.role,
              status: row.status,
            })),
            {
              ...active,
              id: NodeId.make("prior"),
              title: "Stale task",
              runId: RunId.make("old"),
              status: "failed",
            },
            ...[true, false].map((glitchlessKeepAwake) => ({
              ...active,
              status: "completed" as const,
              childThreadId: ThreadId.make("released"),
              id: NodeId.make("past-" + String(glitchlessKeepAwake)),
              title: "Earlier pass",
              glitchlessKeepAwake,
            })),
            {
              ...active,
              id: NodeId.make("kept"),
              childThreadId: ThreadId.make("kept"),
              title: "Tune the jumps",
              status: "completed",
              glitchlessKeepAwake: true,
            },
            { ...active, id: NodeId.make("idle"), title: "Idle task", status: "idle" },
            { ...active, id: NodeId.make("stopped"), title: "Stopped task", status: "cancelled" },
            ...(failure
              ? [
                  {
                    ...active,
                    id: NodeId.make(failure),
                    title: "Failed task",
                    status: "failed" as const,
                  },
                ]
              : []),
          ],
          leadBusy: true,
          quest: {
            phase: "Exploration",
            objective: "Let players find the stairs without a hint.",
            done: false,
          },
          onQuestLog,
          samples,
          studioOpen,
          onStudio,
          onDraft,
          gameRun: { id: runId, status: "completed", glitchlessCrew: { mode: "auto" } },
        }}
      >
        <CrewReviewProvider concepts={concepts}>
          <div className="mx-auto bg-background p-3 text-foreground" style={{ maxWidth: 410 }}>
            {studioOpen ? (
              <>
                <CrewStudio mode="swarm" rows={rows} leadBusy starts={3} />
                {rows.map((row) => (
                  <CrewStatus
                    key={row.key}
                    row={{ ...row, update: "Report on " + row.assignment }}
                  />
                ))}
              </>
            ) : (
              <LiveCrew rail />
            )}
            <CrewSamples />
          </div>
        </CrewReviewProvider>
      </GameContext>
    );
    await using screen = await render(panel(false));
    const craft = screen.getByText("Lead · Hypercook attached", { exact: true });
    await expect.element(craft).toBeVisible();
    const builderGuide = screen.getByText("Hypercook", { exact: true });
    await expect.element(builderGuide).toBeVisible();
    expect(screen.container.textContent).toContain("First playable");
    await screen.rerender(panel(false, undefined, RunId.make("old")));
    await expect.element(craft).not.toBeInTheDocument();
    await screen.rerender(panel(false));
    await expect.element(screen.getByText("Drawing the flame icons")).toBeVisible();
    for (const row of rows) {
      await expect.element(screen.getByText(row.assignment)).toBeVisible();
    }
    await expect.element(screen.getByText("Glitchy working")).toBeVisible();
    expect(screen.container.textContent).toContain("Artist · Waiting");
    await expect.element(screen.getByText("Tune the jumps")).toBeVisible();
    expect(screen.container.textContent).toContain("Available for feedback");
    expect(screen.container.textContent).not.toContain("Earlier pass");
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    expect(screen.container.textContent).not.toContain("untrusted-skill");
    const studio = screen.getByRole("button", { name: "View crew studio" });
    const fold = screen.getByRole("button", { name: /^Swarm/ });
    await fold.click();
    await expect.element(studio).not.toBeInTheDocument();
    expect(screen.container.textContent).toContain("1 running · 1 waiting · 1 queued");
    await fold.click();
    await studio.click();
    expect(onStudio).toHaveBeenCalledOnce();
    const results = screen.getByRole("button", { name: "Check helper results" });
    await expect.element(results).not.toBeInTheDocument();
    await screen.rerender(panel(false, "one-" + width));
    await results.click();
    expect(onStudio).toHaveBeenCalledTimes(2);
    expect(screen.container.textContent).not.toMatch(
      /Stale task|Idle task|Stopped task|Failed task/,
    );
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await screen.getByRole("button", { name: "Dismiss notice" }).click();
    await expect.element(results).not.toBeInTheDocument();
    await expect.element(screen.getByText("Drawing the flame icons")).toBeVisible();
    await screen.rerender(panel(false, "two-" + width));
    await expect.element(results).toBeVisible();
    setBroadcastMode(true);
    await screen.rerender(panel(true));
    await expect.element(craft).toBeVisible();
    await expect.element(builderGuide).toBeVisible();
    await expect.element(screen.getByText("Setting up new jumps")).toBeVisible();
    await expect.element(screen.getByText(/Report on Check the route/)).toBeVisible();
    expect(screen.container.textContent).toContain("Artist · Needs approval");
    expect(screen.container.textContent).not.toContain("Let players find the stairs");
    setBroadcastMode(false);
    await screen.rerender(panel(true));
    await expect.element(screen.getByText("Setting up new jumps")).toBeVisible();
    await expect.element(screen.getByText(/Report on Check the route/)).toBeVisible();
    expect(screen.container.textContent).toContain("Builder · Building the game");
    expect(screen.container.textContent).toContain("Gameplay · Queued");
    expect(screen.container.textContent).toContain("Photorealistic scenes");
    const focus = screen.getByRole("button", {
      name: "Open helper for Dim the kitchen lights · Needs approval",
    });
    await screen.getByRole("button", { name: /Exploration.*Let players find the stairs/ }).click();
    expect(onQuestLog).toHaveBeenCalledOnce();
    await focus.click();
    expect(open).toHaveBeenCalledOnce();
    expect(screen.container.textContent).not.toMatch(/Hidden|Absent|untrusted-skill/);
    const review = screen.getByRole("button", { name: "Review Twilight" });
    await expect.element(review).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await review.click();
    await expect.element(page.getByText("Concept art", { exact: true })).toBeVisible();
    onDraft.mockReturnValueOnce(false);
    const note = page.getByRole("textbox", { name: "Feedback for Twilight" });
    await note.fill("Keep the lamps");
    await page.getByRole("button", { name: "Draft feedback for the lead" }).click();
    await expect.element(page.getByText(/message box is busy/)).toBeVisible();
    await page.getByRole("button", { name: "Dismiss notice" }).click();
    await expect.element(note).toHaveValue("Keep the lamps");
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await page.getByRole("button", { name: "Draft feedback for the lead" }).click();
    expect(onDraft).toHaveBeenCalledWith(expect.stringContaining(folder + "/concept.png"));
  },
);
