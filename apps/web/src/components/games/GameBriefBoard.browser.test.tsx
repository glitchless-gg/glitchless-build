import {
  EnvironmentId,
  NodeId,
  ProjectId,
  ThreadId,
  type GameQuest,
  type GameDirection,
  type GameRound,
  type GameIdea,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { GameContext } from "./gameContext";
import { historianEnabled, historianKey } from "./storyBrief";
import { GameBriefBoard } from "./GameBriefBoard";
import { HistorianNotice, QuestNotice } from "./GameHistorian";
import { playtestKey, playtestRun, savePlaytest } from "./playtestContext";
import { GameDesignPage } from "./GameDesignPage";
import { RoundArchive } from "./GameDesignRounds";
import { historianEdit, reviseDirection } from "@t3tools/shared/gameDirection";
import {
  ParkedIdeas,
  QuestActivity,
  QuestHistory,
  CurrentQuest,
  QuestTracker,
} from "./GameQuestLog";
import { GamePlayProvider } from "./GamePlay";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { canShowBrowserTab } from "~/broadcast/browserTabs";
import {
  readThreadPreviewState,
  clearThreadPreviewState,
  applyPreviewServerSnapshot,
} from "~/previewStateStore";
import { ensureLocalApi } from "~/localApi";
import {
  installBroadcastMode,
  setBroadcastMode,
  showPrivacyCurtain,
  resumeWithMasking,
} from "~/broadcast/broadcastMode";
import { libraryPreview, openGameViewer, referenceProfile } from "./useGameLibrary";
import { referenceProjectKey } from "@t3tools/shared/glitchless";
import { useState } from "react";
import { RegistryContext } from "@effect/atom-react";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import {
  DEFAULT_SERVER_SETTINGS,
  ProviderInstanceId,
  AuthStandardClientScopes,
  AuthFilesystemReadScope,
  type AuthSessionState,
} from "@t3tools/contracts";
import { serverEnvironment } from "../../state/server";
import { environmentSession } from "../../state/session";
import { assetEnvironment } from "../../state/assets";
import { environmentCatalog } from "../../connection/catalog";
import { PrimaryConnectionTarget } from "@t3tools/client-runtime/connection";
import * as Option from "effect/Option";
import { GameRail } from "./GameRail";
import { CrewStudio } from "./CrewStudio";

const game = {
  id: ProjectId.make("board-fixture"),
  environmentId: EnvironmentId.make("design-test"),
  title: "Orchard",
  workspaceRoot: "/work/orchard",
  repositoryIdentity: null,
  defaultModelSelection: null,
  createdAt: "2026-03-01T00:00:00.000Z",
  updatedAt: "2026-03-01T00:00:00.000Z",
  scripts: [],
};
const design = {
  title: "Orchard",
  genre: "Racing",
  pitch: "Drive through the orchard.",
  objective: "Finish first",
  mechanics: "Turn around the barn",
  art: "Ink and watercolor",
  decision: "Short races",
  beats: [
    { label: "Drift", detail: "Reach the finish", image: "art/drift.png" },
    { label: "Brake", detail: "Slow down near the trees." },
  ],
};
it.each([1280, 375])(
  "updates the quest timeline on a handoff without a new chat turn at %i px",
  async (width) => {
    const { innerWidth, innerHeight } = window;
    await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 812);
    const view = (done: boolean) => (
      <GameContext
        value={{
          game,
          threadRef: null,
          helpers: [
            {
              id: NodeId.make("writer"),
              runId: null,
              origin: "app_owned",
              model: null,
              title: "Update the art direction",
              glitchlessRole: "writer",
              status: done ? "completed" : "running",
              completedAt: done ? DateTime.makeUnsafe("2026-12-15T01:00:00.000Z") : null,
            },
          ],
        }}
      >
        <QuestActivity />
      </GameContext>
    );
    await using screen = await render(view(false));
    await expect.element(screen.getByText("Working")).toBeVisible();
    await screen.rerender(view(true));
    await expect.element(screen.getByText("Done")).toBeVisible();
    await expect.element(screen.getByText("Working")).not.toBeInTheDocument();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  },
);

const button = (name: string | RegExp) => page.getByRole("button", { name });

