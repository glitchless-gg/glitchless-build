import { RegistryContext } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthTerminalOperateScope,
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type AgentSessionProjectCandidate,
  type AuthEnvironmentScope,
  type AuthSessionState,
  type EnvironmentCloudLinkStateResult,
  type ServerProvider,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render, stubGlobal } from "../../../test/render";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { chooseAudioDestination } from "../../speech/voiceConsent";

type SessionResult = AsyncResult.AsyncResult<AuthSessionState, Error>;
type Project = { id: ProjectId; environmentId: EnvironmentId; workspaceRoot: string };
type CreateProjectInput = {
  environmentId: EnvironmentId;
  input: { projectId: ProjectId; workspaceRoot: string };
};
const state = vi.hoisted(() => ({
  sessions: new Map<string, unknown>(),
  projects: null as unknown,
  providers: null as unknown,
  config: null as unknown,
  candidates: null as unknown,
  createProject: vi.fn(),
  importThreads: vi.fn(),
  refreshProviders: vi.fn(),
  mutateProviderInstance: vi.fn(),
  completeOnboarding: vi.fn(),
  onDone: vi.fn(),
  scan: vi.fn(),
  refreshScan: vi.fn(),
  waitForProject: vi.fn(),
  cloud: false,
  auth: { isLoaded: true, isSignedIn: false, userId: null as string | null },
  linkState: null as unknown,
  linkError: null as string | null,
  refreshLinkState: vi.fn(),
  scanError: null as string | null,
  scanPending: false,
  runningTerminalIds: null as unknown,
  openTerminal: vi.fn(),
  writeTerminal: vi.fn(),
  closeTerminal: vi.fn(),
}));

vi.mock(import("@t3tools/client-runtime/state/session"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    createEnvironmentSessionAtoms: ((runtime: never) => ({
      ...actual.createEnvironmentSessionAtoms(runtime),
      sessionStateAtom: (id: EnvironmentId) => state.sessions.get(id),
    })) as never,
  };
});
vi.mock(import("../../cloud/publicConfig"), async (original) => ({
  ...(await original()),
  hasCloudPublicConfig: () => state.cloud,
}));
vi.mock(import("@clerk/react"), async (original) => ({
  ...(await original()),
  useAuth: (() => state.auth) as never,
}));
vi.mock(import("../clerk/clerkLoadFailure"), async (original) => ({
  ...(await original()),
  useClerkLoadFailed: () => false,
}));
vi.mock(import("../clerk/useT3ConnectAuthPrompt"), async (original) => ({
  ...(await original()),
  useT3ConnectAuthPrompt: (() => ({ openAuthPrompt: () => {} })) as never,
}));
vi.mock(import("../../cloud/cloudLinkState"), async (original) => {
  const { useAtomValue } = await import("@effect/atom-react");
  return {
    ...(await original()),
    useCloudLinkState: (() => ({
      data: useAtomValue(state.linkState as Atom.Atom<EnvironmentCloudLinkStateResult | null>),
      error: state.linkError,
      isPending: false,
      refresh: state.refreshLinkState,
    })) as never,
  };
});
vi.mock(import("../../onboarding/firstRun"), async (original) => ({
  ...(await original()),
  completeOnboarding: state.completeOnboarding,
}));
vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: (() => ({
    environments: [{ environmentId: "primary", label: "primary" }],
  })) as never,
  usePrimaryEnvironmentId: (() => "primary") as never,
}));
vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      providersValueAtom: (() => state.providers) as never,
      configValueAtom: (() => state.config) as never,
      refreshProviders: "refreshProviders" as never,
      mutateProviderInstance: "mutateProviderInstance" as never,
    },
  };
});
vi.mock(import("../../state/entities"), async (original) => {
  const { useAtomValue } = await import("@effect/atom-react");
  return {
    ...(await original()),
    useProjects: (() => useAtomValue(state.projects as Atom.Atom<Project[]>)) as never,
    readProjects: (() => appAtomRegistry.get(state.projects as Atom.Atom<Project[]>)) as never,
    waitForProject: ((ref: unknown) => state.waitForProject(ref)) as never,
  };
});
vi.mock(import("../../state/projects"), async (original) => ({
  ...(await original()),
  projectEnvironment: { create: "createProject" } as never,
}));
vi.mock(import("../../state/agentSessions"), async (original) => ({
  ...(await original()),
  agentSessionImport: "importThreads" as never,
}));
vi.mock(import("../../onboarding/useProjectScans"), async (original) => {
  const { useAtomValue } = await import("@effect/atom-react");
  return {
    ...(await original()),
    useProjectScans: (ids: readonly EnvironmentId[]) => {
      const candidates = useAtomValue(
        state.candidates as Atom.Atom<AgentSessionProjectCandidate[]>,
      );
      return ids.map((environmentId) => {
        state.scan({ environmentId });
        return {
          environmentId,
          data: (state.scanPending ? null : { candidates, truncated: false }) as never,
          isPending: state.scanPending,
          error: state.scanError,
          refresh: state.refreshScan,
        };
      });
    },
  };
});
vi.mock(import("../../state/terminal"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    terminalEnvironment: {
      ...actual.terminalEnvironment,
      open: "openTerminal",
      write: "writeTerminal",
      close: "closeTerminal",
    } as never,
  };
});
vi.mock(import("../../state/terminalSessions"), async (original) => {
  const { useAtomValue } = await import("@effect/atom-react");
  return {
    ...(await original()),
    useThreadRunningTerminalIds: (() =>
      useAtomValue(state.runningTerminalIds as Atom.Atom<ReadonlyArray<string>>)) as never,
  };
});
vi.mock(import("../ThreadTerminalDrawer"), async (original) => ({
  ...(await original()),
  TerminalViewport: () => <div />,
}));
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((
    command:
      | "createProject"
      | "importThreads"
      | "refreshProviders"
      | "mutateProviderInstance"
      | "openTerminal"
      | "writeTerminal"
      | "closeTerminal",
  ) => state[command]) as never,
}));

