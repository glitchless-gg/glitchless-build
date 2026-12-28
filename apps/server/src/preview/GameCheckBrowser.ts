import { GAME_CHECK_TIMEOUT_MS } from "@t3tools/shared/gamePlay";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import type { Page } from "playwright-core";

const measurement = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 10000 }));
const isStrike = Schema.is(
  Schema.Struct({
    foot: measurement,
    grip: measurement,
    arc: measurement,
    step: measurement,
    samples: measurement.check(Schema.isInt()),
  }),
);

const actorMotion = Schema.Struct({
  jaw: measurement,
  eyes: measurement,
  lips: measurement,
  action: measurement,
  samples: measurement.check(Schema.isInt()),
});
const isActorMotion = Schema.is(actorMotion);

export const Result = Schema.Struct({
  queueMs: Schema.optionalKey(Schema.Number),
  probeMs: Schema.optionalKey(Schema.Number),
  shared: Schema.optionalKey(Schema.Boolean),
  active: Schema.optionalKey(Schema.Boolean),
  inactive: Schema.optionalKey(Schema.String),
  playMap: Schema.optionalKey(
    Schema.Struct({
      listed: Schema.Array(Schema.String),
      skipped: Schema.Array(Schema.String),
      hidden: Schema.optionalKey(Schema.Array(Schema.String)),
      unlisted: Schema.optionalKey(Schema.Array(Schema.String)),
    }),
  ),
  actor: Schema.optionalKey(actorMotion),
  ready: Schema.Boolean,
  localPlaytest: Schema.Boolean,
  previewRepaired: Schema.Boolean,
  offline: Schema.Boolean,
  asset: Schema.optionalKey(
    Schema.Struct({
      path: Schema.String,
      status: Schema.NullOr(Schema.Number),
      hint: Schema.optionalKey(Schema.String),
    }),
  ),
  sword: Schema.optionalKey(
    Schema.Struct({
      footMm: Schema.Number,
      gripMm: Schema.Number,
      arcDegrees: Schema.Number,
      stepDegrees: Schema.Number,
      samples: Schema.Number,
    }),
  ),
  movement: Schema.optionalKey(
    Schema.Literals([
      "passed",
      "idle",
      "walk",
      "run",
      "jump",
      "movingAttack",
      "dialogue",
      "attack",
      "alternate",
      "footPlant",
      "grip",
      "swing",
      "recovery",
    ]),
  ),
  reason: Schema.NullOr(
    Schema.Literals([
      "entry",
      "map",
      "unavailable",
      "timeout",
      "stale",
      "asset",
      "blocked",
      "scene",
      "movement",
      "runtime",
      "sdk",
    ]),
  ),
});

export type Result = typeof Result.Type;
const isResult = Schema.is(Result);

export const failed = (reason: NonNullable<Result["reason"]>): Result => ({
  ready: false,
  localPlaytest: false,
  previewRepaired: false,
  offline: false,
  reason,
});

export class GameCheckBrowser extends Context.Service<
  GameCheckBrowser,
  {
    readonly check: (
      url: string,
      local: boolean,
      testMovement?: boolean,
      revision?: string,
    ) => Effect.Effect<Result>;
  }
>()("t3/preview/GameCheckBrowser") {}