it("shows only Build-launched viewers in broadcast mode and never falls through to another browser", async () => {
  using external = vi.spyOn(ensureLocalApi().shell, "openExternal").mockResolvedValue(undefined);
  const threadRef = scopeThreadRef(game.environmentId, ThreadId.make("masked"));
  const tab = (tabId: string, url: string) => ({
    threadId: threadRef.threadId,
    tabId,
    navStatus: { _tag: "Success" as const, url, title: "Game tools" },
    canGoBack: false,
    canGoForward: false,
    updatedAt: "2026-12-16T00:00:00Z",
  });
  const openPreview = vi.fn(async ({ input }: { input: { url?: string | undefined } }) =>
    AsyncResult.success(tab(input.url?.includes("4321") ? "library" : "board", input.url ?? "")),
  );
  const preview = { threadRef, openPreview };
  const stop = installBroadcastMode(window);
  using _dispose = {
    [Symbol.dispose]: () => {
      clearThreadPreviewState(threadRef);
      resumeWithMasking();
      setBroadcastMode(false);
      stop();
      localStorage.removeItem("glitchless-build:broadcast-mode");
    },
  };
  setBroadcastMode(true);
  applyPreviewServerSnapshot(threadRef, tab("other", "http://127.0.0.1:4322/"));
  const profile = referenceProfile(game, "Kóra: Sunbound", [
    { id: "garden/fruit" },
    { id: "link" },
    { id: "/private/capture" },
  ]);
  expect(await openGameViewer(4321, "orchard/level-2", preview, undefined, profile)).toBe(true);
  expect(await openGameViewer(4322, undefined, preview)).toBe(true);
  expect(await openGameViewer(4321, undefined, preview)).toBe(true);
  const { sessions, viewerOrigins, activeTabId } = readThreadPreviewState(threadRef);
  expect(activeTabId).toBe("library");
  expect(sessions.library?.navStatus).toMatchObject({
    url:
      "http://127.0.0.1:4321/#/project?project=" +
      referenceProjectKey(game.id) +
      "&tag=kora-sunbound&tag=orchard&ref=garden%2Ffruit&open=orchard%2Flevel-2",
  });
  for (const id of ["library", "board", "other"]) {
    const s = sessions[id]!;
    expect(canShowBrowserTab(s, s.navStatus, viewerOrigins?.[id], false)).toBe(id !== "other");
  }
  const updated = referenceProfile(game, "Kóra: Sunbound", [
    { id: "garden/fruit" },
    { id: "new/reused" },
  ]);
  expect(await openGameViewer(4321, undefined, preview, undefined, updated)).toBe(true);
  expect(await openGameViewer(4321, undefined, preview, undefined, updated)).toBe(true);
  expect(readThreadPreviewState(threadRef).sessions.library?.navStatus).toMatchObject({
    url: expect.stringContaining("ref=new%2Freused"),
  });
  expect(await openGameViewer(4323, undefined, null)).toBe(false);
  showPrivacyCurtain();
  expect(await openGameViewer(4324, undefined, preview)).toBe(false);
  expect(openPreview).toHaveBeenCalledTimes(3);
  expect(external).not.toHaveBeenCalled();
});

it.each([1320, 375])(
  "follows a quest shortcut from the tracker and log and respects the available build at %i px",
  async (width) => {
    const { innerWidth, innerHeight } = window;
    await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 812);
    const show = vi.fn(),
      close = vi.fn(),
      save = vi.fn(async () => true);
    const onStoryboard = vi.fn(),
      onCompare = vi.fn(),
      onAssets = vi.fn();
    const view = (action: GameQuest["action"], log = false, ready = false) => {
      const quest = {
        phase: "Testing",
        objective: "Try the orchard shortcut",
        done: false,
        ...(action ? { action } : {}),
      };
      return (
        <GameContext
          value={{
            game,
            threadRef: scopeThreadRef(game.environmentId, ThreadId.make("test")),
            onStoryboard,
            onCompare,
            onAssets,
            onQuestLog: vi.fn(),
            quest,
            lastBuild: ready ? "index.html" : undefined,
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
            onRun={vi.fn()}
            saveProjectScript={vi.fn()}
            updateProjectScript={vi.fn()}
            deleteProjectScript={vi.fn()}
          >
            {log ? (
              <CurrentQuest
                saved={{ current: design.pitch, revision: 1, quest }}
                canEdit
                disabled={false}
                save={save}
                saveIdeas={vi.fn()}
                fromChat={vi.fn()}
                show={show}
                close={close}
              />
            ) : (
              <QuestTracker />
            )}
          </GamePlayProvider>
        </GameContext>
      );
    };
    await using screen = await render(view("design"));
    await button("View game design").click();
    expect(onStoryboard).toHaveBeenCalledOnce();
    await screen.rerender(view("prototypes"));
    await button("Compare versions").click();
    expect(onCompare).toHaveBeenCalledOnce();
    await screen.rerender(view("assets"));
    await button(/^Art$/).click();
    expect(onAssets).toHaveBeenCalledOnce();
    await screen.rerender(view(undefined, true));
    await button("View game design").click();
    expect(show).toHaveBeenCalledWith("story");
    await button("Edit quest").click();
    await page.getByRole("combobox", { name: "Quest shortcut" }).selectOptions("play");
    await button("Save quest").click();
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ action: "play", done: false }));
    await screen.rerender(view("play", true));
    await expect.element(button("Play last build")).not.toBeInTheDocument();
    await screen.rerender(view("play", true, true));
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await button("Play last build").click();
    expect(close).toHaveBeenCalledOnce();
    await expect.element(button("Back to chat")).toBeVisible();
  },
);

