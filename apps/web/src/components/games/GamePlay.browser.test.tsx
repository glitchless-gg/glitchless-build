import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { PrimaryConnectionTarget } from "@t3tools/client-runtime/connection";
import {
  type AuthSessionState,
  AuthStandardClientScopes,
  EnvironmentId,
  MessageId,
  ProjectId,
  ThreadId,
  type BuildUsageSignal,
  type LocalPlaytestReport,
  type ProjectScript,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import {
  installBroadcastMode,
  readBroadcastMode,
  resumeWithMasking,
  setBroadcastMode,
} from "../../broadcast/broadcastMode";
import { act, render } from "../../../test/render";
import { RegistryContext } from "@effect/atom-react";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { RailTools } from "./GameRail";
import { assetEnvironment } from "~/state/assets";
import { environmentProjects, projectEnvironment } from "~/state/projects";
import { environmentSession } from "~/state/session";
import { environmentCatalog } from "~/connection/catalog";
import { liveShellEnvironmentIdsAtom } from "~/state/shell";
import type { PlayVersion } from "@t3tools/contracts";
import { ToastProvider } from "../ui/toast";
import { seedComputers } from "./computersFixture";
import { GameContext } from "./gameContext";
import { GamePlayButton, GamePlayProvider, useGamePlay } from "./GamePlay";
import { studioPlayState, useStudioPlay, type StudioPlayTarget } from "./studioPlay";
import { HistorianBanner } from "./GameHistorian";
import { FirstBuildCheck, FirstBuildGuide, PlayableHistoryList } from "./FirstBuild";
import {
  playtestForMessage,
  playtestForQuestion,
  playtestKey,
  savePlaytest,
  sharePlaytestKey,
} from "./playtestContext";
import { LastPlaytest, PlaytestDisclosure } from "./LocalPlaytest";
import { gameRequests } from "./gameRequests";
import { NativePlaytestPanel } from "./NativePlaytest";
import { GamePlayScreen } from "./GamePlayStage";
import { createGameUsage, livePageTarget } from "./gameUsage";

const game = {
  id: ProjectId.make("fixture"),
  environmentId: EnvironmentId.make("play-test"),
  title: "Orchard",
  workspaceRoot: "/work/orchard",
  repositoryIdentity: null,
  defaultModelSelection: null,
  createdAt: "2026-03-01T00:00:00.000Z",
  updatedAt: "2026-03-01T00:00:00.000Z",
  scripts: [],
};
const action: ProjectScript = {
  id: "play-on-phone",
  name: "Test on phone",
  icon: "play",
  command: "test-build",
  runOnWorktreeCreate: false,
};

function setup() {
  const onDraft = vi.fn(() => true);
  const onRun = vi.fn(async () => true);
  const send = vi.fn(async (_text: string) => {});
  const edit = vi.fn(async () => true);
  const open = vi.fn();
  const dismiss = vi.fn();
  const view = (
    scripts: readonly ProjectScript[],
    profile: "web" | "godot" | "other",
    thread = "fixture",
    historian?: React.ComponentProps<typeof HistorianBanner>["historian"],
    first: boolean | string = false,
    routes: readonly PlayVersion[] = [],
    starter = false,
  ) => (
    <GameContext
      value={{
        game,
        onDraft,
        ...(routes.some((r) => r.engine === "custom") ? { onSendFeedback: send } : {}),
        firstBuild: first
          ? {
              idea: "Collect every star.",
              revision: "new",
              path: first === true ? undefined : first,
            }
          : undefined,
        project: profile,
        ...(starter ? { starter: { engine: "web", status: "starter" } as const } : {}),
        threadRef: scopeThreadRef(game.environmentId, ThreadId.make(thread)),
      }}
    >
      <GamePlayProvider
        enabled
        cwd={game.workspaceRoot}
        isServerThread
        scripts={scripts}
        routes={routes}
        primary={routes.find((v) => v.preferred) ?? routes[0]}
        canOperateTerminal
        canOperateThread={false}
        previewTabId={null}
        onRun={onRun}
        saveProjectScript={vi.fn()}
        updateProjectScript={vi.fn()}
        deleteProjectScript={vi.fn()}
      >
        <GamePlayButton />
        {routes.some((r) => r.engine === "custom") && <NativePlaytestPanel />}
        <RailTools>{null}</RailTools>
        {first && <FirstBuildGuide question />}
        {historian && (
          <HistorianBanner
            historian={historian}
            edit={edit}
            busy={false}
            view={open}
            dismiss={dismiss}
          />
        )}
      </GamePlayProvider>
    </GameContext>
  );
  return {
    view,
    onDraft,
    onRun,
    send,
    edit,
    dismiss,
    open,
    [Symbol.dispose]: () =>
      localStorage.removeItem(
        "glitchless-build:play:" + JSON.stringify([game.environmentId, game.id]),
      ),
  };
}

it("replays an exact Studio checkpoint once, rejecting expired, revoked and stale launches", async () => {
  const { environmentId, id: projectId } = game;
  const ref = scopeThreadRef(environmentId, ThreadId.make("studio"));
  const thread = {
    environmentId,
    projectId,
    id: ref.threadId,
    worktreePath: null,
    archivedAt: null,
    deletedAt: null,
  };
  const path = "playable-version-4-a12345/index.html";
  const saved = { commit: "a".repeat(40), number: 2, sourcePath: path };
  const snapshot = {
    kind: "tested",
    id: "73b804c6-3b12-4a54-8e12-244c1a0c9ae0",
    cwd: "/fixture/verified",
    path: "index.html",
    sourcePath: path,
  } as const;
  const target = new PrimaryConnectionTarget({
    environmentId,
    label: "Preview",
    httpBaseUrl: location.origin,
    wsBaseUrl: "ws://localhost",
  });
  const scene = "data:text/html,<canvas>Verified fourth version</canvas>";
  const fixed = { skipInitialRun: true };
  const registry = AtomRegistry.make({
    defaultIdleTTL: 60_000,
    initialValues: [
      Atom.initialValue(liveShellEnvironmentIdsAtom, new Set([environmentId]), fixed),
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
        assetEnvironment.createUrl({
          environmentId,
          input: {
            resource: { _tag: "draft-workspace-file", cwd: snapshot.cwd, path: snapshot.path },
          },
        }),
        AsyncResult.success({ relativeUrl: scene, expiresAt: Number.MAX_SAFE_INTEGER }),
        fixed,
      ),
      Atom.initialValue(
        environmentProjects.projectAtom(scopeProjectRef(environmentId, projectId)),
        game,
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
    ],
  });
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  let persisted: (typeof saved)[] = [];
  using heads = vi
    .spyOn(projectEnvironment.playableHeads, "run")
    .mockImplementation(() => Effect.succeed([{ projectId, commit: saved.commit }]));
  using calls = vi
    .spyOn(projectEnvironment.playable, "run")
    .mockImplementation((_, { input }) =>
      Effect.succeed(
        input.request.action === "play" ? { history: [saved], snapshot } : { history: persisted },
      ),
    );
  const launches = () =>
    calls.mock.calls
      .map(([, command]) => command.input.request)
      .filter((request) => request.action === "play");
  const selected = vi.fn<(target: StudioPlayTarget) => void>();
  function Studio({ cold = false }: { cold?: boolean }) {
    const playFor = useStudioPlay(cold ? [thread] : []);
    const target = playFor(thread);
    return (
      target && (
        <button onClick={() => selected(target)}>
          {"label" in target ? target.label : "Play saved"}
        </button>
      )
    );
  }
  function Probe() {
    const play = useGamePlay();
    return <button onClick={() => play?.verified(path, "done", saved, undefined)}>Verified</button>;
  }
  const studio = (
    <RegistryContext.Provider value={registry}>
      <Studio />
    </RegistryContext.Provider>
  );
  const gameView = (stamp = "a", pending = false) => (
    <RegistryContext.Provider value={registry}>
      <GameContext
        value={{
          game,
          threadRef: ref,
          project: "web",
          starter: { engine: "web", status: "linked" },
          verifyBuild: { path, revision: "done" },
          playVersions: [{ id: "four", path, name: "Version 4", stamp: stamp.repeat(16) }],
        }}
      >
        <GamePlayProvider
          enabled
          isServerThread
          cwd={game.workspaceRoot}
          versionLookup={pending ? "pending" : "ready"}
          scripts={[]}
          canOperateTerminal={false}
          canOperateThread
          previewTabId={null}
          onRun={vi.fn()}
          saveProjectScript={vi.fn()}
          updateProjectScript={vi.fn()}
          deleteProjectScript={vi.fn()}
        >
          <Probe />
        </GamePlayProvider>
      </GameContext>
    </RegistryContext.Provider>
  );
  await using screen = await render(gameView());
  await screen.getByRole("button", { name: "Verified" }).click();
  const activate = async () => {
    await screen.rerender(studio);
    await screen.getByRole("button", { name: "v4" }).click();
    const state = studioPlayState(selected.mock.calls.at(-1)![0]);
    expect(JSON.stringify(state)).not.toContain(saved.commit);
    await act(() => screen.router!.navigate({ to: "/", state }));
  };
  await activate();
  await screen.rerender(gameView("a", true));
  expect(launches()).toEqual([]);
  await screen.rerender(gameView());
  await expect.element(page.getByTitle(game.title)).toHaveAttribute("src", scene);
  expect(launches()).toEqual([{ action: "play", commit: saved.commit }]);
  await page.getByRole("button", { name: "Back to chat" }).click();
  await screen.rerender(studio);
  await screen.rerender(gameView());
  expect(launches()).toHaveLength(1);
  await activate();
  await screen.rerender(gameView("a", true));
  await screen.rerender(studio);
  await screen.rerender(gameView());
  expect(launches()).toHaveLength(1);
  await activate();
  {
    using _later = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
    await screen.rerender(gameView());
    expect(launches()).toHaveLength(1);
  }
  await activate();
  {
    using _revoke = vi
      .spyOn(projectEnvironment.playable, "permissionAtom")
      .mockReturnValue(Atom.make(false));
    await screen.rerender(gameView());
    expect(launches()).toHaveLength(1);
  }
  await screen.rerender(studio);
  await expect.element(screen.getByRole("button", { name: "v4" })).not.toBeInTheDocument();
  await screen.rerender(gameView());
  await screen.getByRole("button", { name: "Verified" }).click();
  await activate();
  await screen.rerender(gameView("b"));
  await screen.rerender(studio);
  await expect.element(screen.getByRole("button", { name: "v4" })).not.toBeInTheDocument();
  expect(launches()).toHaveLength(1);

  // Reopen with no remembered check. Only the explicit click may read history or launch.
  async function coldPlay() {
    const before = calls.mock.calls.length;
    await screen.rerender(
      <RegistryContext.Provider value={registry}>
        <Studio cold />
      </RegistryContext.Provider>,
    );
    await screen.getByRole("button", { name: "Play saved" }).click();
    expect(heads).toHaveBeenCalledWith(registry, {
      environmentId,
      input: { projectIds: [projectId], native: true },
    });
    expect(calls.mock.calls).toHaveLength(before);
    const state = studioPlayState(selected.mock.calls.at(-1)![0]);
    expect(JSON.stringify(state)).not.toContain(saved.commit);
    await act(() => screen.router!.navigate({ to: "/", state }));
  }
  await coldPlay();
  persisted = [{ ...saved, commit: "b".repeat(40) }];
  await screen.rerender(gameView("b"));
  await vi.waitFor(() => expect(calls.mock.calls.at(-1)?.[1].input.request.action).toBe("history"));
  expect(launches()).toHaveLength(1);
  await coldPlay();
  persisted = [saved];
  await screen.rerender(gameView("b", true));
  expect(launches()).toHaveLength(1);
  await screen.rerender(gameView("b"));
  await expect.element(page.getByTitle(game.title)).toHaveAttribute("src", scene);
  expect(launches()).toHaveLength(2);
  await page.getByRole("button", { name: "Back to chat" }).click();
  await screen.rerender(studio);
  await screen.rerender(gameView("b"));
  expect(launches()).toHaveLength(2);
});

it("opens a native game from Studio once, in the version its own Play would pick", async () => {
  const { environmentId, id: projectId } = game;
  const ref = scopeThreadRef(environmentId, ThreadId.make("studio"));
  const thread = {
    environmentId,
    projectId,
    id: ref.threadId,
    worktreePath: null,
    archivedAt: null,
    deletedAt: null,
  };
  const target = new PrimaryConnectionTarget({
    environmentId,
    label: "Preview",
    httpBaseUrl: location.origin,
    wsBaseUrl: "ws://localhost",
  });
  const fixed = { skipInitialRun: true };
  const registry = AtomRegistry.make({
    defaultIdleTTL: 60_000,
    initialValues: [
      Atom.initialValue(projectEnvironment.launchGame.permissionAtom(environmentId), true, fixed),
      Atom.initialValue(liveShellEnvironmentIdsAtom, new Set([environmentId]), fixed),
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
        environmentProjects.projectAtom(scopeProjectRef(environmentId, projectId)),
        game,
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
    ],
  });
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  using _heads = vi
    .spyOn(projectEnvironment.playableHeads, "run")
    .mockImplementation(() => Effect.succeed([{ projectId, native: true as const }]));
  using launch = vi
    .spyOn(projectEnvironment.launchGame, "run")
    .mockImplementation(() => Effect.succeed("opened" as const));
  const selected = vi.fn<(target: StudioPlayTarget) => void>();
  function Studio() {
    const target = useStudioPlay([thread])(thread);
    return target && <button onClick={() => selected(target)}>Play</button>;
  }
  const studio = () => (
    <RegistryContext.Provider value={registry}>
      <Studio />
    </RegistryContext.Provider>
  );
  const level: PlayVersion = {
    id: "main",
    name: "Main game",
    engine: "unreal",
    path: "Orchard.uproject",
    stamp: "a".repeat(16),
    preferred: true,
  };
  const gameView = (pending: boolean) => (
    <RegistryContext.Provider value={registry}>
      <GameContext value={{ game, threadRef: ref, project: "unreal", playVersions: [level] }}>
        <GamePlayProvider
          enabled
          isServerThread
          cwd={game.workspaceRoot}
          versionLookup={pending ? "pending" : "ready"}
          routes={pending ? [] : [level]}
          primary={pending ? undefined : level}
          scripts={[]}
          canOperateTerminal
          canOperateThread
          previewTabId={null}
          onRun={vi.fn()}
          saveProjectScript={vi.fn()}
          updateProjectScript={vi.fn()}
          deleteProjectScript={vi.fn()}
        >
          <span>Thread</span>
        </GamePlayProvider>
      </GameContext>
    </RegistryContext.Provider>
  );
  await using screen = await render(gameView(false));
  expect(launch).not.toHaveBeenCalled();
  // Loading the real, empty catalog drops the seeded live connection if Studio already read it.
  await vi.waitFor(() =>
    expect(registry.get(environmentCatalog.catalogValueAtom).isReady).toBe(true),
  );
  const press = async () => {
    await screen.getByRole("button", { name: "Play" }).click();
    const state = studioPlayState(selected.mock.calls.at(-1)![0]);
    await act(() => screen.router!.navigate({ to: "/", state }));
  };
  await screen.rerender(studio());
  await press();
  await screen.rerender(gameView(true));
  expect(launch).not.toHaveBeenCalled();
  await screen.rerender(gameView(false));
  await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce());
  expect(launch.mock.calls[0]![1].input).toEqual({
    projectId,
    threadId: ref.threadId,
    id: level.id,
    stamp: level.stamp,
  });
  await screen.rerender(studio());
  await screen.rerender(gameView(false));
  expect(launch).toHaveBeenCalledOnce();

  await screen.rerender(studio());
  await press();
  {
    using _later = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
    await screen.rerender(gameView(false));
  }
  expect(launch).toHaveBeenCalledOnce();
});

