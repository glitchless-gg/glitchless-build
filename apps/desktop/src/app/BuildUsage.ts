// oxlint-disable effecttsgo/node-builtin-import -- Cancellable Node transport with unref timers so reporting cannot delay quitting.
import * as NodeTimers from "node:timers";
import * as NodeCrypto from "node:crypto";
import { type BuildUsageSignal, type BuildUsageWorker, GameEngine } from "@t3tools/contracts";
import { isDoNotTrackSet } from "@t3tools/shared/otelEnvironment";
import { hashTelemetryId } from "@t3tools/shared/telemetryId";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

type Platform = "macOS" | "Windows" | "Linux";
type Health =
  | "Started"
  | "Startup failed"
  | "Crash"
  | "Renderer stopped"
  | "Update ready"
  | "Update installed"
  | "Update failed";
type Signal = BuildUsageSignal | BuildUsageWorker | { readonly type: "devin_session_started" };
type EventName =
  | Signal["type"]
  | "first_play"
  | "task_blocker"
  | "release_health"
  | "viewer_opened";
type Attributes = Record<string, string | number>;
interface Item {
  readonly session: string;
  readonly at: number;
  readonly name: EventName;
  readonly attrs: Attributes;
}
function isWorkerDetail(name: EventName) {
  return name === "tool_result" || name === "skill_attached" || name === "skill_used";
}
interface Attempt {
  id: string;
  started: number;
  seen: Set<string>;
  idea?: { at: number; engine: GameEngine };
  feedback?: number;
}
const hour = 3600 * 1000;
const day = 24 * hour;
const steps = ["idea_sent", "build_verified", "play_requested", "first_blocker"];
const UnplayedIdeas = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      game: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
      id: Schema.String.check(
        Schema.isPattern(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
      ),
      started: Schema.Finite,
      at: Schema.Finite,
      engine: GameEngine,
      seen: Schema.Array(Schema.String),
    }),
  ).check(Schema.isMaxLength(64)),
);
const readUnplayed = Schema.decodeUnknownOption(UnplayedIdeas);
const writeUnplayed = Schema.encodeSync(UnplayedIdeas);
const versionFormat = /^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}$/;

export function usageTarget(
  host: { platform: string; appVersion: string; isDevelopment: boolean; isPackaged: boolean },
  env: Readonly<Record<string, string | undefined>>,
) {
  const platform: Platform | undefined =
    host.platform === "darwin"
      ? "macOS"
      : host.platform === "win32"
        ? "Windows"
        : host.platform === "linux"
          ? "Linux"
          : undefined;
  if (!platform || !versionFormat.test(host.appVersion) || isDoNotTrackSet(env)) return;
  const test = env.GLITCHLESS_BUILD_USAGE_TEST_URL;
  if (test !== undefined) {
    // Test traffic needs a private profile, an exact loopback endpoint and its own preference file.
    if (
      !env.GLITCHLESS_BUILD_DESKTOP_HOME ||
      !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/v1\/build-usage$/.test(test)
    )
      return;
    return { platform, version: host.appVersion, url: test, test: true };
  }
  if (
    host.isDevelopment ||
    !host.isPackaged ||
    env.CI ||
    env.GLITCHLESS_BUILD_DESKTOP_HOME ||
    env.GLITCHLESS_BUILD_HOME ||
    env.NODE_ENV === "test"
  )
    return;
  return {
    platform,
    version: host.appVersion,
    url: "https://api.glitchless.gg/v1/build-usage",
    test: false,
  };
}

function attempt(now: number): Attempt {
  return { id: NodeCrypto.randomUUID(), started: now, seen: new Set() };
}

export type UsageTarget = NonNullable<ReturnType<typeof usageTarget>>;

function unplayed(entry: Attempt, now: number) {
  return entry.idea && !entry.seen.has("first_play") && now - entry.idea.at < day
    ? entry.idea
    : undefined;
}

// No disk queue. Only an idea nobody has played yet outlives a restart, in a local note.
// All joins use the local game key. Serialize only newly constructed
// fields picked from the IPC schema, never an IPC payload or provider event.
export class BuildUsageReporter {
  private enabled = false;
  private queue: Item[] = [];
  private games = new Map<string, Attempt>();
  private saved = "";
  private setup: Attempt | undefined;
  private app: Attempt | undefined;
  private integrations: Attempt | undefined;
  private readonly observed = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private active: AbortController | undefined;
  private retry: { items: Item[]; id: string } | undefined;