it.each([1280, 375])(
  "offers the local asset board from the rail, crew and Art only on a writable local game at %i px",
  async (width) => {
    const { innerWidth, innerHeight } = window;
    await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 812);
    const onAssets = vi.fn();
    const onStudio = vi.fn();
    const onQuestLog = vi.fn();
    const panel = (
      where:
        | "rail"
        | "crew"
        | "art"
        | "assets"
        | "quest"
        | "references"
        | "chatQuest"
        | "chatNext"
        | "chatComplete"
        | "notice"
        | "illustrated"
        | "milestone",
      writable = true,
      primary = true,
    ) => {
      const fixed = { skipInitialRun: true };
      const target = new PrimaryConnectionTarget({
        environmentId: game.environmentId,
        label: "Local",
        httpBaseUrl: location.origin,
        wsBaseUrl: "ws://localhost",
      });
      const registry = AtomRegistry.make({
        defaultIdleTTL: 60000,
        initialValues: [
          Atom.initialValue(
            serverEnvironment.updateSettings.permissionAtom(game.environmentId),
            writable,
            fixed,
          ),
          Atom.initialValue(
            serverEnvironment.settingsValueAtom(game.environmentId),
            DEFAULT_SERVER_SETTINGS,
            fixed,
          ),
          Atom.initialValue(
            environmentSession.preparedConnectionValueAtom(game.environmentId),
            Option.some({
              target,
              environmentId: game.environmentId,
              label: target.label,
              httpBaseUrl: target.httpBaseUrl,
              socketUrl: target.wsBaseUrl,
              httpAuthorization: null,
            }),
            fixed,
          ),
          Atom.initialValue(
            assetEnvironment.createUrl({
              environmentId: game.environmentId,
              input: {
                resource: {
                  _tag: "draft-workspace-file",
                  cwd: game.workspaceRoot,
                  path: "design-opening.png",
                },
              },
            }),
            AsyncResult.success({
              relativeUrl: document.createElement("canvas").toDataURL(),
              expiresAt: Number.MAX_SAFE_INTEGER,
            }),
            fixed,
          ),
          Atom.initialValue(
            environmentCatalog.catalogAtom,
            AsyncResult.success({
              isReady: true,
              entries: new Map(
                primary
                  ? [
                      [
                        game.environmentId,
                        {
                          target,
                          profile: Option.none(),
                          enabled: true,
                        },
                      ],
                    ]
                  : [],
              ),
            }),
            fixed,
          ),
          Atom.initialValue(
            environmentSession.sessionStateAtom(game.environmentId),
            AsyncResult.success<AuthSessionState>({
              authenticated: true,
              scopes: writable ? AuthStandardClientScopes : [AuthFilesystemReadScope],
              auth: {
                policy: "remote-reachable",
                bootstrapMethods: ["one-time-token"],
                sessionMethods: ["bearer-access-token"],
                sessionCookieName: "t3_session",
              },
            }),
            fixed,
          ),
        ],
      });
      releases.push(
        registry.mount(environmentCatalog.catalogAtom),
        registry.mount(environmentSession.sessionStateAtom(game.environmentId)),
      );
      registries.push(registry);
      return (
        <RegistryContext.Provider key={registries.length} value={registry}>
          <GameContext
            value={{
              game,
              storyWriter: { instanceId: ProviderInstanceId.make("test"), model: "Test Writer" },
              threadRef:
                where === "art"
                  ? scopeThreadRef(game.environmentId, ThreadId.make("draft-tab"))
                  : null,
              onDraft: vi.fn(),
              onAssets,
              onStudio,
              ...(where.startsWith("chat")
                ? {
                    onQuestLog,
                    quest: {
                      phase: "Prototype",
                      action: "play" as const,
                      objective:
                        where === "chatQuest" ? "Finish a race in the orchard" : "Beat the ghost",
                      done: where === "chatComplete",
                    },
                  }
                : {}),
              onStoryboard: vi.fn(),
              directionVersion: where === "milestone" ? 5 : where === "illustrated" ? 4 : 1,
              historian: {
                clarification: "Keep the orchard shortcut?",
                ...(where === "milestone"
                  ? {
                      summary: "The gate is ready.",
                      undo: { record: { current: "Draft", revision: 4 } },
                    }
                  : { undo: {} }),
              },
            }}
          >
            {where.startsWith("chat") ? (
              <QuestNotice />
            ) : where === "notice" || where === "illustrated" || where === "milestone" ? (
              <HistorianNotice />
            ) : where === "rail" ? (
              <GameRail compact />
            ) : where === "quest" || where === "references" ? (
              <CurrentQuest
                saved={{
                  current: design.pitch,
                  revision: 1,
                  quest: {
                    phase: "Art",
                    objective: "Choose the best orchard",
                    action: where === "quest" ? "assets" : "references",
                    done: false,
                  },
                }}
                canEdit
                disabled={false}
                save={vi.fn()}
                saveIdeas={vi.fn()}
                fromChat={vi.fn()}
                show={vi.fn()}
                close={vi.fn()}
              />
            ) : where === "crew" ? (
              <CrewStudio rows={[]} mode="auto" starts={undefined} leadBusy={false} />
            ) : (
              <GameBriefBoard
                threadId={null}
                initialPage={where === "assets" ? "art" : "story"}
                saved={{
                  current: design.pitch,
                  revision: 1,
                  historianSavedAt: Date.parse("2026-12-15T01:00:00Z"),
                  historian: { failed: true },
                  design: { ...design, progress: "Lap one is playable." },
                  quest: { phase: "Testing", objective: "Try the hairpin", done: false },
                }}
                revision={undefined}
                cwd={game.workspaceRoot}
                takes={[]}
                entries={[{ kind: "file", path: "design-opening.png" }]}
                close={vi.fn()}
                proposal={undefined}
              />
            )}
          </GameContext>
        </RegistryContext.Provider>
      );
    };
    const registries: AtomRegistry.AtomRegistry[] = [];
    const releases: Array<() => void> = [];
    using _dispose = {
      [Symbol.dispose]: () => {
        for (const release of releases) release();
        for (const item of registries) item.dispose();
      },
    };
    await using screen = await render(panel("rail"));
    const board = () => button(/^Assets$/);
    await expect
      .element(
        button(
          /Crew themes|Crew studio$|Game browser|Glitchless UI|Asset board|Find and save references/,
        ),
      )
      .not.toBeInTheDocument();
    await expect.element(board()).toBeVisible();
    await expect.element(button(/^References$/)).toBeVisible();
    await screen.rerender(panel("rail", false));
    await expect.element(board()).not.toBeInTheDocument();
    await button(/^Art$/).click();
    expect(onAssets).toHaveBeenCalledOnce();
    await screen.rerender(panel("assets", false));
    await expect.element(board()).not.toBeInTheDocument();
    await screen.rerender(panel("assets", true, false));
    await expect.element(board()).not.toBeInTheDocument();
    await screen.rerender(panel("references"));
    await expect.element(button("Open References")).toBeVisible();
    await screen.rerender(panel("quest"));
    await expect.element(button("Open Assets")).toBeVisible();
    await screen.rerender(panel("quest", false));
    await expect.element(button("Open Assets")).not.toBeInTheDocument();
    await screen.rerender(panel("crew"));
    await expect.element(board()).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    localStorage.removeItem(historianKey(game) + ":seen");
    const seen = historianKey(game) + ":quest-seen";
    const result = playtestKey(game);
    localStorage.removeItem(seen);
    localStorage.removeItem(result);
    await screen.rerender(panel("chatQuest"));
    await expect.element(page.getByText(/Finish a race in the orchard/)).toBeVisible();
    await button(/^Quest log$/).click();
    expect(onQuestLog).toHaveBeenCalledOnce();
    const run = playtestRun(undefined, "game/index.html");
    savePlaytest(result, run, {
      ...run,
      version: "v4",
      versionName: "Sonnet · Round 3",
      seconds: 18,
      errors: 0,
      fps: 60,
      p95: 17,
      events: [{ name: "race_finished", count: 1 }],
    });
    await expect.element(page.getByText(/Sonnet · Round 3/)).toBeVisible();
    await expect.element(page.getByText("race finished × 1")).toBeVisible();
    await expect.element(button(/^Mark done$/)).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    savePlaytest(result, playtestRun(undefined, "game/index.html"));
    await expect.element(page.getByText(/Sonnet · Round 3/)).not.toBeInTheDocument();
    await button(/^Dismiss quest update$/).click();
    await screen.rerender(panel("chatQuest", false));
    await expect.element(page.getByText(/Finish a race in the orchard/)).not.toBeInTheDocument();
    expect(localStorage.getItem(seen)).not.toContain("orchard");
    await screen.rerender(panel("chatNext", false));
    await expect.element(page.getByText(/Beat the ghost/)).toBeVisible();
    await expect.element(button(/^Mark done$/)).not.toBeInTheDocument();
    await button(/^Dismiss quest update$/).click();
    await screen.rerender(panel("chatComplete"));
    await expect.element(page.getByText("Quest complete")).toBeVisible();
    await expect.element(button(/^Mark done$/)).not.toBeInTheDocument();
    localStorage.removeItem(seen);
    localStorage.removeItem(result);
    await screen.rerender(panel("notice"));
    await expect.element(page.getByText(/Keep the orchard shortcut/)).toBeVisible();
    await button(/^Hide Historian update$/).click();
    await expect.element(page.getByText(/Keep the orchard shortcut/)).not.toBeInTheDocument();
    await screen.rerender(panel("illustrated"));
    await expect.element(page.getByText(/Keep the orchard shortcut/)).not.toBeInTheDocument();
    await screen.rerender(panel("milestone"));
    await expect.element(page.getByText(/Keep the orchard shortcut/)).not.toBeInTheDocument();
    await expect.element(page.getByText("The gate is ready.")).toBeVisible();
    expect(localStorage.getItem(historianKey(game) + ":seen")).not.toContain("orchard");
    localStorage.removeItem(historianKey(game) + ":seen");
    await screen.rerender(panel("art", false));
    await expect.element(button("Earlier chats")).not.toBeInTheDocument();
    await screen.rerender(panel("art"));
    await button("Earlier chats").click();
    await expect.element(button("Find chats")).toBeVisible();
    const stopBroadcast = installBroadcastMode(window);
    try {
      setBroadcastMode(true);
      await expect.element(button("Find chats")).not.toBeInTheDocument();
      await expect.element(button("Earlier chats")).not.toBeInTheDocument();
    } finally {
      setBroadcastMode(false);
      stopBroadcast();
      localStorage.removeItem("glitchless-build:broadcast-mode");
    }
    const story = page.getByRole("article", { name: "Game design" });
    const feedback = page.getByRole("textbox", { name: "Design feedback" });
    await expect.element(feedback).toBeVisible();
    await feedback.fill("Show the turn");
    expect(feedback.element().getBoundingClientRect().width).toBeGreaterThan(140);
    expect(button("Update design").element().getBoundingClientRect().right).toBeLessThanOrEqual(
      width,
    );
    await story.getByText("Game Historian", { exact: true }).click();
    await expect.element(story.getByRole("button", { name: "Retry update" })).toBeVisible();
    await expect
      .element(story.getByRole("button", { name: "View", exact: true }))
      .not.toBeInTheDocument();
    await expect.element(story.getByText("Lap one is playable.")).toBeVisible();
    await expect
      .element(story.getByText(/Historian saved/))
      .toHaveAttribute("datetime", "2026-12-15T01:00:00.000Z");
    await expect.element(story.getByText(/Try the hairpin/)).toBeVisible();
    expect(story.element().scrollWidth).toBeLessThanOrEqual(story.element().clientWidth + 1);
    await expect.element(board()).not.toBeInTheDocument();
    await button(/^Art$/).click();
    // A draft tab has no server thread yet. Only its draft URL exists.
    await expect.element(feedback).toHaveValue("Show the turn");
    expect(button("design opening").element().querySelector("img")?.src).toMatch(
      /^data:image\/png/,
    );
    await expect.element(button(/^References$/)).toBeVisible();
    await expect.element(board()).toBeVisible();
    expect(board().element().getBoundingClientRect().right).toBeLessThanOrEqual(width);
    await button("Quest log").click();
    await expect.element(button("Crew themes")).not.toBeInTheDocument();
    await button("Game settings").click();
    const history = page.getByRole("checkbox", { name: "Game Historian" });
    await expect.element(history).toBeChecked();
    await history.click();
    expect(historianEnabled(game)).toBe(false);
    expect(historianEnabled({ ...game, id: "other" })).toBe(true);
    await history.click();
    expect(historianEnabled(game)).toBe(true);
    localStorage.removeItem(historianKey(game));
    await expect.element(button("Crew themes")).toBeVisible();
    await button("Crew studio").click();
    expect(onStudio).toHaveBeenCalledOnce();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  },
);

