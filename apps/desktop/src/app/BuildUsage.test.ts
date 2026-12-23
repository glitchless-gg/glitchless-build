import { BuildUsageSignalSchema, BuildUsageWorker } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import { BuildUsageReporter, usageTarget } from "./BuildUsage.ts";

const host = { platform: "darwin", appVersion: "0.1.77", isDevelopment: false, isPackaged: true };
const env = {
  GLITCHLESS_BUILD_DESKTOP_HOME: "/temp/profile",
  GLITCHLESS_BUILD_USAGE_TEST_URL: "http://127.0.0.1:8877/v1/build-usage",
};
const game = "/private/user/NeverSend";
const decodeSignal = Schema.decodeUnknownSync(BuildUsageSignalSchema);
const decodeWorker = Schema.decodeUnknownSync(BuildUsageWorker);
function harness(status = 202, start = 0) {
  const bodies: {
    session_id: string;
    batch_id: string;
    events: { name: string; attrs: Record<string, unknown> }[];
  }[] = [];
  let time = start;
  let allowed = true;
  const reporter = new BuildUsageReporter(
    usageTarget(host, env)!,
    () => allowed,
    async (url, init) => {
      expect(url).toBe(env.GLITCHLESS_BUILD_USAGE_TEST_URL);
      expect(init?.credentials).toBe("omit");
      expect(init?.redirect).toBe("error");
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(null, { status });
    },
    () => time,
  );
  return {
    bodies,
    reporter,
    advance: (ms: number) => {
      time += ms;
    },
    block: () => {
      allowed = false;
    },
  };
}
describe("Build usage", () => {
  it("counts observed connections once and each confirmed Devin start separately without account data", async () => {
    const { reporter, bodies, advance } = harness();
    const connected = decodeSignal({
      type: "integration_connected",
      integration: "Devin",
      orgId: "private",
    });
    expect(() =>
      decodeSignal({ type: "integration_connected", integration: "private-server" }),
    ).toThrow();
    reporter.record({ type: "devin_session_started" });
    reporter.enable();
    reporter.record(connected);
    reporter.record(connected);
    reporter.record({ type: "devin_session_started" });
    reporter.record({ type: "devin_session_started" });
    reporter.health("Started");
    await reporter.flush();
    await reporter.flush();
    expect(bodies[0]?.events).toEqual([
      { name: "integration_connected", attrs: { integration: "Devin" }, age_s: 0 },
      { name: "devin_session_started", attrs: {}, age_s: 0 },
      { name: "devin_session_started", attrs: {}, age_s: 0 },
    ]);
    expect(bodies[1]?.events.map((e) => e.name)).toEqual(["release_health"]);
    advance(3600001);
    reporter.record(connected);
    await reporter.flush();
    expect(bodies).toHaveLength(2);
    reporter.record({ type: "integration_connected", integration: "Meshy" });
    reporter.stop();
    await reporter.flush();
    expect(bodies).toHaveLength(2);
  });

  it("excludes dev, test, managed homes, redirects to arbitrary hosts and Do Not Track", () => {
    expect(usageTarget(host, {})?.url).toBe("https://api.glitchless.gg/v1/build-usage");
    expect(usageTarget({ ...host, isPackaged: false }, {})).toBeUndefined();
    expect(usageTarget({ ...host, appVersion: "0.1.77-user" }, {})).toBeUndefined();
    expect(usageTarget(host, { GLITCHLESS_BUILD_DESKTOP_HOME: "tmp" })).toBeUndefined();
    expect(usageTarget(host, { ...env, DO_NOT_TRACK: "1" })).toBeUndefined();
    expect(
      usageTarget(host, { ...env, GLITCHLESS_BUILD_USAGE_TEST_URL: "https://other.test/" }),
    ).toBeUndefined();
    expect(
      usageTarget(host, { GLITCHLESS_BUILD_USAGE_TEST_URL: env.GLITCHLESS_BUILD_USAGE_TEST_URL }),
    ).toBeUndefined();
  });
  it("defaults off, cannot backfill and refuses unbounded category values", async () => {
    const { reporter, bodies } = harness();
    reporter.health("Started");
    reporter.record({ type: "idea_sent", game, engine: "web" });
    reporter.enable();
    reporter.record({ type: "build_verified", game });
    reporter.record({ type: "change_played", game });
    await reporter.flush();
    expect(bodies).toEqual([]);
    expect(() => decodeSignal({ type: "feature_used", game, feature: "private text" })).toThrow();
    expect(() => decodeSignal({ type: "release_health", result: "Crash" })).toThrow();
    reporter.record(
      decodeSignal({ type: "feature_used", game, feature: "Voice", chat: "NeverSend" }),
    );
    reporter.record({ type: "feature_used", game, feature: "Voice" });
    await reporter.flush();
    expect(bodies[0]?.events).toHaveLength(1);
    expect(JSON.stringify(bodies)).not.toContain("NeverSend");
    reporter.stop();
  });
  it("counts successful crew use separately from opens and only shares approved worker categories", async () => {
    const { reporter, bodies } = harness();
    const read = { type: "skill_used", game, skill: "anime-characters" };
    const call = { type: "tool_result", game, tool: "ui_add", result: "Succeeded" };
    expect(() => decodeSignal(read)).toThrow();
    expect(() => decodeSignal(call)).toThrow();
    expect(() => decodeWorker({ ...call, tool: "private-tool" })).toThrow();
    expect(() => decodeWorker({ ...read, skill: "my-skill" })).toThrow();
    reporter.record(decodeWorker(call));
    reporter.enable();
    reporter.record(decodeWorker({ ...read, type: "skill_attached" }));
    reporter.record(decodeWorker(read));
    reporter.record(decodeWorker(read));
    reporter.record(decodeWorker({ ...call, tool: "glitchless_board", result: "Failed" }));
    reporter.record(decodeWorker({ ...call, input: "NeverSend" }));
    reporter.record(decodeWorker(call));
    await reporter.flush();
    expect(bodies[0]?.events.map(({ name, attrs }) => [name, attrs])).toEqual([
      ["skill_attached", { skill: "anime-characters" }],
      ["skill_used", { skill: "anime-characters" }],
      ["skill_used", { skill: "anime-characters" }],
      ["tool_result", { tool: "glitchless_board", success: 0 }],
      ["tool_result", { tool: "ui_add", success: 1 }],
      ["feature_used", { feature: "References" }],
      ["tool_result", { tool: "ui_add", success: 1 }],
    ]);
    reporter.record({ type: "feature_used", game, feature: "References" });
    reporter.record({ type: "feature_used", game, feature: "References" });
    reporter.record(decodeWorker({ ...call, tool: "glitchless_board" }));
    await reporter.flush();
    expect(bodies[1]?.events.map(({ name, attrs }) => [name, attrs])).toEqual([
      ["viewer_opened", { feature: "References" }],
      ["tool_result", { tool: "glitchless_board", success: 1 }],
      ["feature_used", { feature: "Assets" }],
    ]);
    expect(JSON.stringify(bodies)).not.toContain("NeverSend");
    reporter.stop();
  });
  it("joins setup and first play within one attempt only, times the right launch and ignores repeats", async () => {
    const { reporter, advance, bodies } = harness();
    reporter.enable();
    reporter.record({ type: "setup_started" });
    reporter.record({ type: "agent_ready" });
    reporter.record({ type: "idea_sent", game, engine: "godot" });
    advance(300000);
    reporter.record({ type: "idea_sent", game, engine: "web" });
    reporter.record({ type: "build_verified", game });
    reporter.record({ type: "play_requested", game });
    reporter.record({ type: "launch_result", game, result: "Opened" });
    reporter.record({ type: "launch_result", game, result: "Engine missing" });
    reporter.record({ type: "launch_result", game: "parallel", result: "Confirmed" });
    advance(300001);
    reporter.record({ type: "launch_result", game, result: "Confirmed" });
    reporter.record({ type: "launch_result", game, result: "Confirmed" });
    await reporter.flush();
    await reporter.flush();
    expect(bodies[0]?.events.filter((e) => e.name === "first_play").map((e) => e.attrs)).toEqual([
      { engine: "godot", wait_s: 600, within_10m: "no" },
    ]);
    expect(bodies[0]?.events.filter((e) => e.name === "first_blocker").map((e) => e.attrs)).toEqual(
      [{ reason: "Launch failed" }],
    );
    expect(bodies[0]?.events[0]?.name).toBe("setup_started");
    expect(bodies[0]?.session_id).not.toBe(bodies[1]?.session_id);
    expect(bodies[1]?.events.map((e) => e.name)).toEqual(["launch_result"]);
    reporter.stop();
  });
  it("counts a first play once after restarts, with a new attempt ID after an hour", async () => {
    const before = harness();
    before.reporter.enable();
    before.reporter.record({ type: "idea_sent", game, engine: "web" });
    await before.reporter.flush();
    const note = before.reporter.unsavedIdeas()!;
    expect(note).not.toContain("NeverSend");
    expect(before.reporter.unsavedIdeas()).toBeUndefined();
    before.reporter.stop();
    expect(before.reporter.unsavedIdeas()).toBeUndefined();

    const play = async (start: number, saved: string) => {
      const { reporter, bodies } = harness(202, start);
      reporter.enable(saved);
      reporter.record({ type: "build_verified", game });
      reporter.record({ type: "play_requested", game });
      reporter.record({ type: "launch_result", game, result: "Confirmed" });
      await reporter.flush();
      const left = reporter.unsavedIdeas();
      reporter.stop();
      return { id: bodies[0]?.session_id, events: bodies[0]?.events, left };
    };
    const soon = await play(1800000, note);
    expect(soon.id).toBe(before.bodies[0]?.session_id);
    expect(soon.events?.find((e) => e.name === "first_play")?.attrs).toEqual({
      engine: "web",
      wait_s: 1800,
      within_10m: "no",
    });
    expect(soon.left).toBe("");
    const later = await play(7200000, note);
    expect(later.id).not.toBe(soon.id);
    expect(later.events?.map((e) => e.name)).toEqual([
      "build_verified",
      "play_requested",
      "launch_result",
      "first_play",
    ]);
    for (const [start, saved] of [
      [86400000, note],
      [1800000, ""],
      [1800000, "[{}]"],
    ] as const) {
      const none = await play(start, saved);
      expect(none.events?.map((e) => e.name)).toEqual(["launch_result"]);
    }
  });
  it("keeps existing F8 attempts separate, rotates IDs and drops queued events on revoke", async () => {
    const { reporter, bodies, advance, block } = harness();
    reporter.enable();
    reporter.record({ type: "feedback_delivered", game, input: "Voice" });
    reporter.record({ type: "change_played", game });
    advance(88000);
    reporter.record({ type: "change_verified", game });
    reporter.record({ type: "change_played", game });
    await reporter.flush();
    expect(bodies[0]?.events.map((e) => e.name)).toEqual([
      "feedback_delivered",
      "change_verified",
      "change_played",
    ]);
    expect(bodies[0]?.events[2]?.attrs).toEqual({ wait_s: 88 });
    reporter.health("Crash");
    reporter.stop();
    reporter.enable();
    reporter.record({ type: "feature_used", game, feature: "Assets" });
    await reporter.flush();
    expect(bodies[1]?.session_id).not.toBe(bodies[0]?.session_id);
    reporter.health("Update ready");
    block();
    await reporter.flush();
    expect(bodies).toHaveLength(2);
    reporter.stop();
  });
  it("keeps feedback and launch results when worker calls fill the queue", async () => {
    const { reporter, bodies } = harness();
    reporter.enable();
    for (let i = 0; i < 150; i++) {
      reporter.record({ type: "tool_result", game, tool: "game_check", result: "Succeeded" });
    }
    reporter.record({ type: "launch_result", game, result: "Confirmed" });
    reporter.record({ type: "feedback_delivered", game, input: "Text" });
    for (let i = 0; i < 5; i++) await reporter.flush();
    expect(bodies).toHaveLength(4);
    const names = bodies.flatMap((body) => body.events.map((e) => e.name));
    expect(names).toHaveLength(128);
    expect(names.slice(-2)).toEqual(["launch_result", "feedback_delivered"]);
    reporter.stop();
  });
  it("aborts outstanding requests and never revives a retry when re-enabled", async () => {
    let signal: AbortSignal | undefined;
    const reporter = new BuildUsageReporter(
      usageTarget(host, env)!,
      () => true,
      async (_, init) => {
        signal = init?.signal ?? undefined;
        await new Promise<void>((resolve) =>
          signal?.addEventListener("abort", () => resolve(), { once: true }),
        );
        return new Response(null, { status: 500 });
      },
    );
    reporter.enable();
    reporter.health("Started");
    const pending = reporter.flush();
    reporter.stop();
    reporter.enable();
    expect(signal?.aborted).toBe(true);
    await pending;
    await reporter.flush();
    reporter.stop();
  });
  it("caps batches, retries a transient failure once with its original ID, and expires old data", async () => {
    const { reporter, bodies, advance } = harness(503);
    reporter.enable();
    for (let i = 0; i < 36; i++)
      reporter.record({
        type: "task_result",
        game,
        task: "Writing",
        provider: "Claude",
        result: "Finished",
      });
    await reporter.flush();
    await reporter.flush();
    await reporter.flush();
    expect(bodies.map((b) => b.events.length)).toEqual([32, 32, 5]);
    expect(bodies[0]?.batch_id).toEqual(bodies[1]?.batch_id);
    expect(bodies[0]?.batch_id).not.toEqual(bodies[2]?.batch_id);
    advance(3600000);
    await reporter.flush();
    expect(bodies).toHaveLength(3);
    reporter.stop();
  });
});