import { welcomeImportSelectionKey } from "../../onboarding/welcomeState";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { initializeBuildUsage } from "../../buildUsage";
import { WelcomePage } from "./WelcomePage";

// The app settles this at startup.
initializeBuildUsage();

const primaryId = EnvironmentId.make("primary");
const readyClaude: ServerProvider = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  driver: ProviderDriverKind.make("claudeAgent"),
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-01-01T00:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
};

function session(scopes: ReadonlyArray<AuthEnvironmentScope>): AuthSessionState {
  return {
    authenticated: true,
    scopes: [AuthOrchestrationReadScope, ...scopes],
    auth: {
      policy: "remote-reachable",
      bootstrapMethods: ["one-time-token"],
      sessionMethods: ["bearer-access-token"],
      sessionCookieName: "t3_session",
    },
  };
}

function sessionAtom(environmentId: EnvironmentId) {
  return state.sessions.get(environmentId) as Atom.Writable<SessionResult>;
}

function projectsAtom() {
  return state.projects as Atom.Writable<ReadonlyArray<Project>>;
}

function candidatesAtom() {
  return state.candidates as Atom.Writable<ReadonlyArray<AgentSessionProjectCandidate>>;
}

function setGrant(environmentId: EnvironmentId, allowed: boolean) {
  appAtomRegistry.set(
    sessionAtom(environmentId),
    AsyncResult.success(session(allowed ? [AuthOrchestrationOperateScope] : [])),
  );
}

// Default selection only picks recently active projects, so pin "now".
const NOW = Date.parse("2026-01-01T00:00:00.000Z");

function candidate(
  path: string,
  overrides: Partial<AgentSessionProjectCandidate> = {},
): AgentSessionProjectCandidate {
  return {
    path,
    title: path.split("/").at(-1)!,
    sources: ["codex"],
    threadCount: 10,
    lastActiveAt: new Date(NOW - 60_000).toISOString(),
    alreadyImported: false,
    ...overrides,
  };
}

function recordProject({ environmentId, input }: CreateProjectInput) {
  appAtomRegistry.set(projectsAtom(), [
    ...appAtomRegistry.get(projectsAtom()),
    { id: input.projectId, environmentId, workspaceRoot: input.workspaceRoot },
  ]);
  return AsyncResult.success(undefined);
}

