import "~/index.css";
import {
  EnvironmentId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
vi.mock(import("./CommandOutputPanel"), () => ({
  useCommandOutputStreaming: () => true,
  CommandOutputPanel: () => <div>Command output stream</div>,
}));

import { GameContext } from "../games/gameContext";
import { GameTasks } from "../games/GameTasks";
import { render } from "../../../test/render";
import { backgroundWorkNowItems } from "./ThreadActivityBanners";
import { ThreadNow } from "./ThreadNow";

it("offers to open a subagent running in a linked environment", async () => {
  const remoteItemId = TurnItemId.make("subagent-item-1");
  await using screen = await render(
    <ThreadNow
      attention={null}
      goal={null}
      work={
        backgroundWorkNowItems({
          environmentId: EnvironmentId.make("mac"),
          threadId: ThreadId.make("parent"),
          tasks: [
            {
              taskId: "remote-task",
              itemId: remoteItemId,
              kind: "subagent",
              description: "Implement Anzen",
            },
          ],
          turnItems: [
            {
              id: remoteItemId,
              threadId: ThreadId.make("parent"),
              runId: null,
              nodeId: null,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 1,
              status: "running",
              title: "Implement Anzen",
              startedAt: null,
              completedAt: null,
              updatedAt: DateTime.makeUnsafe("2026-11-09T00:00:00Z"),
              type: "subagent",
              subagentId: NodeId.make("subagent-1"),
              origin: "app_owned",
              driver: ProviderDriverKind.make("remote"),
              providerInstanceId: ProviderInstanceId.make("remote"),
              childThreadId: null,
              remoteChild: {
                environmentId: EnvironmentId.make("boat"),
                threadId: ThreadId.make("remote-child"),
                label: "Boat",
              },
              prompt: "",
              result: null,
            },
          ],
          stopDisabled: false,
          stopping: false,
          onStop: async () => undefined,
          onOpenThread: () => undefined,
        }).background
      }
    />,
  );
  await screen.getByRole("button", { name: "Details", exact: true }).click();
  await expect
    .element(page.getByRole("dialog").getByRole("button", { name: "Open subagent" }))
    .toBeVisible();
});

it("separates a sign-in from the game server while keeping one stop control for the entire run", async () => {
  const { userAction, background } = backgroundWorkNowItems({
    environmentId: EnvironmentId.make("test"),
    threadId: ThreadId.make("thread"),
    tasks: [
      { taskId: "server", kind: "command", command: "vite --port 8765" },
      {
        taskId: "login",
        kind: "command",
        awaited: true,
        needsUserAction: true,
        command: "private sign-in command",
      },
    ],
    turnItems: [],
    stopDisabled: false,
    stopping: false,
    onStop: async () => undefined,
    onOpenThread: () => undefined,
  });
  await using screen = await render(
    <ThreadNow attention={userAction} goal={null} work={background} />,
  );
  const request = screen.getByRole("alert");
  expect(request.element().textContent).toContain("Waiting on you");
  expect(request.element().textContent).not.toContain("8765");
  await expect.element(screen.getByText("Game server · 8765")).toBeVisible();
  expect(screen.container.textContent).not.toContain("private sign-in command");
  expect(screen.container.querySelectorAll("[data-stop-work]")).toHaveLength(1);
  await expect.element(screen.getByRole("button", { name: "Stop all" })).toBeVisible();
  await request.getByRole("button", { name: "Details" }).click();
  expect(page.getByRole("dialog").element().textContent).toContain("private sign-in command");
  expect(page.getByRole("dialog").element().textContent).not.toContain("8765");
});

it("keeps the shell script in Details and the same controls available with the game rail closed", async () => {
  const command =
    "cat >> demo.js <<'EOF'\nfunction makeMap() {}\nEOF\npython -m http.server 8765 --bind 127.0.0.1";
  const onStop = vi.fn(async () => undefined);
  const game = {
    id: ProjectId.make("demo"),
    environmentId: EnvironmentId.make("test"),
    title: "Demo",
    workspaceRoot: "/game",
    defaultModelSelection: null,
    createdAt: "2026-11-09T00:00:00Z",
    updatedAt: "2026-11-09T00:00:00Z",
    scripts: [],
  };
  const { background: work } = backgroundWorkNowItems({
    environmentId: game.environmentId,
    threadId: ThreadId.make("thread"),
    tasks: [
      {
        taskId: "shell-task",
        itemId: TurnItemId.make("shell-item"),
        kind: "command",
        description: "Start preview",
      },
    ],
    // A running command whose output can stream, as OpenCode reports a background shell.
    turnItems: [
      {
        id: TurnItemId.make("shell-item"),
        threadId: ThreadId.make("thread"),
        runId: null,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: "running",
        title: null,
        startedAt: DateTime.makeUnsafe("2026-11-09T00:00:00Z"),
        completedAt: null,
        updatedAt: DateTime.makeUnsafe("2026-11-09T00:00:00Z"),
        type: "command_execution",
        input: command,
      },
    ],

    stopDisabled: false,
    stopping: false,
    onStop,
    onOpenThread: () => undefined,
  });
  await using screen = await render(
    <GameContext value={{ game, threadRef: null, backgroundWork: work }}>
      <GameTasks compact />
    </GameContext>,
  );
  const server = page.getByText("Game server · 8765");
  await expect.element(server).toBeVisible();
  expect(screen.container.textContent).not.toContain("demo.js");
  const toggle = screen.getByText(/Background tasks/u);
  await toggle.click();
  await expect.element(server).not.toBeVisible();
  await toggle.click();
  await screen.getByRole("button", { name: "Details", exact: true }).click();
  await expect.element(page.getByRole("dialog").getByText(command)).toBeVisible();
  await expect.element(page.getByText("Command output stream")).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await screen.getByRole("button", { name: "Stop", exact: true }).click();
  expect(onStop).toHaveBeenCalledOnce();
  await screen.rerender(<ThreadNow attention={null} goal={null} work={work} />);
  await expect.element(server).toBeVisible();
  expect(screen.container.textContent).not.toContain("demo.js");
  await expect.element(screen.getByRole("button", { name: "Details", exact: true })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
});