  private readonly target: UsageTarget;
  private readonly allowed: () => boolean;
  private readonly send: typeof fetch;
  private readonly now: () => number;
  constructor(
    target: UsageTarget,
    allowed: () => boolean,
    send = fetch,
    // Comparable across restarts, and never runs backwards within one.
    now = () => performance.timeOrigin + performance.now(),
  ) {
    this.target = target;
    this.allowed = allowed;
    this.send = send;
    this.now = now;
  }
  enable(note = "") {
    this.enabled = true;
    this.saved = note;
    const now = this.now();
    for (const { game, id, started, at, engine, seen } of Option.getOrElse(
      readUnplayed(note),
      () => [],
    )) {
      if (at > now || started > now) continue;
      const entry: Attempt = { id, started, seen: new Set(seen), idea: { at, engine } };
      if (unplayed(entry, now)) this.games.set(game, entry);
    }
  }
  // The new note when it differs from the last one, or "" once every idea has been played.
  unsavedIdeas() {
    if (!this.enabled) return;
    const now = this.now();
    const ideas = [...this.games].flatMap(([game, entry]) => {
      const idea = unplayed(entry, now);
      return idea
        ? [{ game, id: entry.id, started: entry.started, ...idea, seen: [...entry.seen] }]
        : [];
    });
    const note = ideas.length ? writeUnplayed(ideas) : "";
    if (note === this.saved) return;
    this.saved = note;
    return note;
  }
  stop() {
    this.enabled = false;
    this.active?.abort();
    this.active = undefined;
    NodeTimers.clearTimeout(this.timer);
    this.timer = undefined;
    this.retry = undefined;
    this.queue = [];
    this.games.clear();
    this.saved = "";
    this.setup = undefined;
    this.app = undefined;
    this.integrations = undefined;
    this.observed.clear();
  }
  private canSend() {
    if (this.enabled && !this.allowed()) this.stop();
    return this.enabled;
  }
  private schedule(delay: number) {
    if (this.timer || this.active || (!this.queue.length && !this.retry)) return;
    // oxlint-disable-next-line effecttsgo/global-timers -- The flush timer must unref so idle sends never keep the desktop process alive.
    this.timer = NodeTimers.setTimeout(() => {
      void this.flush();
    }, delay);
    this.timer.unref();
  }
  private add(
    session: Attempt,
    name: EventName,
    attrs: Attributes = {},
    unique: string | null = name,
  ) {
    if (unique !== null && session.seen.has(unique)) return;
    // A burst of worker calls must leave room for play, feedback and crash receipts.
    if (this.queue.length >= 128) {
      if (isWorkerDetail(name)) return;
      const detail = this.queue.findIndex((item) => isWorkerDetail(item.name));
      if (detail === -1) return;
      this.queue.splice(detail, 1);
    }
    if (unique !== null) session.seen.add(unique);
    this.queue.push({ session: session.id, at: this.now(), name, attrs });
    this.schedule(1500);
  }
  health(result: Health) {
    if (!this.canSend()) return;
    if (!this.app || this.now() - this.app.started >= hour) this.app = attempt(this.now());
    this.add(
      this.app,
      "release_health",
      { result },
      result === "Crash" || result === "Renderer stopped" ? null : result,
    );
  }
  record(signal: Signal) {
    if (!this.canSend()) return;
    const now = this.now();
    // Isolate new events from the strict intake's other batches during rollout.
    // Count an observed connection once per app launch, even across windows and games.
    if (signal.type === "integration_connected" || signal.type === "devin_session_started") {
      if (!this.integrations || now - this.integrations.started >= hour)
        this.integrations = attempt(now);
      if (signal.type === "devin_session_started") {
        this.add(this.integrations, signal.type, {}, null);
      } else if (!this.observed.has(signal.integration)) {
        this.observed.add(signal.integration);
        this.add(this.integrations, signal.type, { integration: signal.integration }, null);
      }
      return;
    }
    if (this.setup && now - this.setup.started >= hour) this.setup = undefined;
    if (!("game" in signal)) {
      if (signal.type === "setup_started") this.setup ??= attempt(now);
      if (this.setup) this.add(this.setup, signal.type);
      return;
    }
    for (const [game, entry] of this.games) {
      if (now - entry.started < hour) continue;
      const idea = unplayed(entry, now);
      // An attempt ID never lasts longer than an hour, even while its idea waits for a first play.
      if (idea)
        this.games.set(game, {
          ...attempt(now),
          idea,
          seen: new Set(steps.filter((step) => entry.seen.has(step))),
        });
      else this.games.delete(game);
    }
    const key = hashTelemetryId(signal.game);
    let session = this.games.get(key);
    // The renderer may check a game it holds no attempt for. Only a waiting idea needs that.
    if (!session && signal.type === "build_verified") return;
    // A feature may have been used before the lead accepted the first idea.
    // Only that acceptance can tie a new game to the setup session.
    if (!session && this.games.size >= 64) return;
    if (signal.type === "idea_sent" && this.setup?.seen.has("agent_ready") && !session?.idea) {
      session = this.setup;
    }
    session ??= attempt(now);
    this.games.set(key, session);
    const add = (name: EventName, attrs: Attributes = {}, unique?: string | null) =>
      this.add(session, name, attrs, unique);
    const blocker = (reason: string) => {
      if (session.idea && !session.seen.has("first_play")) add("first_blocker", { reason });
    };
    const wait = (start: number) => Math.min(86400, Math.max(0, Math.round((now - start) / 1000)));
    switch (signal.type) {
      case "idea_sent":
        if (session.idea) return;
        this.setup = undefined;
        session.idea = { at: now, engine: signal.engine };
        add("idea_sent", { engine: signal.engine });
        break;
      case "build_verified":
        if (session.idea) add("build_verified");
        break;
      case "play_requested":
        if (session.seen.has("build_verified")) add("play_requested");
        break;
      case "launch_result":
        add("launch_result", { result: signal.result }, null);
        if (signal.result === "Failed" || signal.result === "Engine missing") {
          blocker("Launch failed");
        } else if (signal.result === "Unconfirmed" || signal.result === "Wrong version") {
          blocker(signal.result);
        } else if (
          signal.result === "Confirmed" &&
          session.idea &&
          session.seen.has("play_requested")
        ) {
          add("first_play", {
            engine: session.idea.engine,
            wait_s: wait(session.idea.at),
            within_10m: now - session.idea.at <= 600000 ? "yes" : "no",
          });
        }
        break;
      case "first_blocker":
        blocker(signal.reason);
        break;
      case "feedback_delivered":
        session.feedback ??= now;
        add("feedback_delivered", { input: signal.input });
        break;
      case "feedback_blocked":
        add("feedback_blocked", { reason: signal.reason });
        break;
      case "change_verified":
        if (session.feedback !== undefined) add("change_verified");
        break;
      case "change_played":
        if (session.feedback !== undefined && session.seen.has("change_verified")) {
          add("change_played", { wait_s: wait(session.feedback) });
          // A later playtest is a different attempt. Never link two completed feedback cycles.
          this.games.delete(key);
        }
        break;
      case "feature_used":
        add("feature_used", { feature: signal.feature }, signal.feature);
        if (signal.feature === "References" || signal.feature === "Assets") {
          add("viewer_opened", { feature: signal.feature }, `opened:${signal.feature}`);
        }
        break;
      case "skill_attached":
      case "skill_used":
        // The server deduplicates per run or tool call before stripping its ID.
        // Two helpers using the same guide are two uses, even within one attempt.
        add(signal.type, { skill: signal.skill }, null);
        break;
      case "tool_result": {
        const succeeded = signal.result === "Succeeded";
        // A numeric flag lets Cloud compute the rate over every call, including retries.
        add("tool_result", { tool: signal.tool, success: succeeded ? 1 : 0 }, null);
        if (succeeded && (signal.tool === "ui_add" || signal.tool === "glitchless_board")) {
          const feature = signal.tool === "ui_add" ? "References" : "Assets";
          add("feature_used", { feature }, feature);
        }
        break;
      }
      case "task_result":
        if (signal.task !== "Game design" && signal.task !== "Quest log")
          add("feature_used", { feature: "Swarm" }, "Swarm");
        add(
          "task_result",
          { provider: signal.provider, task: signal.task, result: signal.result },
          null,
        );
        if (signal.result === "Blocked") {
          add("task_blocker", { reason: signal.reason ?? "Other" }, null);
          if (signal.reason === "Provider timeout") blocker(signal.reason);
        }
        break;
    }
  }
  async flush() {
    NodeTimers.clearTimeout(this.timer);
    this.timer = undefined;
    if (this.active || !this.canSend()) return;
    const now = this.now();
    const retry = this.retry;
    this.retry = undefined;
    this.queue = this.queue.filter((item) => now - item.at < hour);
    const session = this.queue[0]?.session;
    const items = retry
      ? retry.items
      : this.queue.filter((item) => item.session === session).slice(0, 32);
    if (!items.length) return;
    this.queue = this.queue.filter((item) => !items.includes(item));
    if (now - items[0]!.at >= hour) {
      this.schedule(250);
      return;
    }
    const id = retry?.id ?? NodeCrypto.randomUUID();
    const controller = new AbortController();
    this.active = controller;

    let retryable = true;
    try {
      const response = await this.send(this.target.url, {
        method: "POST",
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          v: 1,
          version: this.target.version,
          platform: this.target.platform,
          session_id: items[0]!.session,
          batch_id: id,
          events: items.map((item) => ({
            name: item.name,
            attrs: item.attrs,
            age_s: Math.max(0, Math.floor((now - item.at) / 1000)),
          })),
        }),
      });
      retryable = response.status === 429 || response.status >= 500;
      await response.body?.cancel();
    } catch {
      // Usage reporting must never interrupt the creator or log request data.
    } finally {
      if (this.active === controller) {
        this.active = undefined;
        if (!retry && retryable && this.canSend()) this.retry = { items, id };
        this.schedule(this.retry ? 4000 : 250);
      }
    }
  }
}