// Resolves once the project reaches the mocked projects atom; the real helper's timeout is
// replaced per test with a rejection.
function waitForRecordedProject(ref: { environmentId: EnvironmentId; projectId: string }) {
  const find = () =>
    appAtomRegistry
      .get(projectsAtom())
      .find(
        (project) => project.id === ref.projectId && project.environmentId === ref.environmentId,
      );
  return new Promise<Project>((resolve) => {
    const current = find();
    if (current) return resolve(current);
    const unsubscribe = appAtomRegistry.subscribe(projectsAtom(), () => {
      const project = find();
      if (!project) return;
      unsubscribe();
      resolve(project);
    });
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

function pageText() {
  return document.body.textContent ?? "";
}

function button(label: string) {
  const found = [...document.querySelectorAll("button")].find(
    (element) => element.textContent?.trim() === label,
  );
  if (!found) throw new Error(`Missing button: ${label}`);
  return found;
}

async function click(label: string) {
  const target = button(label);
  expect(target.disabled).toBe(false);
  await act(async () => target.click());
}

// Agent history is read only after "Find my projects", so most cases press it right away.
async function mountWelcome({ findProjects = true, firstRun = false } = {}) {
  await using stack = new AsyncDisposableStack();
  const screen = stack.use(
    await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <WelcomePage firstRun={firstRun} environmentId={primaryId} onDone={state.onDone} />
      </RegistryContext.Provider>,
    ),
  );
  if (findProjects && pageText().includes("Find my projects")) await click("Find my projects");
  const owned = stack.move();
  return Object.assign(screen, { [Symbol.asyncDispose]: () => owned.disposeAsync() });
}

// The mocked modules read `state`, so every test starts by replacing all of it.
// Returns the clock spy so each test can `using` it; the spy would otherwise outlive the test.
function setup() {
  const now = vi.spyOn(Date, "now").mockReturnValue(NOW);
  state.sessions.clear();
  for (const id of [primaryId]) {
    state.sessions.set(
      id,
      Atom.make<SessionResult>(AsyncResult.success(session([AuthOrchestrationOperateScope]))).pipe(
        Atom.keepAlive,
      ),
    );
  }
  state.projects = Atom.make<ReadonlyArray<Project>>([]).pipe(Atom.keepAlive);
  state.providers = Atom.make<ReadonlyArray<ServerProvider>>([readyClaude]).pipe(Atom.keepAlive);
  state.config = Atom.make(null).pipe(Atom.keepAlive);
  state.candidates = Atom.make<ReadonlyArray<AgentSessionProjectCandidate>>([
    candidate("/projects/first"),
    candidate("/projects/second"),
  ]).pipe(Atom.keepAlive);
  state.createProject
    .mockReset()
    .mockImplementation(async (input: CreateProjectInput) => recordProject(input));
  state.importThreads
    .mockReset()
    .mockResolvedValue(AsyncResult.success({ importedCount: 1, skippedCount: 0 }));
  state.refreshProviders.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.mutateProviderInstance.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.completeOnboarding.mockReset().mockResolvedValue(undefined);
  state.onDone.mockReset();
  state.scan.mockReset();
  state.refreshScan.mockReset();
  state.waitForProject.mockReset().mockImplementation(waitForRecordedProject);
  state.cloud = false;
  state.auth = { isLoaded: true, isSignedIn: false, userId: null };
  state.linkState = Atom.make<EnvironmentCloudLinkStateResult | null>(null).pipe(Atom.keepAlive);
  state.linkError = null;
  state.refreshLinkState.mockReset();
  state.scanError = null;
  state.scanPending = false;
  state.runningTerminalIds = Atom.make<ReadonlyArray<string>>([]).pipe(Atom.keepAlive);
  for (const command of [state.openTerminal, state.writeTerminal, state.closeTerminal]) {
    command.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  }
  localStorage.removeItem(welcomeImportSelectionKey(primaryId));
  return now;
}

it.each([1320, 375])(
  "lets a new creator explore or skip the tour without starting anything at %i px",
  async (width) => {
    using _now = setup();
    const { innerWidth, innerHeight } = window;
    await using _viewport = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 820);
    await using screen = await mountWelcome({ firstRun: true, findProjects: false });
    const start = screen.getByRole("button", { name: "Take a tour" });
    const tour = page.getByRole("dialog");
    const press = (name: string) => tour.getByRole("button", { name, exact: true }).click();
    const check = async (title: string) => {
      await expect.element(tour.getByRole("heading", { name: title })).toBeVisible();
      const el = tour.element();
      expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth);
      expect(el.getBoundingClientRect().right).toBeLessThanOrEqual(width);
    };
    await start.click();
    await check("Start with an idea");
    await press("Just prompt");
    await expect.element(tour.getByText(/your description/)).toBeVisible();
    await press("Skip tour");
    await expect.element(tour).not.toBeInTheDocument();
    await start.click();
    await expect.element(tour.getByText(/questions/)).toBeVisible();
    await press("Next");
    await check("Meet your crew");
    await press("Quest log");
    await expect.element(tour.getByText(/current goal/)).toBeVisible();
    await press("Next");
    await check("Explore the game panel");
    await press("Game tools");
    await expect.element(tour.getByText(/plug/)).toBeVisible();
    await press("Assets");
    await expect.element(tour.getByText(/Keep or Redo/)).toBeVisible();
    await press("Next");
    await check("Play and give feedback");
    await userEvent.keyboard("{F8}");
    await expect.element(tour.getByText("Make the first turn wider.")).toBeVisible();
    await expect.element(tour.getByText(/In your game, type or dictate a note/)).toBeVisible();
    await check("Play and give feedback");
    await press("Back");
    await check("Explore the game panel");
    await press("Next");
    await press("Done");
    await expect.element(tour).not.toBeInTheDocument();
    expect(state.completeOnboarding).not.toHaveBeenCalled();
    expect(state.createProject).not.toHaveBeenCalled();
    expect(state.scan).not.toHaveBeenCalled();
    expect(state.onDone).not.toHaveBeenCalled();
  },
);