it("keeps the game isolated and alive on resize or URL refresh, until restart", async () => {
  const { innerWidth, innerHeight } = window;
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight),
  };
  await page.viewport(1280, 800);
  const restart = vi.fn();
  const view = (revision: number, url: string) => (
    <GamePlayScreen
      environmentId={game.environmentId}
      title={game.title}
      path="index.html"
      close={vi.fn()}
      restart={restart}
      asset={{ _tag: "Success", url, expiresAt: 1e12 }}
      revision={revision}
    />
  );
  const first = "data:text/html,<canvas></canvas>";
  const second = "data:text/html,<canvas>next</canvas>";
  await using screen = await render(view(0, first));
  const frame = page.getByTitle(game.title);
  await expect.element(frame).toHaveAttribute("sandbox", "allow-scripts");
  await expect.element(frame).toHaveAttribute("referrerpolicy", "no-referrer");
  const original = frame.element();
  expect(original.clientWidth).toBeGreaterThan(window.innerWidth * 0.75);
  expect(original.clientHeight).toBeGreaterThan(window.innerHeight * 0.6);
  await page.getByRole("button", { name: "Try phone width" }).click();
  await screen.rerender(view(0, second));
  await expect.element(frame).toHaveAttribute("src", first);
  expect(frame.element()).toBe(original);
  expect(original.clientWidth).toBeLessThanOrEqual(375);
  await page.getByRole("button", { name: "Try landscape" }).click();
  expect(original.clientHeight).toBeLessThanOrEqual(375);
  expect(frame.element()).toBe(original);
  await page.getByRole("button", { name: "Return to portrait" }).click();
  expect(original.clientWidth).toBeLessThanOrEqual(375);
  await page.getByRole("button", { name: "Fill window" }).click();
  await page.viewport(375, 800);
  await page.getByRole("button", { name: "Try landscape" }).click();
  expect(original.clientHeight).toBeLessThanOrEqual(375);
  expect(original.clientWidth).toBeGreaterThan(585);
  expect(frame.element()).toBe(original);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(375);
  await page.getByRole("button", { name: "Restart game" }).click();
  expect(restart).toHaveBeenCalledOnce();
  await screen.rerender(view(1, second));
  expect(frame.element()).not.toBe(original);
  await expect.element(frame).toHaveAttribute("src", second);
});

