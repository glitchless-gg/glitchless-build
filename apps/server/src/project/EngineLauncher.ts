import type { PlayVersion } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { isNetworkPath, isSameOrInsideProjectPath, isWindowsDrivePath } from "@t3tools/shared/path";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The bounded read-only Unity CLI probe must never invoke a shell.
import * as NodeChildProcess from "node:child_process";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Check native executable permissions and reject redirected editor helpers.
import * as NodeFSP from "node:fs/promises";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Resolve installation paths in the spawning host's native format.
import * as NodePath from "node:path";
import { readHead, robloxPlayScript } from "./NewGame.ts";

type Engine = Exclude<PlayVersion["engine"], "web">;
type Launcher = { command: string; args: string[]; cwd: string; opensEditor?: boolean };

const decodeStatus = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      success: Schema.Literal(true),
      data: Schema.Struct({
        items: Schema.Array(Schema.Struct({ projectPath: Schema.String, state: Schema.String })),
      }),
    }),
  ),
);

function unityStatus(command: string) {
  const { HOME, USERPROFILE, LOCALAPPDATA, APPDATA, SystemRoot } =
    HostProcess.Environment.defaultValue();
  return new Promise<string>((resolve) => {
    NodeChildProcess.execFile(
      command,
      ["status", "--format", "json", "--non-interactive"],
      {
        cwd: NodePath.dirname(command),
        shell: false,
        windowsHide: true,
        timeout: 3000,
        maxBuffer: 128 * 1024,
        env: { HOME, USERPROFILE, LOCALAPPDATA, APPDATA, SystemRoot },
      },
      (error, stdout) => resolve(error ? "" : stdout),
    );
  });
}

function installedPaths() {
  const platform = HostProcess.Platform.defaultValue();
  const home = HostProcess.HomeDirectory.defaultValue();
  const env = HostProcess.Environment.defaultValue();
  const applications =
    platform === "darwin"
      ? "/Applications"
      : platform === "win32"
        ? env.ProgramFiles || "C:\\Program Files"
        : "/opt";
  const bins = (env.PATH ?? "").split(NodePath.delimiter);
  if (platform !== "win32")
    bins.push("/usr/local/bin", "/usr/bin", "/opt/homebrew/bin", NodePath.join(home, ".local/bin"));
  return {
    platform,
    home,
    applications,
    bins,
    unityStatus,
    epic:
      platform === "darwin"
        ? "/Users/Shared/Epic Games"
        : NodePath.join(applications, "Epic Games"),
    localData: env.LOCALAPPDATA || NodePath.join(home, "AppData/Local"),
  };
}

const local = (path: string) =>
  NodePath.isAbsolute(path) &&
  (NodePath.sep !== "\\" || isWindowsDrivePath(path)) &&
  !isNetworkPath(path) &&
  !path.includes("\0");

