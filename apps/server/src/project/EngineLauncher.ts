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

const decodeHubFolder = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.String));
const decodeHubEditors = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      data: Schema.Array(
        Schema.Struct({
          version: Schema.String,
          location: Schema.Union([Schema.String, Schema.Array(Schema.String)]),
        }),
      ),
    }),
  ),
);
const EpicInstall = Schema.Struct({
  InstallLocation: Schema.String,
  AppName: Schema.String,
  bIsIncompleteInstall: Schema.optional(Schema.Boolean),
});
const decodeEpicInstall = Schema.decodeUnknownOption(Schema.fromJsonString(EpicInstall));
const decodeEpicInstalls = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ InstallationList: Schema.Array(EpicInstall) })),
);
const record = async (folder: string, name: string) => {
  const file = NodePath.join(folder, name);
  if (!(await regular(file)) || (await NodeFSP.stat(file)).size > 1024 * 1024) return "";
  const bytes = await NodeFSP.readFile(file).catch(() => Buffer.alloc(0));
  // Epic switches to UTF-16 when a path has a character outside ASCII.
  return new TextDecoder(bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : "utf-8").decode(
    bytes,
  );
};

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
    x86: env["ProgramFiles(x86)"] || "C:\\Program Files (x86)",
    // Unity Hub and the Epic launcher record editors installed on another drive.
    unityHub: NodePath.join(
      platform === "darwin"
        ? NodePath.join(home, "Library/Application Support")
        : platform === "win32"
          ? env.APPDATA || NodePath.join(home, "AppData/Roaming")
          : env.XDG_CONFIG_HOME || NodePath.join(home, ".config"),
      "UnityHub",
    ),
    epicData: NodePath.join(
      platform === "darwin"
        ? NodePath.join(home, "Library/Application Support")
        : env.ProgramData || "C:\\ProgramData",
      "Epic",
    ),
    arm: HostProcess.Architecture.defaultValue() === "arm64",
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

const godotApp = {
  darwin: /^Godot(?:_mono)?(?:[_-]v?(\d+\.\d+)(?:\.\d+)?)?\.app$/,
  win32:
    /^Godot[_-]v?(\d+\.\d+)(?:\.\d+)?(?:-stable)?(?:_mono)?(?:_win(?:32|64)|_windows_arm64)?\.exe$/i,
  linux:
    /^Godot[_-]v?(\d+\.\d+)(?:\.\d+)?(?:-stable)?(?:_mono)?(?:_linux)?[._](?:x86_64|x86_32|arm64|arm32)$/i,
};
const unversionedGodot = {
  darwin: /(?!)/,
  win32: /^(?:godot4?|godot\.windows\.opt\.tools\.(?:64|32|arm64))\.exe$/i,
  linux: /^godot4?$/,
};