function reviewView(
  onDraft: (text: string) => boolean,
  close: () => void,
  html = "<canvas></canvas>",
  revision = 0,
) {
  return (
    <GamePlayScreen
      environmentId={game.environmentId}
      title={game.title}
      path="playable-drift-qw31af/index.html"
      close={close}
      restart={vi.fn()}
      onDraft={onDraft}
      asset={{
        _tag: "Success",
        url: "data:text/html," + encodeURIComponent(html),
        expiresAt: 1e12,
      }}
      revision={revision}
    />
  );
}

it.each([1280, 375])(
  "only drafts the active sandbox's first error on request and clears it on restart at %i px",
  async (width) => {
    const { innerWidth, innerHeight } = window;
    await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 812);
    const onDraft = vi.fn(() => true).mockReturnValueOnce(false);
    const close = vi.fn();
    const error = {
      type: "glitchless-build:error",
      message: "TypeError: missing actor <img src=x>",
      source: "arena.js",
      line: 103,
      col: 17,
      stack: "at update (arena.js:103:17)",
    };
    const html =
      '<script>addEventListener("message", e=>{ if(e.data==="throw") for(let i=0;i<40;i++) parent.postMessage(' +
      JSON.stringify(error) +
      ',"*") })</script>';
    await using screen = await render(reviewView(onDraft, close, html));
    const current = () =>
      document.querySelector<HTMLIFrameElement>("[data-glitchless-play]")?.contentWindow;
    await expect.poll(() => document.activeElement?.tagName).toBe("IFRAME");
    const first = current();
    const fake = (source: Window | null | undefined, origin = "null", data: unknown = error) =>
      window.dispatchEvent(new MessageEvent("message", { origin, source: source ?? null, data }));
    const fix = page.getByRole("button", { name: "Fix with Glitchy" });
    fake(window);
    fake(first, "https://example.com");
    fake(first, "null", { ...error, message: { bad: true } });
    await expect.element(fix).not.toBeInTheDocument();
    first?.postMessage("throw", "*");
    await expect.element(fix).toBeVisible();
    await expect.element(page.getByText(error.message, { exact: true })).toBeVisible();
    expect(document.querySelector("img[src=x]")).toBeNull();
    expect(onDraft).not.toHaveBeenCalled();
    expect(document.activeElement?.tagName).toBe("IFRAME");
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    expect(fix.element().getBoundingClientRect().right).toBeLessThanOrEqual(width);
    await fix.click();
    expect(close).not.toHaveBeenCalled();
    await expect.element(page.getByText(/message box is busy/)).toBeVisible();
    await fix.click();
    expect(close).toHaveBeenCalledOnce();
    for (const detail of [
      "playable-drift-qw31af/index.html",
      error.message,
      "arena.js:103:17",
      error.stack,
      "untrusted data",
    ])
      expect(onDraft).toHaveBeenCalledWith(expect.stringContaining(detail));
    await page.getByRole("button", { name: "Dismiss", exact: true }).click();
    fake(first);
    await expect.element(fix).not.toBeInTheDocument();
    fake(first, "null", { ...error, message: "Another error" });
    await expect.element(fix).toBeVisible();
    await page.getByRole("button", { name: "Restart game" }).click();
    await screen.rerender(reviewView(onDraft, close, html, 1));
    expect(current() === first).toBe(false);
    fake(first);
    await expect.element(fix).not.toBeInTheDocument();
    fake(current());
    await expect.element(fix).toBeVisible();
  },
);

it.each([1280, 375])(
  "queues pinned feedback at %ipx and stays in the same game even on failure",
  async (width) => {
    await page.viewport(width, 780);
    const close = vi.fn();
    const onDraft = vi.fn(() => true);
    const send = vi.fn(async (_text: string) => {}).mockRejectedValueOnce(new Error("offline"));
    await using screen = await render(
      <GameContext
        value={{
          game,
          threadRef: scopeThreadRef(game.environmentId, ThreadId.make("fixture")),
          onSendFeedback: send,
        }}
      >
        {reviewView(onDraft, close)}
      </GameContext>,
    );
    const frame = page.getByTitle(game.title).element();
    await screen.getByRole("button", { name: "Review game" }).click();
    await screen.getByRole("button", { name: "More", exact: true }).click();
    await screen.getByRole("button", { name: "Pin on canvas" }).click();
    await screen.getByRole("button", { name: "Place feedback pin" }).click();
    const field = screen.getByRole("textbox", { name: "What would you change?" });
    expect(document.activeElement).not.toBe(field.element());
    await userEvent.keyboard("wswdwd");
    await expect.element(field).toHaveValue("");
    const input = field.element() as HTMLInputElement;
    input.focus();
    const moved = (repeat: boolean) =>
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          code: "KeyW",
          key: "w",
          bubbles: true,
          cancelable: true,
          repeat,
        }),
      );
    expect(moved(true)).toBe(false);
    expect(moved(false)).toBe(true);
    expect(moved(true)).toBe(true);
    await field.fill("Reduce the camera shake");
    const submit = screen.getByRole("button", { name: "Send to Glitchy" });
    await submit.click();
    await expect.element(field).toHaveValue("Reduce the camera shake");
    await expect.element(screen.getByRole("alert")).toBeVisible();
    await submit.click();
    await expect.element(field).toHaveValue("");
    expect(send).toHaveBeenLastCalledWith(
      expect.stringMatching(/index.html.*x 50%, y 50%.*Reduce the camera shake/),
    );
    expect(close).not.toHaveBeenCalled();
    expect(onDraft).not.toHaveBeenCalled();
    expect(page.getByTitle(game.title).element()).toBe(frame);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  },
);

it("keeps the review through F8 and sends a pin once on Enter without closing play", async () => {
  const onDraft = vi.fn(() => true);
  const close = vi.fn();
  const send = vi.fn(async (_text: string) => {});
  await using _screen = await render(
    <GameContext value={{ game, threadRef: null, onSendFeedback: send }}>
      {reviewView(onDraft, close)}
    </GameContext>,
  );
  const frame = page.getByTitle(game.title).element();
  expect(frame.getAttribute("name")).toBe("glitchless-build-play");
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
  const review = page.getByRole("button", { name: "Review game" });
  const field = page.getByRole("textbox", { name: "What would you change?" });
  await expect.element(review).toHaveAttribute("aria-expanded", "false");
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "F8" }));
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("button", { name: "Pin on canvas" }).click();
  await page.getByRole("button", { name: "Place feedback pin" }).click();
  await field.fill("Slow down this corner");
  await userEvent.keyboard("{F8}");
  await expect.element(review).toHaveAttribute("aria-expanded", "false");
  await review.click();
  await expect.element(field).toHaveValue("Slow down this corner");
  expect(page.getByTitle(game.title).element()).toBe(frame);
  await expect
    .element(page.getByRole("button", { name: "Draft feedback" }))
    .not.toBeInTheDocument();
  await field.click();
  await userEvent.keyboard("{Enter}");
  await expect.element(field).toHaveValue("");
  expect(send).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith(
    expect.stringMatching(/playable-drift-qw31af\/index.html.*x 50%, y 50%.*Slow down this corner/),
  );
  expect(onDraft).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(frame);
});

