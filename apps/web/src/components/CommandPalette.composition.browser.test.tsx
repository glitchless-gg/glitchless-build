import "~/index.css";
import * as Cause from "effect/Cause";
import { StrictMode } from "react";
import { WelcomeGameHandoff } from "./onboarding/WelcomeGameHandoff";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { act, render } from "../../test/render";
import { CommandPalette } from "./CommandPalette";
import { NoProjectsHero } from "./NoProjectsHero";
import { SidebarProvider } from "./ui/sidebar";
import { openCommandPalette, openNewGame, openWelcomeGame } from "../commandPaletteBus";
import { dispatchCommandPalette } from "../commandPaletteStore";
import { DraftId } from "../composerDraftStore";
import { primaryServerKeybindingsAtom } from "../state/server";
import { filesystemEnvironment } from "../state/filesystem";
import { projectEnvironment } from "../state/projects";
import { sourceControlEnvironment } from "../state/sourceControl";

const createdProject = {
  _tag: "Success",
  value: { projectId: "project-created", workspaceRoot: "/workspace/new-project" },
} as const;

const scopes = vi.hoisted(() => ({
  denied: undefined as string | undefined,
  sourceControl: undefined as unknown,
  isBrowsePending: false,
  lookupRepository: vi.fn(),
  hasRemote: false,
  heavyWork: null as string | null,
  browse: vi.fn().mockResolvedValue({ _tag: "Success", value: { entries: [] } }),
  moveWorkspace: vi.fn().mockResolvedValue({ _tag: "Success" }),
  createNewProject: vi.fn<() => Promise<typeof createdProject>>(),
  openDraft: vi.fn<(projectRef?: ReturnType<typeof scopeProjectRef>) => Promise<void>>(),
  addProject:
    vi.fn<
      (command?: {
        readonly environmentId: EnvironmentId;
        readonly input: { readonly projectId: ProjectId; readonly workspaceRoot: string };
      }) => Promise<{ _tag: "Success"; value: Partial<EnvironmentProject> }>
    >(),
  waitForProject: vi.fn<() => Promise<EnvironmentProject | undefined>>(),
}));
const setup = (deniedScope?: string, sourceControl?: unknown, isBrowsePending = false) => {
  scopes.denied = deniedScope;
  scopes.sourceControl = sourceControl;
  scopes.hasRemote = false;
  scopes.heavyWork = null;
  scopes.browse.mockClear();
  scopes.moveWorkspace.mockClear();
  scopes.createNewProject.mockReset().mockResolvedValue(createdProject);
  scopes.openDraft.mockReset().mockResolvedValue(undefined);
  scopes.addProject.mockReset().mockResolvedValue({
    _tag: "Success",
    value: { id: ProjectId.make("project-cloned") },
  });
  scopes.isBrowsePending = isBrowsePending;
  scopes.waitForProject.mockReset().mockResolvedValue(undefined);
};

