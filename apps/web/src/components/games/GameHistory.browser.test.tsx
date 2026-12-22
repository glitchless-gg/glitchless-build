import {
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  type GameDirection,
  type GameHistoryRequest,
  type GameHistoryResponse,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render, stubGlobal } from "../../../test/render";
import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import { chooseAudioDestination } from "~/speech/voiceConsent";
import { ToastProvider } from "../ui/toast";
import { DesignChat, HistoryDialog } from "./GameHistory";

const game = {
  id: ProjectId.make("history-fixture"),
  environmentId: EnvironmentId.make("design-test"),
  workspaceRoot: "/work/orchard",
  title: "Orchard Rally",
};
const writer = {
  instanceId: ProviderInstanceId.make("test"),
  model: "Test-Writer-with-a-very-long-model-identifier-for-the-review-dialog",
};
const notes = [
  {
    id: "history_000000000000000000000001",
    day: "2025-10-12",
    source: "Claude Code",
    text: "Use free flight between the islands.",
  },
  {
    id: "history_000000000000000000000002",
    day: "2026-01-24",
    source: "Codex",
    text: "Try balloons for the first course?",
  },
  {
    id: "history_000000000000000000000003",
    day: "2026-02-05",
    source: "Build",
    text: "Keep the rails because the race is easier to read.",
  },
] as const;
const direction: GameDirection = {
  revision: 1,
  current:
    "Orchard Rally · Racing\nGuide a glider through the orchard.\nRails replaced free flight to keep races readable.",
  quest: { phase: "Playtest", objective: "Try one lap on rails.", done: false },
  storyboard: {
    html: "<main><h1>Orchard Rally</h1><p>Race over the islands.</p></main>",
    images: [],
  },
};
const button = (name: string) => page.getByRole("button", { name, exact: true });

it.each([1320, 375])(
  "keeps long pasted and dictated design feedback intact through a stale edit at %i px",
  async (width) => {
    const { innerWidth, innerHeight } = window;
    const previous = getClientSettings();
    const context = new AudioContext();
    await using _cleanup = {
      async [Symbol.asyncDispose]() {
        chooseAudioDestination(null);
        __setClientSettingsForTests(previous);
        await context.close();
        await page.viewport(innerWidth, innerHeight);
      },
    };
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    await page.viewport(width, 812);
    const tone = context.createOscillator();
    tone.start();
    using _mic = vi.spyOn(navigator.mediaDevices, "getUserMedia").mockImplementation(async () => {
      const destination = context.createMediaStreamDestination();
      tone.connect(destination);
      return destination.stream;
    });
    using _device = stubGlobal("desktopBridge", {
      getClientPlatform: () => "darwin",
      getLocalEnvironmentEnabled: () => false,
      getLocalEnvironmentBootstraps: () => [],
      appleSpeech: {
        supportedLocales: async () => ["en-US"],
        prepare: async () => ({ ok: true, value: "en-US" }),
        transcribe: async () => ({ ok: true, value: "the rivals" }),
      },
    });
    chooseAudioDestination({ kind: "device" });
    const first = Promise.withResolvers<GameHistoryResponse>();
    const request = vi
      .fn<(input: GameHistoryRequest) => Promise<GameHistoryResponse>>()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue({ type: "updated", summary: "Rivals moved to the top." });
    const view = (revision: number) => (
      <DesignChat game={game} writer={writer} revision={revision} visible request={request} />
    );
    await using screen = await render(view(3));
    const field = page.getByRole("textbox", { name: "Design feedback" });
    const send = button("Update design");
    await expect.element(send).toBeDisabled();
    const pasted = "Keep the finish line visible.\n".repeat(550) + "Show";
    const message = pasted + " the rivals";
    await field.fill(pasted);
    await expect.element(field).toHaveValue(pasted);
    expect(_mic).not.toHaveBeenCalled();
    await button("Start voice input").click();
    await expect.element(page.getByText("Recording", { exact: true })).toBeVisible();
    await expect.element(send).toBeDisabled();
    expect(document.querySelector('form [role="status"] canvas')?.clientWidth).toBeGreaterThan(40);
    await button("Stop voice input").click();
    await expect.element(field).toHaveValue(message);
    expect(request).not.toHaveBeenCalled();
    await send.click();
    await expect.element(page.getByText("Updating design…")).toBeVisible();
    expect(request).toHaveBeenCalledWith({
      action: "revise",
      projectId: game.id,
      base: 3,
      writer,
      message,
    });
    first.resolve({ type: "changed" });
    await expect.element(page.getByText(/The board changed/)).toBeVisible();
    await screen.rerender(view(4));
    await expect.element(field).toHaveValue(message);
    await field.click();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText(/Rivals moved/)).toBeVisible();
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ base: 4, message }));
    await expect.element(field).toHaveValue("");
    await screen.rerender(view(5));
    request.mockResolvedValueOnce({ type: "updated", summary: "Added a diagram." });
    await field.fill("Add a diagram below them");
    await send.click();
    const log = page.getByRole("log", { name: "Design feedback" });
    await expect.element(log.getByText(/Added a diagram/)).toBeVisible();
    await expect.element(log.getByText(/Rivals moved/)).toBeInTheDocument();
    await button("Dismiss").click();
    await expect.element(page.getByText(/Rivals moved/)).not.toBeInTheDocument();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  },
);