it.each([1280, 375])(
  "runs a custom storyboard in isolation, retaining its interaction on progress changes at %i px",
  async (width) => {
    const { innerWidth, innerHeight } = window;
    await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 812);
    const events: string[] = [];
    const receive = (e: MessageEvent) => {
      const frame = document.querySelector<HTMLIFrameElement>(
        'iframe[title="Interactive storyboard"]',
      );
      if (
        e.source === frame?.contentWindow?.frames[0] &&
        e.origin === "null" &&
        typeof e.data === "string"
      )
        events.push(e.data);
    };
    window.addEventListener("message", receive);
    using _cleanup = { [Symbol.dispose]: () => window.removeEventListener("message", receive) };
    const view = (revision: number, action: string) => (
      <GameContext value={{ game, onDraft: vi.fn(), threadRef: null }}>
        <GameBriefBoard
          threadId={null}
          saved={{
            current: design.pitch,
            revision,
            design: { ...design, progress: `Lap ${revision}` },
            storyboard: {
              html: `<!doctype html><html><head><style>button{color:rgb(6, 7, 8)}</style></head>
            <body><button id="drift">${action} &amp; slide</button>
            <script>
              let blocked = 0, i = 0;
              try { parent.parent.document.body } catch { blocked++ }
              try { localStorage.getItem("app") } catch { blocked++ }
              const btn = document.getElementById("drift");
              btn.onclick = () => parent.parent.postMessage([btn.textContent,++i,blocked,getComputedStyle(btn).color, document.body.scrollWidth <= innerWidth].join("|"),"*");
              addEventListener("message", e => { if (e.data === "again") btn.click() });
              btn.click();
            </script></body></html>`,
              images: [],
            },
          }}
          revision={null}
          cwd={game.workspaceRoot}
          takes={[]}
          entries={[]}
          close={vi.fn()}
          proposal={undefined}
        />
      </GameContext>
    );
    await using screen = await render(view(1, "Drift"));
    await expect.poll(() => events[0]).toBe("Drift & slide|1|2|rgb(6, 7, 8)|true");
    const frame = document.querySelector<HTMLIFrameElement>(
      'iframe[title="Interactive storyboard"]',
    )!;
    expect(frame.sandbox.value).toBe("allow-scripts");
    expect(frame.referrerPolicy).toBe("no-referrer");
    expect(frame.getBoundingClientRect().right).toBeLessThanOrEqual(width);
    expect(frame.srcdoc).toContain("frame-src 'none'");
    const before = frame.clientHeight;
    await button("Maximize panel").click();
    expect(frame.clientHeight).toBeGreaterThan(before);
    expect(frame.getBoundingClientRect().right).toBeLessThanOrEqual(width);
    await button("Restore panel size").click();
    await screen.rerender(view(2, "Drift"));
    await expect.element(screen.getByText("Lap 2")).toBeVisible();
    frame.contentWindow?.frames[0]?.postMessage("again", "*");
    await expect.poll(() => events[1]).toContain("Drift & slide|2|2|");
    await screen.rerender(view(3, "Turn"));
    await expect.poll(() => events[2]).toContain("Turn & slide|1|2|");
    await button(/^Summary$/).click();
    await expect.element(button(/Drift/)).toBeVisible();
    expect(document.querySelector('iframe[title="Interactive storyboard"]')).toBeNull();
    await button(/^Storyboard$/).click();
    await expect.poll(() => events.length).toBe(4);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  },
);