vi.mock("@effect/atom-react", async (original) => ({
  ...(await original<typeof import("@effect/atom-react")>()),
  useAtomValue: (atom: unknown) =>
    atom === primaryServerKeybindingsAtom ? DEFAULT_RESOLVED_KEYBINDINGS : [],
}));
vi.mock("../hooks/useTheme", () => ({
  useRenderedAppearance: () => "light",
  useTheme: () => ({ theme: "t3-chat", resolvedTheme: "light", appearanceMode: "light" }),
}));
vi.mock("../hooks/useCustomThemes", () => ({ useCustomThemes: () => [] }));
vi.mock("../hooks/useEnvironmentTheme", () => ({ useEnvironmentThemeDefinitions: () => [] }));
vi.mock("../hooks/useSettings", async (original) => ({
  ...(await original<typeof import("../hooks/useSettings")>()),
  useClientSettings: () => DEFAULT_CLIENT_SETTINGS,
  useUpdateEnvironmentSettings: () => () => undefined,
}));
vi.mock("../hooks/useScratchProject", () => ({
  useScratchProject: () => ({ scratchEnvironmentId: () => null }),
}));
vi.mock("../hooks/useHandleNewThread", () => ({
  useHandleNewThread: () => ({
    activeDraftThread: null,
    activeThread: null,
    defaultProjectRef: null,
    handleNewThread: scopes.openDraft,
  }),
  useNewThreadHandler: () => async () => undefined,
}));
vi.mock("../hooks/useOpenPanelPullRequestUrl", () => ({ useOpenPanelPullRequestUrl: () => null }));
vi.mock("../connection/useDesktopLocalBootstraps", () => ({ useDesktopLocalBootstraps: () => [] }));
vi.mock("../state/use-atom-command", () => ({
  // The add-project destination step starts a clone and follows its project id.
  useAtomCommand: (command: unknown) =>
    command === projectEnvironment.createNew
      ? scopes.createNewProject
      : command === projectEnvironment.create
        ? scopes.addProject
        : command === projectEnvironment.moveThreadWorkspace
          ? scopes.moveWorkspace
          : async () => ({ _tag: "Success", value: { projectId: "project-cloned" } }),
}));
vi.mock("../state/use-atom-query-runner", () => ({
  // Doubles as the add-project folder scan, which finds nothing to track.
  useAtomQueryRunner: (family: unknown) =>
    family === sourceControlEnvironment.repository ? scopes.lookupRepository : scopes.browse,
}));
vi.mock("../state/environments", async (original) => {
  const environments = () => [
    {
      environmentId: "local",
      label: "Local",
      connection: { phase: "connected" },
      entry: { target: { _tag: "PrimaryConnectionTarget" } },
      serverConfig: {
        environment: { platform: { os: "linux" }, capabilities: { projectCloneTracking: true } },
        settings: {
          addProjectBaseDirectory: "/workspace/",
          heavyWorkEnvironmentId: scopes.heavyWork,
        },
        newProjectsRoot: "/workspace/",
      },
    },
    ...(scopes.hasRemote
      ? [
          {
            environmentId: "remote",
            label: "Build machine",
            connection: { phase: "connected" },
            entry: { target: { _tag: "BearerConnectionTarget", connectionId: "saved:remote" } },
            serverConfig: {
              environment: { platform: { os: "linux" }, capabilities: {} },
              settings: { addProjectBaseDirectory: "/remote/" },
              newProjectsRoot: "/remote/",
            },
          },
        ]
      : []),
  ];
  const readEnvironment = (id: string | null) =>
    environments().find((env) => env.environmentId === id) ?? null;
  return {
    ...(await original<typeof import("../state/environments")>()),
    useEnvironments: () => ({ environments: environments() }),
    useEnvironment: readEnvironment,
    readEnvironment,
    usePrimaryEnvironmentId: () => "local",
    usePrimaryEnvironment: () => readEnvironment("local"),
    useEnvironmentProviders: () => new Map(),
  };
});
vi.mock("../state/entities", async (original) => ({
  ...(await original<typeof import("../state/entities")>()),
  useProjects: () => [],
  useThreadShells: () => [],
  useVisibleThreadShells: () => [],
  useHiddenThreadKeys: () => new Set(),
  useAnyEnvironmentHiding: () => false,
  useEnvironmentThreadRefs: () => [],
  useServerConfigs: () => new Map(),
  waitForProject: scopes.waitForProject,
}));
vi.mock("../state/queries", async (original) => ({
  ...(await original<typeof import("../state/queries")>()),
  useThreadSearch: (_environmentIds: unknown, query: string) => ({
    matches: [],
    query,
    isPending: false,
    isSettled: true,
    failed: false,
  }),
}));
vi.mock("../state/session", async (original) => ({
  ...(await original<typeof import("../state/session")>()),
  useEnvironmentScope: (_environmentId: unknown, scope: string) => scope !== scopes.denied,
  readEnvironmentScope: () => true,
}));
vi.mock("../state/filesystem", async (original) => ({
  ...(await original<typeof import("../state/filesystem")>()),
  useFilesystemReadAccess: () => ({ canReadFiles: true, isPending: false, error: null }),
}));
vi.mock("../state/query", async (original) => ({
  ...(await original<typeof import("../state/query")>()),
  useEnvironmentQuery: (atom: unknown) => {
    const remoteBrowse = (partialPath: string) =>
      filesystemEnvironment.browse({
        environmentId: EnvironmentId.make("remote"),
        input: { partialPath },
      });
    const data =
      scopes.hasRemote && atom === remoteBrowse("/remote/")
        ? { parentPath: "/remote", entries: [{ name: "app", fullPath: "/remote/app" }] }
        : scopes.hasRemote && atom === remoteBrowse("/remote/app/")
          ? { parentPath: "/remote/app", entries: [] }
          : scopes.sourceControl;
    return { data, isLoading: false, isPending: scopes.isBrowsePending };
  },
}));
vi.mock("./settings/useAvailableSettingsSearchItems", () => ({
  useAvailableSettingsSearchItems: () => [],
}));