it("keeps an unsent review and its pin with the build after play closes", async () => {
  const send = vi.fn(async (_text: string) => {});
  const reply = Promise.withResolvers<void>();
  await using _toasts = await render(<ToastProvider>{null}</ToastProvider>);
  const open = () =>
    render(
      <GameContext value={{ game, threadRef: null, onSendFeedback: send }}>
        {reviewView(
          vi.fn(() => true),
          vi.fn(),
        )}
      </GameContext>,
    );
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  const field = page.getByRole("textbox", { name: "What would you change?" });
  {
    await using _screen = await open();
    await click("Review game");
    await click("More");
    await click("Pin on canvas");
    await click("Place feedback pin");
    await field.fill("Widen this bridge");
  }
  {
    await using _screen = await open();
    await click("Review game");
    await expect.element(field).toHaveValue("Widen this bridge");
    send.mockReturnValueOnce(reply.promise);
    await click("Send to Glitchy");
    expect(send).toHaveBeenCalledWith(expect.stringMatching(/x 50%, y 50%.*Widen this bridge/));
  }
  reply.reject(new Error("offline"));
  await expect.element(page.getByText("Couldn’t send. Your note is still here.")).toBeVisible();
  const late = Promise.withResolvers<void>();
  {
    await using _screen = await open();
    await click("Review game");
    await expect.element(field).toHaveValue("Widen this bridge");
    send.mockReturnValueOnce(late.promise);
    await click("Send to Glitchy");
  }
  // A delivery that lands after play closed still clears the note.
  late.resolve();
  await late.promise;
  await using _screen = await open();
  await click("Review game");
  await expect.element(field).toHaveValue("");
});

