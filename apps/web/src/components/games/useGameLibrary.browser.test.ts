import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { DEFAULT_CLIENT_SETTINGS, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { referenceProjectKey } from "@t3tools/shared/glitchless";
import { AsyncResult } from "effect/reactivity";
import { expect, it } from "vite-plus/test";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import {
  applyPreviewServerSnapshot,
  clearThreadPreviewState,
  readThreadPreviewState,
} from "~/previewStateStore";
import { useRightPanelStore } from "~/rightPanelStore";
import { storyEvidence } from "./storyBrief";
import { openGameViewer, referenceProfile } from "./useGameLibrary";

it("shows all five new and four reused references when returning to an open game library", async () => {
  __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  const game = { id: "game-a", title: "Orchard" };
  const threadRef = scopeThreadRef(EnvironmentId.make("local"), ThreadId.make("references"));
  const panels = useRightPanelStore.getState();
  using _cleanup = {
    [Symbol.dispose]() {
      clearThreadPreviewState(threadRef);
      useRightPanelStore.setState(panels);
    },
  };
  const launches = new Map<string, URLSearchParams>();
  const tab = (tabId: string, url: string) => ({
    threadId: threadRef.threadId,
    tabId,
    navStatus: { _tag: "Success" as const, url, title: "References" },
    canGoBack: false,
    canGoForward: false,
    updatedAt: "2026-12-16T00:00:00Z",
  });
  const preview = {
    threadRef,
    openPreview: async ({ input }: { input: { url?: string | undefined } }) => {
      const url = new URL(input.url!);
      const tabId = "library-" + launches.size;
      launches.set(tabId, new URLSearchParams(url.hash.slice("#/project?".length)));
      // The viewer consumes the launch fragment before reporting its URL to Build.
      return AsyncResult.success(tab(tabId, url.origin + "/#/"));
    },
  };
  const ids = Array.from({ length: 9 }, (_, i) => (i < 5 ? "new" : "reused") + "/capture-" + i);
  const cite = (id: string) =>
    "- [Layout](https://example.org/art) · `" + id + "` · Keep the path clear.";
  const task = {
    glitchlessRole: "references" as const,
    status: "completed" as const,
    result: ids.slice(0, 5).map(cite).join("\n"),
  };
  const initial = storyEvidence([], "/", [], undefined, [task]);
  const lead = {
    role: "assistant" as const,
    createdBy: "user" as const,
    streaming: false,
    text: ids.slice(4).map(cite).join("\n"),
  };
  const delivered = storyEvidence([lead], "/", [], undefined, [task]);
  const open = (id: string, references: readonly { id: string }[]) =>
    openGameViewer(
      4321,
      undefined,
      preview,
      undefined,
      referenceProfile({ ...game, id }, undefined, references),
    );
  const current = () => launches.get(readThreadPreviewState(threadRef).activeTabId!)!;
  await open(game.id, initial.references);
  expect(current().getAll("ref")).toEqual(ids.slice(0, 5));
  await open(game.id, delivered.references);
  expect(current().getAll("ref")).toEqual(ids);
  await open("game-b", []);
  expect(current().get("project")).toBe(referenceProjectKey("game-b"));
  expect(current().getAll("ref")).toEqual([]);
  await open(game.id, delivered.references);
  expect(current().get("project")).toBe(referenceProjectKey(game.id));
  expect(launches.size).toBe(3);
  const active = readThreadPreviewState(threadRef).activeTabId!;
  applyPreviewServerSnapshot(threadRef, tab(active, "http://127.0.0.1:4321/#/search/trees"));
  await open(game.id, delivered.references);
  expect(readThreadPreviewState(threadRef).snapshot?.navStatus).toMatchObject({
    url: "http://127.0.0.1:4321/#/",
  });
  expect(current().getAll("ref")).toEqual(ids);
});
