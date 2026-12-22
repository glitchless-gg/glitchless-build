import { expect, it } from "vite-plus/test";
import { MessageId, ProjectId, RunId, ThreadId, type BuildUsageSignal } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { createGameUsage, livePageTarget } from "./gameUsage";

function setup() {
  const usage = { enabled: true, signals: [] as BuildUsageSignal[] };
  const controller = createGameUsage(
    () => usage.enabled,
    (signal) => usage.signals.push(signal),
  );
  return { ...controller, usage, events: () => usage.signals.map((s) => s.type) };
}

const game = ProjectId.make("local-project");
const thread = ThreadId.make("lead");
const run = RunId.make("private-run-id");
const root = "/private/game";
const path = "playable-version-1-abcdef/index.html";
const first = { path, commit: "private-hash", version: "v1.0", fileRevision: "a" };
const time = DateTime.makeUnsafe("2026-12-10T01:00:00Z");

type Projection = Parameters<ReturnType<typeof createGameUsage>["observeGameUsage"]>[1];
function reply(
  messageId: MessageId,
  status: "queued" | "running" | "completed" = "completed",
): Projection {
  return {
    thread: { id: thread, projectId: game },
    runs: [{ id: run, status }],
    turnItems: [
      {
        threadId: thread,
        runId: run,
        type: "user_message",
        ordinal: 2,
        messageId,
        createdBy: "user",
        status: "completed",
        startedAt: time,
      },
    ],
    subagents: [],
  };
}
it("tracks a lead receipt, a verified runtime and only the revision made for that delivered F8 note", () => {
  const {
    usage,
    events,
    newGameUsage,
    observeGameUsage,
    verifiedGameUsage,
    requestGameUsage,
    beginFeedbackUsage,
  } = setup();
  const idea = MessageId.make("idea");
  newGameUsage(game, "web");
  observeGameUsage(game, reply(idea, "queued"), root);
  expect(events()).toEqual([]);
  observeGameUsage(game, reply(idea, "running"), root);
  observeGameUsage(game, reply(idea), root);
  verifiedGameUsage(game, thread, first);
  expect(events()).toEqual(["idea_sent", "build_verified"]);
  const play = requestGameUsage(game, thread, {
    path: "",
    commit: first.commit,
    version: first.version,
  })!;
  play.copy(path);
  expect(events()).not.toContain("launch_result");
  play.running("copy", "1.0");
  play.running("copy", "1.0");
  expect(usage.signals.filter((s) => s.type === "launch_result")).toEqual([
    { game, type: "launch_result", result: "Confirmed" },
  ]);

  const id = beginFeedbackUsage(game, thread, path, "Voice")!;
  observeGameUsage(game, reply(id, "queued"), root);
  observeGameUsage(
    game,
    { ...reply(id), thread: { projectId: game, id: ThreadId.make("other") } },
    root,
  );
  observeGameUsage(game, reply(idea), root);
  expect(events()).not.toContain("feedback_delivered");
  const note = reply(id);
  const write = {
    type: "file_change" as const,
    runId: run,
    ordinal: 3,
    status: "completed" as const,
    fileName: root + "/" + path,
  };
  observeGameUsage(
    game,
    {
      ...note,
      turnItems: [
        ...note.turnItems,
        { ...write, ordinal: 1 },
        { ...write, runId: RunId.make("other") },
      ],
      subagents: [
        {
          runId: run,
          startedAt: DateTime.makeUnsafe("2026-12-09"),
          status: "completed",
          glitchlessFolder: "playable-version-2-abcdef",
        },
      ],
    },
    root,
  );
  verifiedGameUsage(game, thread, {
    path: "playable-version-2-abcdef/index.html",
    fileRevision: "parallel",
  });
  verifiedGameUsage(game, thread, { path, fileRevision: "other" });
  expect(events()).not.toContain("change_verified");
  observeGameUsage(game, { ...note, turnItems: [...note.turnItems, write] }, root);
  verifiedGameUsage(game, thread, first);
  expect(events()).not.toContain("change_verified");
  const fixed = { path, fileRevision: "fixed" };
  verifiedGameUsage(game, thread, fixed);
  requestGameUsage(game, thread, first)?.running("a", "1.0");
  requestGameUsage(game, thread, fixed)?.running("other", "1.1");
  expect(events()).not.toContain("change_played");
  requestGameUsage(game, thread, fixed)?.running("fixed", "1.1");
  expect(events().filter((t) => t.startsWith("change_"))).toEqual([
    "change_verified",
    "change_played",
  ]);
  expect(usage.signals.filter((s) => s.type === "feedback_delivered")).toEqual([
    { game, type: "feedback_delivered", input: "Voice" },
  ]);
  expect(JSON.stringify(usage.signals)).not.toMatch(/private|playable-version|fixed/);
});

