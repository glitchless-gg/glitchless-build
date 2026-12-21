import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { McpServerConfig } from "@t3tools/contracts";
import { localEditorServer, localEditorTools } from "@t3tools/shared/glitchless";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { FetchHttpClient } from "effect/http";
import { ChildProcessSpawner } from "effect/process";
import { ServerSettingsService } from "../serverSettings.ts";
import { editorConnection } from "./EditorConnection.ts";

const [, unreal, unity] = localEditorTools;
const custom: McpServerConfig = {
  enabled: true,
  transport: { type: "stdio", command: "user-command", env: [], args: [] },
};
const connect = { id: unity.id, action: "connect" } as const;
const patch = { mcpServers: { [unity.id]: custom } };

function bridge(name = "mcp-for-unity-server") {
  const calls: {
    method: string;
    url: string;
    credentials: Request["credentials"];
    redirect: Request["redirect"];
  }[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const { id, method } = (await request.json()) as { id: number; method: string };
    calls.push({
      method,
      url: request.url,
      credentials: request.credentials,
      redirect: request.redirect,
    });
    if (method === "notifications/initialized") return new Response(null, { status: 202 });
    const result =
      method === "initialize"
        ? {
            protocolVersion: "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name, version: "1.0" },
          }
        : { tools: [{ name: "get_object", inputSchema: { type: "object" } }] };
    return Response.json({ jsonrpc: "2.0", id, result });
  };
  return {
    calls,
    layer: FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch))),
  };
}

