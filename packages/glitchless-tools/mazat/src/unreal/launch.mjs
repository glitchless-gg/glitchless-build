import { checkSword, drill } from "./sword-check.mjs";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";

const dir = NodeURL.fileURLToPath(new URL(".", import.meta.url));
// This launcher travels with the exported game and runs on standalone Node.
const platform = { Darwin: "Mac", Windows_NT: "Win64", Linux: "Linux" }[NodeOS.type()];
const mac = platform === "Mac",
  win = platform === "Win64";
const root =
  process.env.UE_ROOT ||
  (mac ? "/Users/Shared/Epic Games/UE_5.9" : win ? "C:\\Program Files\\Epic Games\\UE_5.9" : "");
const file = (...p) => NodePath.join(dir, ...p);
const editor = NodePath.join(
  root,
  "Engine",
  "Binaries",
  platform ?? "",
  mac ? "UnrealEditor.app/Contents/MacOS/UnrealEditor" : win ? "UnrealEditor.exe" : "UnrealEditor",
);
const args = process.argv.slice(2);
const test = args.includes("--test");
const sword = args.includes("--sword");
const baseline = args.includes("--baseline");
if (args.includes("--help")) {
  console.log(
    "node launch.mjs [--no-cloth | --panels-only | --no-self-collision] [--sword [--side] [--trail] [--baseline]] [--prepare | --test [--all-frames] [--hd]] [--build] [--import]\nSet UE_ROOT to the UE 5.9 installation. Launch with no flags to play. --baseline requires --sword --test.",
  );
  process.exit(0);
}
if (
  args.some(
    (a) =>
      ![
        "--prepare",
        "--test",
        "--all-frames",
        "--build",
        "--import",
        "--sword",
        "--side",
        "--baseline",
        "--no-cloth",
        "--panels-only",
        "--no-self-collision",
        "--hd",
        "--trail",
      ].includes(a),
  ) ||
  (baseline && (!sword || !test)) ||
  ((args.includes("--side") || args.includes("--trail")) && !sword) ||
  (test && args.includes("--prepare"))
)
  throw Error("Check launch.mjs --help");
if (!root || !NodeFS.existsSync(editor))
  throw Error(
    "Set UE_ROOT to the Unreal Engine 5.9 installation containing Engine/ and run again.",
  );
const version = JSON.parse(
  NodeFS.readFileSync(NodePath.join(root, "Engine/Build/Build.version"), "utf8"),
);
if (version.MajorVersion !== 5 || version.MinorVersion !== 9)
  throw Error("This template targets Unreal Engine 5.9.");
