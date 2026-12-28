import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { DEFAULT_SERVER_SETTINGS, ProjectId, type ServerSettings } from "@t3tools/contracts";
import { gameProviders, gameServer } from "@t3tools/shared/glitchless";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { FetchHttpClient } from "effect/http";
import { gameToolProbeWithAuth } from "./GameToolProbe.ts";
import { checkButler, checkSessionTools } from "./StreamSetup.ts";

const [, suno, elevenlabs] = gameProviders;
const settings = {
  ...DEFAULT_SERVER_SETTINGS,
  mcpGatewayEnabled: true,
  mcpServers: {
    suno: gameServer(suno),
    elevenlabs: gameServer(elevenlabs),
    tripo: gameServer(gameProviders[4]),
    meshy: gameServer(gameProviders[5]),
    fal: {
      enabled: true,
      transport: { type: "http", url: "https://untrusted.invalid", headers: [] },
    },
  },
} as const satisfies ServerSettings;
const projectId = ProjectId.make("game");
const authenticatedProbe = gameToolProbeWithAuth(({ name }) =>
  Effect.succeed(name === "tripo" ? undefined : "test-only"),
);

function remote(protocolVersion = "2025-06-18", refuseOthers = false) {
  const calls: { method: string; url: string }[] = [];
  const http: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const { id, method } = (await request.json()) as { id: number; method: string };
    calls.push({ method, url: request.url });
    assert.equal(request.redirect, "error");
    assert.equal(request.credentials, "omit");
    assert.equal(request.headers.get("authorization"), "Bearer test-only");
    if (request.url === elevenlabs.url) return new Response("Forbidden", { status: 403 });
    if (refuseOthers && request.headers.get("mcp-protocol-version") !== protocolVersion)
      return new Response("Bad Request", { status: 400 });
    if (method === "notifications/initialized") return new Response(null, { status: 202 });
    const result =
      method === "initialize"
        ? {
            protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: "test", version: "1" },
          }
        : { tools: [{ name: "test_tool", inputSchema: { type: "object" } }] };
    return Response.json({ jsonrpc: "2.0", id, result });
  };
  return {
    calls,
    layer: FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, http))),
  };
}

it.effect(
  "only lists official presets after project and thread overrides and never calls a tool",
  () => {
    const { layer, calls } = remote();
    return Effect.gen(function* () {
      const check = yield* authenticatedProbe;
      const project = {
        ...settings,
        projectSettingsOverrides: { [projectId]: { mcpServers: { suno: { enabled: false } } } },
      };
      assert.equal((yield* check(project, projectId, "suno")).state, "off");
      assert.equal(
        (yield* check(settings, projectId, "suno", { mcpServers: { suno: false } })).state,
        "off",
      );
      assert.equal((yield* check(settings, projectId, "tripo")).state, "sign-in");
      assert.equal((yield* check(settings, projectId, "fal")).state, "custom");
      assert.deepEqual(calls, []);
      assert.equal((yield* check(settings, projectId, "elevenlabs")).state, "sign-in");
      assert.equal((yield* check(settings, projectId, "suno")).state, "available");
      assert.deepEqual(calls, [
        { method: "initialize", url: elevenlabs.url },
        ...["initialize", "notifications/initialized", "tools/list"].map((method) => ({
          method,
          url: suno.url,
        })),
      ]);
    }).pipe(Effect.provide(layer));
  },
);

it.effect("only lists Uthana tools, honors aliases and never spends credits or uploads", () => {
  const { layer, calls } = remote();
  return Effect.gen(function* () {
    const uthana = gameProviders.find(({ id }) => id === "uthana")!;
    const configured = {
      ...DEFAULT_SERVER_SETTINGS,
      mcpGatewayEnabled: true,
      mcpServers: { motion: gameServer(uthana) },
    };
    const check = yield* authenticatedProbe;
    assert.equal(
      (yield* check(configured, projectId, uthana.id, { mcpServers: { motion: false } })).state,
      "off",
    );
    assert.deepEqual(calls, []);
    const tools = yield* checkSessionTools(
      check,
      configured,
      { projectId, toolOverrides: undefined },
      {
        routed: (server) => Effect.succeed(server === "motion"),
        loaded: (server) => Effect.succeed(server === "motion"),
      },
    );
    assert.deepEqual(
      tools.find(({ id }) => id === uthana.id),
      { id: uthana.id, state: "loaded" },
    );
    assert.deepEqual(
      calls,
      ["initialize", "notifications/initialized", "tools/list"].map((method) => ({
        method,
        url: uthana.url,
      })),
    );
  }).pipe(Effect.provide(layer));
});