it("drafts an edit for only the selected beat and keeps unavailable art inert", async () => {
  const { innerWidth, innerHeight } = window;
  await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
  await page.viewport(375, 800);
  const close = vi.fn();
  const onDraft = vi.fn(() => true);
  const live = (revision: number) => (
    <GameContext value={{ game, onDraft, threadRef: null }}>
      <GameBriefBoard
        threadId={null}
        saved={{
          current: design.pitch,
          revision,
          design: revision === 1 ? design : { ...design, progress: "Lap recorded." },
        }}
        revision={null}
        cwd={game.workspaceRoot}
        takes={[]}
        entries={[]}
        close={close}
        proposal={undefined}
      />
    </GameContext>
  );
  await using screen = await render(live(1));
  await expect.element(button("Update image")).not.toBeInTheDocument();
  await button(/Drift/).click();
  await screen.rerender(live(2));
  await expect.element(screen.getByText("Lap recorded.")).toBeVisible();
  await button("Work on this beat").click();
  expect(onDraft).toHaveBeenCalledWith(expect.stringContaining("Beat 1 · Drift"));
  await button(/Brake/).click();
  await button("Update image").click();
  expect(onDraft).toHaveBeenLastCalledWith(expect.stringContaining("Beat 2 · Brake"));
  expect(onDraft).toHaveBeenLastCalledWith(
    expect.stringContaining("Nano Banana or Codex Image if included"),
  );
  expect(onDraft).toHaveBeenLastCalledWith(expect.stringContaining("the connected tool’s default"));
  expect(onDraft).toHaveBeenLastCalledWith(expect.stringContaining("Ask before paid generation"));
  expect(close).toHaveBeenCalledTimes(2);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(375);
  expect(document.querySelector('img[src*="drift.png"]')).toBeNull();
});