it.each([true, false])(
  "hands off only the latest idea once setup succeeds (agent ready: %s)",
  async (ready) => {
    using _now = setup();
    if (!ready)
      appAtomRegistry.set(state.providers as Atom.Writable<ReadonlyArray<ServerProvider>>, []);
    await using screen = await mountWelcome({ firstRun: true, findProjects: false });
    const field = screen.getByRole("textbox", { name: "What game do you want to make?" });
    const idea = "An arcade on a comet";
    await field.fill(idea);
    await click("Take a tour");
    await page.getByRole("button", { name: "Skip tour" }).click();
    await expect.element(field).toHaveValue(idea);
    await click("Get started");
    await click("Edit idea");
    await expect.element(field).toHaveValue(idea);
    const edited = idea + "\nRace the sunset";
    await field.fill(edited);
    await click("Get started");
    const finish = ready ? "Start" : "Start without an agent";
    state.completeOnboarding.mockRejectedValueOnce(new Error("save failed"));
    await click(finish);
    expect(state.onDone).not.toHaveBeenCalled();
    await click(finish);
    await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledExactlyOnceWith(undefined, edited));
    expect(state.createProject).not.toHaveBeenCalled();
    expect(state.scan).not.toHaveBeenCalled();
  },
);

it("keeps dictation in the welcome field and waits for the transcript before setup", async () => {
  using _now = setup();
  const previous = getClientSettings();
  const audio = new AudioContext();
  await using _cleanup = {
    [Symbol.asyncDispose]: async () => {
      chooseAudioDestination(null);
      __setClientSettingsForTests(previous);
      await audio.close();
    },
  };
  __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  // Silent synthetic signal. The recorder is its only destination.
  const tone = audio.createOscillator();
  const recording = audio.createMediaStreamDestination();
  tone.connect(recording);
  tone.start();
  using mic = vi.spyOn(navigator.mediaDevices, "getUserMedia").mockResolvedValue(recording.stream);
  const transcript = Promise.withResolvers<{ ok: true; value: string }>();
  using _device = stubGlobal("desktopBridge", {
    getClientPlatform: () => "darwin",
    getLocalEnvironmentEnabled: () => false,
    getLocalEnvironmentBootstraps: () => [],
    appleSpeech: {
      supportedLocales: async () => ["en-US"],
      prepare: async () => ({ ok: true, value: "en-US" }),
      transcribe: () => transcript.promise,
    },
  });
  chooseAudioDestination({ kind: "device" });
  await using screen = await mountWelcome({ firstRun: true, findProjects: false });
  const control = (name: string) => screen.getByRole("button", { name, exact: true });
  const field = screen.getByRole("textbox", { name: "What game do you want to make?" });
  expect(mic).not.toHaveBeenCalled();
  await control("Start voice input").click();
  await audio.resume();
  await expect.element(screen.getByText("Recording", { exact: true })).toBeVisible();
  await expect.element(control("Get started")).toBeDisabled();
  await expect.element(control("Take a tour")).toBeDisabled();
  expect(screen.container.querySelector('[role="status"] canvas')).not.toBeNull();
  await control("Stop voice input").click();
  await expect.element(screen.getByText("Transcribing…", { exact: true })).toBeVisible();
  await expect.element(control("Get started")).toBeDisabled();
  const idea = "Race across the rooftops";
  await act(async () => transcript.resolve({ ok: true, value: idea }));
  await expect.element(field).toHaveValue(idea);
  expect(state.completeOnboarding).not.toHaveBeenCalled();
  await click("Get started");
  await click("Start");
  await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledExactlyOnceWith(undefined, idea));
  expect(state.createProject).not.toHaveBeenCalled();
});