async function submitProjectAdd(source: string, input: string, draftId?: DraftId) {
  await act(() => openCommandPalette({ open: "add-project", ...(draftId && { draftId }) }));
  await page.getByText(source, { exact: true }).click();
  await page.getByRole("combobox").fill(input);
  await userEvent.keyboard("{Enter}");
}

const environmentId = EnvironmentId.make("local");

it("hands off after the home palette mounts once, including in Strict Mode", async () => {
  setup();
  const clear = vi.fn();
  const draft = { environmentId, idea: "Fly a paper plane" };
  await using _screen = await render(
    <StrictMode>
      <CommandPalette>{null}</CommandPalette>
      <WelcomeGameHandoff draft={draft} onHome clear={clear} />
    </StrictMode>,
  );
  await expect
    .element(page.getByRole("textbox", { name: "What do you want to make?" }))
    .toHaveValue(draft.idea);
  expect(clear).toHaveBeenCalledExactlyOnceWith(null);
  expect(scopes.createNewProject).not.toHaveBeenCalled();
  expect(scopes.openDraft).not.toHaveBeenCalled();
});

it("opens the welcome idea once on its own computer and waits for the creator", async () => {
  setup();
  scopes.hasRemote = true;
  const idea = "Make a moon racer in Godot";
  expect(openWelcomeGame({ environmentId, idea })).toBe(false);
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() => {
    expect(openWelcomeGame({ environmentId, idea: "    " })).toBe(false);
    expect(openWelcomeGame({ environmentId: EnvironmentId.make("remote"), idea })).toBe(false);
    expect(openWelcomeGame({ environmentId, idea })).toBe(true);
  });
  const field = page.getByRole("textbox", { name: "What do you want to make?" });
  await expect.element(field).toHaveValue(idea);
  await page.getByText("Options", { exact: true }).click();
  await expect.element(page.getByRole("combobox", { name: "Computer" })).not.toBeInTheDocument();
  const name = page.getByRole("textbox", { name: "Game name" });
  await expect.element(name).toHaveValue("Moon Racer");
  await expect
    .element(page.getByRole("button", { name: "Godot" }))
    .toHaveAttribute("aria-pressed", "true");

  await field.fill("Make a comet derby");
  expect(openWelcomeGame({ environmentId, idea })).toBe(false);
  await expect.element(name).toHaveValue("Comet Derby");
  await expect
    .element(page.getByRole("button", { name: "Browser" }))
    .toHaveAttribute("aria-pressed", "true");
  await expect.element(page.getByRole("button", { name: /Guided setup/ })).toBeEnabled();
  await expect.element(page.getByRole("button", { name: /Just prompt/ })).toBeEnabled();
  await page.getByRole("button", { name: "Back" }).click();
  await page.getByRole("button", { name: /New game/ }).click();
  await expect.element(field).toHaveValue("Make a comet derby");
  expect(scopes.createNewProject).not.toHaveBeenCalled();
  expect(scopes.openDraft).not.toHaveBeenCalled();
});

it("starts a new game on the computer that does the heavy work, and lets you pick another", async () => {
  setup();
  scopes.hasRemote = true;
  scopes.heavyWork = "remote";
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() => expect(openNewGame(environmentId)).toBe(true));
  await page.getByText("Options", { exact: true }).click();
  const computer = page.getByRole("combobox", { name: "Computer" });
  await expect.element(computer).toHaveValue("remote");
  await computer.selectOptions("local");
  await expect.element(computer).toHaveValue("local");
});

it("opens an empty New game form on the computer that was just added", async () => {
  setup();
  scopes.hasRemote = true;
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() =>
    dispatchCommandPalette({
      _tag: "OpenWelcomeGame",
      draft: { environmentId: EnvironmentId.make("remote"), idea: "" },
    }),
  );
  await expect
    .element(page.getByRole("textbox", { name: "What do you want to make?" }))
    .toHaveValue("");
  await page.getByText("Options", { exact: true }).click();
  await expect.element(page.getByRole("combobox", { name: "Computer" })).toHaveValue("remote");
});

