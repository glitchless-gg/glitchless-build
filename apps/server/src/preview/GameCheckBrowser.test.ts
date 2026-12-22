import { expect, it } from "@effect/vitest";
import { GAME_CHECK_TIMEOUT_MS } from "@t3tools/shared/gamePlay";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import type { Page } from "playwright-core";
import { make } from "./GameCheckBrowser.ts";

it.effect("gives a queued revision its own full probe after two different revisions time out", () =>
  Effect.gen(function* () {
    const busy = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let probes = 0;
    let closed = 0;
    const browser = yield* make(
      async () =>
        ({
          on: () => {},
          route: async () => {},
          evaluate: async () => {
            if (++probes === 2) busy.resolve();
            await release.promise;
            return {
              ready: true,
              localPlaytest: false,
              offline: false,
              previewRepaired: false,
              reason: null,
            };
          },
          context: () => ({
            close: async () => {
              closed++;
            },
          }),
        }) as unknown as Page,
    );
    const burst = yield* Effect.forEach(
      ["first", "second", "third"],
      (revision) => browser.check("http://127.0.0.1:3000/play/index.html", false, false, revision),
      { concurrency: "unbounded" },
    ).pipe(Effect.forkChild);
    yield* Effect.promise(() => busy.promise);
    yield* TestClock.adjust(GAME_CHECK_TIMEOUT_MS);
    release.resolve();
    const results = yield* Fiber.join(burst);
    expect(results.slice(0, 2)).toMatchObject([
      { reason: "timeout", queueMs: 0, probeMs: GAME_CHECK_TIMEOUT_MS },
      { reason: "timeout", queueMs: 0, probeMs: GAME_CHECK_TIMEOUT_MS },
    ]);
    expect(results[2]).toMatchObject({ ready: true, queueMs: GAME_CHECK_TIMEOUT_MS, probeMs: 0 });
    expect(closed).toBe(3);
  }),
);
