import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  type GameDirection,
  type GameRound,
  type GameIdea,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { GameContext } from "./gameContext";
import { GameBriefBoard } from "./GameBriefBoard";
import { GameDesignPage } from "./GameDesignPage";
import { RoundArchive } from "./GameDesignRounds";
import { historianEdit } from "@t3tools/shared/gameDirection";
import { ParkedIdeas, QuestHistory } from "./GameQuestLog";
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
import { AsyncResult } from "effect/reactivity";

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
