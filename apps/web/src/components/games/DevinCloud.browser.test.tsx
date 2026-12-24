import "~/index.css";
import { RegistryContext } from "@effect/atom-react";
import * as Option from "effect/Option";
import { PrimaryConnectionTarget } from "@t3tools/client-runtime/connection";
import { environmentCatalog } from "../../connection/catalog";
import { projectEnvironment } from "../../state/projects";
import { environmentSession } from "../../state/session";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { localEnvironmentIdAtom, primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import {
  AuthFilesystemReadScope,
  type AuthSessionState,
  type ProjectListEntriesResult,
  EnvironmentId,
  ProjectId,
  ThreadId,
  type DevinCloudRequest,
  type DevinCloudEvent,
  type DevinCloudResult,
  type DevinCloudState,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render, stubGlobal } from "../../../test/render";
import { setBroadcastMode } from "../../broadcast/broadcastMode";
import { buildSidebarProjectSnapshots } from "../../sidebarProjectGrouping";
import { makeThreadFixture } from "../../test-fixtures";
import { SidebarProvider } from "../ui/sidebar";
import type { ComponentProps } from "react";
import { DevinCloudButton, DevinCloudRow } from "./DevinCloud";
import { devinGame } from "./devinGame";
import { GameContext } from "./gameContext";
import { StudioView } from "./StudioView";

const game = {
  id: ProjectId.make("bowl"),
  environmentId: EnvironmentId.make("local"),
  title: "HellBowl",
  workspaceRoot: "/private-test/hellbowl",
  repositoryIdentity: {
    canonicalKey: "github.com/arcade/hellbowl",
    locator: {
      source: "git-remote",
      remoteName: "origin",
      remoteUrl: "https://github.com/arcade/hellbowl.git",
    },
  },
  defaultModelSelection: null,
  createdAt: "2026-12-21T08:00:00Z",
  updatedAt: "2026-12-21T08:00:00Z",
  scripts: [],
} as const;
const signedIn = { connected: true, orgId: "org-arcade", persistent: true, sessions: [] };
const button = (name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" });
const view = page.getByRole("dialog");
const CloudEntry = ({ source }: Pick<ComponentProps<typeof DevinCloudRow>, "source">) => (
  <DevinCloudRow source={source}>
    {(cloud) =>
      cloud && (
        <button type="button" onClick={cloud.open}>
          {cloud.name} {cloud.action}
        </button>
      )
    }
  </DevinCloudRow>
);
const viewport = async (width: number, height: number) => {
  const { innerWidth, innerHeight } = window;
  await page.viewport(width, height);
  return { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
};

it("keeps the reviewed task and limit bound to the Studio game through start, refresh, and confirmed stop", async () => {
  using stack = new DisposableStack();
  await using _size = await viewport(1120, 830);
  setBroadcastMode(false);
  stack.defer(() => setBroadcastMode(false));
  const projects = [
    game,
    ...[
      "Lilypad Royale",
      "Cartageddon",
      "Orbit Breaker",
      "Petal Post",
      "Beacon Bay",
      "Parry the Train",
    ].map((title) => ({
      ...game,
      title,
      id: ProjectId.make(title),
      workspaceRoot: "/private-test/" + title,
      repositoryIdentity: null,
    })),
  ];
  const groups = buildSidebarProjectSnapshots({
    projects,
    primaryEnvironmentId: game.environmentId,
    resolveEnvironmentLabel: () => null,
    settings: { sidebarProjectGroupingMode: "repository", sidebarProjectGroupingOverrides: {} },
  });
  const games = groups.map((entry, i) => ({
    game: entry,
    thread: makeThreadFixture({
      environmentId: game.environmentId,
      projectId: entry.id,
      id: ThreadId.make("thread-" + i),
      title: "Private notes",
      branch: "main",
    }),
    status: i < 2 ? ("working" as const) : i === 2 ? ("ready" as const) : ("idle" as const),
    helpers: i < 2 ? 2 : 0,
    cooking: i < 2,
  }));
  let state: DevinCloudState = signedIn;
  const calls: DevinCloudRequest[] = [];
  const devinCloud = async (request: DevinCloudRequest): Promise<DevinCloudResult> => {
    calls.push(request);
    if (request.type === "start") {
      state = {
        ...signedIn,
        sessions: [
          {
            game: request.game,
            sessionId: "devin-fake",
            url: "https://app.devin.ai/sessions/devin-fake",
            repo: request.repo!,
            maxAcu: request.maxAcu,
            acu: 0.25,
            status: "running",
            updatedAt: Date.parse("2026-12-22T18:46:00Z"),
          },
        ],
      };
    } else if (request.type === "refresh" || request.type === "stop") {
      state = {
        ...signedIn,
        sessions: [
          {
            ...state.sessions[0]!,
            status: request.type === "refresh" ? "finished" : "stopped",
            acu: 1.75,
            pullRequest: "https://github.com/arcade/hellbowl/pull/24",
          },
        ],
      };
    }
    return { ok: true, state };
  };
  using _desktop = stubGlobal("desktopBridge", { devinCloud, onDevinCloudEvent: () => () => {} });
  const { environmentId } = game;
  const target = new PrimaryConnectionTarget({
    environmentId,
    label: "Local",
    httpBaseUrl: location.origin,
    wsBaseUrl: "ws://localhost",
  });
  const saved = projectEnvironment.listEntries({
    environmentId,
    input: { cwd: game.workspaceRoot, directoryPath: "", includePlayVersions: true },
  });
  const fixed = { skipInitialRun: true };
  const registry = AtomRegistry.make({
    defaultIdleTTL: 60000,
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
          scopes: [AuthFilesystemReadScope],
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
        saved,
        AsyncResult.success<ProjectListEntriesResult>({
          entries: [],
          truncated: false,
          playVersions: [
            {
              id: "release",
              engine: "web",
              name: "V1 · Release 1.1.3 (on itch, works on phones)",
              path: "playable-hellbowl-release-new-kingpin/index.html",
              stamp: "1".repeat(16),
            },
            {
              id: "winner",
              engine: "web",
              name: "WINNER · V1 · Claude Opus 5.6 (round 3 final)",
              path: "playable-preview-v1-r3/index.html",
              preferred: true,
              stamp: "2".repeat(16),
            },
          ],
        }),
        fixed,
      ),
    ],
  });
  stack.defer(() => registry.dispose());
  stack.defer(registry.mount(environmentCatalog.catalogAtom));
  stack.defer(registry.mount(environmentSession.sessionStateAtom(environmentId)));
  stack.defer(registry.mount(saved));
  expect(registry.get(primaryEnvironmentIdAtom)).toBe(game.environmentId);
  expect(registry.get(localEnvironmentIdAtom)).toBe(game.environmentId);
  const studio = (
    <RegistryContext value={registry}>
      <SidebarProvider>
        <StudioView games={games} queue={[]} />
      </SidebarProvider>
    </RegistryContext>
  );
  const rail = (source = game) => (
    <RegistryContext value={registry}>
      <CloudEntry source={{ game: source }} />
    </RegistryContext>
  );
  await using screen = await render(studio, { router: "/studio" });
  await expect.element(screen.getByText("HellBowl").first()).toBeVisible();
  await expect.element(button(/Devin/)).not.toBeInTheDocument();
  expect(calls).toEqual([{ type: "state" }]);
  await screen.rerender(rail());
  await button(/Devin Cloud/).click();
  await page.viewport(375, 812);
  await expect.element(button("Choose game version")).toHaveTextContent("Opus · Round 3");
  await button(/Use V1 · Release/).click();
  await expect
    .element(button("Choose game version"))
    .toHaveTextContent("V1 · Release 1.1.3 (on itch, works on phones)");
  expect(view.element().scrollWidth).toBeLessThanOrEqual(view.element().clientWidth);
  await page.viewport(1120, 830);
  expect(
    calls.every((call) => call.type === "state" || (call.type === "preview" && call.managedOnly)),
  ).toBe(true);
  await button("Local folder").click();
  await expect.element(button("Local folder")).toHaveAttribute("aria-pressed", "true");
  await expect.element(button("Choose game folder")).toBeVisible();
  await button("GitHub").click();
  await expect.element(page.getByLabelText("GitHub repository")).toHaveValue("arcade/hellbowl");
  const brief = page.getByLabelText("Task for Devin");
  await brief.fill(
    "Play the Kingpin fight twice. Check whether a punch can knock all ten pins down, then retry after losing. Return a gameplay clip, renderer details and the first failed frame. Leave the source unchanged.",
  );
  const cap = page.getByLabelText("ACU limit");
  await cap.fill("0");
  await expect.element(button("Start on Devin Cloud")).toBeDisabled();
  await cap.fill("5");
  await page.viewport(375, 812);
  const dialog = view.element();
  expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
  await button("Start on Devin Cloud").click();
  await expect.element(view.getByText("Running")).toBeVisible();
  const dispatch = calls.filter((c) => c.type === "start");
  expect(dispatch).toHaveLength(1);
  expect(dispatch[0]).toEqual({
    type: "start",
    game: expect.stringMatching(/^[a-f0-9]{64}$/),
    orgId: signedIn.orgId,
    repo: "arcade/hellbowl",
    maxAcu: 5,
    prompt: expect.stringMatching(/^Play the Kingpin/),
  });
  await page.viewport(1120, 830);
  await button("Close").click();
  await screen.rerender(studio);
  await expect.element(button(/Devin.*Running/)).toBeVisible();
  expect(button(/Devin/).elements()).toHaveLength(1);
  await expect
    .element(
      screen
        .getByRole("listitem")
        .filter({ hasText: "HellBowl" })
        .getByRole("button", { name: /Devin.*Running/ }),
    )
    .toBeVisible();
  await page.viewport(375, 812);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(375);
  await page.viewport(1120, 830);
  const beforeReopen = calls.length;
  const shortcut = button(/Devin.*Running/).element();
  await button(/Devin.*Running/).click();
  await expect.element(view.getByText("Task complete")).toBeVisible();
  expect(shortcut.isConnected).toBe(false);
  await expect.element(button("Review pull request")).toBeVisible();
  await expect.element(button("Open in Build")).not.toBeInTheDocument();
  await expect.element(button("Open Devin")).toBeVisible();
  await expect.element(button("Follow-up for this machine")).toBeVisible();
  expect(calls.slice(beforeReopen).some((c) => c.type === "watch" || c.type === "message")).toBe(
    false,
  );
  await button("View report").click();
  await expect.element(view.getByText(/Couldn’t load this report/)).toBeVisible();
  await expect.element(button("Open Devin")).toBeEnabled();
  await button("Hide report").click();
  setBroadcastMode(true);
  await expect.element(view.getByText("Broadcast mode")).toBeVisible();
  expect(view.element().textContent).not.toContain("arcade");
  await expect.element(button("View report")).not.toBeInTheDocument();
  await button("End session").click();
  await expect.element(view.getByText(/End this Devin session permanently/)).toBeVisible();
  expect(calls.filter((c) => c.type === "stop")).toHaveLength(0);
  await button("End permanently").click();
  await expect.element(view.getByText("Stopped")).toBeVisible();
  expect(calls.filter((c) => c.type === "stop")).toHaveLength(1);
  setBroadcastMode(false);
  await expect.element(button("Remove link")).toBeVisible();
  await button("Close").click();
  await expect.element(button(/Devin/)).not.toBeInTheDocument();
  setBroadcastMode(true);
  await screen.rerender(rail({ ...game, id: ProjectId.make("other") }));
  await button(/Devin Cloud/).click();
  await expect.element(button("Show on stream")).toBeVisible();
  expect(view.element().textContent).not.toContain("org-arcade");
  expect(view.element().querySelector("textarea")).toBeNull();
  await button("Show on stream").click();
  await expect.element(view.getByText("org-arcade")).toBeVisible();
  await expect.element(button(/Choose game folder|Prepare files/)).toBeEnabled();
  await expect.element(button("Start on Devin Cloud")).not.toBeInTheDocument();
  await button("Close").click();
  await button(/Devin Cloud/).click();
  await expect.element(button("Show on stream")).toBeVisible();
});

it("keeps a local prototype draft through setup and never retries an unconfirmed start", async () => {
  await using _size = await viewport(375, 812);
  const disconnected = { connected: false, persistent: false, sessions: [] };
  let state: DevinCloudState = disconnected;
  const devinCloud = vi.fn(async (input: DevinCloudRequest): Promise<DevinCloudResult> => {
    if (input.type === "connect") state = signedIn;
    if (input.type === "start") {
      state = { ...state, pending: [input.game] };
      return { ok: false, error: "uncertain" };
    }
    if (input.type === "disconnect") state = disconnected;
    return { ok: true, state };
  });
  using _desktop = stubGlobal("desktopBridge", { devinCloud });
  await using screen = await render(
    <CloudEntry source={{ game: { ...game, repositoryIdentity: null } }} />,
  );
  await button(/Devin Cloud/).click();
  await button("Prototype").click();
  await page.getByLabelText("Task for Devin").fill("Prototype a pinball alley");
  await button("Connect Devin").click();
  await page.getByLabelText("Organization ID").fill("org-arcade");
  const secret = page.getByLabelText("Personal access token");
  await secret.fill("invalid");
  await expect.element(button("Connect Devin")).toBeDisabled();
  await secret.fill("cog_not_a_real_token");
  await button("Connect Devin").click();
  await expect
    .element(page.getByLabelText("Task for Devin"))
    .toHaveValue("Prototype a pinball alley");
  expect(view.element().innerHTML).not.toContain("cog_not_a_real_token");
  await button("Task only").click();
  await button("Start on Devin Cloud").click();
  await expect.element(view.getByText(/Devin may have started/)).toBeVisible();
  await button("Close").click();
  await screen.getByRole("button", { name: /Check status/ }).click();
  await expect.element(view.getByText(/Devin may have started/)).toBeVisible();
  expect(devinCloud.mock.calls.filter(([r]) => r.type === "start")).toHaveLength(1);
  await button("Manage connection").click();
  await button("Disconnect").click();
  expect(devinCloud.mock.calls.filter(([r]) => r.type === "disconnect")).toHaveLength(0);
  await button("Confirm disconnect").click();
  await expect.element(button("Connect Devin")).toBeVisible();
});

it.each([1120, 375])(
  "lets an earlier lost receipt block spending but not reviewing the next task at %i px",
  async (width) => {
    await using _size = await viewport(width, 830);
    const { projectKey } = devinGame({ game });
    const id = "abcdef01".repeat(4);
    const url = "https://app.devin.ai/sessions/" + id;
    const task = "Playtest release 1.1.3 only.";
    let state: DevinCloudState = { ...signedIn, pending: [projectKey] };
    const calls: DevinCloudRequest[] = [];
    const devinCloud = async (request: DevinCloudRequest): Promise<DevinCloudResult> => {
      calls.push(request);
      if (request.type === "link") {
        state = {
          ...signedIn,
          sessions: [
            {
              game: projectKey,
              status: "stopped",
              sessionId: request.sessionId,
              url,
              updatedAt: 100,
              acu: 2.4,
            },
          ],
        };
      }
      return { ok: true, state };
    };
    using _desktop = stubGlobal("desktopBridge", { devinCloud });
    await using screen = await render(
      <DevinCloudButton placement="rail" source={{ game }} tasks={[task]} />,
    );
    const review = screen.getByRole("button", { name: "Review in Devin", exact: true });
    await review.click();
    await expect.element(page.getByLabelText("Task for Devin")).toHaveValue(task);
    await expect.element(page.getByLabelText("ACU limit")).toHaveValue(5);
    await button("Task only").click();
    await expect.element(button("Start on Devin Cloud")).toBeDisabled();
    expect(view.element().scrollWidth).toBeLessThanOrEqual(view.element().clientWidth);
    const input = page.getByLabelText("Earlier session link");
    await input.fill(url.replace(".ai/", ".ai.example.org/"));
    await expect.element(button("Link session")).toBeDisabled();
    await input.fill(url);
    await button("Link session").click();
    await expect.element(view.getByText("2.4 ACUs")).toBeVisible();
    await button("Close").click();
    await review.click();
    await expect.element(page.getByLabelText("Task for Devin")).toHaveValue(task);
    await button("Task only").click();
    await expect.element(button("Start on Devin Cloud")).toBeEnabled();
    expect(calls.filter((r) => r.type !== "state")).toEqual([
      { type: "link", game: projectKey, orgId: signedIn.orgId, sessionId: "devin-" + id },
    ]);
    await button("Close").click();
  },
);

it("reviews two version tasks, streams only the selected machine, and sends a follow-up without a repo", async () => {
  using stack = new DisposableStack();
  await using _size = await viewport(1120, 876);
  setBroadcastMode(false);
  stack.defer(() => setBroadcastMode(false));
  const tasks = [
    "Play HellBowl 1.1.3. Check movement and land a ten-pin strike.",
    "Test restart in the Kingpin fight. Check health and score.",
  ];
  const onDraft = vi.fn(() => true);
  const calls: DevinCloudRequest[] = [];
  const selection = "2eedaf94-b065-40de-a7f0-c1ad4b692f20";
  let state: DevinCloudState = signedIn;
  let emit: ((event: DevinCloudEvent) => void) | undefined;
  const devinCloud = async (input: DevinCloudRequest): Promise<DevinCloudResult> => {
    calls.push(input);
    if (input.type === "report")
      return {
        ok: true,
        state,
        report: {
          game: input.game,
          sessionId: input.sessionId,
          reply: "Movement and restart passed. 54 files loaded locally. No game errors.",
          files: [
            "console.log",
            "state.log",
            "01-menu.png",
            "02-start.png",
            "03-after-D.png",
            "04-after-W.png",
            "05-after-R-restart.png",
          ],
          partial: false,
        },
      };
    if (input.type === "preview")
      return {
        ok: true,
        state,
        preview: {
          game: input.game,
          selection,
          folder: "playable-hellbowl-release-new-kingpin",
          files: ["index.html", "assets/arena.glb", "assets/punch.ogg"],
          bytes: 27183211,
          skipped: 9,
        },
      };
    if (input.type === "start")
      state = {
        ...signedIn,
        sessions: tasks.map((_, i) => ({
          game: input.game,
          sessionId: "devin-test" + i,
          url: "https://app.devin.ai/sessions/devin-test" + i,
          maxAcu: input.maxAcu,
          slot: i + 1,
          status: "running",
          updatedAt: Date.parse("2026-12-22T18:46:00Z"),
        })),
      };
    if (input.type === "watch") emit?.({ type: "connected", sessionId: input.sessionId });
    return { ok: true, state };
  };
  using _desktop = stubGlobal("desktopBridge", {
    devinCloud,
    onDevinCloudEvent: (fn: typeof emit) => {
      emit = fn;
      return () => {
        emit = undefined;
      };
    },
  });
  const registry = AtomRegistry.make({
    initialValues: [
      Atom.initialValue(localEnvironmentIdAtom, game.environmentId, { skipInitialRun: true }),
    ],
  });
  stack.defer(() => registry.dispose());
  stack.defer(registry.mount(localEnvironmentIdAtom));
  const release = {
    name: "V1 · Release 1.1.3 (on itch, works on phones)",
    path: "playable-hellbowl-release-new-kingpin/index.html",
  };
  const opus = { name: "V1 · Opus round 3", path: "playable-preview-v1-r3/index.html" };
  const playableBuilds = [
    release,
    opus,
    ...Array.from({ length: 14 }, (_, i) => ({
      name: "Older build " + i,
      path: "playable-other-" + i + "/index.html",
    })),
  ];
  await using screen = await render(
    <RegistryContext value={registry}>
      <GameContext
        value={{ game, threadRef: null, onDraft, playableBuilds, chosenVersion: opus.path }}
      >
        <DevinCloudButton placement="rail" source={{ game }} tasks={tasks} />
      </GameContext>
    </RegistryContext>,
  );
  await screen.getByRole("button", { name: "Review in Devin" }).click();
  const choose = button("Choose game version");
  await expect.element(choose).toHaveTextContent(release.name);
  expect(calls.every((c) => c.type === "state" || (c.type === "preview" && c.managedOnly))).toBe(
    true,
  );
  await expect.element(page.getByLabelText("Machine 1")).toHaveValue(tasks[0]!);
  await expect.element(page.getByLabelText("Machine 2")).toHaveValue(tasks[1]!);
  await expect.element(button("Start on Devin Cloud")).toBeEnabled();
  await expect.element(view.getByText(/2 machines × 5 ACUs each · 10 ACUs total/)).toBeVisible();
  expect(calls.find((c) => c.type === "preview")).toEqual({
    type: "preview",
    managedOnly: true,
    game: expect.any(String),
    version: {
      workspaceRoot: game.workspaceRoot,
      environmentId: game.environmentId,
      entry: release.path,
    },
  });
  await expect.element(button("Start on Devin Cloud")).toBeEnabled();
  await choose.click();
  await page.getByLabelText("Find a version").fill("opus");
  await page.getByRole("menuitem", { name: /Opus round 3/ }).click();
  await expect.element(choose).toHaveTextContent(opus.name);
  await expect.element(button("Start on Devin Cloud")).toBeEnabled();
  expect(calls.filter((c) => c.type === "preview").at(-1)?.version?.entry).toBe(opus.path);
  await button(/Use V1 · Release/).click();
  await expect.element(choose).toHaveTextContent(release.name);
  await button(/Review files/).click();
  await expect.element(view.getByText("assets/arena.glb")).toBeVisible();
  expect(calls.some((c) => c.type === "start")).toBe(false);
  await button(/Review files/).click();
  await page.viewport(375, 812);
  expect(view.element().scrollWidth).toBeLessThanOrEqual(view.element().clientWidth);
  await button("Start on Devin Cloud").click();
  await expect.element(button("Machine 1")).toHaveAttribute("aria-pressed", "true");
  expect(calls.filter((c) => c.type === "start")).toEqual([
    {
      type: "start",
      game: expect.any(String),
      orgId: signedIn.orgId,
      prompt: tasks[0],
      additional: [tasks[1]],
      maxAcu: 5,
      selection,
    },
  ]);
  const sessionId = "devin-test0";
  await expect.element(view.getByText("Connected")).toBeVisible();
  expect(calls.filter((c) => c.type === "watch")).toHaveLength(1);
  emit?.({ sessionId: "devin-test1", type: "text", text: "wrong machine" });
  emit?.({ sessionId, type: "working" });
  emit?.({ sessionId, type: "tool", text: "Testing movement" });
  await expect.element(view.getByText("Testing movement")).toBeVisible();
  emit?.({ sessionId, type: "text", text: "Ten-pin strike. " });
  emit?.({ sessionId, type: "text", text: "Restart restored health and reset the score to zero." });
  emit?.({ sessionId, type: "finished" });
  await expect.element(view.getByText(/Ten-pin strike. Restart/)).toBeVisible();
  expect(view.element().textContent).not.toContain("wrong machine");
  expect(onDraft).not.toHaveBeenCalled();
  const followUp = "Try a quick tap instead of a charged punch. What changes?";
  await page.getByLabelText("Follow-up for this machine").fill(followUp);
  expect(calls.some((c) => c.type === "report")).toBe(false);
  await button("View report").click();
  await expect.element(view.getByText("state.log")).toBeVisible();
  await expect.element(view.getByText(/Movement and restart passed/)).toBeVisible();
  expect(calls.filter((c) => c.type === "report")).toEqual([
    { type: "report", game: state.sessions[0]!.game, sessionId },
  ]);
  expect(view.element().scrollWidth).toBeLessThanOrEqual(view.element().clientWidth);
  await button("Hide report").click();
  await expect
    .element(page.getByRole("textbox", { name: "Follow-up for this machine" }))
    .toHaveValue(followUp);
  expect(view.element().scrollWidth).toBeLessThanOrEqual(view.element().clientWidth);
  await page.viewport(1120, 876);
  await button("Draft for Glitchy").click();
  expect(onDraft).toHaveBeenCalledWith(expect.stringContaining("Ten-pin strike"));
  expect(calls.filter((c) => c.type === "message")).toHaveLength(0);
  await button("Send to Devin").click();
  await expect.element(view.getByText("Sent to Devin")).toBeVisible();
  expect(calls.filter((c) => c.type === "message")).toEqual([
    {
      type: "message",
      game: state.sessions[0]?.game,
      orgId: signedIn.orgId,
      sessionId,
      prompt: followUp,
    },
  ]);
  emit?.({ sessionId, type: "uncertain" });
  await page.getByLabelText("Follow-up for this machine").fill(followUp);
  await expect.element(button("Send to Devin")).toBeDisabled();
  await button("Machine 2").click();
  await expect.element(button("Machine 2")).toHaveAttribute("aria-pressed", "true");
  expect(view.element().textContent).not.toContain("Ten-pin strike");
  await expect.element(view.getByText("Connected")).toBeVisible();
  expect(calls.some((c) => c.type === "unwatch" && c.sessionId === sessionId)).toBe(true);
  emit?.({ sessionId: "devin-test1", type: "text", text: "Private result" });
  await expect.element(view.getByText("Private result")).toBeVisible();
  setBroadcastMode(true);
  await expect.element(view.getByText("Broadcast mode")).toBeVisible();
  expect(view.element().textContent).not.toContain("Private result");
  expect(view.element().querySelector("textarea")).toBeNull();
  expect(calls.filter((c) => c.type === "message")).toHaveLength(1);
  await button("Close").click();
});
