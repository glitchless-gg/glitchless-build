import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { expect, vi } from "vite-plus/test";

import * as DesktopState from "../../app/DesktopState.ts";
import * as DesktopConfig from "../../app/DesktopConfig.ts";
import * as DesktopCustomFrontend from "../../app/DesktopCustomFrontend.ts";
import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as DesktopManagedPolicy from "../../app/DesktopManagedPolicy.ts";
import * as ElectronSafeStorage from "../../electron/ElectronSafeStorage.ts";
import * as ElectronDialog from "../../electron/ElectronDialog.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import * as Channels from "../channels.ts";
import { installDevinCloud } from "./devinCloud.ts";

const connect = { type: "connect", orgId: "org-studio", token: "cog_test_private_key" };
const start = {
  type: "start",
  orgId: connect.orgId,
  game: "abc:123",
  prompt: "Private game request",
  maxAcu: 5,
};
const game = { game: start.game, sessionId: "devin-first" };
const session = { session_id: game.sessionId, org_id: connect.orgId, status: "new" };
const empty = { ok: true, state: { connected: false, persistent: false, sessions: [] } };

const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "build-devin-" });
  const stateDir = path.join(baseDir, "userdata");
  yield* fs.makeDirectory(stateDir);
  const host = DesktopEnvironment.layer({
    homeDirectory: baseDir,
    platform: "linux",
    processArch: "x64",
    isPackaged: true,
    runningUnderArm64Translation: false,
    appVersion: "1.0.0",
    dirname: baseDir,
    appPath: baseDir,
    resourcesPath: baseDir,
  }).pipe(Layer.provide(DesktopConfig.layerTest({ GLITCHLESS_BUILD_DESKTOP_HOME: baseDir })));
  const mainFrame = { url: "t3code://app/studio" };
  const windows = yield* ElectronWindow.make;
  yield* windows.setMain({
    isDestroyed: () => false,
    webContents: { id: 1, mainFrame },
  } as unknown as Electron.BrowserWindow);
  const sender = { sender: { id: 1 }, senderFrame: mainFrame };
  const handlers = new Map<string, DesktopIpc.DesktopIpcHandleListener>();
  const ipc = DesktopIpc.layer({
    removeHandler: (channel) => void handlers.delete(channel),
    handle: (channel, listener) => void handlers.set(channel, listener),
    on: () => {},
    removeAllListeners: () => {},
  }).pipe(Layer.provide(Layer.succeed(ElectronWindow.ElectronWindow, windows)));
  const frontend = vi.fn<DesktopCustomFrontend.DesktopCustomFrontend["Service"]["current"]>();
  const data = new Map<number, string>();
  const pick = vi.fn<ElectronDialog.ElectronDialog["Service"]["pickFolder"]>(
    () => Effect.succeedNone,
  );
  const desktop = yield* DesktopState.DesktopState.pipe(Effect.provide(DesktopState.layer));
  const record = vi.fn();
  desktop.buildUsage.receiver = { record, health: vi.fn() };
  const restart = (backend = "gnome_libsecret") =>
    installDevinCloud().pipe(
      Effect.provide(
        Layer.mergeAll(
          ipc,
          Layer.succeed(DesktopState.DesktopState, desktop),
          SecureRandom.layerWebCrypto,
          host,
          Layer.succeed(ElectronWindow.ElectronWindow, windows),
          Layer.succeed(ElectronDialog.ElectronDialog, {
            ...ElectronDialog.make,
            pickFolder: pick,
          }),
          DesktopManagedPolicy.layerTest(),
          Layer.succeed(DesktopCustomFrontend.DesktopCustomFrontend, {
            current: frontend,
            start: Effect.void,
            choose: () => Effect.undefined,
            restore: Effect.void,
            onChange: () => Effect.void,
          }),
          Layer.succeed(ElectronSafeStorage.ElectronSafeStorage, {
            isEncryptionAvailable: Effect.succeed(true),
            selectedStorageBackend: Effect.succeedSome(backend),
            encryptString: (value) =>
              Effect.sync(() => {
                const id = data.size + 1;
                data.set(id, value);
                return Uint8Array.of(id);
              }),
            decryptString: (bytes) => Effect.sync(() => data.get(bytes[0]!) ?? ""),
          }),
        ),
      ),
    );
  const invoke = (raw: unknown, event = sender) =>
    Effect.promise(() =>
      Promise.resolve(handlers.get(Channels.DEVIN_CLOUD)!(event, raw)).catch(() => "rejected"),
    );
  return {
    restart,
    record,
    invoke,
    sender,
    frontend,
    data,
    pick,
    baseDir,
    files: fs.readDirectory(stateDir),
  };
});

