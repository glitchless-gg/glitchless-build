import { RegistryContext } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  AuthStandardClientScopes,
  type AuthSessionState,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  type McpServers,
  MessageId,
  ProjectId,
  RunId,
  RuntimeRequestId,
  type ServerSettings,
  ThreadId,
} from "@t3tools/contracts";
import { gameProviders, gameServer } from "@t3tools/shared/glitchless";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { serverEnvironment } from "~/state/server";
import { environmentSession } from "~/state/session";
import { render } from "../../../test/render";
import type { ChatMessage } from "../../types";
import { ComposerPendingUserInputPanel } from "../chat/ComposerPendingUserInputPanel";
import { GameContext, type SendFeedback } from "./gameContext";
import { useGameReply } from "./InteractiveReply";

const environmentId = EnvironmentId.make("spending");
const threadRef = scopeThreadRef(environmentId, ThreadId.make("lead"));
const time = "2026-03-01T00:00:00.000Z";
const game = {
  id: ProjectId.make("harbor"),
  environmentId,
  title: "Harbor Run",
  workspaceRoot: "/work/harbor",
  repositoryIdentity: null,
  defaultModelSelection: null,
  createdAt: time,
  updatedAt: time,
  scripts: [],
};
const button = (name: string) => page.getByRole("button", { name, exact: true });

async function show(
  answer: string,
  connected: readonly string[],
  { width = 1120, question = false, request = "Give the boat a proper model." } = {},
) {
  const original = [innerWidth, innerHeight] as const;
  await page.viewport(width, 900);
  const fixed = { skipInitialRun: true };
  const settings: ServerSettings = {
    ...DEFAULT_SERVER_SETTINGS,
    mcpGatewayEnabled: true,
    mcpServers: Object.fromEntries(
      gameProviders.filter(({ id }) => connected.includes(id)).map((p) => [p.id, gameServer(p)]),
    ) as McpServers,
    projectSettingsOverrides: { [game.id]: { spending: { suno: "5 songs" } } },
  };
  const settingsAtom = Atom.make<ServerSettings | null>(settings);
  const read = vi.spyOn(serverEnvironment, "settingsValueAtom").mockReturnValue(settingsAtom);
  const registry = AtomRegistry.make({
    defaultIdleTTL: 60_000,
    initialValues: [
      Atom.initialValue(
        serverEnvironment.updateSettings.permissionAtom(environmentId),
        true,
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
        serverEnvironment.mcpGatewayServers({ environmentId, input: {} }),
        AsyncResult.success({ enabled: true, servers: [] }),
        fixed,
      ),
    ],
  });
  const release = registry.mount(environmentSession.sessionStateAtom(environmentId));
  const patches: unknown[] = [];
  const save = vi
    .spyOn(serverEnvironment.updateSettings, "run")
    .mockImplementation((_registry, { input }) =>
      Effect.sync(() => {
        patches.push(input.patch);
        const next = { ...settings, ...input.patch } as ServerSettings;
        registry.set(settingsAtom, next);
        return next;
      }),
    );
  const send = vi.fn<SendFeedback>(async () => {});
  const onSettings = vi.fn();
  const onAnswer = vi.fn(() => true);
  const message = (role: "user" | "assistant", text: string) => ({
    id: MessageId.make(role),
    threadId: threadRef.threadId,
    runId: RunId.make("run"),
    nodeId: null,
    attachments: [],
    streaming: false,
    createdAt: DateTime.makeUnsafe(time),
    updatedAt: DateTime.makeUnsafe(time),
    role,
    text,
  });
  const ask = {
    ...message("user", request),
    createdBy: "user",
    creationSource: "web",
  } as const;
  const reply = {
    ...message("assistant", answer),
    createdBy: "agent",
    creationSource: "provider",
  } as const;
  function Reply() {
    const result = useGameReply(threadRef, answer, {
      ...reply,
      createdAt: time,
      updatedAt: time,
    } as unknown as ChatMessage);
    return (
      <>
        <p>{result?.text ?? answer}</p>
        {result?.controls}
      </>
    );
  }
  const screen = await render(
    <RegistryContext.Provider value={registry}>
      <GameContext
        value={{
          game,
          threadRef,
          storyMessages: [ask, reply] as never,
          onSendFeedback: question ? undefined : send,
          onSettings,
        }}
      >
        <main className="dark bg-background p-4 text-foreground">
          {question ? (
            <form onSubmit={() => send("submitted")}>
              <ComposerPendingUserInputPanel
                pendingUserInputs={[
                  {
                    requestId: RuntimeRequestId.make("spend"),
                    createdAt: time,
                    dismissible: false,
                    responseCapability: "live",
                    questions: [
                      {
                        id: "spend",
                        header: "Boat model",
                        question: answer,
                        options: Array.from({ length: 6 }, (_, i) => ({
                          label: i ? `Option ${i + 1}` : "Yes, go ahead",
                          description: "",
                        })),
                        multiSelect: false,
                      },
                    ],
                  },
                ]}
                cwd={undefined}
                threadRef={threadRef}
                respondingRequestIds={[]}
                answers={{}}
                questionIndex={0}
                onToggleOption={onAnswer}
                onAdvance={onAnswer}
                onDismiss={onAnswer}
              />
            </form>
          ) : (
            <Reply />
          )}
        </main>
      </GameContext>
    </RegistryContext.Provider>,
  );
  return {
    screen,
    send,
    patches,
    onSettings,
    onAnswer,
    [Symbol.asyncDispose]: async () => {
      await screen[Symbol.asyncDispose]();
      save.mockRestore();
      read.mockRestore();
      release();
      registry.dispose();
      await page.viewport(...original);
    },
  };
}

