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
    x86: path.join(root, "x86"),
    unityHub: path.join(root, "UnityHub"),
    epicData: path.join(root, "Epic"),
    arm: false,
    unityStatus: async (_command: string) => "",
  };
  const launch = (
    engine: Parameters<typeof resolveEngineLauncher>[0],
    entry: string,
    overrides: Partial<typeof host> = {},
    godotFolder?: string,
  ) =>
    Effect.promise(() =>
      resolveEngineLauncher(engine, entry, godotFolder, { ...host, ...overrides }),
    );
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
        const newest = yield* write(applications, "Godot_4.10.app/Contents/MacOS/Godot");
        yield* write(home, "Applications/Godot_4.9.app/Contents/MacOS/Godot");
        expect((yield* launch("godot", entry))?.command).toBe(newest);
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

it.effect.each([
  ["Program Files after Extract All", "Applications", "Godot/Godot_v4.8-stable_win64.exe/", ""],
  ["Desktop", "home/Desktop", "", ""],
  ["OneDrive Desktop", "home/OneDrive/Desktop", "Godot/", ""],
  ["Downloads after Extract All", "home/Downloads", "Godot_v4.8-stable_win64.exe/", ""],
  [
    ".NET",
    "home/Downloads",
    "Godot_v4.8-stable_mono_win64/Godot_v4.8-stable_mono_win64/",
    "Godot_v4.8-stable_mono_win64.exe",
  ],
  ["ARM", "Applications", "Godot/", "Godot_v4.8-stable_windows_arm64.exe"],
  ["PATH", "bin", "", ""],
  ["Steam", "x86/Steam/steamapps/common/Godot Engine", "", "godot.windows.opt.tools.64.exe"],
  ["a chosen folder", "Tools", "Godot/", ""],
] as const)("finds a Windows Godot in %s", ([, base, folder, name]) =>
  Effect.scoped(
    Effect.gen(function* () {
      const { path, launch, write, cwd, bin } = yield* fixture;
      const root = path.dirname(bin);
      const entry = yield* write(
        cwd,
        "project.godot",
        'config/features=PackedStringArray("4.8", "Forward Plus")',
      );
      const from = path.join(root, base, folder);
      const run = (chosen?: string) => launch("godot", entry, { platform: "win32" }, chosen);
      yield* write(from, "Godot_v4.7.2-stable_win64.exe");
      yield* write(from, "Godot_v4.8-stable_win64_console.exe");
      yield* write(root, "home/Downloads/Godot_v4.9-stable_win64.exe");
      const chosen = base === "Tools" ? path.join(root, base) : undefined;
      expect(yield* run(chosen)).toBeNull();
      const command = yield* write(from, name || "Godot_v4.8-stable_win64.exe");
      expect(yield* run(chosen)).toEqual({ command, args: ["--path", cwd], cwd });
      if (chosen) expect(yield* run()).toBeNull();
    }),
  ).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("runs C# games with the .NET build and follows a WinGet link", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { fs, path, launch, write, cwd, localData, applications, bin } = yield* fixture;
      const features = (list: string) =>
        write(cwd, "project.godot", "config/features=PackedStringArray(" + list + ")");
      const entry = yield* features('"4.8", "Forward Plus"');
      const run = () => launch("godot", entry, { platform: "win32" });
      const real = yield* write(localData, "Microsoft/WinGet/Godot_v4.8-stable_win64.exe");
      yield* fs.makeDirectory(bin);
      yield* fs.symlink(real, path.join(bin, "godot.exe"));
      expect((yield* run())?.command).toBe(real);
      const standard = yield* write(applications, "Godot/Godot_v4.8-stable_win64.exe");
      const net = yield* write(applications, "Godot/Godot_v4.8-stable_mono_win64.exe");
      expect((yield* run())?.command).toBe(standard);
      yield* features('"4.8", "C#", "Forward Plus"');
      expect((yield* run())?.command).toBe(net);
    }),
  ).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "uses only the pinned Unity editor and a regular Play helper, or the exact ready Pipeline session for a locked project",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { fs, path, launch, write, cwd, home, applications, bin } = yield* fixture;
        const root = path.dirname(bin);
        const entry = yield* write(
          cwd,
          "ProjectSettings/ProjectVersion.txt",
          "m_EditorVersion: 6000.0.85f2\n",
        );
        yield* write(applications, "Unity/Hub/Editor/6000.6.12f1/Unity.app/Contents/MacOS/Unity");
        expect(yield* launch("unity", entry)).toBeNull();
        for (const [platform, app, binary] of [
          ["darwin", "Unity.app", "Unity.app/Contents/MacOS/Unity"],
          ["win32", "Editor/Unity.exe", "Editor/Unity.exe"],
        ] as const) {
          const found = () => launch("unity", entry, { platform });
          const located = yield* write(root, "Located/" + binary);
          const editor = { version: "6000.6.12f1", location: [path.join(root, "Located", app)] };
          const list = (version: string) =>
            write(
              root,
              "UnityHub/editors-v2.json",
              JSON.stringify({ data: [{ ...editor, version }] }),
            );
          yield* list(editor.version);
          expect(yield* found()).toBeNull();
          yield* list("6000.0.85f2");
          expect((yield* found())?.command).toBe(located);
          const chosen = yield* write(root, "Drive/6000.0.85f2/" + binary);
          const folder = JSON.stringify(path.join(root, "Drive"));
          const setting = yield* write(root, "UnityHub/secondaryInstallPath.json", folder);
          expect((yield* found())?.command).toBe(chosen);
          yield* fs.remove(setting);
          yield* list(editor.version);
        }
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
        const { fs, path, launch, write, cwd, epic, home, bin } = yield* fixture;
        const root = path.dirname(bin);
        const entry = yield* write(cwd, "Race.uproject", '{"EngineAssociation":"5.9"}');
        yield* write(
          epic,
          "UE_5.10/Engine/Binaries/Mac/UnrealEditor.app/Contents/MacOS/UnrealEditor",
        );
        const elsewhere = path.join(root, "Jeux vidéo/Unreal");
        for (const [platform, binary] of [
          ["darwin", "Mac/UnrealEditor.app/Contents/MacOS/UnrealEditor"],
          ["win32", "Win64/UnrealEditor.exe"],
        ] as const) {
          const found = () => launch("unreal", entry, { platform });
          const editor = yield* write(elsewhere, "Engine/Binaries/" + binary);
          const list = (AppName: string) =>
            write(
              root,
              "Epic/UnrealEngineLauncher/LauncherInstalled.dat",
              JSON.stringify({ InstallationList: [{ InstallLocation: elsewhere, AppName }] }),
            );
          yield* list("QuixelBridge_5.9");
          expect(yield* found()).toBeNull();
          yield* list("UE_5.9");
          expect((yield* found())?.command).toBe(editor);
          yield* list("UE_5.8");
          const manifest = (bIsIncompleteInstall: boolean) =>
            write(
              root,
              "Epic/EpicGamesLauncher/Data/Manifests/A1B2.item",
              "\uFEFF" +
                JSON.stringify({
                  InstallLocation: elsewhere,
                  AppName: "UE_5.9",
                  bIsIncompleteInstall,
                }),
            );
          yield* manifest(true);
          expect(yield* found()).toBeNull();
          const item = yield* manifest(false);
          expect((yield* found())?.command).toBe(editor);
          const text = yield* fs.readFileString(item);
          yield* fs.writeFile(item, Buffer.from("\uFEFF" + text.replace("\uFEFF", ""), "utf16le"));
          expect((yield* found())?.command).toBe(editor);
          yield* manifest(true);
        }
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
        const { fs, path, launch, write, cwd, applications, localData, bin } = yield* fixture;
        const place = yield* write(cwd, "Game version 1.rbxlx");
        yield* write(cwd, "GlitchlessBuildPlay.luau");
        const command = yield* write(applications, "RobloxStudio.app/Contents/MacOS/RobloxStudio");
        const script = yield* Effect.promise(robloxPlayScript);
        expect(script).toBeTruthy();
        const args = ["--task", "RunScript", "--localPlaceFile", place, "--runScriptFile", script];
        expect(yield* launch("roblox", place)).toEqual({ command, args, cwd });
        const shared = yield* write(
          path.join(path.dirname(bin), "x86"),
          "Roblox/Versions/version-def456/RobloxStudioBeta.exe",
        );
        expect((yield* launch("roblox", place, { platform: "win32" }))?.command).toBe(shared);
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