it.each([1320, 375])(
  "reviews and excludes messages before drafting and requires explicit save at %i px",
  async (width) => {
    const { innerWidth, innerHeight } = window;
    await using _size = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(width, 812);
    const checkWidth = () => {
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      const popup = page.getByRole("dialog").element();
      expect(popup.scrollWidth).toBeLessThanOrEqual(popup.clientWidth + 1);
      expect(popup.getBoundingClientRect().right).toBeLessThanOrEqual(width + 1);
    };
    const save = vi.fn(async () => true);
    const request = vi.fn(async (input: GameHistoryRequest): Promise<GameHistoryResponse> =>
      input.action === "scan"
        ? { type: "notes", notes, partial: true }
        : { type: "draft", direction },
    );
    await using screen = await render(
      <HistoryDialog game={game} writer={writer} request={request} onSave={save} revision={0} />,
    );
    await screen.getByRole("button", { name: "Earlier chats" }).click();
    const local = page.getByRole("checkbox", { name: /Include local/ });
    await expect.element(local).not.toBeChecked();
    expect(request).not.toHaveBeenCalled();
    await local.click();
    checkWidth();
    await button("Find chats").click();
    expect(request).toHaveBeenCalledWith({
      action: "scan",
      includeLocal: true,
      projectId: game.id,
    });
    await expect.element(page.getByText(writer.model)).toBeVisible();
    expect(page.getByRole("dialog").element().textContent).toContain(
      "Only selected excerpts and your current design go to " +
        writer.model +
        ". This uses model quota.",
    );
    const count = (n: number) => expect.element(page.getByText(n + " of 3 selected")).toBeVisible();
    await count(3);
    checkWidth();
    await expect.element(page.getByText(/Showing a sample/)).toBeVisible();
    await button("Clear selection").click();
    await count(0);
    await expect.element(button("Draft design")).toBeDisabled();
    await page.getByRole("checkbox", { name: /Try balloons/ }).click();
    await count(1);
    await button("Clear selection").click();
    await button("Select all").click();
    await page.getByRole("checkbox", { name: /Try balloons/ }).click();
    await count(2);
    checkWidth();
    await button("Draft design").click();
    expect(request).toHaveBeenLastCalledWith({
      action: "draft",
      ids: [notes[0].id, notes[2].id],
      projectId: game.id,
      writer,
      base: 0,
    });
    await expect.element(page.getByText("Try one lap on rails.")).toBeVisible();
    checkWidth();
    const frame = document.querySelector("iframe[title='Interactive storyboard']");
    expect(frame?.getAttribute("sandbox")).toBe("allow-scripts");
    expect(save).not.toHaveBeenCalled();
    await button("Back").click();
    await expect.element(page.getByRole("checkbox", { name: /Try balloons/ })).not.toBeChecked();
    await button("Draft design").click();
    await button("Use this design").click();
    expect(save).toHaveBeenCalledExactlyOnceWith(direction);
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  },
);

it("keeps unsent design feedback when the board closes, even if its update then fails", async () => {
  const reply = Promise.withResolvers<GameHistoryResponse>();
  const late = Promise.withResolvers<GameHistoryResponse>();
  const request = vi.fn(() => reply.promise);
  await using _toasts = await render(<ToastProvider>{null}</ToastProvider>);
  const open = () =>
    render(<DesignChat game={game} writer={writer} revision={3} visible request={request} />);
  const field = page.getByRole("textbox", { name: "Design feedback" });
  {
    await using _screen = await open();
    await field.fill("Show the finish line");
  }
  {
    await using _screen = await open();
    await expect.element(field).toHaveValue("Show the finish line");
    await button("Update design").click();
    await expect.element(page.getByText("Updating design…")).toBeVisible();
  }
  reply.resolve({ type: "failed" });
  await expect.element(page.getByText(/Your note is here to try again/)).toBeVisible();
  {
    await using _screen = await open();
    await expect.element(field).toHaveValue("Show the finish line");
    request.mockReturnValueOnce(late.promise);
    await button("Update design").click();
    await expect.element(page.getByText("Updating design…")).toBeVisible();
  }
  {
    // Landing after the board reopened must not leave the note to send twice.
    await using _screen = await open();
    await expect.element(field).toHaveValue("Show the finish line");
    late.resolve({ type: "updated", summary: "Added it." });
    await expect.element(field).toHaveValue("");
  }
  await using _screen = await open();
  await expect.element(field).toHaveValue("");
});

it("blocks a late save and leaves the original design untouched", async () => {
  const save = vi.fn(async () => true);
  const view = (revision: number) => (
    <HistoryDialog
      game={game}
      writer={writer}
      request={async (input) =>
        input.action === "scan"
          ? { type: "notes", notes, partial: false }
          : { type: "draft", direction }
      }
      onSave={save}
      revision={revision}
    />
  );
  await using screen = await render(view(0));
  await screen.getByRole("button", { name: "Earlier chats" }).click();
  await button("Find chats").click();
  await button("Draft design").click();
  await screen.rerender(view(1));
  await expect.element(button("Use this design")).toBeDisabled();
  await expect.element(page.getByRole("alert")).toBeVisible();
  await button("Cancel").click();
  expect(save).not.toHaveBeenCalled();
});