it.effect.each([{ refuseOthers: false }, { refuseOthers: true }])(
  "accepts a compatible Tripo catalog despite a different handshake revision, without starting generation (%o)",
  ({ refuseOthers }) => {
    const { layer, calls } = remote("2025-11-25", refuseOthers);
    return Effect.gen(function* () {
      const check = yield* gameToolProbeWithAuth(() => Effect.succeed("test-only"));
      assert.equal((yield* check(settings, projectId, "tripo")).state, "available");
      assert.deepEqual(
        calls.map(({ method }) => method),
        ["initialize", "initialize", "notifications/initialized", "tools/list"],
      );
    }).pipe(Effect.provide(layer));
  },
);

it.layer(NodeServices.layer)("stream checks", (it) => {
  it.effect(
    "checks Butler credentials only at itch.io, without executing a login or exposing the key",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped();
        const bin = path.join(home, ".local", "bin");
        const keys = path.join(home, "Library", "Application Support", "itch");
        const observed: string[] = [];
        let accepted = true;
        const fetch: typeof globalThis.fetch = async (input, init) => {
          const request = new Request(input, init);
          assert.equal(request.method, "GET");
          assert.equal(request.redirect, "error");
          assert.equal(request.credentials, "omit");
          assert.equal(request.headers.get("authorization"), "Bearer fake-credential");
          observed.push(request.url);
          return accepted ? Response.json({ type: "key" }) : new Response(null, { status: 401 });
        };
        const check = checkButler.pipe(
          Effect.provide(
            FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch))),
          ),
          Effect.provideService(HostProcess.HomeDirectory, home),
          Effect.provideService(HostProcess.Platform, "darwin"),
          Effect.provideService(HostProcess.Environment, { PATH: home }),
        );
        assert.equal(yield* check, "missing");
        yield* fs.makeDirectory(bin, { recursive: true });
        yield* fs.writeFileString(path.join(bin, "butler"), "", { mode: 0o755 });
        assert.equal(yield* check, "sign-in");
        assert.deepEqual(observed, []);
        yield* fs.makeDirectory(keys, { recursive: true });
        yield* fs.writeFileString(path.join(keys, "butler_creds"), "fake-credential\n");
        assert.equal(yield* check, "signed-in");
        accepted = false;
        assert.equal(yield* check, "sign-in");
        assert.deepEqual(observed, Array(2).fill("https://api.itch.io/credentials/info"));
      }),
  );

  it.effect("distinguishes live discovery from newly added servers", () => {
    const { layer } = remote();
    return Effect.gen(function* () {
      const check = yield* authenticatedProbe;
      const thread = { projectId, toolOverrides: undefined };
      const tools = yield* checkSessionTools(check, settings, thread, {
        routed: (name) => Effect.succeed(name === suno.id),
        loaded: () => Effect.succeed(true),
      });
      assert.deepEqual(tools, [
        { id: "glitchless", state: "off" },
        { id: "suno", state: "loaded" },
        { id: "elevenlabs", state: "sign-in" },
        { id: "fal", state: "custom" },
        { id: "tripo", state: "sign-in" },
        { id: "meshy", state: "refresh" },
        { id: "uthana", state: "off" },
      ]);
      const unknown = yield* checkSessionTools(check, settings, thread, {
        routed: () => Effect.succeed(true),
        loaded: undefined,
      });
      assert.equal(unknown.find(({ id }) => id === suno.id)?.state, "available");
    }).pipe(Effect.provide(layer));
  });
});