it.each([1320, 375])(
  "completes and reopens ideas separately from a live quest at %i px",
  async (width) => {
    const { innerWidth, innerHeight } = window;
    await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 812);
    function Log() {
      const [saved, setSaved] = useState<GameDirection>({
        revision: 7,
        current: design.pitch,
        quest: { phase: "Tuning", objective: "Compare both paths at the first fork", done: false },
        ideas: [
          { text: "Show the places gained on each shortcut", source: "chat" },
          {
            text: "Give each obstacle a different shape so players can spot it in the rain",
            source: "creator",
          },
        ],
      });
      return (
        <div className="mx-auto grid max-w-2xl gap-3 p-4">
          <CurrentQuest
            saved={saved}
            canEdit
            disabled={false}
            fromChat={vi.fn()}
            save={vi.fn()}
            close={vi.fn()}
            show={vi.fn()}
            saveIdeas={async (ideas, completed) => {
              const edit = reviseDirection(
                { gameDirection: saved },
                saved.revision,
                saved.current,
                undefined,
                undefined,
                {
                  ideas,
                  ...(completed ? { completedIdeas: [completed] } : {}),
                },
              );
              if (!edit?.gameDirection) return false;
              setSaved(edit.gameDirection);
              return true;
            }}
          />
        </div>
      );
    }
    await using screen = await render(
      <GameContext value={{ game, threadRef: null, onDraft: () => true }}>
        <Log />
      </GameContext>,
    );
    await button("Mark idea 1 complete").click();
    await expect.element(screen.getByText("1/6")).toBeVisible();
    await screen.getByText(/Earlier ideas/).click();
    await expect.element(screen.getByText("Show the places gained on each shortcut")).toBeVisible();
    await expect.element(screen.getByText("Compare both paths at the first fork")).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await button("Reopen").click();
    await expect.element(screen.getByText("2/6")).toBeVisible();
    await expect.element(screen.getByText("From chat")).toBeVisible();
    await expect.element(screen.getByText(/Earlier ideas/)).not.toBeInTheDocument();
  },
);

