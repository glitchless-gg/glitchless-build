import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { resolveEngineLauncher } from "./EngineLauncher.ts";
import { robloxPlayScript } from "./NewGame.ts";

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
  const home = path.join(root, "home");
  const applications = path.join(root, "Applications");
  const epic = path.join(root, "Epic Games");
  const localData = path.join(root, "Local");
  const cwd = path.join(root, "My game (1); extra");
  const bin = path.join(root, "bin");
  const host = {
    platform: "darwin" as NodeJS.Platform,
    home,
    applications,
    epic,
    localData,
    bins: ["", ".", "relative", cwd, bin],
    unityStatus: async (_command: string) => "",
  };
  const launch = (
    engine: Parameters<typeof resolveEngineLauncher>[0],
    entry: string,
    overrides: Partial<typeof host> = {},
  ) => Effect.promise(() => resolveEngineLauncher(engine, entry, { ...host, ...overrides }));
  const write = (base: string, name: string, text = "fixture") =>
    Effect.gen(function* () {
      const file = path.join(base, name);
      yield* fs.makeDirectory(path.dirname(file), { recursive: true });
      yield* fs.writeFileString(file, text);
      yield* fs.chmod(file, 0o755);
      return file;
    });
  return { fs, path, launch, write, cwd, home, applications, epic, localData, bin };
});