const project = file("MotionStage.uproject");
const temp = file("Intermediate", "Tmp");
NodeFS.mkdirSync(temp, { recursive: true });
function run(program, params, extra = {}) {
  const result = NodeChildProcess.spawnSync(program, params, {
    cwd: dir,
    env: { ...process.env, TMPDIR: temp },
    stdio: "inherit",
    ...extra,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw Error(
      "Unreal exited with " +
        (result.signal ?? result.status) +
        ". Check the build output or Saved/Logs/MotionStage.log.",
    );
}
const moduleFile = file(
  "Binaries",
  platform,
  win
    ? "UnrealEditor-MotionStage.dll"
    : mac
      ? "libUnrealEditor-MotionStage.dylib"
      : "libUnrealEditor-MotionStage.so",
);
if (!NodeFS.existsSync(moduleFile) || args.includes("--build")) {
  const builder = NodePath.join(
    root,
    "Engine/Build/BatchFiles",
    win ? "Build.bat" : platform + "/Build.sh",
  );
  const opts = [
    "MotionStageEditor",
    platform,
    "Development",
    "-Project=" + project,
    "-MaxParallelActions=6",
    "-NoHotReload",
    "-WaitMutex",
  ];
  if (win) {
    if (/[%!"\r\n]/.test(builder + project))
      throw Error("Use a Windows path without %, ! or quotes.");
    run(
      process.env.ComSpec || "cmd.exe",
      ["/d", "/s", "/c", '"' + [builder, ...opts].map((x) => '"' + x + '"').join(" ") + '"'],
      { windowsVerbatimArguments: true },
    );
  } else run(builder, opts);
}
const base = ["-NoSplash", "-nop4", "-NoTextureStreaming", "-NoLiveCoding"];
if (process.env.MOTION_DDC)
  base.push(
    "-DDC=(InstalledEnginePak,Local)",
    "-LocalDataCachePath=" + NodePath.resolve(process.env.MOTION_DDC),
  );
const log = file("Saved", "MotionCheck.log");
const quiet = ["-unattended", "-nosound", "-stdout", "-FullStdOutLogOutput"];
const record = file("SourceArt", "import.json");
const meshReady = () =>
  NodeFS.existsSync(record) &&
  NodeFS.existsSync(
    file(
      "Content",
      JSON.parse(NodeFS.readFileSync(record, "utf8"))
        .mesh.split(".")[0]
        .replace(/^\/Game\//, "") + ".uasset",
    ),
  );
if (!meshReady() || args.includes("--import")) {
  run(editor, [
    project,
    ...base,
    ...quiet,
    "-nullrhi",
    "-run=pythonscript",
    "-script=" + file("import_avatar.py"),
  ]);
  if (!meshReady()) throw Error("Character import incomplete. See Saved/Logs/MotionStage.log.");
}
if (!args.includes("--prepare")) {
  if (sword && !JSON.parse(NodeFS.readFileSync(record, "utf8")).sword)
    throw Error("Missing sword mesh. Run with --import using the exported SourceArt/Sword.glb.");
  const start = Date.now();
  const game = [
    project,
    "/Engine/Maps/Entry",
    "-game",
    ...base,
    "-windowed",
    args.includes("--hd") ? "-ResX=1440" : "-ResX=900",
    args.includes("--hd") ? "-ResY=1440" : "-ResY=900",
    "-NoScreenMessages",
  ];
  if (args.includes("--panels-only")) game.push("-PanelsOnly");
  if (args.includes("--no-self-collision")) game.push("-NoSelfCollision");
  if (args.includes("--no-cloth")) game.push("-NoPanelCloth");
  if (sword) game.push("-SwordMode");
  if (baseline) game.push("-SwordBaseline");
  if (args.includes("--trail")) game.push("-SwordTrail");
  if (args.includes("--side")) game.push("-SwordSide");
  let sequence;
  if (test) {
    NodeFS.mkdirSync(file("Saved"), { recursive: true });
    if (sword) {
      sequence = drill(
        JSON.parse(NodeFS.readFileSync(file("SourceArt", "motion.json"), "utf8")).sword,
      );
      NodeFS.writeFileSync(
        file("Saved", "SwordInput.json"),
        JSON.stringify({ input: sequence.input }),
      );
    }
    game.push(
      ...quiet,
      "-abslog=" + log,
      "-RenderOffscreen",
      "-benchmark",
      "-deterministic",
      sword ? "-fps=60" : "-fps=30",
      "-NoVSync",
      "-MotionCheck",
    );
  }
  if (test && args.includes("--all-frames")) game.push("-AllFrames");
  run(editor, game);
  if (test) {
    const text = NodeFS.readFileSync(log, "utf8");
    if (
      !text.includes("MotionStage ready:") ||
      /Failed to compile Material .*MotionAvatar|MotionAvatar.*missing usage flag|Fatal error:|LogPython: Error:/i.test(
        text,
      )
    )
      throw Error("Character validation failed. Inspect Saved/MotionCheck.log.");
    const frames =
      sequence?.frames ??
      JSON.parse(NodeFS.readFileSync(file("SourceArt", "check.json"), "utf8")).input.reduce(
        (n, row) => n + row[0],
        0,
      );
    for (let i = 0; i < frames; i++) {
      if (!args.includes("--all-frames") && i % 3 && i !== frames - 1) continue;
      const info = NodeFS.statSync(
        file("Saved", "MotionCheck", "Pose_" + String(i).padStart(4, "0") + ".png"),
      );
      if (info.mtimeMs < start - 1000 || info.size < 1000)
        throw Error("Missing or stale practice capture at " + i);
    }
    if (sword) {
      const report = { baseline, fps: 60, frames, attacks: checkSword(text, sequence, baseline) };
      NodeFS.writeFileSync(
        file("Saved", "MotionCheck", "sword.json"),
        JSON.stringify(report, null, 2),
      );
      console.log(report);
    }
    console.log("MotionStage check finished. Inspect Saved/MotionCheck.");
  }
}