it.each([1320, 375])(
  "parks ideas and only removes a cooked one after drafting succeeds at %i px",
  async (width) => {
    const { innerWidth, innerHeight } = window;
    await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 812);
    const close = vi.fn();
    const onDraft = vi.fn(() => true).mockReturnValueOnce(false);
    const save = vi.fn();
    function Log() {
      const [ideas, change] = useState<readonly GameIdea[]>([
        { text: "Make it rain", source: "chat" },
      ]);
      return (
        <ParkedIdeas
          ideas={ideas}
          canEdit
          disabled={false}
          close={close}
          saveIdeas={async (next) => {
            save(next);
            change(next);
            return true;
          }}
        />
      );
    }
    await using screen = await render(
      <GameContext value={{ game, onDraft, threadRef: null }}>
        <Log />
      </GameContext>,
    );
    await button("Park idea").click();
    const field = screen.getByRole("textbox", { name: "New idea" });
    await field.fill("make it    rain");
    await expect.element(button("Save idea")).toBeDisabled();
    await field.fill("Catch falling apples");
    await button("Save idea").click();
    expect(save).toHaveBeenLastCalledWith([
      { text: "Make it rain", source: "chat" },
      { text: "Catch falling apples", source: "creator" },
    ]);
    await button("Cook this").first().click();
    await expect.element(screen.getByText(/message box is busy/)).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await button("Dismiss notice").click();
    await expect.element(screen.getByText(/message box is busy/)).not.toBeInTheDocument();
    await expect.element(screen.getByText("Make it rain")).toBeVisible();
    expect(save).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
    await button("Cook this").first().click();
    expect(onDraft).toHaveBeenCalledWith(expect.stringContaining("Make it rain"));
    await expect.element(screen.getByText("Make it rain")).not.toBeInTheDocument();
    expect(save).toHaveBeenLastCalledWith([{ text: "Catch falling apples", source: "creator" }]);
    expect(close).toHaveBeenCalledOnce();
  },
);

it("shows only verified images and play links and restores the exact snapshot", async () => {
  const image = "art/poster.png",
    version = "playable-first-ABC123/index.html";
  const item = { revision: 2, current: "Our first loop", image, version };
  const saved: GameDirection = {
    revision: 3,
    current: "Our new version",
    history: [
      item,
      { revision: 1, current: "Moved on", image: "art/gone.png", version: "mockup.html" },
    ],
  };
  const play = vi.fn(),
    restore = vi.fn();
  const thumbnail = vi.fn((path: string) => <span>{path}</span>);
  await using screen = await render(
    <QuestHistory
      saved={saved}
      disabled={false}
      restore={restore}
      media={{ verified: [image, version], play, thumbnail }}
    />,
  );
  await expect.element(screen.getByText(image)).toBeVisible();
  await expect.element(screen.getByText("art/gone.png")).not.toBeInTheDocument();
  await button("Play").click();
  expect(play).toHaveBeenCalledExactlyOnceWith(version);
  expect(restore).not.toHaveBeenCalled();
  await button("Restore").first().click();
  expect(restore).toHaveBeenCalledExactlyOnceWith(item);
});

it("constructs local previews solely from a verified viewer port and two safe library slugs", () => {
  expect(libraryPreview(9441, "harvest/level-2")).toBe(
    "http://127.0.0.1:9441/pic/harvest/screens/level-2.preview.png",
  );
  for (const id of [
    "link",
    "https://example.org/a",
    "foo/..",
    "../../../path",
    "test/one?x",
    "test/foo.png",
    "x/%2e%2e",
  ])
    expect(libraryPreview(9441, id)).toBeNull();
  expect(libraryPreview(undefined, "harvest/level-2")).toBeNull();
});