it.effect(
  "restricts Devin to Build's own top frame and never forwards invalid credentials to IPC errors",
  () =>
    Effect.gen(function* () {
      using backend = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error(connect.token));
      const { restart, invoke, sender, frontend } = yield* setup;
      yield* restart();
      expect(yield* invoke(connect, { ...sender, sender: { id: 2 } })).toBe("rejected");
      expect(yield* invoke(connect, { ...sender, senderFrame: { ...sender.senderFrame } })).toBe(
        "rejected",
      );
      sender.senderFrame.url = "t3code://app.example/";
      expect(yield* invoke(connect)).toEqual({ ok: false, error: "unavailable" });
      sender.senderFrame.url = "t3code://app/";
      frontend.mockReturnValueOnce({ assetDirectory: "/custom" });
      expect(yield* invoke(connect)).toEqual({ ok: false, error: "unavailable" });
      expect(yield* invoke({ ...connect, extra: true })).toEqual({ ok: false, error: "invalid" });
      expect(yield* invoke({ type: "state" })).toEqual(empty);
      expect(backend).not.toHaveBeenCalled();
      expect(yield* invoke(connect)).toEqual({ ok: false, error: "unavailable" });
      expect(yield* invoke(start)).toEqual({ ok: false, error: "disconnected" });
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "previews just the local managed build, requiring a picker outside it and rejecting stale or redirected versions",
  () =>
    Effect.gen(function* () {
      using backend = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(new Error("unexpected"))
        .mockResolvedValueOnce(Response.json({ items: [] }));
      const { restart, invoke, pick, baseDir } = yield* setup;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const workspaceRoot = path.join(baseDir, "projects", "hellbowl");
      const entry = "playable-release/index.html";
      const version = { workspaceRoot, entry, environmentId: "local" };
      const review = { type: "preview", game: game.game, version };
      const write = (file: string) =>
        Effect.gen(function* () {
          yield* fs.makeDirectory(path.dirname(file), { recursive: true });
          yield* fs.writeFileString(file, "HellBowl");
        });
      yield* write(path.join(workspaceRoot, entry));
      yield* write(path.join(workspaceRoot, "playable-old", "index.html"));
      yield* write(path.join(workspaceRoot, "notes.md"));
      yield* fs.writeFileString(path.join(baseDir, "userdata", "environment-id"), "local");
      yield* restart();
      yield* invoke(connect);
      expect(yield* invoke(review)).toMatchObject({
        ok: true,
        preview: { game: game.game, files: ["index.html"], folder: "playable-release" },
      });
      for (const unsafe of [
        "index.html",
        "../sibling/index.html",
        "playable-a/../index.html",
        "playable-a/other/index.html",
      ]) {
        expect(yield* invoke({ ...review, version: { ...version, entry: unsafe } })).toMatchObject({
          error: "invalid",
        });
      }
      expect(
        yield* invoke({ ...review, version: { ...version, environmentId: "remote" } }),
      ).toMatchObject({ error: "files" });
      expect(
        yield* invoke({ ...review, version: { ...version, entry: "playable-missing/index.html" } }),
      ).toMatchObject({ error: "files" });
      if (path.sep === "/") {
        const redirect = path.join(baseDir, "projects", "another-game");
        yield* fs.symlink(workspaceRoot, redirect);
        expect(
          yield* invoke({ ...review, version: { ...version, workspaceRoot: redirect } }),
        ).toMatchObject({ error: "files" });
      }
      yield* fs.writeFileString(
        path.join(workspaceRoot, entry),
        "const token = 'cog_private_test_token'",
      );
      yield* write(path.join(workspaceRoot, "playable-release", "game.js"));
      expect(yield* invoke(review)).toMatchObject({ error: "files" });
      expect(pick).not.toHaveBeenCalled();
      const other = path.join(baseDir, "elsewhere");
      yield* write(path.join(other, entry));
      expect(
        yield* invoke({
          ...review,
          managedOnly: true,
          version: { ...version, workspaceRoot: other },
        }),
      ).not.toHaveProperty("preview");
      expect(pick).not.toHaveBeenCalled();
      expect(
        yield* invoke({ ...review, version: { ...version, workspaceRoot: other } }),
      ).not.toHaveProperty("preview");
      expect(pick).toHaveBeenCalledTimes(1);
      expect(backend).toHaveBeenCalledTimes(1);
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "reads the selected game's report after a restart without persisting it or waking the session",
  () =>
    Effect.gen(function* () {
      using backend = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(new Error("offline"))
        .mockResolvedValueOnce(Response.json({ items: [] }))
        .mockResolvedValueOnce(Response.json(session))
        .mockResolvedValueOnce(
          Response.json({ items: [{ message: "Restart passed", source: "devin" }] }),
        )
        .mockResolvedValueOnce(Response.json([{ name: "console.log", source: "devin" }]));
      const { restart, invoke, data } = yield* setup;
      yield* restart();
      yield* invoke(connect);
      const initial = yield* invoke(start);
      yield* restart();
      expect(yield* invoke({ type: "report", ...game, game: "other" })).toEqual({
        ok: false,
        error: "missing",
      });
      expect(backend).toHaveBeenCalledTimes(2);
      expect(yield* invoke({ type: "report", ...game })).toMatchObject({
        ok: true,
        report: { ...game, reply: "Restart passed", files: ["console.log"], partial: false },
      });
      expect(backend.mock.calls.slice(2).map(([, init]) => init?.method)).toEqual(["GET", "GET"]);
      expect(yield* invoke({ type: "state" })).toEqual(initial);
      expect(JSON.stringify([...data.values()])).not.toContain("Restart passed");
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "restores only approved game links, refreshes explicitly and keeps a failed stop recoverable",
  () =>
    Effect.gen(function* () {
      using backend = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(new Error("offline"))
        .mockResolvedValueOnce(Response.json({ items: [] }))
        .mockResolvedValueOnce(Response.json(session))
        .mockResolvedValueOnce(new Response(null, { status: 503 }))
        .mockResolvedValueOnce(
          Response.json({
            ...session,
            status: "running",
            status_detail: "waiting_for_user",
            acus_consumed: 1.5,
          }),
        )
        .mockResolvedValueOnce(Response.json({ ...session, status: "running" }))
        .mockResolvedValueOnce(
          Response.json({
            ...session,
            status: "running",
            status_detail: "finished",
            acus_consumed: 2.5,
          }),
        )
        .mockResolvedValueOnce(new Response(null, { status: 204 }));
      const { restart, invoke, data, files, record } = yield* setup;
      yield* restart();
      const connected = { connected: true, persistent: true, orgId: connect.orgId, sessions: [] };
      expect(yield* invoke(connect)).toEqual({ ok: true, state: connected });
      expect(record).toHaveBeenCalledWith({ type: "integration_connected", integration: "Devin" });
      expect(yield* invoke({ ...connect, orgId: "org-other" })).toEqual({
        ok: false,
        error: "busy",
      });
      expect(yield* invoke({ ...start, orgId: "org-other" })).toEqual({
        ok: false,
        error: "disconnected",
      });
      const created = yield* invoke(start);
      expect(created).toMatchObject({
        ok: true,
        state: { sessions: [{ ...game, status: "running", maxAcu: 5 }] },
      });
      expect(JSON.stringify(created)).not.toContain(connect.token);
      expect(JSON.stringify([...data.values()])).not.toContain(start.prompt);
      expect(yield* files).toHaveLength(1);
      yield* restart();
      expect(yield* invoke({ type: "state" })).toEqual(created);
      expect(yield* invoke(start)).toEqual({ ok: false, error: "busy" });
      expect(yield* invoke({ type: "forget", ...game })).toEqual({ ok: false, error: "busy" });
      expect(yield* invoke({ type: "stop", ...game, game: "other" })).toEqual({
        ok: false,
        error: "missing",
      });
      expect(backend).toHaveBeenCalledTimes(2);
      expect(yield* invoke({ type: "stop", ...game })).toEqual({ ok: false, error: "unavailable" });
      expect(yield* invoke({ type: "refresh", ...game })).toMatchObject({
        state: { sessions: [{ status: "waiting", acu: 1.5 }] },
      });
      expect(yield* invoke({ type: "refresh", ...game })).not.toHaveProperty(
        "state.sessions.0.acu",
      );
      expect(yield* invoke({ type: "refresh", ...game })).toMatchObject({
        state: { sessions: [{ status: "finished", acu: 2.5 }] },
      });
      expect(yield* invoke(start)).toEqual({ ok: false, error: "busy" });
      const stopped = yield* invoke({ type: "stop", ...game });
      expect(stopped).toMatchObject({
        state: { sessions: [{ status: "stopped" }] },
      });
      expect(stopped).not.toHaveProperty("state.sessions.0.acu");
      expect(yield* invoke(start)).toEqual({ ok: false, error: "busy" });
      expect(
        record.mock.calls.filter(([signal]) => signal.type === "devin_session_started"),
      ).toEqual([[{ type: "devin_session_started" }]]);
      expect(yield* invoke({ type: "forget", ...game })).toEqual({ ok: true, state: connected });
      expect(yield* invoke({ type: "disconnect" })).toEqual(empty);
      expect(yield* files).toEqual([]);
      yield* restart();
      expect(yield* invoke({ type: "state" })).toEqual(empty);
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "lets the user forget only the missing game when another session and its account still exist",
  () =>
    Effect.gen(function* () {
      using backend = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(new Error("offline"))
        .mockResolvedValueOnce(Response.json({ items: [] }))
        .mockResolvedValueOnce(Response.json(session))
        .mockResolvedValueOnce(Response.json({ ...session, session_id: "devin-second" }))
        .mockResolvedValueOnce(new Response(null, { status: 403 }))
        .mockResolvedValueOnce(new Response(null, { status: 404 }))
        .mockResolvedValueOnce(
          Response.json({
            ...session,
            session_id: "devin-second",
            status: "exit",
            acus_consumed: 1.3,
          }),
        );
      const { restart, invoke } = yield* setup;
      yield* restart();
      yield* invoke(connect);
      yield* invoke(start);
      const both = yield* invoke({ ...start, game: "second" });
      expect(yield* invoke({ type: "refresh", ...game })).toEqual({ ok: false, error: "denied" });
      expect(yield* invoke({ type: "state" })).toEqual(both);
      expect(yield* invoke({ type: "refresh", ...game })).toMatchObject({
        state: { sessions: [{ game: "second" }, { ...game, status: "missing" }] },
      });
      expect(yield* invoke({ type: "forget", ...game })).toMatchObject({
        state: { sessions: [{ game: "second", sessionId: "devin-second" }] },
      });
      expect(
        yield* invoke({ type: "stop", game: "second", sessionId: "devin-second" }),
      ).toMatchObject({
        state: { sessions: [{ game: "second", status: "stopped", acu: 1.3 }] },
      });
      expect(backend).toHaveBeenCalledTimes(6);
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "prevents duplicate paid starts while a request is pending and after losing the response and restarting",
  () =>
    Effect.gen(function* () {
      const sent = Promise.withResolvers<void>();
      const post = Promise.withResolvers<Response>();
      using backend = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(new Error("offline"))
        .mockResolvedValueOnce(Response.json({ items: [] }))
        .mockImplementationOnce(() => {
          sent.resolve();
          return post.promise;
        });
      const { restart, invoke } = yield* setup;
      yield* restart();
      expect(yield* invoke(connect)).toMatchObject({ ok: true });
      const pending = yield* invoke(start).pipe(Effect.forkChild);
      yield* Effect.promise(() => sent.promise);
      expect(yield* invoke(start)).toEqual({ ok: false, error: "busy" });
      expect(yield* invoke({ type: "disconnect" })).toEqual({ ok: false, error: "busy" });
      expect(yield* invoke({ type: "state" })).toMatchObject({ state: { connected: true } });
      post.reject(new Error(connect.token));
      expect(yield* Fiber.join(pending)).toEqual({ ok: false, error: "uncertain" });
      yield* restart();
      expect(yield* invoke(start)).toEqual({ ok: false, error: "uncertain" });
      expect(yield* invoke({ type: "state" })).toMatchObject({ state: { pending: [start.game] } });
      const clear = { type: "clearPending", game: start.game, orgId: start.orgId };
      expect(yield* invoke({ ...clear, orgId: "org-other" })).toEqual({
        ok: false,
        error: "disconnected",
      });
      expect(yield* invoke(clear)).toMatchObject({ ok: true });
      yield* restart();
      expect(yield* invoke({ type: "state" })).not.toHaveProperty("state.pending");
      expect(backend).toHaveBeenCalledTimes(2);
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "links an earlier session only after verifying the pending game, org and session, even across restarts",
  () =>
    Effect.gen(function* () {
      using backend = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(new Error("offline"))
        .mockResolvedValueOnce(Response.json({ items: [] }))
        .mockRejectedValueOnce(new Error("lost receipt"))
        .mockResolvedValueOnce(Response.json({ ...session, org_id: "org-other" }))
        .mockResolvedValueOnce(Response.json({ ...session, session_id: "devin-other" }))
        .mockResolvedValueOnce(Response.json({ ...session, status: "exit", acus_consumed: 2.4 }));
      const { restart, invoke } = yield* setup;
      yield* restart();
      yield* invoke(connect);
      const link = { type: "link", ...game, orgId: connect.orgId };
      const proposal = "f".repeat(64);
      expect(yield* invoke(link)).toMatchObject({ error: "missing" });
      expect(yield* invoke({ ...start, proposal })).toMatchObject({ error: "uncertain" });
      yield* restart();
      expect(yield* invoke({ ...link, orgId: "org-other" })).toMatchObject({
        error: "disconnected",
      });
      expect(yield* invoke({ ...link, game: "another" })).toMatchObject({ error: "missing" });
      expect(yield* invoke(link)).toMatchObject({ error: "unavailable" });
      expect(yield* invoke(link)).toMatchObject({ error: "unavailable" });
      expect(yield* invoke(start)).toMatchObject({ error: "uncertain" });
      expect(yield* invoke(link)).toMatchObject({ ok: true });
      yield* restart();
      const restored = yield* invoke({ type: "state" });
      expect(restored).toMatchObject({
        state: { sessions: [{ ...game, status: "stopped", acu: 2.4, proposal }] },
      });
      expect(yield* invoke({ ...start, proposal, alongside: [game.sessionId] })).toMatchObject({
        error: "busy",
      });
      expect(restored).not.toHaveProperty("state.pending");
      expect(restored).not.toHaveProperty("state.sessions.0.maxAcu");
      expect(yield* invoke(link)).toMatchObject({ error: "missing" });
      expect(backend.mock.calls.map(([, init]) => init?.method)).toEqual([
        "GET",
        "POST",
        "GET",
        "GET",
        "GET",
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "never persists a token when Linux would use basic text and blocks unsafe links from a damaged profile",
  () =>
    Effect.gen(function* () {
      using _backend = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async () => Response.json({ items: [] }));
      const { restart, invoke, data, files } = yield* setup;
      yield* restart("basic_text");
      expect(yield* invoke(connect)).toMatchObject({
        state: { connected: true, persistent: false },
      });
      expect(data.size).toBe(0);
      expect(yield* files).toEqual([]);
      yield* restart();
      expect(yield* invoke({ type: "state" })).toEqual(empty);
      yield* invoke(connect);
      data.set(
        1,
        JSON.stringify({
          auth: connect,
          pending: [],
          sessions: [
            {
              ...game,
              status: "running",
              url: "https://app.devin.ai.attacker.example/",
              updatedAt: 0,
              maxAcu: 5,
            },
          ],
        }),
      );
      yield* restart();
      expect(yield* invoke({ type: "state" })).toEqual({ ok: false, error: "storage" });
      expect(yield* invoke(connect)).toEqual({ ok: false, error: "storage" });
      expect(yield* invoke({ type: "disconnect" })).toEqual(empty);
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "binds chat approval to one managed upload and one five-ACU receipt across restarts",
  () =>
    Effect.gen(function* () {
      using backend = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(new Error("unexpected"))
        .mockResolvedValueOnce(Response.json({ items: [] }))
        .mockResolvedValueOnce(Response.json({ url: "https://attachments.devin.ai/game.zip" }))
        .mockResolvedValueOnce(Response.json(session));
      const { restart, invoke, pick, baseDir } = yield* setup;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const workspaceRoot = path.join(baseDir, "projects", "hellbowl");
      const entry = "playable-release/index.html";
      const version = { workspaceRoot, entry, environmentId: "local" };
      yield* fs.makeDirectory(path.dirname(path.join(workspaceRoot, entry)), { recursive: true });
      yield* fs.writeFileString(path.join(workspaceRoot, entry), "HellBowl 1.1.3");
      yield* fs.writeFileString(path.join(baseDir, "userdata", "environment-id"), "local");
      yield* restart();
      yield* invoke(connect);
      const preview = { type: "preview", managedOnly: true, game: start.game, version };
      const read = (value: unknown) =>
        (value as { preview: { selection: string } }).preview.selection;
      const selection = read(yield* invoke(preview));
      const proposal = "b".repeat(64);
      const approval = { ...start, selection, proposal, fromChat: true };
      const second = read(yield* invoke(preview));
      expect(pick).not.toHaveBeenCalled();
      for (const bad of [
        { maxAcu: 6 },
        { additional: ["extra"] },
        { platform: "gpu" },
        { repo: "me/game" },
      ]) {
        expect(yield* invoke({ ...approval, ...bad })).toMatchObject({ error: "invalid" });
      }
      expect(yield* invoke({ ...start, fromChat: true, proposal })).toMatchObject({
        error: "invalid",
      });
      expect(backend).toHaveBeenCalledTimes(1);
      expect(yield* invoke(approval)).toMatchObject({
        ok: true,
        state: { sessions: [{ ...game, proposal, maxAcu: 5 }] },
      });
      const payload = JSON.parse(String(backend.mock.calls[2]?.[1]?.body));
      expect(payload.max_acu_limit).toBe(5);
      expect(JSON.stringify(payload)).not.toContain(proposal);
      expect(JSON.stringify(payload)).not.toContain(workspaceRoot);
      yield* restart();
      expect(yield* invoke({ type: "state" })).toMatchObject({
        state: { sessions: [{ proposal }] },
      });
      expect(
        yield* invoke({ ...approval, selection: second, alongside: [game.sessionId] }),
      ).toMatchObject({ error: "busy" });
      expect(backend).toHaveBeenCalledTimes(3);
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "binds the native folder to one game, rejects edits, and starts independent machines from one reviewed upload",
  () =>
    Effect.gen(function* () {
      using backend = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(new Error("unexpected"))
        .mockResolvedValueOnce(Response.json({ items: [] }))
        .mockResolvedValueOnce(Response.json({ url: "https://attachments.devin.ai/game.zip" }))
        .mockResolvedValueOnce(Response.json(session))
        .mockResolvedValueOnce(Response.json({ ...session, session_id: "devin-other" }))
        .mockResolvedValueOnce(new Response(null, { status: 204 }));
      const { restart, invoke, pick, baseDir, data } = yield* setup;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = path.join(baseDir, "playable");
      yield* fs.makeDirectory(dir);
      yield* fs.writeFileString(path.join(dir, "index.html"), "First cut");
      yield* fs.writeFileString(path.join(dir, ".env"), "EXAMPLE=test");
      yield* restart();
      yield* invoke(connect);
      const review = { type: "preview", game: game.game, initialPath: baseDir };
      const readSelection = (response: unknown) => {
        expect(response).toMatchObject({
          ok: true,
          preview: { folder: "playable", files: ["index.html"] },
        });
        return (response as { preview: { selection: string } }).preview.selection;
      };
      pick.mockReturnValue(Effect.succeedSome(dir));
      const first = readSelection(yield* invoke(review));
      expect(
        yield* invoke({ ...start, fromChat: true, proposal: "c".repeat(64), selection: first }),
      ).toMatchObject({ error: "invalid" });
      expect(backend).toHaveBeenCalledTimes(1);
      expect(yield* invoke({ ...start, game: "swapped", selection: first })).toMatchObject({
        error: "changed",
      });
      expect(yield* invoke({ ...start, repo: "owner/game", selection: first })).toMatchObject({
        error: "invalid",
      });
      yield* fs.writeFileString(path.join(dir, "index.html"), "Second cut");
      expect(yield* invoke({ ...start, selection: first })).toMatchObject({ error: "changed" });
      expect(backend).toHaveBeenCalledTimes(1);
      const selection = readSelection(yield* invoke(review));
      const request = {
        ...start,
        selection,
        platform: "studio-gpu",
        additional: ["Check movement"],
      };
      expect(yield* invoke(request)).toMatchObject({
        ok: true,
        state: {
          sessions: [
            { slot: 2, sessionId: "devin-other" },
            { slot: 1, ...game },
          ],
        },
      });
      expect(yield* invoke(request)).toMatchObject({ error: "busy" });
      expect(backend).toHaveBeenCalledTimes(4);
      expect(backend.mock.calls[1]?.[0]).toMatch(/\/attachments$/);
      expect(
        (backend.mock.calls[1]?.[1]?.body as FormData | undefined)?.get("file"),
      ).toBeInstanceOf(Blob);
      const bodies = backend.mock.calls.slice(2).map(([, init]) => JSON.parse(String(init?.body)));
      expect(bodies.map((body) => body.prompt)).toEqual([start.prompt, "Check movement"]);
      for (const body of bodies) {
        expect(body).toMatchObject({
          max_acu_limit: 5,
          attachment_urls: ["https://attachments.devin.ai/game.zip"],
          platform: "studio-gpu",
        });
        expect(body).not.toHaveProperty("repos");
      }
      expect(JSON.stringify([...data.values()])).not.toContain(dir);
      expect(JSON.stringify([...data.values()])).not.toContain(start.prompt);
      expect(
        yield* invoke({
          type: "message",
          orgId: connect.orgId,
          ...game,
          game: "swapped",
          prompt: "restart",
        }),
      ).toMatchObject({ error: "missing" });
      expect(yield* invoke({ type: "stop", ...game })).toMatchObject({
        state: {
          sessions: [
            { sessionId: "devin-other", status: "running" },
            { ...game, status: "stopped" },
          ],
        },
      });
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("keeps the first session controllable if the second machine has an uncertain start", () =>
  Effect.gen(function* () {
    using backend = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("offline"))
      .mockResolvedValueOnce(Response.json({ items: [] }))
      .mockResolvedValueOnce(Response.json(session));
    const { restart, invoke } = yield* setup;
    yield* restart();
    yield* invoke(connect);
    expect(yield* invoke({ ...start, additional: ["B", "C"] })).toEqual({
      ok: false,
      error: "uncertain",
    });
    yield* restart();
    expect(yield* invoke({ type: "state" })).toMatchObject({
      state: { sessions: [game], pending: [start.game] },
    });
    expect(yield* invoke({ ...start, alongside: [game.sessionId] })).toEqual({
      ok: false,
      error: "uncertain",
    });
    expect(backend).toHaveBeenCalledTimes(3);
    expect(
      yield* invoke({ type: "clearPending", orgId: connect.orgId, game: start.game }),
    ).toMatchObject({ ok: true, state: { sessions: [game] } });
  }).pipe(Effect.provide(NodeServices.layer)),
);
