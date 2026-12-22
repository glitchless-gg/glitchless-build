import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { COMPOSER_CONTEXT_REVIEW_TEXT_MAX_CHARS, ProjectId } from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { TestClock } from "effect/testing";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Exercise the exact Host and browser headers from a local engine.
import * as NodeHttp from "node:http";
import { makeNativePlaytest } from "./nativePlaytest.ts";

const guide = "GLITCHLESS-PLAYTEST.md";
const take = "playable-bridge-xyz123";
const fixture = Effect.fn("playtestFixture")(function* (
  name: string,
  folder = "",
  engine = "godot",
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "native-playtest-" });
  const id = SecureRandom.uuidV4Unsafe().replaceAll("-", "").slice(0, 24);
  const key = SecureRandom.uuidV4Unsafe().replaceAll("-", "").slice(0, 24);
  if (folder) yield* fs.makeDirectory(path.join(root, folder));
  yield* fs.writeFileString(
    path.join(root, folder, guide),
    "<!-- build-playtest:" + engine + ":" + id + "-" + key + " -->\nPrivate project notes.",
  );
  const owner = { projectId: ProjectId.make(name), session: SecureRandom.uuidV4Unsafe() };
  return {
    root,
    key,
    ready: "glitchless:" + id,
    owner,
    start: { ...owner, action: "start" as const, folders: [folder] },
  };
});

function request(
  port: number,
  path = "/ready",
  headers: Record<string, string> = {},
  body?: string,
) {
  return Effect.tryPromise({
    try: (signal) =>
      new Promise<{
        status: number | undefined;
        text: string;
        headers: NodeHttp.IncomingHttpHeaders;
      }>((resolve, reject) => {
        const req = NodeHttp.request(
          {
            host: "127.0.0.1",
            port,
            agent: false,
            path,
            headers,
            signal,
            method: body === undefined ? "GET" : "POST",
          },
          (res) => {
            let text = "";
            res.setEncoding("utf8");
            res.on("data", (chunk: string) => {
              text += chunk;
            });
            res.on("error", reject);
            res.on("end", () => resolve({ status: res.statusCode, text, headers: res.headers }));
          },
        );
        req.on("error", reject);
        req.end(body);
      }),
    catch: (cause) => ({ _tag: "PlaytestRequestFailure" as const, cause }),
  });
}

// A developer can have another game open. Send test data only to this fixture.
const discover = Effect.fn("discoverNativeFixture")(function* (ready: string) {
  for (let port = 5393; port <= 5399; ++port) {
    const result = yield* request(port).pipe(Effect.orElseSucceed(() => null));
    if (result?.status === 200 && result.text === ready) return port;
  }
  return yield* Effect.die("No native playtest listener for this fixture");
});
const note = { note: "  Longer\njump\u202e  ", controls: [{ label: "Speed", value: 2.5 }] };
const post = (
  port: number,
  key: string,
  data: unknown = note,
  headers: Record<string, string> = {},
) =>
  request(
    port,
    "/feedback",
    { "content-type": "application/json; charset=utf-8", "x-glitchless-pair": key, ...headers },
    JSON.stringify(data),
  );