it("leaves a blank welcome idea on the ordinary home path", async () => {
  using _now = setup();
  await using screen = await mountWelcome({ firstRun: true, findProjects: false });
  await screen.getByRole("textbox").fill("  \n");
  await click("Get started");
  await click("Start");
  await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledExactlyOnceWith(undefined));
  expect(state.createProject).not.toHaveBeenCalled();
});

it("prioritizes a chosen import over a welcome idea even if its project is slow", async () => {
  using _now = setup();
  appAtomRegistry.set(candidatesAtom(), [candidate("/projects/first")]);
  state.waitForProject.mockRejectedValueOnce(new Error("timeout"));
  await using screen = await mountWelcome({ firstRun: true, findProjects: false });
  await screen.getByRole("textbox").fill("A game for later");
  await click("Get started");
  await click("Find my projects");
  await vi.waitFor(() => button("Import 1 project and start"));
  await click("Import 1 project and start");
  await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledExactlyOnceWith(undefined));
  expect(state.waitForProject).toHaveBeenCalledOnce();
  expect(state.createProject).toHaveBeenCalledOnce();
});

it("can still edit the idea after choosing projects", async () => {
  using _now = setup();
  await using screen = await mountWelcome({ firstRun: true, findProjects: false });
  const field = screen.getByRole("textbox", { name: "What game do you want to make?" });
  await field.fill("A kite war");
  await click("Get started");
  await click("Find my projects");
  await vi.waitFor(() => button("Import 2 projects and start"));
  // The folder's own checkbox clears both projects.
  await screen.getByRole("checkbox").first().click();
  await vi.waitFor(() => button("Start"));
  await click("Edit idea");
  await expect.element(field).toHaveValue("A kite war");
  await field.fill("A kite war over the sea");
  await click("Get started");
  await expect.element(screen.getByText("A kite war over the sea")).toBeVisible();
  // The project choice survives the detour.
  await click("Start");
  await vi.waitFor(() =>
    expect(state.onDone).toHaveBeenCalledExactlyOnceWith(undefined, "A kite war over the sea"),
  );
});

it("finds projects without consenting to agent usage access", async () => {
  using _now = setup();
  appAtomRegistry.set(state.config as Atom.Writable<unknown>, {
    environment: { platform: { os: "darwin" } },
    settings: { providerInstances: {} },
  });
  await using _screen = await mountWelcome({ findProjects: false });
  expect(state.scan).not.toHaveBeenCalled();
  await click("Find my projects");
  await vi.waitFor(() => button("Import 2 projects and start"));
  expect(state.mutateProviderInstance).not.toHaveBeenCalled();
});

