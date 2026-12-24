import { RegistryContext } from "@effect/atom-react";
import {
  BearerConnectionTarget,
  PrimaryConnectionTarget,
} from "@t3tools/client-runtime/connection";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  AuthStandardClientScopes,
  type AuthSessionState,
  type AssetReview,
  ProjectId,
  ThreadId,
  EnvironmentId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { act, fakeTimers, render } from "../../../test/render";
import { environmentCatalog } from "~/connection/catalog";
import { environmentSession } from "~/state/session";
import { assetEnvironment } from "~/state/assets";
import { projectEnvironment } from "~/state/projects";
import { GameChoicesReply } from "./GameChoicesReply";
import { PlaytestReply } from "./PlaytestReply";
import { GamePlayProvider } from "./GamePlay";
import { GameContext } from "./gameContext";

function fixture(remote: boolean) {
  const environmentId = EnvironmentId.make("choices-host");
  const threadRef = scopeThreadRef(environmentId, ThreadId.make("choices-thread"));
  const game = {
    id: ProjectId.make("orchard"),
    environmentId,
    title: "Orchard",
    workspaceRoot: "/fixture/orchard",
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-03-01T00:00:00.000Z",
    updatedAt: "2026-03-01T00:00:00.000Z",
    scripts: [],
  };
  const urls = { httpBaseUrl: location.origin, wsBaseUrl: "ws://localhost" };
  const target = remote
    ? new BearerConnectionTarget({ environmentId, label: "SWARM-1", connectionId: "swarm" })
    : new PrimaryConnectionTarget({ environmentId, label: "Preview", ...urls });
  const pictures = ["Orchard at dusk", "Market", "First harvest"].map((name, i) => ({
    path: "art/picture-" + i + ".png",
    name,
    key: String(i + 1).repeat(64),
    verdict: null,
  }));
  const fixed = { skipInitialRun: true };
  const registry = AtomRegistry.make({
    defaultIdleTTL: 60_000,
    initialValues: [
      Atom.initialValue(
        environmentCatalog.catalogAtom,
        AsyncResult.success({
          isReady: true,
          entries: new Map([[environmentId, { target, profile: Option.none(), enabled: true }]]),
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
      Atom.initialValue(
        environmentSession.preparedConnectionValueAtom(environmentId),
        Option.some({
          target,
          environmentId,
          label: target.label,
          httpBaseUrl: urls.httpBaseUrl,
          socketUrl: urls.wsBaseUrl,
          httpAuthorization: null,
        }),
        fixed,
      ),
      Atom.initialValue(projectEnvironment.launchGame.permissionAtom(environmentId), true, fixed),
      Atom.initialValue(projectEnvironment.assetReview.permissionAtom(environmentId), true, fixed),
      ...pictures.map(({ path }) =>
        Atom.initialValue(
          assetEnvironment.createUrl({
            environmentId,
            input: {
              resource: { _tag: "draft-workspace-file", cwd: game.workspaceRoot, path },
            },
          }),
          AsyncResult.success({
            relativeUrl: "/glitchless/room.png",
            expiresAt: Number.MAX_SAFE_INTEGER,
          }),
          fixed,
        ),
      ),
    ],
  });
  return { registry, game, threadRef, pictures };
}

it.each([
  { width: 1320, remote: false },
  { width: 375, remote: false },
  { width: 375, remote: true },
])(
  "uses real play choices and reviews only the selected picture on a click at $width px (remote: $remote)",
  async ({ width, remote }) => {
    const original = [innerWidth, innerHeight] as const;
    await page.viewport(width, 830);
    const { registry, game, threadRef, pictures } = fixture(remote);
    const releaseCatalog = registry.mount(environmentCatalog.catalogAtom);
    const releaseSession = registry.mount(environmentSession.sessionStateAtom(game.environmentId));
    await using _cleanup = {
      async [Symbol.asyncDispose]() {
        releaseSession();
        releaseCatalog();
        registry.dispose();
        await page.viewport(...original);
      },
    };
    using _timers = fakeTimers();
    using _fixed = vi.spyOn(registry, "refresh").mockImplementation(() => {});
    using launch = vi
      .spyOn(projectEnvironment.launchGame, "run")
      .mockImplementation(() => Effect.succeed("opened" as const));
    using open = vi
      .spyOn(projectEnvironment.assetBoard, "run")
      .mockImplementation(() => Effect.succeed(null));
    let board: AssetReview = { status: "closed", items: [] };
    using commands = vi
      .spyOn(projectEnvironment.assetReview, "run")
      .mockImplementation((_registry, { input }) => {
        const review = input.review;
        if (review.action === "start") board = { status: "ready", items: [pictures[0]!] };
        if ("key" in review)
          board = {
            status: "ready",
            items: board.items.map((picture) =>
              picture.key === review.key
                ? { ...picture, verdict: review.action === "clear" ? null : review.action }
                : picture,
            ),
          };
        return Effect.succeed(board);
      });
    const routes = ["Forest", "River", "City"].map((name, i) => ({
      id: "v" + (i + 1),
      name,
      path: "playable-version-" + (i + 1) + "-A1B2C3/project.godot",
      engine: "godot" as const,
      stamp: String(i + 1).repeat(32),
    }));
    const compare = vi.fn();
    await using screen = await render(
      <RegistryContext.Provider value={registry}>
        <GameContext value={{ game, threadRef, project: "godot", onCompare: compare }}>
          <GamePlayProvider
            enabled
            cwd={game.workspaceRoot}
            isServerThread
            previewTabId={null}
            canOperateTerminal
            canOperateThread
            scripts={[]}
            onRun={vi.fn()}
            saveProjectScript={vi.fn()}
            updateProjectScript={vi.fn()}
            deleteProjectScript={vi.fn()}
            routes={routes}
            primary={routes[0]}
          >
            <div className="dark grid grid-cols-1 gap-2 bg-background p-6 text-foreground">
              <GameChoicesReply mode="versions" />
              <GameChoicesReply mode="assets" />
              <PlaytestReply mode="tune" />
            </div>
          </GamePlayProvider>
        </GameContext>
      </RegistryContext.Provider>,
    );
    const button = (name: string) => screen.getByRole("button", { name, exact: true });
    await expect.element(button("Review assets here")).toBeVisible();
    await expect
      .element(screen.getByText(/use the Feedback button or the key shown on it/))
      .toBeVisible();
    expect(screen.container.textContent).not.toContain("F8");
    expect(screen.container.querySelector('input[type="range"]')).toBeNull();
    expect(commands.mock.calls.map(([, arg]) => arg.input.review)).toEqual([{ action: "list" }]);
    expect(open).not.toHaveBeenCalled();
    expect(compare).not.toHaveBeenCalled();
    expect(screen.container.querySelector("iframe")).toBeNull();
    await button("Switch from River").click();
    await page.getByText("City", { exact: true }).click();
    await expect.element(button("Play City")).toBeVisible();
    expect(launch).not.toHaveBeenCalled();
    await button("Play City").click();
    expect(launch.mock.calls[0]?.[1].input).toEqual({
      projectId: game.id,
      threadId: threadRef.threadId,
      id: "v3",
      stamp: routes[2]!.stamp,
    });
    await button("Compare versions").click();
    expect(compare).toHaveBeenCalledOnce();
    await button("Review assets here").click();
    await expect.element(screen.getByRole("img", { name: "Orchard at dusk" })).toBeVisible();
    await expect.element(button("Keep")).toBeEnabled();
    // The pictures review from anywhere. The full board only opens beside its files.
    expect(button("Open Assets").elements()).toHaveLength(remote ? 0 : 1);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    expect(screen.container.scrollWidth).toBeLessThanOrEqual(screen.container.clientWidth);
    board = { status: "ready", items: [pictures[1]!, ...board.items] };
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    await expect.element(screen.getByRole("img", { name: "Market" })).toBeVisible();
    await button("Next picture").click();
    board = { status: "ready", items: [pictures[2]!, ...board.items] };
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    await expect.element(screen.getByText("3 / 3")).toBeVisible();
    await expect.element(screen.getByRole("img", { name: "Orchard at dusk" })).toBeVisible();
    // A slow list cannot queue up more reads or overwrite the review.
    commands.mockImplementationOnce(() => Effect.never);
    await act(() => vi.advanceTimersByTimeAsync(6_000));
    await button("Keep").click();
    await expect.element(button("Kept")).toHaveAttribute("aria-pressed", "true");
    await button("Redo").click();
    await expect.element(button("Redo")).toHaveAttribute("aria-pressed", "true");
    await button("Redo").click();
    await expect.element(button("Redo")).toHaveAttribute("aria-pressed", "false");
    expect(commands.mock.calls.map(([, arg]) => arg.input.review)).toEqual([
      { action: "list" },
      { action: "start" },
      { action: "list" },
      { action: "list" },
      { action: "list" },
      { action: "keep", key: pictures[0]!.key },
      { action: "redo", key: pictures[0]!.key },
      { action: "clear", key: pictures[0]!.key },
    ]);
    expect(commands.mock.calls.every(([, arg]) => arg.environmentId === game.environmentId)).toBe(
      true,
    );
    expect(open).not.toHaveBeenCalled();
    using _hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    commands.mockClear();
    await act(() => vi.advanceTimersByTimeAsync(12_000));
    expect(commands).not.toHaveBeenCalled();
    _hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() => expect(commands).toHaveBeenCalledOnce());
  },
);