// Only local requests observed by the browser. Discard the signed prefix,
// query, hidden paths and arbitrary text from the page or network errors.
function failedFile(directory: string, raw: string, status: number | null): Result["asset"] {
  if (!raw.startsWith(directory)) return;
  const path = raw.slice(directory.length).split(/[?#]/, 1)[0]?.replaceAll("%20", " ");
  if (!path || path.length > 240 || !/\.[a-z0-9]{1,8}$/i.test(path)) return;
  if (
    path
      .split("/")
      .some(
        (part) =>
          !/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,95}$/u.test(part) ||
          /^(?:credentials?|secrets?|private|passwords?|tokens?|auth|keys?)(?:[_. -]|$)/i.test(
            part,
          ),
      )
  )
    return;
  return {
    path,
    status,
    ...(/\.(?:json|bin)$/i.test(path)
      ? {
          hint: "Play excludes raw JSON and BIN. Bundle public game data in a module. For Mazat import the exported preview.mjs.",
        }
      : {}),
  };
}

// One-button sword games own their timing windows. The isolated frame
// exposes only a stage, a single input binding and numeric rig measurements.
async function checkSword(page: Page, startup: Result): Promise<Result> {
  const html = page.frameLocator("iframe").frameLocator("iframe");
  const root = html.locator("html");
  let step: NonNullable<Result["movement"]> = "attack";
  const fail = (movement: typeof step, sword?: Result["sword"]): Result => ({
    ...startup,
    ready: false,
    reason: "movement",
    movement,
    ...(sword ? { sword } : {}),
  });
  const wait = (stage: string) =>
    html
      .locator('html[data-mazat-sword="' + stage + '"]')
      .waitFor({ state: "attached", timeout: 9000 });
  const press = async (key: string | null) => {
    if (key === "Click") return page.mouse.click(400, 225);
    if (!key || !/^(?:Space|Enter|[a-z])$/.test(key)) throw Error("Unsupported action key");
    await page.keyboard.press(key);
  };
  try {
    const stage = await root.getAttribute("data-mazat-sword");
    if (stage === "start") await press(await root.getAttribute("data-mazat-start"));
    else if (stage !== "ready" && stage !== "wait") return fail("idle");
    const attack = await root.getAttribute("data-mazat-attack");
    await wait("ready");
    await press(attack);
    step = "swing";
    await wait("swing");
    step = "recovery";
    await html.locator("html[data-mazat-strike]").waitFor({ state: "attached", timeout: 9000 });
    const text = await root.getAttribute("data-mazat-strike");
    if (!text || text.length > 512) return fail("swing");
    const stats: unknown = JSON.parse(text);
    if (!isStrike(stats)) return fail("swing");
    const sword = {
      footMm: Math.round(stats.foot * 1000),
      gripMm: Math.round(stats.grip * 1000),
      arcDegrees: Math.round(stats.arc),
      stepDegrees: Math.round(stats.step),
      samples: stats.samples,
    };
    if (stats.foot > 0.02) return fail("footPlant", sword);
    if (stats.grip > 0.025) return fail("grip", sword);
    if (stats.samples < 5 || stats.arc < 90 || stats.step > 75 || stats.step === 0)
      return fail("swing", sword);
    return { ...startup, movement: "passed", sword };
  } catch {
    return fail(step);
  }
}

// Speaking rigs expose one start key and the range of motion observed on
// the live skeleton. The host owns thresholds and discards other page data.
async function checkActor(page: Page, startup: Result): Promise<Result> {
  const html = page.frameLocator("iframe").frameLocator("iframe");
  const fail = { ...startup, ready: false, reason: "movement", movement: "dialogue" } as const;
  try {
    const key = await html.locator("html").getAttribute("data-human-start");
    if (!key || !/^(?:Space|Enter|[a-z])$/.test(key)) return fail;
    await page.keyboard.press(key);
    const report = html.locator("html[data-human-motion]");
    await report.waitFor({ state: "attached", timeout: 30000 });
    const text = await report.getAttribute("data-human-motion");
    if (!text || text.length > 256) return fail;
    const stats: unknown = JSON.parse(text);
    if (!isActorMotion(stats)) return fail;
    const { jaw, eyes, lips, action, samples } = stats;
    const actor = { jaw, eyes, lips, action, samples };
    if (samples < 4 || jaw < 0.25 || eyes < 0.03 || lips < 0.025 || lips > 1)
      return { ...fail, actor };
    if (action < 4) return { ...fail, actor, movement: "attack" };
    return { ...startup, actor, movement: "passed" };
  } catch {
    return fail;
  }
}

// The game reports the state reached by its simulation. Only the server
// chooses the keys, expected states and result values.
async function checkMovement(page: Page, startup: Result): Promise<Result> {
  const html = page.frameLocator("iframe").frameLocator("iframe");
  let step: NonNullable<Result["movement"]> = "idle";
  const wait = async (next: typeof step, state = next) => {
    step = next;
    await html.locator('html[data-mazat-motion="' + state + '"]').waitFor({
      state: "attached",
      timeout: 6500,
    });
  };
  const keys = page.keyboard;
  try {
    const rig = html.locator(
      "html[data-mazat-motion], html[data-mazat-sword], html[data-human-start]",
    );
    await rig.waitFor({ state: "attached", timeout: 6500 });
    if (await rig.getAttribute("data-human-start")) return checkActor(page, startup);
    if (await rig.getAttribute("data-mazat-sword")) return checkSword(page, startup);
    await wait("idle");
    await keys.down("w");
    await wait("walk");
    await keys.down("Shift");
    await wait("run");
    await keys.down("Space");
    await wait("jump");
    await keys.up("Space");
    await wait("run");
    await keys.down("j");
    await wait("movingAttack");
    await keys.up("j");
    await keys.up("Shift");
    await keys.up("w");
    await wait("recovery", "idle");
    await keys.down("j");
    await wait("attack");
    await keys.up("j");
    await wait("recovery", "idle");
    await keys.down("k");
    await wait("alternate");
    await keys.up("k");
    await wait("recovery", "idle");
    return { ...startup, movement: "passed" };
  } catch {
    return { ...startup, ready: false, reason: "movement", movement: step };
  }
}

// The renderer is disposable. Use the same nested sandbox and startup channel
// as FirstBuildCheck. The live game never receives these keys.
async function probe(
  page: Page,
  url: string,
  local: boolean,
  testMovement: boolean,
): Promise<Result> {
  const directory = new URL(".", url).href;
  // Keep the multi-frame keyboard check usable with software WebGL.
  if (testMovement) await page.setViewportSize({ width: 800, height: 450 });
  let asset: Result["asset"];
  page.on("response", (response) => {
    if (response.status() >= 400)
      asset ??= failedFile(directory, response.url(), response.status());
  });
  page.on("requestfailed", (request) => {
    if (request.method() === "GET") asset ??= failedFile(directory, request.url(), null);
  });
  await page.route("**/*", (route) => {
    const request = route.request();
    return request.method() === "GET" && request.url().startsWith(directory)
      ? route.fallback()
      : route.abort();
  });
  const result = await page.evaluate<unknown>(`new Promise(resolve => {
    const frame = document.createElement("iframe");
    frame.sandbox = "allow-scripts";
    frame.allow = "autoplay 'none'";
    frame.referrerPolicy = "no-referrer";
    frame.style = "position:fixed;inset:0;border:0;width:100vw;height:100vh";
    let port;
    addEventListener("message", event => {
      if (port || event.origin !== "null" || event.data !== "glitchless-build:first-check" ||
          !event.source || !frame.contentWindow?.length ||
          event.source !== frame.contentWindow.frames[0] || !event.ports[0]) return;
      port = event.ports[0];
      // The SDK suspends sampling on blur. Focus only this disposable
      // browser's nested game, without a click or touching the live preview.
      frame.contentWindow.frames[0].focus();
      port.onmessage = ({ data }) => {
        port.close();
        const localPlaytest = data?.localPlaytest === true;
        const missing = data?.sdkError === true || (data?.ready === true && ${local} && !localPlaytest);
        const ready = data?.ready === true && !missing;
        const known = ["asset","blocked","scene","runtime"].includes(data?.reason);
        resolve({
          ready, localPlaytest,
          offline: data?.offline === true,
          previewRepaired: data?.previewRepaired === true,
          reason: missing ? "sdk" : ready ? null : known ? data.reason : "runtime",
        });
      };
    });
    frame.src = ${JSON.stringify(url)};
    document.body.append(frame);
  })`);
  if (!isResult(result)) return failed("unavailable");
  if (asset && result.reason === "asset") return { ...result, asset };
  return result.ready && testMovement ? checkMovement(page, result) : result;
}

export const make = Effect.fn("GameCheckBrowser.make")(function* (
  scratchPage: () => Promise<Page>,
) {
  const active = yield* Semaphore.make(2);
  const inFlight = new Map<string, Effect.Effect<Result>>();
  const run = Effect.fn("GameCheckBrowser.probe")(function* (
    url: string,
    local: boolean,
    testMovement: boolean,
  ) {
    const queued = yield* Clock.currentTimeMillis;
    return yield* active.withPermits(1)(
      Effect.gen(function* () {
        const queueMs = Math.max(0, (yield* Clock.currentTimeMillis) - queued);
        const result = yield* Effect.acquireUseRelease(
          Effect.tryPromise({ try: scratchPage, catch: () => failed("unavailable") }),
          (page) =>
            Effect.gen(function* () {
              const started = yield* Clock.currentTimeMillis;
              const outcome = yield* Effect.tryPromise({
                try: () => probe(page, url, local, testMovement),
                catch: () => failed("unavailable"),
              }).pipe(
                Effect.timeoutOrElse({
                  duration: testMovement ? "50 seconds" : GAME_CHECK_TIMEOUT_MS,
                  orElse: () => Effect.succeed(failed("timeout")),
                }),
                Effect.catch((failure) => Effect.succeed(failure)),
              );
              return {
                ...outcome,
                probeMs: Math.max(0, (yield* Clock.currentTimeMillis) - started),
              };
            }),
          (page) =>
            Effect.promise(() =>
              page
                .context()
                .close()
                .catch(() => undefined),
            ),
        ).pipe(Effect.catch((failure) => Effect.succeed(failure)));
        return { ...result, queueMs };
      }),
    );
  });
  return GameCheckBrowser.of({
    check: Effect.fn("GameCheckBrowser.check")(function* (
      url,
      local,
      testMovement = false,
      revision,
    ) {
      const work = run(url, local, testMovement);
      // Asset revisions are unique across documents and cover observed dependencies.
      // Signed URL leases differ across callers. Untracked documents cannot be shared.
      if (!revision) return yield* work;
      const key = [revision, local, testMovement].join(":");
      const fresh = yield* Effect.cached(
        work.pipe(Effect.ensuring(Effect.sync(() => inFlight.delete(key)))),
      );
      const current = inFlight.get(key);
      if (current) return { ...(yield* current), shared: true };
      inFlight.set(key, fresh);
      return yield* fresh;
    }),
  });
});