it("opens Add a computer from the palette", async () => {
  setup();
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() => openCommandPalette({ query: "> second" }));
  await page.getByText("Add a computer", { exact: true }).click();
  await expect.element(page.getByRole("dialog", { name: "Add a computer" })).toBeVisible();
});

it("keeps a welcome idea whose form could not open for the next New game", async () => {
  setup();
  const draft = { environmentId, idea: "Fly a paper plane" };
  await using _screen = await render(
    <>
      <CommandPalette>{null}</CommandPalette>
      <WelcomeGameHandoff draft={draft} onHome={false} clear={vi.fn()} />
    </>,
  );
  await act(() => expect(openNewGame(environmentId)).toBe(true));
  await expect
    .element(page.getByRole("textbox", { name: "What do you want to make?" }))
    .toHaveValue(draft.idea);
});

it("goes from Start with an idea straight to the New game form", async () => {
  setup();
  await using _screen = await render(
    <SidebarProvider>
      <CommandPalette>
        <NoProjectsHero />
      </CommandPalette>
    </SidebarProvider>,
  );
  await page.getByRole("button", { name: "Start with an idea" }).click();
  await expect
    .element(page.getByRole("textbox", { name: "What do you want to make?" }))
    .toHaveValue("");
  expect(scopes.openDraft).not.toHaveBeenCalled();
});

it("keeps an unstarted idea when the New game form closes, until it becomes a game", async () => {
  setup();
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  const field = page.getByRole("textbox", { name: "What do you want to make?" });
  const close = async () => {
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect.element(field).not.toBeInTheDocument();
  };
  const reopen = () => vi.waitFor(() => act(() => expect(openNewGame(environmentId)).toBe(true)));
  await reopen();
  await expect.element(field).toHaveValue("");
  await field.fill("A lighthouse that fights storms");
  await close();
  await reopen();
  await expect.element(field).toHaveValue("A lighthouse that fights storms");

  scopes.createNewProject.mockResolvedValueOnce({
    _tag: "Failure",
    cause: Cause.fail(new Error("disk full")),
  } as never);
  const start = page.getByRole("button", { name: /Just prompt/ });
  await start.click();
  await vi.waitFor(() => expect(scopes.createNewProject).toHaveBeenCalledOnce());
  await expect.element(field).toHaveValue("A lighthouse that fights storms");
  await close();
  await reopen();
  await expect.element(field).toHaveValue("A lighthouse that fights storms");
  await start.click();
  await vi.waitFor(() => expect(scopes.createNewProject).toHaveBeenCalledTimes(2));
  await expect.element(field).not.toBeInTheDocument();
  await reopen();
  await expect.element(field).toHaveValue("");
});

it.each([
  {
    submits: ["next", "right"],
    replies: [
      ["next", 0],
      ["right", 1],
    ],
    opens: "right",
  },
] as const)("opens only the newest folder when replies arrive %j", async (row) => {
  setup();
  const pending = new Map<string, PromiseWithResolvers<void>>();
  scopes.addProject.mockImplementation(async (command) => {
    if (!command) throw new Error("Missing create command");
    const reply = Promise.withResolvers<void>();
    pending.set(command.input.workspaceRoot, reply);
    await reply.promise;
    return { _tag: "Success", value: { id: command.input.projectId } };
  });
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  const [first, ...rest] = row.submits;
  await submitProjectAdd("Local folder", `/workspace/${first}`);
  for (const name of rest) {
    await page.getByRole("combobox").fill(`/workspace/${name}`);
    await userEvent.keyboard("{Enter}");
  }
  for (const [name, opens] of row.replies) {
    await act(async () => {
      const reply = pending.get(`/workspace/${name}`);
      reply?.resolve();
      await reply?.promise;
    });
    expect(scopes.openDraft).toHaveBeenCalledTimes(opens);
  }
  const creates = scopes.addProject.mock.calls.map(([command]) => command);
  expect(creates.map((command) => [command?.environmentId, command?.input.workspaceRoot])).toEqual([
    [environmentId, "/workspace/next"],
    [environmentId, "/workspace/right"],
  ]);
  const opened = creates.find(
    (command) => command?.input.workspaceRoot === `/workspace/${row.opens}`,
  );
  expect(scopes.openDraft).toHaveBeenLastCalledWith(
    expect.objectContaining({ environmentId, projectId: opened?.input.projectId }),
  );
});
