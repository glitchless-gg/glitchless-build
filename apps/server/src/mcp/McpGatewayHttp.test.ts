import { assert, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { makeDownloadGate, makeTripoGate } from "./McpGatewayHttp.ts";

it.effect(
  "spaces Suno downloads across workers while creation, waits and unrelated calls stay parallel",
  () =>
    Effect.gen(function* () {
      const gate = yield* makeDownloadGate;
      const suno = "https://api.suno.com/mcp";
      const call = (name: string) =>
        new TextEncoder().encode(JSON.stringify({ method: "tools/call", params: { name } }));
      for (const name of ["audio-create", "audio-wait", "account-usage"])
        assert.isUndefined(gate(suno, call(name)));
      assert.isUndefined(gate(suno, undefined));
      assert.isUndefined(gate(suno, new Uint8Array([0])));
      assert.isUndefined(gate(suno + ".custom", call("audio-download")));
      const arrivals: number[] = [];
      const batch = yield* Effect.forEach(
        ["audio-download", "audio-download", "audio_download", "audio-download"],
        (name, index) =>
          Effect.gen(function* () {
            const wait = gate(suno, call(name));
            assert.isDefined(wait);
            yield* wait;
            arrivals.push(yield* Clock.currentTimeMillis);
            if (index === 0) yield* Effect.sleep(1300);
          }).pipe(Effect.scoped),
        { concurrency: "unbounded" },
      ).pipe(Effect.forkChild);
      yield* TestClock.adjust(4600);
      yield* Fiber.join(batch);
      assert.deepStrictEqual(arrivals, [0, 2400, 3500, 4600]);
    }),
);

it.effect(
  "queues new Tripo jobs on capacity signals without replaying or blocking status requests",
  () =>
    Effect.gen(function* () {
      const gate = yield* makeTripoGate;
      const encoder = new TextEncoder();
      const url = "https://msapi.tripo3d.ai/mcp";
      const call = (name: string) =>
        encoder.encode(JSON.stringify({ method: "tools/call", params: { name } }));
      const body = call("tripo_text_to_model");
      assert.isUndefined(gate(url + "/custom", body));
      assert.isUndefined(gate(url, call("tripo_get_model_task")));
      assert.isUndefined(gate(url, call("tripo_list_active_model_tasks")));
      const arrivals: number[] = [];
      const all = yield* Effect.forEach(
        [200, 200, 429, 200],
        (status, i) =>
          Effect.gen(function* () {
            const model = gate(url, body)!;
            yield* model.reserve;
            arrivals.push(yield* Clock.currentTimeMillis);
            if (i === 0) {
              yield* Effect.sleep(350);
              yield* model.observe(status, encoder.encode('data: {"error":"concurrency_'));
              yield* model.observe(status, encoder.encode('limit_reached"}'));
            } else yield* model.observe(status, encoder.encode('{"task_id":"existing"}'));
          }).pipe(Effect.scoped),
        { concurrency: "unbounded" },
      ).pipe(Effect.forkChild);
      yield* TestClock.adjust(25_000);
      yield* Fiber.join(all);
      assert.deepStrictEqual(arrivals, [0, 12350, 12350, 24350]);
    }),
);