async function names(directory: string, pattern: RegExp) {
  if (!local(directory)) return [];
  const entries = await NodeFSP.readdir(directory, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((e) => !e.isSymbolicLink() && pattern.test(e.name))
    .map((e) => e.name)
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
}

function compatible(installed: string, requested: string) {
  return (
    installed.split(".")[0] === requested.split(".")[0] &&
    installed.localeCompare(requested, "en", { numeric: true }) >= 0
  );
}

async function regular(file: string) {
  if (!local(file) || (await NodeFSP.realpath(file).catch(() => null)) !== file) return false;
  const stat = await NodeFSP.lstat(file).catch(() => null);
  return stat?.isFile() && stat.nlink === 1;
}

// The caller authorizes the canonical project entry, including the binary format
// of custom builds. Engine metadata can only select a version, never a command.
export async function resolveEngineLauncher(
  engine: Engine,
  entry: string,
  host = installedPaths(),
): Promise<Launcher | null> {
  if (!local(entry)) return null;
  const { platform, home, applications, bins, epic, localData } = host;
  const mac = platform === "darwin";
  const win = platform === "win32";
  if (!mac && !win && platform !== "linux") return null;
  const directory = NodePath.dirname(entry);
  const cwd = engine === "unity" ? NodePath.dirname(directory) : directory;
  const apps = [NodePath.join(home, "Applications"), applications].filter(local);
  let godotVersion: string | undefined;
  const executable = async (candidate: string) => {
    if (!local(candidate)) return null;
    const command = await NodeFSP.realpath(candidate).catch(() => null);
    if (
      !command ||
      !local(command) ||
      (engine !== "custom" && isSameOrInsideProjectPath(cwd, command))
    )
      return null;
    if (command !== candidate) {
      // Package managers symlink Godot into bin. Never follow a link to a
      // differently named program or a known incompatible editor.
      if (
        engine !== "godot" ||
        !/^godot(?:4|(?:[_-]v?)?\d+(?:\.\d+){1,2}(?:-stable)?(?:_win64)?)?(?:\.exe)?$/i.test(
          NodePath.basename(command),
        )
      )
        return null;
      const linked = /Godot[_-]v?(\d+\.\d+)(?:[.-]|$)/i.exec(command)?.[1];
      if (linked && godotVersion && !compatible(linked, godotVersion)) return null;
    }
    try {
      if (!(await NodeFSP.stat(command)).isFile()) return null;
      if (!win) await NodeFSP.access(command, NodeFSP.constants.X_OK);
      return command;
    } catch {
      return null;
    }
  };
  if (engine === "custom") {
    if (mac && /\.app$/i.test(entry))
      return (await NodeFSP.lstat(entry).catch(() => null))?.isDirectory()
        ? { command: "/usr/bin/open", args: ["-n", entry], cwd }
        : null;
    if (win && !/\.exe$/i.test(entry)) return null;
    return (await executable(entry)) === entry ? { command: entry, args: [], cwd } : null;
  }
  if (!(await regular(entry))) return null;
  const candidates: string[] = [];
  let args: string[];
  let opensEditor = false;
  if (engine === "godot") {
    if (NodePath.basename(entry) !== "project.godot") return null;
    const config = await readHead(entry, 128 * 1024).catch(() => "");
    godotVersion = /^config\/features\s*=\s*PackedStringArray\(\s*"(\d+\.\d+)"/m.exec(
      config ?? "",
    )?.[1];
    const roots = mac
      ? apps
      : win
        ? [NodePath.join(applications, "Godot"), NodePath.join(localData, "Programs/Godot")]
        : [NodePath.join(applications, "godot")];
    const pattern = mac
      ? /^Godot(?:[_-]v?(\d+\.\d+)(?:\.\d+)?)?\.app$/
      : /^Godot[_-]v?(\d+\.\d+)(?:\.\d+)?(?:-stable)?(?:_win64)?\.exe$/i;
    const versions = [];
    for (const root of mac || win ? roots : []) {
      for (const name of await names(root, pattern)) {
        const installed = pattern.exec(name)?.[1];
        if (godotVersion && installed && !compatible(installed, godotVersion)) continue;
        const priority = installed ? (installed === godotVersion ? 2 : 1) : 0;
        versions.push({ name, root, priority });
      }
    }
    for (const { root, name } of versions.sort(
      (a, b) => b.priority - a.priority || b.name.localeCompare(a.name, "en", { numeric: true }),
    ))
      candidates.push(
        mac ? NodePath.join(root, name, "Contents/MacOS/Godot") : NodePath.join(root, name),
      );
    const here = HostProcess.WorkingDirectory.defaultValue();
    for (const dir of new Set([...(mac ? [] : roots), ...bins])) {
      if (!local(dir) || NodePath.normalize(dir) === here || isSameOrInsideProjectPath(cwd, dir))
        continue;
      candidates.push(
        ...(win ? ["godot.exe", "godot4.exe"] : ["godot4", "godot"]).map((name) =>
          NodePath.join(dir, name),
        ),
      );
    }
    args = ["--path", cwd];
  } else if (engine === "unity") {
    if (
      NodePath.basename(directory) !== "ProjectSettings" ||
      NodePath.basename(entry) !== "ProjectVersion.txt"
    )
      return null;
    const file = await readHead(entry, 4096).catch(() => "");
    const version = /^m_EditorVersion:\s*(\d{4}\.\d+\.\d+[abfp]\d+)\s*$/m.exec(file ?? "")?.[1];
    if (!version) return null;
    // A second editor cannot take the project lock. Only a unique, ready Pipeline
    // session for this exact project can receive Play in the running editor.
    if (await regular(NodePath.join(cwd, "Temp/UnityLockfile"))) {
      const cli = await executable(NodePath.join(home, ".unity/bin", win ? "unity.exe" : "unity"));
      if (!cli) return null;
      const status = decodeStatus(await host.unityStatus(cli).catch(() => ""));
      if (Option.isNone(status)) return null;
      const sessions = status.value.data.items.filter(
        (item) => NodePath.normalize(item.projectPath) === cwd,
      );
      if (sessions.length !== 1 || sessions[0]?.state !== "ready") return null;
      return {
        command: cli,
        args: ["command", "editor.playmode", "start", "--project-path", cwd, "--non-interactive"],
        cwd,
      };
    }
    for (const root of mac ? apps : win ? [applications] : [home, applications]) {
      const hub = NodePath.join(root, "Unity/Hub/Editor", version);
      candidates.push(
        NodePath.join(
          hub,
          mac ? "Unity.app/Contents/MacOS/Unity" : win ? "Editor/Unity.exe" : "Editor/Unity",
        ),
      );
      if (!mac && !win) candidates.push(NodePath.join(hub, "Unity"));
    }
    args = ["-projectPath", cwd];
    if (await regular(NodePath.join(cwd, "Assets/Editor/GlitchlessBuildPlay.cs")))
      args.push("-executeMethod", "GlitchlessBuildPlay.Start");
    else opensEditor = true;
  } else if (engine === "unreal") {
    if (!/\.uproject$/i.test(entry)) return null;
    const file = await readHead(entry, 128 * 1024).catch(() => "");
    const version = /"EngineAssociation"\s*:\s*"([^"]*)"/.exec(file ?? "")?.[1];
    if (version && !/^[45]\.\d+(?:\.\d+)?$/.test(version)) return null;
    const roots = mac || win ? [epic] : [epic, applications, home];
    for (const root of roots) {
      for (const name of await names(root, /^UE_[45]\.\d+(?:\.\d+)?(?:_SI)?$/)) {
        const installed = name.slice(3).replace(/_SI$/, "");
        if (version && installed !== version && !installed.startsWith(version + ".")) continue;
        const editor = installed.startsWith("4.") ? "UE4Editor" : "UnrealEditor";
        const binary = mac
          ? "Mac/" + editor + ".app/Contents/MacOS/" + editor
          : win
            ? "Win64/" + editor + ".exe"
            : "Linux/" + editor;
        candidates.push(NodePath.join(root, name, "Engine/Binaries", binary));
      }
    }
    if (platform === "linux") {
      for (const root of [home, applications]) {
        const base = NodePath.join(root, "UnrealEngine/Engine");
        const metadata = NodePath.join(base, "Build/Build.version");
        if (!(await regular(metadata))) continue;
        const build = (await readHead(metadata, 4096).catch(() => "")) ?? "";
        const major = /"MajorVersion"\s*:\s*([45])\b/.exec(build)?.[1];
        const minor = /"MinorVersion"\s*:\s*(\d+)\b/.exec(build)?.[1];
        if (!major || !minor || (version && version !== major + "." + minor)) continue;
        const editor = major === "4" ? "UE4Editor" : "UnrealEditor";
        candidates.push(NodePath.join(base, "Binaries/Linux", editor));
      }
    }
    args = [entry, "-game"];
  } else {
    if (engine !== "roblox" || !/\.rbxlx?$/i.test(entry)) return null;
    if (mac)
      candidates.push(
        ...apps.map((root) => NodePath.join(root, "RobloxStudio.app/Contents/MacOS/RobloxStudio")),
      );
    if (win) {
      const versions = NodePath.join(localData, "Roblox/Versions");
      for (const name of await names(versions, /^version-[a-z0-9]+$/i))
        candidates.push(NodePath.join(versions, name, "RobloxStudioBeta.exe"));
    }
    args = ["--task", "EditFile", "--localPlaceFile", entry];
    opensEditor = true;
  }

  for (const candidate of candidates) {
    const command = await executable(candidate);
    if (!command) continue;
    if (engine === "roblox") {
      const script = await robloxPlayScript().catch(() => null);
      if (script && !isSameOrInsideProjectPath(cwd, script) && (await regular(script)))
        return {
          command,
          args: ["--task", "RunScript", "--localPlaceFile", entry, "--runScriptFile", script],
          cwd,
        };
    }
    return { command, args, cwd, ...(opensEditor ? { opensEditor } : {}) };
  }
  return null;
}