// Extract All puts each Windows download in a folder of the same name, and the
// .NET download adds one more inside it.
async function godotsIn(
  root: string,
  platform: keyof typeof godotApp,
  depth: number,
  loose = true,
): Promise<{ name: string; path: string; version: string | undefined }[]> {
  if (!local(root)) return [];
  const pattern = godotApp[platform];
  const entries = await NodeFSP.readdir(root, { withFileTypes: true }).catch(() => []);
  const found = [];
  for (const entry of entries) {
    const path = NodePath.join(root, entry.name);
    const app = pattern.exec(entry.name);
    // WinGet links Godot into its PATH folder. The launcher checks where a link leads.
    if (platform === "darwin" ? entry.isDirectory() && app : !entry.isDirectory()) {
      if (loose && (app || unversionedGodot[platform].test(entry.name)))
        found.push({
          name: entry.name,
          path: platform === "darwin" ? NodePath.join(path, "Contents/MacOS/Godot") : path,
          version: app?.[1],
        });
    } else if (depth > 0 && entry.isDirectory() && /^godot/i.test(entry.name))
      found.push(...(await godotsIn(path, platform, depth - 1)));
  }
  return found;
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
  godotFolder = "",
  host = installedPaths(),
): Promise<Launcher | null> {
  if (!local(entry)) return null;
  const { platform, home, applications, bins, epic, localData, x86, unityHub, epicData, arm } =
    host;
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
    // Windows paths ignore case, and an installer can record a folder in either.
    if (win ? command.toLowerCase() !== candidate.toLowerCase() : command !== candidate) {
      // Package managers symlink Godot into bin. Never follow a link to a
      // differently named program or a known incompatible editor.
      if (
        engine !== "godot" ||
        (!/^godot(?:4|(?:[_-]v?)?\d+(?:\.\d+){1,2}(?:-stable)?)?(?:\.exe)?$/i.test(
          NodePath.basename(command),
        ) &&
          !godotApp[platform].test(NodePath.basename(command)) &&
          !unversionedGodot[platform].test(NodePath.basename(command)))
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
    const csharp = /^config\/features\s*=.*"C#"/m.test(config ?? "");
    const mono = (path: string) => /_mono/i.test(path);
    // A project's own version first, then the newest. Only the .NET build runs C#.
    const rank = (found: Awaited<ReturnType<typeof godotsIn>>) =>
      found
        .filter((g) => !godotVersion || !g.version || compatible(g.version, godotVersion))
        .map((g) => ({
          ...g,
          scores: [
            csharp && mono(g.path) ? 1 : 0,
            !g.version ? 0 : g.version === godotVersion ? 2 : 1,
            mono(g.path) ? 0 : 1,
            /arm64/i.test(g.path) === arm ? 1 : 0,
          ],
        }))
        .sort((a, b) => {
          const at = a.scores.findIndex((score, i) => score !== b.scores[i]);
          return at < 0
            ? b.name.localeCompare(a.name, "en", { numeric: true })
            : b.scores[at]! - a.scores[at]!;
        })
        .map((g) => g.path);
    const here = HostProcess.WorkingDirectory.defaultValue();
    const outside = bins.filter(
      (dir) =>
        local(dir) && NodePath.normalize(dir) !== here && !isSameOrInsideProjectPath(cwd, dir),
    );
    const installed = [];
    if (mac) for (const root of apps) installed.push(...(await godotsIn(root, platform, 0)));
    if (win) {
      for (const root of [
        applications,
        NodePath.join(localData, "Programs"),
        NodePath.join(home, "Desktop"),
        NodePath.join(home, "OneDrive/Desktop"),
      ])
        installed.push(...(await godotsIn(root, platform, 3)));
      installed.push(
        ...(await godotsIn(NodePath.join(x86, "Steam/steamapps/common/Godot Engine"), platform, 0)),
        // A web page can drop a lone file into Downloads, but not an extracted folder.
        ...(await godotsIn(NodePath.join(home, "Downloads"), platform, 3, false)),
      );
      for (const dir of new Set(outside)) installed.push(...(await godotsIn(dir, platform, 0)));
    }
    candidates.push(...rank(installed));
    if (!win)
      for (const dir of new Set([
        ...(mac ? [] : [NodePath.join(applications, "godot")]),
        ...outside,
      ]))
        candidates.push(...["godot4", "godot"].map((name) => NodePath.join(dir, name)));
    if (godotFolder)
      candidates.push(...rank(await godotsIn(NodePath.normalize(godotFolder), platform, 3)));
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
    const chosen = Option.getOrElse(
      decodeHubFolder(await record(unityHub, "secondaryInstallPath.json")),
      () => "",
    );
    for (const root of [
      ...(mac ? apps : win ? [applications] : [home, applications]).map((folder) =>
        NodePath.join(folder, "Unity/Hub/Editor"),
      ),
      ...(chosen ? [chosen] : []),
    ]) {
      const hub = NodePath.join(root, version);
      candidates.push(
        NodePath.join(
          hub,
          mac ? "Unity.app/Contents/MacOS/Unity" : win ? "Editor/Unity.exe" : "Editor/Unity",
        ),
      );
      if (!mac && !win) candidates.push(NodePath.join(hub, "Unity"));
    }
    const located = decodeHubEditors(await record(unityHub, "editors-v2.json"));
    for (const editor of Option.isSome(located) ? located.value.data : []) {
      const [path] = [editor.location].flat();
      if (editor.version !== version || !path) continue;
      if (NodePath.basename(path) !== (mac ? "Unity.app" : win ? "Unity.exe" : "Unity")) continue;
      candidates.push(mac ? NodePath.join(path, "Contents/MacOS/Unity") : NodePath.normalize(path));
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
    const release = /^UE_[45]\.\d+(?:\.\d+)?(?:_SI)?$/;
    const installs: { name: string; folder: string }[] = [];
    for (const root of roots)
      for (const name of await names(root, release))
        installs.push({ name, folder: NodePath.join(root, name) });
    if (mac || win) {
      const list = NodePath.join(epicData, "UnrealEngineLauncher");
      const listed = decodeEpicInstalls(await record(list, "LauncherInstalled.dat"));
      const items = Option.isSome(listed) ? [...listed.value.InstallationList] : [];
      // Newer Windows launchers leave that list empty and keep one file per install.
      const manifests = NodePath.join(epicData, "EpicGamesLauncher/Data/Manifests");
      for (const name of await names(manifests, /^[a-z0-9-]+\.item$/i)) {
        const item = decodeEpicInstall(await record(manifests, name));
        if (Option.isSome(item)) items.push(item.value);
      }
      for (const { AppName, InstallLocation, bIsIncompleteInstall } of items)
        if (release.test(AppName) && !bIsIncompleteInstall)
          installs.push({ name: AppName, folder: NodePath.normalize(InstallLocation) });
    }
    for (const { name, folder } of installs) {
      const installed = name.slice(3).replace(/_SI$/, "");
      if (version && installed !== version && !installed.startsWith(version + ".")) continue;
      const editor = installed.startsWith("4.") ? "UE4Editor" : "UnrealEditor";
      const binary = mac
        ? "Mac/" + editor + ".app/Contents/MacOS/" + editor
        : win
          ? "Win64/" + editor + ".exe"
          : "Linux/" + editor;
      candidates.push(NodePath.join(folder, "Engine/Binaries", binary));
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
      for (const root of [localData, x86]) {
        const versions = NodePath.join(root, "Roblox/Versions");
        for (const name of await names(versions, /^version-[a-z0-9]+$/i))
          candidates.push(NodePath.join(versions, name, "RobloxStudioBeta.exe"));
      }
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