it.each([1320, 375])(
  "a sandbox cannot make a pick, and only a saved choice reaches the crew at %i px",
  async (width) => {
    const { innerWidth, innerHeight } = window;
    await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 900);
    const round: GameRound = {
      id: "valley",
      question: "Where should the armies meet?",
      references: ["Wind over the valley", "The river crossing"],
      images: [
        {
          id: "art",
          kind: "concept",
          path: "art/concept.png",
          optionId: "bridge",
          label: "The bridge at dawn",
        },
        {
          id: "cut",
          kind: "capture",
          path: "captures/main/bridge.png",
          optionId: "bridge",
          label: "Bridge encounter",
        },
        {
          id: "missing",
          kind: "concept",
          path: "art/missing.png",
          optionId: "ford",
          label: "Unverified image",
        },
      ],
      options: [
        {
          id: "bridge",
          label: "Hold the bridge",
          state: "Chosen",
          play: "Hold one crossing against a rush.",
          risk: "The route could feel cramped.",
          reason: "The first fight is easy to read.",
          sketch:
            "M10 47H35Q80 6 125 47H150M40 51Q80 12 120 51 M40 51V72M120 51V72M6 69Q65 64 150 70 M5 74Q86 80 156 71",
        },
        {
          id: "camp",
          label: "Clear the camps",
          state: "Rejected",
          play: "Win a series of small encounters.",
          risk: "Repetition breaks the pace.",
          reason: "Clearing camps is boring.",
          sketch:
            "M15 66L39 25L63 66ZM30 66L39 50L48 66ZM79 51L99 17L119 51ZM101 68L119 37L137 68Z",
        },
        {
          id: "ford",
          label: "Bluff at the ford",
          state: "Idea",
          play: "Split the charge across two lanes.",
          risk: "Players could miss the second lane.",
          sketch:
            "M10 50H36Q50 50 67 30L82 23L100 24M36 50Q63 85 100 66M89 15L101 24L91 32M86 62L101 66L97 78M115 3Q93 36 120 53Q135 70 113 87 M124 3Q101 37 128 53Q143 70 122 87",
        },
      ],
    };
    const initial: GameDirection = {
      current: "Hold the valley",
      revision: 2,
      storyboard: {
        html: "<main>Version one</main>",
        images: [".glitchless-art/v1/captures/bridge.png"],
      },
      rounds: [
        round,
        {
          ...round,
          id: "path",
          question: "Should the stream be passable?",
          options: round.options.map((option) => ({ ...option, label: "Earlier " + option.label })),
        },
        {
          ...round,
          id: "brute",
          question: "How can players spot the shield?",
          images: [],
          options: round.options.map((option) => ({
            ...option,
            label: option.id === "bridge" ? "The Walking Door" : option.label,
            version: "playable-version-3-rival-Qwert1/index.html",
          })),
        },
      ],
    };
    const edit = vi.fn();
    const send = vi.fn(async () => {});
    const preview = vi.fn((_path: string, label: string) => <span>{label}</span>);
    const context = { game, threadRef: null, onSendFeedback: send };
    function RecordView({ allowed }: { allowed: boolean }) {
      const [saved, setSaved] = useState(initial);
      return (
        <>
          <GameDesignPage
            visuals={[]}
            environmentId={game.environmentId}
            threadId={null}
            cwd={game.workspaceRoot}
            revision={null}
            expanded={false}
            verified={[]}
            page={{
              images: [],
              html: '<button>Choose this</button><script>parent.parent.postMessage({type:"choose",roundId:"valley",optionId:"ford"},"*")</script>',
            }}
          />
          <RoundArchive
            saved={saved}
            cwd={game.workspaceRoot}
            revision={null}
            context={context}
            busy={false}
            edit={async (action) => {
              edit(action);
              const next = historianEdit(
                { gameDirection: saved },
                saved.revision,
                action,
              )?.gameDirection;
              if (!allowed || !next) return false;
              setSaved(next);
              return true;
            }}
            verified={["art/concept.png", "captures/main/bridge.png"]}
            thumbnail={preview}
          />
        </>
      );
    }
    await using screen = await render(<RecordView allowed={false} />);
    const archive = page.getByRole("region", { name: "Design rounds" });
    await expect.element(archive.getByText("The bridge at dawn")).toBeVisible();
    await expect.element(archive.getByText("Bridge encounter")).toBeVisible();
    await expect.element(archive.getByText("Clearing camps is boring.")).toBeVisible();
    expect(preview).not.toHaveBeenCalledWith("art/missing.png", expect.anything());
    expect(archive.element().scrollWidth).toBeLessThanOrEqual(archive.element().clientWidth + 1);
    const old = button(/Should the stream be passable/);
    await expect.element(old).toHaveAttribute("aria-expanded", "false");
    await expect.element(archive.getByText("Earlier Clear the camps")).not.toBeInTheDocument();
    await button(/Inspect Bluff at the ford/).click();
    await expect.element(archive.getByText("No capture yet")).toBeVisible();
    expect(edit).not.toHaveBeenCalled();
    const pick = button(/Choose this · Bluff/);
    await pick.click();
    expect(edit).toHaveBeenCalledExactlyOnceWith({
      type: "choose",
      roundId: "valley",
      optionId: "ford",
    });
    expect(send).not.toHaveBeenCalled();
    await screen.rerender(<RecordView allowed />);
    await pick.click();
    await expect.element(pick).not.toBeInTheDocument();
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("option ford in design round valley"),
    );
    expect(send.mock.calls.flat().join("")).not.toContain("Bluff at the ford");
    await old.click();
    await expect.element(archive.getByText("Earlier Clear the camps")).toBeVisible();
    await expect
      .element(archive.getByText("Clear the camps", { exact: true }))
      .not.toBeInTheDocument();
    await expect.element(archive.getByText("The Walking Door")).not.toBeInTheDocument();
    await archive.getByText(/Earlier versions/).click();
    const other = button(/Version 3.*spot the shield/);
    await expect.element(other).toHaveAttribute("aria-expanded", "false");
    await other.click();
    await expect
      .element(archive.getByText("The Walking Door", { exact: true }).first())
      .toBeVisible();
    await expect.element(button(/Choose this · Bluff/)).not.toBeInTheDocument();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  },
);