it("reports the check and the play of a game started before a restart", () => {
  const flow = setup();
  flow.verifiedGameUsage(game, thread, first);
  flow.requestGameUsage(game, thread, first)?.running("copy", "1.0");
  expect(flow.events()).toEqual(["build_verified", "play_requested", "launch_result"]);
});

it("accepts the selected alternate only with matching path and fresh revision evidence", () => {
  const flow = setup();
  const other = "playable-version-2-abcdef/index.html";
  const launch = () => flow.requestGameUsage(game, thread, livePageTarget(other, first))!;
  launch().running("b", "");
  launch().running(undefined, "", other);
  launch().running("b", "", path);
  const stale = launch();
  const current = launch();
  stale.running("b", "", other);
  current.running("b", "", other);
  flow.requestGameUsage(game, thread, livePageTarget(path, first))?.running("old", "1.0", path);
  expect(flow.usage.signals.flatMap((s) => (s.type === "launch_result" ? [s.result] : []))).toEqual(
    ["Unconfirmed", "Unconfirmed", "Wrong version", "Unconfirmed", "Confirmed", "Wrong version"],
  );
  flow.reset();
});

it("keeps feedback on the played take through a steer and an early check of multiple versions", () => {
  const flow = setup();
  flow.requestGameUsage(game, thread, first)?.running("copy", "1.0");
  const note = reply(flow.beginFeedbackUsage(game, thread, path, "Text")!, "running");
  flow.observeGameUsage(game, note, root);
  const other = { path: "playable-version-4-abcdef/index.html", fileRevision: "another-take" };
  const fixed = { path, fileRevision: "new", commit: "revised" };
  const write = {
    type: "file_change" as const,
    runId: run,
    ordinal: 4,
    status: "completed" as const,
    fileName: root + "/" + path.replace("index.html", "game.mjs"),
  };
  const working = {
    ...note,
    turnItems: [
      ...note.turnItems,
      { ...reply(MessageId.make("steer")).turnItems[0]!, ordinal: 3 },
      write,
      { ...write, fileName: other.path, ordinal: 5 },
    ],
  };
  flow.observeGameUsage(game, working, root);
  flow.verifiedGameUsage(game, thread, fixed);
  flow.verifiedGameUsage(game, thread, other);
  expect(flow.events()).not.toContain("change_verified");
  const done = { ...working, runs: [{ id: run, status: "completed" as const }] };
  flow.observeGameUsage(game, done, root);
  flow.observeGameUsage(game, done, root);
  flow.requestGameUsage(game, thread, other)?.running(other.fileRevision, "");
  expect(flow.events()).toContain("change_verified");
  expect(flow.events()).not.toContain("change_played");
  flow.requestGameUsage(game, thread, livePageTarget(path, other))?.running("new", "", path);
  expect(flow.events().filter((type) => type.startsWith("change_"))).toEqual([
    "change_verified",
    "change_played",
  ]);
});

it("accepts a direct replay of an edited alternate page while the lead is still working", () => {
  const flow = setup();
  flow.requestGameUsage(game, thread, first)?.running("copy", "1.0");
  const note = reply(flow.beginFeedbackUsage(game, thread, path, "Text")!, "running");
  const working = {
    ...note,
    turnItems: [
      ...note.turnItems,
      {
        type: "file_change" as const,
        runId: run,
        ordinal: 3,
        status: "completed" as const,
        fileName: path,
      },
    ],
  };
  flow.observeGameUsage(game, working, root);
  flow.requestGameUsage(game, thread, livePageTarget(path))?.running("new", "", path);
  expect(flow.events()).not.toContain("change_played");
  flow.observeGameUsage(game, { ...working, runs: [{ id: run, status: "completed" }] }, root);
  expect(flow.events().slice(-2)).toEqual(["change_verified", "change_played"]);
});

