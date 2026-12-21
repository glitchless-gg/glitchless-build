import { describe, expect, it } from "@effect/vitest";
import { SpectatorDisplay } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { TestClock } from "effect/testing";
import { chromium } from "playwright-core";
import { makeGameSpectator } from "./gameSpectator.ts";
import { createOverrideRateTable } from "./usage/usagePricing.ts";
const session = "01234567-89ab-cdef-0123-456789abcdef";
const display = {
  active: 3,
  cheer: 0,
  quest: { phase: "Prototype", objective: "Choose a look", done: false },
  labels: { start: "Quest", done: "Won", swarm: "Swarm", cook: "Cook", crew: "Crew" },
};
const style = {
  tag: "BEE",
  accent: "#ffa000",
  effect: "bounce",
  calls: { cook: "Time for honey!", swarm: "Hive ready!" },
  lines: { lead: ["Flying", "Landed"], artist: ["Painting", "All done!"] },
  mascot: {
    colors: ["#342111", "#ffa000"],
    rows: [
      ".11..11.",
      ".211112.",
      "12222221",
      "12122121",
      "12211221",
      ".111111.",
      ".122221.",
      "..1111..",
    ],
  },
} as const;
describe("the local spectator source", () => {
  it.effect("keeps the game clear between manual reactions and swarm launches", () =>
    Effect.gen(function* () {
      const control = yield* makeGameSpectator();
      const plain = { ...display, active: 0, quest: null };
      const source = yield* control({ session, open: true, display: plain });
      const browser = yield* Effect.acquireRelease(
        Effect.promise(() => chromium.launch({ headless: true })),
        (instance) => Effect.promise(() => instance.close()),
      );
      const tab = yield* Effect.promise(async () => {
        const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
        await page.clock.install();
        await page.goto("http://127.0.0.1:" + source!.port + "/" + source!.id + "/");
        await page.locator("body[data-corner]").waitFor({ state: "attached" });
        expect(await page.locator("main").isVisible()).toBe(false);
        expect(await page.locator("aside").isVisible()).toBe(false);
        expect(await page.locator("#goal").textContent()).toBe("");
        return page;
      });
      yield* control({ session, open: false, display: { ...plain, active: 3 } });
      yield* Effect.promise(async () => {
        await tab.locator('aside[data-kind="swarm"]').waitFor();
        expect(await tab.locator("main").isVisible()).toBe(false);
        await tab.setViewportSize({ width: 375, height: 812 });
      });
      yield* control({
        session,
        open: false,
        display: { ...plain, active: 3, cheer: 1, cheerKind: "cook" },
      });
      yield* Effect.promise(async () => {
        const burst = tab.locator('aside[data-kind="cook"]');
        await burst.waitFor();
        expect(await tab.locator("main").isVisible()).toBe(false);
        expect(await tab.locator("#crew").textContent()).toBe("");
        await tab.clock.fastForward(2500);
        await burst.waitFor({ state: "hidden" });
        expect(await tab.locator("main").isVisible()).toBe(false);
        expect(await tab.locator("body").getAttribute("data-corner")).toBe("tl");
      });
    }),
  );
  it.effect("moves only the HUD, keeping cheers centered and the lead at desk three", () =>
    Effect.gen(function* () {
      // The OBS page has its own CSP, polling script and styles. Clicking
      // a button in the React controls alone cannot verify what goes on air.
      const control = yield* makeGameSpectator();
      const initial = {
        ...display,
        active: 1,
        desks: true,
        crew: [
          { role: "lead", state: "working" },
          { role: "artist", state: "working" },
        ],
        labels: { ...display.labels, chat: "Chat", play: "Play" },
      } as const;
      const opened = yield* control({ session, open: true, display: initial });
      const browser = yield* Effect.acquireRelease(
        Effect.promise(() => chromium.launch({ headless: true })),
        (instance) => Effect.promise(() => instance.close()),
      );
      const page = yield* Effect.promise(async () => {
        const tab = await browser.newPage({
          viewport: { width: 375, height: 812 },
          reducedMotion: "reduce",
        });
        await tab.goto("http://127.0.0.1:" + opened!.port + "/" + opened!.id + "/");
        await tab.locator("#quip").waitFor();
        expect(await tab.locator("#studio div").nth(2).getAttribute("data-role")).toBe("GLITCHY");
        expect(await tab.locator("#studio div").nth(1).getAttribute("data-role")).toBe("ART");
        expect(await tab.locator("#stats").isVisible()).toBe(false);
        const hud = await tab.locator("main").boundingBox();
        expect(hud!.x).toBeLessThan(15);
        expect(hud!.y).toBeLessThan(40);
        return tab;
      });
      for (const [cheer, cheerKind, corner, width, height] of [
        [1, "chat", "br", 375, 812],
        [2, "play", "tr", 1920, 1080],
        [3, "cook", "bl", 1920, 1080],
      ] as const) {
        yield* control({
          session,
          open: false,
          display: {
            ...initial,
            corner,
            cheer,
            cheerKind,
            crew: [initial.crew[0], { role: "artist", state: "done" }],
            showStats: cheer === 1,
            stats: {
              elapsedSeconds: 90,
              builds: 3,
              tokens: 180000,
              buildLabel: "builds",
              tokenLabel: "tokens",
            },
          },
        });
        yield* Effect.promise(async () => {
          await page.setViewportSize({ width, height });
          const burst = page.locator('aside[data-kind="' + cheerKind + '"]');
          await burst.waitFor();
          expect(await burst.locator("strong").textContent()).toBe(initial.labels[cheerKind]);
          const center = await burst.boundingBox();
          expect(center!.x + center!.width / 2).toBeCloseTo(width / 2, 0);
          expect(center!.y + center!.height / 2).toBeCloseTo(height / 2, 0);
          const hud = await page.locator("main").boundingBox();
          const x = corner.endsWith("r") ? width - hud!.x - hud!.width : hud!.x;
          const y = corner.startsWith("b") ? height - hud!.y - hud!.height : hud!.y;
          expect(Math.abs(x - width * 0.0225)).toBeLessThan(1);
          expect(Math.abs(y - height * 0.035)).toBeLessThan(1);
          if (cheer === 1) {
            expect(await page.locator("#quip").textContent()).toBe("fresh art ready!");
            expect(await page.locator("#stats").textContent()).toMatch(/3 builds · 180k tokens$/);
          } else expect(await page.locator("#stats").textContent()).toBe("");
        });
      }
    }),
  );
  it.effect("sends a reviewed skin only for this session and strips hidden desk data", () =>
    Effect.gen(function* () {
      const control = yield* makeGameSpectator();
      const source = yield* control({ session, open: true, display: { ...display, theme: style } });
      const read = HttpClient.get(
        "http://127.0.0.1:" + source!.port + "/" + source!.id + "/state",
      ).pipe(
        Effect.flatMap((r) => r.json),
        Effect.provide(FetchHttpClient.layer),
      );
      expect(yield* read).toEqual(display);
      const shared = { ...display, theme: style, showTheme: true };
      yield* control({ session, open: false, display: shared });
      expect(yield* read).toEqual({
        ...display,
        theme: { accent: style.accent, effect: style.effect, mascot: style.mascot },
        labels: { ...display.labels, ...style.calls },
      });
      for (const invalid of [
        { ...style, name: "Local library name" },
        { ...style, lines: { lead: ["private@example.com", "ok"] } },
        { ...style, calls: { ...style.calls, cook: "<script>" } },
        { ...style, mascot: { ...style.mascot, src: "file:///Users/me/portrait" } },
        { ...style, effect: "blink" },
      ]) {
        yield* control({
          session,
          open: false,
          display: { ...shared, theme: invalid } as SpectatorDisplay,
        });
        expect(yield* read).toEqual(display);
      }
      for (const objective of [
        "Email demo@example.com",
        "token: sample",
        "Host 127.0.0.1:5000",
        "Use sk-demo",
      ]) {
        yield* control({
          session,
          open: false,
          display: { ...display, quest: { ...display.quest, objective } },
        });
        expect(yield* read).toMatchObject({ quest: { objective: "…" } });
      }
    }),
  );
  it.effect("paints only approved pixels and calls, then restores the default desks live", () =>
    Effect.gen(function* () {
      const control = yield* makeGameSpectator();
      const shared = {
        ...display,
        theme: style,
        showTheme: true,
        desks: true,
        crew: [
          { role: "lead", state: "working" },
          { role: "artist", state: "working" },
        ],
      } as const;
      const source = yield* control({ session, open: true, display: shared });
      const browser = yield* Effect.acquireRelease(
        Effect.promise(() => chromium.launch({ headless: true })),
        (instance) => Effect.promise(() => instance.close()),
      );
      const tab = yield* Effect.promise(async () => {
        const tab = await browser.newPage({
          viewport: { width: 375, height: 812 },
          reducedMotion: "reduce",
        });
        await tab.goto("http://127.0.0.1:" + source!.port + "/" + source!.id + "/");
        const canvas = tab.locator('#studio [data-role="BEE"] canvas');
        await canvas.waitFor();
        expect(
          await tab.evaluate(
            'Array.from(document.querySelector(`#studio [data-role="BEE"] canvas`).getContext("2d").getImageData(1,1,1,1).data)',
          ),
        ).toEqual([255, 160, 0, 255]);
        expect(await tab.locator("#quip").textContent()).toMatch(/Painting|Flying/);
        expect(await tab.evaluate("document.documentElement.scrollWidth")).toBe(375);
        return tab;
      });
      yield* control({
        session,
        open: false,
        display: {
          ...shared,
          cheer: 1,
          cheerKind: "cook",
          crew: [shared.crew[0], { role: "artist", state: "done" }],
        },
      });
      yield* Effect.promise(async () => {
        await tab.locator('aside[data-kind="cook"]').waitFor();
        expect(await tab.locator("#headline").textContent()).toBe("Time for honey!");
        expect(await tab.locator("#quip").textContent()).toBe("All done!");
        await tab.setViewportSize({ width: 1280, height: 720 });
      });
      yield* control({ session, open: false, display: { ...shared, showTheme: false, cheer: 1 } });
      yield* Effect.promise(async () => {
        await tab.locator('#studio [data-role="GLITCHY"]').waitFor();
        expect(await tab.locator("#studio canvas").count()).toBe(0);
        expect(await tab.locator(".badge canvas").isVisible()).toBe(false);
        expect(await tab.locator("#quip").textContent()).not.toBe("All done!");
      });
    }),
  );
  it.effect("sends only closed roles and states to enabled desks, even from in-process calls", () =>
    Effect.gen(function* () {
      const control = yield* makeGameSpectator();
      const lead = { role: "lead", state: "working" } as const;
      const artist = { role: "artist", state: "done" } as const;
      const privateSeat = {
        ...artist,
        prompt: "private chat",
        path: "/Users/private",
        task: "secret",
      };
      const visible = {
        ...display,
        corner: "br" as const,
        cheerKind: "chat" as const,
        desks: true,
        crew: [lead, privateSeat],
      };
      const valid = Schema.is(SpectatorDisplay);
      expect(valid(visible)).toBe(true);
      expect(valid({ ...visible, crew: Array.from({ length: 6 }, () => lead) })).toBe(false);
      expect(valid({ ...visible, corner: "/Users/private" })).toBe(false);
      expect(valid({ ...visible, cheerKind: "other" })).toBe(false);
      expect(valid({ ...visible, crew: [{ ...lead, state: "secret" }] })).toBe(false);
      const source = yield* control({ session, open: true, display: visible });
      const read = HttpClient.get(
        "http://127.0.0.1:" + source!.port + "/" + source!.id + "/state",
      ).pipe(
        Effect.flatMap((r) => r.json),
        Effect.provide(FetchHttpClient.layer),
      );
      expect(yield* read).toEqual({ ...visible, crew: [lead, artist] });
      const raw = {
        ...visible,
        crew: [
          lead,
          privateSeat,
          { role: "private chat", state: "done" },
          { role: "writer", state: "/tmp/secret" },
        ],
        quest: { ...display.quest, objective: "Test /Users/creator/game.js" },
        corner: "user: secret",
        cheerKind: "my prompt",
      };
      expect(valid(raw)).toBe(false);
      yield* control({ session, open: false, display: raw as SpectatorDisplay });
      expect(yield* read).toEqual({
        ...display,
        desks: true,
        crew: [lead, artist],
        quest: { ...display.quest, objective: "…" },
      });
      yield* control({
        session,
        open: false,
        display: { ...visible, desks: false, cheerKind: "play" },
      });
      expect(yield* read).toEqual({ ...display, corner: "br", cheerKind: "play" });
    }),
  );
  it.effect("falls back from a busy preferred port without displacing another listener", () =>
    Effect.gen(function* () {
      const first = yield* makeGameSpectator();
      const second = yield* makeGameSpectator();
      const initial = yield* first({ session, open: true, display });
      const fallback = yield* second({ session, open: true, display });
      expect(fallback?.port).toBeGreaterThan(0);
      expect(fallback?.port).not.toBe(5392);
      expect(fallback?.port).not.toBe(initial?.port);
      expect(initial?.id).not.toBe(fallback?.id);
      yield* second({ session, open: false, display: null });
      yield* first({ session, open: false, display: null });
      const restart = yield* first({ session, open: true, display });
      if (initial?.port === 5392) expect(restart?.port).toBe(5392);
      expect(restart?.id).not.toBe(initial?.id);
      const old = yield* HttpClient.get(
        "http://127.0.0.1:" + restart!.port + "/" + initial!.id + "/state",
      ).pipe(Effect.provide(FetchHttpClient.layer));
      expect(old.status).toBe(404);
    }),
  );
  it.effect("requires opt-in, publishes numeric totals only and skips partially priced bills", () =>
    Effect.gen(function* () {
      let reads = 0;
      const control = yield* makeGameSpectator(
        Effect.undefined,
        Effect.sync(() => {
          reads++;
          return {
            rates: new Map(),
            overrides: createOverrideRateTable({
              "private-model": { inputCostPerMillionTokens: 10, outputCostPerMillionTokens: 30 },
            }),
          };
        }),
      );
      const publicStats = {
        elapsedSeconds: 1440,
        builds: 3,
        tokens: 180000,
        buildLabel: "builds",
        tokenLabel: "tokens",
      };
      const row = {
        model: "private-model",
        calls: 3,
        totals: {
          uncachedInputTokens: 100000,
          cachedInputTokens: 0,
          cacheCreationTokens: 0,
          reasoningTokens: 15000,
          outputTokens: 80000,
        },
      };
      const stats = { ...publicStats, pricing: [row], secret: "creator profile" };
      const off = { ...display, stats };
      const on = { ...off, showStats: true };
      const source = yield* control({ session, open: true, display: off });
      const read = HttpClient.get(
        "http://127.0.0.1:" + source!.port + "/" + source!.id + "/state",
      ).pipe(
        Effect.flatMap((r) => r.json),
        Effect.provide(FetchHttpClient.layer),
      );
      expect(yield* read).toEqual(display);
      expect(reads).toBe(0);
      yield* control({ session, open: false, display: on });
      expect(yield* read).toEqual({ ...display, stats: { ...publicStats, costUsd: 3.4 } });
      expect(reads).toBe(1);
      yield* control({
        session,
        open: false,
        display: {
          ...on,
          stats: { ...stats, tokens: 360000, pricing: [row, { ...row, model: "unlisted" }] },
        },
      });
      expect(yield* read).toEqual({ ...display, stats: { ...publicStats, tokens: 360000 } });
      yield* control({ session, open: false, display: { ...off, showStats: false } });
      expect(yield* read).toEqual(display);
      expect(reads).toBe(2);
    }),
  );
  it.effect(
    "publishes only the public snapshot, rejects other windows, and closes when stopped",
    () =>
      Effect.gen(function* () {
        const control = yield* makeGameSpectator(
          Effect.succeed({ crew: new Uint8Array([1]), room: new Uint8Array([2]) }),
        );
        const other = "12345678-89ab-cdef-0123-456789abcdef";
        const extra = {
          ...display,
          quest: { ...display.quest, private: "chat" },
          history: ["private"],
          token: "secret",
        };
        const opened = yield* control({ session, open: true, display: extra });
        expect(opened?.id).not.toBe(session);
        const base = "http://127.0.0.1:" + opened!.port + "/" + opened!.id + "/";
        const read = (path: string, opts?: { method?: "POST"; headers?: Record<string, string> }) =>
          (opts?.method === "POST"
            ? HttpClient.post(base + path)
            : HttpClient.get(base + path, opts?.headers ? { headers: opts.headers } : {})
          ).pipe(Effect.provide(FetchHttpClient.layer));
        const response = yield* read("state");
        expect(yield* response.json).toEqual(display);
        expect(response.headers["cache-control"]).toBe("no-store");
        expect((yield* read("../state")).status).toBe(404);
        expect((yield* read("state", { method: "POST" })).status).toBe(404);
        expect(
          (yield* read("state", { headers: { origin: "https://example.invalid" } })).status,
        ).toBe(404);
        expect(yield* control({ session: other, open: true, display })).toBeNull();
        yield* control({ session: other, open: false, display: null });
        expect((yield* read("crew.png")).headers["content-type"]).toBe("image/png");
        expect((yield* read("room.png")).status).toBe(200);
        expect((yield* read("other.png")).status).toBe(404);
        expect((yield* read("../crew.png")).status).toBe(404);
        expect((yield* read("crew.png?game=other")).status).toBe(404);
        const change = {
          ...display,
          desks: true,
          active: 9,
          quest: { ...display.quest, done: true },
        };
        expect(yield* control({ session, open: false, display: change })).toEqual(opened);
        const state = yield* read("state");
        expect(yield* state.json).toEqual(change);
        yield* control({ session, open: false, display: null });
        expect(yield* control({ session, open: false, display })).toBeNull();
        expect(yield* Effect.isSuccess(read(""))).toBe(false);
      }),
  );
  it.effect(
    "renews while the creator is present, expires after a disconnect and never reuses a link",
    () =>
      Effect.gen(function* () {
        const control = yield* makeGameSpectator();
        const opened = yield* control({ session, open: true, display });
        expect(opened).not.toBeNull();
        yield* TestClock.adjust("11 seconds");
        expect(yield* control({ session, open: false, display })).toEqual(opened);
        yield* TestClock.adjust("10 seconds");
        expect(yield* control({ session, open: false, display })).toEqual(opened);
        yield* TestClock.adjust("17 seconds");
        expect(yield* control({ session, open: false, display })).toBeNull();
        const again = yield* control({ session, open: true, display });
        expect(again?.id).not.toBe(opened?.id);
      }),
  );
});
