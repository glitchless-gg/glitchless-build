import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { vi } from "vite-plus/test";
import * as EngineLauncher from "./EngineLauncher.ts";
import { gameEnvironment, launchGame } from "./GameLaunch.ts";
import { discoverPlayVersions } from "./PlayVersions.ts";
import { prepareRobloxFeedback } from "./RobloxFeedback.ts";
import plugin from "./robloxFeedbackPlugin.generated.json" with { type: "json" };

it("limits game launches to the desktop environment, with no tokens or preload hooks", () => {
  expect(
    gameEnvironment({
      LANG: "en",
      PATH: "/bin",
      HOME: "/home/player",
      SystemRoot: "win",
      NODE_OPTIONS: "--require=bad",
      LD_PRELOAD: "x",
      DYLD_INSERT_LIBRARIES: "y",
      GLITCHLESS_BUILD_HOME: "z",
      EXAMPLE_API_KEY: "test",
    }),
  ).toEqual({ LANG: "en", PATH: "/bin", HOME: "/home/player", SystemRoot: "win" });
});

it.live("launches only the requested version in its own folder and refuses stale clicks", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "launch-game-" }));
    const one = path.join(root, "playable-version-1-abcdef");
    const two = path.join(root, "playable-version-2-ABC123");
    for (const folder of [one, two]) {
      yield* fs.makeDirectory(folder);
      yield* fs.writeFileString(
        path.join(folder, "project.godot"),
        'run/main_scene="res://Main.tscn"',
      );
      yield* fs.writeFileString(path.join(folder, "Main.tscn"), "scene");
    }
    const { versions: picks } = yield* Effect.promise(() => discoverPlayVersions(root));
    const a = picks.find((item) => item.name === "Version 1");
    const b = picks.find((item) => item.name === "Version 2");
    expect(picks).toHaveLength(2);
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    const executable = yield* HostProcess.ExecutablePath;
    using resolve = vi
      .spyOn(EngineLauncher, "resolveEngineLauncher")
      .mockImplementation(async (_engine, entry) => ({
        command: executable,
        cwd: path.dirname(entry),
        args: [
          "-e",
          "require('node:fs').writeFileSync('started', process.argv[1] + '/' + (process.env.EXAMPLE_API_KEY || 'clean'))",
          "foo & bar",
        ],
      }));
    const launch = (selection: NonNullable<typeof a>, cwd = root) =>
      launchGame(cwd, selection).pipe(
        Effect.provideService(HostProcess.Environment, { HOME: root, EXAMPLE_API_KEY: "test" }),
      );
    expect(yield* launch(b!)).toBe("opened");
    expect(yield* fs.readFileString(path.join(two, "started"))).toBe("foo & bar/clean");
    expect(yield* fs.exists(path.join(one, "started"))).toBe(false);
    yield* fs.writeFileString(path.join(one, "Main.tscn"), "replaced scene");
    expect(yield* launch(a!)).toBe("changed");
    expect(resolve).toHaveBeenCalledTimes(1);
    resolve.mockResolvedValueOnce(null);
    expect(yield* launch(b!)).toBe("missing-engine");
    resolve.mockResolvedValueOnce({
      command: executable,
      args: ["-e", "process.exit(1)"],
      cwd: two,
    });
    expect(yield* launch(b!)).toBe("failed");
    resolve.mockResolvedValueOnce({
      command: executable,
      args: ["-e", "void 0"],
      cwd: two,
      opensEditor: true,
    });
    expect(yield* launch(b!)).toBe("editor");
    const linked = path.join(yield* fs.makeTempDirectoryScoped(), "game");
    yield* fs.symlink(root, linked);
    yield* fs.remove(path.join(two, "started"));
    expect(yield* launch(b!, linked)).toBe("opened");
    expect(yield* fs.exists(path.join(two, "started"))).toBe(true);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("only a paired Studio launch installs the bundled plugin, once and outside the game", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const base = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "studio-play-" }));
    const root = path.join(base, "game");
    const take = path.join(root, "playable-version-2-abcdef");
    const place = path.join(take, "Local.rbxlx");
    const filename = "GlitchlessBuildFeedback.rbxmx";
    const mac = path.join(base, "Documents", "Roblox", "Plugins", filename);
    const win = path.join(base, "Roblox", "Plugins", filename);
    yield* fs.makeDirectory(take, { recursive: true });
    yield* fs.writeFileString(place, "<roblox/>");
    const {
      versions: [pick],
    } = yield* Effect.promise(() => discoverPlayVersions(root));
    const executable = yield* HostProcess.ExecutablePath;
    using resolve = vi.spyOn(EngineLauncher, "resolveEngineLauncher").mockResolvedValue({
      command: executable,
      cwd: take,
      args: ["-e", "require('node:fs').accessSync(process.argv[1])", mac],
    });
    const prepare = (platform: NodeJS.Platform) =>
      prepareRobloxFeedback(root, place).pipe(
        Effect.provideService(HostProcess.Platform, platform),
        Effect.provideService(HostProcess.HomeDirectory, base),
        Effect.provideService(HostProcess.Environment, { LOCALAPPDATA: base }),
      );
    expect(yield* prepare("darwin")).toBe(false);
    yield* fs.writeFileString(
      path.join(take, "GLITCHLESS-PLAYTEST.md"),
      "<!-- build-playtest:roblox:" + "a".repeat(24) + "-" + "b".repeat(24) + " -->\n",
    );
    yield* fs.writeFileString(path.join(take, filename), "project-supplied plugin");
    const launch = (stamp: string) =>
      launchGame(root, { ...pick!, stamp }).pipe(
        Effect.provideService(HostProcess.Platform, "darwin"),
        Effect.provideService(HostProcess.HomeDirectory, base),
      );
    expect(yield* launch("stale")).toBe("changed");
    expect(yield* fs.exists(mac)).toBe(false);
    expect(yield* launch(pick!.stamp)).toBe("opened");
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(yield* fs.readFileString(mac)).toBe(plugin);
    expect(yield* prepare("darwin")).toBe(true);
    expect(yield* fs.readDirectory(path.dirname(mac))).toEqual([filename]);
    expect(yield* prepare("win32")).toBe(true);
    expect(yield* fs.readFileString(win)).toBe(plugin);
    expect(plugin).toContain("/playtest");
    expect(plugin).toContain("cleanSample");
    yield* fs.writeFileString(
      win,
      plugin.replace("GlitchlessBuildFeedback", "GlitchlessOtherFeedback"),
    );
    expect(yield* prepare("win32")).toBe(false);
    expect(yield* fs.readFileString(win)).toContain("GlitchlessOtherFeedback");
    yield* fs.writeFileString(win, "my plugin");
    expect(yield* prepare("win32")).toBe(false);
    expect(yield* fs.readFileString(win)).toBe("my plugin");
    if ((yield* HostProcess.Platform) !== "win32") {
      yield* fs.remove(path.dirname(mac), { recursive: true });
      yield* fs.symlink(take, path.dirname(mac));
      expect(yield* prepare("darwin")).toBe(false);
      expect(yield* fs.readFileString(path.join(take, filename))).toBe("project-supplied plugin");
    }
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