it.layer(NodeServices.layer)("local editor connection", (it) => {
  it.effect(
    "checks installed editors over stdio without a shell, inherited secrets or editor calls",
    () => {
      const calls: string[] = [];
      let tool = "some_other_tool";
      let name = "Studio";
      const runtime = "/installed/bin/glitchless-build-tools";
      const spawner = ChildProcessSpawner.make((command) =>
        Effect.gen(function* () {
          if (command._tag !== "StandardCommand") return yield* Effect.die("Unexpected command");
          const native = command.command === "/runtime/node";
          if (native) {
            assert.deepEqual(command.args, [runtime, name]);
            assert.equal(command.options.env?.ELECTRON_RUN_AS_NODE, "1");
          } else {
            assert.equal(
              command.command,
              "/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP",
            );
            assert.deepEqual(command.args, []);
          }
          assert.equal(command.options.shell, false);
          assert.equal(command.options.extendEnv, false);
          assert.deepEqual(Object.keys(command.options.env ?? {}).sort(), [
            ...(native ? ["ELECTRON_RUN_AS_NODE"] : []),
            "HOME",
            "PATH",
            "TMPDIR",
          ]);
          const output = yield* Queue.unbounded<Uint8Array>();
          const exited = yield* Deferred.make<ChildProcessSpawner.ExitCode>();
          const finish = Deferred.succeed(exited, ChildProcessSpawner.ExitCode(0));
          const reply = (line: string) => {
            const { method, id } = JSON.parse(line) as { method: string; id: number };
            calls.push(method);
            if (method === "notifications/initialized") return Effect.void;
            const result =
              method === "initialize"
                ? {
                    protocolVersion: "2025-06-18",
                    capabilities: { tools: {} },
                    serverInfo: { name, version: "1" },
                  }
                : { tools: [{ name: tool, inputSchema: { type: "object" } }] };
            return Queue.offer(
              output,
              new TextEncoder().encode(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n"),
            );
          };
          return ChildProcessSpawner.makeHandle({
            pid: ChildProcessSpawner.ProcessId(1),
            exitCode: Deferred.await(exited),
            exitStatus: Effect.map(Deferred.await(exited), (code) => ({ _tag: "Exited", code })),
            isRunning: Deferred.isDone(exited).pipe(Effect.map((done) => !done)),
            kill: () => Effect.asVoid(finish),
            unref: Effect.succeed(Effect.void),
            stdin: Sink.forEach((bytes: Uint8Array) =>
              Effect.forEach(new TextDecoder().decode(bytes).trim().split("\n"), reply),
            ).pipe(Sink.ensuring(finish)),
            stdout: Stream.fromQueue(output),
            stderr: Stream.empty,
            all: Stream.empty,
            getInputFd: () => Sink.drain,
            getOutputFd: () => Stream.empty,
          });
        }),
      );
      return Effect.gen(function* () {
        const settings = yield* ServerSettingsService;
        const input = { id: "roblox-studio", action: "connect" } as const;
        assert.deepEqual(yield* editorConnection(settings, input), { state: "offline" });
        assert.isUndefined((yield* settings.getSettings).mcpServers[input.id]);
        tool = "list_roblox_studios";
        assert.deepEqual(yield* editorConnection(settings, input), { state: "connected" });
        const probe = ["initialize", "notifications/initialized", "tools/list"];
        assert.deepEqual(calls, [...probe, ...probe]);
        assert.deepEqual(
          (yield* settings.getSettings).mcpServers[input.id],
          localEditorServer(localEditorTools[0], "darwin"),
        );
        for (const editor of localEditorTools) {
          if (editor.bridge !== "native") continue;
          name = editor.id;
          const request = { id: editor.id, action: "connect" } as const;
          assert.deepEqual(yield* editorConnection(settings, request), { state: "offline" });
          assert.isUndefined((yield* settings.getSettings).mcpServers[editor.id]);
          tool = editor.tool;
          assert.deepEqual(yield* editorConnection(settings, request), { state: "connected" });
          assert.deepEqual(
            (yield* settings.getSettings).mcpServers[editor.id],
            localEditorServer(editor, "darwin"),
          );
          assert.deepEqual(yield* editorConnection(settings, { ...request, action: "disable" }), {
            state: "off",
          });
        }
        assert.equal(calls.length, 8 * probe.length);
      }).pipe(
        Effect.provideService(HostProcess.Environment, {
          GLITCHLESS_BUILD_RUNTIME: runtime,
          SECRET: "not-inherited",
        }),
        Effect.provideService(HostProcess.ExecutablePath, "/runtime/node"),
        Effect.provideService(HostProcess.Platform, "darwin"),
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        Effect.provide(Layer.merge(bridge().layer, ServerSettingsService.layerTest())),
      );
    },
  );

  it.effect(
    "lists tools only on explicit connect or check, persists the exact preset and disables it locally",
    () => {
      const fake = bridge();
      return Effect.gen(function* () {
        const settings = yield* ServerSettingsService;
        const check = { ...connect, action: "check" } as const;
        assert.deepEqual(yield* editorConnection(settings, check), { state: "missing" });
        assert.equal(fake.calls.length, 0);
        assert.deepEqual(yield* editorConnection(settings, connect), { state: "connected" });
        assert.deepEqual(
          (yield* settings.getSettings).mcpServers[unity.id],
          localEditorServer(unity, "linux"),
        );
        assert.deepEqual(
          fake.calls.map((entry) => entry.method),
          ["initialize", "notifications/initialized", "tools/list"],
        );
        assert.isTrue(
          fake.calls.every(
            (entry) =>
              entry.url === unity.url && entry.credentials === "omit" && entry.redirect === "error",
          ),
        );
        assert.deepEqual(yield* editorConnection(settings, check), { state: "connected" });
        assert.deepEqual(yield* editorConnection(settings, { ...connect, action: "disable" }), {
          state: "off",
        });
        assert.deepEqual(yield* editorConnection(settings, check), { state: "off" });
        assert.equal((yield* settings.getSettings).mcpServers[unity.id]?.enabled, false);
        assert.equal(fake.calls.length, 6);
      }).pipe(Effect.provide(Layer.merge(fake.layer, ServerSettingsService.layerTest())));
    },
  );

  it.effect("checks the published Unreal identity and keeps the other editor separate", () => {
    const fake = bridge("unreal-mcp");
    return Effect.gen(function* () {
      const settings = yield* ServerSettingsService;
      assert.deepEqual(yield* editorConnection(settings, { id: unreal.id, action: "connect" }), {
        state: "connected",
      });
      assert.isTrue(fake.calls.every(({ url }) => url === unreal.url));
      assert.deepEqual(yield* editorConnection(settings, connect), { state: "offline" });
      const servers = (yield* settings.getSettings).mcpServers;
      assert.deepEqual(servers[unreal.id], localEditorServer(unreal, "linux"));
      assert.isUndefined(servers[unity.id]);
    }).pipe(Effect.provide(Layer.merge(fake.layer, ServerSettingsService.layerTest())));
  });

  it.effect("does not save a different service on a known loopback port", () => {
    const fake = bridge("unreal-community");
    return Effect.gen(function* () {
      const settings = yield* ServerSettingsService;
      assert.deepEqual(yield* editorConnection(settings, connect), { state: "offline" });
      assert.deepEqual(yield* editorConnection(settings, { id: unreal.id, action: "connect" }), {
        state: "offline",
      });
      assert.isUndefined((yield* settings.getSettings).mcpServers[unity.id]);
      assert.isUndefined((yield* settings.getSettings).mcpServers[unreal.id]);
    }).pipe(Effect.provide(Layer.merge(fake.layer, ServerSettingsService.layerTest())));
  });

  it.effect(
    "never probes, replaces or disables a custom server, including a user-owned alias",
    () => {
      const fake = bridge();
      return Effect.gen(function* () {
        const settings = yield* ServerSettingsService;
        yield* settings.updateSettings(patch);
        for (const action of ["connect", "check", "disable"] as const)
          assert.deepEqual(yield* editorConnection(settings, { ...connect, action }), {
            state: "custom",
          });
        assert.deepEqual((yield* settings.getSettings).mcpServers[unity.id], custom);
        const alias = localEditorServer(unreal, "linux");
        assert.isDefined(alias);
        yield* settings.updateSettings({ mcpServers: { mine: alias } });
        assert.deepEqual(yield* editorConnection(settings, { id: unreal.id, action: "connect" }), {
          state: "custom",
        });
        assert.isUndefined((yield* settings.getSettings).mcpServers[unreal.id]);
        assert.equal(fake.calls.length, 0);
      }).pipe(Effect.provide(Layer.merge(fake.layer, ServerSettingsService.layerTest())));
    },
  );

  it.effect(
    "rechecks under the settings write lock if another window saves a custom server during discovery",
    () => {
      const fake = bridge();
      return Effect.gen(function* () {
        const settings = yield* ServerSettingsService;
        const result = yield* Effect.flip(
          editorConnection(
            {
              ...settings,
              updateSettings: (change, guard) =>
                settings
                  .updateSettings(patch)
                  .pipe(Effect.andThen(settings.updateSettings(change, guard))),
            },
            connect,
          ),
        );
        assert.equal(result.operation, "update-editor-connection");
        assert.deepEqual((yield* settings.getSettings).mcpServers[unity.id], custom);
      }).pipe(Effect.provide(Layer.merge(fake.layer, ServerSettingsService.layerTest())));
    },
  );

  it.effect(
    "respects organization locks before connecting and never launches Studio on an unsupported host",
    () => {
      const fake = bridge();
      return Effect.gen(function* () {
        const settings = yield* ServerSettingsService;
        const error = yield* Effect.flip(editorConnection(settings, connect));
        assert.equal(error.operation, "write-managed-setting");
        assert.deepEqual(
          yield* editorConnection(settings, { id: "roblox-studio", action: "connect" }),
          { state: "custom" },
        );
        assert.equal(fake.calls.length, 0);
      }).pipe(
        Effect.provideService(HostProcess.Platform, "linux"),
        Effect.provide(
          Layer.merge(
            fake.layer,
            ServerSettingsService.layerTest(
              {},
              { organization: "Team", lockedSettings: ["mcpServers"] },
            ),
          ),
        ),
      );
    },
  );
});