it("doesn't attribute another take, a saved copy, or a later run to a feedback edit", () => {
  const flow = setup();
  flow.requestGameUsage(game, thread, livePageTarget(path))?.running("a", "", path);
  const note = reply(flow.beginFeedbackUsage(game, thread, path, "Text")!);
  const alternate = "playable-version-4-abcdef/index.html";
  const write = {
    type: "file_change" as const,
    runId: run,
    ordinal: 4,
    status: "completed" as const,
    fileName: alternate,
  };
  flow.observeGameUsage(game, { ...note, turnItems: [...note.turnItems, write] }, root);
  flow.verifiedGameUsage(game, thread, { path: alternate, fileRevision: "other" });
  flow.requestGameUsage(game, thread, livePageTarget(path))?.running("unrelated", "", path);
  const edited = [...note.turnItems, write, { ...write, fileName: path, ordinal: 5 }];
  flow.observeGameUsage(game, { ...note, turnItems: edited }, root);
  flow.requestGameUsage(game, thread, livePageTarget(path))?.running("other", "", alternate);
  expect(flow.usage.signals.at(-1)).toEqual({
    type: "launch_result",
    game,
    result: "Wrong version",
  });
  const older = flow.requestGameUsage(game, thread, { path: "", commit: "older-save" });
  older?.copy(path);
  older?.running("copy", "");
  flow.requestGameUsage(game, thread, livePageTarget(path))?.running("a", "", path);
  const later = {
    ...reply(MessageId.make("later")).turnItems[0]!,
    ordinal: 6,
    runId: RunId.make("another-run"),
  };
  flow.observeGameUsage(game, { ...note, turnItems: [...edited, later] }, root);
  flow.verifiedGameUsage(game, thread, { path, fileRevision: "later" });
  flow.requestGameUsage(game, thread, livePageTarget(path))?.running("later", "", path);
  expect(flow.events().filter((type) => type.startsWith("change_"))).toEqual([]);
  flow.reset();
});

it("requires a fresh kit report from the selected native version and rejects ambiguous launches", () => {
  const {
    usage,
    events,
    newGameUsage,
    observeGameUsage,
    requestGameUsage,
    nativeGameOpened,
    nativeGameSample,
    reset,
  } = setup();
  const route = {
    id: "take",
    name: "Test",
    engine: "godot" as const,
    path: "playable-version-1-abcdef/project.godot",
    stamp: "a".repeat(16),
  };
  newGameUsage(game, "godot");
  observeGameUsage(game, reply(MessageId.make("idea")), root);
  const play = () =>
    requestGameUsage(game, thread, { path: route.path, fileRevision: route.stamp }, true);
  nativeGameOpened(game, thread, play(), route, [route]);
  expect(events()).toEqual(["idea_sent", "build_verified", "play_requested"]);
  const folder = "playable-version-1-abcdef";
  nativeGameSample(game, "another", 1, Infinity);
  nativeGameSample(game, folder, 300, Infinity);
  nativeGameSample(game, folder, 1, -1);
  expect(events()).not.toContain("launch_result");
  nativeGameSample(game, folder, 1, Infinity);
  nativeGameOpened(game, thread, play(), route, [route, { ...route, id: "other" }]);
  expect(usage.signals.filter((s) => s.type === "launch_result").map((s) => s.result)).toEqual([
    "Confirmed",
    "Unconfirmed",
  ]);
  reset();
});

it("doesn't backfill earlier drafts, failed deliveries or delayed replies after revocation", () => {
  const {
    usage,
    events,
    newGameUsage,
    observeGameUsage,
    requestGameUsage,
    beginFeedbackUsage,
    feedbackDispatched,
    reset,
  } = setup();
  usage.enabled = false;
  newGameUsage(game, "web");
  expect(requestGameUsage(game, thread, first)).toBeUndefined();
  usage.enabled = true;
  observeGameUsage(game, reply(MessageId.make("old")), root);
  const id = beginFeedbackUsage(game, thread, path, "Text")!;
  feedbackDispatched(game, id, "Attachment failed");
  observeGameUsage(game, reply(id), root);
  const pending = requestGameUsage(game, thread, first)!;
  const note = beginFeedbackUsage(game, thread, path, "Text")!;
  reset();
  observeGameUsage(game, reply(note), root);
  pending.running("a", "1.0");
  expect(events()).toEqual(["feedback_blocked", "play_requested"]);
});