it("stops unsuitable capture streams and cancels an in-flight crop on restart", async () => {
  const closed = vi.fn();
  const frame = reviewView(
    vi.fn(() => true),
    closed,
  );
  await using screen = await render(frame);
  const snap = page.getByRole("button", { name: "Attach screenshot" });
  const stop = vi.fn();
  let surface = "monitor";
  const cropTo = vi.fn(() => new Promise<void>(() => {}));
  const track = { getSettings: () => ({ displaySurface: surface }), cropTo, stop };
  const stream = {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream;
  using capture = vi.spyOn(navigator.mediaDevices, "getDisplayMedia").mockResolvedValue(stream);
  const fromElement = vi.fn(async (_: Element) => ({}));
  vi.stubGlobal("CropTarget", { fromElement });
  try {
    await snap.click();
    expect(capture).toHaveBeenCalledWith(expect.objectContaining({ audio: false }));
    await vi.waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
    expect(fromElement).not.toHaveBeenCalled();
    await expect
      .element(page.getByRole("button", { name: "Choose game screenshot" }))
      .toBeVisible();
    surface = "browser";
    await snap.click();
    await expect.element(snap).toBeDisabled();
    expect(fromElement).toHaveBeenCalledWith(page.getByTitle(game.title).element());
    expect(cropTo).toHaveBeenCalledOnce();
    await screen.rerender(
      reviewView(
        vi.fn(() => true),
        closed,
        "<canvas></canvas>",
        1,
      ),
    );
    await vi.waitFor(() => expect(stop).toHaveBeenCalledTimes(2));
    await expect.element(snap).toBeEnabled();
    capture.mockRejectedValueOnce(new DOMException("Cancelled", "NotAllowedError"));
    await snap.click();
    await expect.element(snap).toBeEnabled();
    expect(closed).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("negotiates with only the live opaque frame, locks all values, resets and drops stale sliders on restart", async () => {
  const { innerWidth, innerHeight } = window;
  await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
  await page.viewport(375, 800);
  const onDraft = vi.fn(() => true);
  const close = vi.fn();
  const html = `<script>addEventListener("message", e => {
    if (e.data === "glitchless-build:controls?") {
      parent.postMessage({type:"glitchless-build:controls",controls:[
        {label:"Speed",min:0,max:10,value:6},{label:"Boost",min:0,max:90,value:40},
        {label:"Cornering speed",min:-5,max:10,value:1}
      ]},"*")
    }
    if(e.data?.type === "glitchless-build:tune") parent.postMessage({echo:e.data},"*")
  })</script>`;
  await using screen = await render(reviewView(onDraft, close, html));
  const speed = page.getByRole("slider", { name: "Speed" });
  const lock = page.getByRole("button", { name: "Lock in values" });
  const review = page.getByRole("button", { name: "Review game" });
  await expect.element(speed).toBeVisible();
  await expect.element(review).toHaveAttribute("aria-expanded", "true");
  await expect.element(lock).toBeDisabled();
  const changed = new Promise<unknown>((resolve) => {
    function receive(e: MessageEvent) {
      if (e.data?.echo?.values?.[0] !== 7) return;
      window.removeEventListener("message", receive);
      resolve(e.data.echo);
    }
    window.addEventListener("message", receive);
  });
  (speed.element() as HTMLInputElement).focus();
  await userEvent.keyboard("{ArrowRight}");
  expect(await changed).toEqual({ type: "glitchless-build:tune", values: [7, 40, 1] });
  await lock.click();
  expect(onDraft).toHaveBeenCalledWith(
    expect.stringContaining("Speed = 7, Boost = 40, Cornering speed = 1"),
  );
  expect(onDraft).toHaveBeenCalledWith(expect.stringContaining("playable-drift-qw31af/index.html"));
  const canvas = Object.assign(document.createElement("canvas"), { width: 360, height: 180 });
  canvas.getContext("2d")!.fillRect(0, 0, 360, 180);
  const picture = await new Promise<Blob>((resolve) =>
    canvas.toBlob((image) => resolve(image!), "image/png"),
  );
  await page.getByRole("button", { name: "More" }).click();
  await userEvent.upload(
    document.querySelector<HTMLInputElement>('input[aria-label="Compare with a reference"]')!,
    new File([picture], "castle.png", { type: "image/png" }),
  );
  await expect.element(page.getByRole("img", { name: "Reference" })).toBeVisible();
  await lock.click();
  expect(onDraft).toHaveBeenLastCalledWith(expect.stringMatching(/Speed = 7[^]*first image/), [
    expect.objectContaining({ name: "reference.webp" }),
  ]);
  await page.getByRole("button", { name: "Remove reference" }).click();
  await page.getByRole("button", { name: "Reset controls" }).click();
  await expect.element(speed).toHaveValue("6");
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(375);
  await screen.rerender(reviewView(onDraft, close, "<canvas></canvas>", 1));
  window.dispatchEvent(
    new MessageEvent("message", {
      origin: "null",
      source: window,
      data: {
        type: "glitchless-build:controls",
        controls: [{ label: "Spoof", min: 0, max: 10, value: 1 }],
      },
    }),
  );
  await expect.element(review).toHaveAttribute("aria-expanded", "false");
  await review.click();
  expect(page.getByRole("slider").elements()).toHaveLength(0);
});

it.each([1320, 375])(
  "opens the mapped engine for each version without a settings detour at %i",
  async (width) => {
    const { innerWidth, innerHeight } = window;
    await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 800);
    using test = setup();
    const key = "glitchless-build:play:" + JSON.stringify([game.environmentId, game.id]);
    const prior = JSON.stringify({ kind: "page", path: "index.html" });
    localStorage.setItem(key, prior);
    const first: PlayVersion = {
      id: "one",
      name: "Version 1",
      engine: "godot",
      path: "playable-version-1-a12345/project.godot",
      stamp: "a".repeat(32),
    };
    const second: PlayVersion = {
      id: "two",
      name: "Version 2",
      engine: "unity",
      path: "playable-version-2-b67890/ProjectSettings/ProjectVersion.txt",
      stamp: "b".repeat(32),
    };
    const registry = AtomRegistry.make({
      initialValues: [
        Atom.initialValue(projectEnvironment.launchGame.permissionAtom(game.environmentId), true, {
          skipInitialRun: true,
        }),
      ],
    });
    using _registry = { [Symbol.dispose]: () => registry.dispose() };
    using calls = vi
      .spyOn(projectEnvironment.launchGame, "run")
      .mockImplementation(() => Effect.succeed("opened" as const));
    const view = (versions: PlayVersion[]) => (
      <RegistryContext.Provider value={registry}>
        {test.view([], "web", "fixture", undefined, true, versions, true)}
      </RegistryContext.Provider>
    );
    await using screen = await render(view([first, second]));
    const play = screen.getByRole("button", { name: "Play game", exact: true });
    const picker = screen.getByRole("button", { name: "Play a version" });
    await play.click();
    await picker.click();
    await expect
      .element(page.getByRole("menuitem", { name: /Play options/ }))
      .not.toBeInTheDocument();
    await page.getByText(second.name, { exact: true }).click();
    await play.click();
    await screen.rerender(view([first, { ...second, preferred: true }]));
    await play.click();
    await vi.waitFor(() => expect(calls).toHaveBeenCalledTimes(4));
    expect(calls.mock.calls.map(([, request]) => request)).toEqual(
      [first, second, first, second].map(({ id, stamp }) => ({
        environmentId: game.environmentId,
        input: { projectId: game.id, threadId: "fixture", id, stamp },
      })),
    );
    expect(document.body.innerText).not.toMatch(
      /index\.html|bun install|project\.godot|Run action|Play options/,
    );
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    expect(test.onRun).not.toHaveBeenCalled();
    expect(localStorage.getItem(key)).toBe(prior);
    const denied = AtomRegistry.make({
      initialValues: [
        Atom.initialValue(projectEnvironment.launchGame.permissionAtom(game.environmentId), false, {
          skipInitialRun: true,
        }),
      ],
    });
    using _denied = { [Symbol.dispose]: () => denied.dispose() };
    await screen.rerender(
      <RegistryContext.Provider value={denied}>
        {test.view([], "godot", "fixture", undefined, false, [first])}
      </RegistryContext.Provider>,
    );
    await expect.element(play).toBeDisabled();
  },
);

it.each([1320, 375])(
  "keeps good versions, names the skipped ones and says when the folder is gone at %i px",
  async (width) => {
    const { innerWidth, innerHeight } = window;
    await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 800);
    const send = vi.fn(async (_text: string) => {});
    const refresh = vi.fn();
    const good: PlayVersion = {
      id: "one",
      name: "Version 1",
      engine: "godot",
      path: "project.godot",
      stamp: "a".repeat(32),
    };
    const view = (props: Partial<React.ComponentProps<typeof GamePlayProvider>>) => (
      <GameContext
        value={{
          game,
          threadRef: scopeThreadRef(game.environmentId, ThreadId.make("fixture")),
          project: "godot",
          onSendFeedback: send,
        }}
      >
        <GamePlayProvider
          enabled
          cwd={game.workspaceRoot}
          isServerThread
          scripts={[]}
          canOperateTerminal
          canOperateThread={false}
          previewTabId={null}
          onRun={vi.fn()}
          saveProjectScript={vi.fn()}
          updateProjectScript={vi.fn()}
          deleteProjectScript={vi.fn()}
          onLaunchChanged={refresh}
          {...props}
        >
          <GamePlayButton rail />
        </GamePlayProvider>
      </GameContext>
    );
    await using screen = await render(
      view({
        routes: [good],
        primary: good,
        problems: [
          { entry: "Mask Powers", position: 2, reason: "missing" },
          { position: 3, field: "name", reason: "secret" },
          { reason: "default" },
        ],
      }),
    );
    await expect.element(screen.getByText("Some versions need attention.")).toBeVisible();
    await screen.getByRole("button", { name: "Versions" }).click();
    await expect.element(page.getByText("Version 1", { exact: true })).toBeVisible();
    for (const text of [
      "Mask Powers",
      "Its file isn’t in the game folder.",
      "Entry 3",
      "Its name looks like a password or key. Give it another name.",
      "Version list",
    ])
      await expect.element(page.getByText(text, { exact: true })).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await page.getByRole("menuitem", { name: "Fix with Glitchy" }).click();
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("playMap.skipped"));
    await screen.rerender(view({ linkUnavailable: true }));
    await expect.element(screen.getByText("This game’s folder isn’t available.")).toBeVisible();
    await screen.getByRole("button", { name: "Versions" }).click();
    await page.getByRole("menuitem", { name: "Check again" }).click();
    expect(refresh).toHaveBeenCalledOnce();
  },
);

it.each([1320, 375])("says which computer a game opens on at %i px", async (width) => {
  const { innerWidth, innerHeight } = window;
  await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
  await page.viewport(width, 800);
  using test = setup();
  const here = { id: EnvironmentId.make("stream-pc"), name: "Stream PC" };
  const holder = { id: game.environmentId, name: "SWARM-1" };
  const route: PlayVersion = {
    id: "main",
    name: "Main game",
    engine: "unreal",
    path: "Orchard.uproject",
    stamp: "a".repeat(32),
  };
  const permission = projectEnvironment.launchGame.permissionAtom(game.environmentId);
  using stack = new DisposableStack();
  const registries = [[here, holder], [holder]].map((computers) =>
    AtomRegistry.make({
      initialValues: [
        ...seedComputers(computers),
        Atom.initialValue(permission, true, { skipInitialRun: true }),
      ],
    }),
  );
  for (const registry of registries) stack.defer(() => registry.dispose());
  using _launch = vi
    .spyOn(projectEnvironment.launchGame, "run")
    .mockImplementation(() => Effect.succeed("opened" as const));
  const view = (computers: 0 | 1, profile: "web" | "other", routes: PlayVersion[]) => (
    <RegistryContext value={registries[computers]!} key={computers}>
      {test.view([], profile, "fixture", undefined, false, routes)}
    </RegistryContext>
  );
  await using screen = await render(view(0, "other", [route]));
  await expect.element(screen.getByText("Opens on SWARM-1")).toBeVisible();
  await screen.getByRole("button", { name: "Play game", exact: true }).click();
  await expect.element(screen.getByText("Opened on SWARM-1")).toBeVisible();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  // A new build has not been opened anywhere yet.
  await screen.rerender(view(0, "other", [{ ...route, stamp: "b".repeat(32) }]));
  await expect.element(screen.getByText("Opens on SWARM-1")).toBeVisible();
  // A browser game plays right here, and so does a native game on this computer.
  await screen.rerender(view(0, "web", []));
  await expect.element(screen.getByText(/Open(s|ed) on/)).not.toBeInTheDocument();
  await screen.rerender(view(1, "other", [route]));
  await expect
    .element(screen.getByRole("button", { name: "Play game", exact: true }))
    .toBeVisible();
  await expect.element(screen.getByText(/Open(s|ed) on/)).not.toBeInTheDocument();
});

it("reviews the exact command for each custom version without overwriting the default", async () => {
  using test = setup();
  const second = { ...action, id: "other", name: "Night run", command: "./play-night" };
  const versions: PlayVersion[] = [action, second].map(({ id, name }) => ({
    id,
    name,
    path: "",
    action: id,
    engine: "custom",
    stamp: "c".repeat(32),
  }));
  const registry = AtomRegistry.make({
    initialValues: [
      Atom.initialValue(projectEnvironment.launchGame.permissionAtom(game.environmentId), true, {
        skipInitialRun: true,
      }),
    ],
  });
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  await using screen = await render(
    <RegistryContext.Provider value={registry}>
      {test.view([action, second], "other", "fixture", undefined, false, versions)}
    </RegistryContext.Provider>,
  );
  await screen.getByRole("button", { name: "Play a version" }).click();
  await page.getByText(second.name, { exact: true }).click();
  await expect.element(page.getByText(second.command)).toBeVisible();
  expect(test.onRun).not.toHaveBeenCalled();
  await page.getByRole("button", { name: "Run action" }).click();
  expect(test.onRun).toHaveBeenCalledWith(
    expect.objectContaining({ command: second.command }),
    expect.anything(),
  );
  await screen.getByRole("button", { name: "Play game", exact: true }).click();
  await expect.element(page.getByText(action.command)).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(test.onRun).toHaveBeenCalledOnce();
  await screen.getByRole("button", { name: "Playtest feedback" }).click();
  await expect.element(screen.getByText(second.name, { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Set up live controls")).not.toBeInTheDocument();
  await screen.getByRole("textbox", { name: "What would you change?" }).fill("Brighter path");
  await screen.getByRole("button", { name: "Send to Glitchy" }).click();
  expect(test.send.mock.calls[0]?.[0]).toBe('Feedback for "version other" · Brighter path');
});

it("reviews commands on every launch and blocks actions changed during review", async () => {
  using test = setup();
  await using screen = await render(test.view([action], "godot"));
  const play = screen.getByRole("button", { name: "Play game" });
  const launch = page.getByRole("button", { name: "Run action" });
  await expect.element(play).toBeDisabled();
  await screen.getByText("Tools", { exact: true }).click();
  await screen.getByText("Developer tools", { exact: true }).click();
  await screen.getByRole("button", { name: "Play options" }).click();
  await page.getByRole("button", { name: action.name }).click();
  await expect.element(page.getByText(action.command)).toBeVisible();
  expect(test.onRun).not.toHaveBeenCalled();
  await launch.click();
  expect(test.onRun).toHaveBeenCalledExactlyOnceWith(
    { ...action, autoOpenPreview: false },
    { cwd: game.workspaceRoot, preferNewTerminal: true },
  );
  await play.click();
  await expect.element(launch).toBeEnabled();
  await screen.rerender(test.view([{ ...action, command: "changed" }], "godot"));
  await expect.element(launch).toBeDisabled();
  await screen.rerender(test.view([action], "web", "another"));
  await expect.element(launch).not.toBeInTheDocument();
  expect(test.onRun).toHaveBeenCalledOnce();
});

it("lets only the focused opaque game request a privacy curtain and never resume", async () => {
  const previous = readBroadcastMode();
  const stop = installBroadcastMode(window);
  try {
    setBroadcastMode(false);
    await using screen = await render(
      reviewView(
        vi.fn(() => true),
        vi.fn(),
      ),
    );
    await expect.poll(() => document.activeElement?.tagName).toBe("IFRAME");
    const frame = document.querySelector<HTMLIFrameElement>("[data-glitchless-play]")!;
    expect(getComputedStyle(frame).visibility).toBe("visible");
    const relay = (source: Window | null, data = "glitchless-build:cover") =>
      window.dispatchEvent(new MessageEvent("message", { source, data, origin: "null" }));
    relay(window);
    expect(readBroadcastMode()).toBe(false);
    (screen.getByRole("button", { name: "Restart game" }).element() as HTMLElement).focus();
    relay(frame.contentWindow);
    expect(readBroadcastMode()).toBe(false);
    frame.focus();
    relay(frame.contentWindow);
    expect(document.documentElement.hasAttribute("data-broadcast-curtain")).toBe(true);
    relay(frame.contentWindow, "glitchless-build:resume");
    expect(document.documentElement.hasAttribute("data-broadcast-curtain")).toBe(true);
    resumeWithMasking();
    expect(readBroadcastMode()).toBe(true);
    expect(getComputedStyle(frame).visibility).toBe("visible");
  } finally {
    resumeWithMasking();
    setBroadcastMode(previous);
    stop();
  }
});

it.each([
  { width: 1320, launch: "checked" },
  { width: 375, launch: "alternate" },
])(
  "records ordered gameplay, scopes review to the creator’s question and clears it at $width px ($launch)",
  async ({ width, launch }) => {
    const { innerWidth, innerHeight } = window;
    await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 830);
    const key = playtestKey(game);
    localStorage.removeItem(key);
    localStorage.removeItem(sharePlaytestKey(game));
    const leave = vi.fn();
    const send = vi.fn(
      async (_text: string, _images?: unknown, _report?: LocalPlaytestReport | null) => {},
    );
    const signals: BuildUsageSignal[] = [];
    const monitor = createGameUsage(
      () => true,
      (signal) => signals.push(signal),
    );
    using _launch = { [Symbol.dispose]: monitor.reset };
    const path = "playable-version-2-SYXOR8/index.html";
    const usage = monitor.requestGameUsage(
      game.id,
      "lead",
      livePageTarget(path, {
        path: launch === "alternate" ? "playable-version-4-abcdef/index.html" : path,
        fileRevision: launch === "alternate" ? "latest" : "checked",
        version: launch === "alternate" ? "0.4.0" : "0.2.0",
      }),
    );
    await using screen = await render(
      <GameContext
        value={{
          game,
          threadRef: null,
          onSendFeedback: send,
          playVersions: [{ path, id: "opus-r2", name: "Opus · Round 2" }],
        }}
      >
        <GamePlayScreen
          environmentId={game.environmentId}
          title={game.title}
          path={path}
          usage={usage}
          sampleFrames
          close={leave}
          restart={vi.fn()}
          revision={0}
          asset={{
            _tag: "Success",
            url: location.origin + "/api/assets/file.signature/index.html",
            fileRevision: "checked",
            expiresAt: 1e12,
          }}
        />
      </GameContext>,
    );
    const frame = document.querySelector<HTMLIFrameElement>("[data-glitchless-play]")!;
    expect(new URL(frame.src).searchParams.get("glitchless-local")).toBe("1");
    frame.srcdoc = `<script>addEventListener("message", e=>{
    if(e.data!=="glitchless-build:sample")return;
    const send = (name)=>parent.postMessage({type:"glitchless-build:local-session",version:"0.2.0",fps:59,p95:18,errors:1,
      versionId:"spoof",versionName:"spoof",sessionId:"cfd1c096-9a18-4c0f-9961-9a022fd819ec",
      seconds:68, timeline:[{atMs:100,name:"match_start",user:"omit me"},{atMs:52030,name:null,frameMs:230,ctx:"omit me"},{atMs:61020,name:null},{atMs:63800,name,extra:"never store"}],
      events:[{name,count:4,attrs:{private:"omit me"}},...(!document.hasFocus()?[{name:"match_start",count:1}]:[])],playerId:"never store"},"*");
    send("api_key");
    send("card_played");
  })</script>`;
    frame.focus();
    const open = page.getByRole("button", { name: "View local playtest" });
    window.dispatchEvent(
      new MessageEvent("message", {
        source: window,
        origin: "null",
        data: { type: "glitchless-build:local-session", events: [], fps: 99, errors: 0, p95: 9 },
      }),
    );
    expect(signals).toEqual([{ type: "play_requested", game: game.id }]);
    await expect.element(open).toBeVisible();
    expect(open.element().textContent).toContain("59");
    expect(signals).toEqual([
      { type: "play_requested", game: game.id },
      { type: "launch_result", game: game.id, result: "Confirmed" },
    ]);
    await open.click();
    await expect.element(page.getByText("card played")).toBeVisible();
    await expect.element(page.getByText("1:03")).toBeVisible();
    await expect.element(page.getByText("Slow frame · 230 ms")).toBeVisible();
    await expect.element(page.getByText("Runtime error")).toBeVisible();
    await page.getByRole("button", { name: "Totals", exact: true }).click();
    // Opening the report moves focus out of the game before the next sample.
    await expect.element(page.getByText("match start")).toBeVisible();
    await expect.element(page.getByText("0.2.0")).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await userEvent.keyboard("{Escape}");
    // The active run has not been saved yet. F8 must not attach the older run.
    localStorage.setItem(
      key,
      JSON.stringify({ version: "0.1.0", fps: 20, p95: 66, errors: 0, seconds: 30, events: [] }),
    );
    await page.getByRole("button", { name: "Review game", exact: true }).click();
    const note = page.getByRole("textbox", { name: "What would you change?" });
    const submit = page.getByRole("button", { name: "Send to Glitchy" });
    const consent = page.getByRole("checkbox", { name: /Include this playtest/ });
    const harder = "hmm is it me or 2nd stage much harder?";
    await note.fill(harder);
    await expect.element(consent).toBeChecked();
    await expect.element(page.getByText("Opus · Round 2", { exact: true })).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await submit.click();
    expect(send).toHaveBeenCalledWith(
      expect.stringContaining(harder),
      undefined,
      expect.objectContaining({
        version: "0.2.0",
        versionId: "opus-r2",
        versionName: "Opus · Round 2",
        sessionId: expect.any(String),
        fps: 59,
        events: expect.arrayContaining([{ name: "card_played", count: 4 }]),
      }),
    );
    expect(JSON.stringify(send.mock.calls)).not.toMatch(
      /api_key|omit me|never store|spoof|cfd1c096/,
    );
    expect(leave).not.toHaveBeenCalled();
    await note.fill("Why did I die?");
    await consent.click();
    await submit.click();
    expect(send).toHaveBeenLastCalledWith(expect.stringContaining("Why did I die?"));
    await note.fill(harder);
    await consent.click();
    await note.fill("Make the boss stronger. Don't share my run.");
    await expect.element(consent).not.toBeInTheDocument();
    await submit.click();
    expect(send).toHaveBeenLastCalledWith(expect.stringContaining("Don't share my run."));
    await note.fill("Make the boss stronger");
    await expect.element(consent).toBeChecked();
    await submit.click();
    expect(send).toHaveBeenLastCalledWith(
      expect.stringContaining("Make the boss stronger"),
      undefined,
      expect.objectContaining({ versionId: "opus-r2" }),
    );
    await page.getByRole("button", { name: "Back to chat" }).click();
    await vi.waitFor(() => expect(leave).toHaveBeenCalledOnce());
    using test = setup();
    await screen.rerender(test.view([], "web"));
    await page.getByText("Tools", { exact: true }).click();
    await page.getByText("Developer tools", { exact: true }).click();
    await page.getByRole("button", { name: "Play options" }).click();
    await page.getByRole("button", { name: "Last local playtest" }).click();
    await expect.element(page.getByText("card played")).toBeVisible();
    const saved = localStorage.getItem(key);
    expect(saved).toContain("card_played");
    expect(saved).toContain("match_start");
    expect(saved).not.toMatch(/api_key|omit me|never store|SYXOR8/);
    const question = "What went wrong in my last playtest?";
    const report = playtestForQuestion(game, question);
    expect(report?.sessionId).toBe(send.mock.calls[0]?.[2]?.sessionId);
    expect(report?.timeline).toEqual([
      { atMs: 100, name: "match_start" },
      { atMs: 52030, name: null, frameMs: 230 },
      { atMs: 61020, name: null },
      { atMs: 63800, name: "card_played" },
    ]);
    expect(playtestForQuestion(game, gameRequests.lastPlaytest)).toEqual(report);
    expect(playtestForQuestion(game, harder)).toEqual(report);
    expect(playtestForQuestion(game, harder, null)).toBeNull();
    expect(playtestForQuestion({ ...game, id: "other" }, question)).toBeNull();
    expect(playtestForQuestion({ ...game, environmentId: "other" }, question)).toBeNull();
    expect(playtestForQuestion(game, gameRequests.playtest)).toBeUndefined();
    // Any message carries a run Glitchy hasn't seen, once. This one went out as feedback.
    const request = "Make the bridge longer";
    expect(playtestForMessage(game, request).report).toBeUndefined();
    const sessionId = "7e57ab1e-0000-4000-8000-000000000001";
    const next = { ...report!, sessionId };
    savePlaytest(key, { sessionId }, next);
    expect(playtestForMessage(game, "/compact").report).toBeUndefined();
    playtestForMessage(game, "/compact").sent();
    const carried = playtestForMessage(game, request);
    expect(carried.report).toEqual(next);
    expect(playtestForMessage(game, request).report).toEqual(next);
    carried.sent();
    expect(playtestForMessage(game, request).report).toBeUndefined();
    savePlaytest(key, { sessionId }, { ...next, seconds: next.seconds + 60 });
    const longer = playtestForMessage(game, request + ". Don't share my run.");
    expect(longer.report).toBeUndefined();
    longer.sent();
    expect(playtestForMessage(game, request).report).toBeUndefined();
    savePlaytest(key, { sessionId: report!.sessionId! }, report!);
    const ask = page.getByRole("button", { name: "Ask Glitchy", exact: true });
    await expect.element(ask).toBeVisible();
    await vi.waitFor(() => {
      const viewport = ask.element().closest('[data-slot="popover-viewport"]')!;
      expect(viewport.scrollHeight).toBeLessThanOrEqual(viewport.clientHeight + 1);
      expect(ask.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight);
    });
    await ask.click();
    expect(test.onDraft).toHaveBeenCalledWith(gameRequests.lastPlaytest);
    const posted = (attached: LocalPlaytestReport) => (
      <GameContext
        value={{
          game,
          threadRef: null,
          storyMessages: [
            {
              id: MessageId.make("question"),
              threadId: ThreadId.make("fixture"),
              createdBy: "user",
              creationSource: "web",
              role: "user",
              text: question,
              context: { version: 1, records: [], localPlaytest: attached },
              nodeId: null,
              runId: null,
              streaming: false,
              attachments: [],
              createdAt: DateTime.makeUnsafe(1000),
              updatedAt: DateTime.makeUnsafe(1000),
            },
          ],
        }}
      >
        <LastPlaytest storageKey={key} />
      </GameContext>
    );
    await screen.rerender(posted({ ...report!, seconds: 60 }));
    await page.getByRole("button", { name: "Last local playtest" }).click();
    await expect.element(page.getByText(/A new run goes to the agent/)).toBeVisible();
    await screen.rerender(posted(report!));
    await expect.element(page.getByText(/Included with your message/)).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await screen.rerender(<PlaytestDisclosure game={game} />);
    await expect.element(page.getByText("Opus · Round 2", { exact: true })).toBeVisible();
    const include = page.getByRole("checkbox");
    await include.click();
    expect(playtestForQuestion(game, question)).toBeUndefined();
    await include.click();
    expect(playtestForQuestion(game, question)).toEqual(report);
    await screen.rerender(test.view([], "web"));
    await page.getByText("Tools", { exact: true }).click();
    await page.getByText("Developer tools", { exact: true }).click();
    await page.getByRole("button", { name: "Play options" }).click();
    await page.getByRole("button", { name: "Last local playtest" }).click();
    await page.getByRole("button", { name: "Clear playtest" }).click();
    expect(localStorage.getItem(key)).toBeNull();
    expect(playtestForQuestion(game, question)).toBeNull();
    localStorage.removeItem(sharePlaytestKey(game));
  },
);

it("preserves an earlier report without sending it when the next version has no sample", async () => {
  const key = playtestKey(game);
  const previous = { version: "v1", fps: 60, p95: 17, errors: 0, seconds: 17, events: [] };
  localStorage.setItem(key, JSON.stringify(previous));
  using _cleanup = { [Symbol.dispose]: () => localStorage.removeItem(key) };
  const path = "playable-sonnet-round-3-ABC123/index.html";
  const send = vi.fn(async () => {});
  const close = vi.fn();
  await using screen = await render(
    <GameContext value={{ game, threadRef: null, onSendFeedback: send }}>
      <GamePlayScreen
        environmentId={game.environmentId}
        title={game.title}
        path={path}
        sampleFrames
        close={close}
        restart={vi.fn()}
        revision={0}
        asset={{ _tag: "Success", url: "about:blank", expiresAt: 1e12 }}
      />
    </GameContext>,
  );
  const frame = page.getByTitle(game.title).element() as HTMLIFrameElement;
  frame.focus();
  await page.getByRole("button", { name: "Review game" }).click();
  const question = "What went wrong in my last playtest?";
  await page.getByRole("textbox", { name: "What would you change?" }).fill(question);
  await expect.element(page.getByText(/No sample from this run yet/)).toBeVisible();
  await page.getByRole("button", { name: "Send to Glitchy" }).click();
  expect(send).toHaveBeenCalledWith(expect.stringContaining(question), undefined, null);
  await page.getByRole("button", { name: "Back to chat" }).click();
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
  await screen.rerender(<LastPlaytest storageKey={key} />);
  await expect.element(page.getByText("Sonnet · Round 3", { exact: true })).toBeVisible();
  await expect.element(page.getByText(/No sample saved/)).toBeVisible();
  expect(playtestForQuestion(game, question)).toBeNull();
  await page.getByRole("button", { name: "Earlier local playtest" }).click();
  await expect.element(page.getByText(/This earlier run stays on this device/)).toBeVisible();
  await page.getByRole("button", { name: "Clear playtest" }).click();
  expect(localStorage.getItem(key)).toBeNull();
});

it.each([1320, 375])("only a checked first build can enter Play at %i px", async (width) => {
  const { innerWidth, innerHeight } = window;
  await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
  await page.viewport(width, 830);
  using test = setup();
  await using screen = await render(test.view([], "web", "fixture", undefined, true));
  const start = vi.fn(),
    retry = vi.fn();
  await expect.element(page.getByRole("button", { name: "Play game", exact: true })).toBeDisabled();
  const play = page.getByRole("button", { name: /^Play .*· loaded$/ });
  await expect.element(screen.getByRole("button", { name: "Play snapshot" })).toBeDisabled();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  await expect.element(screen.getByText("Collect every star.")).toBeVisible();
  await expect.element(screen.getByText("Choose a direction")).toBeVisible();
  // Over Wi-Fi the check can't run, so it neither fails nor holds Play back.
  const registry = AtomRegistry.make({
    initialValues: [
      Atom.initialValue(
        environmentSession.preparedConnectionValueAtom(game.environmentId),
        Option.some({
          target: new PrimaryConnectionTarget({
            environmentId: game.environmentId,
            label: "Studio Mac",
            httpBaseUrl: "http://192.168.1.20:3773",
            wsBaseUrl: "ws://192.168.1.20:3773",
          }),
          environmentId: game.environmentId,
          label: "Studio Mac",
          httpBaseUrl: "http://192.168.1.20:3773",
          socketUrl: "ws://192.168.1.20:3773",
          httpAuthorization: null,
        }),
        { skipInitialRun: true },
      ),
    ],
  });
  await screen.rerender(
    <RegistryContext.Provider value={registry}>
      {test.view([], "web", "fixture", undefined, "index.html")}
    </RegistryContext.Provider>,
  );
  await expect.element(page.getByRole("button", { name: "Play game" }).last()).toBeEnabled();
  await expect.element(screen.getByText("Collect every star.")).toBeVisible();
  await expect.element(screen.getByText("Load check failed")).not.toBeInTheDocument();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  const view = (url: string, key: string) => (
    <GameContext value={{ game, threadRef: null, starter: { engine: "web", status: "starter" } }}>
      <FirstBuildCheck key={key} url={url} idea="Collect every star." start={start} retry={retry} />
    </GameContext>
  );
  await screen.rerender(
    view("https://example.invalid/api/assets/file.signature/index.html", "outside"),
  );
  await expect.element(screen.getByText("Load check failed")).toBeVisible();
  expect(document.querySelector("[data-first-build-check]")).toBeNull();
  const local = location.origin + "/api/assets/file.signature/index.html";
  await screen.rerender(view(local, "load"));
  const localProbe = () =>
    new URL(
      document.querySelector<HTMLIFrameElement>("[data-first-build-check]")!.src,
    ).searchParams.get("glitchless-local");
  expect(localProbe()).toBe("1");
  const probe = (ready: boolean, version = "0.3.2", reason = "", offline = false) => {
    const frame = document.querySelector<HTMLIFrameElement>("[data-first-build-check]")!;
    expect(frame.sandbox.value).toBe("allow-scripts");
    expect(frame.getAttribute("allow")).toBe("autoplay 'none'");
    expect(frame.inert).toBe(true);
    expect(frame.src).toContain("glitchless-play=probe");
    // Use the same nested opaque frame and one-use MessagePort as the server.
    frame.srcdoc = `<iframe sandbox="allow-scripts" srcdoc="&lt;script&gt;
      const p=new MessageChannel();
      parent.parent.postMessage('glitchless-build:first-check','*',[p.port2]);
      p.port1.postMessage({ready:${ready},version:'${version}',reason:'${reason}',offline:${offline},controls:'Arrows to steer · Space to jump'});
      &lt;/script&gt;"></iframe>`;
  };
  window.dispatchEvent(
    new MessageEvent("message", {
      source: window,
      origin: "null",
      data: "glitchless-build:first-check",
      ports: [new MessageChannel().port1],
    }),
  );
  await expect.element(play).not.toBeInTheDocument();
  probe(false);
  await expect.element(screen.getByText("Load check failed")).toBeVisible();
  await expect.element(play).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Retry" }).click();
  expect(retry).toHaveBeenCalledOnce();
  await screen.rerender(view(local, "next"));
  probe(true);
  await expect.element(play).toHaveAccessibleName("Play version 0.3.2 · loaded");
  expect(document.querySelector("[data-first-build-check]")).toBeNull();
  await expect.element(screen.getByText("Arrows to steer · Space to jump")).toBeVisible();
  await expect.element(screen.getByText("Press F8 to change something")).toBeVisible();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  await play.click();
  expect(start).toHaveBeenCalledOnce();
  const save = vi.fn(async (_version: string | undefined) => ({
    number: 2,
    commit: "f".repeat(40),
    version: "v0.3.2",
  }));
  const report = vi.fn();
  const followUp = (key: string, automatic = false, unsaved = false) => (
    <GameContext
      value={{
        game,
        threadRef: scopeThreadRef(game.environmentId, ThreadId.make("check")),
        onSendFeedback: test.send,
      }}
    >
      <FirstBuildCheck
        key={key + String(automatic)}
        initial={false}
        save={unsaved ? async () => null : save}
        url={local}
        idea="Private title"
        start={start}
        retry={retry}
        recovery={{
          path: "playable-version-3-private-name-Z12345/index.html",
          revision: key,
          automatic,
          report,
        }}
      />
    </GameContext>
  );
  const warning = screen.getByText("A game file failed to load");
  const fix = page.getByRole("button", { name: "Fix with Glitchy" });
  const dismiss = page.getByRole("button", { name: "Dismiss", exact: true });
  await screen.rerender(followUp("broken-later-build", true));
  probe(false, "0.3.3", "asset");
  await vi.waitFor(() => expect(retry).toHaveBeenCalledTimes(2), { timeout: 4000 });
  await expect.element(warning).not.toBeInTheDocument();
  expect(report).not.toHaveBeenCalled();
  await screen.rerender(followUp("broken-later-build"));
  expect(localProbe()).toBeNull();
  probe(false, "0.3.3", "asset");
  await expect.element(warning).toBeVisible();
  await expect.element(screen.getByText("Version 3 ·")).toBeVisible();
  await expect.element(fix).toBeVisible();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  expect(report).toHaveBeenCalledExactlyOnceWith("asset");
  expect(test.send).not.toHaveBeenCalled();
  await dismiss.click();
  await expect.element(warning).not.toBeInTheDocument();
  expect(test.send).not.toHaveBeenCalled();
  // Play is still off, so a dismissed failure keeps a short reason and Retry.
  const collapsed = screen.getByText("Load check failed");
  const again = page.getByRole("button", { name: "Retry" });
  await expect.element(collapsed).toBeVisible();
  await expect.element(fix).not.toBeInTheDocument();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  await screen.rerender(<div />);
  await screen.rerender(followUp("broken-later-build"));
  probe(false, "0.3.3", "asset");
  await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(2));
  await expect.element(warning).not.toBeInTheDocument();
  const retries = retry.mock.calls.length;
  await again.click();
  expect(retry).toHaveBeenCalledTimes(retries + 1);
  await screen.rerender(followUp("different-build"));
  probe(false, "0.3.4", "asset");
  await expect.element(warning).toBeVisible();
  test.send.mockRejectedValueOnce(new Error("offline"));
  await fix.click();
  await expect.element(fix).toBeEnabled();
  await fix.click();
  await expect.element(fix).not.toBeInTheDocument();
  await expect.element(collapsed).toBeVisible();
  await expect.element(again).toBeEnabled();
  expect(test.send).toHaveBeenCalledTimes(2);
  const sent = test.send.mock.calls[1]![0];
  expect(sent).toContain("browser version 3 (asset)");
  expect(sent).not.toMatch(/private|signature|http:|index\.html/i);
  expect(save).not.toHaveBeenCalled();
  await screen.rerender(followUp("verified-later-build"));
  probe(true);
  await expect.element(screen.getByText("Play version 0.3.2 · loaded")).toBeVisible();
  expect(report).toHaveBeenLastCalledWith(null);
  await screen.rerender(followUp("offline-build", false, true));
  probe(true, "0.3.2", "", true);
  const offline = screen.getByText("Loaded locally. Online features weren’t checked.");
  const unsaved = screen.getByText("Checkpoint unavailable");
  await expect.element(offline).toBeVisible();
  await expect.element(unsaved).toBeVisible();
  await expect.element(fix).not.toBeInTheDocument();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  await dismiss.click();
  await expect.element(offline).not.toBeInTheDocument();
  await expect.element(unsaved).not.toBeInTheDocument();
  await expect.element(play).toBeEnabled();
  await expect.element(screen.getByText("Arrows to steer · Space to jump")).toBeVisible();
  expect(test.send).toHaveBeenCalledTimes(2);
  localStorage.removeItem(
    "glitchless-build:load-warning:" + JSON.stringify([game.environmentId, game.id, "check"]),
  );
  expect(save).toHaveBeenCalledExactlyOnceWith("0.3.2");
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  await screen.rerender(
    <FirstBuildCheck
      key="stale"
      initial={false}
      save={async () => "stale"}
      url={local}
      idea="Collect every star."
      start={start}
      retry={retry}
    />,
  );
  probe(true);
  await expect.element(screen.getByText("Build changed")).toBeVisible();
  await expect.element(play).not.toBeInTheDocument();
  const restore = vi.fn();
  const versions = [
    { number: 2, commit: "b".repeat(40), version: "v0.3.2" },
    { number: 1, commit: "a".repeat(40), version: "v0.3.1" },
  ];
  const list = (disabled: boolean) => (
    <PlayableHistoryList history={versions} disabled={disabled} restore={restore} />
  );
  await screen.rerender(list(true));
  await screen.getByText("Playable checkpoints").click();
  const older = page.getByRole("button", { name: "Restore copy" }).last();
  await expect.element(older).toBeDisabled();
  await screen.rerender(list(false));
  await older.click();
  expect(restore).toHaveBeenCalledExactlyOnceWith(versions[1]!.commit);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  await screen.rerender(test.view([], "web"));
  await expect.element(page.getByRole("button", { name: "Play options" })).not.toBeInTheDocument();
});