it.effect(
  "prefers matching Godot over an older CLI, rejects redirected launchers and passes the exact game as one argument",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { fs, path, launch, write, cwd, home, applications, bin } = yield* fixture;
        const entry = yield* write(
          cwd,
          "project.godot",
          'config/features=PackedStringArray("4.8", "Forward Plus")',
        );
        const old = yield* write(home, "Applications/Godot_4.7.2.app/Contents/MacOS/Godot");
        yield* write(cwd, "godot");
        yield* fs.makeDirectory(bin);
        yield* fs.symlink(old, path.join(bin, "godot"));
        expect(yield* launch("godot", entry)).toBeNull();
        yield* write(applications, "Godot_4.9.app/Contents/MacOS/Godot");
        const command = yield* write(home, "Applications/Godot_4.8.app/Contents/MacOS/Godot");
        expect(yield* launch("godot", entry)).toEqual({ command, args: ["--path", cwd], cwd });
        const linux = yield* write(bin, "godot4");
        expect(yield* launch("godot", entry, { platform: "linux" })).toEqual({
          command: linux,
          args: ["--path", cwd],
          cwd,
        });
        const win = yield* write(applications, "Godot/Godot_v4.8-stable_win64.exe");
        expect((yield* launch("godot", entry, { platform: "win32" }))?.command).toBe(win);
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "uses only the pinned Unity editor and a regular Play helper, or the exact ready Pipeline session for a locked project",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { fs, path, launch, write, cwd, home, applications } = yield* fixture;
        const entry = yield* write(
          cwd,
          "ProjectSettings/ProjectVersion.txt",
          "m_EditorVersion: 6000.0.85f2\n",
        );
        yield* write(applications, "Unity/Hub/Editor/6000.6.12f1/Unity.app/Contents/MacOS/Unity");
        expect(yield* launch("unity", entry)).toBeNull();
        const command = yield* write(
          applications,
          "Unity/Hub/Editor/6000.0.85f2/Unity.app/Contents/MacOS/Unity",
        );
        const args = ["-projectPath", cwd];
        expect(yield* launch("unity", entry)).toEqual({ command, args, cwd, opensEditor: true });
        const linux = yield* write(home, "Unity/Hub/Editor/6000.0.85f2/Editor/Unity");
        expect((yield* launch("unity", entry, { platform: "linux" }))?.command).toBe(linux);
        const win = yield* write(applications, "Unity/Hub/Editor/6000.0.85f2/Editor/Unity.exe");
        expect((yield* launch("unity", entry, { platform: "win32" }))?.command).toBe(win);
        const script = yield* write(cwd, "Assets/Editor/GlitchlessBuildPlay.cs");
        expect(yield* launch("unity", entry)).toEqual({
          command,
          args: [...args, "-executeMethod", "GlitchlessBuildPlay.Start"],
          cwd,
        });
        yield* fs.remove(script);
        yield* fs.symlink(entry, script);
        expect((yield* launch("unity", entry))?.opensEditor).toBe(true);
        yield* write(cwd, "Temp/UnityLockfile");
        const cli = yield* write(home, ".unity/bin/unity");
        const ready = { projectPath: cwd, state: "ready" };
        const run = (items: (typeof ready)[]) =>
          launch("unity", entry, {
            unityStatus: async () => JSON.stringify({ success: true, data: { items } }),
          });
        expect(yield* run([{ ...ready, projectPath: path.join(home, "other") }])).toBeNull();
        expect(yield* run([{ ...ready, state: "unreachable" }])).toBeNull();
        expect(yield* run([ready, ready])).toBeNull();
        expect(yield* run([ready])).toEqual({
          command: cli,
          args: ["command", "editor.playmode", "start", "--project-path", cwd, "--non-interactive"],
          cwd,
        });
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "launches the associated Unreal version in game mode and never turns project metadata into a path",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { launch, write, cwd, epic, home } = yield* fixture;
        const entry = yield* write(cwd, "Race.uproject", '{"EngineAssociation":"5.9"}');
        yield* write(
          epic,
          "UE_5.10/Engine/Binaries/Mac/UnrealEditor.app/Contents/MacOS/UnrealEditor",
        );
        const command = yield* write(
          epic,
          "UE_5.9/Engine/Binaries/Mac/UnrealEditor.app/Contents/MacOS/UnrealEditor",
        );
        expect(yield* launch("unreal", entry)).toEqual({ command, args: [entry, "-game"], cwd });
        const linux = yield* write(home, "UnrealEngine/Engine/Binaries/Linux/UnrealEditor");
        yield* write(
          home,
          "UnrealEngine/Engine/Build/Build.version",
          '{"MajorVersion":5,"MinorVersion":9}',
        );
        expect((yield* launch("unreal", entry, { platform: "linux" }))?.command).toBe(linux);
        const win = yield* write(epic, "UE_5.9/Engine/Binaries/Win64/UnrealEditor.exe");
        expect((yield* launch("unreal", entry, { platform: "win32" }))?.command).toBe(win);
        yield* write(cwd, "Race.uproject", '{"EngineAssociation":"../../temp"}');
        expect(yield* launch("unreal", entry)).toBeNull();
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "targets the exact Roblox place with only the packaged Play script, and keeps custom builds platform-specific",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { fs, path, launch, write, cwd, applications, localData } = yield* fixture;
        const place = yield* write(cwd, "Game version 1.rbxlx");
        yield* write(cwd, "GlitchlessBuildPlay.luau");
        const command = yield* write(applications, "RobloxStudio.app/Contents/MacOS/RobloxStudio");
        const script = yield* Effect.promise(robloxPlayScript);
        expect(script).toBeTruthy();
        const args = ["--task", "RunScript", "--localPlaceFile", place, "--runScriptFile", script];
        expect(yield* launch("roblox", place)).toEqual({ command, args, cwd });
        const win = yield* write(localData, "Roblox/Versions/version-abc123/RobloxStudioBeta.exe");
        expect(yield* launch("roblox", place, { platform: "win32" })).toEqual({
          command: win,
          args,
          cwd,
        });
        expect(yield* launch("roblox", place, { platform: "linux" })).toBeNull();
        const standalone = yield* write(cwd, "RaceNative");
        expect(yield* launch("custom", standalone)).toEqual({ command: standalone, args: [], cwd });
        const app = path.join(cwd, "Race.app");
        yield* fs.makeDirectory(app);
        expect(yield* launch("custom", app)).toEqual({
          command: "/usr/bin/open",
          args: ["-n", app],
          cwd,
        });
        const exe = yield* write(cwd, "Race.exe");
        expect(yield* launch("custom", exe, { platform: "win32" })).toEqual({
          command: exe,
          args: [],
          cwd,
        });
        expect(yield* launch("custom", place, { platform: "win32" })).toBeNull();
        const game = yield* write(cwd, "Race");
        expect(yield* launch("custom", game, { platform: "linux" })).toEqual({
          command: game,
          args: [],
          cwd,
        });
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
);