it.layer(NodeServices.layer)("native playtest feedback", (it) => {
  it.effect("pairs each native version's bounded gameplay timeline independently of feedback", () =>
    Effect.gen(function* () {
      const control = yield* makeNativePlaytest();
      for (const engine of ["godot", "unity", "roblox", "unreal"]) {
        const game = yield* fixture(engine, take, engine);
        expect((yield* control(game.start, game.root))?.sample).toBeUndefined();
        const port = yield* discover(game.ready);
        const sample = {
          elapsedMs: 2000,
          frames: [16, 24, 20],
          events: [
            { name: "jump", atMs: 500 },
            { name: "jump", atMs: 600 },
            { name: "race_finished", atMs: 1999 },
          ],
        };
        const send = (body: unknown, headers: Record<string, string> = {}) =>
          request(
            port,
            "/playtest",
            { "content-type": "application/json", "x-glitchless-pair": game.key, ...headers },
            JSON.stringify(body),
          );
        expect((yield* send(sample, { "x-glitchless-pair": "wrong" })).status).toBe(403);
        expect((yield* send(sample, { origin: "null" })).status).toBe(403);
        for (const invalid of [
          { note: "send" },
          { frames: [] },
          { frames: Array(121).fill(10) },
          { frames: [-1] },
          { events: [{ name: "user_token", atMs: 0 }] },
          { events: [sample.events[0], { name: "foo/bar", atMs: 555 }] },
          { events: [sample.events[0], { name: "user_token", atMs: 3000 }] },
          { events: [{ name: "jump", atMs: 5, attrs: {} }] },
          { events: [{ name: "jump", atMs: 3000 }] },
          { events: Array(97).fill(sample.events[0]) },
          { events: sample.events.toReversed() },
        ])
          expect((yield* send({ ...sample, ...invalid })).status).toBe(400);
        expect((yield* send({ note: "x".repeat(17000) })).status).toBe(413);
        expect((yield* send(sample)).status).toBe(200);
        const check = { ...game.owner, action: "check" as const };
        expect(yield* control({ ...check, session: SecureRandom.uuidV4Unsafe() })).toBeNull();
        const first = yield* control(check);
        expect(first?.pending).toBeUndefined();
        expect(first?.sample).toMatchObject({
          folder: take,
          report: {
            fps: 50,
            p95: 24,
            seconds: 2,
            timeline: sample.events,
            events: [
              { name: "jump", count: 2 },
              { name: "race_finished", count: 1 },
            ],
          },
        });
        const sampled = first!.sample!.id;
        expect((yield* send({ ...sample, automated: true, frames: [1] })).status).toBe(200);
        expect((yield* control({ ...check, sampled }))?.sample).toBeUndefined();
        expect((yield* post(port, game.key)).status).toBe(200);
        expect((yield* send({ ...sample, partial: true })).status).toBe(200);
        const update = yield* control({ ...check, sampled });
        expect(update?.sample?.report.partial).toBe(true);
        expect(update?.pending?.engine).toBe(engine);

        // A filtered name in the rolling buffer must not freeze all later events.
        const start = { name: "play_started", atMs: 0 };
        const finish = { name: "boss_defeated", atMs: 2050 };
        const events = [
          start,
          { name: "token_collected", atMs: 50 },
          { name: "Secret_room_found", atMs: 70 },
          finish,
        ];
        expect((yield* send({ ...sample, elapsedMs: 2500, events })).status).toBe(200);
        const report = (yield* control(check))?.sample?.report;
        expect(report?.partial).toBe(true);
        expect(report?.timeline).toEqual([start, finish]);
        expect(report?.events).toEqual([
          { name: "play_started", count: 1 },
          { name: "boss_defeated", count: 1 },
        ]);
        expect(report?.fps).toBe(50);
        expect((yield* control(check))?.pending?.engine).toBe(engine);
      }
    }),
  );

  it.effect("keeps an older version selected while another window is running", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const selected = "playable-version-1-racE14";
      const game = yield* fixture("two", selected);
      const other = yield* fixture("other");
      yield* fs.copyFile(path.join(other.root, guide), path.join(game.root, guide));
      const control = yield* makeNativePlaytest();
      yield* control({ ...game.start, folders: ["", selected], playing: selected }, game.root);
      const send = (port: number, key: string, ms: number) =>
        request(
          port,
          "/playtest",
          { "content-type": "application/json", "x-glitchless-pair": key },
          JSON.stringify({
            elapsedMs: 2500,
            events: [{ name: "play_started", atMs: 0 }],
            frames: [ms],
          }),
        );
      expect((yield* send(yield* discover(game.ready), game.key, 20)).status).toBe(200);
      const secondPort = yield* discover(other.ready);
      expect((yield* send(secondPort, other.key, 10)).status).toBe(200);
      expect((yield* post(secondPort, other.key)).status).toBe(200);
      const reply = yield* control({ ...game.owner, action: "check" });
      expect(reply?.sample).toMatchObject({
        folder: selected,
        report: { version: "v1", fps: 50, errors: null },
      });
      expect(reply?.pending?.folder).toBe("");
      // A version landing between a last-frame loss and the next inbox poll
      // must not erase the unsampled report or replay it on another version.
      const sameVersion = yield* control({ ...game.start, playing: selected }, game.root);
      expect(sameVersion?.sample).toEqual(reply?.sample);
      expect(sameVersion?.pending).toEqual(reply?.pending);
      const switched = yield* control(
        { ...game.start, folders: ["", selected], playing: "" },
        game.root,
      );
      expect(switched?.sample).toBeUndefined();
      expect(switched?.pending).toEqual(reply?.pending);
    }),
  );

  it.effect("accepts Studio's localhost host only on the paired Roblox port", () =>
    Effect.gen(function* () {
      const game = yield* fixture("studio", take, "roblox");
      const control = yield* makeNativePlaytest();
      yield* control(game.start, game.root);
      const port = yield* discover(game.ready);
      const host = "localhost:" + port;
      expect((yield* request(port, "/ready", { host })).text).toBe(game.ready);
      const compose = (headers: Record<string, string>) =>
        request(
          port,
          "/feedback/compose",
          {
            host,
            "content-type": "application/json",
            "x-glitchless-pair": game.key,
            ...headers,
          },
          JSON.stringify(note),
        );
      for (const invalid of [
        { host: "localhost:" + (port + 1) },
        { host: "localhost.example:" + port },
        { origin: "null" },
        { "sec-fetch-site": "same-origin" },
        { "x-glitchless-pair": "wrong" },
      ]) {
        expect((yield* compose(invalid)).status).toBe(403);
      }
      expect((yield* compose({})).status).toBe(200);
      expect((yield* control({ ...game.owner, action: "check" }))?.pending).toMatchObject({
        engine: "roblox",
        folder: take,
        feedback: { note: "Longer jump", controls: note.controls },
      });
    }),
  );

  it.effect("only the paired game can open a blank composer and it cannot send or record", () =>
    Effect.gen(function* () {
      const game = yield* fixture("voice");
      const control = yield* makeNativePlaytest();
      yield* control(game.start, game.root);
      const port = yield* discover(game.ready);
      const compose = (data: unknown, key = game.key) =>
        request(
          port,
          "/feedback/compose",
          { "content-type": "application/json", "x-glitchless-pair": key },
          JSON.stringify(data),
        );
      const blank = { note: "", controls: [] };
      expect((yield* post(port, game.key, blank)).status).toBe(400);
      expect((yield* compose(blank, "wrong")).status).toBe(403);
      for (const field of ["send", "record", "threadId"]) {
        expect((yield* compose({ ...blank, [field]: true })).status).toBe(400);
      }
      expect((yield* compose(blank)).status).toBe(200);
      const check = { ...game.owner, action: "check" as const };
      const first = (yield* control(check))?.pending;
      expect(first?.feedback).toEqual(blank);
      expect((yield* compose(blank)).status).toBe(200);
      expect((yield* post(port, game.key)).status).toBe(409);
      expect((yield* control(check))?.pending?.id).toBe(first?.id);
      expect((yield* control({ ...check, reviewed: first!.id }))?.pending).toBeUndefined();
    }),
  );
  it.effect("delivers one bounded SDK frame for review and never echoes it to the game", () =>
    Effect.gen(function* () {
      const game = yield* fixture("frame");
      const control = yield* makeNativePlaytest();
      const check = { ...game.owner, action: "check" as const };
      yield* control(game.start, game.root);
      const port = yield* discover(game.ready);
      // Minimal JPEG header for dimension checks. The reviewer decodes real pixels before sending.
      const jpeg = (width: number) =>
        "data:image/jpeg;base64," +
        Buffer.from([
          0xff,
          0xd8,
          0xff,
          0xc0,
          0,
          11,
          8,
          0,
          64,
          width >> 8,
          width & 255,
          1,
          1,
          0x11,
          0,
          0xff,
          0xd9,
        ]).toString("base64");
      for (const screenshot of [
        "https://example.org/game.jpg",
        "file:///tmp/photo",
        "data:image/svg+xml;base64,AA==",
        "data:image/jpeg;base64,ZmFrZQ==",
        jpeg(961),
      ]) {
        expect((yield* post(port, game.key, { note: "", screenshot })).status).toBe(400);
      }
      expect(
        (yield* post(port, game.key, { note: "", screenshot: "A".repeat(210000) })).status,
      ).toBe(413);
      const ending = "Delegate the last lap commentary to the audio worker.";
      const frame = {
        note: "界".repeat(COMPOSER_CONTEXT_REVIEW_TEXT_MAX_CHARS - ending.length) + ending,
        screenshot: jpeg(960),
      };
      const saved = yield* post(port, game.key, frame);
      expect(saved).toMatchObject({ status: 200, text: "" });
      const pending = (yield* control(check))!.pending!;
      expect(pending.feedback).toEqual(frame);
      expect(
        (yield* control({ ...check, received: pending.id }))?.pending?.feedback.screenshot,
      ).toBeUndefined();
      expect((yield* control(check))?.pending).toEqual(pending);
      expect((yield* post(port, game.key, { ...frame, screenshot: jpeg(640) })).status).toBe(409);
      expect((yield* control({ ...check, reviewed: pending.id }))?.pending).toBeUndefined();
    }),
  );

  it.effect("accepts full-length escaped and multibyte engine notes without clipping", () =>
    Effect.gen(function* () {
      const game = yield* fixture("long-note");
      const control = yield* makeNativePlaytest();
      const check = { ...game.owner, action: "check" as const };
      yield* control(game.start, game.root);
      const port = yield* discover(game.ready);
      const submit = (body: string) =>
        request(
          port,
          "/feedback/compose",
          { "content-type": "application/json", "x-glitchless-pair": game.key },
          body,
        );
      const limit = COMPOSER_CONTEXT_REVIEW_TEXT_MAX_CHARS;
      const ending = "Do not remove the shop.";
      const multibyte =
        "🚀".repeat(Math.floor((limit - ending.length) / 2)) +
        "界".repeat((limit - ending.length) % 2) +
        ending;
      for (const value of ["界".repeat(limit), multibyte]) {
        const full = { note: value, controls: note.controls };
        const body = JSON.stringify(full);
        for (const encoded of [body, body.replaceAll("界", "\\u754c")]) {
          expect((yield* submit(encoded)).status).toBe(200);
          const pending = (yield* control(check))!.pending!;
          expect(pending.feedback).toEqual(full);
          yield* control({ ...check, reviewed: pending.id });
        }
        expect((yield* post(port, game.key, { note: value + "!" })).status).toBe(400);
        expect((yield* control(check))?.pending).toBeUndefined();
      }
    }),
  );

  it.effect(
    "only accepts bounded engine feedback and keeps the pending note private until reviewed",
    () =>
      Effect.gen(function* () {
        const game = yield* fixture("bridge", take);
        const control = yield* makeNativePlaytest();
        const check = { ...game.owner, action: "check" as const };
        expect(yield* control(game.start, game.root)).toEqual({ connected: 1 });
        const port = yield* discover(game.ready);
        expect((yield* request(port, "/ready", { origin: "null" })).status).toBe(403);
        expect((yield* request(port, "/ready", { host: "example.invalid" })).status).toBe(403);
        expect((yield* request(port, "/ready", { host: "localhost:" + port })).status).toBe(403);
        expect(
          (yield* request(
            port,
            "/feedback",
            { "content-type": "application/json" },
            JSON.stringify(note),
          )).status,
        ).toBe(403);
        for (const headers of [
          { origin: "https://example.invalid" },
          { "sec-fetch-site": "same-site" },
        ]) {
          expect((yield* post(port, game.key, note, headers)).status).toBe(403);
        }
        expect((yield* post(port, game.key, note, { "content-type": "text/plain" })).status).toBe(
          415,
        );
        expect((yield* post(port, game.key, { note: "a".repeat(110_000) })).status).toBe(413);
        for (const invalid of [
          { note: "" },
          { note: "a".repeat(COMPOSER_CONTEXT_REVIEW_TEXT_MAX_CHARS + 1) },
          { ...note, folder: take },
          {
            ...note,
            controls: [
              { label: "Speed", value: 1 },
              { label: " Speed ", value: 2 },
            ],
          },
          { ...note, controls: [{ label: "Speed", value: 1_000_001 }] },
        ])
          expect((yield* post(port, game.key, invalid)).status).toBe(400);
        expect(yield* control(check)).toEqual({ connected: 1 });
        expect((yield* post(port, game.key)).status).toBe(200);
        const pending = (yield* control(check))?.pending;
        expect(pending).toMatchObject({
          engine: "godot",
          folder: take,
          feedback: { ...note, note: "Longer jump" },
        });
        const publicInfo = yield* request(port);
        expect(publicInfo.text).toBe(game.ready);
        expect(publicInfo.headers["cache-control"]).toBe("no-store");
        expect((yield* request(port, "/feedback")).status).toBe(404);
        expect((yield* post(port, game.key, { ...note, note: "Longer jump" })).status).toBe(200);
        expect((yield* control(check))?.pending).toEqual(pending);
        expect(
          (yield* post(port, game.key, { ...note, controls: [{ label: "Speed", value: 3 }] }))
            .status,
        ).toBe(409);
        expect((yield* post(port, game.key, { note: "Overwrite it" })).status).toBe(409);
        expect((yield* control({ ...check, reviewed: game.owner.session }))?.pending).toEqual(
          pending,
        );
        expect((yield* control(game.start, game.root))?.pending).toEqual(pending);
        const reopened = yield* discover(game.ready);
        expect(yield* control({ ...check, reviewed: pending!.id })).toEqual({ connected: 1 });
        expect((yield* post(reopened, game.key, { ...note, note: "" })).status).toBe(200);
        const next = (yield* control(check))?.pending;
        expect(next?.feedback).toEqual({ ...note, note: "" });
        expect(next?.id).not.toBe(pending!.id);
        expect((yield* post(reopened, game.key, { ...note, note: "  " })).status).toBe(200);
        expect((yield* control(check))?.pending).toEqual(next);
        expect((yield* post(reopened, game.key, { note: "New note" })).status).toBe(409);
        expect(yield* control({ ...check, reviewed: next!.id })).toEqual({ connected: 1 });
        expect((yield* post(reopened, game.key, { note: "New note" })).status).toBe(200);
      }),
  );

  it.effect(
    "switches projects without crossing notes and retires stale sessions on stop or expiry",
    () =>
      Effect.gen(function* () {
        const first = yield* fixture("orchard");
        const second = yield* fixture("valley", take);
        const control = yield* makeNativePlaytest();
        yield* control(first.start, first.root);
        const old = yield* discover(first.ready);
        expect((yield* post(old, first.key)).status).toBe(200);
        expect(yield* control(second.start, second.root)).toEqual({ connected: 1 });
        const port = yield* discover(second.ready);
        expect((yield* post(port, first.key)).status).toBe(403);
        expect((yield* post(port, second.key)).status).toBe(200);
        const check = { ...second.owner, action: "check" as const };
        expect(yield* control({ ...check, projectId: first.owner.projectId })).toBeNull();
        expect(yield* control({ ...check, session: first.owner.session })).toBeNull();
        expect(yield* control({ ...first.owner, action: "stop" })).toBeNull();
        expect((yield* control(check))?.pending?.folder).toBe(take);
        yield* control({ ...second.owner, action: "stop" });
        expect(yield* Effect.isSuccess(request(port))).toBe(false);
        expect(yield* control(second.start, second.root)).toEqual({ connected: 1 });
        const again = yield* discover(second.ready);
        yield* TestClock.adjust("91 seconds");
        expect(yield* control(check)).toBeNull();
        expect(yield* Effect.isSuccess(request(again))).toBe(false);
      }),
  );

  it.effect(
    "adding a new version preserves the first version's note and routes each to its own folder",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const one = yield* fixture("bridge", take);
        const two = yield* fixture("cliff");
        const control = yield* makeNativePlaytest();
        yield* control(one.start, one.root);
        expect((yield* post(yield* discover(one.ready), one.key)).status).toBe(200);
        const check = { ...one.owner, action: "check" as const };
        const first = (yield* control(check))!.pending!;
        yield* fs.copyFile(path.join(two.root, guide), path.join(one.root, guide));
        const expanded = yield* control({ ...one.start, folders: ["", take] }, one.root);
        expect(expanded).toEqual({ connected: 2, pending: first });
        const second = yield* discover(two.ready);
        expect((yield* post(second, one.key)).status).toBe(403);
        expect((yield* post(second, two.key)).status).toBe(409);
        yield* control({ ...check, reviewed: first.id });
        expect((yield* post(second, two.key)).status).toBe(200);
        expect((yield* control(check))?.pending?.folder).toBe("");
        expect(first.folder).toBe(take);
      }),
  );

  it.effect("ignores an external guide linked by file or by take directory", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const other = yield* fixture("other");
      const root = yield* fs.makeTempDirectoryScoped();
      yield* fs.symlink(path.join(other.root, guide), path.join(root, guide));
      yield* fs.symlink(other.root, path.join(root, take));
      const control = yield* makeNativePlaytest();
      expect(yield* control({ ...other.start, folders: ["", take] }, root)).toBeNull();
    }),
  );
});