it("can include usage stats when explicitly selected before finding projects", async () => {
  using _now = setup();
  appAtomRegistry.set(state.config as Atom.Writable<unknown>, {
    environment: { platform: { os: "darwin" } },
    settings: { providerInstances: {} },
  });
  await using _screen = await mountWelcome({ findProjects: false });
  expect(pageText()).toContain("Bring in your projects");
  const checkbox = document.getElementById("welcome-usage-access-" + primaryId);
  if (!checkbox) throw new Error("Missing usage access checkbox");
  await act(async () => checkbox.click());
  expect(state.scan).not.toHaveBeenCalled();

  await click("Find my projects");
  expect(state.scan).toHaveBeenCalledWith({ environmentId: primaryId });
  expect(state.mutateProviderInstance).toHaveBeenCalledWith({
    environmentId: primaryId,
    input: {
      patch: {},
      providerInstanceMutation: {
        operation: "upsert",
        instanceId: readyClaude.instanceId,
        instance: { driver: readyClaude.driver, usageAccess: "allowed" },
      },
    },
  });
  await vi.waitFor(() => button("Import 2 projects and start"));
});

it("completes accepted imports when permission is revoked after the final server write", async () => {
  using _now = setup();
  appAtomRegistry.set(candidatesAtom(), [candidate("/projects/first")]);
  const imported = deferred<{ importedCount: number; skippedCount: number }>();
  state.importThreads.mockImplementationOnce(async () =>
    AsyncResult.success(await imported.promise),
  );
  await using _screen = await mountWelcome();
  await click("Import 1 project and start");
  await act(async () => {
    setGrant(primaryId, false);
    imported.resolve({ importedCount: 1, skippedCount: 0 });
    await imported.promise;
  });
  expect(state.createProject).toHaveBeenCalledOnce();
  expect(state.importThreads).toHaveBeenCalledOnce();
  expect(state.completeOnboarding).toHaveBeenCalledOnce();
  expect(state.onDone).toHaveBeenCalledOnce();
});

it("offers one way to finish setup when no agent is ready", async () => {
  using _now = setup();
  appAtomRegistry.set(state.providers as Atom.Writable<ReadonlyArray<ServerProvider>>, []);
  await using _screen = await mountWelcome();
  expect(button("Start without an agent").disabled).toBe(false);
  expect(
    [...document.querySelectorAll("button")].some((element) => element.textContent === "Start"),
  ).toBe(false);
  // With no agent turned on there is no history to look through.
  expect(pageText()).not.toContain("Find my projects");
  expect(state.scan).not.toHaveBeenCalled();

  await click("Start without an agent");
  await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledOnce());
  expect(state.createProject).not.toHaveBeenCalled();
});

it("checks an agent again once its install command finishes in the setup terminal", async () => {
  using _now = setup();
  appAtomRegistry.set(
    sessionAtom(primaryId),
    AsyncResult.success(session([AuthOrchestrationOperateScope, AuthTerminalOperateScope])),
  );
  appAtomRegistry.set(state.config as Atom.Writable<unknown>, {
    cwd: "/Users/dev",
    environment: { platform: { os: "darwin" } },
    keybindings: [],
    settings: { providerInstances: {}, projectSettingsOverrides: {} },
  });
  appAtomRegistry.set(state.providers as Atom.Writable<ReadonlyArray<ServerProvider>>, [
    { ...readyClaude, installed: false, status: "error", auth: { status: "unknown" } },
  ]);
  await using _screen = await mountWelcome();
  // An older server cannot install Claude Code itself, so its install step opens the terminal.
  await vi.waitFor(() => button("Set up"));
  await click("Set up");
  await click("Open terminal");
  await vi.waitFor(() => expect(state.writeTerminal).toHaveBeenCalledOnce());
  const { terminalId } = state.openTerminal.mock.calls[0]![0].input;
  const runningTerminalIds = state.runningTerminalIds as Atom.Writable<ReadonlyArray<string>>;
  const recheck = { environmentId: primaryId, input: { instanceId: readyClaude.instanceId } };

  await act(async () => appAtomRegistry.set(runningTerminalIds, [terminalId]));
  expect(state.refreshProviders).not.toHaveBeenCalledWith(recheck);
  // The shell stays open at its prompt after the install, so only the command exits.
  await act(async () => appAtomRegistry.set(runningTerminalIds, []));
  expect(state.refreshProviders).toHaveBeenCalledWith(recheck);
  expect(state.closeTerminal).not.toHaveBeenCalled();
});
