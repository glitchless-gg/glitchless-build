// oxlint-disable effecttsgo/node-builtin-import -- Cancellable Node transport with unref timers so reporting cannot delay quitting.
import * as NodeTimers from "node:timers";
import * as NodeCrypto from "node:crypto";
import type { BuildUsageSignal, BuildUsageWorker, GameEngine } from "@t3tools/contracts";
import { isDoNotTrackSet } from "@t3tools/shared/otelEnvironment";

type Platform = "macOS" | "Windows" | "Linux";
type Health =
  | "Started"
  | "Startup failed"
  | "Crash"
  | "Renderer stopped"
  | "Update ready"
  | "Update installed"
  | "Update failed";
type Signal = BuildUsageSignal | BuildUsageWorker;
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

// No disk queue. All joins use the local game key. Serialize only newly constructed
// fields picked from the IPC schema, never an IPC payload or provider event.
export class BuildUsageReporter {
  private enabled = false;
  private queue: Item[] = [];
  private games = new Map<string, Attempt>();
  private setup: Attempt | undefined;
  private app: Attempt | undefined;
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
    now = () => performance.now(),
  ) {
    this.target = target;
    this.allowed = allowed;
    this.send = send;
    this.now = now;
  }
  enable() {
    this.enabled = true;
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
    this.setup = undefined;
    this.app = undefined;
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
    if (this.setup && now - this.setup.started >= hour) this.setup = undefined;
    if (!("game" in signal)) {
      if (signal.type === "setup_started") this.setup ??= attempt(now);
      if (this.setup) this.add(this.setup, signal.type);
      return;
    }
    for (const [game, entry] of this.games) {
      if (now - entry.started >= hour) this.games.delete(game);
    }
    let session = this.games.get(signal.game);
    // A feature may have been used before the lead accepted the first idea.
    // Only that acceptance can tie a new game to the setup session.
    if (!session && this.games.size >= 64) return;
    if (signal.type === "idea_sent" && this.setup?.seen.has("agent_ready") && !session?.idea) {
      session = this.setup;
    }
    session ??= attempt(now);
    this.games.set(signal.game, session);
    const add = (name: EventName, attrs: Attributes = {}, key?: string | null) =>
      this.add(session, name, attrs, key);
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
        if (signal.result !== "Confirmed") {
          blocker(signal.result === "Failed" ? "Launch failed" : signal.result);
        } else if (session.idea && session.seen.has("play_requested")) {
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
          this.games.delete(signal.game);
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