it.each([1120, 375])(
  "sets a limit beside the request, keeps the others and tells Glitchy to go ahead at %i px",
  async (width) => {
    await using view = await show(
      "The boat needs a real model. Can I spend up to 60 Tripo credits on it?",
      ["tripo", "suno"],
      // Asking for no playtest hides reply extras, never the limits.
      { width, request: "Give the boat a proper model. No playtest needed." },
    );
    const limit = page.getByLabelText("Tripo");
    await expect.element(limit).toHaveValue("");
    await expect.element(page.getByLabelText("Suno")).not.toBeInTheDocument();
    await expect.element(page.getByText(/send this game’s art to it/)).toBeVisible();
    await expect.element(page.getByText(/Build can’t block a charge/)).toBeVisible();
    await limit.fill("60 credits");
    await userEvent.keyboard("{Enter}");
    await button("Tell Glitchy to go ahead").click();
    expect(view.patches).toEqual([
      {
        projectSettingsOverrides: {
          [game.id]: { spending: { suno: "5 songs", tripo: "60 credits" } },
        },
      },
    ]);
    expect(view.send).toHaveBeenCalledExactlyOnceWith(
      "I approve this spending for this game, up to these limits. Tripo: 60 credits. Go ahead.",
    );
    await expect.element(button("Tell Glitchy to go ahead")).not.toBeInTheDocument();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  },
);

it("saves a limit from a question card without answering it", async () => {
  await using view = await show("Can I spend 60 Tripo credits on the boat?", ["tripo"], {
    question: true,
  });
  await page.getByLabelText("Tripo").click();
  // Digits pick an option elsewhere on the card.
  await userEvent.keyboard("61 credits");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText(/Answer above to continue/)).toBeVisible();
  expect(view.patches).toHaveLength(1);
  expect(view.onAnswer).not.toHaveBeenCalled();
  expect(view.send).not.toHaveBeenCalled();
});

it("offers the missing tool or agent where Glitchy names it", async () => {
  {
    await using _view = await show(
      "Suno isn’t connected yet. Can I spend 20 Suno credits once it is?\n[Connect tools](glitchy:tools) [Spending limits](glitchy:spending)",
      ["tripo"],
    );
    await expect.element(button("Connect Suno")).toBeEnabled();
    await expect.element(button("Connect Tripo")).not.toBeInTheDocument();
    // A limit waits until the service it covers is connected.
    await expect.element(page.getByText("Paid tools")).not.toBeInTheDocument();
  }
  await using view = await show("Codex needs you to sign in.\n[AI agents](glitchy:agents)", []);
  await button("Open AI agents").click();
  expect(view.onSettings).toHaveBeenCalledExactlyOnceWith("/settings/providers");
});
