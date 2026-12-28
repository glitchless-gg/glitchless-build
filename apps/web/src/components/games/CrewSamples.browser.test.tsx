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
  type OrchestrationV2Subagent,
  type OrchestrationV2TurnItem,
  PlanId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  RunId,
  RuntimeRequestId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import type { ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { act, render } from "../../../test/render";
import { environmentThreadShells, environmentThreadStateAtom } from "~/state/threads";
import {
  makeStreamingTimelineFixture,
  makeThreadFixture,
  makeThreadProjectionFixture,
} from "~/test-fixtures";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { GameContext } from "./gameContext";
import { LiveCrew } from "./LiveCrew";
import { useCrewStop } from "./CrewStop";
import { feedbackBuilder } from "./feedbackBuilder";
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

it("follows the active child run, on broadcast too, and never shows commands or other runs", async () => {
  const wasBroadcast = readBroadcastMode();
  using _restore = { [Symbol.dispose]: () => setBroadcastMode(wasBroadcast) };
  setBroadcastMode(false);
  const parent = scopeThreadRef(game.environmentId, ThreadId.make("crew-lead"));
  const { threadId, runId, historyRunId, base, visibleTurnItems } = makeStreamingTimelineFixture();
  const shell = makeThreadFixture({
    id: threadId,
    title: "Light the secret level",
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
  await expect.element(screen.getByText(shell.title)).not.toBeInTheDocument();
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
  // Renamed since its task started.
  await expect.element(screen.getByText(shell.title)).toBeVisible();
  await expect.element(screen.getByText(/Needs approval/)).toBeVisible();
  await card.click();
});

it.each([
  [false, 620],
  [false, 375],
  [true, 320],
])(
  "shows each swarm worker's details and shrinks to one line (rail %s, %i px)",
  async (rail, width) => {
    const original = [innerWidth, innerHeight] as const;
    await page.viewport(rail ? 900 : width, 820);
    await using _viewport = { [Symbol.asyncDispose]: () => page.viewport(...original) };
    const key = rail
      ? "glitchless-build:crew-card-expanded"
      : "glitchless-build:composer-crew-expanded";
    localStorage.removeItem(key);
    useRightPanelStore.setState(useRightPanelStore.getInitialState());
    using _stored = { [Symbol.dispose]: () => localStorage.removeItem(key) };
    const onStudio = vi.fn();
    const threadRef = scopeThreadRef(game.environmentId, ThreadId.make("swarm-lead"));
    const run = {
      id: RunId.make("lead-run"),
      glitchlessCrew: { mode: "swarm", workers: [] },
    } as unknown as NonNullable<ComponentProps<typeof GameContext>["value"]>["gameRun"];
    const now = DateTime.nowUnsafe();
    const helpers = [
      "Party stage",
      "Boss fight",
      "Opening movie",
      "Driving stage",
      "Voice lines",
      "Talking drum",
    ].map((title): OrchestrationV2Subagent => ({
      id: NodeId.make(title),
      threadId: threadRef.threadId,
      runId: RunId.make("lead-run"),
      parentNodeId: NodeId.make("lead"),
      origin: "app_owned",
      createdBy: "agent",
      driver: ProviderDriverKind.make("codex"),
      providerInstanceId: ProviderInstanceId.make("codex"),
      providerThreadId: null,
      childThreadId: ThreadId.make(title.replace(" ", "-")),
      nativeTaskRef: null,
      prompt: title,
      title,
      progress: "Working on " + title,
      model: "gpt-5.6",
      status: "running",
      result: null,
      startedAt: now,
      completedAt: null,
      updatedAt: now,
    }));
    const card = (
      <GameContext value={{ game, threadRef, gameRun: run, helpers, research: helpers, onStudio }}>
        <div style={{ width, marginInlineStart: "auto" }}>
          <LiveCrew rail={rail} />
        </div>
      </GameContext>
    );
    const swarm = page.getByRole("button", { name: /^Swarm/ });
    const boss = page.getByRole("button", { name: /^Boss fight/ });
    {
      await using _screen = await render(card);
      await boss.hover();
      await expect.element(page.getByText("running", { exact: true })).toBeVisible();
      await boss.click();
      expect(
        selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, threadRef),
      ).toMatchObject({ isOpen: true, activeSurfaceId: "thread:Boss-fight" });
      expect(onStudio).not.toHaveBeenCalled();
      await swarm.click();
      await expect.element(boss).not.toBeInTheDocument();
      await page.getByText("6 active").unhover();
      await swarm.hover();
      await expect.element(page.getByText("Boss fight", { exact: true })).toBeVisible();
    }
    await using _screen = await render(card);
    await expect.element(swarm).toHaveAttribute("aria-expanded", "false");
    await swarm.click();
    await page.getByRole("button", { name: "View crew studio (+1)" }).click();
    await page.getByRole("button", { name: "View crew studio", exact: true }).click();
    expect(onStudio).toHaveBeenCalledTimes(2);
  },
);
