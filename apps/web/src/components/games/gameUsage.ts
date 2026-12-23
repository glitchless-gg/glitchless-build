import type {
  GameEngine,
  MessageId,
  OrchestrationV2ThreadProjection,
  PlayVersion,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { buildUsageEnabled, onBuildUsageReset, recordBuildUsage } from "../../buildUsage";
import { newMessageId } from "../../lib/utils";

// These identities never leave the renderer. In particular, a new chat turn,
// an iframe load, and a launcher's exit code are not evidence of a new game.
type Revision = {
  path: string;
  nativeOrigin?: string | undefined;
  commit?: string | undefined;
  fileRevision?: string | undefined;
  version?: string | undefined;
};
type Input = "Text" | "Voice" | "Other";
type Feedback = {
  message: MessageId;
  timeout: ReturnType<typeof setTimeout>;
  input: Input;
  base?: Revision | undefined;
  delivered?: boolean;
  edit?: "pending" | "completed";
  changed?: Revision;
  verified?: boolean;
  replayed?: boolean;
  previous?: Revision | undefined;
};
type Attempt = {
  engine?: GameEngine;
  thread?: string;
  played?: Revision;
  verified?: Revision;
  feedback?: Feedback | undefined;
  launch?: GameLaunch | undefined;
  timer: ReturnType<typeof setTimeout>;
};
// A narrow view also keeps message bodies, file contents and worker output
// inaccessible to the correlation logic.
type Item = OrchestrationV2ThreadProjection["turnItems"][number];
type Receipt = Pick<
  Extract<Item, { type: "user_message" }>,
  | "type"
  | "threadId"
  | "messageId"
  | "createdBy"
  | "scheduledTaskId"
  | "senderThreadId"
  | "status"
  | "startedAt"
>;
type Write = Pick<
  Extract<Item, { type: "file_change" }>,
  "type" | "status" | "fileName" | "changes"
>;
type Projection = {
  thread: Pick<OrchestrationV2ThreadProjection["thread"], "projectId" | "id">;
  turnItems: readonly (Pick<Item, "ordinal" | "runId"> &
    (Receipt | Write | { type: Exclude<Item["type"], "user_message" | "file_change"> }))[];
  runs: ReadonlyArray<
    Pick<OrchestrationV2ThreadProjection["runs"][number], "id" | "status" | "delegatedTaskId">
  >;
  subagents: ReadonlyArray<
    Pick<
      OrchestrationV2ThreadProjection["subagents"][number],
      "runId" | "status" | "glitchlessFolder" | "startedAt"
    >
  >;
};

// No common revision identifier means we can prove neither a change nor a replay.
function matches(a: Revision, b: Revision) {
  if (a.path !== b.path) return false;
  if (a.commit && b.commit) return a.commit === b.commit;
  if (a.fileRevision && b.fileRevision) return a.fileRevision === b.fileRevision;
  return undefined;
}

type Outcome =
  | "Unconfirmed"
  | "Opened"
  | "Engine missing"
  | "Failed"
  | "Confirmed"
  | "Wrong version";
type LaunchTarget = Revision & { direct?: boolean };

export function livePageTarget(path: string, checked?: Revision): LaunchTarget {
  return checked?.path === path
    ? { path, fileRevision: checked.fileRevision, version: checked.version }
    : { path, direct: true };
}

export type GameLaunch = {
  copy: (source: string) => void;
  finish: (result: Outcome) => void;
  cancel: () => void;
  running: (fileRevision: string | undefined, version: string, assetPath?: string) => void;
  native?: { folder: string; origin: string; at: number };
};

export function createGameUsage(
  enabled: typeof buildUsageEnabled,
  record: typeof recordBuildUsage,
) {
  const attempts = new Map<string, Attempt>();

  function forget(game: string) {
    const current = attempts.get(game);
    if (!current) return;
    clearTimeout(current.timer);
    clearTimeout(current.feedback?.timeout);
    current.feedback = undefined;
    delete current.verified;
    delete current.played;
    delete current.thread;
    current.launch?.cancel();
    attempts.delete(game);
  }

  function reset() {
    for (const game of attempts.keys()) forget(game);
  }

  function session(game: string) {
    const existing = attempts.get(game);
    if (existing) return existing;
    if (attempts.size >= 32) forget(attempts.keys().next().value!);
    const current: Attempt = { timer: setTimeout(() => forget(game), 60 * 60_000) };
    attempts.set(game, current);
    return current;
  }

  // Arm at creation, but wait for the lead's actual receipt. A failed draft,
  // the walkthrough and opening a project with existing messages do not count.
  function newGameUsage(game: string, engine: GameEngine) {
    if (enabled()) session(game).engine = engine;
  }

  // Runtime checks (and even replays) can precede the lead's completion.
  // Retain the matching revision here even if a different take becomes primary.
  function advanceFeedback(game: string, note: Feedback, revision?: Revision, played = false) {
    if (!note.edit || !note.base) return;
    if (revision && revision.path === note.base.path) {
      // A confirmed live page proves it ran. Opening an arbitrary saved copy
      // only proves a replay if that copy has already passed the change check.
      if (
        !note.changed &&
        !(played && revision.commit) &&
        matches(note.base, revision) === false &&
        (!note.previous || matches(note.previous, revision) === false)
      )
        note.changed = revision;
      if (played && note.changed && matches(note.changed, revision)) note.replayed = true;
    }
    if (note.edit !== "completed" || !note.changed) return;
    if (!note.verified) {
      note.verified = true;
      record({ type: "change_verified", game });
    }
    if (note.replayed) {
      record({ type: "change_played", game });
      forget(game);
    }
  }

  function observeGameUsage(game: string, projection: Projection, root: string) {
    const state = attempts.get(game);
    if (!state || !enabled() || projection.thread.projectId !== game) return;
    const thread = projection.thread.id;
    if (state.thread && state.thread !== thread) return;
    const note = state.feedback;
    if (!state.engine && (!note || note.verified || (note.delivered && !note.base))) return;
    const message = projection.turnItems.findLast(
      (item) =>
        item.type === "user_message" &&
        item.status === "completed" &&
        item.threadId === thread &&
        (note
          ? item.messageId === note.message
          : item.createdBy === "user" && !item.scheduledTaskId && !item.senderThreadId),
    );
    if (message?.type !== "user_message" || !message.runId) return;
    const run = projection.runs.findLast((item) => item.id === message.runId);
    if (!run || run.delegatedTaskId || !["running", "waiting", "completed"].includes(run.status))
      return;
    if (state.engine) {
      state.thread = thread;
      record({ type: "idea_sent", game, engine: state.engine });
      delete state.engine;
    }
    if (!note) return;
    if (!note.delivered) {
      clearTimeout(note.timeout);
      note.delivered = true;
      record({ type: "feedback_delivered", game, input: note.input });
      record({ type: "feature_used", game, feature: "Feedback" });
      if (note.input === "Voice") record({ type: "feature_used", game, feature: "Voice" });
    }
    if (!note.base) return;
    if (
      projection.turnItems.some(
        (item) =>
          item.type === "user_message" &&
          item.threadId === thread &&
          item.createdBy === "user" &&
          item.runId !== run.id &&
          item.ordinal > message.ordinal,
      )
    ) {
      note.base = undefined;
      return;
    }
    // Only the note's own turn (including a steer) or a take delegated by it
    // can earn the next milestone. Never infer intent from a reply's wording.
    const path = note.base.path;
    const folder = path.slice(0, path.lastIndexOf("/") + 1);
    const prefix = root.replaceAll("\\", "/").replace(/\/?$/, "/");
    const affectsPage = (fileName: string) => {
      const file = fileName.replaceAll("\\", "/");
      const local = file.startsWith(prefix) ? file.slice(prefix.length) : file.replace(/^\.\//, "");
      return (
        !local.split("/").includes("..") &&
        (local === path ||
          (folder ? local.startsWith(folder) : /^[^/]+\.(?:js|ts|mjs|css)$/.test(local)))
      );
    };
    const delegated = projection.subagents.some(
      (task) =>
        task.runId === run.id &&
        task.status === "completed" &&
        task.glitchlessFolder?.startsWith("playable-") &&
        folder.startsWith(task.glitchlessFolder + "/") &&
        task.startedAt &&
        message.startedAt &&
        DateTime.toEpochMillis(task.startedAt) >= DateTime.toEpochMillis(message.startedAt),
    );
    const edited =
      delegated ||
      note.edit ||
      projection.turnItems.some(
        (item) =>
          item.runId === run.id &&
          item.ordinal > message.ordinal &&
          item.type === "file_change" &&
          item.status === "completed" &&
          (affectsPage(item.fileName) || item.changes?.some((file) => affectsPage(file.path))),
      );
    if (!edited) return;
    note.edit = delegated || run.status === "completed" ? "completed" : "pending";
    advanceFeedback(game, note);
  }

  function verifiedGameUsage(game: string, thread: string, revision: Revision) {
    const state = attempts.get(game);
    if (!enabled() || (state?.thread && state.thread !== thread)) return;
    // After a restart only the desktop still knows about an idea nobody has played.
    if (!state) return record({ type: "build_verified", game });
    state.thread = thread;
    if (!state.verified) record({ type: "build_verified", game });
    state.verified = revision;
    if (state.feedback) advanceFeedback(game, state.feedback, revision);
  }

  function beginFeedbackUsage(
    game: string,
    thread: string | undefined,
    path: string,
    input: Input,
  ) {
    if (!thread || !enabled()) return;
    const state = session(game);
    if (state.thread && state.thread !== thread) return;
    if (state.feedback?.delivered) return;
    state.thread = thread;
    const base = state.played;
    const message = newMessageId();
    clearTimeout(state.feedback?.timeout);
    state.feedback = {
      message,
      input,
      previous: state.verified,
      base: base && (base.path === path || base.nativeOrigin === path) ? base : undefined,
      // This measures the send RPC, never time waiting for a queued turn.
      timeout: setTimeout(() => {
        if (state.feedback?.message === message && !state.feedback.delivered && enabled())
          record({ type: "feedback_blocked", game, reason: "Delivery timeout" });
      }, 30_000),
    };
    return message;
  }

  function feedbackDispatched(
    game: string,
    id: MessageId | undefined,
    reason?: "Delivery failed" | "Attachment failed",
  ) {
    const state = attempts.get(game);
    if (!id || !state?.feedback || state.feedback.message !== id || state.feedback.delivered)
      return;
    clearTimeout(state.feedback.timeout);
    if (!reason) return;
    state.feedback = undefined;
    record({ type: "feedback_blocked", game, reason });
  }

  function requestGameUsage(
    game: string,
    thread: string,
    { direct, ...target }: LaunchTarget,
    native = false,
  ) {
    if (!enabled()) return;
    const state = session(game);
    if (state.thread && state.thread !== thread) return;
    state.launch?.finish("Unconfirmed");
    if (!native) record({ type: "play_requested", game });
    const edited = state.feedback?.edit ? state.feedback : undefined;
    const timer = setTimeout(() => launch.finish("Unconfirmed"), native ? 90_000 : 30_000);
    const launch: GameLaunch = {
      copy: (source) => {
        if (state.launch !== launch) return;
        if (
          state.verified &&
          target.commit === state.verified.commit &&
          source !== state.verified.path
        )
          return launch.finish("Wrong version");
        target.path = source;
        if (target.commit === state.verified?.commit)
          target.fileRevision = state.verified?.fileRevision;
      },
      cancel: () => {
        clearTimeout(timer);
        delete launch.native;
        if (state.launch === launch) state.launch = undefined;
      },
      finish: (result) => {
        if (state.launch !== launch) return;
        const nativeOrigin = launch.native?.origin;
        // The engine started, but the game never reported back.
        if (nativeOrigin && result === "Unconfirmed") result = "Opened";
        launch.cancel();
        if (!enabled()) return;
        record({ type: "launch_result", game, result });
        if (result !== "Confirmed" || (state.thread && state.thread !== thread)) return;
        state.thread = thread;
        state.played = { ...target, nativeOrigin };
        if (edited && state.feedback === edited) advanceFeedback(game, edited, target, true);
      },
      running: (fileRevision, version, assetPath) => {
        if (native || state.launch !== launch) return;
        if (
          target.version &&
          version &&
          target.version.replace(/^v/, "") !== version.replace(/^v/, "")
        )
          return launch.finish("Wrong version");
        // Tested copies are immutable by commit. Live pages must still match the
        // file revision returned by Build's asset service for this very launch.
        if (target.commit) return launch.finish("Confirmed");
        if (assetPath !== undefined && assetPath !== target.path)
          return launch.finish("Wrong version");
        // Alternate versions bypass the primary page's load check. Only a running
        // frame for the requested path can bind its original signed revision.
        if (!fileRevision) return launch.finish("Unconfirmed");
        if (target.fileRevision)
          return launch.finish(
            target.fileRevision === fileRevision ? "Confirmed" : "Wrong version",
          );
        if (!direct || !assetPath) return launch.finish("Unconfirmed");
        target.fileRevision = fileRevision;
        launch.finish("Confirmed");
      },
    };
    state.launch = launch;
    return launch;
  }

  function nativeGameOpened(
    game: string,
    thread: string,
    launch: GameLaunch | undefined,
    route: PlayVersion,
    routes: readonly PlayVersion[],
  ) {
    if (!launch || attempts.get(game)?.launch !== launch) return;
    if (route.action || route.engine === "custom" || route.engine === "web")
      return launch.finish("Opened");
    verifiedGameUsage(game, thread, { path: route.path, fileRevision: route.stamp });
    record({ type: "play_requested", game });
    const kit = (target: PlayVersion) =>
      target.path.match(/^(playable-[a-z0-9-]{1,48}-[a-zA-Z0-9]{6})\//)?.[1] ?? "";
    const folder = kit(route);
    // The kit supplies a folder, not a process ID. Multiple launch targets
    // sharing a project root cannot be distinguished by this signal.
    if (routes.some((other) => other.id !== route.id && kit(other) === folder))
      return launch.finish("Opened");
    launch.native = { folder, origin: folder || route.engine, at: performance.now() };
  }

  function nativeGameSample(game: string, folder: string, seconds: number, polledAt: number) {
    const launch = attempts.get(game)?.launch;
    const requested = launch?.native;
    if (!launch || !requested || requested.folder !== folder) return;
    if (polledAt >= requested.at && seconds <= (performance.now() - requested.at) / 1000 + 2)
      launch.finish("Confirmed");
  }

  return {
    reset,
    newGameUsage,
    observeGameUsage,
    verifiedGameUsage,
    beginFeedbackUsage,
    feedbackDispatched,
    requestGameUsage,
    nativeGameOpened,
    nativeGameSample,
  };
}
const live = createGameUsage(buildUsageEnabled, recordBuildUsage);
onBuildUsageReset(live.reset);
export const {
  newGameUsage,
  observeGameUsage,
  verifiedGameUsage,
  beginFeedbackUsage,
  feedbackDispatched,
  requestGameUsage,
  nativeGameOpened,
  nativeGameSample,
} = live;
