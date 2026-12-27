import { RegistryContext } from "@effect/atom-react";
import { PrimaryConnectionTarget } from "@t3tools/client-runtime/connection";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  EMPTY_ENVIRONMENT_THREAD_STATE,
  type EnvironmentThreadState,
} from "@t3tools/client-runtime/state/threads";
import {
  type AssetResource,
  AuthStandardClientScopes,
  type AuthSessionState,
  EnvironmentId,
  NodeId,
  type OrchestrationV2Subagent,
  type OrchestrationV2TurnItem,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { readBroadcastMode, setBroadcastMode } from "~/broadcast/broadcastMode";
import { installBroadcastRedaction } from "~/broadcast/redaction";
import { environmentCatalog } from "~/connection/catalog";
import { assetEnvironment } from "~/state/assets";
import { environmentPresentations } from "~/state/presentation";
import { environmentSession } from "~/state/session";
import { environmentThreadShells, environmentThreadStateAtom } from "~/state/threads";
import {
  makeStreamingTimelineFixture,
  makeThreadFixture,
  makeThreadProjectionFixture,
} from "~/test-fixtures";
import { render } from "../../../test/render";
import { ThreadSubagentsPanel } from "../chat/ThreadSubagentsPanel";
import { CrewReviewProvider, CrewSamples } from "./CrewSamples";
import { GameContext } from "./gameContext";

const fixed = { skipInitialRun: true };
const home = EnvironmentId.make("streaming-pc");
const swarm = EnvironmentId.make("swarm-pc");
const lead = scopeThreadRef(home, ThreadId.make("lead"));
const png = (color: string) =>
  "data:image/svg+xml," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="${color}"/></svg>`,
  );

/** The computers this app is connected to, all online. */
function connections(connected: ReadonlyMap<EnvironmentId, string>) {
  const entries = new Map(
    [...connected].map(([environmentId, label]) => [
      environmentId,
      {
        target: new PrimaryConnectionTarget({
          environmentId,
          label,
          httpBaseUrl: location.origin,
          wsBaseUrl: "ws://localhost",
        }),
        profile: Option.none(),
        enabled: true,
      },
    ]),
  );
  return [
    Atom.initialValue(
      environmentCatalog.catalogAtom,
      AsyncResult.success({ isReady: true, entries }),
      fixed,
    ),
    ...[...entries].map(([environmentId, entry]) =>
      Atom.initialValue(
        environmentPresentations.presentationAtom(environmentId),
        {
          entry,
          connection: { phase: "connected" as const, error: null, traceId: null },
          serverConfig: {
            environment: { environmentId, label: entry.target.label, capabilities: {} },
          } as never,
          refusedRouteIds: [],
        },
        fixed,
      ),
    ),
  ];
}

/** One computer's connection, file access and the pictures it serves. */
function computer(environmentId: EnvironmentId, pictures: ReadonlyMap<AssetResource, string>) {
  const target = new PrimaryConnectionTarget({
    environmentId,
    label: environmentId,
    httpBaseUrl: location.origin,
    wsBaseUrl: "ws://localhost",
  });
  // Marked waiting, because a settled address is fetched again on its first use.
  const urls = [...pictures].map(
    ([resource, relativeUrl]) =>
      [
        assetEnvironment.createUrl({ environmentId, input: { resource } }),
        AsyncResult.success({ relativeUrl, expiresAt: Number.MAX_SAFE_INTEGER }, { waiting: true }),
      ] as const,
  );
  return {
    values: [
      Atom.initialValue(
        environmentSession.preparedConnectionValueAtom(environmentId),
        Option.some({
          target,
          environmentId,
          label: target.label,
          httpBaseUrl: target.httpBaseUrl,
          socketUrl: target.wsBaseUrl,
          httpAuthorization: null,
        }),
        fixed,
      ),
      Atom.initialValue(
        environmentSession.sessionStateAtom(environmentId),
        AsyncResult.success<AuthSessionState>({
          authenticated: true,
          scopes: AuthStandardClientScopes,
          auth: {
            policy: "remote-reachable",
            bootstrapMethods: ["one-time-token"],
            sessionMethods: ["bearer-access-token"],
            sessionCookieName: "t3_session",
          },
        }),
        fixed,
      ),
      ...urls.map(([atom, value]) => Atom.initialValue(atom, value, fixed)),
    ],
    /** Unread seeds are dropped, so hold them until a desk opens. */
    hold: (registry: AtomRegistry.AtomRegistry) => {
      registry.mount(environmentSession.preparedConnectionValueAtom(environmentId));
      registry.mount(environmentSession.sessionStateAtom(environmentId));
      for (const [atom] of urls) registry.mount(atom);
    },
  };
}

const { base, runId, historyRunId } = makeStreamingTimelineFixture();
const helperThread = ThreadId.make("helper");

function state(
  threadId: ThreadId,
  turnItems: readonly OrchestrationV2TurnItem[],
  subagents: readonly OrchestrationV2Subagent[] = [],
) {
  const projection = makeThreadProjectionFixture();
  return AsyncResult.success<EnvironmentThreadState>({
    ...EMPTY_ENVIRONMENT_THREAD_STATE,
    status: "live",
    data: Option.some({
      ...projection,
      thread: { ...projection.thread, id: threadId, glitchlessCrew: { mode: "swarm" } },
      subagents,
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
}

const look = (id: string, second: number, path: string, run = runId): OrchestrationV2TurnItem => ({
  ...base(id, run, second),
  threadId: helperThread,
  type: "dynamic_tool",
  toolName: "Read",
  viewedImagePath: path,
  input: {},
});
const file = (path: string): AssetResource => ({
  _tag: "media-file",
  threadId: helperThread,
  path,
  hostOnly: true,
});

const history: readonly OrchestrationV2TurnItem[] = [
  look("old", 1, "/work/other-run.png", historyRunId),
  look("first", 2, "/work/first.png"),
  look("shot-1", 3, "/work/shot.png"),
  look("second", 4, "D:\\Games\\Night Lights\\second.png"),
  look("shot-2", 5, "/work/shot.png"),
  {
    ...base("screenshot", runId, 6),
    threadId: helperThread,
    type: "dynamic_tool",
    toolName: "browser_screenshot",
    input: {},
    output: [{ type: "image", mimeType: "image/png" }],
  },
  { ...look("failed", 7, "/work/missing.png"), status: "failed" },
];
const served = new Map<AssetResource, string>([
  [file("/work/other-run.png"), png("black")],
  [file("/work/first.png"), png("gray")],
  [file("D:\\Games\\Night Lights\\second.png"), png("teal")],
  [file("/work/shot.png"), png("orange")],
  [
    {
      _tag: "tool-output-image",
      threadId: helperThread,
      itemId: base("screenshot", runId, 6).id,
      index: 0,
    },
    png("purple"),
  ],
]);

const now = DateTime.makeUnsafe("2026-12-22T00:00:00Z");
const task = (overrides: Partial<OrchestrationV2Subagent>): OrchestrationV2Subagent => ({
  id: NodeId.make("task"),
  threadId: lead.threadId,
  runId: null,
  parentNodeId: NodeId.make("lead-node"),
  origin: "app_owned",
  createdBy: "agent",
  driver: ProviderDriverKind.make("codex"),
  providerInstanceId: ProviderInstanceId.make("codex"),
  providerThreadId: null,
  childThreadId: null,
  nativeTaskRef: null,
  prompt: "Build the arena",
  title: "Build the arena",
  model: "gpt-5.4",
  status: "running",
  result: null,
  startedAt: now,
  completedAt: null,
  updatedAt: now,
  ...overrides,
});

const helperShell = (environmentId: EnvironmentId, live: boolean) => {
  const thread = makeThreadFixture({
    id: helperThread,
    environmentId,
    title: "Build the arena",
    lineage: {
      rootThreadId: lead.threadId,
      parentThreadId: lead.threadId,
      relationshipToParent: "subagent",
    },
  });
  const source = {
    ...thread.source,
    latestRunId: runId,
    activeRunId: live ? runId : null,
    status: live ? ("running" as const) : ("completed" as const),
  };
  return { ...thread, source };
};

/** The lead's Crew studio on the streaming PC, which is always connected. */
function studio(
  subagent: OrchestrationV2Subagent,
  options: { shell: ReturnType<typeof helperShell>; swarmConnected: boolean },
) {
  const { shell, swarmConnected: connected } = options;
  // Only the helper's own computer has the pictures.
  const owner = computer(shell.environmentId, served);
  const helper = environmentThreadStateAtom(shell.environmentId, helperThread);
  const registry = AtomRegistry.make({
    defaultIdleTTL: 60_000,
    initialValues: [
      ...connections(
        new Map([
          [home, "Streaming PC"] as const,
          ...(connected ? [[swarm, "SWARM-1"] as const] : []),
        ]),
      ),
      ...owner.values,
      Atom.initialValue(
        environmentThreadStateAtom(lead.environmentId, lead.threadId),
        state(lead.threadId, [], [subagent]),
        fixed,
      ),
      Atom.initialValue(
        environmentThreadShells.quietThreadShellAtom(
          scopeThreadRef(shell.environmentId, helperThread),
        ),
        shell,
        fixed,
      ),
      Atom.initialValue(
        environmentThreadShells.descendantSubagentsAtom(lead),
        shell.environmentId === home ? [shell.source] : [],
        fixed,
      ),
      Atom.initialValue(helper, state(helperThread, history), fixed),
    ],
  });
  // Holds the seed until a desk reads it. The probe below counts readers, not this mount.
  registry.mount(helper);
  owner.hold(registry);
  return {
    ui: (
      <RegistryContext value={registry}>
        <div style={{ height: 640 }}>
          <ThreadSubagentsPanel threadRef={lead} />
        </div>
      </RegistryContext>
    ),
    /** Whether anything on screen reads the helper's transcript. */
    watched: () => (registry.getNodes().get(helper)?.children.size ?? 0) > 0,
    [Symbol.dispose]: () => registry.dispose(),
  };
}

const sources = (container: ParentNode) =>
  [...container.querySelectorAll("img")].map((image) => image.src);

it.each([1280, 375])(
  "loads a finished desk's newest pictures only once it is opened, at %i px",
  async (width) => {
    const { innerWidth, innerHeight } = window;
    await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 812);
    using crew = studio(task({ childThreadId: helperThread, status: "failed", completedAt: now }), {
      shell: helperShell(home, false),
      swarmConnected: false,
    });
    await using screen = await render(crew.ui);
    const pictures = page.getByRole("button", { name: "Pictures" });
    await expect.element(pictures).toBeVisible();
    expect(crew.watched()).toBe(false);
    expect(sources(screen.container)).toEqual([]);

    await pictures.click();
    // Newest first. The overwritten screenshot shows once, and other runs and failed looks never do.
    await expect
      .poll(() => sources(screen.container))
      .toEqual([png("purple"), png("orange"), png("teal")]);
    expect(crew.watched()).toBe(true);
    expect(screen.container.textContent).toMatch(/Viewed by agent · \S/);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);

    await page.getByRole("button", { name: "Enlarge picture" }).nth(1).click();
    const viewer = page.getByRole("dialog");
    await expect.element(viewer.getByRole("img", { name: "Viewed by agent" })).toBeVisible();
    expect(viewer.element().innerHTML).toContain("orange");
    expect(document.body.innerHTML).not.toMatch(/shot\.png|\/work\/|second\.png|Night Lights/);
    await viewer.getByRole("button", { name: "Close image preview" }).click();

    await pictures.click();
    await expect.poll(() => sources(screen.container)).toEqual([]);
  },
);

it("treats a helper on a connected computer like a local one and hides names on stream", async () => {
  using _broadcast = broadcast();
  using crew = studio(
    task({ remoteChild: { environmentId: swarm, threadId: helperThread, label: "Old name" } }),
    { shell: helperShell(swarm, true), swarmConnected: true },
  );
  await using screen = await render(crew.ui);
  const name = page.getByText("SWARM-1", { exact: true }).first();
  await expect.element(name).toBeInTheDocument();
  for (const label of page.getByText("SWARM-1", { exact: true }).elements())
    expect(getComputedStyle(label).color).toBe("rgba(0, 0, 0, 0)");
  expect(screen.container.textContent).not.toMatch(/Connect to|Old name/);
  await page.getByRole("button", { name: "Pictures" }).click();
  await expect
    .poll(() => sources(screen.container))
    .toEqual([png("purple"), png("orange"), png("teal")]);
  for (const image of screen.container.querySelectorAll("img"))
    expect(image.checkVisibility({ visibilityProperty: true, opacityProperty: true })).toBe(true);
  expect(screen.container.innerHTML).not.toMatch(/shot\.png|\/work\/|second\.png|Night Lights/);
  await page.getByRole("button", { name: /^Open helper for Build the arena/ }).click();
  expect(screen.router?.state.location.pathname).toBe(`/${swarm}/${helperThread}`);
});

it("shows no chat to open while the game is still on its way to the other computer", async () => {
  using crew = studio(
    task({
      remoteChild: {
        environmentId: swarm,
        threadId: helperThread,
        label: "SWARM-1",
        gameCopy: {
          state: "sending",
          instanceId: ProviderInstanceId.make("codex"),
          runtimeMode: "full-access",
          interactionMode: "default",
        },
      },
    }),
    { shell: helperShell(swarm, true), swarmConnected: true },
  );
  await using screen = await render(crew.ui);
  await expect.element(page.getByText("Build the arena").first()).toBeVisible();
  expect(screen.container.textContent).toContain("Sending the game");
  await expect.element(page.getByRole("button", { name: /^Open helper/ })).not.toBeInTheDocument();
  expect(screen.container.textContent).not.toContain("Connect to");
  expect(crew.watched()).toBe(false);
});

/** Broadcast mode with the mask painted, put back after the test. */
function broadcast() {
  const before = readBroadcastMode();
  setBroadcastMode(true);
  const stop = installBroadcastRedaction(document);
  return {
    [Symbol.dispose]: () => {
      stop();
      setBroadcastMode(before);
    },
  };
}

it("keeps the desk of a computer this app is not connected to and says how to watch", async () => {
  using crew = studio(
    task({
      remoteChild: { environmentId: swarm, threadId: helperThread, label: "SWARM-1", runId },
    }),
    { shell: helperShell(swarm, true), swarmConnected: false },
  );
  await using screen = await render(crew.ui);
  await expect
    .element(page.getByRole("button", { name: /^Open helper for .* on SWARM-1/ }))
    .toBeVisible();
  expect(screen.container.textContent).toContain("Connect to SWARM-1 to watch");
  await expect.element(page.getByRole("button", { name: "Pictures" })).not.toBeInTheDocument();
  expect(crew.watched()).toBe(false);
  // This app never saved the computer, so only the desk itself can hide its name on stream.
  using _broadcast = broadcast();
  const names = page.getByText("SWARM-1", { exact: true }).elements();
  expect(names).toHaveLength(3);
  for (const name of names)
    await expect.poll(() => getComputedStyle(name).color).toBe("rgba(0, 0, 0, 0)");
});

it("shows crew sample pictures during a broadcast without naming their files", async () => {
  using _broadcast = broadcast();
  const folder = "concept-dusk-Y2pw9L";
  const concept = {
    _tag: "workspace-file",
    threadId: lead.threadId,
    path: folder + "/concept.png",
  } as const;
  const owner = computer(home, new Map([[concept, png("navy")]]));
  const registry = AtomRegistry.make({ defaultIdleTTL: 60_000, initialValues: owner.values });
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  owner.hold(registry);
  await using screen = await render(
    <RegistryContext value={registry}>
      <GameContext
        value={{
          game: {
            id: ProjectId.make("orchard"),
            environmentId: home,
            title: "Orchard",
            workspaceRoot: "/work/orchard",
            repositoryIdentity: null,
            defaultModelSelection: null,
            createdAt: "2026-03-01T00:00:00.000Z",
            updatedAt: "2026-03-01T00:00:00.000Z",
            scripts: [],
          },
          threadRef: lead,
          samples: [
            {
              id: NodeId.make("artist"),
              title: "Twilight",
              childThreadId: helperThread,
              glitchlessFolder: folder,
              model: null,
              result: null,
            },
          ],
        }}
      >
        <CrewReviewProvider concepts={new Set([folder])}>
          <CrewSamples studio />
          <CrewSamples rail />
        </CrewReviewProvider>
      </GameContext>
    </RegistryContext>,
  );
  await expect.poll(() => sources(screen.container)).toEqual([png("navy"), png("navy")]);
  // Closing it beside the chat leaves the one in Crew studio.
  await page.getByRole("button", { name: "Close crew samples" }).click();
  await expect.poll(() => sources(screen.container)).toEqual([png("navy")]);
  await page.getByRole("button", { name: "Review Twilight" }).click();
  const picture = page.getByRole("dialog").getByRole("img", { name: "Image from helper" });
  await expect.element(picture).toBeVisible();
  expect(document.body.innerHTML).not.toContain("concept.png");
  expect(document.body.innerHTML).not.toContain(folder);
});
